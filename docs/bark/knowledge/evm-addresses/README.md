# Pinned EVM contract addresses: Base, Base Sepolia, BNB Smart Chain, BSC testnet

- **Item:** `res-evm-address-pin` (B6, P6). Docs only. Built 2026-12-09.
- **Data:** [`addresses.json`](addresses.json). It has 145 contract and authority records, 9 absence checks and 71 recorded view calls.
- **Status:** research pin by a same-model AI session. It is not an audit and does not clear anything for real funds, sends or signing. Devnet and localnet rules are unchanged. No fee amount, rate or split is changed or proposed (7 Dec 17:22; F-all).
- **Inputs:** the 9 Dec queue reports `res-base-venue-dossiers` (DV-xx), `res-bnb-venue-dossiers` (Dxx), `res-evm-testnet-survey` §1 (Txx) and `res-bnb-licence-artefacts`, plus `res-base-watchlist-recheck` (Wxx) and `res-fourmeme-authority-probe` for two addresses.

## How to read a record

Each record has `chainId`, `venue`, `role`, `address`, `source`, `accessedAt`, `verifiedAt`, `deployer`, `codeHash` and `proxy`. It also has the block it was checked at, the Sourcify and explorer results, a `pinStatus` and notes.

- `verifiedAt` is the Sourcify v2 `matchId`, with the match type (`exact_match` or `match`) and the Sourcify verification time. When Sourcify has no match it says `unverified`. An explorer result (Etherscan API v2 `getsourcecode`) is kept separately in `explorer`.
- `deployer` is the deployer that Sourcify records. It is `unknown` when Sourcify has no deployment record (25 records). It is `n/a` when the address has no code. Etherscan creation lookups are not on the free plan for chains 56 and 8453, so they were not used.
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
| Base 8453 | Clanker v5 (13), Uniswap v4 incl. protocol-fee contracts (14), Aerodrome Slipstream, three generations (15), Zora (4), Flaunch current generation (4), Virtuals (5), PancakeSwap v2 factory as context (1) |
| Base Sepolia 84532 | Uniswap v4 (10), Clanker v4.0.0/v4.1.0 labelled "not v5" (2), Zora (2), Flaunch (4), undocumented PancakeSwap v2 factory (1) |
| BSC 56 | Clanker v5 (12), Uniswap v4 incl. protocol-fee contracts (14), Four.meme (4), PancakeSwap v2 (4), PancakeSwap Infinity (19) |
| BSC testnet 97 | PancakeSwap v2 (2), PancakeSwap Infinity (15) |

**Absence checks** (`eth_getCode` = `0x` at the pinned block):

- Base Sepolia: the Clanker v5 factory and hook, the Aerodrome Gauges V3 PoolFactory, the Four.meme Base Helper3 and the Infinity Universal Router.
- BSC testnet: the Clanker v5 BNB factory, the Four.meme TokenManager2 and Helper3, and the Uniswap v4 BNB PoolManager.

These confirm T1 and D7: Clanker v5, Four.meme and Aerodrome have no testnet deployment at their mainnet addresses, and Uniswap v4 has none on BSC testnet. Absence at one address does not prove there is no deployment anywhere.

Not pinned:

- Clanker v4 mainnet contracts.
- Flaunch contracts beyond the four core ones.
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

## Conflicts and gaps left open

| ID | Open item | Why it stays open | Next step (proposal) |
| --- | --- | --- | --- |
| O-1 | **Zora Base Sepolia factory.** The docs give `0x7777…baF3`; `@zoralabs/protocol-deployments@0.7.6` gives `0xaF88…5e4a`. | Both are ZoraFactory proxies at `contractVersion()` "1.0.0" from the same deployer as the Base factory. `hook()` reverts on both. Neither matches Base (2.6.0), so Base Sepolia is not a Zora rehearsal target. | Ask Zora which is canonical. Treat Zora as having no usable testnet until then. |
| O-2 | **Infinity live fee controllers differ from Pancake's config repo.** `CLPoolManager.protocolFeeController()` = `0x74aa…cb5c` and `BinPoolManager.protocolFeeController()` = `0xc809…ec54`. The config names `0x15F6…eb4c` and `0xDBA4…214d`. | The live values are pinned and the config values are kept as "listed, not live". All four have `owner()` `0x75a9…8e`, an EIP-1967 proxy whose implementation has no verified source, so its type is unknown. The testnet config matches the chain. | Fee reads must use the pool manager getter, never the config file. Probe `0x75a9…` read-only before any integration (6 Dec #2). |
| O-3 | **Which Universal Router is current.** Uniswap lists three per chain (base, 2.1.1, 2.1.2) on Base and on BSC. | All six have verified source. The docs do not say which one Uniswap's own interface uses. | Decide in the EVM read/trade adapter spec. Do not guess. |
| O-4 | **Base Sepolia ReservesLens** is listed with no code. | A documentation error or a deployment that never happened. | Tell Uniswap; never call it. |
| O-5 | **Quoter `0x0d5e…` vs `0xE1A6…`** behave the same? Who controls deployer `0x6ed14770…`? | Contract name, PoolManager and deployer were checked. Quote equality was not, and the deployer's identity was not checked. | Only matters if someone wants `0x0d5e…`; the pin uses `0xE1A6…`. |
| O-6 | **Authority holders.** See the list below. | Code type and threshold were read. Who the keyholders are was not checked. | 6 Dec #2 probes before any integration. |
| O-7 | **25 records lack a deployer**, because Sourcify has no deployment record (e.g. Infinity BSC Vault, Clanker Base Launch Validation, the Uniswap V4FeeAdapters, all BSC-testnet Infinity contracts). | Etherscan creation lookups are not on the free plan for 56/8453. Testnet creation lookups were not tried. | Fill from a free source if one appears. No spend. |

Authority holders behind O-6:

- Clanker v5 factory owner `0x87f4…af15`. It has no code (an EOA) on both Base and BSC.
- Aerodrome swap-fee Safe (3 of 7).
- Pancake v2 `feeToSetter` Safe (3 of 7).
- Infinity owner Safe `0xfa20…6047` (3 of 7).
- Zora factory owner Safe (3 of 6).
- Uniswap PoolManager owners. These are a CrossChainAccount on Base and a Wormhole message receiver on BSC; reading them as governance relays is an interpretation.

## What stays unverified

- The identities behind every Safe, EOA and relay listed under O-6, and the type of `0x75a9…8e`.
- Four.meme on BSC. For TokenManager2, Helper3 and TRADING_FEES only the proxy shells are verified, not the implementations (status `code present; implementation source unverified`). TokenManager V1 has neither its proxy nor its implementation verified (status `code present; source unverified`).
- Flaunch Base Sepolia PoolSwap `0xB32a…5c5c` and FeeEscrow `0xF4AF…4FCa`: neither Sourcify nor Etherscan v2 has their source (status `code present; source unverified`). The Flaunch Base ERC721 is a partial Sourcify `match` (W02).
- The Virtuals role of the "sell order" `0xF8DD…809e`, which is a Multicall3 (W07).
- Base Sepolia Zora: which factory is canonical (O-1).
- Which Universal Router is current on each chain (O-3).
- Deployers missing from Sourcify (O-7).
- Owner and `feeTo` types not checked: Uniswap Base Sepolia PoolManager `owner()`, Pancake v2 `feeTo()` on 56 and 97, and the Base `feeToSetter()`.
- Licences. This file pins addresses only; licence posture stays in the licence reports. Invoking a contract still needs the B9 legal answers where those apply.
- Everything here is a point-in-time read at the blocks above. Proxies, owners and fee controllers can change after them.
