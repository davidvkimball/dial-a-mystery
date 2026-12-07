// Today's best detectives: every finished case lands on a small daily leaderboard, so there is
// a reason to call back. Callers are never shown by number: each call gets a code name.
import { readFileSync, writeFileSync } from "node:fs";

export interface Entry {
  name: string;
  caseId: string;
  caseTitle: string;
  points: number;
  rank: string;
  solved: boolean;
  day: string; // YYYY-MM-DD in the board's time zone
  at: number;
}

const FIRSTS = ["Ace", "Midnight", "Velvet", "Copper", "Foggy", "Lucky", "Silent", "Rainy", "Quick", "Lantern", "Harbor", "Tweed"];
const LASTS = ["Marlowe", "Finch", "Sparrow", "Hollis", "Greer", "Vance", "Moreau", "Kestrel", "Ashby", "Quill", "Rook", "Linden"];

/** A stable code name for a call, from its CallSid: "Detective Velvet Finch". */
export function codeName(callId: string): string {
  let h = 2166136261;
  for (let i = 0; i < callId.length; i++) h = Math.imul(h ^ callId.charCodeAt(i), 16777619);
  h >>>= 0;
  return `Detective ${FIRSTS[h % FIRSTS.length]} ${LASTS[Math.floor(h / FIRSTS.length) % LASTS.length]}`;
}

/** The calendar day of a time in a time zone (default Pacific, where the hackathon runs). */
export function dayOf(t: number, timeZone = "America/Los_Angeles"): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(t);
}

export class Leaders {
  private entries: Entry[] = [];
  private file?: string;
  private timeZone: string;
  private now: () => number;
  constructor(file?: string, timeZone = "America/Los_Angeles", now: () => number = Date.now) {
    this.file = file;
    this.timeZone = timeZone;
    this.now = now;
    if (file) {
      try {
        const saved = JSON.parse(readFileSync(file, "utf8"));
        if (Array.isArray(saved)) this.entries = saved;
      } catch {
        /* no board yet */
      }
    }
  }

  /** Records a finished case and returns its place on today's board (1 = best). */
  add(e: Omit<Entry, "day" | "at">): number {
    const at = this.now();
    const entry: Entry = { ...e, day: dayOf(at, this.timeZone), at };
    // Keep only today's and yesterday's games: the board is about today.
    this.entries = this.entries.filter((x) => at - x.at < 2 * 86_400_000);
    this.entries.push(entry);
    if (this.file) {
      try {
        writeFileSync(this.file, JSON.stringify(this.entries));
      } catch (err) {
        console.error("could not save the leaderboard:", (err as Error).message);
      }
    }
    return this.today().indexOf(entry) + 1;
  }

  /** Today's games, best first: points, then the earlier call wins a tie. */
  today(): Entry[] {
    const day = dayOf(this.now(), this.timeZone);
    return this.entries.filter((x) => x.day === day).sort((a, b) => b.points - a.points || a.at - b.at);
  }

  top(n = 5): Entry[] {
    return this.today().slice(0, n);
  }
}
