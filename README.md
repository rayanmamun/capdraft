# CapDraft prototype (v1 test build)

A browser-first multiplayer drafting game: share a room link, draft picks with a token budget
in a turn-based auction, then an AI Judge crowns the winner and everyone can save a results image.

This build covers the PRFAQ's 30-day test scope: **turn-based auction, shareable room link,
AI Judge with rationale, post-game image export**. Also included because they were cheap:
spectator / big-screen view (`?watch=1`), optional one-line pitches in the Showdown,
host can reroll the board or swap single picks (the host peeks A to Z; each pick is drawn at random only when it comes up, so nobody knows the order), reconnect on the same phone, round-win tally.

Not built (per the PRFAQ): accounts, native apps, leaderboards, voice chat, public matchmaking,
Silent Auction.

## How a round works

1. The host opens the site, picks a name and starts a room, then shares the link (`/r/ABCD`).
2. Friends open the link, type a display name and join. Up to 12 players; anyone can "Just watch".
3. The host picks a prompt (preset or custom), token budget (15/20/50), picks per team (3/4/5)
   and turn timer (30s/60s/none), then builds the board. Picks have no prices.
4. Auction: the opening player puts a pick up with an opening bid. Going around the table, each
   player bids more or passes; once you pass you're out for that pick. Last one standing wins it.
   The next player puts the next pick up. You can bid every token you have left. If you run out
   of tokens with empty slots, you're auto-drafted the next picks for free, so nobody waits on you.
   If only one player can still bid, they get each pick for 1. Timer runs out = auto-pass (or the
   pick opens at 1). The host can also skip a stuck player.
5. Showdown: squads side by side, optional pitch, the host calls the Judge.
6. Results: winner, headline, rationale, a score, take and roast per team, "Share results image",
   "Play another round".

## Run it on your computer

Needs Node 20 or newer.

```bash
npm install
npm start            # http://localhost:3000
npm test             # rules check + 3-phone simulated game, 2 rounds
```

Without an API key the game uses a **stand-in board and judge** (clearly labelled in the UI) so you
can test the flow for free. To switch on the AI:

```bash
ANTHROPIC_API_KEY=sk-ant-... npm start
```

## Settings (environment variables)

| Variable | Default | What it does |
|---|---|---|
| `ANTHROPIC_API_KEY` | none | Turns on the AI board and AI Judge. Server-side only. |
| `CLAUDE_MODEL` | `claude-sonnet-5-6` | Model for board + judge. Rough cost per round: Sonnet about 5 cents, `claude-haiku-5-5` well under a cent, `claude-opus-5-6` about 10 cents. |
| `CLAUDE_EFFORT` | `low` | Thinking effort. Low keeps the game snappy. |
| `AI_DAILY_LIMIT` | `300` | Max AI calls per day across all rooms; after that it falls back to the stand-in. |
| `AI_ROOM_LIMIT` | `25` | Max AI calls per room. |
| `PORT` | `3000` | Set by the host automatically. |

On Opus or Sonnet, a declined request is retried on a fallback model (`fallbacks: "default"`); Haiku has
no server-side fallback. If an AI call fails for any reason, the game uses the stand-in so it never gets stuck.

## Beta-test numbers

`GET /api/stats` returns counts since the server started: rooms created, rounds started and
completed, rooms that played 2+ rounds, results images saved, AI vs stand-in use. The server also
logs one JSON line per event (room created, round completed, image exported), which you can read
in the host's log viewer. These map to the PRFAQ success criteria (2+ rounds, image shares).

## Hosting

`render.yaml` sets up one free Render web service (WebSockets supported). Free instances sleep
after about 15 minutes with no visitors, take up to a minute to wake, and rooms live in memory,
so they reset whenever the server restarts or sleeps. Fine for beta tests; a paid instance
(or a Redis store) would fix it later.

## Files

- `server/index.js` web server, rooms, real-time sync (Socket.IO), turn timers, stats
- `server/game.js` the auction rules
- `server/ai.js` Claude API calls for the board and the Judge
- `server/standin.js` stand-in board and judge used without a key
- `public/` the mobile web app (plain HTML/CSS/JS, no build step), `image.js` draws the results image
- `test/` rule checks and a multi-phone simulation
