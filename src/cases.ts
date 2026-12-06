import type { Case } from "./case.ts";
import { lighthouseCase } from "./case.ts";
import { deadAirCase } from "./cases/dead-air.ts";
import { bakeOffCase } from "./cases/bake-off.ts";

/** Every playable case. Add a new one here and it is live at /twiml?case=<id>. */
export const cases: Case[] = [lighthouseCase, deadAirCase, bakeOffCase];

/** One case per day, so a regular caller gets a fresh mystery. */
export function caseOfTheDay(date = new Date()): Case {
  const day = Math.floor(date.getTime() / 86_400_000);
  return cases[day % cases.length];
}

/** Resolve a case id from a URL or call parameter. "daily" picks the case of the day. */
export function findCase(id: string | null | undefined, fallback?: Case): Case {
  if (id === "daily") return caseOfTheDay();
  return cases.find((c) => c.id === id) ?? fallback ?? cases[0];
}
