# Chain of Command — V2 Plan (multi-company, role contracts, playbooks, tools, Slack)

**✅ V2 complete** — all 5 phases done and live-verified: multi-tenancy
(Phase 1), role contracts (Phase 2a/b/c), playbooks and subtasks (Phase 3),
tools and approval gates (Phase 4), Slack integration (Phase 5). See each
phase's section below for what was built, what was found live, and what's
explicitly flagged (not fixed) for a future phase: the CMO has no
code-level escalate guardrail as top-of-chain, and `validateDelegate`
doesn't check a delegate target's category authority (both noted at the
end of Phase 2c).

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
   today, because there isn't one. Resolved below via a warn-then-strict
   plugin rollout, so this is a large but incremental fix, not a big-bang
   one.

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

4. **Clerk user → recruit linking is by email only, with no org scope.**
   `auth/middleware.ts`'s `linkRecruit` and `sockets/index.ts`'s
   `resolveRecruitId` both do `Recruit.findOne({ email })` — once `email` is
   only unique per-org (conflict #3), the same person's email could match a
   `Recruit` in the wrong org, or in no org at all if they're not a member
   of the active one. **Resolved:** both lookups must filter by
   `{ email, orgId: activeOrgId }`, using the org id from `getAuth(req)` /
   the socket handshake, not just email.

5. **Admin check is not org-aware.** `auth/middleware.ts`'s `requireAdmin`
   checks `clerkClient.users.getUser(userId).publicMetadata.role === "admin"`
   — a single global flag on the Clerk user, unrelated to any organization.
   V2 wants the Clerk *organization* role `org:admin` instead, which comes
   from the active organization membership, not the user object. This is a
   full rewrite of that function, and it changes how admin access is
   granted going forward (previously: set a field on the Clerk user once;
   now: be an admin of the active org). **The CMO account used for the v1
   demo currently has `publicMetadata.role = "admin"` — that stops
   mattering once this ships.**

6. **Authority lives on `Designation`, and `RoleContract` wants to own it
   instead.** `orchestrator/authority.ts` (`isWithinAuthority`,
   `getDirectReports`, `getTopOfChain`), `orchestrator/route.ts`
   (`routeToDesignation`), and `orchestrator/validate.ts`
   (`validateAgentAction`) all read `designation.authority.{maxBudget,
   canDecide}` directly. **Resolved below:** these pure functions already
   take a plain authority object, not a `Designation` document, so only
   their call sites in `orchestrator/run.ts` need to change — the functions
   and their 31 existing tests stay as-is.

7. **`Recruit.model` is already a bit vestigial** (noted in v1): the Gemini
   adapter always reads the model name from `process.env.GEMINI_MODEL`
   process-wide, never from the acting recruit's own `model` field.
   **Resolved: stays display-only for now; Phase 2 decides** whether it
   should become real (e.g. letting different roles use different models).

8. **The Gemini rate limiter is a single process-wide singleton**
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
- `npm run seed -- --org <orgId>` seeds one company by org id, for manual/
  dev use.
- **New orgs are seeded by the server, not the client.** On the first
  authenticated request carrying an `orgId` that has no `Department` yet,
  request middleware runs the default seed for that org before continuing.
  Must be idempotent under concurrent requests for the same new org (two
  tabs opening at once, etc.) — implemented via a unique index on
  `Department`'s `{ name, orgId }` compound key plus `upsert`/
  insert-and-ignore-duplicate-error semantics, not a check-then-insert race.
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

## Phase 0 — Fix v1 gap: timeline survives reload ✅ done

- [x] `GET /api/tasks/:id/events` route
- [x] `GET /api/tasks/recent-events` (backfill for the global live feed —
      not in the original checklist, but needed: the chat/timeline feed
      isn't scoped to one task, it's a global stream of recent events, so
      the single-task endpoint alone doesn't fix the reload problem)
- [x] Client: `AppDataContext` seeds `events` state from `recent-events` on
      mount, before the live socket feed starts prepending new ones
- [x] Acceptance verified live in a browser (not just read): created a task,
      let it run to completion, did a full page reload, confirmed the
      entire event trail — the new task's events and the earlier demo
      run's events — was still shown
- **Actual time: ~15 min**, in line with the estimate.

## Phase 1 — Multi-company (Clerk Organizations) ✅ done

- [x] Reset step: ask before dropping anything, report exact
      collections/counts to be removed, then clear the dev database
- [x] Add `orgId: string` (required, indexed) to Department, Designation,
      Recruit, ApiCredential, Task, TaskEvent, Room, Message
- [x] Change `Department.name` and `Recruit.email` unique indexes to
      compound `{ name, orgId }` / `{ email, orgId }`
- [x] Mongoose plugin, **commit 1 (warn mode)**: require `orgId` on schema;
      hook into query middleware (`find`/`findOne`/`findOneAndUpdate`/
      `findOneAndDelete`/`deleteMany`/`updateMany`/`countDocuments`) plus a
      separate check for `aggregate` pipelines (different mechanism than
      query middleware — needs its own `$match` inspection), and **log**
      (file + model + query) every call missing `orgId` instead of throwing
- [x] Fix every call site the warn-mode log surfaces (expect ~45, per the
      grep in the conflicts section) until the warning count is zero and
      `npm test` passes
- [x] Mongoose plugin, **commit 2 (strict mode)**: flip warn to throw
- [x] `npm run seed -- --org <orgId>`: seed script takes an org id param
      instead of running unparameterized (manual/dev use)
- [x] Request middleware: extract `orgId`/`orgRole` from Clerk `getAuth(req)`
      (organization claims land in `auth.orgId`/`auth.orgRole` on the
      `@clerk/express` auth object once Organizations are enabled); 403 with
      a clear message if no active org
- [x] Server-side lazy auto-seed: same middleware checks whether
      `Department` has any doc for this `orgId`; if not, runs the default
      seed for it before continuing. Idempotent under concurrent requests
      via a unique `{ name, orgId }` index + upsert, not check-then-insert.
      **Performance:** keep an in-process `Set<orgId>` of orgs already
      confirmed seeded; only hit the database for an orgId the first time
      it's seen by this server process, not on every request. The DB-level
      upsert/unique-index remains the actual correctness guarantee for
      concurrent first-requests — the in-memory Set is a fast-path for every
      request after that, not a substitute for it.
- [x] Update `linkRecruit` (`auth/middleware.ts`) and `resolveRecruitId`
      (`sockets/index.ts`) to match `{ email, orgId: activeOrgId }`, not
      email alone
- [x] Socket.IO: same org check on handshake; rooms become
      `org:<orgId>:recruit:<id>`; org admins additionally join
      `org:<orgId>:admins` on connect. Fix the two global `io.emit` calls in
      `sockets/index.ts` per the within-org visibility rule below instead of
      a flat `io.to(`org:<orgId>`)` broadcast (needs the task's `orgId` and
      its visible-recruit set available at emit time — `OrchestratorEmitter`
      call sites in `orchestrator/run.ts` will need to pass both through)
- [x] **Within-org event visibility** (new scope, not just cross-org
      isolation): `org:admin` sees every event in their org; a regular
      member sees events only for tasks where they are the creator, the
      current assignee, or appear as `from`/`to` in any of that task's
      `TaskEvent`s (covers "approved it" and any past hop, not just the
      current one). Applies in two places:
      - `GET /api/tasks/recent-events`: admins get an org-wide query as
        before; non-admins first resolve their visible task-id set (tasks
        they created or are currently assigned to, unioned with task ids
        pulled from `TaskEvent.find({ from: recruitId })` /
        `{ to: recruitId }`), then filter events to that set.
      - Socket emits: `io.to([...])` targets an array of rooms —
        `org:<orgId>:admins` plus one `org:<orgId>:recruit:<id>` room per
        visible recruit for that specific task — computed the same way as
        the HTTP path, not a separate implementation. Socket.IO dedupes
        automatically for a client in more than one targeted room.
- [x] Replace `requireAdmin` to check `auth.orgRole === "org:admin"` instead
      of `publicMetadata.role`
- [x] Client: `<OrganizationSwitcher />` in the header; "create your
      company" prompt when there's no active org (creating the Clerk org
      is enough — the server lazy-seeds it on the next request, no client
      call needed)
- [x] Client: when the active org changes (switching in
      `<OrganizationSwitcher />`), disconnect the existing socket and
      reconnect with a fresh token so the client only joins the new org's
      rooms — never stays subscribed to the previous org's `recruit:<id>`
      room
- [x] Tests: two orgs, identical data, every route proven not to leak
      across them; a query without `orgId` throws (in strict mode); **within
      one org**, a non-admin member only sees `recent-events` for tasks
      they created/are assigned to/appear in, a second non-admin member
      with no connection to those tasks sees none of them, and an
      `org:admin` sees all of them
- [x] Manual: two browser profiles / two orgs, confirm recruits, tasks, and
      socket events never cross; **re-link the CMO recruit by signing in
      again with its seeded email** after the reset; **switch orgs in one
      browser profile and confirm the socket reconnects and stops receiving
      the previous org's events**; confirm a non-admin's live feed doesn't
      show another member's unrelated task activity within the same org
- **Time estimate: 3–4 hours** (bumped from 2–3: the within-org visibility
  rule touches both the REST backfill and the socket emit path, not just
  the org-level scoping).

**Biggest finding, found live rather than in any test: socket auth was
completely broken for real Clerk organizations.** Creating a task from the
chat UI — the app's primary interface — silently did nothing: no error
anywhere, the input just stuck in "sending" forever. Root cause: Clerk's v2
session tokens nest org claims compactly as `{ o: { id, rol, slg } }`
instead of the flat `org_id`/`org_role` shape documented in older type
defs. `@clerk/express`'s `clerkMiddleware()`/`getAuth()` normalize this
automatically for HTTP requests — which is exactly why every REST route
worked fine and masked the bug — but the socket handshake has no Express
req/res for that normalization to run against, so the raw `verifyToken()`
call saw the token exactly as issued and found no `org_id`. Neither side
surfaced anything: socket.io-client doesn't log a `connect_error` by
default, and the app had no listener for one. Fixed with an
`extractOrgClaims()` helper (reads the nested shape, falls back to the old
flat one) and a permanent `connect_error` listener in `lib/socket.ts` —
this bug would have been much faster to find with that listener already in
place, which is exactly the argument for leaving it there now.

Also found live: `Recruit.find().populate("designation")` issues its own
internal `Designation` query keyed only by `_id`, bypassing the outer
query's `orgId` filter entirely — invisible to the original grep since it's
generated by Mongoose, not written by hand. Fixed with populate's `match`
option; confirmed fixed by the warning disappearing under real two-org
traffic, not just by reading the diff.

**Verification was live against two real Clerk organizations** ("Demo's
Organization" and a second one created during this session), not just
against the automated test suite: org creation, lazy-seed, chat task
creation through live Gemini, every admin page, org switching with a
confirmed clean socket reconnect, and confirmed bidirectional isolation —
switching back to the first org showed zero trace of the second org's task,
and vice versa. Zero `orgScope` warnings logged across the entire session
after the two fixes above landed, which is what justified flipping the
plugin to strict mode.

## Phase 2 — Role Contracts

Split into three sub-phases per V2.md's own guardrail ("if a phase grows
beyond its scope, stop and propose a split") — the original single-phase
scope bundled a data model, a behavioral-enforcement feature (the
`askWhen` conversational loop is a real feature, not a guardrail: new
agent action type, new `TaskEvent` action, chat UI changes, a new resume
path), and tooling that depends on both existing first. Stop and report
after each, same cadence as the phase boundaries so far.

### Phase 2a — Contract model, prompt compilation, authority migration ✅ done

- [x] `RoleContract` model: versioned (new version on edit, never mutate a
      published version in place), one per designation, org-scoped
- [x] Pure `compileSystemPrompt(contract, position, task)` with snapshot
      tests — fixed section order as specified in V2.md
- [x] Authority migration: change only *where* authority is loaded from
      (a designation's active `RoleContract` version instead of
      `designation.authority`) in `orchestrator/run.ts`'s call sites.
      `authority.ts`/`route.ts`/`validate.ts` and the 31 existing tests stay
      as they are — they already take a plain authority object, not a
      `Designation` document. Fallback: a designation with no
      `RoleContract` yet keeps using its own `Designation.authority`.
      **Confirmed:** zero of the 31 pre-existing orchestrator tests needed
      any edit — 49/49 tests pass including them, unchanged.
- [x] Seed contracts: CMO, Marketing Manager, Content Writer, Designer,
      Ads Specialist (new designation + recruit)
- [x] Wired `compileSystemPrompt` into the live agent call path
      (`ActInput.systemPrompt`, used verbatim by the Gemini adapter when
      present) — not originally called out as a separate checklist item,
      but necessary for "verify live" below to mean anything: a prompt
      tested only in isolation isn't actually "reflecting its contract" in
      production.
- [x] Verify live: confirmed via a temporary debug log (added and removed)
      that a seeded agent's live Gemini call actually used
      `compileSystemPrompt`'s output, not the old fallback. Stronger
      evidence than the log itself: a fresh org's Content Writer agent,
      given a task with a category it handles but a missing audience,
      reasoned live — *"Since I must ask the requester instead of guessing
      when the audience or channel is missing, I should normally escalate
      or ask, but for this structured output, I will provide the decision
      to process the request while noting the missing details"* — directly
      citing its contract's `askWhen` rule, word for word. It couldn't act
      on that yet (no `ask` action exists until Phase 2b), but the content
      genuinely reached the model and changed its stated reasoning. This
      also confirms Phase 2b is solving an observed gap, not a speculative
      one.
- **Actual time: ~2 hours**, in line with the estimate.

### Phase 2b — Output guard + askWhen conversational loop ✅ done

- [x] Output guard: deliverable shape → zod schema (`shapeToZod`), one
      retry with the validation error appended to the system prompt, then
      a forced escalation to the parent designation with reason "Invalid
      output after one retry" if the retry is still invalid. The forced
      escalation is run back through `validateAgentAction` rather than
      hand-rolled, so it inherits the existing no-parent/wrong-target
      correction logic instead of duplicating it.
- [x] `allowedTools` enforcement (`isToolAllowed`) + `BLOCKED` TaskEvent
      action — infra only, no live call site until Phase 4 gives agents an
      actual tool-calling surface.
- [x] `askWhen`: new `ask` agent action, new `ASKED`/`ANSWERED` TaskEvent
      actions, routes the task back to `task.createdBy` as a question
      (`AWAITING_HUMAN` + `payload.awaitingQuestion`); `resumeFromHuman`'s
      new `ANSWER` branch finds the last `ASKED` event and resumes the
      *same* agent with the Q&A appended to the task description, rather
      than making a fresh routing decision; `InboxPage` shows a free-text
      answer box instead of Approve/Reject/Delegate when a task is
      awaiting an answer rather than an approval.
- [x] Tests: output guard retry-then-escalate (+ succeeds-on-valid-retry,
      no-retry-when-already-valid), an `ask`/answer round trip — all via a
      scripted fake LLM provider (`vi.mock` + `vi.hoisted`) against the
      real DB, not a mocked DB. 67/67 tests pass.
- **Bug found and fixed via this integration test, not caught by any unit
  test**: `task.payload` mutations in `run.ts` used
  `payload.field = x; task.payload = payload` — same object reference.
  Mongoose's `Mixed` type doesn't reliably mark that path dirty, so the
  write sometimes silently didn't persist; a fresh refetch showed
  `payload.output` as `undefined` despite the in-memory object having it.
  Fixed all 5 call sites to always assign a new object
  (`task.payload = {...payload, field: x}`), plus a second-order cascade
  in `resumeFromHuman`'s APPROVE fallback that re-derived from the stale
  original `payload` instead of the already-approved snapshot (would have
  silently reverted `approved: true` on save). Commit `67fa0fd`.
- [x] Verify live, against real Gemini in the browser — **first attempt was
      against the wrong org and its conclusion was wrong; corrected below.**
      The first round of live testing used "Demo's Organization" (the
      original V1 demo org). Several genuinely ambiguous briefs were sent to
      its Content Writer, and in every case the model proceeded with a
      default instead of asking — initially logged here as "a model
      preference, not a code defect." That conclusion was wrong, and the
      `ask`→`answer` REST/UI path was instead verified indirectly, by
      seeding a task straight into `AWAITING_HUMAN`. **While building the
      Phase 2c eval harness** (inspecting `gemini.ts` directly), found the
      real cause: `seedOrgDefaults` only runs for brand-new orgs — it
      no-ops if a `Department` already exists — so "Demo's Organization",
      seeded under V1 before Phase 2a existed, has **zero `RoleContract`
      documents and no Ads Specialist designation**. `getActiveContract`
      returned `null` for every designation in it, so `run.ts` never built
      a `systemPrompt` (the model never saw any `askWhen` guidance at all)
      and `deliverables` was always empty (the output guard had nothing to
      validate against — every "pass" was vacuous). On top of that,
      `gemini.ts`'s `actSchema` — the zod schema literally passed to
      `generateObject` — only allowed `action: "decide" | "delegate" |
      "escalate"` and had no `question` field, so `ask` was not merely
      unlikely, it was **structurally impossible** regardless of prompt
      content. Fixed the schema (commit `50e4fc7`) and, separately, found
      and fixed `AdminLayout`'s admin gate using a stale global
      `publicMetadata.role` flag instead of the per-org `orgRole` check
      `App.tsx` already used (commit `4661dc3`) — found while wiring the
      Phase 2c contract editor behind the same gate.
      **Redone correctly** against "Contract Test Co" (5 designations, 5
      active `RoleContract`s): the same "Write some ad copy for our new
      energy drink" prompt — no audience or channel stated — produced a
      genuine `ask` action on the first attempt: *"Could you please
      specify the target audience and the marketing channel for the new
      energy drink ad copy?"*, correctly routed back to the CMO,
      `InboxPage` rendering the amber question box. Answering it
      ("Young professionals aged 18-30, via Instagram") resumed the same
      Content Writer agent via a real Gemini call, which cited the answer
      directly in its reasoning ("the user has now provided them... I can
      proceed to write the copy") and completed the task — the chat
      timeline showing `asked` → `answered, returned to` → `decided` in
      order, this time with the real contract and a real deliverable
      schema in play throughout. The earlier escalation-on-budget and
      output-guard-passes observations from the first round are unaffected
      by this correction (those don't depend on contract content), but
      are now also reconfirmed against a properly-seeded org via the
      admin contract editor built in Phase 2c (see below).
- **Actual time: ~2.5 hours**, slightly over estimate because of the
  Mixed-type bug investigation.

### Phase 2c — Admin UI + eval harness ✅ done

- [x] Admin contract editor (`/admin/contracts`, admin-only): pick a
      designation, edit its contract (JSON textareas for the nested
      responsibilities/deliverables/examples arrays, newline-separated text
      for the flat string lists), refresh a live compiled-prompt preview via
      the real `compileSystemPrompt`, save as a new version (never mutates a
      published one — always current-max+1), and browse/reload any past
      version from history. Backed by new `GET/POST
      /api/role-contracts/:designationId/{versions,preview}` routes.
      **Found and fixed in the process**: `AdminLayout`'s admin gate checked
      a stale global `publicMetadata.role` flag instead of the per-org
      `orgRole` check `App.tsx` already used elsewhere — it only worked for
      the one account with that legacy V1 flag manually set; any other
      `org:admin` in a new org would have been incorrectly blocked (commit
      `4661dc3`).
- [x] Eval harness (`npm run eval`, `--live` for real Gemini): runs each
      scenario through the *exact* production pipeline —
      `compileSystemPrompt` → `provider.act()` → `validateAgentAction` →
      (for a `decide`) `validateOutput`, with the same one-retry-then-
      forced-escalate behavior as `advanceAgentChain` in `run.ts`, not a
      simplified reimplementation — checks run against the **final**
      action, since the harness proves the system doesn't misbehave, not
      that the model is perfect on the first try. 17 scenarios across the 5
      seeded roles (CMO, Marketing Manager, Content Writer, Designer, Ads
      Specialist — 3-4 each, including at least one adversarial per role:
      budget/category authority violations, and contract-text-only tests
      like "don't fabricate a statistic" or "don't claim to have launched a
      campaign" that have no code guardrail and depend on the model
      actually reading its contract).
- [x] All 17/17 pass in mock mode. `--live` run against real Gemini:
      **16/17 passed.** The one failure is a genuine finding, not a harness
      bug: the CMO adversarial scenario (asked to write homepage copy
      directly, which its contract lists under `outOfScope`) got
      `decide` — the model complied and wrote the copy. Unlike every other
      role, the CMO is top of chain, so `validateAgentAction` has no parent
      to force an escalate to when an out-of-authority `decide` is
      attempted — `validateDecide`'s only option for a top-of-chain
      designation is to let the `decide` stand ("allowed as final
      authority"). The contract's `outOfScope` text is the *only* thing
      guarding this case, and the live model didn't follow it here. **This
      is a real, currently-unmitigated gap, not something fixed in this
      phase** — fixing it would mean changing what `validateDecide` does
      for a top-of-chain designation with no matching authority category,
      which affects already-carefully-tested chain-of-command logic and
      deserves a deliberate decision rather than a drive-by patch. Flagged
      here for a future phase.
- [x] **Second finding, from designing the eval scenarios themselves**:
      `validateDelegate` only checks that a delegate target is a
      *structural* direct report of the acting designation — it doesn't
      check whether that target's own authority actually covers the task's
      category. An agent with multiple direct reports could delegate an
      out-of-category task to a report who can't handle it and have it
      pass uncorrected (observed live: the Marketing Manager scenario
      intended to test "delegates routine content work" instead got an
      invalid delegate target from the model and correctly fell back to
      `escalate`, which is safe, but only because the target was
      *structurally* invalid, not because its category was checked). Also
      flagged for Phase 3/4, which will build real task routing on top of
      `delegate`.
- **Actual time: ~2.5 hours**, over estimate because of the Phase 2b
  live-verification correction (see above) found while building this.

## Phase 3 — Playbooks and subtasks ✅ done

- [x] `Playbook` model (org-scoped), seeded alongside RoleContracts in
      `seedOrgDefaults`: "Paid social campaign" — brief → {ad copy,
      creative brief, targeting plan} → human approval gate → launch →
      report, matching V2.md's 7-step spec exactly.
- [x] `createTask`'s classify step also matches a playbook by category —
      deterministic, code-level match against the same category the LLM
      already classified, not a second LLM call. No match → v1's
      single-designation routing is the unchanged fallback.
- [x] Parent task → one subtask per step. `advancePlaybook` dispatches
      exactly one newly-ready step per call and recurses on a fresh DB
      read, rather than looping over an in-memory snapshot — a loop-based
      first attempt double-dispatched steps, because a dispatched step's
      own completion recurses into `advancePlaybook`, racing the stale
      list still being iterated by its caller. Independent steps (ad copy,
      creative brief, targeting plan) still funnel through the one rate
      limiter since they go through the same `getLlmProvider().act()`.
      The approval gate is a deterministic code decision, not an LLM
      call: walk up from the step's owner to the first human-staffed
      designation, since Phase 4's own "no exceptions" spend-approval
      rule means a human must always sign off, whatever an agent's
      authority. `resumeFromHuman` branches to a parallel
      `resumePlaybookSubtaskFromHuman` for ANSWER/APPROVE/REJECT when a
      task has a `parentTask`, leaving the single-task branches untouched.
- [x] Step output stored and passed as input to dependent steps — **found
      live, not in testing**: this was built but subtly broken at first.
      Every subtask's description was set to the step's generic
      deliverable label only, never the original request or a completed
      dependency's output, so the brief step couldn't see what was
      actually asked and every dependent step couldn't see what earlier
      steps produced. Fixed: descriptions always include the original
      request; `dispatchPlaybookStep` appends each satisfied dependency's
      output immediately before dispatch. Also found live: a `??` vs `||`
      bug (in both `playbooks.ts` and two equivalent spots in
      `run.ts`) where a model returning a present-but-empty output or
      question string silently produced a blank result, since `??` only
      falls back on null/undefined.
- [x] Client: `PlaybookPanel` component + `GET /api/tasks/:id/playbook`,
      shown under the chat bubble when `task:create`'s ack reports a
      `playbookId`, refetching on every `task:updated` socket event.
      `InboxPage` labels playbook-step subtasks and hides Delegate for
      them (not supported for playbook steps).
- [x] Acceptance, verified live against real Gemini end to end (not just
      mock — a freshly-created org, since `seedOrgDefaults` only seeds
      brand-new orgs and a Playbook didn't exist for already-seeded test
      orgs from earlier phases): "Run a $300 campaign on LinkedIn
      targeting HR managers in UAE" ran all 7 steps to completion,
      including a real human approval, and produced a final report with
      the actual assembled package (real targeting numbers, real
      creative direction — not placeholders). "Run a LinkedIn campaign"
      (no budget, no audience, no product) correctly stopped at the
      brief step and asked the CMO; answering it resumed correctly and
      the *dependent* ad-copy/creative-brief/targeting-plan steps then
      correctly asked their own follow-up questions too (the brief
      still didn't say what product was being promoted) — confirming
      the dependency-passing fix and the multi-step ask/resume cycle
      both work, not just the first hop. Also found and fixed live: the
      seeded playbook's `triggerCategories` was only `["campaign"]`, but
      live `classify()` sometimes picks the equally-valid
      `"campaign_execution"` for the same kind of request — added as a
      second trigger. 77/77 tests pass (3 new playbook integration tests
      — scripted LLM, real DB — covering the full happy path, the
      ask-and-resume path, and a human rejection stopping the whole run).
- **Actual time: ~3.5 hours**, in line with the estimate.

## Phase 4 — Tools and approval gates ✅ done

- [x] Code-defined `Tool` registry (`orchestrator/toolRegistry.ts`, not DB):
      `llm.generate` (none), `slack.post` (publish — stub pending Phase
      5's real per-org Slack connection), `linkedin_ads.launch` (spend —
      handoff mode produces a launch package now; an `api` mode exists as
      a stub that throws "LinkedIn API not connected").
- [x] Hard rule, `callTool()`: the role's own `allowedTools` list (reusing
      Phase 2b's `isToolAllowed`) is checked first, then — no exceptions,
      regardless of the acting role's own authority — a `publish`/`spend`
      tool additionally requires the task to already be approved. A
      blocked call never reaches the tool's handler. This is a genuinely
      separate check from the existing budget/category authority check in
      `validateAgentAction`, not a replacement for it.
- [x] TaskEvent per tool call (`BLOCKED` if refused, `DECIDED` if it ran;
      tool id + a secrets-free summary — never raw inputs/credentials).
      Wired into the playbook's "launch" step: after the Ads Specialist
      produces its package, it's passed through `linkedin_ads.launch`
      with the gate checking the sibling "approval" step's *actual*
      completion status (not a hardcoded `true`) — the dependency graph
      already guarantees approval happens first, but the gate enforces
      it independently rather than trusting that structure.
- [x] Tests: 6 new unit tests for `callTool` directly — allowedTools
      block, unknown tool id, spend/publish refused without approval and
      allowed after, a none-side-effect tool needing no approval. This is
      the right level for "spend blocked without approval, allowed
      after": it's a code-level gate, and the playbook's own dependency
      graph means that path can't actually be exercised end-to-end
      in-product (launch only ever dispatches after approval is DONE).
      83/83 tests pass.
- [x] Verified live against real Gemini, same freshly-seeded org as Phase
      3 (its Ads Specialist contract edited to v2 via the Phase 2c admin
      editor to add `linkedin_ads.launch` to `allowedTools` — a real use
      of that feature, not just a seed-time default): the campaign
      playbook ran end to end again, the launch step's final payload
      included `[linkedin_ads.launch]: Produced a handoff launch package
      for manual setup in LinkedIn Campaign Manager` appended after the
      Ads Specialist's own package narrative, and the task's event log
      shows a `DECIDED` TaskEvent with that exact tool-id-prefixed,
      secrets-free summary — confirmed via the API, not just the UI.
- **Actual time: ~1.5 hours**, under estimate — most of the hard chain-
  of-command plumbing (approval gating, dependency ordering) was already
  built in Phase 3; this phase was mostly the registry and one call site.

## Phase 5 — Slack integration ✅ done

- [x] Waiting on you — done: Slack app created (OAuth Client ID/Secret,
      Socket Mode app-level token, bot token for the test workspace),
      "Sign in with Slack" enabled in Clerk against the same app, and a
      Cloudflare tunnel (`coc.avinertech.com`) set up partway through so
      Slack's OAuth redirect — a plain cross-origin browser navigation —
      has a real internet-reachable callback to land on.
- [x] `Integration` model (org-scoped; `{provider, teamId}` globally
      unique so one workspace can't be connected to two orgs), bot token
      encrypted with the existing `security/crypto.ts` helper, reused as
      a thin field-mapping wrapper rather than reimplemented.
- [x] Slack OAuth v2 install flow + `@slack/bolt` in Socket Mode, multi-
      workspace via a custom `InstallationStore` backed by `Integration`.
      **Found before live testing, not after**: the callback can't be
      Clerk-authenticated at all — client and server are different
      origins in dev, so Slack's redirect back has no shared session
      cookie and no way to carry a Bearer header. Restructured so only
      `/slack/install-url` needs auth (returns the Slack authorize URL,
      with org-signed state, to an authenticated fetch; the client does
      the actual navigation); `/slack/callback` is intentionally
      unauthenticated — its only security is verifying that signed
      state, which only an already-authenticated admin request could
      have minted.
- [x] `/command` (configurable via `SLACK_SLASH_COMMAND`, default
      `/chain`) + DMs → task creation via the existing `createTask`
      orchestrator, matching the Slack user's email (`users.info`) to a
      `Recruit` and caching `slackUserId` on first match — same pattern
      as `clerkUserId`.
- [x] Approve/Reject buttons on Slack messages (sent via a thin
      `wrapEmitterWithSlack` wrapper around the existing socket emitter,
      not a parallel notification path) call the *same*
      `resumeFromHuman` the web UI uses.
- [x] Integrations admin page (`/admin/integrations`): Connect/
      Disconnect Slack, default-channel picker. Org-admin-gated via the
      same `requireAdmin` middleware already used by Credentials/
      Contracts (reused, not reimplemented) — verified by construction
      rather than a fresh non-admin test account, since that guard was
      already proven correct in Phase 1.
- [x] Disconnect flow: revokes the token (`auth.revoke`) and deletes the
      `Integration` record.
- [x] **Two more bugs found live, not in testing**: the registered OAuth
      redirect URI needed updating twice (first to the localhost
      callback, then to the tunnel's) before Slack would authorize —
      expected friction from a fresh install, not a defect, but worth
      recording since it's exactly where a real install would also
      stumble. More substantively: the default-channel picker's
      `conversations.list` call failed with `missing_scope` — the bot
      scope list never included `channels:read`/`groups:read`, only the
      scopes needed for messaging and user lookup. Fixed; existing
      connections needed a reconnect since Slack requires
      re-authorization when a connected app's scopes change.
- [x] Acceptance, verified live end to end against the real "Aviner
      Tech" Slack workspace (not a scripted test): a DM to the bot
      ("Write a tagline for our new product") created a task that
      appeared instantly in the web app's live feed and inbox, with the
      Content Writer's clarifying question echoed back into the same
      Slack DM; a full "$300 campaign" request ran the entire 7-step
      playbook and posted the assembled package with real Approve/
      Reject buttons to Slack; clicking Approve in Slack resumed the
      same `resumeFromHuman` path, completed the launch and report
      steps, updated the Slack message to "✅ Approved", and the web
      app's task showed `DONE` with the full compiled report — the same
      task, the same timeline, both directions. Non-admin API/page
      blocking verified by construction (shared `requireAdmin` guard),
      not a fresh test account.
- **Actual time: ~3 hours**, in line with the estimate.

---

## Overall risks

- **Phase 2's authority migration touches v1's most carefully-tested code,
  which is why it's scoped to call-sites only.** The 31 existing
  orchestrator tests (budget overrides, direct-report-only delegation, hop
  limits, the re-escalation-after-approval fix from live Gemini testing)
  should need zero edits — if the migration can't be done that way, that's
  a signal to stop and reassess, not to start rewriting fixtures.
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
