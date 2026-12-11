/**
 * Activity-matched placebos.
 *
 * The launchpad paper (F46) compares detected wallet groups against "an activity-matched
 * placebo set" - wallets doing comparable volume that were not flagged. Without that control,
 * any detector looks good, because busy wallets are busy for many reasons.
 *
 * This module builds the control: for every positive, find a negative from the same activity
 * bucket, without reuse. If the bucket runs dry, it reports the shortfall instead of quietly
 * reusing a wallet.
 */

import type { Labeled } from "./metrics.js";

export interface PlaceboResult {
  pairs: Array<{ positive: Labeled; placebo: Labeled }>;
  unmatched: Labeled[];
}

/**
 * Matches each positive to a negative in the same bucket.
 *
 * The bucket key is supplied by the caller (volume decile, age band, trade count) because
 * "activity" is domain-specific and a wrong matching key produces a fake result.
 */
export function activityMatchedPlacebo(
  positives: Labeled[],
  negatives: Labeled[],
  bucketOf: (sample: Labeled) => string,
): PlaceboResult {
  const pool = new Map<string, Labeled[]>();
  for (const negative of negatives) {
    const key = bucketOf(negative);
    const list = pool.get(key) ?? [];
    list.push(negative);
    pool.set(key, list);
  }

  const pairs: Array<{ positive: Labeled; placebo: Labeled }> = [];
  const unmatched: Labeled[] = [];

  for (const positive of positives) {
    const key = bucketOf(positive);
    const candidates = pool.get(key);
    const placebo = candidates?.shift();
    if (placebo === undefined) {
      unmatched.push(positive);
      continue;
    }
    pairs.push({ positive, placebo });
  }

  return { pairs, unmatched };
}

/** Share of positives that found a matched control. Below 0.8 the result is not trustworthy. */
export function matchRate(result: PlaceboResult): number {
  const total = result.pairs.length + result.unmatched.length;
  return total === 0 ? 0 : result.pairs.length / total;
}
