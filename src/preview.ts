// A scripted call for the case board's free preview (/?preview): no phone call, no model, nothing charged.
import { welcome, type Case } from "./case.ts";
import { scoreGame } from "./game.ts";

export type PreviewEvent = Record<string, unknown> & { kind: string };

/** The events a short winning call would send the board: the briefing, three suspects, then the accusation. */
export function previewEvents(c: Case): PreviewEvent[] {
  const ev: PreviewEvent[] = [];
  const culprit = c.suspects.find((s) => s.id === c.culpritId) ?? c.suspects[0];
  const asked = [...c.suspects.filter((s) => s.id !== culprit.id).slice(0, 2), culprit];
  ev.push({ kind: "connected", speaker: "operator" });
  ev.push({ kind: "said", speaker: "operator", text: welcome(c, "Detective Preview") });
  let clues = 0;
  for (const s of asked) {
    ev.push({ kind: "connected", speaker: s.id });
    ev.push({ kind: "said", speaker: s.id, text: s.greeting });
    const clue = s.clues[0];
    if (!clue) continue;
    ev.push({ kind: "heard", speaker: s.id, text: "What do you know about what happened?" });
    ev.push({ kind: "clue", speaker: s.id, clueId: clue.id });
    ev.push({ kind: "said", speaker: s.id, text: clue.note });
    clues += 1;
  }
  const roster = c.suspects.map((s) => `${s.digit} for ${s.name}`).join(", ");
  ev.push({ kind: "connected", speaker: "operator" });
  ev.push({ kind: "heard", speaker: "operator", text: "I'm ready to make an accusation." });
  ev.push({ kind: "said", speaker: "operator", text: `One shot, detective. Say their name, or press ${roster}.` });
  ev.push({ kind: "heard", speaker: "operator", text: `It was ${culprit.name}.` });
  const totalClues = c.suspects.reduce((n, s) => n + s.clues.length, 0);
  const score = scoreGame({ solved: true, clues, totalClues, questioned: asked.length, totalSuspects: c.suspects.length, elapsedMs: 6 * 60000 });
  ev.push({ kind: "said", speaker: "operator", text: `You got it. ${c.solution} That is ${score.points} points. Fine work, detective.` });
  ev.push({ kind: "accused", speaker: culprit.id, correct: true });
  ev.push({ kind: "ended", correct: true, score });
  ev.push({ kind: "hungup" });
  return ev;
}
