# Chain of Command — Build Plan

3-hour live-streamed MERN build. Humans and AI agents are "recruits" in an org
hierarchy (via `Designation.parent`); tasks move through an orchestrator by
chain of command and decision authority.

Stack is fixed: npm workspaces monorepo, React+Vite+TS client, Node+Express+TS
server, Mongoose on MongoDB Atlas, Socket.IO, Clerk auth, Vercel AI SDK with
Google Gemini (`@ai-sdk/google`) as the only live provider today.

Env check done in Phase 0: `.env` present with all expected keys
(`MONGODB_URI`, `CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY`,
`VITE_CLERK_PUBLISHABLE_KEY`, `VITE_SERVER_URL`,
`GOOGLE_GENERATIVE_AI_API_KEY`, `GEMINI_MODEL`, `GEMINI_RPM`, `LLM_MODE`,
`ENCRYPTION_KEY`, `PORT`, `CLIENT_ORIGIN`, `SLACK_WEBHOOK_URL`) — values never
read or printed. `MONGODB_URI` connection verified: **connected**.
`.gitignore` created (excludes `.env`) before first commit.

Seed data note: CMO human recruit email = `amazonhm97@gmail.com`.

---

## Phase 0 — Plan & env verification (10 min) ✅ done

- [x] Read kickoff prompt and `.env` key names (no values)
- [x] Verify `MONGODB_URI` connects
- [x] Create `.gitignore` excluding `.env`
- [x] Write this PLAN.md
- [x] Post `:clipboard: Plan ready for review` to Slack
- [x] Wait for "go"

## Phase 1 — Monorepo, models, seed (20 min) ✅ done

- [x] Root `package.json` with npm workspaces (`apps/client`, `apps/server`), `concurrently`, root scripts: `dev`, `seed`, `test`
- [x] `apps/server`: TS config, `tsx` dev script, Express skeleton, Mongoose connection module
- [x] `apps/client`: Vite + React + TS scaffold, Tailwind, React Router, `envDir: "../../"` in `vite.config.ts`
- [x] Mongoose models: `Department`, `Designation`, `Recruit`, `ApiCredential`, `Task`, `TaskEvent`, `Room`, `Message` — per schema in prompt, with indexes on `Recruit.email`, `Recruit.clerkUserId`, `Task.currentAssignee`, `TaskEvent.task`, `Message.room`
- [x] `apps/server/src/security/crypto.ts`: AES-256-GCM encrypt/decrypt using `ENCRYPTION_KEY` (store iv, authTag, last4)
- [x] Seed script: Marketing dept — CMO (human, `amazonhm97@gmail.com`), Marketing Manager (agent), Content Writer (agent), Designer (agent); asks before dropping existing collections
- [x] Commit: `feat(models): domain schema + seed data`
- Note: found a stray vim swap file `..env.swp` for `.env` in the working tree — never read, added `*.swp`/`.*.swp` to `.gitignore` so it can't be committed. Recommend deleting it yourself once done editing `.env`.

## Phase 2 — Orchestrator + tests (45 min) ✅ done

- [x] Provider adapter interface (`apps/server/src/llm/`): Gemini impl first via `@ai-sdk/google` + `generateObject`/zod; Anthropic/OpenAI/Ollama stubs throw "not configured"
- [x] In-process rate limiter honoring `GEMINI_RPM` (hand-written sliding window, requests queue, never fail on throttle)
- [x] `LLM_MODE=live|mock` switch; mock adapter returns deterministic canned decisions (Marketing Manager escalates >budget, Content Writer decides) — used by tests/seed demo
- [x] One retry on Gemini 429 with short backoff
- [x] Classify step: raw task → `{ category, department, estimatedBudget, urgency, summary }` (zod-validated)
- [x] Route step as a **pure function**: lowest designation in dept whose `canDecide` covers category
- [x] Act step: agent → decide/delegate/escalate, validated against direct-reports/parent/authority rules (invalid actions overridden + logged); human → `AWAITING_HUMAN`
- [x] TaskEvent write per hop with reasoning; `OrchestratorEmitter` interface for Socket.IO (no-op by default, wired to real sockets in Phase 3)
- [x] Hop limit = 8 → force-escalate to top of chain, reason "hop limit"
- [x] Vitest: routing + validation + authority + hop-limit pure functions (no LLM/db) — 31 passing; crypto round-trip + tamper-detection tests
- [x] Verified end-to-end against real seeded Atlas data in `LLM_MODE=mock`: $5k campaign → Marketing Manager escalates → CMO approves → delegated to Content Writer → decided. Temp smoke-test script deleted after use, test data cleaned up.
- [x] Commit: `feat(orchestrator): classify-route-act with authority validation`
- **Plan change:** Route intentionally ignores budget (category/department only) — budget is enforced in the Act/validate step instead. The literal spec text said route should cover "category and budget," but that would route a $5k campaign straight to the CMO, skipping the Marketing Manager entirely and making the escalation path in Phase 6's demo unreachable. Routing by category alone, with budget enforced when the agent acts, is what actually produces the demo's escalate → approve → delegate chain.

## Phase 3 — API, Socket.IO, auth (30 min) ✅ done

- [x] `clerkMiddleware()` + custom `requireApiAuth` guard on API routes; CORS locked to `CLIENT_ORIGIN`
- [x] Clerk→Recruit linking by email match on first request, store `clerkUserId`
- [x] Admin route guard: server-side check of `publicMetadata.role === "admin"`
- [x] REST routes: tasks (create/list/get/approve/reject/delegate), recruits (list+filters, create incl. BYO key), credentials (list/create/delete), org chart, dashboard
- [x] Socket.IO server: verify Clerk token from `handshake.auth.token` via `verifyToken`; reject unauthenticated sockets; rooms `recruit:<id>`; `task:create` event for the chat UI
- [x] Verified live: every route 401s cleanly (JSON, not a redirect) when unauthenticated
- [x] Commit: `feat(api): express routes + authenticated socket.io`
- **Plan change:** used a custom `requireApiAuth` (checks `getAuth(req).userId`, returns 401 JSON) instead of `@clerk/express`'s `requireAuth()`. Checked the installed source: `requireAuth()` redirects unauthenticated requests to a sign-in URL by default, which is correct for server-rendered pages but would send a fetch/socket client a 302 instead of a 401.

## Phase 4 — Client chat, tasks, timeline (30 min) ✅ done

- [x] Clerk provider wiring (`@clerk/clerk-react`), `socket.io-client` connecting with `getToken()`
- [x] Chat box as main interface: send task → orchestrator; live agent replies, routing updates, approval prompts in-stream
- [x] My tasks / approvals inbox: Approve / Reject / Delegate for `AWAITING_HUMAN`
- [x] Task timeline: live `TaskEvent` feed with reasoning
- [x] Commit: `feat(client): chat interface + approvals + timeline`
- **Verified live in a real browser against real Gemini** (not just build/typecheck): signed in as the seeded CMO, sent "Run a $5,000 product launch campaign" through the chat, watched it route → escalate → await the CMO → approve → continue, all with live Gemini-generated reasoning.
- **Three real bugs found and fixed during live testing, not caught by unit tests:**
  1. `GEMINI_RPM` parsing: `Number("" ?? 10)` is `0` for an empty env var (nullish coalescing doesn't catch `""`), which silently blocked every LLM call forever. Fixed to fall back to 10 unless the parsed value is a finite positive number.
  2. Added a 20s abort timeout + retry-on-503 ("model overloaded") to the Gemini adapter — confirmed via raw `curl` that Gemini's newest/hottest models return 503 under load, which without a timeout could hang a task for minutes.
  3. **Correctness gap in `validateAgentAction`**: an agent could re-escalate an already-approved task forever, because the escalate validator checked only "is the target my parent," not whether the task was already approved. Observed live — Gemini escalated right back to the CMO after approval. Now forces `delegate` (or `decide` if no direct reports) once approved. Two new regression tests (33/33 passing total).
- **Known live-LLM variability (not a bug):** Gemini sometimes judges the approved campaign broad enough to `decide` itself rather than `delegate` to the Content Writer — a defensible call, since one writer can't "run a campaign." Per user decision, Phase 6 will let live judgment stand rather than force a scripted outcome.

## Phase 5 — Admin pages + credentials (40 min) ✅ done

- [x] Recruits list with filters (type; department/level supported server-side via query params)
- [x] Add recruit form (human vs agent fields); agent key source: server key / saved credential / new credential (password input, never echoed)
- [x] Credentials page: list (label, provider, last4, created, agents using it), add/delete (block delete while in use); admin-only; validate key with one minimal provider call on save
- [x] Dashboard + org chart (stretch — had time, built both)
- [x] Commit: `feat(admin): recruits, add-recruit, credentials`
- **Verified every admin page live in the browser**, not just build/typecheck: dashboard counts, recruits table, designation dropdown, agent key-source switcher, and a live end-to-end test of the invalid-key rejection path against the real Gemini API ("Key failed provider validation" surfaced correctly).
- Fixed a real bug caught during that live check: the org chart's `Node` component hardcoded grandchildren to `children={[]}`, so only 2 of the 3 hierarchy levels would ever render. Fixed by threading the `byParent` lookup map through recursion instead.

## Phase 6 — Demo run (5 min) ✅ done

- [x] "Run a $5,000 product launch campaign" run live end-to-end against real Gemini, signed in as the seeded CMO
- [x] Full chain confirmed in the database: `CREATED → ROUTED (Marketing Manager) → ESCALATED (to CMO, live reasoning about the $2,000 budget ceiling) → APPROVED (CMO → Manager) → DECIDED`, final status `DONE`
- **Result differs from the literal script in one respect, by design (user decision in Phase 4):** the Manager decided to handle the approved campaign itself rather than delegating to the Content Writer, with sound live reasoning ("no direct report specifically suited for overall campaign execution management"). The user explicitly chose to let live LLM judgment stand rather than force a scripted delegate step — this is the system working as intended, not a bug.
- **Known UX gap found during this run, not fixed (ran out of budget):** the Timeline/Chat live-events feed is in-memory only (socket-fed, no initial REST backfill), so a full page reload loses event history for tasks created before that reload. The data itself is safe in `TaskEvent` — only the live client view resets. A `GET /api/tasks/:id/events`-style backfill on mount would fix this; noted here rather than built, given time remaining.

---

## Open questions / risks

- **Gemini free-tier quota on stream**: mitigated by `LLM_MODE=mock` fallback and `GEMINI_RPM` queue, but a live demo run still depends on `LLM_MODE=live` working at least once in Phase 6 — may fall back to mock on camera if quota is exhausted.
- **Clerk setup**: assumes a Clerk application already exists matching the keys in `.env`; recruit↔Clerk linking is email-match only (no invite flow) — first login for each human recruit must use the exact seeded email.
- **Encryption key rotation**: not handled — `ENCRYPTION_KEY` must stay constant for the life of any stored `ApiCredential`, or decryption breaks. Out of scope today.
- **Time pressure on Phase 5**: credentials UI + encryption tests is the most likely phase to overrun; org chart/dashboard are marked stretch and will be cut first if behind schedule.
- **Slack webhook failures**: will not block the build; failures are reported once in terminal and work continues.

---

Waiting for "go" before writing any code.
