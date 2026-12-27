# pump.fun: protocol findings

Captured **2026-11-08** against mainnet-beta. Two transactions, two accounts, plus a live
log subscription that caught a launch in progress.

Evidence: [mainnet-2026-11-08.json](evidence/mainnet-2026-11-08.json) - raw bytes, log lines and
account data for a sell on an established curve and for a full create-and-buy launch.

Field names come from the Anchor IDL published in **@pump-fun/pump-sdk 4.3.1** (MIT). That IDL
is a specification, not proof, so every offset below was re-derived from the captured bytes:

- BondingCurve decodes to exactly 166 bytes with nothing left over.
- Global decodes to exactly 1088 bytes with nothing left over.
- TradeEvent decodes to exactly 383 body bytes for a sell and 382 for a buy.
- CreateEvent decodes to exactly 335 body bytes.
- Every fee field equals ceil(amount x basis points), to the lamport.

When a decode consumes its input exactly, the field order is right. That is the check that
makes these tables trustworthy rather than plausible.

---

## Program map

| Role | Address | Evidence |
| --- | --- | --- |
| Bonding curve program | 6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P | owner of curve accounts, emits events |
| Router (current frontend path) | m9obQHAPyZeZ88w7XUY8Te6a8rBmhXsfKco7u8G8tnB | top-level instruction, CPIs into 6EF8 |
| Fee program | pfeeUxB6jkeY1Hxd7CsFCAjcbHA9rWtchMGdZ6VojVZ | inner instruction on every trade |
| Token program | TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb | mints and accounts are Token-2022 |
| Global config | 4wTV1YmiEkRvAtNtsSGPtUrqRYQMe5SKy2uB4Jjaxnjf | 1088 bytes, owner 6EF8 |

The frontend does **not** call the bonding-curve program directly. It calls the router, which
CPIs into 6EF8 and the fee program. Any integration that assumes "instruction 0 is a pump buy"
breaks silently.

---

## Hazard: transactions are now version 1

The launch captured here is a **version-1 transaction**. A client pinned to
maxSupportedTransactionVersion 0 is rejected by the RPC with error -32015 - it does not return
null, it errors.

An indexer that keeps running while swallowing that error will miss launches and look perfectly
healthy. @bark/solana now requests version 1 by default.

---

## Launch flow

A current launch is a single version-1 transaction with two pump instructions:

| # | Program | Instruction | Discriminator | Accounts |
| --- | --- | --- | --- | --- |
| 1 | 6EF8 | create_v2 | d6904cec5f8b31b4 | 16 |
| 2 | AToken | create idempotent ATA | - | - |
| 3 | 6EF8 | buy_v2 | b817ee6167c5d33d | 27 |

Instruction 1 creates the mint and the curve; instruction 3 is the creator's own initial buy in
the same transaction. This is why "first buyers in the same slot" heuristics need care: the
creator is structurally one of them.

Accounts touched: 36. The create call CPIs into Token-2022 (InitializeMint2, metadata, mint to
curve), and one inner CPI targets an external program (MAyhSmzXzV1pTf7LsNkrNwkWKTo4ougAJ1PPg47MD4e)
that is not part of the pump IDL.

---

## CreateEvent

343 bytes total, discriminator 1b72a94ddeeb6376.

| Offset | Size | Field | Captured value |
| --- | --- | --- | --- |
| 0 | 4+2 | name (string) | "79" |
| 6 | 4+2 | symbol (string) | "79" |
| 12 | 4+61 | uri (string) | ipfs link, 61 chars |
| 73 | 32 | mint | e58b6e47...c84f |
| 105 | 32 | bonding_curve | 85c823fb...e375 |
| 137 | 32 | user | e4a850e0...df52 |
| 169 | 32 | creator | e4a850e0...df52 |
| 201 | 8 | timestamp | 1,794,150,373 |
| 209 | 8 | virtual_token_reserves | 1,073,000,000,000,000 |
| 217 | 8 | virtual_sol_reserves | 30,000,000,000 |
| 225 | 8 | real_token_reserves | 793,100,000,000,000 |
| 233 | 8 | token_total_supply | 1,000,000,000,000,000 |
| 241 | 32 | token_program | Token-2022 |
| 273 | 1 | is_mayhem_mode | true |
| 274 | 1 | is_cashback_enabled | false |
| 275 | 32 | quote_mint | zeroed |
| 307 | 8 | virtual_quote_reserves | 30,000,000,000 |
| 315 | 8 | creator_fee_bps | 0 |
| 323 | 1 | is_holder_reward | false |
| 324 | 1 | depth | 0 |

Variable-length strings mean a decoder cannot index this payload; it has to walk it.
That is exactly how a fixed-offset parser ends up reading "79" as a pubkey.

---

## BondingCurve account

Current launches: **166 bytes**, discriminator 17b7f83760d8ac60.
Legacy launches: **49 bytes**, same discriminator, body stops after *complete*.

| Offset | Size | Field | Captured value |
| --- | --- | --- | --- |
| 0 | 8 | discriminator | 17b7f83760d8ac60 |
| 8 | 8 | virtual_token_reserves | 822,273,624,860,714 |
| 16 | 8 | virtual_quote_reserves | 39,147,553,199 |
| 24 | 8 | real_token_reserves | 542,373,624,860,714 |
| 32 | 8 | real_quote_reserves | 9,147,553,199 |
| 40 | 8 | token_total_supply | 1,000,000,000,000,000 |
| 48 | 1 | complete | false |
| 49 | 32 | creator | 39a05a05...4f65f |
| 81 | 1 | is_mayhem_mode | false |
| 82 | 1 | is_cashback_coin | false |
| 83 | 32 | quote_mint | zeroed (SOL) |
| 115 | 8 | creator_fee_bps | 0 |
| 123 | 1 | can_edit_creator_fee | false |
| 124 | 1 | is_holder_reward | false |
| 125 | 8 | creator_fee (accrued) | 110,997,350 |
| 133 | 8 | protocol_fees (accrued) | 440,300,832 |
| 141 | 1 | depth | 0 |
| 142 | 8 | initial_virtual_quote_reserves | 30,000,000,000 |
| 150 | 8 | post_complete_base_out | 0 |
| 158 | 8 | post_complete_quote_in | 0 |

Verified invariant: **virtual_quote_reserves - real_quote_reserves = 30,000,000,000 exactly.**

Two timing caveats on the numbers above. The account was read later than the trade, so its
reserves are already lower than the event's (39.14 vs 39.85 SOL) - expected, and the reason an
indexer must trust the event for trade-time state. Second, the creator field is **mutable**:
re-reading the same account hours later showed a different creator
(4sx4Acnb...5ob3p2), consistent with set_creator / admin_cto reassignment. Creator identity is
not an immutable key - dev-history features must follow the reassignment, not cache the first
value.

The token side is *not* exact: 822,273,624,860,714 - 542,373,624,860,714 = 279,900,000,000,000,
which is 100,000,000,000 below the 280,000,000,000,000 seeding gap. Integer division floors on
every trade and the drift accumulates. Code that assumes both sides hold a constant will be
wrong on one of them.

---

## Global account

1088 bytes, discriminator a7e8e8b1c86c727f.

| Offset | Size | Field | Captured value |
| --- | --- | --- | --- |
| 8 | 1 | initialized | true |
| 9 | 32 | authority | d3bb8cab...02aa |
| 41 | 32 | fee_recipient | 4ac2f8d0...b3e6 |
| 73 | 8 | initial_virtual_token_reserves | 1,073,000,000,000,000 |
| 81 | 8 | initial_virtual_sol_reserves | 30,000,000,000 |
| 89 | 8 | initial_real_token_reserves | 793,100,000,000,000 |
| 97 | 8 | token_total_supply | 1,000,000,000,000,000 |
| 105 | 8 | fee_basis_points | **95** |
| 113 | 32 | withdraw_authority | ... |
| 145 | 1 | enable_migrate | true |
| 146 | 8 | pool_migration_fee | 15,000,001 |
| 154 | 8 | creator_fee_basis_points | **5** |
| 162 | 7x32 | fee_recipients | 7 keys |
| 386 | 32 | set_creator_authority | ... |
| 418 | 32 | admin_set_creator_authority | ... |
| 450 | 1 | create_v2_enabled | true |
| 451 | 32 | whitelist_pda | ... |
| 483 | 32 | reserved_fee_recipient | ... |
| 515 | 1 | mayhem_mode_enabled | true |
| 516 | 7x32 | reserved_fee_recipients | 7 keys |
| 740 | 1 | is_cashback_enabled | true |
| 741 | 8x32 | buyback_fee_recipients | 8 keys |
| 997 | 8 | buyback_basis_points | **5000** |
| 1005 | 8 | initial_virtual_quote_reserves | 4,292,000,000 |
| 1013 | 32 | whitelisted_quote_mints | 1 key |
| 1045 | 1 | creator_fee_configurable | true |
| 1046 | 8 | max_configurable_creator_fee_bps | **300** |
| 1054 | 32 | holder_reward_claim_authority | ... |
| 1086 | 1 | is_holder_reward_enabled | true |
| 1087 | 1 | max_curve_depth | 2 |

**Multi-quote support exists.** A curve can be quoted in something other than SOL
(quote_mint is zeroed for SOL). Whitelisted quote mints live in the global account. Any Bark code
that hardcodes lamports-only pricing will eventually misprice a USDC curve.

---

## TradeEvent

**391 bytes** for a sell, **390** for a buy. Discriminator bddb7fd34ee661ee. The one-byte
difference is ix_name: "sell" is one character longer than "buy".

That single byte is a gift: it proves the payload ends with a variable-length field and that a
fixed-size struct assumption is wrong.

| Offset | Size | Field | Captured (sell) |
| --- | --- | --- | --- |
| 0 | 32 | mint | C6CSnQ...pump |
| 32 | 8 | sol_amount | 1,559,679,685 |
| 40 | 8 | token_amount | 30,428,421,475,159 |
| 48 | 1 | is_buy | false |
| 49 | 32 | user | HMjMJZsQ...W4ag |
| 81 | 8 | timestamp | 1,794,147,029 |
| 89 | 8 | virtual_sol_reserves | 39,847,511,445 |
| 97 | 8 | virtual_token_reserves | 807,829,630,484,498 |
| 105 | 8 | real_sol_reserves | 9,847,511,445 |
| 113 | 8 | real_token_reserves | 527,929,630,484,498 |
| 121 | 32 | fee_recipient | 62qc2CNX...fNgV |
| 153 | 8 | **fee_basis_points** | **95** |
| 161 | 8 | fee | 14,816,958 |
| 169 | 32 | creator | 39a05a05...4f65f |
| 201 | 8 | creator_fee_basis_points | 30 |
| 209 | 8 | creator_fee | 4,679,040 |
| 217 | 1 | track_volume | false |
| 218 | 8 | total_unclaimed_tokens | 0 |
| 226 | 8 | total_claimed_tokens | 0 |
| 234 | 8 | current_sol_volume | 0 |
| 242 | 8 | last_update_timestamp | 0 |
| 250 | 4+4 | ix_name (string) | "sell" |
| 258 | 1 | mayhem_mode | false |
| 259 | 8 | cashback_fee_basis_points | 0 |
| 267 | 8 | cashback | 0 |
| 275 | 8 | buyback_fee_basis_points | 5000 |
| 283 | 8 | buyback_fee | 7,408,479 |
| 291 | 4 | shareholders (vec length) | 0 |
| 295 | 32 | quote_mint | zeroed |
| 327 | 8 | quote_amount | 1,559,679,685 |
| 335 | 8 | virtual_quote_reserves | 39,847,511,445 |
| 343 | 8 | real_quote_reserves | 9,847,511,445 |
| 351 | 8 | holder_rewards_bps | 0 |
| 359 | 8 | holder_rewards | 0 |
| 367 | 8 | creator_fee_unclaimed | 81,217,357 |
| 375 | 8 | quote_transfer_fee | 0 |

Shareholders are (pubkey, u16 share_bps) pairs - 34 bytes each - so the tail after them is not
at a fixed offset once shareholders exist.

### The fee slot that changed meaning

In the old documented layout, offset 153 was the fee **amount**. It is now fee **basis points**.

A decoder written from the old spec reads 95 where it expects fourteen million, reports a
95-lamport fee on a 1.5 SOL trade, and every downstream PnL number inherits the error. The
failure is silent: nothing throws, the number is just wrong by five orders of magnitude.

This is the single strongest argument for pinning decoders to real bytes with tests.

---

## Fee model, measured

From the captured sell of 1,559,679,685 lamports:

| Component | Rate | Amount | Where it went |
| --- | --- | --- | --- |
| protocol fee | 95 bps | 14,816,958 | recipient 5LAtLnKd...ANDG actually received 15,401,836 |
| creator fee | 30 bps | 4,679,040 | accrued on the curve (creatorFeeUnclaimed grew) |
| buyback | 50 bps | 7,408,479 | buyback recipients |
| user received | - | 1,523,511,448 | trader wallet |
| network fee | - | 5,000 | validator |

Rounding is **ceil**, not floor:

~~~text
1,559,679,685 x 95 / 10,000 = 14,816,957.0075 -> 14,816,958
1,559,679,685 x 30 / 10,000 =  4,679,039.055  ->  4,679,040
~~~

### Three sources disagree about the creator rate

| Source | creator fee |
| --- | --- |
| global account | 5 bps |
| curve account | 0 bps |
| trade event | **30 bps** (and the amount charged matches 30 exactly) |

Do not build fee accounting on any single one of these. Reconcile against what actually moved:

~~~ts
const settlement = reconcileTrade(trade, transaction);
settlement.userDelta;     // signed native balance change across the transaction
settlement.totalCosts;    // sell: gross - received; buy: spent - gross; null if unattributed
settlement.credits;       // transaction-wide credits, excluding the trader
~~~

The cost residual estimates fees, rent and other net balance changes for a single native-quote
trade. It is not an independently attributed cost when the transaction includes multiple trades,
non-native quotes or other unrelated activity.

On the captured trade, totalCosts is 36,168,237 lamports while the named fees sum to
35,897,834. The 265,403 difference is account rent, not a fee. A PnL view that models
"gross minus protocol minus creator" would be wrong by exactly that much on every trade.

### Balance arrays include lookup-table accounts

This is the trap that makes naive reconciliation silently wrong. Versioned transactions resolve
most accounts through address lookup tables, so message.accountKeys holds only the static
prefix. The balance arrays cover static keys, then loaded writable, then loaded readonly.

Indexing balances against message.accountKeys alone does not merely drop accounts - it shifts
every value after the boundary onto the wrong address. The captured trade has 24 static keys and
more loaded ones; reading only the static prefix reported three credits where the full set is
five. accountKeyList() in settlement.ts builds the correct order.

---

## Curve math

Constant product over virtual reserves, floored on output:

~~~text
buy:   newVQ  = vQuote + quoteIn
       tokens = vTokens - (vQuote * vTokens) / newVQ
       cost   = quoteIn + ceil(fees)

sell:  newVT  = vTokens + tokensIn
       gross  = vQuote - (vQuote * vTokens) / newVT
       payout = gross - ceil(fees)
~~~

**Reserves move by the gross amount. Fees are never netted out of the curve.**

That is the single most important line in this document, and it is the opposite
of what a conventional AMM client would assume. It was established from the
launch capture, where the creator's first buy moved virtual quote from exactly
30,000,000,000 to exactly 30,246,404,309 - the full sol_amount - while charging
2,340,841 of protocol fee and 739,213 of creator fee beside it.

Netting the fee out first shifts every reserve, price and graduation percentage
downward, and the error compounds across a token's life. On the sell side the
same rule shows up as: the curve releases gross, and the seller receives gross
minus the fees.

Graduation is **derived, not hardcoded**. The curve completes when real token reserves reach
zero, so:

~~~text
gap       = 1,073,000,000,000,000 - 793,100,000,000,000 = 279,900,000,000,000
k         = 30,000,000,000 x 1,073,000,000,000,000
vQuoteF   = k / gap = 115,005,359,056
threshold = vQuoteF - 30,000,000,000 = 85,005,359,056
~~~

So "85 SOL" is 5,359,056 lamports short of the real completion point. Small, but it is the kind
of constant that silently becomes wrong the moment launch parameters change. Compute it.

---

## Reserves, price and progress: definitions

What each number Bark shows about a pump.fun bonding curve (and its PumpSwap pool) means, and
which third-party numbers may sit next to it, and how. Source: research report
`res-pump-effective-reserves` of 2026-12-15, sections 1, 2 and 4. Bark's own fee is 0 bps;
every fee named here is a venue fee.

Upstream sources, all in pump-public-docs at commit `e244b35b`, read on 2026-12-15. That
repository publishes no licence, so this section links to them and copies none of their text.

| Topic | Upstream file at `e244b35b` |
| --- | --- |
| BondingCurve fields, all reserves `u64` | [idl/pump.json](https://github.com/pump-fun/pump-public-docs/blob/e244b35ba70864c029411e81ed1bbd4dee4d2926/idl/pump.json) |
| How a buy or sell moves the four reserves | [docs/PUMP_PROGRAM_README.md](https://github.com/pump-fun/pump-public-docs/blob/e244b35ba70864c029411e81ed1bbd4dee4d2926/docs/PUMP_PROGRAM_README.md) |
| Fees kept on the curve or pool until a sweep | [docs/instructions/SWEEP_FEES.md](https://github.com/pump-fun/pump-public-docs/blob/e244b35ba70864c029411e81ed1bbd4dee4d2926/docs/instructions/SWEEP_FEES.md) |
| The pool part of the buy that completes a curve | [docs/SYNTHETIC_MIGRATION.md](https://github.com/pump-fun/pump-public-docs/blob/e244b35ba70864c029411e81ed1bbd4dee4d2926/docs/SYNTHETIC_MIGRATION.md) |
| PumpSwap's signed virtual quote and waiting fees | [docs/VIRTUAL_QUOTE_RESERVES_FEE_ADJUSTMENT.md](https://github.com/pump-fun/pump-public-docs/blob/e244b35ba70864c029411e81ed1bbd4dee4d2926/docs/VIRTUAL_QUOTE_RESERVES_FEE_ADJUSTMENT.md) |

The research capsule in this repository pins an older pump-public-docs commit, `639b87fb`,
instead. It lacks the last three files, so cite the commit above for them.

Short names used below, all of them read from the decoded BondingCurve account
(`decodeBondingCurve`) or from a TradeEvent's post-trade reserves:

| Name | Field |
| --- | --- |
| vT | virtual_token_reserves |
| vQ | virtual_quote_reserves |
| rT | real_token_reserves |
| rQ | real_quote_reserves |

### The curve invariant

On a curve that is not in mayhem mode (`is_mayhem_mode` false), each buy adds one quote amount
to vQ and to rQ alike. A sell takes the same amount from both. The difference therefore never
moves:

~~~text
vQ - rQ = initial_virtual_quote_reserves      (non-mayhem curves only; 30,000,000,000 lamports on every observed SOL curve)
~~~

The captured account in the BondingCurve table shows it (39,147,553,199 - 9,147,553,199), and so
does the captured sell event (39,847,511,445 - 9,847,511,445). On a curve quoted in another mint
the constant is that curve's own `initial_virtual_quote_reserves` field, never a hardcoded 30
SOL. The token side has no constant: vT - rT drifts with integer flooring (see the BondingCurve
section), so take it from each observation.

The 2026-12-17 sample (research report `res-pump-provider-basis-sample`, §D; mainnet reads
between 18:51 and 18:59 UTC) found the invariant on 71 of 71 non-mayhem SOL curves and on 21 of 21
curves quoted in another mint. It held on only 1 of 41 mayhem curves.

### Mayhem curves break the reserve rules

A curve with `is_mayhem_mode` set follows other reserve rules, and pump-public-docs `e244b35b`
publishes none of them. Figures from the 2026-12-17 report, §D: 40 curves were drawn at random
(fixed seed) from the 483,914 mayhem-flag accounts at slot 482711746, and one came from the main
sample.

| Check | Observed on mayhem curves |
| --- | --- |
| `vQ - rQ = initial_virtual_quote_reserves` | 1 of 41. The difference ranged from 0.028 SOL to 675.4 SOL. |
| `token_total_supply` | 1,000,000,000,000,000 on 41 of 41 |
| mint supply = `token_total_supply` | 1 of 41. Mint supply ranged from 0.8751e15 to 2.0000e15 units (median 1.0009e15); 2 coins held exactly 2.0e15. |
| rT = curve token balance - 206,900,000,000,000 | 40 of 40 |
| rT above the 793,100,000,000,000 sale allocation | 20 of 40, so their tokens sold is negative |
| vT - rT | about 279,900,000,000,000 on all 93 bonding curves of the discovery read, mayhem included |

So on a mayhem curve Bark never derives vQ from rQ (or the reverse) through the 30 SOL constant,
and it reads every reserve from the decoded account. Why mayhem reserves behave like this is
unverified: perhaps the mayhem agent's trades, perhaps minting and burning extra supply. Whether a
mayhem curve completes at rT = 0 is also still unverified.

### Never add real to virtual on the pump curve

On the pump curve vQ already contains rQ. Price, market cap and the trade formulas run on vQ and
vT alone. A formula that uses vQ + rQ counts every lamport raised twice; one that uses vT + rT
counts every unsold token twice.

LaunchLab is the opposite case. Its virtual fields stay as set at launch, and its real fields
count the base the curve has sold and the quote it has taken in. There the pricing reserves are
`virtual_quote + real_quote` and `virtual_base - real_base` (the `prepare` step in
`packages/venues/src/launchlab-quote.ts`). PumpSwap is a third case: its pricing quote is the
vault balance plus the signed `virtual_quote_reserves` (see the display table). Code that serves
more than one venue keeps these rules apart and never shares one "add the virtual part" helper
between them.

### Feeding a pump curve to the market-intel depth model

`analyseLiquidityDepth` in `packages/market-intel/src/liquidity-depth.ts` takes
`ConstantProductReserves`: a real balance the pool can pay out, plus a virtual depth it adds to
that balance when it prices. Its `virtualBase` and `virtualQuote` are that added depth, which is
**not** what the curve's `virtual_*` fields hold. A pump curve maps like this:

| Depth field | Pump curve value | Why |
| --- | --- | --- |
| base | rT | the tokens the curve can still sell |
| quote | rQ | the quote the curve can still pay to sellers |
| virtualBase | vT - rT | so that base + virtualBase = vT |
| virtualQuote | vQ - rQ | so that quote + virtualQuote = vQ; equals initial_virtual_quote_reserves only on a non-mayhem curve |

Passing vT and vQ straight into the virtual fields would price on vT + rT and vQ + rQ and
overstate depth on both sides. No pump curve adapter feeds the depth model yet, so this table
is the rule for the first such adapter. The depth model's own test of a pump-style curve already
uses this split. A curve whose `complete` flag is set is no longer priced by its reserves, so it gets no
curve depth at all: report it unavailable, never as zero depth.

### What the curve's balance is not

The v3 trades (`buy_v3`, `sell_v3` and a curve hop of `multi_hop_swap`) do not pay the protocol
and creator fee out per trade. The fee stays on the curve, the curve counts it in `protocol_fees`
and `creator_fee`, and none of the four reserves change for it. A permissionless sweep pays it
out later. A sweep still works after migration, because migration moves the reserves and leaves
the waiting fees behind. On a SOL curve the fees wait in the curve account's own lamports; on
any other quote they wait in the curve's quote token account. So, for a SOL curve:

~~~text
curve lamports = rent-exempt minimum + rQ + protocol_fees + creator_fee + anything sent to it
~~~

Older trade instructions still pay their fees out on each trade, and the two kinds mix on one
coin, so the gap between balance and rQ can be anything from zero upward. Sells pay fees too, so
on a busy coin the gap can grow past the 85 SOL completion target. Any source that reports
"SOL in the bonding curve" from the balance overstates both the raise and the liquidity by every
unswept fee. Bark reads the decoded fields, never the balance.

The buy that completes a curve through a v3 instruction or a curve hop can also buy past the
curve's last token, from the tokens set aside for the PumpSwap pool, at the price that pool would
charge. The curve records that pool part in `post_complete_base_out` and
`post_complete_quote_in`. The trade itself is split across two events: the TradeEvent carries only
the curve part and a PostCompleteBuyEvent carries the pool part, so the buyer's total is the sum
of both. Bark decodes the two curve fields but not that event yet, so its trade totals miss the
pool part of such a buy.

### Display definitions

All amounts are integers in quote base units (lamports on a SOL curve). Ratios are kept exact
and floored only when shown.

| Display | Definition | Label and states |
| --- | --- | --- |
| Price | vQ / vT (`spotPriceExact`), from the account or the latest TradeEvent. Never (vQ + rQ) / vT. | "curve spot price, before venue fees". A curve whose `complete` flag is set reads "unavailable: curve complete, pool not observed". Once Bark decodes PostCompleteBuyEvent: "pool opening price" = `pool_quote_reserves_after / pool_base_reserves_after`. |
| Market cap | floor(vQ x token_total_supply / vT) (`marketCapQuote`) | "fully diluted, at curve price". A mayhem curve reads "unknown". Its `token_total_supply` was measured unequal to the mint supply on 40 of 41 mayhem curves (2026-12-17 report, §D), and the pump SDK and fee program use the mint supply for those coins. Providers split on the same choice (see the provider table below). |
| Progress | `curveGraduation`: rQ / (rQ + quoteToGraduate), floored by `formatGraduation` | Show both numbers, "X of Y SOL raised" (Y = rQ + quoteToGraduate), and the floored percentage. A complete curve reads "graduated". Missing or contradictory fields read "unknown", never 0%. |
| Tokens sold (optional) | (initial_real_token_reserves - rT) / initial_real_token_reserves, with the launch value taken from the Global account (793,100,000,000,000 observed) | Always labelled "tokens sold", never "progress". On a mayhem curve rT can exceed the launch value (20 of 40 sampled, 2026-12-17 report, §D), so the value can be negative. Show it as measured; never clamp it to 0%. |
| Curve liquidity | Payable: rQ. Pricing depth: vQ, shown separately. | Waiting fees (`protocol_fees` + `creator_fee`) read "venue fees waiting to be swept", never liquidity. |
| PumpSwap liquidity | Payable quote: vault - `protocol_fees` - `creator_fees`. Pricing quote: vault + `virtual_quote_reserves`, added as a signed sum (`effectiveQuote` in `packages/pumpswap/src/math.ts`). | The raw vault balance is never shown as liquidity: it includes fees waiting to be swept. |
| Provider value | As the provider reports it | "provider name, observed time", then the measured basis from the provider table below, or "basis not published" for a field without one. Never ranked against an on-chain value, nor against a value of another basis. Internal research only (owner decision M9) until legal answers (B9). |

### Third-party numbers: which basis they use

Bitquery's public pump.fun API documentation (read 2026-12-15) defines "bonding curve progress"
from the curve's **token** account balance: the share of the 793,100,000-token sale allocation
that has left the account, which in whole tokens is
100 - (balance - 206,900,000) x 100 / 793,100,000. That is a tokens-sold basis. Bark's progress
is a quote-raised basis, and the two read very differently on the same curve:

| Tokens sold (token basis) | Quote raised, lamports | Bark progress (`formatGraduation`) |
| --- | --- | --- |
| 10% | 2,394,408,720 | 2.81% |
| 25% | 6,800,137,186 | 7.99% |
| 50% | 17,586,665,682 | 20.68% |
| 75% | 37,318,450,359 | 43.90% |
| 90% | 59,613,318,115 | 70.12% |
| 99% | 81,836,459,590 | 96.27% |

Each row starts from a fresh curve with the observed launch parameters (`initialCurveState()`),
buys exactly that share of 793,100,000,000,000 token units with `quoteBuyForTokens`, and formats
`curveGraduation` of the resulting reserves. The token-basis formula also fails in three cases:

1. **Synthetic migration.** The pool part of a completing v3 buy comes out of the tokens kept back
   for the pool, so the balance falls below 206,900,000 tokens and the formula passes 100%.
2. **Transfers in.** Tokens anyone sends to the curve's token account lower the result.
3. **Mayhem curves.** The constants assume the 793,100,000-token sale allocation. On 20 of 40
   sampled mayhem curves rT is above it, so the formula then goes negative (2026-12-17 report, §D).

Bark therefore shows a Bitquery value, if ever, only as "tokens sold" with the provider label,
never as progress.

No other source publishes a basis. CoinGecko and GeckoTerminal give a `graduation_percentage`
with example values only and no formula, and DexScreener defines none of its fields. Bark
therefore measured the GeckoTerminal and DexScreener bases against its own on-chain reads, with
the result in the table below. pump.fun's own frontend API is gated and undocumented. PumpPortal's
data feed is paid and keyed, and it defines no reserve fields. Moralis and Shyft could not be
read. Values from CoinGecko and these last four carry "basis not published". A provider value
never enters a ranking that holds on-chain values, whatever its basis. The market search sort on
`graduationProgress` (`packages/market/src/search.ts`) does not yet carry a basis; the
2026-12-15 report proposes a separate code item for that.

### Measured provider bases

Source: research report `res-pump-provider-basis-sample` of 2026-12-17, sections B, C and D. All
provider reads were taken on 2026-12-17 between 18:51 and 18:59 UTC, each between two on-chain
reads of the same curve or pool. The sample was 10 bonding curves (one mayhem), 5 coins that had
migrated in about the previous four hours, and 41 mayhem curves. It is small and leans towards
active coins. A provider can change its basis without notice, so each shown value keeps its observed time.

| Provider field | Measured basis | Fit | Report section |
| --- | --- | --- | --- |
| GeckoTerminal `graduation_percentage` (curve) | Tokens sold: (793,100,000,000,000 - rT) / 793,100,000,000,000. Equal to the Bitquery formula, as balance - 206.9M tokens = rT on every sampled curve. | Within 0.0047 percentage points on 29 of 29 observations (2-decimal rounding). It read 0.99 to 48.33 points above Bark progress. On two mayhem curves it read -0.10, a match, and -7.73, which was not reconciled and may be stale. | §B, §D |
| GeckoTerminal curve-pool `reserve_in_usd` | (rQ + rT x GeckoTerminal price) x SOL/USD. Real reserves on both sides; the 206.9M tokens kept for the pool are left out. | 0.9954 to 1.0181 over 29 observations; non-mayhem median 0.9994. It drops to 0.0 at migration on 5 of 5 coins. | §B, §C |
| GeckoTerminal `fdv_usd` | vQ x mint supply / vT | 1.0000 to 1.0385 (price lag). Its `total_supply` equalled the mint supply on 15 of 15 coins. | §B |
| DexScreener curve-pair `liquidity` | Not published. The key was absent on 30 of 30 curve-pair observations and also on 10 of 10 later token reads. | None possible | §B |
| DexScreener `marketCap` (equal to `fdv`) | vQ x `token_total_supply` / vT, the basis of Bark's `marketCapQuote` | 0.9999 to 1.0005, the mayhem coin included | §B |
| DexScreener PumpSwap `liquidity.quote` | The raw quote vault, waiting fees included. The pool's `virtual_quote_reserves` is not counted. | 1.00000 on quiet pools; vault minus fees fit 1.0030 to 1.0047, vault plus virtual 0.33 to 0.67. The busy pool lagged (0.87 to 1.11). | §C |
| DexScreener PumpSwap `liquidity.base` | The raw base vault | 1.00000 on quiet pools | §C |

What follows for Bark:

- A GeckoTerminal `graduation_percentage` is shown, if ever, only as "tokens sold" with the
  provider label, never as progress, just like the Bitquery value.
- A DexScreener curve pair with no `liquidity` key shows its liquidity as "unknown", never 0
  and never a parse error. It must not lose a ranking to a dust pair on the same mint. In the
  sample, one of the ten curve coins had a $0.94 side pair priced 13% over the curve price (§B,
  finding P1). Bark's DexScreener readers do not follow this rule yet; the 2026-12-17 report
  proposes a code item for it (`venues-dex-curve-pair-unpublished`, findings P1 and P2).
- GeckoTerminal curve `reserve_in_usd` falls to 0.0 at every graduation, so a liquidity-drop
  alert on it would fire on each one of them. Bark does not read that field.
- DexScreener PumpSwap liquidity counts fees waiting to be swept and leaves out the signed virtual
  quote. Fresh pools carried a positive `virtual_quote_reserves` of about 17.5 SOL, so their
  pricing depth was 2 to 3 times the vault (§C). That number is neither Bark's payable nor its
  pricing quote from the display table.
- On mayhem curves the market caps of the two providers differ by the gap in supply:
  DexScreener follows `token_total_supply` and GeckoTerminal the mint supply. On a coin with a 2.0e15 mint supply they
  read $549.17 and $1,100.21 (§D). Bark's mayhem market cap stays "unknown", as the display table
  says.

---

## Instruction discriminators

| Instruction | Discriminator | Verified |
| --- | --- | --- |
| create | 181ec828051c0777 | IDL |
| create_v2 | d6904cec5f8b31b4 | mainnet |
| buy | 66063d1201daebea | IDL |
| buy_v2 | b817ee6167c5d33d | mainnet |
| buy_exact_sol_in | 38fc74089edfcd5f | IDL |
| sell | 33e685a4017f83ad | mainnet |
| sell_v2 | 5df6823ce7e940b2 | IDL |
| migrate | 9beae792ec9ea21e | IDL |
| migrate_v2 | bbcb121fceedfe29 | IDL |
| collect_creator_fee | 1416567bc61cdb84 | IDL |
| emit_cpi envelope | e445a52e51cb9a1d | mainnet |

The router has its own discriminators (e0c76373cce112b2 on the observed sell path). Do not key
off the router; it is the most volatile layer in the stack.

---

## Correction log

What the first pass got wrong, and why it matters:

| First conclusion | Actual |
| --- | --- |
| offset 153 was feeAmount, repurposed to creator fee bps | it is fee_basis_points; the amount is at 161 |
| the 391-byte payload had ~180 unmapped trailing bytes | all 383 body bytes are named fields |
| the 49-byte curve layout was current | current curves are 166 bytes with creator, quote mint and fee bookkeeping |
| graduation is 85 SOL | derived threshold is 85,005,359,056 lamports |
| account vs event reserve order differs arbitrarily | the account tracks (token, quote) pairs, the event tracks (sol, token) pairs; both are correct, the naming differs |

Each of these was caught by decoding captured bytes and checking that the result consumes the
input exactly. That check should be in every decoder that touches money.

---

## The fee program

Every trade CPIs into **pfeeUxB6jkeY1Hxd7CsFCAjcbHA9rWtchMGdZ6VojVZ**, which is not part of the
pump IDL and publishes no account schema. Recorded here so the next pass has a starting point:

| Observation | Value |
| --- | --- |
| fee instruction discriminator | 9aed8a5ca202a2bb |
| instruction data length | 57 bytes (1-byte tag + u64 + zero padding) |
| accounts passed | 2 |
| program-owned account A | 208 bytes, discriminator 99a64790b3bd89fb |
| program-owned account B | 4097 bytes (1 + 4096 - a bitset-shaped allocation) |

Account A, read structurally: a 32-byte key at offset 8, then three u64 counters
(96,191,454,319,254 / 38,525,678,627,499 / 159,358,140,610,310 on the captured snapshot),
then a Unix timestamp at offset 64 (1,794,160,643 - the capture date), then zeros. That is
consistent with a fee accumulator: an authority, running totals, and a last-update stamp. It is
**not** enough to name the fields, and guessing at fee parameters from one snapshot would be
exactly the kind of plausible-but-wrong inference this repository is built to avoid.

The fee program is where the real protocol/creator split is computed, so decoding it would
settle the "three sources disagree on the creator rate" question permanently. That needs either
a second account observation at a different state or a sample of several fee instructions; one
sample is not enough to claim a layout.

---

## Open questions

1. The buy-side token output is 1.6 parts per billion lower on chain than the
   constant-product formula predicts from identical inputs (8,741,264,595,445
   recorded vs 8,741,264,609,703 computed). The quote side matches exactly, so
   this is a rounding or adjustment inside one intermediate step. It is
   operationally irrelevant at 0.00000016% but it is not explained, and the test
   asserts the bound rather than hiding it.
2. Why does the curve account report creator_fee_bps = 0 while the trade charges 30 bps?
3. Why does the router log fee_bps = 100 when the protocol fee is 95 bps?
4. Derivation is settled for current launches and not for older ones. Seeds
   ("bonding-curve", mint) under 6EF8 reproduce the launch captured here exactly (bump 255),
   and @bark/pumpfun ships that derivation. But the 166-byte curve DGfgKzva...Mn5GB sampled
   from a sell that same day is not derivable from its mint under this seed set, nor under 384
   other seed/provider combinations tested. Treat derivation as an optimisation for new
   launches and always confirm the account exists - index addresses seen in transactions.
5. Shareholder-vector events have not been observed yet; the decoder handles them but the
   offsets are untested against a live sample.
