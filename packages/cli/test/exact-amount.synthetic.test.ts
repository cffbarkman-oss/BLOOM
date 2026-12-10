import assert from "node:assert/strict";
import { test } from "node:test";
import { assertPlainIntegerTokens, parseExactAmount } from "../src/exact-amount.js";

test("exact CLI amounts scale declared decimal strings without a number conversion", () => {
  assert.equal(parseExactAmount("0.000000001", 9), 1n);
  assert.equal(parseExactAmount("12.345", 6), 12_345_000n);
  assert.equal(parseExactAmount("9007199254740993", 0), 9007199254740993n);
  assert.equal(parseExactAmount("0", 0), 0n);
});

test("exact CLI amounts accept only safe numeric base units", () => {
  assert.equal(parseExactAmount(Number.MAX_SAFE_INTEGER, 0), 9007199254740991n);
  for (const value of [9007199254740992, -1, -0, 1.5, NaN, Infinity]) {
    assert.throws(() => parseExactAmount(value, 0, "amount"), /amount.*non-negative safe integer/);
  }
  assert.throws(() => parseExactAmount(0.1, 9, "amount"), /amount.*decimal string/);
});

test("exact CLI amounts reject missing, nondecimal, signed and excessive-precision inputs", () => {
  for (const value of [undefined, null, false, {}, [], "", " ", "1\n", "-1", "+1", "1e3", "0x10", "1."]) {
    assert.throws(() => parseExactAmount(value, 0, "amount"), /amount.*non-negative decimal string/);
  }
  assert.throws(() => parseExactAmount("0.001", 2, "amount"), /amount.*2 decimal places/);
  assert.throws(() => parseExactAmount("1.2", 0, "amount"), /amount.*0 decimal places/);
  for (const decimals of [-1, 1.5, 256, Infinity]) {
    assert.throws(() => parseExactAmount("1", decimals, "amount"), /amount.*decimals/);
  }
});

test("JSON integer token validation leaves quoted strings and other fields intact", () => {
  const text = JSON.stringify({ synthetic: true, note: 'amount 1.1e2 and "quote"', nested: { amount: 0.1 }, amount: 42, quoted: "0.1" });
  const parsed = JSON.parse(text);
  assert.doesNotThrow(() => assertPlainIntegerTokens(text, parsed, ["amount", "quoted"]));
  assert.equal(parsed.note, 'amount 1.1e2 and "quote"');
  assert.equal(parsed.nested.amount, 0.1);
  for (const value of ["1.00000000000000001", "1e2", "-0", "1e-999"]) {
    const json = '{"synthetic":true,"amount":' + value + '}';
    assert.throws(() => assertPlainIntegerTokens(json, JSON.parse(json), ["amount"]), /amount.*integer JSON token/);
  }
});
