# F6 Meteora executable and IDL comparison

**G7 is open.** Zero of the 74 pinned SDK instruction discriminators occurred as contiguous eight-byte strings in the two observed ProgramData payloads. Both deploy slots, payload hashes and upgrade authorities agree with A08. Instruction log labels found in A08 and missing byte strings in this scan are compatible. Neither observation establishes dispatch semantics.

The [recorded devnet observation](../../packages/frontier-solana/test/fixtures/recorded/devnet/meteora-probe.2026-12-05.json) contains the ordered arguments, account roles, recursive type fingerprints, account-field comparisons and per-instruction verdicts. Capture time was `2026-12-05T11:07:01.574Z`. Each program has one finalized bank context for its program, ProgramData and canonical IDL.

| Program | SDK / bundled IDL | Published IDL | Deploy slot | Read slot | Shared unknown | SDK-only | IDL-only | Bound |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| @meteora-ag/cp-amm-sdk | 1.5.1 / 0.2.5 | 0.2.1 | 503166267 | 529723125 | 37 | 2 | 2 | 0 |
| @meteora-ag/dynamic-bonding-curve-sdk | 2.0.1 / 0.2.2 | 0.2.0 | 508712305 | 529723127 | 32 | 3 | 2 | 0 |

SHA-256 digests use Base64 throughout the table and fixture. Instruction discriminators use hex.

| Evidence | DAMM v2 | DBC |
| --- | --- | --- |
| Executable address | `cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG` | `dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN` |
| ProgramData address | `AUh8bm2XsMfex3KjYGcM3G4uBqUNSDw6HEhWaWMYnyPH` | `HUfnSSiJxgspQm6C1rkqv6L3XgVtn7AESApgCQpCXCYh` |
| Executable SHA-256 | `gruTdZIbuAB1Uctl+cpDsZFZdJbMmSKSZGizZnEIHsI=` | `Xt922XKrrzVQSNtdkAO8TfqEPNmKX5N4VDDaw3FnitM=` |
| Canonical IDL account | `AttDGqRuUVMnkSBwxEEBGcG4PBoXscEFhzUyQiSvSUtU` | `GjDv9cL7q4cRCNhLe9WbVnAcHqCoa4x1XDphiFsQu6TC` |
| Inflated IDL SHA-256 | `BCW1CZv+Y2BsTtizDMJuq+wAoHENiF+HpvhjaD4sBZc=` | `fR+3WJ7KVJxnkTMWdJLEaUlLW4bCIio8i4Uhqx84lKw=` |
| SDK IDL source SHA-256 | `f15fXpyrV80ghXXcUzWWdlUOQe4MGfyCJWD+EGL9OsU=` | `YwNbmkoEtqf4+5+Bd4J1BJwSmnDW+L9uCIZlFs89pMw=` |

## Reproduce the observation

From the repository root, build the workspace and obtain the exact npm archives. The probe verifies each archive's SHA-512, package name and version, MIT manifest and notice, source-map path and raw IDL SHA-256 against the existing provenance pins before comparing. The SDKs serve as data inputs.

```sh
dir=$(mktemp -d)
npm pack --ignore-scripts --pack-destination "$dir" @meteora-ag/cp-amm-sdk@1.5.1 @meteora-ag/dynamic-bonding-curve-sdk@2.0.1
BARK_FRONTIER_PROFILE=devnet BARK_FRONTIER_F06=devnet node scripts/frontier/meteora-probe.mjs "$dir"
node --test scripts/frontier/meteora-diff*.test.mjs
```

The fixed devnet endpoint must return the pinned genesis hash. For each program a finalized `getMultipleAccounts` response must link the upgradeable loader's executable to its derived ProgramData address. The payload digest covers every byte after the 45-byte header, including allocation padding. Both programs reported upgrade authority `DHLXnJdACTY83yKwnUkeoDjqi4QBbsYGa1v8tJL76ViX`. The IDL read uses the canonical Program Metadata PDA with the program address, empty authority seed and zero-padded 16-byte `idl` seed. The probe validates owner, target, canonical header and inline encoding, then hashes the complete account and separately the inflated JSON bytes. Each completed run atomically replaces that day's report. There is no signing or transaction interface.

## Instruction evidence

For each name in the union, the probe derives the first eight SHA-256 bytes of `global:<name>`, checks the declared discriminators and searches the payload for each SDK-declared discriminator. The fixture stores both signatures. Ordered role fingerprints include every IDL constraint except documentation. Argument comparison includes recursively referenced type definitions, with array order preserved. Object keys are sorted and documentation is excluded from structural comparisons. A one-sided name retains its side regardless of byte presence. A shared row earns the report label `bound` only with a byte hit, matching derived and declared discriminators, arguments, recursive types and roles. Every other shared row is `unknown`. Even a positive hit could be incidental and cannot prove argument decoding, privileges, account offsets or effects.

### DAMM v2

| Instruction | Derived discriminator (hex) | Argument / account comparison | Status |
| --- | --- | --- | --- |
| `add_liquidity` | `b59d59438fb63448` | role list or constraints differ | unknown |
| `claim_position_fee` | `b4269a118521a2d3` | role list or constraints differ | unknown |
| `claim_protocol_fee` | `a5e4853063f9ff21` | — | idl-only |
| `claim_protocol_fee2` | `ebc23645410aec70` | same | unknown |
| `claim_reward` | `955fb5f25e5a9ea2` | role list or constraints differ | unknown |
| `close_config` | `9109489d5f7d3d55` | same | unknown |
| `close_operator_account` | `ab09d54a7817031d` | same | unknown |
| `close_position` | `7b86510031446262` | same | unknown |
| `close_token_badge` | `6c92566eb3fe0a68` | same | unknown |
| `create_config` | `c9cff3724b6f2fbd` | argument type closure differs | unknown |
| `create_dynamic_config` | `51fb7a4e4239d052` | argument type closure differs | unknown |
| `create_operator_account` | `dd40f695f099e5a3` | same | unknown |
| `create_position` | `30d7c59960cbb485` | same | unknown |
| `create_token_badge` | `58ce005b3caf9776` | same | unknown |
| `dummy_ix` | `ea5fb0b9072a239f` | same | unknown |
| `fix_config_fee_params` | `261ed851fab1f3fe` | same | unknown |
| `fix_pool_fee_params` | `846251c42c3a78c1` | same | unknown |
| `fix_pool_layout_version` | `a69e452351a7c8d7` | same | unknown |
| `fund_reward` | `bc32f9a55d97263f` | same | unknown |
| `initialize_customizable_pool` | `14a1f118bdddb402` | same | unknown |
| `initialize_pool` | `5fb40aac54aee828` | same | unknown |
| `initialize_pool_with_dynamic_config` | `955248c5fdfc440f` | same | unknown |
| `initialize_reward` | `5f87c0c4f281e644` | same | unknown |
| `lock_inner_position` | `481331cc127a175a` | role list or constraints differ | unknown |
| `lock_position` | `e33e02fcf70aabb9` | role list or constraints differ | unknown |
| `permanent_lock_position` | `a5b07d06e7abbad5` | role list or constraints differ | unknown |
| `refresh_vesting` | `095ed80e74ccf700` | same | unknown |
| `remove_all_liquidity` | `0a333d2370691855` | role list or constraints differ | unknown |
| `remove_liquidity` | `5055d14818ceb16c` | role list or constraints differ | unknown |
| `set_pool_status` | `705787df53cc8435` | same | unknown |
| `split_position` | `acf1dd8aa11dfd2a` | same | unknown |
| `split_position2` | `dd93e4cf8cd41177` | same | unknown |
| `swap` | `f8c69e91e17587c8` | same | unknown |
| `swap2` | `414b3f4ceb5b5b88` | same | unknown |
| `update_delegate_permission` | `afa5384000fb592f` | — | sdk-only |
| `update_pool_fees` | `76d9cbb33c084659` | same | unknown |
| `update_reward_duration` | `8aaec4a9d5ebfe6b` | same | unknown |
| `update_reward_funder` | `d31c3020d7a02317` | same | unknown |
| `withdraw_dead_liquidity_reward` | `7963e05bb20e1684` | — | sdk-only |
| `withdraw_ineligible_reward` | `94ce2ac3f7316708` | same | unknown |
| `zap_protocol_fee` | `d59bbb2238b65bf0` | — | idl-only |

### DBC

| Instruction | Derived discriminator (hex) | Argument / account comparison | Status |
| --- | --- | --- | --- |
| `claim_creator_trading_fee` | `52dcfabd03556b2d` | same | unknown |
| `claim_creator_trading_fee2` | `eef7d55e6e91588e` | same | unknown |
| `claim_partner_pool_creation_fee` | `faee1a048b0a65f8` | same | unknown |
| `claim_protocol_fee` | `a5e4853063f9ff21` | — | idl-only |
| `claim_protocol_fee2` | `ebc23645410aec70` | same | unknown |
| `claim_protocol_pool_creation_fee` | `72cd53bcf0991936` | same | unknown |
| `claim_trading_fee` | `08ec5931987db151` | same | unknown |
| `claim_trading_fee2` | `54bf473209a237c1` | same | unknown |
| `close_claim_protocol_fee_operator` | `082957235030791a` | same | unknown |
| `close_operator_account` | `ab09d54a7817031d` | same | unknown |
| `close_token_badge` | `6c92566eb3fe0a68` | — | sdk-only |
| `create_config` | `c9cff3724b6f2fbd` | same | unknown |
| `create_config2` | `09ca18cb8fd4fc51` | — | sdk-only |
| `create_config_with_transfer_hook` | `d825013958e21929` | same | unknown |
| `create_locker` | `a75a899a4b2f1154` | same | unknown |
| `create_operator_account` | `dd40f695f099e5a3` | same | unknown |
| `create_partner_metadata` | `c0a8eabfbce2e3ff` | same | unknown |
| `create_token_badge` | `58ce005b3caf9776` | — | sdk-only |
| `create_virtual_pool_metadata` | `2d61bb67fe6d7c86` | same | unknown |
| `creator_withdraw_surplus` | `a50389071c864c50` | same | unknown |
| `initialize_virtual_pool_with_spl_token` | `8c55d7b06636684f` | same | unknown |
| `initialize_virtual_pool_with_token2022` | `a976334e916edc9b` | same | unknown |
| `initialize_virtual_pool_with_token2022_transfer_hook` | `b60de9b12a918702` | same | unknown |
| `migrate_meteora_damm` | `1b013016b43f76d9` | same | unknown |
| `migrate_meteora_damm_claim_lp_token` | `8b85021e5b917f9a` | same | unknown |
| `migrate_meteora_damm_lock_lp_token` | `b137ee9dfb58a52a` | same | unknown |
| `migration_damm_v2` | `9ca9e66735e45040` | same | unknown |
| `migration_damm_v2_create_metadata` | `6dbd1324c3b7de52` | same | unknown |
| `migration_meteora_damm_create_metadata` | `2f5e7e73dde2c285` | same | unknown |
| `partner_withdraw_surplus` | `a8ad4864c962265c` | same | unknown |
| `swap` | `f8c69e91e17587c8` | same | unknown |
| `swap2` | `414b3f4ceb5b5b88` | same | unknown |
| `swap2_with_transfer_hook` | `b75d992818e6c297` | same | unknown |
| `transfer_pool_creator` | `1407a9213a93a621` | same | unknown |
| `withdraw_leftover` | `14c6caedebf3b742` | same | unknown |
| `withdraw_migration_fee` | `ed8e2d178106dea2` | same | unknown |
| `zap_protocol_fee` | `d59bbb2238b65bf0` | — | idl-only |

## Account layouts

| Program | Account | Structural result |
| --- | --- | --- |
| DAMM v2 | `Config` | Changed definitions in `Config` |
| DAMM v2 | `Pool` | Changed definitions in `Pool`, `RewardInfo` |
| DAMM v2 | `Position` | Changed definitions in `Position` |
| DBC | `ConfigWithTransferHook` | Changed definitions in `PoolConfig` |
| DBC | `PoolConfig` | Changed definitions in `PoolConfig` |
| DBC | `TransferHookPool` | Same discriminator and recursive layout |
| DBC | `VirtualPool` | Same discriminator and recursive layout |
| DBC | `VirtualPoolMetadata` | Same discriminator and recursive layout |

The DBC SDK names transfer-fee fields in PoolConfig where the published layout includes padding. DAMM v2 names a config permission and a position delegate permission where the published layouts include padding. The pool and nested reward structures also differ. Field identity, order, representation and nested type fingerprints are compared. Equal byte widths alone cannot resolve the meaning of repurposed padding.

DBC pool state references base and quote vaults. DAMM v2 pool state references token A and B vaults and a reward vault. Both sides declare the corresponding public-key fields. The recorded vault reference list also includes named config and whitelist references. Neither venue IDL defines the external token-account layouts for these references. DBC's IDLs declare no position account. These comparisons establish neither a vault's actual owner, mint, extension set or authority nor a live position's layout. Action-specific pause permission is also unresolved.

## Questions for the independent G7 reviewer

1. Can an independent finalized devnet read reproduce both loader links, deploy slots, authorities, canonical IDL hashes and executable hashes? Which changes invalidate a binding?
2. Which independent, licence-permitted evidence ties each proposed action to dispatch, exact ordered argument encodings and account privileges in these payloads, especially `create_config2`, `update_delegate_permission` and the published-only fee actions?
3. Which versioned account samples and independent decoding vectors establish the config, pool, position and external vault layouts, including nested reward information, token-program extensions and reserved fields?
4. Which evidence establishes per-action pause state, role checks and effects? Which actions must keep returning `UnqualifiedDeployment`? Record the reviewer identity, approved scope and expiry or upgrade conditions before any binding.

The source boundary and SDK pins come from [F6 §3.1](meteora-raydium-transactions.md#31-meteora-permitted-sdks-and-abi). The full BR-2026-12-01-016 text was unavailable. The recon prompt index records its SDK-only licensing restriction. The published side is measured from public devnet account data. The report retains structural observations and hashes. The executable, full published IDLs and SDK implementations are absent from the fixture.
