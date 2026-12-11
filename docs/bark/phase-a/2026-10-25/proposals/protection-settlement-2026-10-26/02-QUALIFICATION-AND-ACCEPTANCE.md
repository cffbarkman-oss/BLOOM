# Qualification gates and acceptance cases

All tests below are proposed future work. Existing source/model reviews are reusable evidence for their exact reviewed scope, not results of these unrun mechanism tests.

## Gates

| Gate | Required output | Acceptance boundary |
| --- | --- | --- |
| Q1 Requirements and reuse | Map every approved right to a mechanism, account, authority and evidence item; bounded comparison of reusable candidates | Every required behavior covered or explicitly blocked. No “protected” flag or multisig procedure substitutes for enforcement. |
| Q2 Architecture and dependencies | Exact authority/funding diagrams, failure paths, source pins, dependency closure, source-use review and cost inputs | Reviewer can trace principal and reward control end to end. Any new controller has a separate proposal and authorization gate. |
| Q3 Local mechanism evidence | Under future authority, repeatable offline fixtures and admitted executable implementation tests | Demonstrate actual candidate behavior locally where possible. Mock outcomes are labelled; missing account fixtures fail closed; no hidden transport/signing. |
| Q4 Independent review | Frozen candidate, implementation tests, reviewer-designed adversarial cases, findings and closure | Independent acceptance is scoped to the exact candidate. No unresolved finding affecting approved rights may be hidden by a passing test count. |
| Q5 Controlled integration | Separately authorized chain/provider tests, deployed-version and authority verification, real collection/claims and recovery | Exact deployed environment and full configurations qualified. Network access, funds and signing require their own explicit permission. |
| Q6 Production readiness | Accepted security review, measured operating costs, funded obligations, named operators, final configuration and owner decisions | Qualification informs a release decision; it does not itself authorize release. |

Q1–Q2 are proposed engineering qualification deliverables, not newly dispatched tasks. Preparing this planning pack does not start them. Q3–Q6 require implementation/testing authority beyond today's instruction.

## Required protection cases

| Case | Expected result and evidence |
| --- | --- |
| Owner and delegate bypass | Attempts to remove principal, broaden permissions, approve/transfer ownership or redirect destinations fail at the actual controlling boundary. Record instruction/account/state evidence. |
| Both position branches | Verify restrictions on every actual recipient position, including residual units. The reviewed 1001-unit example allocates 890/110/1; no remainder is left under unrestricted ownership. |
| Expiry and successors | Test before, at and after the approved expiry, then split, transfer and successor scenarios. No private principal withdrawal becomes possible. |
| Upgrade and emergency authority | Demonstrate who can change executable policy, the limits of those powers and recovery if compromised or unavailable. An administrator or multisig must not be able to weaken existing rights. |
| Allowed migration | Verify approved destination/program/mints, net receipts, cost limits, price/fill effects and successor restrictions for curve and direct paths as applicable. |
| Failed or uncertain migration | Exercise partial/staged execution where applicable, interruption, expiry, duplicate submission and reordered confirmation. Principal is neither privately released nor double committed; recovery remains possible. |
| Routine fee collection | A fee collector cannot acquire principal powers through permission combinations, substituted accounts or arbitrary destinations. Revoke/rotate routine authority without losing beneficiary rights. |
| Service or signer loss | Test the actual allowed recovery/exit mechanism under unavailable UI, keeper, provider or routine signer. A promise of manual intervention is insufficient. |

## Required settlement cases

| Case | Expected result and evidence |
| --- | --- |
| Authentic collection | Bind source transaction/account changes to the correct asset, program, recipient and finalized outcome under the proposed finality rule. Reject fabricated, replayed or mismatched receipts. |
| Allocation conservation | Reconcile collected fees, restricted balances, payouts, costs and remaining liabilities per asset. Protect all other approved allocations; uncollected accrual cannot inflate spendable funding. |
| Rounding and minimum amounts | Cover zero, dust, boundary, maximum and repeated tiny trades. State floor/ceiling/carry policy explicitly and quantify its effect on exact entitlement and claim costs. |
| Buy and sell fee modes | Demonstrate which asset actually funds each obligation. Reject unsupported implicit conversion; qualify a conversion path separately if proposed. |
| Claim authorization | Only the entitled recipient or narrowly authorized destination can receive the payment. Account substitution, changed recipient and broad operator withdrawal attempts fail. |
| Retry and partial outcome | Unknown remains reserved until reconciled; failed/partial/confirmed outcomes update the actual delta once. Crash/replay and concurrency cannot double pay. |
| Insufficient funding | Preserve the liability and disclose delayed funding; never borrow protected principal or other entitlements or label the claim paid. |
| Fallback two-stream accounting | Reconcile confirmed native payments with funded top-ups for each entitlement, including late confirmations and partial outcomes. No duplicate reward or unauthorized clawback. |
| Recovery and mechanism transition | Preserve earned balances, already-paid amounts and pending reservations through restart, provider outage or a proposed mechanism change. |
| Full economic reconciliation | Reproduce the complete approved fee/allocation calculation with measured collection, claim, retry and infrastructure costs; report contribution before operations separately from profit. |

## Evidence record

For every case retain: requirement, candidate/build/source pin, account/configuration fixture or deployed identity, preconditions, inputs, expected behavior, actual result, asset/authority changes, limitations, reviewer and finding closure. Outcomes are not run, pass, fail or blocked; missing evidence stays not run or blocked.

Use one traceability table for both creation paths and both settlement candidates. Reuse accepted arithmetic and model tests without relabelling them as deployed tests. Add independent adversarial checks against actual enforcement, rather than only repeating implementation assertions.

## Completion decisions

- **Qualified for the tested environment:** all applicable obligations passed, exact scope and limitations retained.
- **Conditional:** identify the remaining evidence/dependency; no production-ready label.
- **Incompatible:** identify the violated right and candidate. Compare the approved fallback or another compatible implementation before proposing any product change.
- **Blocked by authority/resources:** specify the smallest concrete permission or costed decision needed. Do not treat blockage as a failed product requirement.

The release scope remains complete. A conditional curve or direct path cannot silently be dropped to declare success.
