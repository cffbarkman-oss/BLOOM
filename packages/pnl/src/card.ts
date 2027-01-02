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
 *
 * Every line is also laid out inside the card, because text drawn past the edge is as lost as text left out. With no
 * width given, the card grows to its widest line. A line that still does not fit gets a smaller font size, and is
 * never shortened, wrapped or split. Text widths are estimates (see emHundredths), since the card cannot measure
 * the font a viewer picks.
 */

import type { Portfolio } from "./pnl.js";

export interface PnlCardOptions {
  /**
   * Quote unit label, e.g. "lamports" or "USDC". Omitted, the card says "quote units". Given, it must be a
   * string that is not blank, has no leading or trailing whitespace and no control character. That includes the
   * bidirectional controls. Anything else throws (TypeError for a non-string, RangeError for the text).
   */
  unit?: string;
  /** Integer from 240 to 2000. Omitted, the card is 480 wide, or as wide as its widest line needs, up to 2000. */
  width?: number;
  /** Integer from 212 to 2000; 220 when omitted. The minimum keeps the footer clear of the last row. */
  height?: number;
}

interface CardLine {
  readonly text: string;
  readonly y: number;
  readonly fill: string;
  readonly font: string;
  /** Font size in px when the line fits. */
  readonly size: number;
  readonly weight?: number;
}

/** Space left of every line, and kept free to its right, in px. */
const MARGIN = 24;
const MONO = "ui-monospace,monospace";
const SANS = "system-ui,sans-serif";

// The card refuses these in caller text: C0 controls, DEL, C1 controls, bidirectional controls, unpaired
// surrogates, plus U+FFFE and U+FFFF. That covers everything the XML 1.0 Char production forbids. Tab, line feed and
// carriage return are legal XML but SVG folds them into a space, so the card would print something other than its
// input. C1 controls (U+0080 to U+009F) are legal too. They have no glyph, and some readers start a new line at U+0085.
// Bidirectional controls are the marks U+061C, U+200E and U+200F, the embeddings and overrides U+202A to U+202E and
// the isolates U+2066 to U+2069. They are invisible and reorder the text around them: after U+202E a unit stored as
// "CDSU" reads "USDC". Hebrew and Arabic letters carry their own direction and still print. With the u flag a
// surrogate pair is one code point above U+FFFF, so only an unpaired surrogate matches the surrogate range.
const UNPRINTABLE =
  /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069\ud800-\udfff\ufffe\uffff]/u;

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

/**
 * Estimated width of `text` in hundredths of an em. An ASCII character counts 0.62 em, a little over the 0.6 em
 * of most monospace fonts. Any other code point counts 1 em. Whole hundredths avoid float rounding in the layout.
 */
function emHundredths(text: string): number {
  let total = 0;
  for (const char of text) total += char > "\u007f" ? 100 : 62;
  return total;
}

/** Card width in px at which `line` fits at its normal font size. */
function neededWidth(line: CardLine): number {
  return Math.ceil(emHundredths(line.text) * line.size / 100) + 2 * MARGIN;
}

/** Font size of `line` in a card `width` px wide. The normal size if that fits, else the largest 0.01 px step that does. */
function fittedSize(line: CardLine, width: number): number {
  // An empty line divides by zero, and the infinite quotient leaves the normal size.
  const size = Math.min(line.size, Math.floor((width - 2 * MARGIN) * 10_000 / emHundredths(line.text)) / 100);
  // SVG draws nothing at font size 0, so such a line would vanish without a word.
  if (size === 0) throw new RangeError("a card line is too long to print at width " + width);
  return size;
}

function textElement(line: CardLine, width: number): string {
  return "<text x=\"" + MARGIN + "\" y=\"" + line.y + "\" fill=\"" + line.fill + "\" font-family=\"" + line.font
    + "\" font-size=\"" + fittedSize(line, width) + "\"" + (line.weight === undefined ? "" : " font-weight=\"" + line.weight + "\"")
    + ">" + escapeXml(line.text) + "</text>";
}

export function renderPnlCard(portfolio: Portfolio, options: PnlCardOptions = {}): string {
  const unit = cardUnit(options.unit);
  const wallet = checkCardText(portfolio.wallet, "wallet");
  const fixedWidth = options.width ?? null;
  const height = options.height ?? 220;
  if (fixedWidth !== null && (!Number.isInteger(fixedWidth) || fixedWidth < 240 || fixedWidth > 2000)) {
    throw new Error("width must be an integer between 240 and 2000");
  }
  if (!Number.isInteger(height) || height < 212 || height > 2000) throw new Error("height must be an integer between 212 and 2000");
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
  const lines: CardLine[] = [
    { text: provisional ? "Provisional PnL" : "PnL", y: 44, fill: "#e8edf2", font: SANS, size: 20, weight: 600 },
    { text: wallet, y: 72, fill: "#8a97a5", font: MONO, size: 12 },
    ...(provisional ? [{ text: reasons.join("; "), y: 90, fill: "#8a97a5", font: SANS, size: 11 }] : []),
    ...rows.map((row, index) => ({ text: row.join(": "), y: 112 + index * 30, fill: "#c9d4df", font: MONO, size: 14 })),
    { text: unvaluedNote, y: height - 24, fill: "#8a97a5", font: SANS, size: 11 },
  ];
  const width = fixedWidth ?? Math.max(480, Math.min(2000, Math.max(...lines.map(neededWidth))));
  return [
    "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"" + width + "\" height=\"" + height + "\" viewBox=\"0 0 " + width + " " + height + "\">",
    "<rect width=\"100%\" height=\"100%\" fill=\"#101418\"/>",
    ...lines.map((line) => textElement(line, width)),
    "</svg>",
  ].join(String.fromCharCode(10));
}
