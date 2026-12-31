# QUANTA production deployment

This is a single-host Docker Compose deployment guide. It does not provision a
server, DNS, TLS certificate, managed database, email provider, or payment
provider for you.

## 1. Prepare the host

Use a supported Linux server with Docker Engine and the Docker Compose plugin.
Point your domain's DNS A/AAAA records at the server. Keep ports 8080 and 8787
private; only the HTTPS reverse proxy should be reachable publicly.

## 2. Configure secrets

From this directory:

```sh
cp .env.production.example .env
chmod 600 .env
```

Edit `.env`:
- Set `PUBLIC_ORIGIN` to the exact HTTPS origin users will visit.
- Set `DATABASE_URL` to a managed PostgreSQL database with TLS enabled.
- Replace `QUANTA_ADMIN_USERNAMES` with the exact existing admin usernames.
- Keep `QUANTA_MODERATOR_USERNAMES` restricted to trusted moderators.

Do not put credentials in Git, browser code, screenshots, or support messages.
The example values are placeholders and will not connect to a real database.

## 3. Validate and start

```sh
docker compose config
docker compose build
docker compose up -d
docker compose ps
docker compose logs --tail=100 api web
```

The API must become healthy before the web container starts. The web container
serves the client and proxies `/api/` and the `/multiplayer` WebSocket endpoint
to the API container. Keep the public origin and API CORS origin identical.

## 4. Enable HTTPS

Install Caddy on the host and adapt `deploy/Caddyfile.example` to your domain.
Then configure Caddy to load that file and reload it. Caddy obtains and renews
TLS certificates automatically when DNS and inbound ports 80/443 are correct.

The reverse proxy must preserve WebSocket upgrades for `/multiplayer`.
Do not expose the API container port directly to the public internet.

## 5. Verify the live service

```sh
curl --fail https://YOUR_DOMAIN/
curl --fail https://YOUR_DOMAIN/ready
docker compose ps
```

Then manually test registration/login, profile persistence after an API
restart, a private room, a multiplayer WebSocket connection, creator publishing,
and admin-only moderation using non-production test accounts first.

## 6. Backups and recovery

Back up the managed PostgreSQL database using the provider's automated backups
and periodically test restoring a backup into a separate database. Also back up
the Docker named volume `quanta-data`, which contains room snapshots and any
file-backed state. Store backups encrypted and outside this server. Define a
retention policy and restrict restore access.

## Important current limitations

- The PostgreSQL adapter currently persists account/social/creator state in a
  single JSONB state row and is intended for one API writer instance. Do not
  scale the API horizontally until normalized transactional storage and
  cross-instance concurrency control are implemented.
- Room snapshots still use the API container's persistent `/data` volume.
- Email verification and password recovery are not active until an email
  provider and secure token workflow are implemented and configured.
- QUANTA Plus is a local preview; there is no live payment checkout.
- A healthy container or successful HTTP health check does not certify game
  correctness, security, load capacity, or production readiness.

Do not announce a public launch until backups, restore, TLS, monitoring, account
recovery, moderation, and device/browser testing have been completed.
