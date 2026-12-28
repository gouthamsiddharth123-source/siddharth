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

For browser connections, set `ALLOWED_ORIGINS` to a comma-separated list of exact trusted origins, for example `http://localhost:5173`. In production, configure HTTPS/WSS at the hosting proxy and set an explicit origin allowlist.

## Protocol

Send `{"type":"join","room":"room-123","name":"Pilot"}`, then send movement messages as `{"type":"move","position":{"x":0,"y":0,"z":0,"yaw":0}}`. Send `{"type":"leave"}` to leave. The server sends `joined`, `player-joined`, `player-moved`, `player-left` and structured `error` events.

## Important limits

This beta uses temporary guest identities and in-memory rooms. It does **not** provide account authentication, persistent accounts, cloud saves, authoritative game physics, moderation, abuse reporting, or durable storage. Do not use it for public production play until authentication, authorization, moderation, TLS deployment, monitoring and server-authoritative gameplay are added. No passwords or secrets are handled by this service.
