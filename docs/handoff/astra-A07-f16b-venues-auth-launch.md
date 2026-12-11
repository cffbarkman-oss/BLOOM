# A07 venue, auth and launch remediation

Date: 2026-12-04

**Disposition: STOP — AUD-050 requires a Q03 decision on the basis for recipient entitlements.**

At base `f9dd04d`, LaunchConfig defines the protocol, creator and referrer rates in basis points of each trade. The public splitFee function accepts an already collected gross fee and applies those rates again. With a 10,000 lamport fee and rates of 95, 30 and 10 bps, every division is exact, yet the result labels 9,865 lamports as rounding dust and credits them to the protocol. Conservation alone would accept that distribution. [Audit evidence](../audit/2026-12-AUDIT.md#aud-050--fee-split-reports-almost-the-entire-fee-as-rounding-dust)

The existing test “rounding dust is assigned to the protocol, never lost” explicitly requires 101 lamports of dust on a gross fee of 101, with rates of 0, 33 and 33. Normalizing the two equal positive rates against their sum would give each recipient 50 lamports and leave one lamport. Treating the input as trade notional would change the function's contract and the total collected. Q03 must establish the rate basis and disposition of the residual before either interpretation can serve as the entitlement oracle. The synthetic fee sheet supplies no decision for historical callers. [Launch regression](../../packages/launch/test/launch.test.ts)

## Review and outstanding work

The STOP occurred during contract review. A07 made documentation and registry changes only. F16 stays open for AUD-029, 043, 044, 048, 049, 050, 073, 086, 087, 099, 102, 103, 104, 105, 110, 111, 112, 114, 126, 149, 168, 183 and 184. Their individual dispositions remain in the [audit register](../audit/OPEN.md).

G8 requires independent frontier security review, external auth and wallet-binding review and Charlie's approval. Reviewers need per-recipient fee oracles, exact one-lamport and rate-unit cases, a lost-response transport test proving single submission and an unresolved-effect fence, and tests for missing or conflicting simulation evidence. Binding review needs proof of single use, domain and principal separation, durable challenge consumption and rejection of uncertain storage or time evidence. [Auth threat model](../audit/AUTH-THREATS.md)

Applicable assumptions are ASSUME-Q02-EXTERNAL-WALLET and ASSUME-Q03-SYNTHETIC-FEE-SHEET. A07 invoked neither. Q02 binding policy and Q03 fee policy are pending. A07 added zero tests and ran no new property campaigns or seeds. Devnet transaction evidence is unavailable at the runner-reported balance of 0 SOL. There are no signatures or explorer links.

## Verification

The preceding handoff recorded 2,625 registered workspace tests, 2,539 passing, 86 TODO and zero failures.

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 2,625 / 2,539 / 86 / 0 | 2,625 / 2,539 / 86 / 0 |

All 44 system tests and all 19 offline end-to-end steps passed. A separate offline assertion against the compiled splitFee reproduced AUD-050 at this ref. It expected zero rounding dust for the audit's exactly divisible example and failed with 9,865 lamports. The audit-status generator reported 187 findings and zero disposition changes.

The runner verification sequence exited 0, including npm ci, build, typecheck and the aggregate repository check. The generated handoff index, assumption register and its generator record the Q03 stop.
