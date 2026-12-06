# Deployment: copt.dev

## Current Production Shape

```text
Internet -> Caddy (80/443) -> 127.0.0.1:3000 -> PM2 cluster -> Next.js
                                             -> PostgreSQL 17 on localhost
                              PM2 fork (copt-dev-ingest) -> ingest worker -> Gemini, git, gh
```

## Host

Hetzner Cloud. All host facts (IPv4/IPv6, user, key, OS, Node/Postgres pins) live in `deploy/production.env`; nothing else should hardcode them.

Stack: Node (nvm) | Bun | PostgreSQL (PGDG) | Caddy | PM2. Versions pinned in `deploy/production.env`.

## copt.dev Files

| File | Purpose |
|---|---|
| `deploy/production.env` | Host facts (single source of truth, non-secret) |
| `deploy/provision.sh` | Idempotent server setup, run as root on the host |
| `deploy/bootstrap.sh` | `bun run server:provision`: uploads + runs `provision.sh`, then hardens SSH |
| `deploy/Caddyfile` | Tracked Caddy config, installed to `/etc/caddy/Caddyfile` |
| `scripts/deploy-remote.sh` | Local push -> SSH -> `deploy.sh` -> HTTP 200 verify |
| `deploy.sh` | Remote deploy flow with install, migrate, sync, build, reload, prune |
| `ecosystem.config.cjs` | PM2 runtime config for `copt-dev` (+ `copt-dev-ingest`) |
| `next.config.mts` | Reads `BUILD_DIR` so deploys can switch builds via symlink |

## Rebuild a Server From Zero

1. Create the server with `~/.ssh/id_ed25519_hetzner.pub` as root key. Update `deploy/production.env` if the IP changed.
2. `ACME_EMAIL=<cert-notice address> bun run server:provision`. `ACME_EMAIL` is needed only on the first run; it is stored server-only in `/etc/caddy/acme.env`, because the repo is public. The script is idempotent; re-run it after any failure. It generates the DB password and `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY` into the server `.env` once. If the repo is private, it prints a deploy key to add on GitHub and asks for a re-run.
3. First deploy: `ssh copt-prod 'cd ~/apps/copt-dev && ./deploy.sh'`.
4. Point DNS: `A` + `AAAA` for `copt.dev` and `www.copt.dev`. Caddy gets TLS certificates on its own once DNS resolves.
5. From then on: `bun run deploy`.

## Deploy Command

```bash
bun run deploy
```

Deploy order:

1. Push `main`
2. SSH to `/home/deploy/apps/copt-dev`
3. Run `./deploy.sh`
4. Verify `https://copt.dev` returns `200`

Remote `deploy.sh` order:

1. `git pull --ff-only origin main`
2. `bun install`
3. `bun run db:migrate:deploy`
4. `bun run db:sync-posts`
5. Build into `.next-builds/<deploy-id>`
6. Point `.next-builds/current` at the new build
7. `pm2 startOrReload ecosystem.config.cjs --only "$PM2_APPS"` (`PM2_APPS` from server `.env`; web only until the ingest worker is configured)
8. `pm2 save` so processes survive reboots
9. Prune old builds, keep the latest 3

## Shared-Server Pattern

Source of truth for onboarding another app to this server: `docs/deployment/shared-server-app.md`.

Covers:

1. App directory and log conventions
2. Caddy site block shape
3. PM2 config shape
4. Mutable data handling outside the git checkout
5. Validation and rollback steps

## copt.dev Layout On Server

```text
/home/deploy/
  apps/copt-dev/
    .env
    deploy.sh
    ecosystem.config.cjs
    .next-builds/
      current -> <deploy-id>
  logs/
    copt-dev-out.log
    copt-dev-error.log
```

## Notes

1. `copt-dev` uses Caddy, not Nginx.
2. `pm2 reload` assumes the app is already in cluster mode.
3. If PM2 still has an old fork-mode process, recreate it once with `pm2 delete copt-dev && pm2 start ecosystem.config.cjs && pm2 save`.
4. `.env` on the server **must** contain `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY` (32-byte base64). `deploy.sh` sources `.env` before `bun run build` so the key is baked into every build. Without a stable key, mid-deploy tabs hit `Failed to find Server Action`. Rotate only when you're willing to invalidate all in-flight client tabs. Generate with:

   ```bash
   node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
   ```
5. `deploy.sh` exports `NEXT_DEPLOYMENT_ID=$DEPLOY_ID`, which `next.config.mts` reads as `deploymentId`. This enables version-skew protection: stale client tabs do a full reload instead of throwing.
