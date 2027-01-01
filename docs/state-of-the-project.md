# State of the project

Round-3 consolidation (2026-12-07), through S129 on the runner-selected
continuation of the round-3 branch. Start here, then use the
[handoff index](handoff/INDEX.md), [package reference](package-index.md),
[architecture graph](architecture.md) and [verification index](verification.md) to navigate the evidence.
The commands at the end check the generated inventory and run the offline suites.
Code written and tests passing are distinct from independent review and production-ready status.

---

## What this is

A research map for a Solana-first trading and intelligence platform, plus the code implementing the
reference and development-time parts of that map: decoders, launch
contracts, an event pipeline, an HTTP surface and evaluation harness,
isolated frontier implementations, local program crates and fixture UI.

The map is `docs/research/bark-map.md` - **75 findings, 3,160 lines, 7 classes of evidence** (on-chain
data, shipped bundles, vendor docs, provider pricing, papers, audit reports, hiring pages), and a
coverage audit of all 33 targets. The workspace inventory is **70 packages and 14089 tests**
(source declarations, including the app and pending TODOs; not Rust crates
or standalone script tests). Actual offline runtime registrations and
pass, TODO and failure counts come from the test runner. Pump.fun is a reference venue only.
Q01 has an owner answer (6 Dec 2026, refined 7 Dec), but no production venue or configuration is qualified. The
[frontier designs](frontier/README.md) are constraints, not approval to implement financial effects.

---

## Round-3 status and evidence boundaries

The round-3 workstream extends recon and frontier on the shared draft
history, now continued on `frontier/round3b-2026-12`. This is a local
revision description, not a claim that a hosted PR has been retargeted.

| Area | Recorded progress | Remaining limits |
| --- | --- | --- |
| Process and scope | S83–S87 register consistency, Node matrix, granular seals, decision fence and skip records; S99 runner authorization hardening | Static boundaries are not runtime sandboxing or authorship authentication. |
| Recon and read surface | S102–S125 compliance refusal hooks, read-model API/client, synthetic dev host, ingest/replay, reference SQL, retention/restore, metrics, server and community hardening, paper views, i18n and operator tools | No operational database, provider, data policy or production traffic qualification. See individual [handoffs](handoff/INDEX.md). |
| Frontier implementations | Curve, fees, ledger, reconciliation, migration, wallet and compliance contracts; synthetic composition and localnet scenarios | Required independent/native and owner-selected configuration evidence remains open. [Frontier status](frontier/STATUS.md) records each attempt and limitations. |
| Programs and app | Localnet controller/settlement/wallet-receipt work, build and authority packet, fixture read contracts and browser checks | Localnet is synthetic. Native custody, funded use, external security and human accessibility reviews remain open. See [A34–A38 handoffs](handoff/INDEX.md). |
| Recorded data | [S101/A33 corpus](recorded-corpus.md): 423 third-party devnet observations in an external hold, none admitted to Git | All held rows lack reconstructable execution state; no bound quote/outcome pairs or Bark-controlled qualification. No candidate selected. |
| Repository verification | S126 TODO tracking and flake probes, S127 gate controls, S128 SBOM, S129 split CI and report artifacts | Local checks are not hosted-run attestations, measured production SLOs or review. |

The [architecture](architecture.md) and its round-3 ADRs describe the
boundary and process decisions. [Gate requirements](frontier/GATES.md)
remain open G1–G11. The [decision register](frontier/ASSUMPTIONS.md#owner-decision-register)
records the owner answers with their source and date; Q03 (fees, under review)
and Q17 remain unanswered. N8 authorizes a different model's test-only independent
checker; N9 authorizes the bounded AUD-044 unattributed label with
high severity and unsellable status retained. Recording an answer releases no
runtime fence. No mainnet, real funds or devnet sending is authorized.

The preceding S129 [handoff](handoff/wave4-129-ci-workflow-artifacts.md)
records 4,413 workspace registrations (4,266 pass, 147 TODO, 0 fail),
90/90 system tests (included in workspace), 19/19 offline E2E steps and
80/80 aggregate checks on Node 22. These are measured results for that
revision, not the source declaration count above. See the current
[handoff index](handoff/INDEX.md) for subsequent actual counts and
[CI policy](ci.md) for the two-Node matrix and dispatch-only lanes.
Separate the advisory performance observations from passing check status.

## Historical and fixture evidence

These retained earlier observations and offline results predate or span
round 3. They are not new live runs or current qualification.

| Limited observation | Evidence |
| --- | --- |
| Decoder matches on historical captured trades | fixture tests; PumpSwap matches to one lamport |
| Historical captured RPC transaction decoded end to end | pump.fun and PumpSwap log parsing, truncation-tolerant |
| One captured mint history spans graduation | a curve trade and an AMM trade form one continuous candle series |
| Graduation marker derived for a captured example | create-pool event to marker, tested on a real capture |
| The read path composes | 173 legacy routes; 9 launchpad scaffold routes, 9 marketplace/listing routes, and 3 intelligence read routes against local fakes (financial effects denied); `scripts/e2e.mjs`, 19 steps, offline |
| The partial detector matrix reproduces offline | committed signal cache and `docs/evidence/matrix-172.json`; scored against rule-based labels, not human ground truth |
| Pipeline reference features tested offline | scheduler with backoff, health with lag, key-gated metrics, graceful shutdown |
| Authentication reference features | hashed keys, scopes, per-key windows, strict bearer parsing |
| Fee, reserve and migration fixture identities | splits sum to the whole; dust assigned explicitly |
| Historical read of an account | a real getAccountInfo returned owner=Tokenkeg at 172 ms (2026-11-19) |
| Historical short indexing probe | 25 mainnet transactions from a public RPC, 8 trades decoded at 83 ms each, no API key (docs/live-indexing.md) |
| Earlier synthetic local validator scenario | a launch executed on a local validator: mint owned by Tokenkeg, authority None, supply in the pool (docs/write-path.md) |
| Historical short live read probe | serve.mjs + RPC fetcher for ~40s: 7 events stored and served, first route p50/p99 recorded (docs/live-serve.md) |

## What is assumed, not verified

The [unverified inventory](unverified.md) records the earlier research
claims and their outstanding evidence. Round-3 qualification and review
residuals are tracked separately in the registers below.

1. **Managed provider qualification is absent.** Documentation, fixtures
   and bounded observations do not establish an approved operational
   source, availability or managed latency (Q01/Q09).
2. **Production load and sustained operation are unverified.** Synthetic
   performance budgets and ingest soak/replay tests give local evidence,
   not production traffic or availability (Q08/Q09).
3. **Funded-use sellability is unverified.** Local refusal and simulation
   tests do not prove live execution. Unattributed errors remain high
   severity and unsellable; external security qualification is required.
4. **Detector scoring exists; real-world accuracy is still unverified.** The dataset has 282 rule-based
   labels (235 decidable, 47 unclear; 27 early rows lack capture times) across five sources. The
   2026-11-23 evening matrix supersedes the earlier 174-record snapshot: 172 of 235 decidable records
   were scored, leaving 63 unscored because the endpoint refused requests (not missing at random).
   The top-holder-share rule had 94.6% pooled precision and 100% recall *on that subset*; the owner-count
   rule had 17.9% recall on promoted feeds versus 96.6% on uniform samples. Only 14 scored records were
   survivors. Labels are rule-based proxies and the blind 30-record human audit has not happened.
   Unscored and unclear records are unknown, not evidence of safety; these results are not a validated
   accuracy claim. See `docs/recon/benchmark-200.md`, `docs/recon/label-audit-protocol.md` and
   `docs/evidence/matrix-172.json`.

---

## What exists, by layer

- **chain and read transport** - solana, pumpfun, pumpswap, bags, rpc
- **launch** - launch (config, fees, reserve, migration, claims, routes, **economic risk**), rewards,
  txbuilder
- **execution** - execution (**gates**, **order store**), orderentry, orders (keeper), simulate,
  telemetry
- **intelligence** - market-intel (**derived metrics**), eval, labels (**store**), authenticity
  (**signed claims**), alerts, embedded (**cost model**), costs (**operating cost**), venues
  (**attribution**)
- **data** - stream, chart (**SVG renderer**), indexer, runner (**scheduler**, **indexed store**),
  server (**keys, limits, health, metrics, shutdown**), api, api-client, auth, series
- **launchpad scaffold** - project, curve, quote, lifecycle, projection, ledger, frontier
- **marketplace and community** - market, community, messaging, support, evidence
- **surface** - tokenpage, embed, wallet, cli
- **reporting and simulation** - pnl (including reference reporting), paper (simulated only)
- **read products and support** - api-client, i18n, compliance, notify, search,
  wallet-tracking, webhooks
- **test** - harness, integration (the seams, tested together)
- **frontier implementation** - frontier-gates, frontier-curve, frontier-fees,
  frontier-ledger, frontier-reconcile, frontier-migration,
  frontier-settlement, frontier-liquidity, frontier-localnet,
  frontier-solana, frontier-wallet, frontier-compliance, frontier-e2e;
  gated implementations and tests, no enabled production path
- **programs** - bark-liquidity-controller, bark-settlement,
  bark-wallet-receipt (separate crates, local development evidence)
- **app** - web (synthetic fixture and read-model composition)

The [package index](package-index.md) records each package's purpose, public entrypoints, source
test declarations, frontier markers and ranked-item links. The [wave 1 hardening inventory](wave1-hardening.md)
records local persistence and validation contracts; the production datastore is undecided (Q08).
Wave 2 extends the original scaffold with opt-in read adapters and projection, explicit evidence
shapes, marketplace reads, social profiles and private messaging, operational logging and metrics,
read-only CLI tools, typed API contracts, synthetic harnesses, supply-chain gates and
paper-account reporting. These reference paths do not authorize live effects; incomplete evidence
is unknown/unavailable, never a measured zero or a safety claim.

---

## Where the remaining work is, routed

The [research claim ledger](claims.md) splits the 25 ranked items into **11 built, 8 partial-code, 5 partial-deploy and
1 partial-human** - as historical ranked claims, not an independent release assessment.

| Required evidence or decision | Work it conditions |
| --- | --- |
| Q01, Q02, Q03 and related owner decisions | Venue binding, wallet model, fee policy; no candidate or economics selected |
| Q05, Q06, Q07, Q08, Q09 and other applicable questions | Retention, roles, eligibility, database/isolation and source policy; no automatic defaults |
| Independent native, matched and deployment-specific evidence | Curve/fill, migration, custody, accounting, signing, delivery and calibration |
| Independent external/human, counsel and owner review | Security, accessibility, risk comprehension, legal eligibility and final release |
| Permitted historical-data access and human labels | Blind 30-record detector audit and the remaining 63 decidable records |

The [frontier TODO registry](frontier-todos.md), [test TODO inventory](test-todos.md)
and [review registers](audit/R3-OPEN.md) route unresolved work to the
applicable owners and evidence. No funded devnet signer is configured;
the round-3 safety boundary permits only read-only devnet or synthetic
localnet/simulation. No qualification activity is implied by this list.

---

## Open audit and frontier work

Current navigation: [unresolved original audit findings](audit/OPEN.md),
[round-3 and F13 review findings](audit/R3-OPEN.md),
[frontier review gates](frontier/GATES.md), and
[frontier TODOs](frontier-todos.md).
The round-3 inventory distinguishes bounded model-reviewed closures,
reopened findings and unresolved work. All G1–G11 remain open. The
independent Sol reviews of Astra work (S89–S98), Astra review of Sol
work (A27), and S100 closure review do not substitute for required
human, external or owner approval. Author fixes pending review remain
unresolved; later code cannot silently close a finding.

The generated block below retains the earlier WAVE2/FIX status
classifications, including conservative F16 residuals, rather than
replacing the current unresolved and review registers.

<!-- audit-status:start -->
Generated inventory from [WAVE2-STATUS](audit/WAVE2-STATUS.md),
[FIX-STATUS](audit/FIX-STATUS.md) and [findings.json](audit/findings.json).
An addressed local residual does not establish system-level closure.

- **Open or partial in WAVE2-STATUS (excluding the money-moving list below):** `AUD-010`, `AUD-021`, `AUD-030`, `AUD-033`, `AUD-053`, `AUD-054`, `AUD-064`, `AUD-066`, `AUD-068`, `AUD-069`, `AUD-070`, `AUD-071`, `AUD-073`, `AUD-089`, `AUD-096`, `AUD-097`, `AUD-112`, `AUD-113`, `AUD-130`, `AUD-132`, `AUD-133`, `AUD-134`, `AUD-141`, `AUD-146`, `AUD-147`, `AUD-153`, `AUD-164`, `AUD-165`
- **Explicit F16 deferrals among those open/partial findings:** `AUD-010`, `AUD-021`, `AUD-030`, `AUD-033`, `AUD-053`, `AUD-054`, `AUD-064`, `AUD-066`, `AUD-068`, `AUD-069`, `AUD-070`, `AUD-071`, `AUD-073`, `AUD-089`, `AUD-096`, `AUD-097`, `AUD-112`, `AUD-113`, `AUD-130`, `AUD-132`, `AUD-133`, `AUD-134`, `AUD-141`, `AUD-146`, `AUD-147`, `AUD-153`, `AUD-164`, `AUD-165`
- **F16 — remaining money-moving audit items (document-only):** `AUD-006`, `AUD-007`, `AUD-008`, `AUD-009`, `AUD-029`, `AUD-040`, `AUD-041`, `AUD-042`, `AUD-043`, `AUD-044`, `AUD-045`, `AUD-046`, `AUD-047`, `AUD-048`, `AUD-049`, `AUD-050`, `AUD-052`, `AUD-086`, `AUD-087`, `AUD-099`, `AUD-100`, `AUD-101`, `AUD-102`, `AUD-103`, `AUD-104`, `AUD-105`, `AUD-106`, `AUD-110`, `AUD-111`, `AUD-114`, `AUD-126`, `AUD-149`, `AUD-151`, `AUD-152`, `AUD-157`, `AUD-158`, `AUD-159`, `AUD-160`, `AUD-168`, `AUD-183`, `AUD-184`
- **No entry in either status file (non-money-moving; disposition unavailable here):** None recorded.

**F17:** AUD-016 KEEP was decided in [prompt 14](handoff/wave2-14-integrate-wave1-and-audit.md#f17-kept-for-frontier-review);
the keeper-facing market adapter is unchanged and still requires frontier review.
The [audit review](audit/2026-12-FIX-REVIEW.md) and [handoffs](handoff/INDEX.md)
retain earlier concerns and later limited-scope follow-ups; absence from the open list is not
evidence of a complete fix or independent review. The [frontier TODO registry](frontier-todos.md)
tracks the unresolved implementation boundaries and their source/test sites.
<!-- audit-status:end -->

## Verify it yourself

~~~text
npm run typecheck            # all 70 package projects
npm run build                # compile the workspace
npm test                     # 14089 tests in source inventory; actual runtime counts in runner summary
npm run test:system          # the seams, 131 tests (included in npm test)
node scripts/e2e.mjs         # 19 steps across all packages
node scripts/claims.mjs      # the ledger: built/partial/prose
node scripts/index.mjs --check  # package index and README table are current
node scripts/counts.mjs --check # prose counts are current; regenerate with --write
node scripts/handoff-index.mjs --check # historical prompt metadata and test counts
node scripts/frontier-status.mjs --check # frontier attempts, limitations and skips
node scripts/audit-status.mjs --check # unresolved original audit findings
node scripts/r3-audit-status.mjs --check # unresolved review findings
node scripts/arch-graph.mjs --check # workspace dependency graph
node scripts/project-docs.mjs --check # audit inventory, portable frontier links, historical headers
npm run check                # aggregate offline verification
node scripts/selftest.mjs    # the guards fail when they should
node scripts/sources-check.mjs --offline # Appendix B citation bookkeeping (offline)
# Manual network job: npm run check:sources
node scripts/calibration.mjs --check     # the synthetic harness numbers reproduce
npm run eval:holdout -- --check           # the frozen retrospective holdout reproduces
node scripts/validator.mjs   # write path: SKIPPED, exit 0, by design
~~~
