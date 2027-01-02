// Synthetic, offline checks for the trade state labels.
import assert from "node:assert/strict";
import { test } from "node:test";
import { withLocale, type Locale } from "../src/index.js";
import { DISCLOSURE_CATALOGUES } from "../src/gate-trade-disclosures.js";
import { tradeStateLabel, type TradeStateKey } from "../src/trade-state-labels.js";

const LOCALES = ["en", "sv"] as const;
const WORDING: Readonly<Record<TradeStateKey, Readonly<Record<Locale, string>>>> = {
  buy: { en: "Buy", sv: "Köp" },
  sell: { en: "Sell", sv: "Sälj" },
  partial: { en: "Partial", sv: "Delvis" },
  unknown: { en: "Unknown", sv: "Okänt" },
  unavailable: { en: "Unavailable", sv: "Inte tillgängligt" },
};
const STATES = Object.keys(WORDING) as TradeStateKey[];

/** Words that say a trade is over, in either language. */
const FINISHED = /fill|full|complet|done|confirm|final|success|settled|executed|fylld|slutför|klar|bekräft|genomför|utför|avslut/i;

const label = (state: unknown, locale?: unknown): string => tradeStateLabel(state as TradeStateKey, locale as Locale);

test("trade state labels: every state has its own wording in English and Swedish", () => {
  for (const locale of LOCALES) {
    for (const state of STATES) assert.equal(tradeStateLabel(state, locale), WORDING[state][locale], state + " " + locale);
    assert.equal(new Set(STATES.map(state => tradeStateLabel(state, locale))).size, 5, "two states share a label in " + locale);
  }
});

test("trade state labels: unknown stays unknown in both languages", () => {
  assert.equal(tradeStateLabel("unknown", "en"), "Unknown");
  assert.equal(tradeStateLabel("unknown", "sv"), "Okänt");
  for (const locale of LOCALES) {
    for (const state of ["unknown", "unavailable"] as const) assert.doesNotMatch(tradeStateLabel(state, locale), FINISHED);
    // The confirmation sheet names the same two gaps, and one screen must not use two words for one state.
    const { messages } = DISCLOSURE_CATALOGUES[locale];
    assert.equal(tradeStateLabel("unknown", locale), messages["disclosure.gap.unknown"]);
    assert.equal(tradeStateLabel("unavailable", locale), messages["disclosure.gap.unavailable"]);
  }
});

test("trade state labels: partial is not labelled filled", () => {
  assert.equal(tradeStateLabel("partial", "en"), "Partial");
  assert.equal(tradeStateLabel("partial", "sv"), "Delvis");
  for (const locale of LOCALES) assert.doesNotMatch(tradeStateLabel("partial", locale), FINISHED);
  // Proof that the pattern catches the wrong wordings.
  for (const wrong of ["Filled", "Partially filled", "Full", "Completed", "Fylld", "Delvis fylld", "Slutförd"]) assert.match(wrong, FINISHED);
});

test("trade state labels: an unknown key is refused and never repeated", () => {
  const keys = [
    "filled", "full", "complete", "completed", "confirmed", "finalized", "live", "stale", "failed", "", "Unknown", "UNKNOWN", "BUY",
    " buy", "buy ", "buy\n", "bu\u200by", "\uff42uy", "buy,sell", "toString", "constructor", "hasOwnProperty", "__proto__", "en", "0",
  ];
  for (const locale of [...LOCALES, undefined]) {
    for (const key of keys) {
      assert.throws(() => label(key, locale), { name: "RangeError", message: "unknown trade state key" }, JSON.stringify(key));
    }
  }
});

test("trade state labels: a non-string key is refused and never converted", () => {
  let reads = 0;
  const disguised = { toString: () => { reads += 1; return "buy"; }, [Symbol.toPrimitive]: () => { reads += 1; return "buy"; } };
  for (const key of [undefined, null, 0, 1n, true, Symbol("buy"), ["buy"], new String("buy"), { state: "buy" }, () => "buy", disguised]) {
    for (const locale of LOCALES) assert.throws(() => label(key, locale), { name: "TypeError", message: "trade state must be a string" });
  }
  assert.equal(reads, 0);
});

test("trade state labels: a polluted Object.prototype adds no state", () => {
  const key = "syntheticFilled";
  Object.defineProperty(Object.prototype, key, { value: { en: "Filled", sv: "Fylld" }, configurable: true });
  try {
    assert.equal(({} as Record<string, { en: string }>)[key]?.en, "Filled");
    assert.throws(() => label(key, "en"), { name: "RangeError" });
  } finally {
    Reflect.deleteProperty(Object.prototype, key);
  }
});

test("trade state labels: the request locale is the default and an explicit one wins", () => {
  assert.equal(tradeStateLabel("unknown"), "Unknown");
  withLocale("sv", () => {
    assert.equal(tradeStateLabel("unknown"), "Okänt");
    assert.equal(tradeStateLabel("partial"), "Delvis");
    assert.equal(tradeStateLabel("unknown", "en"), "Unknown");
  });
  assert.equal(tradeStateLabel("unknown"), "Unknown");
});

test("trade state labels: an unsupported locale is refused", () => {
  for (const locale of ["fr", "SV", "sv-SE", "", "toString", "__proto__", null, 0, ["sv"], new String("sv")]) {
    for (const state of STATES) assert.throws(() => label(state, locale), { name: "RangeError", message: /unsupported locale/ });
  }
});
