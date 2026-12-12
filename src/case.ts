// The case file. Everything the game knows about the crime lives here.
// Each suspect only ever sees their own slice of it, so an NPC cannot leak
// what it does not know.

export interface Voice {
  provider: string;
  voice: string;
  language: string;
}

export interface Clue {
  id: string;
  /** What the detective's notebook says once this clue is found. */
  note: string;
  /** Private guidance for the suspect on when and how to let it slip. */
  trigger: string;
}

export interface Suspect {
  id: string;
  digit: string;
  name: string;
  role: string;
  voice: Voice;
  persona: string;
  story: string;
  secret: string;
  clues: Clue[];
  greeting: string;
  /** Said in this suspect's voice if the caller goes quiet. */
  nudge?: string;
}

export interface Case {
  /** Used in the webhook URL, for example /twiml?case=gull-point */
  id: string;
  title: string;
  briefing: string;
  operatorVoice: Voice;
  suspects: Suspect[];
  culpritId: string;
  /** The victim's full name, so a spoken accusation that mentions it is not misread. */
  victim: string;
  solution: string;
  /** Finishes "X is innocent, and ..." after a wrong accusation. */
  escape: string;
  /**
   * Pictures the case board shows while the operator tells the story (the briefing and the solution).
   * Each one appears when the operator reaches its phrase; image is a file in public/scenes.
   */
  scenes?: { phrase: string; image: string; caption: string }[];
}

/**
 * What the caller hears when the call connects: who they are, the crime in the case's own
 * words, and how to play, kept short. The keypad roster comes from the briefing's
 * "Press 1 for Margaret, ..." lines.
 */
/** The opening line. With the caller's detective name, it tells them the name to find on the case board. */
export function welcome(c: Case, detective?: string): string {
  const story = c.briefing.split(" Press ")[0];
  const roster = [...c.briefing.matchAll(/Press (\d) for ([^.]+)/g)].map(([, digit, who]) => `${digit} for ${who}`);
  const keys = roster.length ? `, or press ${roster.join(", ")}` : "";
  const you = detective ? `You're ${detective}. Keep your eyes on the case board on your screen: it shows the story as I tell it, and your name is at the top.` : "You're the detective.";
  return `Dial-a-Mystery. ${you} ${c.title}. ${story} ` +
    `Just tell me who you want to talk to${keys}. Zero for me, star for your notebook, pound to accuse.`;
}

/** The greeting for a caller picking up an unfinished case: no briefing, just where they stand. */
export function welcomeBack(c: Case, detective: string, clues: number): string {
  const roster = [...c.briefing.matchAll(/Press (\d) for ([^.]+)/g)].map(([, digit, who]) => `${digit} for ${who}`);
  const keys = roster.length ? `, or press ${roster.join(", ")}` : "";
  const notes = clues ? `Your notebook still has ${clues} ${clues === 1 ? "clue" : "clues"}, and the case board on your screen shows them.` : "Your notebook is still empty, and the case board on your screen is ready.";
  return `Dial-a-Mystery. Welcome back, ${detective}. ${c.title}, right where you left it. ${notes} ` +
    `Tell me who you want to talk to next${keys}. Zero for me, star for your notebook, pound to accuse.`;
}

const g = (voice: string, language = "en-US"): Voice => ({ provider: "Google", voice, language });

export const lighthouseCase: Case = {
  id: "gull-point",
  title: "The Last Light at Gull Point",
  briefing:
    "Last night, the keeper of the Gull Point lighthouse, Walter Finch, was found at the bottom of the tower stairs. " +
    "The lamp went dark at eleven fifteen. Four people were on the island when the storm cut the ferry. " +
    "Press 1 for Margaret, his sister. Press 2 for Dev, the assistant keeper. Press 3 for Rosa, the ferry captain. " +
    "Press 4 for Professor Hale, the visiting historian. Press star to hear your notebook, zero to come back to me, " +
    "and pound when you are ready to name the killer.",
  operatorVoice: g("en-US-Neural2-F"),
  culpritId: "hale",
  victim: "Walter Finch",
  escape: "the real killer just walked onto the morning ferry.",
  scenes: [
    { phrase: "Gull Point lighthouse", image: "gull-point-lighthouse.jpg", caption: "The Gull Point lighthouse, last night" },
    { phrase: "bottom of the tower stairs", image: "gull-point-stairs.jpg", caption: "Walter Finch was found at the bottom of the tower stairs" },
    { phrase: "lamp went dark", image: "gull-point-lamp.jpg", caption: "The lamp went dark at eleven fifteen" },
    { phrase: "storm cut the ferry", image: "gull-point-ferry.jpg", caption: "The storm cut the ferry, and four people were stuck on the island" },
    { phrase: "Walter's logbook", image: "gull-point-logbook.jpg", caption: "Walter's logbook" },
    { phrase: "1890 shipwreck treasure", image: "gull-point-wreck.jpg", caption: "Proof the famous 1890 shipwreck treasure was a hoax" },
    { phrase: "climbed the tower at eleven", image: "gull-point-stairs.jpg", caption: "Hale climbed the tower at eleven, argued, and pushed Walter" },
    { phrase: "cut the lamp", image: "gull-point-lamp.jpg", caption: "Then he cut the lamp so the ferry could not return" },
    { phrase: "dried his wet coat", image: "gull-point-coat.jpg", caption: "Long enough to dry his wet coat" },
  ],
  solution:
    "Professor Hale did it. He found Walter's logbook proving the famous 1890 shipwreck treasure was a hoax, " +
    "which would end the book deal Hale had already spent. He climbed the tower at eleven, argued, and pushed Walter. " +
    "Then he cut the lamp so the ferry could not return before he dried his wet coat.",
  suspects: [
    {
      id: "margaret",
      digit: "1",
      name: "Margaret Finch",
      role: "the victim's older sister",
      voice: g("en-GB-Neural2-N", "en-GB"),
      greeting: "This is Margaret. Make it quick, detective, I have a brother to bury.",
      nudge: "Hello? If you have nothing to ask, detective, I have arrangements to make.",
      persona: "Sharp, grieving, defensive. Speaks in short clipped sentences. Fiercely protective of the family name.",
      story:
        "You were in the keeper's cottage all evening doing the accounts. You heard the lamp motor stop around eleven fifteen " +
        "and thought it was the storm. You found Walter at six this morning.",
      secret:
        "You and Walter fought last week because you want to sell the lighthouse to a hotel developer and he refused. " +
        "You are embarrassed by this but you did not kill him.",
      clues: [
        {
          id: "sale-dispute",
          note: "Margaret wanted to sell the lighthouse. Walter refused. They fought last week.",
          trigger: "Admit it only if the detective asks about money, the property, the will, or arguments with Walter.",
        },
        {
          id: "logbook-missing",
          note: "Walter's personal logbook is missing from the cottage. He never let it out of his sight.",
          trigger: "Mention it if asked whether anything is missing, out of place, or about Walter's habits.",
        },
      ],
    },
    {
      id: "dev",
      digit: "2",
      name: "Dev Okafor",
      role: "the assistant keeper",
      voice: g("en-US-Neural2-D"),
      greeting: "Uh, hi. Dev here. Is this about Walter? I still can't believe it.",
      nudge: "Hello? Detective? Did the line drop? This radio static is everywhere tonight.",
      persona: "Young, nervous, talks fast, rambles when anxious, genuinely loved Walter like a mentor.",
      story:
        "You were in the radio shed from ten thirty to midnight trying to raise the coast guard about the storm. " +
        "The radio log has your call times on it.",
      secret: "You were also secretly using the radio to call your girlfriend on the mainland, which is against the rules.",
      clues: [
        {
          id: "wet-footprints",
          note: "The radio shed is at the foot of the tower. At eleven Dev heard footsteps climbing the tower stairs, and later found wet footprints on them leading from the guest room side.",
          trigger: "Share it if asked what you saw or heard, the stairs, the tower, or anyone moving around near eleven.",
        },
        {
          id: "radio-alibi",
          note: "Dev's radio log shows calls at 10:42, 11:08 and 11:31, so Dev was in the shed.",
          trigger: "Offer it eagerly whenever your alibi or whereabouts come up.",
        },
      ],
    },
    {
      id: "rosa",
      digit: "3",
      name: "Captain Rosa Vega",
      role: "the ferry captain stranded by the storm",
      voice: g("en-US-Neural2-H"),
      greeting: "Captain Vega. Talk to me, detective. My boat's tied up and I'm not going anywhere.",
      nudge: "Still on the line, detective? Dead air makes a sailor nervous.",
      persona: "Salty, blunt, warm underneath, uses sailing terms, has no patience for nonsense.",
      story:
        "You were in the boathouse checking the moorings from eleven to past midnight. " +
        "You saw the lamp go dark at eleven fifteen and cursed, because without it you could not risk crossing back.",
      secret: "You owe Walter two thousand dollars from a poker game, and you have not told anyone.",
      clues: [
        {
          id: "lamp-cut",
          note: "Rosa says the lamp did not fade like a power failure. It snapped off, like someone threw the switch by hand.",
          trigger: "Explain it if asked about the lamp, the power, or the storm.",
        },
        {
          id: "hale-coat",
          note: "Rosa saw Professor Hale hanging a soaked coat by the boathouse stove around midnight. He said he went for a walk.",
          trigger: "Share it if asked about the other guests, Hale, or who was outside in the storm.",
        },
      ],
    },
    {
      id: "hale",
      digit: "4",
      name: "Professor Julian Hale",
      role: "the visiting maritime historian",
      voice: g("en-GB-Neural2-O", "en-GB"),
      greeting: "Professor Hale speaking. A dreadful business. How may I assist the inquiry?",
      nudge: "Hello? Have I lost you, detective? These island lines are positively Victorian.",
      persona: "Charming, verbose, academic, a little pompous. Deflects with history lectures. Never confesses unless cornered by at least two pieces of evidence.",
      story:
        "Your claim: you were in the guest room reading all night and never left. " +
        "You came to research the 1890 wreck of the Merrow and its lost gold for your upcoming book.",
      secret:
        "You killed Walter. At eleven you climbed the tower to demand his logbook, which proves the Merrow gold was a hoax. " +
        "He refused, you struggled, he fell. You cut the lamp to keep the ferry away and dried your coat at the boathouse stove. " +
        "The logbook is hidden inside your suitcase lining. Lie about all of this. If the detective confronts you with BOTH the wet coat " +
        "and the footprints or the missing logbook, start to crack, contradict yourself, and get flustered, but never fully confess on the phone.",
      clues: [
        {
          id: "book-deal",
          note: "Hale admits his publisher paid a large advance for a book about the Merrow gold.",
          trigger: "Boast about it if asked about your work, your book, or why you came to the island.",
        },
        {
          id: "hale-slip",
          note: "Hale slipped: he said the lamp room 'smells of brass polish', but he claims he never went up the tower.",
          trigger: "Let it slip once, naturally, if the detective asks about the tower, the lamp, or Walter's last evening.",
        },
      ],
    },
  ],
};

export function findSuspectByDigit(c: Case, digit: string): Suspect | undefined {
  return c.suspects.find((s) => s.digit === digit);
}

export function findSuspect(c: Case, id: string): Suspect | undefined {
  return c.suspects.find((s) => s.id === id);
}
