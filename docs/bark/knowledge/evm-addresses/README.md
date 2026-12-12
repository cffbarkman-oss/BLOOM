# Pinned EVM contract addresses: Base, Base Sepolia, BNB Smart Chain, BSC testnet

- **Item:** `res-evm-address-pin` (B6, P6). Docs only. Built 2026-12-09.
- **Data:** [`addresses.json`](addresses.json). It has 172 contract and authority records, 9 absence checks and 116 recorded view calls. 27 records and 45 view calls are the Four.meme dependency contracts added on 2026-12-12 (see [Four.meme dependency contracts](#fourmeme-dependency-contracts-added-2026-12-12)).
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
| BSC 56 | Clanker v5 (12), Uniswap v4 incl. protocol-fee contracts (14), Four.meme (4, plus 27 dependency and authority records added 2026-12-12), PancakeSwap v2 (4), PancakeSwap Infinity (19) |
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
- Four.meme on BSC. For TokenManager2, Helper3 and TRADING_FEES only the proxy shells are verified, not the implementations (status `code present; implementation source unverified`). TokenManager V1 has neither its proxy nor its implementation verified (status `code present; source unverified`). Of the 27 dependency and authority records added on 2026-12-12, only AddressSet is a Four.meme contract whose running code has verified source. Several proxy shells are verified but their implementations are not. The full list of what stays unverified is in the next section.
- Flaunch Base Sepolia PoolSwap `0xB32a…5c5c` and FeeEscrow `0xF4AF…4FCa`: neither Sourcify nor Etherscan v2 has their source (status `code present; source unverified`). The Flaunch Base ERC721 is a partial Sourcify `match` (W02).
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
| `0x31b4d1c650fc1d25d49ab2c2387853ecbc9c4eb2` | zapRouter implementation | U |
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
