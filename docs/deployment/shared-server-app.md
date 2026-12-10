# Shared Server App Deploy Guide

Canonical pattern for deploying another Next.js app to the existing shared server.

## Server Facts

Host, user, key, OS and runtime pins: `deploy/production.env` (single source of truth).
Server setup is code: `deploy/provision.sh` (run via `bun run server:provision`). Reverse proxy is Caddy, config in `deploy/Caddyfile`.

## Apps on the server

Pick a port that isn't in this table, and add your app's row when it goes live.

| App | Repo | Domains | Ports (127.0.0.1) | PM2 processes | Database | Caddy |
| --- | --- | --- | --- | --- | --- | --- |
| copt.dev | `saleebm/copt-dev` | `copt.dev`, `www.copt.dev` | 3000 | `copt-dev` (cluster ×2) | `coptdev` | main `deploy/Caddyfile` |
| sirius | `lesswhelmed/sirius` | `lesswhelmed.com`, `mcp.lesswhelmed.com` | 3003 (web), 3005 (MCP) | `sirius-web`, `sirius-worker`, `sirius-mcp` | `sirius` | `/etc/caddy/sites/sirius.caddy` |

Also taken: 5432 (PostgreSQL), 53 and 323 (system). Caddy's admin API is a unix socket at `/run/caddy/admin.sock` (mode 0600), not TCP 2019.

## Server Conventions

Every app should follow the same layout:

```text
/home/deploy/
  apps/<app-name>/            # git checkout
  data/<app-name>/            # mutable runtime data
  logs/<app-name>-out.log
  logs/<app-name>-error.log
```

Rules:

1. Give each app its own fixed localhost port.
2. Caddy owns TLS and proxies the public domain to that port.
3. PM2 runs the app from `/home/deploy/apps/<app-name>`.
4. Runtime-written files must live under `/home/deploy/data/<app-name>`, not in tracked repo paths.
5. Builds go to `.next-builds/<deploy-id>` with `.next-builds/current` symlinked to the active build.

## Repo Requirements

Each app repo should contain:

1. `next.config.*` with `distDir: process.env.BUILD_DIR || ".next"`.
2. `deploy.sh` for on-server deploy steps.
3. `scripts/deploy-remote.sh` for local push, SSH, and HTTP verification.
4. `ecosystem.config.cjs` for PM2 runtime config.
5. A tracked env template plus a local untracked `.env.production` mirror of the real server config.

## Mutable Data Rule

Do not let runtime mutations touch tracked files inside the checkout.

Bad:

```text
process.cwd()/data/content.json
process.cwd()/data/admin.db
```

Good:

```text
CONTENT_PATH=/home/deploy/data/<app-name>/content.json
AUTH_DB_PATH=/home/deploy/data/<app-name>/admin.db
```

Use repo-local defaults only for local development.

## On-Server `deploy.sh`

Required flow:

1. `git pull --ff-only origin main`
2. `bun install`
3. Run any app-specific bootstrap or migrations
4. `mkdir -p .next-builds`
5. `BUILD_DIR=".next-builds/$DEPLOY_ID" bun run build`
6. `ln -sfn "$DEPLOY_ID" .next-builds/current`
7. `pm2 startOrReload ecosystem.config.cjs --update-env` (handles multi-process configs cleanly)
8. `pm2 save` so processes survive server reboots
9. Prune old builds, keeping the latest 3
10. Print `pm2 status`

Recommended shell settings:

```bash
#!/usr/bin/env bash
set -euo pipefail
```

If the server shell is non-interactive, load `nvm` and prepend Bun to `PATH` before invoking `pm2`, `node`, or `bun`.

## Local `scripts/deploy-remote.sh`

Required flow:

1. `git push origin <branch>`
2. `ssh -i <key> deploy@<host> "cd ~/apps/<app-name> && ./deploy.sh"`
3. `curl` the public URL and require HTTP `200`

Keep these configurable by env override:

```bash
DEPLOY_APP_NAME
DEPLOY_BRANCH
DEPLOY_SERVER
DEPLOY_SSH_KEY
DEPLOY_APP_DIR
DEPLOY_VERIFY_URL
```

## PM2 Shape

Preferred baseline:

```js
module.exports = {
  apps: [
    {
      name: "<app-name>",
      script: "node_modules/next/dist/bin/next",
      args: "start -p <port> -H 127.0.0.1",
      cwd: "/home/deploy/apps/<app-name>",
      env: {
        NODE_ENV: "production",
        PORT: <port>,
        BUILD_DIR: ".next-builds/current",
      },
      exec_mode: "cluster",
      instances: 2,
      max_memory_restart: "512M",
      error_file: "/home/deploy/logs/<app-name>-error.log",
      out_file: "/home/deploy/logs/<app-name>-out.log",
      merge_logs: true,
    },
  ],
};
```

App-specific note:

- If the app uses runtime `revalidatePath` / `revalidateTag` plus filesystem-backed state or SQLite, prefer `instances: 1` until a shared cache strategy exists. Multiple instances can serve inconsistent content.

### Worker Processes

For background workers (queue consumers, pollers, cron-like daemons), add a second app entry in the same `ecosystem.config.cjs`:

- `exec_mode: "fork"` and `instances: 1` (multiple workers compete on the same queue)
- `script: "scripts/<worker>.ts"` with `interpreter: "bun"`
- Same `cwd` as the web app so the worker reads the same `.env` and repo state
- Process name: `<app-name>-<role>` (e.g. `copt-dev-ingest`)
- Logs at `/home/deploy/logs/<process-name>-{out,error}.log`
- Memory cap sized to the workload, not the web app default

## Caddy Site Block

The main `deploy/Caddyfile` (installed to `/etc/caddy/Caddyfile` by `bun run server:provision`, or by `bun run server:caddy` for Caddy alone) holds copt.dev and ends with `import /etc/caddy/sites/*.caddy`. Every other app on the host ships its own site file in its own repo and installs it as `/etc/caddy/sites/<app>.caddy`. Do not edit `/etc/caddy/Caddyfile` on the server by hand, and do not add other apps' domains to it.

An app's deploy installs its site file like this: back up the old file, copy the new one in, run `caddy validate` on the **whole** config (main Caddyfile plus every site file), and reload only if that passes. If validation fails, it restores the backup and the deploy stops. sirius's `deploy.sh` is the reference implementation. Validation needs `ACME_EMAIL` from `/etc/caddy/acme.env`, so source it first (see below).

```caddyfile
example.com {
    reverse_proxy 127.0.0.1:4000 {
        header_up X-Real-IP {remote_host}
        header_up X-Forwarded-Host {host}
    }

    header {
        X-Frame-Options "SAMEORIGIN"
        X-Content-Type-Options "nosniff"
        X-XSS-Protection "1; mode=block"
        Strict-Transport-Security "max-age=31536000; includeSubDomains"
        -Server
    }

    @static path /_next/static/*
    handle @static {
        header Cache-Control "public, immutable, max-age=31536000"
        reverse_proxy 127.0.0.1:4000
    }

    encode gzip zstd
}
```

Validate before reload:

```bash
sudo install -m 644 infra/caddy/<app>.caddy /etc/caddy/sites/<app>.caddy
sudo bash -c 'set -a; . /etc/caddy/acme.env; caddy validate --adapter caddyfile --config /etc/caddy/Caddyfile'
sudo systemctl reload caddy
```

## Validation Checklist

Before first deploy:

1. Local `bun run build`
2. Local `bun run typecheck`
3. Local `bun run lint`
4. Confirm DNS A/AAAA records point at `DEPLOY_HOST` / `DEPLOY_HOST_IPV6` from `deploy/production.env`

On the server:

1. `pm2 status`
2. `curl -s http://127.0.0.1:<port> | head -20`
3. `curl -sI https://<domain>`
4. Inspect app logs under `/home/deploy/logs/`
5. Re-run deploy once to confirm no data loss and no `git pull` conflicts

## Rollback

Build rollback:

```bash
cd /home/deploy/apps/<app-name>/.next-builds
ls -1dt */
ln -sfn <previous-build-id> current
pm2 reload ecosystem.config.cjs --update-env
```

Code rollback:

```bash
cd /home/deploy/apps/<app-name>
git log --oneline -5
git checkout <commit> -- .
pm2 reload ecosystem.config.cjs --update-env
```

## Env Mirror

Keep two env artifacts:

1. Tracked template: `.env.example`
2. Local untracked mirror: `.env.production`

The local `.env.production` should match the current server values for:

```text
domain URLs
public app name
deploy host/key/user
app path
port
mutable data paths
database / auth / email config
```

Do not commit secrets. Use the local mirror for reproducible future deploys.
