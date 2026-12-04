# Wave 2 — prompt 28: held-out evaluation pipeline

Starting commit `3822ac8`, branch `build/wave2-2026-12`; initial worktree
was clean. The runner owns the single commit and normal push. No Git
writes performed. This handoff records local implementation/test evidence,
not independent review or production readiness.

## Steps completed

1. Added the closed, versioned, validated and deeply frozen
   [eval protocol](../../config/eval-protocol.json) in
   `packages/eval/src/protocol.ts`. Pin the label file's actual last-change
   commit `c57b3822ac5a53bbac21f94eb1183e99f685d823` and SHA-256, plus the
   signal cache commit `23e37ada55aca1b073020d576f36ff7517df6db6` and
   SHA-256; both hashes verified against the Git objects read-only. Fixed
   70% train, seed 20261204, label classes, unclear exclusion, score
   threshold objective and interval method before evaluation. Temporal
   grouping uses actual launch slots, never outcome capture or label time;
   same-slot launches are indivisible. The secondary allocation
   stratifies by verdict and source cohort and hash-ranks IDs within each
   stratum. No score or availability-driven allocation.
2. Created the [derived, ID-only split file](../../data/eval/split-ids.json)
   once. Protocol and split hashes are pinned by tests; runner verifies
   deterministic membership against the frozen file and uses that file for
   evaluation. Explicit initialization uses exclusive creation and cannot
   overwrite it. **No launch slots exist for any of the 282 labels in the
   checked-in corpus.** All 282 are accounted for as excluded in the
   primary temporal partition; threshold/metrics unavailable. No time
   proxy, relabelling, network retrieval or synthetic substitution.
   Stratified partition: train 194 labels (147 rug, 32 unclear, 15 survivor);
   test 88 (66 rug, 15 unclear, 7 survivor).
3. Implemented offline evaluation for the three historical holder-signal
   methods supported by the pinned cache (raw top-ten-owner share,
   monotone inverse owner count, unchanged binary OR rule). Reuse
   `thresholdForF1` (maximum training F1 subject to precision >= 0.5,
   higher threshold on tie, null disables flags). Each threshold selector
   receives only its training rows. No held-out threshold search or
   sweep, and selected operating points are evaluation-only. Compute
   confusion matrix, precision, recall, specificity and balanced accuracy.
   Wilson nominal 95% intervals, and balanced accuracy via averaged 97.5%
   component Wilson bounds (Bonferroni nominal joint 95%); undefined rates
   are null. Absent training and disabled threshold statuses differ.
   Unmeasured signals and unclear outcomes are never treated as negatives.
4. Generated the [dated report](../eval/holdout-2026-12-04.md) and
   aggregate-only [machine-readable companion](../eval/holdout-latest.json).
   They account for every label, cohort and missing feature. 213 rug /
   47 unclear / 22 survivor; 235 decidable, 172 with usable holder
   signals (158 rug / 14 survivor), 63 missing. Stratified scored train:
   119 (108 rug / 11 survivor); scored test: 53 (50 rug / **3 survivor**).
   The test metrics are retrospective associations subject to historical
   label bias, post-outcome feature timing (cache has no per-row timing),
   prior pooled exploratory exposure, cohort dependence and nonrandom
   missingness. Temporal metrics are all unavailable. Authority-based and
   other methods without pinned scores are not estimated. No completed
   blind human audit or activity-matched placebo comparison. The report
   says **not a production accuracy claim**.
5. All evaluated signals are `not-calibrated`; none are probability
   outputs, so no misleading reliability table or Brier score.
6. ModelCards read the latest generated aggregate companion relative to
   the module. Validation projects immutable counts, decisions, ratios
   and intervals, rejecting invalid or point-only results. Exact method
   cards `eval.holderShare`, `eval.holderOwnerCount`, `eval.holderUnion`
   get their own result, not unrelated market-intel adapters. Missing
   or invalid report and unmeasured methods fail closed to null result.
   All cards retain `heldOutValidated: false`, `calibrationReference: null`;
   existing suppression of predictions unchanged.
7. Added 23 test registrations (22 ordinary plus one frontier TODO).
   Tests pin protocol/snapshot/split bytes; malformed protocol/label slots;
   strict chronology and equal slots; deterministic seed/source/verdict
   split; composition coverage; score adapters; hand-computed confusion
   metrics and intervals; zero-denominator/missing data; AUD-013 disabled
   fallback; duplicate IDs and an instrumented train-only threshold
   selector; current report reproduction and read-only failures on
   isolated corrupt copies of each input/output; ModelCard exact-method
   mapping, interval validation, immutable reports and missing artifacts.
   No existing test deleted, skipped, weakened or expectation changed.
8. Added `npm run eval:holdout` and `npm run eval:holdout -- --check`
   (after build, offline). Check mode verifies both pinned source hashes,
   split reproducibility and both report formats byte-for-byte, with no
   writes. Added it to the aggregate gate manifest and regenerated the
   verification index and all generated count/claim/frontier documents.

## Audit and frontier dispositions

Checked `docs/audit/FIX-STATUS.md` and `git log --oneline --grep AUD-013`
before using the existing search.

| ID | Disposition | Reason |
| --- | --- | --- |
| AUD-013 | Previously fixed (`42c5678`); remains fixed | Reused fixed search unchanged; new pipeline regression pins null threshold flagging nothing even at score one, separate from unavailable training. |
| Other audit IDs | Unchanged | No unrelated remediation or new audit closure. |

- [F15 / Q09](../frontier/README.md#f15-small-boundary-items): prospective
  observation windows, independent validation/calibration and approved
  evidence policy remain open. [Fail-closed ModelCard marker](../../packages/evidence/src/modelcard.ts);
  [FRONTIER-WORK F15 TODO test](../../packages/evidence/test/modelcard.synthetic.test.ts).
- [F14-17 / Q09](../frontier/compliance.md): public/provider-backed evidence
  source/retention/qualification is unapproved; this is offline research
  on already-checked-in data, not production/public evidence or prediction
  authority. No data acquisition, person attribution, inference of safety
  or publication policy changes.
- No change to existing [frontier TODO registry items](../frontier-todos.md)
  other than adding the F15 marker. F16 and F17 boundaries untouched.

## Files changed

- `config/eval-protocol.json`, `data/eval/split-ids.json` (derived IDs);
  `docs/eval/{holdout-2026-12-04.md,holdout-latest.json}` (generated aggregate reports).
- `packages/eval/src/{protocol,holdout,holdout-metrics,index}.ts`;
  `packages/eval/test/{holdout-protocol,holdout-metrics}.test.ts`.
- `packages/evidence/src/modelcard.ts`;
  `packages/evidence/test/modelcard.synthetic.test.ts`.
- `scripts/eval-holdout.mjs`, `scripts/check-all.mjs`, `package.json`,
  `docs/verification.json`, `docs/evaluation.md`, `docs/evidence.md`.
- Generated `README.md`, `docs/{architecture,claims,frontier-todos,package-index,state-of-the-project,verification}.md`,
  `docs/research/bark-map.md`; this handoff.

Protected-path inventory compared to all tracked/untracked edits: no
money-moving paths or explicit exclusions changed. F17 KEEP
`packages/runner/src/market.ts` untouched. No dependency, financial
computation, transaction construction, signing, real keys, secrets,
provider calls, UI, detector weights, label file or signal cache changed.

## Verification and counts

Baseline: [prompt 27's verified handoff](wave2-27-intelligence-developer-history-holders.md).
Affected eval/evidence build/tests passed: 181 registered, 180 pass, 1 TODO,
0 fail, 0 cancelled/skipped. The source count generator reports 2,330
top-level registrations (2,307 before); runtime counts include the twelve
existing loop registrations.

| Suite | Before | After |
| --- | --- | --- |
| Workspace (runtime registered) | 2,319 registered / 2,243 pass / 76 TODO / 0 fail | 2,342 registered / 2,265 pass / 77 TODO / 0 fail |
| System (included in workspace) | 38 registered / 38 pass / 0 TODO / 0 fail | 38 registered / 38 pass / 0 TODO / 0 fail |
| E2E offline | 19/19 | 19/19 |
| Aggregate offline gates | 27/27 | 28/28 |

Final exact runner command:

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

Final exact runner verification command exited **0**. All 28 aggregate
offline gates passed; the offline E2E harness passed 19/19 and the system
suite passed. Workspace runtime totals above use the verified prior
registration totals plus the 23 new registrations confirmed in the
affected suite (22 passed, one TODO).

## STOP notes

None. Missing genuine launch slots and historical observation timing are
reported as unavailability/limitations, not guessed. All edits coordinated
within this prompt; initial worktree clean and no external agent edits
present. No command failed three times. The initial documentation gate
was run before its new manifest entry was inserted; insertion and
regeneration corrected it. `git diff --check` passed.
