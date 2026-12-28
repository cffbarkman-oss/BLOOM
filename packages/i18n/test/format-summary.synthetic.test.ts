// Synthetic, offline checks for selectLocaleContext and formatLocalizedSummary.
import assert from "node:assert/strict";
import { test } from "node:test";
import { formatLocalizedSummary, formatNumber, negotiateLocale, selectLocaleContext, type Locale } from "../src/index.js";

type ErrorClass = typeof RangeError | typeof TypeError;

/** Pins the exact error class and the whole message. */
function assertRefuses(run: () => unknown, type: ErrorClass, message: RegExp): void {
  assert.throws(run, (error: unknown) => {
    assert.ok(error instanceof type, "expected " + type.name + ", got " + String(error));
    assert.match(error.message, message);
    return true;
  });
}

/** Builds a null-prototype record, the shape formatLocalizedSummary returns. */
function nullRecord(pairs: Record<string, string>): Record<string, string> {
  return Object.assign(Object.create(null) as Record<string, string>, pairs);
}

/** Independent oracle for short headers. With no supported range selected,
 * negotiateLocale returns "en", and an appended sv range at the lowest positive
 * quality then wins. When the header chose "en", that range cannot outrank it.
 * (It can displace a wildcard sv choice, so a header result of "sv" is checked
 * first.) The probe needs 11 spare characters below the header cap. */
const PROBE = ",sv;q=0.001";
function probeFallback(header: string): boolean {
  assert.ok(header.length + PROBE.length <= 4096, "probe only valid below the cap");
  return negotiateLocale(null, header) === "en" && negotiateLocale(null, header + PROBE) === "sv";
}

/** Builds a Swedish language tag of exactly `length` characters. */
function swedishTag(length: number): string {
  let tag = "sv-x";
  while (tag.length < length) tag += "-" + "a".repeat(Math.min(8, length - tag.length - 1));
  assert.equal(tag.length, length);
  return tag;
}

test("a supported preference wins over the header", () => {
  assert.deepEqual(selectLocaleContext("sv", "en"), { locale: "sv", fallbackUsed: false });
  assert.deepEqual(selectLocaleContext("en-GB", "sv-SE;q=1"), { locale: "en", fallbackUsed: false });
  assert.deepEqual(selectLocaleContext("  SV-se  ", null), { locale: "sv", fallbackUsed: false });
  assert.deepEqual(selectLocaleContext("en", undefined), { locale: "en", fallbackUsed: false });
});

test("an unsupported preference defers to the weighted header", () => {
  assert.deepEqual(selectLocaleContext("fr", "sv-SE;q=0.9,en;q=0.8"), { locale: "sv", fallbackUsed: false });
  assert.deepEqual(selectLocaleContext(null, "sv-SE;q=0.8,en;q=0.9"), { locale: "en", fallbackUsed: false });
  assert.deepEqual(selectLocaleContext("", "fr, sv;q=0.5, en;q=0.5"), { locale: "sv", fallbackUsed: false });
  assert.deepEqual(selectLocaleContext("xx-YY", "*"), { locale: "en", fallbackUsed: false });
});

test("q=0 ranges are excluded and can leave only the default", () => {
  assert.deepEqual(selectLocaleContext(null, "sv;q=0, en;q=0.2"), { locale: "en", fallbackUsed: false });
  assert.deepEqual(selectLocaleContext(null, "en;q=0, sv;q=0.001"), { locale: "sv", fallbackUsed: false });
  assert.deepEqual(selectLocaleContext(null, "sv;q=0"), { locale: "en", fallbackUsed: true });
  assert.deepEqual(selectLocaleContext(null, "en;q=0.000, sv;q=0"), { locale: "en", fallbackUsed: true });
  // A later positive sv range beats the earlier q=0 sv range.
  assert.deepEqual(selectLocaleContext(null, "sv;q=0, sv-FI;q=0.3"), { locale: "sv", fallbackUsed: false });
});

test("an explicit q=0 range shuts out the wildcard for that language", () => {
  assert.deepEqual(selectLocaleContext(null, "sv;q=0, *;q=1"), { locale: "en", fallbackUsed: false });
  assert.deepEqual(selectLocaleContext(null, "*;q=1, en;q=0"), { locale: "sv", fallbackUsed: false });
  assert.deepEqual(selectLocaleContext(null, "en;q=0, sv;q=0, *"), { locale: "en", fallbackUsed: true });
  assert.deepEqual(selectLocaleContext(null, "*;q=0"), { locale: "en", fallbackUsed: true });
  // At equal quality the earlier range wins, so the wildcard picks Swedish here.
  assert.deepEqual(selectLocaleContext(null, "*, en"), { locale: "sv", fallbackUsed: false });
});

test("malformed or missing headers fall back to English", () => {
  for (const header of [null, undefined, "", ",,,", "fr", "sv;q=1.1", "sv;q=", "sv;q=0.0001", "en;level=1", "sv-" + "x".repeat(200)]) {
    assert.deepEqual(selectLocaleContext(undefined, header), { locale: "en", fallbackUsed: true }, String(header));
  }
  // A non-string input reached through a cast is treated as absent.
  assert.deepEqual(selectLocaleContext(42 as unknown as string, ["sv"] as unknown as string), { locale: "en", fallbackUsed: true });
});

test("the 4096 character header cap matches negotiateLocale exactly", () => {
  const atCap = "sv" + " ".repeat(4094);
  const overCap = atCap + " ";
  assert.equal(atCap.length, 4096);
  assert.equal(negotiateLocale(null, atCap), "sv");
  assert.deepEqual(selectLocaleContext(null, atCap), { locale: "sv", fallbackUsed: false });
  assert.equal(negotiateLocale(null, overCap), "en");
  assert.deepEqual(selectLocaleContext(null, overCap), { locale: "en", fallbackUsed: true });
  // English chosen by a header at the cap is a choice, not a fallback.
  const englishAtCap = "en," + " ".repeat(4093);
  assert.equal(englishAtCap.length, 4096);
  assert.deepEqual(selectLocaleContext(null, englishAtCap), { locale: "en", fallbackUsed: false });
  assert.deepEqual(selectLocaleContext(null, englishAtCap + " "), { locale: "en", fallbackUsed: true });
  // An oversized header never overrides a supported preference.
  assert.deepEqual(selectLocaleContext("sv", "en," + "x".repeat(5000)), { locale: "sv", fallbackUsed: false });
});

test("the 100 character tag limit matches negotiateLocale exactly", () => {
  const atLimit = swedishTag(100);
  const overLimit = swedishTag(101);
  assert.equal(new Intl.Locale(overLimit).language, "sv");
  assert.equal(negotiateLocale(atLimit, null), "sv");
  assert.equal(negotiateLocale(overLimit, null), "en");
  assert.deepEqual(selectLocaleContext(atLimit, null), { locale: "sv", fallbackUsed: false });
  assert.deepEqual(selectLocaleContext(overLimit, null), { locale: "en", fallbackUsed: true });
  assert.deepEqual(selectLocaleContext(null, overLimit + ";q=1"), { locale: "en", fallbackUsed: true });
  assert.deepEqual(selectLocaleContext(null, atLimit + ";q=0.5"), { locale: "sv", fallbackUsed: false });
});

test("locale always equals negotiateLocale and fallbackUsed matches the probe oracle", () => {
  const pool = ["en", "sv", "SV-se", "en-GB", "*", "fr", "x", "en;q=0", "sv;q=0", "*;q=0", "en;q=0.5", "sv;q=0.9",
    "*;q=0.001", "sv;q=1.1", "en;q=", "  sv ; q = 0.25 ", "", "1;q=1", "sv-" + "x".repeat(120)];
  const preferences = [undefined, "sv", "en", "fr"];
  let compared = 0, fallbacks = 0;
  for (const a of pool) for (const b of pool) for (const c of pool) {
    const header = a + "," + b + "," + c;
    const expectedFallback = probeFallback(header);
    for (const preference of preferences) {
      const context = selectLocaleContext(preference, header);
      assert.equal(context.locale, negotiateLocale(preference, header), header);
      const preferred = preference === "sv" || preference === "en";
      assert.equal(context.fallbackUsed, !preferred && expectedFallback, header);
      if (context.fallbackUsed) {
        assert.equal(context.locale, "en", header);
        fallbacks += 1;
      }
      compared += 1;
    }
  }
  assert.equal(compared, pool.length ** 3 * preferences.length);
  // Both outcomes occur, so neither branch of the comparison is vacuous.
  assert.ok(fallbacks > 0 && fallbacks < compared, String(fallbacks));
});

test("the context is frozen and never carries the raw inputs", () => {
  const marker = "sv-x-zzqmark";
  const context = selectLocaleContext("fr-x-zzqpreference", marker + ";q=0.7, en;q=0.1");
  assert.deepEqual(context, { locale: "sv", fallbackUsed: false });
  assert.ok(Object.isFrozen(context));
  assert.deepEqual(Object.keys(context).sort(), ["fallbackUsed", "locale"]);
  const serialized = JSON.stringify(context);
  assert.equal(serialized, '{"locale":"sv","fallbackUsed":false}');
  assert.doesNotMatch(serialized, /zzq/);
  assert.throws(() => { (context as { locale: Locale }).locale = "en"; }, TypeError);
});

test("formatLocalizedSummary formats a batch in English and Swedish", () => {
  const entries = [
    { key: "volume", value: 1234567.891 },
    { key: "change", value: -1234.5 },
    { key: "zero", value: -0 },
    { key: "float", value: 0.1 + 0.2 },
    { key: "large", value: 1e21 },
  ];
  assert.deepEqual(formatLocalizedSummary("en", entries), nullRecord({
    volume: "1,234,567.891", change: "-1,234.5", zero: "0", float: "0.30000000000000004",
    large: "1,000,000,000,000,000,000,000",
  }));
  assert.deepEqual(formatLocalizedSummary("sv", entries), nullRecord({
    volume: "1\u00a0234\u00a0567,891", change: "\u22121\u00a0234,5", zero: "0", float: "0,30000000000000004",
    large: "1\u00a0000\u00a0000\u00a0000\u00a0000\u00a0000\u00a0000\u00a0000",
  }));
  for (const locale of ["en", "sv"] as const) {
    const summary = formatLocalizedSummary(locale, entries);
    for (const { key, value } of entries) assert.equal(summary[key], formatNumber(value, locale));
  }
});

test("formatLocalizedSummary is deterministic and keeps input order", () => {
  const entries = [{ key: "b", value: 2 }, { key: "a", value: 1 }, { key: "10", value: 10 }, { key: "2", value: 3 }];
  const first = formatLocalizedSummary("sv", entries);
  assert.deepEqual(formatLocalizedSummary("sv", entries), first);
  assert.equal(JSON.stringify(formatLocalizedSummary("sv", entries)), JSON.stringify(first));
  // Integer-like keys come first in ascending order (JavaScript object rule).
  assert.deepEqual(Object.keys(first), ["2", "10", "b", "a"]);
  assert.deepEqual(formatLocalizedSummary("en", []), nullRecord({}));
});

test("formatLocalizedSummary keeps prototype-named keys as plain data", () => {
  const summary = formatLocalizedSummary("en", [
    { key: "__proto__", value: 1 }, { key: "constructor", value: 2 }, { key: "toString", value: 3 },
  ]);
  assert.equal(Object.getPrototypeOf(summary), null);
  assert.deepEqual(Object.keys(summary), ["__proto__", "constructor", "toString"]);
  assert.equal(summary["__proto__"], "1");
  assert.equal(summary.constructor, "2");
  assert.equal(({} as { polluted?: unknown }).polluted, undefined);
});

test("formatLocalizedSummary refuses the whole batch on a bad entry", () => {
  assertRefuses(() => formatLocalizedSummary("en", [{ key: "a", value: 1 }, { key: "a", value: 2 }]), RangeError,
    /^summary entry 1 repeats an earlier key$/);
  assertRefuses(() => formatLocalizedSummary("en", [{ key: "", value: 1 }]), TypeError,
    /^summary entry 0 needs a non-empty string key$/);
  assertRefuses(() => formatLocalizedSummary("en", [{ key: 7 as unknown as string, value: 1 }]), TypeError,
    /^summary entry 0 needs a non-empty string key$/);
  for (const value of [Number.NaN, Infinity, -Infinity, 5n, "5", null]) {
    assertRefuses(() => formatLocalizedSummary("sv", [{ key: "ok", value: 1 }, { key: "bad", value: value as number }]),
      TypeError, /^summary entry 1 needs a finite number value$/);
  }
  assertRefuses(() => formatLocalizedSummary("en", [null as unknown as { key: string; value: number }]), TypeError,
    /^summary entry 0 must be an object$/);
  assertRefuses(() => formatLocalizedSummary("en", "ab" as unknown as []), TypeError, /^summary entries must be an array$/);
});

test("formatLocalizedSummary refuses an unsupported locale even for an empty batch", () => {
  for (const locale of ["fr", "", "en-US", "SV", null, undefined]) {
    assertRefuses(() => formatLocalizedSummary(locale as unknown as Locale, []), RangeError,
      /^unsupported locale: expected "en" or "sv"$/);
  }
});

test("refusal messages never echo a key or value", () => {
  const secretish = "zzq-private-label";
  assert.throws(() => formatLocalizedSummary("en", [{ key: secretish, value: 1 }, { key: secretish, value: 2 }]),
    (error: unknown) => error instanceof RangeError && !error.message.includes("zzq"));
  assert.throws(() => formatLocalizedSummary("en", [{ key: secretish, value: Number.NaN }]),
    (error: unknown) => error instanceof TypeError && !error.message.includes("zzq") && !error.message.includes("NaN"));
});

test("header white space other than space and tab is a fallback", () => {
  const fallback = { locale: "en", fallbackUsed: true };
  for (const header of ["sv\n", "sv\u00a0", "\u00a0sv", "\nsv", "sv\r\n", "sv\v", "sv\f", "sv\u2003", "\ufeffsv", "sv\u0000",
    "sv;\u00a0q=1", "sv;q\n=1", "sv;q=\u00a01", "sv;q=1\n", "en\n", "*\u00a0"]) {
    assert.deepEqual(selectLocaleContext(null, header), fallback, JSON.stringify(header));
    assert.equal(negotiateLocale(null, header), "en", JSON.stringify(header));
  }
  // Space and tab stay legal around every part, and a bad range hides no good one.
  assert.deepEqual(selectLocaleContext(null, "\t sv \t;\tq = 1 \t"), { locale: "sv", fallbackUsed: false });
  assert.deepEqual(selectLocaleContext(null, "sv\n,en;q=0.1"), { locale: "en", fallbackUsed: false });
  assert.deepEqual(selectLocaleContext(null, "sv\n;q=0,*"), { locale: "en", fallbackUsed: false });
});

test("a preference with a control character is ignored as in negotiateLocale", () => {
  for (const preference of ["sv\n", "\tsv", "en\n", "en\u0000", "\u0085en", "sv\u007f"]) {
    const label = JSON.stringify(preference);
    assert.deepEqual(selectLocaleContext(preference, null), { locale: "en", fallbackUsed: true }, label);
    assert.deepEqual(selectLocaleContext(preference, "sv"), { locale: "sv", fallbackUsed: false }, label);
    assert.deepEqual(selectLocaleContext(preference, "en"), { locale: "en", fallbackUsed: false }, label);
  }
  // A no-break space is no control character: the preference is trimmed and used.
  assert.equal(negotiateLocale("sv\u00a0", null), "sv");
  assert.deepEqual(selectLocaleContext("sv\u00a0", null), { locale: "sv", fallbackUsed: false });
  assert.deepEqual(selectLocaleContext("en\u00a0", null), { locale: "en", fallbackUsed: false });
});

test("random headers with odd white space match the probe oracle", () => {
  let state = 0x16092;
  const pick = <T>(choices: readonly T[]): T => {
    state = (Math.imul(state, 1103515245) + 12345) >>> 0;
    return choices[(state >>> 16) % choices.length]!;
  };
  const spaces = ["", "", "", "", " ", "\t", " \t", "\n", "\u00a0"];
  const tags = ["en", "sv", "EN-gb", "sv-SE", "eng", "swe", "*", "fr", "en-", "sv--x", "enm", "svx"];
  const weights = ["", "", ";q=0", ";q=0.000", ";q=0.5", ";q=1", ";q=1.1", "; q = 0.25", ";q=", ";Q=0.9"];
  const seen = { fallback: 0, english: 0, swedish: 0 };
  for (let round = 0; round < 6000; round += 1) {
    const header = Array.from({ length: 1 + round % 5 }, () => pick(spaces) + pick(tags) + pick(spaces) + pick(weights) + pick(spaces)).join(",");
    const label = JSON.stringify(header);
    const context = selectLocaleContext(null, header);
    assert.equal(context.locale, negotiateLocale(null, header), label);
    assert.equal(context.fallbackUsed, probeFallback(header), label);
    seen[context.fallbackUsed ? "fallback" : context.locale === "en" ? "english" : "swedish"] += 1;
  }
  assert.ok(Math.min(seen.fallback, seen.english, seen.swedish) > 500, JSON.stringify(seen));
});

test("sixteen refused tags end the search, and a Swedish result is no fallback", () => {
  const refused = (count: number): string => "en-,sv-,".repeat(count / 2);
  assert.deepEqual(selectLocaleContext(null, refused(14) + "en"), { locale: "en", fallbackUsed: false });
  assert.deepEqual(selectLocaleContext(null, refused(16) + "en"), { locale: "en", fallbackUsed: true });
  // A better weight is read first, wherever it stands, and the wildcard still counts.
  assert.deepEqual(selectLocaleContext(null, refused(16).replaceAll(",", ";q=0.5,") + "en;q=0.6"), { locale: "en", fallbackUsed: false });
  assert.deepEqual(selectLocaleContext(null, refused(16) + "*;q=0.1"), { locale: "en", fallbackUsed: false });
  // Whether or not negotiateLocale reads past the limit, both fields agree.
  const context = selectLocaleContext(null, refused(16) + "sv");
  assert.equal(context.locale, negotiateLocale(null, refused(16) + "sv"));
  assert.equal(context.fallbackUsed, context.locale === "en");
});

test("the fallback check adds a bounded number of locale lookups", t => {
  const header = "en-,".repeat(1000);
  const spy = t.mock.method(Intl, "Locale");
  negotiateLocale(null, header);
  const negotiated = spy.mock.callCount();
  assert.ok(negotiated > 0);
  selectLocaleContext(null, header);
  assert.equal(spy.mock.callCount() - 2 * negotiated, 16);
});
