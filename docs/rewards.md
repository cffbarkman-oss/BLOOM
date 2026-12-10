# Rewards: cashback, referral and milestone creator fees

Three payout mechanisms, each taken from a competitor's published design and each rebuilt with the
invariant that makes it safe. Implemented in packages/rewards, tested offline.

The shared rule: **a payout the platform cannot fund is a bug, not a growth strategy.** Every cap
below exists to keep the promise smaller than the revenue.

---

## Cashback: BONKbot's shape, with a ceiling that binds

BONKbot publishes 13 volume tiers from Iron at 5% to Platinum III at 25% (F29); Axiom publishes 7
from 0.05% to 0.25% (F35). Both select a tier by trailing volume and pay it in SOL.

~~~ts
interface CashbackProgram { tiers: CashbackTier[]; maxCashbackBps: number }
~~~

Rules:

1. **The first tier starts at zero volume**, so there is no band of users who earn nothing.
2. **Tiers ascend by volume**, so a higher tier can never be reached earlier.
3. **No tier may exceed maxCashbackBps, which may not exceed 10,000.** A rebate above the fee it
   refunds is the platform paying people to trade - a growth strategy until it is a solvency event.

For Bark, five tiers are enough. BONKbot's thirteen exist to make the ladder feel long; the
retention effect comes from the top tier being reachable, not from the rungs.

---

## Referral: three levels, hard ceiling

BONKbot pays a flat 30% revenue share across three levels (F30); Trojan runs five layers starting
at 27.5% (F30). Multi-level compensation is regulated marketing in several jurisdictions, and a
five-layer chain pays people for recruiting rather than for trade.

~~~ts
interface ReferralProgram { levelShareBps: number[]; maxTotalBps: number }
~~~

Rules:

1. **At most three levels are modelled.** The module refuses a fourth with too-many-levels.
2. **The sum of levels may not exceed maxTotalBps**, and maxTotalBps must be below 10,000 - a
   referral program can never consume the whole fee.
3. **Integer division floors each level and the dust stays with the platform.** The split always
   sums to no more than the fee, never more.

Bark should pay referral in the quote token, per trade, with a single claim transaction - the
mechanism competitors verified as workable, without the pyramid.

---

## Milestone creator fees: paying for survival, not for launch

Raydium pays creators a flat platform-set rate (F25); Meteora makes it configurable per launch
(F26). Neither rewards the thing buyers care about: the token still trading next week.

~~~ts
interface CreatorFeeSchedule { milestones: Milestone[]; maxCreatorFeeBps: number }
interface Milestone { minVolumeLamports: bigint; creatorFeeBps: number }
~~~

Rules:

1. **A rate must be defined from zero volume** - no gap where the creator earns nothing and the
   platform keeps everything.
2. **Milestones ascend by volume and rates never decrease.** A reached milestone stays earned;
   retroactively lowering a rate is exactly the move Raydium's 2026-08-17 upgrade made at the
   platform level, and this module makes it impossible at the creator level.
3. **The ceiling is 10% (1,000 bps).** A creator may not take more than a tenth of a trade, at any
   milestone.

creatorFeeBpsAt() is a pure function of cumulative volume, so a creator can verify their own
earnings from chain data and a buyer can see what the creator is being paid. nextMilestone() powers
the "next unlock" display without a database.

---

## What is deliberately missing

- **Points systems.** Axiom and Trojan both run them (F35, F30); they are a loyalty ledger, not a
  payout, and they belong with the product layer once there is a product to be loyal to.
- **Token-based revenue share.** Banana Gun routes 40% of revenue to holders of 50+ BANAAN (F28).
  That is a security-shaped promise in most jurisdictions and should not be built by accident.
- **Cross-chain referral attribution.** Axiom spans Solana, BSC and Ethereum. Bark should not,
  until the second chain exists.

---

## Tests

Ten tests cover tier selection at boundaries, the rebate ceiling, referral split exactness and
dust, the three-level limit, over-ceiling totals, milestone selection, the forward pointer and
both rejection paths (rate decrease, ceiling too high).
