# Wave 4 — 119: Read-only indicative portfolio view

Date: 2026-12-06 (Stockholm). Starting HEAD `1ec88af` (S118), clean at
entry. Consulted the handoff, frontier and open-audit registers; prompt 65
tracking, prompt 37 reporting, S118 observed data/alerts and the owner vision.
Runner owns the single commit and push. No Git writes, app/program/frontier
implementation, protected region, network acquisition, keys, signing, funds,
transactions, authoritative accounting or new external runtime dependencies.

Disposition: pass-with-limitations — synthetic holdings, indicative valuations, candle-close history, privacy export and read API implemented; source qualification, approved processing and durability remain open.

## Steps and failing-first evidence

| Step | Implementation | Test file and evidence |
| --- | --- | --- |
| 1. Observed holdings by mint | `packages/wallet-tracking/src/portfolio.ts`: host-fed chain-scoped balance anchors and complete contiguous net-transfer windows, bounded inputs, exact bigint quantities. No inference from actor names; partial transfer/gap/missing anchor, conflicting evidence or unknown precision is never treated as a full wallet or a safe zero. | `packages/wallet-tracking/test/portfolio.synthetic.test.ts`: “portfolio: unknown mint precision and absent price remain visible and excluded”; “portfolio: contiguous transfers extend a balance but missing intervals do not”; “portfolio: evidence rejects wrong chain, denomination, conflicts and overcapacity”. Failing-first compilation reported missing portfolio module/exports. |
| 2. Indicative valuation | Per-mint observed exact ratio and explicit token/quote precision in one configured denomination; time/source and stale flag; subtotal includes only fresh priced known quantities, with excluded count. Values are truncated per position in quote base units for display only. No qualifying holdings yields unknown subtotal. | Same core test: “portfolio: bigint valuation scales the base precision in quote units”; “portfolio: stale marks keep provenance but no stale contribution”; “portfolio: observed zero is distinct from an unknown value”. Failing-first: missing core exports. |
| 3. History and privacy | `portfolio.ts` stores immutable, bounded, generation-scoped snapshots only for accepted candle closes; `portfolio-candles.ts` reads S70's finalized observed source with explicit watermark, exact raw ratio, denomination and precision; unknown gaps do not carry a prior price. `portfolio-privacy.ts` registers the actual store port for the S74 export/delete model; `store.ts` retirement hook removes retired generation snapshots; tombstone before purge, replay fenced. | Core “portfolio: candle snapshots are immutable, exact-close and generation scoped”. `packages/integration/test/portfolio-candles.synthetic.test.ts`: “portfolio candle adapter binds finalized exact ratio and explicit unknowns”; “accepted market closes drive immutable indicative history, including gaps” (uses actual MarketService and PortfolioStore). Initial compilation failed TS2307/TS2305 because source module/public exports were absent. `packages/wallet-tracking/test/portfolio-privacy.synthetic.test.ts`: “portfolio export flattens owned indicative snapshots; foreign generations stay private”; “S74 export and deletion jobs target the actual portfolio history”; “unknown retention facts block purge; profile changes revoke adapter access”; “retiring a tracking generation releases snapshot capacity immediately”; “synthetic retirement listener is bounded, deduplicated and fails closed”. Initial privacy compilation failed TS2307/TS2305, absent core and export. |
| 4. Read API and OpenAPI | `GET /v1/wallet-tracking/:trackingId/portfolio` and `/portfolio/history`: inject the exact shared tracking store and portfolio backend; bound read scope and host principal, current generation only, body/query/selector restrictions, 120/min route budget, no-store/no-referrer. Every successful data response, snapshot, holding and observed-price record carries `indicative: true` and `synthetic: true`. Standard typed errors (no portfolio data) remain unchanged. Generated standalone client and OpenAPI. | `packages/server/test/wallet-tracking-http.synthetic.test.ts`: “portfolio routes refuse an unconfigured indicative read model” (failing-first ran against old routing: 404 rather than expected 401); “private portfolio and history are indicative, scoped and generation-bound”; “portfolio reads remain denied under explicit non-test profiles”. `packages/api-client/test/wallet-tracking.synthetic.test.ts`: “portfolio reads preserve indicative labels and exact amounts”; “portfolio client rejects unlabeled or malformed reporting amounts”. Exhaustive `packages/integration/test/{openapi-contract,scope-rate-contract}.synthetic.test.ts` include both new routes and current principal/scope/refusal and rate matrix. |
| 5. Edge cases and isolation | Exact decimal strings for amounts, ratio numerators/denominators and display values. Bounds, no float conversions, no denomination substitution, scope and synthetic privacy gate on every domain operation. | Step 1/2 tests include stale boundary, missing/unknown mark, unknown precision, huge bigint beyond safe integers, explicit observed zero vs unknown, chain/quote mismatch and replay. “portfolio: non-test profiles refuse synthetic history and valuation” plus HTTP/adapter tests; F14 TODO remains registered. |

## Files and existing assertions

- New `packages/wallet-tracking/src/{portfolio,portfolio-candles,portfolio-privacy}.ts`
  and portfolio/portfolio-privacy synthetic tests; package exports, tracking
  retirement hook, internal compliance reference and package lock.
- `packages/compliance/src/privacy-inventory.ts` adds the separate
  `wallet-portfolio` group. `packages/support/test/fixtures/retention-policy.synthetic.json`
  adds its explicit Q05 decision-needed row, not a production retention term.
  Reviewed privacy map separately enumerates public source observations,
  private generation snapshots and the subject replay fence.
- API wire/routes/limits/exports; server tracking handler/tests;
  standalone API client tests and generated client; integration fixture,
  candle integration and expanded OpenAPI/scope matrices; compliance hook
  route inventory and surface registry.
- `docs/wallet-tracking.md`, package README, API changelog, privacy map and
  generated indexes, counts, route/OpenAPI, graph/licence, attack surface,
  compliance/TODO, claim and handoff registers.

Existing fixed budget assertions retained all prior entries and now include
the two GET routes at 120 requests/60 seconds. Exhaustive GET/read scope
fixtures and expected route sets previously covered four tracking operations;
now also cover both portfolio reads, with the same authorization/response
validation and limit checks. No existing test removed, skipped or weakened.
Retention fixture coverage increases from 42 to 43 groups with an explicit
Q05 deferral for the additional adapter. Existing wallet tracking routes,
money gates and error contracts retain their prior semantics.

## Limitations and audit disposition

decision-needed: Q05 Which approved data processing, export, deletion, disclosure and retention terms apply to private wallet associations and portfolio history? Require an approved scoped policy, qualified all-instance adapters, evidence of source access and retention/hold policy, and independent G10 review. The synthetic privacy port is not a legal deletion claim.

decision-needed: Q08 Which durable store and recovery contract applies to observed facts, tracking generation and history/tombstone replay fences? Require reviewed transactional persistence, concurrent writers, monotonic snapshot/restore fencing and independent recovery evidence. Current bounded state is process-local.

decision-needed: Q09 Which observed balance, transfer, mint precision and price sources, freshness windows and candle-close watermark/revision policies are qualified? Require independently verified source coverage and chronology, correct denomination/precision, transfer interval completeness and provenance of exact closed candles. Host-fed synthetic observations and the S70 adapter cannot establish chain coverage or price authority.

decision-needed: Q14 Which real-purpose portfolio/tracked-wallet scope, consent and feature admission is approved? Require owner-approved scope and Q05 processing authority with independent review. No copy trading, automation, financial execution or non-test portfolio activation.

The existing projection has no aggregate wallet balance or complete transfer
interval contract. Transaction-local token balances cannot supply this proof;
no general wallet source is synthesized from those records. The synthetic host
port is exercised with explicit completeness facts; actual acquisition and
qualification remain pending Q09/Q05/Q14.

No original audit ID assigned or closed. F14/Q05/Q14 and F16 residuals,
including AUD-021, AUD-033, AUD-053, AUD-054 and AUD-064, remain open;
this separate non-authoritative reporting view does not migrate legacy
wallet/PnL or reconciliation paths. No STOP condition encountered. Code
written and tests passing are not independent review or production-ready.

## Verification

Baseline from S118; Node v22.23.5. Focused core and privacy suites passed
14 registered / 13 pass / 1 TODO / 0 fail. Actual source adapter integration
passed 2/2. The focused API/client/server and exhaustive contract suite passed
64 registered / 63 pass / 1 existing TODO / 0 fail. A surface description
was punctuated after the shape-only scan flagged a twelve-word prose string;
no scanner policy or assertion changed.
No network or opt-in execution is necessary for the reporting layer.

Exact runner command (fetch omitted per read-only Git override):

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 4257 / 4117 / 140 / 0 | 4278 / 4137 / 141 / 0 |
| System (included in workspace) | 85 / 85 / 0 / 0 | 87 / 87 / 0 / 0 |
| Offline E2E | 19/19 | 19/19 |
| Aggregate gates | 73/73 | 73/73 |

First full attempt: locked install, build and typecheck succeeded; pretest
reported the package index stale after the final generated API contract.
Regenerated the index and counts with their scripts; no behavior or test
expectation was changed. Repeating the exact command.

Second full attempt: locked install/build/typecheck, all 4,278 workspace
registrations, 87 system tests and 19 E2E steps passed. Aggregate checks
reached OpenAPI compatibility and required a fresh cumulative digest
acknowledgement against HEAD^ for S118's already-reviewed inbox enum/link
extension. Added the exact pair and preserved the prior migration guidance;
S119 only adds portfolio GETs and does not modify the inbox schema or gate.

**Final full verification: exit 0.** The third exact runner command passed
locked install, build and typecheck, 4,278 runtime registrations (4,137
pass, 141 TODO, zero failures, skips or cancellations), all 87 system tests,
19 offline E2E steps and all 73 aggregate gates. The net addition is 21
registrations: 20 passing tests and one F14 TODO. The gates include the
privacy map (43 store groups), protected-region and scope checks, secret
scan, audit-regression and OpenAPI compatibility (182 routes).
No opt-in run required. Runner owns the single commit/push.

Runner recheck: the secret scan flagged redundant handoff prose (line 113).
Fix attempt removed that sentence only; scanner rules, tests and code remain
unchanged. Regenerated both registers and repeated the exact verification.
