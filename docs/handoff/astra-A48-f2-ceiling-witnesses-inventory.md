# A48 · F2 ceiling witnesses and recorded inventory

Date: 2026-12-07
Gate: G7
Commit: self
Disposition: pass-with-limitations — Both synthetic cohorts cover the required boundaries. The offline inventory admits zero native cases. G7 is pending external reviewer.
Assumptions-invoked: DECISION-Q01-CURVE-R, DECISION-Q01-FINAL-TRADE, DECISION-Q01-VENUE-UNITS, DECISION-Q01-VENUE-QUALIFICATION, DECISION-Q03-ROUNDING, ASSUME-Q03-SYNTHETIC-FEE-SHEET

A48 has no previous STOP or skip. The two regressions first failed on absent last-unit fills and the missing fixture scanner.

## Cohorts and inventory

Each path has one positive exact-output ceiling witness per policy. The existing scale-42 test pins the quote-unit residuals to 51/101 and 1/2. Two additional independent scripted observations per path each spend two quote units for one base unit. One leaves a one-unit inventory balance. The other consumes the last unit and meets the quote threshold exactly. The report requires these boundaries, an exact-cap graduation and one unused quote unit on a partial fill. Synthetic evidence uses the test profile and seeds 20261203, 1, 42, 314159 and 2147483647.

The exact default-cohort assertions increase from 120 to 121 final fills, from 40/40/40 to 40/40/41 across modes, and from 166/161 to 168/163 trade comparisons on DBC/LaunchLab. These increases account for the two added observations, one a bounded-exact-in graduation. All previous cases remain in the cohort.

Admission requires an exact fixture digest and independent evidence references for the same path, program, slot and signature in the reviewed case register. That register is empty.

The F2 runner inventories the capture and projection directories independently of its calibration fallback. The capture root is unavailable. The six projection files are third-party recorded devnet observations. Counts are per file and path. The identity-free account projection is unreconstructable on both paths.

| Path | Admitted | Unreconstructable | Wrong program | Wrong lane |
| --- | ---: | ---: | ---: | ---: |
| DBC–DAMM | 0 | 2 | 4 | 0 |
| LaunchLab–CPMM | 0 | 5 | 1 | 0 |

blocked: Native qualification requires a reviewed decoder and permitted execution evidence binding finalized intent, configuration, historical state, independently predicted integers and attributable effects. Supply the per-family boundaries, minima and reset evidence listed in docs/frontier/F2-QUALIFICATION.json.
blocked: G7 pending external reviewer. Compare against Sol's F2 oracle after rebase and obtain N7 independent review including a different model family and named qualified humans for fund-moving, authority and recovery boundaries.

## Files

The curve changes are in packages/frontier-curve/src/corpus.ts, test/fixtures/corpus.synthetic.ts and test/parity.synthetic.test.ts. The scan and its integration are in scripts/frontier/f2-inventory.recorded.mjs, f2-parity.synthetic.mjs and corpus-lane.recorded.test.mjs. The Astra resolutions, protected change row, frontier assumptions generator and generated registers track the findings.

## Verification

| Suite | Before | After |
| --- | ---: | ---: |
| Workspace registered / passed / TODO / failed | 4356 / 4217 / 139 / 0 | 4359 / 4220 / 139 / 0 |
| System | 82 | 82 |
| Offline E2E steps | 19 | 19 |

The full pre-commit verification passed on Node 22.23.5. One aggregate run reported a single unnamed workspace failure. A complete unchanged retry passed all 73 gates. The runner owns post-commit verification.

## Gates to register after rebase

The boundary and native-inventory regressions run under npm test. The offline report command is `node scripts/frontier/f2-parity.synthetic.mjs`. No network observation, signing or sending was involved.
