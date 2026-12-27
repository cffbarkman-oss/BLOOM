// Synthetic, offline checks for the CLI format helpers' input hardening.
import assert from "node:assert/strict";
import { test } from "node:test";
import { NATIVE_SOL_MINT, quoteDenomination } from "@bark/solana";
import { formatAmount, formatPercent, formatSol, formatTokens, formatUsd, shortKey } from "../src/format.js";

type ErrorClass = typeof RangeError | typeof TypeError;

/** Pins the exact error class (RangeError and TypeError are siblings) and the message. */
function assertRefuses(run: () => unknown, type: ErrorClass, message: RegExp): void {
  assert.throws(run, (error: unknown) => {
    assert.ok(error instanceof type, "expected " + type.name + ", got " + String(error));
    assert.match(error.message, message);
    return true;
  });
}

/** Lets a test pass a value that the compile-time signature forbids. */
function cast<T>(value: unknown): T {
  return value as T;
}

const MINT = "SyntheticMintA";
/** Non-integers, non-finite values and an unsafe integer each throw RangeError. */
const NOT_SAFE_INTEGERS = [1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 2 ** 53];

test("formatSol refuses negative digits instead of dropping one", () => {
  // origin/main returned "1.23456789": slice(0, -1) cut the last digit.
  assertRefuses(() => formatSol(1_234_567_890n, -1), RangeError, /^digits must be an integer from 0 to 9$/);
  assertRefuses(() => formatSol(1_234_567_890n, 10), RangeError, /^digits must be an integer from 0 to 9$/);
  for (const digits of NOT_SAFE_INTEGERS) {
    assertRefuses(() => formatSol(1n, digits), RangeError, /^digits must be an integer from 0 to 9$/);
  }
  assertRefuses(() => formatSol(1n, cast<number>("2")), TypeError, /^digits must be a number$/);
  assertRefuses(() => formatSol(1n, cast<number>(2n)), TypeError, /^digits must be a number$/);
});

test("formatSol refuses amounts that are not bigint", () => {
  for (const lamports of [1_000_000_000, "1000000000", null, undefined, 1.5]) {
    assertRefuses(() => formatSol(cast<bigint>(lamports)), TypeError, /^lamports must be a bigint$/);
  }
});

test("formatSol truncates at both ends of the digits range", () => {
  assert.equal(formatSol(1_234_567_890n, 0), "1");
  assert.equal(formatSol(1_234_567_890n, 1), "1.2");
  assert.equal(formatSol(1_234_567_890n, 9), "1.234567890");
  assert.equal(formatSol(1_999_999_999n, 2), "1.99");
  assert.equal(formatSol(-1_234_567_890n, 3), "-1.234");
  assert.equal(formatSol(-1n, 9), "-0.000000001");
  assert.equal(formatSol(1_234_567_890n), "1.234567");
});

test("formatTokens refuses decimals outside 0 to 36", () => {
  for (const decimals of [-1, 37, 255]) {
    assertRefuses(() => formatTokens(1n, decimals, 0), RangeError, /^decimals must be an integer from 0 to 36$/);
  }
  for (const decimals of NOT_SAFE_INTEGERS) {
    assertRefuses(() => formatTokens(1n, decimals, 0), RangeError, /^decimals must be an integer from 0 to 36$/);
  }
  assertRefuses(() => formatTokens(1n, cast<number>("6"), 0), TypeError, /^decimals must be a number$/);
});

test("formatTokens refuses digits beyond the mint precision", () => {
  assertRefuses(() => formatTokens(1n, 6, 7), RangeError, /^digits must be an integer from 0 to 6$/);
  assertRefuses(() => formatTokens(1n, 6, -1), RangeError, /^digits must be an integer from 0 to 6$/);
  assertRefuses(() => formatTokens(1n, 0, 4), RangeError, /^digits must be an integer from 0 to 0$/);
  for (const digits of NOT_SAFE_INTEGERS) {
    assertRefuses(() => formatTokens(1n, 6, digits), RangeError, /^digits must be an integer from 0 to 6$/);
  }
  assertRefuses(() => formatTokens(1n, 6, cast<number>("2")), TypeError, /^digits must be a number$/);
});

test("formatTokens refuses amounts that are not bigint", () => {
  for (const baseUnits of [1_000_000, "1000000", null]) {
    assertRefuses(() => formatTokens(cast<bigint>(baseUnits), 6, 2), TypeError, /^baseUnits must be a bigint$/);
  }
});

test("formatTokens default digits never exceed the mint precision", () => {
  // origin/main printed "42.0" here: a zero-decimal mint got a fake fraction.
  assert.equal(formatTokens(42n, 0), "42");
  assert.equal(formatTokens(12_345n, 2), "123.45");
  assert.equal(formatTokens(-12_345n, 2), "-123.45");
  assert.equal(formatTokens(30_428_421_475_159n), "30,428,421.4751");
});

test("formatTokens renders the edges of the decimals range", () => {
  assert.equal(formatTokens(10n ** 36n + 5n, 36, 36), "1.000000000000000000000000000000000005");
  assert.equal(formatTokens(10n ** 36n + 5n, 36, 0), "1");
  assert.equal(formatTokens(-1_500n, 3, 1), "-1.5");
  assert.equal(formatTokens(-1n, 6, 6), "-0.000001");
  assert.equal(formatTokens(1_234_567_000_000n, 6, 0), "1,234,567");
  assert.equal(formatTokens(123_456_789n, 6, 6), "123.456789");
});

test("formatPercent refuses digits outside 0 to 20", () => {
  // origin/main called toFixed(2.5) as toFixed(2) and NaN as 0 digits.
  for (const digits of [-1, 21, 101]) {
    assertRefuses(() => formatPercent(0.108, digits), RangeError, /^digits must be an integer from 0 to 20$/);
  }
  for (const digits of NOT_SAFE_INTEGERS) {
    assertRefuses(() => formatPercent(0.108, digits), RangeError, /^digits must be an integer from 0 to 20$/);
  }
  assertRefuses(() => formatPercent(0.108, cast<number>("2")), TypeError, /^digits must be a number$/);
  // A bad parameter is a caller bug even when the data is missing.
  assertRefuses(() => formatPercent(Number.NaN, -1), RangeError, /^digits must be an integer from 0 to 20$/);
});

test("formatPercent keeps valid digits and non-finite input", () => {
  assert.equal(formatPercent(0.123456, 0), "12%");
  assert.equal(formatPercent(0.5, 20), "50.00000000000000000000%");
  assert.equal(formatPercent(-0.25, 1), "-25.0%");
  assert.equal(formatPercent(Number.POSITIVE_INFINITY), "n/a");
  assert.equal(formatPercent(Number.NaN, 0), "n/a");
});

test("shortKey refuses a size below one", () => {
  // origin/main returned "...abcdefghijkl" for size 0 and overlapping halves for -1.
  for (const size of [0, -1]) {
    assertRefuses(() => shortKey("abcdefghijkl", size), RangeError, /^size must be an integer from 1 to 9007199254740991$/);
  }
  for (const size of NOT_SAFE_INTEGERS) {
    assertRefuses(() => shortKey("abcdefghijkl", size), RangeError, /^size must be an integer from 1 to 9007199254740991$/);
  }
  assertRefuses(() => shortKey("abcdefghijkl", cast<number>("4")), TypeError, /^size must be a number$/);
});

test("shortKey refuses a value that is not a string", () => {
  for (const value of [null, undefined, 12_345_678_901_234, ["abcdefghijkl"]]) {
    assertRefuses(() => shortKey(cast<string>(value)), TypeError, /^value must be a string$/);
  }
});

test("shortKey keeps short values and trims at the boundary", () => {
  assert.equal(shortKey("abcdef", 1), "a...f");
  assert.equal(shortKey("abcde", 1), "abcde");
  assert.equal(shortKey("abcdefghijk", 4), "abcdefghijk");
  assert.equal(shortKey("abcdefghijkl", 4), "abcd...ijkl");
  assert.equal(shortKey("abcdefghijkl"), "abcd...ijkl");
  assert.equal(shortKey(""), "");
  assert.equal(shortKey("abcdefghijkl", Number.MAX_SAFE_INTEGER), "abcdefghijkl");
});

test("formatUsd puts the minus before the dollar sign", () => {
  // origin/main returned "$-1500000.00", "$-2500.00" and "$-42.50".
  assert.equal(formatUsd(-1_500_000), "-$1.50M");
  assert.equal(formatUsd(-2_500), "-$2.50K");
  assert.equal(formatUsd(-42.5), "-$42.50");
  assert.equal(formatUsd(-243_652_745.93), "-$243.65M");
});

test("formatUsd picks the suffix from the magnitude at each boundary", () => {
  assert.equal(formatUsd(-1_000_000), "-$1.00M");
  assert.equal(formatUsd(-999_000), "-$999.00K");
  assert.equal(formatUsd(-1_000), "-$1.00K");
  assert.equal(formatUsd(-999.99), "-$999.99");
  assert.equal(formatUsd(1_000_000), "$1.00M");
  assert.equal(formatUsd(1_000), "$1.00K");
  assert.equal(formatUsd(999.99), "$999.99");
  assert.equal(formatUsd(0), "$0.00");
});

test("formatUsd mirrors every positive value", () => {
  for (const value of [0.01, 0.5, 42.5, 999.99, 1_000, 1_250, 999_000, 1_000_000, 243_652_745.93, 1e15]) {
    assert.equal(formatUsd(-value), "-" + formatUsd(value), String(value));
  }
});

test("formatUsd keeps the sign of a tiny loss but not of negative zero", () => {
  assert.equal(formatUsd(-0.004), "-$0.00");
  assert.equal(formatUsd(-Number.MIN_VALUE), "-$0.00");
  assert.equal(formatUsd(-0), "$0.00");
  assert.equal(formatUsd(0.004), "$0.00");
});

test("formatUsd still prints n/a for missing or non-finite values", () => {
  for (const value of [null, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    assert.equal(formatUsd(value), "n/a");
  }
  for (const value of ["-1500000", -1_500_000n, undefined]) {
    assert.equal(formatUsd(cast<number>(value)), "n/a");
  }
});

test("formatAmount prints exact base units beyond 36 decimals", () => {
  assert.equal(formatAmount(1_234n, quoteDenomination(MINT, 37)),
    "1234 base units of " + MINT + " (precision 37 decimals, beyond display range)");
  assert.equal(formatAmount(-5n, quoteDenomination(MINT, 255)),
    "-5 base units of " + MINT + " (precision 255 decimals, beyond display range)");
  // The mint text still passes the terminal filter on this path.
  assert.equal(formatAmount(1n, { mint: "Mint\u001b[2J", decimals: 40 }),
    "1 base units of Mint\ufffd[2J (precision 40 decimals, beyond display range)");
  assert.equal(formatAmount(10n ** 36n + 5n, quoteDenomination(MINT, 36), 36),
    "1.000000000000000000000000000000000005 of " + MINT);
});

test("formatAmount passes invalid digits through to a refusal", () => {
  assertRefuses(() => formatAmount(1n, quoteDenomination(NATIVE_SOL_MINT), -1), RangeError, /^digits must be an integer from 0 to 9$/);
  assertRefuses(() => formatAmount(1n, quoteDenomination(NATIVE_SOL_MINT), 10), RangeError, /^digits must be an integer from 0 to 9$/);
  assertRefuses(() => formatAmount(1n, quoteDenomination(MINT, 6), -1), RangeError, /^digits must be an integer from 0 to 6$/);
  assertRefuses(() => formatAmount(1n, quoteDenomination(MINT, 6), 2.5), RangeError, /^digits must be an integer from 0 to 6$/);
  // Digits above the mint precision are clamped, as before.
  assert.equal(formatAmount(1_234_567n, quoteDenomination(MINT, 6), 9), "1.234567 of " + MINT);
  assert.equal(formatAmount(1_234_567_890n, quoteDenomination(NATIVE_SOL_MINT), 9), "1.234567890 SOL");
});
