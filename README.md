# Tank Arena

A small self-hosted 2-player online tank battle game, inspired by the general
idea of TankTrouble (procedural maze, bouncing shells) but built from scratch.

## How it works

- `server.js` is a Node.js server. It generates a random maze, runs the whole
  simulation (tank movement, bullet physics, collisions, wall bounces, kills)
  60 times a second, and streams the game state to both players over
  WebSockets. The server is authoritative, so there's nothing for either
  player to cheat by editing the page.
- `public/` is the browser client: it renders the canvas and sends your
  keypresses to the server.
- Up to 2 players share a "room." Rooms are created automatically from the
  `?room=` URL parameter (defaults to `main`), so if you ever want to run
  more than one match at a time, just use different room names, e.g.
  `https://yourdomain.com/?room=friday-night`.

## Controls

- Move: `W`/`A`/`S`/`D` or arrow keys
- Shoot: `Space`
- First to 10 kills wins (change `KILLS_TO_WIN` in `server.js` if you want).

## Running it locally

```bash
npm install
npm start
```

Then open `http://localhost:3000` in two browser tabs (or have your friend
connect to your machine's local IP on your LAN) to test it out.

## Hosting it for real (so you and your friend can play over the internet)

You need somewhere that can run a persistent Node.js process with WebSocket
support (this won't work on a purely static host like GitHub Pages).
Reasonable options, roughly easiest to most control:

1. **Render.com / Railway.app / Fly.io** — free or cheap tiers, connect your
   GitHub repo (or upload this folder), they auto-detect Node, run
   `npm install && npm start`, and give you an `https://` URL with WebSocket
   support (`wss://`) built in automatically. This is the path of least
   resistance.
2. **A VPS you already have** (DigitalOcean, Linode, a home server, etc.) —
   install Node.js, copy this folder over, run `npm install`, then run the
   server persistently with something like `pm2` or a `systemd` service:
   ```bash
   npm install -g pm2
   pm2 start server.js --name tank-arena
   ```
   For real internet play you'll also want HTTPS/WSS — put it behind a
   reverse proxy (nginx or Caddy) with a free Let's Encrypt certificate.
   Caddy is the easiest: it does this automatically with a couple lines of
   config.
3. **Quick temporary test** — if you just want to test with your friend
   right now without deploying anywhere, you can run the server locally and
   tunnel it out with `ngrok http 3000`. It'll be `http://` not `https://`
   through ngrok's free tier in some configs, which is fine for a quick test
   but not something to leave running.

Whichever you choose, once it's live, send your friend the URL
(`https://yourdomain.com/?room=whatever`) — the server pairs the first two
people who show up in the same room.

## Tuning the game

Most of the feel of the game lives in constants near the top of `server.js`:

- `TANK_SPEED`, `TANK_TURN_SPEED` — how fast tanks move and turn
- `BULLET_SPEED`, `BULLET_LIFETIME`, `MAX_BULLETS_PER_PLAYER`, `FIRE_COOLDOWN`
- `COLS`, `ROWS`, `CELL` — maze size
- `KILLS_TO_WIN`

Tweak, restart the server, and refresh both browsers.

## Ideas for extending it

- Power-ups (speed boost, shield, extra bullets)
- Sound effects on fire/hit
- A "ready up" screen instead of jumping straight in
- Spectator mode / more than 2 players per room
- Match history / persistent scoreboard across rounds
