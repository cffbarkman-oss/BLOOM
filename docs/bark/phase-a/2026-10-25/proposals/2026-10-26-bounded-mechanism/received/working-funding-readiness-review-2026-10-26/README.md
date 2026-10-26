# Review of WORKING findings against first release funding and readiness
26 October 2026. Read-only review of private PR9 at `6bc8dffd9a1e067b353b2774513a8c5877c2a5e7`.

**The delivery assessment is substantive and preserves the approved release. Protection and settlement remain conditional, with no complete production mechanism qualified. WORKING has finished its authorized queue and stopped.** The next useful step is a bounded planning-only mechanism and delivery proposal, followed by a separate decision about implementation authority. Neither spend nor a new stage is approved here.

## Evidence inspected

[PR9](https://github.com/cffbarkman-oss/BLOOM/pull/9) is open, draft and unmerged. Its latest head is two documentation commits beyond the previous `9a06fb9` baseline. The new delivery assessment is the meaningful change; the earlier finite protection/settlement reviews are not new production results.

The live chat snapshot reports completed/idle, and the pinned task register corroborates 20 registered nodes with no active or ready engineering task. The original five-engineering-day/$0 new-spend boundary remains unchanged. Recorded aggregate effort, inference usage and cost are unknown; exhaustion of the authorized queue does not establish that exactly five days were consumed.

I inspected the canonical delivery assessment, feasibility response, protection/settlement findings, source comparison, entitlement report, cost matrix, independent review register and two independent review scripts. Thirteen remote artifacts are preserved under this package's evidence directory. Git blob identities, independent holder/entitlement script hashes and migration/entitlement result hashes match the recorded evidence. This review did not rerun code, execute vendor SDKs or independently test deployed mechanisms.

## Protection

**Accepted finite result:** the holder-source comparison at `f64c056` has an independent review by `phase_a_routed_review`: seven receipt tests and four additional corruption controls, with no remaining material source-comparison findings. The migration model at `79589e5` separately has accepted finite arithmetic/boundary evidence.

**Substantive finding:** native fee delegation is useful for fee handling, but the NFT owner retains broader principal and permission powers. A generic multisig/timelock does not itself enforce Bark's protected-principal policy. These are insufficient as the complete protection mechanism, not evidence that the protocols are defective.

**Unresolved:** a named restricted owner/controller or bounded original-enforcement design; both recipient branches; floor residuals; splits and successors; post-expiry restrictions; NFT transfer/delegate/owner/admin/upgrade paths; permitted migration destinations, minimum receipts and interrupted recovery. The source license distinction between program and client also remains an adoption dependency.

**Recommendation:** preserve protection Option 2 and Candidate A's 11% timed/25-hour plus 89% protected allocation, with no private principal release at expiry. Require a concrete authority matrix and escape-path analysis before a controller build. Reuse components only for the responsibilities their evidence supports. Do not substitute native locking, fee delegation, a protection flag or general multisig for the complete enforcement contract.

Evidence: [protection and settlement status](https://github.com/cffbarkman-oss/BLOOM/blob/6bc8dffd9a1e067b353b2774513a8c5877c2a5e7/docs/bark/phase-a/2026-10-25/launchpad/PROTECTION-AND-SETTLEMENT-STATUS.md), [named source comparison](https://github.com/cffbarkman-oss/BLOOM/blob/6bc8dffd9a1e067b353b2774513a8c5877c2a5e7/docs/bark/phase-a/2026-10-25/launchpad/HOLDER-AND-SETTLEMENT-OPTIONS.md).

## Exact creator settlement

**Accepted finite result:** candidate `cc052727516c853d2fd7beacb7e7062bae679930`, integrated at `6646dc4`, has independent acceptance by `phase_a_routed_review`: 18 supplied tests and seven independent groups, including 4,000 deterministic adversarial operations. The recorded review has no open material findings within its supplied-receipt accounting scope.

**What this demonstrates:** under the stated same-asset illustration, 0.272 native payment plus 0.028 funded top-up equals the 0.300 creator entitlement while preserving the other modeled allocations. An uncontrolled 0.3264 native payment fails that exact comparison. Unknown, partial and replay cases preserve liabilities in the model.

**What it does not demonstrate:** chain-authenticated receipts, actual earned-fee collection, funded production claims, enforceable recipient control, actual conversion, selected production rounding/carry or deployed security. The scripts explicitly operate on synthetic supplied receipts. Rejecting a fixture labeled “LP principal” is not authentication of real funding provenance.

**Recommendation:** preserve settlement Option 3 as primary and native payment plus exact funded top-up as fallback. Require one end-to-end account/asset/authority design for accrual → verified collection → segregation → exact liability → authorized claim → reconciled payment. Account for both buy/sell fee bases, token programs/decimals, residual ownership, prospective beneficiary changes and retained accrued claims. Tiny residuals must not silently become operating revenue; base-token fees cannot pay quote-denominated liabilities without qualified conversion. Fallback must count actual native receipts once and prevent double payment; it is not automatically activated.

Evidence: [entitlement report](https://github.com/cffbarkman-oss/BLOOM/blob/6bc8dffd9a1e067b353b2774513a8c5877c2a5e7/docs/bark/phase-a/2026-10-25/launchpad/ENTITLEMENT-QUALIFICATION.md), [independent review register](https://github.com/cffbarkman-oss/BLOOM/blob/6bc8dffd9a1e067b353b2774513a8c5877c2a5e7/docs/bark/phase-a/2026-10-25/CONTINUATION-REVIEW.json). Older “review required” prose in a preserved implementation report does not override the later exact-candidate acceptance, nor extend it beyond its stated scope.

## Delivery assessment

The [canonical assessment](https://github.com/cffbarkman-oss/BLOOM/blob/6bc8dffd9a1e067b353b2774513a8c5877c2a5e7/docs/bark/phase-a/2026-10-25/first-release-sequencing/2026-10-26/DELIVERY-ASSESSMENT.md) covers all seven requested assessment areas: scope/reuse, dependencies, effort, costs, acceptance, permissions and genuine remaining choices.

It preserves both launch paths, quick launch/studio, embedded and connected wallets, lifecycle trading, conditions/ladders/linked cancellation/partial fills, approved chart families and device split, progression, cashback/referrals, free creation assistance, charity/holder distributions, announcements/public chat/support and honestly unfunded boost review. Missing distribution adapters remain release dependencies. It preserves founding live history, separate $10,000 paper qualification timing and cumulative 15/30/60 cohorts with the unchanged mix and acceptance targets. I found no material scope reduction in this mapping. Exact requirement-to-code/build/test closure remains future work.

The seven-row estimate sums to **38–66 aggregate person-weeks**, defined there as **1,520–2,640 aggregate hours**, assuming compatible reuse and no major protocol/wallet redesign. Routine review/fixes are in the work rows; cross-component independent testing is separate. This is a low-confidence sizing scenario, not a measured GPT delivery forecast.

It **excludes original controller work, external protocol/wallet audit scope, provider/legal waits, staffing/recruitment and funded production qualification**. Therefore:
- It is neither a full-release budget nor an upper bound.
- It cannot be converted to a delivery date by dividing by agent count.
- It cannot be converted to actual GPT expenditure by multiplying conventional engineer hours by a wage.
- The earlier 3.5–6 engineering-day local slice remains a different, unactivated proposal.

Recommended refinements:
1. Keep the broad scope map, but add a requirement-level accepted/reuse/unbuilt/dependent register as the next bounded contract deliverable. Catalogue family labels are not completed test coverage.
2. Give controller and primary/fallback settlement qualification their own explicit deliverables, dependencies, estimate uncertainty and security evidence. An excluded critical-path item must not disappear from the funding request.
3. Preserve journal/recovery before separately admitted offline construction. The inspected high-level SDK createPool method reads configuration; unsigned is not necessarily offline. Require exact dependency closure, complete fixtures and transport/signing denial before later SDK execution.
4. Separate actual GPT/model/tool usage, runtime/infrastructure and human specialist costs. Track accepted output and review/fix effort rather than treating an agent as a full-time human engineer.
5. Map each deliverable and quote into the consolidated funding categories below, eliminating generic operating-cost assumptions once actual coverage is priced.
6. Include the latest local coverage approval and funding overview in the next explicit WORKING handoff. The inspected remote assessment preserves the earlier staffing requirements, but does not establish receipt of the new consolidated overview or today's hybrid-model approval.

## Reconciliation with funding and readiness

| Consolidated category | What WORKING adds | Still unresolved |
| --- | --- | --- |
| D — delivery / qualification | Complete scope mapping and conditional 38–66 person-week engineering scenario | Actual GPT cash usage, controller scope, specialist review, qualification, fixes and remaining onboarding cost |
| O — recurring operations | Detailed cost drivers for orders, services, free AI, localization and operating roles | Qualified providers/usage, hybrid coverage offers, roster, calendar and recurring budget |
| W — setup / settlement working cash | Actual configurations and receipt/funding dependencies identified | Account quantities, payer, refundable deposits, collection/claim/conversion timing and cost |
| R — additional compensation | No new loss/exposure evidence establishing a reserve | Exposure model, selected reserve method/amount, source, replenishment and access |
| J — incremental incident response | Required technical/review/support functions retained | Surge cost beyond ordinary funded capacity and retainer inclusions |
| C — backing shortfalls on owed funds | Models conserve synthetic liabilities; no authenticated funding | Actual assets backing obligations; any real deficit |
| Q — other restricted requirements | No new binding financial commitment established | Applicable qualified collateral/deposit/capital requirements from responsible teams |
| A — accessible Bark funding | No actual funded balance established | Verified amount, ownership, restrictions, asset, access and payment authority |

The [consolidated funding overview](../first-release-funding-readiness-2026-10-26/README.md) remains accurate: Configuration A provisional; hybrid operating model approved; reserve architecture still recommended rather than newly selected; no defensible total funding requirement. The 2.669 per 1,000 contribution remains conditional and before operating costs. All source-model costs remain distinct from binding quotes or measured transaction costs.

Keep the 1bn supply ceiling, 200m net base/25k net quote curve targets, approved provider-aware recalibration, exact creator and other entitlements, protected principal and recovery rights. Direct-funded creation remains separate. No higher fee, reduced reward, compensation cap, new levy, customer order cap or scope cut is justified by these findings.

Support/moderation/incident and independent-review requirements remain unchanged. Actual operators, funded reserves, payment powers, production pricing, suppliers and public service commitments are unresolved. The 100 production rows/16 suites/280 coverage cells remain recorded as unrun/unsampled; that full-platform register still needs a traceable first-release subset, not a blanket requirement to finish all later products.

## Recommendation and smallest next decision

**Accept the delivery assessment as a useful planning baseline, with the refinements above. Do not treat it as production acceptance or approve the excluded expenditure by implication.**

The material blocker is now explicit: the authorized queue is exhausted, and neither a qualified complete mechanism nor a concrete costed new-controller proposal has been delivered. Waiting for that recommendation under the exhausted queue will not resolve it.

The smallest useful future instruction is a **bounded planning-only contract and mechanism proposal**, using existing evidence:
- a named reuse candidate or explicit original-enforcement gap;
- owner/admin/upgrade/recipient authority maps and both-branch/residual/successor/post-expiry protection;
- exact primary/fallback funding and claims sequence, including rounding/conversion/double-payment conditions;
- failure/recovery and required independent security review;
- requirement-to-deliverable mapping for both launch paths;
- itemized known/assumed/unknown costs, actual GPT resource measurement plan and dependencies;
- exact requested permissions and limits for any later implementation or provider qualification.

This is a recommendation, not a dispatch. No need to repeat accepted source/arithmetic tests unchanged, reopen product directions, appoint operators or promise a release date. After that proposal, the owner can decide one concrete local implementation boundary separately from installs, provider tests, controller build, spend and release.

The delivery-monitor review is concluded by this assessment. The mechanism-monitor review is concluded as an **actionable authority blocker**, not as successful mechanism qualification. Retire that monitor after reporting these outcomes rather than keep polling an idle exhausted queue.

## Review limits and preservation

This is PROMPTS' review of pinned evidence and planning consistency, not a new independent security audit or rerun of WORKING's tests. No supplier contact, SDK execution, signing, deployment, merge, hiring, spend, expanded permissions or stage activation occurred. WORKING was not messaged or restarted. Earlier local planning/source documents remain unchanged; this report is a dated supplement.

[Evidence and verified hashes](EVIDENCE.json) · [Private PR metadata receipt](PR-RECEIPT.json) · [Validation](VALIDATION.json)
