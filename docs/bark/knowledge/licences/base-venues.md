# Licence register: Base venues (per contract, per file)

| | |
| --- | --- |
| Queue item | `res-base-licence-register` (docs only) |
| Read date | 9 Dec 2026, about 14:30–14:40 UTC. Every source below was read in that window unless a row says otherwise. |
| Source reports | `res-base-venue-dossiers` (DV-04 and the open licence points), `res-evm-testnet-survey` (T9), `res-licence-evidence-gaps` (method), `res-base-watchlist-recheck` (Flaunch and Virtuals sources), `res-bnb-licence-artefacts` (BNB method and hashes). All in `/home/bark/code/bark-queue/reports/2026-12-09/`. |
| Owner basis | 6 Dec #6 (licence clearance per programme, licence and artefact hash recorded before any use), 6 Dec #11 (factual reference with attribution), P7 (GPL venues: invoke only), B9 (legal answers gate anything public), O7 (licence gate fails closed), B6 (Base dossiers, docs only). |
| Review kind | Mechanical scan plus same-model (Claude) review. **Not an audit and not legal advice.** Nothing here clears anything for real funds, for public release or for a deployment. |

## 0. How to read this register

### Status key

Unknown, unavailable and checked are different states. Missing evidence is never read as safety.

| Status | Meaning |
| --- | --- |
| **clear to invoke\*** | No licence term found that limits *calling* the deployed contract or reading its state. The star means: this is an AI reading, and legal still confirms that invocation is fine (B9; the same question as the Meteora invocation in R1). GPL contracts stay invoke only (P7). |
| **clear to read** | Reading the verified source, ABI and chain state as factual reference is fine (6 Dec #11). Calling the contract has an open licence question. |
| **blocked** | Bark must not do this today (for example, copy BUSL-1.1, GPL, AGPL, ZORA-DELAYED-OSL or UNLICENSED source into Bark). |
| **unknown** | No usable evidence. Treated as blocked until legal or new evidence says otherwise. |

The **Status** column is the most Bark may do with the deployed contract. The **Copy** column is about putting source bytes into Bark. No row allows copying a whole verified bundle.

### Method

- **Verified source.** Sourcify v2 API: `GET https://sourcify.dev/server/v2/contract/{chainId}/{address}?fields=sources,proxyResolution,compilation`. The register records `matchId`, the match kind and `verifiedAt`. In Sourcify v2, `exact_match` means bytecode and metadata match; `match` is a partial match (bytecode matches, metadata hash differs). A partial match is recorded as partial, never as exact.
- **Proxies.** Where Sourcify reports a proxy, its implementation was scanned too. The licence of the proxy shell says nothing about the implementation.
- **SPDX counts.** One count per source file, from the first `SPDX-License-Identifier:` (or `SPDX-Identifier:`, which Zora uses) line in the file. `none` means no SPDX line.
- **Bundle sha256.** SHA-256 over the source paths in sorted order, each fed as `path NUL content NUL`. This is the same formula as `res-bnb-licence-artefacts`, so the hashes are comparable; the 11 BNB Clanker hashes reproduce that report exactly. It identifies the source set; it is not a bytecode hash. Full hashes are in Appendix A.
- **Second source.** For the Clanker factory and hook on both chains, the Aerodrome v2 Router and PoolFactory, the Virtuals proxy and BondingConfig, and both Base Quoters, the Etherscan v2 `getsourcecode` call (chainid 8453 or 56, `apikey=<redacted>`, free plan, read only) was used as a cross-check.
- **Licence texts.** Fetched raw from GitHub at the default-branch commit read the same day (commit shown), and hashed with sha256. npm tarballs were downloaded, their `dist.integrity` recomputed (all matched), and only their licence files read. Nothing was executed.
- **Not done.** No chain call of any kind (no RPC, no ENS lookup: `BARK_MAINNET_READ` is not set in this runner). No sign-up, no spend, no web-search tool.

## 1. Summary

- **T9 is resolved: Clanker v5 is mixed on both chains, not MIT only.** On Base (8453) and BNB Chain (56) the deployed bundles are the same files. Clanker's own `src/` files are all MIT (24 in the factory). The non-MIT files are Uniswap v4-core files vendored under `lib/v4-core/`: three or four BUSL-1.1 libraries and one UNLICENSED test helper. All five are byte-identical to `Uniswap/v4-core` at `bea7f6d1`. Basescan and BscScan report the same counts (factory MIT 61 / BUSL-1.1 3 / UNLICENSED 1; hook MIT 41 / BUSL-1.1 3). The BNB dossier's "MIT per SPDX headers (65 files)" was a miscount; the Base dossier's DV-04 was right.
- **A Bark-deployed copy of Clanker v5 (testnet survey Q3 c) stays blocked.** `src/tax/TaxLaunchValidation.sol` imports the UNLICENSED `LiquidityAmounts.sol`, so a copy cannot drop that file without a code change, and BUSL-1.1 "non-production use" needs legal's reading (§8, BL1).
- **Almost every Base venue contract checked carries at least one non-MIT file.** The exceptions are small Clanker and Flaunch helpers, the Virtuals contracts and two proxy shells. Uniswap v4: BUSL-1.1, GPL and AGPL files. Aerodrome Slipstream: GPL-2.0-or-later core, BUSL-1.1 gauges. Aerodrome v2: one flattened file per contract with a single BUSL-1.1 header. Zora: ZORA-DELAYED-OSL-v1 in every implementation. Flaunch: BUSL-1.1 and UNLICENSED Uniswap files under `lib/`, plus one UNLICENSED Flaunch interface.
- **Proxy shells look MIT and hide the licence.** The Zora factory proxy is MIT 7; its implementation carries 10 ZORA-DELAYED-OSL-v1 files. A licence gate must follow the implementation.
- **New conflict: Aerodrome v2 Router.** The deployed source (Sourcify and Basescan "BSL 1.1") has one BUSL-1.1 header. The repo's `contracts/Router.sol` today says GPL-3.0-or-later, and the repo NOTICE says the router is GPL-3.0. Treated as BUSL-1.1 until legal answers (BL4).
- **Still unknown:** the five ENS Additional Use Grants and change dates (Uniswap and Aerodrome BUSL), the Zora Open Date, and any licence text for Clanker's contracts or SDK or for the Virtuals repo.
- **Rehearsal note:** the Uniswap v4 PoolManager, Quoter and StateView on Base Sepolia have the same bundle hash as on Base mainnet, so the same licence evidence applies to a Sepolia rehearsal (testnet survey Q2 a).

## 2. T9: Clanker v5 file by file on Base and BNB Chain

Every file in every Clanker v5 bundle that is **not** MIT. All other files are SPDX MIT. Contracts: F = Factory, H = Hook, DD = Dividend Deployer, DI = Dividend Implementation, LV = Launch Validation, LO = Launch Operations, LBA = Launch Buy Adapter. Same on chain 8453 and 56.

| File (path in the bundle) | SPDX | File sha256 | In | Upstream match |
| --- | --- | --- | --- | --- |
| `lib/v4-core/src/libraries/CurrencyReserves.sol` | BUSL-1.1 | `b38f1d3807d90bbccb865c0d96caf1ef92d6df9b69adbbe43b1d12e1241523c9` | F, H, DD, DI, LV, LO | identical to `Uniswap/v4-core@bea7f6d1` |
| `lib/v4-core/src/libraries/Lock.sol` | BUSL-1.1 | `29cd41a53de22514164e638e7bc965ccf4d9f34b455b43a1a15e06a8cb86e7f1` | F, H, DD, DI, LV, LO | identical |
| `lib/v4-core/src/libraries/NonzeroDeltaCount.sol` | BUSL-1.1 | `0ae35ca64da2527b4e1f7afa4ca10c4b65af952dc473c33b6663101e8d199f40` | F, H, DD, DI, LV, LO | identical |
| `lib/v4-core/src/libraries/Position.sol` | BUSL-1.1 | `3dc4e2ad1564fa94eddf3ff06ce9ac592c9d578ea64ca194050382da454c8fcb` | LBA | identical |
| `lib/v4-core/test/utils/LiquidityAmounts.sol` | UNLICENSED | `2c766733b2696500b84f8dc129aed21dcc92d4af0929ae14684e0bf3cda15a95` | F, LV, LO | identical (upstream also UNLICENSED) |

How the bundles split (Sourcify, both chains):

| Contract | `src/` (Clanker's own) | `lib/v4-core/` (vendored Uniswap) | Base vs BNB bundle |
| --- | --- | --- | --- |
| Factory | MIT 24 | MIT 37 · BUSL-1.1 3 · UNLICENSED 1 | same hash `fb44520f…` |
| Hook | MIT 12 | MIT 29 · BUSL-1.1 3 | same hash `1504b033…` |
| Launch Buy Adapter | MIT 7 | MIT 26 · BUSL-1.1 1 | **different**: Base `MetaDexSwapXLaunchBuyAdapter` (verified 2026-12-01) vs BNB `BscSwapXLaunchBuyAdapter`. The only differences are `src/` files, all MIT. |
| All other v5 contracts | same hash on both chains (Appendix A) | | |

Where the files come from: the three BUSL libraries enter through `lib/v4-core/src/libraries/TransientStateLibrary.sol`; `LiquidityAmounts.sol` is imported by Clanker's `src/tax/TaxLaunchValidation.sol`.

**Answer to T9:** mixed BUSL/UNLICENSED, on both chains, from vendored Uniswap code. Clanker's own code is MIT by SPDX header only: there is no public Clanker v5 source repo (the `clanker-devco` org lists DOCS, clanker-sdk, v3.1-contracts, v4-contracts, v4-pool-extensions and custom-token-deployment; only v3.1-contracts has a licence, MIT), and no licence text for the v5 code was found. Etherscan reports `LicenseType` empty for the Clanker factory and hook on both chains.

## 3. Clanker v5 (Base, 8453)

Addresses: `https://docs.clanker.world/references/deployed-contracts.md` ("Base: 8453", v5 table). Note: the Base Launch Validation (`0x830feA2a…`) and Token Deployer (`0xc25FfE63…`) addresses differ from BNB, but the bundles are the same.

| Contract | Address | Sourcify matchId · match · verifiedAt | SPDX (files) | Bundle sha256 | Status | Copy |
| --- | --- | --- | --- | --- | --- | --- |
| Factory | `0x572e88D3…09A0` | 58268672 · match · 2026-11-03 | MIT 61 · **BUSL-1.1 3** · **UNLICENSED 1** | fb44520f… | clear to invoke\* | MIT `src/` files only, after BL5; bundle blocked |
| Hook | `0x5E320eA6…2AcC` | 58268558 · exact_match · 2026-11-03 | MIT 41 · **BUSL-1.1 3** | 1504b033… | clear to invoke\* | same |
| FeeEscrow | `0x5dd237d1…FA61` | 57826651 · exact_match · 2026-11-03 | MIT 17 | b2aa7c46… | clear to invoke\* | MIT, after BL5 |
| Dividend Deployer | `0xaaC00696…521e` | 57826682 · exact_match · 2026-11-03 | MIT 29 · **BUSL-1.1 3** | 9bfaab25… | clear to invoke\* | bundle blocked |
| Dividend Claim Helper | `0xe896454E…34BD` | 57826656 · exact_match · 2026-11-03 | MIT 5 | 8111fd9f… | clear to invoke\* | MIT, after BL5 |
| Announcement Registry | `0x1B417526…097a` | 57826697 · exact_match · 2026-11-03 | MIT 1 | 1b14d90f… | clear to invoke\* | MIT, after BL5 |
| Launch Validation | `0x830feA2a…5033` | 58268703 · match · 2026-11-03 | MIT 58 · **BUSL-1.1 3** · **UNLICENSED 1** | f4e3c850… | clear to invoke\* | bundle blocked |
| Launch Operations | `0x533179dF…a967` | 58268538 · exact_match · 2026-11-03 | MIT 58 · **BUSL-1.1 3** · **UNLICENSED 1** | f4e3c850… | clear to invoke\* | bundle blocked |
| Launch Buy Adapter | `0xb1C24BF5…e544` | 60429079 · exact_match · 2026-12-01 | MIT 33 · **BUSL-1.1 1** | 99dccc11… | clear to invoke\* | bundle blocked |
| Token Deployer | `0xc25FfE63…CE6A` | 57826655 · exact_match · 2026-11-03 | MIT 6 | 226b2d45… | clear to invoke\* | MIT, after BL5 |
| Dividend Implementation | `0x4C9C5D7E…E78f` | 57826667 · exact_match · 2026-11-03 | MIT 27 · **BUSL-1.1 3** | 7c395522… | clear to invoke\* | bundle blocked |
| Quoter listed by Clanker | `0x0d5e0F97…048D` | 6016930 · match · 2025-02-04 | MIT 54 · **BUSL-1.1 2** · **UNLICENSED 4** · **GPL-2.0-or-later 3** · **GPL-3.0-or-later 1** | aa7639d0… | **unknown** (identity unresolved, DV-01) | blocked |

Quoter notes: Etherscan names `0x0d5e…` `V4Quoter`, and its Basescan source set is smaller (SPDX lines: MIT 30, BUSL-1.1 1) than the Sourcify set above. The two verifiers hold different source sets for the same address, so a pin must name which one it used. The Flaunch README (§7) also lists `0x0d5e…` as the Base Quoter; Uniswap's own page lists `0xE1A6…` (§4). DV-01 stays open: this register does not decide which Quoter to use.

**SDK:** `clanker-sdk@5.1.1`: npm `license` MIT, `gitHead` `95dafff9a30a6f9f1255723cfb5953b5d7d98e15`, `dist.integrity` `sha512-VF/ARWYyCWOWvs4HNQY1Dxe7zwMHpT5U/61GAf8RGCDW1dxRSJ0D+fhgr7ipw96lL2MioEPyL8kjA93+VdTjXg==` (recomputed: match). The tarball has no LICENSE file. `clanker-devco/clanker-sdk@336375a3`: no licence file at the root, GitHub licence `null`. Status: clear to read; MIT by the `license` field only (BL5).

## 4. Uniswap v4 (Base, 8453, and Base Sepolia, 84532)

Addresses: `https://docs.uniswap.org/contracts/v4/deployments` ("Base: 8453" and "Base Sepolia: 84532" tables).

| Contract | Address | Sourcify matchId · match · verifiedAt | SPDX (files) | Bundle sha256 | Status | Copy |
| --- | --- | --- | --- | --- | --- | --- |
| PoolManager | `0x498581ff…2b2b` | 5989434 · match · 2025-01-30 | MIT 147 · **BUSL-1.1 28** · **AGPL-3.0-only 4** | b62ae07e… | clear to invoke\* | blocked (BUSL, AGPL) |
| PositionManager | `0x7c5f5a4b…9bdc` | 5961519 · match · 2025-01-23 | MIT 214 · **BUSL-1.1 13** · **AGPL-3.0-only 4** | 71f20bc6… | clear to invoke\* | blocked |
| Quoter (Uniswap-listed) | `0xE1A6C580…CA47` | 58823447 · match · 2026-11-08 | MIT 66 · **BUSL-1.1 2** | b45ac236… | clear to invoke\* | blocked (BUSL) |
| StateView | `0xa3c0c9b6…7a71` | 39312437 · match · 2026-06-30 | MIT 46 · **BUSL-1.1 3** · **GPL-2.0-or-later 2** · **UNLICENSED 1** | c548cea6… | clear to invoke\* | blocked |
| Universal Router | `0x6ff5693b…9b43` | 6281511 · match · 2025-04-13 | MIT 51 · **GPL-3.0-or-later 21** · **GPL-2.0-or-later 15** · **BUSL-1.1 3** · **AGPL-3.0-only 2** · **none 1** | cb3c8f46… | clear to invoke\* (P7) | blocked |
| Universal Router 2.1.1 | `0xfdf682f5…fbc7` | 23823735 · match · 2026-03-18 | MIT 65 · **GPL-3.0-or-later 24** · **GPL-2.0-or-later 15** · **BUSL-1.1 3** · **AGPL-3.0-only 2** · **none 1** | 4a0bba1e… | clear to invoke\* (P7) | blocked |
| Universal Router 2.1.2 | `0xd6145b2D…9c40` | 51204115 · match · 2026-09-17 | same counts as 2.1.1 | 8bc11999… | clear to invoke\* (P7) | blocked |
| Permit2 | `0x00000000…8BA3` | 1726194 · match · 2024-08-08 | MIT 24 · **AGPL-3.0-only 6** | f6dd91ff… | clear to invoke\* | blocked (AGPL solmate) |
| PoolManager (Sepolia) | `0x05E73354…3408` | 42551730 · match · 2026-07-18 | as Base PoolManager | b62ae07e… (same as Base) | clear to invoke\* | blocked |
| Universal Router (Sepolia) | `0x492e6456…4104` | 41191427 · exact_match · 2026-07-12 | as Base Universal Router | 4e5b0792… | clear to invoke\* (P7) | blocked |
| Quoter (Sepolia) | `0x5e6B8B8A…5623` | 58262219 · match · 2026-11-03 | as Base Quoter | b45ac236… (same as Base) | clear to invoke\* | blocked |
| StateView (Sepolia) | `0x571291b5…b9b4` | 41571567 · match · 2026-07-13 | as Base StateView | c548cea6… (same as Base) | clear to invoke\* | blocked |

- BUSL paths: the PoolManager bundle holds `PoolManager.sol` and the libraries `CurrencyDelta`, `CurrencyReserves`, `Lock`, `NonzeroDeltaCount`, `Pool` and `Position` under four path prefixes (`lib/v4-core/src/`, `src/`, `src/pkgs/v4-core/src/`, `src/v4-core/`). AGPL: `solmate/src/auth/Owned.sol` copies. The `none` file in the routers is `IUniswapV2Pair.sol`.
- **BUSL-1.1 terms** (`Uniswap/v4-core@bea7f6d1` `licenses/BUSL_LICENSE`, sha256 `cd5241d8e1afe7098fa0f21059f7153348fdd25dbae5a8383a5f1dd2eb590321`; the npm tarball `@uniswap/v4-core@1.0.2` carries the same bytes): Licensor Universal Navigation Inc.; Additional Use Grant "Any uses listed and defined at `v4-core-license-grants.uniswap.eth`"; Change Date "The earlier of 2027-06-15 or a date specified at `v4-core-license-date.uniswap.eth`"; Change License MIT. Without a grant: copy, modify, redistribute and **non-production use**. The ENS values were **not read** (no chain reads in this run): **unknown**.
- Other licence texts: `Uniswap/v4-core` `licenses/MIT_LICENSE` sha256 `b7b0c437…`; `Uniswap/v4-periphery@d11ab712` `LICENSE` MIT, sha256 `66eb4bd7…`; `Uniswap/universal-router@96d0a4c0` `LICENSE` GPL-3.0, sha256 `3972dc97…`; `Uniswap/permit2@a9f1e5cd` `LICENSE` MIT, sha256 `e0e163f9…`; `transmissions11/solmate@89365b88` `LICENSE` "Depends on the file, see SPDX-License-Identifier.", sha256 `2342e3df…`. Full hashes in §9.
- **SDK:** `@uniswap/v4-sdk@2.4.7`: npm `license` MIT, `gitHead` `8ae0425c57e1699b0ae48ebb3077a2f526ae3818`, integrity match; tarball `LICENSE` MIT "Copyright (c) 2024 Uniswap Labs", sha256 `5f4bbff13715ab5b4241a201638864888317d27c975f0b1c9805e11d7a646b0c`. Status: clear to read; reference with attribution.

## 5. Aerodrome (Base, 8453)

Addresses: `aerodrome-finance/slipstream` README, "Gauges V3 Deployment" ("current latest deployment of the gauges"), and `aerodrome-finance/contracts` README "Deployment" (v2 basic pools). The older Slipstream generations ("Initial", "Gauge Caps") were not scanned.

### 5.1 Slipstream, Gauges V3 generation

| Contract | Address | Sourcify matchId · match · verifiedAt | SPDX (files) | Bundle sha256 | Status | Copy |
| --- | --- | --- | --- | --- | --- | --- |
| PoolFactory | `0xf8f2eB49…61Ef` | 27709739 · exact_match · 2026-06-25 | **GPL-2.0-or-later 29** · MIT 7 · MIT OR Apache-2.0 1 | 5b060602… | clear to invoke\* (P7) | blocked (GPL) |
| PoolImplementation | `0xc7708985…B665` | 51433545 · exact_match · 2026-09-21 | **GPL-2.0-or-later 28** · MIT 5 | 0bad57b0… | clear to invoke\* (P7) | blocked |
| SwapRouter | `0x698Cb2b6…A92F` | 27709829 · exact_match · 2026-06-23 | **GPL-2.0-or-later 33** · MIT 7 | 18f9e7f7… | clear to invoke\* (P7) | blocked |
| DynamicSwapFeeModule | `0x87D8f999…E8CB` | 27709719 · exact_match · 2026-04-07 | **GPL-2.0-or-later 9** · MIT 7 | ead87a32… | clear to invoke\* (P7) | blocked |
| NonfungiblePositionManager | `0xe1f8cd9A…8b53` | 27709825 · exact_match · 2026-06-22 | **GPL-2.0-or-later 37** · MIT 22 | 88a9a941… | clear to invoke\* (P7) | blocked |
| Quoter | `0x514c8B5f…9259` | 40654912 · exact_match · 2026-07-09 | **GPL-2.0-or-later 22** · MIT 4 | 8827de19… | clear to invoke\* (P7) | blocked |
| MixedQuoterV3 | `0xCd2A7D98…b555` | 27710871 · exact_match · 2026-04-07 | **GPL-2.0-or-later 22** · MIT 6 | 5e64eaa4… | clear to invoke\* (P7) | blocked |
| UnstakedFeeModule | `0xc2cc3256…1a0b` | 27709827 · exact_match · 2026-06-25 | **GPL-2.0-or-later 9** · MIT 5 | a50879b5… | clear to invoke\* (P7) | blocked |
| GaugeFactory | `0x385293Ca…6AbB` | 27709780 · exact_match · 2026-04-07 | MIT 20 · **GPL-2.0-or-later 16** · **BUSL-1.1 3** | edb3f383… | clear to invoke\* | blocked (BUSL) |
| GaugeImplementation | `0x434BCcaB…0f7B` | 27709779 · exact_match · 2026-04-07 | MIT 20 · **GPL-2.0-or-later 16** · **BUSL-1.1 1** | 23aabc06… | clear to invoke\* | blocked |
| Redistributor | `0xEe5b3C7b…5e15` | 40591099 · exact_match · 2026-07-09 | MIT 18 · **GPL-2.0-or-later 14** · **BUSL-1.1 1** | fd5db4d6… | clear to invoke\* | blocked |

BUSL-1.1 files in the gauges: `contracts/gauge/CLGauge.sol`, `contracts/gauge/CLGaugeFactory.sol`, `contracts/gauge/Redistributor.sol`, and the interface `contracts/core/interfaces/IMinter.sol`. This matches the README: "Files in the `contracts/gauge` folder are licensed under the Business Source License 1.1"; core and periphery are "GPL-2.0-or-later or alternative licenses (as indicated in their SPDX headers)". This **resolves the dossier's open point on the Aerodrome gauges**: BUSL-1.1, file by file, in the deployed source.

### 5.2 Aerodrome v2 (basic pools)

| Contract | Address | Sourcify matchId · match · verifiedAt | SPDX (files) | Bundle sha256 | Status | Copy |
| --- | --- | --- | --- | --- | --- | --- |
| PoolFactory | `0x420DD381…40Da` | 51980 · match · 2024-08-08 | **BUSL-1.1 1** (one flattened file, 4 contracts) | a0c8e4c4… | clear to invoke\* | blocked |
| Router | `0xcF77a3Ba…4E43` | 4236633 · match · 2024-08-09 | **BUSL-1.1 1** (one flattened file, 17 contracts) | 286cf8e1… | clear to invoke\* | blocked (conflict, BL4) |
| GaugeFactory | `0x35f35cA5…bcb5` | 2760605 · match · 2024-08-08 | **BUSL-1.1 1** (one flattened file, 23 contracts) | 7f0c5bf9… | clear to invoke\* | blocked |
| Voter | `0x16613524…80A5` | 29186 · match · 2024-08-08 | **BUSL-1.1 1** (one flattened file, 28 contracts) | baa8217b… | clear to invoke\* | blocked |

- Flattening kept only the top SPDX line. Embedded third-party code (for example OpenZeppelin) has lost its own header, so a per-file count is not possible for these four.
- Basescan `LicenseType` is "BSL 1.1" for the Router and the PoolFactory; Basescan flags the PoolFactory as a proxy pointing at `0xA4e46b4f…D6d7`, which the repo README lists as `Pool` (not scanned).
- **Conflict (BL4):** `aerodrome-finance/contracts@1ba30815` `contracts/Router.sol` today starts with `SPDX-License-Identifier: GPL-3.0-or-later`, and the repo `NOTICE` lists `contracts/Router.sol` under GPL-3.0. `contracts/factories/PoolFactory.sol`, `contracts/Voter.sol` and `contracts/factories/GaugeFactory.sol` are BUSL-1.1 in the repo too.

### 5.3 Aerodrome licence texts

- `aerodrome-finance/contracts@1ba30815` `LICENSE`: BUSL-1.1, sha256 `ab3a26f2…`. Licensor Perpetual Cyclist Services LLC; Licensed Work "Velodrome Smart Contracts"; Additional Use Grant at `v2-license-grants.velodrome.eth`; Change Date "The date specified at `v2-license-date.velodrome.eth`"; Change License GPL-2.0-or-later. Also `LICENSE.GPL3` (sha256 `e57f1c32…`), `LICENSE.MIT` (`508a77d2…`) and `NOTICE` (`920ae58a…`). GitHub licence field `NOASSERTION`.
- `aerodrome-finance/slipstream@f8717faa` `LICENSE.md`: BUSL-1.1, sha256 `1b82033f…`. Same licensor and grant name; Change Date at `slipstream-license-date.velodrome.eth`; Change License GPL-2.0-or-later. Per the BUSL terms, the change also happens at the fourth anniversary of first public distribution of a version, if that is sooner. GitHub licence field `NOASSERTION`.
- ENS grant and date values: **not read, unknown** (BL2).

## 6. Zora Coins (Base, 8453): secondary, read only

Addresses: `ourzora/zora-protocol@32c2931a` `packages/coins-deployments/addresses/8453.json` (`COIN_VERSION` 2.6.0). This file gives `ZORA_V4_COIN_HOOK` = `0x0469a4Bd3724DC86C9542F4694c976DA13C450c0`, which **closes the dossier's DV-12** (hook address not in the docs). The factory proxy's implementation, as resolved by Sourcify, is the same `ZORA_FACTORY_IMPL` the file lists.

| Contract | Address | Sourcify matchId · match · verifiedAt | SPDX (files) | Bundle sha256 | Status | Copy |
| --- | --- | --- | --- | --- | --- | --- |
| ZoraFactory (proxy) | `0x77777775…baF3` | 6149289 · exact_match · 2025-02-22 | MIT 7 | 876bd7dd… | clear to read | blocked (via implementation) |
| ZoraFactory implementation | `0xbbAe128a…8038` | 23782049 · exact_match · 2026-03-16 | MIT 81 · **ZORA-DELAYED-OSL-v1 10** · **GPL-2.0-or-later 3** · **UNLICENSED 1** | b26b4f3e… | clear to read | blocked |
| Hook registry | `0x777777C4…18d7` | 8883277 · exact_match · 2025-08-21 | MIT 11 · **ZORA-DELAYED-OSL-v1 2** | 3a2696d6… | clear to read | blocked |
| ZoraV4CoinHook | `0x0469a4Bd…50c0` | 25876167 · match · 2026-06-30 | MIT 66 · **ZORA-DELAYED-OSL-v1 14** · **BUSL-1.1 4** · **UNLICENSED 1** | acfe6846… | clear to read | blocked |
| CoinV4 (content coin) implementation | `0x5DbD4378…Ff13` | 27447875 · exact_match · 2026-04-01 | MIT 72 · **ZORA-DELAYED-OSL-v1 7** · **GPL-2.0-or-later 5** · **UNLICENSED 1** | 3cfbd1b3… | clear to read | blocked |
| CreatorCoin implementation | `0x2c800c1C…f51F` | 25029401 · exact_match · 2026-03-22 | MIT 73 · **ZORA-DELAYED-OSL-v1 7** · **GPL-2.0-or-later 5** · **UNLICENSED 1** | 97c9c51e… | clear to read | blocked |
| TrendCoin implementation | `0xBf8ee972…b40d` | 25029387 · exact_match · 2026-03-22 | MIT 74 · **ZORA-DELAYED-OSL-v1 8** · **GPL-2.0-or-later 5** · **UNLICENSED 1** | c0feb1d0… | clear to read | blocked |
| ZoraRouter | `0x77777777…0887` | 15727233 · exact_match · 2026-01-30 | MIT 49 · **ZORA-DELAYED-OSL-v1 6** · **GPL-2.0-or-later 5** · **BUSL-1.1 1** · **UNLICENSED 1** | ce57ff48… | clear to read | blocked |

- Licence text: `packages/coins/LICENSE` at `32c2931a`, sha256 `e9ce9e2680a3a9c5cbed3489f6aa189ab223a59ac68ffb468c9909e8912a3873` (4,897 bytes; the npm tarball `@zoralabs/coins@2.6.1` carries the same bytes, and its npm `license` field is empty). Line 14: "Commercial Purpose" means use that generates revenue "through fees, subscriptions, token issuance, staking incentives, or other monetization". Line 18: "Competitive Product". Lines 38–43: the grant to use, copy, modify and distribute is "solely for purposes other than (a) Commercial Purposes, or (b) as a Competitive Product". Line 32: the Open Date is the earlier of the third anniversary of first public distribution or a Licensor date; then MIT (line 65).
- Repo root `LICENSE`: MIT "Copyright (c) 2023 Zora Labs", sha256 `d0279401…`. File-level SPDX governs (the coins LICENSE says "Other licenses are specified on a file by file basis").
- Open Date: **unknown**. `@zoralabs/coins` was first published on npm on 2025-01-27; whether that is the "first public distribution" is a legal question (BL3).
- **SDK:** `@zoralabs/coins-sdk@0.8.0`: npm `license` MIT, no `gitHead`, integrity match; tarball `LICENSE` is byte-identical to the repo root MIT licence (sha256 `d0279401…`). Status: clear to read. Whether calling the OSL contracts through the MIT SDK is "use for Commercial Purposes" is BL3.

## 7. Flaunch (Base, 8453): secondary, watchlist

Addresses: `flayerlabs/flaunchgg-contracts@77d7d23c` README, "current generation" table, Base column (Base is release v1.3.1 there). Repo `LICENSE.md`: MIT "Copyright (c) 2025 Flayer Labs", sha256 `c49ef2106267863c28befd7c2eda6a560ef7e6d785a07df17dd359b7fe2de84a`; GitHub licence field MIT.

| Contract | Address | Sourcify matchId · match · verifiedAt | SPDX (files) | Bundle sha256 | Status | Copy |
| --- | --- | --- | --- | --- | --- | --- |
| PositionManager (hook) | `0x588C683E…25DC` | 46831267 · match · 2026-08-26 | MIT 88 · **BUSL-1.1 4** · **UNLICENSED 2** | 5b5678e2… | clear to invoke\* | bundle blocked |
| AnyPositionManager (hook) | `0x6eA0eDeE…25Dc` | 49568901 · match · 2026-09-11 | MIT 91 · **BUSL-1.1 4** · **UNLICENSED 2** | 8dde3403… | clear to invoke\* | bundle blocked |
| Flaunch (ERC721) | `0x475a0961…6F7D` | 43871293 · match · 2026-08-20 | MIT 62 · **BUSL-1.1 3** | 03fdde01… | clear to invoke\* | bundle blocked |
| AnyFlaunch (ERC721) | `0x299c7E69…53F7` | 44150180 · exact_match · 2026-08-20 | MIT 63 · **BUSL-1.1 3** | fc1d0249… | clear to invoke\* | bundle blocked |
| BidWall | `0x0dae90B7…A687` | 44149228 · exact_match · 2026-08-20 | MIT 89 · **BUSL-1.1 4** · **UNLICENSED 2** | 3dd92ef3… | clear to invoke\* | bundle blocked |
| FlaunchZap | `0xf787d757…82A8` | 59147592 · match · 2026-11-12 | MIT 102 · **BUSL-1.1 4** · **UNLICENSED 2** | 43ab0687… | clear to invoke\* | bundle blocked |
| PoolSwap | `0x1B8065a0…bA5a` | 47291104 · exact_match · 2026-09-08 | MIT 24 · **BUSL-1.1 3** | ac353f83… | clear to invoke\* | bundle blocked |
| FeeEscrow | `0x17fbF54d…8Bb4` | 44149528 · exact_match · 2026-08-20 | MIT 20 | fe48a236… | clear to invoke\* | MIT, with attribution |
| FeeCalculatorDispatcher | `0xdbC2F399…bc4b` | 43871253 · exact_match · 2026-08-20 | MIT 24 | 461da752… | clear to invoke\* | MIT, with attribution |

- Non-MIT files: the same Uniswap v4-core BUSL-1.1 libraries as Clanker (identical file hashes, under `lib/v4-hooks-public/lib/v4-periphery/lib/v4-core/`), the same UNLICENSED `LiquidityAmounts.sol`, and Flaunch's own `src/interfaces/ISubscriber.sol` (UNLICENSED, sha256 `2f417811ff8d…`). This confirms the watchlist recheck's W01 and W07 on the deployed source, not just the repo.
- Four of the nine contracts are partial matches (`match`), not only the ERC721 noted in the watchlist recheck (W02): also both hooks and FlaunchZap.
- **SDK:** `@flaunch/sdk@0.17.1`: npm `license` MIT, no `gitHead`, integrity match; tarball `LICENSE` MIT "Copyright (c) https://flaunch.gg/", sha256 `dde66997d02c7f2a0eae7136c645a3251cd183d5c384862b473549a9826a5113`. Status: clear to read.

### 7.1 Added 17 Dec 2026: Game Mode, the remaining current contracts and the legacy generations (FL-1, FL-4, FL-5)

- **Queue item:** `docs-evm-addresses-flaunch-gens` (docs only). Input: queue report `res-evm-base-venue-followups` §1.1 (15 Dec 2026). Same-model AI work, not an audit and not legal advice.
- **Read:** 17 Dec 2026, 06:05–06:15 UTC. Sourcify v2 was read with the §0 method. The bundle sha256 uses the §0 formula. The formula was checked first: it reproduces the §7 and Appendix A hashes, file counts and SPDX counts of PositionManager, AnyPositionManager, Flaunch, AnyFlaunch, BidWall, FeeCalculatorDispatcher and the Aerodrome v2 PoolFactory exactly.
- **Addresses:** the pinned README (`flayerlabs/flaunchgg-contracts@77d7d23c`, still the head of `main` on 17 Dec) and the SDK maps (`@flaunch/sdk@0.17.1`, read as data only). Each hook's link to its ERC721 was confirmed on chain in both directions (`flaunchContract()` and `positionManager()`). The records, code hashes and owners are in [`evm-addresses/addresses.json`](../evm-addresses/addresses.json).
- Unlike §0's "Not done", this item made read-only chain calls (`BARK_MAINNET_READ=1`) for the addresses, links and owners. The licence data below comes from Sourcify only.

| Contract | Address | Sourcify matchId · match · verifiedAt | SPDX (files) | Bundle sha256 | Status | Copy |
| --- | --- | --- | --- | --- | --- | --- |
| AnyPositionManager (vested hook, Game Mode v1.5.0) | `0xE753a351…25DC` | 51198030 · match · 2026-09-17 | MIT 91 · **BUSL-1.1 4** · **UNLICENSED 2** | 21cf5f4a… | clear to invoke\* | bundle blocked |
| AnyFlaunch (vested, ERC721) | `0xCC6C194f…6C9c` | 51182616 · exact_match · 2026-09-22 | MIT 64 · **BUSL-1.1 3** | 972a3610… | clear to invoke\* | bundle blocked |
| SpendGatedSignerFeeCalculator v1 | `0xD8E46A2C…7b01` | 43871303 · exact_match · 2026-08-20 | MIT 72 · **BUSL-1.1 3** | 6ab85b05… | clear to invoke\* | bundle blocked |
| SpendGatedSignerFeeCalculator v2 | `0x91938A66…3057` | 51472062 · exact_match · 2026-09-22 | MIT 72 · **BUSL-1.1 3** | bfdeecf0… | clear to invoke\* | bundle blocked |
| AnyBidWall | `0x9D58CA80…047D` | 44149527 · exact_match · 2026-08-20 | MIT 93 · **BUSL-1.1 4** · **UNLICENSED 2** | d05c0ece… | clear to invoke\* | bundle blocked |
| PairedTokenRegistry | `0x26958422…c6da` | 43873804 · exact_match · 2026-08-20 | MIT 5 | 881fbd98… | clear to invoke\* | MIT, with attribution |
| PositionManager v1 (legacy hook) | `0x51Bba152…AFDC` | 5996555 · exact_match · 2025-01-31 | MIT 57 · **BUSL-1.1 4** · **UNLICENSED 3** · **GPL-3.0-or-later 2** · **GPL-2.0-or-later 1** | 97cd3570… | clear to invoke\* (P7) | blocked (GPL) |
| Flaunch v1 (legacy ERC721) | `0x6A53F8b7…9571` | 5996614 · exact_match · 2025-01-31 | MIT 65 · **BUSL-1.1 4** · **UNLICENSED 3** · **GPL-3.0-or-later 2** · **GPL-2.0-or-later 1** | 05021469… | clear to invoke\* (P7) | blocked (GPL) |
| FairLaunch v1 (the SDK's Base `FlaunchAddress`) | `0xCc7A4A00…b63B` | 6020020 · match · 2025-02-05 | MIT 21 · **UNLICENSED 1** | 2b1d7f3c… | clear to invoke\* | bundle blocked |
| PositionManager V1_1 (legacy hook) | `0xF785bb58…Efdc` | 6683816 · exact_match · 2025-07-02 | MIT 87 · **BUSL-1.1 4** · **UNLICENSED 2** | 420aee01… | clear to invoke\* | bundle blocked |
| Flaunch V1_1 (legacy ERC721) | `0xB4512bf5…C18C` | 6361367 · exact_match · 2025-05-16 | MIT 87 · **BUSL-1.1 4** · **UNLICENSED 2** | 420aee01… (same set as its hook) | clear to invoke\* | bundle blocked |
| PositionManager V1_2 (legacy hook) | `0x23321f11…2FDc` | 9423965 · exact_match · 2025-10-07 | MIT 87 · **BUSL-1.1 4** · **UNLICENSED 2** | e8579cf1… | clear to invoke\* | bundle blocked |
| Flaunch V1_2 (legacy ERC721) | `0x516af52D…0109` | 10465457 · exact_match · 2025-11-25 | MIT 87 · **BUSL-1.1 4** · **UNLICENSED 2** | e8579cf1… (same set as its hook) | clear to invoke\* | bundle blocked |
| AnyPositionManager v1 (legacy hook) | `0x8DC3b85e…e5dC` | 6665390 · exact_match · 2025-06-24 | MIT 89 · **BUSL-1.1 4** · **UNLICENSED 2** | cf06ec5e… | clear to invoke\* | bundle blocked |
| AnyFlaunch v1 (legacy ERC721) | `0xc5B2E8F1…95D5` | 10165041 · exact_match · 2025-11-18 | MIT 90 · **BUSL-1.1 4** · **UNLICENSED 2** | 3c27408d… | clear to invoke\* | bundle blocked |

Files that are not MIT, beyond the §7 set (the sha256 is of the file content as Sourcify serves it):

| File (path in the bundle) | SPDX | File sha256 | In |
| --- | --- | --- | --- |
| `lib/v4-periphery/src/base/hooks/BaseHook.sol` | GPL-3.0-or-later | `c60ed84bfff5c994cd8c9881d9377dceb3d7281f5e7b12d28732be893268133e` | v1 hook, v1 ERC721 |
| `lib/v4-periphery/src/base/SafeCallback.sol` | GPL-3.0-or-later | `1f0974ab83a5d2329a1cc493333e2b40fc49a851e352aebabb4d9b29021fbc25` | v1 hook, v1 ERC721 |
| `lib/v4-periphery/src/base/ImmutableState.sol` | GPL-2.0-or-later | `16e17b05cddcdfe9bd4755666efc87718a6f64756ead6600231b75f6fe8264ec` | v1 hook, v1 ERC721 |
| `lib/v4-periphery/src/interfaces/IImmutableState.sol` | UNLICENSED | `6656428dc9f23d23e7d8fe1138af33e2f97878354db74d90ca342b4108bcceee` | v1 hook, v1 ERC721 |
| `src/interfaces/ISubscriber.sol` (older version than the §7 file `2f417811ff8d…`) | UNLICENSED | `3f018f88288fc49880352288d0a3ae0dc5a17d64b9e8bb90c314fcd2827c3e87` | v1 hook, v1 ERC721 |
| `lib/v4-core/test/utils/LiquidityAmounts.sol` | UNLICENSED | `2c766733b2696500b84f8dc129aed21dcc92d4af0929ae14684e0bf3cda15a95` (same file as §2) | FairLaunch v1, and the hooks as in §7 |

- **GPL in the v1 generation (FL-4).** Both the v1 hook and the v1 ERC721 carry three Uniswap v4-periphery files under GPL (two GPL-3.0-or-later, one GPL-2.0-or-later). They stay invoke only (P7), and no file of either bundle may be copied. The other BUSL-1.1 files are the same four v4-core libraries as §2 (with the same file hashes). None of the V1_1, V1_2, Any v1 or current bundles checked here carries a GPL file.
- **Partial matches (W02 resolved).** The four §7 partial matches (both current hooks, the ERC721 and FlaunchZap), the vested hook and FairLaunch differ from their verified source only in `cborAuxdata`, the compiler metadata hash. Their other runtime transformations are immutables and library links, which exact matches carry too. A partial match is therefore recorded as "match (metadata hash differs)", not as unverified. FlaunchZap was not re-read in this item; its "match" came from §7.
- **SDK quirk (FL-5).** The SDK maps Base `FlaunchAddress` and `FairLaunchAddress` to one and the same address, `0xCc7A4A00…b63B`. Sourcify names that contract `FairLaunch`, and its `positionManager()` getter returns the v1 hook. The v1 Flaunch ERC721 is `0x6A53F8b7…9571`, which the v1 hook's `flaunchContract()` returns on chain. It is in neither the SDK maps nor the README tables. A reader that takes the SDK `FlaunchAddress` to be the v1 ERC721 reads the wrong contract.
- **Copy column.** Only PairedTokenRegistry is MIT-only among the additions, so attribution is enough if its source is ever needed. Every other bundle is blocked for copying. Invoking stays "clear to invoke\*" (see legal question BL2 on calling BUSL code).
- **What this closes in §13.** "The legacy generation: not scanned" is closed for the four legacy hooks, their ERC721s and FairLaunch v1. The question whether Sourcify's partial matches hide a metadata difference that matters is closed for the Flaunch bundles above. Still not scanned: ReferralEscrow, the treasury managers, AnyFlaunchZap, MemecoinVesting, the legacy BidWalls, the legacy fee calculators and the rest of the legacy table.

Full bundle hashes for the additions (Sourcify, read 17 Dec 2026; §0 formula):

| Contract | Address | Bundle sha256 | Files |
| --- | --- | --- | --- |
| AnyPositionManager (vested hook) | `0xE753a351FB498051a09Dc130fcC29aEBc76525DC` | 21cf5f4ad4991401b9c9d25042dcbd85f012cb6b680706473c0be95111bb2a18 | 97 |
| AnyFlaunch (vested, ERC721) | `0xCC6C194fD1d2fbe5fCF2F228DfDF3892bfC76C9c` | 972a361053a35fd44b5e70041d882fda716d6cf02a3df7f6ac12fcb0d16eec7f | 67 |
| SpendGatedSignerFeeCalculator v1 | `0xD8E46A2CA31915D9B76cC8e6B365b7ed46B77b01` | 6ab85b05f0d17b0b275d53911ea08a2a7a2dd57b367de9f009be5f14bf9e784a | 75 |
| SpendGatedSignerFeeCalculator v2 | `0x91938A66323725252043c03ad3066542Ac793057` | bfdeecf0a30ee9d63b4bd9f238935700d9aad3514bfc395e81e207fed7c3cd1d | 75 |
| AnyBidWall | `0x9D58CA8011096aD711baBF0d990c45b9D5bB047D` | d05c0ece3d50b9cb968d6d532122264cb518cb8faee04925b63b19a45cbf528d | 99 |
| PairedTokenRegistry | `0x26958422636655b5a4eCE23a062e2EB61332c6da` | 881fbd9839175cfad4412c1412d6ff586e2d8333e70298ffd7300d01da1ab1dc | 5 |
| PositionManager v1 | `0x51Bba15255406Cfe7099a42183302640ba7dAFDC` | 97cd357059fc12e9a2e8912f736d9a616d9bdf1dbc556c5c439e0402873b8c33 | 67 |
| Flaunch v1 (ERC721) | `0x6A53F8b799bE11a2A3264eF0bfF183dCB12d9571` | 050214692830cdf420e62a72aa1d93d2d1e2cd2f1d890a9e247c4dc8e3674a71 | 75 |
| FairLaunch v1 | `0xCc7A4A00072ccbeEEbd999edc812C0ce498Fb63B` | 2b1d7f3cd6066d623556c41c9965858a7f25753c591d3821c21a03362827d01b | 22 |
| PositionManager V1_1 | `0xF785bb58059FAB6fb19bDdA2CB9078d9E546Efdc` | 420aee01730cb8668ef971d5ff5a12ea949218b175a0f4af9ce56cea0e9d9463 | 93 |
| Flaunch V1_1 (ERC721) | `0xB4512bf57d50fbcb64a3adF8b17a79b2A204C18C` | 420aee01730cb8668ef971d5ff5a12ea949218b175a0f4af9ce56cea0e9d9463 | 93 |
| PositionManager V1_2 | `0x23321f11a6d44Fd1ab790044FdFDE5758c902FDc` | e8579cf1ab4d95fa09d7fb7206011bc49561f3abac3ddf3127e274ba900f0ca2 | 93 |
| Flaunch V1_2 (ERC721) | `0x516af52D0c629B5E378DA4DC64Ecb0744cE10109` | e8579cf1ab4d95fa09d7fb7206011bc49561f3abac3ddf3127e274ba900f0ca2 | 93 |
| AnyPositionManager v1 | `0x8DC3b85e1dc1C846ebf3971179a751896842e5dC` | cf06ec5e1d5f2d4cbae2f0307250354137b8bf21fdda4cbf72b32c15b1695ed7 | 95 |
| AnyFlaunch v1 (ERC721) | `0xc5B2E8F197407263F4B62a35C71bFc394ecF95D5` | 3c27408d10dc7edca0d88263462269bcfc18f56eb4abc939cf37a4fca55095e4 | 96 |

## 8. Virtuals (Base, 8453): secondary, watchlist

Addresses: Virtuals whitepaper contract page (dossier E17) and the watchlist recheck (W12–W14). The BondingV5 implementation comes from Sourcify's proxy resolution and agrees with Basescan (`Implementation` `0x20c124e1…`).

| Contract | Address | Sourcify matchId · match · verifiedAt | SPDX (files) | Bundle sha256 | Status | Copy |
| --- | --- | --- | --- | --- | --- | --- |
| BondingV5 (proxy) | `0x1A540088…3B01` | 27204779 · exact_match · 2026-03-27 | MIT 14 | 29ea76cd… | clear to invoke\* | unknown (BL5) |
| BondingV5 implementation | `0x20C124e1…Db40` | 58676021 · exact_match · 2026-11-06 | MIT 16 | caf05e48… | clear to invoke\* | unknown (BL5) |
| BondingConfig implementation | `0xbe0a0675…214c` | not in Sourcify (watchlist recheck); Basescan verified, `ContractName` BondingConfig, SPDX lines MIT 4 | MIT 4 (Basescan) | n/a | clear to invoke\* | unknown (BL5) |
| VIRTUAL token | `0x0b3e3284…7E1b` | 238110 · exact_match · 2024-08-08 | MIT 41 · **LZBL-1.2 2** | d708b809… | clear to read (BL6) | blocked (LZBL) |
| Sell order | `0xF8DD39c7…809e` | 9802561 · exact_match · 2025-11-07 | MIT 5 | 1a1eee40… | clear to invoke\* | unknown (BL5) |

- `Virtual-Protocol/protocol-contracts@370bce58`: no licence file at the root, GitHub licence `null` (as in watchlist W04). The deployed source is MIT by SPDX only.
- LZBL-1.2 files in the VIRTUAL token: `@layerzerolabs/lz-evm-protocol-v2/contracts/libs/AddressCast.sol` and `.../messagelib/libs/PacketV1Codec.sol`. Licence text: `LayerZero-Labs/LayerZero-v2@9c741e7f` `LICENSE-LZBL-1.2`, sha256 `3d4db8501bee378a0da0b8ee497b1857677f267f0db45f2d9db63f2fcd7a78d9`. It allows non-production use; its Change Date is "4 years from December 14, 2023" for Permissionless Applications, and "Permissioned Applications shall not have a Change Date and may not use the Licensed Work" (lines 10, 28).
- Control keys (who can upgrade or change fees) are not a licence question; see the watchlist recheck W05–W06.

## 9. Licence texts index

All raw GitHub reads at the commit shown (default branch head on 9 Dec 2026). A row with 404 means the file does not exist at that commit.

| Repo @ commit | Path | Licence | sha256 | Bytes |
| --- | --- | --- | --- | --- |
| `Uniswap/v4-core@bea7f6d1` | `licenses/BUSL_LICENSE` | BUSL-1.1 | `cd5241d8e1afe7098fa0f21059f7153348fdd25dbae5a8383a5f1dd2eb590321` | — |
| `Uniswap/v4-core@bea7f6d1` | `licenses/MIT_LICENSE` | MIT | `b7b0c4379346af0701f5e4df9c861295d4a3af91dc3b15eb4356ebc571303df9` | — |
| `Uniswap/v4-core@bea7f6d1` | `LICENSE` | 404 (GitHub licence `null`) | — | — |
| `Uniswap/v4-periphery@d11ab712` | `LICENSE` | MIT | `66eb4bd7506d0a33cc953ed77c1fee2fe6a34d8c0ac40d4e852e6bfbf754f80e` | 1,074 |
| `Uniswap/universal-router@96d0a4c0` | `LICENSE` | GPL-3.0 | `3972dc9744f6499f0f9b2dbf76696f2ae7ad8af9b23dde66d6af86c9dfb36986` | 35,149 |
| `Uniswap/permit2@a9f1e5cd` | `LICENSE` | MIT | `e0e163f93b3c53b5af417ba2395506ecc7c043b50481a15017f3a6b0875a5e78` | 1,069 |
| `transmissions11/solmate@89365b88` | `LICENSE` | per file (SPDX) | `2342e3df1d1c72d9ee74f5ad3161a769f623e206c4d7ef7192f86ad119b8fe4b` | 50 |
| `aerodrome-finance/contracts@1ba30815` | `LICENSE` | BUSL-1.1 | `ab3a26f2760ae47bde0a535f1f81a246f71146e6a75fdf0b77442ad03299054a` | 4,408 |
| `aerodrome-finance/contracts@1ba30815` | `LICENSE.GPL3` | GPL-3.0 | `e57f1c320b8cf8798a7d2ff83a6f9e06a33a03585f6e065fea97f1d86db84052` | 35,150 |
| `aerodrome-finance/contracts@1ba30815` | `LICENSE.MIT` | MIT | `508a77d2e7b51d98adeed32648ad124b7b30241a8e70b2e72c99f92d8e5874d1` | 1,036 |
| `aerodrome-finance/contracts@1ba30815` | `NOTICE` | notice | `920ae58addb52340901d91d5491ccbf35c23e0cc46d91694aa60f32f03be5741` | 1,555 |
| `aerodrome-finance/slipstream@f8717faa` | `LICENSE.md` | BUSL-1.1 | `1b82033f342b9672337415a61c4b217883d9ba85e06fb5945aa1dc759c64c3a9` | 4,416 |
| `ourzora/zora-protocol@32c2931a` | `packages/coins/LICENSE` | ZORA-DELAYED-OSL-v1 | `e9ce9e2680a3a9c5cbed3489f6aa189ab223a59ac68ffb468c9909e8912a3873` | 4,897 |
| `ourzora/zora-protocol@32c2931a` | `LICENSE` | MIT | `d02794017bbe44f14fb40d72879bf29a079290849f7dd8b8a7acbe9fef3d3ac8` | 1,066 |
| `flayerlabs/flaunchgg-contracts@77d7d23c` | `LICENSE.md` | MIT | `c49ef2106267863c28befd7c2eda6a560ef7e6d785a07df17dd359b7fe2de84a` | 1,068 |
| `LayerZero-Labs/LayerZero-v2@9c741e7f` | `LICENSE-LZBL-1.2` | LZBL-1.2 | `3d4db8501bee378a0da0b8ee497b1857677f267f0db45f2d9db63f2fcd7a78d9` | 3,594 |
| `clanker-devco/v4-contracts@b004c2ed` | root | none (no licence file; GitHub licence `null`) | — | — |
| `clanker-devco/clanker-sdk@336375a3` | root | none (no licence file; GitHub licence `null`) | — | — |
| `Virtual-Protocol/protocol-contracts@370bce58` | root | none (no licence file; GitHub licence `null`) | — | — |

npm packages (registry `https://registry.npmjs.org/<name>/latest`; tarball integrity recomputed, all match):

| Package | `license` field | Licence file in tarball | Status |
| --- | --- | --- | --- |
| `clanker-sdk@5.1.1` | MIT | none | clear to read (BL5) |
| `@uniswap/v4-sdk@2.4.7` | MIT | `LICENSE` MIT, `5f4bbff1…` | clear to read |
| `@uniswap/v4-core@1.0.2` | BUSL-1.1 | `licenses/BUSL_LICENSE` (= repo bytes), `licenses/MIT_LICENSE` | copy blocked |
| `@zoralabs/coins-sdk@0.8.0` | MIT | `LICENSE` MIT, `d0279401…` | clear to read (BL3) |
| `@zoralabs/coins@2.6.1` | (empty) | `LICENSE` ZORA-DELAYED-OSL-v1, `e9ce9e26…` | copy blocked |
| `@flaunch/sdk@0.17.1` | MIT | `LICENSE` MIT, `dde66997…` | clear to read |

## 10. Findings

F = how often the gap would bite during Base integration or licence gating (1–10). S = harm if missed (1–10). Owner rule (29 Oct): F × S below 5 is file only. All rows below score 5 or more.

| ID | Finding | Evidence | F | S | F×S |
| --- | --- | --- | --- | --- | --- |
| BL-01 | T9 resolved: Clanker v5 is mixed (BUSL-1.1 and UNLICENSED, vendored Uniswap) on Base and BNB, with identical files. The BNB dossier's "MIT (65 files)" is wrong; DV-04 is right. | §2; Sourcify and Etherscan on both chains | 7 | 7 | 49 |
| BL-02 | Zora puts ZORA-DELAYED-OSL-v1 in every implementation, the hook, the router and the hook registry. The factory proxy alone reads MIT, so a proxy-only scan would miss it. | §6 | 6 | 7 | 42 |
| BL-03 | The BUSL-1.1 production-use grants and change dates for Uniswap and Aerodrome sit in five ENS records that were not read. | §4, §5.3 | 6 | 6 | 36 |
| BL-04 | A Clanker v5 copy cannot drop the UNLICENSED `LiquidityAmounts.sol`: Clanker's `TaxLaunchValidation.sol` imports it. Q3 (c) stays blocked. | §2 | 5 | 7 | 35 |
| BL-05 | Flaunch deployed bundles carry BUSL-1.1 and two UNLICENSED files although the repo is MIT; four of nine contracts are partial matches. | §7 | 5 | 6 | 30 |
| BL-06 | Aerodrome v2 Router: deployed source BUSL-1.1, repo file GPL-3.0-or-later. | §5.2 | 4 | 6 | 24 |
| BL-07 | Proxy shells (Zora factory, Virtuals BondingV5) show only their own MIT files. A licence gate must follow the implementation. | §6, §8 | 4 | 6 | 24 |
| BL-08 | Basescan and Sourcify hold different source sets for the two Base Quoters. A pin must say which verifier's bundle it hashed. | §3 | 4 | 4 | 16 |
| BL-09 | Clanker v5 contract code and SDK, and the Virtuals contracts, are MIT by SPDX line or npm field only, with no licence text anywhere. | §2, §3, §8 | 3 | 4 | 12 |
| BL-10 | The VIRTUAL token carries two LZBL-1.2 LayerZero files. | §8 | 3 | 4 | 12 |

## 11. Corrections and closures

| Earlier claim | Result here |
| --- | --- |
| BNB dossier: Clanker v5 "MIT per SPDX headers (65 files)" | Wrong. 61 MIT, 3 BUSL-1.1, 1 UNLICENSED (as `res-bnb-licence-artefacts` N1 already said). Same on Base. |
| Base dossier DV-04: factory bundle 24 Clanker MIT, 37 MIT, 3 BUSL-1.1, 1 UNLICENSED | Confirmed exactly, and the same split on BNB. |
| Testnet survey T9 | Resolved (§2). |
| Base dossier: Aerodrome gauges BUSL, "grant unverified" | Gauge files BUSL-1.1 confirmed in the deployed source (§5.1). The grant is still unknown (BL-03). |
| Base dossier: "the three verified Aerodrome contracts show GPL-2.0-or-later and MIT, no BUSL" | Confirmed for those three. The gauge contracts (not checked then) do carry BUSL-1.1. |
| Base dossier DV-12: ZoraV4CoinHook address not listed | Closed: `0x0469a4Bd…50c0` from `coins-deployments/addresses/8453.json` (§6). |
| Base dossier: Clanker source repo licence unverified | `clanker-devco/v4-contracts` has no licence file; there is no public v5 repo (§2). |
| Watchlist W02: only the Flaunch ERC721 is a partial match | Both hooks and FlaunchZap are partial matches too (§7). |

## 12. Questions for legal (to join the legal question pack)

Questions only. Charlie sends them (B9, 6 Dec #10). The BNB pack's L1–L9 (`res-bnb-licence-artefacts` §8) cover the same Uniswap BUSL, AGPL Permit2 and Clanker SDK points for BNB; BL1–BL6 are the Base additions and should be merged with them, not duplicated.

- **BL1.** Would a Bark-deployed copy of Clanker v5 on Base Sepolia or a local fork, used only for rehearsal, be "non-production use" under BUSL-1.1? May the UNLICENSED Uniswap test helper `LiquidityAmounts.sol`, which Clanker's code imports, be compiled into such a copy at all?
- **BL2.** What do the five ENS records say: `v4-core-license-grants.uniswap.eth`, `v4-core-license-date.uniswap.eth`, `v2-license-grants.velodrome.eth`, `v2-license-date.velodrome.eth` and `slipstream-license-date.velodrome.eth`? Does calling deployed BUSL-1.1 contracts (Uniswap v4, Aerodrome v2 and gauges, and the Clanker and Flaunch bundles) from Bark's product put any duty on Bark? (Reading them needs Charlie's go-ahead for a mainnet read.)
- **BL3.** Zora (ZORA-DELAYED-OSL-v1): is calling deployed Zora contracts through the MIT SDK from a product that earns revenue a "use ... for Commercial Purposes"? Could Bark be a "Competitive Product"? What is the Open Date for the deployed coins version (npm first published 2025-01-27)?
- **BL4.** Aerodrome v2 Router: the deployed verified source says BUSL-1.1, the repo file says GPL-3.0-or-later. Which governs for reference or copying?
- **BL5.** Is an SPDX `MIT` line, with no licence text in any repo (Clanker v5 `src/`, Virtuals BondingV5, Clanker SDK `license` field), enough to reference or copy those files with attribution? Whom should the attribution name?
- **BL6.** The VIRTUAL token embeds two LZBL-1.2 files. Does holding, routing or trading VIRTUAL put any LZBL duty on Bark ("Permissioned Applications ... may not use the Licensed Work")?

## 13. Still unverified

- The five ENS grant and date records (BL2). Not read: `BARK_MAINNET_READ` is not set and no chain call was made.
- Zora Open Date (BL3).
- Licence text for Clanker v5 contracts and SDK, and for the Virtuals contracts (BL5).
- Which Base Quoter Bark should use (DV-01): not a licence question, still open.
- The older Aerodrome Slipstream generations ("Initial", "Gauge Caps") and the Aerodrome v2 `Pool` contract `0xA4e46b4f…D6d7`: not scanned.
- The Virtuals BondingConfig proxy (only its implementation, Basescan only), creator vault and sell wall: not scanned.
- The other Flaunch contracts in the README table (PairedTokenRegistry, ReferralEscrow, managers, Game Mode set) and the legacy generation: not scanned.
- Clanker v5 supporting contracts listed for Base under "external contracts" and older Clanker versions: not scanned.
- Why Basescan and Sourcify hold different Quoter source sets (BL-08).
- Whether Sourcify's partial matches hide a metadata difference that matters: not investigated.

## Appendix A: full bundle hashes (Sourcify, read 9 Dec 2026)

Hash input: for each source path in sorted order, `path NUL content NUL`, SHA-256. The BNB rows reproduce `res-bnb-licence-artefacts` Appendix A.

| Venue | Contract | Chain | Address | Bundle sha256 | Files |
| --- | --- | --- | --- | --- | --- |
| Clanker v5 | Factory | 8453 | `0x572e88D3cD7f23E4241EB6ceDD96667271bF09A0` | fb44520f81fd028368646ea3273ed90f4faaa54b0d279dd15d3b03d239b02fac | 65 |
| Clanker v5 | Hook | 8453 | `0x5E320eA6278107968C119942E57d876c5F922AcC` | 1504b03319b8d6e511edc5509e742138caef11399a4348208e9d8ca45865a99c | 44 |
| Clanker v5 | FeeEscrow | 8453 | `0x5dd237d1f716C65426CCd2FAe82B95109825FA61` | b2aa7c4608c471b4b3a43f7305ab2e4147b6cab9299fced944054c3c65f4b05a | 17 |
| Clanker v5 | Dividend Deployer | 8453 | `0xaaC0069616eF93337BC73BEB38CD54B883d4521e` | 9bfaab258e500a19d3f66475793d74b16d77533bc81c2f09145deb1b32c119c5 | 32 |
| Clanker v5 | Dividend Claim Helper | 8453 | `0xe896454E417400a9d7766497764e4dEBf91534BD` | 8111fd9ff8b2522d4f9d02009a5f037036d569d4a79c72161e68ee528aa12176 | 5 |
| Clanker v5 | Announcement Registry | 8453 | `0x1B417526da9737cA99956e32cdfB674d6C9f097a` | 1b14d90f3e2d86c571ef5eab56ffea4b9893516f8c141830ab89b09a7d4beb89 | 1 |
| Clanker v5 | Launch Validation | 8453 | `0x830feA2a841318876b0496181aBD006C6A145033` | f4e3c85057feb32c745008cdba48d406ac1e0c9c1a2eb3b98685d89f021ea294 | 62 |
| Clanker v5 | Launch Operations | 8453 | `0x533179dF1316420a83C20e6bd6EC092Ae82aa967` | f4e3c85057feb32c745008cdba48d406ac1e0c9c1a2eb3b98685d89f021ea294 | 62 |
| Clanker v5 | Launch Buy Adapter | 8453 | `0xb1C24BF5dD08f8EEB948f6911ab253B482Ede544` | 99dccc119e377f8c8453751b8c0215326600769b04fda65663aa38531d02ffe1 | 34 |
| Clanker v5 | Token Deployer | 8453 | `0xc25FfE6374EdcCb5bFCcA3b9684046a426AbCE6A` | 226b2d45ad5fbb032ea40aa67b138aa0a7b0c5557bfabb9a8684e6c31cbef70f | 6 |
| Clanker v5 | Dividend Implementation | 8453 | `0x4C9C5D7Eb2D8092903262b15B720DFCc8d07E78f` | 7c3955229d9dded1696490990de494c1c9b96e99849cec25f61021179a7155a7 | 30 |
| Clanker v5 | Quoter (Clanker-listed) | 8453 | `0x0d5e0F971ED27FBfF6c2837bf31316121532048D` | aa7639d05309307a7ceb7b0db8f1755be8e326c9245d5b61353222a30976dfe0 | 64 |
| Clanker v5 BNB | Factory | 56 | `0xcA111dcdd2cE924c3378d6514fDCbC46217bcA16` | fb44520f81fd028368646ea3273ed90f4faaa54b0d279dd15d3b03d239b02fac | 65 |
| Clanker v5 BNB | Hook | 56 | `0xA8F0c64D5E5CF05379c13263EbdD03e8A835EACC` | 1504b03319b8d6e511edc5509e742138caef11399a4348208e9d8ca45865a99c | 44 |
| Clanker v5 BNB | FeeEscrow | 56 | `0xFBB6e837A2eA96d6b4beb4788c2749Cf34A997e7` | b2aa7c4608c471b4b3a43f7305ab2e4147b6cab9299fced944054c3c65f4b05a | 17 |
| Clanker v5 BNB | Dividend Deployer | 56 | `0xffe2627E9b89E1eD4a777488c8597a3912c46723` | 9bfaab258e500a19d3f66475793d74b16d77533bc81c2f09145deb1b32c119c5 | 32 |
| Clanker v5 BNB | Dividend Claim Helper | 56 | `0xdb525d50c70b9303115bA19503761756136d2B49` | 8111fd9ff8b2522d4f9d02009a5f037036d569d4a79c72161e68ee528aa12176 | 5 |
| Clanker v5 BNB | Announcement Registry | 56 | `0x2D75afC0Cdf502E4381dC0B23327BFeD358bA43A` | 1b14d90f3e2d86c571ef5eab56ffea4b9893516f8c141830ab89b09a7d4beb89 | 1 |
| Clanker v5 BNB | Launch Validation | 56 | `0xCB4530728c259a0f23193f5C13c2061b46fe4288` | f4e3c85057feb32c745008cdba48d406ac1e0c9c1a2eb3b98685d89f021ea294 | 62 |
| Clanker v5 BNB | Launch Operations | 56 | `0x533179dF1316420a83C20e6bd6EC092Ae82aa967` | f4e3c85057feb32c745008cdba48d406ac1e0c9c1a2eb3b98685d89f021ea294 | 62 |
| Clanker v5 BNB | Launch Buy Adapter | 56 | `0xB23DCEC5F77abC6185c6a1535F1662A37e578689` | 5478d803274a799a5b6a5d0e5db44e9c45181b5c16689bf31260e7f649196295 | 34 |
| Clanker v5 BNB | Token Deployer | 56 | `0xE76c413b26c7006CF3ac747b46A8F05E0Ccf3287` | 226b2d45ad5fbb032ea40aa67b138aa0a7b0c5557bfabb9a8684e6c31cbef70f | 6 |
| Clanker v5 BNB | Dividend Implementation | 56 | `0x4305A1858E9E532349661a89f462d1248045Ed95` | 7c3955229d9dded1696490990de494c1c9b96e99849cec25f61021179a7155a7 | 30 |
| Uniswap v4 | PoolManager | 8453 | `0x498581ff718922c3f8e6a244956af099b2652b2b` | b62ae07e5d5903b1668c7706af4bec9493bac65c2484b4f646eff9f2d020678c | 179 |
| Uniswap v4 | PositionManager | 8453 | `0x7c5f5a4bbd8fd63184577525326123b519429bdc` | 71f20bc6e65ea7be4ca79a3070201d9caed78c44f793e760385b12f978896749 | 231 |
| Uniswap v4 | Quoter (Uniswap-listed) | 8453 | `0xE1A6C5803e3c44368b171BD680c7D32dfc92CA47` | b45ac2362c3da13257e527529da9f46bfe6bf793b08f2eae13a6ed8a8d9ff464 | 68 |
| Uniswap v4 | StateView | 8453 | `0xa3c0c9b65bad0b08107aa264b0f3db444b867a71` | c548cea6cbbc3435573147648d39dc28cd3b12872f10b3229bc707ae7e72ef58 | 52 |
| Uniswap v4 | Universal Router | 8453 | `0x6ff5693b99212da76ad316178a184ab56d299b43` | cb3c8f46d5c54e40f5807a105be295c5848bcf63369cda5a5e0b856bd70e3947 | 93 |
| Uniswap v4 | Universal Router 2.1.1 | 8453 | `0xfdf682f51fe81aa4898f0ae2163d8a55c127fbc7` | 4a0bba1e7c272f91419d29ea88deb81961d0e5e5a2aabf8e3ccf3aea1fb4dd2c | 110 |
| Uniswap v4 | Universal Router 2.1.2 | 8453 | `0xd6145b2D3F379919E8CdEda7B97e37c4b2Ca9c40` | 8bc11999ae6b925c497448fee2ea1e6592a0ec434336ac0db6deb6851c9aea56 | 110 |
| Uniswap v4 | Permit2 | 8453 | `0x000000000022D473030F116dDEE9F6B43aC78BA3` | f6dd91ffcd4ee93351fce93af39bd645eb6a2eb9e571b5ce6d72d7fb31db6956 | 30 |
| Uniswap v4 Sepolia | PoolManager | 84532 | `0x05E73354cFDd6745C338b50BcFDfA3Aa6fA03408` | b62ae07e5d5903b1668c7706af4bec9493bac65c2484b4f646eff9f2d020678c | 179 |
| Uniswap v4 Sepolia | Universal Router | 84532 | `0x492e6456d9528771018deb9e87ef7750ef184104` | 4e5b079205ac1de4baefa6bb89c8151d181169eb39d1d52ba6e438bd38e0b869 | 93 |
| Uniswap v4 Sepolia | Quoter | 84532 | `0x5e6B8B8AFA7e5CEF6C09dd2A67aBA9FB12C75623` | b45ac2362c3da13257e527529da9f46bfe6bf793b08f2eae13a6ed8a8d9ff464 | 68 |
| Uniswap v4 Sepolia | StateView | 84532 | `0x571291b572ed32ce6751a2cb2486ebee8defb9b4` | c548cea6cbbc3435573147648d39dc28cd3b12872f10b3229bc707ae7e72ef58 | 52 |
| Aerodrome Slipstream | PoolFactory (Gauges V3) | 8453 | `0xf8f2eB4940CFE7d13603DDDD87f123820Fc061Ef` | 5b060602404a6003e7502eaf38e56e741191efc0574284c8b64060dc52b628d6 | 37 |
| Aerodrome Slipstream | PoolImplementation (Gauges V3) | 8453 | `0xc770898522D2A9c8Da7A10D63989b6b58305B665` | 0bad57b095bad9cd77587c43d768e105897390a3b2e2747f19e6105aab0369dc | 33 |
| Aerodrome Slipstream | SwapRouter (Gauges V3) | 8453 | `0x698Cb2b6dd822994581fEa6eA4Fc755d1363A92F` | 18f9e7f71a93699c12732c86b927894820a66899f31b6c21968d05b25fb3423e | 40 |
| Aerodrome Slipstream | DynamicSwapFeeModule (Gauges V3) | 8453 | `0x87D8f999BBa9343E8099552426775B51C338E8CB` | ead87a32e7eaa9678e3afe891d0414f199a56a09ca013ade2c3cb4d735ad69f3 | 16 |
| Aerodrome Slipstream | NonfungiblePositionManager (Gauges V3) | 8453 | `0xe1f8cd9AC4e4A65F54f38a5CdAfCA44f6dD68b53` | 88a9a941509573b9a7f7d6646a7b166611588177426ed490b493500128702a20 | 59 |
| Aerodrome Slipstream | Quoter (Gauges V3) | 8453 | `0x514c8B5f54112481E28028F1166Bd78501089259` | 8827de19805fcbcde84662869fbf6799ad3a6ba213ac98f270087481b1a367e3 | 26 |
| Aerodrome Slipstream | MixedQuoterV3 (Gauges V3) | 8453 | `0xCd2A7D98e82D6107eac1828ce8DeAA6acB65b555` | 5e64eaa42932257ca8a684fea106d59b7bd47979d6f2de2a77dd5b9474ffdaf7 | 28 |
| Aerodrome Slipstream | GaugeFactory (Gauges V3) | 8453 | `0x385293CaE378C813F16f0C1334d774AdDDf56AbB` | edb3f38380f56b8e6d7c3705dc1621a73cfce9797d6beab77593abbcf6e9eeef | 39 |
| Aerodrome Slipstream | GaugeImplementation (Gauges V3) | 8453 | `0x434BCcaB043311a20b16021C137EA81702790f7B` | 23aabc067064711f7ef6e22a63747fd6a6cf93c117a5ca7977b1047ec3c6ed7c | 37 |
| Aerodrome Slipstream | Redistributor (Gauges V3) | 8453 | `0xEe5b3C7b333e2870B746b3B2b168EF0958e55e15` | fd5db4d6c05d69a9739665f38d0a24def222fe641831f4c266f93ddd84434963 | 33 |
| Aerodrome Slipstream | UnstakedFeeModule (Gauges V3) | 8453 | `0xc2cc3256434AfbC36Bb5e815e1Bb2151310a1a0b` | a50879b5b8841d32091894e679e6db4e908474ef262a21cf3b6b74dc00afb186 | 14 |
| Aerodrome v2 | PoolFactory | 8453 | `0x420DD381b31aEf6683db6B902084cB0FFECe40Da` | a0c8e4c4611f9003dd4fec47308fc130b00c1c1e67ce814b85b9cb19c2075002 | 1 |
| Aerodrome v2 | Router | 8453 | `0xcF77a3Ba9A5CA399B7c97c74d54e5b1Beb874E43` | 286cf8e13616a3d60b532ca2f468e42014f0fb9c1ab5d845093a9a08d3cadc3e | 1 |
| Aerodrome v2 | GaugeFactory | 8453 | `0x35f35cA5B132CaDf2916BaB57639128eAC5bbcb5` | 7f0c5bf98cbc4f596ae68a0673fd9b63f08df738ad07ab54c28260458d43f71c | 1 |
| Aerodrome v2 | Voter | 8453 | `0x16613524e02ad97eDfeF371bC883F2F5d6C480A5` | baa8217b2a2c8aaf44751bcb3711f8f045ee4d4e873581fcf518c6fed2d57adc | 1 |
| Zora | ZoraFactory | 8453 | `0x777777751622c0d3258f214F9DF38E35BF45baF3` | 876bd7ddece27e2c12086352db9a2a1641845c4ab143c7794d2189ab3a0910b8 | 7 |
| Zora | ZoraFactory (implementation) | 8453 | `0xbbAe128a65239c3328fAa0c70B8D5F9C961a8038` | b26b4f3ed59fd91001dc0e0999ef3c2f749ac8e38c3e0493f7317107448491f1 | 95 |
| Zora | Hook registry | 8453 | `0x777777C4c14b133858c3982D41Dbf02509fc18d7` | 3a2696d68d3fe8c64eb0504895e90017d8b3f9c24c34461d6b5f28b39b56b714 | 13 |
| Zora | ZoraV4CoinHook | 8453 | `0x0469a4Bd3724DC86C9542F4694c976DA13C450c0` | acfe6846c9693b83879255e1d4e0e5a60465deba972829943e272f1917799666 | 85 |
| Zora | CoinV4 impl | 8453 | `0x5DbD43785954D43c1643A0caf2ecEf9E0056Ff13` | 3cfbd1b32b1e2ea58e71a48099efa508f140a09fb17b5ca9c1af670555165848 | 85 |
| Zora | CreatorCoin impl | 8453 | `0x2c800c1CE59DC8DCeBf3FE3978E5FeEfC538f51F` | 97c9c51eeee6087873b279fc9d81161a0c7872451255237348fa73654e168b4d | 86 |
| Zora | TrendCoin impl | 8453 | `0xBf8ee9724A5ACdE54E4397290c9b60b4A04Ab40d` | c0feb1d09c9e64669a068043f7d7228f2b800ded87b5a21e9ddcae0ebedc3a28 | 88 |
| Zora | ZoraRouter | 8453 | `0x77777777Eb762Cf86F634763e79d17dE44330887` | ce57ff48eaa2512e57ff6d7973a5d66218bf8f780d77a8c5b13ddf226f02caca | 62 |
| Flaunch | PositionManager (hook) | 8453 | `0x588C683EcC450F8b2aAdb13D7f63792b840425DC` | 5b5678e2451d7ef3b45eb61d493d1207358a21f3d22b17e8f3fc3378789e8fc2 | 94 |
| Flaunch | AnyPositionManager (hook) | 8453 | `0x6eA0eDeE449A287504990Df8D87951B9436825Dc` | 8dde3403f9439671443f6997c1c86e24f0fffcfae81d3800d7443dc533813c1c | 97 |
| Flaunch | Flaunch (ERC721) | 8453 | `0x475a09618BfD00FA4CB03B8504e95b62075E6F7D` | 03fdde0161756eb3d3400fffba50fac5b673a0f75018aca0bc135aae5f236c36 | 65 |
| Flaunch | AnyFlaunch (ERC721) | 8453 | `0x299c7E6992A4630D77A8cbd60AA78E17189E53F7` | fc1d0249470a23fac6ac61c151d98c77c4399fa820a8b9db71d195ad6a0c84e1 | 66 |
| Flaunch | BidWall | 8453 | `0x0dae90B70f62CE3b1D5278F4763BD1f595d6A687` | 3dd92ef317aeafe4dcb5f436610dff94e2ddd8e9fa8604934e21095ecfef8b16 | 95 |
| Flaunch | FlaunchZap | 8453 | `0xf787d757674b21efD713fB636B16ed994bfa82A8` | 43ab0687ff3164616fba7c1819e9e568e966bbd1fd9bd11e95dac806c8c3b6b8 | 108 |
| Flaunch | PoolSwap | 8453 | `0x1B8065a099AdcD7aa7c5e241e3596B56ec98bA5a` | ac353f83055fe0f4bb022a77dfd3f93cd8b433aa49dc29bc384a5dee52ee185e | 27 |
| Flaunch | FeeEscrow | 8453 | `0x17fbF54d6D15EbFF82EEe77E616F701952D08Bb4` | fe48a236274b0b9e799bbde39f5a24e2defdd50a28c660e678a228235b50dbf4 | 20 |
| Flaunch | FeeCalculatorDispatcher | 8453 | `0xdbC2F399BbAC8CD766F20C9B917A9A6ECAD5bc4b` | 461da7525340522180994873abad29ddaa2876af3579eb114b8ce13842b28de9 | 24 |
| Virtuals | BondingV5 (proxy) | 8453 | `0x1A540088125d00dD3990f9dA45CA0859af4d3B01` | 29ea76cd633a2c7ada135d40d9de671ed47fabda4ba109a7d733167f497e3f0f | 14 |
| Virtuals | BondingV5 (proxy) (implementation) | 8453 | `0x20C124e13069889633FC4212e0797c95cb30Db40` | caf05e48b907e67e9a08d08c9377ebf5a4f1bff3c3c5003fe294be5606953dec | 16 |
| Virtuals | VIRTUAL token | 8453 | `0x0b3e328455c4059EEb9e3f84b5543F74E24e7E1b` | d708b809f79ff8de8aab3b6afc647c5d3c84150765496c19fd9770fe5742d066 | 43 |
| Virtuals | Sell order | 8453 | `0xF8DD39c71A278FE9F4377D009D7627EF140f809e` | 1a1eee40b7b0d2f344fedbd745d4065bcfa205d3c5b92b5a388528838d088dd6 | 5 |
