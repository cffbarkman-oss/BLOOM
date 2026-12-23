# Venue fee configs: the launch venues' fee accounts, read live and never stored

**Confidence:** VERIFIED (DBC, DAMM v2 and CPMM source layouts) / OBSERVED (seven finalized devnet accounts) / UNVERIFIED (LaunchLab, which has no public source, and all of mainnet).

## What it is

The launch venues keep their fees in on-chain accounts. An admin or an operator can change most of them at any time. So Bark reads every venue fee live, at quote time, and never keeps one as a constant (LAUNCH-VENUE-ZERO-FEE-PROFILE.md section 7.1). A fee that was not read shows as "unknown", never as 0 bps (F5). A fee that the read account does not hold shows as "unavailable", also never as 0 bps.

The module packages/venues/src/venue-fee-configs.ts decodes six account kinds from bytes that a caller already fetched. It holds no venue fee value. It has no endpoint, no environment read and no default network. It never sends a transaction and needs no key.

| Kind | Account | Bytes | Discriminator | Layout |
| --- | --- | --- | --- | --- |
| `dbc-pool-config` | Meteora DBC PoolConfig | 1,048 | `1a6c0e7b74e6812b` | DBC:state/config.rs:585-681 |
| `damm-v2-config` | Meteora DAMM v2 Config | 328 | `9b0caae01efacc82` | DAMM:state/config.rs:182-209 |
| `damm-v2-pool` | Meteora DAMM v2 Pool | 1,112 | `f19a6d0411b16dbc` | DAMM:state/pool.rs:110-185 |
| `launchlab-global-config` | Raydium LaunchLab GlobalConfig | 371 | `95089ccaa0fcb0d9` | LL-IDL |
| `launchlab-platform-config` | Raydium LaunchLab PlatformConfig | 944 | `a04e8000f853e6a0` | LL-IDL |
| `cpmm-amm-config` | Raydium CPMM AmmConfig | 236 | `daf42168cbcb2b6f` | CPMM:states/config.rs:8-39 |

Sizes include the 8 discriminator bytes. A discriminator is the first 8 bytes of sha256("account:" + account name). It names an account type, not a program. The caller therefore checks the owner program before it decodes.

## Sources

The citation keys follow the zero-fee profile spec (its section 0.1). All of it is reference reading only. No venue code is copied.

- **DBC:** Meteora's DBC program source at commit 4d8f638b, under programs/dynamic-bonding-curve/src/. The on-chain DBC IDL is never used. It reads 0.1.10 and lacks the `version` field (spec section 7.2).
- **DAMM:** damm-v2@bc7c433f, under programs/cp-amm/src/.
- **LL-IDL:** the deployed devnet LaunchLab IDL (raydium_launchpad 0.2.0, JSON sha256 `90d07f96…`). LaunchLab program source is not public.
- **CPMM:** raydium-cp-swap@3d691227, under programs/cp-swap/src/. CPMM has no on-chain IDL account.

The synthetic fixture walks every layout a second time, apart from the decoder. For DBC it uses the IDL in DBC SDK 2.0.1 (`63035b9a…`). For DAMM v2 it uses the IDL shipped in cp-amm SDK 1.5.1 (`7f5e5f5e…`). LaunchLab comes from LL-IDL and CPMM from config.rs. The offset probes in the tests start from that walk.

## Fields read

Offsets are absolute and include the discriminator. Meteora fee numerators are over 1,000,000,000. LaunchLab and CPMM rates and scales are over 1,000,000. A percent field counts out of 100 and a bps field out of 10,000. Creation and migration fees are in lamports. Numbers come back as bigints, and enum or flag bytes as small numbers.

### DBC PoolConfig

| Field | Offset | Type | Meaning | DBC:state/config.rs |
| --- | --- | --- | --- | --- |
| feeClaimer | 40 | address | partner that claims the partner share | 589 |
| baseFee.cliffFeeNumerator | 104 | u64 | starting base fee | 236 |
| baseFee.secondFactor | 112 | u64 | period frequency, or the limiter duration in mode 2 | 239 |
| baseFee.thirdFactor | 120 | u64 | reduction factor, or the reference amount in mode 2 | 240 |
| baseFee.firstFactor | 128 | u16 | number of periods, or the fee increment in mode 2 | 241 |
| baseFee.baseFeeMode | 130 | u8 | 0 linear, 1 exponential, 2 rate limiter | 60-67, 242 |
| dynamicFee | 136 | block | see the dynamic-fee block below | 295-305 |
| collectFeeMode | 232 | u8 | 0 quote token, 1 output token | 611 |
| migrationFeeOption | 243 | u8 | 0 to 5 fixed DAMM tiers, 6 Customizable | 544-552, 633 |
| creatorTradingFeePercentage | 245 | u8 | creator part of the non-protocol trading fee | 637 |
| migrationFeePercentage | 247 | u8 | part of the quote amount taken at migration | 641 |
| creatorMigrationFeePercentage | 248 | u8 | creator part of that migration fee | 643 |
| migratedPoolFeeBps | 362 | u16 | base fee of the migrated pool, option 6 | 664 |
| poolCreationFee | 368 | u64 | lamports | 670 |

### DAMM v2 Config and Pool

| Field | Config | Pool | Type | Meaning | Source |
| --- | --- | --- | --- | --- | --- |
| baseFee | 72 | 8 | block | see the base-fee block below | DAMM:state/config.rs:41; state/fee.rs:70 |
| dynamicFee | 104 | 56 | block | see the dynamic-fee block below | config.rs:144-152; fee.rs:243-251 |
| protocolFeePercent | 152 | 48 | u8 | protocol part of the trading fee | config.rs:43; fee.rs:76 |
| referralFeePercent | 154 | 50 | u8 | referrer part of the protocol fee | config.rs:45; fee.rs:80 |
| compoundingFeeBps | 158 | 54 | u16 | non-zero only with collect mode 2 | config.rs:48; fee.rs:84 |
| collectFeeMode | 201 | 484 | u8 | 0 both tokens, 1 token B only, 2 compounding | config.rs:192; pool.rs:49-57, 154 |
| configType | 202 | none | u8 | 0 static, 1 dynamic (pools hold the fees; see States) | config.rs:30-36, 194 |
| feeVersion | none | 486 | u8 | total fee cap: 0 at 50%, 1 at 99% | pool.rs:158; constants.rs:143-149 |

The DAMM v2 base-fee block is 32 bytes. Its cliffFeeNumerator (u64 at +0) and baseFeeMode (u8 at +8) sit in the same place in every mode (DAMM:base_fee/base_fee_serde.rs:37). The rest depends on the mode:

| Mode | +14 | +16 | +20 | +24 | DAMM:base_fee/ |
| --- | --- | --- | --- | --- | --- |
| 0, 1 time scheduler | numberOfPeriod u16 | periodFrequency u64 | (inside +16) | reductionFactor u64 | fee_time_scheduler.rs:53-60 |
| 2 rate limiter, deprecated | feeIncrementBps u16 | maxLimiterDuration u32 | maxFeeBps u32 | referenceAmount u64 | fee_rate_limiter.rs:53-61 |
| 3, 4 market-cap scheduler | numberOfPeriod u16 | sqrtPriceStepBps u32 | schedulerExpirationDuration u32 | reductionFactor u64 | fee_market_cap_scheduler.rs:56-64 |

Mode 2 is deprecated. No new config or pool can choose it (DAMM:params/fee_parameters.rs:38-41, instructions/initialize_pool/ix_initialize_pool.rs:219). An existing pool in this mode pays its cliff as a flat base fee. The limiter fields do not change it (DAMM:base_fee/fee_rate_limiter.rs:105-113). The cp-amm SDK 1.5.1 quote still applies the limiter (its src/math/poolFees/baseFee/baseFeesHandler.ts:70-99). So inside the limiter window it can quote more than the pool charges.

The dynamic-fee block has the same relative offsets in all three Meteora accounts. They are: initialized u8 at +0 (only 0 or 1), maxVolatilityAccumulator u32 at +8, variableFeeControl u32 at +12, then binStep, filterPeriod, decayPeriod and reductionFactor as u16 at +16, +18, +20 and +22.

### LaunchLab GlobalConfig and PlatformConfig

| Account | Field | Offset | Type | Meaning |
| --- | --- | --- | --- | --- |
| GlobalConfig | migrateFee | 19 | u64 | lamports charged at migration |
| GlobalConfig | tradeFeeRate | 27 | u64 | Raydium protocol rate on curve trades |
| GlobalConfig | maxShareFeeRate | 35 | u64 | highest share fee rate a trade may carry |
| PlatformConfig | platformScale | 80 | u64 | platform part of the migrated LP |
| PlatformConfig | creatorScale | 88 | u64 | creator part of the migrated LP |
| PlatformConfig | burnScale | 96 | u64 | burned part of the migrated LP |
| PlatformConfig | feeRate | 104 | u64 | platform rate on curve trades |
| PlatformConfig | cpswapConfig | 688 | address | CPMM AmmConfig used after graduation |
| PlatformConfig | creatorFeeRate | 720 | u64 | creator rate on curve trades |
| PlatformConfig | platformVestingScale | 792 | u64 | base tokens vested to the platform |
| PlatformConfig | platformCpCreator | 800 | address | CPMM creator of record at migration |

Every LaunchLab offset comes from LL-IDL. PlatformConfig bytes 112 to 688 hold the platform name, web and image text, which are not read.

### CPMM AmmConfig

| Field | Offset | Type | Meaning | CPMM:states/config.rs |
| --- | --- | --- | --- | --- |
| tradeFeeRate | 12 | u64 | trade fee rate | 16 |
| protocolFeeRate | 20 | u64 | protocol part of the trade fee | 18 |
| fundFeeRate | 28 | u64 | fund part of the trade fee | 20 |
| createPoolFee | 36 | u64 | lamports to create a pool | 22 |
| creatorFeeRate | 108 | u64 | creator fee rate | 28 |
| creatorFeeShareRate | 116 | u64 | protocol part of the creator fee | 32 |

## States

`observeVenueFees(kind, bytes, slot)` returns one reading per field.

- **observed:** the bytes were fetched and decoded. Each reading carries its value and the slot of the read. A read 0 is an observed 0, not unknown, in every account that holds the fee.
- **unavailable:** the account was read, but the fee lives in another kind of account. Only a type-1 (dynamic) DAMM v2 Config gives this state. The program writes no fee into such a config (DAMM:state/config.rs:326-336), so its fee bytes are zeros that no pool pays. Each of its fee fields then carries a reason, `readFrom: "damm-v2-pool"` and the slot, and no value. configType stays observed.
- **unknown:** there are no bytes, after a failed or missing read. Then every field of that account is unknown, never 0 (F5).
- **refused:** bytes that are not this account throw a `VenueFeeConfigError`. That covers a wrong length or discriminator, and an enum or flag byte the pinned program does not define. A bad slot or kind throws as well. The caller shows the venue as unavailable, which is not the same as unknown.

A type-1 config's fees are in each pool's own DAMM v2 Pool account. Its address is a program address derived from the config and both mints (DAMM:instructions/initialize_pool/ix_initialize_pool_with_dynamic_config.rs:76-84). The reasons say who set each value in that pool:

| Field of a type-1 Config | Reason | Where the pool's value comes from |
| --- | --- | --- |
| baseFee, dynamicFee, compoundingFeeBps, collectFeeMode | set by the pool creator | the creator's parameters (DAMM:instructions/initialize_pool/ix_initialize_pool_with_dynamic_config.rs:188-199, 240-256) |
| protocolFeePercent, referralFeePercent | set by the program for each pool | program constants (DAMM:params/fee_parameters.rs:96-97, 106-107) |

The decoder still returns the stored bytes of a type-1 config, so show fees only through `observeVenueFees`.

A decoder does not judge whether a stored rate is sensible. The quote modules refuse rates that cannot price.

## Read live, never a constant

| Fee | Why it can change | Source |
| --- | --- | --- |
| LaunchLab GlobalConfig rates | UpdateConfig by the program admin | spec section 7.1; LD L6 |
| LaunchLab PlatformConfig fees | update_platform_config by the platform admin | spec section 7.1 |
| CPMM AmmConfig rates | update_amm_config, and a per-creator CreatorFeeShare override | spec section 7.1; MR §5.3 |
| DAMM v2 pool fee | the operator's update_pool_fees, up to 10% | spec section 7.1; MR §3 |
| DBC config fees | no update instruction, but legacy configs below the floor exist | spec section 7.1; MR §2.1 |

The caller fetches each account at finalized commitment and checks its owner program. Then it passes the bytes together with the context slot of that read. The module keeps nothing between calls.

## Recorded devnet fixtures

packages/venues/test/fixtures/venue-fee-configs.devnet.json holds seven accounts. They were read on 17 Dec 2026 from the public Solana devnet RPC, keyless, with getAccountInfo at finalized commitment. Each record keeps the address, program id, slot, finality, observation time, data length and data digest. No genesis hash was read, because the item allowed getAccountInfo only. The LaunchLab and CPMM owners are devnet-only program ids, read in the same session from that endpoint.

| Fixture | Address | Slot | What it shows |
| --- | --- | --- | --- |
| launchlab-global-config-wsol | 7ZR4zD7PYfY2XxoG1Gxcy2EgEeGYrpxrwzPuwdUBssEt | 533980491 | trade fee rate 2,500 (0.25%), migrate fee 0 |
| launchlab-platform-config-zero | 8xwHxbTGBT6KcSezZCwPuGiMcQsTNoRPyT3hqJ5CwuVa | 533980497 | platform fee 0, creator fee 0, the whole LP burned |
| launchlab-platform-config-raydium-default | 2Jx4KTDrVSdWNazuGpcA8n3ZLTRGGBDxAWhuKe2Xcj2a | 533980504 | platform and creator fee 0.25% each; LP 10% creator, 90% burned |
| cpmm-amm-config-0 | 5MxLgy9oPdTC3YgkiePHqr3EoCRD9uLVYRQS2ANAs7wy | 533980509 | trade 0.25%, protocol 12%, fund 4%, creator 0.25%, pool creation fee 0.15 SOL |
| damm-v2-config-fixed-bps-25 | 7F6dnUcRuyM2TwR8myT1dYypFXpPSxqwKNSFNkxyNESd | 533980516 | static config, 25 bps cliff, dynamic fee on |
| damm-v2-config-customizable | A8gMrEPJkacWkcb3DGwtJwTe16HktSEfvwtuDh2MCtck | 533980523 | dynamic config: fee bytes 0, fee fields read unavailable |
| damm-v2-pool-wsol-usdc-customizable | 7GaMagsYRFmTur6ZpNYv3P2V1z6aa31jqoTmzuVR2PPp | 533980529 | 10 bps cliff, dynamic fee on, fee version 0 |

The LaunchLab IDL account 3n9vvtNVMutbyHgyWVHhRxN71dNiF6xySpXH6RwWe4hq was read at slot 533978513. Its inflated JSON digest equals LL-IDL. The two PlatformConfig records store zero bytes over the name, web and image text, which is a third party's text. Each keeps the original digest next to the stored one.

## Synthetic DBC buffers

No DBC PoolConfig is recorded, because on devnet an address-only read cannot find one. So packages/venues/test/fixtures/venue-fee-configs.synthetic.json builds three DBC buffers, each labelled synthetic. Two carry the values MR §2.2 states for the mainnet configs 48yNN4… and 13Q8Ba…. Every field the report leaves out is 0 there. The third gives every decoded field its own non-zero value. These bytes are built in the fixture and not read from any chain.

## Not read here

- The owner program of the account: the caller checks it.
- A pool creator's CreatorFeeShare account on CPMM, which overrides creatorFeeShareRate.
- DBC transfer_fee_basis_points (DBC:state/config.rs:599). The live base-mint transfer fee is in the mint, which readToken2022Mint in packages/solana reads.
- DBC migrated-pool fields other than migratedPoolFeeBps (DBC:state/config.rs:660-672). They are the collect mode, dynamic fee, base fee mode, first-swap flag, compounding fee and scheduler bytes. So migratedPoolFeeBps alone is not the whole fee of the pool after migration. After migration, read the DAMM v2 Pool.
- The DBC protocol shares are program constants, not account fields. DBC's old protocol and referral slot is a tombstone (DBC:state/config.rs:609).
- The live volatility state of a Meteora pool, and the LaunchLab platform text.
- Program-change and IDL-digest detection (6 Dec #4). The decoders check the account shape, not the program version.

## Unverified

- LaunchLab: the program source is not public. Its offsets rest on the devnet deployed IDL and the recorded devnet bytes only. The mainnet IDL (`ce2ea0da…`) has a different digest, and it is not diffed here.
- DBC: no real PoolConfig account is decoded in this repo. Its offsets come from the program source and the SDK IDL, and the buffers are synthetic.
- Mainnet: no mainnet account was read for this page.
- The module is not exported from packages/venues/src/index.ts yet. The package exports only its index. Until then no other package can import the module.

## Tests

The subtests run inside AUD-144 in packages/venues/test/decoder-validation.synthetic.test.ts. They check:

- every size and discriminator against sha256("account:" + name);
- each field of the seven recorded devnet accounts against values that were read separately from the bytes;
- one sentinel per field at its own offset, with every other field left unchanged;
- noise outside the fee fields, which changes no reading;
- the DAMM v2 rate-limiter and market-cap scheduler blocks;
- the synthetic DBC buffers rebuilt from the report values;
- refusal of a wrong length, discriminator, enum byte or input type;
- unknown for undefined bytes, and the slot on every observed reading.

packages/venues/test/venue-fee-configs-type1.synthetic.test.ts checks the dynamic-config rule on its own:

- the recorded dynamic config reads unavailable, never an observed 0;
- under type 1, the static config's 25 bps fee bytes read unavailable too;
- the recorded static config reads observed as before, and so do zero fee bytes under type 0;
- undefined type bytes, bad slots and short bytes are refused;
- missing bytes read unknown, with no reason or pointer;
- readFrom leads to the recorded DAMM v2 Pool, where every withheld field is observed;
- among all ten fixtures, only the dynamic config reads unavailable.

Each check names the mutation that would make it fail.
