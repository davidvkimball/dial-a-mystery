import { test } from "node:test";
import assert from "node:assert/strict";
import { lighthouseCase } from "../src/case.ts";
import { Game, suspectPrompt, type Outbound } from "../src/game.ts";
import { ScriptedBrain } from "./helpers.ts";

function setup(queue: ConstructorParameters<typeof ScriptedBrain>[0] = []) {
  const sent: Outbound[] = [];
  const brain = new ScriptedBrain(queue);
  const game = new Game(lighthouseCase, brain, { send: (m) => sent.push(m), hangupDelayMs: () => 5 });
  return { sent, brain, game };
}

test("pressing a digit switches the voice and plays the suspect greeting", async () => {
  const { sent, game } = setup();
  await game.handle({ type: "dtmf", digit: "3" });
  assert.equal(game.speaker, "rosa");
  assert.deepEqual(sent[0], { type: "language", ttsLanguage: "en-US", ttsProvider: "Google", voice: "en-US-Neural2-H" });
  assert.equal(sent[1].type, "text");
  assert.match((sent[1] as { token: string }).token, /Captain Vega/);
});

test("speech streams tokens then closes the turn, and clues land in the notebook", async () => {
  const { sent, brain, game } = setup([
    { tokens: ["The lamp ", "snapped off."], toolCalls: [{ name: "reveal_clue", input: { clue_id: "lamp-cut" } }] },
  ]);
  await game.handle({ type: "dtmf", digit: "3" });
  sent.length = 0;
  await game.handle({ type: "prompt", voicePrompt: "What happened to the lamp?", last: true });
  assert.deepEqual(sent, [
    { type: "text", token: "The lamp ", last: false },
    { type: "text", token: "snapped off.", last: false },
    { type: "text", token: "", last: true },
  ]);
  assert.ok(game.found.has("lamp-cut"));
  assert.equal(game.notebook().length, 1);
  // Suspect sees only their own secrets.
  assert.match(brain.calls[0].system, /Rosa Vega/);
  assert.doesNotMatch(brain.calls[0].system, /suitcase lining/);
  // History alternates and starts with the user.
  const roles = brain.calls[0].history.map((t) => t.role);
  assert.deepEqual(roles, ["user", "assistant", "user"]);
});

test("a suspect cannot reveal another suspect's clue", async () => {
  const { game } = setup([{ tokens: ["Hm."], toolCalls: [{ name: "reveal_clue", input: { clue_id: "hale-coat" } }] }]);
  await game.handle({ type: "dtmf", digit: "1" });
  await game.handle({ type: "prompt", voicePrompt: "Who was outside?", last: true });
  assert.equal(game.found.size, 0);
});

test("operator can patch the caller through by voice", async () => {
  const { game } = setup([{ tokens: ["Putting you through."], toolCalls: [{ name: "connect_call", input: { suspect_id: "hale" } }] }]);
  await game.handle({ type: "prompt", voicePrompt: "Get me the professor", last: true });
  assert.equal(game.speaker, "hale");
});

test("interrupt trims what the caller did not hear", async () => {
  const { brain, game } = setup([{ tokens: ["Long ", "speech ", "here."] }, { tokens: ["Fine."] }]);
  await game.handle({ type: "dtmf", digit: "4" });
  await game.handle({ type: "prompt", voicePrompt: "Where were you?", last: true });
  await game.handle({ type: "interrupt", utteranceUntilInterrupt: "Long speech" });
  await game.handle({ type: "prompt", voicePrompt: "Stop lecturing.", last: true });
  const h = brain.calls[1].history;
  assert.equal(h[h.length - 2].content, "Long speech...");
});

test("star reads the notebook, pound starts an accusation, right answer wins and hangs up", async () => {
  const { sent, game } = setup();
  await game.handle({ type: "dtmf", digit: "*" });
  assert.match((sent.at(-1) as { token: string }).token, /notebook is empty/);
  await game.handle({ type: "dtmf", digit: "#" });
  assert.ok(game.accusing);
  await game.handle({ type: "dtmf", digit: "4" });
  assert.ok(game.ended);
  assert.match((sent.at(-1) as { token: string }).token, /You got it/);
  await new Promise((r) => setTimeout(r, 20));
  const end = sent.at(-1) as { type: string; handoffData: string };
  assert.equal(end.type, "end");
  assert.deepEqual(JSON.parse(end.handoffData), { solved: true, clues: 0 });
});

test("wrong accusation loses", async () => {
  const { sent, game } = setup();
  await game.handle({ type: "dtmf", digit: "#" });
  await game.handle({ type: "dtmf", digit: "2" });
  assert.match((sent.at(-1) as { token: string }).token, /innocent/);
});

test("every suspect prompt lists its clues and the culprit is a suspect", () => {
  for (const s of lighthouseCase.suspects) {
    const p = suspectPrompt(lighthouseCase, s);
    for (const c of s.clues) assert.ok(p.includes(c.id));
  }
  assert.ok(lighthouseCase.suspects.some((s) => s.id === lighthouseCase.culpritId));
});
