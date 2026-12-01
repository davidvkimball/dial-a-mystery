# Dial-a-Mystery

A murder mystery you play with a phone call. Dial in, hear the case, and press a key to be patched through to a suspect. Every suspect is a live AI voice with their own personality, alibi, secret, and clues, running on Twilio ConversationRelay and Claude.

**The Last Light at Gull Point.** The lighthouse keeper is dead at the bottom of the tower stairs. Four people were stranded on the island by the storm. You have a phone, a switchboard operator, and one accusation.

## How to play

| Key | Does |
|---|---|
| 1 to 4 | Call a suspect (each one has a different voice) |
| 0 | Back to the operator. You can also just say "put me through to the captain" |
| * | The operator reads your notebook: every clue you have found |
| # | Make your accusation. One shot. |

Talk naturally. Interrupt a suspect mid-sentence and they stop, and they remember only what you actually heard.

## How it works

- `POST /twiml` returns `<Connect><ConversationRelay>` with DTMF detection on and the case briefing as the welcome greeting.
- `/relay` is the ConversationRelay WebSocket. Each call gets its own `Game`.
- Pressing a key sends a `language` message that swaps the text to speech voice mid-call, so each suspect sounds different.
- Each suspect is prompted with only their own slice of the case file (`src/case.ts`). The killer is told to lie. Nobody can leak what they were never told.
- When a suspect lets a clue slip they call the `reveal_clue` tool, which writes it to your notebook. Tool calls are checked against that suspect's own clue list.
- The operator has a `connect_call` tool, so you can navigate by voice as well as by keypad.
- `interrupt` messages trim the suspect's memory to the words the caller actually heard.
- On a verdict, the game speaks the solution and sends `end` with `handoffData` like `{"solved":true,"clues":5}`.
- `/` is a live case board. Open it next to the call and watch suspects light up, the transcript scroll, and clues land in the notebook in real time (Server-Sent Events).

## Run it

Needs Node 23.6 or newer (runs TypeScript directly) and pnpm.

```sh
pnpm install
cp .env.example .env   # add your ANTHROPIC_API_KEY
pnpm test              # unit and protocol tests, no keys needed
pnpm play              # play in the terminal, no phone needed
```

### On a real phone

1. Start the server: `node --env-file=.env src/server.ts`
2. Expose it: `ngrok http 8080`, then set `PUBLIC_HOST` to the ngrok hostname and restart.
3. In the Twilio Console, set your phone number's voice webhook (HTTP POST) to `https://<PUBLIC_HOST>/twiml`.
4. Open `https://<PUBLIC_HOST>/` for the case board and call the number.

## Writing your own case

A case is plain data in `src/case.ts`: a briefing, an operator voice, and suspects with a keypad digit, voice, persona, story, secret, and clues (each with a trigger describing when the suspect should let it slip). Swap in a new `Case` and the whole game follows.

## License

MIT
