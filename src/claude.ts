import Anthropic from "@anthropic-ai/sdk";
import type { Brain, BrainRequest, BrainResult, ToolCall } from "./brain.ts";

// Haiku keeps the gap between the caller finishing a sentence and the
// suspect starting to talk short. Override with CLAUDE_MODEL.
export const DEFAULT_MODEL = "claude-haiku-5-5";

export class ClaudeBrain implements Brain {
  private client: Anthropic;
  private model: string;

  constructor(opts: { apiKey?: string; model?: string } = {}) {
    this.client = new Anthropic({ apiKey: opts.apiKey ?? process.env.ANTHROPIC_API_KEY });
    this.model = opts.model ?? process.env.CLAUDE_MODEL ?? DEFAULT_MODEL;
  }

  async respond(req: BrainRequest): Promise<BrainResult> {
    const stream = this.client.messages.stream(
      {
        model: this.model,
        max_tokens: 400,
        system: req.system,
        messages: req.history.map((t) => ({ role: t.role, content: t.content })),
        tools: req.tools,
      },
      { signal: req.signal },
    );

    let text = "";
    stream.on("text", (delta: string) => {
      text += delta;
      req.onToken(delta);
    });

    const final = await stream.finalMessage();
    const toolCalls: ToolCall[] = [];
    for (const block of final.content) {
      if (block.type === "tool_use") {
        toolCalls.push({ name: block.name, input: (block.input ?? {}) as Record<string, unknown> });
      }
    }
    return { text, toolCalls };
  }
}
