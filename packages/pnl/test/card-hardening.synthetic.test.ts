import assert from "node:assert/strict";
import { test } from "node:test";
import { renderPnlCard, type PnlCardOptions } from "../src/card.js";
import type { Portfolio } from "../src/pnl.js";

// Synthetic, offline fixtures only. Wallet and unit are typed unknown so the tests can pass what plain JS callers could.
const portfolio = (wallet: unknown): Portfolio =>
  ({ wallet, positions: [], realizedPnl: 50n, unrealizedPnl: -10n, unvalued: [] }) as unknown as Portfolio;
const render = (wallet: unknown, unit?: unknown): string =>
  renderPnlCard(portfolio(wallet), (unit === undefined ? {} : { unit }) as PnlCardOptions);
const hex = (codeUnit: number): string => "U+" + codeUnit.toString(16).toUpperCase().padStart(4, "0");

// XML 1.0 Char production, as plain numbers, independent of card.ts.
function isXmlChar(codePoint: number): boolean {
  return codePoint === 0x9 || codePoint === 0xa || codePoint === 0xd || (codePoint >= 0x20 && codePoint <= 0xd7ff)
    || (codePoint >= 0xe000 && codePoint <= 0xfffd) || (codePoint >= 0x10000 && codePoint <= 0x10ffff);
}
function firstNonXmlChar(text: string): number | undefined {
  // for...of walks code points, so an unpaired surrogate comes out alone.
  for (const char of text) {
    const codePoint = char.codePointAt(0) as number;
    if (!isXmlChar(codePoint)) return codePoint;
  }
  return undefined;
}

const textBodies = (svg: string): string[] => [...svg.matchAll(/<text\b[^>]*>([^<]*)<\/text>/g)].map(match => match[1] ?? "");
const unescapeXml = (body: string): string =>
  body.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"").replace(/&apos;/g, "'").replace(/&amp;/g, "&");

/** Each text body is plain character data, and the SVG has exactly its fixed number of elements. */
function assertWellFormedCard(svg: string): void {
  assert.equal(firstNonXmlChar(svg), undefined);
  assert.equal(svg.split("\n").length, 9, "an escaped value must not add or split a line");
  assert.equal((svg.match(/</g) ?? []).length, 15, "an escaped value must not add markup");
  const bodies = textBodies(svg);
  assert.equal(bodies.length, 6);
  for (const body of bodies) {
    assert.equal(/[<>"']/.test(body), false, "raw markup or quote in a text body: " + body);
    assert.equal(body.replace(/&(?:amp|lt|gt|quot|apos);/g, "").includes("&"), false, "bare ampersand: " + body);
  }
}

test("blank, padded and multi-line units are refused with RangeError", () => {
  for (const unit of ["", " ", "   ", "\u00a0", "\u3000"]) {
    assert.throws(() => render("SyntheticWallet", unit), { name: "RangeError", message: "unit must not be empty or blank" });
  }
  for (const unit of [" USDC ", " USDC", "USDC ", "\u00a0USDC", "USDC\u2028", "\ufeffUSDC", "USDC\u3000"]) {
    assert.throws(() => render("SyntheticWallet", unit),
      { name: "RangeError", message: "unit must not start or end with whitespace" }, JSON.stringify(unit));
  }
  assert.throws(() => render("SyntheticWallet", "SOL\nUSD"),
    { name: "RangeError", message: "unit contains U+000A at index 3, which the card cannot print" });
  for (const [unit, codeUnit, index] of [["\tUSDC", 0x9, 0], ["SOL\rUSD", 0xd, 3], ["USDC\u0000", 0x0, 4],
    ["\u001bUSDC", 0x1b, 0], ["US\u007fDC", 0x7f, 2], ["\n", 0xa, 0]] as const) {
    assert.throws(() => render("SyntheticWallet", unit),
      { name: "RangeError", message: "unit contains " + hex(codeUnit) + " at index " + index + ", which the card cannot print" });
  }
});

test("a non-string unit is a TypeError and an omitted one keeps the default", () => {
  for (const unit of [null, 5, 0n, true, {}, ["USDC"], Symbol("USDC")]) {
    assert.throws(() => render("SyntheticWallet", unit), { name: "TypeError", message: "unit must be a string" }, String(unit));
  }
  assert.equal(render("SyntheticWallet").includes(">Realized: +50 quote units</text>"), true);
  assert.equal(renderPnlCard(portfolio("SyntheticWallet"), { }).includes(">Unrealized: -10 quote units</text>"), true);
});

test("ordinary units print exactly, with inner spaces and astral characters", () => {
  // The CLI builds its unit in this shape from a quote mint it has already checked.
  for (const unit of ["USDC", "lamports", "quote units (SyntheticQuoteMint; precision 6)", "\u{1F436} BARK",
    "SOL\u00a0lamports", "a", "\u{10FFFF}"]) {
    const svg = render("SyntheticWallet", unit);
    assertWellFormedCard(svg);
    const bodies = textBodies(svg).map(unescapeXml);
    assert.equal(bodies.includes("Realized: +50 " + unit), true, unit);
    assert.equal(bodies.includes("Unrealized: -10 " + unit), true, unit);
  }
});

test("apostrophes and other XML specials are escaped in every text body", () => {
  const wallet = "O'Hare & <Sons> \"Ltd\"";
  const svg = render(wallet, "it's <A&B>");
  assert.equal(svg.includes(">O&apos;Hare &amp; &lt;Sons&gt; &quot;Ltd&quot;</text>"), true, svg);
  assert.equal(svg.includes(">Realized: +50 it&apos;s &lt;A&amp;B&gt;</text>"), true, svg);
  assert.equal(svg.includes("'"), false, "a raw apostrophe could close a single-quoted attribute");
  assertWellFormedCard(svg);
  assert.equal(unescapeXml(textBodies(svg)[1] ?? ""), wallet, "the wallet must round-trip exactly");

  // Values that try to leave the text node or open an attribute stay inert character data.
  for (const hostile of ["x' onload='alert(1)", "\"/><script>alert(1)</script><text>", "&amp;", "&#0;", "]]>", "<![CDATA["]) {
    const card = render(hostile, hostile);
    assertWellFormedCard(card);
    assert.equal(unescapeXml(textBodies(card)[1] ?? ""), hostile);
    assert.equal(card.includes("<script"), false);
  }
});

test("every XML-illegal ASCII control in the wallet is refused, not stripped", () => {
  // The set [\x00-\x08\x0b\x0c\x0e-\x1f\x7f]. DEL is legal XML 1.0 but listed, so it is refused.
  const illegal = [...Array.from({ length: 9 }, (_, i) => i), 0xb, 0xc, ...Array.from({ length: 18 }, (_, i) => 0xe + i), 0x7f];
  assert.equal(illegal.length, 30);
  for (const codeUnit of illegal) {
    if (codeUnit !== 0x7f) assert.equal(isXmlChar(codeUnit), false, hex(codeUnit));
    assert.throws(() => render("Wal" + String.fromCharCode(codeUnit) + "let"),
      { name: "RangeError", message: "wallet contains " + hex(codeUnit) + " at index 3, which the card cannot print" });
  }
  // Tab, LF and CR are legal XML, but SVG folds them into a space. Refused too.
  for (const codeUnit of [0x9, 0xa, 0xd]) {
    assert.throws(() => render("Wal" + String.fromCharCode(codeUnit) + "let"),
      { name: "RangeError", message: "wallet contains " + hex(codeUnit) + " at index 3, which the card cannot print" });
  }
});

test("C1 controls and bidirectional controls are refused in both fields", () => {
  // The bidirectional controls by name, and the first and last C1 control around U+0085 (next line).
  const cases = [
    ["\u0080", 0x80, 0], ["US\u0085DC", 0x85, 2], ["USDC\u009f", 0x9f, 4],
    ["US\u061cDC", 0x61c, 2], ["\u200eUSDC", 0x200e, 0], ["USDC\u200f", 0x200f, 4],
    ["\u202aUSDC", 0x202a, 0], ["\u202bUSDC", 0x202b, 0], ["USDC\u202c", 0x202c, 4], ["\u202dUSDC", 0x202d, 0],
    ["\u202e", 0x202e, 0], ["\u202eCDSU", 0x202e, 0], ["\u2066USDC", 0x2066, 0], ["\u2067USDC", 0x2067, 0],
    ["\u2068USDC", 0x2068, 0], ["USDC\u2069", 0x2069, 4],
    // The first one is reported, also after an astral character, which takes two indexes.
    ["\u{1F436}\u202eAB\u0085", 0x202e, 2],
  ] as const;
  for (const [text, codeUnit, index] of cases) {
    const message = " contains " + hex(codeUnit) + " at index " + index + ", which the card cannot print";
    assert.throws(() => render(text), { name: "RangeError", message: "wallet" + message });
    assert.throws(() => render("SyntheticWallet", text), { name: "RangeError", message: "unit" + message });
  }
  // Text that is right to left by its own letters, a joined emoji and special spaces still print exactly.
  for (const text of ["\u05e9\u05e7\u05dc", "\u062f\u0631\u0647\u0645", "\u{1F469}\u200d\u{1F4BB}", "US\u00a0DC", "US\u202fDC"]) {
    const svg = render(text, text);
    assertWellFormedCard(svg);
    const bodies = textBodies(svg).map(unescapeXml);
    assert.equal(bodies[1], text);
    assert.equal(bodies[2], "Realized: +50 " + text);
  }
});

test("a refused wallet is never echoed in the error", () => {
  const wallet = "SyntheticPrivateWallet\u0001";
  assert.throws(() => render(wallet), (error: unknown) => {
    assert.ok(error instanceof RangeError);
    assert.equal(error.message.includes("SyntheticPrivateWallet"), false, error.message);
    assert.equal(error.message, "wallet contains U+0001 at index 22, which the card cannot print");
    return true;
  });
});

test("unpaired surrogates, U+FFFE and U+FFFF are refused in both fields", () => {
  for (const [text, codeUnit, index] of [["\ud800", 0xd800, 0], ["a\udfff", 0xdfff, 1], ["\udc36\ud83d", 0xdc36, 0],
    ["ab\ud83d", 0xd83d, 2], ["\ufffe", 0xfffe, 0], ["x\uffff", 0xffff, 1]] as const) {
    const message = " contains " + hex(codeUnit) + " at index " + index + ", which the card cannot print";
    assert.throws(() => render(text), { name: "RangeError", message: "wallet" + message });
    assert.throws(() => render("SyntheticWallet", text), { name: "RangeError", message: "unit" + message });
  }
  const paired = render("\u{1F436}SyntheticWallet", "\u{1F436}");
  assertWellFormedCard(paired);
  assert.equal(unescapeXml(textBodies(paired)[1] ?? ""), "\u{1F436}SyntheticWallet");
});

test("a non-string wallet is a TypeError", () => {
  for (const wallet of [undefined, null, 42, {}, ["SyntheticWallet"]]) {
    assert.throws(() => render(wallet), { name: "TypeError", message: "wallet must be a string" }, String(wallet));
  }
});

test("each BMP code unit is printed exactly or refused, never emitted as illegal XML", () => {
  // Unicode properties, so that card.ts does not check itself.
  const refusedByRule = (codeUnit: number): boolean =>
    /[\p{Cc}\p{Bidi_Control}]/u.test(String.fromCharCode(codeUnit)) || (codeUnit >= 0xd800 && codeUnit <= 0xdfff)
    || codeUnit === 0xfffe || codeUnit === 0xffff;
  const accepted: number[] = [];
  let refused = 0;
  for (let codeUnit = 0; codeUnit <= 0xffff; codeUnit += 1) {
    if (!refusedByRule(codeUnit)) {
      // Every character the XML 1.0 Char production forbids must be refused.
      assert.equal(isXmlChar(codeUnit), true, hex(codeUnit) + " would be accepted but is not an XML 1.0 character");
      accepted.push(codeUnit);
      continue;
    }
    const char = String.fromCharCode(codeUnit);
    assert.throws(() => render("W" + char + "W", "USDC"), { name: "RangeError" }, hex(codeUnit));
    assert.throws(() => render("SyntheticWallet", "U" + char + "U"), { name: "RangeError" }, hex(codeUnit));
    refused += 1;
  }
  // 32 C0 controls, DEL, 32 C1 controls, 12 bidirectional controls, 2048 surrogates, then U+FFFE and U+FFFF.
  assert.equal(refused, 32 + 1 + 32 + 12 + 2048 + 2);
  assert.equal(accepted.length + refused, 0x10000);
  // Accepted code units are rendered in runs of 1024. None is a surrogate, so no pair can form.
  for (let start = 0; start < accepted.length; start += 1024) {
    const run = String.fromCharCode(...accepted.slice(start, start + 1024));
    const wallet = "W" + run + "W";
    const unit = "U" + run + "U";
    const svg = render(wallet, unit);
    const from = hex(accepted[start] as number);
    assert.equal(firstNonXmlChar(svg), undefined, "run from " + from);
    const bodies = textBodies(svg).map(unescapeXml);
    assert.equal(bodies[1] === wallet, true, "wallet run from " + from + " did not print exactly");
    assert.equal(bodies[2] === "Realized: +50 " + unit, true, "unit run from " + from + " did not print exactly");
  }
});
