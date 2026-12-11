import { test } from "node:test";
import assert from "node:assert/strict";
import { lighthouseCase } from "../src/case.ts";
import { cases, caseOfTheDay, findCase } from "../src/cases.ts";
import { Game, scoreGame, suspectNamedIn, suspectPrompt, type GameEvent, type Outbound } from "../src/game.ts";
import { ScriptedBrain } from "./helpers.ts";

function setup(queue: ConstructorParameters<typeof ScriptedBrain>[0] = [], idleMs = 0) {
  const sent: Outbound[] = [];
  const events: GameEvent[] = [];
  const brain = new ScriptedBrain(queue);
  const game = new Game(lighthouseCase, brain, {
    send: (m) => sent.push(m),
    onEvent: (e) => events.push(e),
    hangupDelayMs: () => 5,
    idleMs,
    speechMs: () => 0,
  });
  return { sent, events, brain, game };
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const lastToken = (sent: Outbound[]) => (sent.filter((m) => m.type === "text").at(-1) as { token: string }).token;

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
  assert.deepEqual(JSON.parse(end.handoffData), { solved: true, clues: 0, points: 100, rank: "Lucky Guess" });
});

test("wrong accusation loses", async () => {
  const { sent, game } = setup();
  await game.handle({ type: "dtmf", digit: "#" });
  await game.handle({ type: "dtmf", digit: "2" });
  assert.match((sent.at(-1) as { token: string }).token, /innocent/);
});

for (const c of cases) {
  test(`case "${c.id}" is well formed`, () => {
    assert.ok(c.suspects.some((s) => s.id === c.culpritId), "culprit is a suspect");
    const digits = c.suspects.map((s) => s.digit);
    assert.equal(new Set(digits).size, digits.length, "keypad digits are unique");
    for (const d of digits) assert.ok(!["0", "*", "#"].includes(d), "digits do not clash with menu keys");
    const clueIds = c.suspects.flatMap((s) => s.clues.map((cl) => cl.id));
    assert.equal(new Set(clueIds).size, clueIds.length, "clue ids are unique");
    for (const s of c.suspects) {
      const p = suspectPrompt(c, s);
      for (const cl of s.clues) assert.ok(p.includes(cl.id));
      assert.match(c.briefing, new RegExp(`Press ${s.digit} for`));
      // Each suspect only knows their own clues.
      for (const other of c.suspects) if (other !== s) for (const cl of other.clues) assert.ok(!p.includes(cl.note));
    }
    assert.doesNotMatch(JSON.stringify(c), /\u2014/, "no em dashes in spoken copy");
  });
}

// Google voices on Twilio's supported list (twilio.com/docs/voice/twiml/say/text-speech, checked 2026-12-06).
// An unsupported voice ends the call with error 64101, so every case must stick to these.
const TWILIO_GOOGLE_VOICES = new Set([
  ...["A", "C", "D", "E", "F", "G", "H", "I", "J"].map((v) => `en-US-Neural2-${v}`),
  "en-GB-Neural2-N",
  "en-GB-Neural2-O",
  ...["Aoede", "Kore", "Leda", "Zephyr", "Charon", "Fenrir", "Orus", "Puck"].flatMap((v) => [`en-US-Chirp3-HD-${v}`, `en-GB-Chirp3-HD-${v}`]),
]);

test("every voice in every case is one Twilio supports, in a matching language", () => {
  for (const c of cases) {
    for (const v of [c.operatorVoice, ...c.suspects.map((s) => s.voice)]) {
      assert.equal(v.provider, "Google");
      assert.ok(TWILIO_GOOGLE_VOICES.has(v.voice), `${c.id}: ${v.voice} is not on Twilio's list`);
      assert.ok(v.voice.startsWith(v.language), `${v.voice} matches ${v.language}`);
    }
  }
});

test("case lookup falls back to the default and rotates daily", () => {
  assert.equal(findCase("dead-air").id, "dead-air");
  assert.equal(findCase("nope").id, cases[0].id);
  assert.equal(findCase(undefined, cases[1]).id, cases[1].id);
  const ids = new Set([0, 1, 2, 3].map((d) => caseOfTheDay(new Date(d * 86_400_000)).id));
  assert.equal(ids.size, cases.length);
});

test("silence gets a nudge in the current suspect's voice, and speaking resets it", async () => {
  const { sent, events, game } = setup([], 30);
  await game.handle({ type: "dtmf", digit: "4" });
  await wait(45);
  assert.match(lastToken(sent), /Have I lost you/);
  assert.equal(events.filter((e) => e.kind === "nudge").length, 1);
  await game.handle({ type: "prompt", voicePrompt: "Still here.", last: true });
  await wait(15);
  assert.equal(events.filter((e) => e.kind === "nudge").length, 1);
  game.hangUp();
});

test("a silent line hangs up after two nudges", async () => {
  const { sent, game } = setup([], 10);
  await game.handle({ type: "dtmf", digit: "2" });
  await wait(80);
  assert.ok(game.ended);
  assert.equal(game.speaker, "operator");
  const end = sent.at(-1) as { type: string; handoffData: string };
  assert.equal(end.type, "end");
  assert.equal(JSON.parse(end.handoffData).reason, "idle");
});

test("the verdict reads out a score and rank, and the board gets it", async () => {
  const { sent, events, game } = setup([
    { tokens: ["Gale and a soaked coat."], toolCalls: [{ name: "reveal_clue", input: { clue_id: "hale-coat" } }] },
  ]);
  await game.handle({ type: "dtmf", digit: "3" });
  await game.handle({ type: "prompt", voicePrompt: "Who was outside?", last: true });
  await game.handle({ type: "dtmf", digit: "#" });
  await game.handle({ type: "dtmf", digit: "1" });
  assert.match(lastToken(sent), /Margaret Finch is innocent, and the real killer/);
  assert.match(lastToken(sent), /1 of 8 clues and questioned 1 of 4 suspects/);
  const ended = events.find((e) => e.kind === "ended");
  assert.equal(ended?.score?.rank, "Rookie");
  assert.equal(ended?.score?.points, 15);
});

test("scoring ranks a thorough solve above a lucky guess", () => {
  const base = { totalClues: 8, totalSuspects: 4, questioned: 4, elapsedMs: 5 * 60000 };
  assert.equal(scoreGame({ ...base, solved: true, clues: 8 }).rank, "Chief Inspector");
  assert.equal(scoreGame({ ...base, solved: true, clues: 4 }).rank, "Detective Inspector");
  assert.equal(scoreGame({ ...base, solved: true, clues: 1 }).rank, "Lucky Guess");
  assert.equal(scoreGame({ ...base, solved: false, clues: 5 }).rank, "Desk Sergeant");
  assert.equal(scoreGame({ ...base, solved: true, clues: 8, elapsedMs: 15 * 60000 }).points, 195);
});

test("silence during and after the welcome briefing gets the operator's nudge", async () => {
  const { sent, game } = setup([], 10);
  game.begin("short greeting");
  await wait(25);
  assert.match(lastToken(sent), /Press 1 to 4 to call a suspect/);
  game.hangUp();
});

test("the operator knows who has been questioned, for hints", async () => {
  const { brain, game } = setup([{ tokens: ["Try the captain."] }]);
  await game.handle({ type: "dtmf", digit: "4" });
  await game.handle({ type: "dtmf", digit: "0" });
  await game.handle({ type: "prompt", voicePrompt: "Any hints?", last: true });
  assert.match(brain.calls[0].system, /Professor Julian Hale, .*already questioned/);
  assert.match(brain.calls[0].system, /Captain Rosa Vega, .*not questioned yet/);
});

test("accuse by voice: the operator starts the accusation and a spoken name settles it", async () => {
  const { sent, game } = setup([{ tokens: [""], toolCalls: [{ name: "start_accusation", input: {} }] }]);
  await game.handle({ type: "prompt", voicePrompt: "I know who did it.", last: true });
  assert.ok(game.accusing);
  assert.match(lastToken(sent), /Say their name/);
  await game.handle({ type: "prompt", voicePrompt: "Hmm, let me think.", last: true });
  assert.match(lastToken(sent), /I need one name/);
  assert.ok(game.accusing);
  await game.handle({ type: "prompt", voicePrompt: "It was the professor!", last: true });
  assert.ok(game.ended);
  assert.match(lastToken(sent), /You got it/);
});

test("spoken accusations match names and titles, and back out on request", async () => {
  assert.equal(suspectNamedIn(lighthouseCase, "Captain Vega")?.id, "rosa");
  assert.equal(suspectNamedIn(lighthouseCase, "it was Dev")?.id, "dev");
  assert.equal(suspectNamedIn(lighthouseCase, "Margaret or Rosa"), undefined);
  assert.equal(suspectNamedIn(lighthouseCase, "the butler"), undefined);
  const { game } = setup();
  await game.handle({ type: "dtmf", digit: "#" });
  await game.handle({ type: "prompt", voicePrompt: "Actually, not yet.", last: true });
  assert.equal(game.accusing, false);
  assert.equal(game.ended, false);
  // Backing out with a name in the sentence still backs out instead of accusing that suspect.
  await game.handle({ type: "dtmf", digit: "#" });
  await game.handle({ type: "prompt", voicePrompt: "Never mind, let me talk to Dev first.", last: true });
  assert.equal(game.accusing, false);
  assert.equal(game.ended, false);
});

test("talking over a nudge does not overwrite the suspect's real answer", async () => {
  const { brain, game } = setup([{ tokens: ["Footprints on the stairs."] }, { tokens: ["Yes?"] }], 10);
  await game.handle({ type: "dtmf", digit: "2" });
  await game.handle({ type: "prompt", voicePrompt: "What did you see?", last: true });
  await wait(15); // nudge plays
  await game.handle({ type: "interrupt", utteranceUntilInterrupt: "Hello? Det" });
  await game.handle({ type: "prompt", voicePrompt: "Sorry, go on.", last: true });
  const h = brain.calls[1].history;
  assert.equal(h.at(-2)?.content, "Footprints on the stairs.");
  game.hangUp();
});

test("a reply cut off mid-stream is closed with last:true and kept as what was heard", async () => {
  const { sent, brain, game } = setup([{ tokens: ["One ", "two ", "three ", "four ", "five."] }, { tokens: ["Fine."] }]);
  await game.handle({ type: "dtmf", digit: "4" });
  const pending = game.handle({ type: "prompt", voicePrompt: "Where were you?", last: true });
  await wait(2);
  await game.handle({ type: "interrupt", utteranceUntilInterrupt: "One two" });
  await pending;
  const texts = sent.filter((m) => m.type === "text") as { token: string; last: boolean }[];
  assert.deepEqual(texts.at(-1), { type: "text", token: "", last: true });
  await game.handle({ type: "prompt", voicePrompt: "Answer me.", last: true });
  const roles = brain.calls[1].history.map((t) => t.role);
  assert.deepEqual(roles.slice(-3), ["user", "assistant", "user"]);
  assert.equal(brain.calls[1].history.at(-2)?.content, "One two...");
});

test("an unmapped key still leaves the silence timer running", async () => {
  const { events, game } = setup([], 10);
  await game.handle({ type: "dtmf", digit: "7" });
  await wait(15);
  assert.ok(events.some((e) => e.kind === "nudge"));
  game.hangUp();
});

test("blank replies are not stored, and an operator who does nothing says so", async () => {
  const { sent, brain, game } = setup([
    { tokens: ["\n\n"], toolCalls: [{ name: "connect_call", input: { suspect_id: "hail" } }] },
    { tokens: ["Who?"] },
  ]);
  await game.handle({ type: "prompt", voicePrompt: "Get me Hail", last: true });
  assert.match(lastToken(sent), /didn't catch that/);
  await game.handle({ type: "prompt", voicePrompt: "The professor.", last: true });
  for (const t of brain.calls[1].history) assert.ok(t.content.trim());
});

test("naming the victim in an accusation does not confuse it", () => {
  assert.equal(suspectNamedIn(lighthouseCase, "Hale killed Walter Finch")?.id, "hale");
});

test("a clue reported early and again in the final result lands once", async () => {
  const { events, game } = setup([{ tokens: ["Soaked coat, by my stove."], toolCalls: [{ name: "reveal_clue", input: { clue_id: "hale-coat" } }] }]);
  await game.handle({ type: "dtmf", digit: "3" });
  await game.handle({ type: "prompt", voicePrompt: "Anyone outside?", last: true });
  assert.ok(game.found.has("hale-coat"));
  assert.equal(events.filter((e) => e.kind === "clue").length, 1);
});

test("a clue revealed without a word is not counted, and the suspect asks again", async () => {
  const { sent, game } = setup([{ tokens: [""], toolCalls: [{ name: "reveal_clue", input: { clue_id: "hale-coat" } }] }]);
  await game.handle({ type: "dtmf", digit: "3" });
  await game.handle({ type: "prompt", voicePrompt: "Anyone outside?", last: true });
  assert.equal(game.found.size, 0);
  assert.match(lastToken(sent), /line cut out/);
});

test("the welcome says who you are, how to play, and names every suspect with a key", async () => {
  const { welcome } = await import("../src/case.ts");
  const { cases } = await import("../src/cases.ts");
  for (const c of cases) {
    const w = welcome(c);
    assert.match(w, /^Dial-a-Mystery\. You're the detective\./);
    assert.match(welcome(c, "Detective Ace Greer"), /^Dial-a-Mystery\. You're Detective Ace Greer\. Keep your eyes on the case board on your screen/);
    assert.match(w, /Just tell me who you want to talk to/);
    for (const s of c.suspects) assert.match(w, new RegExp(`${s.digit} for `));
    const before = `${c.title}. ${c.briefing}`.split(/\s+/).length;
    assert.ok(w.split(/\s+/).length <= before, `${c.id} welcome is longer than the old briefing`);
  }
});

test("each spoken reply reports one latency event, measured to its first token", async () => {
  const { events, game } = setup([{ tokens: ["The lamp ", "snapped off."] }, { tokens: ["No."] }]);
  await game.handle({ type: "dtmf", digit: "3" });
  await game.handle({ type: "prompt", voicePrompt: "What happened to the lamp?", last: true });
  await game.handle({ type: "prompt", voicePrompt: "Anything else?", last: true });
  const lat = events.filter((e) => e.kind === "latency");
  assert.equal(lat.length, 2);
  for (const e of lat) assert.ok(typeof e.ms === "number" && e.ms >= 0);
});
