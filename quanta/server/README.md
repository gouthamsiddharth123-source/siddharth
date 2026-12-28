# QUANTA Multiplayer Server (guest-room beta)

This is a real WebSocket room relay for small live play sessions. It provides room joins, guest player identities, validated movement updates, player join/leave events, a health endpoint, room limits, payload limits, origin checks, rate limiting and heartbeat cleanup.

## Run locally

```sh
cd quanta/server
npm install
npm test
npm start
```

The server listens on `0.0.0.0:8787` by default. Health: `http://localhost:8787/health`. WebSocket endpoint: `ws://localhost:8787/multiplayer`.

## Connect from the QUANTA game

1. In one terminal, run the server commands above.
2. In another terminal, run `cd quanta && npm install && npm run dev`.
3. Open the Vite page, choose a world, and open **MULTIPLAYER BETA**.
4. Keep the server URL as `ws://localhost:8787/multiplayer`, use the same room code on both browsers, and press **CONNECT**.
5. Both players must be in the same selected world. The client automatically adds a world suffix to the room so players in different worlds do not mix.

For a hosted game, enter the deployed `wss://` address and configure that website's exact origin in `ALLOWED_ORIGINS` on the server.

For browser connections, set `ALLOWED_ORIGINS` to a comma-separated list of exact trusted origins, for example `http://localhost:5173`. In production, configure HTTPS/WSS at the hosting proxy and set an explicit origin allowlist.

## Protocol

Send `{"type":"join","room":"room-123","name":"Pilot"}`, then send movement messages as `{"type":"move","position":{"x":0,"y":0,"z":0,"yaw":0}}`. Send `{"type":"leave"}` to leave. The server sends `joined`, `player-joined`, `player-moved`, `player-left` and structured `error` events. A room member can also send `{"type":"objective","action":"collect","key":"world0:crystal:1"}`. Valid objective keys are recorded once per room and broadcast as `objective-collected`; repeats receive `objective-already-collected`. Each room is capped at 128 objective keys to bound memory. The `joined` event includes an `objectives` array so later joiners can restore the room snapshot. Build Lab collaboration uses `build` / `place` and `build` / `remove` messages. The server validates block IDs, coordinates, shape and palette indices, caps each room at 48 blocks, broadcasts edits, and includes the current block list in later join snapshots. This room state is temporary and is not a durable cloud blueprint.

This is a synchronization primitive only: it does not award XP or coins and does not verify that a player legitimately reached an objective.

## Account and cloud-profile API foundation

The server now exposes a basic account API on the same HTTP origin:

- `POST /api/register` with JSON `{"username":"Pilot_One","password":"a-long-password-here"}`
- `POST /api/login` with the same fields; successful responses return a bearer token.
- `GET /api/profile` with `Authorization: Bearer <token>`
- `PUT /api/profile` with the bearer token and JSON `{"profile":{...}}`
- `POST /api/logout` with the bearer token.

Usernames are 3–20 letters, numbers or underscores. Passwords must be 12–128 characters. Passwords are stored as scrypt hashes with per-account random salts; raw passwords are not stored. Profile JSON is capped at 32 KiB. API requests are capped at 40 KiB and rate-limited per client IP. Accounts are stored in a JSON file at `QUANTA_DATA_FILE`, defaulting to `./data/accounts.json` relative to the server process working directory. Keep this file on a private persistent disk, exclude it from source control and backups must be protected. Configure `ALLOWED_ORIGINS` with the exact QUANTA website origin (scheme and host, no path), for example `ALLOWED_ORIGINS=https://play.example.com`. The account API answers CORS preflight requests for configured origins and rejects browser API requests from origins outside that allowlist. In Avatar Studio, set **ACCOUNT SERVER URL** to the server's `https://` origin; local development defaults to `http://localhost:8787`. Session tokens are temporary in-memory sessions (seven-day expiry); users must sign in again after a server restart.

This is an initial self-hosted account/profile persistence foundation, not a production identity platform. It does not include email verification, password reset, multi-factor authentication, account recovery, session revocation across server instances, database replication, or a managed cloud deployment. Use HTTPS in production, configure persistent private storage, and complete a security review before public launch.

## Important limits

This beta uses temporary guest identities and in-memory rooms. It does **not** provide account authentication, persistent accounts, cloud saves, authoritative game physics, moderation, abuse reporting, or durable storage. Do not use it for public production play until authentication, authorization, moderation, TLS deployment, monitoring and server-authoritative gameplay are added. No passwords or secrets are handled by this service.
