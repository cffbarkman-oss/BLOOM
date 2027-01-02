import assert from "node:assert/strict";
import { test } from "node:test";
import { FrontierPendingError } from "@bark/frontier";
import {
  ConfigurationError, parseConfigurationA, StubCurveEngine,
  type ConfigurationA, type CurveState, type QuoteInput,
} from "../src/index.js";
import { toy } from "../test-kit/vectors.synthetic.js";

const limit = Number.MAX_SAFE_INTEGER;
const synthetic: ConfigurationA = {
  status: "PREFERRED planning values, not final",
  maxSupply: limit, saleInventory: limit - 3, teamTokens: 1, netPoolTokens: 2,
  netQuoteEquivalent: limit - 1,
  serviceBps: 0, creatorBps: 1, restrictedSupportBps: 9_999, poolBps: 10_000,
  graduatedPoolFeeNote: " Synthetic planning rates only ",
  openingPrice: "1.00000000000000000001", terminalPrice: "1.000000000000000000020",
};
const rates = ["serviceBps", "creatorBps", "restrictedSupportBps", "poolBps"] as const;
const allocations = ["saleInventory", "teamTokens", "netPoolTokens"] as const;

function expectRejection(input: object, reason: string): void {
  const before = Object.getOwnPropertyDescriptors(input);
  assert.throws(() => parseConfigurationA(input), (error: unknown) => {
    assert.ok(error instanceof ConfigurationError);
    assert.ok(error.message.startsWith(reason), `Expected ${reason}, got ${error.message}`);
    return true;
  }, reason);
  assert.deepEqual(Object.getOwnPropertyDescriptors(input), before);
}

test("safe quantities and nearly equal decimal prices survive a detached snapshot", () => {
  const input = { ...synthetic };
  const result = parseConfigurationA(input);
  assert.deepEqual(input, synthetic);
  assert.deepEqual(result, synthetic);
  assert.ok(Object.isFrozen(result));
  input.terminalPrice = "2";
  input.netQuoteEquivalent++;
  assert.deepEqual(result, synthetic);
});

test("one token cannot fund both reserves at either quote bound", () => {
  for (const field of allocations) {
    for (const netQuoteEquivalent of [1, limit]) {
      const input = {
        ...synthetic, maxSupply: 1, saleInventory: 0, teamTokens: 0, netPoolTokens: 0,
        [field]: 1, netQuoteEquivalent,
      };
      expectRejection(input, field === "saleInventory" ? "netPoolTokens:" : "saleInventory:");
    }
  }
});

test("balanced supply still rejects zero and the first unsafe integer", () => {
  for (const maxSupply of [0, limit + 1]) {
    expectRejection({ ...synthetic, maxSupply, saleInventory: maxSupply, teamTokens: 0, netPoolTokens: 0 },
      "maxSupply:");
    expectRejection({ ...synthetic, netQuoteEquivalent: maxSupply }, "netQuoteEquivalent:");
  }
});

test("a one-token imbalance fails in every allocation at maximum supply", () => {
  for (const field of allocations) {
    for (const delta of [-1, 1]) {
      expectRejection({ ...synthetic, [field]: synthetic[field] + delta },
        "saleInventory + netPoolTokens must equal maxSupply - teamTokens");
    }
  }
});

test("each planning rate has independent inclusive bounds", () => {
  for (const field of rates) {
    for (const value of [0, 10_000]) {
      const input = { ...synthetic, [field]: value };
      assert.deepEqual(parseConfigurationA({ ...input }), input);
    }
    for (const value of [-1, 9_999.5, 10_001]) {
      expectRejection({ ...synthetic, [field]: value }, field + ":");
    }
  }
});

test("signed zero survives only where zero is permitted", () => {
  // Safe-integer validation preserves the sign of a planning zero.
  const input = { ...synthetic, teamTokens: -0, netPoolTokens: 3, serviceBps: -0 };
  const result = parseConfigurationA(input);
  assert.equal(result.teamTokens, -0);
  assert.equal(result.serviceBps, -0);
  expectRejection({ ...input, netQuoteEquivalent: -0 }, "netQuoteEquivalent:");
});

test("missing and explicitly undefined planning values have distinct failures", () => {
  for (const field of Object.keys(synthetic)) {
    const input: Record<string, unknown> = { ...synthetic };
    delete input[field];
    expectRejection(input, "missing key: " + field);
    input[field] = undefined;
    expectRejection(input, field + ":");
  }
});

test("numeric type and range failures identify the exact field", () => {
  for (const field of ["maxSupply", ...allocations, "netQuoteEquivalent", ...rates]) {
    for (const value of [NaN, -Infinity, Infinity, -1, limit + 1, Number.MIN_VALUE, 1n, true, [1]]) {
      expectRejection({ ...synthetic, [field]: value }, field + ":");
    }
  }
});

test("decimal prices reject alternate encodings and embedded controls", () => {
  for (const field of ["openingPrice", "terminalPrice"]) {
    for (const value of ["0", "0x10", "1_000", "1\u0000", "0.1\u200b", "1.2e+3", ["1"]]) {
      expectRejection({ ...synthetic, [field]: value }, field + ":");
    }
  }
});

test("hostile fields cannot run coercion hooks or supply a planning label", () => {
  let calls = 0;
  const hostile = { [Symbol.toPrimitive]() { calls++; return "1"; } };
  for (const field of Object.keys(synthetic)) {
    expectRejection({ ...synthetic, [field]: hostile }, field + ":");
  }
  assert.equal(calls, 0);
  expectRejection({ ...synthetic, status: synthetic.status + " " }, "status:");
  expectRejection({ ...synthetic, graduatedPoolFeeNote: "\u00a0\t\u3000" }, "graduatedPoolFeeNote:");
});

// F1 emits no quotes. Any returned value fails, including zero.
// Numeric monotonicity needs an implemented engine.
type Method = "quoteBuy" | "quoteSell";

function expectPending(method: Method | "priceAt", call: () => unknown): void {
  assert.throws(call, (error: unknown) => {
    assert.ok(error instanceof FrontierPendingError);
    assert.equal(error.item, "F1");
    assert.equal(error.question, "Q01");
    assert.equal(error.site, "@bark/curve.StubCurveEngine." + method);
    return true;
  });
}

function checkRequest(engine: StubCurveEngine, method: Method, position: CurveState, request: unknown): void {
  const original = { params: toy.params, state: position, input: request };
  const { params, state, input } = structuredClone(original);
  // Deliberately cross the typed boundary for malformed requests.
  const call = method === "quoteBuy"
    ? () => engine.quoteBuy(params, state, input as QuoteInput<"buy">)
    : () => engine.quoteSell(params, state, input as QuoteInput<"sell">);
  for (let attempt = 0; attempt < 2; attempt++) {
    expectPending(method, call);
    assert.deepEqual({ params, state, input }, original);
  }
}

test("increasing buys stay pending from dust through graduation", () => {
  const engine = new StubCurveEngine();
  // The toy opening budget is 10 gross units (final_budget_boundary).
  for (const rounding of ["floor", "ceil"] as const) {
    for (let amountIn = 1n; amountIn <= 10n; amountIn++) {
      const input: QuoteInput<"buy"> = { side: "buy", amountIn, rounding };
      checkRequest(engine, "quoteBuy", toy.opening, input);
    }
  }
});

test("increasing sells stay pending through full redemption of backed positions", () => {
  const engine = new StubCurveEngine();
  for (const state of [toy.afterBuy2, toy.afterBuy5, toy.terminalOneShot]) {
    for (const rounding of ["floor", "ceil"] as const) {
      for (let amountIn = 1n; amountIn <= state.tokensSold; amountIn++) {
        const input: QuoteInput<"sell"> = { side: "sell", amountIn, rounding };
        checkRequest(engine, "quoteSell", state, input);
      }
    }
  }
});

test("interior prices stay pending between trades on backed positions", () => {
  const engine = new StubCurveEngine();
  const params = structuredClone(toy.params);
  const oneSold = { ...toy.opening, tokensSold: 1n, actualQuoteReserve: 1n };
  for (const backed of [oneSold, toy.afterBuy2, toy.afterBuy5]) {
    assert.ok(0n < backed.tokensSold && backed.tokensSold < params.saleInventory);
    const state = { ...backed };
    expectPending("quoteBuy", () => engine.quoteBuy(params, state, { side: "buy", amountIn: 1n, rounding: "floor" }));
    expectPending("priceAt", () => engine.priceAt(params, state.tokensSold));
    expectPending("quoteSell", () => engine.quoteSell(params, state, { side: "sell", amountIn: 1n, rounding: "floor" }));
    expectPending("priceAt", () => engine.priceAt(params, state.tokensSold));
    assert.deepEqual(state, backed);
    assert.deepEqual(params, toy.params);
  }
});

test("one excess unit and negative backing leave the position untouched", () => {
  const engine = new StubCurveEngine();
  checkRequest(engine, "quoteBuy", toy.opening, { side: "buy", amountIn: 11n, rounding: "floor" });
  checkRequest(engine, "quoteSell", toy.afterBuy5, { side: "sell", amountIn: 10n, rounding: "floor" });
  const unbacked = { ...toy.afterBuy5, actualQuoteReserve: -1n };
  checkRequest(engine, "quoteBuy", unbacked, { side: "buy", amountIn: 1n, rounding: "floor" });
  checkRequest(engine, "quoteSell", unbacked, { side: "sell", amountIn: 1n, rounding: "floor" });
});

test("zero, negative and oversized trades never yield fallback quotes", () => {
  const engine = new StubCurveEngine();
  const firstAboveU64 = 1n << 64n;
  for (const amountIn of [-1n, 0n, firstAboveU64 - 1n, firstAboveU64, firstAboveU64 + 1n, (1n << 256n) + 1n]) {
    checkRequest(engine, "quoteBuy", toy.afterBuy5, { side: "buy", amountIn, rounding: "ceil" });
    checkRequest(engine, "quoteSell", toy.afterBuy5, { side: "sell", amountIn, rounding: "floor" });
  }
});

test("non-bigint amounts cannot bypass either quote boundary", () => {
  const engine = new StubCurveEngine();
  for (const amountIn of [NaN, Infinity, 1, limit + 1, "1", false, null, undefined, [1n]]) {
    checkRequest(engine, "quoteBuy", toy.afterBuy2, { side: "buy", amountIn, rounding: "floor" });
    checkRequest(engine, "quoteSell", toy.afterBuy2, { side: "sell", amountIn, rounding: "ceil" });
  }
});

test("missing requests, wrong sides and unknown rounding stay pending", () => {
  const engine = new StubCurveEngine();
  for (const side of ["buy", "sell"] as const) {
    const method = side === "buy" ? "quoteBuy" : "quoteSell";
    for (const input of [null, undefined, {}, { side, amountIn: 1n },
      { side, amountIn: 1n, rounding: "nearest" },
      { side: side === "buy" ? "sell" : "buy", amountIn: 1n, rounding: "floor" }]) {
      checkRequest(engine, method, toy.afterBuy5, input);
    }
  }
});

test("both quote methods refuse before reading hostile accessors", () => {
  const engine = new StubCurveEngine();
  let reads = 0;
  function request<S extends "buy" | "sell">(side: S): QuoteInput<S> {
    return { side, rounding: "floor", get amountIn() { reads++; return 1n; } };
  }
  expectPending("quoteBuy", () => engine.quoteBuy(toy.params, toy.opening, request("buy")));
  expectPending("quoteSell", () => engine.quoteSell(toy.params, toy.afterBuy5, request("sell")));
  assert.equal(reads, 0);
});
