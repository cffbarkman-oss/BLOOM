# Wave 3 — 71: Paper order records, history, reset and exports

Date: 2026-12-05 (Stockholm). Starting HEAD `15b2747` on
`build/wave3-2026-12`, clean at entry. The runner owns the single commit
and push (`Prompt: wave3-71`); no Git writes attempted.

## Steps completed

1. Market and limit **intent records** with paper mode, reference-naive
   simulator disclosure, explicit state transitions, cancellation and
   account-bound cursor history. History is newest-created first, with append
   order for tied times; cursor continuation is stable across new appends and
   status changes but not a frozen or durable snapshot.
2. Trusted local market simulation calls the unchanged ReferenceSimulator;
   only its existing result may enter the private ledger. Limit matching,
   calibration, repricing, fees, slippage and partial fills are not implemented.
3. Reset retires the previous local account, closes open order records and
   preserves a detached archive of its balances, receipts, orders, fills
   and statuses. A fresh account receives the configured fictional allocation.
   JSON and CSV exports preserve exact base-unit decimals. CSV uses typed
   JSON Pointer rows and safe JSON string literals for text; exports omit
   private creator binding fields, including nested founding receipts.
4. Performance uses existing reporting-only WAC, FIFO round trips and XIRR
   with recorded fill history and supplied valuations, no new model.
5. Public competition and leaderboard policy remains unavailable. No rankings,
   qualification, rewards, event or competition system is introduced.
6. Ten additive, opt-in synthetic HTTP routes and exact OpenAPI contracts
   for account creation/read, order intent/history/cancel, reset/archive,
   export, reporting and unavailable rules. They require exact read scope
   and current owner binding; mutations require a distinct write grant,
   a retry key and a closed request body. Reset additionally requires explicit
   confirmation. Account/quote authority is never inferred from the request.
   The existing R2 account/trade projections remain read-only and the F15
   quote/review/simulate fields stay fail-closed. The generated standalone
   client supports the new reads, not mutation forwarding. Offline contract
   tests exercise both legacy and new route inventories.

## Audit and frontier dispositions

No audit ID was assigned for closure and no audit status is changed.
The historical [paper harden pass](wave3-52-harden-paper-harness.md) and
[reporting pass](wave2-37-paper-analytics-reporting.md) document analogous
already-fixed findings and their original commits. For context only:

| Audit ID | Prior disposition, unchanged | Reason / historical commit |
| --- | --- | --- |
| AUD-012 | Fixed | FIFO unchanged (`01df892`). |
| AUD-063 | Fixed; residual addressed | Existing replay fix (`0f4b216`, `d008e1b`). |
| AUD-081 | Fixed | Detached snapshots (`8536837`). |
| AUD-156 | Fixed | Detached nested records (`de8cb41`). |
| AUD-021 | Partial | Live denomination/provenance residual F16; outside paper scope (`4b7deaf`). |
| AUD-033 | Partial | Protected quote adapter F16 residual (`4b7deaf`). |
| AUD-053 | Partial | Legacy denomination-aware FIFO residual F16 (`4b7deaf`). |
| AUD-054 | Partial | Legacy wallet grouping residual F16 (`4b7deaf`). |

See [prompt 47](wave3-47-remaining-lows.md) for the prior F16 disposition.
No live adapter or protected region changed. The [audit inventory](../audit/findings.json)
and [status](../audit/WAVE2-STATUS.md) remain unchanged.

F15 reference calibration, trusted paper quote review/binding and limit
matching are unavailable; F14-18 public competition policy is unresolved
(Q12 is not approval). See [frontier TODO registry](../frontier-todos.md).
Q08 durable storage, account binding, and multi-process recovery remain
unqualified. The existing historical ledger/fill/receipt types preserve
their mode plus `disclosure.model`. New lifecycle DTOs, nested fills,
transitions, and envelopes additionally record `simulator: "reference-naive"`.
Neither ledger nor simulator implementation changed. See the [limit refusal](../../packages/paper/src/records.ts),
[unavailable competition port](../../packages/paper/src/record-reporting.ts)
and [existing quote-review stubs](../../packages/api/src/views/r2/paper.ts)
with TODO tests for those boundaries. No production or provider enablement is claimed.

## Files changed

- `packages/paper/src/{records,record-reporting,index}.ts` and synthetic tests.
- `packages/api/src` route and additive wire contract, `packages/server/src`
  synthetic-only HTTP adapter (`routes/paper/http.ts`), exports and dispatch;
  `packages/api/test/paper-records.synthetic.test.ts` and
  `packages/server/test/paper-records-http.synthetic.test.ts`.
- `packages/integration/test/{openapi-contract,scope-rate-contract}.synthetic.test.ts`
  and `fixtures/paper-records-contract.synthetic.ts`; two local development
  edges (server and integration to paper), TypeScript references, lockfile;
  generated standalone client (`packages/api-client/src/generated.ts`); its
  exhaustive response-contract fixture now generates valid namespaced IDs.
- `scripts/{openapi,routes-doc}.mjs`, `docs/{openapi.json,surfaces.json,routes.md,paper.md}`;
  generated counts, claims, graph, package/frontier/handoff indexes and
  this handoff. No existing test is removed, skipped or weakened. Existing
  exhaustive route-policy tests now cover the additional routes.

## STOP notes

No STOP condition for record-only synthetic work. No new model is needed;
the unresolved model and policy boundaries remain unavailable.

## Verification

Baseline from [prompt 70](wave3-70-candles-market-data.md).

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 3,509 / 3,385 / 124 / 0 | 3,537 / 3,409 / 128 / 0 |
| System (included in workspace) | 72 / 72 / 0 / 0 | 74 / 74 / 0 / 0 |
| Offline E2E | 19/19 | 19/19 |
| Aggregate gates | 49/49 | 49/49 |

Exact runner command (fetch omitted per override):

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

Targeted domain tests: 17 registered / 15 pass / 2 TODO / 0 fail.
Focused API/server additions: 9 / 7 / 2 / 0. The two new system tests
exercise the synthetic HTTP lifecycle, generated read client, exact
scopes and grants. Existing exhaustive route inventory and budget tests
now include all ten new routes. The direct source count and runtime
registered count differ as before.

**Final full verification: exit 0.** Install, build and typecheck passed.
All 24 new passing tests and four new TODOs are registered. No failures,
skips or cancellations. System tests: 74/74. Offline E2E: 19/19.
Aggregate: all 49 gates passed, including protected regions (89), the
frontier registry (271 markers) and OpenAPI compatibility (164 routes).
The OpenAPI comparison to HEAD preserves every existing path and schema.

A new test title and handoff prose were rephrased after
mnemonic-shape false positives; assertions and scanner were unchanged.
The exhaustive client contract fixture initially lacked the new namespace
examples; adding them restored both existing assertions.
Code written, tests passing, independent review and production readiness
are distinct states.
