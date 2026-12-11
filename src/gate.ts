// The judges' code: an optional number callers type or say before the case starts (CALL_CODE),
// and a cap on how many cases can start in one Pacific day (MAX_CALLS_PER_DAY).
// Together they keep the public number from running up the bill for strangers.

const UNITS: Record<string, number> = {
  zero: 0, oh: 0, o: 0, one: 1, won: 1, two: 2, to: 2, too: 2, three: 3, four: 4, for: 4,
  five: 5, six: 6, seven: 7, eight: 8, ate: 8, nine: 9,
};
const TEENS: Record<string, number> = {
  ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
};
const TENS: Record<string, number> = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };

/**
 * The digits in what the caller said, however they said it: "3202", "3,202", "3 2 0 2", "three two zero two",
 * "thirty two oh two", "thirty-two hundred and two" and "three thousand two hundred two" all give "3202".
 */
export function spokenDigits(said: string): string {
  let out = "";
  let total = 0; // thousands so far in the current number
  let part = 0; // the part under a thousand
  let open = false; // a spoken number is being built
  let takesUnit = false; // the next unit word adds on (after "thirty" or "hundred")
  let takesTens = false; // the next tens or teen word adds on (after "hundred" or "thousand")
  let repeat = 1; // "double two", "triple oh"
  const flush = () => {
    if (open) out += String(total + part);
    total = part = 0;
    open = takesUnit = takesTens = false;
  };
  for (const w of said.toLowerCase().replace(/(\d),(?=\d{3}\b)/g, "$1").split(/[^a-z0-9]+/).filter(Boolean)) {
    if (/^\d+$/.test(w)) {
      flush();
      out += w;
    } else if (w === "double" || w === "triple") {
      flush();
      repeat = w === "double" ? 2 : 3;
    } else if (w in UNITS) {
      const u = UNITS[w];
      if (repeat > 1) {
        flush();
        out += String(u).repeat(repeat);
        repeat = 1;
      } else if (open && takesUnit) {
        part += u;
        takesUnit = takesTens = false;
      } else {
        flush();
        part = u;
        open = true;
      }
    } else if (w in TEENS || w in TENS) {
      const n = TEENS[w] ?? TENS[w];
      if (!(open && takesTens)) flush();
      part += n;
      open = true;
      takesUnit = w in TENS;
      takesTens = false;
    } else if (w === "hundred" && open) {
      part = (part || 1) * 100;
      takesUnit = takesTens = true;
    } else if (w === "thousand" && open) {
      total += (part || 1) * 1000;
      part = 0;
      takesUnit = takesTens = true;
    } else if (w !== "and") {
      flush();
    }
  }
  flush();
  return out;
}

/** The digits in what the caller typed or said. */
export function heardDigits(form: Record<string, string>): string {
  if (form.Digits) return form.Digits.replace(/\D/g, "");
  return spokenDigits(form.SpeechResult ?? "");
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
    `<Gather input="dtmf speech" numDigits="${n}" timeout="8" speechTimeout="2" actionOnEmptyResult="true" ` +
      // Twilio's speech model for numbers, and Google's class hint for spoken digit strings.
      `speechModel="numbers_and_commands" language="${voice.language ?? "en-US"}" hints="$OOV_CLASS_DIGIT_SEQUENCE" action="${action.replace(/&/g, "&amp;")}" method="POST">` +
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
