// Let Claude play detective against a case, start to finish, with no phone.
// Use it to check a case is solvable and that suspects give up their clues.
//
//   node --env-file=.env scripts/playtest.ts [case-id] [runs]
//
// Prints each call's transcript summary and a solve rate at the end.
import type { Brain, Turn } from "../src/brain.ts";
import type { Case } from "../src/case.ts";
import { findCase } from "../src/cases.ts";
import { Game, type Score } from "../src/game.ts";

export interface PlaytestResult {
  solved: boolean;
  score?: Score;
  turns: number;
  transcript: string[];
}

function detectivePrompt(c: Case): string {
  return [
    "You are playing a murder mystery by phone, as the detective. Each message you receive is what you hear on the line.",
    "Reply with exactly one action:",
    "- To press a key, reply with only [press X], where X is a digit, * or #.",
    "- Otherwise, reply with one short question or sentence to say out loud.",
    "Question every suspect, follow up on anything suspicious, confront suspects with evidence, and press * to review your notebook if useful.",
    "When you are confident, press # and then the killer's number. You get one accusation.",
    `The case is "${c.title}".`,
  ].join("\n");
}

/** Play one full game. The detective is any Brain, so tests can script it. */
export async function playtest(c: Case, suspectsBrain: Brain, detective: Brain, maxTurns = 40): Promise<PlaytestResult> {
  let heard: string[] = [`${c.title}. ${c.briefing}`];
  let current = "";
  const result: PlaytestResult = { solved: false, turns: 0, transcript: [] };
  const game = new Game(c, suspectsBrain, {
    idleMs: 0,
    hangupDelayMs: () => 0,
    send: (m) => {
      if (m.type === "text") {
        current += m.token;
        if (m.last) {
          if (current.trim()) {
            heard.push(current.trim());
            result.transcript.push(`  ${current.trim()}`);
          }
          current = "";
        }
      }
    },
    onEvent: (e) => {
      if (e.kind === "connected") result.transcript.push(`[connected to ${e.speaker}]`);
      if (e.kind === "clue") result.transcript.push(`[clue: ${e.clueId}]`);
      if (e.kind === "ended") {
        result.solved = e.correct === true;
        result.score = e.score;
      }
    },
  });

  const history: Turn[] = [];
  for (let turn = 0; turn < maxTurns && !game.ended; turn++) {
    const input = heard.join("\n") || "(silence)";
    heard = [];
    if (history.length && history[history.length - 1].role === "user") history[history.length - 1].content += `\n${input}`;
    else history.push({ role: "user", content: input });
    const reply = await detective.respond({
      system: detectivePrompt(c),
      history: history.slice(),
      tools: [],
      signal: new AbortController().signal,
      onToken: () => {},
    });
    const action = reply.text.trim() || "Hello?";
    history.push({ role: "assistant", content: action });
    result.turns = turn + 1;
    const key = action.match(/\[press\s*([0-9*#])\]/i);
    if (key) {
      result.transcript.push(`> [${key[1]}]`);
      await game.handle({ type: "dtmf", digit: key[1] });
      // Anything said alongside the key press, like "[press 4] Hello, Professor", is spoken after it.
      const rest = action.replace(key[0], "").trim();
      if (rest && !game.ended) await game.handle({ type: "prompt", voicePrompt: rest, last: true });
    } else {
      result.transcript.push(`> ${action}`);
      await game.handle({ type: "prompt", voicePrompt: action, last: true });
    }
  }
  game.hangUp();
  return result;
}

if (import.meta.main) {
  const { ClaudeBrain } = await import("../src/claude.ts");
  const theCase = findCase(process.argv[2]);
  const runs = Number(process.argv[3] ?? 3);
  const suspects = new ClaudeBrain();
  const detective = new ClaudeBrain({ model: process.env.DETECTIVE_MODEL });
  let solved = 0;
  for (let i = 1; i <= runs; i++) {
    const r = await playtest(theCase, suspects, detective);
    if (r.solved) solved++;
    console.log(`\n=== ${theCase.id} run ${i}: ${r.solved ? "SOLVED" : "not solved"} in ${r.turns} turns ===`);
    console.log(r.transcript.join("\n"));
    if (r.score) console.log(`score: ${r.score.points} points, ${r.score.clues}/${r.score.totalClues} clues, rank ${r.score.rank}`);
  }
  console.log(`\n${theCase.id}: solved ${solved} of ${runs}`);
}
