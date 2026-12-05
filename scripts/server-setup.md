# Server setup

One-time setup for a production server running Chain of Command. Most of
this file (Node/nvm, PM2, directory layout, the deploy user's
`authorized_keys`) gets written in V3 Phase 6, once a real server exists to
write it against. This section — Redis — is written now, in Phase 0, since
`/readyz` already checks for it.

## Redis

Install and enable it to start on boot:

```bash
sudo apt install redis-server
sudo systemctl enable --now redis-server
```

Two config settings matter for this app specifically, both checked by
`GET /readyz` (reported as a non-blocking `warnings` array, not a 503 —
Redis being merely misconfigured isn't the same failure as Redis being
unreachable):

- **`maxmemory-policy` must be `noeviction`.** This is Redis's own
  out-of-the-box default, so a correctly-configured instance needs no
  change — but if `maxmemory` is ever set without also setting the policy
  explicitly, some distros/images default to an eviction policy instead.
  BullMQ job data must never be evicted under memory pressure — a job
  silently disappearing from Redis would mean a task permanently stuck
  with no record of why.
- **`appendonly` must be `yes`.** Off by default. Job state (queued/active/
  delayed/failed jobs, everything BullMQ tracks) needs to survive a Redis
  restart — the same durability expectation already placed on MongoDB.
  Without it, a Redis restart silently drops every in-flight job.

Check and set both:

```bash
redis-cli config get maxmemory-policy
redis-cli config get appendonly

# If either isn't already correct:
redis-cli config set maxmemory-policy noeviction
redis-cli config set appendonly yes

# Persist across restarts in /etc/redis/redis.conf:
#   maxmemory-policy noeviction
#   appendonly yes
```

`REDIS_URL` in the shared `.env`:

```
REDIS_URL=redis://127.0.0.1:6379
```

## Node, PM2, directory layout, deploy user

Server: `root@72.62.248.149`, port 22 (the default — the `SSH_PORT`
GitHub secret still needs to be set explicitly to `22`, since the deploy
workflow always passes `-p "$SSH_PORT"` to `ssh`/`rsync`; an unset secret
means an empty string there, not "use the default"). Deploy path:
`/var/sites/coc`.

### Node via nvm

```bash
curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.1/install.sh | bash
# re-exec the shell, or: source ~/.nvm/nvm.sh
nvm install 24   # matches .nvmrc
nvm alias default 24
```

### PM2

```bash
npm install -g pm2
pm2 startup       # prints a systemd command to run once, as root, so PM2's
                   # own process survives a server reboot — run exactly
                   # what it prints
```

### Directory layout

```
/var/sites/coc/
├── releases/
│   └── <git-sha>/        # one per deploy, rsync'd fresh each time
├── current -> releases/<git-sha>/   # symlink the deploy workflow flips atomically
└── shared/
    ├── .env               # the real production env file — never uploaded by CI,
    │                       # symlinked into each release as .env after rsync
    └── logs/
        ├── api-error.log
        ├── api-out.log
        ├── worker-error.log
        └── worker-out.log
```

Create the skeleton once:

```bash
mkdir -p /var/sites/coc/releases /var/sites/coc/shared/logs
```

Then write `/var/sites/coc/shared/.env` by hand (same shape as the repo's
own `.env.example`, with real production values — `MONGODB_URI`,
`REDIS_URL`, Clerk/Gemini/Slack keys, `NODE_ENV=production`, and whichever
of `OTEL_EXPORTER_OTLP_ENDPOINT` / `SENTRY_DSN` / `VITE_SENTRY_DSN` /
`METRICS_TOKEN` you want live in production — all still optional,
all still no-ops if left unset). This file is never part of any git
commit or CI artifact; it only ever exists on the server.

### Deploy user's authorized_keys

Deploying as `root` directly (no separate restricted deploy user) — simplest
for a single-app single-server setup, worth revisiting if this server ever
hosts more than this one app. The **public** half of whatever key pair
`SSH_PRIVATE_KEY_B64` (the GitHub secret, base64-encoded) was generated
from needs to be in `/root/.ssh/authorized_keys`:

```bash
# On the server, as root:
echo "<the public key>" >> /root/.ssh/authorized_keys
chmod 600 /root/.ssh/authorized_keys
```

`SSH_KNOWN_HOSTS` (the other GitHub secret) is this server's own host key,
captured once via `ssh-keyscan -p 22 72.62.248.149` from any machine that
already trusts it — strict host checking stays on in the deploy workflow,
no exceptions, so this has to be exactly right or every deploy fails at
the SSH step.

### First-time PM2 process registration

The deploy workflow runs `pm2 reload ecosystem.config.cjs` from
`/var/sites/coc/current`, which only *reloads* already-registered
processes — the very first deploy needs `pm2 start` once by hand (from
inside `current`, after the first `current` symlink exists) so `api` and
`worker` exist for every later `reload` to find:

```bash
cd /var/sites/coc/current
pm2 start ecosystem.config.cjs
pm2 save   # persists the process list for `pm2 startup`'s systemd unit to resurrect on reboot
```
