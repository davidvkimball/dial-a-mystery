import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WebSocket } from "ws";
import { Progress, KEEP_MS } from "../src/progress.ts";
import { codeName } from "../src/leaders.ts";
import { startServer } from "../src/server.ts";
import { ScriptedBrain } from "./helpers.ts";

const saved = { caseId: "gull-point", found: ["wet-footprints"], questioned: ["dev"], elapsedMs: 600_000, name: "Detective Ace Greer" };

test("progress: kept per caller, expires after a day, and never stores the phone number", () => {
  let now = 1_000_000;
  const dir = mkdtempSync(join(tmpdir(), "progress-"));
  const file = join(dir, "progress.json");
  const p = new Progress(file, () => now);
  p.save("+1 (555) 555-0100", saved);
  assert.equal(p.get("+15555550100")?.caseId, "gull-point");
  assert.equal(p.get("+15555550199"), undefined);
  assert.doesNotMatch(readFileSync(file, "utf8"), /5555550100/);
  // A fresh server reads the file back.
  assert.deepEqual(new Progress(file, () => now).get("+15555550100")?.found, ["wet-footprints"]);
  now += KEEP_MS + 1;
  assert.equal(p.get("+15555550100"), undefined);
  now = 1_000_000;
  p.clear("+15555550100");
  assert.equal(p.get("+15555550100"), undefined);
});

test("progress: withheld numbers share no progress", () => {
  const p = new Progress();
  for (const hidden of ["+266696687", "anonymous", "", undefined]) {
    p.save(hidden, saved);
    assert.equal(p.get(hidden), undefined);
  }
});

test("a caller who runs out of time calls back to the same case, clues, and name", async () => {
  const brain = new ScriptedBrain([
    { tokens: ["Footsteps on the stairs, and wet prints."], toolCalls: [{ name: "reveal_clue", input: { clue_id: "wet-footprints" } }] },
  ]);
  const progress = new Progress();
  const { http, wss } = startServer({ brain, publicHost: "example.ngrok.app", progress }, 0);
  await new Promise((r) => http.once("listening", r));
  const port = (http.address() as { port: number }).port;
  const call = async (callSid: string, steps: (ws: WebSocket) => void) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/relay`);
    await new Promise((r) => ws.once("open", r));
    const got: any[] = [];
    ws.on("message", (d) => got.push(JSON.parse(d.toString())));
    ws.send(JSON.stringify({ type: "setup", callSid, from: "+15555550100", customParameters: { caseId: "gull-point" } }));
    steps(ws);
    await new Promise((r) => setTimeout(r, 200));
    ws.close();
    await new Promise((r) => setTimeout(r, 50));
    return got.filter((m) => m.type === "text").map((m) => m.token).join("");
  };
  try {
    await call("CAfirst", (ws) => {
      ws.send(JSON.stringify({ type: "dtmf", digit: "2" }));
      ws.send(JSON.stringify({ type: "prompt", voicePrompt: "What did you hear at eleven?", last: true }));
    });
    assert.deepEqual(progress.get("+15555550100")?.found, ["wet-footprints"]);

    // Calling back: the webhook greets them by their first call's name, with no new briefing.
    const xml = await (
      await fetch(`http://127.0.0.1:${port}/twiml?case=dead-air`, { method: "POST", body: new URLSearchParams({ CallSid: "CAsecond", From: "+15555550100" }) })
    ).text();
    assert.match(xml, new RegExp(`Welcome back, ${codeName("CAfirst")}`));
    assert.match(xml, /still has 1 clue,/);
    assert.match(xml, /name="caseId" value="gull-point"/);

    const notebook = await call("CAsecond", (ws) => ws.send(JSON.stringify({ type: "dtmf", digit: "*" })));
    assert.match(notebook, /wet footprints/);
  } finally {
    wss.close();
    http.close();
  }
});
