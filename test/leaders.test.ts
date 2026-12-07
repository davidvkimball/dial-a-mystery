import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Leaders, codeName, dayOf } from "../src/leaders.ts";
import { lighthouseCase } from "../src/case.ts";
import { Game, type Outbound } from "../src/game.ts";
import { ScriptedBrain } from "./helpers.ts";

const game = (points: number) => ({ name: codeName(`CA${points}`), caseId: "c", caseTitle: "Case", points, rank: "Rookie", solved: points >= 100 });

test("code names are stable per call and never show the caller's number", () => {
  assert.equal(codeName("CA123"), codeName("CA123"));
  assert.match(codeName("CA123"), /^Detective [A-Z][a-z]+ [A-Z][a-z]+$/);
  assert.notEqual(codeName("CA123"), codeName("CA124"));
});

test("places rank by points, ties go to the earlier call, and the board is only today's", () => {
  let t = Date.UTC(2027, 0, 20, 20, 0); // noon Pacific
  const board = new Leaders(undefined, "America/Los_Angeles", () => t);
  assert.equal(board.add(game(120)), 1);
  t += 1000;
  assert.equal(board.add(game(150)), 1);
  t += 1000;
  assert.equal(board.add(game(120)), 3); // tie with the first, which called earlier
  assert.deepEqual(board.top(5).map((e) => e.points), [150, 120, 120]);
  t += 86_400_000; // next day
  assert.deepEqual(board.top(), []);
  assert.equal(board.add(game(10)), 1);
  assert.equal(dayOf(Date.UTC(2027, 0, 21, 7, 59)), "2027-01-20"); // 11:59 PM Pacific is still the 20th
});

test("the board survives a restart when a file is given", () => {
  const file = join(mkdtempSync(join(tmpdir(), "leaders-")), "board.json");
  const t = Date.now();
  new Leaders(file, "America/Los_Angeles", () => t).add(game(130));
  assert.equal(new Leaders(file, "America/Los_Angeles", () => t).top()[0].points, 130);
});

test("the verdict tells the caller their code name and place on today's board", async () => {
  const sent: Outbound[] = [];
  const g = new Game(lighthouseCase, new ScriptedBrain([]), {
    send: (m) => sent.push(m),
    hangupDelayMs: () => 5,
    idleMs: 0,
    speechMs: () => 0,
    placeOnBoard: () => ({ name: "Detective Velvet Finch", place: 2 }),
  });
  await g.handle({ type: "dtmf", digit: "#" });
  await g.handle({ type: "dtmf", digit: "4" });
  const said = sent.filter((m) => m.type === "text").map((m) => (m as { token: string }).token).join("");
  assert.match(said, /You go on today's board as Detective Velvet Finch, number 2 today\./);
});

test("a wrong accusation is not put on the board", async () => {
  const sent: Outbound[] = [];
  let recorded = 0;
  const g = new Game(lighthouseCase, new ScriptedBrain([]), {
    send: (m) => sent.push(m),
    hangupDelayMs: () => 5,
    idleMs: 0,
    speechMs: () => 0,
    placeOnBoard: () => { recorded += 1; return { name: "Detective Ace Rook", place: 1 }; },
  });
  await g.handle({ type: "dtmf", digit: "#" });
  await g.handle({ type: "dtmf", digit: "1" });
  const said = sent.filter((m) => m.type === "text").map((m) => (m as { token: string }).token).join("");
  assert.equal(recorded, 0);
  assert.doesNotMatch(said, /today's board/);
});
