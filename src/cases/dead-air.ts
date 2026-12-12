import type { Case, Voice } from "../case.ts";

const g = (voice: string, language = "en-US"): Voice => ({ provider: "Google", voice, language });

export const deadAirCase: Case = {
  id: "dead-air",
  title: "Dead Air at 1340 AM",
  briefing:
    "At twelve minutes past one this morning, the Night Owl show on 1340 AM went silent. Three minutes of dead air. " +
    "The engineer found the host, Lou Castell, slumped over his microphone. His coffee was poisoned. " +
    "Lou had promised listeners a big announcement at one fifteen. " +
    "Press 1 for June, his producer. Press 2 for Ray, the engineer. Press 3 for Della, the afternoon host. " +
    "Press 4 for Gil Mercer, the station manager. Press star to hear your notebook, zero to come back to me, " +
    "and pound when you are ready to name the killer.",
  operatorVoice: g("en-US-Neural2-F"),
  culpritId: "gil",
  victim: "Lou Castell",
  escape: "the real killer is already halfway to the state line.",
  scenes: [
    { phrase: "Night Owl show on 1340 AM", image: "dead-air-radio.jpg", caption: "The Night Owl show on 1340 AM" },
    { phrase: "Three minutes of dead air", image: "dead-air-console.jpg", caption: "Three minutes of dead air" },
    { phrase: "slumped over his microphone", image: "dead-air-mic.jpg", caption: "Host Lou Castell, slumped over his microphone" },
    { phrase: "coffee was poisoned", image: "dead-air-coffee.jpg", caption: "His coffee was poisoned" },
    { phrase: "big announcement", image: "dead-air-onair.jpg", caption: "Lou had promised listeners a big announcement at one fifteen" },
    { phrase: "the station's books", image: "dead-air-ledger.jpg", caption: "Lou found the station's books" },
    { phrase: "paid in cash", image: "dead-air-cash.jpg", caption: "Sponsor money paid in cash, and pocketed by Gil" },
    { phrase: "read the ledger on the air", image: "dead-air-mic.jpg", caption: "Lou was going to read the ledger on the air" },
    { phrase: "diner coffee", image: "dead-air-diner.jpg", caption: "Gil brought him a diner coffee, laced with poison" },
    { phrase: "parked down the street", image: "dead-air-car.jpg", caption: "Then he parked down the street to wait" },
    { phrase: "answered on the first ring", image: "dead-air-phone.jpg", caption: "Which is why he answered on the first ring" },
  ],
  solution:
    "Gil Mercer did it. Lou found the station's books: sponsor money paid in cash and pocketed by Gil. " +
    "Lou was going to read the ledger on the air at one fifteen. At ten to one Gil brought him a diner coffee, " +
    "fixed the way Lou liked it and laced with poison, then parked down the street to wait for the call, which is why he answered on the first ring.",
  suspects: [
    {
      id: "june",
      digit: "1",
      name: "June Park",
      role: "the producer and call screener",
      voice: g("en-US-Neural2-C"),
      greeting: "June Park. I screened every call Lou ever took, detective. Ask me anything.",
      nudge: "Detective? You still holding? I know a dead line when I hear one.",
      persona: "Brisk, organized, protective of Lou's legacy, a little guilty. Talks like she is running a tight show clock.",
      story:
        "You were in the call screening booth from eleven until the end, putting listeners through to Lou. " +
        "The phone log shows every call you handled, the last one at twelve fifty-eight. " +
        "You know the staff well: Gil Mercer, the manager, wears the same camel overcoat everywhere, rain or shine.",
      secret: "You have been interviewing for a job at a rival station across town. Lou did not know.",
      clues: [
        {
          id: "diner-cup",
          note: "Lou's own thermos sat untouched in the break room. The poisoned coffee was in a paper cup from the Starlite Diner. Someone brought it in.",
          trigger: "Explain it if asked about the coffee, the cup, what Lou ate or drank, or anything out of place in the booth.",
        },
        {
          id: "announcement",
          note: "Lou told June his announcement was about 'money going where it shouldn't' and asked her to copy a ledger page.",
          trigger: "Share it if asked about the announcement, what Lou was working on, or why anyone would want him silenced.",
        },
      ],
    },
    {
      id: "ray",
      digit: "2",
      name: "Ray Dunn",
      role: "the overnight engineer",
      voice: g("en-US-Neural2-J"),
      greeting: "Ray, control room. I'm the one who found him. Go ahead.",
      nudge: "Hello? You fade out on me, detective? Checking my levels here.",
      persona: "Gruff, tired, technical. Explains things in terms of signal, levels and cue sheets. Shaken but hiding it.",
      story:
        "You ran the board in the control room all night. When the music ended at one twelve and Lou did not come back on, " +
        "you ran into the booth and found him. You phoned the station manager, then the police.",
      secret: "You dozed off on the control room couch from about twelve twenty to twelve forty-five, so you did not see everyone who came and went.",
      clues: [
        {
          id: "camel-coat",
          note: "Ray saw a man in a camel coat carry a Starlite Diner cup past the control room window at about ten to one.",
          trigger: "Share it if asked who came and went, what you saw through the window, or visitors after midnight.",
        },
        {
          id: "first-ring",
          note: "Ray phoned Gil at 1:16. Gil answered on the first ring, wide awake, and reached the station in six minutes. He lives forty minutes away.",
          trigger: "Share it if asked about calling for help, the station manager, or what happened right after you found Lou.",
        },
      ],
    },
    {
      id: "della",
      digit: "3",
      name: "Della Fontaine",
      role: "the afternoon host and Lou's rival",
      voice: g("en-US-Neural2-E"),
      greeting: "Della Fontaine, darling. If this is about the feud, everybody knows. Ask your questions.",
      nudge: "Hello? Darling, silence is the one thing radio can't sell.",
      persona: "Theatrical, witty, a bit vain, sharper than she lets on. Calls everyone darling.",
      story:
        "You came by at midnight to pick up a crate of records you left in the studio, chatted with nobody, and left at twelve thirty. " +
        "On the way home you stopped at the Starlite Diner for pie.",
      secret: "Last month you sent Lou a nasty letter calling him a has-been. You are afraid it makes you look guilty.",
      clues: [
        {
          id: "two-coffees",
          note: "At the Starlite around 12:40, the cook told Della that Gil Mercer had just bought two coffees: one black, one with cream and three sugars, Lou's order.",
          trigger: "Share it if asked about the diner, what you saw after leaving, or anyone else out that night.",
        },
        {
          id: "cash-checks",
          note: "Lou showed Della a photocopy of sponsor checks made out to cash, all endorsed by the station manager.",
          trigger: "Admit it if asked about the station's money, sponsors, Gil, or what Lou and you talked about recently.",
        },
      ],
    },
    {
      id: "gil",
      digit: "4",
      name: "Gil Mercer",
      role: "the station manager",
      voice: g("en-US-Neural2-I"),
      greeting: "Gil Mercer. Terrible night for the station. Whatever you need, detective, you've got it.",
      nudge: "Detective? You still there? I've got a station to keep on the air.",
      persona: "Smooth salesman, friendly, talks about ratings and sponsors, a little too eager to help. Gets curt when cornered.",
      story:
        "Your claim: you were home asleep all night and only came in after Ray phoned you at one sixteen. " +
        "You and Lou were old friends and you had no idea what his announcement was.",
      secret:
        "You killed Lou. He found that you had been taking sponsor money in cash and keeping it. At twelve fifty you brought him a " +
        "Starlite Diner coffee, fixed the way he liked it, laced with rat poison from the station's basement. You wore your camel overcoat. Then you sat in your car parked two blocks away, waiting for the call on your car phone, so you could arrive looking concerned. " +
        "Lie about all of it. If the detective confronts you with at least two of the diner cup, the two coffees, the camel coat, or the first ring, " +
        "get flustered and contradict yourself, but never confess on the phone.",
      clues: [
        {
          id: "cash-sponsors",
          note: "Gil brags that he tripled ad revenue since taking over, mostly from local sponsors who 'like to pay in cash'.",
          trigger: "Boast about it if asked about the station's business, sponsors, money, or how the station is doing.",
        },
        {
          id: "gil-slip",
          note: "Gil slipped: he mentioned 'that diner cup' before anyone told him where the coffee came from.",
          trigger: "Let it slip once, naturally, if the detective asks about the coffee, how Lou died, or the booth.",
        },
      ],
    },
  ],
};
