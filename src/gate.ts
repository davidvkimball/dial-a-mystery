// The judges' code: an optional number callers type or say before the case starts (CALL_CODE),
// and a cap on how many cases can start in one Pacific day (MAX_CALLS_PER_DAY).
// Together they keep the public number from running up the bill for strangers.

const WORDS: Record<string, string> = {
  zero: "0", oh: "0", o: "0", one: "1", won: "1", two: "2", to: "2", too: "2", three: "3", four: "4", for: "4",
  five: "5", six: "6", seven: "7", eight: "8", ate: "8", nine: "9",
};

/** The digits in what the caller typed or said: "2 0 2 7", "two oh two seven." and "2027" all give "2027". */
export function heardDigits(form: Record<string, string>): string {
  if (form.Digits) return form.Digits.replace(/\D/g, "");
  const said = (form.SpeechResult ?? "").toLowerCase();
  return said
    .split(/[^a-z0-9]+/)
    .map((w) => (/^\d+$/.test(w) ? w : (WORDS[w] ?? "")))
    .join("");
}

/** True when the caller's input holds the code (extra words or a trailing # are fine). */
export function codeHeard(form: Record<string, string>, code: string): boolean {
  return heardDigits(form).includes(code);
}

export const MAX_CODE_TRIES = 3;

type Voice = { provider: string; voice: string; language?: string };
const say = (voice: Voice, text: string) => `<Say voice="${voice.provider}.${voice.voice}">${text}</Say>`;
const xml = (body: string) => `<?xml version="1.0" encoding="UTF-8"?><Response>${body}</Response>`;

/** Ask for the code. `tries` is how many wrong or empty answers came before; `action` is where the answer goes. */
export function askCodeTwiml(voice: Voice, action: string, code: string, tries: number): string {
  const n = code.length;
  const text =
    tries === 0
      ? `Dial-a-Mystery. To open your case, type the ${n} digit code from the judging page, or just say it.`
      : `Sorry, that wasn't the code. It's the ${n} digit number on the judging page. Type it on your keypad, or say it slowly.`;
  return xml(
    `<Gather input="dtmf speech" numDigits="${n}" timeout="8" speechTimeout="auto" actionOnEmptyResult="true" ` +
      `language="${voice.language ?? "en-US"}" hints="${code.split("").join(" ")}" action="${action.replace(/&/g, "&amp;")}" method="POST">` +
      say(voice, text) +
      `</Gather>`,
  );
}

export function wrongCodeTwiml(voice: Voice): string {
  return xml(
    say(voice, "Sorry, I still didn't get the code. You'll find it on the Dial-a-Mystery judging page. Please call back and try again. Goodbye.") +
      `<Hangup/>`,
  );
}

export function closedTodayTwiml(voice: Voice): string {
  return xml(say(voice, "You've reached Dial-a-Mystery. We've closed the case files for today. Please call back tomorrow. Goodbye, detective.") + `<Hangup/>`);
}

/** Counts cases started per Pacific day. A limit of 0 or less means no cap. */
export class DailyCap {
  private day = "";
  private count = 0;
  private limit: number;
  private now: () => Date;
  constructor(limit: number, now = () => new Date()) {
    this.limit = limit;
    this.now = now;
  }
  private today() {
    return this.now().toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" });
  }
  full(): boolean {
    if (this.limit <= 0) return false;
    if (this.today() !== this.day) return false;
    return this.count >= this.limit;
  }
  take() {
    const d = this.today();
    if (d !== this.day) {
      this.day = d;
      this.count = 0;
    }
    this.count++;
  }
}
