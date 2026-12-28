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

/** Counts regular expression runs. Parsing a placeholder needs several; a
 * template served from the cache needs none. */
function regexRuns(run: () => unknown): number {
  const original = RegExp.prototype.exec;
  let runs = 0;
  RegExp.prototype.exec = function (this: RegExp, text: string) {
    runs += 1;
    return original.call(this, text);
  };
  try {
    run();
  } finally {
    RegExp.prototype.exec = original;
  }
  return runs;
}

const LOCALES = ["en", "sv"] as const;
const SAMPLES: readonly (number | bigint)[] = [0, -0, 0n, 1, -1, 1n, -1n, 2, 1.5, -1.5, 0.1 + 0.2, 999.999, 1e21, -1e21, 5e-21, -4e-21,
  Number.MIN_VALUE, Number.MAX_VALUE, Number.MAX_SAFE_INTEGER, 9007199254740993n, -(10n ** 40n)];

test("shared formatters match freshly built ones, in any order of use", () => {
  for (let pass = 0; pass < 2; pass += 1) {
    for (const value of SAMPLES) for (const locale of LOCALES) {
      const fresh = new Intl.NumberFormat(locale, { maximumFractionDigits: 20, signDisplay: "negative" }).format(value);
      assert.equal(formatNumber(value, locale), fresh, locale + " " + String(value));
    }
    for (const units of [0n, 1n, -1n, 999n, -1000n, 1234567890123456789n, -(10n ** 30n)]) for (const decimals of [0, 1, 9, 100]) {
      for (const locale of LOCALES) {
        const digits = (units < 0n ? -units : units).toString().padStart(decimals + 1, "0");
        const whole = BigInt(digits.slice(0, digits.length - decimals));
        const integer = new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }).format(units < 0n ? (whole === 0n ? -0 : -whole) : whole);
        const fraction = decimals === 0 ? "" : (locale === "en" ? "." : ",") + digits.slice(digits.length - decimals);
        assert.equal(formatAmount(units, decimals, "SOL", locale), integer + fraction + " SOL");
      }
    }
  }
});

test("shared plural rules match freshly built ones", () => {
  const template = "{n, plural, one {one} other {other}}";
  for (const value of SAMPLES) for (const locale of LOCALES) {
    // Beyond 2^53 every category is "other", so the rounded copy is a fair oracle.
    const fresh = new Intl.PluralRules(locale, { maximumFractionDigits: 20 }).select(Number(value));
    assert.equal(renderMessage(template, { n: value }, locale), fresh, locale + " " + String(value));
  }
});

test("rendering and formatting build no Intl object per call", t => {
  const numbers = t.mock.method(Intl, "NumberFormat");
  const plurals = t.mock.method(Intl, "PluralRules");
  for (const locale of LOCALES) {
    formatNumber(1234.5, locale);
    formatAmount(-1234n, 2, "SOL", locale);
    renderMessage("{n, plural, one {# item} other {# items}} {n, number}", { n: 3 }, locale);
  }
  assert.equal(numbers.mock.callCount(), 0);
  assert.equal(plurals.mock.callCount(), 0);
  // A cast locale still gets its own rules per call, and none are kept.
  const french = "fr" as Locale;
  for (let call = 0; call < 2; call += 1) assert.equal(renderMessage("{n, plural, one {a} other {b}}", { n: 0 }, french), "a");
  assert.equal(plurals.mock.callCount(), 2);
});

test("a repeated template is parsed once and renders the same text", () => {
  const template = "{who}: {n, plural, =0 {none} one {# coin for {who}} other {# coins}} out of {total, number}";
  const render = (who: string, n: number, locale: Locale): string => renderMessage(template, { who, n, total: 1234.5 }, locale);
  let first = "";
  assert.ok(regexRuns(() => { first = render("Ada", 1, "en"); }) > 0);
  assert.equal(first, "Ada: 1 coin for Ada out of 1,234.5");
  // Other parameters and the other locale share the template but never the text.
  const texts: string[] = [];
  assert.equal(regexRuns(() => {
    texts.push(render("Bo", 1500, "sv"), render("{n}", 0, "en"), render("Ada", 1, "en"));
  }), 0);
  assert.deepEqual(texts, ["Bo: 1\u00a0500 coins out of 1\u00a0234,5", "{n}: none out of 1,234.5", first]);
});

test("a cached template keeps every parameter check", () => {
  const template = "{who} has {n, number}";
  for (let pass = 0; pass < 2; pass += 1) {
    assert.equal(renderMessage(template, { who: "Ada", n: 2 }, "en"), "Ada has 2");
    assert.throws(() => renderMessage(template, { who: "Ada" }, "en"), /^Error: missing message parameter: n$/);
    assert.throws(() => renderMessage(template, { who: "Ada", n: "2" }, "en"), /^TypeError: expected numeric parameter: n/);
    assert.throws(() => renderMessage(template, { who: "Ada", n: Number.NaN }, "en"), /^TypeError: invalid message parameter: n$/);
    assert.throws(() => renderMessage(template, { who: "Ada", n: 2, extra: 1 }, "en"), /^Error: unexpected message parameter: extra$/);
  }
});

test("a refused template is refused on every call", () => {
  for (const template of ["{n", "}", "{n, date}", "{n, plural, one {x}}", "x".repeat(16385), 7 as unknown as string]) {
    const messages = [0, 1].map(() => {
      try {
        return renderMessage(template, { n: 1 }, "en");
      } catch (error) {
        return String(error);
      }
    });
    assert.match(messages[0]!, /^Error: /);
    assert.equal(messages[1], messages[0]);
  }
});

test("the template cache keeps the 512 most recently used templates", () => {
  const render = (index: number): string => renderMessage("t" + index + " {v}", { v: index }, "en");
  const fill = (from: number, to: number): void => { for (let index = from; index < to; index += 1) assert.equal(render(index), "t" + index + " " + index); };
  fill(0, 512);
  assert.equal(regexRuns(() => render(0)), 0);
  // Template 0 was just used, so a new one pushes out template 1.
  render(512);
  assert.equal(regexRuns(() => render(0)), 0);
  assert.equal(regexRuns(() => render(2)), 0);
  assert.ok(regexRuns(() => render(1)) > 0);
  // An evicted template still renders the same text again after a full turnover.
  fill(1000, 1512);
  assert.ok(regexRuns(() => assert.equal(render(0), "t0 0")) > 0);
});

test("a template over 512 characters renders but is not kept", () => {
  const sized = (length: number): string => "{v}" + "y".repeat(length - 3);
  const render = (length: number): string => renderMessage(sized(length), { v: "z" }, "sv");
  for (const length of [512, 513]) assert.equal(render(length), "z" + "y".repeat(length - 3));
  assert.equal(regexRuns(() => render(512)), 0);
  assert.ok(regexRuns(() => render(513)) > 0);
});
