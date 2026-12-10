import { isExpired, type JupiterV2Order } from "@bark/venues";
import { formatPercent, formatSol, formatTokens } from "./format.js";
import type { SecurityFactor, TokenSecurity } from "@bark/venues";

/** Renders a Jupiter V2 order with the costs and expiry a trader needs. */
export function renderOrder(order: JupiterV2Order, currentBlockHeight: bigint | null): string {
  const lines: string[] = [];
  lines.push("route      " + order.router + " / " + order.mode + " (" + order.swapType + ")");
  lines.push("in         " + order.inAmount.toString() + " base units");
  lines.push("out        " + order.outAmount.toString() + " base units");
  if (order.swapMode === "ExactIn" || order.swapMode === "ExactOut") {
    const exactIn = order.swapMode === "ExactIn";
    lines.push((exactIn ? "min out    " : "max in     ") + order.otherAmountThreshold + " base units of "
      + (exactIn ? order.outputMint : order.inputMint) + " (slippage " + order.slippageBps + " bps)");
  } else {
    lines.push("slippage bound unknown");
  }
  lines.push("impact     " + formatPercent(order.priceImpact));
  lines.push("");
  lines.push("costs");
  lines.push("  network       " + formatSol(order.signatureFeeLamports) + " SOL");
  lines.push("  priority      " + formatSol(order.prioritizationFeeLamports) + " SOL");
  lines.push("  rent          " + formatSol(order.rentFeeLamports) + " SOL");
  lines.push("  fee subtotal  " + formatSol(order.totalLamportCost) + " SOL");
  lines.push("  native-funded taker balance  " + (order.nativeFundedLamports === null ? "unknown" : order.nativeFundedLamports + " lamports"));
  lines.push("  platform fee  " + order.feeBps + " bps" + (order.feeMint === null ? "" : " in " + order.feeMint.slice(0, 8) + "..."));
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
      "  " + formatPercent(step.percent / 100) + "  " + step.label + "  " +
        formatTokens(step.inAmount, 6, 2) + " -> " + formatTokens(step.outAmount, 6, 2),
    );
  }
  return lines.join(String.fromCharCode(10));
}

/** Renders GoPlus security as named factors, worst first. */
export function renderRisk(security: TokenSecurity, factors: SecurityFactor[]): string {
  const lines: string[] = [];
  lines.push("mint       " + terminalText(security.mint));
  lines.push("token      " + terminalText(security.symbol ?? "?") + " / " + terminalText(security.name ?? "?"));
  lines.push("holders    " + (security.holderCount === null ? "n/a" : security.holderCount.toLocaleString("en-US")));
  lines.push("trusted    " + (security.trusted ? "yes" : "no"));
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

// Imported here so the protected renderOrder region at the head of this file stays byte-identical.
import { terminalText } from "./format.js";
