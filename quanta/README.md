# QUANTA

QUANTA is a browser-based 3D game hub built with Three.js and Vite. The repository now includes eight playable 3D worlds, a player progression/profile layer, guest and authenticated multiplayer rooms, account/friends/private-room APIs, a 3D Creator Studio and a public catalog for safe creator-made scene projects.

## Run the game locally

Install Node.js 26 LTS or newer. Open this `quanta` folder in Terminal or VS Code:

```sh
npm install
npm run dev
```

Open the local address printed by Vite. The browser game can run without the account server; sign-in, cloud saves, friends, private rooms and online world publishing need the server. Vite proxies `/api/` and `/multiplayer` to `QUANTA_DEV_API_TARGET` (default `http://localhost:8787`) for same-origin LAN testing; add the exact LAN dev-server origin to the API's `ALLOWED_ORIGINS`.

## Run the account and multiplayer server

Open a second terminal:

```sh
cd server
npm install
npm test
npm start
```

The server listens on port `8787` by default. Health check: `http://localhost:8787/health`. In the game, Avatar Studio lets you set the account API origin; local default is `http://localhost:8787`.

For local development, the server allows `http://localhost:5173` and `http://127.0.0.1:5173`. Set `ALLOWED_ORIGINS` to the exact website origin before hosting. Set `QUANTA_DATA_FILE` to a private path on persistent storage. The JSON database includes account password hashes, friends, private-room invitations, cloud profiles and published Creator Studio worlds. Do not commit it or place it in a public static directory. More deployment and API details are in [server/README.md](server/README.md).

## Avatar Studio

Avatar Studio includes twelve character choices: Explorer, Fox, Dragon, Robot, Panda, Unicorn, Wolf, Frog, Cat, Shark, Octopus and Dinosaur, with a random "Surprise Me" picker and four profile frames. Saving an avatar retains it in the local player profile, includes it in profile backups and queues an account cloud-profile sync when signed in. The QUANTA Plus preview links directly to Avatar Studio. Plus is still pre-launch: the page only saves a local billing preference, with no checkout or active membership.

## Multiplayer server safeguards

The server limits each player to 30 movement updates per second and 12 persistent world actions per second. Excess updates are rejected before room broadcasts or persistence work. Movement also has a server-side distance/speed check; these safeguards reduce abuse but do not provide server-authoritative physics.

## Docker deployment

The repository includes a two-container deployment for a single-host prototype. It serves the Vite client with Nginx and proxies the account API and multiplayer WebSocket through the same public origin.

Use Docker Engine with the Compose plugin:

```sh
cp .env.docker.example .env
# Edit PUBLIC_ORIGIN and QUANTA_MODERATOR_USERNAMES in .env.
docker compose up --build -d
docker compose ps
docker compose logs -f
```

The website binds to `WEB_BIND_ADDRESS` (`127.0.0.1` by default) on `WEB_PORT` (8080 by default), so a same-host TLS proxy can reach it without exposing the plain-HTTP port publicly. Set `WEB_BIND_ADDRESS=0.0.0.0` only when LAN clients or a remote proxy must connect directly. Nginx forwards `/api/` to the API container and upgrades `/multiplayer` WebSocket connections. The API is not published directly to the host. Account and room JSON files are stored in the persistent `quanta-data` Docker volume. Back up that volume independently before upgrades. **Do not run `docker compose down -v` when you need to keep player data.**

For a public domain, put a TLS reverse proxy or managed HTTPS load balancer in front of the web container, set `PUBLIC_ORIGIN` to the exact HTTPS origin (scheme and host, no path or trailing slash), and set `WEB_PORT` to the private port reachable by that proxy. QUANTA's Nginx container does not terminate TLS itself. Keep the API and data volume private; do not expose port 8787 publicly.

To enable moderation, set `QUANTA_MODERATOR_USERNAMES` to a comma-separated list of existing QUANTA account usernames. Moderators sign in normally in Avatar Studio, then open **COMMUNITY → MODERATION QUEUE**. The server checks this allowlist for every review action. Moderators can dismiss or reopen a report, hide a reported world from the public catalog, or restore it. An empty allowlist disables review actions. Configure only trusted adult-operated moderator accounts.

Local Vite development uses the API on port 8787. When opening the dev server from another device on the LAN, the Vite proxy forwards `/api/` and `/multiplayer`; set `ALLOWED_ORIGINS` on the API to include the exact dev-server origin. `QUANTA_DEV_API_TARGET` can override the API origin for this proxy.

## Worlds and controls

The Discover hub and in-game toolbar both open the shared Settings panel. Sound, graphics quality and camera sensitivity are saved locally; saved graphics quality is applied on startup, and Reset Settings restores the defaults. The hub includes Crystal Islands, Neon City, Sky Racers, Wild Frontier, Dungeon Run, Ocean Quest, Star Arena and Build Lab. Each has its own objective loop or creation mechanics. Desktop controls include WASD/arrow keys, Space to jump, Shift to sprint, mouse drag to rotate the camera, mouse wheel to zoom, P/Escape for pause and V to reset the game camera. Touch screens use on-screen movement, jump and sprint controls with touch camera gestures. Creator Studio playtest uses its own on-screen movement pad and jump button; drag the 3D view to look around.

## Creator Studio

Open **CREATE** from the hub. The editor supports one-click Obby Course, Castle and Race Gate starter kits plus 3D boxes, spheres, cylinders, cones, rings, spawn points, checkpoints, collectible stars, puzzle keys, locked doors, reset zones and finish gates; the Puzzle Kit demonstrates key-and-door progression; viewport selection; Ctrl/⌘-click or Shift-click multi-selection in the viewport or object list; group dragging with shared spacing and bounds-safe XZ/Y movement; group duplication, deletion, clipboard copy/paste and colour editing; object naming; position, uniform scale and Y-rotation controls; direct drag movement across the ground plane or vertically; optional half-unit grid snapping; a terrain brush with continuous click-and-drag painting, adjustable square brush radius (0–3), paint/raise/lower/smooth terrain modes with soft height falloff, independently sculptable stacked terrain layers, and adjustable sculpt strength (0.05–0.60), grass/sand/stone/snow/lava-rock materials with distinct roughness and metallic surface finishes (plus a subtle lava-rock glow), and five starter height layers; Forest Grove, Desert Ruins and Snowfield environment kits add editable primitive scenery in one step; terrain tiles use shared corner heights from adjacent tiles to form sloped transitions across uneven ground, keep stacked height layers separate when blending, and retain the normal saved scene-object format for playtesting and project import/export, copied, recoloured and undone as one brush stroke; up to 50 undo/redo history states with toolbar buttons and Ctrl/⌘+Z, Ctrl/⌘+Shift+Z shortcuts; in-memory object copy/paste with Ctrl/⌘+C and Ctrl/⌘+V, duplicate with Ctrl/⌘+D, and delete with Delete/Backspace; duplication and deletion; local project save/reopen; JSON project import/export; and a third-person playtest mode with adjustable follow-camera zoom (mouse wheel or on-screen zoom buttons), collision against placed objects, star collection, checkpoint activation, respawning and a finish gate that unlocks after all stars are collected. Named Moving Platform objects oscillate horizontally during playtests and carry a grounded player with the platform; named Moving Hazard markers travel along a bounded route and trigger the existing checkpoint reset when touched. Playtest completion times, personal-best times, best star counts, last-run times and completion counts are saved locally per project; the 200 most recently completed project records are retained. The Creator Studio displays this record while editing or testing a project; checkpoints support respawning during a test. Projects have a 120-object limit and can be stored in a local showcase or saved privately to your signed-in account (up to 30 cloud drafts). Private cloud drafts are not visible in Community until you explicitly publish them.
The Creator Studio includes four live world-atmosphere presets (Bright Day, Warm Sunset, Midnight and Misty Morning), a distance-fog toggle, and custom sun intensity, direction and height sliders. Preset, fog and custom sun values are stored in local project snapshots and JSON exports, restored on reopen and included in undo/redo history. The same normalized settings are now included in private cloud drafts and published-world records. Lighting is still an editor preview feature, so rendering may differ across devices.

Sign in and configure the account server origin to use **PUBLISH ONLINE**. Public worlds can be discovered in **COMMUNITY** with generated compressed 160×90 scene thumbnails, search and up to 500 browser-saved bookmarks. Bookmark changes are only applied when browser storage accepts the update, and overlapping catalog refreshes cannot replace a newer result with an older response. Creators can classify worlds as Adventure, Obby, Racing, Sandbox, Social, Puzzle or Other, and the Community panel can filter by genre and sort by newest publication, most recently updated, name A–Z or scene-object count; the catalog sorting is deterministic and does not mutate its API response data. The public catalog stores bounded scene descriptions and primitive transforms (including Y rotation), not creator-provided executable scripts. Opening another creator's world loads a copy in the editor. Each account can publish up to five worlds. Signed-in accounts can submit private reports; report review is available only to usernames listed in the server-side QUANTA_MODERATOR_USERNAMES allowlist. The moderation queue supports dismiss/reopen and hide/restore visibility actions; it is a human review tool, not automatic content moderation.

## Current boundaries

This is an expanding, testable game-platform prototype, not a complete Roblox replacement or finished commercial product. Creator Studio does not yet have a user scripting language, arbitrary asset uploads, a full game publishing runtime or a monetization marketplace. The public catalog stores 3D scenes rather than complete games. Multiplayer movement is relayed by the server; game physics and collectible awards are not server-authoritative. Live room membership, player positions and race state are in-memory and disappear on server restart. Shared objective collections and Build Lab block snapshots are saved separately to the room-state JSON file when configured; they are not account-owned cloud saves. There is no live production deployment or production database yet. The Docker Compose configuration is a self-hosting starting point using local JSON files on a persistent volume; it is not a replicated database or managed hosting service. Community reports have an allowlisted review queue with hide/restore actions, but there is no automated moderation or large-scale trust-and-safety operation. Email verification, password recovery, multi-factor authentication and payment checkout are not implemented.

Before public launch, deploy the client over HTTPS and the server over HTTPS/WSS, use persistent private storage and a real database, complete security and abuse-prevention reviews, and test the experience on actual desktop and mobile devices. QUANTA Plus remains a pre-launch UI preference, not an active paid membership.


## Admin dashboard

Signed-in accounts listed in the API host's `QUANTA_ADMIN_USERNAMES` setting can open the ADMIN panel. The server independently enforces the allowlist. Moderation review requires the separate `QUANTA_MODERATOR_USERNAMES` setting.
