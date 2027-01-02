import type { ParsedPumpTransaction, PumpTrade, TradeSettlement } from "@bark/pumpfun";
import { curveGraduation, formatGraduation, spotPrice } from "@bark/pumpfun";
import type { BondingCurveAccount } from "@bark/pumpfun";
import { NATIVE_SOL_MINT, quoteDenomination, type Denomination, type PublicKey } from "@bark/solana";
import { formatAmount, formatSol, shortKey, terminalText } from "./format.js";

/**
 * The pump.fun decoders document a null (zeroed) quote mint as the native SOL
 * sentinel; any other mint goes through the same denomination lookup as the
 * JSON output, so its precision stays unknown rather than guessed.
 */
function curveQuote(quoteMint: PublicKey | null): Denomination {
  return quoteDenomination(quoteMint === null ? NATIVE_SOL_MINT : quoteMint.toBase58());
}

/** Renders a parsed transaction for humans. Pure: takes data, returns text. */
export function renderTransaction(
  parsed: ParsedPumpTransaction,
  settlements: TradeSettlement[] = [],
): string {
  const lines: string[] = [];
  lines.push("signature  " + parsed.signature);
  lines.push("slot       " + parsed.slot);
  lines.push(
    "status     " + (parsed.failed ? "failed" : "ok") +
      (parsed.computeUnits === null ? "" : " (" + parsed.computeUnits.toLocaleString("en-US") + " CU)"),
  );
  lines.push("trades     " + parsed.trades.length);
  lines.push("launches   " + parsed.creates.length);
  lines.push("completes  " + parsed.completions.length);
  // An absent or malformed count is not zero, so it is never silent.
  const unreadable: unknown = parsed.unreadable;
  if (unreadable !== 0) {
    const counted = typeof unreadable === "number" && Number.isSafeInteger(unreadable) && unreadable > 0;
    lines.push("unreadable " + (counted ? unreadable + " event frame(s) could not be decoded" : "not reported") +
      "; the counts above may be incomplete");
  }

  for (const create of parsed.creates) {
    lines.push("");
    lines.push("LAUNCH  " + terminalText(create.symbol) + "  " + terminalText(create.name));
    lines.push("  mint      " + create.mint.toBase58());
    lines.push("  curve     " + create.bondingCurve.toBase58());
    lines.push("  creator   " + create.creator.toBase58());
    lines.push("  uri       " + terminalText(create.uri));
    lines.push("  mayhem    " + (create.isMayhemMode ? "yes" : "no"));
  }

  parsed.trades.forEach((trade, index) => {
    lines.push("");
    lines.push(renderTrade(trade));
    const settlement = settlements[index];
    if (settlement !== undefined) {
      if (settlement.totalCosts === null) {
        lines.push("  settlement not individually reconciled");
        return;
      }
      lines.push(
        "  settled   user " + formatSol(settlement.userDelta) + " SOL, costs " +
          formatSol(settlement.totalCosts) + " SOL (transaction balance estimate)",
      );
      for (const credit of settlement.credits) {
        lines.push("  credit    " + shortKey(credit.address) + "  +" + formatSol(credit.delta) + " SOL");
      }
    }
  });

  for (const completion of parsed.completions) {
    lines.push("");
    lines.push("COMPLETE  " + completion.mint.toBase58());
  }

  return lines.join(String.fromCharCode(10));
}

function renderTrade(trade: PumpTrade): string {
  // Native settlement lines above stay in SOL: they are lamport balance flows.
  const quote = curveQuote(trade.quoteMint);
  const quoteAmount = trade.quoteMint === null ? trade.solAmount : trade.quoteAmount;
  const token = quoteDenomination(trade.mint.toBase58());
  const head =
    "  " + trade.kind.toUpperCase().padEnd(4) + "  " + shortKey(trade.mint.toBase58(), 6) +
    "  " + formatAmount(quoteAmount, quote) + "  " + formatAmount(trade.tokenAmount, token, 4);
  const fees =
    "  fees     protocol " + formatAmount(trade.fee, quote) + " @" + trade.feeBasisPoints +
    "bps, creator " + formatAmount(trade.creatorFee, quote) + " @" + trade.creatorFeeBasisPoints + "bps";
  const who =
    "  user     " + shortKey(trade.user.toBase58(), 6) +
    (trade.creator === null ? "" : "   creator " + shortKey(trade.creator.toBase58(), 6));
  return head + String.fromCharCode(10) + fees + String.fromCharCode(10) + who;
}

/**
 * The curve's spot price, or why it has none. A complete curve no longer
 * trades (migration zeroes its reserves), and an empty virtual reserve prices
 * nothing. spotPrice returns 0 for empty reserves, which looks like a price.
 */
function curvePrice(curve: BondingCurveAccount): string {
  if (curve.complete) {
    return "unavailable (curve complete)";
  }
  if (curve.virtualTokenReserves <= 0n || curve.virtualQuoteReserves <= 0n) {
    return "unavailable (empty virtual reserves)";
  }
  return spotPrice(curve, 0, 0).toExponential(4) + " quote base units per token base unit";
}

/** Renders a decoded curve with derived pricing. Pure. */
export function renderCurve(curve: BondingCurveAccount): string {
  const lines: string[] = [];
  const quote = curveQuote(curve.quoteMint);
  // The curve account does not carry the token mint or its precision.
  const token = quoteDenomination(undefined);
  // The one rule for decoded curves. It reads the curve's own reserves, so it
  // holds for any quote and any launch parameters, and it rounds down so an
  // open curve never reads 100%.
  const graduation = curveGraduation(curve);
  const noTarget = graduation.status === "unknown" && quote.mint !== NATIVE_SOL_MINT;

  lines.push("curve      " + curve.address.toBase58());
  lines.push("layout     " + curve.layout);
  lines.push("complete   " + (curve.complete ? "yes" : "no"));
  lines.push("virtual    " + formatAmount(curve.virtualQuoteReserves, quote) + " / " +
    formatAmount(curve.virtualTokenReserves, token, 4));
  lines.push("real       " + formatAmount(curve.realQuoteReserves, quote));
  lines.push("price      " + curvePrice(curve));
  lines.push("progress   " + (noTarget ? "n/a (no completion target for this quote)" : formatGraduation(graduation)));
  if (curve.creator !== null) {
    lines.push("creator    " + curve.creator.toBase58());
  }
  lines.push("accrued    creator " + formatAmount(curve.creatorFee, quote) + ", protocol " +
    formatAmount(curve.protocolFees, quote));
  return lines.join(String.fromCharCode(10));
}
