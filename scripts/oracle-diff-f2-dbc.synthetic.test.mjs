import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import test from "node:test";
import { dbcBoundaryVectors, dbcExample } from "../docs/oracles/staged/dist/src/f2-dbc-vectors.synthetic.js";
import { runDbcDiff } from "./oracle-diff-f2-dbc.mjs";

const report = new URL("../docs/oracles/f2-diffs.synthetic.json", import.meta.url);
const originalReport = readFileSync(report, "utf8");
const originalModified = statSync(report, { bigint: true }).mtimeNs;
const originalVectors = structuredClone(dbcBoundaryVectors);
const Q = 1n << 64n;
const zeroFee = { side: "input-quote", numerator: 0n, referralEligible: false, rate: "static" };
const vector = (id, changes) => ({ id, synthetic: true, input: dbcExample({ fee: zeroFee, ...changes }) });
const tagged = value => ({ $bigint: value.toString() });

async function withProfile(profile, run = runDbcDiff) {
  const previous = process.env.BARK_FRONTIER_PROFILE;
  try {
    if (profile === undefined) delete process.env.BARK_FRONTIER_PROFILE;
    else process.env.BARK_FRONTIER_PROFILE = profile;
    return await run();
  } finally {
    if (previous === undefined) delete process.env.BARK_FRONTIER_PROFILE;
    else process.env.BARK_FRONTIER_PROFILE = previous;
  }
}

function refusal(input) {
  return {
    status: "refused", debit: tagged(0n), receipt: tagged(0n), unused: tagged(input.maxDebit),
    curveInput: tagged(0n), grossBase: tagged(0n), sqrt: tagged(input.sqrtPrice),
    inventory: tagged(input.remainingSale), raised: tagged(input.realQuote),
  };
}

function assertUnavailable(row, reason) {
  assert.deepEqual(row.implementation, { status: "unavailable", reason }, row.id);
  assert.equal(row.verdict, "disagree", row.id);
}

test("DBC checks the exact profile before and after adapter import", async () => {
  const error = { name: "Error", message: "F2 oracle comparisons require the synthetic test profile" };
  await assert.rejects(withProfile("devnet"), error);
  await withProfile(undefined);
  for (const profile of ["", " ", " test", "test ", "test\n", "TEST", "Test", "undefined",
    "localnet", "devnet", "mainnet", "production", "unknown"]) {
    await assert.rejects(withProfile(profile), error, JSON.stringify(profile));
  }
});

test("DBC reproduces the committed rows without changing either fixture", async () => {
  const expected = JSON.parse(originalReport).filter(row => row.id.startsWith("f2.dbc."));
  assert.equal(expected.length, 200);
  assert.deepEqual(expected.map(row => row.id), originalVectors.map(vector => vector.id));
  for (const profile of [undefined, "test", "test"]) {
    const rows = await withProfile(profile);
    assert.deepEqual(rows, expected);
    assert.deepEqual(dbcBoundaryVectors, originalVectors);
    assert.equal(readFileSync(report, "utf8"), originalReport);
    assert.equal(statSync(report, { bigint: true }).mtimeNs, originalModified);
  }
});

test("DBC preserves refusal balances and reports every unsupported fee", async () => {
  const rows = await withProfile("test");
  assert.equal(rows.length, dbcBoundaryVectors.length);
  let blocked = 0, unavailable = 0, priceDifferences = 0;
  for (const [index, { id, input, expected }] of dbcBoundaryVectors.entries()) {
    const row = rows[index];
    assert.equal(row.id, id);
    assert.equal(row.synthetic, true, id);
    if (expected.status === "blocked") {
      blocked++;
      assert.deepEqual(row.oracle, refusal(input), id);
    } else {
      assert.equal(row.oracle.status, "fill", id);
      assert.deepEqual(row.oracle.debit, tagged(expected.walletDebit), id);
      assert.deepEqual(row.oracle.unused, tagged(expected.unusedCap), id);
      assert.deepEqual(row.oracle.curveInput, tagged(expected.curveInput), id);
      assert.deepEqual(row.oracle.grossBase, tagged(expected.grossBase), id);
    }
    if (input.fee.numerator !== 0n) {
      unavailable++;
      assertUnavailable(row, "zero-trade-fee-only");
    } else if (input.mode === "partial" && expected.graduationCandidate) {
      // These caps round up by half a quote unit. Only the adapter advances past the boundary.
      priceDifferences++;
      assert.equal(row.verdict, "disagree", id);
      assert.deepEqual(row.oracle.sqrt, tagged(input.migrationSqrtPrice), id);
      const excess = Q * Q / (2n * input.segments[0].liquidity);
      assert.deepEqual(row.implementation, { ...row.oracle, sqrt: tagged(input.migrationSqrtPrice + excess) }, id);
    } else {
      assert.deepEqual(row.implementation, row.oracle, id);
      assert.equal(row.verdict, "agree", id);
    }
  }
  assert.deepEqual({ blocked, unavailable, priceDifferences }, { blocked: 42, unavailable: 100, priceDifferences: 40 });
});

test("DBC refusals return the full cap at a nonzero opening balance", async () => {
  const opening = {
    sqrtPrice: 2n * Q, migrationSqrtPrice: 4n * Q,
    segments: [{ endSqrtPrice: 4n * Q, liquidity: 24n * Q }],
    realQuote: 7n, quoteThreshold: 55n,
  };
  const vectors = [
    vector("crossing", { ...opening, mode: "exact-in", maxDebit: Q - 1n }),
    vector("short-cap", { ...opening, mode: "exact-out", targetNetReceipt: 6n, maxDebit: 47n }),
    vector("minimum", { ...opening, minimumReceipt: 7n, maxDebit: 48n }),
  ];
  const rows = await withProfile("test", () => runDbcDiff(vectors));
  assert.deepEqual(rows.map(row => row.id), vectors.map(v => v.id));
  for (const [i, { id, input }] of vectors.entries()) {
    assert.deepEqual(rows[i].oracle, refusal(input), id);
    assert.deepEqual(rows[i].implementation, refusal(input), id);
    assert.equal(rows[i].verdict, "agree", id);
  }
});

test("DBC keeps unsupported requests out of adapter prediction", async t => {
  const cases = [
    ["fee", { fee: { ...zeroFee, numerator: 1n } }, "zero-trade-fee-only", "fill"],
    ["referral", { fee: { ...zeroFee, referralEligible: true } }, "zero-trade-fee-only", "fill"],
    ["missing-fee", { fee: null }, "zero-trade-fee-only", "refused"],
    ["variable", { fee: { ...zeroFee, rate: "dynamic" } }, "zero-trade-fee-only", "refused"],
    ["extensions", { transferExtensions: "present" }, "zero-trade-fee-only", "refused"],
    ["unknown-extensions", { transferExtensions: "unknown" }, "zero-trade-fee-only", "refused"],
    ["two-segments", { segments: [
      { endSqrtPrice: 3n * Q / 2n, liquidity: 12n * Q },
      { endSqrtPrice: 2n * Q, liquidity: 12n * Q },
    ] }, "one-segment-only", "fill"],
    ["no-segments", { segments: [] }, "one-segment-only", "refused"],
    ["array-like", { segments: { 0: dbcExample().segments[0], length: 1 }, minimumReceipt: 7n },
      "one-segment-only", "refused"],
    // Virtual reserves (base, quote) are (32/3, 24) and (26, 13/2).
    ["fractional-base", { sqrtPrice: 3n * Q / 2n, maxDebit: 4n,
      segments: [{ endSqrtPrice: 2n * Q, liquidity: 16n * Q }] }, "fractional-virtual-reserves", "fill"],
    ["fractional-quote", { sqrtPrice: Q / 2n, maxDebit: 1n,
      segments: [{ endSqrtPrice: 2n * Q, liquidity: 13n * Q }] }, "fractional-virtual-reserves", "fill"],
  ];
  await withProfile("test", async () => {
    const { adapters } = await import("../packages/frontier-curve/dist/src/model.synthetic.js");
    const predict = t.mock.method(adapters["dbc-damm"], "predict");
    const vectors = cases.map(([id, changes]) => vector(id, changes));
    const rows = await runDbcDiff(vectors);
    assert.deepEqual(rows.map(row => row.id), vectors.map(v => v.id));
    for (const [i, [id, , reason, status]] of cases.entries()) {
      assert.equal(rows[i].oracle.status, status, id);
      assertUnavailable(rows[i], reason);
    }
    assert.equal(predict.mock.callCount(), 0);
    const [control] = await runDbcDiff([vector("known-zero", { fee: { ...zeroFee, side: "output-base" } })]);
    assert.equal(predict.mock.callCount(), 1);
    assert.equal(control.implementation.status, "fill");
    assert.equal(control.verdict, "agree");
  });
});

test("DBC cannot turn missing fee evidence into matching refusals", async () => {
  const vectors = [
    vector("missing-referral", { fee: { side: "input-quote", numerator: 0n, rate: "static" }, minimumReceipt: 7n }),
    vector("numeric-referral", { fee: { ...zeroFee, referralEligible: 0 }, minimumReceipt: 7n }),
    vector("unknown-side", { fee: { ...zeroFee, side: "unknown" }, minimumReceipt: 7n }),
  ];
  const rows = await withProfile("test", () => runDbcDiff(vectors));
  assert.deepEqual(rows.map(row => row.id), vectors.map(v => v.id));
  for (const [i, { input, id }] of vectors.entries()) {
    assert.deepEqual(rows[i].oracle, refusal(input), id);
    assertUnavailable(rows[i], "zero-trade-fee-only");
  }
});

test("DBC rejects unmarked vectors and cannot guess trade modes", async () => {
  await withProfile("test", async () => {
    await assert.rejects(runDbcDiff([{ ...vector("unmarked", {}), synthetic: false }]), /synthetic vector/);
    for (const fields of [{ synthetic: false }, { mode: "unknown" }]) {
      const request = vector("invalid", { ...fields, minimumReceipt: 7n });
      const [row] = await runDbcDiff([request]);
      assert.deepEqual(row.oracle, refusal(request.input));
      assert.deepEqual(row.implementation, { $evaluation: "threw" });
      assert.equal(row.verdict, "disagree");
    }
  });
});
