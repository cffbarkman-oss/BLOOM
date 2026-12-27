import { checkAlert, type AlertEvent, type AlertRule } from "./alerts.js";
import type { Delivery } from "./delivery.js";
import { BoundedSeenSet, type SeenStats } from "./seen-set.js";
import { isSolanaAddress } from "./telegram-commands.js";

/**
 * A creator or dev wallet selling a large share of its tokens in a short window.
 *
 * Which wallets belong to the creator or team is a fact attributed elsewhere (the launch's create
 * event, a token page reader); the rule names them with the source of that attribution. This module
 * watches their trades on one token and decides when the selling is worth a notification. It fires on
 * a sell when the wallet has sold at least a threshold share of its tokens within a sliding window, and
 * the delivery record carries the trades in the window as evidence. Nothing is sent: the host hands the
 * records to channels.
 *
 * The share is exact over bigint base units:
 * - The window ending at a sell at time t holds the wallet's trades with t - windowSeconds < at <= t.
 * - The holding at the window start is the balance before the earliest trade in the window, from that
 *   trade's observed post-trade balance and amount.
 * - soldBps = floor(sold * 10000 / max(startHolding + bought, sold)). Tokens that arrived by transfer
 *   are not seen, so a wallet that sells more than it held and bought counts as having sold 100%.
 * - The threshold is inclusive: a share exactly at minSoldBps fires.
 *
 * The same throttle and first-touch predicate as the event engine applies (checkAlert), per rule id.
 *
 * Missing data is never "below the threshold". An unobserved amount anywhere in the window, an
 * unobserved balance at the window start, inconsistent balances, or history the window needs that was
 * already dropped all keep the rule quiet and are reported as suppressions with their reason. A quiet
 * rule is not a sign that the creator did not sell.
 */

const BPS = 10_000n;

/** 9999-12-31T23:59:59Z in Unix seconds. A present-day time in milliseconds is already far past it. */
const MAX_TRADE_TIME = 253_402_300_799;

/** Retained trades per watched wallet and rule. Older trades leave the window anyway. */
export const DEFAULT_DEV_SELL_HISTORY = 1_000;

export type DevWalletRole = "creator" | "dev";

export interface DevWallet {
  address: string;
  role: DevWalletRole;
  /** Where the attribution came from (for example the launch's create event). Nonempty. */
  attribution: string;
}

export interface DevSellRule extends AlertRule {
  /** Wallets attributed to the token's creator or team. Only their trades are counted. Nonempty. */
  devWallets: DevWallet[];
  /** Inclusive threshold in basis points of the wallet's tokens in the window, 1..10000. */
  minSoldBps: number;
  /** Sliding window length in seconds. Positive integer. */
  windowSeconds: number;
}

export interface DevSellTrade {
  mint: string;
  wallet: string;
  side: "buy" | "sell";
  /** Exact token base units bought or sold; null when not observed. */
  amount: bigint | null;
  /** The wallet's token balance in base units after this trade; null when not observed. */
  balanceAfter: bigint | null;
  /** Unix seconds, matching the alerts package convention. Refused past the year 9999. */
  at: number;
  /** Where the trade came from, carried into the evidence. Nonempty. */
  source: string;
}

export interface DevSellTradeEvidence {
  key: string;
  at: number;
  side: "buy" | "sell";
  /** Exact base units as decimal strings, so the record survives JSON. */
  amount: string;
  balanceAfter: string | null;
  source: string;
}

export interface DevSellEvidence {
  state: "observed";
  wallet: string;
  role: DevWalletRole;
  attribution: string;
  windowSeconds: number;
  /** Exclusive lower bound of the window, Unix seconds. */
  windowStart: number;
  /** Inclusive upper bound: the time of the sell that fired. */
  windowEnd: number;
  /** Exact base units as decimal strings. */
  startHolding: string;
  bought: string;
  sold: string;
  soldBps: number;
  minSoldBps: number;
  /** Every trade of the wallet in the window, oldest first. */
  trades: DevSellTradeEvidence[];
}

export interface DevSellDelivery extends Delivery {
  kind: "dev-sell";
  evidence: DevSellEvidence;
}

export interface DevSellOutcome {
  key: string;
  /** A repeated trade key: evaluated zero times. */
  duplicate: boolean;
  deliveries: DevSellDelivery[];
  suppressed: Array<{ ruleId: string; reason: string }>;
}

export interface DevSellAlerts {
  /** Evaluate one trade against every rule. Throws on malformed input before any rule changes. */
  observe(trade: DevSellTrade, key: string): DevSellOutcome;
  /** Trade-key dedupe memory, as in the engine. */
  seen(): SeenStats;
}

export interface DevSellAlertOptions {
  rules: DevSellRule[];
  /** Retained trades per watched wallet and rule; default DEFAULT_DEV_SELL_HISTORY. */
  maxTradesPerWallet?: number;
}

interface HeldTrade {
  key: string;
  at: number;
  side: "buy" | "sell";
  amount: bigint | null;
  balanceAfter: bigint | null;
  source: string;
}

interface WalletSeries {
  /** Oldest first; ties keep arrival order. */
  trades: HeldTrade[];
  /** Time of the newest trade dropped from history, or -1 when none was dropped. */
  droppedThrough: number;
}

interface RuleMemory {
  wallets: Record<string, WalletSeries>;
  lastFiredAt?: number;
  touched: boolean;
}

type WindowReading =
  | { known: false; reason: string }
  | { known: true; trades: HeldTrade[]; startHolding: bigint; bought: bigint; sold: bigint; soldBps: number };

function checkRule(rule: DevSellRule): void {
  if (typeof rule.id !== "string" || rule.id.trim().length === 0) throw new Error("alert rule id must be nonempty");
  if (rule.source.kind !== "token" || typeof rule.source.mint !== "string" || rule.source.mint.trim().length === 0) {
    throw new Error("dev-sell rules watch one token");
  }
  if (rule.minQuote !== undefined) throw new Error("dev-sell rules take no quote threshold");
  if (!Number.isSafeInteger(rule.minSoldBps) || rule.minSoldBps < 1 || rule.minSoldBps > 10_000) {
    throw new RangeError("minSoldBps must be an integer within 1..10000");
  }
  if (!Number.isSafeInteger(rule.windowSeconds) || rule.windowSeconds < 1) {
    throw new RangeError("windowSeconds must be a positive integer");
  }
  if (rule.throttleSeconds !== undefined && (!Number.isFinite(rule.throttleSeconds) || rule.throttleSeconds < 0)) {
    throw new RangeError("throttleSeconds must be finite and nonnegative");
  }
  if (!Array.isArray(rule.devWallets) || rule.devWallets.length === 0) throw new Error("dev-sell rules need at least one dev wallet");
  rule.devWallets.forEach((wallet, i) => {
    if (typeof wallet.address !== "string" || wallet.address.length < 32 || wallet.address.length > 44 || !isSolanaAddress(wallet.address)) {
      throw new TypeError("dev wallet address must be a Solana address");
    }
    if (wallet.role !== "creator" && wallet.role !== "dev") throw new TypeError("dev wallet role must be creator or dev");
    if (typeof wallet.attribution !== "string" || wallet.attribution.trim().length === 0) {
      throw new TypeError("dev wallet attribution must be nonempty");
    }
    if (rule.devWallets.slice(i + 1).some(other => other.address === wallet.address)) throw new Error("duplicate dev wallet");
  });
}

function checkTrade(trade: DevSellTrade, key: string): void {
  if (typeof key !== "string" || key.length === 0) throw new TypeError("trade key must be nonempty");
  if (typeof trade.mint !== "string" || trade.mint.trim().length === 0) throw new TypeError("trade mint must be nonempty");
  if (typeof trade.wallet !== "string" || trade.wallet.trim().length === 0) throw new TypeError("trade wallet must be nonempty");
  if (trade.side !== "buy" && trade.side !== "sell") throw new TypeError("trade side must be buy or sell");
  if (!Number.isSafeInteger(trade.at) || trade.at < 0) throw new RangeError("trade time must be a nonnegative integer");
  if (trade.at > MAX_TRADE_TIME) throw new RangeError("trade time is past the year 9999; expected Unix seconds");
  if (typeof trade.source !== "string" || trade.source.trim().length === 0) throw new TypeError("trade source must be nonempty");
  for (const amount of [trade.amount, trade.balanceAfter]) {
    if (amount !== null && (typeof amount !== "bigint" || amount < 0n)) {
      throw new RangeError("amounts must be nonnegative bigint base units or null");
    }
  }
}

/** Insert after every held trade at or before the new one's time, so ties keep arrival order. */
function insertTrade(series: WalletSeries, trade: HeldTrade): void {
  let position = series.trades.length;
  while (position > 0 && series.trades[position - 1]!.at > trade.at) position -= 1;
  series.trades.splice(position, 0, trade);
}

function dropOld(series: WalletSeries, windowSeconds: number, maxTrades: number): void {
  const newest = series.trades[series.trades.length - 1]!.at; // Called after an insert.
  while (series.trades.length > 0 && (series.trades[0]!.at <= newest - windowSeconds || series.trades.length > maxTrades)) {
    const dropped = series.trades.shift()!;
    series.droppedThrough = Math.max(series.droppedThrough, dropped.at);
  }
}

function readWindow(series: WalletSeries, end: number, windowSeconds: number): WindowReading {
  const start = end - windowSeconds;
  if (series.droppedThrough > start) return { known: false, reason: "dev sell unknown: history the window needs was dropped" };
  const trades = series.trades.filter(trade => trade.at > start && trade.at <= end);
  const first = trades[0]!; // The trade being evaluated is always in its own window.
  let bought = 0n;
  let sold = 0n;
  for (const trade of trades) {
    if (trade.amount === null) return { known: false, reason: "dev sell unknown: a trade amount in the window was not observed" };
    if (trade.side === "buy") bought += trade.amount;
    else sold += trade.amount;
  }
  if (first.balanceAfter === null) return { known: false, reason: "dev sell unknown: the balance at the window start was not observed" };
  const firstAmount = first.amount!; // Checked in the loop above.
  if (first.side === "buy" && first.balanceAfter < firstAmount) {
    return { known: false, reason: "dev sell unknown: observed balances are inconsistent" };
  }
  const startHolding = first.side === "sell" ? first.balanceAfter + firstAmount : first.balanceAfter - firstAmount;
  const available = startHolding + bought;
  const denominator = available > sold ? available : sold;
  const soldBps = denominator === 0n ? 0 : Number(sold * BPS / denominator);
  return { known: true, trades, startHolding, bought, sold, soldBps };
}

function percent(bps: number): string {
  return String(Math.floor(bps / 100)) + "." + String(bps % 100).padStart(2, "0") + "%";
}

function message(mint: string, evidence: DevSellEvidence): string {
  return mint + " " + evidence.role + " wallet " + evidence.wallet + " sold " + percent(evidence.soldBps)
    + " of its tokens within " + String(evidence.windowSeconds) + " s (" + evidence.sold + " of "
    + evidence.startHolding + " held plus " + evidence.bought + " bought, base units; threshold "
    + percent(evidence.minSoldBps) + "; " + String(evidence.trades.length) + " trades, last at "
    + new Date(evidence.windowEnd * 1000).toISOString() + "). Wallet attributed as " + evidence.role + " by "
    + evidence.attribution + ". An observed sell is evidence of selling, not proof of intent.";
}

/**
 * Create a dev-sell alerter.
 *
 * State is per rule id, as in the engine: one rule's window, throttle or first-touch marker never
 * silences another's. Repeated trade keys are dropped before any rule sees them, using the same
 * bounded seen-set.
 */
export function createDevSellAlerts(
  options: DevSellAlertOptions,
  seenTrades: BoundedSeenSet = new BoundedSeenSet(),
): DevSellAlerts {
  const maxTrades = options.maxTradesPerWallet ?? DEFAULT_DEV_SELL_HISTORY;
  if (!Number.isSafeInteger(maxTrades) || maxTrades < 1) throw new RangeError("maxTradesPerWallet must be a positive integer");
  const rules = options.rules.map(rule => ({
    ...rule,
    source: { ...rule.source },
    channels: [...rule.channels],
    devWallets: rule.devWallets.map(wallet => ({ ...wallet })),
  }));
  const memory: Record<string, RuleMemory> = Object.create(null);
  for (const rule of rules) {
    checkRule(rule);
    if (memory[rule.id] !== undefined) throw new Error("duplicate alert rule id");
    memory[rule.id] = { wallets: Object.create(null), touched: false };
  }

  return {
    seen: () => seenTrades.stats(),
    observe(trade: DevSellTrade, key: string): DevSellOutcome {
      checkTrade(trade, key);
      if (seenTrades.has(key)) return { key, duplicate: true, deliveries: [], suppressed: [] };
      seenTrades.add(key);

      const deliveries: DevSellDelivery[] = [];
      const suppressed: Array<{ ruleId: string; reason: string }> = [];
      const event: AlertEvent = { wallet: trade.wallet, mint: trade.mint, quoteSize: 0n, at: trade.at };

      for (const rule of rules) {
        const own = memory[rule.id]!; // Created for every validated rule above.
        const quiet = (reason: string): void => { suppressed.push({ ruleId: rule.id, reason }); };

        const match = checkAlert(rule, event, undefined, () => false);
        if (!match.fire) { quiet(match.reason); continue; }
        const wallet = rule.devWallets.find(candidate => candidate.address === trade.wallet);
        if (wallet === undefined) { quiet("trade is not from a listed dev wallet"); continue; }

        const series = own.wallets[wallet.address] ??= { trades: [], droppedThrough: -1 };
        insertTrade(series, {
          key, at: trade.at, side: trade.side, amount: trade.amount, balanceAfter: trade.balanceAfter, source: trade.source,
        });
        try {
          if (trade.side !== "sell") { quiet("not a sell"); continue; }
          const reading = readWindow(series, trade.at, rule.windowSeconds);
          if (!reading.known) { quiet(reading.reason); continue; }
          if (reading.soldBps < rule.minSoldBps) { quiet("below the sell threshold"); continue; }

          const verdict = checkAlert(rule, event, own.lastFiredAt, () => own.touched);
          if (!verdict.fire) { quiet(verdict.reason); continue; }
          own.lastFiredAt = trade.at;
          if (rule.firstTouchOnly === true) own.touched = true;

          const evidence: DevSellEvidence = {
            state: "observed",
            wallet: wallet.address,
            role: wallet.role,
            attribution: wallet.attribution,
            windowSeconds: rule.windowSeconds,
            windowStart: trade.at - rule.windowSeconds,
            windowEnd: trade.at,
            startHolding: reading.startHolding.toString(),
            bought: reading.bought.toString(),
            sold: reading.sold.toString(),
            soldBps: reading.soldBps,
            minSoldBps: rule.minSoldBps,
            trades: reading.trades.map(held => ({
              key: held.key,
              at: held.at,
              side: held.side,
              amount: held.amount!.toString(), // A known window has no unobserved amount.
              balanceAfter: held.balanceAfter === null ? null : held.balanceAfter.toString(),
              source: held.source,
            })),
          };
          deliveries.push({
            kind: "dev-sell",
            ruleId: rule.id,
            mint: trade.mint,
            channels: [...rule.channels],
            message: message(trade.mint, evidence),
            at: trade.at,
            evidence,
          });
        } finally {
          dropOld(series, rule.windowSeconds, maxTrades);
        }
      }
      return { key, duplicate: false, deliveries, suppressed };
    },
  };
}
