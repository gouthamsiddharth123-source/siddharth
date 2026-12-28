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

## Important limits

This beta uses temporary guest identities and in-memory rooms. It does **not** provide account authentication, persistent accounts, cloud saves, authoritative game physics, moderation, abuse reporting, or durable storage. Do not use it for public production play until authentication, authorization, moderation, TLS deployment, monitoring and server-authoritative gameplay are added. No passwords or secrets are handled by this service.
