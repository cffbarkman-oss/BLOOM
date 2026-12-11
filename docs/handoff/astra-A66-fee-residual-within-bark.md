# A66 · Fees on trade notional and earned claims

Date: 2026-12-07

Gate: G3 (AUD-050)
Disposition: pass-with-limitations — Test-profile notional splitting, reviewed quotes and claim carry-forward are covered. The legacy recon cutover and external qualification remain open.
Assumptions-invoked: ASSUME-Q03-SYNTHETIC-FEE-SHEET, DECISION-Q03-EARNED-CLAIMS, DECISION-Q03-ROUNDING

blocked: scope grant packages/launch/test/fee-basis.synthetic.test.ts (AUD-050). Its registered deep equality requires 9,865 units of dust on the bare bigint input. Grant that file and authorize migrating its characterization to retire the collected-fee signature.
blocked: Fee-sheet approval requires signed-off rates, Bark's allocation and destination. The provisional 0.68% supplies no release authority.
blocked: G3 pending external reviewer. Compare wave4-137/139 after rebase and obtain two independent reviews, including a non-GPT reviewer, plus a qualified named human for the fund-moving boundary.

| Earlier work | A66 handling |
| --- | --- |
| A07 stopped on Q03. A07b/c characterized the legacy recon split. | The explicit trade-notional input selects option B. The test-only bare bigint still exercises the historical calculation. |

For a notional of 10,000 lamports and rates of 95, 30 and 10 bps, the new split charges 135 lamports and discloses zero residual. The new F3 quote prices all legs on one notional, binds the disclosed residual to the review digest and refuses a positive residual without a Bark service allocation. Ceiling and sequential strategies remain in the comparison kit. All effectful profiles remain fenced.

F5 checks a matched trade's creator amount against the floored notional rate before recording rights. Its existing lot accounting preserves fractional legacy earnings. A 32-period synthetic fixture closes every period, replays each earning and tests two independently accrued one-unit rights per period. Both become reservable at the payout minimum. The fixture supplies its own backing and proves mechanics only.

The launch regression initially failed compilation on the explicit notional input. The reviewed quote initially returned no residual disclosure. The ledger initially lacked the matched trade witness. The launch characterization assertions remain in place. The conflict-recovery test previously reconstructed its historical inputs from the then-current quote. It now supplies the original synthetic V1 fee rows, grant digests and reservation fingerprint. The independently pinned checkpoint anchor, conflict projection, replay and dispute assertions are preserved. Added assertions reject a legacy checkpoint paired with a Q03 grant and reject fresh consent from a historical review. The calculation exhausts all 10,000 notional residues for the recon rates. New tests are deterministic and use no random seeds.

Files include the granted launch fee, config and test files, the F3 guard, terms, quote, waterfall, store and tests, the F5 session, trade-earning validation and history tests, the frontier document generator and generated fee note, the [qualification manifest](../frontier/F3-QUALIFICATION.json), the scope, protection and resolution registers and generated indices.

## Verification

| Suite | Before (registered / pass / TODO / fail) | After |
| --- | --- | --- |
| Workspace tests | 4224 / 4085 / 139 / 0 | 4227 / 4088 / 139 / 0 |
| System | 82 | 82 |
| Offline end-to-end | 19 steps | 19 steps |

Gates to register after rebase — Q03 regressions run under npm test. Evidence is synthetic in the test profile. The runner owns post-commit verification. Commit: self.
