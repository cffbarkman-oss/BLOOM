import assert from "node:assert/strict";
import { test } from "node:test";
import { PublicKey } from "@bark/solana";
import { buildSellSimulation, simulationCapacity } from "../src/honeypot.js";
import { summarizeHoneypotRiskMatrix, type HoneypotRiskCandidate } from "../src/honeypot-risk-matrix.js";

/**
 * Bounds of the two inputs a sell check starts from: the request text and the request rate.
 * Synthetic and offline: made-up bytes, no captured transaction, key, network or funds.
 */
const EMPTY = { name: "Error", message: "a simulation needs a serialized transaction" };
const NOT_BASE64 = { name: "Error", message: "a simulation needs a padded base64 transaction" };
const BAD_COMMITMENT = { name: "Error", message: "a simulation runs at processed or confirmed commitment" };
const NO_BUDGET = "the request rate gives no whole simulation budget";
const NO_RATE = "the request rate is not a finite nonnegative number";
const MAX_SAFE = BigInt(Number.MAX_SAFE_INTEGER);

// Values the declared types do not allow, as untyped callers can pass them.
const build = buildSellSimulation as (transaction?: unknown, commitment?: unknown) => ReturnType<typeof buildSellSimulation>;

/** Payloads of 1 to 48 bytes. Every padding length and every character of the alphabet occurs. */
const PAYLOADS = Array.from({ length: 48 }, (_, n) =>
  Buffer.from(Uint8Array.from({ length: n + 1 }, (_, i) => (i * 37 + n * 11 + 251) % 256)).toString("base64"));

const MALFORMED: readonly (readonly [string, unknown])[] = [
  ["one character", "A"],
  ["unpadded, two characters", "AQ"],
  ["unpadded, three characters", "AQI"],
  ["unpadded after a full group", "AQIDBA"],
  ["one padding character short", "AQ="],
  ["one padding character too many", "AQI=="],
  ["padding after a full group", "AQID="],
  ["a full group of padding", "AQID===="],
  ["three padding characters", "A==="],
  ["padding alone", "===="],
  ["padding inside the text", "AQ==AQID"],
  ["text after padding", "AQ=D"],
  ["the URL-safe alphabet", "-_-_"],
  ["a leading space", " AQID"],
  ["a trailing newline", "AQID\n"],
  ["a line break between groups", "AQID\nBAUG"],
  ["a data URL", "data:;base64,AQID"],
  ["a NUL character", "AQI\0"],
  ["fullwidth letters", "\uFF21\uFF31\uFF29\uFF24"],
  ["a letter outside the basic plane", "\u{1D400}AQ"],
  ["undefined", undefined],
  ["null", null],
  ["a number", 1234],
  ["true", true],
  ["a String object", new String("AQID")],
  ["a list that joins to base64", ["AQID"]],
  ["an empty list", []],
  ["raw bytes", Uint8Array.of(1, 2, 3)],
  ["an object that converts to base64", { length: 4, toString: () => "AQID" }],
];

function candidate(transactionBase64: unknown): HoneypotRiskCandidate {
  const mint = new PublicKey(new Uint8Array(32).fill(7)).toBase58();
  return { mint, transactionBase64: transactionBase64 as string, transferFee: "none" };
}

const matrixAt = (requestsPerSecond: number) =>
  summarizeHoneypotRiskMatrix([candidate("AQID")], { requestsPerSecond, maxTransferFeeBps: 0 });

test("every padded base64 text goes into the request unchanged", () => {
  assert.equal(new Set(PAYLOADS.join("").replaceAll("=", "")).size, 64);
  assert.deepEqual([...new Set(PAYLOADS.map(text => text.length - text.replaceAll("=", "").length))].sort(), [0, 1, 2]);
  for (const text of PAYLOADS) {
    for (const [args, commitment] of [
      [[text], "confirmed"],
      [[text, undefined], "confirmed"],
      [[text, "confirmed"], "confirmed"],
      [[text, "processed"], "processed"],
    ] as const) {
      assert.deepEqual(build(...args), {
        jsonrpc: "2.0", id: 1, method: "simulateTransaction",
        params: [text, { encoding: "base64", sigVerify: false, replaceRecentBlockhash: false, commitment }],
      });
    }
  }
});

test("a transaction that is not padded base64 is refused", () => {
  for (const [name, value] of MALFORMED) assert.throws(() => build(value), NOT_BASE64, name);
  assert.throws(() => build(), NOT_BASE64);
  // Every ASCII character outside the alphabet spoils a text that is valid without it.
  for (let code = 0; code < 128; code++) {
    const character = String.fromCharCode(code);
    if (/[A-Za-z0-9+/]/.test(character)) assert.equal(build("AQI" + character).params[0], "AQI" + character);
    else if (character !== "=") assert.throws(() => build("AQI" + character), NOT_BASE64, "code " + code);
  }
});

test("the empty text keeps its own message, whatever the commitment", () => {
  assert.throws(() => build(""), EMPTY);
  assert.throws(() => build("", "finalized"), EMPTY);
});

test("only processed and confirmed are commitments", () => {
  for (const commitment of [
    "finalized", "recent", "max", "", "Confirmed", "PROCESSED", "confirmed ", "confirmed\n", "processed,confirmed",
    null, 0, 1, true, {}, ["confirmed"], new String("confirmed"), { toString: () => "processed" },
  ]) {
    assert.throws(() => build("AQID", commitment), BAD_COMMITMENT, String(commitment));
  }
});

test("the matrix and the request builder accept the same transactions", () => {
  const reasonFor = (value: unknown) => {
    const { tokens, budget } = summarizeHoneypotRiskMatrix([candidate(value)], { requestsPerSecond: 1, maxTransferFeeBps: 0 });
    const row = tokens[0]!;
    assert.equal(budget?.wellFormed, row.request === null ? 0 : 1);
    return row.request === null ? row.reasons[0] : row.request;
  };
  for (const text of PAYLOADS) assert.deepEqual(reasonFor(text), buildSellSimulation(text));
  for (const [name, value] of [...MALFORMED, ["the empty text", ""] as const]) {
    assert.throws(() => build(value), name);
    assert.equal(reasonFor(value), "the candidate has no base64 transaction", name);
  }
});

test("NaN and rates that are not positive have no capacity", () => {
  for (const rate of [Number.NaN, 0, -0, -Number.MIN_VALUE, -1 / 12, -1, -Number.MAX_VALUE, -Infinity]) {
    assert.equal(simulationCapacity(rate), 0, String(rate));
  }
});

test("capacity equals the exact integer floor of 12 times the rate at every scale", () => {
  // Each rate is units / 2^shift with units below 2^53, so it is an exact double and the expected
  // floor needs integers only. The generator has a fixed seed. Rates of k / 12 have their own test.
  let state = 20_261_228n;
  const draw = (bits: bigint) => {
    state = BigInt.asUintN(64, state * 6_364_136_223_846_793_005n + 1_442_695_040_888_963_407n);
    return state >> (64n - bits);
  };
  let roundedUp = 0;
  for (let shift = 0n; shift <= 60n; shift++) {
    // The largest numerator whose 12-fold is still a safe integer, or the largest exact one.
    const top = ((MAX_SAFE + 1n) * (1n << shift) - 1n) / 12n;
    const limit = top < MAX_SAFE ? top : MAX_SAFE;
    for (let n = 0; n < 400; n++) {
      const units = n < 100 ? limit - BigInt(n) : draw(53n) % (limit + 1n);
      const rate = Number(units) / 2 ** Number(shift);
      const floor = Number((units * 12n) >> shift);
      assert.equal(simulationCapacity(rate), floor, units + " / 2^" + shift);
      if (Math.floor(rate * 12) !== floor) roundedUp += 1;
    }
  }
  // The sample must include rates where one rounded product overshoots.
  assert.ok(roundedUp > 100, String(roundedUp));
});

test("a rate of k twelfths affords k simulations, and a lower rate affords fewer", () => {
  const check = (k: number) => {
    const rate = k / 12;
    assert.equal(simulationCapacity(rate), k, String(k));
    // One part in 2^50 below the rate is a real shortfall, not rounding.
    assert.equal(simulationCapacity(rate * (1 - 2 ** -50)), k - 1, "just below " + k);
  };
  for (let k = 1; k <= 20_000; k++) check(k);
  for (let k = 12_000_000_000; k > 1; k = Math.floor(k / 1.01)) check(k);
});

test("a shortfall counts as rounding only below 2^-20 of a simulation", () => {
  // The rate that falls `short` / 2^23 of a simulation below `whole`, as an exact double.
  const rateBelow = (whole: bigint, short: bigint) => {
    const twelfths = (whole << 23n) - short;
    assert.equal(twelfths % 12n, 0n);
    return Number(twelfths / 12n) / 2 ** 23;
  };
  for (const [whole, short, expected] of [
    [2n ** 33n, 4n, 2 ** 33],
    [2n ** 33n + 2n, 8n, 2 ** 33 + 1],
  ] as const) {
    const rate = rateBelow(whole, short);
    // One rounded product reaches the whole number either way.
    assert.equal(rate * 12, Number(whole));
    assert.equal(simulationCapacity(rate), expected);
  }
});

test("the budget stops at the last safe integer", () => {
  // 12 times this rate is 2^53 - 1/2. One rounded product gives 2^53, which is no safe integer.
  const last = Number(((1n << 54n) - 1n) / 3n) / 8;
  assert.equal(last * 12, 2 ** 53);
  assert.equal(simulationCapacity(last), Number.MAX_SAFE_INTEGER);
  assert.deepEqual(matrixAt(last).budget, {
    perMinute: Number.MAX_SAFE_INTEGER, wellFormed: 1, requested: 1, overBudget: 0, exhausted: false,
  });
  // The next double is past it, and so is every larger rate.
  for (const rate of [last + 1 / 8, last + 1, 2 ** 60, 1e300, 1e307, Number.MAX_VALUE / 12, Number.MAX_VALUE / 8, Number.MAX_VALUE]) {
    assert.ok(simulationCapacity(rate) > Number.MAX_SAFE_INTEGER, String(rate));
    const matrix = matrixAt(rate);
    assert.deepEqual([matrix.budget, matrix.tokens, matrix.blocked, matrix.reasons], [null, [], true, [NO_BUDGET]], String(rate));
  }
});

test("a rate without capacity is refused by the matrix, except an honest zero", () => {
  // The helper gives 0 for these rates too. The matrix must not read that as a budget of 0.
  for (const rate of [Number.NaN, -Number.MIN_VALUE, -1, -Infinity, Infinity]) {
    const matrix = matrixAt(rate);
    assert.deepEqual([matrix.budget, matrix.tokens, matrix.blocked, matrix.reasons], [null, [], true, [NO_RATE]], String(rate));
  }
  for (const rate of [0, -0, Number.MIN_VALUE]) {
    const matrix = matrixAt(rate);
    assert.deepEqual(matrix.budget, { perMinute: 0, wellFormed: 1, requested: 0, overBudget: 1, exhausted: true });
    assert.deepEqual([matrix.tokens[0]!.request, matrix.tokens[0]!.simulation, matrix.blocked], [null, "over-budget", true]);
  }
});
