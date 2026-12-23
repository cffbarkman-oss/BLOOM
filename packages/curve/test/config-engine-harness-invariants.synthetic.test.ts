import assert from "node:assert/strict";
import { test } from "node:test";
import { FrontierPendingError } from "@bark/frontier";
import {
  ConfigurationError, parseConfigurationA, StubCurveEngine,
  type ConfigurationA, type CurveParams, type CurveState, type ExactRational, type QuoteInput,
} from "../src/index.js";
import { compareRationals, runCurveProperties } from "../src/harness.js";
import { fixture, SyntheticCurveEngine } from "./fixtures/engine.synthetic.js";

const planning: ConfigurationA = {
  status: "PREFERRED planning values, not final",
  maxSupply: 8, saleInventory: 3, teamTokens: 1, netPoolTokens: 4, netQuoteEquivalent: 3,
  serviceBps: 0, creatorBps: 0, restrictedSupportBps: 0, poolBps: 0,
  graduatedPoolFeeNote: " Synthetic only ", openingPrice: "1.00", terminalPrice: "2.000",
};

function expectRefusal(input: object, message: string): void {
  const before = Object.getOwnPropertyDescriptors(input);
  assert.throws(() => parseConfigurationA(input), error => {
    assert.ok(error instanceof ConfigurationError);
    assert.equal(error.message, message);
    return true;
  });
  assert.deepEqual(Object.getOwnPropertyDescriptors(input), before);
}

test("sealed planning records retain their writable and readonly fields", () => {
  const input = Object.seal(Object.defineProperty({ ...planning }, "openingPrice", { writable: false }));
  const before = Object.getOwnPropertyDescriptors(input);
  const snapshot = parseConfigurationA(input);
  assert.deepEqual(Object.getOwnPropertyDescriptors(input), before);
  assert.deepEqual(snapshot, planning);
  assert.ok(Object.isFrozen(snapshot));
  input.terminalPrice = "4";
  assert.deepEqual(parseConfigurationA(input), { ...planning, terminalPrice: "4" });
  assert.equal(snapshot.terminalPrice, "2.000");
});

test("missing zero rates and hidden shadow fields fail closed", () => {
  const { poolBps: _omitted, ...missing } = planning;
  expectRefusal(Object.seal(missing), "missing key: poolBps");
  const shadow = Object.defineProperty({ ...planning }, "constructor", {
    get() { assert.fail("hidden getter invoked"); },
  });
  expectRefusal(shadow, "unknown key: constructor");
});

test("balanced transfers cannot conceal a negative allocation", () => {
  for (const [field, other] of [
    ["saleInventory", "teamTokens"], ["teamTokens", "netPoolTokens"], ["netPoolTokens", "saleInventory"],
  ] as const) {
    const restored = planning[other] + planning[field] + 1;
    expectRefusal({ ...planning, [field]: -1, [other]: restored },
      field + ": expected an integer in 0.." + Number.MAX_SAFE_INTEGER);
  }
});

test("malformed prices and out-of-range rates cannot reuse a prior snapshot", () => {
  const input = { ...planning };
  const snapshot = parseConfigurationA(input);
  input.terminalPrice = "2.000\u2028";
  expectRefusal(input, "terminalPrice: expected a positive decimal string");
  input.terminalPrice = planning.terminalPrice;
  input.poolBps = 10_001;
  expectRefusal(input, "poolBps: expected an integer in 0..10000");
  assert.deepEqual(snapshot, planning);
});

const seed = 20261223;

function expectPending(method: keyof StubCurveEngine, call: () => unknown): void {
  assert.throws(call, error => {
    assert.ok(error instanceof FrontierPendingError);
    assert.equal(error.item, "F1");
    assert.equal(error.question, "Q01");
    assert.equal(error.site, "@bark/curve.StubCurveEngine." + method);
    return true;
  });
}

test("alternating trades and price probes leave the stub position unchanged", () => {
  // F1 has no successful transition or numerical price yet.
  const engine = new StubCurveEngine();
  const { params } = structuredClone(fixture);
  const backed = { ...fixture.opening, tokensSold: 1n, actualQuoteReserve: 1n };
  const state = { ...backed };
  for (const amountIn of [1n, 0n, -1n, 1n << 128n, 1n]) {
    const buy = Object.freeze({ side: "buy", amountIn, rounding: "floor" } as const);
    const sell = Object.freeze({ side: "sell", amountIn, rounding: "floor" } as const);
    expectPending("quoteBuy", () => engine.quoteBuy(params, state, buy));
    assert.deepEqual(state, backed);
    assert.deepEqual(params, fixture.params);
    expectPending("priceAt", () => engine.priceAt(params, state.tokensSold));
    expectPending("quoteSell", () => engine.quoteSell(params, state, sell));
    assert.deepEqual(state, backed);
    assert.deepEqual(params, fixture.params);
  }
});

test("the harness propagates pending solve before sampling any price", () => {
  const engine = new StubCurveEngine();
  expectPending("solve", () => runCurveProperties(engine, fixture.params, seed));
});

function ratio(numerator: bigint, denominator: bigint): ExactRational {
  return { numerator, denominator };
}

const n = 1n << 256n;
// The first two classes above one differ by 1 / (n * (n - 1)).
const classes = [
  [ratio(0n, 1n), ratio(0n, n)],
  [ratio(1n, n), ratio(n, n * n)],
  [ratio(n - 1n, n), ratio(2n * n - 2n, 2n * n)],
  [ratio(1n, 1n), ratio(n, n)],
  [ratio(n + 1n, n), ratio(2n * n + 2n, 2n * n)],
  [ratio(n, n - 1n), ratio(n * n, n * (n - 1n))],
  [ratio(n, 1n), ratio(n * n, n)],
];

test("exact ordering is reflexive and antisymmetric across equivalent encodings", () => {
  const ranked = classes.flatMap((group, rank) => group.map(value => ({ value, rank })));
  for (const a of ranked) {
    assert.equal(compareRationals(a.value, a.value), 0);
    for (const b of ranked) {
      const order = compareRationals(a.value, b.value);
      assert.equal(order, Math.sign(a.rank - b.rank));
      assert.equal(compareRationals(b.value, a.value), 0 - order);
    }
  }
});

test("strict and tied comparisons compose transitively through zero and huge ratios", () => {
  const values = classes.flat();
  for (const a of values) {
    for (const b of values) {
      const ab = compareRationals(a, b);
      for (const c of values) {
        const bc = compareRationals(b, c);
        if (ab <= 0 && bc <= 0) {
          assert.equal(compareRationals(a, c), ab === 0 && bc === 0 ? 0 : -1);
        }
      }
    }
  }
});

test("negative signs never cancel into admissible rational operands", () => {
  // The comparator orders only nonnegative values with positive denominators.
  const zero = ratio(0n, 1n);
  for (const bad of [ratio(-n, n), ratio(n, -n), ratio(-n, -n), ratio(0n, -n), ratio(0n, 0n)]) {
    assert.throws(() => compareRationals(bad, zero), RangeError);
    assert.throws(() => compareRationals(zero, bad), RangeError);
    assert.throws(() => compareRationals(bad, bad), RangeError);
  }
});

const params = { ...fixture.params, openingPrice: ratio(n, n), terminalPrice: ratio(n + 3n, n) };

class RisingPrices extends SyntheticCurveEngine {
  readonly positions: bigint[] = [];

  override priceAt(_params: CurveParams, sold: bigint): ExactRational {
    this.positions.push(sold);
    return ratio(n + sold, n);
  }
}

test("the harness sells each backed purchase once and skips dust", () => {
  // Scripted zero-fee trades. One unit is dust, larger buys receive one token.
  class RoundTrips extends RisingPrices {
    dust = 0;
    readonly paid: bigint[] = [];
    readonly redeemed: bigint[] = [];

    override quoteBuy(p: CurveParams, state: CurveState, input: QuoteInput<"buy">) {
      assert.deepEqual(state, fixture.opening);
      const buy = super.quoteBuy(p, state, input);
      if (input.amountIn === 1n) {
        this.dust++;
        return { ...buy, amountIn: 0n, amountOut: 0n, exactAmountOut: ratio(0n, 1n), stateAfter: state };
      }
      this.paid.push(input.amountIn);
      return { ...buy, stateAfter: { ...buy.stateAfter, actualQuoteReserve: input.amountIn } };
    }

    override quoteSell(p: CurveParams, state: CurveState, input: QuoteInput<"sell">) {
      assert.deepEqual(input, { side: "sell", amountIn: 1n, rounding: "floor" });
      assert.equal(state.tokensSold, input.amountIn);
      const sell = super.quoteSell(p, state, input);
      const amountOut = state.actualQuoteReserve;
      this.redeemed.push(amountOut);
      return { ...sell, amountOut, exactAmountOut: ratio(amountOut, 1n) };
    }
  }
  const engine = new RoundTrips();
  runCurveProperties(engine, params, seed);
  assert.ok(engine.dust > 0);
  assert.deepEqual(new Set(engine.paid), new Set([2n, 3n]));
  assert.deepEqual(engine.redeemed, engine.paid);
});

test("the seeded harness replays every sold position with rising prices", () => {
  const first = new RisingPrices();
  const replay = new RisingPrices();
  runCurveProperties(first, params, seed);
  runCurveProperties(replay, params, seed);
  assert.deepEqual(new Set(first.positions), new Set([0n, 1n, 2n, 3n]));
  assert.deepEqual(replay.positions, first.positions);
});

function expectViolation(engine: SyntheticCurveEngine, detail: string, example: RegExp): void {
  assert.throws(() => runCurveProperties(engine, params, seed), error => {
    assert.ok(error instanceof Error);
    assert.ok(error.message.includes("seed: " + seed));
    assert.match(error.message, example);
    assert.ok(error.cause instanceof Error);
    assert.equal(error.cause.message, "curve property " + detail);
    return true;
  });
}

test("an interior price dip fails despite increasing endpoints", () => {
  class Dip extends RisingPrices {
    override priceAt(p: CurveParams, sold: bigint) {
      return sold === 2n ? ratio(n, n) : super.priceAt(p, sold);
    }
  }
  expectViolation(new Dip(), "[monotonic-price]: price decreased as sold position increased",
    /Counterexample: \[(1n,2n|2n,1n)\]/);
});

test("a one-unit product loss on sell fails above opening reserves", () => {
  class LeakySell extends RisingPrices {
    override quoteBuy(...args: Parameters<SyntheticCurveEngine["quoteBuy"]>) {
      const buy = super.quoteBuy(...args);
      return { ...buy, stateAfter: { ...buy.stateAfter, virtualTokenReserve: n, virtualQuoteReserve: n } };
    }
    override quoteSell(...args: Parameters<SyntheticCurveEngine["quoteSell"]>) {
      const sell = super.quoteSell(...args);
      // (n + 1)(n - 1) = n² - 1.
      return { ...sell, stateAfter: { ...sell.stateAfter, virtualTokenReserve: n + 1n, virtualQuoteReserve: n - 1n } };
    }
  }
  expectViolation(new LeakySell(), "[constant-product]: pricing reserve product decreased", /Counterexample: \[1n\]/);
});
