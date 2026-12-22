// Synthetic, offline checks for withLocale input guards and negotiateLocale boundaries.
// Bad values reach the functions through casts, as untyped JavaScript would.
import assert from "node:assert/strict";
import { test } from "node:test";
import { currentLocale, negotiateLocale, withLocale, type Locale } from "../src/index.js";

const cast = <T>(value: unknown): T => value as T;

/** Pins the exact error class and the whole message. */
function assertRefuses(run: () => unknown, type: typeof RangeError | typeof TypeError, message: string): void {
  assert.throws(run, (error: unknown) => {
    assert.ok(error instanceof Error, "expected an Error, got " + String(error));
    assert.equal(error.constructor, type);
    assert.equal(error.message, message);
    return true;
  });
}

const unsupported = 'unsupported locale: expected "en" or "sv"';
const notCallable = "locale callback must be a function";

const badLocales: unknown[] = ["fr", "", "EN", "Sv", "en-US", "sv-SE", " en", "sv ", "en\u0000", "sv\n", "\ud800",
  "*", "toString", "__proto__", "constructor", undefined, null, 0, 1n, true, Symbol("sv"), ["sv"], {},
  new String("sv"), { toString: () => "sv" }, () => "sv"];

const badCallbacks: unknown[] = [undefined, null, 0, 1n, "", "currentLocale", true, Symbol("callback"), {}, [],
  { call: () => "sv" }, Promise.resolve("sv")];

test("withLocale refuses every unsupported locale before running the callback", () => {
  let calls = 0;
  for (const locale of badLocales) {
    assertRefuses(() => withLocale(cast<Locale>(locale), () => { calls += 1; }), RangeError, unsupported);
    assert.equal(currentLocale(), "en");
  }
  assert.equal(calls, 0);
});

test("withLocale never lets a refused locale replace an outer context", () => {
  withLocale("sv", () => {
    for (const locale of badLocales) {
      assertRefuses(() => withLocale(cast<Locale>(locale), currentLocale), RangeError, unsupported);
      assert.equal(currentLocale(), "sv");
    }
  });
  assert.equal(currentLocale(), "en");
});

test("withLocale refuses a callback that is not a function", () => {
  withLocale("sv", () => {
    for (const callback of badCallbacks) {
      for (const locale of ["en", "sv"] as const) {
        assertRefuses(() => withLocale(locale, cast<() => void>(callback)), TypeError, notCallable);
      }
      assert.equal(currentLocale(), "sv");
    }
  });
  assert.equal(currentLocale(), "en");
});

test("withLocale reports the locale first when both arguments are bad", () => {
  assertRefuses(() => withLocale(cast<Locale>("fr"), cast<() => void>(null)), RangeError, unsupported);
});

test("withLocale still returns results, propagates errors and restores context", async () => {
  const marker = { id: 1 };
  assert.equal(withLocale("sv", () => marker), marker);
  assert.equal(withLocale("sv", currentLocale), "sv");
  assert.equal(withLocale("en", currentLocale), "en");
  const failure = new Error("synthetic callback failure");
  withLocale("sv", () => {
    assert.throws(() => withLocale("en", () => { throw failure; }), (error: unknown) => error === failure);
    assert.equal(currentLocale(), "sv");
  });
  const later = withLocale("sv", async () => {
    await Promise.resolve();
    return currentLocale();
  });
  assert.equal(currentLocale(), "en");
  assert.equal(await later, "sv");
});

/** The value must select nothing, both as a header and as a preference. */
function assertEnglish(header: string): void {
  assert.equal(negotiateLocale(undefined, header), "en", JSON.stringify(header));
  assert.equal(negotiateLocale(header, undefined), "en", JSON.stringify(header));
}

// Every C0, DEL and C1 code unit.
const controls = [...Array(0xa0).keys()]
  .filter(code => code < 0x20 || code >= 0x7f)
  .map(code => String.fromCharCode(code));

/** Puts `unit` before, after and between every part of a weighted range. */
function around(unit: string): string[] {
  const parts = ["sv", ";", "q", "=", "1"];
  return [...Array(parts.length + 1).keys()]
    .map(at => [...parts.slice(0, at), unit, ...parts.slice(at)].join(""));
}

test("negotiateLocale falls back to English on control characters", () => {
  assert.equal(controls.length, 65);
  for (const unit of controls) {
    for (const value of [unit, unit + "sv", "sv" + unit, "s" + unit + "v", "sv-SE" + unit]) {
      assert.equal(negotiateLocale(value, undefined), "en", JSON.stringify(value));
    }
    // Tab is HTTP white space, so a header may carry it between parts.
    if (unit === "\t") continue;
    for (const value of [unit, unit + "sv", "sv" + unit, "s" + unit + "v", ...around(unit)]) {
      assert.equal(negotiateLocale(null, value), "en", JSON.stringify(value));
    }
    // Only the broken entry is dropped, and a refused preference defers to the header.
    assert.equal(negotiateLocale(null, "en" + unit + ",sv;q=0.1"), "sv", JSON.stringify(unit));
    assert.equal(negotiateLocale("en" + unit, "sv"), "sv", JSON.stringify(unit));
  }
});

test("only space and tab may pad a header range", () => {
  for (const unit of [" ", "\t"]) {
    for (const value of around(unit)) {
      assert.equal(negotiateLocale(null, value), "sv", JSON.stringify(value));
    }
    assertEnglish("s" + unit + "v");
    assertEnglish("sv" + unit + "sv");
  }
  for (const unit of ["\u00a0", "\u2028", "\u2029", "\u3000", "\ufeff"]) {
    for (const value of around(unit)) assert.equal(negotiateLocale(null, value), "en", JSON.stringify(value));
  }
  assert.equal(negotiateLocale("  sv  ", "en"), "sv");
});

test("negotiateLocale falls back to English on lone UTF-16 surrogates", () => {
  for (const unit of ["\ud800", "\udbff", "\udc00", "\udfff", "\udc00\ud800"]) {
    for (const value of [unit, unit + "sv", "sv" + unit, "sv-" + unit, "sv-SE-x-" + unit]) assertEnglish(value);
    assert.equal(negotiateLocale(null, "sv;q=1" + unit), "en");
    // Only the broken entry is dropped.
    assert.equal(negotiateLocale(null, unit + ",sv;q=0.1"), "sv");
    assert.equal(negotiateLocale(unit, "sv"), "sv");
  }
});

test("a header over 4096 code units is ignored as a whole", () => {
  const pad = (length: number): string => "sv," + "x".repeat(length - 3);
  assert.equal(pad(4096).length, 4096);
  assert.equal(negotiateLocale(null, pad(4095)), "sv");
  assert.equal(negotiateLocale(null, pad(4096)), "sv");
  assert.equal(negotiateLocale(null, pad(4097)), "en");
  assert.equal(negotiateLocale(null, pad(1_000_000)), "en");
  // The cap counts UTF-16 code units, so an astral character counts twice.
  assert.equal(negotiateLocale(null, "sv," + "x".repeat(4091) + "\u{1f600}"), "sv");
  assert.equal(negotiateLocale(null, "sv," + "x".repeat(4092) + "\u{1f600}"), "en");
  // A supported preference does not depend on the header.
  assert.equal(negotiateLocale("sv", pad(4097)), "sv");
});

test("q=0 in every accepted spelling excludes a language", () => {
  for (const zero of ["0", "0.", "0.0", "0.00", "0.000"]) {
    for (const range of ["sv;q=" + zero, "SV-se ; Q = " + zero]) {
      assert.equal(negotiateLocale(null, range), "en", range);
      assert.equal(negotiateLocale(null, range + ", *;q=1"), "en", range);
      assert.equal(negotiateLocale(null, "*, " + range), "en", range);
    }
    assert.equal(negotiateLocale(null, "en;q=" + zero + ", *;q=0.001"), "sv", zero);
    assert.equal(negotiateLocale(null, "*;q=" + zero + ", sv;q=0.001"), "sv", zero);
    assert.equal(negotiateLocale(null, "en;q=" + zero + ", sv;q=" + zero), "en", zero);
    // An explicit preference is not a header range, so q=0 does not veto it.
    assert.equal(negotiateLocale("sv", "sv;q=" + zero), "sv", zero);
  }
});

const malformed = ["", " ", ";", ";q=1", "sv;", "sv;q", "sv;q=", "sv;=1", "sv;q=.5", "sv;q=2", "sv;q=-0",
  "sv;q=+1", "sv;q=1.001", "sv;q=0.0001", "sv;q=1e0", "sv;q=0x1", "sv;q=NaN", "sv;q=Infinity", "sv;q=0,5",
  "sv;q=1;q=1", "sv;q=1;", "sv;level=1", "sv_SE", "sv SE", "sv-", "-sv", "sv--SE", "**", "*-SE", "sv/SE",
  "\"sv\"", "s\u0076\u0301", "\uff53\uff56", "1", "i-klingon", "x-sv", "sv-" + "x".repeat(200)];

test("malformed Accept-Language entries fall back to English without throwing", () => {
  // "sv;q=0,5" splits at the comma, which leaves an excluded range and a stray digit.
  for (const entry of malformed) assert.equal(negotiateLocale(null, entry), "en", JSON.stringify(entry));
});

test("malformed entries never change what the valid entries select", () => {
  const junk = [...malformed.filter(entry => !entry.includes(",")), "\u0000sv", "sv\ud800", "fr;q=1", "de-DE"];
  const headers = ["sv", "en", "en;q=0.4,sv;q=0.9", "sv;q=0.5,en;q=0.5", "en;q=0,*", "sv;q=0,en;q=0", "*;q=0.2,sv;q=0.1"];
  const seen = new Set<Locale>();
  for (const header of headers) {
    const expected = negotiateLocale(null, header);
    seen.add(expected);
    for (const entry of junk) {
      const parts = header.split(",");
      for (let at = 0; at <= parts.length; at += 1) {
        const noisy = [...parts.slice(0, at), entry, ...parts.slice(at)].join(",");
        assert.equal(negotiateLocale(null, noisy), expected, JSON.stringify(noisy));
      }
    }
  }
  assert.deepEqual([...seen].sort(), ["en", "sv"]);
});

test("negotiateLocale treats non-string inputs as absent", () => {
  for (const value of [0, 1n, true, Symbol("sv"), ["sv"], {}, new String("sv"), { toString: () => "sv" }]) {
    assert.equal(negotiateLocale(cast<string>(value), undefined), "en");
    assert.equal(negotiateLocale(undefined, cast<string>(value)), "en");
    assert.equal(negotiateLocale(cast<string>(value), "sv"), "sv");
  }
});
