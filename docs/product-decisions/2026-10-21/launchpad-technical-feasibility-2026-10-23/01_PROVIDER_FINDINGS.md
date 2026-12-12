# Provider findings against the specification

Evidence levels: **source-supported** means inspected public code at a pinned commit; **documented** means provider documentation; **observed** means a read-only RPC result; **inference** means our architectural assessment. None means a deployed Bloom template passed qualification. Source pins and file fingerprints are in [SOURCE_PINS.json](SOURCE_PINS.json).

## Solana curve: Meteora DBC to DAMM v2 (S1)

### Fixed supply and endpoint

At commit `91e696eef6a3764157220f6c104f079b7830fc04`, `PoolConfig::get_swap_amount_with_buffer` takes the smaller of 125% of the tokens sold to graduation and the capacity of the configured curve. `get_base_token_for_swap` only sums configured segments; it does not extend the last segment to infinity. Creation validates increasing endpoints but does not require the last endpoint to equal the protocol maximum. See [config.rs, lines 1007–1035](https://github.com/MeteoraAg/dynamic-bonding-curve/blob/91e696eef6a3764157220f6c104f079b7830fc04/programs/dynamic-bonding-curve/src/state/config.rs#L1007), [segment accounting](https://github.com/MeteoraAg/dynamic-bonding-curve/blob/91e696eef6a3764157220f6c104f079b7830fc04/programs/dynamic-bonding-curve/src/params/liquidity_distribution.rs#L32) and [configuration validation](https://github.com/MeteoraAg/dynamic-bonding-curve/blob/91e696eef6a3764157220f6c104f079b7830fc04/programs/dynamic-bonding-curve/src/instructions/partner/create_config/process_create_config.rs#L560).

**Inference:** a curve ending at graduation can avoid the extra 25% inventory requirement. This resolves the conceptual buffer question, not the exact numerical configuration. The earlier 799,599,198.396793 curve tokens plus 200,400,801.603206 migration tokens remains a real-number illustration. It is not a validated integer configuration. Token/quote decimals, rounded segment liquidity, actual migration base amounts and vesting must be solved together. At constant pre/post supply, the source permits no post-migration burn allowance; any rounding leftovers require a protected destination and disclosed accounting.

### Final buy

The source has a dedicated partial-fill path. It stops buying at `migration_sqrt_price`, recalculates fees on consumed input, checks minimum output and transfers only that consumed input. Unused input stays with the payer rather than becoming a platform refund claim. This fits the intended final-trade experience when explicitly selected. [Partial-input calculation, lines 631–756](https://github.com/MeteoraAg/dynamic-bonding-curve/blob/91e696eef6a3764157220f6c104f079b7830fc04/programs/dynamic-bonding-curve/src/state/virtual_pool.rs#L631), [slippage/debit bounds](https://github.com/MeteoraAg/dynamic-bonding-curve/blob/91e696eef6a3764157220f6c104f079b7830fc04/programs/dynamic-bonding-curve/src/instructions/swap/swap_partial_fill.rs#L8), [actual transfer](https://github.com/MeteoraAg/dynamic-bonding-curve/blob/91e696eef6a3764157220f6c104f079b7830fc04/programs/dynamic-bonding-curve/src/instructions/swap/process_swap.rs#L294).

Ordinary exact-input and exact-output routes are separate code paths. Do not assume an aggregator selects partial fill, accepts it, or handles minimum-output recalculation. A sell/buy sequence can accumulate integer rounding; final-price arrival alone is not proof that accounted quote reserves meet graduation. Concurrent last buys, exact endpoint, one-unit residual, retries and mint variants remain Q03–Q07 execution cases. We read source; we did not run it.

### Protected migration

Creation checks a minimum locked fraction one day after migration. Documentation specifies at least 10%, with finite vesting permitted. DAMM removal refreshes vesting and accepts only unlocked liquidity. Native permanent locks remain outside that withdrawable bucket. [DBC lock check](https://github.com/MeteoraAg/dynamic-bonding-curve/blob/91e696eef6a3764157220f6c104f079b7830fc04/programs/dynamic-bonding-curve/src/instructions/partner/create_config/process_create_config.rs#L821), [DAMM removal, lines 98–125](https://github.com/MeteoraAg/cp-amm/blob/5398b5c7c534de014091132da37c6478cce671a8/programs/cp-amm/src/instructions/ix_remove_liquidity.rs#L98), [provider migration rules](https://docs.meteora.ag/core-products/dbc/migration-and-liquidity).

A Bloom wrapper cannot bypass this lock. A feasible candidate is native finite vesting with both the locked position and initially unlocked fraction owned by Bloom's protected controller. After vesting, funds remain protected: expiry enables constrained pool replacement, never private withdrawal. Before expiry, the whole core cannot move. Partial migration must not be described as whole-core recovery. The exact schedule and this temporary limitation are not selected here.

If immediate whole-core mobility is essential, retain the requirement and investigate a custom Solana curve feeding DAMM v2 directly. That introduces substantial new financial code and security work; it is not a free configuration change. Never inflate supply, give admins a sweep power, or secretly abandon protection to make S1 pass.

### Fees and practical dependencies

Mandatory provider migration fees must remain in the model. Creator native allocation is an integer share of non-protocol fees, so arbitrary desired fee slices may require settlement through the protected fee ledger rather than a directly matching native percentage. Keep the proposed 0.68% curve charge and graduated 0.12% pool comparison as provisional. A fixed fee field does not prove net recipient income. Vesting setup and migration are distinct lifecycle states; a keeper is needed for progress, with supported retry and reconciliation. Published keeper coverage is not a Bloom service-level commitment.

## Solana alternatives: Raydium (S2 and S3R)

Current LaunchLab documentation expressly corrects older text: the entire supply is minted and mint authority revoked during initialization. It also describes partial input consumption. These are documented findings, not source verified here; the candidate LaunchLab repository request returned 404. Graduation requires the configured migration-wallet signer. [Instruction reference](https://docs.raydium.io/products/launchlab/instructions).

Platform documentation describes graduated LP as a platform-owned locked Fee Key share plus a burned remainder. A Fee Key is a fee entitlement, not evidence of recoverable principal. Therefore S2 has **no demonstrated whole-core replacement path**, independently of its supply/fill improvements. Global fees, migration signer and selected CPMM config still need current account reads. [Platform configuration](https://docs.raydium.io/products/launchlab/platform-config).

Direct CPMM (S3R) is separate: a protected holder of ordinary LP tokens is a plausible engineering route. It must not use irreversible burning/locking if mobility is required. Prove withdrawal destinations, approvals, principal-versus-fee accounting, minimum permanently unavailable pool liquidity, pool creator charges and the exact selected configuration. CPMM fees can be embedded in LP value rather than exposed as a separate fee-only withdrawal. A protected holder must not label principal redemption as pure revenue; the extraction/reinvestment accounting remains a distinct design gap. No live Raydium config was qualified.

## Solana direct DAMM (S3M)

A direct pool does not pass through DBC configuration and therefore does not inherit its day-one minimum-lock rule. DAMM's unlocked position mechanism gives a plausible primitive for a protected controller. That controller must own the position and constrain both direct removal and delegates/NFT approval paths. Enforcing fee-only access requires actual permission and destination checks; an owner wallet with a promise is insufficient. Native permanent locking is optional in the candidate architecture and incompatible with whole-core movement. Amounts, range, fees, residuals and protected same-transaction replacement remain untested.

## EVM: external curve versus v4 hook (E1C/E1D)

**Recommend the external curve/escrow first for the technical design.** Keep one fixed-supply manifest, explicit curve reserves/fee liabilities, an exact final-fill rule and a narrow graduation call into an existing v4 pool. Use the same protected position controller for direct-funded pools. This is an architectural recommendation, not completed implementation or a vendor appointment.

| Approach | Fit | Work and limitations |
|---|---|---|
| External curve, then standard v4 pool | Clear separation between launch accounting and AMM behavior; reusable lifecycle across EVM targets | New curve, settlement and protected controller still require security review; initialization races must be handled |
| Custom curve inside a v4 hook | Supported extension mechanism; potentially one pool identity across stages | Additional callback/delta accounting, exact-input/output, hook permissions and routing compatibility; not a shortcut around security work |
| Pools.trade reuse | Useful published product benchmark | No reviewed reuse interface; permanent locking, optional creator-first-buy behavior and different graduation rules do not establish a match |

The v4 source exposes permissionless initialization and pool modification. An outsider can initialize the intended pool first; graduation must reject an unacceptable existing price and retain protected custody rather than deposit blindly. A signed plan cannot make a destination price trustworthy. Finite tick ranges and integer liquidity may also leave residual amounts even at the intended price: qualification must show actual deposits and protected residual handling rather than promise that both idealized amounts enter exactly. A restricted initialization hook could address this at added complexity; another solution must be proven before choosing hook-free deployment. [PoolManager](https://github.com/Uniswap/v4-core/blob/46c6834698c48bc4a463a86d8420f4eb1d7f3b75/src/PoolManager.sol#L117).

The fee format can represent 0.12% as `1200` hundredths of a basis point. Protocol-fee control is separate, so this does not freeze total cost. Read actual controller/pool state and re-quote changes within user bounds. Fee-only collection must distinguish fees from withdrawn principal even when both appear as token deltas. [Fee encoding](https://github.com/Uniswap/v4-core/blob/46c6834698c48bc4a463a86d8420f4eb1d7f3b75/src/libraries/LPFeeLibrary.sol#L24), [protocol controls](https://github.com/Uniswap/v4-core/blob/46c6834698c48bc4a463a86d8420f4eb1d7f3b75/src/ProtocolFees.sol#L29), [hook accounting](https://developers.uniswap.org/docs/protocols/v4/guides/custom-accounting).

Pools.trade's published permanent locking and distinct lifecycle mean R1 remains a comparison, not an accepted drop-in. Its published fee wording does not settle an exact creator allocation. [Product description](https://blog.uniswap.org/pools-trade-a-new-way-to-launch-on-robinhood-chain).

## HyperEVM (H1C/H1D)

Official V2 factory/router and V3 factory/position-manager addresses were found. Public reads confirm V2 factory/router code. The official ABI-linked factory artifact contains administrative fee functions and a runtime that does **not** byte-match the observed factory: 20,152 versus 20,357 bytes. Build metadata, libraries, immutables or version changes can explain differences; no cause is established. Do not claim the audit version matches deployment. The audit-linked contracts repository returned 404. [V2 bindings](https://docs.hyperswap.exchange/docs/amm/contracts/hyper-evm/v2/), [V3 bindings](https://docs.hyperswap.exchange/docs/amm/contracts/hyper-evm/v3/), [audit references](https://docs.hyperswap.exchange/docs/amm/references/audits/).

The older 0.30% constant-product documentation is not enough to bind the selected V2 implementation's fee/control behavior. Burn & Delegate explicitly makes original positions non-withdrawable, so it does not satisfy Bloom's migration requirement. A custom protected holder remains a candidate. [Vault behavior](https://docs.hyperswap.exchange/docs/amm/protocol-concepts/liquidity-pool/burn-and-delegate/).

New evidence: Uniswap now publishes HyperEVM deployments, and code exists at its PoolManager/PositionManager. Compare it alongside HyperSwap to reduce duplicated integration work. Reuse cannot establish equal liquidity, cost, security or routing quality; those need measurement. The original registry remains unchanged and the new alternative is not selected.
