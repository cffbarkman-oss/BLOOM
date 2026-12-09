# Licence evidence for the retained excerpts (O7, B9)

| | |
| --- | --- |
| Queue item | `licence-evidence-record` (docs only) |
| Re-check date | 9 Dec 2026, run 12:41–12:44 UTC (13:41–13:44 Europe/Stockholm). Scope revision (this commit): 9 Dec 2026, about 12:50–12:55 UTC. |
| Source report | `res-licence-evidence-gaps` (9 Dec 2026, 01:10–01:45 UTC), section 1. Its table is re-checked here and extended to the other retained sources (§1). |
| Owner basis | 9 Dec 2026 O7 (licence gate and "retained, not shipped" register: unknowns fail). 8 Dec evening B9 (legal answers gate public release, not the import). 6 Dec #6, #10, #11. |
| Retained bytes | Not changed by this item (only this file is in the commit). The 67 files in §1 were checked against their stored hashes. 60 of them were also compared with upstream. Gaps: §6 item 18. |
| Review kind | Mechanical re-check plus same-model (Claude) review. **Not an audit and not legal advice.** Nothing here clears a licence for real funds, for public release, or for the import. |

## 0. Status key

Unknown, unavailable and checked are different states. Missing evidence is never read as safety.

| Status | Meaning |
| --- | --- |
| **Matches upstream** | The retained bytes equal the upstream file at the pinned commit (sha256 and git blob sha1). |
| **Unknown** | No licence grant found upstream. Not "safe". Legal decides (B9). |
| **Declared** | A licence is named only in a manifest or package file, with no licence text upstream. |
| **Restricted** | Upstream terms limit reuse. Whether the terms reach the copy is for legal. |
| **Conflicting** | Two upstream statements disagree. |
| **Reconstruction** | Not official source. Rebuilt from observed binaries. |
| **Unavailable** | Upstream returns 404 today, so the bytes cannot be compared with upstream. |
| **Licence text upstream** | A licence text is at the pinned commit, named in the row. Whether it reaches the retained copy is for legal (§6). |

## 1. Evidence table (one row per retained group)

Paths start at `phase-a/launchpad/research/` unless they are shown in full. Read date for every URL: 2026-12-09.

| # | Retained path | Files | Upstream (pin) | Licence found upstream (9 Dec) | Bytes vs upstream (9 Dec) | Status (9 Dec) | Change since the 9 Dec 01:10 report |
| --- | --- | --- | --- | --- | --- | --- | --- |
| A | `sources/raydium-io__raydium-idl/` | 3 | `raydium-io/raydium-idl` @ `e7e0c96f` (HEAD = pin; last commit 2026-05-18) | None. API `license: null`. `LICENSE` is 404 at the pin and at `master`. | 3/3 match | **Unknown** (no grant found) | None |
| A′ | Copy of row A file 11 (`raydium_cpmm/raydium_cp_swap.json.txt`), published at `raydium-io/raydium-docs-v1` | 1 of A | docs-v1 HEAD `2d040c47` (`main`), `public/idl/cpmm/2026-05-07/raydium_cp_swap.json` (fetched 9 Dec 2026) | Published at docs-v1 `2d040c47`. Whether any docs-v1 licence covers this JSON is unverified (§6 item 7). See row E. | Identical to the retained file: sha256 `1202f6dc…`, git blob `923d272a`. | **Unknown** (no licence for this file is established). | None. Re-checked 9 Dec 2026. |
| A″ | Not a retained file. Launchlab IDL at docs-v1, compared with row A file 10 (`raydium_launchpad/raydium_launchpad.json.txt`) | — | docs-v1 HEAD `2d040c47` (`main`), `public/idl/launchlab/2026-09-09/raydium_launchpad.json` (fetched 9 Dec 2026) | No `license` key in the JSON (grep). Same unverified docs-v1 question as row A′ (§6 item 7). | **Does not match** retained row A file 10. Upstream copy: 154,817 B, sha256 `94f2405a89d1…`, git blob `c43cc64f`. Retained: 147,065 B, blob `70186e3f`. | **Unknown** (no licence established for this file). | New in this revision. Not in the 9 Dec 01:10 report. |
| A‴ | Not a retained file. Launchlab IDL at docs-v1, compared with row A file 10 | — | docs-v1 HEAD `2d040c47` (`main`), `public/idl/launchlab/2026-12-07/raydium_launchpad.json` (fetched 9 Dec 2026) | No `license` key in the JSON (grep). Same unverified docs-v1 question as row A′ (§6 item 7). | **Does not match** retained row A file 10. Upstream copy: 157,749 B, sha256 `ea68c063a88a…`, git blob `05bf5d1a`. | **Unknown** (no licence established for this file). | New in this revision. Not in the 9 Dec 01:10 report. |
| B | `sources/raydium-io__raydium-sdk-V2-demo/` | 8 | `raydium-io/raydium-sdk-V2-demo` @ `003d9045` (HEAD `e033dd14`, 2026-11-25) | `package.json` says `"license": "GPL-3.0"` (line 5) at the pin and at `master`. `LICENSE` is 404 at the pin and at `master`. API `license: null`. | 8/8 match | **Declared** GPL-3.0; no licence text upstream | `master` `package.json` differs from the pin only in the `raydium-sdk-v2` dependency version (`0.2.70-alpha` to `0.2.87-alpha`). The licence line is unchanged. The retained bytes are unchanged. The GPL-3.0 text is not kept in this folder; the SDK folder holds it as `LICENSE.txt` (row K). |
| C | `sources/pump-fun__pump-public-docs/` | 3 | `pump-fun/pump-public-docs` @ `639b87fb` (HEAD `e244b35b`, 2026-11-27) | None. API `license: null`. `LICENSE` is 404 at the pin and at `main`. | 3/3 match | **Unknown** | None |
| D | `docs/bark/workstreams/2026-10-26-ps10/reuse/pump-507ac062/source/` (repo path, not under `phase-a/`) | 7 | `lalalune/pumpfun-source` @ `507ac062` | Kept `LICENSE.txt`: MIT, "Copyright (c) 2026 Shaw". Upstream: API 404, GitHub page 404, raw `LICENSE` 404 at the pin. Wayback snapshot 2026-11-01 (HTTP 200) shows "MIT License" and "Reverse engineering the pump.fun smart contracts". | All 7 kept files match `EVIDENCE.json` (sha256 and git blob, recomputed). Upstream **unavailable**, so not compared. | **Reconstruction** (kept `README` says: "reconstructed", "None of the four core programs is byte-identical to its deployed binary"). Upstream **unavailable** (404). | None. The repo is still 404. |
| E | `public-docs/` (14 Raydium files) | 14 | `raydium-io/raydium-docs-v1` @ `36823847` (pin). HEAD is `2d040c47` (`main`, 2026-12-04). | `LICENSE`: MIT, "Copyright (c) 2023 Mintlify" (sha256 `25b2b8ff…`, 1,064 bytes; same at the pin and at HEAD). `resources/license.mdx`: "made available under **Creative Commons Attribution 4.0**", with attribution to "Raydium documentation" (sha256 `d84e12ef…`, 7,882 bytes; same at the pin and at HEAD). Live `docs.raydium.io/resources/license` returns 200 with the same CC-BY-4.0 text. | 14/14 match | **Conflicting**: MIT in `LICENSE`, CC-BY-4.0 on the licence page. Whether CC-BY-4.0 attribution applies is unverified (§6 item 6). Checked 9 Dec 2026: the draft root notice `docs/bark/recon-import/NOTICE-DRAFT.md` (file as of commit `ca12382f`) has no CC-BY-4.0 text (a case-insensitive search for "creative", "CC-BY" and "attribution" finds none). Its only docs-v1 entry is `Copyright (c) 2023 Mintlify`, MIT, at line 57. | None for the licence files. HEAD has moved past the pin, but the retained files are unchanged. |
| F | `public-docs/raydium-upgrade-notice.txt` | 1 | `raydium-io/raydium-docs` @ `09d705ff` (HEAD = pin) | None. API `license: null`. `LICENSE` is 404 at the pin. | match | **Unknown** | None |
| G | `public-docs/meteora-config-source.txt` | 1 | `MeteoraAg/docs` @ `c4cf8143` | No licence file: `LICENSE` is 404 at the pin and at `main`. `resources/legal/terms-of-service.mdx` (62,673 bytes, sha256 `cd760245…`, identical at the pin and at HEAD): line 10 defines "Site" to include meteora.ag "and each of their subdomains". Line 84 says there is no right to "reproduce, distribute … any elements of the Materials without our prior written consent". The report calls this clause §5.1(b); that heading was not re-checked. | match | **Restricted** by Meteora ToS. Whether the ToS reaches a GitHub copy is for legal. | `MeteoraAg/docs` `main` moved to `6610a64d` (committed 2026-12-09 05:56 UTC). The pinned file is unchanged, and the ToS file is identical at HEAD. |
| H | `public-docs/solana-authority-source.txt`, `public-docs/solana-transactions-index-source.txt` | 2 | `solana-foundation/solana-com` @ `82302aeb` | `LICENSE` at the pin: GNU GPL v3, 674 lines (34,888 bytes, sha256 `f817886e…`). API `spdx_id: GPL-3.0`. The same `LICENSE` is at HEAD. | 2/2 match | **GPL-3.0** (copyleft). The GPL text is not kept beside the files. | `main` moved to `80677a92` (committed 2026-12-09 11:53 UTC). The pinned files are unchanged, and `LICENSE` at HEAD is identical. The Solana docs files at HEAD were not checked. |
| I | `sources/MeteoraAg__dynamic-bonding-curve/` | 5 | `MeteoraAg/dynamic-bonding-curve` @ `91e696ee` (HEAD `4d8f638b`, committed 2026-12-04; `license.md` identical at HEAD) | `license.md` (4,701 B, sha256 `7c18b1ee…`): "# Meteora / # Non-commercial Licence". Its text says "Any noncommercial purpose is a permitted purpose." The copy is held for legal (6 Dec #6). | 5/5 match (§2 rows 33–37) | **Restricted**: Non-commercial Licence text upstream. Whether it reaches the copy is for legal (§6 item 15). | Not in the 9 Dec 01:10 report. First checked 9 Dec 2026. |
| J | `sources/raydium-io__raydium-cp-swap/` | 12 | `raydium-io/raydium-cp-swap` @ `f4b9b263` (HEAD `3d691227`, committed 2026-11-01; `LICENSE` identical at HEAD) | `LICENSE` (11,357 B, sha256 `c71d239d…`): Apache License, Version 2.0, full text. The retained `Cargo.toml` has no licence field. | 12/12 match (§2 rows 38–49) | **Licence text upstream: Apache-2.0**. Notice duties not checked (§6 item 17). | Not in the 9 Dec 01:10 report. First checked 9 Dec 2026. |
| K | `sources/raydium-io__raydium-sdk-V2/` | 11 | `raydium-io/raydium-sdk-V2` @ `e2e8bcd8` (HEAD `e7e5cabe`, committed 2026-12-03; `LICENSE` identical at HEAD) | `LICENSE.txt` (35,149 B, sha256 `3972dc97…`): GNU GPL v3, full text. `package.json` (line 5): `"license": "GPL-3.0"`. | 11/11 match (§2 rows 50–60) | **Licence text upstream: GPL-3.0** (copyleft). Whether it binds the retained copy is for legal (§6 item 16). | Not in the 9 Dec 01:10 report. First checked 9 Dec 2026. |

Total: 67 files. 60 were compared with upstream: groups A–C (3 + 8 + 3 = 14), E–H (14 + 1 + 1 + 2 = 18) and I–K (5 + 12 + 11 = 28). The 7 files in D were compared only with `EVIDENCE.json`. Rows A″ and A‴ compare two docs-v1 launchlab IDL versions with a retained file. They are not retained files and are not counted in the total.

## 2. Per-file evidence

Each row is one retained file. Paths are relative to `phase-a/launchpad/research/`. "Upstream" is the repository, the pinned commit and the path in it. HTTP, bytes, sha256 and git blob are from the 9 Dec 2026 fetch. **Match** means the upstream sha256 equals the retained file and the stored hash, and the git blob sha1 equals the stored blob. All 60 rows match. Rows 1–32 are the first pass; rows 33–60 (groups I–K) were added in this revision from the same `SOURCE-MANIFEST.json` entries and re-fetched on 9 Dec 2026.

| # | Retained file | Upstream at pin | HTTP | Bytes | sha256 (12) | git blob (8) | Match |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | `sources/raydium-io__raydium-sdk-V2-demo/README.md.txt` | `raydium-io/raydium-sdk-V2-demo@003d9045:README.md` | 200 | 3,548 | `15b8fd894327` | `566cda8f` | yes |
| 2 | `sources/raydium-io__raydium-sdk-V2-demo/package.json.txt` | `raydium-io/raydium-sdk-V2-demo@003d9045:package.json` | 200 | 861 | `23f933cd4eae` | `e6f18429` | yes |
| 3 | `sources/raydium-io__raydium-sdk-V2-demo/src/launchpad/createMint.ts.txt` | `raydium-io/raydium-sdk-V2-demo@003d9045:src/launchpad/createMint.ts` | 200 | 3,395 | `632b9eb44ef0` | `6afa2461` | yes |
| 4 | `sources/raydium-io__raydium-sdk-V2-demo/src/launchpad/createPlatform.ts.txt` | `raydium-io/raydium-sdk-V2-demo@003d9045:src/launchpad/createPlatform.ts` | 200 | 2,429 | `16d4214e7025` | `d5232c0d` | yes |
| 5 | `sources/raydium-io__raydium-sdk-V2-demo/src/launchpad/updatePlatform.ts.txt` | `raydium-io/raydium-sdk-V2-demo@003d9045:src/launchpad/updatePlatform.ts` | 200 | 1,954 | `3b25b9fecd02` | `ca2df849` | yes |
| 6 | `sources/raydium-io__raydium-sdk-V2-demo/src/cpmm/createCpmmPool.ts.txt` | `raydium-io/raydium-sdk-V2-demo@003d9045:src/cpmm/createCpmmPool.ts` | 200 | 2,809 | `7f1d72e51bb3` | `20f649d7` | yes |
| 7 | `sources/raydium-io__raydium-sdk-V2-demo/src/cpmm/lockLiquidity.ts.txt` | `raydium-io/raydium-sdk-V2-demo@003d9045:src/cpmm/lockLiquidity.ts` | 200 | 1,845 | `27ec30803cfb` | `c273eb52` | yes |
| 8 | `sources/raydium-io__raydium-sdk-V2-demo/src/cpmm/harvestLockLiquidity.ts.txt` | `raydium-io/raydium-sdk-V2-demo@003d9045:src/cpmm/harvestLockLiquidity.ts` | 200 | 1,996 | `04c74d03763a` | `08620cfa` | yes |
| 9 | `sources/raydium-io__raydium-idl/README.md.txt` | `raydium-io/raydium-idl@e7e0c96f:README.md` | 200 | 13 | `03db12dbcd53` | `7a7d3a3a` | yes |
| 10 | `sources/raydium-io__raydium-idl/raydium_launchpad/raydium_launchpad.json.txt` | `raydium-io/raydium-idl@e7e0c96f:raydium_launchpad/raydium_launchpad.json` | 200 | 147,065 | `963189409945` | `70186e3f` | yes |
| 11 | `sources/raydium-io__raydium-idl/raydium_cpmm/raydium_cp_swap.json.txt` | `raydium-io/raydium-idl@e7e0c96f:raydium_cpmm/raydium_cp_swap.json` | 200 | 70,908 | `1202f6dc8e1c` | `923d272a` | yes |
| 12 | `sources/pump-fun__pump-public-docs/README.md.txt` | `pump-fun/pump-public-docs@639b87fb:README.md` | 200 | 12,216 | `04ea2475df06` | `9f64c440` | yes |
| 13 | `sources/pump-fun__pump-public-docs/docs/instructions/COIN_CREATION.md.txt` | `pump-fun/pump-public-docs@639b87fb:docs/instructions/COIN_CREATION.md` | 200 | 13,585 | `14b280f4374c` | `ed6e3ae7` | yes |
| 14 | `sources/pump-fun__pump-public-docs/docs/PUMP_PROGRAM_README.md.txt` | `pump-fun/pump-public-docs@639b87fb:docs/PUMP_PROGRAM_README.md` | 200 | 9,668 | `ce6c84112e9e` | `cdd6e674` | yes |
| 15 | `public-docs/raydium-en-global.txt` | `raydium-io/raydium-docs-v1@36823847:products/launchlab/global-config.mdx` | 200 | 14,135 | `87140be11a7e` | `4766c8bd` | yes |
| 16 | `public-docs/raydium-en-platform.txt` | `raydium-io/raydium-docs-v1@36823847:products/launchlab/platform-config.mdx` | 200 | 21,828 | `6a304914d855` | `723df4cf` | yes |
| 17 | `public-docs/raydium-en-addresses.txt` | `raydium-io/raydium-docs-v1@36823847:reference/program-addresses.mdx` | 200 | 21,150 | `1e9209a1af04` | `23e2cff9` | yes |
| 18 | `public-docs/meteora-config-source.txt` | `MeteoraAg/docs@c4cf8143:core-products/dbc/launch-configurations.mdx` | 200 | 6,492 | `cc4fa5120351` | `3d5ea485` | yes |
| 19 | `public-docs/solana-authority-source.txt` | `solana-foundation/solana-com@82302aeb:apps/docs/content/docs/en/tokens/basics/set-authority.mdx` | 200 | 23,862 | `4d2f0eaf9691` | `31c27485` | yes |
| 20 | `public-docs/raydium-cpmm-overview-source.txt` | `raydium-io/raydium-docs-v1@36823847:products/cpmm/overview.mdx` | 200 | 8,000 | `d1b49081b839` | `5df11e29` | yes |
| 21 | `public-docs/raydium-launchlab-overview-source.txt` | `raydium-io/raydium-docs-v1@36823847:products/launchlab/overview.mdx` | 200 | 10,482 | `7a1392cdf10c` | `eed9d4f4` | yes |
| 22 | `public-docs/raydium-cpmm-ui-flow.txt` | `raydium-io/raydium-docs-v1@36823847:user-flows/create-cpmm-pool.mdx` | 200 | 3,970 | `09d787a1d2e5` | `5e6c8313` | yes |
| 23 | `public-docs/raydium-upgrade-notice.txt` | `raydium-io/raydium-docs@09d705ff:public/launchpad_creator_fee_upgrade/raydium_launchpad_creator_fee_upgrade.md` | 200 | 8,705 | `d3e0fde757ae` | `e00d9a69` | yes |
| 24 | `public-docs/solana-transactions-index-source.txt` | `solana-foundation/solana-com@82302aeb:apps/docs/content/docs/en/core/transactions/index.mdx` | 200 | 4,727 | `cf6bdb35070c` | `9685097f` | yes |
| 25 | `public-docs/raydium-instructions.txt` | `raydium-io/raydium-docs-v1@36823847:products/launchlab/instructions.mdx` | 200 | 42,248 | `d73ccd21ebff` | `896f30ec` | yes |
| 26 | `public-docs/raydium-lp-fee-distribution.txt` | `raydium-io/raydium-docs-v1@36823847:products/launchlab/tips-and-gotchas/lp-fee-distribution.mdx` | 200 | 3,083 | `1692f533a156` | `5c9d5923` | yes |
| 27 | `public-docs/raydium-burn-and-earn.txt` | `raydium-io/raydium-docs-v1@36823847:user-flows/burn-and-earn.mdx` | 200 | 5,848 | `412edcbaf9cd` | `49922f81` | yes |
| 28 | `public-docs/raydium-launch-token-launchlab.txt` | `raydium-io/raydium-docs-v1@36823847:user-flows/launch-token-launchlab.mdx` | 200 | 14,185 | `bf4fca672d3c` | `344885dc` | yes |
| 29 | `public-docs/raydium-fees.txt` | `raydium-io/raydium-docs-v1@36823847:products/cpmm/fees.mdx` | 200 | 23,305 | `a25c17263c2e` | `655375fa` | yes |
| 30 | `public-docs/raydium-creator-fees.txt` | `raydium-io/raydium-docs-v1@36823847:products/launchlab/creator-fees.mdx` | 200 | 4,165 | `3e9c7e4eeafb` | `e238180c` | yes |
| 31 | `public-docs/raydium-bonding-curve.txt` | `raydium-io/raydium-docs-v1@36823847:products/launchlab/bonding-curve.mdx` | 200 | 9,402 | `a9f39d43fbbf` | `4a88d17f` | yes |
| 32 | `public-docs/raydium-2026-09-09-launchlab-anchor-1-and-excess-lamports.txt` | `raydium-io/raydium-docs-v1@36823847:reference/changelog/2026-09-09-launchlab-anchor-1-and-excess-lamports.mdx` | 200 | 13,554 | `8fe602aa9898` | `426a54b4` | yes |
| 33 | `sources/MeteoraAg__dynamic-bonding-curve/license.md.txt` | `MeteoraAg/dynamic-bonding-curve@91e696ee:license.md` | 200 | 4,701 | `7c18b1ee4004` | `f5a6ebe0` | yes |
| 34 | `sources/MeteoraAg__dynamic-bonding-curve/README.md.txt` | `MeteoraAg/dynamic-bonding-curve@91e696ee:README.md` | 200 | 8,406 | `ebe964305d95` | `424eec58` | yes |
| 35 | `sources/MeteoraAg__dynamic-bonding-curve/programs/dynamic-bonding-curve/src/state/config.rs.txt` | `MeteoraAg/dynamic-bonding-curve@91e696ee:programs/dynamic-bonding-curve/src/state/config.rs` | 200 | 53,836 | `925627bcdbee` | `d052cc36` | yes |
| 36 | `sources/MeteoraAg__dynamic-bonding-curve/programs/dynamic-bonding-curve/src/instructions/migration/dynamic_amm_v2/migrate_damm_v2_initialize_pool.rs.txt` | `MeteoraAg/dynamic-bonding-curve@91e696ee:programs/dynamic-bonding-curve/src/instructions/migration/dynamic_amm_v2/migrate_damm_v2_initialize_pool.rs` | 200 | 47,374 | `93fcf2459779` | `ad2d48c6` | yes |
| 37 | `sources/MeteoraAg__dynamic-bonding-curve/programs/dynamic-bonding-curve/src/migration_handler/concentrated_liquidity.rs.txt` | `MeteoraAg/dynamic-bonding-curve@91e696ee:programs/dynamic-bonding-curve/src/migration_handler/concentrated_liquidity.rs` | 200 | 6,791 | `de02dccfaf6c` | `ff565c8f` | yes |
| 38 | `sources/raydium-io__raydium-cp-swap/LICENSE.txt` | `raydium-io/raydium-cp-swap@f4b9b263:LICENSE` | 200 | 11,357 | `c71d239df917` | `261eeb9e` | yes |
| 39 | `sources/raydium-io__raydium-cp-swap/README.md.txt` | `raydium-io/raydium-cp-swap@f4b9b263:README.md` | 200 | 1,432 | `4268b5075d39` | `b7477f44` | yes |
| 40 | `sources/raydium-io__raydium-cp-swap/programs/cp-swap/Cargo.toml.txt` | `raydium-io/raydium-cp-swap@f4b9b263:programs/cp-swap/Cargo.toml` | 200 | 1,317 | `0781abe35c72` | `578cc804` | yes |
| 41 | `sources/raydium-io__raydium-cp-swap/programs/cp-swap/src/lib.rs.txt` | `raydium-io/raydium-cp-swap@f4b9b263:programs/cp-swap/src/lib.rs` | 200 | 14,248 | `d4151c3959d5` | `4e70f936` | yes |
| 42 | `sources/raydium-io__raydium-cp-swap/programs/cp-swap/src/states/config.rs.txt` | `raydium-io/raydium-cp-swap@f4b9b263:programs/cp-swap/src/states/config.rs` | 200 | 1,668 | `02384ef4d41b` | `eaa966e7` | yes |
| 43 | `sources/raydium-io__raydium-cp-swap/programs/cp-swap/src/states/pool.rs.txt` | `raydium-io/raydium-cp-swap@f4b9b263:programs/cp-swap/src/states/pool.rs` | 200 | 18,660 | `e2a836869400` | `bc80829f` | yes |
| 44 | `sources/raydium-io__raydium-cp-swap/programs/cp-swap/src/instructions/initialize.rs.txt` | `raydium-io/raydium-cp-swap@f4b9b263:programs/cp-swap/src/instructions/initialize.rs` | 200 | 12,913 | `d198b84c0033` | `36f4301e` | yes |
| 45 | `sources/raydium-io__raydium-cp-swap/programs/cp-swap/src/instructions/initialize_with_permission.rs.txt` | `raydium-io/raydium-cp-swap@f4b9b263:programs/cp-swap/src/instructions/initialize_with_permission.rs` | 200 | 11,922 | `c70e2df73106` | `012f6f24` | yes |
| 46 | `sources/raydium-io__raydium-cp-swap/programs/cp-swap/src/instructions/withdraw.rs.txt` | `raydium-io/raydium-cp-swap@f4b9b263:programs/cp-swap/src/instructions/withdraw.rs` | 200 | 7,243 | `1a8e40f32bb6` | `e967636b` | yes |
| 47 | `sources/raydium-io__raydium-cp-swap/programs/cp-swap/src/instructions/collect_creator_fee.rs.txt` | `raydium-io/raydium-cp-swap@f4b9b263:programs/cp-swap/src/instructions/collect_creator_fee.rs` | 200 | 4,813 | `c31b0e9b49bf` | `0c485a11` | yes |
| 48 | `sources/raydium-io__raydium-cp-swap/programs/cp-swap/src/instructions/admin/update_config.rs.txt` | `raydium-io/raydium-cp-swap@f4b9b263:programs/cp-swap/src/instructions/admin/update_config.rs` | 200 | 3,636 | `473371117605` | `ec19293c` | yes |
| 49 | `sources/raydium-io__raydium-cp-swap/programs/cp-swap/src/utils/token.rs.txt` | `raydium-io/raydium-cp-swap@f4b9b263:programs/cp-swap/src/utils/token.rs` | 200 | 14,436 | `c9137c9aa182` | `1cbac969` | yes |
| 50 | `sources/raydium-io__raydium-sdk-V2/LICENSE.txt` | `raydium-io/raydium-sdk-V2@e2e8bcd8:LICENSE` | 200 | 35,149 | `3972dc9744f6` | `f288702d` | yes |
| 51 | `sources/raydium-io__raydium-sdk-V2/package.json.txt` | `raydium-io/raydium-sdk-V2@e2e8bcd8:package.json` | 200 | 2,351 | `6ebe4e205889` | `b716f6b6` | yes |
| 52 | `sources/raydium-io__raydium-sdk-V2/src/common/programId.ts.txt` | `raydium-io/raydium-sdk-V2@e2e8bcd8:src/common/programId.ts` | 200 | 5,316 | `ded5ae021aa5` | `f034a53d` | yes |
| 53 | `sources/raydium-io__raydium-sdk-V2/src/raydium/launchpad/instrument.ts.txt` | `raydium-io/raydium-sdk-V2@e2e8bcd8:src/raydium/launchpad/instrument.ts` | 200 | 43,024 | `177d418defd3` | `25fd2e28` | yes |
| 54 | `sources/raydium-io__raydium-sdk-V2/src/raydium/launchpad/layout.ts.txt` | `raydium-io/raydium-sdk-V2@e2e8bcd8:src/raydium/launchpad/layout.ts` | 200 | 3,282 | `34b18f1cdb82` | `7842b18f` | yes |
| 55 | `sources/raydium-io__raydium-sdk-V2/src/raydium/launchpad/launchpad.ts.txt` | `raydium-io/raydium-sdk-V2@e2e8bcd8:src/raydium/launchpad/launchpad.ts` | 200 | 75,942 | `32a72770a6ee` | `ee0c7156` | yes |
| 56 | `sources/raydium-io__raydium-sdk-V2/src/raydium/launchpad/type.ts.txt` | `raydium-io/raydium-sdk-V2@e2e8bcd8:src/raydium/launchpad/type.ts` | 200 | 12,976 | `2a22f6773c99` | `04731f09` | yes |
| 57 | `sources/raydium-io__raydium-sdk-V2/src/raydium/launchpad/curveRule.ts.txt` | `raydium-io/raydium-sdk-V2@e2e8bcd8:src/raydium/launchpad/curveRule.ts` | 200 | 7,318 | `3b633a40ff75` | `a68c1cb5` | yes |
| 58 | `sources/raydium-io__raydium-sdk-V2/src/raydium/cpmm/instruction.ts.txt` | `raydium-io/raydium-sdk-V2@e2e8bcd8:src/raydium/cpmm/instruction.ts` | 200 | 23,759 | `33fd5bb534c0` | `3e48c001` | yes |
| 59 | `sources/raydium-io__raydium-sdk-V2/src/raydium/cpmm/cpmm.ts.txt` | `raydium-io/raydium-sdk-V2@e2e8bcd8:src/raydium/cpmm/cpmm.ts` | 200 | 62,452 | `1fd90e33727f` | `7afd9803` | yes |
| 60 | `sources/raydium-io__raydium-sdk-V2/src/raydium/cpmm/layout.ts.txt` | `raydium-io/raydium-sdk-V2@e2e8bcd8:src/raydium/cpmm/layout.ts` | 200 | 1,393 | `d53c4ac220bd` | `5d1d1591` | yes |

The 7 pump reconstruction files (group D) are under `docs/bark/workstreams/2026-10-26-ps10/reuse/pump-507ac062/source/`. Upstream is unavailable, so they were checked only against `EVIDENCE.json`. All 7 match, with the sha256 and the git blob recomputed on 9 Dec 2026.

| # | Kept file (under `…/pump-507ac062/source/`) | sha256 in `EVIDENCE.json` (12) | Recomputed sha256 (12) | Recomputed git blob (8) | Match |
| --- | --- | --- | --- | --- | --- |
| 1 | `source/LICENSE.txt` | `ba51a7cc2714` | `ba51a7cc2714` | `aa34737e` | yes |
| 2 | `source/README.md.txt` | `7be05b527d11` | `7be05b527d11` | `2292ea80` | yes |
| 3 | `source/SECURITY.md.txt` | `ebf6f9012274` | `ebf6f9012274` | `29ad4955` | yes |
| 4 | `source/programs/pump/src/creator_migration.rs.txt` | `d4dda2ba7cdb` | `d4dda2ba7cdb` | `2efcdb72` | yes |
| 5 | `source/programs/pump/src/collect_v2.rs.txt` | `2915dc08ced5` | `2915dc08ced5` | `43461bc5` | yes |
| 6 | `source/programs/pump-amm/src/transfer_creator.rs.txt` | `20082ba3faf0` | `20082ba3faf0` | `7262e4a3` | yes |
| 7 | `source/programs/pump/src/holder_distribution.rs.txt` | `29ac5561bc59` | `29ac5561bc59` | `72214437` | yes |

## 3. Licence and terms texts (re-read 9 Dec 2026)

| Item | URL (pin or HEAD) | Result | Key text or identity |
| --- | --- | --- | --- |
| raydium-idl licence | `raw.githubusercontent.com/raydium-io/raydium-idl/{e7e0c96f, master}/LICENSE` | 404, 404 | None |
| sdk-V2-demo licence | `…/raydium-sdk-V2-demo/{003d9045, master}/LICENSE` | 404, 404 | None |
| sdk-V2-demo package | `…/raydium-sdk-V2-demo/{003d9045, master}/package.json` | 200, 200 | line 5: `"license": "GPL-3.0"` (same at both) |
| Raydium licence page (live) | `https://docs.raydium.io/resources/license` | 200 | Table row names `@raydium-io/raydium-sdk-v2`, GPL-3.0, "raydium-sdk-V2-demo (sample integrations)", "See repo LICENSE". The page also states CC-BY-4.0. |
| pump-public-docs licence | `…/pump-public-docs/{639b87fb, main}/LICENSE` | 404, 404 | None |
| raydium-docs licence | `…/raydium-docs/09d705ff/LICENSE` | 404 | None |
| docs-v1 licence | `…/raydium-docs-v1/{36823847, 2d040c47}/LICENSE` | 200, 200 | MIT, "Copyright (c) 2023 Mintlify" (sha256 `25b2b8ff…`, same at both) |
| docs-v1 licence page | `…/raydium-docs-v1/{36823847, 2d040c47}/resources/license.mdx` | 200, 200 | "made available under Creative Commons Attribution 4.0" (sha256 `d84e12ef…`, same at both) |
| MeteoraAg/docs licence | `…/MeteoraAg/docs/{c4cf8143, main}/LICENSE` | 404, 404 | None |
| Meteora ToS | `…/MeteoraAg/docs/{c4cf8143, main}/resources/legal/terms-of-service.mdx` | 200, 200 | Identical at both (sha256 `cd760245…`). Line 10: "Site" includes "each of their subdomains". Line 84: no reproduction or distribution "without our prior written consent". |
| solana-com licence | `…/solana-com/{82302aeb, 80677a92}/LICENSE` | 200, 200 | GNU GPL v3 (674 lines, sha256 `f817886e…`, same at both) |
| DBC licence | `…/MeteoraAg/dynamic-bonding-curve/{91e696ee, 4d8f638b}/license.md` (HEAD committed 2026-12-04) | 200, 200 | "# Meteora / # Non-commercial Licence" (4,701 B, sha256 `7c18b1ee…`, same at both) |
| cp-swap licence | `…/raydium-io/raydium-cp-swap/{f4b9b263, 3d691227}/LICENSE` (HEAD committed 2026-11-01) | 200, 200 | Apache License, Version 2.0 (11,357 B, sha256 `c71d239d…`, same at both) |
| sdk-V2 licence | `…/raydium-io/raydium-sdk-V2/{e2e8bcd8, e7e5cabe}/LICENSE` (HEAD committed 2026-12-03) | 200, 200 | GNU GPL v3 (35,149 B, sha256 `3972dc97…`, same at both) |
| docs-v1 launchlab IDL | `…/raydium-io/raydium-docs-v1/2d040c47b2a5c8117c030102798c9ed9660b7f22/public/idl/launchlab/{2026-09-09, 2026-12-07}/raydium_launchpad.json` | 200, 200 | Not a licence text. No `license` key in either JSON (grep). Compared in rows A″ and A‴. |
| pumpfun-source licence | `…/lalalune/pumpfun-source/507ac062/LICENSE`; repo API; GitHub page | 404; 404; 404 | Repo is gone. API and page both 404. |
| Wayback snapshot | `http://web.archive.org/web/20261101041035/https://github.com/lalalune/pumpfun-source` | 200 (HTML, 282,487 bytes) | Text includes "MIT License" and "Reverse engineering the pump.fun smart contracts". This is archive evidence only. Bytes of the repo are not kept. |
| npm package | `registry.npmjs.org/@raydium-io/raydium-sdk-v2/latest` | 200 | version `0.2.88-alpha`, license `GPL-3.0` |
| pump-fun org | `api.github.com/orgs/pump-fun/repos` | 200 | Five public repos, by name: pump-public-docs, transfer-hook-authority, react-native-pager-view, pump-segments-sdk, pump-fun-skills. Contents of the four other than pump-public-docs were **not read**. |

## 4. Repo HEAD changes since the 9 Dec report

- `MeteoraAg/docs` `main` moved to `6610a64d` (committed 2026-12-09 05:56 UTC). The pinned file is unchanged. The ToS file is byte-identical at HEAD.
- `solana-foundation/solana-com` `main` moved to `80677a92` (committed 2026-12-09 11:53 UTC). The pinned files are unchanged. `LICENSE` at HEAD is identical to the pin.
- No change since the report: `raydium-idl` (HEAD `e7e0c96f`), `raydium-sdk-V2-demo` (HEAD `e033dd14`), `pump-public-docs` (HEAD `e244b35b`), `raydium-docs` (HEAD `09d705ff`, pushed 2026-10-14), `docs-v1` (HEAD `2d040c47`, pushed 2026-12-04, before the report), `lalalune/pumpfun-source` (still 404), the live licence page (200), and npm `latest` (`0.2.88-alpha`, GPL-3.0).
- Licence files at HEAD (checked 9 Dec 2026): `MeteoraAg/dynamic-bonding-curve` `4d8f638b`, `raydium-io/raydium-cp-swap` `3d691227` and `raydium-io/raydium-sdk-V2` `e7e5cabe`. Each licence file is byte-identical to its pin (sha256 checked).
- Row A′: the status word changed from "Partial" to "Unknown". The report's wording implied a grant that the docs-v1 evidence does not show. The bytes are unchanged.
- No retained byte changed. Every hash, size and licence statement in the report matched in the cases that were re-checked.

## 5. Archive reference for the removed pump repository

`http://web.archive.org/web/20261101041035/https://github.com/lalalune/pumpfun-source`

Re-checked 9 Dec 2026 (HTTP 200). It is a dated snapshot, not a copy of the repository. It shows the MIT licence and the description "Reverse engineering the pump.fun smart contracts". The MIT notice in the kept copy names its author ("Copyright (c) 2026 Shaw"), not pump.fun.

## 6. What stays unverified

Each item below is open. Legal decides the licence questions (B9). Nothing here is a finding that a licence is safe.

1. Whether "no licence file" means all rights reserved for raydium-idl, sdk-V2-demo, pump-public-docs, raydium-docs (upgrade notice) and MeteoraAg/docs (groups A, B, C, F, G). Not verified; legal's question.
2. Whether a `"license": "GPL-3.0"` line in `package.json` is enough without a `LICENSE` file (group B). Not verified.
3. Whether Meteora's ToS binds a copy taken from the public GitHub docs repo (group G). Not verified.
4. Whether the MIT grant in `lalalune/pumpfun-source` covers code that reproduces pump.fun program behaviour (group D; report question 8). Not verified.
5. Why `lalalune/pumpfun-source` became unavailable. Not verified; no contact made.
6. Whether CC-BY-4.0 attribution is required for the 14 docs-v1 files, and which of the two docs-v1 licences governs (group E). Not verified.
7. Whether docs-v1 IDL JSON counts as "documentation" under the CC-BY-4.0 page (row A′). Not verified.
8. The retained launchpad IDL (`raydium_launchpad.json`, row A file 10) matches neither docs-v1 launchlab version (rows A″ and A‴, checked 9 Dec 2026). Which upstream it came from is not established. Not verified.
9. Which licence the demo carries. The Raydium licence page's row for the demo says "See repo LICENSE" and names GPL-3.0 for the SDK. The demo repo has no `LICENSE` file at the pin or at HEAD. Not verified.
10. pump.fun site terms. **Not read.**
11. Solana docs at HEAD (`80677a92`). Only the pinned files were compared.
12. The four other public `pump-fun` repos. Names only; contents not read.
13. The live Raydium licence page was checked for status and licence text only. It is not a captured copy of the site.
14. Whether any site terms apply to the Raydium, Solana or Meteora pages. The report's finding 7 says the 18 "web doc captures" are GitHub source files, so only repo licences and the Meteora ToS (item 3) were checked.
15. Whether the Meteora Non-commercial Licence (group I, `license.md`) allows any use of the five retained DBC files. Held for legal (6 Dec #6). Not verified.
16. Whether the GPL-3.0 text in `raydium-sdk-V2/LICENSE.txt` (group K) and the `"license": "GPL-3.0"` line in its `package.json` apply to the 11 retained SDK files, and what copyleft duties a combined tree would take on. Not verified; legal's question.
17. Whether any Apache-2.0 notice duty applies to the 12 retained cp-swap files (group J). Not checked. The pinned tree inventory (`raydium-io__raydium-cp-swap-TREE.txt`, 76 entries) has no `NOTICE` file.
18. Files in `phase-a/launchpad/research/` outside §1 were not checked for third-party origin: the JSON receipts and manifests, the `*-TREE.txt` inventories, `policy-excerpts/`, the Python scripts, and `.gitattributes` and `.gitignore`. §1 covers the 67 files named there, and the 7 pump reconstruction files in group D.

## 7. What this file does not do

- It does not change any retained file, any fee code, any gate or any register. The O7 "retained, not shipped" register is a separate item.
- It does not clear anything for the import, public release, mainnet or real funds. Charlie decides the import (I6 and I10). Legal's answers gate public release (B9).
- It does not use any key, sign-up, wallet or spend. The checks used public raw GitHub files, the unauthenticated GitHub API, the live docs site, the npm registry and the Wayback Machine.
