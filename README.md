# Dial-a-Mystery

![Dial-a-Mystery: a murder mystery you solve by phone](docs/cover.png)

> **Try it:** call **(405) 331-6872** (you need the judges' code from the testing instructions) · watch the live case board at **https://davidvbot.tail5fcca1.ts.net/** · demo video: **https://youtu.be/ktNWcQzKRPI**. Live until Feb 16, 2027. The board shows the live response time for each call.
>
> For mystery fans and game nights: no app, no screen, just a phone. The same engine runs any case written as data, so it also fits role-play practice (sales calls, interviews).

A murder mystery you play with a phone call. Dial in, hear the case, and press a key to be patched through to a suspect. Every suspect is a live AI voice with their own personality, alibi, secret, and clues, running on Twilio ConversationRelay and Claude.

Three cases ship with it:

- **The Last Light at Gull Point** (`gull-point`). The lighthouse keeper is dead at the bottom of the tower stairs. Four people were stranded on the island by the storm. You have a phone, a switchboard operator, and one accusation.
- **Dead Air at 1340 AM** (`dead-air`). The late-night radio host went silent mid-show, poisoned at his own microphone, minutes before a big on-air announcement.
- **Death by Dessert at the Maple Hollow Bake-Off** (`bake-off`). A cozy one: the head judge, deathly allergic to peanuts, collapses after one bite of a certified nut-free lemon tart.

## How to play

| Key | Does |
|---|---|
| 1 to 4 | Call a suspect (each one has a different voice) |
| 0 | Back to the operator. You can also just say "put me through to the captain" |
| * | The operator reads your notebook: every clue you have found |
| # | Make your accusation. One shot. Or tell the operator you are ready, then just say the name. |

Talk naturally. Interrupt a suspect mid-sentence and they stop, and they remember only what you actually heard.

Go quiet and whoever is on the line checks on you, in character. Stay silent through two nudges and the operator hangs up politely, so an abandoned call does not run up minutes.

When you accuse, you hear the solution and your score: clues found, suspects questioned, points, and a rank from Rookie to Chief Inspector.

## How it works

![How it works: phone, Twilio ConversationRelay, game engine, Claude, live case board](docs/how-it-works.png)

- `POST /twiml` returns `<Connect><ConversationRelay>` with DTMF detection on and the case briefing as the welcome greeting. `/twiml?case=dead-air` picks a case, `?case=daily` rotates one per day. The case id rides along as a `<Parameter>` and arrives in the `setup` message's `customParameters`, so each call plays its own case.
- `/relay` is the ConversationRelay WebSocket. Each call gets its own `Game`.
- Pressing a key sends a `language` message that swaps the text to speech voice mid-call, so each suspect sounds different.
- Each suspect is prompted with only their own slice of the case file (`src/case.ts`). The killer is told to lie. Nobody can leak what they were never told.
- When a suspect lets a clue slip they call the `reveal_clue` tool, which writes it to your notebook. Tool calls are checked against that suspect's own clue list. If the model calls the tool without saying anything, the brain returns the tool result and asks for the spoken line, so the caller never gets dead air.
- The operator has `connect_call` and `start_accusation` tools, so you can navigate and accuse by voice as well as by keypad.
- `interrupt` messages trim the suspect's memory to the words the caller actually heard.
- ConversationRelay has no silence event, so the game runs its own timer that starts once the last line has had time to play.
- On a verdict, the game speaks the solution and score and sends `end` with `handoffData` like `{"solved":true,"clues":6,"points":180,"rank":"Detective Inspector"}`. Twilio posts that to the `<Connect action>` URL (`/ended`), which logs it and hangs up.
- Suspect portraits live in `public/portraits/<case>-<suspect>.jpg` (and `operator.jpg`); the board picks them up without a restart and falls back to its own line art for any that are missing.
- `/` is a live case board. Open it next to the call and watch suspects light up, the transcript scroll, and clues land in the notebook in real time (Server-Sent Events). It follows one call at a time (two callers' transcripts never mix; add `?call=<CallSid>` to pin one), and catches up if you open or refresh it mid-call.
- The board also shows how fast the voices on the line answer (suspects and operator): the server's time from the caller's finished sentence to the first word it sends back (median and slowest 10%), so real latency numbers can go in the write-up.

## Run it

Needs Node 23.6 or newer (runs TypeScript directly) and pnpm.

```sh
pnpm install
cp .env.example .env   # add your ANTHROPIC_API_KEY
pnpm test              # unit and protocol tests, no keys needed
pnpm play              # play in the terminal, no phone needed
pnpm play dead-air     # or bake-off, to play another case
pnpm playtest bake-off 5   # Claude plays detective 5 times; prints transcripts and a solve rate
```

The playtest is how to tune a new case: if the AI detective never finds a clue, the clue's trigger is too narrow, and if it solves every run in a few turns, the killer gives too much away.

### On a real phone

1. Start the server: `node --env-file=.env src/server.ts`
2. Expose it: `ngrok http 8080`, then set `PUBLIC_HOST` to the ngrok hostname and restart.
3. In the Twilio Console, set your phone number's voice webhook (HTTP POST) to `https://<PUBLIC_HOST>/twiml` (add `?case=dead-air` or `?case=daily` to pick a case, or set `CASE` in `.env`).
4. Open `https://<PUBLIC_HOST>/` for the case board and call the number.

### Keeping a public number safe

Anyone who knows the number can call it, and every call uses your Anthropic and Twilio credit. Before you share it:

- Set `TWILIO_AUTH_TOKEN` (Twilio Console, Account info). Then `/twiml` and `/ended` only answer requests Twilio signed, and the relay socket only opens for the short-lived token in our own TwiML or a Twilio-signed handshake. Strangers get 403 or 401 and never reach Claude.
- `CALL_CODE` (optional, for example a 4 digit number) makes the operator ask for a code before the case starts. Callers type it or say it, in any form ("4821", "four eight two one", "the code is 4821"), and get three tries; then the operator explains where to find it and says goodbye. Give the code only to the people who should play (for a contest, in the judges' testing instructions). Unset means no code.
- `MAX_CALLS_PER_DAY` (default 100, 0 for no cap) limits how many cases can start in one Pacific day; later callers hear "please call back tomorrow". Only callers who got past the code count.
- `MAX_CALLS` (default 3) caps calls at once; extra callers hear a busy message. `MAX_CALL_MINUTES` (default 30) ends long calls politely in the operator's voice; the caller can call back from the same number within a day and pick up the case where they left it, with the same clues and detective name.
- `LEADERBOARD_FILE` (optional, for example `/data/leaders.json` on a mounted volume) keeps **today's best detectives** across restarts. Each call gets a code name (never the caller's number); the verdict tells the caller their place, and the case board lists today's top five (Pacific time).
- Put a monthly spend limit on the Anthropic key.
- If Claude is overloaded before a suspect has said a word, the turn is retried once and then tried on a fallback model (`FALLBACK_MODEL`, default `claude-sonnet-5-5`; `none` turns it off). Once words have gone out, the game covers the error in character instead of repeating itself.

If calls fail right after you set `TWILIO_AUTH_TOKEN`, check the server log for `relay refused` and make sure `PUBLIC_HOST` is exactly the hostname in your Twilio webhook URL (Twilio signs the exact URL it calls).

To host it for weeks instead of on your laptop, the `Dockerfile` builds a small image: set `ANTHROPIC_API_KEY`, `PUBLIC_HOST`, `TWILIO_AUTH_TOKEN` and the port your host gives you, and point the number's webhook at `https://<PUBLIC_HOST>/twiml`. The host must support WebSockets. Check `https://<PUBLIC_HOST>/health` says ok.

**Keep one instance always running.** Twilio gives a webhook about 15 seconds; a host that scales to zero can miss that on the first call and the caller hears Twilio's "application error". Pick an always-on plan (or a minimum of one instance) and add a free uptime monitor that requests `/health` every 5 minutes.

### For judges

- Call the number on the submission page. The operator first asks for the 4 digit code from the testing instructions: type it on the keypad or just say it. Then the case of the day plays. Talk naturally ("I'd like to speak to the captain") or use the keypad: 1 to 4 for suspects, star for your notebook, zero for the operator, pound to name the killer.
- Open the case board URL on the submission page while you call to watch suspects, transcript and clues update live. The operator tells you your detective name (for example "You're Detective Ace Greer"); if others are calling at the same time, click that name at the top of the board to follow your own call.
- A case takes 5 to 15 minutes; calls end politely after `MAX_CALL_MINUTES`, and calling back from the same number picks up the case where you left it. If every line is busy, the operator says so: call back in a few minutes.

## Writing your own case

A case is plain data (see `src/case.ts` and `src/cases/`): a briefing, an operator voice, and suspects with a keypad digit, voice, persona, story, secret, and clues (each with a trigger describing when the suspect should let it slip). Add it to `src/cases.ts` and it is live at `/twiml?case=<id>`. The test suite checks every case for unique keypad digits and clue ids, a culprit who is really a suspect, and that no suspect's prompt contains another suspect's clues.

The same engine works for anything that is "call a character and find things out": sales and support role-play drills, interview practice, language practice, or an escape room hotline.

## Screenshots

`node scripts/board-snapshot.ts docs/board.png` plays a scripted game through the real server (no phone, no API key) and screenshots the case board with headless Chromium (or headless Firefox with `BROWSER=firefox`, or `BROWSER=firefox-screenshot` where WebDriver hangs). Add `--mid` to stop before the accusation, `--case dead-air` or `--case bake-off` for the other cases, and `SIZE=390x844` for a phone-sized board (the default is 1920x940, a 1080p screen). `docs/board-mid.png` and `docs/board-solved.png` were made this way.

## License

MIT
