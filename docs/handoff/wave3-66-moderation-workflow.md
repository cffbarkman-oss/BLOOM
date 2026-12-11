# Wave 3 — 66: Moderation workflow

Date: 2026-12-05 (Stockholm). Starting HEAD `d7cd6c0` on
`build/wave3-2026-12`, clean at entry. Runner owns the single commit and
push, trailer `Prompt: wave3-66`. All parallel edits were assigned within
this prompt; no Git writes attempted.

## Steps completed

1. **Intake, queues, decisions and appeals.** New optional synthetic
   `ModerationWorkspace` in `@bark/community` with report/target, closed
   existing grounds, four closed queue areas and three reported severity
   classifications, stable private reporter identity and opaque evidence
   references. Social report intake requires current normal target
   visibility, so private/blocked/absent targets do not become staff
   inspection privileges. Reports do not establish misconduct. Owner
   binding comes from the trusted host, not the caller. Decisions record
   actor, rationale, versioned local conservative policy, and requested
   vs effective action in the journal. Admin or global moderator can
   queue/sweep, but an initial decision requires an explicit global
   Bark moderator; reporter and affected owner cannot decide the case.
   An affected owner can appeal an action while content is hidden.
   Only an assigned independent reviewer with no other/conflicting role,
   distinct from reporter, owner and original reviewer by stable principal,
   can decide; rotation cannot create independence. Default no assignment.
2. **Audit.** One create-only, hash-chained local journal for every new
   workspace mutation (including status escalation and appeal outcome),
   with strict shape, order, prior digest, timestamp and transition
   validation. Persist-first, uncertain outcomes deny further projections
   until validated reopen, and only the reviewed action is overturned.
   Reuses the shared memory/file repository. CLI
   `npm run recon -- moderation verify <journal-file> [--expected-count <n> --expected-head <sha256>] [--json]`
   validates a stopped private synthetic journal and emits count/head/
   checkpoint status only. An unanchored hash chain is not an authenticity
   claim and cannot rule out valid suffix truncation or complete rewrite;
   a separately trusted count/head checks the supplied checkpoint.
3. **Conservative effects.** Compose a fourth optional journal with the
   same `SocialBackend`. Hide suppresses direct/feed views; labels are
   neutral reported grounds, not verification; remove-from-listing affects
   feed/search listings but not independent direct reads; restrict-posting
   gates social publish/edit, not trade, access, payment, messaging or
   account recovery. Existing independent legacy moderation actions still
   apply. Search rechecks listing visibility before ranking stale rows.
   No automatic content classification or unsupported Q04 rule; owners'
   histories and consent remain scoped. Every token/launch requested action
   records `escalated: policy-pending (Q04)`, with no market or launch
   mutation. Existing message-specific report/review and appeals paths
   remain separate; no new private message inspection or general staff
   export. No code in protected financial paths.
4. **SLA.** Explicit positive host-provided seconds by severity
   (TODO(Q06)), persisted report deadlines and injected monotonic local
   clock. Overdue cases are a status, with idempotent recorded escalation;
   never a page, external notice, release or moderation decision. Config
   changes do not rewrite existing deadlines.
5. **API.** Seven private routes under `/v1/moderation`, exact existing
   read scope plus current host-bound identity, separate write grants,
   admin/moderator queue scopes and independent appeal authority. Strict
   DTOs, existing rate windows and process ceiling, stable-principal retry
   event identity, scoped pagination, second binding check after body read,
   redacted errors and private no-store/no-referrer responses. Staff and
   affected views omit reporter identity and raw evidence references.
   OpenAPI and standalone read client regenerated; optional social response
   labels use a closed ground/status pair. Documented schema digest and
   required closed-client regeneration in [API changelog](../api-changelog.md).
   New offline domain, replay/composition, search, CLI, API contract and
   HTTP tests preserve existing assertions and extend route inventories.

See [backend contract](../moderation-workspace.md), [community](../community.md),
[social](../social.md), [routes](../routes.md) and [OpenAPI](../openapi.json).

## Files changed

- `packages/community/src/moderation-workspace.ts`, exports, social
  composition/types/projections and two synthetic test files.
- `packages/search/src/sources.ts` listing visibility recheck, synthetic
  regression; `packages/api/src/{routes,wire,wire-social,wire-moderation,index}.ts`.
- `packages/server/src/routes/moderation/http.ts`, server/index hookup,
  HTTP tests; API and system route contract fixtures/tests.
- Isolated read CLI `packages/cli/src/{entry,read-cmd}.ts`, CLI tests,
  internal workspace dependency/TS reference and lockfile; command schema
  and inventory, CLI harness/command documentation generator.
- API-client generated types and validator regression; surface inventory
  and route/OpenAPI generators. Backend and API changelog documentation;
  regenerated command/route/OpenAPI, graph/package/count/claims/frontier
  and handoff inventories, README/project/map counts.

## Audit disposition and STOP notes

No original audit ID assigned, fixed or changed by this feature prompt.
All 187 original finding dispositions and references remain as at
`d7cd6c0`, including existing F16 deferrals and AUD-016/F17 KEEP
(`571d010`); no new F16 action. No previous test deleted, skipped,
or weakened. Existing exhaustive route inventories and scope/budget
tests include the newly registered paths; old scope assertions are
retained for old routes. No protected path or region changed.

No STOP condition for the requested synthetic workflow. No policy
decision beyond the existing conservative ContentPolicy and closed
manual moderation grounds was made. Explicit policy-pending escalation
is the requested disposition for token/launch actions, not a takedown.
Q04 conduct/link/identity/abuse policy, Q05 real-data processing,
confidentiality, retention and erasure, Q06 reviewers/owners and actual
SLA, Q08 durable single-writer/recovery and F13 independent review remain
open; no inference of approved rules or production release.
[F14 fail-closed boundaries](../../packages/community/src/moderation-workspace.ts)
and [named TODO tests](../../packages/community/test/moderation-workspace.synthetic.test.ts)
are registered in the [frontier registry](../frontier-todos.md).
The existing message-specific privacy/retention contract is unchanged.
No UI, money maths, real keys, signing, network test calls, external
runtime dependency, or transaction creation. Local passing tests are
state 2 of 4, not independent review or production readiness.

## Verification

Baseline from [prompt 65](wave3-65-wallet-tracking-read.md).

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 3,330 / 3,219 / 111 / 0 | 3,363 / 3,250 / 113 / 0 |
| System (included in workspace) | 63 / 63 / 0 / 0 | 65 / 65 / 0 / 0 |
| Offline E2E | 19/19 | 19/19 |
| Aggregate gates | 49/49 | 49/49 |

Focused domain/composition, CLI, search and API-client checks passed.
Exact runner command (fetch omitted per runner override):

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

**Final full verification: exit 0.** The exact command passed install,
build, typecheck, all 3,363 workspace registrations (3,250 passed, 113
TODO, zero failures/skips/cancellations), all 65 system tests and all
19 offline E2E steps. All 49 aggregate gates passed, including
protected-regions (89 regions, 12 whole-path protections), frontier
boundary/registry, audit regressions, secret scan, OpenAPI compatibility,
route and CLI contracts. The generated registry has 246 markers, the
route inventory has 131 routes, and the CLI inventory has 34 commands.
Focused new-domain tests: 14 registrations (12 pass, 2 TODO), composed
reopen/privacy tests 4/4, focused API/HTTP 7/7, focused system contracts
20/20, and all CLI tests 243 registered / 238 pass / 5 existing TODO /
0 fail; CLI harness 81/81. The additional search and client focused check
registered 18 tests, 14 pass and 4 existing TODO. No subsequent source
or test changes are required. The runner independently re-verifies,
commits and pushes.
