import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import { assertPlainIntegerTokens, parseExactAmount } from "../src/exact-amount.js";

// Bounds pins for the exact CLI amount boundary.
// Each case records what src/exact-amount.ts does today.

// Messages are pinned whole, so none can start echoing its input.
const decimalsError = (field = "amount") => ({
  name: "RangeError", message: field + ": decimals must be an integer from 0 to 255",
});
const shapeError = (field = "amount") => ({
  name: "TypeError", message: field + " must be a non-negative decimal string or safe integer base units",
});
const unsafeError = (field = "amount") => ({
  name: "RangeError", message: field + " must be a non-negative safe integer or an exact decimal string",
});
const scaledNumberError = (field = "amount") => ({
  name: "TypeError", message: field + " must be a decimal string when decimals are nonzero",
});
const precisionError = (decimals: number, field = "amount") => ({
  name: "RangeError", message: field + " must have no more than " + decimals + " decimal places",
});
const tokenError = (field: string) => ({
  name: "RangeError",
  message: field + " must be a non-negative integer JSON token in decimal notation"
    + " or an exact decimal string where supported",
});

/** Parse a document first, as every CLI caller does, then police its tokens. */
function checkTokens(json: string, fields: readonly string[] = ["amount"]): Record<string, unknown> {
  const record = JSON.parse(json) as Record<string, unknown>;
  assertPlainIntegerTokens(json, record, fields);
  return record;
}

/** Independent renderer: base units to a full-precision decimal string. */
function render(units: bigint, decimals: number): string {
  if (decimals === 0) return units.toString();
  const digits = units.toString().padStart(decimals + 1, "0");
  return digits.slice(0, -decimals) + "." + digits.slice(-decimals);
}

test("zero decimals takes whole base units only", () => {
  assert.equal(parseExactAmount("0", 0), 0n);
  assert.equal(parseExactAmount("1", 0), 1n);
  assert.equal(parseExactAmount("18446744073709551615", 0), 18446744073709551615n);
  assert.equal(parseExactAmount(0, 0), 0n);
  assert.equal(parseExactAmount(1, 0), 1n);
  // Even a zero fraction counts as a decimal place.
  for (const text of ["1.0", "0.0"]) assert.throws(() => parseExactAmount(text, 0), precisionError(0));
});

test("255 decimals scales exactly to the last unit", () => {
  assert.equal(parseExactAmount("1", 255), 10n ** 255n);
  assert.equal(parseExactAmount("0." + "0".repeat(254) + "1", 255), 1n);
  assert.equal(parseExactAmount("1." + "0".repeat(254) + "1", 255), 10n ** 255n + 1n);
  assert.equal(parseExactAmount("0." + "9".repeat(255), 255), 10n ** 255n - 1n);
  assert.throws(() => parseExactAmount("0." + "0".repeat(255) + "1", 255), precisionError(255));
  assert.throws(() => parseExactAmount(1, 255), scaledNumberError());
});

test("decimals outside 0 to 255 are refused first", () => {
  const invalid: unknown[] = [-1, 256, 1.5, 254.5, NaN, Infinity, -Infinity, 2 ** 32, "6", 6n, null, undefined];
  for (const decimals of invalid) {
    // A good input and a bad one get the same answer.
    for (const text of ["1", 1, null]) {
      assert.throws(() => parseExactAmount(text, decimals as number), decimalsError());
    }
  }
});

test("negative zero decimals behaves as zero decimals", () => {
  // characterization, not qualification: -0 passes the 0 to 255 guard.
  assert.equal(parseExactAmount("5", -0), 5n);
  assert.equal(parseExactAmount(5, -0), 5n);
  assert.throws(() => parseExactAmount("5.0", -0), precisionError(0));
});

test("numbers are refused whenever decimals are nonzero", () => {
  // The decimals rule answers before the value is judged.
  for (const decimals of [1, 6, 9, 255]) {
    for (const value of [0, 1, 5, -0, -1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
      assert.throws(() => parseExactAmount(value, decimals), scaledNumberError());
    }
  }
});

test("negative zero is refused as number and string", () => {
  assert.throws(() => parseExactAmount(-0, 0), unsafeError());
  assert.throws(() => parseExactAmount("-0", 0), shapeError());
  assert.throws(() => parseExactAmount("-0.0", 6), shapeError());
  assert.equal(parseExactAmount(+0, 0), 0n);
});

test("numbers stop at MAX_SAFE_INTEGER while strings stay exact", () => {
  assert.equal(parseExactAmount(Number.MAX_SAFE_INTEGER, 0), 9007199254740991n);
  assert.throws(() => parseExactAmount(Number.MAX_SAFE_INTEGER + 1, 0), unsafeError());
  assert.throws(() => parseExactAmount(Number.MAX_SAFE_INTEGER + 2, 0), unsafeError());
  assert.equal(parseExactAmount("9007199254740992", 0), 9007199254740992n);
  assert.equal(parseExactAmount("9007199254740993", 0), 9007199254740993n);
  assert.equal(parseExactAmount("9007199254.740993", 6), 9007199254740993n);
});

test("leading zeros are accepted and carry no octal meaning", () => {
  // characterization, not qualification: padded spellings are not refused.
  assert.equal(parseExactAmount("007", 0), 7n);
  assert.equal(parseExactAmount("010", 0), 10n);
  assert.equal(parseExactAmount("000", 0), 0n);
  assert.equal(parseExactAmount("00.50", 2), 50n);
});

test("a decimal point needs digits on both sides", () => {
  for (const text of ["1.", ".5", ".", "1..2", "1.2.3", "1.2."]) {
    assert.throws(() => parseExactAmount(text, 9), shapeError());
  }
});

test("padded or separated text is never trimmed into shape", () => {
  const padding = [" ", "\t", "\n", "\r\n", "\v", "\f", "\u00a0", "\u2028", "\u3000", "\ufeff", "\u200b", "\0"];
  for (const pad of padding) {
    for (const text of [pad + "1", "1" + pad, pad + "1" + pad, "1" + pad + "0", pad]) {
      assert.throws(() => parseExactAmount(text, 0), shapeError(), JSON.stringify(text));
    }
  }
  for (const text of ["", "1 000", "1_000", "1,000", "1,5", "+1", "-1", "1e3", "1E3", "0x10", "0b1", "1n", "NaN", "Infinity"]) {
    assert.throws(() => parseExactAmount(text, 9), shapeError(), JSON.stringify(text));
  }
});

test("only ASCII digits and the ASCII point count", () => {
  const lookalikes = [
    "\u0661", // Arabic-Indic one
    "\u06f1", // extended Arabic-Indic one
    "\u0967", // Devanagari one
    "\uff11", // fullwidth one
    "\u00b9", // superscript one
    "\u2160", // Roman numeral one
    "\u{1d7cf}", // mathematical bold one
    "1\u0661", // mixed scripts
    "1\uff0e5", // fullwidth full stop
    "1\u066b5", // Arabic decimal separator
    "1.\u0665", // non-ASCII fraction digit
  ];
  for (const text of lookalikes) {
    assert.throws(() => parseExactAmount(text, 9), shapeError(), JSON.stringify(text));
  }
});

test("excess fraction digits are refused, never rounded or truncated", () => {
  assert.equal(parseExactAmount("1.23", 2), 123n);
  // Trailing zeros count too, although the value would fit.
  for (const text of ["1.230", "1.235", "1.239", "0.001", "0.000"]) {
    assert.throws(() => parseExactAmount(text, 2), precisionError(2));
  }
  assert.throws(() => parseExactAmount("0.0000000001", 9), precisionError(9));
});

test("other input types are refused without any coercion", () => {
  let coercions = 0;
  const trap = {
    toString() { coercions += 1; return "1"; },
    valueOf() { coercions += 1; return 1; },
    trim() { coercions += 1; return this; },
  };
  const inputs: unknown[] = [undefined, null, true, 1n, Symbol("1"), [], ["1"], {}, new Number(1), new String("1"), trap];
  for (const input of inputs) {
    assert.throws(() => parseExactAmount(input, 0), shapeError());
    assert.throws(() => parseExactAmount(input, 9), shapeError());
  }
  assert.equal(coercions, 0);
});

test("every refusal names the caller's field", () => {
  assert.throws(() => parseExactAmount("1", -1, "baseSize"), decimalsError("baseSize"));
  assert.throws(() => parseExactAmount("x", 0, "baseSize"), shapeError("baseSize"));
  assert.throws(() => parseExactAmount(-1, 0, "quoteSize"), unsafeError("quoteSize"));
  assert.throws(() => parseExactAmount(1, 6, "quoteSize"), scaledNumberError("quoteSize"));
  assert.throws(() => parseExactAmount("1.5", 0, "targetLamports"), precisionError(0, "targetLamports"));
});

test("a 100k-digit string parses with no length cap", () => {
  // characterization, not qualification: no input-length cap exists.
  // Adding a cap changes behaviour and needs its own item.
  assert.equal(parseExactAmount("9".repeat(100_000), 0), 10n ** 100_000n - 1n);
  assert.equal(parseExactAmount("0".repeat(100_000) + "7", 0), 7n);
  assert.equal(parseExactAmount("9".repeat(100_000), 255), (10n ** 100_000n - 1n) * 10n ** 255n);
  // Oversized refusals stay short: the whole message is pinned.
  assert.throws(() => parseExactAmount("1." + "1".repeat(100_000), 255), precisionError(255));
  assert.throws(() => parseExactAmount("1".repeat(100_000) + "x", 0), shapeError());
});

test("decimal strings round-trip to the same base units", () => {
  fc.assert(fc.property(
    fc.bigInt({ min: 0n, max: 2n ** 256n }), fc.integer({ min: 0, max: 255 }),
    (units, decimals) => {
      const full = render(units, decimals);
      assert.equal(parseExactAmount(full, decimals), units);
      // Dropping redundant fraction zeros keeps the value.
      const short = decimals === 0 ? full : full.replace(/\.?0+$/, "");
      assert.equal(parseExactAmount(short, decimals), units);
      // One digit past full precision is always too many.
      const extra = decimals === 0 ? full + ".0" : full + "0";
      assert.throws(() => parseExactAmount(extra, decimals), precisionError(decimals));
    },
  ), { seed: 20261222, numRuns: 500, examples: [[0n, 0], [1n, 255], [10n ** 255n, 255]] });
});

test("JSON integer tokens come through exactly or are refused", () => {
  const edge = BigInt(Number.MAX_SAFE_INTEGER);
  const tokens = fc.oneof(
    fc.bigInt({ min: 0n, max: 2n ** 80n }),
    fc.bigInt({ min: edge - 4n, max: edge + 4n }),
  );
  fc.assert(fc.property(tokens, (token) => {
    // The spelling is plain, so only the range can refuse it.
    const { amount } = checkTokens('{"amount":' + token + "}");
    if (token <= edge) assert.equal(parseExactAmount(amount, 0), token);
    else assert.throws(() => parseExactAmount(amount, 0), unsafeError());
  }), { seed: 20261223, numRuns: 500, examples: [[0n], [edge], [edge + 1n], [edge + 2n], [2n ** 64n - 1n]] });
});

test("an overflowing 100k-digit token is refused downstream", () => {
  // characterization, not qualification: the token check ignores size.
  const { amount } = checkTokens('{"amount":' + "9".repeat(100_000) + "}");
  assert.equal(amount, Infinity);
  assert.throws(() => parseExactAmount(amount, 0), unsafeError());
});

test("spellings that JSON.parse would launder are refused", () => {
  const spellings = [
    "1.0", "2.50", "0.5", "1.00000000000000001", "0.99999999999999999", "9007199254740991.4",
    "1e2", "1E2", "1e+2", "100e-2", "0e0", "1e-999", "1e999", "-0", "-0.0", "-1",
  ];
  for (const spelling of spellings) {
    assert.throws(() => checkTokens('{"amount": ' + spelling + " }"), tokenError("amount"), spelling);
  }
});

test("the token that JSON.parse keeps is the one judged", () => {
  assert.equal(checkTokens('{"amount":1.5,"amount":2}').amount, 2);
  assert.throws(() => checkTokens('{"amount":2,"amount":1.5}'), tokenError("amount"));
  // An escaped key is still the same key.
  assert.throws(() => checkTokens('{"\\u0061mount":1.0}'), tokenError("amount"));
});

test("lookalike text in strings and nested objects is ignored", () => {
  const json = String.raw`{"note":"\"amount\":1.5 \\","nested":{"amount":1e9},"list":[-1.5],"amount":7}`;
  const record = checkTokens(json);
  assert.equal(record.amount, 7);
  assert.equal(record.note, '"amount":1.5 \\');
  assert.deepEqual(record.nested, { amount: 1e9 });
});

test("only listed fields holding numbers are policed", () => {
  const json = '{"quoted":"007","flag":true,"empty":null,"price":0.25,"amount":3}';
  const record = checkTokens(json, ["amount", "quoted", "flag", "empty", "missing"]);
  // Quoted text is left to the amount parser.
  assert.equal(parseExactAmount(record.quoted, 0), 7n);
  assert.doesNotThrow(() => checkTokens('{"amount":1.5}', []));
  // characterization, not qualification: without numbers, the text stays unread.
  assert.doesNotThrow(() => assertPlainIntegerTokens("not JSON", { amount: "1" }, ["amount"]));
});

test("the first bad field in list order is named", () => {
  const json = '{"baseSize":1.5,"quoteSize":2.5}';
  assert.throws(() => checkTokens(json, ["baseSize", "quoteSize"]), tokenError("baseSize"));
  assert.throws(() => checkTokens(json, ["quoteSize", "baseSize"]), tokenError("quoteSize"));
  assert.throws(() => checkTokens('{"baseSize":1,"quoteSize":2.5}', ["baseSize", "quoteSize"]), tokenError("quoteSize"));
});

test("a record that disagrees with its text fails closed", () => {
  // The number has no matching top-level token.
  assert.throws(() => assertPlainIntegerTokens('{"row":{"amount":1}}', { amount: 1 }, ["amount"]), tokenError("amount"));
  // Breaking the call-after-parse contract still cannot pass.
  assert.throws(() => assertPlainIntegerTokens('{"amount":007}', { amount: 7 }, ["amount"]), { name: "SyntaxError" });
});
