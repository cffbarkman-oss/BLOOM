import type { Pool, PoolReserves } from "@bark/pumpswap";
import { decodePool, quoteBuy, quoteSell, spotPrice, DEFAULT_AMM_FEES } from "@bark/pumpswap";
import type { Denomination } from "@bark/solana";
import { parseExactAmount } from "./exact-amount.js";
import { formatAmount, formatPercent, shortKey } from "./format.js";

/**
 * Renders a PumpSwap pool with live quotes.
 *
 * Reserves come from the pool's two token accounts; the virtual offset comes
 * from the pool account itself. All three are required: pricing without the
 * virtual reserve misstates depth by more than half on some pools.
 *
 * Amounts use each side's denomination (the same lookup as the JSON output).
 * Unknown precision prints exact base units with the mint.
 */
export function renderPool(
  pool: Pool,
  reserves: PoolReserves,
  units: { base: Denomination; quote: Denomination },
): string {
  const lines: string[] = [];
  const price = spotPrice(reserves);

  lines.push("pool       " + pool.address.toBase58());
  lines.push("base mint  " + pool.baseMint.toBase58());
  lines.push("quote mint " + pool.quoteMint.toBase58());
  lines.push("creator    " + shortKey(pool.creator.toBase58(), 6));
  lines.push(
    "reserves   " + formatAmount(reserves.base, units.base, 4) +
      " base / " + formatAmount(reserves.quote, units.quote) + " quote",
  );
  lines.push("virtual    " + formatAmount(reserves.virtualQuote, units.quote) + " quote offset");
  lines.push("price      " + price.toExponential(4) + " quote base units per base unit");
  lines.push("lp supply  " + pool.lpSupply.toString());

  // One whole quote unit when its precision is known; otherwise a stated base-unit size.
  const spend = units.quote.decimals === null ? 1_000_000_000n : parseExactAmount("1", units.quote.decimals);
  const buy = quoteBuy(reserves, spend, DEFAULT_AMM_FEES);
  lines.push("");
  lines.push("quote: buy for " + formatAmount(spend, units.quote));
  lines.push("  fees     lp " + formatAmount(buy.fees.lp, units.quote) + " / protocol " +
    formatAmount(buy.fees.protocol, units.quote) + " / creator " + formatAmount(buy.fees.coinCreator, units.quote));
  lines.push("  receive  " + formatAmount(buy.baseOut, units.base, 4) + " base");
  lines.push("  impact   " + formatPercent(buy.priceImpact));

  const stake = reserves.base / 100n;
  const sell = quoteSell(reserves, stake, DEFAULT_AMM_FEES);
  lines.push("");
  lines.push("quote: sell 1% of the pool's base");
  lines.push("  gross    " + formatAmount(sell.grossQuote, units.quote));
  lines.push("  net      " + formatAmount(sell.netQuote, units.quote));
  lines.push("  impact   " + formatPercent(sell.priceImpact));

  return lines.join(String.fromCharCode(10));
}
