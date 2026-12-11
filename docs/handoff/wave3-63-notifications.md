# Wave 3 — 63: Notifications backend

Date: 2026-12-05 (Stockholm). Branch `build/wave3-2026-12`, starting
commit `000c6c3` (prompt 62); clean tracked worktree at entry. Single
runner-owned commit and push, `Prompt: wave3-63`. No Git writes.

## Steps completed

1. Added `@bark/notify` rather than expanding the existing trade-alert
   engine. Its closed notification categories, rules, per-user/channel
   preference matrix, `InboxItem` and `OutboxMessage` are independent of
   market-rule evaluation and amount-bearing legacy delivery messages.
   Reused the existing webhook HTTPS syntax/origin-redaction helper by
   extracting it to `@bark/alerts`; legacy preview behavior is unchanged.
2. Source adapters normalize only trusted synthetic observations and bind
   host-authorized recipients: explicit finalized projection launch/stage
   records, accepted lifecycle records, claim journal/receipt observations,
   support responses/status, visible social activity and affected-principal
   moderation outcomes. No wallet tracking or new financial calculation.
   Single-process engine records event/user replay identity even when opted
   out or deduped, rejects conflicting identities, and applies a configured
   per-user/category/subject/channel dedupe window. Explicit per-map
   capacity fails closed on insertion overflow, rather than silently
   evicting replay identities. Configured retention uses original source
   time; expired original observations cannot reinsert. No durability or
   crash/restart claim (Q08).
3. Added `GET /notifications/inbox` (bounded paging, read scope) and
   bodyless `POST /notifications/inbox/:notificationId/ack` (read plus
   explicit host social-write grant), with exact credential/principal
   binding, privacy headers, sanitized errors, route budgets and repeatable
   owned-item acknowledgement. Default unconfigured denial; no caller
   selected user, outbox endpoint, runner, credentials or SDK. External
   email, push and webhook are interfaces and disabled intent rows only.
   Webhook preview is syntax/redaction, not qualified live egress validation.
4. Closed neutral status copy and logical view links. Claims say exactly
   "Claims status changed." with a claims view reference, never a payable
   amount, eligibility or settlement promise. Host must separately resolve
   authenticated view context. No source amounts or free-form user/support
   content flow into titles or bodies.
5. Tests cover the complete opt-in matrix, immutable results, DST gap/fold
   behavior and daily digest scheduling, dedupe and replay, configuration
   retention, capacity, recipient/source scope, private ACK, no-store and
   closed client contracts. Daily digest schedules individual message
   visibility/intents, not aggregation or dispatch. Seven-day retention,
   five-minute dedupe and 10,000-entry capacity are synthetic example
   values, not accepted Q05 policy. Added source/route/API documentation
   and regenerated checked inventories.

See [notification backend guide](../notifications.md).

## Files changed

- New `packages/notify/{package.json,tsconfig.json,src/{types,preferences,engine,sources,delivery,index}.ts,test/{core,delivery,sources}.synthetic.test.ts}`;
  root `package.json`, `package-lock.json`, `tsconfig.json` include the workspace.
- Shared preview helper in `packages/alerts/src/network-channels.ts` and
  its existing consumer `packages/cli/src/commands/alerts.ts`.
- API route policy, `wire-notify.ts`, wire composition and public exports;
  server options, dispatch and exports, `src/routes/notify/http.ts`,
  `test/notify-http.synthetic.test.ts`, and internal workspace references.
- Integration test fixture `notifications-contract.synthetic.ts`, extended
  OpenAPI/every-route/rate/scope contracts and integration workspace references;
  `packages/api-client/test/notifications.synthetic.test.ts`, extended
  response-contract example generator, and generated client.
- `config/notifications.synthetic.json`, `docs/notifications.md`,
  `docs/api-changelog.md`, surface registry, `scripts/{openapi,routes-doc}.mjs`
  and generated OpenAPI, route reference, licence/workspace graph,
  package/count/frontier/handoff inventories, generated claims test counts,
  README and project/map counts.

## Audit disposition and STOP notes

No audit ID assigned or remediated; all existing statuses, including F16/F17,
remain unchanged from `000c6c3`. The shared preview helper preserves the
already-fixed AUD-096 behavior (prompt 45, `706cff5`); no audit disposition
change. No STOP condition for the requested synthetic backend; all external
channels remain transport-free. No third-party SDK, credential, new external
runtime dependency, protected path/region or money-path calculation. No
existing test expectation removed or weakened. Collaborators worked on
explicitly assigned disjoint files; no pre-existing tracked changes.

Q05 real-purpose notification copy, identity, audience, delivery consent,
revocation and retention/deletion policy remain open under F14. Q14 wallet
tracking is excluded. Fail-closed boundaries and TODO tests are in
[the engine and core tests](../../packages/notify/test/core.synthetic.test.ts),
[source adapter tests](../../packages/notify/test/sources.synthetic.test.ts),
[delivery tests](../../packages/notify/test/delivery.synthetic.test.ts) and
[HTTP tests](../../packages/server/test/notify-http.synthetic.test.ts).
See [frontier registry](../frontier-todos.md). No audit ID newly closed or
newly deferred. Code written, tests passing, independent review and
production readiness remain separate states; no release approval.

## Verification

Baseline from [prompt 62](wave3-62-r2-read-models.md). Added 50
registered workspace tests (44 ordinary, six explicit TODOs); notify focused
suite passed 39 registered / 34 pass / 5 TODO / 0 fail. Stale ignored notify
build artifacts were cleared before compiling new tracked sources.

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 3,200 / 3,102 / 98 / 0 | 3,250 / 3,146 / 104 / 0 |
| System (included in workspace) | 58 / 58 / 0 / 0 | 60 / 60 / 0 / 0 |
| Offline E2E | 19/19 | 19/19 |
| Aggregate gates | 49/49 | 49/49 |

Exact runner command (fetch omitted per runner override):

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

Focused notification/server/client/system contract tests passed. Natural-language
prose and new test titles triggered mnemonic-shape false positives during
preflight; shortened the prose/titles only, leaving test bodies, scanner and
allowlist unchanged. The first full run identified missing synthetic samples
for the new digest ID and internal view-path wire constraints. Extended the
existing exhaustive response-contract example generator to produce matching
nonempty inbox rows; the assertions and all existing expectations are intact.

**Final full verification: exit 0.** Node v22.23.5 / npm 10.9.9.
`npm ci`, build and typecheck passed. All 3,250 registered workspace tests
(3,146 pass, 104 TODO, zero failures, skips or cancellations), all 60 system
tests, 19 offline E2E steps and all 49 aggregate gates passed, including
protected-regions, frontier-boundary, audit-regression, secret-scan,
generated documentation and OpenAPI compatibility. The frontier registry
contains 229 markers. The runner independently re-verifies, commits and
pushes; no Git write was attempted.
