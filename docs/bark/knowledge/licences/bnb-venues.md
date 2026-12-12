# BNB venues: licence and artefact register

- **Status:** docs only. Research register, not a legal clearance, not a legal opinion, and not an outside audit. Same-model research for owner review.
- **Basis:** 6 Dec #6 (licence clearance per programme; record the licence and an artefact hash before any use) and 9 Dec ~02:45 P7 (GPL venues are invoke only). Companion to `base-venues.md` in this folder. This register uses its status key and its separate Copy column.
- **Access date:** 2026-12-09 (UTC) for every fact unless a row says otherwise.
- **Chains:** 56 = BNB Smart Chain mainnet. 97 = BSC testnet.
- **Source of the facts:** the research report `res-bnb-licence-artefacts` (2026-12-09, sections 1–9 and Appendix A). That report used public reads only: Sourcify v2, npm registry, GitHub REST, raw GitHub files, official docs pages and public ENS pages. Its source-bundle hashes and npm integrity values are copied from it. The licence-file hashes in §0 were fetched and hashed for this register on 2026-12-09. §12 lists every source with its endpoint pattern and access date, and maps each section to its sources.
- **Bundle sha256 (method):** SHA-256 over the Sourcify v2 `sources` paths in sorted order, each fed as `path NUL content NUL`. It identifies the source set Sourcify serves. It is not a bytecode hash and does not replace Sourcify's own on-chain match. Same formula as `base-venues.md` §0 Method. Recomputed for this register on 2026-12-09 (18:16 UTC) for the Clanker Announcement Registry (`1b14d90f…`, 1 file) and Launch Buy Adapter (`5478d803…`, 34 files): both match.
- **Predecessor:** the dossier `res-bnb-venue-dossiers` (commit `d1d1ce5a`). Where this register differs from the dossier, the register is right and the corrections are listed in §8.
- **Binding rules (the newest dated decision wins):**
  - 6 Dec #6 and #11: licence clearance first; record the licence and an artefact hash before any copy; factual reference with attribution and exact licence verification.
  - 6 Dec #4 and 7 Dec 23:15 Q8: mainnet reads are public read-only data only, behind the explicit `BARK_MAINNET_READ` opt-in.
  - 7 Dec 16:44 #2: an outside security audit and Charlie's approval come before mainnet sends or real funds.
  - 8 Dec 23:10 B9: legal answers gate anything that makes the repository or product public (private alpha onward), not the import between two private repositories. The Meteora invocation answer gates the Solana devnet rehearsal (R1–R5).
  - 8 Dec 11:27: no BNB code in BLOOM before the import. This file is docs only.
  - 9 Dec ~02:45 P6: local BSC forks from public bytecode and verified source, plus BSC-testnet rehearsals on PancakeSwap v2 and Infinity. Any first send needs an R1–R6-style plan and Charlie's sign-off.
  - 9 Dec ~02:45 P7: GPL venues (PancakeSwap v2 periphery, Infinity) are invoke only; no GPL code is copied into Bark.
  - 9 Dec ~02:45 P8: Four.meme is read-only now (fees unknown, never 0). Trading only after a read-only authority probe and a net-receipt preview pass CRITICAL review.
  - 9 Dec C1 (~12:30), K3 and K4 (~14:00), D1 and D2 (~15:40): the Four.meme and OpenFour trading gates, the upgrade rule and the pinned disclosure text (§2). D2 replaced K4, which replaced the C1 wording.
  - 9 Dec ~17:30 M6: BSC testnet counts as devnet (caps, a plan approved by digest, Charlie's sign-off before the first send).
  - 9 Dec ~17:30 M8: venues with no testnet (on BNB: Clanker v5, Four.meme and Uniswap v4) are read-only on mainnet now (quotes, `tryBuy`/`trySell`, state, observed trades). Local mainnet forks come with the CRITICAL EVM execution build after the import. No Bark-deployed venue copies (P7).
  - 9 Dec 00:16 O7: the licence gate fails closed on unknown files.
  - F-all (8 Dec): this register changes no fee amount, rate or split.
  - Charlie is the only merger. Nothing here is cleared for mainnet sends or real funds.

## Status key

Same key as `base-venues.md` §0. Unknown, unavailable and checked are different states. Missing evidence is never read as safety, and unknown is never shown as 0.

| Status | Meaning |
| --- | --- |
| **clear to invoke\*** | No licence term found that limits *calling* the deployed contract or reading its state. The star means: this is an AI reading, and legal still confirms invocation before trading or any public use (B9; L1 and L3 in §10, the same question as BL2 in `base-venues.md`). GPL contracts stay invoke only (P7). Where no licence text was found at all (PancakeSwap v2 core, D1), "no term found" means there was nothing to read, not that a licence allows it. |
| **clear to read** | Reading the verified source, ABI and chain state as factual reference is fine (6 Dec #11). Calling the contract has an open question. |
| **blocked** | Bark must not do this today. |
| **unknown** | No usable evidence. Treated as blocked until legal or new evidence says otherwise. |

The **Status** column is about the licence only. What Bark may do with a venue today is set by owner decisions and shown in the **Now** column of §0: read-only on mainnet (M8; 6 Dec #4), local forks and BSC-testnet rehearsals (P6, M6). Trading also waits for the CRITICAL EVM execution build after the import (M8). Mainnet funds also wait for the outside audit (7 Dec #2).

The **Copy** column is about putting source bytes into Bark. Copy is allowed only for MIT files, after attribution and legal review (L9). It is blocked for any file with BUSL-1.1, GPL, AGPL, UNLICENSED, no SPDX header, or an unknown licence. No row allows copying a whole verified bundle.

**Reference** (§0 only) means keeping a contract's ABI in Bark as a factual reference, with attribution (L9). It needs an exactly verified licence (6 Dec #11), so it is pending wherever the licence is unknown.

## 0. Summary by venue

| Venue | Status | Now (owner decisions) | Before trading or any public use | Reference (ABI) | Copy | Open items |
| --- | --- | --- | --- | --- | --- | --- |
| Clanker v5 | clear to invoke\* (all 11 contracts) | Read-only on mainnet: quotes, state, observed trades (M8). No local fork before the EVM execution build. No Bark-deployed copy (M8). | Legal (B9): L1 (BUSL-1.1 files in the deployed bundles). The CRITICAL EVM execution build (M8). | MIT files, attributed (L9) | Bundle blocked (BUSL-1.1, UNLICENSED). MIT files only, after L7 and L9. | N1, L1, L7, L9; SDK: D13, L5 |
| Four.meme | clear to read: TokenManager2 and TokenManagerHelper3 (verified source is the proxy shell only). TokenManager1 unknown (D14). | Read-only on mainnet: Helper3 views (`tryBuy`/`trySell`), TM2 events and state (P8, M8). Fees unknown, never 0 (P8). | Trading blocked until the P8 probe and net-receipt preview pass CRITICAL review and the C1 gates are live (disclosure D2, watcher, authority-watch spec; §2). Legal: L6. | MIT lite ABIs and interfaces from the docs repo, attributed (L6, L9) | Blocked beyond the MIT docs ABIs and interfaces (implementations not public, not in Sourcify) | D3, D14, L6 |
| Uniswap v4 | clear to invoke\* (six contracts). V4FeeAdapter unknown. | Read-only on mainnet: quotes (V4Quoter), state (StateView), observed trades (M8). No local fork before the EVM execution build. No Bark-deployed copy (M8). | Legal (B9): L1 and L2 (BUSL-1.1; grant and change date unknown), L3 (GPL and AGPL files), L8 (Permit2). The CRITICAL EVM execution build (M8). | MIT periphery files; v4-sdk (MIT), attributed (L9) | Blocked for BUSL-1.1, GPL, AGPL, UNLICENSED and no-SPDX files | D15, N2, N3, N5, L1, L2, L3, L8 |
| PancakeSwap v2 | clear to invoke\* (mainnet factory and router, testnet factory; licence unknown, D1). Testnet router unknown (D14). | Local BSC fork and BSC-testnet rehearsal (P6, M6). Mainnet: public read-only data (6 Dec #4). | Legal (B9): L3 for the router (P7 names v2 periphery a GPL venue). The core licence stays unknown (D1, L4). | Pending L4: the deployed factory and router carry no licence, and 6 Dec #11 needs an exactly verified licence | Blocked: core licence unknown (D1); periphery GPL-3.0 (P7) | D1, D14, L3, L4 |
| PancakeSwap Infinity | clear to invoke\* (P7, invoke only). Testnet Vault and Universal Router unknown (D14). | Local BSC fork and BSC-testnet rehearsal (P6, M6). Mainnet: public read-only data (6 Dec #4). | Legal (B9): L3 (GPL and AGPL invocation under O7), L8 (Permit2). | Factual ABIs, attributed (6 Dec #11, L9) | Blocked: GPL-2.0, GPL-3.0 and AGPL files (P7) | D4 (restated as N4), D14, L3, L8; SDK: N8 |

### Repository licence files (fetched 2026-12-09)

| Licence file | URL (raw GitHub) | Result | What it says | sha256 of the fetched file |
| --- | --- | --- | --- | --- |
| Uniswap v4-core `licenses/BUSL_LICENSE` | `https://raw.githubusercontent.com/Uniswap/v4-core/main/licenses/BUSL_LICENSE` | HTTP 200, 4,392 bytes | BUSL-1.1. Licensor Universal Navigation Inc. Additional Use Grant: "Any uses listed and defined at `v4-core-license-grants.uniswap.eth`". Change Date: the earlier of 2027-06-15 or the date at `v4-core-license-date.uniswap.eth`. Also effective on the fourth anniversary of the first publicly available distribution of a specific version, whichever comes first; the Change Date may differ for each version (file lines 18–19, 29, 33). Change License: MIT. Non-production use is permitted without a grant. | `cd5241d8e1afe7098fa0f21059f7153348fdd25dbae5a8383a5f1dd2eb590321` |
| Uniswap v4-periphery `LICENSE` | `https://raw.githubusercontent.com/Uniswap/v4-periphery/main/LICENSE` | HTTP 200, 1,074 bytes | MIT, "Copyright 2023 Universal Navigation Inc." | `66eb4bd7506d0a33cc953ed77c1fee2fe6a34d8c0ac40d4e852e6bfbf754f80e` |
| Uniswap universal-router `LICENSE` | `https://raw.githubusercontent.com/Uniswap/universal-router/main/LICENSE` | HTTP 200, 35,149 bytes | GPL-3.0 full text | `3972dc9744f6499f0f9b2dbf76696f2ae7ad8af9b23dde66d6af86c9dfb36986` |
| Uniswap permit2 `LICENSE` | `https://raw.githubusercontent.com/Uniswap/permit2/main/LICENSE` | HTTP 200, 1,069 bytes | MIT, "Copyright (c) 2022 Uniswap Labs" | `e0e163f93b3c53b5af417ba2395506ecc7c043b50481a15017f3a6b0875a5e78` |
| Uniswap sdks `sdks/v4-sdk/LICENSE` | `https://raw.githubusercontent.com/Uniswap/sdks/main/sdks/v4-sdk/LICENSE` | HTTP 200, 1,069 bytes | MIT, "Copyright (c) 2024 Uniswap Labs" | `5f4bbff13715ab5b4241a201638864888317d27c975f0b1c9805e11d7a646b0c` |
| PancakeSwap permit2 `LICENSE` | `https://raw.githubusercontent.com/pancakeswap/permit2/main/LICENSE` | HTTP 200, 1,069 bytes | MIT text. The bytes are identical to the Uniswap permit2 file (copyright Uniswap Labs 2022). | `e0e163f93b3c53b5af417ba2395506ecc7c043b50481a15017f3a6b0875a5e78` |
| PancakeSwap infinity-core `LICENSE` | `https://raw.githubusercontent.com/pancakeswap/infinity-core/main/LICENSE` | HTTP 200, 17,591 bytes | GPL-2.0 full text | `7850e0d1e1e0b6edbc37248cbb98db44e01acfa6a03638f7f5b3743cc614ec1a` |
| PancakeSwap infinity-periphery `LICENSE` | `https://raw.githubusercontent.com/pancakeswap/infinity-periphery/main/LICENSE` | HTTP 200, 17,591 bytes | GPL-2.0 full text. Same bytes as infinity-core. | `7850e0d1e1e0b6edbc37248cbb98db44e01acfa6a03638f7f5b3743cc614ec1a` |
| PancakeSwap infinity-universal-router `LICENSE` | `https://raw.githubusercontent.com/pancakeswap/infinity-universal-router/main/LICENSE` | HTTP 404 | No licence file in the repository. GitHub `license` is null. | none (no file) |
| Four.meme docs `LICENSE` | `https://raw.githubusercontent.com/four-meme-community/fourmeme-docs/main/LICENSE` | HTTP 200, 1,076 bytes | MIT, "Copyright (c) 2026 four-meme-community". Covers the docs, lite ABIs and interface files in that repo only. It says nothing about the deployed bytecode. | `4a43de717723f9a61a90b98671797530e0634924c027c390ee20cb88befbe0b7` |
| Clanker SDK `LICENSE` | `https://raw.githubusercontent.com/clanker-devco/clanker-sdk/main/LICENSE` | HTTP 404 | No LICENSE file in the repository. See the npm row in §1.1. | none (no file) |
| solmate `LICENSE` (used by the AGPL Permit2 files) | `https://raw.githubusercontent.com/transmissions11/solmate/main/LICENSE` | HTTP 200, 50 bytes | "Depends on the file, see SPDX-License-Identifier." The licence is per file. | `2342e3df1d1c72d9ee74f5ad3161a769f623e206c4d7ef7192f86ad119b8fe4b` |

Other repository facts (report §3–§5, GitHub API and raw reads on 2026-12-09, not re-fetched here):
- `pancakeswap/pancake-swap-periphery`: GPL-3.0 (GitHub API `spdx_id`).
- `pancakeswap/pancake-smart-contracts`, `pancake-contracts`, `pancake-swap-core`: HTTP 404. The `pancakeswap` org listing (31 repos, one page) has no v2 core repository.
- `pancakeswap/infinity-core-bsc-base` and `infinity-periphery-bsc-base`: GPL-2.0 (GitHub API).

---

## 1. Clanker v5 (BNB, chain 56)

Deployed addresses are from the report's Appendix A. Five of the eleven addresses (factory, hook, FeeEscrow, Dividend Implementation, Launch Buy Adapter) were also re-read on 2026-12-09 from `docs.clanker.world/references/deployed-contracts.md`. The other six were checked on Sourcify only.

| Contract | Address | Sourcify matchId · verifiedAt (match type) | SPDX per file in verified source (files) | Source-bundle sha256 | Status | Copy |
| --- | --- | --- | --- | --- | --- | --- |
| Factory v5 | `0xcA111dcdd2cE924c3378d6514fDCbC46217bcA16` | 58486973 · 2026-11-05T10:39:47Z (match) | MIT 61 · BUSL-1.1 3 · UNLICENSED 1 (65 files) | `fb44520f81fd028368646ea3273ed90f4faaa54b0d279dd15d3b03d239b02fac` | clear to invoke\* | Bundle blocked. MIT files only, after L7 and L9. |
| Hook v5 | `0xA8F0c64D5E5CF05379c13263EbdD03e8A835EACC` | 58486785 · 2026-11-05T10:37:48Z (exact_match) | MIT 41 · BUSL-1.1 3 (44 files) | `1504b03319b8d6e511edc5509e742138caef11399a4348208e9d8ca45865a99c` | clear to invoke\*. Per-hook review still open (dossier §1.7). | Bundle blocked. MIT files only, after L7 and L9. |
| FeeEscrow | `0xFBB6e837A2eA96d6b4beb4788c2749Cf34A997e7` | 58486791 · 2026-11-05T10:38:01Z (exact_match) | MIT 17 (17 files) | `b2aa7c4608c471b4b3a43f7305ab2e4147b6cab9299fced944054c3c65f4b05a` | clear to invoke\* | MIT, after L9 |
| Dividend Deployer | `0xffe2627E9b89E1eD4a777488c8597a3912c46723` | 58486897 · 2026-11-05T10:39:06Z (exact_match) | MIT 29 · BUSL-1.1 3 (32 files) | `9bfaab258e500a19d3f66475793d74b16d77533bc81c2f09145deb1b32c119c5` | clear to invoke\* | Bundle blocked. MIT files only, after L7 and L9. |
| Dividend Claim Helper | `0xdb525d50c70b9303115bA19503761756136d2B49` | 58486854 · 2026-11-05T10:38:36Z (exact_match) | MIT 5 (5 files) | `8111fd9ff8b2522d4f9d02009a5f037036d569d4a79c72161e68ee528aa12176` | clear to invoke\* | MIT, after L9 |
| Announcement Registry | `0x2D75afC0Cdf502E4381dC0B23327BFeD358bA43A` | 58487047 · 2026-11-05T10:40:34Z (exact_match) | MIT 1 (1 file) | `1b14d90f3e2d86c571ef5eab56ffea4b9893516f8c141830ab89b09a7d4beb89` | clear to invoke\* | MIT, after L9 |
| Launch Validation | `0xCB4530728c259a0f23193f5C13c2061b46fe4288` | 58487009 · 2026-11-05T10:40:19Z (match) | MIT 58 · BUSL-1.1 3 · UNLICENSED 1 (62 files) | `f4e3c85057feb32c745008cdba48d406ac1e0c9c1a2eb3b98685d89f021ea294` | clear to invoke\* | Bundle blocked. MIT files only, after L7 and L9. |
| Launch Operations | `0x533179dF1316420a83C20e6bd6EC092Ae82aa967` | 58486747 · 2026-11-05T10:37:29Z (exact_match) | MIT 58 · BUSL-1.1 3 · UNLICENSED 1 (62 files). Same bundle hash as Launch Validation. | `f4e3c85057feb32c745008cdba48d406ac1e0c9c1a2eb3b98685d89f021ea294` | clear to invoke\* | Bundle blocked. MIT files only, after L7 and L9. |
| Launch Buy Adapter | `0xB23DCEC5F77abC6185c6a1535F1662A37e578689` | 58487070 · 2026-11-05T10:40:50Z (exact_match) | MIT 33 · BUSL-1.1 1 (34 files) | `5478d803274a799a5b6a5d0e5db44e9c45181b5c16689bf31260e7f649196295` | clear to invoke\* | Bundle blocked. MIT files only, after L7 and L9. |
| Token Deployer | `0xE76c413b26c7006CF3ac747b46A8F05E0Ccf3287` | 58486820 · 2026-11-05T10:38:23Z (exact_match) | MIT 6 (6 files) | `226b2d45ad5fbb032ea40aa67b138aa0a7b0c5557bfabb9a8684e6c31cbef70f` | clear to invoke\* | MIT, after L9 |
| Dividend Implementation | `0x4305A1858E9E532349661a89f462d1248045Ed95` | 58486871 · 2026-11-05T10:38:50Z (exact_match) | MIT 27 · BUSL-1.1 3 (30 files) | `7c3955229d9dded1696490990de494c1c9b96e99849cec25f61021179a7155a7` | clear to invoke\* | Bundle blocked. MIT files only, after L7 and L9. |

Non-MIT paths (Sourcify v2 `sources`; the same files on Base, `base-venues.md` §2):
- BUSL-1.1 `lib/v4-core/src/libraries/CurrencyReserves.sol`, `NonzeroDeltaCount.sol` and `Lock.sol`: factory, hook, Dividend Deployer, Dividend Implementation, Launch Validation and Launch Operations.
- BUSL-1.1 `lib/v4-core/src/libraries/Position.sol`: Launch Buy Adapter (re-fetched for this register, 2026-12-09 18:16 UTC).
- UNLICENSED `lib/v4-core/test/utils/LiquidityAmounts.sol`: factory, Launch Validation and Launch Operations.

Clanker's own v5 files are MIT by SPDX line only. No licence text for the v5 code was found (`base-venues.md` §2), so every Clanker MIT copy also waits for BL5 in `base-venues.md`.

### 1.1 Clanker SDK

| Package | Version | npm `license` | `gitHead` | `dist.integrity` (report: recomputed, match) | Licence file |
| --- | --- | --- | --- | --- | --- |
| `clanker-sdk` | 5.1.1 | MIT (package.json only) | `95dafff9a30a6f9f1255723cfb5953b5d7d98e15` | `sha512-VF/ARWYyCWOWvs4HNQY1Dxe7zwMHpT5U/61GAf8RGCDW1dxRSJ0D+fhgr7ipw96lL2MioEPyL8kjA93+VdTjXg==` | None in the tarball. Repo `LICENSE` returns 404 (§0). |

Status: clear to read. MIT by the npm `license` field only: the tarball has no LICENSE file, so the MIT claim rests on package.json alone. Reference with attribution after L5 and L9.

**Posture summary (Clanker):** clear to invoke\* for all 11 contracts. This is the same status `base-venues.md` gives the same bundles on Base (for example the factory `fb44520f…` and the hook `1504b033…`). Now: read-only on mainnet (M8). Before trading or any public use: legal (B9) on L1, and the CRITICAL EVM execution build (M8). ABI reference allowed for MIT files, attributed (L9). Copy as a unit is blocked: seven deployed contracts carry BUSL-1.1 or UNLICENSED files. The dossier's "copy code ✔" is corrected (§8, N1).

---

## 2. Four.meme classic (BNB, chain 56)

| Contract | Address | Sourcify matchId · verifiedAt (match type) | SPDX per file in verified source (files) | Source-bundle sha256 | Status | Copy |
| --- | --- | --- | --- | --- | --- | --- |
| TokenManager2 (V2, create and trade) | `0x5c952063c7fc8610FFDB798152D69F0B9550762b` | 49206847 · 2026-11-08T16:52:11Z (match) | MIT 8 (OpenZeppelin v4 proxy layer only: ERC1967, Proxy, Beacon, Address, StorageSlot) (8 files) | `a7f36d13ad55e78e428a0d71d66ce0f0099dd6fb8b1e7f203c870ea2b75f27a1` | clear to read (events and state). EIP-1967 proxy. Its implementation `0x1f3aFF43878799E004208b07b3736520b4BaEA8F` is not public and not in Sourcify. Trading blocked (P8, C1). | Blocked beyond the MIT proxy files |
| TokenManagerHelper3 | `0xF251F83e40a78868FcfA3FA4599Dad6494E46034` | 48126233 · 2026-09-09T16:09:13Z (match) | MIT 1 (one flattened OpenZeppelin `ERC1967Proxy.sol`) (1 file) | `c9c1abfdda5e3d16ccb4b1a9854506774a0db2a37efc838b8b0396a70e6e8bb1` | clear to read (view calls such as `tryBuy`/`trySell` are allowed now by M8). EIP-1967 proxy. Its implementation `0x0CC78251CFC0356b2b513a9ED97BE1e33EcB43C8` is not in Sourcify. | Blocked beyond the MIT proxy file |
| TokenManager1 (V1, before 2024-09-05) | `0xEC4549caDcE5DA21Df6E6422d448034B5233bFbC` | Not in Sourcify | — | none | **unknown** (D14). Not an integration target until verified. | unknown (blocked) |

- Proxies: for both TokenManager2 and TokenManagerHelper3, Sourcify `proxyResolution` reports an EIP-1967 proxy, and both implementation addresses return HTTP 404 from Sourcify v2 (chain 56, re-fetched for this register, 2026-12-09 18:18 UTC). The MIT counts above are the proxy shells only. The licence of the code that runs is **unknown** (D3). Same lesson as BL-07 in `base-venues.md`: a licence gate must follow the implementation.
- Docs licence: the MIT `fourmeme-docs` LICENSE (§0). It covers the docs, lite ABIs and interface files only. It does not cover the deployed bytecode or the implementations, which are not public.
- The integration guide excludes "bonding-curve math internals and proprietary libraries" and "admin / operator / upgrade / fee-collector privileged APIs" (`four-meme-community/fourmeme-docs` `docs/integration-guide.md` §8, lines 147–148, raw, 2026-12-09).
- SDK licence: not checked. No npm lookup was made for a Four.meme SDK.
- BscScan pages for TokenManager2 and TokenManager1 returned HTTP 403 to the report's host on 2026-12-09.

**Posture summary (Four.meme):** TokenManager2 and TokenManagerHelper3 are clear to read; TokenManager1 is unknown (D14). Read-only now: Helper3 views and TM2 events and state (P8, M8). Fees are unknown, never 0 (P8). Trading stays blocked until all of these hold:
- a read-only authority probe and a net-receipt preview pass CRITICAL review (P8; fresh Opus plus Fable, C1);
- an EVM authority-watch spec is written (C1);
- the pause-on-change watcher is live, and the pinned disclosure is on every curve token (C1).

The disclosure text is D2 (9 Dec ~15:40). D2 replaced K4 (~14:00), which replaced the C1 wording (~12:30); the newest wins:

> Venue admin: a 3-of-7 multisig can upgrade this contract, withdraw the BNB and tokens held by the curve, and block buys and sells, with no delay.

After a detected upgrade, read-only data (prices, charts, history) resumes at once with the banner "upgraded at <time>, under review". Quotes and trading stay paused until a CRITICAL-reviewed re-baseline merges. An authority change (owner, Safe owners or threshold, roles) pauses read-only coverage too (D1). OpenFour, Four.meme's newer product, has the same gates (K3) and the same disclosure (D2). Legal question: L6. Copy beyond the MIT docs ABIs and interfaces is blocked: the implementations are not public and not in Sourcify.

---

## 3. Uniswap v4 (BNB, chain 56)

| Contract | Address | Sourcify matchId · verifiedAt (match type) | SPDX per file in verified source (files) | Source-bundle sha256 | Status | Copy |
| --- | --- | --- | --- | --- | --- | --- |
| PoolManager | `0x28e2ea090877bf75740558f6bfb36a5ffee9e9df` | 28817169 · 2026-05-13T07:14:19Z (match) | BUSL-1.1 28 · AGPL-3.0-only 4 · MIT 147 (179 files). The 28 BUSL files include duplicate paths under `src/v4-core/` and `src/pkgs/v4-core/`. The AGPL files are solmate `Owned.sol` copies. | `b62ae07e5d5903b1668c7706af4bec9493bac65c2484b4f646eff9f2d020678c` | clear to invoke\* | Blocked (BUSL-1.1, AGPL) |
| PositionManager | `0x7a4a5c919ae2541aed11041a1aeee68f1287f95b` | 28902827 · 2026-05-14T23:45:58Z (match) | MIT 214 · BUSL-1.1 13 · AGPL-3.0-only 4 (231 files) | `71f20bc6e65ea7be4ca79a3070201d9caed78c44f793e760385b12f978896749` | clear to invoke\* | Blocked (BUSL-1.1, AGPL) |
| V4Quoter | `0x95C086d7fE28AdD842ee220fef225a777474d781` | 56244794 · 2026-10-16T19:10:05Z (match) | MIT 66 · BUSL-1.1 2 (68 files) | `b45ac2362c3da13257e527529da9f46bfe6bf793b08f2eae13a6ed8a8d9ff464` | clear to invoke\* (quotes are allowed now by M8) | Blocked (BUSL-1.1) |
| StateView | `0xd13dd3d6e93f276fafc9db9e6bb47c1180aee0c4` | 29559852 · 2026-05-21T10:47:59Z (match) | MIT 46 · BUSL-1.1 3 · GPL-2.0-or-later 2 · UNLICENSED 1 (52 files) | `c548cea6cbbc3435573147648d39dc28cd3b12872f10b3229bc707ae7e72ef58` | clear to invoke\* (state reads are allowed now by M8) | Blocked (BUSL-1.1, GPL, UNLICENSED) |
| Universal Router | `0x1906c1d672b88cd1b9ac7593301ca990f94eae07` | 29434588 · 2026-05-20T23:38:25Z (match) | MIT 51 · GPL-3.0-or-later 21 · GPL-2.0-or-later 15 · AGPL-3.0-only 2 · BUSL-1.1 3 · no SPDX 1 (93 files) | `cb3c8f46d5c54e40f5807a105be295c5848bcf63369cda5a5e0b856bd70e3947` | clear to invoke\* (P7, invoke only) | Blocked (GPL, AGPL, BUSL-1.1, no SPDX) |
| Permit2 (canonical) | `0x000000000022D473030F116dDEE9F6B43aC78BA3` | 5621536 · 2024-11-11T02:35:20Z (match) | MIT 24 · AGPL-3.0-only 6 (30 files) | `f6dd91ffcd4ee93351fce93af39bd645eb6a2eb9e571b5ce6d72d7fb31db6956` | clear to invoke\* (N3, L8) | Blocked (AGPL solmate, N3) |
| V4FeeAdapter (protocolFeeController) | `0x66276D2e80784180E4B9b859e4327b9C5646B87c` | Not in Sourcify | — | none | **unknown.** Protocol-fee authority cannot be verified from these sources. | unknown (blocked) |

- **Repository licences:** `Uniswap/v4-core` `licenses/BUSL_LICENSE` is BUSL-1.1 (§0). `Uniswap/v4-periphery` is MIT. `Uniswap/universal-router` is GPL-3.0. `Uniswap/permit2` is MIT.
- **ENS grant and date:** `v4-core-license-grants.uniswap.eth` and `v4-core-license-date.uniswap.eth` both show "Registered" in the ENS app HTML (2026-12-09). The text-record values (the grant wording and the date) are not in that HTML. **Unknown.** The change date may be earlier than 2027-06-15.
- **SDK:** `@uniswap/v4-sdk@2.4.7`. npm `license` MIT. `gitHead` `8ae0425c57e1699b0ae48ebb3077a2f526ae3818`. `dist.integrity` `sha512-/EK2tlk9VblMHDvZVUYsXk0NRJVWI/nlLVvU8kvgOyK1s/EK7pwVflkBei2ZYdJvKa+GB2Di56JD/fxgyjk7jQ==` (report: recomputed, match). The tarball LICENSE is MIT, "Copyright (c) 2024 Uniswap Labs", and the raw `Uniswap/sdks` `sdks/v4-sdk/LICENSE` matches it (§0). This resolves the dossier's "v4-sdk licence unverified".

**Posture summary (Uniswap v4):** clear to invoke\* for PoolManager, PositionManager, V4Quoter, StateView, the Universal Router (P7) and Permit2. This is the same status `base-venues.md` §4 gives the same bundles on Base (`b62ae07e…`, `71f20bc6…`, `b45ac236…`, `c548cea6…`, `cb3c8f46…`, `f6dd91ff…`). V4FeeAdapter stays unknown. Now: read-only on mainnet (M8). Before trading or any public use: legal (B9) on L1 and L2 (BUSL-1.1 production use; grant and change date unknown), L3 (GPL and AGPL files) and L8 (Permit2), and the CRITICAL EVM execution build (M8). Reference allowed for v4-sdk (MIT) and the MIT periphery files. Copy blocked for BUSL-1.1 files (the deployed PoolManager, not only the repository), and for GPL, AGPL, UNLICENSED and no-SPDX files. The dossier's D15 is broadened accordingly.

---

## 4. PancakeSwap v2 (BNB, chain 56; testnet 97 where noted)

| Contract | Address | Sourcify matchId · verifiedAt (match type) | SPDX per file in verified source (files) | Source-bundle sha256 | Status | Copy |
| --- | --- | --- | --- | --- | --- | --- |
| Factory | `0xcA143Ce32Fe78f1f7019d7d551a6402fC5350c73` | 5621938 · 2024-11-11T03:12:36Z (match) | None: one flattened file with no licence header. Compiler `0.5.16+commit.9c3226ce`, no licence field in metadata. (1 file) | `5738704755871d9a629615cc180516c1cf43985d6adfc7d2b3924b1b46004327` | clear to invoke\* (licence unknown, D1) | Blocked: licence **unknown** (D1) |
| Router | `0x10ED43C718714eb63d5aA57B78B54704E256024E` | 1071788 · 2024-08-08T12:26:47Z (match) | None (1 file) | `6817033bb190b18a82b23407927fbd0d0a8cd5ed1c4fc3e80ca6537e38c2cb1a` | clear to invoke\* (P7, invoke only; licence unknown, D1) | Blocked: no SPDX; periphery repository GPL-3.0 |
| Factory (testnet, chain 97) | `0x6725F303b657a9451d8BA641348b6761A6CC7a17` | 31336867 · 2026-06-07T15:58:16Z (exact_match) | None (11 files) | `fef8711e87e685496c68cd3cf1af97af595bc890bfa65ab3625188f5b1cd06cd` | clear to invoke\* (rehearsal, P6 and M6; licence unknown, D1) | Blocked: no SPDX (D1) |
| Router (testnet, chain 97) | `0xD99D1c33F9fC3444f8101754aBC46c52416550D1` | Not in Sourcify (chain 97) | — | none | **unknown** (D14) | unknown (blocked) |

- **Core and periphery repositories:** the core repositories return 404 (§0). The periphery repository is GPL-3.0 (§0). The npm `pancake-swap-sdk@2.4.0` (MIT, no `gitHead`) and `@pancakeswap/sdk@5.9.4` (MIT, no `gitHead`) packages are MIT. Neither is the core.
- **D1, core licence: still unknown.** The verified factory has no SPDX header. The official core repositories are 404, and the `pancakeswap` org listing has no v2 core repository.
- **Rejected as evidence (N6):** `@pancakeswap-libs/pancake-swap-core@0.1.0` (npm) declares GPL-3.0-or-later with `gitHead` `1560df066029960e5caacff5082b014d5579d9c9` and `dist.integrity` `sha512-2jYiD1Ec3xAbP4JTa/Ozylx0xI4VwC7diCm5ak4AtGrIRhfRLSanaZSQdVpLigUnIFszma/4nVWtt3cup4Poxw==` (report: recomputed, match). It is a **different code version**. Its pair uses a 0.2% fee formula, and the deployed BSC pair uses 0.25% (verified flat file, lines 437–438). It is not evidence for the deployed core and must not be cited as clearance.
- The dossier's "testnet factory exact_match" is confirmed. Its "testnet router unverified" is now "not in Sourcify (chain 97)".

**Posture summary (PancakeSwap v2):** clear to invoke\* for the mainnet factory and router and the testnet factory. No licence text was found for the core (D1), so this status rests on owner decisions (P6; 6 Dec #4), not on a licence reading. Now: local BSC fork and BSC-testnet rehearsal (P6) under the devnet discipline (M6), and public read-only data on mainnet (6 Dec #4). Before trading or any public use: legal (B9), with L3 for the router (P7 names v2 periphery a GPL venue). The testnet router is unknown (D14) and is not a rehearsal target until it is verified. ABI reference pending L4: the deployed factory and router carry no licence, and 6 Dec #11 needs an exactly verified licence. Core copy blocked (D1, L4). Periphery copy blocked (GPL-3.0, P7).

---

## 5. PancakeSwap Infinity (BNB, chain 56; testnet 97 where noted)

| Contract | Address | Sourcify matchId · verifiedAt (match type) | SPDX per file in verified source (files) | Source-bundle sha256 | Status | Copy |
| --- | --- | --- | --- | --- | --- | --- |
| Vault | `0x238a358808379702088667322f80aC48bAd5e6c4` | 51117509 · 2026-09-16T12:02:57Z (match) | MIT 14 · GPL-2.0-or-later 5 (`src/Vault.sol`, `src/VaultToken.sol`, `src/libraries/SafeCast.sol`, `SettlementGuard.sol`, `VaultReserve.sol`) (19 files) | `244dfe0782f6ed179981a7d441afd89b8e8139e99b51a7bdb982112335dcad0b` | clear to invoke\* (P7, invoke only) | Blocked (GPL) |
| CLPoolManager | `0xa0FfB9c1CE1Fe56963B0321B32E7A0302114058b` | 9788501 · 2026-05-20T16:23:11Z (match) | MIT 19 · GPL-2.0-or-later 28 (47 files) | `fe7368857c71213d02049c9565865f25e0cf5df404c1e9006850eee575e4bf60` | clear to invoke\* (P7, invoke only) | Blocked (GPL) |
| BinPoolManager | `0xC697d2898e0D09264376196696c51D7aBbbAA4a9` | 9788496 · 2025-11-05T18:10:01Z (match) | MIT 19 · GPL-2.0-or-later 28 (47 files) | `e9b26bb82fc8aa1f9e029c87840aff5f30a635de5afa7924587422e6ff2ad679` | clear to invoke\* (P7, invoke only) | Blocked (GPL) |
| CLQuoter | `0xd0737C9762912dD34c3271197E362Aa736Df0926` | 30817236 · 2026-06-04T07:09:25Z (match) | MIT 52 · GPL-2.0-or-later 65 (117 files) | `4ee38e867476d3ce2ff79fca6993e02c86652038412e2543afb32a7cc5fe0eb4` | clear to invoke\* (P7, invoke only) | Blocked (GPL) |
| Universal Router | `0xd9C500DfF816a1Da21A48A732d3498Bf09dc9AEB` | 6430807 · 2025-06-09T22:15:24Z (match) | MIT 50 · GPL-2.0-or-later 57 · GPL-3.0-or-later 9 · AGPL-3.0-only 4 (120 files) | `b2d1348f82008ec1b7289fdc0632ea71e6ea99f41128f43a3ad901c876ba7639` | clear to invoke\* (P7, invoke only). Not GPL-2.0-only (N4). | Blocked (GPL, AGPL) |
| Permit2 (Pancake self-deployed) | `0x31c2F6fcFf4F8759b3Bd5Bf0e1084A055615c768` | 28819983 · 2026-05-13T09:11:40Z (exact_match) | MIT 12 · AGPL-3.0-only 2 (`solmate/src/tokens/ERC20.sol`, `solmate/src/utils/SafeTransferLib.sol`) (14 files) | `8177c744aefc526317525db618f94ad43b6e1a3b1b7955a7b645a04a7dc6f856` | clear to invoke\* (N3, L8) | Blocked (AGPL solmate, N3) |
| CLPoolManager (testnet, chain 97) | `0x36A12c70c9Cf64f24E89ee132BF93Df2DCD199d4` | 31122370 · 2026-06-05T12:41:52Z (match) | GPL-2.0-or-later 28 · MIT 19 (47 files) | `4af7bf43f2e5b91b903cc7c5180a51bbbfddfe3d8c735be63e610954d2fa4ca9` | clear to invoke\* (P7; rehearsal, P6 and M6) | Blocked (GPL) |
| CLQuoter (testnet, chain 97) | `0x5d544D0ad627a72d7Fb53c22D8888663FC5d5B0d` | 31627092 · 2026-06-08T23:01:35Z (match) | GPL-2.0-or-later 65 · MIT 52 (117 files). Same bundle hash as mainnet. | `4ee38e867476d3ce2ff79fca6993e02c86652038412e2543afb32a7cc5fe0eb4` | clear to invoke\* (P7; rehearsal, P6 and M6) | Blocked (GPL) |
| Vault (testnet, chain 97) | `0x2CdB3EC82EE13d341Dc6E73637BE0Eab79cb79dD` | Not in Sourcify (chain 97) | — | none | **unknown** (D14) | unknown (blocked) |
| Universal Router (testnet, chain 97) | `0x87FD5305E6a40F378da124864B2D479c2028BD86` | Not in Sourcify (chain 97) | — | none | **unknown** (D14) | unknown (blocked) |

- **Repository licences:** `pancakeswap/infinity-core` and `infinity-periphery` are GPL-2.0 (§0). `infinity-universal-router` has no LICENSE file. `infinity-hooks-template` and `permit2` are MIT. `infinity-core-bsc-base` and `infinity-periphery-bsc-base` are GPL-2.0 (GitHub API).
- **Config:** `script/config/bsc-mainnet.json` in `infinity-periphery-bsc-base` (raw, 2026-12-09) lists the Pancake Permit2 address as key `permit2`.
- **SDK:** `@pancakeswap/infinity-sdk@2.0.0` is MIT on npm, but has no `repository` field and no `gitHead`. Provenance is **unverified** (N8). Do not use it until a source repository is identified. `@pancakeswap/v3-sdk@3.10.4` is MIT on npm, with no repository field. Not used by the current plan.

**Posture summary (Infinity):** clear to invoke\* for every verified contract, invoke only (P7). Now: local BSC fork and BSC-testnet rehearsal (P6) under the devnet discipline (M6), and public read-only data on mainnet (6 Dec #4). The testnet Vault and Universal Router are unknown (D14), so a testnet rehearsal that needs them waits for D14. Before trading or any public use: legal (B9) on L3 (GPL and AGPL invocation under O7) and L8 (Permit2). ABI reference: factual ABIs with attribution (6 Dec #11, L9); the licences are verified per file. GPL and AGPL files are never copied (P7). The Infinity Universal Router's deployed source is **not** GPL-2.0-only (N4).

---

## 6. Comparison with report §6

The register's posture by venue is §0. This section keeps the report's table as written and lists every cell the register states differently.

### 6.1 Report §6 as written (2026-12-09)

| Venue | Invoke | Reference (ABI / interface) | Copy | Blocker |
| --- | --- | --- | --- | --- |
| Clanker v5 | ✔ (B9/R1 invocation confirm) | ✔ for MIT files | ✘ as a unit (BUSL, UNLICENSED files) | N1 |
| Four.meme | ✔ read-only; trade ✘ until P8 | ✔ MIT lite ABIs and interfaces, attributed | ✘ (closed implementation) | D3, unknown implementation licence |
| Uniswap v4 | ✔ (R1 invocation confirm) | ✔ MIT periphery, v4-sdk MIT | ✘ BUSL and GPL/AGPL files | D15, N5 |
| PancakeSwap v2 | ✔ | ✔ factual ABIs | ✘ core unknown; periphery GPL-3.0 | D1 |
| PancakeSwap Infinity | ✔ | ✔ factual ABIs | ✘ GPL-2.0/3.0 and AGPL files | D4, N4 |

### 6.2 Changes from report §6

Cells not listed here carry over unchanged into §0.

| Venue · column | Report §6 | This register | Why (decision or question) |
| --- | --- | --- | --- |
| All · Invoke | ✔ | A status from the `base-venues.md` key per contract, plus a "Now" column and a "Before trading or any public use" column | Shared bundles read the same on BNB and Base. ✔ did not say how far invocation goes. M8 and P6 (9 Dec, after the report) set what is allowed now, and B9 gates trading or any public use on legal answers. |
| Clanker v5 · Invoke | "B9/R1 invocation confirm" | clear to invoke\*; legal question L1 | R1–R5 are the Solana devnet rehearsal rules (the Meteora invocation answer). The BNB question for calling the BUSL-1.1 bundles is L1, the same as BL2 in `base-venues.md`. |
| Uniswap v4 · Invoke | "R1 invocation confirm" | clear to invoke\*; legal questions L1, L2, L3, L8 | As for Clanker. The router, StateView and Permit2 also carry GPL or AGPL files (N3, N5). |
| Four.meme · Invoke | "✔ read-only; trade ✘ until P8" | clear to read. Trading is blocked until P8 and the C1 gates (D2 disclosure, watcher, authority-watch spec). D1 covers upgrades and K3 covers OpenFour. | C1 (9 Dec ~12:30), K3 and K4 (~14:00), and D1 and D2 (~15:40) came after the report. Both TokenManager2 and TokenManagerHelper3 are EIP-1967 proxies whose implementations are not in Sourcify (§2, re-fetched 2026-12-09 18:18 UTC), so the licence of the running code is unknown (D3, L6). Read-only use stays allowed (P8, M8). |
| Four.meme · Copy | "closed implementation" | "implementations not public and not in Sourcify" | The evidence is that the source is not published and not in Sourcify, plus the integration guide's exclusions. |
| PancakeSwap v2 · Invoke | ✔ | clear to invoke\* with "licence unknown (D1)"; testnet router unknown (D14); legal question L3 for the router | No licence text was found for the core, so the status rests on P6 and 6 Dec #4, not on a licence reading. P7 names v2 periphery a GPL venue. The testnet router is not in Sourcify. |
| PancakeSwap v2 · Reference | ✔ factual ABIs | Pending L4 | The deployed factory and router carry no licence (D1), and 6 Dec #11 needs an exactly verified licence for factual reference. |
| PancakeSwap Infinity · Invoke | ✔ | clear to invoke\* (P7, invoke only); legal questions L3, L8; testnet Vault and router unknown (D14) | P7 makes Infinity invoke only. The two testnet contracts are not in Sourcify. |
| All · Blocker | Finding ids only | Finding ids plus the legal questions (§10) and D14 | So each open item points at the question that closes it. |

---

## 7. Findings and open items (from report §7, with the changes listed in §7.1)

Ratings: F = how often the gap bites during BNB integration or licence gating (1–10). S = impact if unaddressed (1–10). Owner rule (29 Oct): F × S below 5 means file only. Every finding below scores 5 or more and is kept here.

| # | Finding | Evidence (2026-12-09 unless stated) | F | S | F×S | Disposition |
| --- | --- | --- | --- | --- | --- | --- |
| D1 | **Pancake v2 core licence: UNKNOWN.** Verified factory and router have no SPDX. Official core repositories are 404. The npm GPL-3.0-or-later package is a different code version (§4). | Sourcify (§4); GitHub API; npm tarball vs. verified flat file | 8 | 7 | 56 | Invocation rests on P6 and 6 Dec #4, not on a licence (§4). ABI reference and copy pending L4. Core copy blocked. Legal question L4. |
| D13 | **Clanker SDK licence: MIT per npm `package.json` only.** The tarball has no LICENSE. Repo LICENSE is 404. | npm `clanker-sdk@5.1.1` (integrity match); tarball listing; raw 404 | 3 | 4 | 12 | Record both facts. Legal question L5. |
| D14 | **Unverified testnet and TM1 contracts: open.** TM1 `0xEC45…BfbC` not in Sourcify. Pancake testnet router `0xD99D…50D1` not in Sourcify (chain 97). Infinity testnet Vault and Universal Router not in Sourcify (chain 97). BscScan returned HTTP 403 to the report's host. | Sourcify v2 (chains 56 and 97) | 3 | 4 | 12 | Stays **unknown** for this register. Not in Sourcify for the chains and addresses listed. BscScan public pages returned HTTP 403 to the report's host. No Etherscan v2 query was made for this register; B3 (9 Dec ~12:30) allows read-only use within the free plan. A free-plan `getsourcecode` lookup on chain 56, as `base-venues.md` §0 Method used, is a possible next step for TM1. |
| D15 | **Uniswap v4-core BUSL-1.1: copy blocked; grant and change date unknown.** The BUSL covers the deployed PoolManager (28 files) and the core libraries, not only the repo. | Raw `BUSL_LICENSE` (§0); ENS "Registered" for both names; Sourcify PoolManager | 5 | 7 | 35 | Copy blocked. Read-only now (M8). Trading or any public use waits for L1 and L2 (B9). Legal question L2. Broadened from the dossier's D15. |
| D3 | **Four.meme implementation licence: UNKNOWN.** Only the OpenZeppelin proxy layer is verified (MIT), for both TokenManager2 and TokenManagerHelper3. Both implementations are not public and not in Sourcify. The admin and upgrade surface is excluded from the docs. | Sourcify TM2 (8 MIT files) and Helper3 (1 MIT proxy file), `proxyResolution` and implementation lookups (§2); integration guide §8 lines 147–148 | 6 | 7 | 42 | Read-only (P8, M8). Trading only after P8 and the C1 gates (§2). Legal question L6. |
| N1 | **Dossier §1.2 is wrong: Clanker deployed source is NOT all MIT.** Factory: 61 MIT, 3 BUSL, 1 UNLICENSED. Hook, Dividend Deployer, Dividend Implementation, Launch Operations, Launch Validation and Launch Buy Adapter also carry BUSL or UNLICENSED files. | Sourcify v2 `sources` (2026-12-09) | 7 | 7 | 49 | Dossier corrected (§8 below). Copy blocked as a unit. The O7 licence gate must read these headers. |
| N2 | **Uniswap v4 PoolManager and its core libraries are BUSL-1.1, not MIT.** Dossier §3.2 said the interfaces and libraries carry MIT SPDX. Interfaces may be MIT. The libraries and PoolManager are not. | Sourcify PoolManager (28 BUSL files) | 6 | 6 | 36 | Dossier corrected. Folded into D15. |
| N3 | **Deployed Permit2 contracts carry AGPL-3.0-only solmate files, although the repositories are MIT.** Pancake self-deployed: 2 AGPL files. Uniswap canonical: 6. The repositories vendor solmate as a submodule, and solmate's licence is per file. | Sourcify (both Permit2s); raw Permit2 LICENSEs (§0); solmate LICENSE (§0) | 5 | 6 | 30 | Invoke only. No copy of solmate paths from the deployed source or the repositories. Legal question L8. |
| N4 | **Infinity Universal Router deployed source is not GPL-2.0-only.** GPL-3.0-or-later 9 files, AGPL solmate 4 files, GPL-2.0-or-later 57 files. The repository has no LICENSE file. The dossier said GPL-2.0-or-later only (§5.2, D4). | Sourcify UR 6430807; raw 404 for `infinity-universal-router/LICENSE` | 5 | 6 | 30 | Invoke only (P7). Copy blocked. D4 restated. |
| N5 | **Other deployed Uniswap v4 contracts carry GPL, AGPL and UNLICENSED files that the dossier did not list.** Universal Router: GPL-3.0 21, GPL-2.0 15, AGPL 2. StateView: GPL-2.0 2, UNLICENSED 1, BUSL 3. PositionManager: BUSL 13, AGPL 4. V4Quoter: BUSL 2. | Sourcify (§3 table) | 5 | 5 | 25 | Invoke only. Read adapters pinned by address. No copy. |
| N6 | **False-resolution risk for D1.** `@pancakeswap-libs/pancake-swap-core@0.1.0` (GPL-3.0-or-later) looks like clearance but is a different code version (fee 0.2%, deployed 0.25%). | npm tarball; verified flat file lines 437–438 | 4 | 7 | 28 | Do not cite as D1 evidence. The mismatch is stated in §4. |
| N7 | **Provenance error in dossier D12.** The Pancake Permit2 address `0x31c2…768` is not on the developer.pancake.xyz universal-router addresses page the dossier cites (checked 2026-12-09). It is in the official config `infinity-periphery-bsc-base` `script/config/bsc-mainnet.json` (key `permit2`). | Raw config (2026-12-09); developer.pancake.xyz addresses page | 3 | 3 | 9 | Cite the config for the address. The per-venue Permit2 pinning point (D12) stands. |
| N8 | **`@pancakeswap/infinity-sdk@2.0.0` is MIT on npm, with no repository and no gitHead.** Provenance cannot be tied to source. | npm registry | 3 | 3 | 9 | Do not use until a source repository is identified. |

Dossier items D2, D5–D11, D12 (beyond N7) and D16 were not re-examined in the report. They are not restated in this register.

### 7.1 Changes from report §7

The F, S and F×S scores are the report's. The other cells are shortened into plain English, and their meaning is unchanged. N1, N2 and N6 now point to where this register makes the correction (§8, §4) instead of asking for it. The cells below say more than the report, or something different from it:

| Row · column | Report §7 | This register | Why (decision or evidence) |
| --- | --- | --- | --- |
| D1 · Disposition | "Invoke-only (P7); core copy ✘; legal question L4" | Invocation rests on P6 and 6 Dec #4, not on a licence. ABI reference and copy pending L4. Core copy blocked. | No licence text exists for the core (§4). Of PancakeSwap v2, P7 names only the periphery a GPL venue. 6 Dec #11 needs an exactly verified licence for ABI reference (§6.2). |
| D3 · Finding, Evidence, Disposition | TokenManager2 proxy layer only; "Read-only; trade only after P8 probe; legal question L6" | Adds TokenManagerHelper3 (also an EIP-1967 proxy whose implementation is not in Sourcify). Read-only cites M8. Trading also waits for the C1 gates (§2). | Helper3 was re-fetched for this register (2026-12-09, 18:16–18:18 UTC; §2, E-S). C1 (9 Dec ~12:30) and M8 (~17:30) came after the report. |
| D14 · Disposition | Resolve from a free BscScan or Etherscan endpoint "only after Charlie approves the free sign-up"; until then unknown | Stays unknown. No Etherscan v2 query was made. A free-plan `getsourcecode` lookup for TM1 is a possible next step. | B3 (9 Dec ~12:30), after the report, settled the sign-up condition: one free Etherscan v2 key, read-only, within the free plan. |
| D15 · Disposition | "Invoke-only; legal question L2 (grant text and date)" | Copy blocked. Read-only now (M8). Trading or any public use waits for L1 and L2 (B9). | M8 (9 Dec ~17:30) came after the report. L1 is the BUSL-1.1 invocation question (§6.2, §10). |
| N3 · Disposition | No legal question | Adds legal question L8 | L8 is the Permit2 question in report §8 and §10 here. |
| N8 · Disposition | Ends with "file" | "file" dropped | This register opens no GitHub issue (standing rule: do not invent GitHub Issues). The finding stays listed here. |

---

## 8. Corrections to the dossier (`res-bnb-venue-dossiers`)

| Dossier item | Dossier said | Register says | Ref |
| --- | --- | --- | --- |
| §1.2 | Clanker copy of code allowed ✔ (source all MIT) | Copy as a unit blocked. Factory, hook, Launch Operations, Launch Validation, Launch Buy Adapter and Dividend contracts carry BUSL-1.1 or UNLICENSED files. | N1 |
| §3.2 | Uniswap interfaces and libraries carry MIT SPDX | Interfaces may be MIT. PoolManager and its core libraries are BUSL-1.1. | N2, D15 |
| §5.2 / D4 | Infinity Universal Router is GPL-2.0-or-later only | Mixed GPL-3.0-or-later, GPL-2.0-or-later and AGPL-3.0-only files. No repository LICENSE. | N4 |
| D12 | Pancake Permit2 address cited from the universal-router addresses page | Address is in the official config; not on the cited page. | N7 |
| D13 | Clanker SDK licence stated as MIT | MIT in package.json only. No LICENSE in the tarball or repository. | D13 |
| §3.2 | v4-sdk licence unverified | Verified MIT (tarball and raw repository). | §3 |

---

## 9. Unverified and unknown (what stays open)

- BscScan verified-source pages for TM2, TM1 and the Pancake testnet router (HTTP 403 to the report's host). Chain 97 Infinity Vault and Universal Router are also not in Sourcify.
- ENS text-record values for `v4-core-license-grants.uniswap.eth` and `v4-core-license-date.uniswap.eth`. The change date is unknown.
- Four.meme implementation licence (not public and not in Sourcify; for TokenManager2 and TokenManagerHelper3 only the proxy shells are verified). Four.meme SDK licence (no lookup made).
- Whether invocation is fine under each licence: the star in every "clear to invoke\*" (B9; L1, L3).
- Pancake v2 core licence (D1). No source repository was found.
- Uniswap V4FeeAdapter verification (not in Sourcify).
- `@pancakeswap/infinity-sdk` provenance (no repository, no gitHead).
- Clanker SDK: no LICENSE file in the tarball or the repository. The MIT claim rests on the npm `license` field.
- Known incidents for every venue: not searched. The report had no web-search tool and ran unattended.
- Licence-file hashes in §0 are of the files as fetched on 2026-12-09. The Sourcify bundle hashes and the npm integrity values are carried from the report. Only two bundle hashes were recomputed here (header); both match.
- No bytecode-level or on-chain check was made in this register. Sourcify's own match is the evidence used.

## 10. Open legal questions (pointers only)

These go to the existing legal team under B9. Charlie sends them. Nothing here is answered. The full pack is a separate item.

- **L1.** Does calling the deployed BUSL-1.1 contracts on mainnet before the change date put any duty on Bark? This covers the Uniswap v4 PoolManager, PositionManager, V4Quoter, StateView and Universal Router, and the Clanker v5 bundles that embed v4-core files. It is the same question as BL2 in `base-venues.md`. For the record: would a Bark-deployed copy of the Uniswap v4 contracts on BSC testnet or a local fork be BUSL-1.1 "non-production use"? (M8 rules out Bark-deployed venue copies for now.)
- **L2.** What do the ENS Additional Use Grant and the change date actually say? Is the change date earlier than 2027-06-15? The fetched file also makes the change effective on the fourth anniversary of the first public distribution of each version, whichever comes first (lines 29 and 33). Which versions does that cover, and what is the earliest resulting change date?
- **L3.** Is invocation of deployed GPL-2.0, GPL-3.0 and AGPL-3.0 contracts (ABI use, no code copied) acceptable under the licence gate (O7)? This includes the PancakeSwap v2 router, since P7 names v2 periphery a GPL venue.
- **L4.** Which licence applies to the deployed PancakeSwap v2 factory and pair? Is written clearance needed before any copy or ABI reference?
- **L5.** Is the MIT `license` field in the `clanker-sdk` package.json enough, with no LICENSE file in the tarball or repository? Should the publisher be asked for one?
- **L6.** Four.meme: is attribution-only use of the MIT lite ABIs and interfaces correct? Does the MIT docs licence say anything about the deployed implementation, which is not public, and do Four.meme's terms restrict automated trading or the off-chain token API?
- **L7.** The Clanker v5 source embeds BUSL-1.1 Uniswap v4-core library files and one UNLICENSED test file. Can any of it be copied, or is reference through ABIs and the deployed contract the only route?
- **L8.** For the deployed Permit2 contracts, do invocations carry any obligation arising from the AGPL solmate files?
- **L9.** What exact attribution text is required for the MIT artefacts referenced (Clanker SDK, Uniswap v4-sdk, Four.meme docs, Uniswap v4-periphery)?

## 11. Not in this register

- No code is copied. Only addresses, hashes, licence identifiers and file counts appear here.
- No RPC call, no key, no sign-up, no spend, no devnet or mainnet transaction. The only reads made for this register were public, unauthenticated Sourcify and raw GitHub requests.
- No licence gate rule. The `spec-bnb-licence-gate-rules` item belongs in bark-recon, under the 8 Dec 11:27 rule.
- No fee code, amount, rate or split changes.

---

## 12. Evidence index (accessed 2026-12-09 UTC)

All reads were public and unauthenticated, made on 2026-12-09 (UTC), with no keys, sign-ups or spend. The full evidence record is the report `res-bnb-licence-artefacts` (2026-12-09). It is kept outside this repository and is cited by section. Its scratch files are no longer available. The values in this register are the ones the report recorded. Each can be re-derived from the endpoints below, using the bundle-hash method in the header. npm integrity values and Sourcify bundle hashes are carried from the report; two bundle hashes were recomputed here (header, §9).

| ID | Source | Endpoint pattern | Used for |
| --- | --- | --- | --- |
| E-S | Sourcify v2 | `https://sourcify.dev/server/v2/contract/{56}/{address}` and `…/{97}/{address}`, with `?fields=sources` (per-file SPDX) and `?fields=metadata` (compiler and licence field). Re-fetched for this register on 2026-12-09, 18:16–18:18 UTC: `?fields=sources` for the Clanker Announcement Registry, Launch Buy Adapter and Four.meme Helper3; `?fields=proxyResolution,compilation` for Four.meme TokenManager2 and Helper3; and the two implementation addresses (HTTP 404) | Match ids, verification dates, match types, file counts, SPDX counts, bundle hashes (§1–§5); Four.meme proxy resolution (§2) |
| E-N | npm registry | `https://registry.npmjs.org/<package>/latest` for `clanker-sdk`, `@uniswap%2fv4-sdk`, `@pancakeswap%2fsdk`, `@pancakeswap%2finfinity-sdk`, `pancake-swap-sdk`, `@pancakeswap%2fv3-sdk`, `@pancakeswap-libs%2fpancake-swap-core`. Tarballs were read and hashed, never executed | Licence fields, `gitHead`, integrity values (§1.1, §3, §4, §5, §7 N6 and N8) |
| E-G | GitHub REST | `https://api.github.com/repos/pancakeswap/{pancake-smart-contracts,pancake-contracts,pancake-swap-core,pancake-swap-periphery,permit2,infinity-core,infinity-periphery,infinity-universal-router,infinity-core-bsc-base,infinity-periphery-bsc-base}`; `https://api.github.com/orgs/pancakeswap/repos?per_page=100`; `https://api.github.com/repos/pancakeswap/permit2/git/trees/main?recursive=1` | Repository existence, `spdx_id`, `license` (§0, §4, §5) |
| E-L | Raw licence files | The raw GitHub URLs in the §0 table, fetched with `curl -sL` and hashed | Licence text and sha256 (§0). The Uniswap v4-core BUSL file was re-fetched for this register and matched its hash |
| E-R | Raw Four.meme docs | `https://raw.githubusercontent.com/four-meme-community/fourmeme-docs/main/docs/integration-guide.md` (§8, lines 147–148) | §2 exclusions |
| E-C | Raw PancakeSwap config | `https://raw.githubusercontent.com/pancakeswap/infinity-periphery-bsc-base/main/script/config/bsc-mainnet.json` (and the matching `infinity-core-bsc-base` file) | Pancake Permit2 address under key `permit2` (§5, N7) |
| E-D | Official docs pages | `https://docs.clanker.world/references/deployed-contracts.md`; `https://developers.uniswap.org/docs/protocols/v4/deployments`; `https://developer.pancake.xyz/contracts/v2/addresses`; `https://developer.pancake.xyz/contracts/universal-router/addresses`; `https://developer.pancake.xyz/contracts/infinity/guides/perform-a-swap` | Address cross-checks (§1, §4, §5, N7) |
| E-E | ENS app pages | `https://app.ens.domains/v4-core-license-grants.uniswap.eth`; `https://app.ens.domains/v4-core-license-date.uniswap.eth` | Registration status only. Text-record values were not readable (§3, §10 L2) |
| E-B | BscScan (blocked) | `https://bscscan.com/address/{0x5c952063c7fc8610FFDB798152D69F0B9550762b, 0xEC4549caDcE5DA21Df6E6422d448034B5233bFbC, 0xD99D1c33F9fC3444f8101754aBC46c52416550D1}#code`. HTTP 403 to the report's host | Not used. The three contracts stay unknown (§2, §4, §9) |

Section sources: §0 E-L and E-G. §1 E-S and E-D. §1.1 E-N. §2 E-S, E-R and E-B. §3 E-S, E-N, E-L and E-E. §4 E-S, E-N, E-G, E-D and E-B. §5 E-S, E-N, E-G, E-C and E-D. §7 as cited in each row.
