import { quoteDenomination } from "@bark/solana";
import { decodeGoPlusTokenSecurity, isExpired, type JupiterV2Order } from "@bark/venues";
import { formatAmount, formatPercent, formatSol, terminalText } from "./format.js";
import type { GoPlusFlags, GoPlusReading, SecurityFactor, TokenSecurity } from "@bark/venues";

/**
 * Renders a Jupiter V2 order with the costs and expiry a trader needs.
 *
 * A value the order does not report prints as "unknown", never as a zero, and a subtotal with an
 * unknown part is not summed. Hop amounts use the hop asset's own precision: SOL prints as SOL,
 * any other mint prints exact base units with the mint, because its decimals are not known here.
 * Provider-supplied text is neutralised before it reaches the terminal.
 */
export function renderOrder(order: JupiterV2Order, currentBlockHeight: bigint | null): string {
  const units = (amount: bigint | null): string => amount === null ? "unknown" : amount.toString() + " base units";
  // Nine digits: a fee of a few lamports must not round down to a displayed zero.
  const sol = (lamports: bigint | null): string => lamports === null ? "unknown" : formatSol(lamports, 9) + " SOL";
  const mintName = (mint: string | null): string => mint === null ? "unknown mint" : terminalText(mint);
  const hopAmount = (amount: bigint | null, mint: string | null): string => amount === null
    ? "unknown amount of " + mintName(mint)
    : formatAmount(amount, quoteDenomination(mint ?? undefined), 9);
  const lines: string[] = [];
  lines.push("route      " + terminalText(order.router) + " / " + terminalText(order.mode) + " (" + terminalText(order.swapType) + ")");
  lines.push("in         " + units(order.inAmount));
  lines.push("out        " + units(order.outAmount));
  if (order.swapMode === "ExactIn" || order.swapMode === "ExactOut") {
    const exactIn = order.swapMode === "ExactIn";
    lines.push((exactIn ? "min out    " : "max in     ")
      + (order.otherAmountThreshold === null ? "unknown" : units(order.otherAmountThreshold) + " of " + mintName(exactIn ? order.outputMint : order.inputMint))
      + " (slippage " + (order.slippageBps === null ? "unknown" : order.slippageBps + " bps") + ")");
  } else {
    lines.push("slippage bound unknown");
  }
  lines.push("impact     " + (order.priceImpact === null ? "unknown" : formatPercent(order.priceImpact)));
  lines.push("");
  lines.push("costs");
  lines.push("  network       " + sol(order.signatureFeeLamports));
  lines.push("  priority      " + sol(order.prioritizationFeeLamports));
  lines.push("  rent          " + sol(order.rentFeeLamports));
  const unreported = [
    order.signatureFeeLamports === null ? "network" : "",
    order.prioritizationFeeLamports === null ? "priority" : "",
    order.rentFeeLamports === null ? "rent" : "",
  ].filter((name) => name !== "");
  lines.push("  fee subtotal  " + (order.totalLamportCost === null || unreported.length > 0
    ? "unknown" + (unreported.length > 0 ? " (not reported: " + unreported.join(", ") + ")" : "")
    : sol(order.totalLamportCost)));
  lines.push("  native-funded taker balance  " + (order.nativeFundedLamports === null ? "unknown" : order.nativeFundedLamports + " lamports"));
  lines.push("  platform fee  " + (order.feeBps === null ? "unknown" : order.feeBps + " bps")
    + (order.feeMint !== null ? " in " + terminalText(order.feeMint.slice(0, 8)) + "..." : order.feeBps === null || order.feeBps === 0 ? "" : " in unknown mint"));
  lines.push("");
  lines.push("expiry     " + (order.lastValidBlockHeight > 0n ? "block " + order.lastValidBlockHeight : "unknown"));
  if (currentBlockHeight !== null && currentBlockHeight >= 0n && order.lastValidBlockHeight > 0n) {
    const remaining = order.lastValidBlockHeight - currentBlockHeight;
    lines.push("           " + (isExpired(order, currentBlockHeight) ? "EXPIRED" : remaining.toString() + " blocks left"));
  }
  lines.push("");
  lines.push("hops");
  for (const step of order.routePlan) {
    lines.push(
      "  " + (step.percent === null ? "unknown share" : formatPercent(step.percent / 100)) + "  " + terminalText(step.label) + "  " +
        hopAmount(step.inAmount, step.inputMint) + " -> " + hopAmount(step.outAmount, step.outputMint),
    );
  }
  return lines.join(String.fromCharCode(10));
}

/** What GoPlus reports about moving the token. Each reading is observed, or unknown with a reason. */
export type TransferReport = { source: "goplus" } & Pick<GoPlusFlags, "nonTransferable" | "transferFee" | "transferHook">;

/**
 * Decodes the transfer fields of a record that tokenSecurity already fetched, so it sends no request.
 * tokenSecurity has checked GoPlus's envelope, so the record goes back into an accepted one. Only the
 * flags are kept; the decoder's receive time is a placeholder and is never shown.
 * `default_account_state` is left out: what its codes mean is not verified.
 */
export function transferReport(security: TokenSecurity): TransferReport {
  const accepted = { code: 1, result: { [security.mint]: security.raw } };
  const { nonTransferable, transferFee, transferHook } = decodeGoPlusTokenSecurity(security.mint, accepted, 0).flags;
  return { source: "goplus", nonTransferable, transferFee, transferHook };
}

/** Only an observed reading gets words such as "no" or "none". Any other prints its own state and reason. */
function readingText<T>(reading: GoPlusReading<T>, words: (value: T) => string): string {
  if (reading.status === "observed") return words(reading.value);
  const reason = reading.reason === "field-missing" ? "not reported"
    : reading.reason === "ambiguous" ? "reported, but not readable" : reading.reason;
  return reading.status + " (" + reason + ")";
}

/** Renders GoPlus security as a transfer report and then as named factors, worst first. */
export function renderRisk(security: TokenSecurity, factors: SecurityFactor[]): string {
  const lines: string[] = [];
  lines.push("mint       " + terminalText(security.mint));
  lines.push("token      " + terminalText(security.symbol ?? "?") + " / " + terminalText(security.name ?? "?"));
  lines.push("holders    " + (security.holderCount === null ? "n/a" : security.holderCount.toLocaleString("en-US")));
  lines.push("trusted    " + (security.trusted ? "yes" : "no"));
  lines.push("");
  const transfers = transferReport(security);
  lines.push("transfers (reported by GoPlus, not checked by Bark)");
  lines.push("  non-transferable  " + readingText(transfers.nonTransferable, (blocked) => blocked ? "yes" : "no"));
  // GoPlus's pages disagree on the rate's unit, so the number is not shown. A rate of 0 is still a configured fee.
  lines.push("  transfer fee      " + readingText(transfers.transferFee, (fee) => fee.kind === "none" ? "none" : "configured, rate not verified"));
  lines.push("  transfer hook     " + readingText(transfers.transferHook, (hook) => hook));
  lines.push("");
  const sorted = [...factors].sort((a, b) => (b.severity ?? -1) - (a.severity ?? -1));
  if (sorted.length === 0) {
    lines.push("no risk factors reported");
    return lines.join(String.fromCharCode(10));
  }
  lines.push("factors (worst first)");
  for (const factor of sorted) {
    const marker = factor.severity === null ? " ?" : factor.severity >= 0.8 ? "!!" : factor.severity > 0 ? " !" : "  ";
    const severity = factor.severity === null ? "n/a" : formatPercent(factor.severity, 0);
    lines.push("  " + marker + " " + severity.padStart(4) + "  " + terminalText(factor.label));
    lines.push("        " + terminalText(factor.detail));
  }
  return lines.join(String.fromCharCode(10));
}
