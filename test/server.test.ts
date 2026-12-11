import { test } from "node:test";
import assert from "node:assert/strict";
import { WebSocket } from "ws";
import { portraitUrl, startServer } from "../src/server.ts";
import { ScriptedBrain } from "./helpers.ts";

test("TwiML points ConversationRelay at the relay socket, and the socket speaks the protocol", async () => {
  const brain = new ScriptedBrain([{ tokens: ["Evening, ", "detective."] }]);
  const { http, wss } = startServer({ brain, publicHost: "example.ngrok.app" }, 0);
  await new Promise((r) => http.once("listening", r));
  const port = (http.address() as { port: number }).port;
  try {
    const xml = await (await fetch(`http://127.0.0.1:${port}/twiml`, { method: "POST" })).text();
    assert.match(xml, /<ConversationRelay url="wss:\/\/example\.ngrok\.app\/relay"/);
    assert.match(xml, /dtmfDetection="true"/);
    assert.match(xml, /<Connect action="https:\/\/example\.ngrok\.app\/ended">/);
    const done = await (
      await fetch(`http://127.0.0.1:${port}/ended`, { method: "POST", body: new URLSearchParams({ CallSid: "CA1", HandoffData: '{"solved":true}' }) })
    ).text();
    assert.match(done, /<Response><Hangup\/><\/Response>/);
    assert.doesNotMatch(xml, /&(?!amp;|lt;|gt;|quot;|apos;)/);

    const board = await (await fetch(`http://127.0.0.1:${port}/`)).text();
    assert.match(board, /case board/);
    assert.match(board, /today's best detectives/);
    assert.deepEqual(await (await fetch(`http://127.0.0.1:${port}/leaders.json`)).json(), []);

    const ws = new WebSocket(`ws://127.0.0.1:${port}/relay`);
    await new Promise((r) => ws.once("open", r));
    const got: any[] = [];
    ws.on("message", (d) => got.push(JSON.parse(d.toString())));
    ws.send(JSON.stringify({ type: "setup", callSid: "CA123", from: "+15555550100" }));
    ws.send(JSON.stringify({ type: "dtmf", digit: "2" }));
    ws.send(JSON.stringify({ type: "prompt", voicePrompt: "Where were you at eleven?", last: true }));
    await new Promise((r) => setTimeout(r, 150));
    ws.close();
    assert.equal(got[0].type, "language");
    assert.match(got[1].token, /Dev here/);
    assert.equal(got.at(-1).last, true);
    assert.equal(got.filter((m) => m.type === "text" && !m.last).map((m) => m.token).join(""), "Evening, detective.");
  } finally {
    wss.close();
    http.close();
  }
});

test("a board opened mid-call catches up on the call so far", async () => {
  const brain = new ScriptedBrain([]);
  const { http, wss } = startServer({ brain, publicHost: "example.ngrok.app" }, 0);
  await new Promise((r) => http.once("listening", r));
  const port = (http.address() as { port: number }).port;
  const ws = new WebSocket(`ws://127.0.0.1:${port}/relay`);
  const ws2 = new WebSocket(`ws://127.0.0.1:${port}/relay`);
  const ws2Open = new Promise((r) => ws2.once("open", r));
  try {
    await new Promise((r) => ws.once("open", r));
    ws.send(JSON.stringify({ type: "setup", callSid: "CA42" }));
    ws.send(JSON.stringify({ type: "dtmf", digit: "2" }));
    await new Promise((r) => setTimeout(r, 20));
    // A second caller in between must not push the first call out of the replay.
    await ws2Open;
    ws2.send(JSON.stringify({ type: "setup", callSid: "CA43" }));
    ws2.send(JSON.stringify({ type: "dtmf", digit: "3" }));
    await new Promise((r) => setTimeout(r, 20));
    ws.send(JSON.stringify({ type: "dtmf", digit: "1" }));
    await new Promise((r) => setTimeout(r, 50));
    const ctrl = new AbortController();
    const res = await fetch(`http://127.0.0.1:${port}/events`, { signal: ctrl.signal });
    const reader = res.body!.getReader();
    let text = "";
    while (!(text.includes('"callId":"CA43"') && /"callId":"CA42"[^\n]*"speaker":"margaret"/.test(text))) text += new TextDecoder().decode((await reader.read()).value);
    ctrl.abort();
    await reader.cancel().catch(() => {});
    assert.match(text, /"callId":"CA42","caseId":"gull-point","kind":"connected","speaker":"margaret"/);
    // CA42's first suspect, called before CA43 rang, is still in the replay.
    assert.ok(text.indexOf('"callId":"CA42"') < text.indexOf('"callId":"CA43"'));
  } finally {
    ws.close();
    ws2.close();
    wss.close();
    http.closeAllConnections();
    http.close();
  }
});

test("the webhook picks a case, and the call plays the case named in its setup parameters", async () => {
  const brain = new ScriptedBrain([]);
  const { http, wss } = startServer({ brain, publicHost: "example.ngrok.app" }, 0);
  await new Promise((r) => http.once("listening", r));
  const port = (http.address() as { port: number }).port;
  let ws: WebSocket | undefined;
  try {
    const xml = await (await fetch(`http://127.0.0.1:${port}/twiml?case=dead-air`, { method: "POST" })).text();
    assert.match(xml, /welcomeGreeting="Dial-a-Mystery\. You&apos;re the detective\. Dead Air at 1340 AM\./);
    assert.match(xml, /<Parameter name="caseId" value="dead-air" \/><\/ConversationRelay>/);
    const json = await (await fetch(`http://127.0.0.1:${port}/case.json?case=dead-air`)).json();
    assert.equal(json.suspects[1].name, "Ray Dunn");
    assert.equal(JSON.stringify(json).includes("secret"), false);

    ws = new WebSocket(`ws://127.0.0.1:${port}/relay`);
    await new Promise((r) => ws!.once("open", r));
    const got: any[] = [];
    ws.on("message", (d) => got.push(JSON.parse(d.toString())));
    ws.send(JSON.stringify({ type: "setup", callSid: "CA9", customParameters: { caseId: "dead-air" } }));
    ws.send(JSON.stringify({ type: "dtmf", digit: "2" }));
    await new Promise((r) => setTimeout(r, 50));
    assert.match(got[1].token, /Ray, control room/);
  } finally {
    ws?.close();
    wss.close();
    http.close();
  }
});

test("portraits: case.json names each suspect's portrait file when there is one, and the route serves only plain image names", async () => {
  assert.equal(portraitUrl(["bake-off-celeste.jpg", "operator.png"], "bake-off-celeste"), "/portraits/bake-off-celeste.jpg");
  assert.equal(portraitUrl(["bake-off-celeste.jpg", "operator.png"], "operator"), "/portraits/operator.png");
  assert.equal(portraitUrl(["bake-off-celeste.jpg"], "bake-off-theo"), null);

  const { http, wss } = startServer({ brain: new ScriptedBrain([]), publicHost: "example.ngrok.app" }, 0);
  await new Promise((r) => http.once("listening", r));
  const port = (http.address() as { port: number }).port;
  try {
    const json = await (await fetch(`http://127.0.0.1:${port}/case.json?case=bake-off`)).json();
    assert.ok("operatorPortrait" in json);
    for (const s of json.suspects) assert.ok(s.portrait === null || s.portrait === `/portraits/bake-off-${s.id}.jpg` || /^\/portraits\/bake-off-[a-z]+\.(png|webp)$/.test(s.portrait));
    assert.equal((await fetch(`http://127.0.0.1:${port}/portraits/nobody-here.jpg`)).status, 404);
    assert.equal((await fetch(`http://127.0.0.1:${port}/portraits/..%2Fsrc%2Fserver.ts`)).status, 404);
    assert.equal((await fetch(`http://127.0.0.1:${port}/portraits/x.svg`)).status, 404);
  } finally {
    wss.close();
    http.close();
  }
});
