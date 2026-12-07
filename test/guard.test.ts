import { test } from "node:test";
import assert from "node:assert/strict";
import { WebSocket } from "ws";
import { startServer } from "../src/server.ts";
import { checkRelayToken, issueRelayToken, twilioSignature, validTwilioRequest } from "../src/guard.ts";
import { ScriptedBrain } from "./helpers.ts";

const TOKEN = "12345";

test("signature matches Twilio's documented example", () => {
  const url = "https://mycompany.com/myapp.php?foo=1&bar=2";
  const params = { CallSid: "CA1234567890ABCDE", Caller: "+12349013030", Digits: "1234", From: "+12349013030", To: "+18005551212" };
  assert.equal(twilioSignature(TOKEN, url, params), "0/KCTR6DLpKmkAf8muzZqo1nDgQ=");
  assert.equal(validTwilioRequest(TOKEN, url, params, "0/KCTR6DLpKmkAf8muzZqo1nDgQ="), true);
  assert.equal(validTwilioRequest(TOKEN, url, { ...params, Digits: "9" }, "0/KCTR6DLpKmkAf8muzZqo1nDgQ="), false);
  assert.equal(validTwilioRequest(TOKEN, url, params, undefined), false);
});

test("relay tokens expire and cannot be forged", () => {
  const t = issueRelayToken("secret", 60_000, 1_000);
  assert.equal(checkRelayToken("secret", t, 2_000), true);
  assert.equal(checkRelayToken("secret", t, 62_000), false, "expired");
  assert.equal(checkRelayToken("other", t, 2_000), false, "wrong secret");
  const [exp, nonce, mac] = t.split(".");
  assert.equal(checkRelayToken("secret", `${Number(exp) + 999999}.${nonce}.${mac}`, 2_000), false, "tampered expiry");
  assert.equal(checkRelayToken("secret", null), false);
  assert.equal(checkRelayToken("secret", "a.b"), false);
});

async function boot(opts: Partial<Parameters<typeof startServer>[0]> = {}) {
  const brain = new ScriptedBrain([{ tokens: ["Evening."] }, { tokens: ["Evening."] }, { tokens: ["Evening."] }]);
  const server = startServer({ brain, publicHost: "dial.example.com", twilioAuthToken: TOKEN, ...opts }, 0);
  await new Promise((r) => server.http.once("listening", r));
  const port = (server.http.address() as { port: number }).port;
  return { ...server, port, close: () => (server.wss.close(), server.http.close()) };
}

async function signedPost(port: number, path: string, form: Record<string, string>) {
  const sig = twilioSignature(TOKEN, `https://dial.example.com${path}`, form);
  return fetch(`http://127.0.0.1:${port}${path}`, { method: "POST", headers: { "x-twilio-signature": sig }, body: new URLSearchParams(form) });
}

const opened = (ws: WebSocket) =>
  new Promise<{ open: boolean; code?: number }>((resolve) => {
    ws.once("open", () => resolve({ open: true }));
    ws.once("unexpected-response", (_req, res) => resolve({ open: false, code: res.statusCode }));
    ws.once("error", () => {});
  });

test("with an auth token: unsigned webhooks are refused and the socket needs the TwiML token", async () => {
  const s = await boot();
  try {
    assert.equal((await fetch(`http://127.0.0.1:${s.port}/twiml?case=dead-air`, { method: "POST", body: "CallSid=CA1" })).status, 403);
    assert.equal((await fetch(`http://127.0.0.1:${s.port}/ended`, { method: "POST", body: "CallSid=CA1" })).status, 403);
    const res = await signedPost(s.port, "/twiml?case=dead-air", { CallSid: "CA1", From: "+15555550100" });
    assert.equal(res.status, 200);
    const xml = await res.text();
    const relay = xml.match(/url="wss:\/\/dial\.example\.com(\/relay\?token=[^"]+)"/)?.[1];
    assert.ok(relay, xml);
    assert.match(xml, /dead air/i);
    assert.equal((await signedPost(s.port, "/ended", { CallSid: "CA1", HandoffData: "{}" })).status, 200);

    const stranger = new WebSocket(`ws://127.0.0.1:${s.port}/relay`);
    assert.deepEqual(await opened(stranger), { open: false, code: 401 });
    const forged = new WebSocket(`ws://127.0.0.1:${s.port}/relay?token=1.2.3`);
    assert.deepEqual(await opened(forged), { open: false, code: 401 });

    // If the query string were dropped, a signed handshake still gets in.
    const signedOnly = new WebSocket(`ws://127.0.0.1:${s.port}/relay`, { headers: { "x-twilio-signature": twilioSignature(TOKEN, "wss://dial.example.com/relay", {}) } });
    assert.deepEqual(await opened(signedOnly), { open: true });
    signedOnly.close();
    const badSig = new WebSocket(`ws://127.0.0.1:${s.port}/relay`, { headers: { "x-twilio-signature": "nope" } });
    assert.deepEqual(await opened(badSig), { open: false, code: 401 });

    const twilio = new WebSocket(`ws://127.0.0.1:${s.port}${relay!.replace(/&amp;/g, "&")}`);
    assert.deepEqual(await opened(twilio), { open: true });
    twilio.close();
  } finally {
    s.close();
  }
});

test("call cap: extra callers hear busy, and the line frees up after hang-up", async () => {
  const s = await boot({ maxCalls: 1 });
  try {
    const first = await (await signedPost(s.port, "/twiml", { CallSid: "CA1" })).text();
    const relay = first.match(/url="wss:\/\/dial\.example\.com([^"]+)"/)![1].replace(/&amp;/g, "&");
    const ws = new WebSocket(`ws://127.0.0.1:${s.port}${relay}`);
    await opened(ws);
    ws.send(JSON.stringify({ type: "setup", callSid: "CA1" }));
    await new Promise((r) => setTimeout(r, 30));
    const busy = await (await signedPost(s.port, "/twiml", { CallSid: "CA2" })).text();
    assert.match(busy, /busy/);
    assert.match(busy, /<Say voice="Google\.[^"]+">You've reached Dial-a-Mystery/);
    assert.doesNotMatch(busy, /ConversationRelay/);
    // A second socket is refused too, even with a valid token.
    const extra = new WebSocket(`ws://127.0.0.1:${s.port}${relay}`);
    assert.deepEqual(await opened(extra), { open: false, code: 503 });
    ws.close();
    await new Promise((r) => setTimeout(r, 50));
    assert.match(await (await signedPost(s.port, "/twiml", { CallSid: "CA3" })).text(), /ConversationRelay/);
  } finally {
    s.close();
  }
});

test("long calls end politely in the operator's voice", async () => {
  const s = await boot({ twilioAuthToken: undefined, maxCallMs: 80 });
  try {
    const ws = new WebSocket(`ws://127.0.0.1:${s.port}/relay`);
    await opened(ws);
    const got: any[] = [];
    ws.on("message", (d) => got.push(JSON.parse(d.toString())));
    ws.send(JSON.stringify({ type: "setup", callSid: "CA9" }));
    ws.send(JSON.stringify({ type: "dtmf", digit: "2" }));
    await new Promise((r) => setTimeout(r, 200));
    const spoken = got.filter((m) => m.type === "text").map((m) => m.token).join("");
    assert.match(spoken, /out of time on this line/);
    ws.close();
  } finally {
    s.close();
  }
});

test("callers ringing at the same moment cannot slip past the cap", async () => {
  const s = await boot({ maxCalls: 1 });
  try {
    const [a, b] = await Promise.all([signedPost(s.port, "/twiml", { CallSid: "CA1" }), signedPost(s.port, "/twiml", { CallSid: "CA2" })]);
    const both = [await a.text(), await b.text()];
    assert.equal(both.filter((x) => /ConversationRelay/.test(x)).length, 1);
    assert.equal(both.filter((x) => /busy/.test(x)).length, 1);
  } finally {
    s.close();
  }
});

test("signature check copes with a proxy host list and an explicit :443", async () => {
  const s = await boot({ publicHost: undefined });
  try {
    const form = { CallSid: "CA1" };
    const sig = twilioSignature(TOKEN, "https://dial.example.com:443/twiml", form);
    const res = await fetch(`http://127.0.0.1:${s.port}/twiml`, {
      method: "POST",
      headers: { "x-twilio-signature": sig, "x-forwarded-host": "dial.example.com, internal.proxy" },
      body: new URLSearchParams(form),
    });
    assert.equal(res.status, 200);
    assert.match(await res.text(), /wss:\/\/dial\.example\.com\/relay\?token=/);
  } finally {
    s.close();
  }
});
