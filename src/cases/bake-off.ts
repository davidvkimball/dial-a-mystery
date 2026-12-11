import type { Case, Voice } from "../case.ts";

const g = (voice: string, language = "en-US"): Voice => ({ provider: "Google", voice, language });

export const bakeOffCase: Case = {
  id: "bake-off",
  title: "Death by Dessert at the Maple Hollow Bake-Off",
  briefing:
    "This afternoon at the Maple Hollow Harvest Fair, head judge Bernard Pike took one bite of a lemon tart at the judges' table, inside the judging tent, and collapsed. " +
    "Bernard had a deadly peanut allergy, and every entry was certified nut free. His emergency pen was missing from his jacket. " +
    "Press 1 for Hattie, the three time champion baker. Press 2 for Theo, last year's winner. Press 3 for Mayor Dot Fenwick, who runs the fair. " +
    "Press 4 for Celeste Varga, the celebrity guest judge. Press star to hear your notebook, zero to come back to me, " +
    "and pound when you are ready to name the killer.",
  operatorVoice: g("en-US-Neural2-F"),
  culpritId: "celeste",
  victim: "Bernard Pike",
  escape: "the real killer is already signing cookbooks two counties over.",
  scenes: [
    { phrase: "Maple Hollow Harvest Fair", image: "bake-off-fair.jpg", caption: "The Maple Hollow Harvest Fair, this afternoon" },
    { phrase: "took one bite", image: "bake-off-tart.jpg", caption: "Head judge Bernard Pike took one bite of a lemon tart" },
    { phrase: "inside the judging tent", image: "bake-off-tent.jpg", caption: "Inside the judging tent, he collapsed" },
    { phrase: "deadly peanut allergy", image: "bake-off-peanuts.jpg", caption: "Bernard had a deadly peanut allergy" },
    { phrase: "certified nut free", image: "bake-off-pies.jpg", caption: "Every entry was certified nut free" },
    { phrase: "missing from his jacket", image: "bake-off-jacket.jpg", caption: "His emergency pen was missing from his jacket" },
    { phrase: "late wife's recipe notebook", image: "bake-off-notebook.jpg", caption: "Bernard had his late wife's recipe notebook" },
    { phrase: "cookbook was copied", image: "bake-off-cookbook.jpg", caption: "Proof that Celeste's bestselling cookbook was copied from it" },
    { phrase: "took the emergency pen", image: "bake-off-jacket.jpg", caption: "During the break she took the emergency pen from his jacket" },
    { phrase: "dropped peanut oil", image: "bake-off-dropper.jpg", caption: "She dropped peanut oil on Hattie's lemon tart" },
    { phrase: "rewrote the tasting order", image: "bake-off-card.jpg", caption: "And rewrote the tasting order so it would be his first bite" },
  ],
  solution:
    "Celeste Varga did it. Bernard had his late wife's recipe notebook and proof that Celeste's bestselling cookbook was copied from it, " +
    "and his column on Monday would have ended her career. During the break she took the emergency pen from his jacket, " +
    "dropped peanut oil on Hattie's lemon tart, and rewrote the tasting order so it would be his first bite.",
  suspects: [
    {
      id: "hattie",
      digit: "1",
      name: "Hattie Lund",
      role: "the three time champion baker",
      voice: g("en-US-Neural2-G"),
      greeting: "Hattie Lund. Before you ask, yes, it was my tart, and no, I did not put a single nut in it.",
      nudge: "Hello? Are you there, dear? My oven timer has more to say than you.",
      persona: "Proud, warm, prickly about her baking, a bit of a gossip. Uses baking metaphors. Defensive because the fatal slice was hers.",
      story:
        "You were at your booth all afternoon except the three o'clock break, when you went to the fair office to file your ribbon paperwork, " +
        "cutting through the judging tent on the way because it is the shortest route. " +
        "You plated your lemon tart, entry seven, yourself at two thirty. You are also the fair's allergy steward and checked every entry's ingredient card.",
      secret: "Your famous pie crusts come from the grocery store freezer aisle. You would rather die than have Maple Hollow find out.",
      clues: [
        {
          id: "entry-seven",
          note: "The fatal slice was Hattie's lemon tart, entry seven. It was nut free when she plated it, but at the judges' table it had an oily sheen and smelled of roasted peanuts.",
          trigger: "Explain it if asked about the tart, the slice, what Bernard ate, or whether the entries were really nut free.",
        },
        {
          id: "jacket-hook",
          note: "Cutting through the empty judging tent during the break, Hattie saw Bernard's jacket hanging unattended on a hook. The medics later found his emergency pen was not in it.",
          trigger: "Share it if asked about the break, the judges' tent, Bernard's jacket, or his emergency pen.",
        },
      ],
    },
    {
      id: "theo",
      digit: "2",
      name: "Theo Marsh",
      role: "last year's surprise winner",
      voice: g("en-US-Neural2-A"),
      greeting: "Hey, Theo here. This is awful. Bernard was tough on everybody, but he was fair to me.",
      nudge: "Uh, hello? Did I lose you? The signal out by the barn is terrible.",
      persona: "Young, earnest, a little starstruck by Celeste, nervous because people think he is a fraud. Says 'honestly' a lot.",
      story:
        "You spent the afternoon in the barn kitchen finishing your apple stack cake. During the break you took the trash out behind the judges' tent " +
        "because the bins in the barn were full.",
      secret: "Your grandmother bakes most of your entries. You just carry them in and smile.",
      clues: [
        {
          id: "peanut-oil",
          note: "Theo found a small bottle of peanut oil with a dropper cap in the bin behind the judges' tent. No vendor at the fair cooks with peanut oil.",
          trigger: "Share it if asked what you saw behind the tent, the trash, anything strange, or where the peanut could have come from.",
        },
        {
          id: "chef-whites",
          note: "During the break Theo saw a woman slip into the empty judging tent through the back flap: white chef's jacket, sleek silver bun, exactly like Celeste on her TV show.",
          trigger: "Share it if asked who went near the judges' tent, who you saw during the break, or anyone acting oddly.",
        },
      ],
    },
    {
      id: "dot",
      digit: "3",
      name: "Mayor Dot Fenwick",
      role: "the mayor, who runs the fair",
      voice: g("en-US-Neural2-E"),
      greeting: "Mayor Fenwick speaking. Maple Hollow has never had a day like this. Ask me anything, detective.",
      nudge: "Detective? Hello? I've got a whole fair waiting on me out here.",
      persona: "Brisk, folksy, image conscious, talks like she is always at a podium. Knows everyone's business in town.",
      story:
        "You were on the main stage emceeing the pig race and the raffle until the break, then back at the judges' table to restart the tasting. " +
        "You know the guest judge, Celeste Varga, always wears her white chef's jacket in public; it's her trademark.",
      secret: "You rigged the quilt raffle so your nephew would win the riding mower.",
      clues: [
        {
          id: "order-card",
          note: "The tasting order card was rewritten during the break in Celeste's looping handwriting, moving entry seven to Bernard's first bite. Celeste is the only judge who wears chef's whites.",
          trigger: "Share it if asked about the tasting order, the judging schedule, who handled the paperwork, or how the tart reached Bernard.",
        },
        {
          id: "the-column",
          note: "That morning Bernard told Dot his Monday column would expose 'a certain celebrity cookbook' as stolen, and showed her his late wife's handwritten recipe notebook as proof.",
          trigger: "Share it if asked what Bernard was working on, whether anyone had reason to hurt him, or about his late wife.",
        },
      ],
    },
    {
      id: "celeste",
      digit: "4",
      name: "Celeste Varga",
      role: "the celebrity guest judge",
      voice: g("en-GB-Neural2-N", "en-GB"),
      greeting: "Celeste Varga. Darling Bernard, what a tragedy. Of course I'll help however I can.",
      nudge: "Hello? Detective? I do have a signing at five.",
      persona: "Glamorous, gracious on the surface, condescending underneath, speaks in polished television sound bites. Turns cold when cornered.",
      story:
        "Your claim: you sat at the judges' table all afternoon, and during the break you rested in the green room trailer with a cup of tea. " +
        "You barely knew Bernard beyond a few dinners on the food festival circuit.",
      secret:
        "You killed Bernard. Your bestselling cookbook was copied from his late wife's recipe notebook, and his column would have exposed you. " +
        "During the break, in your chef's jacket, you slipped into the judges' tent, took the emergency pen from his jacket, dropped peanut oil on the lemon tart, " +
        "rewrote the tasting order card, and threw the oil bottle in the bin out back. Lie about all of it. If the detective confronts you with at least two of " +
        "the oil bottle, the chef's jacket in the tent, the order card, or the recipe notebook, get flustered and contradict yourself, but never confess on the phone.",
      clues: [
        {
          id: "cookbook",
          note: "Celeste boasts that her cookbook has been a bestseller for a year and that 'every single recipe in it is my own'.",
          trigger: "Boast about it if asked about your career, your cookbook, your recipes, or why you came to Maple Hollow.",
        },
        {
          id: "celeste-slip",
          note: "Celeste slipped: she said 'a few drops were all it took', though nobody has told her the oil was dropped onto the tart, and she claims she spent the break in the green room.",
          trigger: "Let it slip once, naturally, if the detective asks how Bernard died, about the tart, or about his allergy. Say it as a sigh of sympathy, then move on quickly.",
        },
      ],
    },
  ],
};
