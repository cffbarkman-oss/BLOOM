# Attribution: what each venue can actually charge

F63 found four mechanisms and one absence. The differences are material enough that a product
showing one rate everywhere would be wrong on at least three venues - so the mechanism is data, not
prose, and the order path can refuse a fee the venue cannot honour **before** anything is signed.

---

## The five declared mechanisms

| Venue | Mechanism | Constraint |
| --- | --- | --- |
| Jupiter | referral parameters on the order | 50-255 bps, **20% kept by Jupiter** |
| Raydium LaunchLab | referrer in the link | fixed **10 bps** |
| Meteora DBC | on-chain fee-sharing vault | 2-5 recipients, share-defined |
| Velocity | builder id + pre-approved rate | tenths of a basis point |
| pump.fun | **none** | no attribution field exists |

~~~ts
checkFee(venue, requestedBps) -> { ok: true, netBps } | { ok: false, reason }
~~~

---

## Three decisions worth stating

1. **netBps, not the headline.** A 100 bps Jupiter fee returns **80**, because a rate that ignores
   the platform's share is the same class of error as an all-in price that hides rent.
2. **A vault has nothing to distribute at zero.** Zero is refused for vault and builder mechanisms
   rather than accepted as a no-op, because a zero share is a configuration mistake, not a decision.
3. **An undeclared venue is an error.** Not a silent success: the check refuses to certify a fee on
   a venue it does not know, which is the difference between a capability table and a wish.

---

## What it does not do

- **No charge is constructed.** This validates a number; the instruction that moves lamports is
  still the fee-route work (ledger item 9).
- **No pump.fun workaround.** The finding's honest options are a separate approved instruction or no
  fee; this module says which, and does not invent a third.
- **No rate research.** The numbers come from F63's citations; if a venue changes them the test
  should change with it, deliberately.

---

## Tests

Nine tests: the Jupiter range and the 20% cut, the inclusive boundaries, refusal outside the range,
a venue with no attribution field, a link venue's single fixed rate, a vault and a builder refusing
zero, negative and non-integer inputs, an undeclared venue, and a check that the declared mechanism
kinds stay within the five documented ones.
