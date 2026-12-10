# A25 · F11 measurement integrity

Date: 2026-12-06

Gate: G8 (F11 measurement only)

Disposition: pass — F13-ASTRA-004, 005 and 006 are fixed pending independent review.

Assumptions-invoked: ASSUME-Q04-NONE

This is the first A25 implementation. Each original Markdown reproduction failed on the runner base before edits. The reverse transaction lookup was absent, the profile was undefined, and the fee units had no explicit runtime type check. All three reproductions now pass.

| Finding | Change and regression evidence |
| --- | --- |
| 004 | The report checks both transaction identity and finalized slot/index before occurrence deduplication. Repeated deliveries and multiple events in one transaction share a position. A missing, conflicting or multiply claimed match produces typed issue rows and an incomplete verdict. Contradictory positions also withhold the opening metrics. The legacy fixture has no intent signatures, so its independent cohort and buy-flow measurements remain available with an incomplete verdict. |
| 005 | Report schema 2 records the execution profile from the assumption gate, synthetic cluster, null genesis hash, offline adapter version and RPC baseline lane. Detached opening, cohort, comparison, attempt and issue records carry provenance. The report is frozen. The CLI validates provenance through JSON serialization. Offline runs under test, localnet and devnet profiles verify the labels. |
| 006 | Hypothetical fee units and ceiling units require bigint in the inclusive u64 range. Both decimal fields require bigint from 0 through 255. Malformed synthetic fee evidence raises InvalidFeeEvidence with the field name. Replay and report tests exercise each field and exact endpoints. |

The old opening assertion required the exact observed status, 10 units, HHI 19/50, top share 4/5 and one ordered pattern. The new assertion requires the same values plus the exact synthetic provenance on the detached opening result. The legacy permutation and duplicate-delivery property retains 100 runs on each seed 20261203, 1, 42, 314159 and 2147483647. The new regressions are deterministic.

All evidence is synthetic offline simulation. No devnet transaction evidence is available. The gate tests exercise each planner option, the instruction-data entry point and the F11 package flag. Q04 and independent G8 review remain prerequisites for control activation. Sol owns the independent reproduction rerun.

## Files and verification

Implementation and tests are in `packages/frontier-solana/src/{measurement,conduct}.ts`, `test/conduct.test.ts` and `test/measurement.synthetic.test.ts` in that workspace. The report command is `node scripts/frontier-f11-measurement.mjs`. The F13 register, protected-change approval, privacy data map, assumption generator and generated inventories record this change.

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Frontier Solana | 12 / 12 / 0 / 0 | 16 / 16 / 0 / 0 |
| Workspace runtime | 3,951 / 3,817 / 134 / 0 | 3,955 / 3,821 / 134 / 0 |
| System | 76 / 76 / 0 / 0 | 76 / 76 / 0 / 0 |
