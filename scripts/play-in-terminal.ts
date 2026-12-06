// Play the case in a terminal with no phone and no Twilio account.
// Type to talk. Type a single key (1-4, 0, *, #) to press it on the keypad.
// Pick a case with: pnpm play dead-air
import { createInterface } from "node:readline/promises";
import { findCase } from "../src/cases.ts";
import { Game } from "../src/game.ts";
import { ClaudeBrain } from "../src/claude.ts";

const theCase = findCase(process.argv[2]);
const rl = createInterface({ input: process.stdin, output: process.stdout });
let done = false;
const game = new Game(theCase, new ClaudeBrain(), {
  send: (m) => {
    if (m.type === "text") process.stdout.write(m.last ? `${m.token}\n` : m.token);
    if (m.type === "language") process.stdout.write(`\n[voice: ${m.voice}] `);
    if (m.type === "end") done = true;
  },
  hangupDelayMs: () => 0,
  idleMs: 0,
});

console.log(`${theCase.title}\n${theCase.briefing}\n`);
while (!done) {
  const line = (await rl.question("> ")).trim();
  if (/^[0-9*#]$/.test(line)) await game.handle({ type: "dtmf", digit: line });
  else if (line) await game.handle({ type: "prompt", voicePrompt: line, last: true });
  if (game.ended) await new Promise((r) => setTimeout(r, 10));
}
rl.close();
