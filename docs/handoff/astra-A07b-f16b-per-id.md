# A07b F16 part two

Date: 2026-12-05

Disposition: stop — AUD-044 requires changing an existing test's required verdict for an identical input.

| Round-1 STOP | A07b handling on 213eff7 |
| --- | --- |
| AUD-050 requires Q03 | A synthetic characterization pins every field. For a gross fee of 10,000 lamports at 95, 30 and 10 bps, the current result assigns 9,960 to protocol, 30 to creator and 10 to referral, labeling 9,865 as dust. Q03 remains open. This item did not trigger the hard STOP. |

decision-needed: Q03 For AUD-050, which amount is the rate basis and who owns the residual? An owner-approved entitlement example is required. The characterization exercises the legacy helper only. Its requested non-test fence is still outstanding.

blocked: AUD-044 requires token-program attribution. The existing test “a token-program rejection is a honeypot” supplies only instruction index 3 and custom code 6001. It requires reverts, a positive honeypot flag and high severity for that input. An offline assertion requiring unknown for that same input failed. Resumption requires authorization to revise that specific test contract and a positive case with verified program and instruction context.

blocked: G8 requires independent frontier security review, external auth and binding review and Q02 before activation. Synthetic tests supply no qualification evidence.

assumptions-invoked: none

## Implementation and evidence

| ID | Source and test | Result |
| --- | --- | --- |
| AUD-029 | packages/auth/src/binding-store-file.ts and packages/auth/test/persistence.synthetic.test.ts | Stage issue, confirm and unbind against a candidate snapshot. Publish after successful rename. Failed issuance produced ENOENT and previously left a pending challenge in memory. Regression now checks both current and reopened state. |
| AUD-184 | Same file store and synthetic suite | A directory read previously initialized an empty store. EISDIR now propagates. The existing corrupt-JSON recovery test still requires automatic recovery. |
| AUD-043 | packages/simulate/src/honeypot.ts and packages/simulate/test/result.synthetic.test.ts | Missing execution evidence previously returned sellable. Explicit null is now required. |
| AUD-044 | packages/simulate/test/honeypot.test.ts | Hard STOP at the existing test on line 32. No attribution change. |
| AUD-050 | packages/launch/test/fee-basis.synthetic.test.ts | Characterized the legacy arithmetic. No rates selected. |

After the hard STOP, AUD-048, 049, 073, 086, 087, 099, 102, 103, 104, 105, 110, 111, 112, 114, 126, 149, 168 and 183 remain at their incoming dispositions. The changes above do not establish atomicity across processes, domain separation, a Q02 binding fence or an F4 submission fence.

The audit status table, generated OPEN register, protected-change digests, auth threat model and privacy map record the changed surfaces. The assumption generator, handoff index, frontier status and package/test count inventories record this run.

Evidence consists of offline test-profile synthetic data. Three regressions failed on the original code and passed after the fixes. The fourth test characterizes existing behavior. No property seeds or chain observations. The runner reports 0 devnet SOL. G7 and G8 remain open.

## Verification

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 3,802 / 3,667 / 135 / 0 | 3,806 / 3,671 / 135 / 0 |
| System | 76 / 76 / 0 / 0 | 76 / 76 / 0 / 0 |

Item command: `node --test packages/{auth,simulate,launch}/dist/test/*.synthetic.test.js` (Bash). All four passed.

The runner verification sequence exited 0 on Node v22.23.5, including clean install, build, typecheck, workspace and system suites, all 19 offline end-to-end steps and all 58 repository gates.
