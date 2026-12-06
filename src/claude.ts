import Anthropic from "@anthropic-ai/sdk";
import type { Brain, BrainRequest, BrainResult, ToolCall } from "./brain.ts";

// Haiku keeps the gap between the caller finishing a sentence and the
// suspect starting to talk short. Override with CLAUDE_MODEL.
export const DEFAULT_MODEL = "claude-haiku-5-5";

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

  constructor(opts: { apiKey?: string; model?: string; client?: StreamingClient } = {}) {
    this.client = opts.client ?? new Anthropic({ apiKey: opts.apiKey ?? process.env.ANTHROPIC_API_KEY });
    this.model = opts.model ?? process.env.CLAUDE_MODEL ?? DEFAULT_MODEL;
  }

  async respond(req: BrainRequest): Promise<BrainResult> {
    const messages: MessageParam[] = req.history.map((t) => ({ role: t.role, content: t.content }));
    const toolCalls: ToolCall[] = [];
    let text = "";

    // At most one follow-up: if the model only called a tool, hand back the
    // tool results and let it say its line.
    for (let round = 0; round < 2; round++) {
      const stream = this.client.messages.stream(
        { model: this.model, max_tokens: 400, system: req.system, messages, tools: req.tools },
        { signal: req.signal },
      );
      stream.on("text", (delta: string) => {
        text += delta;
        req.onToken(delta);
      });
      stream.on("contentBlock", (block: Anthropic.ContentBlock) => {
        if (block.type === "tool_use") req.onToolCall?.({ name: block.name, input: (block.input ?? {}) as Record<string, unknown> });
      });
      const final = await stream.finalMessage();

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
