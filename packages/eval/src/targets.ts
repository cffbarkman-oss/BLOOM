/**
 * Choosing exactly which labels a run should score.
 *
 * The pipeline is resumable from its cache, but a run can also be pointed at an explicit list - the unscored
 * records from a partial matrix, or a hand-picked set. The selector reports what the list asked for and which
 * mints it could not find, so a typo in the list is visible rather than silently shrinking the run.
 */

export interface TargetSelection<T> {
  selected: T[];
  /** Distinct mints the request named. */
  requested: number;
  /** Requested mints with no matching row, in request order. */
  missing: string[];
}

export function selectTargets<T extends { mint: string }>(rows: T[], mints: string[]): TargetSelection<T> {
  const wanted = new Set(mints);
  const selected = rows.filter((row) => wanted.has(row.mint));
  const found = new Set(selected.map((row) => row.mint));
  return { selected, requested: wanted.size, missing: [...wanted].filter((mint) => !found.has(mint)) };
}
