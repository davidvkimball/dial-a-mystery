import { test } from "node:test";
import assert from "node:assert/strict";
import { startServer } from "../src/server.ts";
import { DailyCap, codeHeard, heardDigits } from "../src/gate.ts";
import { ScriptedBrain } from "./helpers.ts";

test("the code is heard typed, spoken as digits, or spoken as words", () => {
  assert.equal(heardDigits({ Digits: "4821" }), "4821");
  assert.equal(heardDigits({ SpeechResult: "4821." }), "4821");
  assert.equal(heardDigits({ SpeechResult: "4 8 2 1" }), "4821");
  assert.equal(heardDigits({ SpeechResult: "Four eight two one." }), "4821");
  assert.ok(codeHeard({ SpeechResult: "The code is 4821, I think." }, "4821"));
  assert.ok(codeHeard({ Digits: "4821#" }, "4821"));
  assert.ok(!codeHeard({ Digits: "4812" }, "4821"));
  assert.ok(!codeHeard({}, "4821"));
});

test("the daily cap counts cases per Pacific day and resets at midnight", () => {
  let now = new Date("2027-01-26T07:00:00Z"); // Jan 25, 11 PM Pacific
  const cap = new DailyCap(2, () => now);
  assert.ok(!cap.full());
  cap.take();
  cap.take();
  assert.ok(cap.full());
  now = new Date("2027-01-26T08:30:00Z"); // Jan 26, 12:30 AM Pacific
  assert.ok(!cap.full());
  assert.ok(!new DailyCap(0).full());
});

test("with a code set, callers get three tries, then the case, or a polite goodbye", async () => {
  const { http, wss } = startServer({ brain: new ScriptedBrain([]), publicHost: "example.ngrok.app", callCode: "4821", maxCallsPerDay: 1 }, 0);
  await new Promise((r) => http.once("listening", r));
  const port = (http.address() as { port: number }).port;
  const post = async (path: string, form: Record<string, string> = {}) =>
    (await fetch(`http://127.0.0.1:${port}${path}`, { method: "POST", body: new URLSearchParams(form) })).text();
  try {
    const first = await post("/twiml?case=bake-off");
    assert.match(first, /<Gather input="dtmf speech" numDigits="4"/);
    assert.match(first, /actionOnEmptyResult="true"/);
    assert.match(first, /action="https:\/\/example\.ngrok\.app\/twiml\?case=bake-off&amp;tries=0"/);
    assert.match(first, /type the 4 digit code from the judging page, or just say it/);
    assert.doesNotMatch(first, /ConversationRelay/);

    const miss1 = await post("/twiml?case=bake-off&tries=0", { Digits: "1111" });
    assert.match(miss1, /that wasn't the code/);
    assert.match(miss1, /tries=1/);
    const silent = await post("/twiml?case=bake-off&tries=1");
    assert.match(silent, /tries=2/);
    const out = await post("/twiml?case=bake-off&tries=2", { SpeechResult: "nine nine nine nine" });
    assert.match(out, /didn't get the code/);
    assert.match(out, /<Hangup\/>/);

    const ok = await post("/twiml?case=bake-off&tries=2", { SpeechResult: "Four eight two one." });
    assert.match(ok, /<ConversationRelay url="wss:\/\/example\.ngrok\.app\/relay"/);
    assert.match(ok, /<Parameter name="caseId" value="bake-off"/);

    const closed = await post("/twiml?case=bake-off&tries=0", { Digits: "4821" });
    assert.match(closed, /closed the case files for today/);
  } finally {
    wss.close();
    http.close();
  }
});
