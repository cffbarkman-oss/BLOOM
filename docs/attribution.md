# Attribution: what each venue can actually charge

F63 found four mechanisms and one absence. The differences are material enough that a product
showing one rate everywhere would be wrong on at least three venues - so the mechanism is data, not
prose, and the order path can refuse a fee the venue cannot honour **before** anything is signed.

---

## The five declared mechanisms

| Venue | Mechanism | Constraint on a non-zero fee | At 0 |
| --- | --- | --- | --- |
| Jupiter | referral parameters on the order | 50-255 bps, **20% kept by Jupiter** | ok, `netBps 0` |
| Raydium LaunchLab | referrer in the link | fixed **10 bps** (see the note on `max_share_fee_rate` below) | ok, `netBps 0` |
| Meteora DBC | on-chain fee-sharing vault | 2-5 recipients, share-defined | ok, `netBps 0` |
| Velocity | builder id + pre-approved rate | tenths of a basis point | ok, `netBps 0` |
| pump.fun | **none** | no attribution field exists; every non-zero fee is refused | ok, `netBps 0` |

~~~ts
checkFee(venue, requestedBps) -> { ok: true, netBps } | { ok: false, reason }
~~~

The order of the checks is fixed: a negative or non-integer number is refused first, an undeclared
venue second, and only then is 0 accepted. Every non-zero rule comes after that and is unchanged.

---

## Three decisions worth stating

1. **netBps, not the headline.** A 100 bps Jupiter fee returns **80**, because a rate that ignores
   the platform's share is the same class of error as an all-in price that hides rent.
2. **Zero is a valid fee and means "attach no attribution".** Owner decision F3 (8 Dec 2026,
   zero-fee SPEC row Z37): `checkFee(venue, 0)` returns `{ ok: true, netBps: 0 }` on every declared
   venue. Bark's default share is 0 (F1, F2, C3), so zero is the decision, not a configuration
   mistake. At 0 the order carries no referral parameters, no referrer, no vault share and no
   builder fee. Before F3 the check refused 0 on all five venues, each with a different reason.
   `netBps 0` is Bark's share only. It is not the user's cost and it is not a statement that the
   venue is free: venue, creator-minimum, LP and network fees stay and are disclosed, not zeroed
   (F2), and a venue fee that is not reported is unknown, never 0 (F5).
3. **An undeclared venue is an error.** Not a silent success: the check refuses to certify a fee on
   a venue it does not know, which is the difference between a capability table and a wish. That
   holds at 0 too, and for a name the table only inherits from `Object.prototype` (`toString`).

---

## The launch venues' real fee levers

The mechanism column above is how a frontend attaches a fee to a trade. On the two launch venues a
platform can also take a share through the venue's own launch config. `VENUE_ATTRIBUTION.meteoraDbc`
and `VENUE_ATTRIBUTION.raydiumLaunchLab` carry those fields in an optional `levers` entry, each with
the value at which Bark takes nothing. Any share Bark takes through one of them is a Bark fee (C3):
0 by default, and changing it is fee code that needs the owner's sign-off.

This is data only. No code reads `levers` to compute, check or build a fee, and `checkFee` ignores
it. The values are a desk reading of public source and docs (`res-launch-venue-fee-config`, 9 Dec
2026, sections 1.4 and 2.6), not an observed run. LaunchLab's program source is not public, so its
rows are unverified against the program. The tables list the Bark-take levers, not a full config.

**Meteora DBC** (`ConfigParameters`, `create_config`; section 1.4)

| Field | Zero-Bark value | Note |
| --- | --- | --- |
| `creator_trading_fee_percentage` | 100 | partner trading fee and partner surplus are then 0 |
| `partner_liquidity_percentage` | 0 | no partner LP |
| `partner_permanent_locked_liquidity_percentage` | 0 | no partner LP |
| `partner_liquidity_vesting_info.vesting_percentage` | 0 | no partner LP |
| `pool_creation_fee` | 0 | |
| `migration_fee.fee_percentage` | 0 | its creator share must then be 0 too |
| `fee_claimer` | creator | on a per-launch config; a leftover LP position can be minted to this key |
| `leftover_receiver` | creator | leftover base tokens |
| `transfer_fee_parameters` | none | no Token-2022 transfer fee |

At these values the creator receives the whole non-protocol share of DBC's 0.25% minimum fee. It is
shown as "creator fee 0.20% (venue minimum)" (owner decisions K2 and Money 1 A). The other 0.05% is
Meteora's. After graduation the pool is DAMM v2 at 0.10%, the venue minimum (Money 12 A). None of
this is a Bark fee, and none of it is zeroed by `checkFee(venue, 0)`.

**Raydium LaunchLab** (`PlatformParams` / `PlatformConfig`, per-trade arguments; section 2.6)

| Field | Zero-Bark value | Note |
| --- | --- | --- |
| `fee_rate` | 0 | platform fee; that the program accepts 0 is unverified |
| `creator_fee_rate` | 0 | the creator default (F2), not a Bark take |
| `migrate_nft_info.platform_scale` | 0 | no platform Fee Key |
| `migrate_nft_info.creator_scale` | 0 | the venue requires 0 |
| `migrate_nft_info.burn_scale` | 1,000,000 | full burn |
| `platform_vesting_scale` | 0 | no platform token allocation |
| `platform_cp_creator` | default | the launch creator, never Bark |
| `transfer_fee_extension_auth` | default | no Token-2022 transfer fee |
| `share_fee_rate` | 0 | per trade; this is the 10 bps link, and it is added to the user's cost |

**The 10 bps link holds only where `max_share_fee_rate` allows it.** The link rate is the per-trade
`share_fee_rate` (1,000 on a 1,000,000 denominator), and each LaunchLab `GlobalConfig` caps it with
`max_share_fee_rate`. A read-only mainnet read on 10 Dec 2026 (`res-venue-fee-mainnet-read`, finding
M12) found that cap at 0 on 683 of 686 configs and at 10,000 on three. `checkFee("raydiumLaunchLab",
10)` does not look at the config: its `ok` is unverified per config. It has no effect while Bark's
share is 0, and the link is excluded anyway because it raises the user's cost (F2, C4).

---

## What it does not do

- **No charge is constructed.** This validates a number; the instruction that moves lamports is
  still the fee-route work (ledger item 9).
- **No pump.fun workaround.** The finding's honest options are a separate approved instruction or no
  fee; this module says which, and does not invent a third.
- **No rate research.** The numbers come from F63's citations; if a venue changes them the test
  should change with it, deliberately.
- **No launch config is built or checked.** The levers are a list to read, not a validator: nothing
  here compares a venue config with them.
- **No all-in cost.** `netBps` is Bark's share. What the user pays on a venue is the cost
  disclosure's job.

---

## Tests

Nine tests: the Jupiter range and the 20% cut, the inclusive boundaries, refusal outside the range,
a venue with no attribution field, a link venue's single fixed rate, a vault and a builder at zero
and above it, negative and non-integer inputs, an undeclared venue, and a check that the declared
mechanism kinds stay within the five documented ones.

The zero rule (F3) is checked inside those tests: 0 is ok with `netBps 0` on all five venues; 0 on
an undeclared or inherited name is refused; 1 bps is still refused on Jupiter and pump.fun; nothing
near zero (-1, 0.5, NaN) passes as zero. The last test also pins the mechanism numbers and the two
levers lists field by field. The test "a vault has nothing to distribute at zero, and a builder fee
needs approval" keeps its title so the test inventories do not change; its two zero assertions were
`false` before F3 and are `true` on purpose.
