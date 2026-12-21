/**
 * Input hardening for parseTelegramCommand and isSolanaAddress (synthetic, offline).
 *
 * Every input below is a synthetic string or value built in this file. No network, file, clock or environment
 * is read. The cases cover the ways the parser used to misbehave: a command named after an Object.prototype
 * member matched the arity table through the prototype chain, a polluted prototype could add a command, a
 * non-string caller value ran its own trim(), and an oversized address string reached a quadratic decode.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { isSolanaAddress, parseTelegramCommand } from "../src/telegram-commands.js";

const MINT = "AbCYsiWBRxk4JpU1mveQ231pUjE2YgTrqGxaRE5cpump";
const SYSTEM_PROGRAM = "1".repeat(32);
const NOT_A_STRING = { name: "TypeError", message: "telegram command text must be a string" };
const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

/** Reference base58 decoder for the test only: the decoded byte width, or null for a character outside the alphabet. */
function decodedWidth(value: string): number | null {
  let n = 0n;
  for (const character of value) {
    const digit = ALPHABET.indexOf(character);
    if (digit < 0) return null;
    n = n * 58n + BigInt(digit);
  }
  let width = 0;
  for (let rest = n; rest > 0n; rest >>= 8n) width += 1;
  return width + (value.length - value.replace(/^1+/, "").length);
}

/** Reference base58 encoder: a nonnegative integer, prefixed by one "1" per leading zero byte. */
function encode(value: bigint, leadingZeroBytes = 0): string {
  let digits = "";
  for (let rest = value; rest > 0n; rest /= 58n) digits = ALPHABET[Number(rest % 58n)] + digits;
  return "1".repeat(leadingZeroBytes) + digits;
}

test("Object.prototype member names are unknown commands in every casing and form", () => {
  const names = Object.getOwnPropertyNames(Object.prototype);
  assert.ok(names.includes("constructor") && names.includes("__proto__"), "the leaking names must be exercised");
  for (const name of names) {
    const lower = name.toLowerCase();
    for (const text of ["/" + name, "/" + name.toUpperCase(), "/" + name + "@BarkBot", "/" + name + " 1 " + MINT, "  /" + name + "  "]) {
      assert.deepEqual(parseTelegramCommand(text), { error: "unknown command " + lower }, text);
      assert.deepEqual(parseTelegramCommand(text, "sv"), { error: "okänt kommando " + lower }, text);
    }
  }
});

test("constructor and __proto__ never leak engine text into an arity error", () => {
  for (const text of ["/constructor", "/__proto__", "/Constructor@BarkBot", "/__PROTO__ " + MINT]) {
    const result = parseTelegramCommand(text) as { error: string };
    assert.match(result.error, /^unknown command (constructor|__proto__)$/);
    assert.doesNotMatch(result.error, /native code|object Object|takes/);
  }
});

test("a polluted Object.prototype cannot add an accepted command", () => {
  const polluted = { rug: 0, snipe: 2 };
  for (const [key, value] of Object.entries(polluted)) {
    Object.defineProperty(Object.prototype, key, { value, configurable: true, writable: true, enumerable: false });
  }
  try {
    assert.deepEqual(parseTelegramCommand("/rug"), { error: "unknown command rug" });
    assert.deepEqual(parseTelegramCommand("/snipe 1 " + MINT), { error: "unknown command snipe" });
    assert.deepEqual(parseTelegramCommand("/help"), { name: "help", args: [] });
    assert.deepEqual(parseTelegramCommand("/buy 1 " + MINT), { name: "buy", args: ["1", MINT] });
  } finally {
    for (const key of Object.keys(polluted)) delete (Object.prototype as Record<string, unknown>)[key];
  }
  assert.equal(Object.hasOwn(Object.prototype, "rug") || Object.hasOwn(Object.prototype, "snipe"), false);
});

test("every real command still parses with its arity and argument checks", () => {
  for (const name of ["start", "help", "positions", "alerts"]) {
    assert.deepEqual(parseTelegramCommand("/" + name), { name, args: [] });
    assert.deepEqual(parseTelegramCommand("/" + name.toUpperCase() + "@BarkBot"), { name, args: [] });
    assert.deepEqual(parseTelegramCommand("/" + name + " extra"), { error: name + " takes 0 argument(s), got 1" });
  }
  for (const name of ["price", "watch", "unwatch"]) {
    assert.deepEqual(parseTelegramCommand("/" + name + " " + MINT), { name, args: [MINT] });
    assert.deepEqual(parseTelegramCommand("/" + name + "\t" + SYSTEM_PROGRAM), { name, args: [SYSTEM_PROGRAM] });
    assert.deepEqual(parseTelegramCommand("/" + name), { error: name + " takes 1 argument(s), got 0" });
    assert.deepEqual(parseTelegramCommand("/" + name + " " + MINT + "1"), { error: "not a Solana address" });
  }
  for (const name of ["buy", "sell"]) {
    assert.deepEqual(parseTelegramCommand("/" + name + " 0.000000001 " + MINT), { name, args: ["0.000000001", MINT] });
    assert.deepEqual(parseTelegramCommand("/" + name + " 1"), { error: name + " takes 2 argument(s), got 1" });
    assert.deepEqual(parseTelegramCommand("/" + name + " 1 " + "z".repeat(4096)), { error: "not a Solana address" });
  }
  assert.deepEqual(parseTelegramCommand(""), { error: "not a command" });
  assert.deepEqual(parseTelegramCommand(" \n\t "), { error: "not a command" });
  assert.deepEqual(parseTelegramCommand("/"), { error: "unknown command " });
  assert.deepEqual(parseTelegramCommand("/@BarkBot", "sv"), { error: "okänt kommando " });
});

test("text that is not a string throws a TypeError and never calls its trim", () => {
  let trimCalls = 0;
  const hostile = { trim: () => { trimCalls += 1; return "/buy 1 " + MINT; } };
  const values: unknown[] = [
    undefined, null, 0, 1n, true, Symbol("help"), {}, [], ["/help"], new String("/help"), hostile, () => "/help",
  ];
  for (const value of values) {
    assert.throws(() => parseTelegramCommand(value as string), NOT_A_STRING);
    assert.throws(() => parseTelegramCommand(value as string, "sv"), NOT_A_STRING);
  }
  assert.equal(trimCalls, 0);
});

test("isSolanaAddress is false for every non-string value and never throws", () => {
  const values: unknown[] = [
    undefined, null, 0, 32, 1n, true, Symbol(SYSTEM_PROGRAM), {}, { length: 32 },
    Array.from({ length: 32 }, () => "1"), new String(SYSTEM_PROGRAM), new String(MINT), () => MINT,
  ];
  for (const value of values) assert.equal(isSolanaAddress(value), false, String(typeof value));
  assert.equal(isSolanaAddress(SYSTEM_PROGRAM), true);
  assert.equal(isSolanaAddress(MINT), true);
});

test("address lengths are bounded to 32..44 characters at both edges", () => {
  const largest = encode(2n ** 256n - 1n);
  assert.equal(largest.length, 44);
  assert.equal(isSolanaAddress(largest), true);
  assert.equal(isSolanaAddress(largest + "1"), false);
  assert.equal(isSolanaAddress("1" + largest), false);
  assert.equal(isSolanaAddress(encode(2n ** 256n)), false, "a 44-character string can still decode to 33 bytes");
  assert.equal(isSolanaAddress("z".repeat(44)), false);
  assert.equal(isSolanaAddress("1".repeat(31)), false);
  assert.equal(isSolanaAddress("1".repeat(33)), false);
  assert.equal(isSolanaAddress(encode(1n, 31)), true);
  assert.equal(isSolanaAddress("2".repeat(32)), false, "32 characters that decode to fewer than 32 bytes");
  assert.equal(isSolanaAddress(""), false);
});

test("an oversized base58 string is refused without decoding it", () => {
  // Unbounded, the quadratic decoder spends seconds on each call below. The length bound refuses them at once.
  const oversized = "z".repeat(1 << 16);
  assert.equal(isSolanaAddress(oversized), false);
  assert.equal(isSolanaAddress(SYSTEM_PROGRAM + oversized), false);
  assert.deepEqual(parseTelegramCommand("/price " + oversized), { error: "not a Solana address" });
});

test("the length bound changes no answer a reference decoder gives on boundary shapes", () => {
  let checked = 0;
  for (let length = 0; length <= 64; length += 1) {
    for (let ones = 0; ones <= length; ones += 1) {
      const rest = length - ones;
      const shapes = rest === 0 ? ["1".repeat(length)] : [
        "1".repeat(ones) + "2" + "1".repeat(rest - 1),
        "1".repeat(ones) + "z".repeat(rest),
      ];
      for (const shape of shapes) {
        assert.equal(isSolanaAddress(shape), decodedWidth(shape) === 32, shape);
        checked += 1;
      }
    }
  }
  assert.ok(checked > 4000);
});

test("seeded random strings near the bounds agree with the reference decoder", () => {
  let state = 0x2545f491;
  const next = (): number => {
    state ^= state << 13; state >>>= 0;
    state ^= state >>> 17;
    state ^= state << 5; state >>>= 0;
    return state;
  };
  const characters = ALPHABET + "0OIl+/ ";
  let accepted = 0;
  for (let sample = 0; sample < 3000; sample += 1) {
    const length = 28 + (next() % 21);
    const leadingOnes = next() % 4 === 0 ? next() % 6 : 0;
    let value = "1".repeat(Math.min(leadingOnes, length));
    while (value.length < length) {
      const pool = next() % 50 === 0 ? characters : ALPHABET;
      value += pool[next() % pool.length];
    }
    const expected = decodedWidth(value) === 32;
    assert.equal(isSolanaAddress(value), expected, value);
    if (expected) accepted += 1;
  }
  assert.ok(accepted > 100, "the sample must include real addresses, not only refusals");
});
