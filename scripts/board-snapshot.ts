// Plays a scripted game through the real server and WebSocket protocol, with
// no phone and no API key, then screenshots the live case board with headless
// Chromium. Used for README and gallery images.
//
//   node scripts/board-snapshot.ts out.png [--mid] [--case dead-air]
//
// --mid stops before the accusation, so the board shows a game in progress.
// --case picks gull-point (default), dead-air or bake-off. SIZE=390x844 shoots a phone-sized board.
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { WebSocket } from "ws";
import { startServer } from "../src/server.ts";
import { ScriptedBrain } from "../test/helpers.ts";

const out = resolve(process.argv[2] ?? "board.png");
const mid = process.argv.includes("--mid");
const caseArg = process.argv.indexOf("--case");
const caseId = caseArg > 0 ? process.argv[caseArg + 1] : "gull-point";
// SIZE=WIDTHxHEIGHT sets the browser viewport (default 1920x940, a 1080p screen minus browser chrome).
const [W, H] = (process.env.SIZE ?? "1920x940").split("x").map(Number);

type Step = { digit: string; ask: string; reply: string; clue: string };
const scripts: Record<string, { steps: Step[]; culprit: string }> = {
  "gull-point": {
    culprit: "4",
    steps: [
      { digit: "3", ask: "What happened to the lamp last night?", reply: "Didn't fade, detective. It snapped off clean, like someone threw the switch by hand. No storm does that.", clue: "lamp-cut" },
      { digit: "", ask: "Was anyone else outside in the storm?", reply: "Only the professor. Hanging a coat by my stove at midnight, soaked through. Said he fancied a walk. In that gale.", clue: "hale-coat" },
      { digit: "4", ask: "Tell me about this book you're writing.", reply: "My publisher, I confess, paid rather handsomely in advance. The Merrow gold is the great untold story of this coast.", clue: "book-deal" },
      { digit: "", ask: "Did you go up the tower last night?", reply: "The tower? Never set foot in it. Though the lamp room does smell terribly of brass polish, doesn't it.", clue: "hale-slip" },
      { digit: "2", ask: "Did you see anything on the stairs around eleven?", reply: "The shed's right at the foot of the tower. At eleven I heard someone climbing those stairs, and after, there were wet footprints on them. From the guest room side.", clue: "wet-footprints" },
    ],
  },
  "dead-air": {
    culprit: "4",
    steps: [
      { digit: "1", ask: "What was Lou drinking?", reply: "Not his thermos, that sat in the break room all night. It was a Starlite Diner cup. Somebody brought it in.", clue: "diner-cup" },
      { digit: "", ask: "What was the big announcement?", reply: "Money going where it shouldn't, he said. He had me copy a ledger page.", clue: "announcement" },
      { digit: "2", ask: "Who came past your window after midnight?", reply: "Man in a camel coat, ten to one, carrying a diner cup. I figured it was a delivery.", clue: "camel-coat" },
      { digit: "", ask: "Who did you call after you found him?", reply: "Gil. One sixteen. He picked up on the first ring, wide awake, and walked in six minutes later. He lives forty minutes out.", clue: "first-ring" },
      { digit: "3", ask: "Did you see anyone at the diner?", reply: "Darling, the cook said Gil Mercer had just bought two coffees. One black, one cream and three sugars. Lou's order.", clue: "two-coffees" },
    ],
  },
  "bake-off": {
    culprit: "4",
    steps: [
      { digit: "2", ask: "What did you see behind the tent?", reply: "Honestly, there was a little bottle of peanut oil in the bin out back. I didn't think anything of it then.", clue: "peanut-oil" },
      { digit: "", ask: "Was anyone in the tent during the break?", reply: "Someone in white chef's whites, honestly. I only saw the back of the jacket.", clue: "chef-whites" },
      { digit: "3", ask: "Who decided the tasting order?", reply: "The order card was rewritten, plain as day. Somebody moved entry seven to the top so it was Bernard's first bite.", clue: "order-card" },
      { digit: "1", ask: "Tell me about your tart.", reply: "Entry seven, plated it myself at half past two, and I checked every ingredient card. That tart was nut free when it left my hands.", clue: "entry-seven" },
      { digit: "4", ask: "How did Bernard die, do you think?", reply: "Poor man. A few drops were all it took, I suppose. Such a dreadful thing.", clue: "celeste-slip" },
    ],
  },
};
const script = scripts[caseId];
if (!script) throw new Error(`no scripted game for case ${caseId}`);

const brain = new ScriptedBrain(script.steps.map((s) => ({ tokens: [s.reply], toolCalls: [{ name: "reveal_clue", input: { clue_id: s.clue } }] })));

const { http, wss } = startServer({ brain, publicHost: "localhost" }, 0);
await new Promise((r) => http.once("listening", r));
const port = (http.address() as { port: number }).port;

const ws = new WebSocket(`ws://127.0.0.1:${port}/relay`);
await new Promise((r) => ws.once("open", r));
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const send = async (msg: object) => {
  ws.send(JSON.stringify(msg));
  await pause(60);
};
const ask = (text: string) => send({ type: "prompt", voicePrompt: text, last: true });

await send({ type: "setup", callSid: "CAdemo", customParameters: { caseId } });
for (const step of script.steps) {
  if (step.digit) await send({ type: "dtmf", digit: step.digit });
  await ask(step.ask);
}
if (!mid) {
  await send({ type: "dtmf", digit: "#" });
  await send({ type: "dtmf", digit: script.culprit });
}
await pause(200);

const profile = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "board-snap-"));
// BROWSER=firefox uses headless Firefox over WebDriver BiDi instead, for
// machines where Chromium cannot start (for example inside a sandbox). It waits
// for the board's live events before the screenshot.
async function firefoxShot(): Promise<number> {
  const fox = spawn("firefox", ["--headless", "--no-remote", "--profile", profile, "--remote-debugging-port", "9223", "--width", String(W), "--height", String(H + 100)], { stdio: "ignore" });
  await pause(3000);
  const bidi = new globalThis.WebSocket("ws://127.0.0.1:9223/session");
  let id = 0;
  const waiting = new Map<number, (m: any) => void>();
  bidi.onmessage = (event) => {
    const msg = JSON.parse(String(event.data));
    waiting.get(msg.id)?.(msg);
  };
  const call = (method: string, params: object = {}) => new Promise<any>((done) => {
    id += 1;
    waiting.set(id, done);
    bidi.send(JSON.stringify({ id, method, params }));
  });
  await new Promise((done) => (bidi.onopen = done));
  await call("session.new", { capabilities: {} });
  const context = (await call("browsingContext.getTree")).result.contexts[0].context;
  await call("browsingContext.setViewport", { context, viewport: { width: W, height: H } });
  await call("browsingContext.navigate", { context, url: `http://127.0.0.1:${port}/`, wait: "complete" });
  await pause(2500);
  const shot = await call("browsingContext.captureScreenshot", { context });
  writeFileSync(out, Buffer.from(shot.result.data, "base64"));
  await call("session.end");
  bidi.close();
  fox.kill();
  return 0;
}

// BROWSER=firefox-screenshot uses Firefox's plain --screenshot mode (no WebDriver), which works where
// BiDi sessions hang: a wrapper page shows the board in an iframe and holds its load event open
// with an image answered after 3 s, so the board has drawn the game's live events by the shot.
async function firefoxPlainShot(): Promise<number> {
  const PIXEL = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64");
  const { createServer } = await import("node:http");
  const wrap = createServer((req, res) => {
    if (req.url === "/wait") { setTimeout(() => res.writeHead(200, { "content-type": "image/png" }).end(PIXEL), 3000); return; }
    res.writeHead(200, { "content-type": "text/html" }).end(
      `<!doctype html><style>html,body{margin:0;background:#000}iframe{border:0;width:${W}px;height:${H}px;display:block}img{position:absolute;width:1px;height:1px}</style>` +
      `<iframe src="http://127.0.0.1:${port}/"></iframe><img src="/wait">`,
    );
  });
  await new Promise<void>((done) => wrap.listen(0, "127.0.0.1", () => done()));
  const wport = (wrap.address() as { port: number }).port;
  const fox = spawn("firefox", ["--headless", "--no-remote", "--profile", profile, "--screenshot", out, `--window-size=${W},${H}`, `http://127.0.0.1:${wport}/`], {
    stdio: "ignore",
    env: { ...process.env, MOZ_DISABLE_CONTENT_SANDBOX: "1", HOME: profile },
  });
  const code = await new Promise<number>((done) => fox.on("exit", (c) => done(c ?? 1)));
  wrap.close();
  return code;
}

const code = process.env.BROWSER === "firefox-screenshot" ? await firefoxPlainShot() : process.env.BROWSER === "firefox" ? await firefoxShot() : await new Promise((r) => spawn(
  process.env.CHROMIUM ?? "chromium",
  [
    "--headless",
    "--no-sandbox",
    "--disable-gpu",
    "--hide-scrollbars",
    `--user-data-dir=${profile}`,
    `--window-size=${W},${H}`,
    "--virtual-time-budget=4000",
    `--screenshot=${out}`,
    `http://127.0.0.1:${port}/`,
  ],
  { stdio: "inherit" },
).on("exit", r));
ws.close();
wss.close();
http.close();
console.log(code === 0 ? `Saved ${out}` : `browser exited with ${code}`);
process.exit(code === 0 ? 0 : 1);
