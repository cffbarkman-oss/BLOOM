# Draft PR #9 — Round 3: review evidence and read-surface hardening

**Draft only; no merge or release authorization.** Private stacked review
against round 2 (`frontier/astra-2026-12-r2`, `d7704ce`). Round 3 was planned
on `frontier/round3-2026-12`; S131 runs on the continuation
`frontier/round3b-2026-12`. T3 must confirm the actual hosted head and
base, and refresh this description against the exact revision being reviewed.
The evidence snapshot here is through S130 (`ca5bbe6f`), plus the S131
documentation. The runner owns the S131 commit, push and post-commit check.
This description neither asserts a hosted PR retarget nor changes PRs #5–#8
or their branches. A39 and A40 are still scheduled, not completed evidence.

## Scope

Round 3 alternates Sol and Astra on the shared history.

- **Process and boundaries (S83–S87, S99):** self-referencing register
  consistency; pinned test reporter and Node matrix; commit-scope checks;
  granular protected regions; recon-side owner-decision fence; skip records
  and STOP taxonomy; remediation of A27 gate and capture findings.
- **Frontier (A02c–A38, A14c):** reworked F1 reserve-policy candidates;
  atomic synthetic consent and ledger contracts; fixture composition;
  protected F16 dispositions; recorded deployment observations;
  localnet controller, migration, wallet and segregated settlement rehearsals;
  build/authority audit packet and synthetic multi-process durability.
  Both launch candidates remain unselected.
- **Review and closure (S88–S100, A24–A30):** author-split F13 and G2–G11
  reviews, bounded regression fixes and S100 re-review. The reports retain
  the findings and residual qualification requirements.
- **Read services (S101–S108, S111–S125, A38):** public devnet observation
  capture, direct recon compliance refusal hooks, generated typed client,
  synthetic contract host and fixture UI, reporting attribution and
  denomination, advisory performance budgets, deterministic ingest/replay,
  provider read adapters, SQL reference migrations, retention/restore tooling,
  SLOs, HTTP hardening, read-event webhooks, watchlists, indicative public-wallet
  portfolio, paper rankings, community abuse controls, draft onboarding/help,
  i18n, operator CLI and API reference.
- **Verification and handoff (S126–S131):** TODO ownership, flake sampling,
  gate negative controls, SBOM, split CI and retained artifacts, ADR refresh
  and consolidation, including a strict handoff-index companion regression. S109 and S110 have no reachable prompt commit or local
  handoff at the snapshot; neither is represented as completed.

Start with the [wave-4 prompt inventory](WAVE4-STATUS.md),
[human review checklist](WAVE4-REVIEW-CHECKLIST.md),
[handoff index](INDEX.md), [frontier status](../frontier/STATUS.md),
[architecture](../architecture.md) and [current project state](../state-of-the-project.md).
Commit trailers describe prompt results, not release approvals.

## Verification

After T3 has refreshed `origin/main` (needed by history-dependent guards),
run the entire sequence on the review revision:

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system &&
node scripts/e2e.mjs && npm run check
```

Run it both before and after a runner commit; S131 cannot itself create
the commit. Require all eight current automatic check contexts to succeed
on the exact PR revision: build, unit, system and gates, each on Node 22
and Node 24. A pending, missing or stale result is not a pass. See
[CI policy and artifact inventory](../ci.md). Inspect the uploaded status,
unresolved audit, performance, SBOM and gate-summary reports for each
Node leg. The runner's Node 22 result is not a hosted CI result; the Node 24
full run remains to be demonstrated.

Last committed local verification ([S130](wave4-130-docs-refresh-adrs.md)):
Node 22.23.5, npm 10.9.9; workspace runtime 4,413 registered / 4,266 pass /
147 TODO / 0 fail, zero skips or cancellations; system 90/90 (included in
workspace), offline E2E 19/19, aggregate 80/80. These are runtime counts,
not the separate source declaration inventory. See the
[S131 handoff](wave4-131-wave4-consolidation.md) for this consolidation's
check and the runner for its post-commit rerun. No TODO is counted as
passed and no aggregate result qualifies a frontier gate.

Optional, named checks are separate from this required offline chain:

| Lane | Recorded evidence and review action |
| --- | --- |
| Synthetic performance and soak | S107 recorded advisory latency breaches; no masking by adjusted limits. S108 completed its million-delivery synthetic soak. See [performance](../performance.md), [replay contract](../replay-contract.md) and the handoffs for opt-ins. |
| Test debt and gate controls | S126 ran three shuffled samples with no observed outcome differences. S127 ran 80 negative controls: 79 specific rejections, one advisory validator case, zero misses/errors. [Verification runbook](../verification-local.md) documents `BARK_FLAKY` and `BARK_GATE_MUTATIONS` opt-ins. |
| Localnet | `BARK_LOCALNET=1`, isolated loopback/test profile. The runner used cached Agave 2.3.13 because the sandbox denies io_uring needed by Agave 4.x; validator absence is a blocker. See [localnet guide](../frontier/LOCALNET.md) and A34–A37/A14c. The CI dispatch performs a keyless health check only. |
| Public devnet reads | Explicit `BARK_CAPTURE_ENABLED=1` or `BARK_DRIFT_ENABLED=1` and a permitted public unauthenticated devnet RPC root; mainnet opt-ins unset. See [corpus lane](../recorded-corpus.md) and [CI policy](../ci.md). Third-party observations remain separate from synthetic and Bark-controlled evidence. |
| UI | A38 records synthetic browser and typed contract tests. Reproduce its opt-in in an isolated fixture host; independent human accessibility and comprehension are separate tasks. |

No optional lane requires a funded devnet signer. No devnet transaction
is authorized, and this round must never sign/send on devnet. No mainnet
access or real funds. Keep secrets, captured holds and private review
artifacts out of public channels. Do not change secret-scan or source
admission rules in order to admit evidence.

## Findings and remaining sign-offs

The [legacy audit OPEN register](../audit/OPEN.md) retains 23 unresolved
findings (15 medium, seven low, one info). S103/S104 address local read
regressions without declaring protected or incomplete contracts closed.
The [R3 and F13 OPEN register](../audit/R3-OPEN.md) is a separate inventory:
73 findings total, 23 bounded closures by model review, one reopened
(R3-G9-002), 49 other unresolved, including six S99 recon changes
pending independent review. The closures comprise ten R3 findings and
all thirteen F13 findings. These counts are not additive to the legacy
audit totals as though they were unrelated defects. Use the individual
status records for closure scope and evidence. A39 must review Sol's later
work; A40 must record the final frontier state.

**All eleven qualification gates remain open** per
[gate register](../frontier/GATES.md). Record implementation or model
review as evidence only, never as gate passage. S89–S98 are Sol reviews
of Astra code; A27 is Astra's review of Sol code. Remaining signatures
and acceptance evidence:

| Gate | Status | Remaining evidence and signers |
| --- | --- | --- |
| G1 | open | Integration at exact revision, full CI, F17 dispositions; T3 and Charlie. |
| G2 | open | Full independent F1 arithmetic and invariant model, admissible domain and chosen reserve policy; independent F1 reviewer. |
| G3 | open | Complete independent fee/consent witness and selected durable store, approved fee sheet; independent F3 reviewer. |
| G4 | open | Full-state and lifecycle guard audit, durable restart and qualified native outcome binding; independent F4 reviewer. |
| G5 | open | Accounting, backing, scoped authority and actual delivery/recovery evidence; independent accounting reviewer. |
| G6 | open | Independent API, projection, ingest and boundary review including S99 and later recon work; independent F13 reviewer and Charlie for assumptions. |
| G7 | open | G7a deployed venue ABI and recorded/native admission; G7b complete controller, principal and migration proof. Frontier reviewer and external F7 reviewer. |
| G8 | open | Funded-use/security prerequisites for F7/F9/F10, F11 evidence and F16 closure; independent frontier/external reviewers and Charlie. |
| G9 | open | Route focus continuity re-review, real assistive-tech/device tests and risk comprehension, approved copy and locale; independent UI reviewer. |
| G10 | open | Reviewed policy and scope binding, current-policy/withdrawal controls, complete privacy and publication evidence; Charlie and counsel. |
| G11 | open | Final independent F13 and F15–F17 dispositions and release record; explicit Charlie authorization. |

The missing S101 admitted corpus, incomplete native venue evidence, absent
BR-2026-12-01-016 licence brief, unavailable devnet transaction evidence,
selected-store qualification, human accessibility, external security,
counsel and owner approvals remain limitations. In particular S101
validated 423 third-party observations, retained outside Git; the four
histories were incomplete and no S101 member was admitted. No observation
is paired with sufficiently bound historical intent and outcome for
native qualification. The evidence must meet the existing integrity,
licence and permission requirements before any subsequent admission.

## Decisions for Charlie

None of Q01–Q17 or N1–N7 has an answer. The
[assumption register](../frontier/ASSUMPTIONS.md) lists bounded development
assumptions, not selected production policies. The following is a review
summary of the owner-supplied questions; it does not propose or select
answers. Gaps remain fail-closed until an approved decision and its
required independent evidence are recorded.

| Question | Open decision |
| --- | --- |
| Q01 | Production route/deployment, reserve representation and endpoint/final-fill policy, quote asset, protection and successor rights, funding and recovery limits, beneficiaries and settlement/fallback. |
| Q02 | Wallet/sign-in providers, external versus embedded custody, scoped signing, independent exit and recovery. |
| Q03 | Fee schedule, notional basis and residual ownership, payer/recipient rules, usage prices, funding and rewards. |
| Q04 | Conduct thresholds and actions for concentrated starts, prohibited mechanics, impersonation and repeat abuse. |
| Q05 | Counsel-approved service/jurisdiction/age eligibility, verification, terms, privacy/retention and offboarding policy. |
| Q06 | Incident, moderation, appeal, payment and security owners, approval roles, operational reserves and response coverage. |
| Q07 | Release-two asset/venue admission, listing, removal, verification, appeal and marketplace acceptance policy. |
| Q08 | Canonical repository and reuse authorization, operational stack, host, persistence/driver, isolation, regions and failover. |
| Q09 | Qualified observation/AI fields, data rights, licensed providers, AstraSol contracts, coverage and calibration. |
| Q10 | Later network order, asset identities, quote assets, bridges and independent fallbacks. |
| Q11 | Commercial and six-month measures, targets, cohorts and observation windows. |
| Q12 | Acquisition segment priority, current tools and evidence of switching motivations. |
| Q13 | Final art, mascot and tone; light mode; platform rollout approval. |
| Q14 | Scope and timing of wallet tracking, alerts, sniper, copy and perps functionality; currently dark where decision-dependent. |
| Q15 | Funded dates and milestones; no ship-date promise inferred from this batch. |
| Q16 | Owner-ranked risks, escalation and explicit no-go criteria. |
| Q17 | Later initiative sequence, users, economics, token/chain decisions and acceptance criteria. |
| N1 | Evidence required before replacing an uncertain submitted order (AUD-006). |
| N2 | Permission to use third-party program binaries in localnet/LiteSVM. |
| N3 | Permission to use CC-BY-4.0 documentation facts with attribution for layout evidence. |
| N4 | Production controller authority and principal-protection model. |
| N5 | Independent reviewer for G7 deployment/ABI binding. |
| N6 | Whether any future public mainnet read-only corpus is permitted; current run permits none. |
| N7 | Formal independence policy for cross-model, human and third-party review. |

Two owner decisions **are answered** (5 Dec 2026, 18:32 CET):

- **N8 YES:** an independent checker of Astra monetary calculations
  authored by a different model may exist in tests/review tooling only.
  It must never run in or be imported by production code. This is not a
  sign-off on arithmetic, and the full independent model is still needed.
- **N9 YES:** AUD-044 retains the high-severity not-sellable verdict for an
  error unattributed to the token program, but the label is "unattributed"
  rather than "honeypot". The named existing test expectation was changed
  in A07c; wider end-to-end review remains R3-G11-003.

These limited owner decisions do not release a runtime decision fence.
No policy, economics or provider was selected by this PR.

## What this PR does not claim

- No mainnet, real-funds, production deployment, public launch or devnet
  transaction qualification. Missing funds and an unconfigured signer mean
  devnet execution evidence is unavailable this round.
- No selected candidate, legal approval, operational persistence/provider
  or fee-policy qualification. Localnet and synthetic data are labelled
  and never count as qualification. Third-party devnet evidence is
  observational, not execution approval.
- No claim that a passing gate command constitutes gate sign-off, a
  model-reviewed finding constitutes external assurance, or a static
  scan proves security, licence or absence of secrets.
- No real-user accessibility, measured production SLO, absence of flakes
  or live integration promise. Read and paper views remain informational;
  production financial paths still refuse with `OwnerDecisionPending` /
  `FrontierPendingError`.

T3: retain draft status. Confirm the head, run the full check before/after
the runner commit and retain exact-revision artifacts in the private review
group. Carry forward all unresolved findings, TODOs and decisions (including
the missing S109/S110 results) to the [human checklist](WAVE4-REVIEW-CHECKLIST.md).
Do not open an effectful profile to produce evidence for this PR.
