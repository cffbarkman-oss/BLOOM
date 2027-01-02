// Synthetic, offline inputs only. The "Test RPC" terms and every call count are made up. Two tests also read the
// recorded Helius terms of this package.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createContext, runInContext } from "node:vm";
import ts from "typescript";
import {
  marketplaceReadBudget,
  type MarketplaceReadPlans,
  type MarketplaceReadSide,
} from "../src/marketplace-read-budget.js";
import { HELIUS_RPC_TERMS, estimateRpcBudget, type RpcProviderTerms } from "../src/rpc-budget.js";

const SIDES = ["buy", "sell"] as const;
const MAX = Number.MAX_SAFE_INTEGER;
const PLAN_MISSING = { state: "unknown", reads: null, credits: null };

const other = (side: MarketplaceReadSide): MarketplaceReadSide => side === "buy" ? "sell" : "buy";

/** Made-up terms. They have one method for each way a price can be known or missing. All prices differ. */
const terms = () => ({
  provider: "Test RPC",
  checkedOn: "2027-01-01",
  sources: [],
  plans: {
    Small: { usdPerMonth: 0, monthlyCredits: 1_000, requestsPerSecond: {} },
    Large: { usdPerMonth: 9, monthlyCredits: 9_000, requestsPerSecond: {} },
  },
  methods: {
    readPool: { weight: { kind: "fixed", credits: 3 }, rateLimits: null },
    readMint: { weight: { kind: "fixed", credits: 7 }, rateLimits: null },
    simulate: { weight: { kind: "fixed", credits: 20 }, rateLimits: null },
    freeRead: { weight: { kind: "fixed", credits: 0 }, rateLimits: null },
    meteredRead: { weight: { kind: "minimum", credits: 10, note: "10 or more" }, rateLimits: null },
    unpricedRead: { weight: { kind: "unknown", note: "no price is published" }, rateLimits: null },
    largeOnlyRead: { weight: { kind: "fixed", credits: 50 }, rateLimits: null, availableOn: ["Large"] },
  } as Record<string, unknown>,
});

/** Two read plans that differ in methods and calls, so a mixed-up side changes the result. */
const known = () => ({
  buy: [{ method: "readPool", calls: 2 }, { method: "simulate", calls: 1 }],
  sell: [{ method: "readPool", calls: 4 }, { method: "readMint", calls: 5 }],
});

const published = (method: string, calls: number, creditsPerCall: number) =>
  ({ method, calls, basis: "published", creditsPerCall, credits: calls * creditsPerCall });

const KNOWN_ESTIMATES = {
  buy: { state: "estimated", reads: [published("readPool", 2, 3), published("simulate", 1, 20)], credits: 26 },
  sell: { state: "estimated", reads: [published("readPool", 4, 3), published("readMint", 5, 7)], credits: 47 },
};
const KNOWN_BUDGET = { provider: "Test RPC", plan: "Small", termsCheckedOn: "2027-01-01", ...KNOWN_ESTIMATES };

/** Passes values the types forbid, as parsed JSON could. */
const budget = (reads: unknown, plan: unknown = "Small", given: unknown = terms()) =>
  marketplaceReadBudget(given as RpcProviderTerms, plan as string, reads as MarketplaceReadPlans);

/** The known read plans with one side replaced. */
const withSide = (side: MarketplaceReadSide, reads: unknown, plan = "Small") => budget({ ...known(), [side]: reads }, plan);

test("a known plan returns a credit estimate for each side", () => {
  // The whole result. It has no total across the two sides.
  assert.deepEqual(budget(known()), KNOWN_BUDGET);
});

test("the recorded Helius terms agree with the monthly estimate", () => {
  // The reads of the trade simulation gate in @bark/simulate, and an asset lookup that costs ten credits.
  const buy = [{ method: "getGenesisHash", calls: 1 }, { method: "getMultipleAccounts", calls: 2 }, { method: "simulateTransaction", calls: 1 }];
  const sell = [{ method: "getMultipleAccounts", calls: 1 }, { method: "getAsset", calls: 2 }];
  for (const plan of Object.keys(HELIUS_RPC_TERMS.plans)) {
    const result = marketplaceReadBudget(HELIUS_RPC_TERMS, plan, { buy, sell });
    assert.equal(result.buy.credits, 4);
    assert.equal(result.sell.credits, 21);
    assert.deepEqual([result.provider, result.plan, result.termsCheckedOn], ["Helius", plan, HELIUS_RPC_TERMS.checkedOn]);
    for (const [side, reads] of [["buy", buy], ["sell", sell]] as const) {
      const lines = reads.map(({ method, calls }) => ({ method, callsPerMonth: calls }));
      const monthly = estimateRpcBudget(HELIUS_RPC_TERMS, plan, { name: side, lines });
      assert.equal(result[side].credits, monthly.limits[0]?.usage);
    }
  }
});

test("a missing method price makes the estimate unknown, and the read says why", () => {
  const gaps = [
    ["notInTheTerms", "unknown"],
    ["unpricedRead", "unknown"],
    ["meteredRead", "minimum"],
    ["largeOnlyRead", "unavailable"],
  ] as const;
  const read = { method: "readPool", calls: 2 };
  for (const side of SIDES) {
    for (const [method, basis] of gaps) {
      // With 0 calls too: the gap stays a gap.
      for (const calls of [1, 0]) {
        const gap = { method, calls, basis, creditsPerCall: null, credits: null };
        const priced = published("readPool", 2, 3);
        assert.deepEqual(withSide(side, [{ method, calls }])[side], { state: "unknown", reads: [gap], credits: null });
        // In either order: a later price never turns the sum back into a number.
        assert.deepEqual(withSide(side, [{ method, calls }, read])[side], { state: "unknown", reads: [gap, priced], credits: null });
        assert.deepEqual(withSide(side, [read, { method, calls }])[side], { state: "unknown", reads: [priced, gap], credits: null });
      }
    }
  }
});

test("a method counts as offered only on the plans that the terms name", () => {
  const reads = [{ method: "largeOnlyRead", calls: 2 }];
  assert.deepEqual(withSide("buy", reads, "Large").buy, { state: "estimated", reads: [published("largeOnlyRead", 2, 50)], credits: 100 });
  assert.equal(withSide("buy", reads, "Small").buy.state, "unknown");
});

test("buy and sell estimates stay separate", () => {
  for (const side of SIDES) {
    for (const reads of [[{ method: "unpricedRead", calls: 1 }], undefined, null]) {
      const result = withSide(side, reads);
      assert.equal(result[side].state, "unknown");
      assert.equal(result[side].credits, null);
      assert.deepEqual(result[other(side)], KNOWN_ESTIMATES[other(side)]);
    }
  }
  const { buy, sell } = known();
  const swapped = budget({ buy: sell, sell: buy });
  assert.deepEqual([swapped.buy, swapped.sell], [KNOWN_ESTIMATES.sell, KNOWN_ESTIMATES.buy]);
});

test("a side without a read plan is unknown, also when its name is misspelt", () => {
  for (const reads of [{}, { buy: null, sell: undefined }, { buys: known().buy, Sell: known().sell }]) {
    assert.deepEqual(budget(reads), { ...KNOWN_BUDGET, buy: PLAN_MISSING, sell: PLAN_MISSING });
  }
});

test("a price of zero and zero calls are known values, and negative zero is plain zero", () => {
  const negative = terms();
  negative.methods.freeRead = { weight: { kind: "fixed", credits: -0 }, rateLimits: null };
  // Strict deepEqual tells -0 from 0.
  assert.deepEqual(budget({ buy: [{ method: "freeRead", calls: 6 }], sell: [{ method: "readPool", calls: -0 }] }, "Small", negative), {
    ...KNOWN_BUDGET,
    buy: { state: "estimated", reads: [published("freeRead", 6, 0)], credits: 0 },
    sell: { state: "estimated", reads: [published("readPool", 0, 3)], credits: 0 },
  });
});

test("an estimate is exact up to the safe integer limit and refused above it", () => {
  const large = terms();
  large.methods.unit = { weight: { kind: "fixed", credits: 1 }, rateLimits: null };
  large.methods.big = { weight: { kind: "fixed", credits: 6_361 }, rateLimits: null };
  large.methods.half = { weight: { kind: "fixed", credits: 0.5 }, rateLimits: null };
  for (const side of SIDES) {
    const credits = (...reads: unknown[]) => budget({ ...known(), [side]: reads }, "Small", large)[side].credits;
    const refusal = (what: string) =>
      ({ name: "RangeError", message: what + ": credits must be a whole number in the safe integer range" });
    // 2^53 - 1 = 6,361 * 1,416,003,655,831. One more call no longer fits.
    assert.equal(credits({ method: "big", calls: 1_416_003_655_831 }), MAX);
    assert.throws(() => credits({ method: "big", calls: 1_416_003_655_832 }), refusal(side + " reads[0]"));
    // The sum of two reads that each fit.
    assert.equal(credits({ method: "unit", calls: MAX - 3 }, { method: "readPool", calls: 1 }), MAX);
    assert.throws(() => credits({ method: "unit", calls: MAX - 2 }, { method: "readPool", calls: 1 }), refusal(side + " reads"));
    // Two calls would add up to a whole credit. The price itself is still no whole number.
    assert.throws(() => credits({ method: "half", calls: 2 }), refusal("Test RPC price of half"));
  }
});

test("a malformed read is refused by name, even beside a read without a price", () => {
  class Read { method = "readPool"; calls = 1; }
  const gap = { method: "unpricedRead", calls: 1 };
  for (const side of SIDES) {
    const refuses = (read: unknown, name: string, message: string) =>
      assert.throws(() => withSide(side, [gap, read]), { name, message: side + " reads[1] " + message });
    for (const calls of [undefined, null, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, MAX + 1, "3", 3n, true, [3], { valueOf: () => 3 }]) {
      refuses({ method: "readPool", calls }, "RangeError", "calls must be a non-negative safe integer");
    }
    for (const method of [undefined, null, 3, "", " ", " readPool", "readPool\n", "read\u0000Pool", "read\u0085Pool", ["readPool"]]) {
      refuses({ method, calls: 1 }, "TypeError", "method must be a name without outer whitespace or control characters");
    }
    for (const read of [undefined, null, "readPool", 1, [], new Read()]) refuses(read, "TypeError", "must be a plain object");
  }
});

test("a read plan must be a list with reads, without holes or repeated methods", () => {
  for (const side of SIDES) {
    for (const reads of ["readPool", 0, false, {}, { length: 0 }, { 0: { method: "readPool", calls: 1 }, length: 1 }]) {
      assert.throws(() => withSide(side, reads), { name: "TypeError", message: side + " reads must be an array" });
    }
    assert.throws(() => withSide(side, []), { name: "RangeError", message: side + " reads are empty: leave them out when they are not known" });
    const sparse = [{ method: "readPool", calls: 1 }];
    sparse[2] = { method: "readMint", calls: 1 };
    assert.throws(() => withSide(side, sparse), { name: "TypeError", message: side + " reads[1] must be a plain object" });
    for (const method of ["readPool", "unpricedRead"]) {
      const twice = [{ method, calls: 1 }, { method: "readMint", calls: 1 }, { method, calls: 2 }];
      assert.throws(() => withSide(side, twice), { name: "RangeError", message: side + " reads list method " + method + " twice" });
    }
  }
  // The same method on both sides is no repeat: known() has readPool twice.
  for (const reads of [undefined, null, "buy", [], [known()]]) {
    assert.throws(() => budget(reads), { name: "TypeError", message: "marketplace read plans must be a plain object" });
  }
});

test("terms or a plan that cannot be checked are refused, never read as an unknown price", () => {
  for (const given of [null, "terms", []]) {
    assert.throws(() => budget(known(), "Small", given), { name: "TypeError", message: "RPC provider terms must be a plain object" });
  }
  assert.throws(() => budget(known(), "Medium"), { message: "unknown Test RPC plan: Medium" });
  assert.throws(() => budget(known(), ["Small"]), TypeError);
  for (const checkedOn of [undefined, null, 20_270_101, "", "1 Jan 2027", "2027-01-01\n", ["2027-01-01"]]) {
    assert.throws(() => budget(known(), "Small", { ...terms(), checkedOn }),
      { name: "TypeError", message: "Test RPC terms must say when they were checked, as YYYY-MM-DD" });
  }
  for (const weight of [undefined, { kind: "fixed" }, { kind: "fixed", credits: -1 }, { kind: "fixed", credits: Number.NaN }, { kind: "Fixed", credits: 1 }]) {
    const given = terms();
    given.methods.readPool = { weight, rateLimits: null };
    assert.throws(() => budget(known(), "Small", given), /^(Type|Range)Error: Test RPC method readPool weight/);
  }
});

test("an inherited value never fills in a missing price, read plan or field", () => {
  // Names that every object inherits are methods without a price.
  for (const method of ["toString", "constructor", "__proto__"]) {
    assert.deepEqual(withSide("buy", [{ method, calls: 1 }]).buy,
      { state: "unknown", reads: [{ method, calls: 1, basis: "unknown", creditsPerCall: null, credits: null }], credits: null });
  }
  const polluted = Object.prototype as unknown as Record<string, unknown>;
  const names = ["sell", "calls", "notInTheTerms"];
  try {
    polluted.sell = known().sell;
    polluted.calls = 1;
    polluted.notInTheTerms = { weight: { kind: "fixed", credits: 1 }, rateLimits: null };
    const result = budget({ buy: [{ method: "notInTheTerms", calls: 1 }] });
    assert.equal(result.buy.state, "unknown");
    assert.deepEqual(result.sell, PLAN_MISSING);
    assert.throws(() => budget({ buy: [{ method: "readPool" }] }), RangeError);
  } finally {
    for (const name of names) delete polluted[name];
  }
});

test("each supplied field is read once, so a getter cannot change a checked value", () => {
  const reads: string[] = [];
  /** An object whose fields give their value on the first read and NaN on every later one. */
  const once = (path: string, fields: object) => Object.defineProperties({}, Object.fromEntries(
    Object.entries(fields).map(([name, value]) => [name, {
      enumerable: true,
      get: () => {
        const field = path + name;
        const first = !reads.includes(field);
        reads.push(field);
        return first ? value : Number.NaN;
      },
    }])));
  const given = terms();
  given.methods.readPool = once("readPool.", { weight: once("weight.", { kind: "fixed", credits: 3 }), rateLimits: null });
  const plans = Object.fromEntries(SIDES.map((side) =>
    [side, known()[side].map((read, at) => once(side + at + ".", read))]));

  assert.deepEqual(budget(once("plans.", plans), "Small", once("terms.", given)), KNOWN_BUDGET);
  assert.deepEqual([...reads].sort(), [
    "buy0.calls", "buy0.method", "buy1.calls", "buy1.method",
    "plans.buy", "plans.sell",
    "readPool.rateLimits", "readPool.weight",
    "sell0.calls", "sell0.method", "sell1.calls", "sell1.method",
    "terms.checkedOn", "terms.methods", "terms.plans", "terms.provider",
    "weight.credits", "weight.kind",
  ]);
});

test("a list cannot hide or add reads through its own iterator or methods", () => {
  const reads = Object.assign(known().buy, {
    [Symbol.iterator]: function* () { yield { method: "freeRead", calls: 1 }; },
    map: () => [],
    reduce: () => 0,
  });
  assert.deepEqual(withSide("buy", reads).buy, KNOWN_ESTIMATES.buy);
});

test("the result is a frozen copy that later edits cannot change", () => {
  const [given, reads] = [terms(), known()];
  const result = budget(reads, "Small", given);
  assert.deepEqual([given, reads], [terms(), known()]);
  given.methods.readPool = { weight: { kind: "fixed", credits: 99 }, rateLimits: null };
  reads.buy[0]!.calls = 99;
  reads.sell.pop();
  assert.deepEqual(result, KNOWN_BUDGET);

  const gaps = budget({ buy: [{ method: "unpricedRead", calls: 1 }] });
  for (const value of [result, gaps]) {
    const lists = [value.buy, value.sell].flatMap((side) => [side, side.reads, ...side.reads ?? []]);
    for (const part of [value, ...lists]) assert.ok(Object.isFrozen(part));
  }
});

test("the preview works without any host access, so it cannot sign, send or pay", () => {
  const compile = (name: string) => ts.transpileModule(
    readFileSync(new URL("../src/" + name + ".js", import.meta.url), "utf8"),
    { compilerOptions: { module: ts.ModuleKind.CommonJS } },
  ).outputText;
  // A bare context has no network, files, keys or timers. Code that reached for one would throw.
  const bare = createContext({ given: JSON.stringify({ terms: terms(), reads: known() }) });
  for (const name of ["process", "fetch", "crypto", "setTimeout", "XMLHttpRequest", "WebSocket"]) {
    assert.equal(runInContext("typeof " + name, bare), "undefined", name);
  }
  // The module may load one other module: the terms reader beside it, which may load none.
  runInContext("var terms = {}; ((exports, require) => {" + compile("rpc-budget") + "\n})(terms, undefined);", bare);
  runInContext("var preview = {}; var loaded = []; ((exports, require) => {" + compile("marketplace-read-budget")
    + "\n})(preview, (name) => { loaded.push(name); return terms; });", bare);
  assert.equal(runInContext("loaded.join()", bare), "./rpc-budget.js");
  const result: unknown = runInContext(
    "given = JSON.parse(given); JSON.stringify(preview.marketplaceReadBudget(given.terms, 'Small', given.reads))", bare);
  assert.deepEqual(JSON.parse(String(result)), KNOWN_BUDGET);
});
