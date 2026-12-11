# A17b · F15 synthetic slices

Date: 2026-12-05

Disposition: pass-with-limitations — all three test-profile slices implemented. Deployment evidence, payment owners, recorded fill qualification and independent review remain open.

| Round-1 STOP at A17 | A17b disposition |
| --- | --- |
| Missing qualified action-pause layout stopped step 1. | Exercised versioned layout selection on an artificial account. Production still reports `pause-state-unknown`. |
| Payment-role work was never reached. | Tested three effective principals and revision-bound review. Approval and execution still throw for Q06. |
| No devnet quote-to-fill corpus. | Fitted and validated synthetic A10b cohorts. S80 intake runs on every calibration command. The paper label remains `reference-naive`. |

## Implementation and evidence

1. The frontier-solana internal registry binds executable hash and IDL version to account, owner, discriminator, length, action offset, mask and maximum slot age. Its default registry is empty. Only tests register artificial layouts. Drift, unknown bits, stale or future evidence, truncation and wrong account or owner yield unknown. Results carry `unqualified-synthetic`, `synthetic: true` and profile `test`.
2. The frontier-ledger internal rehearsal uses a fixture verifier scoped to role and immutable payment terms. It resolves aliases and rechecks prior attestations before subsequent review. Each proposal incarnation checks its generation and revision before accepting a witness. Revised amount, recipient or funding discards the previous witnesses. Restart discards the rehearsal and rejects old generation tokens. The model covers one in-memory proposal and same-process races. It issues no authorization or execution artifact. The existing recon stubs and sealed package exports remain in effect.
3. The calibration command validates A10b parity, then models the ratio of observed receipts to requested targets, separately by path and output denomination. The fixture clock advances one synthetic second per case. The first three seed blocks train the fit, with the remaining two blocks and SDK rows held out from second 360 onward. Each window needs at least two usable rows and 90% paired target/outcome coverage. Rejections have zero measured receipt. Missing targets or outcomes stay in the coverage denominator. Integer predictions round down. The internal report computes the maximum absolute held-out error in receipt units. That statistic measures only this fixture window. It has no publication path into paper results.
   Both paths had 240 usable training buys and 24 usable training sells. Each held-out sell cohort had 16 usable assignments. LaunchLab held-out buys had 160 usable assignments out of 160. DBC held-out buys had 160 out of 165 because the five SDK inputs lacked positive receipt targets.

4. The F2 and F15 scripts share the S80 reader. It discovers all four candidate program directories, validates manifests and records, and keeps recorded candidates out of synthetic training and validation. S80 v1 provides classification and balance observations but lacks a bound quote and historical state. This checkout has zero recorded candidates. The command emits only a `synthetic-calibration-report`.

assumptions-invoked: ASSUME-Q01-CANDIDATE-PATHS, ASSUME-Q03-ZERO-FEE-PLANNING, ASSUME-Q06-UNASSIGNED, ASSUME-Q09-NO-CALIBRATION-SOURCE

A10b seeds are 20261203, 1, 42, 314159 and 2147483647. Other tests use deterministic fixtures. Fixture-funded payments and credits prove mechanics only. All new observations are offline synthetic test-profile results and supply zero G7/G8 evidence. Runner-reported devnet balance is zero. No transaction was sent.

## Open items

blocked: G7 pause binding requires a licensed layout tied to the executable, IDL, accounts and action with paired finalized devnet pause and unpause evidence.

decision-needed: Q06 Who owns assessment, preparation, approval and independent execution, and which funding and escalation policy applies?

blocked: G8 payment qualification requires verified operational principals, independent execution, durable cross-process replay and race controls, authorized funding and matched finalized per-obligation reconciliation.

blocked: G7 calibration admission requires permitted timestamped quote-to-outcome records, with matched intent, fees and historical accounts, representative partial, missing and adverse outcomes, and independently reviewed held-out coverage and validation. S80 v1 candidates alone cannot establish those facts.

blocked: G11 requires a different person or model to review each slice, including G7 decoder and G8 payment controls, before qualification.

## Files and verification

The three internal implementations and their matching synthetic tests are under `packages/frontier-solana` (pause), `packages/frontier-ledger` (payment-review) and `packages/frontier-curve` (calibration). The report and shared intake are in `scripts/frontier/f15-calibration.synthetic.mjs` and `scripts/frontier/recorded-candidates.mjs`. Associated changes cover the F2 report caller, protected-change row, privacy map, three package READMEs, assumption generator and generated count, index, review-surface and status files.

| Suite | Before registered / passed / TODO / failed | After registered / passed / TODO / failed |
| --- | --- | --- |
| Workspace runtime | 3845 / 3710 / 135 / 0 | 3850 / 3715 / 135 / 0 |
| New F15 regressions | 0 / 0 / 0 / 0 | 5 / 5 / 0 / 0 |
| System | 76 / 76 / 0 / 0 | 76 / 76 / 0 / 0 |

Reproduce with `node scripts/frontier/f15-calibration.synthetic.mjs` after the build.

The runner verification chain from `npm ci` through `npm run check` exited 0, including all 19 offline end-to-end steps and 58 repository checks. The five focused regressions passed. The F15 report command exited 0 and reproduced the same report on rerun.
