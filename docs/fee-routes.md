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
2. **A protocol route is mandatory**, because it absorbs rounding. Without one, integer division
   leaves stray lamports that belong to nobody.
3. **Destinations must be specified** - a wallet address or PDA seeds, never "the treasury".

Two route-specific rules, both learned from how competitors get this wrong:

- **A holder pool must be a PDA, not a wallet.** A wallet address for holder rewards is a promise
  that one key holder can withdraw the pool.
- **Liquidity fees must be permissionless**, i.e. collectable by anyone into a locked position. A
  liquidity route that only the creator can trigger is a rug switch with a respectable name.

---

## Payout arithmetic

Every route floors; the protocol takes its own share **plus every rounding remainder**. So the parts
always sum exactly to the whole, and a fee too small to divide (3 lamports, say) goes entirely to
the protocol rather than being lost.

That is the same rule as the fee split in @bark/rewards, applied one level up: the platform absorbs
the rounding, never the user.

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
