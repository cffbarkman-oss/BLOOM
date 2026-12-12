# Launch venue zero-Bark-fee profiles: Meteora DBC (default) and Raydium LaunchLab (fallback)

> **Status: spec only. No fee code, no config file, no transaction.**
> Queue item `spec-launch-venue-zero-fee-profile`, written 12 Dec 2026. This spec does not change any fee amount, rate or split (F-all, D:266). It describes the venue configuration that a later implementation item must build. That item changes money-path code, so it is CRITICAL: Fable implements, two fresh reviewers, separately written test-only money checks, and Charlie's merge as sign-off. Same-model AI review is not an audit. Nothing here is cleared for mainnet or real funds.

## 0. Sources, citations and states

### 0.1 Citation keys

| Key | What it is |
| --- | --- |
| `D:<line>` | A line of the live decisions log `/home/bark/bark-context/DECISIONS.md`, as read on 12 Dec 2026 (1,211 lines). The decision id is always given next to it. |
| `VC §x` | Report `res-launch-venue-fee-config`, `/home/bark/code/bark-queue/reports/2026-12-09/res-launch-venue-fee-config.md` (desk research from source and docs, 9 Dec 2026). |
| `LD §x` | Report `res-launchlab-devnet-fee`, `/home/bark/code/bark-queue/reports/2026-12-09/res-launchlab-devnet-fee.md` (read-only devnet reads, 9 Dec 2026). |
| `MR §x` | Report `res-venue-fee-mainnet-read`, `/home/bark/code/bark-queue/reports/2026-12-10/res-venue-fee-mainnet-read.md` (one read-only mainnet session under Money 2 C, D:511, 10 Dec 2026). |
| `DBC:<file>:<lines>` | Meteora DBC program source: GitHub repository `dynamic-bonding-curve` of the Meteora organisation, commit `4d8f638bca11ddd6e9a84bde3d8077abd4fbc127` (the commit VC and MR cite), path under `programs/dynamic-bonding-curve/src/`. Re-fetched read-only on 12 Dec 2026 for this spec (public raw files, no key). Line numbers are at that commit. This is **reference reading only**: no DBC code is copied here or later (6 Dec #6, D:40; DBC licence is non-commercial). |
| `LL-IDL` | Raydium LaunchLab **deployed** devnet IDL, `raydium_launchpad` 0.2.0, JSON sha256 `90d07f96b2322317d7810e8f6559812dce1cace2ca31afb8a13fab3cd3bd5830` (LD §1). Re-read for this spec on 12 Dec 2026 from the public devnet RPC (genesis hash checked first, read-only `getAccountInfo` of the legacy `anchor:idl` account, finalized, context slot 532170401). The digest matches LD §1. **Devnet only:** every LaunchLab field and instruction list taken from LL-IDL is **unverified against the mainnet deployed IDL** `ce2ea0da…` (section 7.2), which has a different digest (section 9). |
| `CPMM:<file>:<lines>` | Raydium CPMM source `raydium-io/raydium-cp-swap@3d69122790e97cd6aff24e8ba95940793773f58c`, path under `programs/cp-swap/src/` (as cited in LD §4 and MR §5; not re-read here). |

### 0.2 States used in every table

- **observed (date, slot):** read from a finalized on-chain account by a cited report. The slot is the read slot.
- **from source:** read in public program source at the pinned commit; not observable in an account.
- **docs only:** from venue documentation; neither source nor chain confirms it.
- **unverified:** the value or behaviour is not confirmed by source or by an observed read. It stays a requirement, not a fact.
- **unknown:** not read. Shown to users as "unknown", never as 0 (F5, D:259).

A Bark-controlled value is a **requirement** of this spec. A venue-controlled value is **disclosed, never zeroed** (F2, D:256) and is read live (section 6).

## 1. What matters most

1. **Both venues can run with Bark's share at exactly 0.** DBC by `creator_trading_fee_percentage` 100 plus zero partner LP, creation fee and migration fee (VC §1.4). LaunchLab by platform fee 0, creator fee 0, full LP burn, no platform vesting and share fee 0 on every trade (VC §2.6; LD §4 observed a 0/0/full-burn platform charging only the protocol fee). Bark's share is 0 on both (F1 D:255, C3 D:371).
2. **DBC is the default; LaunchLab is the fallback** (Money 1 A, D:495). DBC is used only after the legal team confirms that invoking the deployed program is allowed (R1–R5 D:267, B9 D:304). If legal says no, LaunchLab becomes the default (D:495). Section 8.
3. **The DBC creator is paid by the venue minimum.** DBC's 0.25% floor sends 80% of it to partner or creator. At 0 Bark share that is the creator: shown as "creator fee 0.20% (venue minimum)" (K2 D:387, Money 1 A D:495). F2's creator default of 0 applies only where a venue allows it.
4. **After DBC graduation the pool is DAMM v2 Customizable at 0.10%, dynamic fee off** (Money 12 A, D:728). Meteora takes 20% of it, the LP position owners 80%.
5. **V3: the DBC `fee_claimer` must be the creator, on a per-launch config.** With partner LP 0, a leftover second DAMM v2 position can still be minted to `fee_claimer` (DBC:instructions/migration/dynamic_amm_v2/migrate_damm_v2_initialize_pool.rs:750-771, 814-833). The size of that position is **unmeasured** (section 3.3).
6. **LaunchLab is creator-0 on the curve only.** No mainnet CPMM `AmmConfig` has a 0 creator fee; the cheapest (idx 0) charges 0.25% + 0.05% creator, and a graduated LaunchLab pool has the creator fee enabled (MR §5, finding M2). That creator fee is the venue's and is disclosed (section 4.7).
7. **Every venue fee is read live at quote time, never stored as a constant** (L6, M5). A missing read shows "unknown" (F5). Decoders are pinned to deployed IDL digests or to source where the on-chain IDL is stale (L7, M7). Section 7.

## 2. Scope

| In scope | Out of scope |
| --- | --- |
| The exact Bark-controlled values for a zero-Bark launch on DBC and on LaunchLab; the V8 list of every Bark-controllable take; the disclosed venue costs; the live-read and decoder-pin rules; the gates. | Any fee code, config file, builder, decoder or transaction. Choosing curve shape, supply, decimals, lock split or graduation target: those are curve qualification (6 Dec #1, D:35) and controller design (6 Dec #2, D:36), and for devnet the R4 scaled target (D:267). The revenue model (open item). The DBC referral rebate (section 3.5, C4 D:372). |

Product-choice fields in the tables below say "product choice" and name the decision that owns them. Every one of them must keep Bark's share at 0; none of them is a fee lever once the listed fee fields are fixed.

## 3. Meteora DBC profile (default)

Program `dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN` (MR §1). The profile is one `create_config` call per launch, then the creator's pool initialisation, then trades and migration.

### 3.1 Accounts of `create_config`

| Account | Value | Reason | Source | Decision |
| --- | --- | --- | --- | --- |
| instruction | `create_config` only. Refuse `create_config2`, `create_config_with_transfer_hook` and `create_config2_with_transfer_hook` | `create_config` passes `has_transfer_fee = false` and no `TransferFeeParameters`, so no Token-2022 transfer fee or hook exists (DBC:instructions/partner/create_config/ix_create_config.rs:50-66; DBC:lib.rs:106-137). A partner-held transfer-fee authority would be a Bark take (DBC:instructions/partner/create_config/process_create_config.rs:299-306) | VC §1.4 "token type / transfer fee" | C3 D:371 |
| `config` | a fresh keypair per launch (the account is `init, signer`) | per-launch config, needed for V3 | DBC:instructions/partner/create_config/ix_create_config.rs:17-24 | C3 D:371 |
| `fee_claimer` | **the creator's wallet** | the partner trading-fee claim, the partner surplus and the V3 leftover LP position all go to `fee_claimer`. With every partner field at 0 the first two are 0, but V3 is not proven 0 (section 3.3). The account is unchecked, so any key is accepted | DBC:instructions/partner/create_config/ix_create_config.rs:26-27; VC §1.4 and V3 | C3 D:371 |
| `leftover_receiver` | **the creator's wallet** | receives leftover base tokens when supply is fixed; the program requires a non-default key only when `token_supply` is set (DBC:instructions/partner/create_config/process_create_config.rs:782-785). Set to the creator either way, so it is never Bark | DBC:instructions/partner/create_config/ix_create_config.rs:28-30; VC §1.4 | C3 D:371, V8 |
| `quote_mint` | WSOL | fees and surplus in SOL; one disclosure unit | VC §1.4 `collect_fee_mode` | F2 D:256 |
| `payer` | the signer that pays rent for the config account; product choice (creator or a Bark devnet key under the rehearsal plan) | rent is a network cost, disclosed. Mainnet use needs a Bark key and is out of scope (section 8) | DBC:instructions/partner/create_config/ix_create_config.rs:34-35 | R1–R5 D:267 |

### 3.2 Every `ConfigParameters` field

Struct: DBC:instructions/partner/create_config/process_create_config.rs:51-83. Validation: same file :440-602.

| Field | Value | Reason | Source line | Report | Decision |
| --- | --- | --- | --- | --- | --- |
| `pool_fees.base_fee.cliff_fee_numerator` | `2_500_000` (0.25% over 1e9) | the venue floor, `MIN_FEE_NUMERATOR`; the lowest legal fee | DBC:constants.rs:88-89; DBC:base_fee/fee_scheduler.rs:89-94 | VC §1.4; MR §2.1 | K2 D:387 |
| `pool_fees.base_fee.first_factor` (`number_of_period`) | 0 | flat fee. All three schedule factors at 0 are valid together | DBC:base_fee/mod.rs:66-71 (factor mapping); DBC:base_fee/fee_scheduler.rs:79-86 | VC §1.4 | F9 D:263 |
| `pool_fees.base_fee.second_factor` (`period_frequency`) | 0 | flat fee; with frequency 0 the cliff is always charged | DBC:base_fee/fee_scheduler.rs:64-67 | VC §1.4 | F9 D:263 |
| `pool_fees.base_fee.third_factor` (`reduction_factor`) | 0 | no decaying anti-sniper fee in v1 | DBC:base_fee/fee_scheduler.rs:79-86 | VC §1.4 | F9 D:263 |
| `pool_fees.base_fee.base_fee_mode` | 0 (`FeeSchedulerLinear`) | flat when the factors are 0. Mode 2 (`RateLimiter`) is refused by the program | DBC:state/config.rs:60-67; DBC:params/fee_parameters.rs:29-33 | VC §1.4 | F9 D:263 |
| `pool_fees.dynamic_fee` | `None` | no volatility surcharge on the user | DBC:params/fee_parameters.rs:13-18 | VC §1.4 | F2 D:256 |
| `collect_fee_mode` | 0 (`QuoteToken`) | fees in SOL | DBC:instructions/partner/create_config/process_create_config.rs:463-467; DBC:migration_handler/mod.rs:31-41 | VC §1.4 | F2 D:256 |
| `migration_option` | 1 (`DammV2`) | 0 (DAMM v1) is refused as deprecated | DBC:state/config.rs:510-515; DBC:instructions/partner/create_config/process_create_config.rs:493-496 | VC §1.4 | Money 12 A D:728 |
| `activation_type` | product choice (slot or timestamp) | no fee effect with a flat schedule | DBC:instructions/partner/create_config/process_create_config.rs:448-453 | none (not in VC) | F9 D:263 |
| `token_type` | 0 (`SplToken`) | no Token-2022 transfer-fee authority | DBC:state/config.rs:528-531; DBC:instructions/partner/create_config/process_create_config.rs:476-484 | VC §1.4 | C3 D:371 |
| `token_decimal` | product choice, 6 to 9 | curve qualification | DBC:instructions/partner/create_config/process_create_config.rs:531-535 | none | 6 Dec #1 D:35 |
| `partner_liquidity_percentage` | **0** | no partner LP and no partner LP fees | DBC:instructions/partner/create_config/process_create_config.rs:537-547 | VC §1.4 | C3 D:371 |
| `partner_permanent_locked_liquidity_percentage` | **0** | same | same | VC §1.4 | C3 D:371 |
| `creator_liquidity_percentage` | product choice | creator LP fields plus `creator_liquidity_vesting_info.vesting_percentage` must sum to 100, and at least 10% must be locked one day after migration | DBC:instructions/partner/create_config/process_create_config.rs:537-547, 845-849; DBC:constants.rs:64 | VC §1.4 | 6 Dec #2 D:36 |
| `creator_permanent_locked_liquidity_percentage` | product choice (see previous row) | same | same | VC §1.4 | 6 Dec #2 D:36 |
| `migration_quote_threshold` | product choice, > 0 | Config A net quote target; on devnet the R4 scaled target, labelled "devnet-scaled: not Config A" | DBC:instructions/partner/create_config/process_create_config.rs:549-552 | none | 6 Dec #1 D:35; R1–R5 D:267 |
| `sqrt_start_price` | product choice | curve qualification | DBC:instructions/partner/create_config/process_create_config.rs:566-570 | none | 6 Dec #1 D:35 |
| `locked_vesting` (5 fields) | all 0 (no vesting) | a non-zero value adds a locked token allocation. Its recipient is not traced in this spec (**unverified**), so any non-zero value needs its own review before use | DBC:instructions/partner/create_config/process_create_config.rs:321-381, 554-555 | none | C3 D:371 |
| `migration_fee_option` | **6 (`Customizable`)** | the lowest post-graduation user cost | DBC:state/config.rs:544-552; DBC:instructions/partner/create_config/process_create_config.rs:497-505 | VC §1.4; MR §3, §7 | Money 12 A D:728 |
| `token_supply` | product choice (`None` = dynamic, or fixed supply) | if fixed, `leftover_receiver` must be non-default; it is the creator (section 3.1) | DBC:instructions/partner/create_config/process_create_config.rs:758-795 | VC §1.4 | 6 Dec #1 D:35 |
| `creator_trading_fee_percentage` | **100** | partner trading fee and partner surplus are exactly 0, no rounding remainder. Shown as "creator fee 0.20% (venue minimum)" | DBC:state/config.rs:1206-1225; DBC:instructions/partner/create_config/process_create_config.rs:455-459 | VC §1.2, §1.4 | K2 D:387; Money 1 A D:495 |
| `token_update_authority` | 0 (`CreatorUpdateAuthority`) or 1 (`Immutable`); product choice. **Never 2 or 4** (partner) | a partner authority would make Bark the metadata authority. Options 3 and 4 (mint authority) are refused by the program outside transfer-hook configs | DBC:state/config.rs:377-389; DBC:instructions/partner/create_config/process_create_config.rs:514-529 | none (authority, not a fee) | C3 D:371 |
| `migration_fee.fee_percentage` | **0** | no partner migration fee | DBC:instructions/partner/create_config/process_create_config.rs:92-111 | VC §1.4 | C3 D:371; F6 D:260 |
| `migration_fee.creator_fee_percentage` | **0** | must be 0 when `fee_percentage` is 0 | DBC:instructions/partner/create_config/process_create_config.rs:98-102 | VC §1.4 | F6 D:260 |
| `migrated_pool_fee.collect_fee_mode` | 0 (`QuoteToken`, DAMM v2 "OnlyB") | fees in SOL after graduation. Not 2 (`Compounding`): compounding would keep the LP fee in the pool instead of paying the creator as LP owner | DBC:migration_handler/mod.rs:31-41; DBC:instructions/partner/create_config/process_create_config.rs:165-183 | MR §3 (observed pool has token B = WSOL) | Money 12 A D:728 |
| `migrated_pool_fee.dynamic_fee` | **0 (disabled)** | Money 12: "Customizable at 0.10%"; MR §7 option (a) "dynamic fee off" | DBC:utils/damm_v2_utils.rs:24-27; DBC:instructions/partner/create_config/process_create_config.rs:184-188 | MR §3, §7 | Money 12 A D:728 |
| `migrated_pool_fee.pool_fee_bps` | **10** (0.10%) | the Customizable minimum | DBC:constants.rs:38-39; DBC:instructions/partner/create_config/process_create_config.rs:158-163 | VC §1.4; MR §3 (observed 0.10% on a migrated pool) | Money 12 A D:728 |
| `pool_creation_fee` | **0** | 0 skips the 0.001–100 SOL range check; a non-zero fee would go 90% partner, 10% protocol | DBC:instructions/partner/create_config/process_create_config.rs:557-564; DBC:constants.rs:106-111 | VC §1.4 | C3 D:371 |
| `partner_liquidity_vesting_info` (5 fields) | **all 0** | no partner LP; an all-zero value is accepted as "none" | DBC:instructions/partner/create_config/process_create_config.rs:383-404, 507-510 | VC §1.4 | C3 D:371 |
| `creator_liquidity_vesting_info` (5 fields) | product choice (all 0, or a creator vesting schedule) | counts toward the 100% sum and the 10% day-1 lock | same | VC §1.4 | 6 Dec #2 D:36 |
| `migrated_pool_base_fee_mode` | 0 (`FeeTimeSchedulerLinear`) | with the scheduler parameters at 0 this is the fixed fee ("old behavior is fixed fee bps") | DBC:utils/damm_v2_utils.rs:165-179; DBC:instructions/partner/create_config/process_create_config.rs:190-204 | none (field not in VC) | Money 12 A D:728 |
| `migrated_pool_market_cap_fee_scheduler_params` (4 fields) | **all 0** | required by the program for time-scheduler modes; no post-graduation fee schedule | DBC:instructions/partner/create_config/process_create_config.rs:197-203, 243-249 | none | Money 12 A D:728; F9 D:263 |
| `enable_first_swap_with_min_fee` | `false` | with a flat fee at the floor it changes nothing; `false` keeps one fee for every trade | DBC:instructions/partner/create_config/process_create_config.rs:78; DBC:state/config.rs:1406-1408 | VC §1.4 (referral row) | F9 D:263 |
| `compounding_fee_bps` | **0** | must be 0 unless the migrated collect mode is `Compounding` | DBC:instructions/partner/create_config/process_create_config.rs:177-182 | none | Money 12 A D:728 |
| `padding` | `[0, 0]` | reserved | DBC:instructions/partner/create_config/process_create_config.rs:80-81 | none | F-all D:266 (no unlisted field changes) |
| `curve` | product choice | curve qualification (1 to the program's maximum points, strictly rising prices) | DBC:instructions/partner/create_config/process_create_config.rs:571-595 | none | 6 Dec #1 D:35 |

### 3.3 V3: per-launch config, `fee_claimer` = creator, leftover size unmeasured

At DAMM v2 migration the program builds two positions. The side with more liquidity gets the first position; the other side gets the second. With partner LP at 0 the creator gets the first position and `config.fee_claimer` is the owner of the second (DBC:instructions/migration/dynamic_amm_v2/migrate_damm_v2_initialize_pool.rs:750-771). The second position receives the base and quote left over after the first deposit, when that leftover is non-zero (same file :814-833). So a Bark `fee_claimer` could hold an LP fee right even at 0% partner LP, which C3 makes a Bark fee (VC V3).

Requirement: one config per launch, with `fee_claimer` = the creator's wallet (section 3.1). DBC config creation needs only a payer signer and a fresh config keypair, so a per-launch config is possible (DBC:instructions/partner/create_config/ix_create_config.rs:17-35). Bark never shares one config across creators.

**Unmeasured:** how large the leftover position is, and whether it is ever 0. The localnet proof (proposed item `dbc-zero-partner-leftover-localnet`, VC next steps) invokes the deployed DBC program, so it waits for the legal answer on invocation (B9 D:304, R1–R5 D:267). Until then the size is shown nowhere as 0.

### 3.4 Per pool and per swap

| Step | Value | Reason | Source | Decision |
| --- | --- | --- | --- | --- |
| pool initialisation | the creator signs as pool creator on the per-launch config | the creator owns the creator trading fee, the creator surplus and the creator LP | VC §1.4, §1.6 | C3 D:371 |
| swap `referral` account | **not passed** | without it the protocol keeps its 20% and Bark receives nothing (section 3.5) | DBC:state/config.rs:164-170; DBC:constants.rs:103 | C4 D:372 |
| swap fee | read live from the pool's config, never assumed 0.25%: legacy v0 configs below the floor exist on mainnet | M3 | MR §2.1–2.2 | F5 D:259 |

### 3.5 Not in this profile

- **DBC referral rebate.** Bark as referrer would get 20% of Meteora's 20% at no added user cost (DBC:constants.rs:103; DBC:state/config.rs:164-170). C4 allows such a rebate only if disclosed and routing-neutral (D:372). It is Bark income, so turning it on belongs to the revenue model. The zero-Bark profile passes no referral account.
- **Bark-held fee keys or rebates paid out of a Bark-collected fee** (VC §1.3 options b, c, d): excluded by C3 (D:371) and by O5 (no earned fee may be stranded, D:323).

## 4. Raydium LaunchLab profile (fallback)

Program `LanMV9sAd7wArD4vJFi2qDdfnVhFxYSUg6eADduJ3uj` on mainnet, `DRay6fNdQ5J82H7xV6uq2aV3mNrUZ1J4PgSKsWgptcm6` on devnet (MR §1, LD §1). LaunchLab program source is not public (VC §2, LD §7: **unavailable**). Every program-side statement below is **observed** or **docs only**, never "from source".

The profile is one Bark-owned `PlatformConfig` (created once per cluster), then per-launch pool initialisation, then trades and migration.

**Cluster of the lists below: devnet only.** Every account, field, `PlatformConfigParam` variant and instruction list in this section (and the LaunchLab rows V8-12…V8-20 in section 5 and the `migrate_to_cpswap` payer note in section 6.2) is read from LL-IDL, the **devnet** deployed IDL `90d07f96…`. They are **unverified against the mainnet deployed IDL `ce2ea0da…`** (MR §1): the mainnet program was redeployed about 4–5 days before the 10 Dec read (MR §1, M6), after the 4 Dec devnet deploy (LD §1), and the docs describe instructions the devnet IDL lacks, such as `migrate_fee_vault` and `collect_excess_lamports` (LD L7). No report compares the two IDLs. A mainnet-only fee lever could be missing here; section 9 holds the re-diff that must close before any mainnet profile (6 Dec #4, D:38).

### 4.1 Accounts of `create_platform_config`

Account list from LL-IDL (`create_platform_config`).

| Account | Value | Reason | Source | Decision |
| --- | --- | --- | --- | --- |
| `platform_admin` | a Bark key | the admin can change every platform field later with `update_platform_config` (LL-IDL, `PlatformConfigParam` variants), so a raised rate needs no new account. The key is an authority under M10 review. Mainnet needs a Bark key: out of scope until the audit (section 8) | LL-IDL | M10 D:442; section 8 |
| `platform_fee_wallet` | a Bark key | required. With `fee_rate` 0 it receives nothing (`claim_platform_fee`, `claim_platform_fee_from_vault` sweep 0) | VC §2.6; LD §4 | C3 D:371 |
| `platform_nft_wallet` | a Bark key | required. With `platform_scale` 0 no Fee Key NFT is minted to it | VC §2.6; LD §4 | C3 D:371 |
| `cpswap_config` | **CPMM `AmmConfig` idx 0** (mainnet `D4FPEruKEHrG5TenZ2mpDGEfu1iUvTiqBxvpU8HLBvC2`) | the cheapest of the 26 mainnet configs: 0.25% trade + 0.05% creator. **No config with creator fee 0 exists** (M2). On devnet every config has creator fee ≥ 0.25% (L4) | MR §5.1; LD §4 | F2 D:256 |
| `transfer_fee_extension_authority` | default key (no Token-2022 transfer-fee authority) | otherwise Bark holds a fee authority after migration | LL-IDL `PlatformConfig.transfer_fee_extension_auth` docs; VC §2.6 | C3 D:371 |
| `platform_vesting_wallet` | a Bark key | required. With `platform_vesting_scale` 0 it receives no tokens | LL-IDL | C3 D:371 |

### 4.2 Every `PlatformParams` field

Struct from LL-IDL: `migrate_nft_info`, `fee_rate`, `name`, `web`, `img`, `creator_fee_rate`, `platform_vesting_scale`. Rates are over 1,000,000.

| Field | Value | Reason | Source | Report | Decision |
| --- | --- | --- | --- | --- | --- |
| `migrate_nft_info.platform_scale` | **0** | no platform-owned locked-LP Fee Key | LL-IDL; docs `platform-config.md` | VC §2.5–2.6; LD §4 (`8xwHxb…` observed 0/0/1,000,000) | C3 D:371 |
| `migrate_nft_info.creator_scale` | **0** | required 0 since the 2026-08-17 upgrade (docs only); any non-burned LP goes to the platform | docs `platform-config.md`, `lp-fee-distribution.md` | VC §2.5, V5 | C3 D:371 |
| `migrate_nft_info.burn_scale` | **1,000,000** (full burn) | the only zero-Bark LP option on LaunchLab. Burned LP fees are unclaimable by anyone | docs `launchlab-cpmm-fee-reference.md` | VC §2.5–2.6; MR §6 | C3 D:371; F6 D:260 |
| `fee_rate` (platform) | **0** | platform fee off. **observed** accepted and charged 0 on devnet (L3) and in use on 139 mainnet platforms (M9) | LL-IDL; LD §3–4 | VC §2.6; LD L3; MR §4.2 | C3 D:371; F1 D:255 |
| `name`, `web`, `img` | Bark's platform name, site and image; no fee effect | display text, not a take | LL-IDL | none | C3 D:371 |
| `creator_fee_rate` | **0** | F2 creator default. **observed** 0 charged on devnet | LL-IDL; LD §3 | VC §2.6 | F2 D:256 |
| `platform_vesting_scale` | **0** | a platform token allocation would be a Bark take | LL-IDL | VC §2.6, V8 | C3 D:371 |

### 4.3 Fields set only by `update_platform_config`

| Field | Value | Reason | Source | Decision |
| --- | --- | --- | --- | --- |
| `platform_cp_creator` | **default key** (never set) | if set, that key becomes the CPMM pool creator and receives the CPMM creator fee. Bark setting it would be a Bark fee. Docs only (LaunchLab source unavailable) | LL-IDL field docs; docs `platform-config.md:244`; MR §5.3, §7 | C3 D:371; M2 (MR finding) |
| `restrict_global_config` | 0 (default) | no fee effect, not a take | LL-IDL | C3 D:371 |
| `restrict_curve_param` | 0 (default) | no fee effect, not a take | LL-IDL | C3 D:371 |
| `curve_rule_manager` | default key | no fee effect, not a take; not used | LL-IDL | C3 D:371 |

The `platform_admin` key must never send `FeeRate`, `MigrateNftInfo`, `PlatformVestingScale`, `PlatformCPCreator`, `CpSwapConfig` or `AllInfo` updates that change a value in sections 4.1–4.3. Any such update is fee code and needs Charlie's sign-off (F-all D:266).

### 4.4 Per launch (`initialize_v2`)

| Argument | Value | Reason | Source | Decision |
| --- | --- | --- | --- | --- |
| instruction | `initialize_v2`. Refuse `initialize_with_token_2022` | the Token-2022 path takes a `transfer_fee_extension_param` | LL-IDL | C3 D:371 |
| `platform_config` | **Bark's own PlatformConfig** (section 4.5) | pinned per cluster | LD L5 | C3 D:371 |
| `global_config` | the WSOL GlobalConfig (mainnet `6s1xP3hpbAfFoNtUNF8mfHsjr2Bd97JxFJRWLbL6aHuX`) | `trade_fee_rate` read live (section 6) | MR §4.1 | F5 D:259 |
| `curve_param.*.migrate_type` | **1 (CPMM)** | the only graduation path whose fees were read (MR §5). AMM v4 fees are **unknown** (MR M10), so AMM v4 is refused until read | LL-IDL (`ConstantCurve`, `FixedCurve`, `LinearCurve`); MR §4.3 | F5 D:259 |
| other `curve_param` fields, `base_mint_param` | product choice | curve qualification | LL-IDL | 6 Dec #1 D:35 |
| `vesting_param` | `total_locked_amount` 0, unless the curve qualification adds a creator lock | beneficiaries are set by `create_vesting_account`; Bark is never a beneficiary (requirement). Who may be named is **unverified** (source unavailable) | LL-IDL | C3 D:371 |
| `amm_fee_on` | 0 (`QuoteToken`) | the post-graduation CPMM creator fee in SOL | LL-IDL (`AmmCreatorFeeOn`) | F2 D:256 |
| `creator` | the creator's wallet | the launch creator is the curve creator and the default CPMM creator | LL-IDL | C3 D:371 |

### 4.5 Bark's own PlatformConfig pinned; SDK default refused (L5)

- The builder takes the PlatformConfig address from one reviewed constant per cluster and checks, on every launch and quote, that the account still holds the values in sections 4.1–4.3. A mismatch refuses the launch and shows the venue as "unavailable".
- **The SDK's `LAUNCHPAD_PLATFORM` is refused.** Mainnet `4Bu96XjU84XjPDSpveTVf6LYGCkfW5FK7SNkREWcEfV4` charges `fee_rate` 7500 + `creator_fee_rate` 500, so 1.05% in total with the protocol fee (MR §4.2, M1). Devnet `2Jx4KTDrVSdWNazuGpcA8n3ZLTRGGBDxAWhuKe2Xcj2a` charges 0.75% in total (LD §4, L5). A builder that falls back to either would charge the user three times (devnet) to about four times (mainnet) the zero-Bark curve cost of 0.25%.
- Creating Bark's PlatformConfig is a transaction. On devnet it falls under the rehearsal plan (R1–R5 D:267, R6–R11 D:268). On mainnet it needs a Bark key and is out of scope (section 8).

### 4.6 Per trade

| Instruction | Argument | Value | Reason | Source | Decision |
| --- | --- | --- | --- | --- | --- |
| `buy_exact_in`, `buy_exact_out`, `sell_exact_in`, `sell_exact_out` | `share_fee_rate` | **0** | the LaunchLab referral is **added** to the user's cost, not paid from the protocol fee | LL-IDL; VC §2.4, V10 | F2 D:256; C4 D:372 |

### 4.7 Post-graduation CPMM creator fee: the venue's, disclosed

- LaunchLab graduates to CPMM through the permissioned init, which always enables the creator fee (CPMM:instructions/initialize_with_permission.rs:219-234; **observed** `enable_creator_fee` 1 on graduated pool `DBJ2pxNvRj8E4zGu93A2vF7V15u9cceNrGqWX7GXTpiA`, MR §5.2).
- No mainnet `AmmConfig` has creator fee 0 (MR §5.1, M2). On idx 0 the user pays 0.25% trade + 0.05% creator. The creator receives 0.05% gross, 0.0475% net, because 5% (`creator_fee_share_rate` 50,000) is kept by the protocol at collection.
- The creator is the beneficiary only while `platform_cp_creator` stays default (section 4.3; docs only).
- So the LaunchLab fallback is **creator-0 on the curve only**. The display says so and shows the post-graduation creator fee as the venue's fee, never as 0.

## 5. V8 checklist: every Bark-controllable take

Every row must hold the required value before a launch is admitted. A row left at a non-zero default fails closed.

| # | Venue | Take | Bark-controlled field | Required value | Section | Decision |
| --- | --- | --- | --- | --- | --- | --- |
| V8-1 | DBC | partner share of the curve trading fee | `creator_trading_fee_percentage` | 100 | 3.2 | C3 D:371; K2 D:387 |
| V8-2 | DBC | partner share of graduation surplus | `creator_trading_fee_percentage` (same split) | 100 | 3.2; VC §1.2 | F6 D:260 |
| V8-3 | DBC | pool creation fee | `pool_creation_fee` | 0 | 3.2 | C3 D:371 |
| V8-4 | DBC | partner and creator migration fee | `migration_fee` | `{0, 0}` | 3.2 | F6 D:260 |
| V8-5 | DBC | partner LP (unlocked, permanent, vesting) | three partner liquidity fields | 0, 0, all-zero | 3.2 | C3 D:371 |
| V8-6 | DBC | leftover second LP position (V3) | `fee_claimer` | creator, per-launch config | 3.1, 3.3 | C3 D:371 |
| V8-7 | DBC | leftover base tokens | `leftover_receiver` | creator | 3.1 | C3 D:371 |
| V8-8 | DBC | Token-2022 transfer fee or hook authority | instruction choice, `token_type` | `create_config`, `SplToken` | 3.1, 3.2 | C3 D:371 |
| V8-9 | DBC | token metadata authority | `token_update_authority` | creator or immutable, never partner | 3.2 | C3 D:371 |
| V8-10 | DBC | locked token vesting allocation | `locked_vesting` | all 0 | 3.2 | C3 D:371 |
| V8-11 | DBC | referral share of the protocol fee | swap `referral` account | not passed | 3.4, 3.5 | C4 D:372 |
| V8-12 | LaunchLab | platform trading fee | `fee_rate` | 0 | 4.2 | C3 D:371 |
| V8-13 | LaunchLab | creator trading fee on the curve | `creator_fee_rate` | 0 | 4.2 | F2 D:256 |
| V8-14 | LaunchLab | platform LP Fee Key | `migrate_nft_info` | `(0, 0, 1_000_000)` | 4.2 | C3 D:371 |
| V8-15 | LaunchLab | platform token allocation | `platform_vesting_scale` | 0 | 4.2 | C3 D:371 |
| V8-16 | LaunchLab | Token-2022 transfer-fee authority | `transfer_fee_extension_authority`; instruction choice | default; `initialize_v2` | 4.1, 4.4 | C3 D:371 |
| V8-17 | LaunchLab | post-graduation CPMM creator fee redirect | `platform_cp_creator` | default | 4.3 | C3 D:371 |
| V8-18 | LaunchLab | referral fee on each trade | `share_fee_rate` | 0 on all four trade instructions | 4.6 | F2 D:256; C4 D:372 |
| V8-19 | LaunchLab | silent fallback to a fee-charging platform | `platform_config` | Bark's pinned PlatformConfig; SDK default refused | 4.5 | C3 D:371 |
| V8-20 | LaunchLab | later admin change of any row above | `update_platform_config` | not sent for these fields without Charlie's sign-off | 4.3 | F-all D:266 |

Claims: with every row above at its required value, nothing accrues to Bark. Claim charges are 0 in the zero-fee profile (F10, D:264). The creator's DBC trading-fee and surplus claims are real and must be claimable, not stranded (O5, D:323).

## 6. Disclosed venue costs (mainnet, zero Bark share)

Values from MR §6 and the sections it cites. Every row is a disclosure under F2 (D:256); an unread value is "unknown" under F5 (D:259). "observed" carries the read date and slot; the read is one point in time and every venue fee except DBC's per-config fees can change (M5). The product reads each fee live at quote time (section 7) and shows these rows only as the expected shape.

### 6.1 Meteora DBC → DAMM v2

| Cost | Value | State | Recipient | Source |
| --- | --- | --- | --- | --- |
| curve trading fee | 0.25% per buy and sell | from source (`MIN_FEE_NUMERATOR`), consistent with the census: 0 of 42,976 current-version configs below it, observed 2026-12-10, slot 479601136 | – | MR §2.1; DBC:constants.rs:88-89 |
| curve: to Meteora | 0.05% (20%); 0.04% if a referral account is passed | 20.000% observed on pool `11Vg7fgd5LCmEkfcssTdigicnRu36VKET2wjCpxaes`, 2026-12-10, slot 479602041 | Meteora | MR §2.3 |
| curve: to creator | 0.20% (80% × 100) | from source; shown as "creator fee 0.20% (venue minimum)" | creator | DBC:state/config.rs:1206-1225; K2 D:387 |
| curve: to Bark | 0 | requirement (V8-1) | – | F1 D:255 |
| graduation surplus | 20% Meteora, 80% creator | from source | Meteora, creator | DBC:constants.rs:47; F6 D:260 |
| protocol liquidity migration fee | 0.2% of migrating base and quote | from source and docs; **not in any account, not observed** | Meteora | DBC:constants.rs:114; MR §6, M10 |
| partner and creator migration fee | 0 | requirement (V8-4) | – | F6 D:260 |
| DAMM v2 trading fee after graduation | 0.10%, dynamic fee off | observed on migrated pool `FP8T1SU1FcMN1yPSEGhwyaZBvqEbfsQSJaur9EuyRSPD`, 2026-12-10, slot 479602046 | 0.02% Meteora, 0.08% LP position owners (the creator, plus any V3 leftover owner) | MR §3; Money 12 A D:728 |
| DAMM v2 fee changes | an operator can re-set a pool fee up to 10% | from source | – | MR §3 (`damm-v2@bc7c433f` `constants.rs:108`) |
| network signature, priority fee, rent | per transaction and account | read per transaction; priority fee plus tip bounded by Money 15 | Solana | Money 15 A D:851 |

### 6.2 Raydium LaunchLab → CPMM

| Cost | Value | State | Recipient | Source |
| --- | --- | --- | --- | --- |
| curve protocol fee (`trade_fee_rate`) | 0.25% (2500 / 1e6) | observed on all 686 GlobalConfigs incl. `6s1xP3…`, 2026-12-10, slot 479600086 | Raydium (`protocol_fee_owner`) | MR §4.1, M1 |
| curve platform fee | 0 | requirement (V8-12) on Bark's platform | – | C3 D:371 |
| curve creator fee | 0 | requirement (V8-13) | – | F2 D:256 |
| curve referral fee | 0 | requirement (V8-18) | – | C4 D:372 |
| curve: to Bark | 0 | requirement | – | F1 D:255 |
| graduation `migrate_fee` | 0 | observed on all 686 GlobalConfigs, 2026-12-10, slot 479600086 | Raydium | MR §4.1 |
| CPMM `create_pool_fee` | 0.15 SOL | observed on all 26 AmmConfigs, 2026-12-10, slot 479600094 | Raydium | MR §5.1 |
| who pays `create_pool_fee` at graduation | **unknown** | not read (MR M10); `migrate_to_cpswap` names a `payer` and a `cpswap_create_pool_fee` account (LL-IDL) | – | MR §6, M10 |
| LP after graduation | 100% burned; LP fees unclaimable | requirement (V8-14); docs only for the burn effect | nobody | VC §2.5 |
| CPMM trade fee after graduation (idx 0) | 0.25% | observed `D4FPEr…`, 2026-12-10, slot 479600094 | Raydium 0.04% (protocol 0.03%, fund 0.01%); LP 0.21% stays in the pool | MR §5.1, §6 |
| CPMM creator fee after graduation (idx 0) | 0.05% (added on top) | observed `D4FPEr…`, 2026-12-10, slot 479600094; enabled on graduated pool `DBJ2px…`, slot 479600822 | creator 0.0475% net, protocol keeps 0.0025% at collection | MR §5, M2 |
| AMM v4 graduation fees | **unknown** | not read; AMM v4 path refused (section 4.4) | – | MR M10 |
| network signature, priority fee, rent | per transaction and account | read per transaction; bounded by Money 15 | Solana | Money 15 A D:851 |

Devnet values differ (LD §2–5: same 0.25% curve fee, but devnet CPMM creator fee ≥ 0.25%). A devnet rehearsal shows the devnet values it reads, never the mainnet rows above.

## 7. Live reads and decoder pins

### 7.1 Every venue fee is read live (L6, M5)

| Fee | Why it can change | Rule | Source |
| --- | --- | --- | --- |
| LaunchLab `GlobalConfig.trade_fee_rate`, `migrate_fee` | `UpdateConfig` by the program admin, any time (docs only) | read at quote time; "unknown" if unread | LD L6; MR M5 |
| LaunchLab `PlatformConfig` fee fields | `update_platform_config` by the platform admin | read at quote time and checked against section 4 (section 4.5) | LL-IDL; MR M5 |
| CPMM `AmmConfig` rates, `creator_fee_share_rate`; per-creator `CreatorFeeShare` | `update_amm_config`; per-creator override | read at quote time | MR §5.3, M5 |
| DAMM v2 pool fee | operator `update_pool_fees`, up to 10% | read from the pool at quote time | MR §3, M5 |
| DBC config fees | no update instruction exists | read from the pool's own config (legacy configs below the floor exist) | MR §2.1, M3, M5 |

Never store a venue fee as a constant. A fee that cannot be read shows as "unknown" and the quote states it; it is never shown as 0 bps (F5, D:259). Program-change detection pauses the venue (6 Dec #4, D:38).

### 7.2 Decoder pins (L7, M7)

| Program | Pin | State | Source |
| --- | --- | --- | --- |
| LaunchLab (mainnet) | deployed IDL JSON sha256 `ce2ea0da307b65ddbbb22f7c0621a30414e1ccca0a058811e6f8831c7d7771db` | observed 2026-12-10, slot 479599762 | MR §1 |
| LaunchLab (devnet) | deployed IDL JSON sha256 `90d07f96b2322317d7810e8f6559812dce1cace2ca31afb8a13fab3cd3bd5830` | observed 2026-12-09, slot 531268791 (LD §1); re-read 2026-12-12, slot 532170401, same digest | LD §1; this spec |
| LaunchLab | **not** the published `raydium-idl@e7e0c96f`: it lags the deployed program (retired fields and instructions) | – | VC V7; LD L7 |
| DBC | decode from source or the SDK pin, **never** from the on-chain IDL: the on-chain IDL reads 0.1.10 and lacks the `version` field, while mainnet holds 0.2.2+ configs | observed 2026-12-10 (IDL slot 479599755) | MR §1, M7 |
| DAMM v2 | deployed IDL JSON sha256 `0a46fba854959a8f64c0b052a2656e163c1b61751b8e91cfa4b584bf17c0f6d3` | observed 2026-12-10, slot 479599757 | MR §1 |
| CPMM | no on-chain IDL account; decode from `raydium-cp-swap@3d691227` source layout | observed (null account), 2026-12-10, slot 479599765 | MR §1 |
| all four | program deploy slot and upgrade authority as the change baseline (executable hash **unknown**, not read) | observed 2026-12-10 | MR §1, M6 |

These pins serve the program-change rule (6 Dec #4, D:38). The two LaunchLab digests differ by cluster. A decoder pins one digest per cluster and refuses an IDL whose digest does not match.

## 8. Gates

| Gate | Rule | Decision |
| --- | --- | --- |
| DBC invocation | DBC is the default **only after the legal team confirms that invoking the deployed program is allowed** (no code copied). Until then every DBC step is `blocked (decision)`, the V3 localnet proof waits, and the DEVNET-E2E-REHEARSAL OD3 stays open. If legal says no, LaunchLab becomes the default. | Money 1 A D:495; R1–R5 D:267; B9 D:304; 6 Dec #6 D:40 |
| Mainnet configs | Creating a DBC config or a LaunchLab PlatformConfig on mainnet needs a Bark key. Out of scope until the outside security audit and Charlie's approval. Mainnet reads only under `BARK_MAINNET_READ=1`. | 7 Dec 16:44 #2 D:74; Q8 (a) D:163; CLAUDE.md "Money, keys and networks" |
| Devnet rehearsal | The devnet profile is configuration only: 0% Bark fees, ≤ 1.5 SOL per run, ≤ 0.5 SOL per transaction, 2.0 SOL floor, plan file approved by digest, devnet-scaled graduation target ≤ 0.5 SOL labelled "devnet-scaled: not Config A", zero-amount claim drill. Charlie signs off before the first `--send`. | R1–R5 D:267; R6–R11 D:268; Q13 (a) D:168 |
| Fee code | Implementing these profiles in code is fee code: CRITICAL review and Charlie's merge as sign-off. Until then no item changes a fee amount, rate or split. | F-all D:266; M10 D:442 |
| Venue change | A detected program change, an IDL digest mismatch, or a pinned PlatformConfig mismatch pauses that venue and shows it as "unavailable". | 6 Dec #4 D:38 |

## 9. Unverified and unknown (kept open)

| Item | State | Closes with |
| --- | --- | --- |
| Size of the DBC V3 leftover position; whether it is ever 0 | **unmeasured** | localnet proof after the B9 invocation answer (section 3.3) |
| Recipient of DBC `locked_vesting` tokens | **unverified** in this spec | read of the vesting-escrow creation before any non-zero use |
| LaunchLab program behaviour (0 accepted, burn effect, `creator_scale` must be 0, `platform_cp_creator` recipient rule, `UpdateConfig` semantics) | observed on devnet or docs only; **unverified in source** (source unavailable) | none possible while source is not public; keep live checks |
| LaunchLab field and instruction lists (sections 4.1–4.6, V8-12…V8-20, 6.2 `migrate_to_cpswap` payer note) on mainnet | taken from the devnet IDL `90d07f96…`; **unverified against the mainnet IDL `ce2ea0da…`** (MR §1; LD L7) | re-diff every field and instruction list, and re-check V8-12…V8-20 for a missing take, against the mainnet deployed IDL before any mainnet profile |
| Who pays CPMM `create_pool_fee` at a LaunchLab graduation | **unknown** | proposed `res-launchlab-graduation-create-fee-payer` (MR next steps) |
| AMM v4 post-graduation fees | **unknown** | not needed while AMM v4 is refused |
| DBC 0.2% protocol migration fee | from source and docs; **not observed** | cannot be read from an account |
| Program executable hashes; whether upgrade authorities are multisigs | **unknown** | `programs-mainnet-baseline` (MR next steps) |
| `CreatorFeeShare` overrides on CPMM | **unknown** | live read at quote time |
| Whether pre-0.1.7 DBC pools still trade below 0.25% | **unknown** (MR M3) | live per-pool fee read |

## 10. For the implementation item

The later CRITICAL item (after the import, in BLOOM) builds, from this spec and nothing else:

1. A zero-Bark profile per venue holding exactly the required values of sections 3 and 4, with every V8 row as a fail-closed check before a launch is admitted.
2. Live fee reads with "unknown" states (section 7.1), decoders pinned as in section 7.2, and the pinned PlatformConfig check (section 4.5).
3. Disclosure rows shaped as in section 6, with the read slot and time on every value.
4. Separately written test-only money checks for V8-1 to V8-20, and for "unknown" never rendering as 0.

It changes no fee amount, rate or split beyond what this spec names, and it needs Charlie's sign-off by merge (F-all D:266).
