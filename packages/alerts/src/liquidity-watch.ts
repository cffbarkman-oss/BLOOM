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
}

export interface PollResult {
  alerts: LiquidityDropAlert[];
  observed: number;
  /** Mints whose provider call failed; their baseline is left untouched. */
  failed: string[];
}

export class LiquidityWatch {
  private readonly entries = new Map<string, WatchEntry>();

  constructor(private readonly options: LiquidityDropOptions = {}) {}

  get size(): number {
    return this.entries.size;
  }

  entry(mint: string): WatchEntry | undefined {
    return this.entries.get(mint);
  }

  reset(mint: string): void {
    this.entries.delete(mint);
  }

  /** Seeds or updates one observation. Null means "no pair", which is not a zero and never alerts. */
  observe(mint: string, usd: number | null, now: number): LiquidityDropAlert | null {
    if (usd === null) return null;
    const previous = this.entries.get(mint);
    this.entries.set(mint, { usd, observedAt: now });
    if (previous === undefined) return null;
    return liquidityDropAlert(mint, { previousUsd: previous.usd, currentUsd: usd }, this.options);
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
        if (usd !== null) observed += 1;
        const alert = this.observe(mint, usd, now);
        if (alert !== null) alerts.push(alert);
      } catch {
        failed.push(mint);
      }
    }
    return { alerts, observed, failed };
  }
}
