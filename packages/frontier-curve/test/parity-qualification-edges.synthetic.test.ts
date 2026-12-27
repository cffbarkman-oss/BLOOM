import assert from "node:assert/strict";
import test from "node:test";
import { runSynthetic, type SyntheticEntry } from "../src/corpus.js";
import { paths, type Effect, type Path } from "../src/model.synthetic.js";
import { compareTrade } from "../src/parity.synthetic.js";
import { venueConfigurations } from "../src/qualification.synthetic.js";
import { rational } from "../src/rational.js";
import { preferred } from "./fixtures/f1.synthetic.js";

const Q = 1n << 64n;
const U = Q - 1n;

// Both policies move from (12, 12) to (8, 18).
// The DBC price root moves exactly from Q to 3Q/2. Scale beyond safe integers.
const unit = 1n << 53n;
function trade(path: Path, side: "buy" | "sell") {
  const opening = {
    base: 12n * unit, quote: 12n * unit, sqrt: Q, liquidity: 12n * unit * Q,
    inventory: 6n * unit, raised: 0n, threshold: 12n * unit, migrationBase: 3n * unit, migrated: false,
  };
  const bought = {
    ...opening, base: 8n * unit, quote: 18n * unit, sqrt: path === "dbc-damm" ? 3n * Q / 2n : Q,
    inventory: 2n * unit, raised: 6n * unit,
  };
  const buy = side === "buy";
  const debit = (buy ? 6n : 4n) * unit;
  const receipt = (buy ? 4n : 6n) * unit;
  const instruction = { kind: "trade", side, mode: buy ? "exact-out" : "bounded-exact-in", cap: debit, target: receipt } as const;
  return {
    id: `synthetic-${path}-${side}`, path, lane: "synthetic", profile: "test", synthetic: true, source: "scripted-mock",
    ideal: { sale: 6n * unit, netBase: 3n * unit, netQuote: 12n * unit },
    pre: buy ? opening : bought, instruction,
    observed: { status: "fill", debit, receipt, unused: 0n, baseFee: 0n, quoteFee: 0n,
      successorBase: 0n, successorQuote: 0n, post: buy ? bought : opening },
  } satisfies SyntheticEntry;
}

test("compareTrade preserves signed unit differences above safe integer precision", () => {
  const zero = { units: 0n, sign: "zero" };
  for (const path of paths) for (const side of ["buy", "sell"] as const) {
    const entry = trade(path, side);
    const ix = structuredClone(entry.instruction);
    const { debit, receipt } = entry.observed;
    for (const field of ["debit", "receipt"] as const) {
      for (const [units, sign] of [[-1n, "negative"], [0n, "zero"], [1n, "positive"]] as const) {
        const prediction = structuredClone(entry.observed);
        prediction[field] += units;
        const before = structuredClone({ entry, ix, prediction });
        const result = compareTrade(entry, ix, prediction);
        const label = `${entry.id} ${field} ${units}`;
        assert.deepEqual(result.adapter, { path, status: "fill", debit: prediction.debit, receipt: prediction.receipt }, label);
        for (const engine of [result.engineR, result.engineI]) {
          assert.equal(engine.status, "fill", label);
          assert.deepEqual([engine.debit, engine.receipt], [debit, receipt], label);
        }
        const expected = { debit: zero, receipt: zero, [field]: { units, sign } };
        assert.deepEqual(result.adapterMinusEngineR, expected, label);
        assert.deepEqual(result.adapterMinusEngineI, expected, label);
        assert.deepEqual(result.engineIMinusEngineR, { debit: zero, receipt: zero }, label);
        assert.deepEqual(compareTrade(entry, ix, prediction), result, label);
        assert.deepEqual({ entry, ix, prediction }, before, label);
      }
    }
  }
});

test("compareTrade distinguishes unavailable comparisons from exact agreement", () => {
  for (const path of paths) {
    const entry = trade(path, "buy");
    const { instruction: ix, observed } = entry;
    const rejected = compareTrade(entry, ix, { ...observed, status: "limit" });
    assert.equal(rejected.adapter.status, "limit");
    assert.equal(rejected.engineR.status, "fill");
    assert.equal(rejected.engineI.status, "fill");
    assert.equal(rejected.adapterMinusEngineR, null);
    assert.equal(rejected.adapterMinusEngineI, null);

    for (const invalid of [
      { ...entry, pre: { ...entry.pre, migrated: true } },
      { ...entry, instruction: { ...ix, cap: -1n } },
      { ...entry, instruction: { ...ix, cap: U + 1n } },
      { ...entry, instruction: { ...ix, target: -1n } },
      { ...entry, instruction: { ...ix, target: U + 1n } },
    ]) {
      const result = compareTrade(invalid, invalid.instruction, observed);
      assert.equal(result.engineR.status, "outside-fixture-domain");
      assert.equal(result.engineI.status, "outside-fixture-domain");
      assert.equal(result.adapterMinusEngineR, null);
      assert.equal(result.adapterMinusEngineI, null);
      assert.equal(result.engineIMinusEngineR, null);
    }
    const overstocked = { ...entry, pre: { ...entry.pre, inventory: entry.ideal.sale + 1n } };
    assert.throws(() => compareTrade(overstocked, ix, observed), /invalid state/);
    // @ts-expect-error a decimal string cannot enter bigint subtraction
    assert.throws(() => compareTrade(entry, ix, { ...observed, receipt: String(observed.receipt) }), TypeError);
  }
});

// compareTrade reports amounts. The corpus checks the entire effect.
test("runSynthetic rejects isolated fee, reserve and transition discrepancies", () => {
  for (const path of paths) for (const side of ["buy", "sell"] as const) {
    const entry = trade(path, side);
    const { observed, id } = entry;
    const clean = runSynthetic(path, [entry]);
    assert.deepEqual(clean.failures, []);
    assert.equal(clean.trades.length, 1);
    assert.deepEqual(clean.comparisons, [compareTrade(entry, entry.instruction, observed)]);
    function rejects(effect: Effect, field: string, expected: bigint | boolean, actual: bigint | boolean) {
      const report = runSynthetic(path, [{ ...entry, observed: effect }]);
      assert.equal(report.verdict, "synthetic-fail");
      assert.deepEqual(report.failures, [{ id, field, expected: String(expected), observed: String(actual) }]);
      assert.deepEqual(report.trades, []);
      assert.deepEqual(report.comparisons, clean.comparisons);
    }
    for (const key of ["debit", "receipt", "baseFee", "quoteFee"] as const) {
      const value = observed[key] + 1n;
      rejects({ ...observed, [key]: value }, key, observed[key], value);
    }
    const { post } = observed;
    for (const key of ["base", "quote", "inventory", "raised", "sqrt", "liquidity"] as const) {
      const value = post[key] + 1n;
      rejects({ ...observed, post: { ...post, [key]: value } }, "post." + key, post[key], value);
    }
    rejects({ ...observed, post: { ...post, migrated: true } }, "post.migrated", false, true);
  }
});

test("runSynthetic refuses malformed inputs before crediting a fill", () => {
  for (const path of paths) {
    const entry = trade(path, "buy");
    const run = (change: Partial<SyntheticEntry>) => runSynthetic(path, [{ ...entry, ...change }]);
    assert.throws(() => run({ pre: { ...entry.pre, raised: -1n } }), /Invalid synthetic provider state/);
    assert.throws(() => run({ ideal: { ...entry.ideal, netQuote: 0n } }), /Invalid ideal calibration/);
    // @ts-expect-error the minimum receipt is mandatory
    assert.throws(() => run({ instruction: { ...entry.instruction, target: undefined } }), /Invalid synthetic instruction/);
    const observed = { ...entry.observed, extraFee: 1n };
    assert.throws(() => run({ observed }), /Unexpected observation fields/);
  }
});

function config(sale: bigint, pool: bigint, target: bigint) {
  return {
    ...structuredClone(preferred.params),
    maxSupply: sale + pool, saleInventory: sale, netPoolTokens: pool, grossPoolTokens: pool, netQuoteTarget: target,
    openingPrice: rational(pool * target, sale * sale), terminalPrice: rational(target, pool),
  };
}

test("venueConfigurations binds each venue to an independent disclosure", () => {
  assert.deepEqual(Object.keys(venueConfigurations).sort(), ["dbc-damm", "launchlab-cpmm"]);
  assert.deepEqual([...paths].sort(), Object.keys(venueConfigurations).sort());
  for (const path of paths) {
    const qualify = venueConfigurations[path];
    const params = config(6n, 3n, 12n);
    const before = structuredClone(params);
    const preview = qualify(params);
    const fields = path === "dbc-damm" ? { sqrt: Q, liquidity: 12n * Q } : { base: 12n, quote: 12n };
    const reserves = { x: rational(12n), y: rational(12n) };
    assert.deepEqual(preview, { admitted: false, disclosure: {
      synthetic: true, profile: "test", path, params: before, fields, ideal: reserves, effective: reserves,
      difference: { token: rational(0n), quote: rational(0n), priceCrossProduct: rational(0n) },
    } });
    const record = preview.disclosure;
    const supplied = structuredClone(record);
    const accepted = qualify(params, supplied);
    assert.deepEqual(accepted, { admitted: true, disclosure: record });
    assert.notEqual(accepted.disclosure.fields, supplied.fields);
    for (const key of ["feeRates", "quoteAsset", "openingPrice", "terminalPrice"] as const) {
      assert.notEqual(record.params[key], params[key]);
      assert.notEqual(accepted.disclosure.params[key], supplied.params[key]);
    }
    for (const [key, value] of Object.entries(fields)) {
      const altered = { ...record, fields: { ...fields, [key]: value + 1n } };
      assert.deepEqual(qualify(params, altered), preview, `${path} ${key}`);
    }
    assert.deepEqual(qualify(params, { ...record, synthetic: false }), preview);
    assert.deepEqual(qualify(params, { ...record, profile: "devnet" }), preview);
    assert.deepEqual(params, before);
    assert.deepEqual(supplied, record);
    if (supplied.fields.base !== undefined) supplied.fields.base++;
    else supplied.fields.liquidity++;
    assert.deepEqual(accepted.disclosure, record);
    assert.deepEqual(qualify(params, supplied), preview);
  }
});

test("both venues enforce allocation widths and configuration bounds", () => {
  for (const path of paths) {
    const qualify = venueConfigurations[path];
    const params = config(U - 1n, 1n, 1n);
    // floor(S²/(S-1)) = U. The DBC root is exactly one after flooring.
    const { disclosure } = qualify(params);
    assert.deepEqual(disclosure.fields, path === "dbc-damm" ? { sqrt: 1n, liquidity: U } : { base: U, quote: 1n });
    assert.equal(qualify(params, disclosure).admitted, true);
    assert.throws(() => qualify({ ...params, maxSupply: U + 1n, teamTokens: 1n }), /allocation outside u64/);
    const high = config(2n, 1n, U);
    assert.equal(qualify(high, qualify(high).disclosure).admitted, true);
    assert.throws(() => qualify(config(2n, 1n, U + 1n)), /allocation outside u64/);
    assert.throws(() => qualify({ ...params, quoteAsset: { assetId: " ", decimals: 0 } }), /invalid configuration/);
    for (const decimals of [-1, 256, 1.5]) {
      assert.throws(() => qualify({ ...params, tokenDecimals: decimals }), /invalid configuration/);
      assert.throws(() => qualify({ ...params, quoteAsset: { ...params.quoteAsset, decimals } }), /invalid configuration/);
    }
    assert.throws(() => qualify({ ...params, feeRates: { ...params.feeRates, poolBps: -1 } }), /invalid fee component/);
    assert.throws(() => qualify({ ...params, teamTokens: -1n, maxSupply: U - 1n }), /infeasible allocation/);
  }
});

test("venue encodings reject overflow even within valid allocation widths", () => {
  const launch = venueConfigurations["launchlab-cpmm"];
  // S=2B gives (2S, R). S=3 and B=2 give (9, 2R).
  assert.deepEqual(launch(config(2n, 1n, U)).disclosure.fields, { base: 4n, quote: U });
  assert.throws(() => launch(config(Q / 2n, Q / 4n, 1n)), /LaunchLab reserve outside u64/);
  assert.throws(() => launch(config(3n, 2n, Q / 2n)), /LaunchLab reserve outside u64/);

  const dbc = venueConfigurations["dbc-damm"];
  // x = 2Q and y = 3R. The next R gives sqrt = Q/2 and liquidity = 2^128.
  const interval = (target: bigint) => config(Q / 2n, 3n * Q / 8n, target);
  const sqrt = Q / 2n - 2n;
  assert.deepEqual(dbc(interval(Q / 6n)).disclosure.fields, { sqrt, liquidity: 2n * Q * sqrt });
  assert.throws(() => dbc(interval(Q / 6n + 1n)), /DBC interval outside positive u128/);
});
