// Unfinished cases, kept per caller so a dropped or timed-out call can pick up where it left off.
// Callers are stored by a hash of their phone number, never the number itself.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";

export interface Saved {
  caseId: string;
  found: string[];
  questioned: string[];
  /** Time already spent on the case across earlier calls. */
  elapsedMs: number;
  /** The detective name from the first call, so the caller keeps it. */
  name: string;
  /** When this was saved. */
  at: number;
}

/** How long an unfinished case waits for the caller to call back. */
export const KEEP_MS = 24 * 3_600_000;

/** Twilio's stand-ins for a withheld or unknown number: never keep progress for these. */
const PLACEHOLDERS = new Set(["+266696687", "+86282452253", "+8656696", "+7378742833", "+2562533"]);

/** A real, callable number we can key progress on. */
export function realCaller(from: string | undefined): string | undefined {
  if (!from) return undefined;
  const n = from.replace(/[^\d+]/g, "");
  if (n.replace(/\D/g, "").length < 8 || PLACEHOLDERS.has(n)) return undefined;
  return n;
}

export function callerKey(from: string): string {
  return createHash("sha256").update(from.replace(/[^\d+]/g, "")).digest("hex").slice(0, 32);
}

export class Progress {
  private saved = new Map<string, Saved>();
  private file?: string;
  private now: () => number;
  constructor(file?: string, now: () => number = Date.now) {
    this.file = file;
    this.now = now;
    if (file && existsSync(file)) {
      try {
        const data = JSON.parse(readFileSync(file, "utf8"));
        if (data && typeof data === "object") for (const [k, v] of Object.entries(data)) this.saved.set(k, v as Saved);
      } catch (err) {
        console.error(`progress file ${file} could not be read, starting empty:`, (err as Error).message);
      }
    }
  }

  /** The caller's unfinished case, if they have one that has not expired. */
  get(from: string | undefined): Saved | undefined {
    from = realCaller(from);
    if (!from) return undefined;
    const s = this.saved.get(callerKey(from));
    if (!s || this.now() - s.at > KEEP_MS) return undefined;
    return s;
  }

  save(from: string | undefined, s: Omit<Saved, "at">) {
    from = realCaller(from);
    if (!from) return;
    this.saved.set(callerKey(from), { ...s, at: this.now() });
    this.write();
  }

  clear(from: string | undefined) {
    from = realCaller(from);
    if (!from || !this.saved.delete(callerKey(from))) return;
    this.write();
  }

  private write() {
    const now = this.now();
    for (const [k, v] of this.saved) if (now - v.at > KEEP_MS) this.saved.delete(k);
    if (!this.file) return;
    try {
      writeFileSync(`${this.file}.tmp`, JSON.stringify(Object.fromEntries(this.saved)));
      renameSync(`${this.file}.tmp`, this.file);
    } catch (err) {
      console.error(`progress file ${this.file} could not be written:`, (err as Error).message);
    }
  }
}
