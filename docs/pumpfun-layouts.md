# Pump.fun and PumpSwap layout drift (BR-2026-12-01-015)

Wave4-134 — 2026-12-07. Read-only structural parsing; no new chain
capture, fee qualification, owner approval or independent review.

## Evidence and policy

The layout facts below are from the repository's prior structural work:
[wave-1 prompt 00](handoff/00-hygiene-and-fixes.md),
[historical pump.fun field layouts](pumpfun.md),
[PumpSwap field layouts](pumpswap.md),
[v3/fee config layout notes](recon/pumpfun-v3.md), and the
[Block 0 byte-layout table](frontier/anti-snipe-mev.md).
The new regression fixtures are code-built, synthetic and not qualification
evidence. No new recorded transaction or signature is required. When
referring to a recorded transaction in new fixture evidence, identify it by
SHA-256 of its original signature (state the encoding used); do not use
a base58-encoded 64-byte signature in the new fixture. The secret-scanner
allowlist remains independently guarded.

A discriminator identifies the expected schema family, not the account
owner, execution status, current configuration, or legal/economic meaning.
Decode a complete supported prefix with its checked reads; preserve raw
unknown bytes where the record exposes a trailing byte array, and attach `layout: "extended-unknown"` and
`unknownTail: { length, sha256 }` for bytes beyond the complete known
layout. The digest is lowercase hexadecimal SHA-256 of exactly the
uninterpreted suffix, excluding the known prefix and any bytes outside the
supplied byte view. No fee/tax meaning follows from either length or hash.
Reject truncated mandatory fields and partial known extensions. An exact
historical size remains supported; length alone does not prove that a
historical-sized observation was not truncated in transit. Do not infer
missing extension data to be zero, exempt, or safe.

## Supported sizes

All byte sizes below include the 8-byte discriminator unless stated
otherwise. Dynamic fields use encoded UTF-8 **byte** lengths and vector
element counts, not JavaScript character counts.

| Decoder | Complete known sizes and boundary policy |
| --- | --- |
| Pump.fun BondingCurve | 49 (historical v1), 166 (historical v2), 206 (Block 0 extension); 50–165 and 167–205 are incomplete recognized layouts and rejected; bytes after 206 are unknown. |
| Pump.fun Global | 1088 (historical), 1104 (extension); 1089–1103 rejected, and bytes after 1104 unknown. |
| Pump.fun TradeEvent | 225 for historical v1 (217-byte body); v2 base size is 379 + `ix_name` bytes + 34 × shareholder count, followed by zero, one, or both of two 8-byte fields. Current v2 maximum known field width is therefore 395 + string bytes + 34 × count. Ordinary captured historical buy/sell with quote-transfer fee and no shareholders were 390/391. Current corresponding synthetic widths are 398/399. Partial optional fields are refused, and lengths between v1 and minimum v2 are not treated as arbitrary v1 tails due to the ambiguous truncated-v2 case. |
| Pump.fun CreateEvent | Variable-length name/symbol/URI strings followed by a fixed required suffix; minimum 272 with three empty strings; earlier recorded full payload 343. Decode all three length prefixes and required suffix before describing remaining bytes. |
| Pump.fun CompleteEvent | 144 (32-byte user, mint, bonding curve, 8-byte timestamp, 32-byte quote mint). |
| Pump.fun v3 instructions | 8-byte discriminator; buy and exact-quote-in prefixes 24 (optional raw option byte at 24); sell 24; claims 8; multi-hop 20 + declared hop-fee byte count (bounded to 64). |
| Pump.fun FeeConfig | 97 + 40 × (first + stable tier counts); each tier count bounded to 32. The full exotic flat-fee segment is required; no fee formula change. |
| PumpSwap Pool | 287 decoded bytes, 301 historically observed (14 unknown bytes). The observed 14 bytes have no qualified field meaning. Every byte after 287 is opaque. The exact recorded shape, 301 bytes with 14 zero bytes, is labelled `observed-unmapped`: the known baseline, not drift (rev11-003). Any other tail length, or a non-zero byte in the 14, is `extended-unknown`. One recorded capture is the evidence for the zero tail. |
| PumpSwap SellEvent | 449. |
| PumpSwap BuyEvent | 494 + `ix_name` UTF-8 byte count (515 historical capture). |
| PumpSwap CreatePoolEvent | 344. |

Discriminator guards (<8), checked byte reads, log/CPI framed event
admission and vector bounds are completeness/identity checks, not strict
exact-size requirements. They stay in place. Raw event/account tails
are not proof that either venue actually deployed an extension.

## Layout drift on the read path (owner pick A8)

Queue item decoders-01-layout-drift-signal, 13 Dec 2026, for owner pick A8
(8 Dec 2026 evening) and 6 Dec 2026 #4 ("a detected program change pauses
that integration"). Findings rev11-004 and rev11-003. Same-model review
only; not an audit; nothing here is cleared for real funds.

An `extended-unknown` event or account is longer than its decoder knows, so
the venue program has probably changed.

| Where | Devnet, localnet and synthetic data | Mainnet read path |
| --- | --- | --- |
| `decodePumpfunTransactionDetailed`, `decodePumpswapTransaction` | `extendedUnknown.events` counts every such event of any kind (pump.fun trade, create, complete; PumpSwap swap, create-pool), priced or not. Trades keep their known prefix and carry `layout: "extended-unknown"`. | The same count. The indexer applies the pause. |
| `indexTransactions` | `stats.extendedUnknown`, keyed by venue, counts flagged trades and the events and accounts a decoder reports. The known prefix is indexed with `layout` on the trade payload. `venue` is `observed`. | The venue is paused. No trade of the batch is indexed or priced; each withheld transaction counts under `unclassifiedReasons["venue-program-changed"]`. `venue` is the pause. |
| `decodeBondingCurve`, `decodeGlobalConfig`, `decodePool`, with a read context | Decoded as before. The account's `layout` is the flag. | A drifted account pauses its venue, and every account of a paused venue is refused (`AccountDecodeError` or `PoolDecodeError`, message ending `unavailable: venue program changed`), so no price or quote is made from it. |

The pause is a typed state: `state: "unavailable"`, `reason:
"venue-program-changed"`, `message: "unavailable: venue program changed"`
and the first evidence (a transaction signature and slot, or an account
address). It is distinct from `unknown` and from `observed`. It holds no
price and no amount: nothing is defaulted to 0, and it never reads as safe.

The host states the network. "mainnet" means public read-only data read
behind the `BARK_MAINNET_READ=1` opt-in. These packages read no environment.
Only an explicit `network: "mainnet"` takes the mainnet path. A network that
is not stated, or any other value (also one from untyped input), is never
mainnet: it gets the devnet treatment, so drift is counted and flagged and
nothing is paused or refused (T3 decision t290, 13 Dec 2026: Bark is
devnet-only until an outside audit). This holds for the indexer and for the
account decoders, which apply the rule only when they get a read context
(`{ network, pausedVenues }`). Without a read context an account decode is
unchanged.

### How long a pause lasts and what lifts it

The pause is per venue: a paused pump.fun leaves PumpSwap working, and the
other way round. It lasts for the life of the process. The host keeps one
`pausedVenues` object for the process and passes it to every indexer batch
and every account read. Entries are only ever added. No code path clears a
pause, and no timeout or later known layout lifts it. Without that object a
pause covers the rest of the batch, or the one account read. A recorded
pause acts only on the mainnet path: a batch or account read whose network
is devnet, localnet, synthetic, not stated or any other value neither
applies it nor changes it.

What lifts a pause is a reviewed decoder update: a code change that teaches
the decoder the new layout, reviewed and merged like any decoder change,
then a restart. A restart without a decoder change is not a fix. It only
forgets the pause until the next drifted record pauses the venue again.

When a venue shows `unavailable: venue program changed`, or
`stats.extendedUnknown` is not empty:

1. Keep the venue paused. Do not price, index or quote it by hand.
2. Record the evidence: the signature and slot or account address from the
   pause, and the `unknownTail` length and digest from the decoded record.
3. Open a decoder-update item for the new layout. Its review decides the
   field meanings; until then the unknown bytes have none.

Wiring the runner, the CLI, the projection adapters and the health surface
to pass `network` and one `pausedVenues` object, and to show the counter, is
outside this item (`decoders-01b-drift-host-wiring`). Until it lands the
runner's batches state no network, so they are counted and flagged and never
paused. That wiring must pass `network: "mainnet"` wherever the host reads
mainnet behind `BARK_MAINNET_READ=1`; otherwise the A8 pause never fires.

## Block 0 extension fields (raw bytes only)

| Published field identity | Byte interval, inclusive start/exclusive end |
| --- | --- |
| BondingCurve `created_at_slot` | [166, 174) |
| BondingCurve `tax_exempt_creator` | [174, 206) |
| Global `min_configurable_creator_fee_bps` | [1088, 1096) |
| Global `block0_tax_bps` | [1096, 1104) |
| TradeEvent `block0_fee` | next 8 bytes after the complete v2 prefix and present 8-byte quote-transfer-fee field |

These are byte slices only, separate from the unknown suffix.
Absence is null; a present all-zero slice remains bytes, not a zero fee
claim. Historical quote-transfer-fee handling is unchanged. No new
Block 0 fields are established for PumpSwap; it preserves unknown bytes
without naming them as a tax. The old numeric/identity compatibility
fields for the new Pump.fun extension remain null. This document
supersedes the interpretation of these fields as numeric observations in
the prior decoder/projection notes. The synthetic projection can retain
the layout extension identity and original event reference, but does not
turn Block 0 byte slices into numeric fee or identity observations.
`TODO(frontier: F3)`: qualified semantic interpretation requires
independent protocol and accounting review; no fee, tax, exemption,
claim, settlement, transaction construction or money-moving behavior is
introduced here.
