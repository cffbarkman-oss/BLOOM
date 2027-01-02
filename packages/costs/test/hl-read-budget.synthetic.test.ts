// Synthetic, offline inputs only. The weights are the published ones: Hyperliquid API docs, "Rate limits and user
// limits", read on 2027-01-02. All counts are made up.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createContext, runInContext } from "node:vm";
import ts from "typescript";
import { hlReadBudget, type HlReadKind, type HlReadPlans, type HlReadTerms } from "../src/hl-read-budget.js";

const KINDS = ["market", "position", "funding"] as const;
const MAX = Number.MAX_SAFE_INTEGER;
const UNKNOWN = { state: "unknown", weight: null };
const NO_READS = { ...UNKNOWN, reads: null };
const COUNT = " must be a non-negative safe integer, or null when it is not known";
const NAME = " must be a name without outer whitespace or control characters";

const terms = () => ({
  network: "testnet",
  checkedOn: "2027-01-02",
  requestTypes: {
    metaAndAssetCtxs: { weight: 20, itemsPerExtraWeight: "none" },
    l2Book: { weight: 2, itemsPerExtraWeight: "none" },
    candleSnapshot: { weight: 20, itemsPerExtraWeight: 60 },
    clearinghouseState: { weight: 2, itemsPerExtraWeight: "none" },
    fundingHistory: { weight: 20, itemsPerExtraWeight: 20 },
    userFunding: { weight: 20, itemsPerExtraWeight: 20 },
  } as Record<string, unknown>,
});

/** The reads of one testnet view. Each kind has its own weight, so a mixed-up kind shows. */
const known = (): Record<HlReadKind, Record<string, unknown>[]> => ({
  market: [
    { type: "metaAndAssetCtxs", requests: 1 },
    { type: "l2Book", requests: 3 },
    { type: "candleSnapshot", requests: 2, itemsPerRequest: 150 },
  ],
  position: [{ type: "clearinghouseState", requests: 4 }],
  funding: [
    { type: "fundingHistory", requests: 1, itemsPerRequest: 500 },
    { type: "userFunding", requests: 2, itemsPerRequest: 21 },
  ],
});

const cost = (type: string, requests: number, itemsPerRequest: number | null, weightPerRequest: number, weight: number) =>
  ({ type, requests, itemsPerRequest, weightPerRequest, weight, missing: [] });

// Worked out by hand from the published weights.
const KNOWN_ESTIMATES = {
  market: {
    state: "estimated",
    weight: 72,
    reads: [cost("metaAndAssetCtxs", 1, null, 20, 20), cost("l2Book", 3, null, 2, 6), cost("candleSnapshot", 2, 150, 23, 46)],
  },
  position: { state: "estimated", weight: 8, reads: [cost("clearinghouseState", 4, null, 2, 8)] },
  funding: {
    state: "estimated",
    weight: 89,
    reads: [cost("fundingHistory", 1, 500, 45, 45), cost("userFunding", 2, 21, 22, 44)],
  },
};
const KNOWN_BUDGET = {
  network: "testnet", termsCheckedOn: "2027-01-02", ...KNOWN_ESTIMATES, total: { state: "estimated", weight: 169 },
};

/** Passes values the types forbid, as parsed JSON could. */
const budget = (reads: unknown, given: unknown = terms()) => hlReadBudget(given as HlReadTerms, reads as HlReadPlans);

/** The known reads with one kind replaced. */
const withKind = (kind: HlReadKind, reads: unknown, given: unknown = terms()) => budget({ ...known(), [kind]: reads }, given);

/** The terms with one request type replaced or added. */
const withType = (type: string, supplied: unknown) => {
  const given = terms();
  given.requestTypes[type] = supplied;
  return given;
};

const without = (record: object, field: string) => Object.fromEntries(Object.entries(record).filter(([name]) => name !== field));

test("known terms return a weight estimate for each kind and for the total", () => {
  assert.deepEqual(budget(known()), KNOWN_BUDGET);
});

test("one missing term makes the estimate unknown, never 0, and the read names it", () => {
  const full = { weight: 20, itemsPerExtraWeight: 20 };
  const read = { type: "probe", requests: 2, itemsPerRequest: 40 };
  assert.equal(withKind("market", [read], withType("probe", full)).market.weight, 44);
  const absent = { weightPerRequest: null, weight: null };
  const cases = [
    { field: "weight", inTerms: true, gap: { ...read, ...absent, missing: ["weight"] } },
    { field: "itemsPerExtraWeight", inTerms: true, gap: { ...read, ...absent, missing: ["itemsPerExtraWeight"] } },
    // The weight of one request is still known here.
    { field: "requests", inTerms: false, gap: { ...read, requests: null, weightPerRequest: 22, weight: null, missing: ["requests"] } },
    { field: "itemsPerRequest", inTerms: false, gap: { ...read, itemsPerRequest: null, ...absent, missing: ["itemsPerRequest"] } },
  ];
  const book = { type: "l2Book", requests: 3 };
  const priced = cost("l2Book", 3, null, 2, 6);
  for (const kind of KINDS) {
    for (const { field, inTerms, gap } of cases) {
      for (const change of [(record: object) => without(record, field), (record: object) => ({ ...record, [field]: null }),
        (record: object) => ({ ...record, [field]: undefined })]) {
        const given = withType("probe", inTerms ? change(full) : full);
        const unpriced = inTerms ? read : change(read);
        assert.deepEqual(withKind(kind, [unpriced], given)[kind], { ...UNKNOWN, reads: [gap] });
        // In either order: a later weight never turns the sum back into a number.
        assert.deepEqual(withKind(kind, [unpriced, book], given)[kind], { ...UNKNOWN, reads: [gap, priced] });
        assert.deepEqual(withKind(kind, [book, unpriced], given)[kind], { ...UNKNOWN, reads: [priced, gap] });
      }
    }
  }
});

test("a request type without terms is unknown, also with 0 requests", () => {
  const missing = ["weight", "itemsPerExtraWeight"];
  for (const given of [terms(), withType("probe", null), withType("probe", undefined), withType("probe", {}), withType("Probe", { weight: 1 })]) {
    for (const requests of [1, 0]) {
      assert.deepEqual(withKind("position", [{ type: "probe", requests }], given).position, {
        ...UNKNOWN,
        reads: [{ type: "probe", requests, itemsPerRequest: null, weightPerRequest: null, weight: null, missing }],
      });
    }
  }
  // Without any request types, each read lacks both of its terms.
  for (const given of [without(terms(), "requestTypes"), { ...terms(), requestTypes: null }, { ...terms(), requestTypes: {} }]) {
    const result = budget(known(), given);
    for (const kind of KINDS) {
      assert.equal(result[kind].state, "unknown");
      assert.ok(result[kind].reads?.every((read) => read.weight === null && read.missing.join() === missing.join()));
    }
    assert.deepEqual(result.total, UNKNOWN);
  }
});

test("a gap in one kind leaves the other kinds alone and the total unknown", () => {
  for (const kind of KINDS) {
    for (const reads of [[{ type: "probe", requests: 0 }], undefined, null]) {
      const result = withKind(kind, reads);
      assert.deepEqual(result.total, UNKNOWN);
      for (const other of KINDS) {
        if (other === kind) assert.equal(result[other].state, "unknown");
        else assert.deepEqual(result[other], KNOWN_ESTIMATES[other]);
      }
    }
  }
  // A misspelt kind counts as missing.
  for (const reads of [{}, { market: null, position: undefined }, { markets: known().market, Funding: known().funding }]) {
    assert.deepEqual(budget(reads), { ...KNOWN_BUDGET, market: NO_READS, position: NO_READS, funding: NO_READS, total: UNKNOWN });
  }
  const { market, position, funding } = known();
  const moved = budget({ market: position, position: funding, funding: market });
  assert.deepEqual([moved.market, moved.position, moved.funding],
    [KNOWN_ESTIMATES.position, KNOWN_ESTIMATES.funding, KNOWN_ESTIMATES.market]);
});

test("the extra weight counts every started block of items, for each request apart", () => {
  // No other kind is given, so a large weight has no total to overflow.
  const perRequest = (items: number, itemsPerExtraWeight: number) =>
    budget({ funding: [{ type: "probe", requests: 1, itemsPerRequest: items }] }, withType("probe", { weight: 0, itemsPerExtraWeight })).funding.weight;
  for (const block of [1, 2, 7, 20, 60]) {
    // A slow count beside the formula: each block adds 1 at its first item.
    let started = 0;
    assert.equal(perRequest(0, block), 0);
    for (let items = 1; items <= 130; items += 1) {
      if ((items - 1) % block === 0) started += 1;
      assert.equal(perRequest(items, block), started, items + " items by " + block);
    }
  }
  // The largest counts stay exact: 2^53 - 1 = 3 * 3,002,399,751,580,330 + 1.
  assert.equal(perRequest(MAX, 1), MAX);
  assert.equal(perRequest(MAX, 3), 3_002_399_751_580_331);
  assert.equal(perRequest(MAX - 1, 3), 3_002_399_751_580_330);
  assert.equal(perRequest(1, MAX), 1);
  // Two replies of 21 items start four blocks. One pool of 42 items would start three.
  const twice = withKind("funding", [{ type: "fundingHistory", requests: 2, itemsPerRequest: 21 }]).funding;
  assert.equal(twice.weight, 2 * (20 + 2));
});

test("a type may come twice with replies of different sizes", () => {
  const reads = [{ type: "fundingHistory", requests: 1, itemsPerRequest: 500 }, { type: "fundingHistory", requests: 1, itemsPerRequest: 24 }];
  assert.deepEqual(withKind("funding", reads).funding, {
    state: "estimated", weight: 67, reads: [cost("fundingHistory", 1, 500, 45, 45), cost("fundingHistory", 1, 24, 22, 22)],
  });
});

test("a weight of 0 and 0 requests are known values, and negative zero is plain zero", () => {
  const given = withType("free", { weight: -0, itemsPerExtraWeight: 20 });
  // Strict deepEqual tells -0 from 0.
  const result = budget({
    market: [{ type: "free", requests: 5, itemsPerRequest: -0 }],
    position: [{ type: "clearinghouseState", requests: -0 }],
    funding: [{ type: "fundingHistory", requests: 0, itemsPerRequest: 500 }],
  }, given);
  assert.deepEqual(result, {
    ...KNOWN_BUDGET,
    market: { state: "estimated", weight: 0, reads: [cost("free", 5, 0, 0, 0)] },
    position: { state: "estimated", weight: 0, reads: [cost("clearinghouseState", 0, null, 2, 0)] },
    funding: { state: "estimated", weight: 0, reads: [cost("fundingHistory", 0, 500, 45, 0)] },
    total: { state: "estimated", weight: 0 },
  });
});

test("an estimate is exact up to the safe integer limit and refused above it", () => {
  const refusal = (what: string) => ({ name: "RangeError", message: what + ": weight exceeds the safe integer range" });
  const given = terms();
  given.requestTypes.unit = { weight: 1, itemsPerExtraWeight: "none" };
  given.requestTypes.big = { weight: 6_361, itemsPerExtraWeight: "none" };
  given.requestTypes.full = { weight: MAX, itemsPerExtraWeight: 20 };
  for (const kind of KINDS) {
    const others = Object.fromEntries(KINDS.map((name) => [name, [{ type: "unit", requests: 0 }]]));
    const weigh = (...reads: unknown[]) => budget({ ...others, [kind]: reads }, given);
    // 2^53 - 1 = 6,361 * 1,416,003,655,831. One more request no longer fits.
    assert.equal(weigh({ type: "big", requests: 1_416_003_655_831 })[kind].weight, MAX);
    assert.throws(() => weigh({ type: "big", requests: 1_416_003_655_832 }), refusal(kind + " reads[0]"));
    // The extra for the reply.
    assert.equal(weigh({ type: "full", requests: 1, itemsPerRequest: 0 })[kind].weight, MAX);
    assert.throws(() => weigh({ type: "full", requests: 0, itemsPerRequest: 1 }), refusal(kind + " reads[0]"));
    // The sum of two reads that each fit.
    assert.equal(weigh({ type: "unit", requests: MAX - 2 }, { type: "l2Book", requests: 1 })[kind].weight, MAX);
    assert.throws(() => weigh({ type: "unit", requests: MAX - 1 }, { type: "l2Book", requests: 1 }), refusal(kind + " reads"));
  }
  // The sum of three kinds that each fit.
  const unit = (requests: number) => [{ type: "unit", requests }];
  assert.equal(budget({ market: unit(MAX - 2), position: unit(1), funding: unit(1) }, given).total.weight, MAX);
  assert.throws(() => budget({ market: unit(MAX - 1), position: unit(1), funding: unit(1) }, given), refusal("total"));
});

test("terms of another network are refused", () => {
  for (const network of [undefined, null, "mainnet", "Testnet", "testnet ", "", "devnet", true, ["testnet"]]) {
    assert.throws(() => budget(known(), { ...terms(), network }),
      { name: "RangeError", message: "Hyperliquid read terms must name the testnet" });
  }
});

test("terms without a plain date are refused", () => {
  for (const checkedOn of [undefined, null, 20_270_102, "", "2 Jan 2027", "2027-01-02\n", "2027-13-01", "2027-00-01", "2027-01-32", "2027-01-00", ["2027-01-02"]]) {
    assert.throws(() => budget(known(), { ...terms(), checkedOn }),
      { name: "TypeError", message: "Hyperliquid read terms must say when they were checked, as YYYY-MM-DD" });
  }
});

test("a malformed count is refused by name, in the terms and in a read", () => {
  for (const value of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, MAX + 1, "3", "", 3n, true, false, [3], { valueOf: () => 3 }]) {
    const refusal = (what: string) => ({ name: "RangeError", message: what + COUNT });
    for (const field of ["weight", "itemsPerExtraWeight"]) {
      // The type is in no read: the terms are checked anyway.
      const given = withType("unused", { weight: 1, itemsPerExtraWeight: 1, [field]: value });
      assert.throws(() => budget(known(), given), refusal("terms of unused " + field));
    }
    for (const kind of KINDS) {
      for (const field of ["requests", "itemsPerRequest"]) {
        // Beside a gap, and where the terms do not ask for the field.
        const reads = [{ type: "probe" }, { type: "l2Book", requests: 1, itemsPerRequest: 1, [field]: value }];
        assert.throws(() => withKind(kind, reads), refusal(kind + " reads[1] " + field));
      }
    }
  }
  for (const word of ["None", "none ", "0"]) {
    assert.throws(() => budget(known(), withType("unused", { weight: 1, itemsPerExtraWeight: word })), RangeError);
  }
  for (const zero of [0, -0]) {
    assert.throws(() => budget(known(), withType("unused", { weight: 1, itemsPerExtraWeight: zero })),
      { name: "RangeError", message: 'terms of unused itemsPerExtraWeight must be above 0, or "none"' });
  }
});

test("a malformed name, read or list is refused by name", () => {
  class Read { type = "l2Book"; requests = 1; }
  for (const kind of KINDS) {
    for (const type of [undefined, null, 3, "", " ", " l2Book", "l2Book\n", "l2\u0000Book", "l2\u0085Book", ["l2Book"]]) {
      assert.throws(() => withKind(kind, [{ type: "l2Book" }, { type, requests: 1 }]), { name: "TypeError", message: kind + " reads[1] type" + NAME });
    }
    for (const read of [undefined, null, "l2Book", 1, [], new Read()]) {
      assert.throws(() => withKind(kind, [read]), { name: "TypeError", message: kind + " reads[0] must be a plain object" });
    }
    for (const reads of ["l2Book", 0, false, {}, { length: 0 }, { 0: { type: "l2Book", requests: 1 }, length: 1 }]) {
      assert.throws(() => withKind(kind, reads), { name: "TypeError", message: kind + " reads must be an array" });
    }
    // An empty list would add up to 0.
    assert.throws(() => withKind(kind, []), { name: "RangeError", message: kind + " reads are empty: leave them out when they are not known" });
    const sparse = [{ type: "l2Book", requests: 1 }];
    sparse[2] = { type: "l2Book", requests: 1 };
    assert.throws(() => withKind(kind, sparse), { name: "TypeError", message: kind + " reads[1] must be a plain object" });
  }
  for (const value of [undefined, null, "market", [], [known()]]) {
    assert.throws(() => budget(value), { name: "TypeError", message: "Hyperliquid read plans must be a plain object" });
  }
  for (const value of [null, "testnet", [], [terms()]]) {
    assert.throws(() => budget(known(), value), { name: "TypeError", message: "Hyperliquid read terms must be a plain object" });
  }
  for (const requestTypes of ["l2Book", [], 2]) {
    assert.throws(() => budget(known(), { ...terms(), requestTypes }), { name: "TypeError", message: "Hyperliquid request types must be a plain object" });
  }
  for (const supplied of [2, "none", [], false]) {
    assert.throws(() => budget(known(), withType("unused", supplied)), { name: "TypeError", message: "terms of unused must be a plain object" });
  }
  assert.throws(() => budget(known(), withType(" l2Book", { weight: 2 })), { name: "TypeError", message: "Hyperliquid request types: each key" + NAME });
});

test("an inherited value never fills in a missing term", () => {
  // Names that every object inherits are request types without terms.
  for (const type of ["toString", "constructor", "__proto__"]) {
    assert.deepEqual(withKind("market", [{ type, requests: 1 }]).market.reads?.[0]?.missing, ["weight", "itemsPerExtraWeight"]);
  }
  // As an own key, as parsed JSON can have it, such a name does have its terms.
  const own = JSON.parse('{ "__proto__": { "weight": 3, "itemsPerExtraWeight": "none" } }');
  assert.equal(withKind("market", [{ type: "__proto__", requests: 2 }], { ...terms(), requestTypes: own }).market.weight, 6);

  const polluted = Object.prototype as unknown as Record<string, unknown>;
  const planted = {
    funding: known().funding, requests: 1, itemsPerRequest: 1, weight: 1, itemsPerExtraWeight: 1, probe: { weight: 1, itemsPerExtraWeight: "none" },
  };
  try {
    Object.assign(polluted, planted);
    const result = budget({ market: [{ type: "probe" }], position: [{ type: "fundingHistory" }] }, withType("bare", {}));
    assert.deepEqual(result.market.reads?.[0]?.missing, ["weight", "itemsPerExtraWeight", "requests"]);
    assert.deepEqual(result.position.reads?.[0]?.missing, ["requests", "itemsPerRequest"]);
    assert.deepEqual([result.market.weight, result.position.weight, result.funding, result.total], [null, null, NO_READS, UNKNOWN]);
  } finally {
    for (const name of Object.keys(planted)) delete polluted[name];
  }
});

test("each supplied field is read once, so a getter cannot change a checked value", () => {
  const seen: string[] = [];
  /** An object whose fields give their value on the first read and NaN on every later one. */
  const once = (path: string, fields: object) => Object.defineProperties({}, Object.fromEntries(
    Object.entries(fields).map(([name, value]) => [name, {
      enumerable: true,
      get: () => {
        const first = !seen.includes(path + name);
        seen.push(path + name);
        return first ? value : Number.NaN;
      },
    }])));
  // Both kinds use this type. Its terms are still read once.
  const requestTypes = once("types.", { shared: once("shared.", { weight: 20, itemsPerExtraWeight: 20 }) });
  const read = (path: string) => once(path, { type: "shared", requests: 2, itemsPerRequest: 30 });
  const plans = once("plans.", { market: [read("market0."), read("market1.")], position: null, funding: [read("funding0.")] });
  const result = budget(plans, once("terms.", { ...terms(), requestTypes }));
  const line = cost("shared", 2, 30, 22, 44);
  assert.deepEqual(result, {
    ...KNOWN_BUDGET,
    market: { state: "estimated", weight: 88, reads: [line, line] },
    position: NO_READS,
    funding: { state: "estimated", weight: 44, reads: [line] },
    total: UNKNOWN,
  });
  assert.deepEqual([...seen].sort(), [
    "funding0.itemsPerRequest", "funding0.requests", "funding0.type",
    "market0.itemsPerRequest", "market0.requests", "market0.type",
    "market1.itemsPerRequest", "market1.requests", "market1.type",
    "plans.funding", "plans.market", "plans.position",
    "shared.itemsPerExtraWeight", "shared.weight",
    "terms.checkedOn", "terms.network", "terms.requestTypes",
    "types.shared",
  ]);
});

test("a list cannot hide or add reads through its own iterator or methods", () => {
  const reads = Object.assign(known().market, {
    [Symbol.iterator]: function* () { yield { type: "l2Book", requests: 0 }; },
    map: () => [],
    filter: () => [],
    reduce: () => 0,
  });
  assert.deepEqual(withKind("market", reads).market, KNOWN_ESTIMATES.market);
});

test("the result is a frozen copy that later edits cannot change", () => {
  const [given, reads] = [terms(), known()];
  const result = budget(reads, given);
  assert.deepEqual([given, reads], [terms(), known()]);
  given.requestTypes.l2Book = { weight: 99, itemsPerExtraWeight: "none" };
  reads.market[0]!.requests = 99;
  reads.funding.pop();
  assert.deepEqual(result, KNOWN_BUDGET);

  const gaps = budget({ market: [{ type: "probe" }] });
  for (const value of [result, gaps]) {
    const lists = KINDS.flatMap((kind) => [value[kind], value[kind].reads, ...(value[kind].reads ?? []).flatMap((read) => [read, read.missing])]);
    for (const part of [value, value.total, ...lists]) assert.ok(Object.isFrozen(part));
  }
});

test("the preview works without any host access, so it cannot sign, send or pay", () => {
  const compiled = ts.transpileModule(
    readFileSync(new URL("../src/hl-read-budget.js", import.meta.url), "utf8"),
    { compilerOptions: { module: ts.ModuleKind.CommonJS } },
  ).outputText;
  // A bare context has no network, files, keys or timers. Code that reached for one would throw.
  const bare = createContext({ given: JSON.stringify({ terms: terms(), reads: known() }) });
  for (const name of ["process", "fetch", "crypto", "setTimeout", "XMLHttpRequest", "WebSocket", "require"]) {
    assert.equal(runInContext("typeof " + name, bare), "undefined", name);
  }
  // Without `require`, the module can load no other module either.
  runInContext("var preview = {}; ((exports) => {" + compiled + "\n})(preview);", bare);
  assert.equal(runInContext("Object.keys(preview).join()", bare), "hlReadBudget");
  const result: unknown = runInContext(
    "given = JSON.parse(given); JSON.stringify(preview.hlReadBudget(given.terms, given.reads))", bare);
  assert.deepEqual(JSON.parse(String(result)), KNOWN_BUDGET);
});
