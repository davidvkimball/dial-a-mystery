import Anthropic from "@anthropic-ai/sdk";
import type { Brain, BrainRequest, BrainResult, ToolCall } from "./brain.ts";

// Haiku keeps the gap between the caller finishing a sentence and the
// suspect starting to talk short. Override with CLAUDE_MODEL.
export const DEFAULT_MODEL = "claude-haiku-5-5";
// Tried once if the main model is overloaded or erroring before it says a word.
// Override with FALLBACK_MODEL; set it to "none" to turn the fallback off.
export const DEFAULT_FALLBACK_MODEL = "claude-sonnet-5-5";

/** Errors worth one more try: overload, rate limit, server errors, dropped connections. Never a caller hang-up. */
export function retryable(err: unknown): boolean {
  const e = err as { name?: string; status?: number; type?: string; error?: { type?: string; error?: { type?: string } } } | null;
  if (!e || e.name === "AbortError" || e.name === "APIUserAbortError") return false;
  // Overload can also arrive as an error event inside a 200 stream, with no status.
  const kind = e.type ?? e.error?.error?.type ?? e.error?.type;
  if (kind === "overloaded_error" || kind === "api_error" || kind === "rate_limit_error") return true;
  if (typeof e.status !== "number") return e.name === "APIConnectionError" || e.name === "APIConnectionTimeoutError";
  return [408, 409, 429, 500, 502, 503, 504, 529].includes(e.status);
}

type MessageParam = Anthropic.MessageParam;

/** The slice of the SDK the brain uses, so tests can stand in for the API. */
export interface StreamingClient {
  messages: {
    stream(
      params: Anthropic.MessageStreamParams,
      options?: { signal?: AbortSignal },
    ): {
      on(event: "text", listener: (delta: string) => void): unknown;
      on(event: "contentBlock", listener: (block: Anthropic.ContentBlock) => void): unknown;
      finalMessage(): Promise<Pick<Anthropic.Message, "content" | "stop_reason">>;
    };
  };
}

export class ClaudeBrain implements Brain {
  private client: StreamingClient;
  private model: string;
  private fallback: string | null;
  private retryDelayMs: number;

  constructor(opts: { apiKey?: string; model?: string; fallbackModel?: string | null; client?: StreamingClient; retryDelayMs?: number } = {}) {
    this.client = opts.client ?? new Anthropic({ apiKey: opts.apiKey ?? process.env.ANTHROPIC_API_KEY, maxRetries: 0 });
    // Empty values (a blank line in .env) mean "use the default".
    this.model = opts.model || process.env.CLAUDE_MODEL || DEFAULT_MODEL;
    const fb = opts.fallbackModel !== undefined ? opts.fallbackModel : (process.env.FALLBACK_MODEL || DEFAULT_FALLBACK_MODEL);
    this.fallback = fb && fb !== "none" && fb !== this.model ? fb : null;
    this.retryDelayMs = opts.retryDelayMs ?? 300;
  }

  async respond(req: BrainRequest): Promise<BrainResult> {
    const messages: MessageParam[] = req.history.map((t) => ({ role: t.role, content: t.content }));
    const toolCalls: ToolCall[] = [];
    let text = "";

    // At most one follow-up: if the model only called a tool, hand back the
    // tool results and let it say its line.
    for (let round = 0; round < 2; round++) {
      // A failure before the caller has heard anything this turn gets one retry on the
      // same model, then one try on the fallback model. Once words have gone out, a
      // retry would repeat them, so the error goes up and the game covers it.
      const attempts = [this.model, this.model, ...(this.fallback ? [this.fallback] : [])];
      let final: Pick<Anthropic.Message, "content" | "stop_reason"> | null = null;
      for (let a = 0; a < attempts.length && !final; a++) {
        let spoke = false;
        try {
          const stream = this.client.messages.stream(
            { model: attempts[a], max_tokens: 400, system: req.system, messages, tools: req.tools },
            { signal: req.signal },
          );
          stream.on("text", (delta: string) => {
            spoke = true;
            text += delta;
            req.onToken(delta);
          });
          stream.on("contentBlock", (block: Anthropic.ContentBlock) => {
            if (block.type === "tool_use") req.onToolCall?.({ name: block.name, input: (block.input ?? {}) as Record<string, unknown> });
          });
          final = await stream.finalMessage();
        } catch (err) {
          if (spoke || text || a === attempts.length - 1 || !retryable(err) || req.signal?.aborted) throw err;
          if (a === 0) await new Promise((r) => setTimeout(r, this.retryDelayMs));
        }
      }
      if (!final) throw new Error("no reply from Claude");

      const results: Anthropic.ToolResultBlockParam[] = [];
      for (const block of final.content) {
        if (block.type === "tool_use") {
          toolCalls.push({ name: block.name, input: (block.input ?? {}) as Record<string, unknown> });
          results.push({ type: "tool_result", tool_use_id: block.id, content: "Done. Now say your reply out loud to the detective." });
        }
      }
      const silent = !text.trim();
      if (!(req.needsSpeech && silent && final.stop_reason === "tool_use" && results.length)) break;
      // Empty or whitespace-only text blocks are rejected by the API, so drop them before echoing the turn back.
      const echoed = (final.content as Anthropic.ContentBlockParam[]).filter((b) => b.type !== "text" || b.text.trim());
      messages.push({ role: "assistant", content: echoed });
      messages.push({ role: "user", content: results });
    }
    return { text, toolCalls };
  }
}
