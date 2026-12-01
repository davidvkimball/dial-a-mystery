import { test } from "node:test";
import assert from "node:assert/strict";
import { WebSocket } from "ws";
import { startServer } from "../src/server.ts";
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
    assert.doesNotMatch(xml, /&(?!amp;|lt;|gt;|quot;|apos;)/);

    const board = await (await fetch(`http://127.0.0.1:${port}/`)).text();
    assert.match(board, /case board/);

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
