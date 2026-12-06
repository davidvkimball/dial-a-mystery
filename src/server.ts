import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFile } from "node:fs/promises";
import { WebSocketServer, type WebSocket } from "ws";
import type { Case } from "./case.ts";
import { findCase } from "./cases.ts";
import { Game, type GameEvent, type Inbound } from "./game.ts";
import type { Brain } from "./brain.ts";

function escapeXml(s: string): string {
  return s.replace(/[<>&"']/g, (ch) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" })[ch]!);
}

export function twiml(c: Case, wsUrl: string, actionUrl?: string): string {
  const v = c.operatorVoice;
  return (
    `<?xml version="1.0" encoding="UTF-8"?>` +
    `<Response><Connect${actionUrl ? ` action="${escapeXml(actionUrl)}"` : ""}>` +
    `<ConversationRelay url="${escapeXml(wsUrl)}" welcomeGreeting="${escapeXml(`${c.title}. ${c.briefing}`)}" ` +
    `ttsProvider="${v.provider}" voice="${v.voice}" language="${v.language}" ` +
    `dtmfDetection="true" interruptible="any" welcomeGreetingInterruptible="any">` +
    `<Parameter name="caseId" value="${escapeXml(c.id)}" />` +
    `</ConversationRelay></Connect></Response>`
  );
}

export interface ServerOptions {
  brain: Brain;
  publicHost?: string;
  /** Case used when the webhook does not name one. Defaults to the CASE env var, then the first case. */
  case?: Case;
}

/**
 * Live case board: every connected browser gets every game event.
 * It also keeps the latest call's events, so a board opened or refreshed
 * mid-call catches up straight away.
 */
class Board {
  private clients = new Set<ServerResponse>();
  private recent: string[] = [];
  private recentCall = "";
  add(res: ServerResponse) {
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
    res.write(": connected\n\n");
    for (const data of this.recent) res.write(data);
    this.clients.add(res);
    res.on("close", () => this.clients.delete(res));
  }
  push(callId: string, caseId: string, e: GameEvent) {
    const data = `data: ${JSON.stringify({ callId, caseId, ...e })}\n\n`;
    if (callId !== this.recentCall) {
      this.recentCall = callId;
      this.recent = [];
    }
    if (this.recent.length < 500) this.recent.push(data);
    for (const c of this.clients) c.write(data);
  }
}

export function startServer(opts: ServerOptions, port = Number(process.env.PORT ?? 8080)) {
  const defaultCase = opts.case ?? findCase(process.env.CASE);
  const board = new Board();

  const http = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    if (url.pathname === "/twiml") {
      const host = opts.publicHost ?? req.headers["x-forwarded-host"] ?? req.headers.host;
      res.writeHead(200, { "content-type": "text/xml" });
      res.end(twiml(findCase(url.searchParams.get("case"), defaultCase), `wss://${host}/relay`, `https://${host}/ended`));
      return;
    }
    if (url.pathname === "/ended") {
      // Twilio calls this when the ConversationRelay session ends, with our end message's handoffData.
      let body = "";
      for await (const chunk of req) body += chunk;
      const form = new URLSearchParams(body);
      const handoff = form.get("HandoffData");
      console.log(`call ${form.get("CallSid") ?? "?"} ended: ${handoff ?? form.get("SessionStatus") ?? "no handoff"}`);
      res.writeHead(200, { "content-type": "text/xml" });
      res.end(
        handoff
          ? `<?xml version="1.0" encoding="UTF-8"?><Response><Hangup/></Response>`
          : `<?xml version="1.0" encoding="UTF-8"?><Response><Say>Sorry, the line dropped. Please call back to keep investigating.</Say><Hangup/></Response>`,
      );
      return;
    }
    if (url.pathname === "/events") return board.add(res);
    if (url.pathname === "/case.json") {
      const theCase = findCase(url.searchParams.get("case"), defaultCase);
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          id: theCase.id,
          title: theCase.title,
          suspects: theCase.suspects.map((s) => ({
            id: s.id,
            digit: s.digit,
            name: s.name,
            role: s.role,
            clues: s.clues.map((c) => ({ id: c.id, note: c.note })),
          })),
        }),
      );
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

  const wss = new WebSocketServer({ server: http, path: "/relay" });
  wss.on("connection", (ws: WebSocket) => {
    let callId = `call-${Date.now().toString(36)}`;
    let game: Game | null = null;
    // The game starts on the setup message, which carries the caseId <Parameter> from the TwiML.
    const start = (caseId?: unknown) => {
      const theCase = findCase(typeof caseId === "string" ? caseId : undefined, defaultCase);
      const g = new Game(theCase, opts.brain, {
        send: (msg) => {
          if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
        },
        onEvent: (e) => board.push(callId, theCase.id, e),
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
        if (!game) {
          game = start(params?.caseId);
          game.begin();
        }
        return;
      }
      if (msg.type === "error") console.error("relay error:", msg.description);
      game ??= start();
      game.handle(msg).catch((err) => console.error(err));
    });
    ws.on("close", () => game?.hangUp());
  });

  http.listen(port);
  return { http, wss, port };
}

if (import.meta.main) {
  const { ClaudeBrain } = await import("./claude.ts");
  const { port } = startServer({ brain: new ClaudeBrain(), publicHost: process.env.PUBLIC_HOST });
  console.log(`Dial-a-Mystery listening on :${port}. Point your Twilio number's voice webhook at https://<host>/twiml`);
}
