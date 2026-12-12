# Fee routes: the account model

Every competitor splits a trade fee several ways - protocol, creator, referrer, sometimes a holder
pool or locked liquidity (F27, F35, F36). Each split is an **account-model decision, not a maths
one**, and the decision that matters is ownership: an address that can claim, and a destination that
cannot be redirected.

packages/launch/src/routes.ts turns a policy into a plan.

---

## Five routes, three invariants

~~~ts
interface FeeRoute {
  id: "protocol" | "creator" | "referral" | "holders" | "liquidity";
  bps: number;
  destination: { kind: "wallet" | "pda"; address?: string; seeds?: string[] };
  permissionless: boolean;
  bucket: FeeBucket;
}
~~~

1. **Routes sum to exactly 10,000 bps.** A plan that does not add up is a plan with an unowned fee,
   and an unowned fee becomes someone's surprise.
2. **A protocol route is mandatory**, because above 0 bps it absorbs rounding. Without one, integer
   division leaves stray lamports that belong to nobody. A 0 bps protocol route is still required
   but absorbs nothing (see Payout arithmetic).
3. **Destinations must be specified** - a wallet address or PDA seeds, never "the treasury".

Two route-specific rules, both learned from how competitors get this wrong:

- **A holder pool must be a PDA, not a wallet.** A wallet address for holder rewards is a promise
  that one key holder can withdraw the pool.
- **Liquidity fees must be permissionless**, i.e. collectable by anyone into a locked position. A
  liquidity route that only the creator can trigger is a rug switch with a respectable name.

---

## Payout arithmetic

Every route floors. Above a 0 bps protocol share, the protocol takes its own share **plus every
rounding remainder**. So the parts always sum exactly to the whole, and a fee too small to divide
(3 lamports, say) goes entirely to the protocol rather than being lost.

Above 0 bps that is the same rule as the fee split in @bark/rewards, applied one level up: the
platform absorbs the rounding, never the user.

At a 0 bps protocol share the protocol route is paid nothing, not the remainder (owner decision,
Charlie, 10 Dec 2026). What routePayout() does not pay the other routes now stays unpaid, where the
fee is held, and each route's `carry` records the fraction of a lamport it earned but was not paid.
The returned amounts then sum to less than the fee by exactly that unpaid amount; a fee of 3
lamports split between creator and referral at 5,000 bps each pays each 1 lamport, leaves 1 lamport
unpaid, and returns a carry of half a lamport for each. Pass the carries into the next payout and a
route is paid a lamport as soon as its fractions reach one, within that payout's own fee. With the
carries passed, the total left unpaid across payouts equals the sum of the carries: less than one
lamport per other route, so at most a few lamports. A payout never pays more than its own fee, so
a later payout settles carries out of its own fee and never releases lamports held back earlier.
Today no production code calls routePayout(); any
future production caller must pass the carries and settle them, so no earned fee is stranded (O5).

---

## Claims attach to routes

toClaimPolicies() converts each route into the ClaimPolicy the ledger enforces - a claimer, a
canonical destination and whether anyone may trigger collection. This is what makes the plan
operable: a keeper or a bot can pay to release a creator's fees and cannot redirect a lamport,
because the destination is fixed by the route, not supplied by the caller.

---

## What is deliberately undecided

- **On-chain account layout.** PDA seeds are symbolic here; the program decides the actual
  derivation and bump. Writing seeds into a report would be a guess dressed as a spec.
- **Upgrade authority.** Who can change routes after launch is a governance decision with real
  consequences - Raydium's 2026-08-17 fee-key change (F25) is the cautionary example. The model
  assumes routes are immutable after creation; if Bark ever wants mutability, it needs a timelock
  and a public announcement, not an admin function.
- **Cross-chain routing.** One route table per chain, when there is a second chain.

---

## Tests

Nine tests cover a complete plan, the 10,000 bps invariant, the mandatory protocol route, duplicate
ids, unspecified destinations, the holder-pool PDA rule, permissionless liquidity, exact payout
sums including a 3-lamport fee and a rounding case, and conversion into claim policies.
