# Runbook

Operational procedures for Chain of Command. `scripts/server-setup.md` is
one-time setup; this is what to do once it's running.

## Health checks

- `GET /healthz` — process alive, no dependency checks. 200 always, unless
  the process itself is down.
- `GET /readyz` — checks MongoDB and Redis are reachable. 200 with
  `{ ok: true, mongo: true, redis: true, warnings: [] }` when healthy; 503
  naming which dependency failed if not. A non-empty `warnings` array means
  Redis is reachable but misconfigured (`maxmemory-policy` isn't
  `noeviction`, or `appendonly` isn't `yes` — see `scripts/server-setup.md`
  for why each matters) — not an outage, but worth fixing.
- Both exist on the API. The worker has no HTTP server of its own except
  `/metrics` (see below) — its health is really "is the process running
  and is it logging job activity," checked via logs/PM2 status once Phase 6
  exists.

## Reading logs

Structured JSON (one object per line, via `pino`) on both `api` and
`worker`. Every line that happens while a task's trace is active carries
`traceId`/`spanId` — grep for one task's `taskId` first to find its
`traceId`, then grep both processes' logs for that `traceId` to see the
whole flow across the process boundary. `orgId`/`taskId`/`jobId` are
included directly wherever known, so filtering by any of those alone also
works for a quick look.

Secrets, tokens, full prompts, and email addresses are redacted
(`[REDACTED]`) before they're ever written — see `apps/server/src/logger.ts`.

## Metrics

`GET /metrics` on both `api` and the worker's own metrics port
(`WORKER_METRICS_PORT`, default `9091`), bearer-token-protected via
`METRICS_TOKEN`:

```
curl -H "Authorization: Bearer $METRICS_TOKEN" https://your-api-host/metrics
curl -H "Authorization: Bearer $METRICS_TOKEN" http://your-worker-host:9091/metrics
```

`tasks_by_status`/`approvals_waiting` are meaningful on either process
(both read Mongo directly); `job_duration_seconds`/`llm_latency_seconds`/
`llm_errors_total` are only ever non-zero on the worker, since that's the
only process that runs hops. 401 with no token or the wrong one; never
returns data unless `METRICS_TOKEN` is actually set, even with no
`Authorization` header at all.

## Retrying failed jobs

Admin UI: **Admin → Failed jobs** (`/admin/jobs`, requires `org:admin`).
Lists every job in BullMQ's `failed` state for your org, with its error and
attempt count. **Retry** re-runs the job from scratch (same job id);
**Discard** removes it permanently — use this when the underlying cause is
fixed or the task has been handled another way and the job itself should
just go away.

A job only reaches `failed` after exhausting its retries (5 attempts,
exponential backoff starting at 2s) — a job still mid-retry won't show up
here yet.

## Backups

```bash
scripts/backup.sh
```

Reads `MONGODB_URI` from the shared `.env` (or an exported override — an
explicit `MONGODB_URI` in the environment always wins over `.env`, which
is what lets this same script back up a scratch database for a drill
without touching the real one). Writes a dated, gzip-compressed archive to
`BACKUP_DIR` (default `scripts/../backups`), then deletes anything older
than `BACKUP_RETENTION_DAYS` (default 14). Never prints the connection
string, including on failure.

Run it on a schedule (cron, or a PM2/systemd timer once Phase 6 exists) —
this script itself doesn't schedule anything.

## Restoring

```bash
scripts/restore.sh <archive-file> <target-db-name>
```

**Never restores into the live database** — `<target-db-name>` is required
(no default), and the script refuses outright if it matches the live
database's name (resolved from `MONGODB_URI`). Asks you to type the target
name back as confirmation before touching anything, then drops whatever
was already in the target database and restores the archive into it.

To actually recover a production incident (not just a drill): restore into
a scratch name first, verify the data looks right, then decide how to get
it into the live database from there — this script deliberately doesn't
offer a path that writes to the live database directly.

Verified end to end during V3 Phase 4: backed up a scratch database,
soft-deleted a document in it for real, restored into a *different*
scratch database, confirmed the document was present there, dropped both
scratch databases.

## Soft-deleted records

`Recruit`, `RoleContract`, and `Playbook` support soft delete
(`deletedAt: Date | null`) — a soft-deleted document is invisible to every
normal query by default. To see soft-deleted documents (e.g. while
investigating what a restore recovered, or for a future admin recovery
UI), pass `{ includeDeleted: true }` as a query option, or filter on
`deletedAt` explicitly:

```ts
await Recruit.find({ orgId }, null, { includeDeleted: true });
await Recruit.find({ orgId, deletedAt: { $ne: null } }); // just the deleted ones
```

There's no admin UI for this yet — today it's a `mongosh`/script-level
recovery path, not a self-service one.

## Rolling back a deploy

Automatic: if a deploy's smoke test (`APP_URL/readyz` returning 200 within
60s of the PM2 reload) fails, `.github/workflows/deploy.yml` flips
`DEPLOY_PATH/current` back to the previous release and reloads PM2 itself
— no manual step needed for that case.

Manual (something passed the smoke test but is still wrong): on the
server,

```bash
cd $DEPLOY_PATH/releases
ls -dt */            # newest first — pick the release before the bad one
ln -sfn $DEPLOY_PATH/releases/<previous-sha> $DEPLOY_PATH/current
cd $DEPLOY_PATH/current
pm2 reload ecosystem.config.cjs
```

The last 5 releases are kept (older ones pruned after each successful
deploy), so rolling back more than one deploy is still just picking an
earlier directory under `releases/` — as long as it hasn't been pruned.

To deploy a *specific* commit rather than whatever's newest on `main`
(e.g. re-running a deploy after fixing something unrelated), use the
`workflow_dispatch` trigger on `deploy.yml` from the Actions tab — it
always deploys `main` at its current tip, so this is really "run the
deploy workflow now" rather than "deploy an arbitrary ref."
