/**
 * Profit and loss, from fills.
 *
 * The map's rule (F17) is that PnL comes from balance deltas, never from a provider's number: a
 * provider computes against its own fee assumptions, and the moment fees change the number is wrong
 * in a way nobody can audit. This module takes the fills Bark indexed and computes the rest.
 *
 * Method is FIFO with integer arithmetic in quote units. Floats are avoided on purpose - a PnL that
 * drifts by rounding is indistinguishable from a PnL that drifts because of a bug.
 */

export interface Fill {
  id: string;
  wallet: string;
  mint: string;
  side: "buy" | "sell";
  /** Base units bought or sold. */
  baseSize: bigint;
  /** Quote units paid or received. */
  quoteSize: bigint;
  /** Unix seconds. */
  at: number;
}

export interface Lot {
  baseSize: bigint;
  quoteCost: bigint;
}

export interface Position {
  mint: string;
  wallet: string;
  /** Base units still held. */
  baseHeld: bigint;
  /** Quote units still tied up in the held base. */
  costBasis: bigint;
  /** Realized profit, in quote units, can be negative. */
  realizedPnl: bigint;
  /** Average cost per base unit, floored. */
  averageCost: bigint;
  /** True when a sell exceeded the recorded holdings, which means history is incomplete. */
  oversold: boolean;
}

export class PnlError extends Error {
  public override readonly name = "PnlError";
}

/**
 * Computes a position from fills, oldest first.
 *
 * Fills are sorted by timestamp then id so the same input always produces the same PnL; an export
 * that changes between runs is worse than a wrong one, because it looks like market movement.
 */
export function computePosition(fills: Fill[], wallet: string, mint: string): Position {
  const relevant = fills
    .filter((fill) => fill.wallet === wallet && fill.mint === mint)
    .sort((a, b) => (a.at === b.at ? a.id.localeCompare(b.id) : a.at - b.at));

  const lots: Lot[] = [];
  let realized = 0n;
  let oversold = false;

  for (const fill of relevant) {
    if (fill.baseSize <= 0n) throw new PnlError("fill " + fill.id + " has a non-positive size");
    if (fill.quoteSize < 0n) throw new PnlError("fill " + fill.id + " has a negative quote amount");

    if (fill.side === "buy") {
      lots.push({ baseSize: fill.baseSize, quoteCost: fill.quoteSize });
      continue;
    }

    let remaining = fill.baseSize;
    let proceeds = fill.quoteSize;
    while (remaining > 0n && lots.length > 0) {
      const lot = lots[0]!;
      const take = remaining < lot.baseSize ? remaining : lot.baseSize;
      // cost released pro rata; the last slice takes the remainder so no lamport is lost to floor
      const costReleased =
        take === lot.baseSize
          ? lot.quoteCost
          : (lot.quoteCost * take) / lot.baseSize;
      const proceedsReleased =
        take === fill.baseSize
          ? proceeds
          : (fill.quoteSize * take) / fill.baseSize;

      realized += proceedsReleased - costReleased;
      lot.baseSize -= take;
      lot.quoteCost -= costReleased;
      remaining -= take;
      if (lot.baseSize === 0n) lots.shift();
    }

    if (remaining > 0n) {
      // a sell larger than recorded holdings means the history is incomplete; the honest answer is
      // to flag it rather than invent a cost basis
      oversold = true;
    }
  }

  const baseHeld = lots.reduce((sum, lot) => sum + lot.baseSize, 0n);
  const costBasis = lots.reduce((sum, lot) => sum + lot.quoteCost, 0n);

  return {
    mint,
    wallet,
    baseHeld,
    costBasis,
    realizedPnl: realized,
    averageCost: baseHeld === 0n ? 0n : costBasis / baseHeld,
    oversold,
  };
}

export interface Valuation {
  /** Quote units the holding would fetch at the given price. */
  marketValue: bigint;
  unrealizedPnl: bigint;
}

/** Values a position at a price expressed as a rational, to keep the arithmetic exact. */
export function valuePosition(position: Position, price: { numerator: bigint; denominator: bigint }): Valuation {
  if (price.denominator <= 0n) throw new PnlError("price denominator must be positive");
  const marketValue = (position.baseHeld * price.numerator) / price.denominator;
  return { marketValue, unrealizedPnl: marketValue - position.costBasis };
}

export interface Portfolio {
  wallet: string;
  positions: Position[];
  realizedPnl: bigint;
  /** Absent when no price was supplied for a mint. */
  unrealizedPnl: bigint;
  /** Mints that could not be valued, so the total is visibly incomplete. */
  unvalued: string[];
}

/**
 * Aggregates per-mint positions into a portfolio.
 *
 * A mint with no price is reported as unvalued rather than valued at zero: a portfolio that silently
 * prices an asset at nothing will happily report a total loss.
 */
export function portfolio(
  fills: Fill[],
  wallet: string,
  prices: Record<string, { numerator: bigint; denominator: bigint }> = {},
): Portfolio {
  const mints = [...new Set(fills.filter((fill) => fill.wallet === wallet).map((fill) => fill.mint))].sort();
  const positions = mints.map((mint) => computePosition(fills, wallet, mint));
  let realized = 0n;
  let unrealized = 0n;
  const unvalued: string[] = [];
  for (const position of positions) {
    realized += position.realizedPnl;
    const price = prices[position.mint];
    if (price === undefined || position.baseHeld === 0n) continue;
    unrealized += valuePosition(position, price).unrealizedPnl;
  }
  for (const position of positions) {
    if (position.baseHeld > 0n && prices[position.mint] === undefined) unvalued.push(position.mint);
  }
  return { wallet, positions, realizedPnl: realized, unrealizedPnl: unrealized, unvalued };
}
