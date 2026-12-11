/**
 * Belief sentiment from the observed mobile screens: believers versus doubters.
 *
 * The app screenshot shows a person page with 1,209 believers, 1,318 doubters and a 48% BELIEF gauge. The
 * split reproduces it exactly (1,209 / 2,527 = 47.8%, rounded to 48), which is why this is modelled and the
 * share-purchase arithmetic - where the screenshot contradicts itself - is not.
 */

export interface BeliefSplit {
  believers: number;
  doubters: number;
  total: number;
  /** Whole-percent belief share, or null when there are no participants at all. */
  beliefPct: number | null;
}

export function beliefSplit(believers: number, doubters: number): BeliefSplit {
  if (!Number.isInteger(believers) || believers < 0) throw new Error("believers must be a non-negative integer");
  if (!Number.isInteger(doubters) || doubters < 0) throw new Error("doubters must be a non-negative integer");
  const total = believers + doubters;
  return { believers, doubters, total, beliefPct: total === 0 ? null : Math.round((believers / total) * 100) };
}
