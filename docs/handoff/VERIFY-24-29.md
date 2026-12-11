# Verification of wave-2 prompts 24–29

Date: 2026-12-04

Baseline: `cb61edb` on `build/wave3-2026-12`. Review of the numbered
“Steps completed” claims, not a requalification of production systems.
The verdict column records the finding **on entry**; corrections and the
post-fix evidence are identified in the same row. All evidence is local,
offline, synthetic where applicable. Source provenance does not prove
deployed ABI parity. The [prompt 53 handoff](wave3-53-verify-ingest-read-paths.md)
records the overall verification results and outstanding limits.

## 24 — RPC event source

[Original handoff](wave2-24-rpc-event-source-adapter.md).
Test references below are in `packages/projection/test/rpc-source.synthetic.test.ts`,
`rpc-record.synthetic.test.ts`, or `packages/rpc/test/read-only.synthetic.test.ts`.

| Claim | Evidence | Verdict |
| --- | --- | --- |
| 24.1 Configuration, default-off, explicit refresh, admission and redirects | New empty-environment child process with throwing global fetch asserts import, missing-config refusal and snapshot reads make zero calls; existing endpoint/refusal tests and redirect assertion. Sparse optional account-address list was accepted by array iteration; new regression failed (13 pass, 1 fail), then dense own-entry validation in `identifiers` rejected it before I/O. | does not hold → holds after fix |
| 24.2 Exact five-method strict read port and response identity; legacy semantics retained | Five read-only tests exercise methods, envelope identity, sanitized errors, cancellation and redirects; `readRpc` delegates to strict `call`, legacy `rpc` uses non-strict path. | holds |
| 24.3 Finalized default, confirmed opt-in and immutable scope | New exact-opt-in test rejects every non-exact value; new host-configuration mutation test verifies endpoint, requested address/account set, transport and commitment on two refresh rounds; existing commitment and explicit lower-finality response tests. Private captured fields in `RpcEventSource`. | holds |
| 24.4 Bounded polling, retry, timeout, coalescing, independent snapshots and honest gaps | Existing tests “RPC adapter replay is a detached read snapshot with exact slot gaps and no fabricated observations”, failed head/list, inconsistent transaction metadata, retry and serialized refresh, bounded backoff, fetch/body deadlines and account validation. No inferred position/history extent. | holds |
| 24.5 Structural synthetic recorder | Four recorder tests; `scripts/record-rpc.mjs` local/devnet admission, method-specific `safeParams`, `safeResult`, `safeBody`, exclusive file creation. No actual recording or provider use. | holds |
| 24.6 Nineteen original offline regressions | Read-only historical source count at `d26cca0`: 10 adapter, 4 recorder, 5 read-port registrations; all retained and passing. Four new tests added in this review. | holds |
| 24.7 Environment and projection docs | `.env.example`, `docs/env.md`, `docs/projection.md`, justified devnet entry in `docs/url-allowlist.json`. This verifies documentation and local gate, not provider connectivity. | holds |

The source remains provider-shaped (`synthetic: false`), not accepted as
fixture input by `projectEvents` or `runPipeline`. Q08/Q09 not resolved.

## 25 — Indexer projection pipeline

[Original handoff](wave2-25-indexer-projection-pipeline.md).
The store guarantee remains single-writer, local, synthetic; no storage
engine qualification, abrupt machine/power-loss guarantee or real-data
admission.

| Claim | Evidence | Verdict |
| --- | --- | --- |
| 25.1 Source/decode/normalize/fold/discovery and indexer adapter | `fixtureTradeFromIndexer`, `processPipeline`, `decodePipelineEvent`, `normalizePipelineRecords`; `project-index.synthetic.test.ts` system test and “pipeline replays both curve→pool synthetic routes…” | holds |
| 25.2 Persist records before checkpoints, restart, late identity, disjoint windows and corrupt state | `FilePipelineStore.writeSnapshot`, `validatePipelineState`, `advanceCheckpoints`; existing store/replay tests and new `pipeline restart at durable boundaries` test with separate-process termination and disk reopen at each save boundary (see below). | holds |
| 25.3 Coverage and no invented completeness | `reportPipelineCoverage`; “pipeline coverage counts quarantines, unknown programs and truncated snapshots; gaps remain unknown”; new matrix checks quarantine-only project and null total/confidence. | holds |
| 25.4 Raw quarantine, bounded reasons and later valid events | `decodePipelineEvent`; new matrix checks exact raw records for account, trade, holder and invalid payload failures, with other observations preserved. | holds |
| 25.5 CLI read paths and RPC refusal | `packages/cli/test/project-cmd.synthetic.test.ts` fixture replay, absent-store status, decimal facts and RPC fail-closed test; F4 lifecycleFinality remains null. | holds |
| 25.6 Validated registry and durable binding | Existing changed-registry and disabled/unknown program tests. New “pipeline keeps its validated registry snapshot throughout a synthetic source read” failed: host-owned registry changed during source callback, altering the persisted registry. `processPipeline` now captures a validated detached registry before reading source or store; repeat test passes and later changed registry is refused. | does not hold → holds after fix |
| 25.7 Original offline synthetic tests | `pipeline.synthetic.test.ts` and `pipeline-store.test.ts`: both tracks, duplicate/late/corrupt/reopen, both routes and existing logical fault tests; stronger separate-process boundary matrix added. | holds |
| 25.8 System and E2E | `packages/integration/test/project-index.synthetic.test.ts` actual Pump decoding/indexer envelope and restart; `scripts/e2e.mjs` project-index checkpointed fixture replay and discovery step, `docs/e2e-golden.json`. | holds |

New crash matrix starts from nonempty durable history, including a disjoint
later window and the visible unexamined gap. A child process terminates
before the record save, after the record save, before the checkpoint save,
after the checkpoint save, and before the final result read. At each
boundary the parent reopens a fresh file store, checks precisely which
records/checkpoints were durable, then replays duplicate reversed inputs.
The exact disk state, occurrence set, bigint trade facts, projected view,
coverage, and independent commitments match uninterrupted replay. Unknown
no-observation gaps persist after bridging the requested windows. This
checks the logical save boundaries and completed disk writes, not every OS
instruction within the atomic replacement protocol.

## 26 — Venue read decoders

[Original handoff](wave2-26-venue-read-decoders-migration-events.md).
See the [source comparison and IDL-derived byte-layout table](../venue-decoders.md#wave-3-offline-source-comparison-prompt-53).

| Claim | Evidence | Verdict |
| --- | --- | --- |
| 26.1 Existing inventory and migration flags do not identify successor | `docs/venue-decoders.md`; launch graduation, Raydium CPMM/LaunchLab and bags account-prefix tests. Raydium account and instruction layouts remain unqualified; original full Raydium source comparison is not independently available offline. | holds (inventory only) |
| 26.2 Pure instruction identity decoding; unsupported malformed/unknown observations; no economic parameters | `scripts/verify-meteora-idls.mjs` compared both full pinned MIT SDK IDLs with all four complete retained account/instruction excerpts, including recursive types, roles and discriminators; bags migration-initialization and venues raydium-migration-events suites. Raydium matches retained MIT-source excerpts, but original archive provenance is unverified-offline. | partially |
| 26.3 Projection links require matching observed identity, temporal and commitment constraints | `packages/projection/test/migration-events.synthetic.test.ts`: both routes, exact mint/quote/address/program, same transaction or non-earlier account evidence, competing links, missing evidence, unsupported/disabled quarantine and synthetic-supplied provenance; lifecycleFinality stays null. | holds |
| 26.4 DAMM pool-wide status and unavailable action-level state | Bags tests “DAMM v2 pool_status does not stand in for the undocumented circuit-breaker bitmask”, unknown status/layout refusal; projection “DAMM pool_status is projected as pool-wide read evidence without claiming swap availability”. F15 existing TODO remains. | holds |
| 26.5 Original offline synthetic test coverage | Existing bags, venues and projection migration tests pass (219 registrations / 217 pass / 2 TODO / 0 fail including new test); new Raydium fixed-role check covers each fixed account role in retained MIT excerpts. | holds |
| 26.6 JSON-derived positional roles and widths | `node scripts/meteora-offsets.mjs`, `packages/bags/test/idl-offsets.test.ts`, DAMM structural option-branch tests; original SDK contents were compared before deriving account offsets and instruction lengths. | holds |

The exact Meteora tarballs were recovered from local npm cache with
`npm pack --offline --ignore-scripts` using CP-AMM SDK 1.5.1 and DBC SDK 2.0.1.
The offline verifier matched both SHA-512 integrities, names/versions, MIT
manifests/notices, both full source-map IDL SHA-256 hashes, and all retained
JSON account/type/role/argument excerpts. No SDK installation or program
source used. The original Raydium releases at the documented hashes were
not available offline. Their independent source verification is
**unverified-offline**, so the layouts are **unqualified**, as required by
step 3; no unlicensed layout sourced and no guessed decoder fix.

## 27 — Intelligence, developer history and holders

[Original handoff](wave2-27-intelligence-developer-history-holders.md).
Current tests in `packages/server/test/intel.synthetic.test.ts`,
`packages/evidence/test/projection-adapters.synthetic.test.ts`,
`modelcard-intelligence-properties.synthetic.test.ts`, and evidence
core/adapter tests provide the following local evidence.

| Claim | Evidence | Verdict |
| --- | --- | --- |
| 27.1 Explicit launch attribution, prior-only bounded history, independent observations | “projected launch history is address and commitment scoped…”, “token history is strictly prior…”, “only explicit launch observations establish attribution…”, seeded evidence adapter history selection/permutation and lifecycle tests. | holds |
| 27.2 Exact observed holder fractions, account coverage, exclusions and conservation | “holder distribution partitions exact bigint base units with all five labelled exclusions”, truncation and null/zero denominator tests, AUD-131 pre-exclusion conservation regression and evidence adapter properties. | holds |
| 27.3 Composed token bundle and ModelCards, bounded holders, no promoted forecasts | “token bundle uses risk contributions and projected venue facts with benchmark limitations and no verdict”; bundle pages and holder pages, exact-method ModelCards; new “independent intelligence replays produce identical bundle digests at a fixed read clock” checks independent and reversed synthetic replay and separate age metadata. | holds |
| 27.4 Provisional freshness config and independent per-fact age | “freshness config has unresolved PREFERRED thresholds and age is independent of cutoff”, future/missing clocks; evidence core policy and nested observation tests. `config/evidence.json` retains null limits. | holds |
| 27.5 Three scoped, no-store routes; no configured reader means unavailable; pagination | “intelligence routes have exact read scope and unconfigured reader is distinct from missing observations”, history/holder/bundle scoped pagination, exact string quantities and preserved coverage. | holds |
| 27.6 Lexical and wire guard | “every new output suppresses disallowed verdict terms, including supplied identifiers and source text”; `evidence.ts` recursive value guard and `routes/intel/read.ts`; evidence lexical/render tests. Bounded lexical contract, not semantic classification. | holds |
| 27.7 Offline fixtures, 18 original regressions | Existing fixture `packages/server/test/fixtures/intel.synthetic.ts` and tests above; F14 TODO retained. Original in-process request fixtures are listener-free. New digest test uses explicit clock, no provider. | holds |

AUD-131 original and residual fixes unchanged; no provider/identity linking,
forecast qualification or evidence policy inferred. Intelligence report
reproducibility is on the synthetic corpus and fixed read clock, not a
claim about changing future observations.

## 28 — Held-out evaluation pipeline

[Original handoff](wave2-28-eval-held-out-pipeline.md).

| Claim | Evidence | Verdict |
| --- | --- | --- |
| 28.1 Frozen protocol and source snapshots; true temporal groups and seeded secondary split | `holdout-protocol.test.ts` freeze/validation, explicit launch slots, ties and stratification. Read-only Git objects at pinned label/cache commits match both configured SHA-256 values (below). | holds |
| 28.2 Frozen split IDs and no launch-slot substitution | Checksum-pinned bytes, exclusive init test and report check; actual 282 missing slots excluded, temporal metrics unavailable; stratified train 194 and test 88. | holds |
| 28.3 Train-only threshold selection, metrics, unavailable vs disabled, missing/unclear rows | `holdout-metrics.test.ts`: hand matrix, intervals, undefined denominators, instrumented training selector, overlap and AUD-013 null threshold. New “fixed holdout membership isolates training decisions from changed test observations” in `holdout-protocol.test.ts` tests both splits, keeping IDs fixed, changing only test features: train summaries and thresholds unchanged, held-out metrics change. | holds |
| 28.4 Aggregate reports and limitations | `node scripts/eval-holdout.mjs --check`; reviewed generated MD/JSON counts and caveats, including only three scored test survivors and prior pooled exposure; no launch-time feature or prospective validation. | holds |
| 28.5 All signals not-calibrated | `HOLDOUT_DETECTORS`, fixed protocol, generated report and detector/ModelCard tests; no probability or reliability claim. | holds |
| 28.6 ModelCard immutability, method mapping and invalid/point-only results fail closed | Existing `modelcard.synthetic.test.ts` and properties pin exact method, deep immutability and no forecasts. Three new failing-first tests exposed zero-width intervals, selected/disabled decisions with null metrics, and disagreement with supplied scored test coverage. `metric`, `resultFor`, `parseModelCardHoldoutReport` now reject these; intentional absent detector/partition results and reduced aggregate input contract retained. | does not hold → holds after fix |
| 28.7 Original 23 test registrations and guards | `holdout-{protocol,metrics}.test.ts` and `modelcard.synthetic.test.ts` pin frozen bytes, split/metrics, isolated corruption and missing artifacts; original F15 TODO retained. Added two eval and three ModelCard tests. | holds |
| 28.8 Offline report generator and read-only check gate | `npm run eval:holdout -- --check` / `scripts/check-all.mjs`; new “independent report writers reproduce both committed hashes with the frozen seed and corpus” initializes two separate temporary roots from original protocol/label/cache bytes, generates both outputs and checks all three artifact digests against one another and committed artifacts. | holds |

Read-only `git show <pinned object>:<path> | sha256sum` matched protocol
label digest `7547342005962eee1337e7c3dadac1a7f5d890d2589d100e5895a2b68c300b50`
and cache digest `32479eff6d266faddb8f87dea35e6793dff59ff56a68d08bd3993a12db0558aa`.
Seed 20261204 produces the same report digests in both independent
generations:
- Markdown: `4ae1cacdff65f4e14c89fabedd35445868809c37b32c9dde6e02d6d9d37bcb38`.
- Aggregate JSON: `5c585fdb51469975be9adec331fa81352266c90aad3f14eb4a0b02309e69215f`.

The frozen partitions prevent this run's threshold selector seeing test
rows; they cannot undo earlier pooled exploratory exposure, retrospective
feature capture, missing signals, or dependence among cohorts. The
ModelCard parser validates the aggregate projection, not the complete
report's provenance; the separate byte-for-byte check pins the report.

## 29 — Marketplace read paths

[Original handoff](wave2-29-marketplace-read-paths.md).
Market and server tests below are in their respective package test
directories; the new scope test invokes the real handler with a local
request stream and inert fixture credentials, not a socket.

| Claim | Evidence | Verdict |
| --- | --- | --- |
| 29.1 Listing persistence, validation and terminal revisions | `persistence.synthetic.test.ts`: listing memory/file histories and invalid retained history; `store-hardening.synthetic.test.ts`, `market-store.synthetic.test.ts` shared store contract; two reference SQL migrations in market, no driver. | holds |
| 29.2 Feed publication, freshness and no automatic admission | `feed.synthetic.test.ts`: durable feed and separate listing decisions, failed persistence no publish, subscriber failure separate, replay age, failed search rebuild; projection commitment and market read-model properties. | holds |
| 29.3 Search persistence and derived ranking/visibility | `persistence.synthetic.test.ts`: deterministic rebuilds/file reopen, unchanged snapshot idempotency, ranking allowlist and corrupt history; `feed.synthetic.test.ts` failure and trusted-host external delist re-filter; domain exact address, prefix and tie tests. | holds |
| 29.4 Private account/mode/event watchlists and scoped alert references | `watchlist.synthetic.test.ts`: memory isolation, identical list IDs across modes/events, captured scope, file reopen/idempotency, append failure and invalid history; new interleaved-change test checks exact independent exports after reopen and subsequent removal; `alerts/test/watchlist-reference.synthetic.test.ts` unchanged predicate/delivery. No public selector or watchlist transport. | holds |
| 29.5 Venue quote previews only | `preview-contract.synthetic.test.ts`, domain missing/expired fee and expiry passthrough tests; existing server quote preview test. Exact observed fee, expiry and route fields, no creator/support fields or computed defaults. | holds |
| 29.6 Eight routes, mutations strictly admin and idempotent | `api/test/market-docs.synthetic.test.ts` exact route/docs agreement; existing market HTTP tests for keys, replay/conflict/uncertainty and output. New `market-policy.synthetic.test.ts` asserts missing/read/trade credentials denied before listing or idempotency port access on both admin routes, explicit admin reaches appropriate synthetic port, no-store and no watchlist/account-selector route. | holds |
| 29.7 Admission options preserved, no broader policy | `admission.ts` default observed Bark origin only, domain tests for external/missing and injected policy; `docs/market-admission-options.md` records three alternatives and unresolved Q07. | holds |
| 29.8 Offline synthetic regressions and retained contracts | Market persistence/feed/preview/watchlist, system shared store contract, alert reference and API docs tests; new in-memory handler and file-scope regressions above. No original test weakened or removed. | holds |

Watchlist scope is a capability selected by a trusted host; this does not
qualify production authentication, retention or public privacy policy
(F12/F14/Q05/Q08). Existing quote routes do not establish validity/consent
or execution. No original audit ID newly closed.

## Disposition

The entry discrepancies found in 24.1, 25.6 and 28.6 have failing-first
regressions and corrected, passing implementations. For 26.2, local
decoder/excerpt agreement is evidenced; original Raydium source bytes
remain unverified-offline, and the relevant layouts are unqualified.
No production-readiness, deployed ABI or independent security review
conclusion follows from these tests.
