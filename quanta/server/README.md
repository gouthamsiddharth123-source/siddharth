# QUANTA Multiplayer Server (guest-room beta)

This is a WebSocket room relay for small live play sessions. It provides room joins, guest or account-authenticated player names, movement plausibility checks, player join/leave events, shared objectives, collaborative Build Lab blocks, a health endpoint, room limits, a 500-connection global cap, payload limits, origin checks, API rate limiting and heartbeat cleanup. Movement updates use a 35-units-per-second envelope with a 2.5-unit startup grace; this helps reject obvious teleports but is not server-authoritative physics.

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

Send `{"type":"join","room":"room-123","name":"Pilot"}`, then send movement messages as `{"type":"move","position":{"x":0,"y":0,"z":0,"yaw":0}}`. Send `{"type":"leave"}` to leave. Multiplayer rooms also support preset quick chat using keys `hello`, `follow`, `build`, `gg`, `thanks`, `help`, `ready`, `wait` and `nice`. The server broadcasts only the fixed phrases and enforces a per-player cooldown; arbitrary text messages are rejected. This is not free-text chat. An authenticated QUANTA account can include its session token in the join message; the server verifies it and uses the account's registered username instead of the supplied display name. Account sessions expire after seven days by default; the multiplayer heartbeat checks active authenticated connections and removes expired sessions from their rooms, downgrading those connections to guests. Logging out revokes that token across every active multiplayer connection using it, not just the browser that sent the logout request. `createMultiplayerServer` accepts `sessionTtlMs` for controlled deployments and tests; it must be a positive safe integer. The server processes each WebSocket client's incoming messages in receive order, ignores queued work after that socket closes, and sends `joined`, `player-joined`, `player-moved`, `player-left` and structured `error` events. Graceful shutdown stops the heartbeat, waits for in-flight heartbeat work, terminates active sockets, closes the HTTP listener and waits for queued room-state writes; the port can then be reused by a replacement server. A room member can also send `{"type":"objective","action":"collect","key":"world0:crystal:1"}`. Valid objective keys are recorded once per room and broadcast as `objective-collected`; repeats receive `objective-already-collected`. Each room is capped at 128 objective keys to bound memory. The `joined` event includes an `objectives` array so later joiners can restore the room snapshot. Build Lab collaboration uses `build` / `place` and `build` / `remove` messages. The server validates block IDs, coordinates, shape and palette indices, caps each room at 48 blocks, broadcasts edits, and includes the current block list in later join snapshots. Objective collections and Build Lab blocks are saved in the separate room-state JSON file; this is shared server-side room progress, not an account-owned cloud blueprint.

Sky Racers clients also send `race` state updates. The server accepts at most 30 race-state updates per client per second, checks forward progress and lap transitions, and rejects implausible lane changes (7 units/s), acceleration (22 units/s plus a small boost-gate allowance) and braking (30 units/s). These checks make obvious state jumps harder; the client still simulates the race and this is not authoritative race physics or a trusted leaderboard.

This is a synchronization primitive only: it does not award XP or coins and does not verify that a player legitimately reached an objective.

## Account and cloud-profile API foundation

The server now exposes a basic account API on the same HTTP origin:

- `POST /api/register` with JSON `{"username":"Pilot_One","password":"a-long-password-here"}`
- `POST /api/login` with the same fields; successful responses return a bearer token.
- `GET /api/profile` with `Authorization: Bearer <token>`
- `PUT /api/profile` with the bearer token and JSON `{"profile":{...}}`
- `POST /api/logout` with the bearer token.
- `GET /api/creator-projects` lists the signed-in account's private Creator Studio drafts.
- `GET /api/creator-projects/:id` returns one private draft; other accounts receive `404`.
- `PUT /api/creator-projects` with bearer token and JSON `{"project":{"name":"My Obby","description":"Draft","genre":"Obby","objects":[]}}` creates a private draft. Include the returned `id` in later saves to update it.
- `DELETE /api/creator-projects` with the bearer token and JSON `{"id":"<draft-id>"}` deletes a draft owned by the signed-in account.
- `GET /api/friends` to list friends, incoming requests and outgoing requests. Each friend entry also includes an `online` boolean derived from an active authenticated multiplayer room connection; no room code or location is exposed.
- `POST /api/friends/request` with JSON `{"username":"OtherPilot"}` to send a friend request.
- `POST /api/friends/respond` with JSON `{"requestId":"...","accept":true}` (or `false`) to accept or decline an incoming request.
- `DELETE /api/friends/request` with JSON `{"requestId":"..."}` to cancel an outgoing request (only its sender can cancel it).
- `DELETE /api/friends` with JSON `{"friendId":"..."}` to remove a friend from both friend lists.
- `GET /api/room-invites` to list incoming and outgoing private-room invitations.
- `POST /api/room-invites` with JSON `{"friendId":"...","room":"q-roomcode-w0"}` to invite an existing friend to a private room.
- `POST /api/room-invites/accept` with JSON `{"inviteId":"..."}` to accept an invitation and receive its room/world.
- `DELETE /api/room-invites` with JSON `{"inviteId":"..."}` to revoke an invitation created by the signed-in account.

Usernames are 3–20 letters, numbers or underscores. Each account can have at most 200 friends and 100 pending friend requests (incoming and outgoing combined); the server also caps pending requests at 10,000 globally. A request is rejected when either person has reached their friend-list or pending-request limit, and accepting a request cannot exceed the friend-list limit. Passwords must be 12–128 characters. Passwords are stored as scrypt hashes with per-account random salts; raw passwords are not stored. Profile JSON is capped at 32 KiB. API requests are capped at 40 KiB and rate-limited per client IP. Accounts, friend links, friend requests and cloud profiles are stored in a JSON file at `QUANTA_DATA_FILE`, defaulting to `./data/accounts.json` relative to the server process working directory. Keep this file on a private persistent disk, exclude it from source control and protect backups. The account database is limited to 32 MiB by default; the store rejects oversized files before parsing and rejects oversized snapshots before replacing the last valid file. Failed cloud-profile writes also restore the previous in-memory profile and timestamp. Failed Creator Studio draft saves restore the prior in-memory draft revision (or remove a newly created draft) when persistence is rejected. Friend-request creation, acceptance and cancellation also roll back their in-memory changes when persistence fails. The account database also keeps an atomically replaced `.bak` copy of the last verified primary snapshot and attempts recovery from it when the primary file is missing or invalid. Backup and primary files are subject to the configured database size limit. Private-room invite creation, acceptance and cancellation, published-world saves, and report submission use the same rollback protection. `createMultiplayerServer` accepts `maxDatabaseFileBytes` as a positive safe integer for controlled deployments and tests. Configure `ALLOWED_ORIGINS` with the exact QUANTA website origin (scheme and host, no path), for example `ALLOWED_ORIGINS=https://play.example.com`. The account API answers CORS preflight requests for configured origins and rejects browser API requests from origins outside that allowlist. In Avatar Studio, set **ACCOUNT SERVER URL** to the server's `https://` origin; local development defaults to `http://localhost:8787`. Session tokens are temporary in-memory sessions (seven-day expiry); users must sign in again after a server restart. Signing out invalidates that token and immediately removes any multiplayer sockets authenticated with it from their current rooms; those sockets cannot use the signed-out token to rejoin.

Avatar Studio cloud profiles use version 3 and include avatar cosmetics, progression, achievements, a Build Lab blueprint (up to 48 blocks), per-world checkpoints and best completion times. The client automatically saves after supported changes when signed in. Version 2 profiles remain readable. This cloud backup is account-scoped profile JSON, not a shared cloud building session. Private room invitations are stored with account data. Pending invitations expire after 24 hours; once accepted, the invited friend keeps access until the inviter revokes the invitation or the friendship is removed. The inviter can add multiple friends to the same reserved room (up to 15 invitees per sixteen-player room, with a separate account-wide cap of 50 active invitations). Only the inviter and each individually accepted invitee can join; revoking one invitation removes only that friend's access. Room reservations stay private after pending invitations expire and are not recycled as public room codes. Guest accounts and unrelated signed-in accounts are rejected. Revoking an accepted room invitation or removing the friendship blocks future joins; either action also ejects a connected invitee from an affected private room when no other accepted invitation grants access. Room codes are never reused by the server. Room membership, player positions and live race state remain temporary. Shared objective collections and Build Lab block snapshots are persisted separately in `QUANTA_ROOM_DATA_FILE` (default `./data/rooms.json`), so those two kinds of room progress survive orderly server restarts. Keep this file on private persistent storage and back it up separately from account data. The room-state file is limited to 8 MiB and 500 saved rooms; this is local JSON-file persistence, not a replicated database.

This is an initial self-hosted account/profile persistence foundation, not a production identity platform. It does not include email verification, password reset, multi-factor authentication, account recovery, session revocation across server instances, database replication, or a managed cloud deployment. Use HTTPS in production, configure persistent private storage, and complete a security review before public launch.

## Creator Studio and public world publishing

The browser app includes a separate 3D Creator Studio. Creators can add box, sphere, cylinder, cone and torus primitives; select and rename objects; edit position, uniform scale and colour; duplicate/delete objects; save/reopen up to 30 local projects; and import/export portable `.quanta.json` project files. A project is limited to 120 scene objects. The local showcase is browser-local and is not public.

For online publishing, run this same account server and sign in from Avatar Studio. The Creator Studio has an account-server-origin field and uses these endpoints:

- `GET /api/worlds` lists up to 100 public world descriptors; login is not required.
- `GET /api/worlds/:id` returns the validated primitive scene for a public world.
- `POST /api/worlds/:id/report` with `Authorization: Bearer <token>` and JSON `{"reason":"broken","note":"Optional details"}` submits a private report. Reasons are `inappropriate`, `harassment`, `misleading`, `broken` and `other`; notes are optional and limited to 240 characters. A user can report a given world once and submit at most 10 reports per rolling 24 hours. Creators cannot report their own worlds. Reports are kept in the private database for up to 180 days and removed when their world is unpublished.
- `GET /api/worlds/:id/revisions` with the bearer token lists the owner's saved published-world revisions (up to 10 previous versions plus the current version).
- `POST /api/worlds/:id/restore` with JSON `{"revision":1,"expectedRevision":3}` restores an owner's earlier revision as a new revision. The expected revision prevents a stale editor from overwriting a newer publish; stale updates/restores return `409 world_publish_conflict`.
- `POST /api/worlds` with `Authorization: Bearer <token>` and JSON `{"project":{"name":"Crystal Garden","description":"A sample world","objects":[{"type":"box","name":"Starter Cube","x":0,"y":1,"z":0,"scale":1,"color":"#67dfff"}]}}` publishes a world or updates a world owned by that account.
- `DELETE /api/worlds` with the bearer token and JSON `{"id":"<world-id>"}` unpublishes a world owned by the account.

The API accepts seven genres (Adventure, Obby, Racing, Sandbox, Social, Puzzle, Other), five primitive types (box, sphere, cylinder, cone, torus), six gameplay markers (spawn, checkpoint, star, key, goal, hazard) and locked-door obstacles, with bounded transforms, colours and text fields. These marker records are declarative data; the server does not accept or execute creator-supplied code. Creator Studio attaches a small compressed JPEG scene preview (maximum 5,000 characters); the public catalog displays this image. SVG and other image types are rejected. Each account may keep up to 30 private creator drafts, separately from its five public worlds. Private drafts are account-scoped and persist in the same database file; public catalog entries remain separate. The server stores up to 5,000 drafts globally. The public catalog stores up to 500 worlds and project data is capped at 30 KiB. Published-world records are stored in the same private `QUANTA_DATA_FILE` JSON database and are included in its backups. Configure a private persistent disk before deploying; no world scripts or executable uploads are accepted.

Online publishing stores and lists a 3D scene package. It does **not** turn the scene into a complete standalone Roblox-style game: there is no user scripting language, custom gameplay logic, asset marketplace, moderator review dashboard, automatic content takedown, or live-play deployment. Community Worlds accepts authenticated user reports and stores them privately for moderation review; reporting does not automatically hide or delete a world. Public worlds can be inspected and copied into Creator Studio; users cannot execute code supplied by another creator.

## Important limits

The service provides account authentication, file-backed account/profile persistence, a friends system, a public catalog for bounded Creator Studio scene projects, and limited persistence for shared room objectives and Build Lab blocks. Player presence, positions, race sessions and live room membership are not restored after a restart. The room-state JSON file is a single-instance persistence mechanism, not a replicated or transactional production database. Friends can send and accept private-room invitations from the Friends panel. This beta does **not** provide server-authoritative game physics, free-text chat, a moderator review dashboard, automated content takedown, production hosting or multi-instance room synchronization. Authenticated abuse reports can be submitted for future moderation review, but they are not automatically actioned. Preset Quick Chat is available in private and public rooms, with fixed phrases and server-enforced cooldowns; it is not a moderated free-text chat system. Do not use it for public production play until authorization, moderation and reporting, TLS deployment, monitoring, data protection, production-grade database storage and server-authoritative gameplay are completed.
