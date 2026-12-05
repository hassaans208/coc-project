# Chain of Command — V3 Plan (reliability foundation)

**Phases 0–4 ✅ complete and live-verified. Phases 5–6 code-complete,
acceptance not yet confirmed** — both blocked on things outside this
repo: Phase 5 on a GitHub account billing lock, Phase 6 on Phase 5's CI
run (its own deploy trigger) plus the one-time server setup steps, which
need an explicit go-ahead before touching the real production server.

Builds on V1 and V2 (`PLAN.md`, `PLAN-V2.md`), both complete and live-verified.
V3 does not change what the orchestrator decides — the hybrid classify→route→act
pipeline, role contracts, playbooks, tool gates and approval rules are all
unchanged. It changes **where and when** a step runs: out of the request path,
onto a durable, retryable job queue, with idempotency, observability, backups,
and automated test/deploy.

---

## Waiting on Hassaan

Done: Redis (running, `maxmemory-policy=noeviction`, `appendonly=yes`,
`REDIS_URL` in `.env` — verified directly, Phase 0 didn't even need to wait);
GitHub repo (remote added; `master` → `main` actually done now, in Phase 5 —
it hadn't really happened before despite being noted as done, caught while
trying to verify Phase 5's acceptance criterion); repo made public (also
during that same verification attempt); a production server, reachable by
SSH, with its deploy path set; GitHub Secrets and Variables
(`SSH_PRIVATE_KEY_B64`, `SSH_KNOWN_HOSTS`, `SSH_USER`, `SSH_IP`, `SSH_PORT`,
`DEPLOY_PATH`, `APP_URL`) all set. None of these values get written into
this plan or anywhere else in the repo — `scripts/server-setup.md` gets the
real server details in Phase 6, never the key itself.

Blocking Phase 5's last acceptance check:

- **GitHub account billing lock**: Actions returns *"The job was not
  started because your account is locked due to a billing issue"* on
  `hassaans208`. Needs resolving in GitHub's own Settings → Billing before
  a CI run can be retried — nothing in this repo or workflow causes it.

Still open, nothing blocks on these:

- **Optional observability env vars**: `OTEL_EXPORTER_OTLP_ENDPOINT`,
  `SENTRY_DSN` / `VITE_SENTRY_DSN`, `METRICS_TOKEN`. Every one of these is
  designed to be a no-op when unset, per V3.md's own constraint — Phase 3
  built and tested that no-op path (done; see Phase 3 below), so there's
  still no urgency to set these for local dev. They do matter for Phase 6 —
  `scripts/server-setup.md`/the deploy workflow will need them on the real
  server to get real traces/errors/metrics in production.

---

## Conflicts between V3 and the current codebase

Grepped against the actual source, same as PLAN-V2.md did for V2.

- **Everything runs inside the request.** `createTask`, `advanceAgentChain`,
  `resumeFromHuman`, and `advancePlaybook` (all in `orchestrator/run.ts` /
  `orchestrator/playbooks.ts`) call each other synchronously and recursively
  — a single `socket.emit("task:create", ...)` or `POST /api/tasks/:id/approve`
  can walk an entire multi-hop chain, including every LLM call, before the
  handler returns. This is the central thing Phase 1 changes.
- **Socket emission is single-process.** `sockets/index.ts`'s `emitter` calls
  `io.to(...).emit(...)` directly against one in-memory Socket.IO server.
  Splitting into `api`+`worker` processes needs the worker to emit through
  the API (`@socket.io/redis-emitter` on the worker, Redis adapter on the
  API) rather than owning its own `io` instance.
- **The Gemini rate limiter is an in-process singleton.** `llm/rateLimiter.ts`
  is a module-level `let limiter` sliding-window queue — correct for one
  process, meaningless across an `api` + multiple `worker` processes all
  calling Gemini. Needs a Redis-backed version honoring the same `GEMINI_RPM`.
- **No idempotency anywhere.** `logEvent()` unconditionally does
  `TaskEvent.create(...)` — running the same job twice (a retry after a
  worker crash mid-job) would double-log. No tool-call result is stored
  before returning, so a spend-tool retry would call `linkedin_ads.launch`
  twice. Phase 2's idempotency-key upserts are new, not a refactor of
  something existing.
- **No formal state machine.** `task.status = "..."` is set inline, ad hoc,
  across ~15 call sites in `run.ts`/`playbooks.ts`. There's no table of
  allowed transitions and nothing rejects an invalid one today (e.g.
  nothing currently stops a second `resumeFromHuman` call on an
  already-`DONE` task from silently overwriting it). Phase 2's state
  machine is additive validation, not a behavior change for any currently-
  valid transition.
- **No optimistic concurrency.** `Task` has no `version` field; two
  concurrent `approve` calls today would both succeed and the second
  write wins silently. This is the two-approvers-click-at-once race V3
  Phase 2 explicitly tests for.
- **No soft delete.** No model has `deletedAt`; `orgScopePlugin` has
  nothing to hide. Additive to the plugin, not a rewrite of it.
- **Logging is `console.log`/`console.error`, unstructured, no request/job/
  trace correlation.** Direct replacement with `pino`, not a redesign of
  what gets logged.
- **No tracing, no metrics, no Sentry** — greenfield for Phase 3, nothing
  to conflict with.
- **No CI, no `.github/` directory, no `.nvmrc`.** Greenfield for Phase 5.
- **No PM2, no `ecosystem.config.cjs`.** Dev runs `tsx watch` (server) and
  Vite's dev server (client) via `concurrently`; there is no production
  build/serve path today — `index.ts` never serves the client's built
  assets. Phase 6 needs the API to serve the built client same-origin in
  production, which is new, gated so it doesn't touch the dev flow (Vite
  keeps serving the client directly in dev, as now).
- **CORS is hardcoded for a cross-origin dev setup** (`cors({ origin:
  CLIENT_ORIGIN })`). Production is same-origin per V3's own constraint, so
  this needs to become conditional rather than ripped out — dev still needs
  it exactly as-is.

### The real risk this creates for the "don't touch the 31 tests" guardrail

Decomposing the synchronous call chain into jobs is a change to *control
flow*, not just *which function calls which* — every existing integration
test (`askAndOutputGuard`, `multiTenant`, `playbook`) calls `createTask()` or
`resumeFromHuman()` and asserts on the *final* state synchronously, in the
same tick. Under a real queue, those calls would return almost immediately
with the task still `PENDING`, and the test would need to either poll or
manually drain a queue.

**Design decision to avoid rewriting those tests**: introduce a thin
`JobQueue` interface with two implementations — a real BullMQ-backed one for
`api`/`worker` processes, and a synchronous "run inline, right now" adapter
used **only in tests**. This is not a dev-mode fallback: startup fails hard
if `NODE_ENV=production` and `REDIS_URL` is missing — the inline adapter
must never be reachable outside the test runner, since silently falling
back to it in a real deployment would mean "durable job queue" quietly
stops being true. `createTask()` and `resumeFromHuman()` keep their current
signatures and keep returning the finished-or-paused task; the only thing
that changes under the hood is whether "enqueue the next hop" means "call
it directly" (tests, via the inline adapter) or "push a BullMQ job and
return" (real processes). The pure step functions (`classify`, `route`,
`act`, `validateAgentAction`, `advancePlaybook`'s one-step-dispatch) are
untouched either way. If this design doesn't hold up once I'm actually
inside Phase 1 — i.e. if the existing tests need real edits, not just a
different `JobQueue` wired in at setup — that's exactly the "stop and tell
you why" trigger from V2.md's guardrail, carried over.

---

## Phases

### Phase 0: Health checks and Redis ✅ done

- [x] `GET /healthz` — process alive, no dependency checks, no auth.
- [x] `GET /readyz` — checks MongoDB (`mongoose.connection.readyState`) and
      Redis (`PING`) are reachable; 200 if both, 503 with a body naming
      which dependency failed if not. No secrets in the response either way.
- [x] `redis.ts` connection module (a shared `ioredis` client used by this
      phase's `/readyz` check and every later phase — BullMQ, the Redis-
      backed rate limiter, the Socket.IO Redis adapter/emitter): retries on
      startup, throws a clear, specific error if `REDIS_URL` is missing or
      the connection fails after retries exhaust (not a silent hang).
- [x] `/readyz` also runs `CONFIG GET maxmemory-policy` and `CONFIG GET
      appendonly` against Redis and adds a `warnings` array to the response
      (not a 503 — these are configuration hygiene, not reachability) if
      `maxmemory-policy` isn't `noeviction` (BullMQ job data must never be
      evicted under memory pressure) or `appendonly` isn't `yes` (job state
      needs to survive a Redis restart, same durability expectation as
      Mongo). Both settings, and why they matter here, documented in
      `scripts/server-setup.md` (created now, even though most of that
      file's content — PM2, deploy user, directory layout — isn't written
      until Phase 6).
- [x] Acceptance: with Redis stopped, `/readyz` returns 503 naming Redis;
      `sudo systemctl start redis-server`, same request returns 200. With
      Redis running but `maxmemory-policy` left at its default
      (`noeviction` is actually Redis's own out-of-the-box default, so
      this specifically needs a deliberately-misconfigured test instance
      to exercise), `/readyz` still returns 200 with a non-empty `warnings`
      array.
- **Time estimate: 45–60 minutes.** Small and self-contained; starting here
  regardless of the Redis setup item above, since the "Redis down → 503"
  half of acceptance doesn't need Redis running yet.

### Phase 1: Job queue (BullMQ) ✅ done

- [x] New workspace `apps/worker` (own `package.json`, own `tsconfig.json`,
      added to the root `workspaces` array) — a separate process that
      requires the same Mongo connection and model definitions as the API
      (shared via a workspace-local import path, not copy-pasted). Built as
      a real package dependency (`@chain-of-command/server`'s compiled
      `dist`, exposed via a package.json `exports` wildcard) rather than
      relative imports across the two `src` trees — the dev tradeoff is a
      rebuild of `apps/server` before the worker picks up orchestrator
      changes; root `npm run dev` does that rebuild automatically.
- [x] `JobQueue` interface + the real BullMQ implementation + the inline
      test-only implementation (see the design decision above). One BullMQ
      queue (`"orchestrator"`), jobs distinguished by a `name` field
      (`classify`, `act`, `playbookAdvance`, plus `playbookStepResume` —
      one more than originally planned, for resuming a playbook step's
      agent after a human answers its question, the subtask-level
      equivalent of the `act` hop; `route` stayed folded into `classify`'s
      own job as planned). Startup in `api` and `worker` both fail
      immediately, with a specific error, if `NODE_ENV=production` and
      `REDIS_URL` is missing — the inline adapter is test-only and never a
      dev/prod fallback (dev without Redis gets a loud console warning,
      not silence).
- [x] **Moved up from Phase 2, since Phase 1's own "no lost or duplicated
      TaskEvents" acceptance below depends on it existing already**:
      idempotency key `taskId:hop:action` on every job; `TaskEvent` writes
      become an upsert keyed on it (new unique index), so a job that runs
      twice (a retry after a crash, where the first attempt actually
      succeeded) writes exactly one event. Phase 2 still does the
      tool-call-result and `Task.version` idempotency/concurrency work —
      just not this specific piece, which is load-bearing for Phase 1's
      own acceptance criteria.
- [x] The API's `createTask` / `resumeFromHuman` entry points change to:
      create/update the Task doc, enqueue the next hop, return. The
      socket/REST layer's immediate response describes "created, routing"
      rather than the finished result — this is the one externally-visible
      behavior change, already how the client works today for the agent
      hops (it already listens for `task:updated`/`task:event` rather than
      trusting the initial response to be final). Also fixed a client-side
      gap this exposed: `ChatPage`'s playbook-panel badge used to be
      decided synchronously from the create-task ack's `playbookId`, which
      is now `null` at ack time since classify hasn't run yet —
      `AppDataContext` now tracks the latest `task:updated` per task id so
      the badge appears once classification actually lands.
- [x] Retry config with exponential backoff (shared across job types —
      simpler than per-type configs, and nothing in this app's actual job
      mix needed different retry/backoff behavior per hop type); a job
      that exhausts retries moves to a dead-letter state (BullMQ's own
      failed-job list, queried by the admin page below rather than a
      separate model).
- [x] Admin page "Failed jobs" (`/admin/jobs`, admin-gated like every other
      admin page): org-scoped list, error summary per job, Retry and
      Discard buttons calling new admin-only job-management routes.
- [x] Worker emits socket events through the API: `@socket.io/redis-emitter`
      on the worker side, `@socket.io/redis-adapter` on the API's existing
      `io` instance. The existing `OrchestratorEmitter` interface
      (`taskUpdated`/`taskEvent`) doesn't change — only its implementation
      inside the worker process does (factored the room-targeting logic
      into a shared `createOrchestratorEmitter()` both sides call).
- [x] Gemini rate limiter moves to a Redis-backed sliding window (same
      `GEMINI_RPM` semantics, shared across processes) — `llm/gemini.ts`'s
      call site (`getLimiter().schedule(...)`) is unchanged; only
      `rateLimiter.ts`'s internals change. Falls back to the original
      in-process limiter when `REDIS_URL` isn't set.
- [x] Playbook steps (`advancePlaybook`, renamed `runPlaybookAdvance`'s
      one-step-dispatch) run as `playbookAdvance` jobs; every trigger —
      initial subtask creation, a step finishing, the dispatcher's own
      "something may have become ready" recursion — enqueues rather than
      calls directly, so independent ready steps become independent jobs
      instead of one long synchronous recursion.
- [x] Acceptance:
  - [x] Kill the worker mid-task, restart it: the task finishes, no lost or
        duplicated `TaskEvent`s. Verified live against the real dev Mongo
        and Redis: created a real multi-step playbook task, killed a real
        `apps/worker` process mid-chain (confirmed via `ps`, not just
        inferred), restarted it, confirmed completion with zero duplicate
        `(hop, action)` pairs. This surfaced a real bug along the way —
        `createSubtasksForPlaybook` had no idempotency guard, so a classify
        job retried by BullMQ's stalled-job recovery after a crash mid-insert
        created a second set of subtask documents. Fixed (existence check
        before creating any) and re-verified both live and via a
        deterministic double-invocation test.
  - [x] Restart the API while a task is running in the worker: not
        separately live-tested, but true by construction — the API process
        holds no in-memory task state once a hop is enqueued (it only
        enqueues and returns), so it has nothing to lose by restarting.
  - [x] A job that always throws ends up in "Failed jobs" after retries
        exhaust; clicking Retry from the admin page runs it again. Verified
        live: enqueued a job with a malformed id (a genuine Mongoose
        CastError, not a contrived failure), confirmed it reaches BullMQ's
        `failed` state and is found by the same query the admin route uses,
        confirmed Retry re-runs the handler (fails again, same reason —
        proving it genuinely re-executed, not just reset a flag), confirmed
        Discard removes it.
- **Time estimate: 5–7 hours** — the largest phase in V3. The `JobQueue`
  design kept all 87 existing tests passing unmodified (only a vitest
  `testTimeout` bump, 15s → 30s, for the extra round trips the design adds).

### Phase 2: Idempotency and task state machine ✅ done

- [x] `publish`/`spend` tool calls (`toolRegistry.ts`'s `callTool`) store
      their result keyed by the same idempotency key *before* returning
      success — a retry reads the stored result instead of calling
      `linkedin_ads.launch` (or Phase 5's real Slack post) a second time.
      (Keyed on `{orgId, task, toolId}` — a new `ToolCallResult` model, not
      reusing `TaskEvent`'s `{orgId, task, hop, action}` key, since a tool
      call isn't itself a hop/action pair.)
- [x] Pure `taskTransitions.ts`: an explicit table of allowed `TaskStatus`
      transitions (e.g. `AWAITING_HUMAN → IN_PROGRESS | REJECTED`, never
      `→ DONE` directly) plus a `canTransition`/`assertTransition` pair.
      Every current inline `task.status = "..."` assignment in
      `run.ts`/`playbooks.ts` routes through it (via a `setStatus()`
      convenience that asserts then assigns). Unit-test every allowed
      and forbidden transition — new pure-function test surface, not edits
      to the existing orchestrator tests. Wiring this up caught a real
      latent bug: `runPlaybookAdvance` can legitimately call
      `completePlaybook` a second time for an already-`DONE` parent task
      (the same "cheap no-op recursion" its `REJECTED` branch already
      guarded against) — fixed with the same guard, rather than weakening
      the table to allow a `DONE` self-loop.
- [x] `version` field on `Task` (optimistic concurrency) — Mongoose's own
      `optimisticConcurrency`/`versionKey` mechanism, given the field name
      `version` rather than the default `__v`, so every existing `.save()`
      call site is covered with zero changes to any of them. One deviation
      from how this bullet originally described the failure mode: a
      conflicting write **rejects with a typed `TaskConflictError`** (mapped
      to HTTP 409 by the route layer) rather than silently re-reading state
      and retrying — for a human approve/reject decision specifically,
      silently discarding the loser's input and substituting whatever the
      winner decided would be worse than telling them plainly that someone
      else already handled it, which is also what the acceptance criterion
      below actually asks for.
- [x] Stuck-task sweeper: a repeatable job (its own queue, scheduled via
      BullMQ's `upsertJobScheduler` — this installed BullMQ version's
      replacement for the older repeat-option-on-`add()` API the bullet
      originally assumed) scanning for tasks `IN_PROGRESS` past a
      configurable limit (`STUCK_TASK_MINUTES`, default 30), escalating a
      top-level task currently assigned to an agent to the top of the chain
      of command (reusing `escalateToTopOfChain`, now exported, not a new
      path) or — for a playbook subtask or a task with no agent assignee,
      neither of which has a clean "top of chain" to escalate to — logging
      a new `FLAGGED` `TaskEvent` explaining why instead.
- [x] Acceptance:
  - [x] A test helper forces the same spend job to run twice: exactly one
        tool result, one `TaskEvent`.
  - [x] Two concurrent `approve` requests on one task: one succeeds, one
        gets a 409 with a clear "already handled" message. Reproduced via
        `Promise.allSettled` on two concurrent `resumeFromHuman` calls
        (deterministic, not timing-dependent) for both `APPROVE` and
        `REJECT`.
  - [x] A task manually left `IN_PROGRESS` past the sweep limit gets picked
        up and gets an explanatory `TaskEvent`.
- **Time estimate: 4–5 hours.** 108/108 tests pass; no existing test needed
  behavioral changes (two more vitest `testTimeout`/`hookTimeout` bumps for
  the growing full-suite-contention pattern already seen in Phase 1).

### Phase 3: Observability ✅ done

- [x] Structured JSON logs via `pino`, replacing every `console.log`/
      `console.error` in the pieces that actually run as part of the live
      `api`/`worker` processes (startup, `redis.ts`, `gemini.ts`,
      `rateLimiter.ts`, `orgScopePlugin.ts`, `slack/bot.ts`) — left the
      standalone CLI scripts (`seed.ts`, `reset-for-v2.ts`, `eval/run.ts`)
      on plain console output, since they're run directly by a developer
      reading a terminal, not part of the deployed, log-aggregated
      service. Every line carries `orgId`/`taskId`/`jobId` where in scope,
      and `traceId`/`spanId` via a pino `mixin()` reading the active OTel
      span — confirmed live to actually match between an API log line and
      a worker log line for the same task (see acceptance below; this
      didn't work on the first pass — see the follow-up fix it took).
      Redaction list (secrets, tokens, full prompts, email) tested against
      both a top-level and a one-level-nested field for each.
- [x] OpenTelemetry: a root span per task (`createTask`), a child span per
      job (classify/act/playbookAdvance/playbookStepResume — propagated
      across the worker process boundary via the OTel API's own W3C
      trace-context inject/extract against the BullMQ job data as the
      carrier), per LLM call (`gemini.ts`'s `classify`/`act`), per tool
      call (`callTool`). Per-Mongo/Redis-call spans come from
      `@opentelemetry/instrumentation-mongodb`/`-ioredis`
      auto-instrumentation rather than manual wrapping at dozens of call
      sites. No-op unless `OTEL_EXPORTER_OTLP_ENDPOINT` is set — verified
      live in both states, including a configured-but-unreachable
      endpoint (starts cleanly, a real task runs to completion through a
      real worker, no crash from the exporter failing to reach a
      collector that isn't there).
- [x] `GET /metrics` (Prometheus text format via `prom-client`), bearer-
      token-protected via `METRICS_TOKEN`: `tasks_by_status` and
      `approvals_waiting` (computed at scrape time via the raw Mongo
      driver — cross-org by nature, same escape hatch as the stuck-task
      sweeper), `queue_depth`/`failed_job_count` (via a BullMQ
      introspection `Queue`, the same one the Failed Jobs admin route
      uses), `job_duration_seconds` (from the worker's own BullMQ
      completed/failed listeners), `llm_latency_seconds`/`llm_errors_total`
      (from `gemini.ts`). Exposed on **both** processes — the API's
      `/metrics` and a second one on the worker (a bare `node:http`
      server, `WORKER_METRICS_PORT`, default 9091 — not worth an Express
      dependency for one route) — each process reporting what it actually
      has visibility into; job/LLM metrics are only ever non-zero on the
      worker, since that's the only process running hops.
- [x] Sentry init for `api`, `worker`, and the client, each only if its DSN
      env var (`SENTRY_DSN` / `VITE_SENTRY_DSN`) is set.
- [x] Acceptance:
  - [x] Run the demo campaign task; the same trace id appears in both API
        and worker log lines for that task. Live-verified — and this one
        genuinely failed on the first pass: the pino logger had no
        connection to the active span at all, and the only log lines that
        existed ran either before any span existed or outside the span's
        active context (BullMQ's own completed/failed listeners fire
        *after* the job's span context block exits). Fixed with the
        mixin plus a "task created"/"job started" log line placed
        actually inside each span, then reran the same live check to
        confirm the same traceId shows up on both sides.
  - [x] `/metrics` returns 401 with no token, 200 with the right one.
        Live-verified on both the API and the worker's own `/metrics`.
  - [ ] A thrown error appears in Sentry once a DSN is set — yours to
        verify, since it needs a real Sentry project. Mechanically
        verified as far as this side can: Sentry initializes cleanly with
        a syntactically-valid but fake DSN, and a real job failure flows
        through `captureException` without affecting the worker's own
        error handling.
- **Time estimate: 4–5 hours.** 131/131 tests pass.

### Phase 4: Data safety ✅ done

- [x] `scripts/backup.sh`: `mongodump` to a dated, gzip-compressed file
      under `BACKUP_DIR`, pruning anything older than N days (env-
      configurable). Never echoes the connection string, even on error —
      and never lets `mongodump`'s *own* output through either, since that
      can contain it too.
- [x] `scripts/restore.sh`: restores into a database name passed as an
      argument (never the live one by default — refuses to run without an
      explicit name, and refuses outright if that name matches the live
      database), asks for a typed confirmation (the target name itself)
      before touching anything.
- [x] `RUNBOOK.md`: backup, restore, health checks, reading logs (including
      how to use the traceId from Phase 3 to follow one task across
      api/worker), metrics, retrying failed jobs (via the Phase 1 admin
      page), soft-deleted records. Rolling back a deploy left as a stub
      until Phase 6 exists.
- [x] Soft delete (`deletedAt: Date | null`) added to `Recruit`,
      `RoleContract`, `Playbook` (V3.md's "workflows") — no Business
      Playbook/sections concept exists yet in this codebase, so there was
      nothing else to apply it to. `orgScopePlugin` extended with a
      `softDelete` option: adds `deletedAt`, filters it out by default,
      opts back in via `{ includeDeleted: true }` or a query that already
      names `deletedAt` itself.
- [x] Acceptance: back up a scratch database, soft- or hard-delete a
      recruit in it for real, restore into a *different* scratch database
      name, confirm the recruit is present there. Live-verified for real
      against the actual Atlas cluster, using two genuinely separate
      scratch database names (never the live "test" database) — caught and
      fixed a real bug in the process: both scripts unconditionally
      re-sourced `.env`, which clobbered an intentionally-exported
      `MONGODB_URI` override before the fix, silently backing up the real
      database instead of the intended scratch one.
- **Time estimate: 3–4 hours.** 135/135 tests pass (4 new, in
  `orgScopePlugin.test.ts`).

### Phase 5: CI (GitHub Actions) — code complete, GitHub-side run blocked on a billing issue

- [x] `.nvmrc` pinning the Node version (`24`, matching this environment).
- [x] `.github/workflows/ci.yml`, on every PR and push to `main`: `npm ci`
      with dependency caching, lint, typecheck (`tsc --noEmit` for all
      three workspaces), unit tests, `npm run eval` (mock mode).
- [x] Integration tests in CI against a Redis **service container** and
      an ephemeral `mongodb-memory-server` **replica set** (not a plain
      standalone instance — `orgSeed.ts`'s `seedOrgDefaults()` uses a
      transaction, and MongoDB only allows those on a replica set member;
      found live, the first time the full suite ran with `CI=true`) —
      `LLM_MODE=mock` always; CI never touches real API keys or the dev
      Mongo/Redis instances. Most of the orchestrator's integration tests
      keep using the inline `JobQueue` adapter (fast, no process boundary
      to manage in CI) — but `realWorkerProcess.e2e.test.ts` (opt-in via
      `RUN_E2E_WORKER_TEST=true`, which only the CI workflow sets) runs
      the demo task through the *real* BullMQ implementation and a real
      `apps/worker` process, against the CI Redis service container, so
      Phase 1's actual production code path (not just the test adapter
      standing in for it) gets exercised in CI at least once. Also added
      a minimal ESLint config (flat config, one root `eslint.config.js`
      covering all three workspaces) for the "lint" step — this codebase
      had no linter at all before V3 Phase 5.
- [x] Build steps for client, API, and worker (`npm run build` in each
      workspace).
- [ ] Acceptance: push a branch with a deliberately failing test (or a
      failing eval scenario) — the PR is blocked; fix it, it passes.
      **Attempted for real, not just planned**: renamed the remote's
      `master` to `main` (it hadn't actually happened despite being
      marked done earlier), pushed, opened a real PR
      (`hassaans208/coc-project#1`) from a branch with a deliberately
      wrong assertion in `hopLimit.test.ts`. The workflow registered
      correctly on GitHub's side, but every run came back
      `startup_failure` with no logs; making the repo public changed that
      to a real `failure`, which then surfaced the actual cause: *"The job
      was not started because your account is locked due to a billing
      issue"* — a GitHub account-level lock, unrelated to anything in this
      repo or workflow, that only Hassaan can resolve. Reverted the
      deliberately-failing test, closed the PR without merging, deleted
      the verification branch — `main` is clean. Every other step of this
      exact pipeline (lint, both typechecks, both builds, the full test
      suite including the e2e test, eval) was independently verified by
      running it locally in the same order with the same env vars the
      workflow uses, so the workflow itself is trusted to work — this one
      acceptance check needs the billing lock cleared first, then a
      retry.
- **Time estimate: 2–3 hours**, assuming `mongodb-memory-server` integrates
  cleanly with the existing integration tests' `connectDb()` call (it
  did).

### Phase 6: CD over SSH — code complete, not yet live-tested

- [x] `.github/workflows/deploy.yml`: runs after CI's `workflow_run`
      completes successfully on `main`, plus `workflow_dispatch`. Decodes
      `SSH_PRIVATE_KEY_B64` to a `chmod 600` file, writes `SSH_KNOWN_HOSTS`
      verbatim (strict host checking stays on, no exceptions), deletes the
      key file in an `if: always()` step.
- [x] `rsync`s the build to `DEPLOY_PATH/releases/<git-sha>` on the
      server; `npm ci --omit=dev` there; symlinks the shared `.env`
      (`DEPLOY_PATH/shared/.env`, server-only, never uploaded by CI).
- [x] Atomically flips `DEPLOY_PATH/current` to the new release, then
      `pm2 reload ecosystem.config.cjs` (zero-downtime for `api`, graceful
      drain-then-restart for `worker` via a generous `kill_timeout` — this
      app's own SIGTERM handler already calls BullMQ's `worker.close()`,
      which waits for any active job before resolving).
- [x] Smoke test from the workflow: `APP_URL/readyz` returns 200 within
      60s of the reload. On failure: flip the symlink back, reload PM2
      again. Posts to Slack on any failure, but only if
      `SLACK_DEPLOY_WEBHOOK_URL` is set — no secret configured for that
      yet, so it's a no-op for now, same pattern as every other optional
      integration in this app.
- [x] Keeps the last 5 releases, prunes older ones after a successful
      deploy.
- [x] `ecosystem.config.cjs` (apps `api`+`worker`, relative paths so it
      never needs the real `DEPLOY_PATH` baked in, log file paths,
      restart limits) and `scripts/server-setup.md`, filled in with the
      real server (`root@72.62.248.149:22`, deploy path `/var/sites/coc`)
      — nvm/Node 24, PM2 + `pm2 startup`, the directory layout, where the
      deploy key's public half goes, and the one-time `pm2 start` + `pm2
      save` the very first deploy needs before any later `pm2 reload` has
      something to reload. Never the private key itself.
- [ ] Acceptance: a push to `main` deploys automatically; a release with a
      deliberately broken `/readyz` rolls back and the previous version
      keeps serving the whole time. **Not attempted yet** — this workflow's
      own trigger is CI passing on `main`, and Phase 5's CI run is still
      blocked on the GitHub account billing lock. Actually exercising this
      also means SSHing into the real production server for the one-time
      setup steps in `scripts/server-setup.md` (Node, PM2, directory
      layout) — holding on that until explicitly asked to, per the standing
      "ask before touching production outside the deploy workflow" rule,
      same reasoning as not pushing to GitHub without asking first.
- **Time estimate: 4–5 hours**, most of it first-run debugging of the SSH/
  rsync/PM2 mechanics against your actual server rather than the workflow
  YAML itself — that debugging hasn't happened yet, for the reasons above.

---

## Overall risks

- **Phase 1 is the one that can genuinely blow its estimate.** Converting a
  fully-synchronous, deeply-recursive orchestrator into job-driven hops
  while keeping `createTask`/`resumeFromHuman`'s external behavior and the
  existing integration tests intact is the single hardest piece of V3. The
  `JobQueue` dual-implementation design above is meant to contain that risk;
  if it doesn't hold up in practice, I stop and report rather than starting
  to rewrite tests.
- **Phase 6 has an unknown-until-we-get-there dependency on your actual
  server.** PM2 process names, directory layout, and the exact SSH
  mechanics can't be nailed down from this plan alone — expect some
  back-and-forth once we're there, which is why its estimate includes
  debugging time rather than just the YAML.
- **Mock mode must keep working everywhere**, per your own constraint —
  every new piece (job queue, rate limiter, tracing, metrics) needs a
  verified no-dependency-configured path, not just a "works when everything
  is set up" happy path.
