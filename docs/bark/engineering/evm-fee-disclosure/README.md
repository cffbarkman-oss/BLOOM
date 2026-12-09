# EVM fee disclosure for Base and BNB venues: component-level spec

Queue item `spec-evm-fee-disclosure`, written 9 Dec 2026. **Spec only.** It changes no code and no fee amount, rate or split (owner, 7 Dec 2026 17:22 H17; 8 Dec F-all). It adds no Bark fee: any Bark share on these routes is 0 (pick C3). Same-model AI review is not an audit. Nothing here clears any path for EVM signing, mainnet sends or real funds. No EVM signing is approved today ([chain identity spec](../multichain/CHAIN-IDENTITY.md) CI-4), so every surface below is read-only until a later CRITICAL execution item and its owner decision.

It says, per venue: each fee component, where Bark reads it (contract, function or field, event), its unit, how "unknown", "unavailable" and "observed" are shown, and what must be shown before consent. It follows the Solana all-in cost spec, [../cost-disclosure/SPEC.md](../cost-disclosure/SPEC.md) (CD): same row fields, same states, same totals rules. Where EVM differs, this document says so.

## 0. Sources

Every row cites one or more source IDs. "Unverified" marks anything not checked in this session; the source and access date are given here. The first rounds queried no mainnet RPC endpoint. The fix3 round (9 Dec, 20:34–20:36 UTC) made public, read-only mainnet reads on keyless endpoints with `BARK_MAINNET_READ=1` (rows MR-B and MR-A); nothing was signed or sent. The free Etherscan v2 key was used only for contract source reads (`apikey=<redacted>`). Function selectors for the fix3 reads were computed locally with OpenSSL Keccak-256, checked against the empty-input test vector.

| ID | Source | Read on | Status |
| --- | --- | --- | --- |
| DEC | Owner decisions, `/home/bark/bark-context/DECISIONS.md` (live copy). The repo copy `docs/bark/context/DECISIONS.md` on `main` matched it when first diffed on 2026-12-09, but the live copy has since added the section "Owner decisions 9 Dec 2026 evening" (picks D1–D6, about 15:40 Europe/Stockholm), which the repo copy on `main` did not hold at 15:20 UTC. This spec follows the live copy | 2026-12-09 (re-read 15:20 UTC) | Binding; newest dated row wins |
| VIS | `docs/bark/context/VISION.md` principles | 2026-12-09 | Binding principles |
| CD | All-in cost disclosure spec, `docs/bark/engineering/cost-disclosure/SPEC.md` on `main` | 2026-12-09 | Merged spec (Solana) |
| CHN | Chain identity spec, `docs/bark/engineering/multichain/CHAIN-IDENTITY.md` on `main` | 2026-12-09 | Merged spec |
| RA | bark-recon `docs/venues/evm-read-adapters.md`, draft PR #60, branch `queue/spec-evm-venue-read-adapters-2026-12-09b` at `050a8dba`, read with `git show` | 2026-12-09 | **Open, not merged** when read. Its rules may still change |
| BD | Queue report `res-base-venue-dossiers` (netcup `~/code/bark-queue/reports/2026-12-09/`, not in git); its E-numbers and DV-numbers | 2026-12-09 | Research; its "unverified" marks carry over |
| ND | Queue report `res-bnb-venue-dossiers` (same folder); its D-numbers | 2026-12-09 | Research; same |
| FP | Queue reports `res-fourmeme-authority-probe` (BSC reads 02:56–03:01 UTC) and its CRITICAL review `rev-fourmeme-authority-probe` (reviewer 1 of 2, reads 11:44–11:48 UTC) | 2026-12-09 | Probe passed reviewer 1; second reviewer pending |
| FB | Queue report `res-fourmeme-impl-bytecode` (reads 11:43–12:00 UTC) | 2026-12-09 | **Bytecode reading, not source verification** |
| OF | Queue report `res-openfour-terms` | 2026-12-09 | Research; OpenFour docs have no licence |
| TS | Queue report `res-evm-testnet-survey` | 2026-12-09 | Research |
| ES-a…e | Etherscan v2 `getsourcecode`, about 14:50 UTC: ES-a Uniswap v4 `PoolManager` on Base `0x498581ff718922c3f8e6a244956af099b2652b2b`; ES-b `PoolManager` on BNB `0x28e2ea090877bf75740558f6bfb36a5ffee9e9df`; ES-c PancakeSwap Infinity `CLPoolManager` on BNB `0xa0FfB9c1CE1Fe56963B0321B32E7A0302114058b`; ES-d Clanker v5 hook on Base `0x5E320eA6278107968C119942E57d876c5F922AcC` (contract name `TaxLaunchHook`); ES-e Aerodrome `DynamicSwapFeeModule` on Base `0x87D8f999BBa9343E8099552426775B51C338E8CB`. ES-a and ES-c re-read at about 15:50 UTC for the no-hook rule (rows U3, PI4) | 2026-12-09 | Explorer-verified source as published. Not compared with on-chain bytecode in this session |
| GH | GitHub raw, `main` branch: Uniswap `v4-core` (`src/libraries/LPFeeLibrary.sol`, `ProtocolFeeLibrary.sol`, `Pool.sol`, `src/ProtocolFees.sol`); Uniswap `universal-router` `contracts/libraries/Commands.sol`; PancakeSwap `infinity-universal-router` `src/libraries/Commands.sol` | 2026-12-09 | Repository source. Deployed router versions **not compared** |
| BF | Base docs: `docs.base.org/base-chain/network-information/network-fees.md`, `docs.base.org/upgrades/fjord/exec-engine.md` | 2026-12-09 | Vendor docs |
| UF | Uniswap docs: `developers.uniswap.org/docs/get-started/concepts/fees.md`, `/docs/protocols/protocol-fee/deployments.md` | 2026-12-09 | Vendor docs |
| BNB | BNB Chain public docs, fetched with `curl` at 15:20 UTC: whitepaper `raw.githubusercontent.com/bnb-chain/whitepaper/master/WHITEPAPER.md` (line 45: BSC "serves as the settlement and data availability layer for opBNB and other Layer 2 solutions"); BSC client README `raw.githubusercontent.com/bnb-chain/bsc/master/README.md` (line 13: "a system of 21 validators with Proof of Staked Authority (PoSA) consensus"; line 17: "A self-sovereign blockchain") | 2026-12-09 | Vendor docs |
| RPC | Keyless **testnet** reads at 14:52 UTC: Base Sepolia `https://sepolia.base.org` (chain id 84532, block 69,530,321); BSC testnet `https://data-seed-prebsc-1-s1.bnbchain.org:8545` (chain id 97, finalized block 147,488,676). At 15:20 UTC on the same BSC testnet endpoint: `eth_getCode(0x420000000000000000000000000000000000000F, latest)` = `0x` (no code) at about block 147,492,408 | 2026-12-09 | Observed on testnets only; mainnet values unread |
| REG | Trunk address register `docs/bark/knowledge/evm-addresses/README.md` and `addresses.json` on BLOOM `main` (`aaca194b`; added by PR #91, last register commit `9c88b575`), read with `git show`. Its pins are reads at Base block 68,176,209 and BSC blocks 138,353,094 to 138,353,555. Its conflict O-2 and resolution DV-08 are cited below. (The item prompt says this register is in bark-recon; it is not there. bark-recon `origin/main` and `origin/frontier/round3b-2026-12` hold none of these addresses) | 2026-12-09, about 20:30 UTC | Merged research pin; same-model work, not an audit |
| MR-B | Read-only BSC mainnet reads, `https://bsc-dataseed.bnbchain.org`, `eth_chainId` = `0x38`, **finalized** block 138,403,338 (hash `0x3a500d8ee3039d1fa5ced6d818a3e2908f12165ffb1784b0823afa7adb6e48c9`), at 20:34:09 UTC: `protocolFeeController()` (selector `0xf02de3b2`) on both Infinity pool managers; `owner()` (`0x8da5cb5b`) on both returned controllers; `eth_getCode` of both, hashed with Keccak-256 | 2026-12-09 | Observed at that block |
| MR-A | Read-only Base mainnet reads, `https://mainnet.base.org`, `eth_chainId` = `0x2105`, **finalized** block 68,285,949 (hash `0xf82b3729a0f7511b9bb2c7a0716e6f3ca3d997dc72fd1174820f0adbb647a9a2`), at 20:35:36–20:35:52 UTC: on each Slipstream factory `swapFeeModule()`, `swapFeeManager()`, `allPoolsLength()`, `allPools(0)`, `isPool(pool)` and `getSwapFee(pool)`; on each `DynamicSwapFeeModule` `getFee(pool)`; on each sample pool `tickSpacing()`. The calls set no sender | 2026-12-09 | Observed at that block |
| SF | Sourcify v2 (`sourcify.dev/server/v2/contract/<chain>/<address>?fields=sources,compilation`, keyless), 20:34–20:36 UTC: `DynamicSwapFeeModule.sol` of the three Base modules in §3.6 (all `exact_match`; the file is byte-identical in all three, sha256 `9a5f8f4652314462d45924571591808321a107a614195bcde342667b1d811374`, the same line numbers as ES-e); `CLFactory.sol` of the three Base factories in §3.6; `ProtocolFees.sol` and `IProtocolFees.sol` in the BSC `CLPoolManager` | 2026-12-09 | Verified source as published |

Owner picks used (DEC): **F2** (venue, LP and network fees are disclosed, not zeroed), **F5** (an unreported venue fee shows "unknown", never 0 bps), **C3** (any Bark share of a venue, creator, partner or LP fee is a Bark fee: 0 by default), **C4** (venue rebates only at no added user cost, disclosed, routing-neutral), **B3** (zero-fee routing: the user nets the most, fee shown), **B5** (Base and BNB trade through existing venues with fees disclosed), **B6** (venue set), **B1** (no custodial venue mode), **N6** / 6 Dec #4 (public read-only mainnet data; a program change pauses), **A8** ("unavailable: venue program changed"; for EVM venues pick D1 now sets the rule), **D1** (9 Dec evening: after a detected Four.meme or any EVM venue upgrade, read-only prices, charts and history resume with the banner "upgraded at <time>, under review"; quotes and trading stay paused until a CRITICAL-reviewed re-baseline merges; an authority change pauses read-only coverage too), **N7** (slippage ≤ 10,000 bps), **P8** (Four.meme read-only first), **C1** and **K3** (Four.meme and OpenFour curve trading only with a pinned authority disclosure, watcher and net-receipt preview), **D2** (9 Dec evening: the pinned Four.meme and OpenFour disclosure text; it replaces K4), **F-all** (no fee code change without Charlie's sign-off). "Pick" marks an owner decision, so it is not confused with the row IDs below.

## 1. Rules for every EVM venue

1. **States.** Each row has one state, as in CD §2.2: **observed** (read from a contract, call or receipt at a stated block), **unknown** (Bark looked and could not resolve it), **unavailable** (no reviewed way to read it: no pinned contract, no decoder, licence block, unpinned hook, a detected upgrade or authority change not yet re-baselined: rule 11, pick D1) and **not applicable**, which needs a proof (for example row N5: BNB Smart Chain is its own chain, not a rollup, so it has no L1 data fee). "Configured" is used only for what Bark itself sends (rule 6). (CD §2.2; CHN §4.1.)
2. **Unknown is never 0 (pick F5).** A raw value is never shown as a fee until it is decoded. Known traps are in §4. An observed 0 needs a read that proves it at a stated block. (RA §7.2 rule 1.)
3. **Venue, LP and network fees are disclosed, never zeroed (pick F2).** A 0% LP fee does not make a trade free (BD DV-05). Copy that says "zero fees" refers to Bark's own fee only (CD §9).
4. **Every row carries** the CD §2.1 fields: label, recipient, payer, amount or rate, fee mode, state, source and observed-at. EVM rows add: **chain key** (`eip155:8453` Base, `eip155:56` BNB; CHN §1.1), **block number and block hash** of the read, **unit and scale** exactly as the contract uses them, **asset** (contract address on that chain, or native ETH/BNB), and **changeable by**: who can change the value and whether it can change between quote and inclusion (RA §7.2 rule 5). Amounts are integer base units with the asset's verified decimals, never floats (CHN AS-4).
5. **Re-read at quote time, pinned to one block.** Venue fees on these chains can change at any block (governance, controllers, hooks, decaying anti-snipe fees). A fee read at admission is never reused for a quote. (ND D6; RA §7.2.)
6. **Bark's own share is 0 (pick C3), and the built call proves it.** Bark encodes no interface fee (`PAY_PORTION`, command `0x06`, exists on both Universal Routers; GH), names no Bark referrer or integrator recipient, and uses Four.meme's sell call with router fee 0. The Bark row then shows "Bark fee: 0", state observed, with the source "built call data: no Bark recipient". Before the call is built it shows "Bark adds no fee (pick C3)". This is what Bark sends, not fee code.
7. **What must be shown before consent.** Every row in §2 and in the venue's table in §3, with its state, plus the venue's authority disclosure (pick D2 for Four.meme and OpenFour; others per the bark-recon authority-watch spec, draft PR #61). For EVM, any venue, hook, tax or network row that is unknown or unavailable makes the preview **not executable** (RA §8 rule 2). This is stricter than CD §4 rule 2 on purpose: EVM hooks and token taxes can take arbitrary amounts, and no EVM signing is approved yet. The read-only token and venue panels show the same rows today, with no consent button.
8. **Per-asset totals** (CD §4 rule 1). Native gas (ETH on Base, BNB on BNB Smart Chain) is one asset; the input token is another. Fees taken inside a swap reduce the receipt and are never added to the debit a second time. Amounts in different assets are never summed. A fiat figure needs a named price source and time (BF), never assumed parity.
9. **Venue floors are product facts.** A token traded on Clanker v5 or Four.meme pays the venue's fees (BD DV-02; ND §2.3). The screen says so plainly; it does not suggest that Bark's 0% makes the trade free.
10. **Spread and price impact** are informational, as in CD row B9: shown against an aligned benchmark, otherwise "unknown", never zero or favourable.
11. **After a detected upgrade or authority change (pick D1).** For every EVM venue, D1 replaces the A8 / N6 "unavailable: venue program changed" pause. When a watched contract's code changes (new implementation address or code hash; FP §4 lists what is watched for Four.meme):
    - Read-only prices, charts and history resume at once with the banner **"upgraded at <time>, under review"**.
    - Quotes and trading stay paused until a CRITICAL-reviewed re-baseline merges. Until then every fee row on a quote or preview shows **unavailable: "upgraded at <time>, under review"**.
    - Fee rows on the read-only token and venue panels also stay **unavailable** with the same banner until the re-baseline merges. D1 names only prices, charts and history, and a fee read from changed code is not a reviewed read (for Four.meme the getters are signature matches on unverified bytecode; FB). This is this spec's stricter reading of D1; Charlie can relax it.
    - An **authority change** (owner, Safe owners or threshold, roles) pauses read-only coverage too: prices, charts, history and every fee row show unavailable.

## 2. Network fees (amounts, both chains)

All amounts are integer wei of the chain's native asset (18 decimals; CHN §1.1). Every transaction the user signs (for example an approval and then a swap) gets its own set of rows and its own review step (CD row M3 rule).

| # | Row | Chain | Read from | Unit | State rules | In the total? |
| --- | --- | --- | --- | --- | --- | --- |
| N1 | L2 execution fee (Base) / gas fee (BNB) | both | Expected: `eth_estimateGas` on the built call × (block `baseFeePerGas` + priority fee). Maximum: the built transaction's `gasLimit × maxFeePerGas` (type 2) or `gasLimit × gasPrice` (legacy). Actual, after inclusion: receipt `gasUsed × effectiveGasPrice` (BF) | wei | observed at a stated block. A failed estimate is **unknown** and refuses consent. An included transaction pays it even if it reverts (standard EVM rule, not re-checked in this session; BF says the same for Base validity transactions) | total: the **maximum**, which the signed fields cap |
| N2 | Priority fee | both | `eth_maxPriorityFeePerGas` or the chosen value in the built transaction | wei | observed / configured preset | inside N1, never added again (CD §4 rule 1) |
| N3 | L1 data fee | Base | Before the transaction is built: `GasPriceOracle.getL1FeeUpperBound(txSize)`, labelled "upper-bound estimate". Once built: `getL1Fee(serialized tx)` at the pinned block. Actual: receipt field `l1Fee` (with `l1GasPrice`, `l1GasUsed`, `l1BaseFeeScalar`, `l1BlobBaseFeeScalar`). Oracle at predeploy `0x420000000000000000000000000000000000000F` (BF) | wei (ETH) | observed estimate at a stated block. It follows Ethereum's base and blob fees until inclusion and is charged at inclusion from the sender's ETH balance, on top of N1 (BF). **No signed field caps it** (this spec's reading of BF; unverified against the OP Stack protocol spec). How to show the bound is owner question Q1 (§8). A failed oracle read is **unknown** and refuses consent | total, as an estimate (see Q1) |
| N4 | Operator fee | Base | `GasPriceOracle.getOperatorFee(gasUsed)` (BF) | wei (ETH) | Read every time. 0 only when read as 0 at that block. Observed 0 on Base Sepolia (`getOperatorFee(200000)` = 0, block 69,530,321; RPC). Base mainnet value **unread**. Not capped by the signed transaction (unverified) | total |
| N5 | L1 data fee and operator fee | BNB | — | — | **not applicable**. Proof: BNB Smart Chain runs its own PoSA consensus with 21 validators and calls itself "a self-sovereign blockchain" (BNB, BSC README lines 13, 17); it is itself "the settlement and data availability layer for opBNB and other Layer 2 solutions" (BNB, whitepaper line 45). So it posts no data to another chain and has no L1 data fee or OP Stack operator fee. Supporting observation: the OP Stack fee oracle address `0x4200…000F` has no code on BSC testnet (RPC, 15:20 UTC). Mainnet receipts were not read. The chain registry (CHN §1.1) has no rollup field, so it is not the proof | — |
| N6 | Approval transaction | both | A separate ERC-20 `approve` to Permit2 or to the venue. Two different Permit2 contracts exist: Uniswap's canonical `0x000000000022D473030F116dDEE9F6B43aC78BA3` and PancakeSwap's own `0x31c2F6fcFf4F8759b3Bd5Bf0e1084A055615c768` (ND D12) | own N1–N4 | its own transaction, own rows, own review step. A Permit2 signature costs no gas but grants an allowance: it is shown in the authority block, not as a fee | total of that step |

Observed testnet values, for scale only (RPC, 14:52 UTC; **not mainnet figures, never consent numbers**): Base Sepolia block base fee 5,000,000 wei, which equals Base's documented minimum base fee on mainnet and Sepolia (BF); `getL1FeeUpperBound(1000)` = 11,998,549,868,450 wei; `baseFeeScalar` 1,101 and `blobBaseFeeScalar` 659,851. BSC testnet: `baseFeePerGas` 0 at finalized block 147,488,676, `eth_gasPrice` 100,000,000 wei (0.1 gwei; TS saw the same). A base fee of 0 on BNB does not mean the network fee is 0: the cost is in the gas price (§4).

## 3. Venues

Column key: **Read from** names the contract and function, field or event. **Mode** uses CD §2.1 fee modes. **Changeable by** says who can change the value; "per block" means it can differ between quote and inclusion. Every row is required before consent (§1 rule 7) unless marked "info". Contract addresses must be pinned from on-chain verification plus a code hash before use (CHN PK-7; RA §3.3). The addresses below come from the dossiers and docs; the trunk register REG has since pinned them at stated blocks. Where REG records that a docs or config address is not the live one (O-2, §3.5), this spec uses the live value. Fees and authorities are still read live at quote time, never taken from REG.

### 3.1 Uniswap v4 (Base and BNB)

Contracts (BD E4; ND §3.1; UF): Base `PoolManager` `0x4985…2b2b`, `StateView` `0xa3c0…7a71`; BNB `PoolManager` `0x28e2…e9df`, `StateView` `0xd13d…e0c4`. Protocol-fee controller (`V4FeeAdapter`) Base `0xc53D…4b55`, BNB `0x6627…B87c`; fee sink `TokenJar` Base `0x9bD2…168c`, BNB `0xc6Ae…f70A`. Both PoolManagers carry the same v4-core fee libraries (ES-a, ES-b).

| # | Component | Read from | Unit | Mode · asset | Changeable by | Unknown / unavailable when |
| --- | --- | --- | --- | --- | --- | --- |
| U1 | LP fee | `StateView.getSlot0(poolId)` → `lpFee`. After the fact: `PoolManager` event `Swap(…, uint24 fee)`, which is LP plus protocol, without hook fees (ES-a) | pips: 1,000,000 = 100%, maximum 1,000,000 (ES-a `MAX_LP_FEE`) | deduct-from-input, after the protocol fee · input token · to in-range LPs | Static pool: fixed at creation. Dynamic pool (key fee = `0x800000`): the hook, at any time (`updateDynamicLPFee`) or **per swap** by returning a fee with the override flag `0x400000` (ES-a; UF) | Dynamic pool whose hook is not pinned and reviewed: **unknown**, even when `getSlot0` returns a number, because the swap may use an override that is never stored (ES-a `Pool.sol` swap path). Then only a quote simulation shows the effect, and it does not itemise it |
| U2 | Protocol fee | `getSlot0(poolId)` → `protocolFee`: one `uint24` with two 12-bit halves; the lower half is for zero-for-one swaps, the upper half for one-for-zero (ES-a `ProtocolFeeLibrary`) | pips per direction, maximum 1,000 = 0.1% (ES-a `MAX_PROTOCOL_FEE`; UF) | taken from the input **first**; the LP fee is taken from the rest. Combined swap fee = p + l − ⌊p·l / 1,000,000⌋ (ES-a `Pool.sol:307`, `calculateSwapFee`). Uniswap calls it "added on top", paid by the swapper (UF) · input token · `TokenJar` (UF) | `protocolFeeController` (the `V4FeeAdapter`, by governance policy) at any time via `setProtocolFee`; event `ProtocolFeeUpdated`. The `PoolManager` owner can replace the controller (ES-a `ProtocolFees.sol`) | Read failed: **unknown**. A read of 0 is observed 0 at that block only. Per-pool values on Base and BNB are **unread** in this session |
| U3 | Hook fee | The pool key's `hooks` field (event `Initialize`; ES-a `IPoolManager.sol`), then the pinned hook's own reads. The only pinned hook is Clanker v5 (§3.2; RA §6.2) | hook-defined | hook-defined (`BeforeSwapDelta` and after-swap deltas; UF) | the hook's own logic | `hooks` = zero address: **not applicable**. Proof, recorded with the read: the pool key hashes to the `poolId` (ES-a `PoolId.toId`, keccak256 of the key) and its `hooks` field is the zero address. The hook is part of the pool's identity, and `initialize` refuses a dynamic fee without a hook (ES-a `Hooks.isValidHookAddress`, `PoolManager.sol:125`). Any other hook: **unknown**, and the pool is not executable (RA §7.2 rule 3) |
| U4 | Token transfer tax (input or output token) | A read that establishes the token's tax at the pinned block. The method is chosen by the implementing item (RA §7.2 rule 3) | token-specific | reduces what reaches the pool or the user · that token | the token's owner, if any | Not checked: **unknown**, so the preview is not executable (RA §8 rule 2) |
| U5 | Interface fee in a third-party route | Universal Router command list: `PAY_PORTION` (`0x06`) or `PAY_PORTION_FULL_PRECISION` (`0x07`) with recipient and portion (GH) | portion as encoded | deduct-from-proceeds · output token | whoever built the route | Bark-built routes: none (§1 rule 6). Bark does not relay third-party routes today; if it ever does, each such command is a row |

### 3.2 Clanker v5 (Base and BNB)

Clanker v5 pools are Uniswap v4 pools with the Clanker hook, so rows U1, U2 and U4 apply as well. Clanker's "no LP fee" design (ND §3.3) is read from U1, not assumed. Contracts: Base factory `0x572e…09A0`, hook `0x5E32…2AcC`; BNB factory `0xcA11…cA16`, hook `0xA8F0…EACC` (BD §Venue 1; ND §1.1). The deployed source below was read for the **Base** hook only (ES-d). The BNB hook source was not compared (**unverified**; Clanker's docs say the policy is the same on both chains, ND §1.3).

Scales (ES-d, `TaxSuiteConstants`): configuration rates are `uint32` on **1e8 = 100%**; the effective rates that `effectiveFeeRates` returns are on **1e24 = 100%** (source comment "Quote and burn rates scaled by 1e24"). The total fee rate is capped at 99,000,000 on the 1e8 scale (99%).

| # | Component | Read from | Unit | Mode · asset | Changeable by | Unknown / unavailable when |
| --- | --- | --- | --- | --- | --- | --- |
| CK1 | Effective rates for this side, now | Hook `effectiveFeeRates(poolId, isBuy)` → `Rates{quoteRate, burnRate, protocolRate, creatorRate, dividendRate, integratorRate, surchargeRate}` and `exactOutputRestricted` (ES-d) | 1e24 = 100% | the consent source for CK2–CK5 | per block while the anti-snipe window runs | Call reverts (`InvalidFeeConfig`, pool not registered): **unavailable**. Token not `isLaunchToken`, or pool hook not the pinned hook: not Clanker, so rows CK1–CK6 do not apply and U3 is unknown (RA §6.3) |
| CK2 | Buy or sell tax (creator-set, frozen at launch) | `poolConfig(poolId).taxConfiguration.buyTaxRate` / `sellTaxRate`; policy bounds from factory `taxPolicy()`; launch event `LaunchTaxConfigured` (ES-d; BD E1) | 1e8 = 100% | charged inside the swap; reduces the receipt, never added to the debit. The quote-token part is reported by event `Trade.quoteFeeAmount`; the burn part is taken in the launched token (`BurnTaxCredited`) (ES-d comments) | frozen per pool at launch (BD E1) | Docs give a 1%–10% band per side (BD E1). The floor is read from `taxPolicy()`, never assumed. Not read: **unknown** |
| CK3 | Clanker protocol share of the tax | `protocolRate` (CK1). Rule as read: the tax × `protocolTaxShare`, raised to `minimumProtocolFeeRate` and capped at `maximumProtocolFeeRate` (ES-d `TaxFeeMath.protocolRateNumerator`). Docs: the larger of 10% of the tax and 0.5% of the trade, capped at 1% (BD E1). Event `ProtocolFeeCredited` | 1e24 | included suballocation of CK2 (not a second charge) · quote token · `protocolFeeRecipient` frozen in the pool's config | frozen per pool | as CK1 |
| CK4 | Creator, dividend, burn and integrator shares | `creatorRate`, `dividendRate`, `burnRate`, `integratorRate` (CK1). Recipients: `poolFeeSlots(poolId)` (up to 7 slots; weights fixed, recipients changeable by each slot admin), `poolConfig.integratorFeeRecipient`, factory `dividendOf(token)`, burn sink `0x…dEaD`. Events `CreatorTaxCredited`, `DividendTaxCredited` / `DividendTaxRedirected`, `BurnTaxCredited`, `IntegratorTaxCredited` (ES-d; ND §1.4) | 1e24 | included suballocations of CK2 | weights frozen; recipients changeable by the slot admin | A dividend share with no eligible holder goes to Clanker's fee recipient (BD DV-18): the recipient row says "holders, or Clanker if no holder qualifies". The integrator is never Bark (pick C3) |
| CK5 | Anti-snipe surcharge | `surchargeRate` (CK1) at the read block's timestamp. Starts at the policy's opening rate (docs: 99% total) and falls linearly to the side tax over `windowSeconds` (docs: 20 s) (ES-d `TaxFeeMath.surcharge`; BD E1). Event `AntiSnipeFeeCredited` | 1e24 | inside the swap; reduces the receipt · goes to Clanker (BD E3) | per second until the window ends. Later inclusion can only lower it (linear decay, as read) | While `exactOutputRestricted` is true, exact-output swaps revert (BD E1): Bark offers no exact-output preview (RA §8 rule 5) |
| CK6 | Launch fee | factory `nativeLaunchFee()` (ND §1.3: currently 0) | wei | launches only | factory owner, new launches only | info only: Bark does not launch on Clanker (pick B5: Bark's own EVM launches come later) |

Clanker quotes need a pinned V4Quoter. On Base, Clanker and Uniswap list different quoters (BD DV-01); on BNB, Clanker publishes none (ND D16). Until one is pinned, Clanker previews are **unavailable** (RA §6.3).

### 3.3 Four.meme classic (BNB only; read-only)

Pick P8 keeps Four.meme read-only; picks C1 and K3 gate curve trading. Every Four.meme curve token carries the pinned authority line from pick D2 (9 Dec evening; it replaces K4): **"Venue admin: a 3-of-7 multisig can upgrade this contract, withdraw the BNB and tokens held by the curve, and block buys and sells, with no delay."** A detected change follows §1 rule 11 (pick D1), using the watch list proposed in FP §4: after an upgrade (FP P-1, P-2), prices, charts and history resume at once with the banner "upgraded at <time>, under review", while quotes and every fee row FO1–FO8 stay unavailable with that banner until a CRITICAL-reviewed re-baseline merges; an authority change (owner, Safe owners or threshold, roles; FP P-3 and P-4 cover owner and Safe, while FP lists role membership only as "re-disclose") pauses read-only coverage too, as D1 requires. FP §4's own "unavailable: venue program changed" pause predates D1 and is replaced by it. The implementations are not source-verified; every getter name below is a signature-hash match (FP; FB). Contracts: TokenManager2 (TM2) `0x5c95…762b`, TokenManager V1 `0xEC45…bFbC`, Helper3 `0xF251…6034` (ND §2.1).

| # | Component | Read from | Unit | Mode · asset | Changeable by | Unknown / unavailable when |
| --- | --- | --- | --- | --- | --- | --- |
| FO1 | Trading fee | Per token: Helper3 `getTokenInfo(token).tradingFeeRate`. Cross-check: TM2 `_tradingFeeRate()`, which was 100 (1%) at block 138,262,680 (FP run C) and at block 138,334,768 (FB). Estimates: `tryBuy` / `trySell` (`trySell.fee` is this fee only; ND §2.3). Events `TokenPurchase` / `TokenSale` field `fee` (ND §2.4) | divide by 10,000 | buy: added to the curve cost inside the BNB sent (`tryBuy.amountMsgValue`); sell: deducted from proceeds · quote asset (BNB or the ERC-20 quote) | TM2: **no setter**; the rate changes only through an upgrade by the owner Safe, with no delay (FB Q3, bytecode reading). TM1 has an operator-or-owner `setTradeFeeRate` (FB) | If the per-token and global values disagree: **unknown** (which one a trade uses is unverified). Recipient: `_feeRecipient()` (a 2-of-4 Safe) and the `TRADING_FEES` contract; the split between them is **unknown** (FP §2) |
| FO2 | Minimum trading fee | `getTokenInfo(token).minTradingFee` (docs: 0.001 BNB; ND §2.3) | quote base units | the fee charged is never below it; shown whenever it binds | as FO1 | Not read: **unknown** |
| FO3 | Anti-snipe extra fee | Mode: TM2 `_tokenInfoEx1s(token).feeSetting > 0` (ND §2.3) | schedule not public | buy only, inside the swap | "parameters may be adjusted for future launches" (ND §2.3) | Mode on: **unknown**. The schedule is published only as an image, the extra fee is not in the event `fee` field (ND D8), and whether `tryBuy` includes it is **unverified** |
| FO4 | Token tax (TaxToken types 5, 8, 9) | Decode `creatorType = (template >> 10) & 0x3F`. Type 5: `feeRate` in bps. Types 8 and 9: `feeRateBuy` / `feeRateSell` in **percent** (documented ≤ 10). Token events `FeeDispatched`, `FeeClaimed`, `FeeInsufficient`; `FeeDispatched` fields differ between types 8 and 9 (ND §2.3–2.4) | as stated per type | curve phase: quote-side tax taken by the manager; after graduation: ERC-20 transfer tax on the pair | creator-set at launch; type 9 charity recipients changeable by the `charityHelper` owner (ND §2.7) | creatorType not decoded or getter fails: **unknown** |
| FO5 | Launch fee passed to a buyer | TM2 `setLaunchFee` slot (`0x163`): 0 at block 138,334,768 (FB). `tryBuy.amountMsgValue` can include a pending launch fee (ND §2.3) | wei | additional debit inside the BNB sent | operator **or** owner, any time, no bound (FB Q3) | Any part of `amountMsgValue` above the curve cost and FO1 that is not decomposed: a row "other venue charge: unknown". The decomposition is **unverified** |
| FO6 | Router fee on sells | `sellToken` overloads with `feeRate` (maximum 5%, caller-chosen recipient) (ND §2.3) | 1/10,000 | deduct-from-proceeds | the caller | Bark sends 0 (pick C3; §1 rule 6): observed 0 from the built call |
| FO7 | After graduation | `getTokenInfo.liquidityAdded == true`: curve rows stop; PancakeSwap v2 rows (§3.4) plus FO4 as a transfer tax apply (ND §2.4) | — | — | — | Pair from `getPair(token, quote)` is the zero address: **unavailable**, never "no pair" (RA §6.4) |
| FO8 | Referral reward | TM2 `_referralRewardRate()` (slot `0x166`; FB) = 5 at block 138,262,680, and keeper `_referralRewardKeeper()` = `0x2b6e…3b28`, owned by the 3-of-7 Safe (FP §1.3, run C). FP §4 lists both as "re-disclose": re-read at quote time | **unknown**: raw 5, unit not decoded | **unverified**: a share of FO1 or an extra charge to the trader; who receives it | no setter is named in FB Q3: **unverified** | Always **unknown** until the unit and mode are decoded. Never shown as 0 and never assumed to be inside FO1 (pick F5) |

Receipt trap (ND D2): `sellToken.minFunds` checks the **gross** curve quote, before FO1, FO4 and FO6. It never stands in for a minimum receipt (RA §8). A trade gate set by the owner (TM2 slot `0x170`, itself an upgradeable proxy owned by the same Safe) is checked on every buy and sell and can block trades (FB BC2). It is shown in the authority block, not as a fee.

### 3.4 PancakeSwap v2 (BNB)

Contracts: factory `0xcA143Ce32Fe78f1f7019d7d551a6402fC5350c73`, router `0x10ED43C718714eb63d5aA57B78B54704E256024E` (ND §4.1).

| # | Component | Read from | Unit | Mode · asset | Changeable by | Unknown / unavailable when |
| --- | --- | --- | --- | --- | --- | --- |
| PV1 | Swap fee 0.25% | A constant in the pair code (`balance × 10000 − amountIn × 25`), verified from source (ND §4.3). No getter exists, so the value is tied to the pinned pair code hash | 25 / 10,000 | deduct-from-input · input token | fixed in code. A code-hash change follows §1 rule 11 (pick D1): read-only prices, charts and history resume with the banner "upgraded at <time>, under review"; this row and quotes stay unavailable until a CRITICAL-reviewed re-baseline merges | Pair code hash not the pinned one: **unavailable** |
| PV2 | Protocol share | Factory `feeTo()`: if not the zero address, LP tokens worth 8/25 of the growth in √k are minted to it, about 0.08 of the 0.25 points (ND §4.3) | share of PV1 | included suballocation of PV1; **not** an extra charge to the trader | `feeToSetter` (holder **unverified**) | `feeTo` not read: shown as "split unknown"; PV1 still applies |
| PV3 | Token transfer tax | As U4. The `…SupportingFeeOnTransferTokens` router calls guard the amount actually received (ND §4.5) | token-specific | reduces the receipt | token owner | Not checked: **unknown** |
| PV4 | Integrator fee | The v2 router has no integrator fee parameter (ND §4.3) | — | — | — | **not applicable**, proven by the router ABI |

### 3.5 PancakeSwap Infinity (BNB)

Contracts: Vault `0x238a…e6c4`, `CLPoolManager` `0xa0FfB9c1CE1Fe56963B0321B32E7A0302114058b`, `BinPoolManager` `0xC697d2898e0D09264376196696c51D7aBbbAA4a9` (ND §5.1; REG).

Protocol-fee controllers, **live values** read from the pool managers' `protocolFeeController()` getters:

| Pool type | Live controller | Read at | Listed in Pancake's config repo (**listed, not live; do not use for fee reads**) |
| --- | --- | --- | --- |
| CL | `0x74Aa9b14049Eccf0eE2183818658B84df427Cb5C` | BSC block 138,403,338, finalized (MR-B); same value at block 138,353,228 (REG O-2) | `0x15F6180033aEa66377d2A1778e418591C00dEb4c` (REG O-2; ND §5.1) |
| Bin | `0xC8096dfc1c921b513f4326B2E6d3FB4bD6dDec54` | as above | `0xDBA4cFFF63d94F95A6e5DE9Cc49F0A13Af25214d` (REG O-2; ND §5.1) |

- Both live controllers' code hashes at block 138,403,338 equal the REG pins (`0x3235c80b…bd10` CL, `0x4af439f3…1852` Bin; MR-B). Sourcify names both `ProtocolFeeController` (REG).
- `owner()` of both live controllers is `0x75a915273Ff14b1f114d3BD8E5bf06EdE2f46f8e` (MR-B); REG reads the same owner on both config-listed contracts. It is an EIP-1967 proxy whose implementation has no verified source, so its type and key holders are **unverified** (REG O-2, O-6).
- The pool manager's owner can replace the controller (`setProtocolFeeController`, `onlyOwner`; event `ProtocolFeeControllerUpdated`; SF `ProtocolFees.sol:80`, `IProtocolFees.sol:27`). REG records the owners as `CLPoolManagerOwner` `0x13f818BDC906C16764d8325809B4b67A9981f792` and `BinPoolManagerOwner` `0x10944942c7EC351A4Aa36D59A40Cb741cc5c37cB`, both owned by the Safe `0xfa206DAB60c014bEb6833004D8848910165e6047` (3 of 7). This round did not re-read these three, and their key holders are **unverified** (REG O-6).
- So the controller is never taken from a config file or from this table at quote time. Bark reads `protocolFeeController()` at the quote's pinned block. A value other than the reviewed live controller is an **authority change** under §1 rule 11 (pick D1). Treating a controller swap as an authority change is this spec's reading of D1.

| # | Component | Read from | Unit | Mode · asset | Changeable by | Unknown / unavailable when |
| --- | --- | --- | --- | --- | --- | --- |
| PI1 | LP fee (CL pools) | `CLPoolManager.getSlot0(id)` → `lpFee` (ES-c) | pips, maximum 1,000,000 (`ONE_HUNDRED_PERCENT_FEE`); key fee `0x800000` = dynamic, hook override flag `0x400000` (ES-c) | deduct-from-input, after the protocol fee · input token | as U1: fixed, or set by the hook, also per swap | Same rule as U1 for unpinned dynamic hooks |
| PI2 | Protocol fee (CL pools) | `getSlot0(id)` → `protocolFee`, two 12-bit directional halves (ES-c) | pips per direction, maximum **4,000 = 0.4%** (ES-c `MAX_PROTOCOL_FEE`) | taken from the input first, then the LP fee on the rest (ES-c `CLPool`, `calculateSwapFee`; ND §5.3) · input token | the **live** protocol-fee controller returned by `CLPoolManager.protocolFeeController()` at the pinned block (`0x74Aa…Cb5C` at block 138,403,338; MR-B), never the config-listed `0x15F6…Eb4c` (REG O-2). It can change any pool's fee at any time (`setProtocolFee`, which reverts for any other caller; SF `ProtocolFees.sol:34–35`). The initial value comes from `protocolFeeForPool(key)` (ES-c `ProtocolFees.sol`). The pool manager's owner can replace the controller (see above) | Read failed: **unknown**. `protocolFeeController()` unread: **unknown**. It returns an address other than the reviewed live controller: **unavailable** under §1 rule 11 (authority change) |
| PI3 | Bin pools (PI1–PI2 equivalents) | `BinPoolManager` views: names **not read** in this session (ND §5.4) | — | — | the live Bin controller from `BinPoolManager.protocolFeeController()` (`0xC809…Ec54` at block 138,403,338; MR-B), never the config-listed `0xDBA4…214d` (REG O-2); the same controller-change rule as PI2 | **unavailable** until the Bin views are pinned |
| PI4 | Hook fee | As U3: the pool key's `hooks` field (event `Initialize`; ES-c `ICLPoolManager.sol`) | — | — | — | `hooks` = zero address: **not applicable**, with the same proof as U3: the key hashes to the pool id (ES-c `PoolId.toId`), and `initialize` requires an empty hook bitmap and a non-dynamic fee when there is no hook (ES-c `Hooks.validateHookConfig`, `CLPoolManager.sol:104`). Unpinned hook: **unknown** |
| PI5 | Token transfer tax | Fee-on-transfer tokens are rejected by the Infinity router (`CurrencyNotSettled()`; ND §5.3) | — | — | — | A token with an observed or unknown tax: route "not routable" (RA §6.6), not a fee row |
| PI6 | Interface fee in a third-party route | `PAY_PORTION` (`0x06`) in the Infinity Universal Router (GH) | as U5 | as U5 | as U5 | as U5 |

### 3.6 Aerodrome Slipstream (Base; read-only)

Trading through Aerodrome is not specified (RA §6.7; BD recommends deferring it). Slipstream has **three deployment generations, all still live** (REG DV-08). Each has its own PoolFactory and its own `DynamicSwapFeeModule`. Addresses are from REG. The module column was re-read as `factory.swapFeeModule()` and the pool count as `allPoolsLength()` at Base block 68,285,949 (MR-A):

| Generation (REG status) | PoolFactory | `DynamicSwapFeeModule` | Pools at that block |
| --- | --- | --- | --- |
| Gauges V3 (pinned, current) | `0xf8f2eB4940CFE7d13603DDDD87f123820Fc061Ef` | `0x87D8f999BBa9343E8099552426775B51C338E8CB` | 6,012 |
| Gauge Caps (pinned, older generation, still live) | `0xaDe65c38CD4849aDBA595a4323a8C7DdfE89716a` | `0xF4Ecd78EBEB6d36CF7f80B5B6B41453515fe2785` | 2,318 |
| Initial (pinned, older generation, still live) | `0x5e7BB104d84c7CB9B682AaC2F3d509f5F406809A` | `0x090b2A6bb475c00e2256e2095A60887cD710803b` | 3,750 |

All three factories return the same `swapFeeManager()`: the Safe `0xE6A41fE61E7a1996B59d508661e3f524d6A32075` (3 of 7; REG DV-08; MR-A). Its key holders are **unverified** (REG O-6). The three modules run the same `DynamicSwapFeeModule.sol` (SF, byte-identical), so the rows below apply to each generation through its own module.

**Generation guard (required before any AE row).** `getFee(pool)` never checks `factory.isPool(_pool)`; only the setters do (ES-e and SF: `getFee` lines 156–192; `isPool` checks at lines 76, 100, 109, 119, 196, 206 and 245). So a module asked about another generation's pool does not revert. It returns a plausible fee built from its own factory's `tickSpacingToFee` (line 163) and its own default scaling factor and fee cap (lines 178–181). Observed at block 68,285,949 (MR-A, no sender): Gauge Caps pool `0xCd1F9777571493AEAcb7eaE45cD30a226d3e612d` (tick spacing 200) gets 9,500 pips (0.95%) from its own module and from its factory's `getSwapFee`, but the Gauges V3 module returns 3,000 pips (0.30%) for it. Bark therefore:

1. Calls `isPool(pool)` on **each of the three pinned factories** at the pinned block. Exactly one must return true (MR-A: Gauge Caps pool `0xCd1F…612d` is true only on the Gauge Caps factory; Initial pool `0x98c7A2338336d2d354663246F64676009c7bDa97` is true only on the Initial factory). The pool's own claim about its factory is not enough.
2. Reads that factory's `swapFeeModule()` at the same block. It must equal the generation's pinned module in the table above.
3. Only then reads AE1 from that module.

If no pinned factory returns true, or more than one does, rows AE1–AE3 are **unavailable** ("not a pinned Slipstream pool"). If `swapFeeModule()` returns another address, the swap-fee manager has replaced the module (`setSwapFeeModule`, event `SwapFeeModuleChanged`; SF `CLFactory.sol` lines 132–138 in Gauges V3): AE1 is **unavailable** under §1 rule 11 until a reviewed re-baseline. A fee is never read from the Gauges V3 module for an older-generation pool.

| # | Component | Read from | Unit | Mode · asset | Changeable by | Unknown / unavailable when |
| --- | --- | --- | --- | --- | --- | --- |
| AE1 | Swap fee | The pool's own generation module (guard above): `DynamicSwapFeeModule.getFee(pool)` by `eth_call` **from the user's own address** at the pinned block. It returns the effective fee: the base fee (custom, or the factory's `tickSpacingToFee`) plus a dynamic part from the gap between the current and the time-averaged tick, capped at the fee cap, then reduced by any discount registered for `tx.origin`; or an "initial fee" before the pool's first observation in that block, when enabled (ES-e lines 156–192). Each factory's `getSwapFee(pool)` calls its module with a 200,000 gas limit and falls back to `tickSpacingToFee` when the call fails or returns more than 100,000 (SF `CLFactory.sol` lines 159–172 in Gauges V3, 152–165 in Initial) | pips (1,000,000 = 100%); base ≤ 30,000 (3%), cap ≤ 50,000 (5%), discount ≤ 500,000 of the fee (50%) (ES-e) | deduct-from-input · input token · LPs and gauge (split **not quantified**, BD) | the `swapFeeManager` Safe (above) at any time, for all three generations, and it can replace a generation's module; the value also moves **per block** with price | Generation guard fails: **unavailable**. Read from another address: **unknown** for this user (the discount depends on `tx.origin`). The module call reverts: **unknown** (Bark does not assume the factory's fallback). That the pool calls its factory's `getSwapFee` at swap time is **unverified** (pool source not read) |
| AE2 | Raw custom fee (never shown) | `customFee(pool)` on the same generation's module returns the stored base fee: **0 means "not set, the default applies"** and **420 means an explicit 0%** (ES-e lines 22–24, 69–71, 162–163) | raw | — | — | Never rendered as a fee (§4) |
| AE3 | Token transfer tax | As U4 | — | — | — | Not checked: **unknown** |

### 3.7 Secondary and watch-list venues (no read path yet)

These have no pinned, reviewed read path, so every fee row is **unavailable**. The figures are reference only (§5).

| Venue | Why unavailable | Source |
| --- | --- | --- |
| Zora (Base, read-only per pick B6) | Licence blocks copying and commercial use; invoking it is a legal question (B9). The Base hook address is not listed | BD §Venue 4, DV-10, DV-12 |
| Flaunch (Base) | No current addresses; contract repository 404; licence unknown | BD §Venue 5, DV-13 |
| Virtuals (Base) | Addresses, licence and fee recipients unverified | BD §Venue 6, DV-15 |
| OpenFour (BNB; pick K3: same gates as C1; pick D2: the same pinned disclosure text as Four.meme, §3.3; pick D1 on upgrades, §1 rule 11) | No licence on its docs, ABIs or sample code; implementations not public; protocol fee rate not public; no authority probe yet | OF §2–§6 |

## 4. Raw values that are not fees (never shown as read)

| Raw value | What it means | Source |
| --- | --- | --- |
| Uniswap v4 or Infinity pool key fee `0x800000` | dynamic-fee pool; not a rate | ES-a, ES-c `DYNAMIC_FEE_FLAG` |
| `lpFee` = 0 on a dynamic pool | the stored fee starts at 0; the hook may set it later or override it per swap. Not proof of a 0% fee | ES-a `getInitialLPFee`, `OVERRIDE_FEE_FLAG` |
| `protocolFee` as one number | two directions packed in 12-bit halves; read the half for the trade's direction | ES-a, ES-c `ProtocolFeeLibrary` |
| Aerodrome `customFee` = 0 | no custom fee set; the default tick-spacing fee applies | ES-e lines 22–23, 163 |
| Aerodrome `customFee` = 420 | explicit 0% (never 0.042%) | ES-e lines 22–24; BD DV-06 |
| Clanker `effectiveFeeRates` values | scale 1e24, not 1e8 | ES-d |
| Four.meme `tradingFeeRate` 100 | 1% (divide by 10,000); TaxToken type 5 is in bps, types 8/9 in percent | ND §2.3; FP §1.3 |
| Four.meme event `fee` | base trading fee only; anti-snipe extra fee and token tax are not in it | ND D8 |
| PancakeSwap v2 `feeTo` = zero address | protocol share off; the trader still pays the full 0.25% | ND §4.3 |
| BNB block `baseFeePerGas` = 0 | the network fee is in the gas price; not a free transaction | RPC (BSC testnet) |
| Base `getOperatorFee` = 0 | 0 at that block only; read again each time | BF; RPC (Base Sepolia) |

## 5. Documented figures: reference only, never consent numbers

Consent numbers come from the reads in §2–§3 at quote time. These figures are what the sources say. They are not verified against live pools and must never be rendered as the user's fee.

| Venue | Component | Figure | Source | Status |
| --- | --- | --- | --- | --- |
| Clanker v5 | tax per side; Clanker share; anti-snipe | 1%–10%; larger of 10% of tax and 0.5% of trade, capped 1%; 99% falling over 20 s | BD E1, E3 | docs; Base hook source read (ES-d), policy values not read |
| Uniswap v4 | protocol fee | up to 0.1%, added on top, paid by the swapper | UF | cap verified in source (ES-a); per-pool values unread |
| Four.meme | trading fee; minimum; launch | 1%, minimum 0.001 BNB; launch "free" plus about 0.005 BNB gas | ND §2.3 (gitbook) | 1% observed on chain (FP); the rest docs only |
| PancakeSwap v2 | swap fee | 0.25% (≈0.17% LP, ≈0.08% protocol) | ND §4.3 | 0.25% verified in source; split approximate |
| PancakeSwap Infinity | protocol fee | up to 0.4%, changeable any time | ND §5.3 | cap verified in source (ES-c) |
| Aerodrome | fee bounds | base ≤ 3%, cap ≤ 5% | BD §Venue 3 | verified in source (ES-e) |
| Zora | trading fee | 1% creator/content coins; 0.01% trend coins; 99% sniper tax over 10 s | BD E13 | docs only |
| Flaunch | swap fee | 1%; protocol share 0–10% of it by governance | BD E15 | docs only |
| Virtuals | tax | 1%; 99% sniper tax decaying over a founder-chosen window | BD E17 | docs only |
| OpenFour | anti-snipe ladder | 100%, 50%, 25%, 15%, 10%, 5% for block offsets 0–5, then 1% | OF §3 | docs only (unlicensed docs) |

## 6. Route choice under zero Bark fees (pick B3, applied to EVM)

Pick B3 sets the rule for Jupiter: the default route charges no platform fee, and a fee-bearing route is offered only when the user nets more after its fee, with the fee shown. For Base and BNB this spec applies the same rule. Where more than one admitted venue or pool can fill a trade, Bark compares the **net amount at the user's address** after every row in §2–§3 (including N3 on Base), at one pinned block. A route with any unknown row is not compared as if it were cheaper. The screen shows the chosen route and its rows and never switches route silently (CD row B11). Bark adds no fee to any route (§1 rule 6). A venue rebate is allowed only under pick C4.

## 7. Synthetic worked example (labelled synthetic; not a quote)

Assumed, not observed: on Base, swap 0.1 ETH (100,000,000,000,000,000 wei) exact-in on a static Uniswap v4 pool with no hook. `lpFee` 3,000 pips (0.30%); `protocolFee` half for this direction 500 pips (0.05%). Combined swap fee = 500 + 3,000 − ⌊500 × 3,000 / 1,000,000⌋ = 3,499 pips (U2 formula). Built transaction: gas limit 200,000, `maxFeePerGas` 20,000,000 wei; estimate 150,000 gas at base fee 5,000,000 wei plus priority 1,000,000 wei.

| Row | Amount (wei) | State | In the ETH total? |
| --- | --- | --- | --- |
| U1 + U2 venue fees | rates 0.30% + 0.05% (3,499 pips combined) inside the 0.1 ETH | observed | no: they reduce the receipt |
| U3 hook fee | — | **not applicable**: pool key `hooks` = zero address, and the key hashes to the `poolId` (proof recorded) | — |
| N1 L2 execution fee | expected 900,000,000,000; maximum 4,000,000,000,000 | observed | yes, the maximum |
| N2 priority part | 150,000,000,000 | observed | no: inside N1 |
| N3 L1 data fee | 12,000,000,000,000 (placeholder of the right order, from the Sepolia upper bound) | observed estimate, not capped | yes, as an estimate (Q1) |
| N4 operator fee | 0 | observed 0 at that block | yes |
| Bark fee | 0 | observed from the built call | — |
| U4 output-token transfer tax | — | **unknown** (not read) | — |

ETH debit: 100,000,000,000,000,000 + 4,000,000,000,000 + 12,000,000,000,000 = 100,016,000,000,000,000 wei, where the L1 part is an estimate with no on-chain cap. **This preview is not executable** because U4 is unknown (§1 rule 7). With U4 observed as 0, it would still wait for an approved EVM execution item, for Q1, and for pinned contracts.

## 8. Open question for Charlie

**Q1. How does Bark show the Base L1 data fee, which no signed field caps?** (row N3)
The L2 fee is capped by the signed `gasLimit × maxFeePerGas`. The L1 data fee is not: it is computed at inclusion from Ethereum's fees and taken from the user's ETH balance on top (BF). On Solana, CD §4 rule 2 allows "at most X" only when the built transaction bounds the cost.
- (a) Show the oracle amount at the read block and an "expected at most" figure, using a named safety margin (proposal: 2× the estimate), labelled "not enforced on chain". Re-read just before the wallet prompt, and refuse if the new estimate exceeds the shown figure or the balance does not cover it. Ethereum's base fee can rise at most 12.5% per L1 block (EIP-1559; the EIP was not fetched in this session), so 2× covers about five L1 blocks (about one minute) of maximum rise. The blob-fee rise rate was not checked (**unverified**).
- (b) Refuse every Base consent until a capped path exists. In practice this means no Base trading. This is what the merged CD rules require as written.
- (c) Show the estimate only, with no margin.
- **Recommendation: (a).** It keeps B5 (trade through existing venues), never calls an estimate a cap, and refuses rather than surprises. The margin is a configuration value, not fee code, and Charlie can change it.
- **Options (a) and (c) waive merged rules.** They are exceptions to CD §2.2 ("An unbounded cost is never approved") and to CD §4 rule 2 ("at most X" only when the built transaction bounds it; otherwise consent is refused), because nothing on chain bounds the L1 data fee. Only Charlie can grant that exception. This spec does not grant it: until he answers, Base previews stay not executable.

## 9. Findings for the read-adapter spec and the implementers

Rated as the owner rule asks (how often × how bad; below 5 = file only). Each fix belongs to the draft bark-recon PR #60 (RA) or to its implementing item, not to this document. This item does not touch those files.

| # | Finding | Evidence | F | S | F×S | Disposition |
| --- | --- | --- | --- | --- | --- | --- |
| EF-1 | RA §6.3 says Clanker rates use the scale 1e8. That is true for the configuration, but `effectiveFeeRates` returns 1e24. A reader on the wrong scale would show rates off by 1e16 | ES-d `TaxSuiteConstants`, `_rates` comment | 7 | 6 | 42 | Fix in RA (PR #60 fix round or its implementer) |
| EF-2 | RA's `FeeComponentKind` has one `network` kind. Base needs the L2 execution fee, the L1 data fee and the operator fee as separate amounts, and the L1 fee has no signed cap | BF; §2 N1–N4 | 8 | 5 | 40 | Split the kind in RA; Q1 decides how the bound is shown |
| EF-3 | Uniswap v4 and Infinity dynamic pools: a hook can override the LP fee per swap, and the override is never stored, so `getSlot0` is not the charged fee | ES-a, ES-c | 5 | 6 | 30 | Rows U1 and PI1: unknown for unpinned dynamic hooks |
| EF-4 | Aerodrome `getFee` depends on `tx.origin` (discount) and on the block (dynamic and initial fee). RA does not say which sender to read with | ES-e lines 156–192 | 5 | 5 | 25 | Row AE1: read from the user's address at the pinned block |
| EF-5 | Aerodrome `customFee` = 0 means "unset", a second sentinel beside 420. RA names only 420 | ES-e lines 22–23, 163 | 4 | 6 | 24 | §4; RA §6.7 |
| EF-6 | Whether Four.meme `tryBuy` includes the anti-snipe extra fee is unverified, so a preview could understate the cost while the mode is on | ND D8; §3.3 FO3 | 4 | 6 | 24 | FO3 stays unknown while the mode is on |
| EF-7 | Both Universal Routers support an interface fee (`PAY_PORTION`). RA lists integrator fees only for Clanker and Four.meme | GH | 3 | 5 | 15 | Rows U5 and PI6 |
| EF-8 | Base operator fee: observed 0 on Sepolia only; the mainnet value is unread | RPC; BF | 3 | 3 | 9 | Row N4 reads it every time |
| EF-9 | PancakeSwap's config repo names Infinity fee controllers that are not the live ones. A watcher built from it would watch the wrong contract for `setProtocolFee` | REG O-2; MR-B | 3 | 3 | 9 | Fixed here (§3.5, PI2, PI3): read `protocolFeeController()` at the pinned block. Implementers and the authority-watch spec use the live value |
| EF-10 | RA §6.7 says a pool from an unpinned Slipstream generation is unavailable, but does not name the test. `getFee` does not check `isPool`, so asking the wrong generation's module returns a plausible wrong fee instead of reverting | ES-e and SF lines 156–192; MR-A (9,500 vs 3,000 pips) | 3 | 2 | 6 | §3.6 generation guard. Add the `isPool` test to RA §6.7 |

## 10. What stays unverified

1. The Clanker v5 hook source on BNB (only the Base hook was read), and the live tax policy floors (docs only).
2. Per-pool Uniswap v4 protocol fees on Base and BNB; the `V4FeeAdapter`, `V4FeePolicy` and `TokenJar` addresses (docs only, not pinned).
3. The deployed Universal Router versions (the `PAY_PORTION` command was read on GitHub `main`).
4. Aerodrome: whether pools call their factory's `getSwapFee` at swap time (factory and module source read, pool source not read); the key holders of the `swapFeeManager` Safe; the LP, gauge and protocol split. The MR-A fee reads set no sender; that the zero address has no registered discount was not checked. The generation table is a read at Base block 68,285,949; the manager can change a factory's module after it.
5. Four.meme: the anti-snipe schedule and whether `tryBuy` includes it; per-token versus global fee rate; the launch-fee part of `amountMsgValue`; the fee split between the fee Safe and `TRADING_FEES`; the referral reward (FO8: `_referralRewardRate` = 5, unit, mode, recipient and setter unknown). All Four.meme names are signature matches, not source.
6. PancakeSwap Infinity: the Bin-pool views; the type and key holders of the controllers' owner `0x75a9…6f8e` (an EIP-1967 proxy with an unverified implementation); the key holders of the pool-manager owner Safe; live per-pool protocol fee values. The live controllers are a read at BSC block 138,403,338; the pool managers' owner can replace them after it. This round did not re-read the pool-manager owners (taken from REG). PancakeSwap v2 `feeToSetter` holder.
7. Base mainnet: the operator fee, the L1 fee scalars, and the reading that no signed field caps the L1 fee. BNB mainnet: base fee 0 and gas price (seen on testnets only); the N5 "not applicable" proof rests on BNB Chain docs and one testnet read, not on mainnet receipts.
8. Zora, Flaunch, Virtuals and OpenFour fee figures (docs only).
9. RA is an open draft PR; rules cited from it may change before it merges.

## 11. Scope limits

- Docs only, in `docs/bark/engineering/evm-fee-disclosure/`. No code, no fee amount, rate or split, and no Bark fee (H17; F-all; pick C3).
- Reads this session: public docs and GitHub with `curl`; Etherscan v2 contract source reads within the free plan; keyless reads on the Base Sepolia and BSC testnets. The fix3 round added Sourcify source reads (SF) and public, read-only mainnet `eth_chainId`, `eth_getBlockByNumber`, `eth_call` and `eth_getCode` on keyless endpoints with `BARK_MAINNET_READ=1` (MR-B, MR-A). No keys, no signing, no sends, no sign-ups, no spend. bark-recon and the BLOOM trunk register were read with `git show` only.
- Same-model AI review only; not an audit. Nothing here clears any path for EVM signing, mainnet or real funds.
