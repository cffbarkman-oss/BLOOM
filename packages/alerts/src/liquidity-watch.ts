/**
 * A watchlist that turns repeated liquidity observations into drop alerts.
 *
 * The provider is injected so this package keeps no HTTP client of its own: the CLI or a scheduler passes
 * something that returns a mint's deepest pair liquidity, and this class decides when a change is an alert.
 * The first observation only seeds the baseline - it cannot know what a drop means yet.
 */

import { liquidityDropAlert, type LiquidityDropAlert, type LiquidityDropOptions } from "./liquidity-drop.js";

export interface WatchEntry {
  usd: number;
  observedAt: number;
  /** Highest liquidity seen since the baseline was seeded. */
  peakUsd: number;
}

export interface PollResult {
  alerts: LiquidityDropAlert[];
  observed: number;
  /** Mints whose provider call or observation failed; their baseline is left untouched. */
  failed: string[];
}

export interface LiquidityWatchOptions extends LiquidityDropOptions {
  /** Minimum seconds between alerts for the same mint. Default 900 (15 minutes). */
  minAlertIntervalSeconds?: number;
}

export class LiquidityWatch {
  private readonly entries = new Map<string, WatchEntry>();
  private readonly lastAlertAt = new Map<string, number>();
  private readonly minAlertIntervalSeconds: number;

  constructor(private readonly options: LiquidityWatchOptions = {}) {
    this.minAlertIntervalSeconds = options.minAlertIntervalSeconds ?? 900;
  }

  get size(): number {
    return this.entries.size;
  }

  entry(mint: string): WatchEntry | undefined {
    return this.entries.get(mint);
  }

  reset(mint: string): void {
    this.entries.delete(mint);
    this.lastAlertAt.delete(mint);
  }

  /** Baselines for persistence. Plain data, so any store can hold it. */
  toJSON(): Record<string, WatchEntry> {
    return Object.fromEntries(this.entries);
  }

  /**
   * Restores baselines from untrusted stored data.
   *
   * A corrupt or hand-edited state file must not take the scheduler down, and it must not fabricate a baseline
   * that turns the next real reading into a false alert. Invalid entries are skipped and counted.
   */
  static fromJSON(saved: unknown, options: LiquidityDropOptions = {}): { watch: LiquidityWatch; skipped: number } {
    const watch = new LiquidityWatch(options);
    let skipped = 0;
    if (typeof saved !== "object" || saved === null) return { watch, skipped };
    for (const [mint, value] of Object.entries(saved as Record<string, unknown>)) {
      if (typeof value !== "object" || value === null) { skipped += 1; continue; }
      const entry = value as { usd?: unknown; observedAt?: unknown };
      if (typeof entry.usd !== "number" || !Number.isFinite(entry.usd) || entry.usd < 0) { skipped += 1; continue; }
      if (typeof entry.observedAt !== "number" || !Number.isFinite(entry.observedAt)) { skipped += 1; continue; }
      const peakUsd = typeof (entry as { peakUsd?: unknown }).peakUsd === "number" && Number.isFinite((entry as { peakUsd: number }).peakUsd)
        ? Math.max((entry as { peakUsd: number }).peakUsd, entry.usd)
        : entry.usd;
      watch.entries.set(mint, { usd: entry.usd, observedAt: entry.observedAt, peakUsd });
    }
    return { watch, skipped };
  }

  /**
   * Seeds or updates one observation. Null means "no pair", which is not a zero and never alerts.
   *
   * Two baselines are checked: the previous observation catches a sudden collapse, and the peak catches a
   * slow bleed that loses the same amount across several rounds. Live monitoring found the second case - a
   * mint fell 21%, 6% and 21% in consecutive rounds, about 42% in total, and a previous-only baseline stayed
   * silent the whole time.
   */
  observe(mint: string, usd: number | null, now: number): LiquidityDropAlert | null {
    if (usd === null) return null;
    if (!Number.isFinite(usd) || usd < 0) throw new Error("current liquidity must be zero or more");
    const previous = this.entries.get(mint);
    const peakUsd = Math.max(previous?.peakUsd ?? usd, usd);
    // A zero baseline cannot define a percentage drop, but a positive historical peak still can.
    const fromPrevious = previous === undefined || previous.usd === 0 ? null
      : liquidityDropAlert(mint, { previousUsd: previous.usd, currentUsd: usd }, this.options);
    const fromPeak = previous === undefined || previous.peakUsd === 0 ? null
      : liquidityDropAlert(mint, { previousUsd: peakUsd, currentUsd: usd }, this.options);
    const alert = fromPrevious !== null && fromPeak !== null
      ? (fromPeak.dropBps > fromPrevious.dropBps ? fromPeak : fromPrevious)
      : (fromPeak ?? fromPrevious);
    this.entries.set(mint, { usd, observedAt: now, peakUsd });
    if (alert === null) return null;
    const last = this.lastAlertAt.get(mint);
    if (last !== undefined && now - last < this.minAlertIntervalSeconds) return null;
    this.lastAlertAt.set(mint, now);
    return alert;
  }

  /** Reads each mint once, sequentially: a public endpoint is not a place for parallel scans. */
  async poll(
    mints: string[],
    provider: (mint: string) => Promise<number | null>,
    now: number,
  ): Promise<PollResult> {
    const alerts: LiquidityDropAlert[] = [];
    const failed: string[] = [];
    let observed = 0;
    for (const mint of mints) {
      try {
        const usd = await provider(mint);
        const alert = this.observe(mint, usd, now);
        if (usd !== null) observed += 1;
        if (alert !== null) alerts.push(alert);
      } catch {
        failed.push(mint);
      }
    }
    return { alerts, observed, failed };
  }
}
