# Wave 3 — 52: Paper and harness hardening

Date: 2026-12-04. Branch `build/wave3-2026-12`, start `e1c7414`.
Clean at entry; coordinated work was confined to the two packages.
The runner owns the single commit (`Prompt: wave3-52`) and push.
No Git writes attempted. Local synthetic scaffolds only; no independent
review, production readiness, real-data qualification or financial
authority is claimed.

## 1. Export inventory and entry coverage

Read [wave-1 paper](12-paper-account.md), [wave-1 harness](13-harness-and-seed.md),
the harden-loop waiver in [wave2-14](wave2-14-integrate-wave1-and-audit.md),
[wave2-23](wave2-23-harden-gap-sweep.md) and the later
[paper reporting change](wave2-37-paper-analytics-reporting.md), with the
[status and audit inventory](../audit/OPEN.md) and [frontier registry](../frontier-todos.md).
Both packages pre-existed. The package index exports the following
runtime surface (accompanying record/port interfaces are type-only):

| Package | Runtime exports |
| --- | --- |
| Paper | `PAPER_MODE`, `PAPER_QUOTE_ASSET`, `referenceDisclosure`; `PaperConfigError`, `parsePaperConfig`, `loadPaperConfig`; `PaperLedger` / `PaperLedgerError`; `ReferenceSimulator`, `CalibratedSimulator` / `NotImplementedError` (alias); `paperPerformance`; `paperRank`, `UnassignedLeaderboard`. Internal validators: `validId`, `nonempty`, `validTime`, `checkContext`, `checkAccount`, `checkOrder`. |
| Harness | `ScriptedMockProvider` (draft, plan, observe, quote); `parseHarnessConfig`, `loadHarnessConfig`; `HARNESS_RESULT_LABEL`, `parseScenario`, `loadScenarios`, `runScenario`, `runHarness`, `formatHarnessResult`; `buildDataset`, `serializeDataset`, `SEED_FILENAME`, `openSeedReadModel` / `ReadDataError`. Internal `createActionContext`, registries and fixture factories compose local dependency ports. |

Node v22.23.5 supported `node --test --experimental-test-coverage`
on compiled package tests. Entry package-local line/branch percentages
and uncovered compiled lines are below; dependency coverage is excluded.
Even 100% branch coverage is not exhaustive input/state coverage.

| Module | Entry line / branch % | Entry gaps |
| --- | --- | --- |
| Paper config | 94.52 / 93.48 | 34–35, 69–70; rank endpoint and read errors |
| Paper validation | 90.48 / 91.18 | 28–29, 39–40; account/order refusal |
| Paper ledger | 100 / 99.06 | Branch-level state and read isolation |
| Paper simulator | 100 / 96.30 | Quote validation variants |
| Paper performance | 99.19 / 94.16 | 196–197; missing/malformed inputs and chronology variants |
| Paper rank, types, index | 100 / 100 | No reported executable gaps |
| Harness action-context | 100 / 76.92 | Clock, ID and seed domains |
| Harness config | 100 / 100 | Raw JSON representation not established by coverage |
| Harness lifecycle-actions | 99.10 / 62.79 | 214–215; unselected assertion actions and fixture states |
| Harness mock-provider | 100 / 100 | Script sequencing, isolation and output shape properties |
| Harness runner | 100 / 93.55 | Nested scenario data, refusal/aggregation branches |
| Harness seed-read | 9.17 / 50 | 8–54, 58–119; no direct package tests at entry |
| Harness seed | 100 / 94.59 | Dataset serialization and schema branches |
| Harness service-actions | 100 / 100 | No reported executable gaps |
| Harness service-fixtures.synthetic | 100 / 81.25 | Fixture error/context variants |
| Harness lifecycle fixtures and index | 100 / 100 | No reported executable gaps |

Focused paper line coverage is now 100% for every source module. Branch
coverage rose to 98.44% for config, 99.11% for ledger, and 100%
for performance, validation, simulator, rank, types and index. Error and
callback alternatives not generated remain outside this coverage claim.
Harness action-context and the new raw JSON helper reached 100/100
line/branch coverage; runner reached 100/95.92, seed-read 93.44/91.80,
lifecycle-actions 99.10/65.85. Other harness modules retained their
entry coverage. Remaining uncovered compiled lines include seed-read
22–23, 47–48, 103–104 and 110–111 (exceptional filesystem/integrity
branches), lifecycle-actions 214–215 (fixture exception); service
fixture and assertion-action branch alternatives remain.

## 2–4. Properties, adverse inputs, frontier checks

The pre-existing dev-only `fast-check` dependency supplies explicit seeds
and 200 runs per property; a thrown property reports the seed and shrink
path. No runtime dependency added.

- **Paper performance** (52151–52160): missing observation precedence,
  report-only and lifetime/period scopes, safe millisecond bounds, account,
  denomination and mode checks before invoking analytics, independent
  mark identities (including Unicode spellings) and snapshots, explicit
  bigint domains, duplicate IDs, ordered history and same-time append
  ties, malformed external-flow/mark/history input, inconsistent supplied
  ending observation, repeatability and disclosure. The analytics
  adapter is checked with injected readers; no new financial calculation.
- **Paper domain and ledger** (52001–52012, 52021–52024): exact base-unit
  string and rank-policy parsing, config detachment, malformed/truncated
  files preserving bytes, exact namespaces including Unicode distinctions,
  seed and safe timestamp domains, canonical disclosure, generated
  order and quote validation, deterministic supplied fictional observations,
  missing quote rejection, rank/leaderboard ineligibility/unknown states,
  modeled account/open/order/fill/reset/replay histories and stale clocks,
  independent ledgers and local competing callers. A rejected or repeated
  mutation leaves the retained record state unchanged. Only one synchronous
  memory owner is exercised by competing promises.
- **Harness config/scenario and context** (52101–52110): parsed snapshots,
  seed/policy domains, exact raw integer literals, scoped unique JSON
  fields and strict text decoding, recursive dense scenario data, Unicode
  distinction and long display strings, sorted files and duplicate IDs,
  deterministic clock/serial state models, pass partition and deterministic
  replay, refusal of invalid action and assertion expectations.
- **Mock provider** (52111–52114): exact metadata-only plans, detached
  per-launch observation queues (input order, not timestamp order),
  local concurrent consumers, synthetic fixture markers, repeated or
  missing quote keys and detached lookup results.
- **Seed/read model** (52121–52123): schema v1/v2 repeatability, canonical
  serialization, supplied record-only observations, sampled truncated
  prefixes preserving bytes, absent versus corrupt data, local journal
  append/replay order and corruption refusal. The new read-model
  tests cover the formerly untested package-local reader; no production
  storage or claim calculation. Dedicated frontier action and local
  seed process checks supplement these properties.

Added 71 runtime registrations, of which 43 are seeded properties.
Generated data stays bounded and explicitly synthetic; valid opaque
text is not assigned an arbitrary new quota. Closed existing schemas
retain their required fields. Existing TODO registrations are retained.

## 5. HB findings and audit disposition

Ordinary parser and snapshot fixes only; failing-first assertions observed before
the corresponding source corrections. All references resolve to the same
future runner commit.

| ID | File / symbol | Regression and correction | Fix reference |
| --- | --- | --- | --- |
| HB-01 | `paper/src/config.ts`, `loadPaperConfig` | Repeated JSON members were accepted, even when repeated in one nested record. Refuse ambiguous object members after syntax validation, with independent scopes for different objects, and use fatal UTF-8 decoding. Valid configuration values unchanged. | `Prompt: wave3-52` |
| HB-02 (HG-03) | `harness/src/config.ts`, `loadHarnessConfig`; `harness/src/synthetic-json.ts` | Raw integer-token property (52103): fractional seed spelling could round to a decoded integer. Require exact integer-valued raw config numbers, including nested planning config; repeated fields and malformed UTF-8 are refused. Exact integer decimal/exponent notation remains supported. | `Prompt: wave3-52` |
| HB-03 | `harness/src/runner.ts`, `loadScenarios`; `harness/src/synthetic-json.ts` | Raw scenario loader previously accepted repeated members and malformed UTF-8. Apply the shared raw text checks without changing the existing finite-number scenario-data contract. | `Prompt: wave3-52` |
| HB-04 | `harness/src/seed.ts`, `buildDataset` | Mutating a returned missing-observation wrapper could alter a later generated snapshot. Create the wrapper per build. Repeat-build canonical bytes are independent of caller edits to earlier output. | `Prompt: wave3-52` |
| HB-05 | `harness/src/seed-read.ts`, `openSeedReadModel` | Display data and internal admitted facts shared an object. Isolate the returned dataset from future record-only query inputs. | `Prompt: wave3-52` |

The audit catalog has no direct package or exporter finding.
Reviewed the original entries, FIX-STATUS, WAVE2-STATUS
and local history for analogous already-addressed contracts. No audit
status changes or new closures:

| Audit ID | Existing status | Additional local contract evidence | Existing reference |
| --- | --- | --- | --- |
| AUD-003 | Fixed | Seed write completion and unchanged bytes on refusal; paper is memory-only. | `f428ee2` |
| AUD-004 | Fixed | Truncated inputs/refusal preserve original bytes. | `ab87cfb` |
| AUD-063 | Fixed | Replay and distinct identity checks in local fixtures and paper log. | `0f4b216`, residual `d008e1b` |
| AUD-081 | Fixed | Config and report snapshots detached from caller data. | `8536837` |
| AUD-156 | Fixed | Detached local records and snapshots. | `de8cb41` |
| AUD-012 | Fixed | Existing FIFO reader and regression retained; no arithmetic changes. | `01df892` |

Existing AUD-021/033/053/054 live denomination residuals are outside
this harden pass and retain their recorded F16 disposition; the
paper-only chronology, explicit denomination and missing-observation tests
neither change nor close those findings. Original AUD-053 chronology
(`01859f3`, `bbcc18f`) and AUD-054 amount-extraction (`685a03a`) fixes
remain unchanged, as does the prompt 47 residual disposition. No other
audit or F17 disposition changed.
See [FIX-STATUS](../audit/FIX-STATUS.md), [WAVE2-STATUS](../audit/WAVE2-STATUS.md)
and [OPEN](../audit/OPEN.md).

## 6. Mode, disclosure, deterministic fixtures and coverage

Paper types' compile-negative boundaries (including live order/fill/account
consumers) are retained. Runtime generated checks deny incompatible mode,
seed and record namespaces at the paper entry points. Reference results,
nested ledger records, quote rejections, rank/leaderboard results and
reporting results assert canonical paper mode, reference-naive and
not-verified disclosure. No conversion to live authority. The
`CalibratedSimulator.simulate` test exercises all three quote observation
states, verifies the `FrontierPendingError` F15/Q09 site metadata and
asserts that the calibration source was not invoked. Rank qualification
and public competition terms remain undecided; the empty leaderboard is
explicitly unassigned, not a ranking. The type-only
`PaperExtendedAnalytics` / `PaperPublicRules` ports have no callable
stub to implement.

Harness scenarios load in deterministic filename order, execute local
assertions in declared order, and report the same output for repeated
generated inputs. The generated pass-count model excludes every
not-covered scenario, even when locally implemented assertions pass.
All 13 distinct frontier actions have passing denial/coverage assertions:
F1/F2 curve/final fills, F3 expiry/recipient consent, F4 recovery,
quarantine and abandonment, F5 claim settlement and fund separation,
F6 pool/transaction/network/qualification paths. Existing ten TODOs
remain. Each pending step is reported as not-covered with its reason,
not executed or counted as a pass. The F14 raw-data opt-in test
requires denial with the typed unavailable read-model error; no
real-data implementation. The mock plan's exact field inventory and
metadata-only data shape assert unsigned/non-broadcastable output,
with no message or signature material. These checks do not build,
decode or send any transaction. New tests introduce no network calls;
the original synthetic localhost integration tests are unchanged.

The seed exporter has no owned append journal. Three new subprocess
tests use only temporary synthetic stores. Four concurrent same-intent
writers, on empty and previously seeded directories, either finish or
refuse; at least one finishes, final bytes are the expected canonical
dataset and the read model reopens them, with no temporary artifact
left. A retained incomplete export artifact causes refusal and both
files are preserved. These assertions do not promise successful
independent writers, different concurrent update ordering, fsync, or
durable production locking. Paper's in-memory ledger is not a disk
store; Q08 retention, access, recovery and cross-process identity
remain separate work.

## Files changed

- `packages/paper/src/config.ts` and
  `packages/paper/test/{domain-hardening,ledger-hardening,performance-hardening}.synthetic.test.ts`.
- `packages/harness/src/{config,runner,synthetic-json,seed,seed-read}.ts`
  and `packages/harness/test/{config-scenario-hardening,provider-hardening,read-model-hardening,seed-concurrency}.synthetic.test.ts`.
- `docs/{paper,launchpad-harness,wave1-hardening}.md`, this handoff,
  generated `docs/handoff/INDEX.md` and `docs/frontier-todos.md`.
- Regenerated count/index docs: `README.md`, `docs/architecture.md`,
  `docs/package-index.md`, `docs/research/bark-map.md`,
  `docs/state-of-the-project.md`.

No existing test removed, skipped, weakened or changed in expectation.
No money-path code or protected region changed.

## STOP notes and open boundaries

No STOP condition. The registered [frontier TODOs](../frontier-todos.md)
remain open and fail closed; [F15 calibration](../frontier/README.md#f15-small-boundary-items)
(Q09), [F14 qualification](../frontier/compliance.md) (Q05) and the
harness scenario boundaries [F1/F2](../frontier/curve-engine-and-final-fill.md),
[F3](../frontier/fees-and-consent.md), [F4](../frontier/reconciliation.md),
[F5](../frontier/claims-ledger.md), [F6](../frontier/meteora-raydium-transactions.md).
Paper rank Q03, public rules and Q08 persistence are undecided.
Existing F16/F17 and F13 dispositions unchanged. No frontier behavior,
money math, protected source, runtime dependencies, real key material,
UI or added network calls. No new F16 deferral.

## Verification

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 2,885 / 2,816 / 69 / 0 | 2,956 / 2,887 / 69 / 0 |
| Paper focused | 34 / 31 / 3 / 0 | 61 / 58 / 3 / 0 |
| Harness focused | 48 / 38 / 10 / 0 | 92 / 82 / 10 / 0 |
| System (included in workspace) | 44 / 44 / 0 / 0 | 44 / 44 / 0 / 0 |
| Offline E2E | 19/19 | 19/19 |
| Aggregate gates | 47/47 | 47/47 |

Workspace baseline is the verified prompt 51 handoff. Package
entry counts above are observed from the corresponding compiled tests.
The required runner command (runner-owned fetch omitted):

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

**Final full verification: exit 0.** Node v22.23.5 / npm 10.9.9.
Locked install, build, typecheck, workspace and system runtime suites,
all 19 offline E2E steps and all 47 aggregate gates passed. The observed
workspace runtime totals reconcile with the 71 additional registrations
above; no failures, cancellations or skips. All 69 existing TODOs remain.
The generated source-declaration count is 2,932 (distinct from runtime
registration). Protected regions (89 region hashes, 12 whole-path
protections), frontier boundary and registry (163 marker occurrences),
audit regression map, secret scan, handoff index and OpenAPI compatibility
all passed. No gate, scanner or allowlist changed. The failing-first
tests and focused package suites were observed during iteration; prose
titles were shortened where the credential scanner misclassified them.
No existing expectation changed. State 2 of 4 reached: code written
and tests passing. No claim of independent review or production readiness.
