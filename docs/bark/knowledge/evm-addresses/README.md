# Pinned EVM contract addresses: Base, Base Sepolia, BNB Smart Chain, BSC testnet

- **Item:** `res-evm-address-pin` (B6, P6). Docs only. Built 2026-12-09.
- **Data:** [`addresses.json`](addresses.json). It holds 197 contract and authority records, 9 absence checks and 215 view calls that were recorded. 27 records and 45 view calls are the Four.meme dependency contracts added on 2026-12-12 (see [Four.meme dependency contracts](#fourmeme-dependency-contracts-added-2026-12-12)). 24 records and 86 view calls are the Flaunch generations, their owners and three Aerodrome contracts added on 2026-12-17 (see [Flaunch generations and Aerodrome additions](#flaunch-generations-and-aerodrome-additions-added-2026-12-17)). The re-check of 2026-12-17 adds 1 record (the new zapRouter implementation) and 13 view calls, and updates 6 earlier records (see [Re-check: zapRouter upgrade and Sourcify updates](#re-check-zaprouter-upgrade-and-sourcify-updates-added-2026-12-17)).
- **Status:** research pin by a same-model AI session. It is not an audit and does not clear anything for real funds, sends or signing. Devnet and localnet rules are unchanged. No fee amount, rate or split is changed or proposed (7 Dec 17:22; F-all).
- **Inputs:** the 9 Dec queue reports `res-base-venue-dossiers` (DV-xx), `res-bnb-venue-dossiers` (Dxx), `res-evm-testnet-survey` §1 (Txx) and `res-bnb-licence-artefacts`, plus `res-base-watchlist-recheck` (Wxx) and `res-fourmeme-authority-probe` for two addresses.

## How to read a record

Each record has `chainId`, `venue`, `role`, `address`, `source`, `accessedAt`, `verifiedAt`, `deployer`, `codeHash` and `proxy`. It also has the block it was checked at, the Sourcify and explorer results, a `pinStatus` and notes.

- `verifiedAt` is the Sourcify v2 `matchId`, with the match type (`exact_match` or `match`) and the Sourcify verification time. When Sourcify has no match it says `unverified`. An explorer result (Etherscan API v2 `getsourcecode`) is kept separately in `explorer`.
- `deployer` is the deployer that Sourcify records. It is `unknown` when Sourcify has no deployment record (43 records, of which 21 come from the first build, 19 from 2026-12-12 and 3 from 2026-12-17). It is `n/a` when the address has no code. Etherscan creation lookups are not on the free plan for chains 56 and 8453, so they were not used.
- `codeHash` is keccak256 of `eth_getCode` at `checkedAtBlock`. `null` means there is no code.
- `proxy` holds the EIP-1967 implementation slot value and the decoded address, or a Safe singleton from slot 0. It is `null` when no proxy slot is set. A `null` proxy does not prove the contract cannot be changed in other ways.
- `pinStatus = pinned` means three things. The address comes from its cited source (a venue document or a recorded on-chain getter). It has code at `checkedAtBlock`. The code that runs has verified source (on Sourcify, or on Etherscan v2 where the status says `explorer-verified only`). A value of the form `pinned (…)` meets the same bar; the brackets only add context, such as the generation or "testnet only". Any value that does not start with `pinned` says what is missing or why the address must not be used. For example:
  - `code present; source unverified` (Four.meme TokenManager V1, Flaunch Base Sepolia PoolSwap and FeeEscrow)
  - `code present; implementation source unverified` (Four.meme TokenManager2, Helper3 and TRADING_FEES: only the proxy shells are verified)
  - `role unverified (contract is Multicall3); do not use` (the Virtuals "sell order")

  **Missing evidence never means safe, and an unknown value is never 0.**

**Use rule (proposal):** a later adapter should pin the pair `{chainId, address, codeHash}` and re-read the proxy slot at use time. A changed code hash or implementation pauses that venue until a reviewed update lands (A8 / 6 Dec #4 pattern). Fees and authorities are read live, never from this file.

## How the file was built

1. **Addresses** were read on 2026-12-09 with `curl -sL` from these sources:
   - Clanker `docs.clanker.world/references/deployed-contracts.md`
   - Uniswap `developers.uniswap.org/docs/protocols/v4/deployments.md` and `.../protocol-fee/deployments.md`
   - Aerodrome `raw.githubusercontent.com/aerodrome-finance/slipstream/main/README.md`
   - Zora `docs.zora.co/coins/contracts/factory` and `/hook-registry`
   - Flaunch `raw.githubusercontent.com/flayerlabs/flaunchgg-contracts/main/README.md`
   - Virtuals whitepaper contract-address page
   - Four.meme `fourmeme-docs/main/docs/integration-guide.md`
   - PancakeSwap `developer.pancake.xyz/contracts/v2/addresses` and `/universal-router/addresses`, plus the config files `infinity-{core,periphery}-bsc-base/main/script/config/bsc-{mainnet,testnet}.json`
   - `@zoralabs/protocol-deployments@0.7.6` from npm (MIT; tarball sha256 `03c9a75e…9fa7`). It was read as data and never run.

   Each record's `source` holds the exact URL.
2. **On chain:** keyless public JSON-RPC, read-only. Calls used: `eth_chainId`, `eth_getBlockByNumber`, `eth_getCode`, `eth_getStorageAt` (EIP-1967 implementation, admin and beacon slots, plus slot 0 for small proxies) and `eth_call` on public views. Mainnet reads ran with `BARK_MAINNET_READ=1`. Nothing was signed or sent. The pinned blocks are below; `blocks` in the JSON also has their hashes.

   | Chain | Endpoint | Block | Read at (UTC) |
   | --- | --- | --- | --- |
   | Base 8453 | `mainnet.base.org` | 68,176,209 | 2026-12-09 14:13:38 |
   | Base Sepolia 84532 | `sepolia.base.org` | 69,518,744 | 2026-12-09 14:13:38 |
   | BSC 56 | `bsc-dataseed.bnbchain.org` | 138,353,094 | 2026-12-09 14:17:11 |
   | BSC testnet 97 | `bsc-testnet-dataseed.bnbchain.org` | 147,483,537 | 2026-12-09 14:13:37 |

   The first BSC mainnet pass (block 138,352,618) failed 8 reads with `missing trie node`, because the public node prunes state within about a minute. All BSC mainnet records were re-read at the block above. The view calls (`viewCalls`) ran a few minutes later at their own recorded blocks.
3. **Verification:**
   - Sourcify v2 `GET /server/v2/contract/{chain}/{address}?fields=deployment,compilation` for every address with code and every EIP-1967 implementation.
   - For addresses Sourcify did not know, Etherscan API v2 `getsourcecode` (owner pick B3; free plan, read-only, under 3 calls per second). It is recorded as `https://api.etherscan.io/v2/api?chainid=<id>&module=contract&action=getsourcecode&address=<addr>&apikey=<redacted>`. The key is not in this repo.
4. **Code hashes** were computed locally with a pure-Python Keccak-256, checked against the standard test vectors and the EIP-1967 slot constant.
5. The scratch scripts are not committed (this item may change only these two files). The steps above are enough to reproduce the file.

## Coverage

| Chain | Venues covered (records; see each record's `pinStatus`) |
| --- | --- |
| Base 8453 | Clanker v5 (13), Uniswap v4 incl. protocol-fee contracts (14), Aerodrome Slipstream, three generations (17), Aerodrome v2 PoolFactory (1), Zora (4), Flaunch with the current generation, Game Mode, four legacy generations and both owners (25), Virtuals (5), PancakeSwap v2 factory as context (1) |
| Base Sepolia 84532 | Uniswap v4 (10), Clanker v4.0.0/v4.1.0 labelled "not v5" (2), Zora (2), Flaunch (4), undocumented PancakeSwap v2 factory (1) |
| BSC 56 | Clanker v5 (12), Uniswap v4 incl. protocol-fee contracts (14), Four.meme (4, plus 27 dependency and authority records added 2026-12-12 and the new zapRouter implementation added 2026-12-17), PancakeSwap v2 (4), PancakeSwap Infinity (19) |
| BSC testnet 97 | PancakeSwap v2 (2), PancakeSwap Infinity (15) |

**Absence checks** (`eth_getCode` = `0x` at the pinned block):

- Base Sepolia: the Clanker v5 factory and hook, the Aerodrome Gauges V3 PoolFactory, the Four.meme Base Helper3 and the Infinity Universal Router.
- BSC testnet: the Clanker v5 BNB factory, the Four.meme TokenManager2 and Helper3, and the Uniswap v4 BNB PoolManager.

These confirm T1 and D7: Clanker v5, Four.meme and Aerodrome have no testnet deployment at their mainnet addresses, and Uniswap v4 has none on BSC testnet. Absence at one address does not prove there is no deployment anywhere.

Not pinned:

- Clanker v4 mainnet contracts.
- Flaunch contracts other than the hooks, ERC721s, fee calculators, BidWalls, registry, PoolSwap and FeeEscrow listed in the 2026-12-17 section (for example ReferralEscrow, the treasury managers, AnyFlaunchZap, MemecoinVesting and the legacy BidWalls and fee calculators).
- The Aerodrome v2 `Pool` implementation `0xA4e46b4f…D6d7`.
- PancakeSwap v3.
- Virtuals BondingConfig (its full address is not in the inputs).
- Base Sepolia contracts for Aerodrome, Four.meme and Infinity (none are documented).

## Conflicts resolved (with evidence)

| ID | Question | Resolution | Evidence (all 2026-12-09) |
| --- | --- | --- | --- |
| DV-01 | Clanker lists Base Quoter `0x0d5e…048D`; Uniswap lists `0xE1A6…CA47`. | **Pin `0xE1A6…CA47`.** Both are real v4 quoters for the same PoolManager. `0x0d5e…` is the launch-era "Quoter", deployed by the PoolManager deployer `0x2179a608…`. `0xE1A6…` is the "V4Quoter" in Uniswap's current table. `0x0d5e…` is recorded as "listed by one source only; do not use". | `poolManager()` = `0x498581ff…2b2b` on both. Sourcify: `0x0d5e…` "Quoter", matchId 6016930, deployed block 25,350,995. PoolManager deployed block 25,350,988 by the same deployer. `0xE1A6…` "V4Quoter", matchId 58823447, deployed block 30,016,034 by `0x6ed14770…`. Code hashes differ. |
| DV-08 | Aerodrome has three deployment generations. | **All three are pinned and labelled.** Gauges V3 is "current" per the README. Initial and Gauge Caps are "older generation, still live", because existing pools still trade on them. All three factories have the same `swapFeeManager()`, Safe `0xe6a4…2075` (3 of 7, Safe 1.3.0). Each factory's `swapFeeModule()` is that generation's DynamicSwapFeeModule. | Slipstream README sections; on-chain `swapFeeManager()`, `owner()`, `swapFeeModule()`, `getThreshold()`, `getOwners()`; Sourcify exact_match on 13 of 14 Aerodrome contracts (the Initial PoolFactory is a `match`). |
| DV-12 | The ZoraV4CoinHook address on Base is not in Zora's docs. | **`0x0469a4bd…50c0`.** It is returned by `hook()`, `contentCoinHook()` and `creatorCoinHook()` on the Base ZoraFactory (`contractVersion()` "2.6.0"). | Sourcify `match` "ZoraV4CoinHook" (matchId 25876167). Its deployer `0x12125c8a…` is also the ZoraHookRegistry deployer. |
| DV-21 | The Uniswap v4 Base Sepolia addresses were docs-only. | **9 of 10 pinned:** code is present and Sourcify verifies the source. **ReservesLens `0x0000001b…865B` has no code on Base Sepolia,** although Uniswap lists it (open item O-4). Base Sepolia `protocolFeeController()` = 0, so testnet fee behaviour differs from Base mainnet. | `eth_getCode`; Sourcify; PoolManager views. |
| T5 | PancakeSwap v2 factory bytecode on Base Sepolia, with unknown provenance. | **Provenance inferred, not confirmed.** Sourcify records deployer `0xDFA1A2Df…` on Base Sepolia and the same deployer for the documented Base mainnet factory at the same address (same account, same nonce). Pancake still does not document it, so it stays unofficial. | Sourcify exact_match on both chains; `feeToSetter()` = that deployer on Base Sepolia. |
| T10 / D14 | Testnet contracts not on Sourcify. | **Explorer-verified:** BSC testnet PancakeRouter, Infinity Vault, Infinity Universal Router and test WBNB are source-verified on BscScan (via Etherscan v2). **Still unverified:** Four.meme TokenManager V1 (proxy and implementation) and the implementations behind TokenManager2, Helper3 and TRADING_FEES. | Etherscan v2 `getsourcecode`; Sourcify 404. |
| W07 | Virtuals creator vault and sell wall. | **No code on Base** at the pinned block. Recorded as "do not use". The listed "sell order" `0xF8DD…809e` verifies as Multicall3, so its Virtuals role is unverified (status `role unverified (contract is Multicall3); do not use`). | `eth_getCode`; Sourcify. |
| W02 | The Flaunch Base ERC721 `0x475a…6F7D` is only a partial Sourcify `match`. | **Resolved 2026-12-17: the metadata hash differs, nothing else.** The only runtime transformation Sourcify lists for it is `cborAuxdata` (the compiler metadata hash, offset 7538). The other Flaunch partial matches and the Aerodrome v2 PoolFactory add only immutables and library links, and exact matches carry those too. A partial match is recorded as "match (metadata hash differs)", not as unverified. | Sourcify v2 `runtimeBytecode.transformations` (2026-12-17); each record's `sourcify.runtimeTransformations` |
| FL-5 | The SDK's Base `FlaunchAddress` looks like the v1 Flaunch ERC721. | **It is FairLaunch `0xCc7A…b63B`**, the same address as the SDK's `FairLaunchAddress`. The v1 ERC721 is `0x6A53…9571`, returned by the v1 hook's `flaunchContract()`. It is in neither the SDK maps nor the README tables. The FairLaunch record has the status `context only`, so that nobody uses it as the ERC721. | Sourcify name `FairLaunch`; its `positionManager()` is the v1 hook; `flaunchContract()` and `positionManager()` on chain (2026-12-17) |

## Conflicts and gaps left open

| ID | Open item | Why it stays open | Next step (proposal) |
| --- | --- | --- | --- |
| O-1 | **Zora Base Sepolia factory.** The docs give `0x7777…baF3`; `@zoralabs/protocol-deployments@0.7.6` gives `0xaF88…5e4a`. | Both are ZoraFactory proxies at `contractVersion()` "1.0.0" from the same deployer as the Base factory. `hook()` reverts on both. Neither matches Base (2.6.0), so Base Sepolia is not a Zora rehearsal target. | Ask Zora which is canonical. Treat Zora as having no usable testnet until then. |
| O-2 | **Infinity live fee controllers differ from Pancake's config repo.** `CLPoolManager.protocolFeeController()` = `0x74aa…cb5c` and `BinPoolManager.protocolFeeController()` = `0xc809…ec54`. The config names `0x15F6…eb4c` and `0xDBA4…214d`. | The live values are pinned and the config values are kept as "listed, not live". All four have `owner()` `0x75a9…8e`, an EIP-1967 proxy whose implementation has no verified source, so its type is unknown. The testnet config matches the chain. | Fee reads must use the pool manager getter, never the config file. Probe `0x75a9…` read-only before any integration (6 Dec #2). |
| O-3 | **Which Universal Router is current.** Uniswap lists three per chain (base, 2.1.1, 2.1.2) on Base and on BSC. | All six have verified source. The docs do not say which one Uniswap's own interface uses. | Decide in the EVM read/trade adapter spec. Do not guess. |
| O-4 | **Base Sepolia ReservesLens** is listed with no code. | A documentation error or a deployment that never happened. | Tell Uniswap; never call it. |
| O-5 | **Quoter `0x0d5e…` vs `0xE1A6…`** behave the same? Who controls deployer `0x6ed14770…`? | Contract name, PoolManager and deployer were checked. Quote equality was not, and the deployer's identity was not checked. | Only matters if someone wants `0x0d5e…`; the pin uses `0xE1A6…`. |
| O-6 | **Authority holders.** See the list below. | Code type and threshold were read. Who the keyholders are was not checked. | 6 Dec #2 probes before any integration. |
| O-7 | **43 records lack a deployer**, because Sourcify has no deployment record (e.g. Infinity BSC Vault, Clanker Base Launch Validation, the BSC Uniswap V4FeeAdapter, most BSC-testnet Infinity contracts). | Etherscan creation lookups are not on the free plan for 56/8453. Testnet creation lookups were not tried. | Fill from a free source if one appears. No spend. |

Authority holders behind O-6:

- Clanker v5 factory owner `0x87f4…af15`. It has no code (an EOA) on both Base and BSC.
- Aerodrome swap-fee Safe (3 of 7).
- Pancake v2 `feeToSetter` Safe (3 of 7).
- Infinity owner Safe `0xfa20…6047` (3 of 7).
- Zora factory owner Safe (3 of 6).
- Flaunch: the single EOA `0xB8A70b4d…A973` that owns every current-generation contract, and the Safe `0x0646441c…fb6e` (3 of 5) that owns the legacy generations (added 2026-12-17).
- Uniswap PoolManager owners. These are a CrossChainAccount on Base and a Wormhole message receiver on BSC; reading them as governance relays is an interpretation.

## What stays unverified

- The identities behind every Safe, EOA and relay listed under O-6, and the type of `0x75a9…8e`.
- Four.meme on BSC. For TokenManager2, Helper3 and TRADING_FEES only the proxy shells are verified, not the implementations (status `code present; implementation source unverified`). TokenManager V1 has neither its proxy nor its implementation verified (status `code present; source unverified`). Of the 27 dependency and authority records added on 2026-12-12, only AddressSet is a Four.meme contract whose running code has verified source. Several proxy shells are verified but their implementations are not. The full list of what stays unverified is in the next section. The zapRouter implementation that replaced the pinned one on 2026-12-12 has no verified source either (see the re-check section).
- Flaunch Base Sepolia PoolSwap `0xB32a…5c5c` and FeeEscrow `0xF4AF…4FCa`: neither Sourcify nor Etherscan v2 has their source (status `code present; source unverified`). The Flaunch Base ERC721 is a partial Sourcify `match`, and W02 is resolved as a metadata-hash difference only (see the 2026-12-17 section).
- The Virtuals role of the "sell order" `0xF8DD…809e`, which is a Multicall3 (W07).
- Base Sepolia Zora: which factory is canonical (O-1).
- Which Universal Router is current on each chain (O-3).
- Deployers missing from Sourcify (O-7).
- Owner and `feeTo` types not checked: Uniswap Base Sepolia PoolManager `owner()`, Pancake v2 `feeTo()` on 56 and 97, and the Base `feeToSetter()`.
- Licences. This file pins addresses only; licence posture stays in the licence reports. Invoking a contract still needs the B9 legal answers where those apply.
- Everything here is a point-in-time read at the blocks above. Proxies, owners and fee controllers can change after them.

## Four.meme dependency contracts (added 2026-12-12)

- **Item:** `docs-evm-addresses-fourmeme-deps`. Docs only. Same-model AI work, not an audit. Nothing here clears Four.meme for quotes, trading, sends or real funds. C1, K3, D1, P8 and Money 3 (A) still apply. No fee amount, rate or split is recorded.
- **Why:** the two CRITICAL bytecode reviews of 9 Dec found contracts that gate or serve every Four.meme TokenManager2 (TM2) trade, and none of them was in this file. They include the halt registry that a single key can use to stop buys and sells (Money 3 (A)).
- **Inputs** (queue reports on netcup, `~/code/bark-queue/reports/2026-12-09/`; not in this repo):
  - `rev-fourmeme-impl-bytecode.md`: section 1 address table and findings R1–R5.
  - `rev-fable-fourmeme-impl-bytecode.md`: findings N1–N7.
  - `res-fourmeme-safe-nonce-history.md`: sections 3–4 (RefKeeper, TOKEN_SWAP, operator labels).
  - `res-fourmeme-authority-probe.md` and `rev-fourmeme-authority-probe.md`: getter values and Helper3 wiring.
  - The full operator EOA address is taken from [`docs/venues/evm-authority-watch.md`](../../../venues/evm-authority-watch.md).
- Each new record and view call has `"addedBy": "docs-evm-addresses-fourmeme-deps"`. The top-level `additions` entry holds the blocks, hashes and method.

### How they were read

Every address was re-read in this item. No value was copied from a report without a fresh read. The method was the same as above (keyless public JSON-RPC, read-only, `BARK_MAINNET_READ=1`, nothing signed or sent). One change: the reads were sent as batched requests. That kept every state read inside the public node's roughly one-minute pruning window, at one request per second.

| Block | Hash | Read at (UTC) | What |
| --- | --- | --- | --- |
| 138,856,054 | `0xd53cc6581a51ae94b9f676fd5289928bf56963e0ecca65bdec76f4cb5b108353` | 2026-12-12 05:11:52 | Code and code hash, EIP-1967 implementation, admin and beacon slots, slot 0, `owner()`, Safe threshold and owners, `size()`, the deployer EOA's roles, TM2 slot `0x170` and getters, and trade-gate slots `0x191`/`0x192` |
| 138,856,263 | `0x5cb7dd5697dfac8c8b53ebf0a5d1a055718f0fe9ff26196082973dc5bba54424` | 2026-12-12 05:13:26 | Gate treasury Safe: code, `VERSION()`, threshold, owners |
| 138,856,389 | `0x63c709a76afb7fb133f40bb54893805b84cec57f16991b22fd6380b53e820847` | 2026-12-12 05:14:22 | Operator EOA: code, nonce and roles on six contracts |

Sourcify v2 was queried keylessly for every address (2026-12-12 05:12 UTC). Etherscan v2 was **not** used, because this item has no explorer key. Where the reviews quote an Etherscan result, the record says it was "not re-checked". Role and function names (`isHalted`, `halt`, `isAgent`, `_referralRewardKeeper`, `TOKEN_SWAP`, zapRouter, treasury) are openchain selector hash matches or report labels, not verified source. Role ids are `keccak256("ROLE_OPERATOR")` and `keccak256("ROLE_DEPLOYER")`. No bytecode or decompiled logic is copied (P7).

**Cross-checks against the reports (all match):**
- The keccak code hashes of the trade-gate proxy (`0x124781bc…53f8`) and the factory (`0xe27bfa39…c415`) match.
- Every EIP-1967 implementation matches section 1.
- TM2 slot `0x170` is the trade-gate proxy.
- `owner()` of every proxy and of the launch-fee receiver is the 3-of-7 Safe.
- AddressSet's owner is the 2-of-4 Safe with `size()` 14. WHITE_LIST's owner is the deployer EOA with `size()` 9.
- The deployer EOA holds OPERATOR on the halt registry and on TRADING_FEES, and OPERATOR plus DEPLOYER on the isAgent registry.
- The deployer EOA's EIP-7702 delegate is `0x63c0c19a…e32b`.
- The TOKEN_SWAP implementation is the one set by the Safe's last `upgradeTo` (nonce 142).

**New in this item:** the operator EOA `0x5c2356f07a88580827a23e88433f857bdfaf5e2a` holds OPERATOR on the halt registry `0xbf7b…37ef` (block 138,856,389). The reports only tested the deployer EOA there. So both single keys named under Money 3 (A) can call `halt(uint256,bool)` today, not only `suspendTrading`. Other role holders stay **unknown**, because roles cannot be listed without logs. This is a fact for the authority-watch spec (`docs/venues/evm-authority-watch.md`, outside this item's areas). The spec is not changed here.

### Records added

`P` = `code present; implementation source unverified` (a proxy whose shell may be verified but whose implementation is not). `U` = `code present; source unverified`.

| Address | Role | Status |
| --- | --- | --- |
| `0xbf7b46ebc99ab01d08dfc77a8d64e6398abd37ef` | Halt registry (proxy; shell Sourcify-verified). Every buy and sell checks `isHalted(creatorId)`. | P |
| `0xc83bfc24fe879d68b1b727b0605c23c502a9e148` | Halt registry implementation | U |
| `0x0e562459b063c244c67f58ef526fb2583bec018f` | Trade gate in TM2 slot `0x170` (proxy). Called only for ERC20-quoted tokens. | P |
| `0xabb79298f1567ebc0dcc209774db07e19b6738d3` | Trade-gate implementation | U |
| `0x09b44a633de9f9ebf6fb9bdd5b5629d3dd2cef13` | `isAgent` registry (proxy; shell Sourcify-verified) | P |
| `0x8366e7f3b9077c9b209fe918cea80accac58cc89` | `isAgent` registry implementation | U |
| `0xee5617402708bc9560772f753213ddae852c38ed` | Proxy hard-coded in TM2 and passed into library A on sells. Its role is unverified. | P |
| `0xee49f18998a86401a7aba27d970378853054ae5f` | Its implementation | U |
| `0xd876272002ecec9b11045eef4481c91a4e5bb130` | Launch-fee receiver hard-coded in TM2 (Safe-owned) | U |
| `0x28c4de81216334822a5f6a9c7fef9c84709c8c96` | Library A | U |
| `0x427ed4ea975a3c7d637039a2d15b96019321cc4f` | Library B | U |
| `0x477ce8f627b91ae49576c624c8a35cad7832729d` | Library C | U |
| `0xf1e382321017d665c57458b26ca0e07a3eaa196f` | Library D (createToken) | U |
| `0x5042c0fd01adb0e068687297caa9a160f453cdd2` | AddressSet, read by every trade. Owner: the 2-of-4 Safe. | `pinned (source-verified: Sourcify match, MIT SPDX headers; BscScan not re-checked)` |
| `0xa285353bfd31fc949d37305d5610d0ef7f378cf9` | WHITE_LIST. Owner: the deployer EOA. | U |
| `0x8d369b8c1750700f257939983cb76531b4cb2953` | Factory that holds the TM2 DEPLOYER and OPERATOR roles | U |
| `0x2b6e6e4def77583229299cf386438a227e683b28` | TM2 referral reward keeper ("RefKeeper") | U |
| `0x53fc1f9299d81d5c6b1ee860b4254d114b916bb1` | Helper3 `TOKEN_SWAP` (proxy; shell Sourcify-verified) | P |
| `0xe1ec1906889f80666451b11a59ffc0c02828e218` | `TOKEN_SWAP` implementation | U |
| `0x5d38bc071eb460e0c8513d481a4c57c00efec697` | Trade gate's zapRouter, slot `0x191` (proxy; shell Sourcify `exact_match`) | P |
| `0x31b4d1c650fc1d25d49ab2c2387853ecbc9c4eb2` | zapRouter implementation (superseded at block 138,900,669; see the 2026-12-17 re-check) | U |
| `0x161dd0cfdb0aa25e2504f725655ef9b799375b71` | Owner Safe, 3 of 7, of TM2 and every Safe-owned dependency | `authority` |
| `0x48735904455eda3aa9a0c9e43ee9999c795e30b9` | Safe, 2 of 4: AddressSet owner and TM2 `_feeRecipient` | `authority` |
| `0x7cf6b1c47b4a199a4af6da22726c2c8bfa64a3f1` | Trade gate's treasury, slot `0x192` (Safe 1.4.1, 2 of 4, different owners) | `authority (Safe; recipient of the trade gate's OPERATOR sweep)` |
| `0xe096774fef711a0b28cb7bc9839b892bd5e2f603` | Deployer EOA: a single key with OPERATOR on the halt registry | `authority (EOA, deployer; EIP-7702-delegated)` |
| `0x5c2356f07a88580827a23e88433f857bdfaf5e2a` | Operator EOA: a single key with OPERATOR on TM1, TM2, the trade gate, the halt registry and TRADING_FEES | `authority (EOA)` |
| `0x63c0c19a282a1b52b07dd5a65b58948a07dae32b` | Code that the deployer EOA delegates to (`EIP7702StatelessDeleGator` per Sourcify). Not a Four.meme contract. | `context only (source-verified on Sourcify, exact_match)` |

The TM2 implementation `0x1f3aff43…ea8f` is already in the TokenManager2 record's `proxy` field. Its slot was re-read and is unchanged, so it has no separate record.

### Not added

- **Only truncated forms in the inputs:** the TM1 role contract `0x172b750a…7266` (`c-172b`), the TokenCreator `0x757eba15…6f85`, the library C lockers `0x25c9…` and `0x1600…946c`, the sibling proxy `0x0222…9325` that the Safe withdrew from, and the OpenFour contracts (e.g. FeeRouter `0x7383…b9a2`). Guessing a full address is not allowed. A later item can read them from their getters.
- **Outside the dependency scope:** the createToken signer `0xc53dae61…8f2f` (launch only, not trades), the ex-operator `0x74d86638…f5b3` (it holds no TM2 role per `rev-fourmeme-authority-probe`), the per-token contracts in TM2 mapping `0x16f` (one per token), the historical implementations in the nonce-history report, and the Safe owner keys (listed raw in `viewCalls` only).

### What stays unverified (these additions)

- **No verified source for the running code** (not on Sourcify; Etherscan not re-checked): every implementation above (`0xc83b…e148`, `0xabb7…38d3`, `0x8366…cc89`, `0xee49…ae5f`, `0xe1ec…e218`, `0x31b4…4eb2`), the launch-fee receiver `0xd876…b130`, libraries A–D, WHITE_LIST `0xa285…8cf9`, the factory `0x8d36…2953` and RefKeeper `0x2b6e…3b28`.
- **Proxy shells not verified on Sourcify:** the trade gate `0x0e56…018f` (its code hash equals the verified zapRouter proxy, so the same shell source is an inference) and `0xee56…38ed`. The reviews report both as Etherscan-verified shells; that was not re-checked.
- **Roles:** what `0xee56…38ed`, the `isAgent` registry, WHITE_LIST and RefKeeper do; how `creatorId` is derived; and the semantics of the trade gate and zapRouter. All come from bytecode reading or labels, not source.
- **Authorities:** every Safe owner identity, who controls the two single-key EOAs, and all other OPERATOR or DEPLOYER holders (unknown, not "none").
- **AddressSet:** BscScan verification and its MIT licence (reported by the review) were not re-checked on BscScan. Sourcify verification and its MIT SPDX headers were re-checked.
- **Point in time:** everything here is a read at the blocks above. Halt state, roles, owners and implementations can change at any block, and `halt` emits no event. A later adapter re-reads all of them live, at every quote (Money 3 (A)).


## Flaunch generations and Aerodrome additions (added 2026-12-17)

- **Item:** `docs-evm-addresses-flaunch-gens`. Docs only. Same-model AI work, not an audit. Nothing here clears Flaunch or Aerodrome for quotes, trading, sends or real funds. No fee amount, rate or split is recorded here, and Bark's own fee stays at 0 bps.
- **Why:** the 15 Dec queue report `res-evm-base-venue-followups` (§1.1, §2.1) found seven Flaunch hook generations serving coins on Base with only one pinned (FL-1). It also found a single EOA owning the current Flaunch contracts (FL-2), missing licence rows (FL-4) and an SDK naming quirk (FL-5). On Aerodrome, the v2 PoolFactory and two unstaked-fee modules were not pinned yet.
- **Inputs:** that report (on netcup under `~/code/bark-queue/reports/2026-12-15/`, not in this repo). The Flaunch README at `flayerlabs/flaunchgg-contracts@77d7d23c`, which was still the head of its `main` branch on 17 Dec. The MIT SDK `@flaunch/sdk@0.17.1`, with its npm `dist.integrity` recomputed and matching, read as data and never run. The Aerodrome v2 README at `aerodrome-finance/contracts@1ba30815`.
- Each new record and view call has `"addedBy": "docs-evm-addresses-flaunch-gens"`. Notes that start with the item id were appended to seven earlier records (the Flaunch hook, ERC721, PoolSwap and FeeEscrow pins, the Aerodrome Safe and two Slipstream factories); no earlier value was changed. The licence rows are in [`base-venues.md` §7.1](../licences/base-venues.md#71-added-17-dec-2026-game-mode-the-remaining-current-contracts-and-the-legacy-generations-fl-1-fl-4-fl-5).

### How they were read

Every value was read fresh in this item, with the same method as above: keyless public JSON-RPC, read-only, `BARK_MAINNET_READ=1`, nothing signed or sent. All reads were batched and pinned to one finalized block:

| Block | Hash | Read at (UTC) | Endpoint |
| --- | --- | --- | --- |
| 71,480,698 (Base 8453) | `0x016294349e933ca6847dd6e603913f882dc46f90108a1c38ad03b1a32e486f9b` | 2026-12-17 06:09:37 | `base-rpc.publicnode.com` |

Sourcify v2 was queried keylessly for every address (2026-12-17 06:06–06:15 UTC), with the runtime transformations included. Etherscan v2 was not used. No bytecode or source was copied (P7).

**Cross-checks (all hold):**
- Each hook's `flaunchContract()` returns its ERC721, and that ERC721's `positionManager()` returns the hook, for all seven generations.
- The code hashes of five earlier pins have not changed since block 68,176,209: the Flaunch PositionManager, ERC721, PoolSwap and FeeEscrow pins, and the Aerodrome swap-fee Safe.
- `feeCalculator()` of all three current hooks is the FeeCalculatorDispatcher (as the report found).
- `unstakedFeeModule()` of the Gauge Caps and Initial factories returns the two new modules, and each module's `factory()` points back to its factory.

### Records added

`L` = `pinned (older generation, still live)`. Legacy here means the README says superseded hooks still serve the coins launched on them, and coins never migrate. Code and owner are present at the block above; swap activity was not read.

| Address | Role | Status |
| --- | --- | --- |
| `0x6ea0edee449a287504990df8d87951b9436825dc` | Flaunch AnyPositionManager (hook), current generation | pinned |
| `0x299c7e6992a4630d77a8cbd60aa78e17189e53f7` | Flaunch AnyFlaunch (ERC721), current generation | pinned |
| `0xe753a351fb498051a09dc130fcc29aebc76525dc` | Flaunch AnyPositionManager (vested hook, Game Mode v1.5.0) | pinned |
| `0xcc6c194fd1d2fbe5fcf2f228dfdf3892bfc76c9c` | Flaunch AnyFlaunch (vested ERC721, Game Mode v1.5.0) | pinned |
| `0x51bba15255406cfe7099a42183302640ba7dafdc` | Flaunch PositionManager (hook), legacy v1 | L |
| `0x6a53f8b799be11a2a3264ef0bff183dcb12d9571` | Flaunch ERC721, legacy v1 (on-chain `flaunchContract()`; not in the SDK, FL-5) | L |
| `0xf785bb58059fab6fb19bdda2cb9078d9e546efdc` | Flaunch PositionManager (hook), legacy V1_1 | L |
| `0xb4512bf57d50fbcb64a3adf8b17a79b2a204c18c` | Flaunch ERC721, legacy V1_1 | L |
| `0x23321f11a6d44fd1ab790044fdfde5758c902fdc` | Flaunch PositionManager (hook), legacy V1_2 | L |
| `0x516af52d0c629b5e378da4dc64ecb0744ce10109` | Flaunch ERC721, legacy V1_2 | L |
| `0x8dc3b85e1dc1c846ebf3971179a751896842e5dc` | Flaunch AnyPositionManager (hook), legacy v1 | L |
| `0xc5b2e8f197407263f4b62a35c71bfc394ecf95d5` | Flaunch AnyFlaunch (ERC721), legacy v1 | L |
| `0xdbc2f399bbac8cd766f20c9b917a9a6ecad5bc4b` | Flaunch FeeCalculatorDispatcher | pinned |
| `0xd8e46a2ca31915d9b76cc8e6b365b7ed46b77b01` | Flaunch SpendGatedSignerFeeCalculator v1 (Game Mode) | pinned |
| `0x91938a66323725252043c03ad3066542ac793057` | Flaunch SpendGatedSignerFeeCalculator v2 (Game Mode) | pinned |
| `0x0dae90b70f62ce3b1d5278f4763bd1f595d6a687` | Flaunch BidWall, current generation | pinned |
| `0x9d58ca8011096ad711babf0d990c45b9d5bb047d` | Flaunch AnyBidWall, current generation | pinned |
| `0x26958422636655b5a4ece23a062e2eb61332c6da` | Flaunch PairedTokenRegistry | pinned |
| `0xcc7a4a00072ccbeeebd999edc812c0ce498fb63b` | Flaunch FairLaunch v1, the SDK's Base `FlaunchAddress` (FL-5) | `context only (FairLaunch, not an ERC721; do not use as the Flaunch ERC721)` |
| `0xb8a70b4d1547bf6193bd67a73f4f98ea9fd0a973` | Owner EOA of every current Flaunch contract | `authority (EOA, deployer)` |
| `0x0646441c3ec556c1994420c3f9b0f31279befb6e` | Owner Safe (3 of 5) of all the legacy Flaunch hooks and ERC721s | `authority` |
| `0x420dd381b31aef6683db6b902084cb0ffece40da` | Aerodrome v2 PoolFactory (basic pools) | pinned |
| `0xccc21f4750e8b3e9c095bcb5d2ff59247a2ccd35` | Aerodrome Slipstream UnstakedFeeModule, Gauge Caps generation | L |
| `0x0ad08370c76ff426f534bb2affd9b5555338ee68` | Aerodrome Slipstream UnstakedFeeModule, Initial generation | L |

### Flaunch generations at a glance

"Launch NFTs" is `nextTokenId()` minus 1 on the generation's ERC721: the counter starts at 1 and only ever counts up (`Flaunch.sol`), and burns are not subtracted. It counts launches, not coins that still trade.

| Generation | Hook | ERC721 | `owner()` | `feeCalculator()` | Launch NFTs |
| --- | --- | --- | --- | --- | --- |
| V1_3 (current) | `0x588C…25DC` (earlier pin) | `0x475a…6F7D` (earlier pin) | EOA | dispatcher `0xdbC2…bc4b` | 3,377 |
| Any V1_3 (current) | `0x6eA0…25Dc` | `0x299c…53F7` | EOA | dispatcher | 0 |
| Any vested (Game Mode) | `0xE753…25DC` | `0xCC6C…6C9c` | EOA | dispatcher | 14 |
| v1 (legacy) | `0x51Bb…AFDC` | `0x6A53…9571` | Safe | `0xaA27…faB9` (README: StaticFeeCalculator) | 4,777 |
| V1_1 (legacy) | `0xF785…Efdc` | `0xB451…C18C` | Safe | `0xaA27…faB9` | 30,096 |
| V1_2 (legacy) | `0x2332…2FDc` | `0x516a…0109` | Safe | `0xaA27…faB9` | 121,099 |
| Any v1 (legacy) | `0x8DC3…e5dC` | `0xc5B2…95D5` | Safe | zero address (none set) | 1,542 |

- About 98% of all Flaunch launch NFTs on Base (157,514 of 160,905) were minted on the four legacy generations. A reader that knew only the V1_3 hook would mark nearly every Flaunch coin as "unpinned hook → unknown". That state is safe but close to useless, which is why FL-1 mattered.
- The Any v1 hook returns the zero address from `feeCalculator()`. Which fee then applies was not read: it is unknown, never 0.
- The legacy fee calculator `0xaA27…faB9` and the legacy BidWalls (`0x6668…8aa8`, `0x7f22…ef9c`, `0x2154…40df`) are named by the hooks, but they are not pinned here.

### Owners (FL-2)

- **Current generation: one EOA, `0xB8A70b4d…A973`.** It has no code, and its nonce is 753 at the block above. It is `owner()` of the three current hooks, their ERC721s, both BidWalls, the FeeCalculatorDispatcher, both SpendGated calculators and the PairedTokenRegistry. Sourcify also records it as the deployer of every contract here that has a deployment record. On the current hooks it can swap the fee calculator at any time (`setFeeCalculator` is `onlyOwner`). So a Flaunch read must re-read `feeCalculator()` live and disclose that a single key controls it.
- **Legacy generations: the Safe `0x0646441c…fb6e`, 3 of 5.** Slot 0 holds the Safe L2 v1.3.0 singleton `0xfb1bffc9…191ea`, and `VERSION()` is "1.3.0". It has no modules and its guard slot is 0. The fallback handler is the canonical CompatibilityFallbackHandler v1.3.0. Its nonce is 84. All five owners have no code (raw list in `viewCalls`). Sourcify has no match for this address. Its code hash equals that of the Aerodrome Safe proxy, which Sourcify verifies, so the proxy source is an inference.
- Neither owner sits behind a timelock: `owner()` returns the EOA or the Safe itself, and the Safe has no module or guard. Who holds the keys is unverified for both.

### Aerodrome additions

- **v2 PoolFactory `0x420DD381…40Da`** (README line 99). Sourcify `match`, which differs only in `cborAuxdata` plus two immutables. `feeManager()` and `pauser()` are both the 3-of-7 Safe `0xe6a41fe6…2075`. That Safe can change any v2 pool's fee and can pause every v2 swap, with no delay. `voter()` is the pinned Voter, `isPaused()` is false, and there are 30,110 pools (`allPoolsLength()`). `implementation()` is the v2 Pool `0xA4e46b4f…D6d7` (not pinned). Fee values are not recorded: v2 fees are in bps (Slipstream uses pips) and are read live, never from this file.
- **Unstaked-fee modules:** Gauge Caps `0xccc21f47…cd35` (`exact_match`) and Initial `0x0ad08370…ee68` (`match`, only `cborAuxdata` differs). Both are `CustomUnstakedFeeModule`. Each set has 14 files, GPL-2.0-or-later 9 and MIT 5, like the Gauges V3 module (bundle sha256 `999b2b5e…` and `5c963f22…`, §0 formula of the licence register). They are invoke only (P7). This item does not edit §5 of the licence register, because its licence scope is §7.
- With these records, one Safe holds every fee and pause role on all four Aerodrome factories: `feeManager` and `pauser` on v2, and `owner`, `swapFeeManager` and `unstakedFeeManager` on each Slipstream generation.

### What stays unverified (these additions)

- Who controls the Flaunch EOA, the five owner keys of the legacy Safe and the seven Aerodrome Safe owners.
- The legacy Flaunch Safe's proxy source (Sourcify 404, and sharing a verified Safe proxy's code hash is only an inference).
- The fee that applies on the Any v1 hook, which has no calculator set, and every Flaunch fee figure: unknown until a live read exists.
- Swap activity on the legacy hooks; "still live" rests on the README statement plus code and owner at the block.
- The deployers of the Any V1_3 hook and the legacy Safe (Sourcify has no deployment record).
- **Point in time:** owners, fee calculators, modules and the pause state can change at any block. A later adapter re-reads them live and pauses on a changed code hash (A8 / 6 Dec #4 / D1).

## Re-check: zapRouter upgrade and Sourcify updates (added 2026-12-17)

- **Item:** `docs-evm-addresses-recheck-1215`. Docs only. Same-model AI work, not an audit. Nothing here clears Four.meme, Uniswap v4, Zora or PancakeSwap for quotes, trading, sends or real funds. No fee amount, rate or split is recorded, and Bark's own fee stays at 0 bps.
- **Why:** the 15 Dec queue report `res-evm-data-followups` (§D1, F2 and F9) re-checked every pinned address on Sourcify. It found one proxy upgrade after its pin, one new Sourcify `exact_match` and three Sourcify matches that the first build never recorded.
- **Inputs:** that report (on netcup under `~/code/bark-queue/reports/2026-12-15/`, not in this repo). Every value below was read again in this item; nothing was copied from the report without a fresh read.
- The new record and the 13 view calls have `"addedBy": "docs-evm-addresses-recheck-1215"`. Six earlier records were updated; each gained a note starting with the item id. No other record changed.

### How they were read

Keyless public archive JSON-RPC on `bsc.rpc.sentio.xyz`, read-only, `BARK_MAINNET_READ=1`, one request at a time about 1.1 s apart. Nothing was signed or sent. Each read names its block number:

| Block (BSC 56) | Hash | Time (UTC) | What was read |
| --- | --- | --- | --- |
| 138,900,668 | `0xa0ba7e23801027a33137a427c2ca4f3b3117808541f96500a4bbc07752e89784` | 2026-12-12 10:47:30 | the zapRouter implementation slot (old value), owner Safe `nonce()` 172, code of the new implementation |
| 138,900,669 | `0xc8779fa983d3bc43d65b79f2010bea66623a0c24a6bd0f90f10ebf7041b10cba` | 2026-12-12 10:47:30 | the implementation slot (new value), the `Upgraded(address)` log, the upgrade transaction, owner Safe `nonce()` 173 |
| 139,887,141 (finalized at read time) | `0xc0e323e47f7ec337109024f51433241faeaf5c9b000a2862db9be36cefa3f75e` | 2026-12-17 14:12:41 | EIP-1967 implementation, admin and beacon slots of the proxy and of the new implementation; code hashes of the proxy and both implementations; `owner()`; owner Safe `nonce()` |

Both 12 Dec blocks carry the same timestamp, because BSC blocks are sub-second. Sourcify v2 was queried keylessly on 2026-12-17 at 14:13 UTC. For each match filled in, the keccak256 of Sourcify's on-chain runtime bytecode was compared with the record's `codeHash`, and all four are equal. Code hashes were computed locally with OpenSSL 3.5 `KECCAK-256`, checked against the empty-input vector. Etherscan v2 was not used.

### zapRouter upgrade (F2)

- **Proxy** `0x5d38bc071eb460e0c8513d481a4c57c00efec697`, the trade gate's zapRouter (slot `0x191`). Its EIP-1967 implementation slot held `0x31b4d1c6…4eb2` at the pin (block 138,856,054) and still at block 138,900,668. From block 138,900,669 it holds `0x41e81a7c6d580c934a4d2db809c57eae3fce95e5`.
- **Who changed it:** transaction `0xbe65b77a…5d481d55eb` calls `execTransaction` (selector `0x6a761202`) on the owner Safe `0x161dd0cf…5b71` (3 of 7). It was sent by Safe owner `0x4682a691…70cd`. The Safe's `nonce()` is 172 at block 138,900,668 and 173 at block 138,900,669. The proxy's only log in that block is `Upgraded(address)` with the new implementation.
- **At block 139,887,141:** the implementation slot still holds the new address. The admin and beacon slots are zero. The proxy's code hash is unchanged. `owner()` is still the owner Safe. The Safe's `nonce()` is now **175**: it has run two more steps since the upgrade, and the 15 Dec report saw only the first of them. Neither step was decoded here.
- **New implementation:** 24,281 bytes, keccak256 `0x483ed830…f3ead36`, already present one block before the upgrade. Sourcify answers 404. Its own EIP-1967 slots are zero. Status: `code present; source unverified`. As in the 15 Dec report, the rev-night-61 M3 interim rule was applied. Only the code length and its hash were taken, so what the contract does is unknown.
- **Old implementation** `0x31b4…4eb2`: its record keeps the 2026-12-12 values and gains the note "superseded at block 138,900,669". Its code is still present with the same hash, and Sourcify still answers 404.
- **In the JSON:** the proxy record keeps its `proxy` block as the pin at block 138,856,054. A new field, `implementationHistory` (described in `fieldNotes`), lists both implementations, oldest first, with the upgrade block, transaction and Safe step.
- **What it means for a reader:** under the use rule above, a changed implementation pauses the venue until a reviewed update lands (A8 / 6 Dec #4 / D1). This registry entry only records the change; it is not that reviewed re-baseline. The report rates the zapRouter as fee path only (N3 in `docs/venues/evm-authority-watch.md`), not the BNB-quoted trade path; that rating was not re-checked here.

### Sourcify updates (F9)

| Record | Before | Now (read 2026-12-17) | Status |
| --- | --- | --- | --- |
| Base Uniswap v4 V4FeeAdapter `0xc53DD825…4b55` | Sourcify 404; `pinned (explorer-verified only)` | `exact_match`, matchId 61941170, verified 2026-12-13T10:40:10Z; deployer `0x2CF8e5b1…CE43`, block 48,752,283 | `pinned` (the `explorer` block is kept) |
| Base ZoraFactory owner Safe `0x004d6611…1ab3` | `sourcify: null` | `match` (GnosisSafeProxy), matchId 1731962, verified 2025-07-24; only `cborAuxdata` differs (W02) | `authority` (unchanged) |
| BSC PancakeSwap v2 feeToSetter Safe `0xceba6028…4a0e` | `sourcify: null` | `match` (GnosisSafeProxy), matchId 43708670, verified 2026-08-17; only `cborAuxdata` differs (W02) | `authority` (unchanged) |
| BSC testnet CLPoolManagerOwner `0x13f818bd…f792` | `sourcify: null` | `match` (CLPoolManagerOwner), matchId 31984433, verified 2026-06-10; Sourcify lists only `immutable` | `authority` (unchanged) |

- The three file gaps were matches that existed before the 9 Dec pin; the first build did not query them. Only the V4FeeAdapter match is new since the pin.
- Each of the four records now has `verifiedAt` and the deployer fields from Sourcify's deployment record. The testnet CLPoolManagerOwner's Sourcify deployer is the EOA `0x42571B84…9399` that its `owner()` returns.

### What stays unverified (this re-check)

- The source and purpose of the new zapRouter implementation `0x41e81a7c…95e5`, and its deployer and deployment block.
- What the two owner-Safe transactions after the upgrade did (its `nonce()` moved from 173 to 175). The report says the upgrade transaction also touched other contracts (F4); that was not re-read here.
- Whether the zapRouter can affect a BNB-quoted trade (the report's N3 reading was not re-checked here).
- Why the testnet CLPoolManagerOwner is only a partial match.
- **Point in time:** implementations, owners and Safe nonces can change at any block. A later adapter re-reads them live and pauses on a changed code hash or implementation (A8 / 6 Dec #4 / D1).
