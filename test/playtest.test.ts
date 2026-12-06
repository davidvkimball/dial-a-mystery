import { test } from "node:test";
import assert from "node:assert/strict";
import { lighthouseCase } from "../src/case.ts";
import { playtest } from "../scripts/playtest.ts";
import { ScriptedBrain } from "./helpers.ts";

test("the playtest harness drives a whole game from a detective's replies", async () => {
  const suspects = new ScriptedBrain([
    { tokens: ["Saw the professor's soaked coat by my stove."], toolCalls: [{ name: "reveal_clue", input: { clue_id: "hale-coat" } }] },
  ]);
  const detective = new ScriptedBrain([
    { tokens: ["[press 3]"] },
    { tokens: ["Was anyone outside in the storm?"] },
    { tokens: ["[press #]"] },
    { tokens: ["[press 4]"] },
  ]);
  const r = await playtest(lighthouseCase, suspects, detective);
  assert.equal(r.solved, true);
  assert.equal(r.turns, 4);
  assert.equal(r.score?.clues, 1);
  assert.ok(r.transcript.includes("[clue: hale-coat]"));
  // The detective first hears the briefing, then each reply.
  assert.match(detective.calls[0].history[0].content, /Gull Point/);
  assert.match(detective.calls[2].history.at(-1)!.content, /soaked coat/);
});
