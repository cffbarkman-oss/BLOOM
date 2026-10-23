# Acceptance status and next decision

## Review result

This bounded review is complete as a feasibility assessment. Provider qualification is not complete. Source-supported features, observed deployment presence, documented conflicts and unavailable evidence are distinguished in the [instance matrix](INSTANCE_ASSESSMENT.json). All 19 original instances remain disabled. There are no provider integration-test passes.

## Acceptance cases

| Case | Current evidence / remaining proof |
|---|---|
| Q01 signed-plan changes | Specified only; no Bloom verifier exists |
| Q02 duplicate/expired/uncertain actions | Specified only; transaction/intent reconciliation still needed |
| Q03 supply and buffer | S1 finite-segment clamp source-supported; exact integers/vesting/global bridge accounting untested |
| Q04 swap rounding | Provider arithmetic inspected selectively; no complete numerical/transaction equivalence test |
| Q05 endpoint/overshoot | S1 partial-input transfer source-supported; retries, concurrency and accumulated rounding untested |
| Q06 net migration | Native fees/locking documented; exact receipts and opening price unproven |
| Q07 keeper failure | Provider dependencies identified; fallback authority and recovery not qualified |
| Q08 direct pool | Existing provider primitives plausible; initialization race and deposit/residual evidence absent |
| Q09 fee ledger | Earlier analytical model retained; actual provider configuration and recipient rounding not validated |
| Q10 reward settlement | Specified only; no replay/correction proof |
| Q11 admin bypass | External fee controls and DAMM delegates identified; complete deployed authority graph absent |
| Q12 allowed core migration | Custom controller required; native-lock limitation identified, no successful rights-preserving transfer proven |
| Q13 lock incompatibility | Permanent-lock conflict established from documented behavior; DBC timed-lock restriction source-supported |
| Q14 vesting/creator buy | Required variant retained; caps/schedules unselected and untested |
| Q15 cross-chain partial completion | Coverage documented; no Bloom route, peer configuration or recovery acceptance |
| Q16 stale quote/reorg/fee change | Read observations pinned to block; no finality/recovery acceptance |
| Q17 abandonment/recovery | Specified only; principal versus earned-fee rules retained |
| Q18 identity and decimals | Published dependencies captured; Robinhood candidate decimal reads obtained; all-chain binding incomplete |
| Q19 external fee bypass | Bloom interface fee cannot be assumed collectible on all external volume; no enforcement/revenue proof |
| Q20 device/profile/community | Product requirements retained; outside provider qualification and not implemented |
| Q21 cost and latency | No deployment, gas estimate, paid infrastructure quote or measured end-to-end SLA; exact costs remain open |

## What remains a product decision

One immediate decision merits owner attention: **when should protected core liquidity become movable to a replacement pool?** This is not permission to withdraw it privately.

| Option | Meaning | Consequence |
|---|---|---|
| 1. Immediately after graduation | Whole-core replacement must be possible from the outset, subject to Bloom's protections | Reject native paths with mandatory immobilization; likely requires more custom Solana curve/escrow work |
| 2. After a disclosed, bounded native lock — recommended for feasibility planning | Accept a provider-required finite lock; once it ends, the protected controller can move the core only into an approved protected successor | Keeps Meteora's native curve viable for qualification; emergency whole-core migration is unavailable during the lock |
| 3. Permanently immovable core | No migration of the locked principal, even to another protected pool | Broadens native-lock options but removes an approved maintenance capability; not recommended |

Option 2 has **not** been selected in this review. Exact duration, fraction, recovery behavior during the lock and configuration must be presented together, not silently set to an arbitrary number. The fraction already unlocked must still sit behind the same protected controller. Lock expiry must never permit a creator/admin withdrawal. If provider execution cannot satisfy the rest of the specification, this option does not force vendor selection.

## Recommended engineering direction

Keep the current net outcomes and protections. Prefer narrow external EVM curve/escrow plus a protected position holder over a custom pricing hook until a demonstrated requirement justifies hook complexity. Retain direct pools as independently qualified paths. Compare v4 on HyperEVM against HyperSwap using actual costs, routing, control surface and source/deployment evidence. These are review recommendations, not owner-approved substitutions or implementation authorization.

Group the remaining work into three deliverables rather than further small policy decisions:

1. **Resolve the liquidity-mobility decision and quote assets.** Present concrete S1 native-lock configurations and stablecoin/native-quote implications without changing preset economics.
2. **Produce an implementation-readiness package.** Include exact code/dependency versions and licenses, authority map, integer parameters, costs, acceptance environment, security review scope and a narrow delivery sequence. Qualify the most uncertain Solana and Robinhood behavior first while keeping all eight networks and both routes as milestone obligations.
3. **Only after build authorization, obtain execution evidence.** Local/provider test environments, exact-output comparison, controlled migration, malicious-admin cases, bridge failure/replay tests and independent review precede production activation. A limited spike is implementation and is not authorized by the current review.

No paid model evaluation is needed to resolve deterministic token/pool accounting. The broad model-routing experiment remains scheduled for representative product workflows. There is no basis here for a precise engineering duration or audit price: provider version gaps and the mobility choice materially affect both. Do not sell the review's theoretical fit as a launch date or profitability guarantee.

## Preservation and authorization

This turn approves review of the prior specifications. It does not choose a new vendor, lock duration, final price, quote asset, code deployment or budget. Source and mirror docs are preserved locally with hashes; remote commits and backups remain unverified. No provider outreach, funded account, key use, SDK installation, source compilation, product feature implementation or transaction occurred. Read-only RPC and public-source research were performed. AstraSol and CONTROL remained untouched.
