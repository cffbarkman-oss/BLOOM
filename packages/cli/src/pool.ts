import type { Pool, PoolReserves } from "@bark/pumpswap";
import { decodePool, quoteBuy, quoteSell, spotPrice, DEFAULT_AMM_FEES } from "@bark/pumpswap";
import type { Denomination } from "@bark/solana";
import { parseExactAmount } from "./exact-amount.js";
import { formatAmount, formatPercent, shortKey } from "./format.js";

/**
 * The result of `compute`, or the reason the pool has none.
 *
 * Pricing refuses an impossible price or quote with a RangeError. Any other
 * error is a fault: it is rethrown, and the command still fails.
 */
function orUnavailable<T extends object | number>(compute: () => T): T | string {
  try {
    return compute();
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    return "unavailable: " + error.message;
  }
}

/** spotPrice answers 0 for an empty base reserve. That is no price, so it is refused here. */
function poolPrice(reserves: PoolReserves): number {
  const price = spotPrice(reserves);
  if (reserves.base === 0n) throw new RangeError("Pool has no base reserve");
  return price;
}

/**
 * Renders a PumpSwap pool with live quotes.
 *
 * Reserves come from the pool's two token accounts; the virtual offset comes
 * from the pool account itself. All three are required: pricing without the
 * virtual reserve misstates depth by more than half on some pools.
 *
 * Amounts use each side's denomination (the same lookup as the JSON output).
 * Unknown precision prints exact base units with the mint.
 *
 * The quotes charge DEFAULT_AMM_FEES. Those are venue rates, not Bark fees, and
 * they are not looked up for this pool, so the report says they are assumed.
 * A price or quote the pool cannot give prints "unavailable" with the reason,
 * and the rest of the report is still shown.
 */
export function renderPool(
  pool: Pool,
  reserves: PoolReserves,
  units: { base: Denomination; quote: Denomination },
): string {
  const lines: string[] = [];
  const price = orUnavailable(() => poolPrice(reserves));

  lines.push("pool       " + pool.address.toBase58());
  lines.push("base mint  " + pool.baseMint.toBase58());
  lines.push("quote mint " + pool.quoteMint.toBase58());
  lines.push("creator    " + shortKey(pool.creator.toBase58(), 6));
  lines.push(
    "reserves   " + formatAmount(reserves.base, units.base, 4) +
      " base / " + formatAmount(reserves.quote, units.quote) + " quote",
  );
  lines.push("virtual    " + formatAmount(reserves.virtualQuote, units.quote) + " quote offset");
  lines.push("price      " + (typeof price === "string" ? price :
    price.toExponential(4) + " quote base units per base unit"));
  lines.push("lp supply  " + pool.lpSupply.toString());
  const { lpFeeBps, protocolFeeBps, coinCreatorFeeBps } = DEFAULT_AMM_FEES;
  lines.push("venue fees lp " + lpFeeBps + " bps / protocol " + protocolFeeBps + " bps / creator " +
    coinCreatorFeeBps + " bps (assumed, not read from the chain)");

  // One whole quote unit when its precision is known; otherwise a stated base-unit size.
  const spend = units.quote.decimals === null ? 1_000_000_000n : parseExactAmount("1", units.quote.decimals);
  const buy = orUnavailable(() => quoteBuy(reserves, spend, DEFAULT_AMM_FEES));
  lines.push("");
  lines.push("quote: buy for " + formatAmount(spend, units.quote));
  if (typeof buy === "string") {
    lines.push("  " + buy);
  } else {
    lines.push("  fees     lp " + formatAmount(buy.fees.lp, units.quote) + " / protocol " +
      formatAmount(buy.fees.protocol, units.quote) + " / creator " + formatAmount(buy.fees.coinCreator, units.quote));
    lines.push("  receive  " + formatAmount(buy.baseOut, units.base, 4) + " base");
    lines.push("  impact   " + formatPercent(buy.priceImpact));
  }

  const stake = reserves.base / 100n;
  const sell = orUnavailable(() => quoteSell(reserves, stake, DEFAULT_AMM_FEES));
  lines.push("");
  lines.push("quote: sell 1% of the pool's base");
  if (typeof sell === "string") {
    lines.push("  " + sell);
  } else {
    lines.push("  gross    " + formatAmount(sell.grossQuote, units.quote));
    lines.push("  net      " + formatAmount(sell.netQuote, units.quote));
    lines.push("  impact   " + formatPercent(sell.priceImpact));
  }

  return lines.join(String.fromCharCode(10));
}
