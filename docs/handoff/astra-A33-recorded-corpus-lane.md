# A33 · Recorded third-party devnet parity and calibration

Date: 2026-12-06

Disposition: pass-with-limitations — both offline reports retain every observed row. The available captures lack reconstructable pool state and bound quote/outcome pairs.
Gate: G7 (qualification stays open)
assumptions-invoked: ASSUME-Q01-CANDIDATE-PATHS, ASSUME-Q01-CONFIG-A, ASSUME-Q01-GRAD-CROSSING, ASSUME-Q01-QUOTE-ASSET, ASSUME-Q03-ZERO-FEE-PLANNING, ASSUME-Q09-NO-CALIBRATION-SOURCE

| Previous limitation | A33 handling |
| --- | --- |
| A10b lacked matched executions for both paths. | Revalidated the four S101 manifests and all 423 members. F2 reports transaction-level observed integer deltas and a reconstruction disposition for each member. |
| A17b lacked timestamped quote-to-outcome evidence. | F15 reports recorded coverage independently of its four synthetic cohorts. No held member or A09b fixture supplies a bound pair. |

## Results

The [coverage report](../recorded-corpus.md#a33-f2-parity-and-f15-calibration-coverage) includes the S101 per-path, class, direction and mode counts, thresholds, invocation and fallback semantics. All four held manifest checksums matched S101. Both report commands read the hold offline and produced identical recorded rows. DBC–DAMM has 318 observations (one create, 317 unknown). LaunchLab–CPMM has 105 unknown. All 423 are unreconstructable. The verification joined every output back to its manifest member and independently recomputed all 2,269 matched account balance deltas. Each engine/adapter comparison remains null. Both paths have zero admitted pairs, zero Bark-controlled progress and the full 100/20/30 deficit.

The empty in-tree corpus falls back to two hand-checked A09b recorded LaunchLab instructions. The offline regression verifies their exact amount and limit, finalized transaction locators, direction coverage, lane rejection by both synthetic consumers, missing predictions, and qualification deficits. Their legacy projections omit the signature and retain the transaction hash and finalized slot/index instead. S80 rows include the full signature. Both sources carry capture time, program, slot and versioned decoder provenance.

Evidence labels are recorded=true, synthetic=false, devnet, third-party. The evaluator runs offline in the test profile. The candidate-path assumption guards the A09b decoder. The other assumptions apply to the existing synthetic siblings, which use seeds 20261203, 1, 42, 314159 and 2147483647. A33 introduces no new assumptions, seeds, funds or random trials. The raw S101 files remain in their restricted hold. No network read, signing or sending was required.

blocked: corpus size — no S101 member is admitted to Git. Reproducing the manifest run elsewhere needs a permitted, integrity-checked capture artifact with scoped signature/digest review and approved third-party retention terms.
blocked: recorded F2 replay — supply execution-bound historical configuration, pool and fee state, intent, deployment bindings and attributable post-state for each fill. Aggregate token balances and discriminator witnesses cannot initialize the A02c policies and A10b adapters faithfully.
blocked: recorded F15 admission — supply permission-reviewed timestamped quotes paired to attributable outcomes for the same execution, direction, mode and denomination. Current capture formats contain no such pair.
blocked: G7 qualification — requires independent Sol review of lane separation, Bark-controlled executions across the §5a thresholds, boundaries and resets, and reviewed deployed configuration and effects.
decision-needed: Q01 Which provider path and pinned configuration family does the owner select?

## Verification and files

The shared offline evaluator and its regression live under `scripts/frontier/corpus-lane.recorded*.mjs`. Both report commands use the manifest reader in `scripts/frontier/recorded-candidates.mjs` and the recorded admission check in `packages/frontier-curve/src/corpus.ts`. The workspace test command, privacy inventory, protected-change row, coverage document, assumption generator and generated registers accompany them. Existing test expectations are unchanged.

| Suite | Before registered / passed / TODO / failed | After registered / passed / TODO / failed |
| --- | --- | --- |
| Workspace | 3979 / 3845 / 134 / 0 | 3980 / 3846 / 134 / 0 |
| System | 76 / 76 / 0 / 0 | 76 / 76 / 0 / 0 |

The full Node 22 pre-commit chain exited 0, including clean install, build, typecheck, workspace and system suites, all 19 end-to-end steps and the aggregate repository check. Both commands also passed with the default examples and with the held corpus. Non-test profile probes refused before reporting. The runner owns the commit and post-commit check.
