# A63 · Config A reserve policy R

Date: 2026-12-06

Gate: G2
Disposition: pass-with-limitations — Config A uses R and both synthetic adapters require exact initialization disclosures. Native evidence and independent review remain outstanding.
Assumptions-invoked: DECISION-Q01-CURVE-R, DECISION-Q01-FINAL-TRADE, DECISION-Q01-VENUE-UNITS, DECISION-Q01-VENUE-QUALIFICATION, DECISION-Q03-ROUNDING

blocked: Native qualification for Meteora DBC requires a pinned deployed interval configuration and coherent executed buy, sell, final-fill and net migration evidence, including deductions.
blocked: Native qualification for Raydium LaunchLab requires a pinned deployed virtual-reserve configuration and coherent executed trade, threshold and successor deposit evidence.
blocked: G2 is pending external reviewer. Compare the wave4-136 oracle after rebase and obtain two independent reviews, including a non-GPT reviewer and qualified named human coverage for the applicable money boundaries. The oracle diff supplies evidence only.

| Previous result | Handling |
| --- | --- |
| A02 stopped at Q01/O3. A02c retained two candidate reserve policies. | The scoped owner decision selects R. The explicit integer strategy and its differential vectors remain available for comparison. |

The guarded internal Config A engine uses reduced fractions for virtual reserves and bigint atoms for inventory and backing. Each adapter recomputes its disclosure on submission. The record binds the path, configuration, integer fields, effective reserves and signed differences. Admission applies only to the synthetic initialization. The package root and non-test profile fences retain their existing behavior.

The new regressions first failed to compile because the Config A entry point and both adapter qualification functions were missing. The cohort has six decimals on each side, one billion maximum supply, 200 million pool tokens and 25 thousand net quote. Deterministic enumeration covers initial buys of 1–64 quote atoms, sell-back and the final exact-output buy. The clean one-shot graduation lands on target. The round-trip histories end four quote atoms above it. The last-atom vector pays one quote atom to finish after buying all but one sale atom. Both adapter encodings have direct arithmetic assertions. Existing test expectations are unchanged.

Evidence is synthetic in the test profile. The new vectors use exhaustive bounded enumeration with no random seed. Existing F1 property seeds are 0, 1, 42, 314159, 20261203 and 2147483647.

Files include the Config A factory, engine, rational arithmetic, synthetic adapter configurations and qualification suite under packages/frontier-curve, the F1 policy comparison, curve design, qualification manifest, Astra resolution register, protected-change row and generated handoff registers. The [manifest](../frontier/F1-QUALIFICATION.json) enumerates evidence still required.

## Verification

| Suite | Before (registered / pass / TODO / fail) | After |
| --- | --- | --- |
| Workspace tests | 4222 / 4083 / 139 / 0 | 4224 / 4085 / 139 / 0 |
| System | 82 passed | 82 passed |
| Offline end-to-end | 19 steps | 19 steps |

The long F1 property run passed all 12 tests. Workspace verification caught a change in a pinned declaration during development. Separate internal modules preserve the engine and fill adapter declarations.

Gates to register after rebase — the disclosure and cohort suite runs under npm test. The runner owns post-commit verification. Commit: self.
