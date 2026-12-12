import { test } from "node:test";
import assert from "node:assert/strict";
import { lighthouseCase } from "../src/case.ts";
import { Game, callName, type GameEvent, type Outbound } from "../src/game.ts";
import { twiml } from "../src/server.ts";
import { ScriptedBrain } from "./helpers.ts";

function setup() {
  const sent: Outbound[] = [];
  const events: GameEvent[] = [];
  const brain = new ScriptedBrain([]);
  const game = new Game(lighthouseCase, brain, { send: (m) => sent.push(m), onEvent: (e) => events.push(e), hangupDelayMs: () => 5, idleMs: 0, speechMs: () => 0 });
  return { sent, events, brain, game };
}

test("from a suspect, asking for the operator or another suspect by voice puts you through", async () => {
  const { brain, game } = setup();
  await game.handle({ type: "dtmf", digit: "1" });
  assert.equal(game.speaker, "margaret");
  await game.handle({ type: "prompt", voicePrompt: "Put me through to Professor Hale.", last: true } as never);
  assert.equal(game.speaker, "hale");
  await game.handle({ type: "prompt", voicePrompt: "Operator, please.", last: true } as never);
  assert.equal(game.speaker, "operator");
  await game.handle({ type: "dtmf", digit: "1" });
  await game.handle({ type: "prompt", voicePrompt: "Operator, put me through to Professor Hale.", last: true } as never);
  assert.equal(game.speaker, "hale", "a named suspect goes straight through, not via the operator");
  assert.equal(brain.calls.length, 0, "navigation never waits on the model");
});

test("asking to accuse from any line goes straight to the accusation, and a name in the same breath settles it", async () => {
  const { brain, game } = setup();
  await game.handle({ type: "dtmf", digit: "1" });
  await game.handle({ type: "prompt", voicePrompt: "Operator, I'm ready to make an accusation.", last: true } as never);
  assert.ok(game.accusing, "not a plain transfer to the operator");
  await game.handle({ type: "dtmf", digit: "0" });
  await game.handle({ type: "prompt", voicePrompt: "My accusation is it was Professor Hale.", last: true } as never);
  assert.ok(game.ended);
  await game.handle({ type: "dtmf", digit: "1" }).catch(() => {});
  assert.equal(brain.calls.length, 0, "never waits on the model");
});

test("a suspect asked about accusations is still just asked", async () => {
  const { brain, game } = setup();
  await game.handle({ type: "dtmf", digit: "1" });
  await game.handle({ type: "prompt", voicePrompt: "Did anyone accuse you of anything?", last: true } as never);
  assert.equal(game.accusing, false);
  assert.equal(brain.calls.length, 1);
});

test("a suspect mentioning someone is not a transfer: only a request to talk moves the call", async () => {
  const { brain, game } = setup();
  await game.handle({ type: "dtmf", digit: "1" });
  await game.handle({ type: "prompt", voicePrompt: "Where was Professor Hale at nine?", last: true } as never);
  assert.equal(game.speaker, "margaret");
  await game.handle({ type: "prompt", voicePrompt: "Did you talk to Professor Hale last night?", last: true } as never);
  assert.equal(game.speaker, "margaret");
  await game.handle({ type: "prompt", voicePrompt: "Can I talk to you about Professor Hale?", last: true } as never);
  await game.handle({ type: "prompt", voicePrompt: "Did the operator call?", last: true } as never);
  assert.equal(game.speaker, "margaret");
  assert.equal(brain.calls.length, 4);
  await game.handle({ type: "prompt", voicePrompt: "I’d like to speak with Professor Hale.", last: true } as never);
  assert.equal(game.speaker, "hale");
});

test("callbacks use a natural name, and the verdict can't be talked over", async () => {
  assert.equal(callName("Captain Rosa Vega"), "Captain Vega");
  assert.equal(callName("Professor Julian Hale"), "Professor Hale");
  assert.equal(callName("Margaret Finch"), "Margaret");
  const { sent, game } = setup();
  await game.handle({ type: "dtmf", digit: "#" });
  await game.handle({ type: "dtmf", digit: "4" });
  const verdict = sent.filter((m) => m.type === "text").at(-1) as { interruptible?: boolean; token: string };
  assert.match(verdict.token, /You got it/);
  assert.equal(verdict.interruptible, false);
});

test("TwiML gives speech recognition the suspects' names as hints", () => {
  const xml = twiml(lighthouseCase, "wss://x/relay");
  assert.match(xml, /hints="[^"]*Hale[^"]*"/);
  assert.match(xml, /hints="[^"]*Okafor[^"]*"/);
});

test("while accusing, a sentence that sounds like a transfer is still the accusation", async () => {
  const { sent, game } = setup();
  await game.handle({ type: "dtmf", digit: "1" });
  await game.handle({ type: "dtmf", digit: "#" });
  assert.ok(game.accusing);
  await game.handle({ type: "prompt", voicePrompt: "Put me through to Professor Hale.", last: true } as never);
  assert.ok(game.ended, "the spoken name settles the case");
  assert.match((sent.at(-1) as { token: string }).token, /You got it|innocent/);
});
