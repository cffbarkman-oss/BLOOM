/**
 * @bark/rewards - the payout side of the product.
 *
 * Three mechanisms, all verified in competitor documentation during the research pass
 * (docs/research/bark-map.md, F28-F30, F35):
 *
 *   cashback  - volume-tiered rebate, capped so it can never exceed the fee that funded it
 *   referral  - multi-level split with a hard ceiling and a three-level maximum
 *   milestones - creator share that rises with cumulative volume instead of being flat
 *
 * All three are pure functions over integers. None of them reads a clock or a database, so the
 * numbers a user is shown can be recomputed from chain data by anyone who cares to check.
 */

export * from "./cashback.js";
export * from "./referral.js";
export * from "./milestones.js";
export * from "./cashback-precise.js";
