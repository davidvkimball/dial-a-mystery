// Plays a scripted game through the real server and WebSocket protocol, with
// no phone and no API key, then screenshots the live case board with headless
// Chromium. Used for README and gallery images.
//
//   node scripts/board-snapshot.ts out.png [--mid]
//
// --mid stops before the accusation, so the board shows a game in progress.
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { WebSocket } from "ws";
import { startServer } from "../src/server.ts";
import { ScriptedBrain } from "../test/helpers.ts";

const out = resolve(process.argv[2] ?? "board.png");
const mid = process.argv.includes("--mid");

const brain = new ScriptedBrain([
  {
    tokens: ["Didn't fade, detective. It snapped off clean, like someone threw the switch by hand. No storm does that."],
    toolCalls: [{ name: "reveal_clue", input: { clue_id: "lamp-cut" } }],
  },
  {
    tokens: ["Only the professor. Hanging a coat by my stove at midnight, soaked through. Said he fancied a walk. In that gale."],
    toolCalls: [{ name: "reveal_clue", input: { clue_id: "hale-coat" } }],
  },
  {
    tokens: ["My publisher, I confess, paid rather handsomely in advance. The Merrow gold is the great untold story of this coast."],
    toolCalls: [{ name: "reveal_clue", input: { clue_id: "book-deal" } }],
  },
  {
    tokens: ["The tower? Never set foot in it. Though the lamp room does smell terribly of brass polish, doesn't it."],
    toolCalls: [{ name: "reveal_clue", input: { clue_id: "hale-slip" } }],
  },
  {
    tokens: ["The shed's right at the foot of the tower. At eleven I heard someone climbing those stairs, and after, there were wet footprints on them. From the guest room side."],
    toolCalls: [{ name: "reveal_clue", input: { clue_id: "wet-footprints" } }],
  },
]);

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

await send({ type: "setup", callSid: "CAdemo" });
await send({ type: "dtmf", digit: "3" });
await ask("What happened to the lamp last night?");
await ask("Was anyone else outside in the storm?");
await send({ type: "dtmf", digit: "4" });
await ask("Tell me about this book you're writing.");
await ask("Did you go up the tower last night?");
await send({ type: "dtmf", digit: "2" });
await ask("Did you see anything on the stairs around eleven?");
if (!mid) {
  await send({ type: "dtmf", digit: "#" });
  await send({ type: "dtmf", digit: "4" });
}
await pause(200);

const profile = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "board-snap-"));
// BROWSER=firefox uses headless Firefox over WebDriver BiDi instead, for
// machines where Chromium cannot start (for example inside a sandbox). It waits
// for the board's live events before the screenshot.
async function firefoxShot(): Promise<number> {
  const fox = spawn("firefox", ["--headless", "--no-remote", "--profile", profile, "--remote-debugging-port", "9223", "--width", "1600", "--height", "1100"], { stdio: "ignore" });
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
  await call("browsingContext.setViewport", { context, viewport: { width: 1600, height: 1000 } });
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
      `<!doctype html><style>html,body{margin:0;background:#000}iframe{border:0;width:1600px;height:1000px;display:block}img{position:absolute;width:1px;height:1px}</style>` +
      `<iframe src="http://127.0.0.1:${port}/"></iframe><img src="/wait">`,
    );
  });
  await new Promise<void>((done) => wrap.listen(0, "127.0.0.1", () => done()));
  const wport = (wrap.address() as { port: number }).port;
  const fox = spawn("firefox", ["--headless", "--no-remote", "--profile", profile, "--screenshot", out, "--window-size=1600,1000", `http://127.0.0.1:${wport}/`], {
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
    "--window-size=1600,1000",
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
