# Wave 3 — 68: Support extensions

Date: 2026-12-05 (Stockholm). Starting HEAD `60a7419` on
`build/wave3-2026-12`, clean at entry. The runner owns the single commit
and push (`Prompt: wave3-68`); no Git writes. Parallel implementation
assignments were within this prompt's scope.

## Steps completed

1. **Routing.** Added a distinct routing taxonomy (wallet, fees, claims,
   account, abuse) alongside the compatible legacy journal categories.
   A trusted local admin selects the category and language explicitly.
   Exact normalized language rules precede category defaults; missing
   rules produce unavailable assignment. Validated immutable synthetic
   config, bounded queues/history, compare-and-set revisions, prior
   assignment and actor/time in reassignment events, pure replay,
   detached snapshots and deterministic queue membership. No automatic
   language classification, staffing, dispatch or notifications.
2. **SLA.** Pure elapsed-time per-category reports use the configured
   opening lookback window and separate positive first-response and
   resolution targets (TODO(Q06)). One injected UTC evaluation time;
   inclusive opening cohort; first explicit support-agent response
   and latest resolution only for currently resolved cases. Reopened
   cases have no completed resolution duration. Deadline met/pending
   and late/breached counts distinguish observations from missing
   durations; integer means over observed durations only (null when
   absent). Unrouted cases have unavailable targets in their own group.
   Config values are synthetic examples, not accepted service policy,
   payment scheduling, staffing or escalation.
3. **Attachments.** Bounded plain text/JSON (UTF-8) and canonical
   base64 PNG/JPEG/PDF descriptors, generated SHA-256, exact byte size
   and declared type; binary signature checks only. The existing secret
   detector runs before hashing text, plus the recursive plain-data
   screen for parsed JSON; malformed JSON, duplicate members and
   non-plain payloads fail closed. No bytes, filename, URL, original
   text or rejection details are retained or returned. Rejections and
   stale/duplicate metadata leave the case-local version unchanged.
   Detector misses and binary safety are not established. Sidecars are
   local, bounded, independently versioned and opening-identity-bound;
   case ID reuse is refused rather than exposing prior metadata.
4. **Export and retention.** Explicit JSON allowlist for the opening
   requester or separately granted host admin: case identity, legacy
   category, status, impact, timestamps, entry type/role/time, metadata
   and retention report. Omit summaries, notes, actor/subject ids,
   reference ids, receipts, financial observations, instruction
   snapshots, amounts and notification targets for both audiences.
   Retention is a nullable configured review interval from the last
   case entry (TODO(Q05)); null is unavailable, a due review does not
   authorize deletion. Actual deletion always throws F14/Q05. No
   real-data export, deletion, legal hold or production retention
   approval is inferred.
5. **Financial boundary.** A supplied matched observation is no longer
   enough to resolve a money-related case. The prior unknown-impact
   and linked-reconciliation gates remain. Prior money classification
   or imported payment/compensation records are sticky and cannot be
   cleared by reclassification. Export disposition is
   `unresolved: frontier-pending (F10/F15)`. A previously resolved
   money-related journal fails closed with bytes intact; no migration
   or rewrite was attempted. Existing `approvePayment` and
   `executePayment` still unconditionally throw F15/Q06, with their
   existing independent denial and three role-separation TODO tests.
   No payment or compensation is prepared, computed, approved,
   scheduled or executed.
6. **Routes and contract.** Six default-off synthetic endpoints under
   `/v1/support`: requester/admin case export, requester attachment
   intake, admin assignment, queues and SLA. Exact ordinary read
   scope plus a trusted current host binding; admin and write grants
   are independent. Bounded strict JSON, no query fields, explicit
   sidecar revisions, reverify credential/grant after reading body,
   generic errors, private/no-store and no-referrer. No raw journal
   append or payment effect port. The standalone read client exposes
   four new GET routes (no mutation methods). Seven synthetic response
   fixtures, domain tests, all-route OpenAPI and scope/rate matrices,
   in-process transport tests. See [support contract](../support.md),
   [routes](../routes.md), [OpenAPI](../openapi.json).

## Files changed

- `config/support.synthetic.json`; `packages/support/src/{case,index,routing,sla-report,attachments,export,workspace}.ts`.
- `packages/support/test/{routing,sla-report,attachments,export,workspace}.synthetic.test.ts`,
  tightened existing `case.test.ts` and `audit.test.ts`.
- `packages/api/src/{index,routes,wire,wire-support}.ts`,
  `packages/api/test/support-docs.synthetic.test.ts`,
  generated standalone client, `packages/api-client/test/support-fixtures.synthetic.test.ts`
  and the existing response-contract sample generator.
- `packages/server/src/{index,server}.ts`,
  `packages/server/src/routes/support/http.ts`,
  `packages/integration/test/{openapi-contract,scope-rate-contract}.synthetic.test.ts`,
  scoped synthetic support fixture.
- `scripts/{openapi,routes-doc}.mjs`; generated route inventory,
  OpenAPI, seven `docs/fixtures/support/*.synthetic.json` responses,
  surfaces inventory, API changelog and support contract; regenerated
  package/architecture/claims/frontier and checked count docs,
  this handoff and generated handoff index.

## Audit disposition and STOP notes

No audit ID was assigned, closed, reopened or deferred by this feature
prompt. As in [prompt 50](wave3-50-harden-community-support.md), support
does not have a directly associated finding or protected region. All
187 existing dispositions, including F16 deferrals and AUD-016/F17 KEEP
(`571d010`), remain unchanged from `60a7419`. Runner commit reference:
`Prompt: wave3-68`. No protected path or region changed.

No prior test removed, skipped or weakened. Changed expectations:
`case.test.ts` now requires denial even with a matched financial
observation (stronger frontier safety); its reopening/receipt history
test uses a non-money-related case so that the original valid-resolution
and immutable history assertions remain covered. The file parity test
in `audit.test.ts` now asserts a denied payment-snapshot closure and
unchanged bytes before appending a non-payment note; the previous prefix,
bigint, replay and corrupted history checks remain, plus a previously
legal matched-money history is refused without rewriting bytes.
Existing all-route inventory and scope/rate tests were extended for
the six new routes; all existing route expectations remain unchanged.

No STOP condition for the requested nonfinancial extension. Q02 identity,
Q05 real-data handling and retention/deletion, Q06 staffing/owners/reserves
and service windows, Q08 durable sidecars and historical journal migration,
and actual F10/F15 settlement/payment approval remain open. See
[F10/F15 resolution guard](../../packages/support/src/case.ts),
[F15 approval and execution stubs](../../packages/support/src/payments.ts),
[F14 deletion stub](../../packages/support/src/export.ts) and
the [frontier registry](../frontier-todos.md) for associated TODO tests.
No UI, real keys, secrets, money maths, transactions, signing, network
calls in tests or new runtime dependencies. Code written, tests passing,
independent review and production readiness are distinct; this prompt
reaches only the first two.

## Verification

Baseline from [prompt 67](wave3-67-creator-project-content.md).

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 3,408 / 3,291 / 117 / 0 | 3,452 / 3,330 / 122 / 0 |
| System (included in workspace) | 67 / 67 / 0 / 0 | 69 / 69 / 0 / 0 |
| Offline E2E | 19/19 | 19/19 |
| Aggregate gates | 49/49 | 49/49 |

Focused support suite: 98 registered, 90 pass, 8 TODO, zero fail.
Routing 11/11; attachment/export 16 registered, 13 pass, 3 TODO;
SLA report 5 registered, 3 pass, 2 TODO; composed workspace 6/6.
API/client support tests 4/4; focused system OpenAPI/scope-rate tests
24/24. Intermediate TypeScript errors from concurrent in-progress
edits were resolved, and subsequent scoped builds/tests passed.
Protection and frontier-boundary gates passed independently. Initial full
verification found the existing API-client schema example generator had no
valid UTC/language samples for the stricter new support schemas. Extended
its fixture generation without changing any assertion, then all 35
API-client registrations passed (32 pass, 3 existing TODO, zero fail).

Exact runner command (fetch omitted per runner override):

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

**Final full verification: exit 0.** Install, build and typecheck
passed. Workspace runtime: 3,452 registrations, 3,330 passing, 122 TODO,
zero failures, skips or cancellations. System: 69/69 passing. Offline
E2E: 19/19 steps. All 49 aggregate gates passed, including secret scan,
protected regions (89 regions, 12 whole-path protections),
frontier-boundary and registry, audit regression map and OpenAPI
compatibility. The generated registry contains 262 frontier markers
and the route inventory contains 144 routes. The runner independently
verifies, commits and pushes.
