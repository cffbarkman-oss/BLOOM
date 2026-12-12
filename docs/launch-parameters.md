# Launch parameters: the six knobs, as code

The research map (docs/research/bark-map.md, F25 and F26) found that Raydium LaunchLab exposes
supply-on-curve, target, curve percentage, vesting, creator fee and post-migration policy, while
Meteora DBC adds configurable multi-segment curves and a decaying fee schedule. This document
records the subset Bark implements, why each bound exists, and where it lives in code.

The rule followed throughout: **a creator may configure a launch, but may not configure one that is
mathematically unfair.** Bounds are part of the product, not a back-office setting.

---

## The configuration

~~~ts
interface LaunchConfig {
  totalSupply: bigint;      // base units
  onCurveBps: number;       // share sold on the curve
  targetLamports: bigint;   // quote raised before graduation
  protocolFeeBps: number;
  creatorFeeBps: number;
  referralFeeBps: number;
  feeSchedule: FeeSchedule;
  migration: "cpmm" | "damm-v2" | "pumpswap";
}
~~~

Implemented in packages/launch/src/config.ts.

| Field | Bound | Why this bound |
| --- | --- | --- |
| onCurveBps | 1,000-9,000 | below 10% the curve cannot price discovery; above 90% there is no float |
| targetLamports | at least 24 SOL | Raydium's configurable floor; matching it keeps launches comparable |
| any single fee | at most 500 bps | no single recipient should take more than half a percent per trade |
| sum of fees | at most 1,000 bps | the market ceiling is about 1% and a trade must remain worth making |

Validation returns **named error codes** rather than a boolean, so a UI can explain the rejection
instead of saying "invalid configuration".

---

## The decaying fee schedule

~~~ts
interface FeeSchedule {
  mode: "fixed" | "linear" | "exponential";
  cliffBps: number;   // fee at open
  floorBps: number;   // fee at and after the final period
  periods: number;    // decay steps
}
~~~

Implemented in packages/launch/src/fee-schedule.ts.

- **fixed** - the fee never changes. Simple, and the reason sniping is profitable everywhere.
- **linear** - decreases by the same amount each period. Meteora's documentation calls this "a
  clear anti-sniper schedule", and it is: the first block pays the cliff, the patient pay the floor.
- **exponential** - decreases by a constant ratio each period, converging exactly on the floor.

Two decisions worth stating:

1. **An exponential schedule requires a non-zero floor**, because a geometric decay never reaches
   zero. Rather than silently approximating, validation rejects it and points the creator at linear.
2. **Period 0 always pays the cliff**, and negative periods clamp to 0. Off-by-one fees at launch
   are how a launch looks rigged.

Rendering the schedule is a first-class requirement: scheduleTable() exists so the creator - and
every buyer - can see the fee curve before signing. A schedule a user cannot see is
indistinguishable from a hidden fee.

---

## Splitting the fee exactly

Implemented in packages/launch/src/fees.ts.

Every share is floored. Above a 0% protocol rate, the remainder goes to the protocol:

~~~ts
const share = (bps) => (gross * BigInt(bps)) / 10_000n;
const dust = gross - creator - referral - protocolBase;
~~~

Above a 0% protocol rate this makes the split exact by construction: **the parts always sum to the
whole**, and the rounding direction is a documented decision rather than an accident. splitFee()
returns the dust explicitly so a UI can show it, and assertSplitBalances() fails loudly in tests if
the invariant ever breaks.

At a 0% protocol rate the protocol receives nothing, not the remainder (owner decision, Charlie,
10 Dec 2026). The remainder is not charged: the returned `gross` is the sum of the floored creator
and referral shares, which can be less than the fee passed in, and the dust is 0. The parts still
sum to the returned `gross`, the fee actually charged. Example: a fee of 1,000 lamports with a
creator share of 30 bps, no referral share and a 0% protocol rate gives creator 3, protocol 0,
charged 3. Above 0% nothing changes.

---

## What this deliberately does not model

- **Priority fees, signature fees and rent.** Those are network and account costs, not platform
  take. Conflating them is how a UI ends up hiding the true cost of a trade; they belong in the
  execution layer, which reports total lamport cost.
- **Multi-segment curves.** Meteora supports up to 16 points. Bark starts with a single constant
  product and a decaying fee, because a piecewise curve is a governance surface before it is a
  feature.
- **Vesting.** Aka's staged drops and Raydium's optional vesting are the model, but the schedule
  must be computable from public state before it ships. That is the next package, not this one.

---

## Tests

Eleven tests in packages/launch/test/launch.test.ts cover the bounds, both decay modes, period
clamping, exact splitting of awkward amounts, dust assignment and the documented constants. They run
offline, like every other test in this repository.

---

## Reserved supply with staged release

Modelled on Aka (F05), whose API exposes reservePercent, reserveAmount, dropBalanceNative and
dropNextRoundMinTimestamp — the schedule as **data**, not as a promise. Implemented in
packages/launch/src/reserved.ts.

~~~ts
interface ReservedSupply {
  reservedBps: number;              // share of total supply held back
  rounds: { opensAt: number; shareBps: number }[];  // must sum to 10000 bps
}
~~~

Design rules, each of which exists because its absence would be exploitable:

1. **The schedule is a pure function of public config and time.** No clock is read inside the
   module; every call takes nowSeconds. That makes the release reproducible by anyone, including a
   sceptical buyer auditing the token page.
2. **Rounds must sum to exactly 10,000 bps.** A schedule that does not add up is a schedule with a
   hidden remainder.
3. **Rounds must open in strictly increasing time order.** Simultaneous rounds are indistinguishable
   from a single larger unlock, which is how "staged" drops turn out to be one dump.
4. **Release is floored once at the end**, not per round, so the final round releases exactly the
   reserved amount and no dust is stranded in the reserve account.
5. **On-curve share plus reserved share may not exceed the supply.** A launch cannot promise 80% to
   the curve and 65% to a reserve; validation rejects it with reserved-overflows-supply.

reserveTable() returns the whole schedule with cumulative basis points and released amounts, for
rendering beside the trade panel. The same rule as the fee schedule applies: **a release schedule a
buyer cannot see is indistinguishable from a hidden unlock.**

Eight additional tests cover zero release before the first round, accumulation, exact final release,
the next-round pointer, the table, and the rejection paths.

---

## Still not modelled

- **Who receives the reserve** and how claims are authorised. That is an account-model decision.
- **Multi-segment curves.** Unchanged from above: a governance surface before a feature.
- **Liquidity locks.** Meteora exposes them as configuration; Bark should add them with the
  migration module, not before.


---

## Migration: surplus, leftover and the fee key

Implemented in packages/launch/src/migration.ts, from F43. Graduation is where a launch quietly
divides the remaining value, so every part of the division is declared before the token exists.

~~~ts
interface MigrationConfig {
  venue: "cpmm" | "damm-v2" | "pumpswap";
  surplusCreatorBps: number;   // + surplusProtocolBps must equal 10000
  surplusProtocolBps: number;
  leftoverReceiver: "creator" | "treasury" | "burn";
  lockBps: number;             // share of LP locked permanently
  feeKeyOwner: "creator" | "platform" | "split";
}
~~~

Four rules:

1. **The surplus split must sum to exactly 10,000 bps.** Surplus is quote reserve minus threshold,
   and it only exists when the completing swap overshoots. An incomplete split leaves value
   unowned, which is how a launch ends with a stranded balance and an argument.
2. **Leftover has a named receiver.** Unsold base tokens on a fixed supply always exist; "it stays
   in the pool account" is not a policy.
3. **Locked liquidity is permanent, and its fee stream is an owned object.** Raydium's Burn & Earn
   escrows the position forever while a transferable Fee Key carries the right to collect fees. A
   split key requires both owners to hold a non-zero share - otherwise one of them owns nothing
   while the UI says otherwise.
4. **The policy is fixed at configuration time.** Raydium's 2026-08-17 upgrade moved the migration
   fee position from creator to platform after launches had already been sold. Bark's config
   cannot be reinterpreted at migration; the plan either matches it or planBalances() fails.

planBalances() asserts that pool quote + surplus equals the reserve, and surplus shares sum to the
surplus. If the accounting does not close, the migration does not happen.

Nine tests cover exact-threshold completions, overshoot splitting, dust assignment, a reserve below
threshold (a caller error, not a zero surplus), lock bounds, the split-key rule, and the balancing
invariant.
