// Synthetic, offline checks for formatNumber and formatAmount input hardening.
import assert from "node:assert/strict";
import { test } from "node:test";
import { formatAmount, formatNumber, renderMessage, withLocale, type Locale } from "../src/index.js";

type ErrorClass = typeof RangeError | typeof TypeError;

/** Pins the exact error class (RangeError and TypeError are siblings) and the message. */
function assertRefuses(run: () => unknown, type: ErrorClass, message: RegExp): void {
  assert.throws(run, (error: unknown) => {
    assert.ok(error instanceof type, "expected " + type.name + ", got " + String(error));
    assert.match(error.message, message);
    return true;
  });
}

const unsupported = /^unsupported locale: expected "en" or "sv"$/;
const controlUnit = /^amount unit must not contain control or bidirectional formatting characters$/;
const missingUnit = /^explicit amount unit required$/;

test("formatNumber renders negative zero as 0 in en and sv", () => {
  assert.equal(formatNumber(-0, "en"), "0");
  assert.equal(formatNumber(-0, "sv"), "0");
  assert.equal(formatNumber(Math.round(-0.4), "en"), "0");
  assert.equal(formatNumber(-0 * 7, "sv"), "0");
  assert.equal(withLocale("sv", () => formatNumber(-0)), "0");
});

test("formatNumber drops the sign when a negative rounds to zero", () => {
  // Below half of 1e-20 the value rounds to zero at 20 fraction digits.
  assert.equal(formatNumber(-1e-21, "en"), "0");
  assert.equal(formatNumber(-4e-21, "sv"), "0");
  assert.equal(formatNumber(-Number.MIN_VALUE, "en"), "0");
  // The smallest negative that survives rounding keeps its sign.
  assert.equal(formatNumber(-5e-21, "en"), "-0.00000000000000000001");
  assert.equal(formatNumber(-5e-21, "sv"), "\u22120,00000000000000000001");
});

test("formatNumber keeps every other sign and value unchanged", () => {
  assert.equal(formatNumber(0, "en"), "0");
  assert.equal(formatNumber(0n, "sv"), "0");
  assert.equal(formatNumber(-1.5, "en"), "-1.5");
  assert.equal(formatNumber(-1.5, "sv"), "\u22121,5");
  assert.equal(formatNumber(-9007199254740993n, "en"), "-9,007,199,254,740,993");
  assert.equal(formatNumber(-9007199254740993n, "sv"), "\u22129\u00a0007\u00a0199\u00a0254\u00a0740\u00a0993");
  assert.equal(formatNumber(1234.5, "en"), "1,234.5");
  assert.equal(formatNumber(1234.5, "sv"), "1\u00a0234,5");
  assert.equal(formatNumber(-0.1, "en"), "-0.1");
});

test("message number and plural placeholders render negative zero as 0", () => {
  assert.equal(renderMessage("{n, number}", { n: -0 }, "en"), "0");
  assert.equal(renderMessage("{n, plural, =0 {# left} other {# items}}", { n: -0 }, "sv"), "0 left");
});

test("formatNumber rejects locales outside the supported set", () => {
  const cast = (value: unknown): Locale => value as Locale;
  for (const locale of ["fr", "", "en-US", "sv-SE", "EN", " en", "en ", "en\u0000", "und", "*"]) {
    assertRefuses(() => formatNumber(1, cast(locale)), RangeError, unsupported);
  }
  // Non-string values get the same RangeError from the guard, before Intl sees them.
  for (const locale of [null, ["en"], new String("en"), { toString: () => "en" }, 0]) {
    assertRefuses(() => formatNumber(1, cast(locale)), RangeError, unsupported);
  }
  assertRefuses(() => formatNumber(-0, cast("fr")), RangeError, unsupported);
});

test("formatAmount rejects locales outside the supported set", () => {
  const cast = (value: unknown): Locale => value as Locale;
  for (const locale of ["fr", "", "en-US", "sv-SE", "EN", null, ["sv"]]) {
    assertRefuses(() => formatAmount(1n, 9, "SOL", cast(locale)), RangeError, unsupported);
    assertRefuses(() => formatAmount(1n, 0, "SOL", cast(locale)), RangeError, unsupported);
  }
});

test("an unsupported ambient locale is refused, not silently formatted", () => {
  const french = "fr" as Locale;
  assertRefuses(() => withLocale(french, () => formatNumber(1)), RangeError, unsupported);
  assertRefuses(() => withLocale(french, () => formatAmount(1n, 2, "SOL")), RangeError, unsupported);
  assertRefuses(() => withLocale(french, () => renderMessage("{n, number}", { n: 1 })), RangeError, unsupported);
});

test("supported locales still format, explicitly and from context", () => {
  assert.equal(formatNumber(1.5, "en"), "1.5");
  assert.equal(formatNumber(1.5, "sv"), "1,5");
  assert.equal(formatNumber(1.5), "1.5");
  assert.equal(withLocale("sv", () => formatNumber(1.5)), "1,5");
  assert.equal(formatAmount(1500n, 3, "SOL", "en"), "1.500 SOL");
  assert.equal(withLocale("sv", () => formatAmount(1500n, 3, "SOL")), "1,500 SOL");
});

test("formatAmount rejects ASCII control characters in the unit", () => {
  const units = ["SOL\nUSD", "SOL\t", "\tSOL", "S\u0000OL", "SOL\r", "SOL\u007f", "\u001b[31mSOL", "SO\u001fL", "SOL\r\nFAKE 1"];
  for (const unit of units) {
    assertRefuses(() => formatAmount(1n, 9, unit, "en"), TypeError, controlUnit);
    assertRefuses(() => formatAmount(1n, 0, unit, "sv"), TypeError, controlUnit);
  }
});

test("formatAmount rejects C1 controls and bidirectional formatting characters", () => {
  // U+202E would display "LOS" as "SOL"; isolates and marks also reorder neighbouring text.
  const units = ["SOL\u0085", "SOL\u009b", "\u202eLOS", "SOL\u202a", "SOL\u202c", "\u2066SOL\u2069", "\u200fSOL", "SOL\u200e", "\u061cSOL"];
  for (const unit of units) {
    assertRefuses(() => formatAmount(1n, 9, unit, "en"), TypeError, controlUnit);
  }
});

test("formatAmount keeps refusing missing, padded and non-string units", () => {
  for (const unit of ["", " ", " SOL", "SOL ", "\u00a0SOL", "\u3000"]) {
    assertRefuses(() => formatAmount(1n, 9, unit, "en"), TypeError, missingUnit);
  }
  for (const unit of [undefined, null, 5, ["SOL"]]) {
    assertRefuses(() => formatAmount(1n, 9, unit as unknown as string, "en"), TypeError, missingUnit);
  }
});

test("formatAmount accepts printable units, including RTL scripts and emoji", () => {
  assert.equal(formatAmount(1n, 0, "base units", "en"), "1 base units");
  assert.equal(formatAmount(1n, 0, "\u05e9\u05f4\u05d7", "en"), "1 \u05e9\u05f4\u05d7");
  assert.equal(formatAmount(25n, 1, "\ud83d\udc36", "sv"), "2,5 \ud83d\udc36");
  // U+200D (zero-width joiner) builds emoji sequences; it is not a bidi control character.
  assert.equal(formatAmount(2n, 0, "\ud83e\uddd1\u200d\ud83d\udcbb", "en"), "2 \ud83e\uddd1\u200d\ud83d\udcbb");
});

test("formatAmount keeps the sign of a sub-unit negative amount", () => {
  assert.equal(formatAmount(-500n, 3, "SOL", "en"), "-0.500 SOL");
  assert.equal(formatAmount(-500n, 3, "SOL", "sv"), "\u22120,500 SOL");
  assert.equal(formatAmount(0n, 3, "SOL", "sv"), "0,000 SOL");
  assert.equal(formatAmount(-1500n, 3, "SOL", "en"), "-1.500 SOL");
});
