// Plays a scripted game through the real server and WebSocket protocol, with
// no phone and no API key, then screenshots the live case board with headless
// Chromium. Used for README and gallery images.
//
//   node scripts/board-snapshot.ts out.png [--mid]
//
// --mid stops before the accusation, so the board shows a game in progress.
import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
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
    tokens: ["Wet footprints on the stairs, at eleven! From the guest room side. The rain hadn't even hit the tower door yet."],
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
const chrome = spawn(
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
);
const code = await new Promise((r) => chrome.on("exit", r));
ws.close();
wss.close();
http.close();
console.log(code === 0 ? `Saved ${out}` : `chromium exited with ${code}`);
process.exit(code === 0 ? 0 : 1);
