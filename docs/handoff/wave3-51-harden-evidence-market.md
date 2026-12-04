# Wave 3 — 51: Harden evidence and market

Date: 2026-12-04

Starting HEAD `77400ac`, branch `build/wave3-2026-12`, clean at entry.
Runner owns the single commit and push (`Prompt: wave3-51`). No Git writes.
This pass is limited to local evidence/market read models, validation and
durability. Code written and tests passing are separate from independent
review and production readiness; neither of the latter two is claimed.

## 1. Inventory and baseline

Read the [handoff index](INDEX.md), [wave1-10](10-intelligence-evidence-layer.md),
[wave1-11](11-token-marketplace.md), [harden-05](05-projection-and-discovery.md#harden-notes-codex-2026-12-04),
[wave2-14](wave2-14-integrate-wave1-and-audit.md) (harden-loop waiver) and
[wave2-23](wave2-23-harden-gap-sweep.md), plus the subsequent
[private synthetic intelligence](wave2-27-intelligence-developer-history-holders.md)
and [marketplace read paths](wave2-29-marketplace-read-paths.md).
Reviewed the audit catalog/status and post40 protected-region manifest.
Neither package has a directly cited audit location or protected-region
entry. Previous store and parser tests are retained.

Runtime export inventory, including internal validation helpers; remaining
exports are typed data contracts, ports and re-exports:

| Module | Runtime surface |
| --- | --- |
| Evidence `evidence` | `UNKNOWN_COVERAGE`, `UNKNOWN_PROVENANCE`, `neutralText`, `copyNeutral`, `coverage`, `isComplete`, `evidence`, `mapInput`. |
| Evidence `bundle`, `render` | `researchGrade`, `createEvidenceBundle`, `serializeBundle`, `renderPlain`. |
| Evidence `freshness` | `DEFAULT_FRESHNESS_POLICY`, `parseFreshnessPolicy`, `loadFreshnessPolicy`, `freshness`, `withFreshness`. |
| Evidence `modelcard`, `intelligence` | `MODEL_CARDS`, `modelCardFor`, `parseModelCardHoldoutReport`, `readModelCardHoldoutReport`, `IntelReader`. |
| Evidence `developer-history`, `holders` | `DEFAULT_HISTORY_MAXIMUM`, `MAX_HISTORY_MAXIMUM`, `historyMaximum`, `observationTime`, `observationContext`, `projectionEvidence`, `developerHistory`, `EXCLUSION_CLASSES`, `holderDistribution`. |
| Evidence `adapters/market-intel` | `adaptTokenRisk`, `adaptHolderSnapshot`, `adaptFullHolders`, `adaptConcentration`, `adaptBundles`, `adaptFundingClusters`, `adaptTradeMetrics`, `adaptLookalikes`, `adaptSentiment`, `adaptBeliefSplit`, `adaptOrigin`. |
| Evidence `adapters/labels`, `adapters/tokenpage`, `adapters/developer` | `adaptLabel`, `adaptLabelResolution`, `adaptHistoricalLabel`, `adaptLabelProgress`, `adaptFlow`, `adaptPageConcentration`, `adaptPageRisks`, `adaptTokenPage`, `adaptBelieveMarket`, `adaptDeveloperHistory`, `adaptWalletAttribution`. |
| Evidence `astrasol`, `adapters/pending` | Type-only ports for AstraSol, wash/lens/grade observations; no executable provider or detector. No owned journal/store. |
| Market `admission`, `listing` | `referenceCopy`, `barkOnlyAdmission`, `DELIST_REASONS`, `ListingConflictError`, `ListingService`. |
| Market `search`, `watchlist` | `MARKET_SORTS`, `MarketSearchIndex`, `MarketSearchStore`, `PrivateWatchlistStore` (bound account view). |
| Market `data`, `discovery` | Internal `marketCopy`, `assertEvidence`; `discoveryRows`, `pipelineRows`, `marketAge`, `projectionAge`, `evidenceAge`. |
| Market `views`, `service`, `routes` | `fromProjection`, `holderView`, `evidenceView`, `MarketInputError`, `MarketService`, `RouteQuoteService`, `WatchlistStore` (legacy memory-only). |

Entry coverage measured under Node v22.23.5 with
`node --test --experimental-test-coverage packages/evidence/dist/test/*.test.js packages/market/dist/test/*.test.js`.
Combined baseline 92 registered / 91 pass / 1 TODO / 0 fail. The focused
final runs used the same flag for each package separately.

| Compiled source module | Before line / branch % | After line / branch % | Initially uncovered compiled lines / branch areas |
| --- | ---: | ---: | --- |
| Evidence evidence | 94.12 / 91.80 | 100 / 100 | 32, 50–51, 71–72: data and metadata validation |
| Evidence bundle | 100 / 96.15 | 100 / 100 | Grade and omission variants |
| Evidence render | 100 / 100 | 100 / 100 | No identified uncovered lines |
| Evidence developer-history | 13.43 / 100 | 100 / 100 | 5–9, 11–12, 14–18, 20–23, 25–66: projection conversion and prior outcomes |
| Evidence holders | 10.61 / 100 | 100 / 96.97 | 7–65: snapshot and coverage validation |
| Evidence freshness | 26.53 / 100 | 100 / 100 | 7–16, 18–19, 22–29, 33–48: parse/load, clock and nested observations |
| Evidence intelligence | 11 / 50 | 93 / 78 | 8–30, 34–99: scoped reads and composition |
| Evidence modelcard | 99.07 / 89.33 | 100 / 95.29 | 50–51: report parsing and metric domains |
| Evidence adapters/developer | 100 / 96.67 | 100 / 100 | History and attribution variants |
| Evidence adapters/market-intel | 100 / 96.36 | 100 / 100 | Coverage and missing variants |
| Evidence adapters/tokenpage | 100 / 96.97 | 100 / 97.06 | Section availability |
| Evidence adapters/labels, re-exports, type-only ports | 100 / 100 | 100 / 100 | No identified executable gaps |
| Market admission | 96 / 80 | 100 / 100 | 21: invalid origin; reference validation |
| Market data | 95.56 / 82.35 | 100 / 97.73 | 42–43: invalid missing state; shape/domain checks |
| Market discovery | 100 / 81.82 | 100 / 100 | Cursor, commitment, age and reference validation |
| Market listing | 97.50 / 76.47 | 100 / 95.71 | 47–49: inconsistent revision/action state |
| Market search | 100 / 84.35 | 100 / 94.12 | Evidence/ranking validation, canonical snapshots |
| Market routes | 100 / 96.34 | 100 / 98 | Quote and watchlist validators |
| Market service | 100 / 85.84 | 100 / 85.84 | Empty/missing read variants, partial index paths |
| Market views | 100 / 97.67 | 100 / 97.67 | Missing or malformed observation variants |
| Market watchlist | 98.48 / 96.20 | 100 / 98.85 | 44–45: replayed domain record validation |
| Market index | 100 / 100 | 100 / 100 | Re-export only |

Remaining coverage gaps include the intelligence pool-link composition and
selector/captured-input branches (compiled lines 21–25 and 90–91),
individual malformed nested variants, optional confidence and holder metadata,
and custom repository or index exceptional branches. Line/branch figures for
small and not-exercised modules are not comparable to exhaustive input-space
proof; in particular entry 100% branch on a mostly unexecuted module does
not mean its validators were tested.

## 2–4. Properties, adverse inputs and frontier checks

Added 82 runtime registrations, including 68 seeded `fast-check` properties
(200 runs each; failure output includes seed and shrink path). No new
dependencies; the existing dev-only fast-check is used.

- **Evidence core** (seeds 51001–51014 and 51020–51023): scoped coverage,
  complete versus missing counts, typed observations and source metadata,
  recursive plain data, detached snapshots, claim confidence, lexical wording,
  exact decimal serialization, bundle grade/model-card binding, explicit
  clocks including future/absent times, per-method freshness parsing/loading,
  nested observation times, malformed/truncated files, holdout report parsing,
  duplicate detector records, and intelligence chain/commitment/filter scope.
- **Evidence adapters** (511101–511112 and 511120–511127): leaf projections
  across all states; coverage from the correct population, independent claim
  metadata, capped history, duplicate/missing/reordered launch records,
  deterministic Unicode identity ordering, bounded history window, canonical
  timestamps, holder conservation and exclusion observations, source
  detachment and exact reported base units. Long multilingual text remains
  attributed; no arbitrary new resource quota. Local AstraSol fake and
  type-only pending observation interfaces retain their existing scope.
- **Market domain and durability** (51101–51115): default admission/refusal,
  reference validation, listing transition models against memory and reopened
  files, revision order independent of skewed audit timestamps, deterministic
  rank models and every sort, Unicode and exact address distinction,
  approximate prefixes, query and rank domains, matching rebuild no-op and
  changed durable checkpoints, both watchlist implementations including
  account/mode/event partitions, independent exports, and validation of
  retained history. All three durable stores refuse malformed JSON,
  truncated tails and duplicate revisions without changing bytes. Competing
  local callers share **one** repository owner; this does not assert
  cross-process coordination or independent writing handles.
- **Market composed read models** (51301–51315): independent nullable age
  model, reordered projection reference lists, missing states with attempt
  timestamps, all-page/commitment selection, pipeline replay, duplicate rows,
  detached plain-data and explicit observation state/kind/coverage guards,
  mapping without invoking selectors on missing data, independent owner
  count, unpooled grade, exact supplied quote/fee/expiry/step fields,
  missing preview port and invalid numeric inputs, listing visibility before
  pagination including durable derived index, retained details and read-clock
  independence. Quote tests use only injected synthetic read-only ports.

Existing frontier registry entries in these packages are preserved:
[F14 / Q05](../frontier/compliance.md) refuses a non-synthetic
`IntelReader` scope; a dedicated passing assertion tests that refusal.
[F15 / Q06/Q09](../frontier/README.md#f15-small-boundary-items) leaves
calibration unestablished and suppresses predictions from bundles and
rendering for all states, with the existing model-card TODO test retained.
Type-only provider/adapter interfaces have no callable stub: type checks
and local fakes pin their missing observations without adding provider
behavior. Inherited F4 lifecycle-finality restriction remains unchanged.
See [registered markers](../frontier-todos.md).

## 5. HB findings and audit disposition

All fixes below affect only ordinary, non-protected read/validation code;
each regression was observed failing before its corresponding correction.
The runner will record the commit reference via `Prompt: wave3-51`.

| ID | File / symbol | Regression and correction | Fix reference |
| --- | --- | --- | --- |
| HB-01 | `evidence/src/evidence.ts`, `copyNeutral` | Recursive plain-data contract (51006): sparse arrays were passed through with holes that later serialized as null. Reject absent positions; evidence marks the withheld value unavailable. | `Prompt: wave3-51` |
| HB-02 | `evidence/src/evidence.ts`, `metadata` | Confidence domain (51007): validation did not enforce declared heuristic level or confidence basis. Validate both without inferring a confidence value. | `Prompt: wave3-51` |
| HB-03 | `evidence/src/developer-history.ts`, `observationTime` | Canonical timestamp property (511120): an impossible civil date could normalize into another date. Require the existing projection UTC spelling, otherwise missing time. | `Prompt: wave3-51` |
| HB-04 | `evidence/src/adapters/developer.ts`, `adaptDeveloperHistory` | Equal-time history ordering (511112): distinct Unicode identifier spellings tied in locale collation. Use ordinal comparison consistently with projection history; permutations no longer change selection. | `Prompt: wave3-51` |
| HB-05 | `market/src/search.ts`, `searchCopy` | Numeric checkpoint consistency: standalone search accepted signed zero while the canonical repository rejects it. Apply the same representation check before creating an index. | `Prompt: wave3-51` |
| HB-06 | `market/src/discovery.ts`, `discoveryRows` | Explicit commitment contract: an empty injected discovery page did not validate commitment. Require the selected partition before reading pages. | `Prompt: wave3-51` |
| HB-07 | `market/src/data.ts`, `assertEvidence` | Observation kind domain: an undeclared kind was accepted as an observation. Require the existing fact/interpretation/risk tags; prediction rejection is unchanged. | `Prompt: wave3-51` |

No pre-existing test deleted, skipped, weakened or given a changed
expectation. Runner override combines these corrections in one commit.
No original audit code fix or status changes. The following analogous
regression evidence was checked against the original entries, FIX-STATUS,
WAVE2-STATUS and local audit commit history:

| Audit ID | Status | Package-local analogous contract evidence | Existing recorded fix |
| --- | --- | --- | --- |
| AUD-003 | Fixed | Inherited strict repository write acknowledgement and retained revision state, with existing write interruption tests preserved. | `f428ee2` |
| AUD-004 | Fixed | Malformed and truncated journal refusal, bytes preserved. | `ab87cfb` |
| AUD-063 | Fixed | Duplicate journal versions refused; idempotent search rebuild/watchlist retry and listing versions remain distinct. | `0f4b216`, residual `d008e1b` |
| AUD-081 | Fixed | Detached nested caller/returned observations and repository state. | `8536837` |
| AUD-156 | Fixed | Detached search/list/watchlist state, including reopened history. | `de8cb41` |
| AUD-131 | Fixed; read-only residual addressed | Holder totals are checked before exclusion interpretation; regression covers conservation and unavailable denominator states. | `a2424de`, residual `bbcc18f` |

All other audit IDs are outside this pass; no new audit closure or F16/F17
disposition change. See [catalog](../audit/findings.json),
[FIX-STATUS](../audit/FIX-STATUS.md), [WAVE2-STATUS](../audit/WAVE2-STATUS.md)
and [OPEN](../audit/OPEN.md). HG-02 local listing schema is further tested;
production/source qualification remains open under Q07/Q08/Q09.

## 6. Evidence and marketplace boundaries

Evidence values retain the provenance, method, observed-time and
scoped-coverage fields in every observation. Null metadata explicitly means
not established (the original evidence contract), never a guessed clock,
zero count or favourable conclusion. Nested observations keep independent
metadata and grade rows never pool denominators. The existing lexical guard
and renderer checks include compatibility-normalized terms; this is not a
semantic classification of arbitrary prose or consumer-side display.
Missing data or withheld values remain explicit missing states.

The default policy admits only explicitly observed Bark origins. Generated
review/delist sequences test pending/refused/delisted omission in search and
listing discovery, from current metadata before limits; retained detail
and history are not removed. Search snapshots are derived data, not listing
authority. Private watchlists retain their separate local account scopes
and have no listing effects. The same `kind: "route-quote-preview"` label
is asserted for observed/unknown/unavailable previews, documented as
non-binding; the closed wire contract is unchanged. No additional market
math, fee estimate, expiry extension, route selection, execution, transaction
construction, signing, identity-linking or provider behavior. Existing
Q05/Q07/Q08/Q09 decisions remain open.

## Files changed

- `packages/evidence/src/{evidence,developer-history}.ts`,
  `packages/evidence/src/adapters/developer.ts`.
- `packages/evidence/test/{core-hardening,modelcard-intelligence-properties,adapter-properties,projection-adapters}.synthetic.test.ts`.
- `packages/market/src/{data,discovery,search,routes}.ts` (routes documentation
  comment only).
- `packages/market/test/{domain-hardening,store-hardening,read-model-hardening}.synthetic.test.ts`.
- `docs/market.md`, `docs/wave1-hardening.md`, this handoff, generated
  `docs/handoff/INDEX.md`.
- Generated source counts/index: `README.md`, `docs/architecture.md`,
  `docs/package-index.md`, `docs/research/bark-map.md`,
  `docs/state-of-the-project.md`.

## STOP notes and open boundaries

No STOP condition. No frontier logic, money-moving code, protected regions,
UI, real credential material, network calls in tests, runtime dependencies
or Git writes. F17 remains untouched. The F14/F15 boundaries above remain
open and fail closed; no production datastore, provider, admission expansion
or legal determination is authorized. No independent review.

## Verification

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 2,803 / 2,734 / 69 / 0 | 2,885 / 2,816 / 69 / 0 |
| Evidence focused | 42 / 41 / 1 / 0 | 88 / 87 / 1 / 0 |
| Market focused | 50 / 50 / 0 / 0 | 86 / 86 / 0 / 0 |
| System (included in workspace) | 44 / 44 / 0 / 0 | 44 / 44 / 0 / 0 |
| Offline E2E | 19/19 | 19/19 |
| Aggregate gates | 47/47 | 47/47 |

Workspace baseline from verified prompt 50; final focused suites and the
full runtime totals above were observed. The 82 additional registrations
reconcile with the workspace delta. Generated source-declaration total is
2,861 (different from runtime registration).
The runner verify command (runner-owned fetch omitted) is:

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

**Final full verification: exit 0.** Node v22.23.5 / npm 10.9.9. Locked
install, build, typecheck, full workspace and system runtime suites, all
19 offline E2E steps and all 47 aggregate gates passed. Runtime summaries
reported zero failures, skips and cancellations, with the 69 existing TODO
registrations retained. Protected regions, frontier boundary and registry
(162 markers), audit regression map, secret scan, handoff index and
OpenAPI compatibility all passed. All seven failing-first ordinary
regressions were corrected. During iteration, new fixture type mismatches
were resolved and prose-only scanner matches in new test titles were
shortened; no gate or allowlist changed. No existing test expectation
changed. `git diff --check` passed. State 2 of 4 reached: code written and
tests passing, not independent review or production readiness.
