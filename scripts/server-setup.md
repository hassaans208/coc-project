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

Written in Phase 6.
