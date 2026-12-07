import { test } from "node:test";
import assert from "node:assert/strict";
import { ClaudeBrain, type StreamingClient } from "../src/claude.ts";

type Reply = { text: string; tool?: { name: string; input: object }; fail?: { status?: number; name?: string; afterText?: boolean } };

/** A stand-in for the Anthropic client that replays canned streamed replies. */
function fakeClient(replies: Reply[]) {
  const calls: any[] = [];
  const client: StreamingClient = {
    messages: {
      stream(params) {
        calls.push(structuredClone(params));
        const r = replies.shift()!;
        const listeners: Record<string, ((x: any) => void)[]> = { text: [], contentBlock: [] };
        return {
          on(event: string, listener: (x: any) => void) {
            listeners[event].push(listener);
            return this;
          },
          async finalMessage() {
            if (r.fail) {
              if (r.fail.afterText) for (const l of listeners.text) l(r.text);
              throw Object.assign(new Error("fake failure"), { status: r.fail.status, name: r.fail.name ?? "APIError" });
            }
            if (r.text) for (const l of listeners.text) l(r.text);
            const content: any[] = [];
            if (r.text) content.push({ type: "text", text: r.text, citations: null });
            if (r.tool) content.push({ type: "tool_use", id: "toolu_1", name: r.tool.name, input: r.tool.input });
            for (const block of content) for (const l of listeners.contentBlock) l(block);
            return { content, stop_reason: r.tool ? "tool_use" : "end_turn" };
          },
        };
      },
    },
  };
  return { client, calls };
}

const base = {
  system: "You are Rosa.",
  history: [{ role: "user" as const, content: "What happened to the lamp?" }],
  tools: [],
  signal: new AbortController().signal,
};

test("a suspect who only calls a tool is asked to speak, and both turns are kept", async () => {
  const { client, calls } = fakeClient([
    { text: "", tool: { name: "reveal_clue", input: { clue_id: "lamp-cut" } } },
    { text: "It snapped off, like someone threw the switch." },
  ]);
  const tokens: string[] = [];
  const early: string[] = [];
  const result = await new ClaudeBrain({ client, model: "test" }).respond({
    ...base,
    needsSpeech: true,
    onToken: (t) => tokens.push(t),
    onToolCall: (c) => early.push(c.name),
  });
  assert.deepEqual(early, ["reveal_clue"]);
  assert.equal(calls.length, 2);
  assert.equal(result.text, "It snapped off, like someone threw the switch.");
  assert.deepEqual(result.toolCalls, [{ name: "reveal_clue", input: { clue_id: "lamp-cut" } }]);
  assert.deepEqual(tokens, ["It snapped off, like someone threw the switch."]);
  // Tool calls are also reported as soon as they complete.
  const followUp = calls[1].messages;
  assert.equal(followUp.at(-2).role, "assistant");
  assert.equal(followUp.at(-1).content[0].type, "tool_result");
  assert.equal(followUp.at(-1).content[0].tool_use_id, "toolu_1");
});

test("text plus a tool call, or a silent operator transfer, needs no follow-up", async () => {
  const spoke = fakeClient([{ text: "Snapped off.", tool: { name: "reveal_clue", input: { clue_id: "lamp-cut" } } }]);
  await new ClaudeBrain({ client: spoke.client, model: "test" }).respond({ ...base, needsSpeech: true, onToken: () => {} });
  assert.equal(spoke.calls.length, 1);

  const transfer = fakeClient([{ text: "", tool: { name: "connect_call", input: { suspect_id: "hale" } } }]);
  const r = await new ClaudeBrain({ client: transfer.client, model: "test" }).respond({ ...base, onToken: () => {} });
  assert.equal(transfer.calls.length, 1);
  assert.equal(r.toolCalls[0].name, "connect_call");
});

const withTokens = () => ({ ...base, needsSpeech: true, onToken: (_t: string) => {}, onToolCall: () => {} });

test("an overloaded model is retried once, then the fallback model answers", async () => {
  const { client, calls } = fakeClient([
    { text: "", fail: { status: 529 } },
    { text: "", fail: { status: 503 } },
    { text: "Ask the captain." },
  ]);
  const brain = new ClaudeBrain({ client, model: "main", fallbackModel: "backup", retryDelayMs: 0 });
  const r = await brain.respond(withTokens() as any);
  assert.equal(r.text, "Ask the captain.");
  assert.deepEqual(calls.map((c) => c.model), ["main", "main", "backup"]);
});

test("no retry once words have reached the caller, or for errors that won't get better", async () => {
  const spoke = fakeClient([{ text: "Well, I", fail: { status: 529, afterText: true } }, { text: "again" }]);
  await assert.rejects(new ClaudeBrain({ client: spoke.client, model: "m", fallbackModel: "f", retryDelayMs: 0 }).respond(withTokens() as any));
  assert.equal(spoke.calls.length, 1);
  const bad = fakeClient([{ text: "", fail: { status: 400 } }, { text: "x" }]);
  await assert.rejects(new ClaudeBrain({ client: bad.client, model: "m", fallbackModel: "f", retryDelayMs: 0 }).respond(withTokens() as any));
  assert.equal(bad.calls.length, 1);
  const off = fakeClient([{ text: "", fail: { status: 529 } }, { text: "", fail: { status: 529 } }, { text: "x" }]);
  await assert.rejects(new ClaudeBrain({ client: off.client, model: "m", fallbackModel: null, retryDelayMs: 0 }).respond(withTokens() as any));
  assert.equal(off.calls.length, 2);
});
