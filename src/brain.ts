// The model-facing interface. The game never talks to an LLM SDK directly,
// which keeps it testable with a scripted brain.

export interface Turn {
  role: "user" | "assistant";
  content: string;
}

export interface ToolSpec {
  name: string;
  description: string;
  input_schema: {
    type: "object";
    properties: Record<string, unknown>;
    required?: string[];
  };
}

export interface ToolCall {
  name: string;
  input: Record<string, unknown>;
}

export interface BrainRequest {
  system: string;
  history: Turn[];
  tools: ToolSpec[];
  signal: AbortSignal;
  onToken: (token: string) => void;
  /**
   * The caller must hear something this turn. If the model only calls tools
   * and says nothing, the brain should ask it to carry on and speak.
   */
  needsSpeech?: boolean;
  /** Called as soon as each tool call is complete, before the whole reply finishes. */
  onToolCall?: (call: ToolCall) => void;
}

export interface BrainResult {
  text: string;
  toolCalls: ToolCall[];
}

export interface Brain {
  respond(req: BrainRequest): Promise<BrainResult>;
}
