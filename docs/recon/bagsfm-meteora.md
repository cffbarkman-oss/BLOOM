# bags.fm on Meteora: what it is and what we rebuilt

**Confidence:** VERIFIED (IDLs and program ids) / OBSERVED (swap shapes from live transactions).

## What it does

bags.fm is a launchpad and trading front end. Every trade it shows runs on one of two public
Meteora programs: DAMM v2 for the AMM, and Dynamic Bonding Curve for launches that have not
graduated.

## How it works

| Item | Value | Evidence |
| --- | --- | --- |
| DAMM v2 program | cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG | MeteoraAg/damm-v2 Anchor.toml; idls/damm_v2.json in MeteoraAg/dynamic-bonding-curve |
| DBC program | dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN | MeteoraAg/dynamic-bonding-curve Anchor.toml |
| DAMM v2 IDL | cp_amm 0.2.5, accounts Pool/Position/Config | idls/damm_v2.json |
| DBC IDL | dynamic_bonding_curve 0.1.6, accounts VirtualPool/PoolConfig | scripts/idl/release_0.1.6.json |
| swap discriminator | f8c69e91e17587c8, shared by both programs | both IDLs |
| swap2 discriminator | 414b3f4ceb5b5b88, DBC only | release_0.1.6.json |
| Pool discriminator | f19a6d0411b16dbc | damm_v2.json accounts list |
| VirtualPool discriminator | d5e005d16245775c | release_0.1.6.json accounts list |

Offsets used by the decoder were produced by a script that walks the IDL field order and prints
each field's byte offset: Pool fields land at 168/200/232/264 (mints and vaults), 360 (liquidity),
456 (sqrt price), 648 (creator), 680/688 (token amounts), 696 (layout version); VirtualPool fields at
72/104/136/168/200 (config through quote vault), 232/240 (reserves), 280 (sqrt price), 305
(is_migrated), 308 (migration progress), 352/360 (creator fees).

## Bark's implementation

`@bark/bags` was replaced: it no longer guesses at "bags Swap" instructions. It exports the two
program ids, both account discriminators, the two instruction discriminators, `decodeDammV2Pool`,
`decodeDbcVirtualPool` and `identifyMeteoraInstruction`.

## Tests

Five unit tests: Pool decode at the IDL offsets, VirtualPool decode including the migration flag,
wrong-discriminator refusal in both directions, truncation refusal with the byte count, and the
shared-swap/`swap2` distinction.

## Limitations

No real mainnet account has been decoded yet - the tests build buffers from the IDL layout. Fetching
one live Pool and one live VirtualPool through a public RPC and pinning them as golden fixtures is
the next step, and it is what would move the layout claims from IDL-derived to chain-confirmed.
