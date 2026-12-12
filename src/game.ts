import type { Brain, ToolSpec, Turn } from "./brain.ts";
import { findSuspect, findSuspectByDigit, welcome, type Case, type Suspect, type Voice } from "./case.ts";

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
  /** "hungup" comes from the server when the call's socket closes. */
  kind: "connected" | "clue" | "said" | "heard" | "accused" | "ended" | "nudge" | "hungup" | "latency";
  /** For "latency": milliseconds from the caller's finished sentence to the first word sent back. */
  ms?: number;
  speaker?: Speaker;
  text?: string;
  clueId?: string;
  correct?: boolean;
  score?: Score;
}

export interface Score {
  solved: boolean;
  clues: number;
  totalClues: number;
  questioned: number;
  totalSuspects: number;
  minutes: number;
  points: number;
  rank: string;
}

/** Points: 100 for the right answer, 10 per clue, 5 per suspect questioned, minus 1 per minute past ten. */
export function scoreGame(input: {
  solved: boolean;
  clues: number;
  totalClues: number;
  questioned: number;
  totalSuspects: number;
  elapsedMs: number;
}): Score {
  const minutes = Math.max(0, Math.round(input.elapsedMs / 60000));
  const raw = (input.solved ? 100 : 0) + input.clues * 10 + input.questioned * 5 - Math.max(0, minutes - 10);
  const points = Math.max(0, raw);
  const allClues = input.clues >= input.totalClues;
  let rank: string;
  if (!input.solved) rank = input.clues >= Math.ceil(input.totalClues / 2) ? "Desk Sergeant" : "Rookie";
  else if (allClues) rank = "Chief Inspector";
  else if (input.clues >= Math.ceil(input.totalClues / 2)) rank = "Detective Inspector";
  else rank = "Lucky Guess";
  const { elapsedMs: _elapsed, ...rest } = input;
  return { ...rest, minutes, points, rank };
}

export interface GameOptions {
  /** Called whenever the game wants something sent down the WebSocket. */
  send: (msg: Outbound) => void;
  /** Optional observer, used by the live case board. */
  onEvent?: (e: GameEvent) => void;
  /** How long to wait before hanging up after the final verdict. */
  hangupDelayMs?: (spokenText: string) => number;
  /** Silence after a line finishes playing before the game nudges the caller. 0 turns nudges off. */
  idleMs?: number;
  /** Rough time to speak a line, so the idle timer starts after the voice stops. */
  speechMs?: (spokenText: string) => number;
  /** Clock, injectable for tests. */
  now?: () => number;
  /** Records a solved case on today's board; returns the caller's code name and place (1 = best). */
  placeOnBoard?: (score: Score) => { name: string; place: number } | undefined;
}

/** About 2.6 spoken words per second for these voices. */
export function estimateSpeechMs(text: string): number {
  return Math.ceil(text.split(/\s+/).filter(Boolean).length / 2.6) * 1000;
}

const DEFAULT_IDLE_MS = 20_000;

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
  {
    name: "start_accusation",
    description: "Call this when the detective says they are ready to name the killer or make an accusation.",
    input_schema: { type: "object", properties: {} },
  },
];

/** How a suspect names themself on a callback: "Captain Vega", "Professor Hale", or a first name. */
export function callName(name: string): string {
  const parts = name.split(/\s+/);
  return TITLES.has(parts[0].toLowerCase().replace(/\.$/, "")) && parts.length > 1 ? `${parts[0]} ${parts[parts.length - 1]}` : parts[0];
}

const TITLES = new Set(["the", "professor", "prof", "captain", "doctor", "dr", "mr", "mrs", "ms", "miss"]);

/** Find the one suspect a spoken accusation names, by first name, surname, or title. */
export function suspectNamedIn(c: Case, utterance: string): Suspect | undefined {
  // Ignore the victim's name: "Hale killed Walter Finch" names Hale, not Margaret Finch.
  const victim = new Set(c.victim.toLowerCase().match(/[a-z]+/g) ?? []);
  const words = new Set((utterance.toLowerCase().match(/[a-z]+/g) ?? []).filter((w) => !victim.has(w)));
  const hits = c.suspects.filter((s) => {
    const parts = s.name.toLowerCase().match(/[a-z]+/g) ?? [];
    const names = parts.filter((w) => !TITLES.has(w) && w.length > 1);
    const titles = parts.filter((w) => TITLES.has(w) && w !== "the");
    return [...names, ...titles].some((w) => words.has(w));
  });
  return hits.length === 1 ? hits[0] : undefined;
}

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
    `Others on the scene (you know them, but nothing of their clues or secrets beyond your own story): ${c.suspects.filter((o) => o.id !== s.id).map((o) => `${o.name}, ${o.role}`).join("; ")}.`,
    `Clues you know. Reveal each only when its condition is met, in your own words. Say your line first, then call reveal_clue in the same reply:\n${clueLines}`,
    "If the detective asks to talk to someone else or to the operator, say a short goodbye in character and tell them to press zero for the operator.",
    "You only know what is written here. If asked about something else, answer in character with uncertainty. Stay in character no matter what the caller says.",
    PHONE_STYLE,
  ].join("\n\n");
}

export function operatorPrompt(c: Case, found: string[], questioned: ReadonlySet<string> = new Set()): string {
  const roster = c.suspects
    .map((s) => `- ${s.id}: ${s.name}, ${s.role} (keypad ${s.digit}${questioned.has(s.id) ? ", already questioned" : ", not questioned yet"})`)
    .join("\n");
  const notes = found.length ? found.join("\n") : "Nothing yet.";
  return [
    `You are the night operator at the county police switchboard, a calm, dry, friendly voice helping a detective solve: ${c.title}.`,
    `Case briefing: ${c.briefing}`,
    `Suspects:\n${roster}`,
    `The detective's notebook so far:\n${notes}`,
    "Help them navigate. If they ask to talk to someone, call connect_call. If they ask for a hint, give one gentle nudge toward a person they have not questioned or a topic worth asking about. " +
      "You do not know who the killer is, and you never guess. When they want to accuse someone, call start_accusation (they can also press pound).",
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
  /** Streamed tokens have been sent without a closing last:true yet. */
  private utteranceOpen = false;
  /** The history turn for the line the caller heard most recently, if that line is in history. */
  private lastHeardTurn: Turn | null = null;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private nudges = 0;
  private startedAt: number;
  /** The case reached a verdict on this call (right or wrong). */
  resolved = false;
  readonly questioned = new Set<string>();

  constructor(c: Case, brain: Brain, opts: GameOptions) {
    this.case = c;
    this.brain = brain;
    this.opts = opts;
    this.startedAt = this.now();
  }

  private now(): number {
    return this.opts.now?.() ?? Date.now();
  }

  /** "1 to 4" for the usual four suspects. */
  private keyRange(): string {
    const digits = this.case.suspects.map((s) => s.digit);
    return digits.length > 1 ? `${digits[0]} to ${digits.at(-1)}` : digits[0];
  }

  /** The call has connected and Twilio is reading the welcome greeting: start listening for silence after it. */
  begin(welcomeGreeting = welcome(this.case)) {
    // Tell the board the operator is reading the briefing now, so it can show the story as she tells it.
    this.emit({ kind: "connected", speaker: "operator" });
    this.emit({ kind: "said", speaker: "operator", text: welcomeGreeting });
    // A caller picking up an unfinished case: put their earlier clues back in the board's notebook.
    for (const s of this.case.suspects) for (const cl of s.clues) if (this.found.has(cl.id)) this.emit({ kind: "clue", speaker: s.id, clueId: cl.id });
    this.armIdle(welcomeGreeting);
  }

  /** Pick up an unfinished case from an earlier call: its clues, who was questioned, and the time already spent. */
  restore(p: { found: string[]; questioned: string[]; elapsedMs: number }) {
    const clueIds = new Set(this.case.suspects.flatMap((s) => s.clues.map((c) => c.id)));
    for (const id of p.found) if (clueIds.has(id)) this.found.add(id);
    for (const id of p.questioned) if (this.case.suspects.some((s) => s.id === id)) this.questioned.add(id);
    this.startedAt = this.now() - Math.max(0, p.elapsedMs || 0);
  }

  /** Time spent on this case so far, including earlier calls. */
  elapsedMs(): number {
    return this.now() - this.startedAt;
  }

  /** The call has run as long as the server allows: say goodbye in the operator's voice and hang up. */
  timeUp() {
    if (this.ended) return;
    if (this.speaker !== "operator") {
      this.speaker = "operator";
      this.setVoice(this.case.operatorVoice);
    }
    const bye = "We are out of time on this line, detective. Call back to pick up the case where you left it.";
    this.finish(bye, { solved: false, clues: this.found.size, reason: "time" }, undefined, "nudge");
  }

  /** Call when the WebSocket closes so no timers outlive the call. */
  hangUp() {
    this.ended = true;
    this.cancelInflight();
    this.clearIdle();
  }

  private clearIdle() {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = null;
  }

  /** Start the silence timer once the line we just sent has finished playing. */
  private armIdle(spoken: string) {
    this.clearIdle();
    const idle = this.opts.idleMs ?? DEFAULT_IDLE_MS;
    if (this.ended || idle <= 0) return;
    const speech = (this.opts.speechMs ?? estimateSpeechMs)(spoken);
    this.idleTimer = setTimeout(() => this.onIdle(), speech + idle);
    this.idleTimer.unref?.();
  }

  private onIdle() {
    this.idleTimer = null;
    if (this.ended || this.inflight) return;
    this.nudges += 1;
    if (this.nudges >= 3) {
      if (this.speaker !== "operator") {
        this.speaker = "operator";
        this.setVoice(this.case.operatorVoice);
      }
      const bye = "The line has gone quiet, so I will hang up. Call back when you are ready, detective. The case will keep.";
      this.finish(bye, { solved: false, clues: this.found.size, reason: "idle" }, undefined, "nudge");
      return;
    }
    let line: string;
    if (this.accusing) line = "Still there? Press the number of the person you are accusing, or zero to keep investigating.";
    else if (this.speaker === "operator")
      line = `Still with me, detective? Press ${this.keyRange()} to call a suspect, star for your notebook, or pound to name the killer.`;
    else {
      const s = findSuspect(this.case, this.speaker);
      line = s?.nudge ?? "Hello? Are you still there, detective?";
    }
    this.say(line, "nudge");
  }

  /** Speak a closing line, then hang up once it has had time to play. */
  private finish(closing: string, handoff: Record<string, unknown>, score?: Score, kind: "said" | "nudge" = "said") {
    this.ended = true;
    if (score) this.resolved = true;
    this.cancelInflight();
    this.clearIdle();
    // The verdict and score play through even if the caller cheers over them.
    this.say(closing, kind, null, false);
    this.emit({ kind: "ended", correct: handoff.solved === true, score });
    const delay = this.opts.hangupDelayMs?.(closing) ?? estimateSpeechMs(closing) + 4000;
    setTimeout(() => this.opts.send({ type: "end", handoffData: JSON.stringify(handoff) }), delay);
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
    if (msg.type === "dtmf" || msg.type === "prompt" || msg.type === "interrupt") {
      this.clearIdle();
      this.nudges = 0;
    }
    const pending = this.dispatch(msg);
    // Input that led nowhere (an unmapped key, an empty prompt, an interrupt) must not leave the line without a silence timer.
    if (!this.ended && !this.inflight && !this.idleTimer) this.armIdle("");
    return pending;
  }

  private async dispatch(msg: Inbound): Promise<void> {
    switch (msg.type) {
      case "dtmf":
        return this.onDigit(msg.digit);
      case "prompt":
        if (msg.last === false) return;
        if (this.accusing) return this.onSpokenAccusation(msg.voicePrompt);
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
    this.closeUtterance();
  }

  /** End a streamed reply that was cut short, so the next line does not play as its continuation. */
  private closeUtterance() {
    if (!this.utteranceOpen) return;
    this.utteranceOpen = false;
    this.opts.send({ type: "text", token: "", last: true });
  }

  private setVoice(v: Voice) {
    this.opts.send({ type: "language", ttsLanguage: v.language, ttsProvider: v.provider, voice: v.voice });
  }

  /** Speak a fixed line as the current speaker. Pass the history turn if the line is recorded there. */
  private say(text: string, kind: "said" | "nudge" = "said", turn: Turn | null = null, interruptible = true) {
    this.closeUtterance();
    this.lastHeardTurn = turn;
    this.opts.send(interruptible ? { type: "text", token: text, last: true } : { type: "text", token: text, last: true, interruptible: false });
    this.emit({ kind, speaker: this.speaker, text });
    this.armIdle(text);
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
    this.questioned.add(s.id);
    this.emit({ kind: "connected", speaker: s.id });
    const h = this.history(s.id);
    const line = h.length ? `${callName(s.name)} again. What now, detective?` : s.greeting;
    // A model turn must start with the user, so seed the line the caller "heard" as context.
    const note = "(The detective's call is connected to you.)";
    if (h.length && h[h.length - 1].role === "user") h[h.length - 1].content += ` ${note}`;
    else h.push({ role: "user", content: note });
    const turn: Turn = { role: "assistant", content: line };
    h.push(turn);
    this.say(line, "said", turn);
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

  private toOperator() {
    if (this.speaker === "operator") return;
    this.speaker = "operator";
    this.emit({ kind: "connected", speaker: "operator" });
  }

  private readNotebook() {
    this.cancelInflight();
    this.toOperator();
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
    this.toOperator();
    this.accusing = true;
    this.setVoice(this.case.operatorVoice);
    const roster = this.case.suspects.map((s) => `${s.digit} for ${s.name}`).join(", ");
    this.say(`One shot, detective. Say their name, or press ${roster}. Or zero to keep investigating.`);
  }

  private onSpokenAccusation(text: string) {
    const said = text.trim();
    if (!said) return;
    this.emit({ kind: "heard", speaker: this.speaker, text: said });
    // Backing out wins over a name: "never mind, let me talk to Dev" must not accuse Dev.
    if (/\b(never ?mind|not yet|keep investigating|go back|cancel)\b/i.test(said)) return this.connect("operator");
    const s = suspectNamedIn(this.case, said);
    if (s) return this.accuse(s);
    this.say(`I need one name, detective. Say it, or press ${this.keyRange()}. Zero to keep investigating.`);
  }

  totalClues(): number {
    return this.case.suspects.reduce((n, s) => n + s.clues.length, 0);
  }

  score(solved: boolean): Score {
    return scoreGame({
      solved,
      clues: this.found.size,
      totalClues: this.totalClues(),
      questioned: this.questioned.size,
      totalSuspects: this.case.suspects.length,
      elapsedMs: this.now() - this.startedAt,
    });
  }

  private accuse(s: Suspect) {
    this.accusing = false;
    const correct = s.id === this.case.culpritId;
    this.emit({ kind: "accused", speaker: s.id, correct });
    const score = this.score(correct);
    let tally = `You found ${score.clues} of ${score.totalClues} clues and questioned ${score.questioned} of ${score.totalSuspects} suspects. That is ${score.points} points. Rank: ${score.rank}.`;
    // The daily board gives a reason to call back.
    // Only solved cases go on the board, so a quick wrong guess can't push real detectives down.
    const spot = correct ? this.opts.placeOnBoard?.(score) : undefined;
    if (spot && spot.place > 0) {
      tally += spot.place === 1
        ? ` You go on today's board as ${spot.name}, in first place.`
        : ` You go on today's board as ${spot.name}, number ${spot.place} today.`;
    }
    const verdict = correct
      ? `You got it. ${this.case.solution} ${tally} Fine work, detective.`
      : `${s.name} is innocent, and ${this.case.escape} ${this.case.solution} ${tally} Better luck next time.`;
    this.finish(verdict, { solved: correct, clues: score.clues, points: score.points, rank: score.rank }, score);
  }

  private onInterrupt(spoken: string) {
    const heard = spoken.trim() ? `${spoken.trim()}...` : "...";
    const midReply = this.inflight !== null && this.utteranceOpen;
    this.cancelInflight();
    if (midReply) {
      // The reply was cut off while still streaming: keep the part the caller heard.
      const h = this.history(this.speaker);
      if (h.at(-1)?.role === "user" && spoken.trim()) h.push({ role: "assistant", content: heard });
    } else if (this.lastHeardTurn) {
      this.lastHeardTurn.content = heard;
    }
    this.lastHeardTurn = null;
  }

  private async onSpeech(text: string) {
    const said = text.trim();
    if (!said) return;
    this.emit({ kind: "heard", speaker: this.speaker, text: said });
    // "Operator, I'm ready to make an accusation" or "my accusation is it was Celeste" goes straight to the
    // accusation, from any line. A suspect named after the accusation word is the accusation itself.
    // From a suspect, only the caller's own intent counts: "did anyone accuse you?" is a question for them.
    {
      const lower = said.toLowerCase().replace(/[\u2018\u2019]/g, "'");
      const word = /\b(accus\w*|name the killer)\b/.exec(lower);
      const intent = this.speaker === "operator" ||
        /^(operator|switchboard)\b/.test(lower) ||
        /\b(i'm|i am|i'd|i would|i want|i wanna|i have|i've|i accuse|let me|ready to|my accusation)\b/.test(lower.slice(0, word?.index ?? 0) + (word?.[0] ?? ""));
      if (word && intent && !/\b(not yet|never ?mind)\b/.test(lower)) {
        const named = suspectNamedIn(this.case, lower.slice(word.index + word[0].length));
        if (named) {
          this.cancelInflight();
          this.toOperator();
          this.setVoice(this.case.operatorVoice);
          return this.accuse(named);
        }
        return this.startAccusation();
      }
    }
    // From a suspect's line, the caller can ask for the operator or anyone else by voice,
    // without knowing to press zero.
    if (this.speaker !== "operator") {
      const lower = said.toLowerCase().replace(/[\u2018\u2019]/g, "'");
      // Requests only, and only the words after the request count: "did you talk to Hale?" and
      // "can I talk to you about Hale?" are questions for this suspect, not transfers.
      const request =
        /\b(?:put me through|connect me|transfer me|patch me)(?: through)?\s+(?:to|with)\s+(.+)/.exec(lower) ??
        /\b(?:let me|let's|i want to|i wanna|i'd like to|i would like to|i need to|can i|could i)\s+(?:talk|speak)\s+(?:to|with)\s+(.+)/.exec(lower) ??
        /^(?:now,? |ok,? |okay,? )?(?:talk|speak)\s+(?:to|with)\s+(.+)/.exec(lower);
      const target = request && !/^(you|me|us)\b/.test(request[1]) ? request[1] : undefined;
      // A named suspect wins: "Operator, put me through to Dev" goes straight to Dev.
      const other = target ? suspectNamedIn(this.case, target) : undefined;
      if (other && other.id !== this.speaker) return this.connect(other.id);
      // "Operator", "operator, please", "get me the operator", or a request whose target is the operator.
      const justOperator = /^(?:(?:get me|give me) )?(?:the )?(?:operator|switchboard)(?:,? please)?[.!?]*$/.test(lower.trim());
      if (justOperator || (target && /\b(operator|switchboard)\b/.test(target)) || /^(operator|switchboard)\s*,/.test(lower.trim())) {
        if (!other) return this.connect("operator");
      }
    }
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
    const system = suspect ? suspectPrompt(this.case, suspect) : operatorPrompt(this.case, this.notebook(), this.questioned);
    const tools = suspect ? suspectTools(suspect) : OPERATOR_TOOLS;

    let streamed = false;
    const heardAt = this.now();
    // A clue counts once the caller has heard the line that reveals it, even if they cut in before the reply finishes.
    const revealClue = (input: Record<string, unknown>) => {
      if (!suspect) return;
      const id = String(input.clue_id ?? "");
      if (suspect.clues.some((c) => c.id === id) && !this.found.has(id)) {
        this.found.add(id);
        this.emit({ kind: "clue", speaker, clueId: id });
      }
    };
    try {
      const result = await this.brain.respond({
        system,
        history: h.slice(),
        tools,
        needsSpeech: Boolean(suspect),
        signal: controller.signal,
        onToken: (token) => {
          if (controller.signal.aborted || !token) return;
          if (!streamed) this.emit({ kind: "latency", speaker, ms: this.now() - heardAt });
          streamed = true;
          this.utteranceOpen = true;
          this.opts.send({ type: "text", token, last: false });
        },
        onToolCall: (call) => {
          if (call.name === "reveal_clue" && streamed) revealClue(call.input);
        },
      });
      if (controller.signal.aborted || seq !== this.turnSeq) return;
      this.inflight = null;
      if (streamed) this.closeUtterance();
      const spoke = result.text.trim().length > 0;
      if (spoke) {
        const turn: Turn = { role: "assistant", content: result.text };
        h.push(turn);
        this.lastHeardTurn = turn;
        this.emit({ kind: "said", speaker, text: result.text });
      }
      this.armIdle(result.text);
      let acted = false;

      for (const call of result.toolCalls) {
        // Only a clue that was actually said out loud goes in the notebook.
        if (call.name === "reveal_clue" && spoke) revealClue(call.input);
        if (call.name === "connect_call" && !suspect) {
          const target = findSuspect(this.case, String(call.input.suspect_id ?? ""));
          if (target) {
            this.connect(target.id);
            acted = true;
            break;
          }
        }
        if (call.name === "start_accusation" && !suspect) {
          this.startAccusation();
          acted = true;
          break;
        }
      }
      if (!spoke && !acted) {
        this.say(suspect ? "Sorry, detective, the line cut out. Say that again?" : `Sorry, detective, I didn't catch that. Say a name, or press ${this.keyRange()}.`);
      }
    } catch (err) {
      if (controller.signal.aborted) return;
      console.error("brain error", err);
      this.inflight = null;
      this.say("Sorry, the line crackled. Say that again?");
    }
  }
}
