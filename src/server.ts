import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFile, readdir } from "node:fs/promises";
import { WebSocketServer, type WebSocket } from "ws";
import { welcome, type Case, welcomeBack } from "./case.ts";
import { previewEvents } from "./preview.ts";
import { cases, findCase } from "./cases.ts";
import { Game, type GameEvent, type Inbound } from "./game.ts";
import type { Brain } from "./brain.ts";
import { Leaders, codeName } from "./leaders.ts";
import { Progress } from "./progress.ts";
import { busyTwiml, checkRelayToken, issueRelayToken, validTwilioRequest } from "./guard.ts";
import { DailyCap, MAX_CODE_TRIES, askCodeTwiml, closedTodayTwiml, codeHeard, wrongCodeTwiml } from "./gate.ts";

function escapeXml(s: string): string {
  return s.replace(/[<>&"']/g, (ch) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" })[ch]!);
}

export function twiml(c: Case, wsUrl: string, actionUrl?: string, detective?: string, resumedClues?: number): string {
  const v = c.operatorVoice;
  return (
    `<?xml version="1.0" encoding="UTF-8"?>` +
    `<Response><Connect${actionUrl ? ` action="${escapeXml(actionUrl)}"` : ""}>` +
    `<ConversationRelay url="${escapeXml(wsUrl)}" welcomeGreeting="${escapeXml(resumedClues !== undefined && detective ? welcomeBack(c, detective, resumedClues) : welcome(c, detective))}" ` +
    `ttsProvider="${v.provider}" voice="${v.voice}" language="${v.language}" ` +
    `dtmfDetection="true" interruptible="any" welcomeGreetingInterruptible="any" ` +
    // Speech recognition hints: the suspects' names, so "Hale" is not heard as "hail".
    `hints="${escapeXml(c.suspects.flatMap((s) => s.name.split(/\s+/)).filter((w) => w.length > 2).join(","))}">` +
    `<Parameter name="caseId" value="${escapeXml(c.id)}" />` +
    `</ConversationRelay></Connect></Response>`
  );
}

/** Files in public/portraits, read on each request so new portraits show without a restart. */
async function portraitFiles(): Promise<string[]> {
  try {
    return await readdir(new URL("../public/portraits/", import.meta.url));
  } catch {
    return [];
  }
}

/** The portrait URL for a base name like "bake-off-celeste", or null when there is none (the board draws line art). */
export function portraitUrl(files: string[], base: string): string | null {
  const file = ["jpg", "png", "webp"].map((ext) => `${base}.${ext}`).find((f) => files.includes(f));
  return file ? `/portraits/${file}` : null;
}

const RELAY_TOKEN_TTL_MS = 60_000;
const HEARTBEAT_MS = 30_000;

export interface ServerOptions {
  brain: Brain;
  publicHost?: string;
  /** Case used when the webhook does not name one. Defaults to the CASE env var, then the first case. */
  case?: Case;
  /**
   * Your Twilio auth token (TWILIO_AUTH_TOKEN). When set, /twiml and /ended only answer
   * requests Twilio signed, and the relay socket only accepts the token our TwiML handed out.
   */
  twilioAuthToken?: string;
  /** Most calls at once (MAX_CALLS, default 3). Extra callers hear a busy message. */
  maxCalls?: number;
  /** Unfinished cases by caller, so a caller who runs out of time can call back and carry on. Defaults to in-memory. */
  progress?: Progress;
  /** Longest call in ms (MAX_CALL_MINUTES, default 30 minutes). Then the operator says goodbye, and the case keeps for a callback. */
  maxCallMs?: number;
  /** Judges' code (CALL_CODE): callers type or say it before the case starts. Unset means no code. */
  callCode?: string;
  /** Most cases started per Pacific day (MAX_CALLS_PER_DAY, default 100; 0 means no cap). Later callers hear "call back tomorrow". */
  maxCallsPerDay?: number;
  /** Record calls (RECORD_CALLS=1), two channels, in your Twilio account. For making the demo video; leave off for the public. */
  recordCalls?: boolean;
  /** Today's best detectives. Defaults to an in-memory board (LEADERBOARD_FILE keeps it across restarts). */
  leaders?: Leaders;
}

async function readForm(req: IncomingMessage): Promise<Record<string, string>> {
  let body = "";
  for await (const chunk of req) body += chunk;
  return Object.fromEntries(new URLSearchParams(body));
}

/**
 * Live case board: every connected browser gets every game event.
 * It also keeps the latest call's events, so a board opened or refreshed
 * mid-call catches up straight away.
 */
class Board {
  /** The detective name shown for a call. */
  nameOf: (callId: string) => string = codeName;
  private clients = new Set<ServerResponse>();
  // Events per call, so a board opened mid-call (or reconnecting) replays whole calls,
  // even when several calls run at once. Ended calls are dropped after a while; the
  // most recent one stays so a fresh board still shows the last game.
  private calls = new Map<string, { events: string[]; endedAt: number | null }>();
  add(res: ServerResponse) {
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
    res.write(": connected\n\n");
    for (const call of this.calls.values()) for (const data of call.events) res.write(data);
    // Everything after this marker is happening now; the board animates only live events, not the replay.
    res.write(`data: {"kind":"live"}\n\n`);
    this.clients.add(res);
    res.on("close", () => this.clients.delete(res));
  }
  push(callId: string, caseId: string, e: GameEvent) {
    const data = `data: ${JSON.stringify({ callId, caseId, ...e, name: this.nameOf(callId) })}\n\n`;
    let call = this.calls.get(callId);
    if (!call) {
      call = { events: [], endedAt: null };
      this.calls.set(callId, call);
    }
    if (call.events.length < 500) call.events.push(data);
    if (e.kind === "hungup") call.endedAt = Date.now();
    this.prune();
    for (const c of this.clients) c.write(data);
  }
  private prune() {
    const ended = [...this.calls].filter(([, c]) => c.endedAt !== null);
    const newest = ended.reduce<string | null>((best, [id, c]) => (best === null || c.endedAt! > this.calls.get(best)!.endedAt! ? id : best), null);
    for (const [id, c] of ended) if (id !== newest && Date.now() - c.endedAt! > 60_000) this.calls.delete(id);
    // Never keep more than 10 calls, whatever their state.
    while (this.calls.size > 10) this.calls.delete(this.calls.keys().next().value!);
  }
}

export function startServer(opts: ServerOptions, port = Number(process.env.PORT || 8080)) {
  // Looked up per call, so CASE=daily really changes each day without a restart.
  const caseSetting = process.env.CASE;
  const defaultCase = () => opts.case ?? findCase(caseSetting);
  const progress = opts.progress ?? new Progress();
  // Detective names carried over from an earlier call on the same case (CallSid -> name).
  const carried = new Map<string, string>();
  const nameOf = (callId: string) => carried.get(callId) ?? codeName(callId);
  const board = new Board();
  board.nameOf = nameOf;
  const leaders = opts.leaders ?? new Leaders();
  const authToken = opts.twilioAuthToken;
  const maxCalls = opts.maxCalls ?? 3;
  const maxCallMs = opts.maxCallMs ?? 30 * 60_000;
  let activeCalls = 0;
  const callCode = opts.callCode?.replace(/\D/g, "") || undefined;
  const dailyCap = new DailyCap(opts.maxCallsPerDay ?? 100);
  // Slots handed out by /twiml whose socket has not opened yet (token nonce -> expiry),
  // so callers who ring at the same moment cannot slip past the cap.
  const reserved = new Map<string, number>();
  const busy = () => {
    const now = Date.now();
    for (const [nonce, until] of reserved) if (until < now) reserved.delete(nonce);
    return activeCalls + reserved.size >= maxCalls;
  };
  const publicHost = (req: IncomingMessage) =>
    opts.publicHost ?? String(req.headers["x-forwarded-host"] ?? req.headers.host ?? "").split(",")[0].trim();
  // Twilio signs the exact URL it requested. Rebuild it from the public host, with and without :443.
  const signedUrls = (scheme: string, req: IncomingMessage) => {
    const host = publicHost(req).replace(/:443$/, "");
    return [`${scheme}://${host}${req.url ?? "/"}`, `${scheme}://${host}:443${req.url ?? "/"}`];
  };
  const signedBy = (req: IncomingMessage, form: Record<string, string>) => {
    if (!authToken) return true;
    const sig = req.headers["x-twilio-signature"] as string | undefined;
    return signedUrls("https", req).some((u) => validTwilioRequest(authToken, u, form, sig));
  };

  const http = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    if (url.pathname === "/twiml") {
      const host = publicHost(req);
      const form = await readForm(req);
      if (!signedBy(req, form)) {
        res.writeHead(403).end("forbidden");
        return;
      }
      res.writeHead(200, { "content-type": "text/xml" });
      const voice = findCase(url.searchParams.get("case"), defaultCase()).operatorVoice;
      if (callCode && url.searchParams.has("tries")) {
        // What the caller typed or said for the code, so a miss can be traced (never the code itself).
        const how = form.SpeechResult !== undefined ? `said "${form.SpeechResult}" (confidence ${form.Confidence ?? "?"})` : form.Digits ? "typed" : "no answer";
        console.log(`code ${form.CallSid ?? "?"}: ${how}, ${codeHeard(form, callCode) ? "accepted" : "not accepted"}`);
      }
      if (callCode && !codeHeard(form, callCode)) {
        // The first visit asks for the code. Each answer posts back here; "tries" counts the misses so far.
        const answered = url.searchParams.has("tries");
        const misses = answered ? Number(url.searchParams.get("tries")) + 1 : 0;
        if (misses >= MAX_CODE_TRIES) {
          res.end(wrongCodeTwiml(voice));
          return;
        }
        const next = new URLSearchParams(url.searchParams);
        next.set("tries", String(misses));
        res.end(askCodeTwiml(voice, `https://${host}/twiml?${next}`, callCode, misses));
        return;
      }
      if (dailyCap.full()) {
        res.end(closedTodayTwiml(voice));
        return;
      }
      if (busy()) {
        res.end(busyTwiml(voice, Math.round(maxCallMs / 60_000)));
        return;
      }
      dailyCap.take();
      if (opts.recordCalls && authToken && form.AccountSid && form.CallSid) {
        // Starts a two-channel recording once the call is connected; it shows up under Monitor > Recordings.
        const { AccountSid, CallSid } = form;
        setTimeout(async () => {
          try {
            const r = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${AccountSid}/Calls/${CallSid}/Recordings.json`, {
              method: "POST",
              headers: { authorization: `Basic ${Buffer.from(`${AccountSid}:${authToken}`).toString("base64")}` },
              body: new URLSearchParams({ RecordingChannels: "dual" }),
            });
            const body = (await r.json()) as { sid?: string; message?: string };
            console.log(`recording ${CallSid}: ${r.ok ? `started ${body.sid} (account ${AccountSid}) at ${new Date().toISOString()}` : `failed ${r.status} ${body.message ?? ""}`}`);
          } catch (err) {
            console.error(`recording ${CallSid}: failed`, err);
          }
        }, 1500).unref?.();
      }
      let relay = `wss://${host}/relay`;
      if (authToken) {
        const token = issueRelayToken(authToken, RELAY_TOKEN_TTL_MS);
        reserved.set(token.split(".")[1], Date.now() + RELAY_TOKEN_TTL_MS);
        relay += `?token=${token}`;
      }
      // The caller's detective name comes from the CallSid, the same name the board and leaderboard use.
      // A caller with an unfinished case picks it up, even if today's case has changed since.
      const saved = progress.get(form.From);
      const resumeCase = saved ? cases.find((c) => c.id === saved.caseId) : undefined;
      if (resumeCase && form.CallSid) carried.set(form.CallSid, saved!.name);
      const callCase = resumeCase ?? findCase(url.searchParams.get("case"), defaultCase());
      res.end(twiml(callCase, relay, `https://${host}/ended`, form.CallSid ? nameOf(form.CallSid) : undefined, resumeCase ? saved!.found.length : undefined));
      return;
    }
    if (url.pathname === "/ended") {
      // Twilio calls this when the ConversationRelay session ends, with our end message's handoffData.
      const form = await readForm(req);
      if (!signedBy(req, form)) {
        res.writeHead(403).end("forbidden");
        return;
      }
      const handoff = form.HandoffData;
      console.log(`call ${form.CallSid ?? "?"} ended: ${handoff ?? form.SessionStatus ?? "no handoff"}`);
      res.writeHead(200, { "content-type": "text/xml" });
      res.end(
        handoff
          ? `<?xml version="1.0" encoding="UTF-8"?><Response><Hangup/></Response>`
          : `<?xml version="1.0" encoding="UTF-8"?><Response><Say>Sorry, the line dropped. Please call back to keep investigating.</Say><Hangup/></Response>`,
      );
      return;
    }
    if (url.pathname === "/events") return board.add(res);
    if (url.pathname === "/leaders.json") {
      res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
      res.end(JSON.stringify(leaders.top(5).map(({ name, caseTitle, points, rank, solved }) => ({ name, caseTitle, points, rank, solved }))));
      return;
    }
    if (url.pathname === "/preview.json") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ events: previewEvents(findCase(url.searchParams.get("case"), defaultCase())) }));
      return;
    }
    if (url.pathname === "/case.json") {
      const theCase = findCase(url.searchParams.get("case"), defaultCase());
      const files = await portraitFiles();
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          id: theCase.id,
          title: theCase.title,
          operatorPortrait: portraitUrl(files, "operator"),
          suspects: theCase.suspects.map((s) => ({
            id: s.id,
            digit: s.digit,
            name: s.name,
            role: s.role,
            portrait: portraitUrl(files, `${theCase.id}-${s.id}`),
            clues: s.clues.map((c) => ({ id: c.id, note: c.note })),
          })),
          scenes: (theCase.scenes ?? []).map((sc) => ({ phrase: sc.phrase, caption: sc.caption, image: `/scenes/${sc.image}` })),
        }),
      );
      return;
    }
    // Story pictures for the case board: public/scenes/<case>-<name>.jpg.
    const scene = /^\/scenes\/([a-z0-9-]+\.jpg)$/.exec(url.pathname);
    if (scene) {
      try {
        const img = await readFile(new URL(`../public/scenes/${scene[1]}`, import.meta.url));
        res.writeHead(200, { "content-type": "image/jpeg", "cache-control": "public, max-age=3600" }).end(img);
      } catch {
        res.writeHead(404).end("not found");
      }
      return;
    }
    // Suspect portraits for the case board: public/portraits/<case>-<suspect>.jpg and operator.jpg.
    const portrait = /^\/portraits\/([a-z0-9-]+\.(jpg|png|webp))$/.exec(url.pathname);
    if (portrait) {
      try {
        const img = await readFile(new URL(`../public/portraits/${portrait[1]}`, import.meta.url));
        const type = { jpg: "image/jpeg", png: "image/png", webp: "image/webp" }[portrait[2]];
        res.writeHead(200, { "content-type": type!, "cache-control": "public, max-age=3600" }).end(img);
      } catch {
        res.writeHead(404).end("not found");
      }
      return;
    }
    if (url.pathname === "/" || url.pathname === "/board") {
      const html = await readFile(new URL("../public/board.html", import.meta.url), "utf8");
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(html);
      return;
    }
    if (url.pathname === "/health") {
      res.writeHead(200).end("ok");
      return;
    }
    res.writeHead(404).end("not found");
  });

  // Twilio opens the relay socket with our token in the URL, and also signs the handshake
  // (X-Twilio-Signature). Either one is enough, in case a proxy drops the query string.
  const relayAllowed = (req: IncomingMessage) => {
    const token = new URL(req.url ?? "/", "http://localhost").searchParams.get("token");
    if (checkRelayToken(authToken!, token)) return true;
    const sig = req.headers["x-twilio-signature"] as string | undefined;
    return [...signedUrls("wss", req), ...signedUrls("https", req)].some((u) => validTwilioRequest(authToken!, u, {}, sig));
  };
  // The slot this socket's TwiML reserved, if any (it is in use from now on).
  const nonceOf = (req: IncomingMessage) => new URL(req.url ?? "/", "http://localhost").searchParams.get("token")?.split(".")[1];
  const wss = new WebSocketServer({
    server: http,
    path: "/relay",
    // Refuse at the handshake, so a stranger never gets a socket (or a Claude call).
    verifyClient: (info: { req: IncomingMessage }, done: (ok: boolean, code?: number, message?: string) => void) => {
      if (authToken && !relayAllowed(info.req)) {
        console.warn(`relay refused: no valid token or Twilio signature on ${info.req.url}`);
        return done(false, 401, "Unauthorized");
      }
      const nonce = nonceOf(info.req);
      if (nonce && reserved.has(nonce)) {
        reserved.delete(nonce);
        return done(true);
      }
      if (busy()) return done(false, 503, "Busy");
      done(true);
    },
  });
  wss.on("connection", (ws: WebSocket) => {
    activeCalls += 1;
    let callId = `call-${Date.now().toString(36)}`;
    let game: Game | null = null;
    // Time limit: say goodbye; if the socket is somehow still open 30 s later, cut it.
    const timer = setTimeout(() => (game ? game.timeUp() : ws.terminate()), maxCallMs);
    const hardStop = setTimeout(() => ws.terminate(), maxCallMs + 30_000);
    // Heartbeat: a connection that dies silently must not hold a call slot for hours.
    let alive = true;
    ws.on("pong", () => (alive = true));
    const heartbeat = setInterval(() => {
      if (!alive) return ws.terminate();
      alive = false;
      ws.ping();
    }, HEARTBEAT_MS);
    for (const t of [timer, hardStop, heartbeat]) t.unref?.();
    ws.on("error", (err) => console.error("relay socket error:", err.message));
    // The game starts on the setup message, which carries the caseId <Parameter> from the TwiML.
    let caseOfCall = defaultCase().id;
    let from: string | undefined;
    const start = (caseId?: unknown) => {
      const theCase = findCase(typeof caseId === "string" ? caseId : undefined, defaultCase());
      caseOfCall = theCase.id;
      const g = new Game(theCase, opts.brain, {
        send: (msg) => {
          if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
        },
        onEvent: (e) => board.push(callId, theCase.id, e),
        // The name comes from the call's id at verdict time (the CallSid once setup has arrived).
        placeOnBoard: (score) => {
          const name = nameOf(callId);
          const place = leaders.add({ name, caseId: theCase.id, caseTitle: theCase.title, points: score.points, rank: score.rank, solved: score.solved });
          return { name, place };
        },
      });
      return g;
    };
    ws.on("message", (raw) => {
      let msg: Inbound;
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        return;
      }
      if (msg.type === "setup") {
        if (typeof msg.callSid === "string") callId = msg.callSid;
        const params = msg.customParameters as Record<string, unknown> | undefined;
        if (typeof msg.from === "string") from = msg.from;
        if (!game) {
          game = start(params?.caseId);
          const saved = progress.get(from);
          if (saved && saved.caseId === game.case.id) {
            carried.set(callId, saved.name);
            game.restore(saved);
            game.begin(welcomeBack(game.case, saved.name, game.found.size));
          } else {
            // Same words the TwiML greeting spoke, so the game's memory matches what the caller heard.
            game.begin(welcome(game.case, typeof msg.callSid === "string" ? nameOf(msg.callSid) : undefined));
          }
        }
        return;
      }
      if (msg.type === "error") console.error("relay error:", msg.description);
      game ??= start();
      game.handle(msg).catch((err) => console.error(err));
    });
    ws.on("close", () => {
      activeCalls -= 1;
      clearTimeout(timer);
      clearTimeout(hardStop);
      clearInterval(heartbeat);
      game?.hangUp();
      if (game) {
        // A verdict closes the case; otherwise keep where the caller got to, so they can call back and carry on.
        if (game.resolved) progress.clear(from);
        else if (game.found.size || game.questioned.size)
          progress.save(from, { caseId: game.case.id, found: [...game.found], questioned: [...game.questioned], elapsedMs: game.elapsedMs(), name: nameOf(callId) });
        // Lets the case board stop following this call and pick up the next one.
        board.push(callId, caseOfCall, { kind: "hungup" });
      }
      carried.delete(callId);
    });
  });

  http.listen(port);
  return { http, wss, port };
}

if (import.meta.main) {
  const { ClaudeBrain } = await import("./claude.ts");
  const minutes = Number(process.env.MAX_CALL_MINUTES);
  const { port } = startServer({
    brain: new ClaudeBrain(),
    publicHost: process.env.PUBLIC_HOST || undefined, // blank in .env means "use the request host"
    twilioAuthToken: process.env.TWILIO_AUTH_TOKEN || undefined,
    maxCalls: Number(process.env.MAX_CALLS) || undefined,
    maxCallMs: minutes > 0 ? minutes * 60_000 : undefined,
    callCode: process.env.CALL_CODE || undefined,
    recordCalls: process.env.RECORD_CALLS === "1",
    maxCallsPerDay: process.env.MAX_CALLS_PER_DAY ? Number(process.env.MAX_CALLS_PER_DAY) : undefined,
    leaders: new Leaders(process.env.LEADERBOARD_FILE || undefined),
    progress: new Progress(process.env.PROGRESS_FILE || new URL("../data/progress.json", import.meta.url).pathname),
  });
  console.log(`Dial-a-Mystery listening on :${port}. Point your Twilio number's voice webhook at https://<host>/twiml`);
  if (!process.env.TWILIO_AUTH_TOKEN) console.log("TWILIO_AUTH_TOKEN is not set: requests are not checked. Set it before sharing the number publicly.");
}
