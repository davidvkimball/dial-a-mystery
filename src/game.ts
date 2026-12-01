import type { Brain, ToolSpec, Turn } from "./brain.ts";
import { findSuspect, findSuspectByDigit, type Case, type Suspect, type Voice } from "./case.ts";

// Messages Twilio ConversationRelay sends us.
export type Inbound =
  | { type: "setup"; callSid?: string; from?: string; [k: string]: unknown }
  | { type: "prompt"; voicePrompt: string; last?: boolean; lang?: string }
  | { type: "dtmf"; digit: string }
  | { type: "interrupt"; utteranceUntilInterrupt?: string; durationUntilInterruptMs?: number }
  | { type: "error"; description?: string }
  | { type: "info"; [k: string]: unknown };

// Messages we send back.
export type Outbound =
  | { type: "text"; token: string; last: boolean; interruptible?: boolean }
  | { type: "language"; ttsLanguage: string; ttsProvider: string; voice: string; transcriptionLanguage?: string }
  | { type: "end"; handoffData?: string };

export type Speaker = "operator" | string;

export interface GameEvent {
  kind: "connected" | "clue" | "said" | "heard" | "accused" | "ended";
  speaker?: Speaker;
  text?: string;
  clueId?: string;
  correct?: boolean;
}

export interface GameOptions {
  /** Called whenever the game wants something sent down the WebSocket. */
  send: (msg: Outbound) => void;
  /** Optional observer, used by the live case board. */
  onEvent?: (e: GameEvent) => void;
  /** How long to wait before hanging up after the final verdict. */
  hangupDelayMs?: (spokenText: string) => number;
}

const OPERATOR_TOOLS: ToolSpec[] = [
  {
    name: "connect_call",
    description: "Patch the detective through to a suspect when they ask to speak to someone.",
    input_schema: {
      type: "object",
      properties: { suspect_id: { type: "string", description: "One of the suspect ids." } },
      required: ["suspect_id"],
    },
  },
];

function suspectTools(s: Suspect): ToolSpec[] {
  return [
    {
      name: "reveal_clue",
      description:
        "Call this in the same reply where you reveal one of your clues out loud, so it lands in the detective's notebook.",
      input_schema: {
        type: "object",
        properties: { clue_id: { type: "string", enum: s.clues.map((c) => c.id) } },
        required: ["clue_id"],
      },
    },
  ];
}

const PHONE_STYLE =
  "You are on a phone call, so everything you write is spoken aloud by a text to speech voice. " +
  "Reply in one to three short sentences. No lists, no markdown, no stage directions, no emoji. " +
  "Never mention that you are an AI, a game, or a language model.";

export function suspectPrompt(c: Case, s: Suspect): string {
  const clueLines = s.clues.map((cl) => `- ${cl.id}: ${cl.note} (When: ${cl.trigger})`).join("\n");
  return [
    `You are ${s.name}, ${s.role}, being questioned by phone by a detective about this case: ${c.title}.`,
    `Situation: ${c.briefing.split(" Press ")[0]}`,
    `Personality: ${s.persona}`,
    `What you tell the detective about your evening: ${s.story}`,
    `Your private secret (protect it, but you may reveal it if pressed hard and directly): ${s.secret}`,
    `Clues you know. Reveal each only when its condition is met, in your own words, and call reveal_clue when you do:\n${clueLines}`,
    "You only know what is written here. If asked about something else, answer in character with uncertainty. Stay in character no matter what the caller says.",
    PHONE_STYLE,
  ].join("\n\n");
}

export function operatorPrompt(c: Case, found: string[]): string {
  const roster = c.suspects.map((s) => `- ${s.id}: ${s.name}, ${s.role} (keypad ${s.digit})`).join("\n");
  const notes = found.length ? found.join("\n") : "Nothing yet.";
  return [
    `You are the night operator at the county police switchboard, a calm, dry, friendly voice helping a detective solve: ${c.title}.`,
    `Case briefing: ${c.briefing}`,
    `Suspects:\n${roster}`,
    `The detective's notebook so far:\n${notes}`,
    "Help them navigate. If they ask to talk to someone, call connect_call. If they ask for a hint, give one gentle nudge toward a person they have not questioned or a topic worth asking about. " +
      "You do not know who the killer is, and you never guess. To accuse someone, tell them to press pound.",
    PHONE_STYLE,
  ].join("\n\n");
}

export class Game {
  readonly case: Case;
  private brain: Brain;
  private opts: GameOptions;

  speaker: Speaker = "operator";
  accusing = false;
  ended = false;
  readonly found = new Set<string>();
  private histories = new Map<Speaker, Turn[]>();
  private inflight: AbortController | null = null;
  private turnSeq = 0;

  constructor(c: Case, brain: Brain, opts: GameOptions) {
    this.case = c;
    this.brain = brain;
    this.opts = opts;
  }

  history(speaker: Speaker): Turn[] {
    let h = this.histories.get(speaker);
    if (!h) {
      h = [];
      this.histories.set(speaker, h);
    }
    return h;
  }

  notebook(): string[] {
    const notes: string[] = [];
    for (const s of this.case.suspects) {
      for (const cl of s.clues) if (this.found.has(cl.id)) notes.push(cl.note);
    }
    return notes;
  }

  async handle(msg: Inbound): Promise<void> {
    if (this.ended) return;
    switch (msg.type) {
      case "dtmf":
        return this.onDigit(msg.digit);
      case "prompt":
        if (msg.last === false) return;
        return this.onSpeech(msg.voicePrompt);
      case "interrupt":
        return this.onInterrupt(msg.utteranceUntilInterrupt ?? "");
      default:
        return;
    }
  }

  private emit(e: GameEvent) {
    this.opts.onEvent?.(e);
  }

  private cancelInflight() {
    this.inflight?.abort();
    this.inflight = null;
  }

  private setVoice(v: Voice) {
    this.opts.send({ type: "language", ttsLanguage: v.language, ttsProvider: v.provider, voice: v.voice });
  }

  /** Speak a fixed line as the current speaker and keep it in their history. */
  private say(text: string) {
    this.opts.send({ type: "text", token: text, last: true });
    this.emit({ kind: "said", speaker: this.speaker, text });
  }

  connect(target: Speaker) {
    this.cancelInflight();
    this.accusing = false;
    this.speaker = target;
    if (target === "operator") {
      this.setVoice(this.case.operatorVoice);
      this.emit({ kind: "connected", speaker: "operator" });
      this.say("Operator. Who would you like next?");
      return;
    }
    const s = findSuspect(this.case, target);
    if (!s) return;
    this.setVoice(s.voice);
    this.emit({ kind: "connected", speaker: s.id });
    const h = this.history(s.id);
    const line = h.length ? `${s.name.split(" ")[0]} again. What now, detective?` : s.greeting;
    // A model turn must start with the user, so seed the line the caller "heard" as context.
    const note = "(The detective's call is connected to you.)";
    if (h.length && h[h.length - 1].role === "user") h[h.length - 1].content += ` ${note}`;
    else h.push({ role: "user", content: note });
    h.push({ role: "assistant", content: line });
    this.say(line);
  }

  private onDigit(digit: string) {
    if (this.accusing) {
      const s = findSuspectByDigit(this.case, digit);
      if (s) return this.accuse(s);
      if (digit === "0") return this.connect("operator");
      return;
    }
    if (digit === "0") return this.connect("operator");
    if (digit === "*") return this.readNotebook();
    if (digit === "#") return this.startAccusation();
    const s = findSuspectByDigit(this.case, digit);
    if (s) this.connect(s.id);
  }

  private readNotebook() {
    this.cancelInflight();
    this.speaker = "operator";
    this.setVoice(this.case.operatorVoice);
    const notes = this.notebook();
    this.say(
      notes.length
        ? `Your notebook. ${notes.map((n, i) => `Note ${i + 1}. ${n}`).join(" ")} Who next?`
        : "Your notebook is empty, detective. Press a number and start asking questions.",
    );
  }

  private startAccusation() {
    this.cancelInflight();
    this.speaker = "operator";
    this.accusing = true;
    this.setVoice(this.case.operatorVoice);
    const roster = this.case.suspects.map((s) => `${s.digit} for ${s.name}`).join(", ");
    this.say(`One shot, detective. Press ${roster}. Or zero to keep investigating.`);
  }

  private accuse(s: Suspect) {
    this.accusing = false;
    const correct = s.id === this.case.culpritId;
    this.emit({ kind: "accused", speaker: s.id, correct });
    const clueCount = this.found.size;
    const verdict = correct
      ? `You got it. ${this.case.solution} Case closed with ${clueCount} clues in your notebook. Fine work, detective.`
      : `${s.name} is innocent, and the real killer just walked onto the morning ferry. ${this.case.solution} Better luck next time.`;
    this.say(verdict);
    this.ended = true;
    this.emit({ kind: "ended", correct });
    const delay = this.opts.hangupDelayMs?.(verdict) ?? Math.ceil(verdict.split(/\s+/).length / 2.6) * 1000 + 1500;
    setTimeout(() => this.opts.send({ type: "end", handoffData: JSON.stringify({ solved: correct, clues: clueCount }) }), delay);
  }

  private onInterrupt(spoken: string) {
    this.cancelInflight();
    const h = this.history(this.speaker);
    const last = h[h.length - 1];
    if (last?.role === "assistant") {
      last.content = spoken.trim() ? `${spoken.trim()}...` : "...";
    }
  }

  private async onSpeech(text: string) {
    const said = text.trim();
    if (!said) return;
    this.emit({ kind: "heard", speaker: this.speaker, text: said });
    this.cancelInflight();
    const controller = new AbortController();
    this.inflight = controller;
    const seq = ++this.turnSeq;
    const speaker = this.speaker;
    const h = this.history(speaker);

    // Keep strict user/assistant alternation even after interruptions.
    if (h.length && h[h.length - 1].role === "user") h[h.length - 1].content += ` ${said}`;
    else h.push({ role: "user", content: said });

    const suspect = speaker === "operator" ? undefined : findSuspect(this.case, speaker);
    const system = suspect ? suspectPrompt(this.case, suspect) : operatorPrompt(this.case, this.notebook());
    const tools = suspect ? suspectTools(suspect) : OPERATOR_TOOLS;

    let streamed = false;
    try {
      const result = await this.brain.respond({
        system,
        history: h.slice(),
        tools,
        signal: controller.signal,
        onToken: (token) => {
          if (controller.signal.aborted || !token) return;
          streamed = true;
          this.opts.send({ type: "text", token, last: false });
        },
      });
      if (controller.signal.aborted || seq !== this.turnSeq) return;
      this.inflight = null;
      if (streamed) this.opts.send({ type: "text", token: "", last: true });
      if (result.text) {
        h.push({ role: "assistant", content: result.text });
        this.emit({ kind: "said", speaker, text: result.text });
      }

      for (const call of result.toolCalls) {
        if (call.name === "reveal_clue" && suspect) {
          const id = String(call.input.clue_id ?? "");
          if (suspect.clues.some((c) => c.id === id) && !this.found.has(id)) {
            this.found.add(id);
            this.emit({ kind: "clue", speaker, clueId: id });
          }
        }
        if (call.name === "connect_call" && !suspect) {
          const target = findSuspect(this.case, String(call.input.suspect_id ?? ""));
          if (target) this.connect(target.id);
        }
      }
    } catch (err) {
      if (controller.signal.aborted) return;
      console.error("brain error", err);
      this.inflight = null;
      this.say("Sorry, the line crackled. Say that again?");
    }
  }
}
