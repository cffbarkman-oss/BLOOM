/**
 * A PnL card, drawn from a portfolio.
 *
 * The card shows what the portfolio actually knows: realized and unrealized profit in quote units, the number of
 * positions, and how many mints could not be valued. It does not invent a USD figure from a raw quote amount, and
 * it does not hide unvalued positions - the caveat is on the card.
 *
 * A result that rests on incomplete history is titled provisional, with the reason on the card: unknown fill
 * order, or sells that exceed the recorded buys. Unrealized profit is shown as unknown, never as a number,
 * while any held mint has no price.
 */

import type { Portfolio } from "./pnl.js";

export interface PnlCardOptions {
  /** Quote unit label, e.g. "lamports" or "USDC". */
  unit?: string;
  width?: number;
  height?: number;
}

function escapeXml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function signed(value: bigint): string {
  return value > 0n ? "+" + value.toString() : value.toString();
}

export function renderPnlCard(portfolio: Portfolio, options: PnlCardOptions = {}): string {
  const unit = options.unit ?? "quote units";
  const width = options.width ?? 480;
  const height = options.height ?? 220;
  if (!Number.isInteger(width) || width < 240 || width > 2000) throw new Error("width must be an integer between 240 and 2000");
  if (!Number.isInteger(height) || height < 140 || height > 2000) throw new Error("height must be an integer between 140 and 2000");
  const unvaluedNote = portfolio.unvalued.length === 0
    ? "all held mints valued"
    : portfolio.unvalued.length + " unvalued mint(s) excluded from unrealized";
  const reasons = [
    ...(portfolio.positions.some((position) => position.orderUnknown) ? ["Unknown fill order"] : []),
    ...(portfolio.positions.some((position) => position.oversold) ? ["Sells exceed recorded buys"] : []),
  ];
  const provisional = reasons.length > 0;
  const rows = [
    ["Realized", signed(portfolio.realizedPnl) + " " + unit],
    // The portfolio's figure leaves unpriced holdings out, so it is not the wallet's unrealized PnL.
    ["Unrealized", portfolio.unvalued.length === 0 ? signed(portfolio.unrealizedPnl) + " " + unit : "unknown"],
    ["Positions", String(portfolio.positions.length)],
  ];
  return [
    "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"" + width + "\" height=\"" + height + "\" viewBox=\"0 0 " + width + " " + height + "\">",
    "<rect width=\"100%\" height=\"100%\" fill=\"#101418\"/>",
    "<text x=\"24\" y=\"44\" fill=\"#e8edf2\" font-family=\"system-ui,sans-serif\" font-size=\"20\" font-weight=\"600\">" + (provisional ? "Provisional PnL" : "PnL") + "</text>",
    "<text x=\"24\" y=\"72\" fill=\"#8a97a5\" font-family=\"ui-monospace,monospace\" font-size=\"12\">" + escapeXml(portfolio.wallet) + "</text>",
    ...(provisional ? ["<text x=\"24\" y=\"90\" fill=\"#8a97a5\" font-family=\"system-ui,sans-serif\" font-size=\"11\">" + escapeXml(reasons.join("; ")) + "</text>"] : []),
    ...rows.map((row, index) => "<text x=\"24\" y=\"" + (112 + index * 30) + "\" fill=\"#c9d4df\" font-family=\"ui-monospace,monospace\" font-size=\"14\">" + escapeXml(row[0] as string) + ": " + escapeXml(row[1] as string) + "</text>"),
    "<text x=\"24\" y=\"" + (height - 24) + "\" fill=\"#8a97a5\" font-family=\"system-ui,sans-serif\" font-size=\"11\">" + escapeXml(unvaluedNote) + "</text>",
    "</svg>",
  ].join(String.fromCharCode(10));
}
