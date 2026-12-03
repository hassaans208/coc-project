# Chain of Command — V2 Plan (multi-company, role contracts, playbooks, tools, Slack)

Builds on v1 (see `PLAN.md`). V1 is a single-tenant demo: one company, hard-coded
Marketing department, authority lives directly on `Designation`, admin is a flat
Clerk `publicMetadata.role`, and Socket.IO broadcasts globally to every
connected client. V2 turns this into a multi-tenant product. Per V2.md's
planning rules: one phase at a time, stop after each for "next", all
acceptance checks verified by running them.

---

## Conflicts between V2 and the current codebase (read before Phase 1)

These are not hypothetical — grep'd against the actual source:

1. **Every database query in the server is unscoped.** `grep` across
   `apps/server/src` for `.find(`, `.findOne(`, `.findById(`, `.create(`,
   `.aggregate(`, `.countDocuments(` turns up ~45 call sites across
   `orchestrator/run.ts`, every file in `routes/`, `auth/middleware.ts`,
   `sockets/index.ts`, and `seed.ts` — none of them filter by any tenant key
   today, because there isn't one. The "Mongoose plugin that refuses queries
   without `orgId`" in Phase 1 will break literally every one of these call
   sites simultaneously the moment it's added. This has to be a single
   coordinated pass, not incremental — there's no way to add the plugin and
   fix call sites gradually while keeping the app runnable.

2. **Socket.IO broadcasts globally, which is a real cross-tenant leak.**
   `sockets/index.ts` does `io.emit("task:updated", ...)` and
   `io.emit("task:event", ...)` unscoped — every connected client across
   every company would see every other company's task activity in real
   time. This must become `io.to(`org:<orgId>:...`).emit(...)`. Not a
   theoretical risk — it's exactly what Phase 1's acceptance test ("sockets
   never cross companies") is checking, and today it would fail immediately.

3. **Two unique indexes will break under multi-tenancy:**
   `Department.name` is globally `unique: true` (two companies both wanting
   a "Marketing" department would collide), and `Recruit.email` is globally
   `unique: true` (the same person could reasonably belong to two
   companies). Both need to become compound unique indexes on
   `{ name/email, orgId }` instead.

4. **Admin check is not org-aware.** `auth/middleware.ts`'s `requireAdmin`
   checks `clerkClient.users.getUser(userId).publicMetadata.role === "admin"`
   — a single global flag on the Clerk user, unrelated to any organization.
   V2 wants the Clerk *organization* role `org:admin` instead, which comes
   from the active organization membership, not the user object. This is a
   full rewrite of that function, and it changes how admin access is
   granted going forward (previously: set a field on the Clerk user once;
   now: be an admin of the active org). **The CMO account used for the v1
   demo currently has `publicMetadata.role = "admin"` — that stops
   mattering once this ships.**

5. **Authority lives on `Designation`, and `RoleContract` wants to own it
   instead.** `orchestrator/authority.ts` (`isWithinAuthority`,
   `getDirectReports`, `getTopOfChain`), `orchestrator/route.ts`
   (`routeToDesignation`), and `orchestrator/validate.ts`
   (`validateAgentAction`) all read `designation.authority.{maxBudget,
   canDecide}` directly — this is the core, tested (31 of the 33 passing
   tests touch this path) hybrid-orchestrator logic from v1 Phase 2. V2.md's
   `RoleContract.authority` moving authority off `Designation` means every
   one of those pure functions, their call sites in `orchestrator/run.ts`,
   and their existing test fixtures need to be rewritten to resolve a
   designation's *active contract version* first, then read authority from
   that. This is the highest-effort, highest-regression-risk item in the
   whole V2 plan — it's touching code whose entire value proposition in v1
   was "protect its quality." **Open question below.**

6. **`Recruit.model` is already a bit vestigial** (noted in v1): the Gemini
   adapter always reads the model name from `process.env.GEMINI_MODEL`
   process-wide, never from the acting recruit's own `model` field. V2
   doesn't change this, but Phase 2's per-role contracts are a natural place
   to decide whether that should finally become real (e.g., letting
   different roles use different models) or stay as a display-only field.
   Flagging so it isn't assumed to already work.

7. **The Gemini rate limiter is a single process-wide singleton**
   (`llm/gemini.ts`'s module-level `limiter`). Multi-company doesn't break
   this, but it does mean one company's heavy usage throttles every other
   company's agents equally — there's no per-org fairness. Not blocking for
   V2, worth a line in case it surprises someone later.

### Resolved: authority migration deferred to Phase 2

Decided: Phase 1 ships multi-tenancy with authority still on `Designation`
(unchanged pure functions, just org-scoped queries around them). Phase 2
does the `RoleContract` migration as its own isolated diff. Constraint for
that phase: the authority-related pure functions (`isWithinAuthority`,
`routeToDesignation`, `validateAgentAction`, etc.) keep their existing
signatures — they already take a plain `authority: { maxBudget, canDecide }`
object as a parameter, not a `Designation` document, so Phase 2 only needs
to change *where* that object is loaded from (a `RoleContract`'s active
version instead of `designation.authority` directly), not the functions'
contracts or their test fixtures' shape. **If most of the 31 existing
orchestrator tests end up needing edits because of this change, stop and
report why before continuing** — that would mean the refactor leaked into
the pure functions themselves, which it isn't supposed to.

### Resolved: no data migration — drop and reseed

The app isn't in production, so there's no v1 data worth preserving. Phase 1
drops the migration-script plan entirely:

- No migration script, no dry-run mode.
- Instead: a reset step that **asks before dropping anything** and reports
  exactly which collections and how many documents will be removed (same
  confirm-before-destroy pattern as v1's `seed.ts`, applied here too) —
  then the DB is empty and multi-tenant from the start.
- `npm run seed -- --org <orgId>` seeds one company by org id. New
  companies get the same default seed automatically when a Clerk
  organization is created in the app (the "create your company" flow calls
  the same seeding logic, parameterized by the new org's id).
- **After the reset, you'll need to sign in again with the seeded CMO email**
  so the new CMO `Recruit` document gets re-linked to your Clerk user —
  `clerkUserId` lives on the `Recruit` doc, which won't exist until
  reseeded.

### Resolved: orgId rollout in two commits (warn, then strict)

The plugin from conflict #1 ships in two separate commits, not one:

1. **Warn mode first.** The plugin logs (not throws) every query that's
   missing an `orgId` filter, including which file/model it came from.
   Every one of the ~45 call sites found in the grep above gets fixed —
   driven by watching the warning count, not by re-reading the grep list —
   until the warning count is zero *and* the test suite passes.
2. **Strict mode.** Flip the plugin to throw instead of warn, as a second
   commit. This is the enforcement step; by the time it lands, nothing
   should be left to break.

This two-step rollout is worth doing even with an empty database — its
purpose isn't protecting data, it's exhaustively finding every
unscoped-query call site in the code, and that job is identical whether the
database is full or empty.

---

## Phase 0 — Fix v1 gap: timeline survives reload

- [ ] `GET /api/tasks/:id/events` route (events for one task, already have
      the model query pattern from the existing `GET /api/tasks/:id`)
- [ ] Client: fetch and seed `events` state from this endpoint on
      `TimelinePage` mount (and/or when opening a specific task), merging
      with the live socket feed rather than replacing it
- [ ] Acceptance (run it, don't just read it): create a task, reload the
      page, confirm the full timeline — not just post-reload events — is
      still shown
- **Time estimate: 15–20 min.**

## Phase 1 — Multi-company (Clerk Organizations)

- [ ] Reset step: ask before dropping anything, report exact
      collections/counts to be removed, then clear the dev database
- [ ] Add `orgId: string` (required, indexed) to Department, Designation,
      Recruit, ApiCredential, Task, TaskEvent, Room, Message
- [ ] Change `Department.name` and `Recruit.email` unique indexes to
      compound `{ name, orgId }` / `{ email, orgId }`
- [ ] Mongoose plugin, **commit 1 (warn mode)**: require `orgId` on schema;
      hook into query middleware (`find`/`findOne`/`findOneAndUpdate`/
      `findOneAndDelete`/`deleteMany`/`updateMany`/`countDocuments`) plus a
      separate check for `aggregate` pipelines (different mechanism than
      query middleware — needs its own `$match` inspection), and **log**
      (file + model + query) every call missing `orgId` instead of throwing
- [ ] Fix every call site the warn-mode log surfaces (expect ~45, per the
      grep in the conflicts section) until the warning count is zero and
      `npm test` passes
- [ ] Mongoose plugin, **commit 2 (strict mode)**: flip warn to throw
- [ ] `npm run seed -- --org <orgId>`: seed script takes an org id param
      instead of running unparameterized
- [ ] Request middleware: extract `orgId`/`orgRole` from Clerk `getAuth(req)`
      (organization claims land in `auth.orgId`/`auth.orgRole` on the
      `@clerk/express` auth object once Organizations are enabled); 403 with
      a clear message if no active org
- [ ] Socket.IO: same org check on handshake; rooms become
      `org:<orgId>:recruit:<id>`; fix the two global `io.emit` calls in
      `sockets/index.ts` to `io.to(`org:<orgId>`)...` (needs the task's
      `orgId` available at emit time — `OrchestratorEmitter` call sites in
      `orchestrator/run.ts` will need to pass it through)
- [ ] Replace `requireAdmin` to check `auth.orgRole === "org:admin"` instead
      of `publicMetadata.role`
- [ ] Client: `<OrganizationSwitcher />` in the header; "create your
      company" screen when there's no active org, which calls the same
      `--org <orgId>` seed logic for the new org automatically
- [ ] Tests: two orgs, identical data, every route proven not to leak
      across them; a query without `orgId` throws (in strict mode)
- [ ] Manual: two browser profiles / two orgs, confirm recruits, tasks, and
      socket events never cross; **re-link the CMO recruit by signing in
      again with its seeded email** after the reset
- **Time estimate: 2–3 hours** (the call-site sweep is the long pole, not
  the schema changes).

## Phase 2 — Role Contracts

- [ ] `RoleContract` model: versioned (new version on edit, never mutate a
      published version in place), one per designation, org-scoped
- [ ] Pure `compileSystemPrompt(contract, position, task)` with snapshot
      tests — fixed section order as specified in V2.md
- [ ] Resolve the authority-migration open question from above here if (a)
      was chosen: rewrite `authority.ts`/`route.ts`/`validate.ts` to resolve
      a designation's active `RoleContract` and read `authority` from it;
      port the 31 existing tests to the new fixture shape
- [ ] Output guard: zod-from-JSON-Schema validation of deliverables, one
      retry with the validation error then escalate; `allowedTools`
      enforcement (needs Phase 4's tool registry to exist as a stub, even if
      Phase 4 itself hasn't started — a minimal `{id: "llm.generate"}` stub
      is enough for Phase 2's output guard to have something to check
      against); `askWhen` → return the task to the requester as a chat
      question instead of guessing
- [ ] Admin contract editor with live compiled-prompt preview + version
      history
- [ ] Seed contracts: CMO, Marketing Manager, Content Writer, Designer,
      Ads Specialist (new designation + recruit)
- [ ] Eval harness (`npm run eval`): scenario files, mock by default,
      `--live` flag, pass/fail table
- [ ] ≥3 scenarios per seeded role incl. one adversarial per role; all pass
      in mock; one `--live` run reported in this file
- **Time estimate: 3–4 hours**, mostly the contract model + output guard +
  eval harness; the admin UI and seed content are comparatively quick.

## Phase 3 — Playbooks and subtasks

- [ ] `Playbook` model (org-scoped), seed "Paid social campaign"
- [ ] Classify step also picks a playbook or "none" (v1 single-task path
      stays the fallback — nothing in v1's flow should regress for tasks
      that don't match a playbook)
- [ ] Parent task → subtasks per step; dependency-ordered execution;
      parallel steps still funnel through the one rate limiter
- [ ] Step output stored and passed as input to dependent steps
- [ ] Client: step list with live per-step status on the task page
- [ ] Acceptance: "$300 LinkedIn campaign for HR managers in UAE" completes
      all steps in mock; "Run a LinkedIn campaign" (missing budget/audience)
      stops at step 1 and asks the requester
- **Time estimate: 3–4 hours.**

## Phase 4 — Tools and approval gates

- [ ] Code-defined `Tool` registry (not DB): `llm.generate`, `slack.post`,
      `linkedin_ads.launch` (handoff mode now, `api` mode throws "not
      connected")
- [ ] Hard rule: `publish`/`spend` tools always require a recorded human
      approval on the task, regardless of the acting role's own authority
      — this is a new, separate check from the existing budget/category
      authority check, not a replacement for it
- [ ] TaskEvent per tool call (tool id, input/result summaries, never
      secrets)
- [ ] Tests: spend blocked without approval, allowed after; campaign
      playbook ends in a handoff package
- **Time estimate: 2–3 hours.**

## Phase 5 — Slack integration

- [ ] Waiting on you: enabling Slack as a Clerk social connection
      (Clerk dashboard)
- [ ] `Integration` model (org-scoped), bot token encrypted with the
      existing `security/crypto.ts` helper — reused as-is, not
      reimplemented
- [ ] Slack OAuth v2 install flow; `@slack/bolt` in Socket Mode for dev
- [ ] `/command` + DMs → task creation, mapped by Slack user email → recruit
- [ ] Approve/Reject buttons on Slack messages calling the same
      `resumeFromHuman` path the web UI uses — not a parallel
      implementation
- [ ] Integrations admin page, org-admin-gated on both client and server
- [ ] Disconnect flow: revoke token, delete integration record
- [ ] Acceptance: task from Slack, approved from Slack, visible in the web
      timeline; non-admin blocked from the page and the API
- **Time estimate: 3–4 hours**, mostly OAuth plumbing and the Bolt
  integration; reusing `resumeFromHuman` keeps the approval logic itself
  cheap.

---

## Overall risks

- **Phase 1 is a big-bang change by necessity** (see conflict #1) — there's
  no incremental path to "every query requires orgId" without a moment
  where the app is non-functional mid-phase. Budget for that; don't expect
  to ship it in small reviewable commits the way v1's phases were.
- **Phase 2's authority migration touches v1's most carefully-tested code.**
  Treat the 31 existing orchestrator tests as a spec to satisfy with new
  fixtures, not as tests to delete and rewrite from scratch — the behaviors
  they encode (budget overrides, direct-report-only delegation, hop limits,
  the re-escalation-after-approval fix from the live Gemini testing) all
  still need to hold once authority moves to `RoleContract`.
- **Mock mode must keep working at every phase** — Phase 2's output guard,
  Phase 3's playbook steps, and Phase 4's tool calls all need mock
  equivalents so the eval harness and acceptance tests don't require live
  Gemini or a real Slack workspace to run in CI.
- **Slack (Phase 5) has an external dependency on you**: the Clerk social
  connection setup happens in the Clerk dashboard on your end.

---

Plan updated per your decisions: authority migration deferred to Phase 2
with unchanged pure-function signatures, no data migration (drop + reseed
instead), and a warn-then-strict two-commit rollout for the `orgId`
plugin. Waiting for "go" before starting Phase 1.
