import type { Brain, BrainRequest, BrainResult, ToolCall } from "../src/brain.ts";

export interface Scripted {
  tokens: string[];
  toolCalls?: ToolCall[];
}

/** A brain that replays canned replies and records what it was asked. */
export class ScriptedBrain implements Brain {
  calls: BrainRequest[] = [];
  private queue: Scripted[];
  constructor(queue: Scripted[]) {
    this.queue = queue;
  }
  async respond(req: BrainRequest): Promise<BrainResult> {
    this.calls.push(req);
    const next = this.queue.shift() ?? { tokens: ["..."] };
    for (const t of next.tokens) {
      if (req.signal.aborted) throw new Error("aborted");
      req.onToken(t);
      await new Promise((r) => setTimeout(r, 1));
    }
    for (const call of next.toolCalls ?? []) req.onToolCall?.(call);
    return { text: next.tokens.join(""), toolCalls: next.toolCalls ?? [] };
  }
}
