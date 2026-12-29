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

/** Legacy entries have no cooldown timestamp. */
export interface SavedWatchEntry extends WatchEntry {
  lastAlertAt?: number;
}

export interface PollReading {
  mint: string;
  usd: number;
  observedAt: number;
}

export interface PollResult {
  alerts: LiquidityDropAlert[];
  observed: number;
  /** Fresh, accepted observations only; excludes missing pairs and failed reads. */
  readings: PollReading[];
  /** Mints whose provider call or observation failed; their baseline is left untouched. */
  failed: string[];
}

export interface LiquidityWatchOptions extends LiquidityDropOptions {
  /** Minimum seconds between alerts for the same mint. Default 900 (15 minutes). */
  minAlertIntervalSeconds?: number;
}

/** Provider reads in flight at once within one round. The provider may be a public service. */
const MAX_READS_IN_FLIGHT = 4;

export class LiquidityWatch {
  private readonly entries = new Map<string, WatchEntry>();
  private readonly lastAlertAt = new Map<string, number>();
  private readonly minAlertIntervalSeconds: number;
  private inFlight: Promise<void> = Promise.resolve();

  constructor(private readonly options: LiquidityWatchOptions = {}) {
    this.minAlertIntervalSeconds = options.minAlertIntervalSeconds ?? 900;
  }

  get size(): number {
    return this.entries.size;
  }

  entry(mint: string): WatchEntry | undefined {
    const entry = this.entries.get(mint);
    return entry === undefined ? undefined : { ...entry };
  }

  reset(mint: string): void {
    this.entries.delete(mint);
    this.lastAlertAt.delete(mint);
  }

  /** Baselines and cooldowns for persistence. Plain data, so any store can hold it. */
  toJSON(): Record<string, SavedWatchEntry> {
    return Object.fromEntries([...this.entries].map(([mint, entry]) => {
      const lastAlertAt = this.lastAlertAt.get(mint);
      return [mint, lastAlertAt === undefined ? { ...entry } : { ...entry, lastAlertAt }];
    }));
  }

  /**
   * Restores baselines from untrusted stored data.
   *
   * Invalid rows are skipped and counted, and a malformed root is distinguished from an empty map.
   * Only a plain object is a root: a Map or a Date has no enumerable rows and would read as empty.
   * Callers persisting state must explicitly handle partial or unreadable results before saving.
   */
  static fromJSON(saved: unknown, options: LiquidityWatchOptions = {}): {
    watch: LiquidityWatch; skipped: number; status: "valid" | "partial" | "unreadable";
  } {
    const watch = new LiquidityWatch(options);
    let skipped = 0;
    if (typeof saved !== "object" || saved === null) return { watch, skipped, status: "unreadable" };
    const prototype: unknown = Object.getPrototypeOf(saved);
    if (prototype !== Object.prototype && prototype !== null) return { watch, skipped, status: "unreadable" };
    for (const [mint, value] of Object.entries(saved as Record<string, unknown>)) {
      if (mint.trim().length === 0 || typeof value !== "object" || value === null || Array.isArray(value)) { skipped += 1; continue; }
      // Each field is read once, so the value that was checked is the value that is stored.
      const { usd, observedAt, peakUsd, lastAlertAt } = value as { usd?: unknown; observedAt?: unknown; peakUsd?: unknown; lastAlertAt?: unknown };
      if (typeof usd !== "number" || !Number.isFinite(usd) || usd < 0) { skipped += 1; continue; }
      if (typeof observedAt !== "number" || !Number.isFinite(observedAt) || observedAt < 0) { skipped += 1; continue; }
      if (lastAlertAt !== undefined && (typeof lastAlertAt !== "number" ||
        !Number.isFinite(lastAlertAt) || lastAlertAt < 0 || lastAlertAt > observedAt)) {
        skipped += 1;
        continue;
      }
      // Older entries predate peak tracking. An explicitly supplied but invalid
      // peak is different from that legacy shape: do not silently repair it.
      if (peakUsd !== undefined && (typeof peakUsd !== "number" || !Number.isFinite(peakUsd) || peakUsd < usd)) {
        skipped += 1;
        continue;
      }
      watch.entries.set(mint, { usd, observedAt, peakUsd: peakUsd ?? usd });
      if (lastAlertAt !== undefined) watch.lastAlertAt.set(mint, lastAlertAt);
    }
    return { watch, skipped, status: skipped === 0 ? "valid" : "partial" };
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
    // fromJSON refuses a blank mint, so storing one would make the saved file partial.
    if (mint.trim().length === 0) throw new Error("mint must not be blank");
    if (!Number.isFinite(usd) || usd < 0) throw new Error("current liquidity must be zero or more");
    if (!Number.isFinite(now) || now < 0) throw new Error("observation time must be finite and nonnegative");
    const previous = this.entries.get(mint);
    if (previous !== undefined && now < previous.observedAt) throw new Error("observation time precedes the baseline");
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

  /**
   * Reads at most four mints at once, then applies the results in input order. Overlapping calls
   * queue: a round starts only after every read of the round before it has settled, so a provider
   * that never settles holds up all later rounds. The timestamp is the caller's round observation
   * time; earlier timestamps never replace newer baselines.
   */
  poll(
    mints: string[],
    provider: (mint: string) => Promise<number | null>,
    now: number,
  ): Promise<PollResult> {
    const requested = [...mints];
    const round = this.inFlight.then(() => this.pollRound(requested, provider, now));
    // A failure cannot poison the queue or permit subsequent work to start early.
    this.inFlight = round.then(() => undefined, () => undefined);
    return round;
  }

  private async pollRound(
    mints: string[],
    provider: (mint: string) => Promise<number | null>,
    now: number,
  ): Promise<PollResult> {
    // By input position. Undefined marks a failed read; null stays a real answer, "no pair".
    const results: (number | null | undefined)[] = [];
    // The readers share this iterator, so each one takes the next unread mint as soon as it is free.
    const unread = mints.entries();
    const reader = async (): Promise<void> => {
      for (const [index, mint] of unread) {
        try {
          results[index] = await provider(mint);
        } catch {
          results[index] = undefined;
        }
      }
    };
    // A reader never rejects, so no read is still in flight once this settles.
    await Promise.all(Array.from({ length: MAX_READS_IN_FLIGHT }, reader));

    const alerts: LiquidityDropAlert[] = [];
    const failed: string[] = [];
    const readings: PollReading[] = [];
    for (const [index, mint] of mints.entries()) {
      const usd = results[index];
      if (usd === undefined) {
        failed.push(mint);
        continue;
      }
      try {
        const alert = this.observe(mint, usd, now);
        if (usd !== null) readings.push({ mint, usd, observedAt: now });
        if (alert !== null) alerts.push(alert);
      } catch {
        failed.push(mint);
      }
    }
    return { alerts, observed: readings.length, readings, failed };
  }
}
