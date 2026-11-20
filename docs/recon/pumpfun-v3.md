# pump.fun v3: instructions, fee tiers, cashback and multi-hop

**Confidence:** VERIFIED (IDL bytes and anchors) / OBSERVED (existing curve layouts) / INFERRED (tier
selection rule, OptionBool semantics).

## What it does

pump.fun's current program accepts v3 buy/sell paths, quote-mint aware fee tiers, cashback claims and
a multi-hop curve swap. The repo previously decoded v1/v2 buys and sells and the 166-byte curve; it
did not know the v3 discriminators, the FeeConfig account, or the cashback and multi-hop paths.

## How it works (from the 4.3.1 IDL)

| Instruction | Discriminator | Args |
| --- | --- | --- |
| buy_v3 | 07051dc4f5176550 | amount u64, max_sol_cost u64, partial_fill OptionBool |
| sell_v3 | 1c92de7726c469d5 | amount u64, min_sol_output u64 |
| buy_exact_quote_in_v3 | e1f7501ed5b38488 | spendable_quote_in u64, min_tokens_out u64, partial_fill |
| multi_hop_curve_swap | e19a7516d756f667 | amount_in u64, hop_fees bytes |
| claim_cashback / claim_cashback_v2 | 253a237ebe35e4c5 / 7af3cc415e741d37 | none |

FeeConfig (discriminator 8f3492bbdb7b4c9b) carries bump, admin, flat Fees, a vec of FeeTier, a vec of
stable FeeTiers and exotic flat Fees. Fees are three u64s - lp, protocol, creator - and a FeeTier is a
u128 market-cap threshold followed by Fees. The quote-side rates therefore come from the account, not
from a constant: this is what "fee tiers in quotes" means in practice.

Bonding curve layouts: the 49-byte pre-creator account is decoded as v1, and the 166-byte account as
v2. The 4.3.1 IDL's BondingCurve is 166 bytes across 19 fields, so no third committed layout exists to
decode; the decoder refuses other lengths rather than guessing at a prefix.

## Evidence

- IDL: @pump-fun/pump-sdk 4.3.1, package/src/idl/pump.json (instruction and account discriminators,
  BondingCurve/FeeConfig/FeeTier/Fees field order).
- Existing mainnet captures in docs/evidence cover the v2 curve and trade events.
- The v3 paths are not yet observed in a captured transaction; their discriminators are the IDL's own.

## Bark's implementation

packages/pumpfun/src/v3.ts exports identifyV3Instruction, decodeV3Instruction (buy/sell/exact-quote/
multi-hop/cashback), decodeFeeConfig and selectFeeTier. The curve decoder already handled v1 and v2.

## Tests

Six tests: every v3 discriminator identified, buy/sell args, multi-hop hop_fees, truncation refusal,
FeeConfig decoding with two tiers plus tier selection at three market caps, and wrong-discriminator
refusal.

## Live confirmation (2026-11-21)

Two real FeeConfig accounts were fetched from the fee program pfeeUxB6... with getAccountInfo:

| Account | Shape | Decoded |
| --- | --- | --- |
| 5PHirr8joyTMp9JMm6nW7hNDVyEYdkzDqazxPD7RaTjx | tiered | flat 25/5/0; 25 tiers from 0 to 98,240 SOL |
| 8Wf5TiAheLUqBrKXeYg2JtAFFMWtKdG2BSFgqUcPVwTt | flat | 0/95/30, one tier at 0 |

The tiered schedule, read from the account rather than a document:

| Market cap (SOL) | lp | protocol | creator | total bps |
| --- | --- | --- | --- | --- |
| 0 | 2 | 93 | 30 | 125 |
| 420 | 20 | 5 | 95 | 120 |
| 4,420 | 20 | 5 | 75 | 100 |
| 49,120 | 20 | 5 | 30 | 55 |
| 98,240 | 20 | 5 | 5 | 30 |

Two things this settles: the tier vector is u32-length prefixed as assumed, and the classic 125 bps total
is the 0-threshold tier, not a constant. Both fixtures are committed and the golden test pins every value.

The accounts are 4,097 bytes while the decoded structure ends well before that; the extra bytes are
allocation, not fields, and the decoder reads the prefix rather than treating the tail as data.

## Limitations

- OptionBool is carried as a raw byte: the IDL does not state its encoding, and mapping it to true/
  false without evidence would be invented.
- vec lengths are read as Anchor's u32; that is Anchor's convention, not something a captured
  FeeConfig has confirmed here.
- No live FeeConfig account has been decoded yet. A real one would confirm the vec encoding and give
  the tier thresholds that matter in practice.
