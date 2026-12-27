import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import { renderPnlCard, type PnlCardOptions } from "../src/card.js";
import { portfolio as computePortfolio, type Fill, type Portfolio, type Position } from "../src/pnl.js";

// Synthetic, offline fixtures only: public mint addresses, made-up wallets and amounts.
const SOL_MINT = "So11111111111111111111111111111111111111112";
// The unit `bark pnlcard` builds from a quote mint and its decimals, in the same shape.
const CLI_UNIT = "quote units (" + SOL_MINT + "; precision 9)";

const book = (over: Partial<Portfolio> = {}): Portfolio =>
  ({ wallet: "Wallet111", positions: [], realizedPnl: 50n, unrealizedPnl: -10n, unvalued: [], ...over });
const position = (over: Partial<Position> = {}): Position =>
  ({ mint: "MintA", wallet: "Wallet111", baseHeld: 0n, costBasis: 0n, realizedPnl: 0n, averageCost: 0n,
    oversold: false, orderUnknown: false, ...over });
const PROVISIONAL = [position({ orderUnknown: true }), position({ mint: "MintB", oversold: true })];

interface DrawnLine { y: number; size: number; base: number; text: string }
interface DrawnCard { width: number; height: number; lines: DrawnLine[] }

const unescapeXml = (body: string): string =>
  body.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"").replace(/&apos;/g, "'").replace(/&amp;/g, "&");

/** Normal font size of the line drawn at `y`. Only the footer moves with the height. */
function baseSize(y: number, height: number): number {
  const base = ({ 44: 20, 72: 12, 90: 11, 112: 14, 142: 14, 172: 14, [height - 24]: 11 } as Record<number, number>)[y];
  assert.ok(base !== undefined, "no card line belongs at y=" + y);
  return base;
}

/** Reads a card back from its SVG text. Every text element must have been read, so none can escape the checks. */
function draw(svg: string): DrawnCard {
  const frame = /^<svg xmlns="[^"]+" width="(\d+)" height="(\d+)" viewBox="0 0 (\d+) (\d+)">\n/.exec(svg);
  assert.ok(frame !== null, svg.slice(0, 200));
  const [width, height] = [Number(frame[1]), Number(frame[2])];
  assert.deepEqual([Number(frame[3]), Number(frame[4])], [width, height], "the view box must match the card");
  // At most two decimals and no exponent.
  const element = /<text x="24" y="(\d+)" [^>]*font-size="(\d+(?:\.\d{1,2})?)"[^>]*>([^<]*)<\/text>/g;
  const lines = [...svg.matchAll(element)].map((match) => ({
    y: Number(match[1]), size: Number(match[2]), base: baseSize(Number(match[1]), height), text: unescapeXml(match[3] ?? ""),
  }));
  assert.equal(lines.length, svg.split("<text").length - 1, "a text element was not read");
  return { width, height, lines };
}

const card = (portfolio: Portfolio, options?: PnlCardOptions): DrawnCard => draw(renderPnlCard(portfolio, options));
const lineAt = (drawn: DrawnCard, y: number): DrawnLine => {
  const line = drawn.lines.find((one) => one.y === y);
  assert.ok(line !== undefined, "no line at y=" + y);
  return line;
};

/** The specified width estimate in hundredths of an em, counted here without any help from card.ts. */
const units = (text: string): bigint =>
  [...text].reduce((sum, char) => sum + ((char.codePointAt(0) as number) < 128 ? 62n : 100n), 0n);
/** Whether units x font size + 48 <= width, in exact ten-thousandths of a px. */
const fits = (text: string, sizeHundredths: number, width: number): boolean =>
  units(text) * BigInt(sizeHundredths) + 480_000n <= BigInt(width) * 10_000n;

/** Each line is inside the card, and is smaller than normal only when, and only as much as, it has to be. */
function assertFitted(drawn: DrawnCard): void {
  for (const line of drawn.lines) {
    const hundredths = Math.round(line.size * 100);
    const at = "y=" + line.y + " size=" + line.size + " width=" + drawn.width;
    assert.ok(hundredths > 0 && hundredths <= line.base * 100, at);
    assert.ok(fits(line.text, hundredths, drawn.width), "drawn past the edge: " + at);
    if (hundredths < line.base * 100) {
      assert.equal(fits(line.text, hundredths + 1, drawn.width), false, "smaller than it has to be: " + at);
    }
  }
}

test("a card whose text already fits keeps its exact bytes", () => {
  // Recorded from the renderer before it measured text.
  const head = (width: number, height: number): string =>
    "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"" + width + "\" height=\"" + height + "\" viewBox=\"0 0 " + width + " "
    + height + "\">\n<rect width=\"100%\" height=\"100%\" fill=\"#101418\"/>\n";
  const usdc = "<text x=\"24\" y=\"44\" fill=\"#e8edf2\" font-family=\"system-ui,sans-serif\" font-size=\"20\" font-weight=\"600\">PnL</text>\n"
    + "<text x=\"24\" y=\"72\" fill=\"#8a97a5\" font-family=\"ui-monospace,monospace\" font-size=\"12\">Wallet111</text>\n"
    + "<text x=\"24\" y=\"112\" fill=\"#c9d4df\" font-family=\"ui-monospace,monospace\" font-size=\"14\">Realized: +50 USDC</text>\n"
    + "<text x=\"24\" y=\"142\" fill=\"#c9d4df\" font-family=\"ui-monospace,monospace\" font-size=\"14\">Unrealized: -10 USDC</text>\n"
    + "<text x=\"24\" y=\"172\" fill=\"#c9d4df\" font-family=\"ui-monospace,monospace\" font-size=\"14\">Positions: 0</text>\n";
  const footer = (y: number, text: string): string =>
    "<text x=\"24\" y=\"" + y + "\" fill=\"#8a97a5\" font-family=\"system-ui,sans-serif\" font-size=\"11\">" + text + "</text>\n</svg>";
  assert.equal(renderPnlCard(book(), { unit: "USDC" }), head(480, 220) + usdc + footer(196, "all held mints valued"));
  assert.equal(renderPnlCard(book(), { unit: "USDC", width: 600, height: 400 }),
    head(600, 400) + usdc + footer(376, "all held mints valued"), "a given size is kept");

  assert.equal(renderPnlCard(book({ wallet: "A&B", positions: PROVISIONAL, unvalued: ["MintA"] })), head(480, 220)
    + "<text x=\"24\" y=\"44\" fill=\"#e8edf2\" font-family=\"system-ui,sans-serif\" font-size=\"20\" font-weight=\"600\">Provisional PnL</text>\n"
    + "<text x=\"24\" y=\"72\" fill=\"#8a97a5\" font-family=\"ui-monospace,monospace\" font-size=\"12\">A&amp;B</text>\n"
    + "<text x=\"24\" y=\"90\" fill=\"#8a97a5\" font-family=\"system-ui,sans-serif\" font-size=\"11\">"
    + "Unknown fill order; Sells exceed recorded buys</text>\n"
    + "<text x=\"24\" y=\"112\" fill=\"#c9d4df\" font-family=\"ui-monospace,monospace\" font-size=\"14\">Realized: +50 quote units</text>\n"
    + "<text x=\"24\" y=\"142\" fill=\"#c9d4df\" font-family=\"ui-monospace,monospace\" font-size=\"14\">Unrealized: unknown</text>\n"
    + "<text x=\"24\" y=\"172\" fill=\"#c9d4df\" font-family=\"ui-monospace,monospace\" font-size=\"14\">Positions: 2</text>\n"
    + footer(196, "1 unvalued mint(s) excluded from unrealized"));
});

test("the card of the pnlcard command grows until its unit and precision are inside", () => {
  // One buy with no price, as the command renders it: nothing realized, unrealized unknown.
  const fill: Fill = { id: "f1", wallet: "Wallet111", mint: "MintA", side: "buy", baseSize: 10n, quoteSize: 100n, at: 1 };
  const held = computePortfolio([fill], "Wallet111");
  assert.deepEqual(held.unvalued, ["MintA"]);
  for (const [realizedPnl, amount, length, width] of [[0n, "0", 82, 760], [1_234_567_890n, "+1234567890", 92, 847]] as const) {
    const drawn = card({ ...held, realizedPnl }, { unit: CLI_UNIT });
    const row = lineAt(drawn, 112);
    assert.equal(row.text, "Realized: " + amount + " " + CLI_UNIT);
    assert.equal(row.text.length, length);
    assert.equal(drawn.width, width);
    assert.deepEqual(drawn.lines.map((line) => line.size), drawn.lines.map((line) => line.base), "no line had to shrink");
    assertFitted(drawn);
  }
  // With every mint valued the unrealized row is the widest line, two characters longer.
  const valued = card(book({ realizedPnl: 0n, unrealizedPnl: 0n }), { unit: CLI_UNIT });
  assert.equal(lineAt(valued, 142).text.length, 84);
  assert.equal(valued.width, 778);
  assertFitted(valued);
});

test("the width grows with the first character that does not fit, up to 2000", () => {
  // 432 px hold 58 ASCII characters at 12 px. A 59th needs 438.96 px.
  assert.equal(card(book({ wallet: "w".repeat(58) })).width, 480);
  assert.equal(card(book({ wallet: "w".repeat(59) })).width, 487);
  // Any other code point counts one em, also when it is a surrogate pair. At 12 px, 36 of them fill 432 px.
  for (const char of ["\u{1F436}", "\u72d7", "\u0080"]) {
    assert.equal(card(book({ wallet: char.repeat(36) })).width, 480, char);
    assert.equal(card(book({ wallet: char.repeat(37) })).width, 492, char);
  }
  // The text a reader sees is measured, not its XML escapes.
  assert.equal(card(book({ wallet: "&".repeat(58) })).width, 480);
  // 262 characters need 1997.28 px, one more needs 2004.72 px and shrinks instead.
  const widest = card(book({ wallet: "w".repeat(262) }));
  assert.deepEqual([widest.width, lineAt(widest, 72).size], [1998, 12]);
  const capped = card(book({ wallet: "w".repeat(263) }));
  assert.deepEqual([capped.width, lineAt(capped, 72).size], [2000, 11.97]);
  assertFitted(capped);
});

test("a given width is kept and only the lines too long for it shrink", () => {
  const wallet = "SyntheticWallet" + "x".repeat(29);
  assert.equal(wallet.length, 44);
  const narrow = card(book({ wallet }), { width: 240 });
  assert.equal(narrow.width, 240);
  assert.deepEqual(narrow.lines.map((line) => [line.text, line.size]), [
    ["PnL", 20], [wallet, 7.03], ["Realized: +50 quote units", 12.38], ["Unrealized: -10 quote units", 11.46],
    ["Positions: 0", 14], ["all held mints valued", 11],
  ]);
  assertFitted(narrow);

  const long = "w".repeat(1_026);
  for (const options of [{}, { width: 2_000 }]) {
    const drawn = card(book({ wallet: long }), options);
    assert.equal(drawn.width, 2_000);
    assert.equal(lineAt(drawn, 72).text === long, true, "the long wallet must print in full");
    assert.equal(lineAt(drawn, 72).size, 3.06);
    assert.equal(lineAt(drawn, 112).size, 14, "the other lines keep their size");
    assertFitted(drawn);
  }
});

test("the title, the provisional reason and the unvalued footer fit the narrowest card", () => {
  const drawn = card(book({ positions: PROVISIONAL, unvalued: ["MintA"] }), { width: 240 });
  assert.deepEqual([44, 90, 196].map((y) => [lineAt(drawn, y).text, lineAt(drawn, y).size]), [
    ["Provisional PnL", 20],
    ["Unknown fill order; Sells exceed recorded buys", 6.73],
    ["1 unvalued mint(s) excluded from unrealized", 7.2],
  ]);
  assertFitted(drawn);
});

test("heights that would stack the footer on a row are refused", () => {
  for (const height of [140, 196, 211, 2_001, 212.5, Number.NaN]) {
    assert.throws(() => renderPnlCard(book(), { height }), { message: "height must be an integer between 212 and 2000" }, String(height));
  }
  for (const width of [239, 2_001, 480.5, Number.NaN]) {
    assert.throws(() => renderPnlCard(book(), { width }), { message: "width must be an integer between 240 and 2000" }, String(width));
  }
  for (const height of [212, 220, 2_000]) {
    const drawn = card(book({ positions: PROVISIONAL }), { height });
    assert.equal(drawn.height, height);
    assert.deepEqual(drawn.lines.map((line) => line.y), [44, 72, 90, 112, 142, 172, height - 24]);
    let above = 0;
    for (const line of drawn.lines) {
      assert.ok(line.y - line.size >= above, "the line at y=" + line.y + " reaches into the one above it");
      above = line.y;
    }
    assert.ok(above < height, "the footer is below the card");
  }
});

test("text too long for any visible font size is refused without echoing it", () => {
  // At font size 0.01, 192 px hold 30967 ASCII characters. One more would need size 0, which SVG does not draw.
  const drawn = card(book({ wallet: "w".repeat(30_967) }), { width: 240 });
  assert.equal(lineAt(drawn, 72).size, 0.01);
  assertFitted(drawn);
  const refusal = { name: "RangeError", message: "a card line is too long to print at width 240" };
  assert.throws(() => renderPnlCard(book({ wallet: "w".repeat(30_968) }), { width: 240 }), refusal);
  assert.throws(() => renderPnlCard(book(), { unit: "u".repeat(30_968), width: 240 }), refusal);
  // An empty wallet has no width at all and keeps its normal size.
  assert.deepEqual(lineAt(card(book({ wallet: "" }), { width: 240 }), 72), { y: 72, size: 12, base: 12, text: "" });
});

test("in seeded cards every line is exact, inside the card and as large as it can be", () => {
  const char = fc.constantFrom("w", "1", "&", "<", "'", "\"", "~", "\u00e9", "\u72d7", "\u{1F436}");
  const text = (maxLength: number): fc.Arbitrary<string> =>
    fc.array(char, { minLength: 1, maxLength, size: "max" }).map((chars) => chars.join(""));
  const amount = fc.bigInt({ min: -(10n ** 60n), max: 10n ** 60n });
  const inputs = fc.record({
    wallet: text(400), unit: fc.option(text(300), { nil: undefined }), realizedPnl: amount, unrealizedPnl: amount,
    provisional: fc.boolean(), unvalued: fc.nat({ max: 3 }),
    width: fc.option(fc.integer({ min: 240, max: 2_000 }), { nil: undefined }),
    height: fc.option(fc.integer({ min: 212, max: 2_000 }), { nil: undefined }),
  });
  const seen = { grown: 0, capped: 0, shrunk: 0, normal: 0 };
  fc.assert(fc.property(inputs, ({ wallet, unit, realizedPnl, unrealizedPnl, provisional, unvalued, width, height }) => {
    const input = book({ wallet, realizedPnl, unrealizedPnl, positions: provisional ? PROVISIONAL : [],
      unvalued: Array.from({ length: unvalued }, (_, i) => "Mint" + i) });
    const drawn = card(input, { ...(unit === undefined ? {} : { unit }), ...(width === undefined ? {} : { width }),
      ...(height === undefined ? {} : { height }) });
    const label = unit ?? "quote units";
    const sign = (value: bigint): string => (value > 0n ? "+" : "") + value;
    assert.deepEqual(drawn.lines.map((line) => line.text), [
      provisional ? "Provisional PnL" : "PnL",
      wallet,
      ...(provisional ? ["Unknown fill order; Sells exceed recorded buys"] : []),
      "Realized: " + sign(realizedPnl) + " " + label,
      "Unrealized: " + (unvalued === 0 ? sign(unrealizedPnl) + " " + label : "unknown"),
      "Positions: " + (provisional ? 2 : 0),
      unvalued === 0 ? "all held mints valued" : unvalued + " unvalued mint(s) excluded from unrealized",
    ]);
    assert.equal(drawn.height, height ?? 220);
    assertFitted(drawn);
    const shrunk = drawn.lines.some((line) => line.size < line.base);
    if (width !== undefined) {
      assert.equal(drawn.width, width);
    } else {
      const allFitAt = (px: number): boolean => drawn.lines.every((line) => fits(line.text, line.base * 100, px));
      assert.ok(drawn.width >= 480 && drawn.width <= 2_000);
      assert.equal(shrunk, !allFitAt(2_000), "an automatic width shrinks text only at the cap");
      if (drawn.width > 480) assert.equal(allFitAt(drawn.width - 1), false, "wider than the text needs");
      if (drawn.width === 2_000) seen.capped += 1;
      else if (drawn.width > 480) seen.grown += 1;
    }
    if (shrunk) seen.shrunk += 1;
    else seen.normal += 1;
  }), { seed: 5302, numRuns: 400 });
  for (const [kind, count] of Object.entries(seen)) assert.ok(count >= 10, kind + " cards were barely generated: " + count);
});
