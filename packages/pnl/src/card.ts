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
 *
 * Caller text (the wallet and the unit) is printed exactly or refused, never cleaned up: a card that silently
 * dropped a character would show a different wallet or unit than the one it was given. The returned SVG is
 * well-formed XML 1.0.
 */

import type { Portfolio } from "./pnl.js";

export interface PnlCardOptions {
  /**
   * Quote unit label, e.g. "lamports" or "USDC". Omitted, the card says "quote units". Given, it must be a
   * string that is not blank, has no leading or trailing whitespace and no control character; anything else
   * throws (TypeError for a non-string, RangeError for the text).
   */
  unit?: string;
  width?: number;
  height?: number;
}

// The card refuses these characters in caller text: C0 controls, DEL, lone surrogates, U+FFFE and U+FFFF. That covers
// everything the XML 1.0 Char production forbids. Tab, line feed and carriage return are legal XML but SVG folds
// them into a space, so the card would print something other than its input. With the u flag a surrogate pair
// is one code point above U+FFFF, so only an unpaired surrogate matches the surrogate range.
const UNPRINTABLE = /[\u0000-\u001f\u007f\ud800-\udfff\ufffe\uffff]/u;

/** Returns `value` when the card can print it unchanged. Errors name the field and the code point, never the text. */
function checkCardText(value: unknown, field: string): string {
  if (typeof value !== "string") throw new TypeError(field + " must be a string");
  const found = UNPRINTABLE.exec(value);
  if (found !== null) {
    const codePoint = "U+" + found[0].charCodeAt(0).toString(16).toUpperCase().padStart(4, "0");
    throw new RangeError(field + " contains " + codePoint + " at index " + found.index + ", which the card cannot print");
  }
  return value;
}

function cardUnit(unit: unknown): string {
  if (unit === undefined) return "quote units";
  const text = checkCardText(unit, "unit");
  if (text.trim().length === 0) throw new RangeError("unit must not be empty or blank");
  if (text.trim() !== text) throw new RangeError("unit must not start or end with whitespace");
  return text;
}

function escapeXml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function signed(value: bigint): string {
  return value > 0n ? "+" + value.toString() : value.toString();
}

export function renderPnlCard(portfolio: Portfolio, options: PnlCardOptions = {}): string {
  const unit = cardUnit(options.unit);
  const wallet = checkCardText(portfolio.wallet, "wallet");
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
    "<text x=\"24\" y=\"72\" fill=\"#8a97a5\" font-family=\"ui-monospace,monospace\" font-size=\"12\">" + escapeXml(wallet) + "</text>",
    ...(provisional ? ["<text x=\"24\" y=\"90\" fill=\"#8a97a5\" font-family=\"system-ui,sans-serif\" font-size=\"11\">" + escapeXml(reasons.join("; ")) + "</text>"] : []),
    ...rows.map((row, index) => "<text x=\"24\" y=\"" + (112 + index * 30) + "\" fill=\"#c9d4df\" font-family=\"ui-monospace,monospace\" font-size=\"14\">" + escapeXml(row[0] as string) + ": " + escapeXml(row[1] as string) + "</text>"),
    "<text x=\"24\" y=\"" + (height - 24) + "\" fill=\"#8a97a5\" font-family=\"system-ui,sans-serif\" font-size=\"11\">" + escapeXml(unvaluedNote) + "</text>",
    "</svg>",
  ].join(String.fromCharCode(10));
}
