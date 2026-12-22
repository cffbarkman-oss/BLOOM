import assert from "node:assert/strict";
import test from "node:test";
import type { CurveParams } from "@bark/curve";
import { assessRecorded, runSynthetic, shortfall, type RecordedCandidate, type SyntheticEntry } from "../src/corpus.js";
import { createTestEngine, idealPrice, recalibrate } from "../src/engine.js";
import { adapters, type Instruction } from "../src/model.synthetic.js";
import { compareTrade } from "../src/parity.synthetic.js";
import { ConservativeIntegerPolicy, ExactRationalPolicy, idealOpening } from "../src/policy.js";

// Literal expected fractions, independent of production normalization.
const fraction = (numerator: bigint, denominator = 1n) => ({ numerator, denominator });

function calibration(): CurveParams {
  return {
    maxSupply: 19n, saleInventory: 11n, grossPoolTokens: 6n, netPoolTokens: 4n, teamTokens: 2n,
    netQuoteTarget: 13n, tokenDecimals: 0, quoteAsset: { assetId: "synthetic-quote", decimals: 0 },
    openingPrice: fraction(52n, 121n), terminalPrice: fraction(13n, 4n),
    feeRates: { serviceBps: 0, creatorBps: 0, restrictedSupportBps: 0, poolBps: 0 },
  };
}

test("idealPrice is positive, deterministic and strictly increasing across the entire sale", () => {
  const p = calibration();
  let previous = fraction(0n);
  for (let sold = 0n; sold <= 11n; sold++) {
    const price = idealPrice(p, sold);
    assert.ok(price.numerator > 0n && price.denominator > 0n);
    assert.deepEqual(price, idealPrice(calibration(), sold));
    // Clear the common reserve denominator 7 in k / (x - sold)².
    assert.equal(price.numerator * (121n - 7n * sold) ** 2n, 121n * 52n * price.denominator);
    assert.ok(price.numerator * previous.denominator > previous.numerator * price.denominator);
    previous = price;
  }
  assert.deepEqual(idealPrice(p, 0n), p.openingPrice);
  assert.deepEqual(previous, p.terminalPrice);
});

test("idealPrice distinguishes adjacent sold units above safe integer precision", () => {
  const sale = (1n << 54n) + 1n;
  const p = { ...calibration(), saleInventory: sale, maxSupply: sale + 8n };
  const last = idealPrice(p, sale - 1n);
  // One unit before completion the scaled remaining reserve is 4S + (S - 4).
  assert.equal(last.numerator * (5n * sale - 4n) ** 2n, last.denominator * 52n * sale ** 2n);
  assert.deepEqual(idealPrice(p, sale), fraction(13n, 4n));
});

test("idealPrice rejects one unit beyond either allocation boundary", () => {
  for (const sold of [-1n, 12n]) {
    assert.throws(() => idealPrice(calibration(), sold), { name: "RangeError", message: "sold outside allocation" });
  }
});

test("idealOpening retains both fractions and conservative rounding stays within one unit", () => {
  const ideal = idealOpening(calibration());
  const exact = ExactRationalPolicy.opening(ideal);
  const integer = ConservativeIntegerPolicy.opening(ideal);
  assert.deepEqual(ideal, { x: fraction(121n, 7n), y: fraction(52n, 7n) });
  assert.deepEqual(exact, ideal);
  assert.deepEqual(integer, { x: fraction(17n), y: fraction(8n) });
  const xLoss = ideal.x.numerator - integer.x.numerator * ideal.x.denominator;
  const yGain = integer.y.numerator * ideal.y.denominator - ideal.y.numerator;
  assert.ok(0n < xLoss && xLoss < ideal.x.denominator);
  assert.ok(0n < yGain && yGain < ideal.y.denominator);
});

test("both policies preserve integral reserves at the minimum feasible sale", () => {
  const ideal = idealOpening({ ...calibration(), saleInventory: 5n, maxSupply: 13n });
  for (const policy of [ExactRationalPolicy, ConservativeIntegerPolicy]) {
    assert.deepEqual(policy.opening(ideal), { x: fraction(25n), y: fraction(52n) });
  }
});

test("idealOpening rejects infeasible allocations even when supply balances", () => {
  const p = calibration();
  for (const change of [
    { saleInventory: 4n, maxSupply: 12n }, { saleInventory: 3n, maxSupply: 11n },
    { netPoolTokens: 0n }, { netQuoteTarget: 0n }, { grossPoolTokens: 3n, maxSupply: 16n },
    { teamTokens: -1n, maxSupply: 16n }, { maxSupply: 18n }, { maxSupply: 20n },
  ]) {
    assert.throws(() => idealOpening({ ...p, ...change }), { name: "RangeError", message: "infeasible allocation" });
  }
});

test("recalibrate transfers each deducted token once and preserves the original state", () => {
  const p = calibration();
  assert.deepEqual(recalibrate(p, 0n), calibration());
  const revised = recalibrate(p, 3n);
  assert.deepEqual(revised, {
    ...calibration(), saleInventory: 8n, grossPoolTokens: 9n, openingPrice: fraction(13n, 16n),
  });
  assert.equal(revised.saleInventory + revised.grossPoolTokens + revised.teamTokens, p.maxSupply);
  assert.deepEqual(recalibrate(recalibrate(p, 1n), 2n), revised);
  assert.deepEqual(p, calibration());
});

test("maximum deduction still closes exactly at the original quote target", () => {
  const revised = recalibrate(calibration(), 6n);
  assert.deepEqual(revised, {
    ...calibration(), saleInventory: 5n, grossPoolTokens: 12n, openingPrice: fraction(52n, 25n),
  });
  const engine = createTestEngine(revised, ExactRationalPolicy, "exact-out");
  const fill = engine.quote(engine.opening, "buy", "exact-out", 5n);
  assert.equal(fill.fees.total, 0n);
  assert.equal(fill.amountIn, 13n);
  assert.equal(fill.stateAfter.actualQuoteReserve, 13n);
  assert.equal(fill.stateAfter.tokensSold, 5n);
  assert.deepEqual(engine.spotPrice(fill.stateAfter), fraction(13n, 4n));
});

test("recalibrate refuses negative deductions and exhausted sale headroom", () => {
  const p = calibration();
  assert.throws(() => recalibrate(p, -1n), /negative deduction/);
  for (const deduction of [7n, 8n, 11n]) assert.throws(() => recalibrate(p, deduction), /infeasible allocation/);
  assert.throws(() => recalibrate(p, 12n), { name: "RangeError", message: "sold outside allocation" });
  assert.deepEqual(p, calibration());
});

test("recalibrate recomputes both endpoints and the engine rejects inconsistent prices", () => {
  const p = calibration();
  const revised = recalibrate(p, 3n);
  assert.deepEqual(recalibrate({ ...p, terminalPrice: fraction(1n) }, 3n), revised);
  for (const change of [{ openingPrice: p.openingPrice }, { terminalPrice: fraction(14n, 4n) }]) {
    assert.throws(() => createTestEngine({ ...revised, ...change }, ExactRationalPolicy, "exact-out"),
      /inconsistent price/);
  }
});

const minima = { finalFills: 100, migrations: 20, negatives: 30 };
const empty = { finalFills: 0, migrations: 0, negatives: 0 };

test("shortfall conserves each quota independently below, at and above its minimum", () => {
  for (const finalFills of [0, 99, 100, 101]) {
    for (const migrations of [0, 19, 20, 21]) {
      for (const negatives of [0, 29, 30, 31]) {
        const count = Object.freeze({ finalFills, migrations, negatives });
        const deficit = shortfall(count);
        for (const key of ["finalFills", "migrations", "negatives"] as const) {
          assert.ok(deficit[key] >= 0);
          assert.equal(Math.min(count[key], minima[key]) + deficit[key], minima[key]);
        }
      }
    }
  }
});

// Mock discovery metadata only. No execution evidence.
function candidate(): RecordedCandidate {
  return {
    lane: "recorded", recorded: true, synthetic: false, profile: "devnet", path: "launchlab-cpmm",
    id: "mock-id", program: "mock-program", slot: "7", recordSha256: "mock-digest", classification: "buy",
    provenance: { signature: "mock-id", slot: "7", programId: "mock-program", capturedAt: "2026-01-01T00:00:00Z",
      captureProfile: "devnet-read-only", decoderVersion: "mock-v1" },
    pre: null, post: null, instructionWitnesses: [], providerIntegers: null, accountDataHashes: null,
    admission: "missing-bound-state-and-intent",
  };
}

test("assessRecorded leaves every quota unmet for unbound discovery candidates", () => {
  for (const rows of [[], [candidate()]]) {
    const report = assessRecorded("launchlab-cpmm", structuredClone(rows));
    assert.equal(report.verdict, "unqualified");
    assert.deepEqual(report.candidates, rows);
    assert.deepEqual(report.count, empty);
    assert.deepEqual(report.deficit, minima);
    assert.deepEqual(report.deficit, shortfall(report.count));
  }
});

test("assessRecorded rejects a mismatched path, slot or identity within a cohort", () => {
  const row = candidate();
  for (const change of [{ path: "dbc-damm" as const }, { slot: "8" }, { id: "other-mock" }]) {
    assert.throws(() => assessRecorded(row.path, [row, { ...row, ...change }]),
      { name: "TypeError", message: "Unsupported recorded parity evidence" });
  }
});

const path = "launchlab-cpmm";
const opening = {
  base: 22n, quote: 13n, inventory: 11n, raised: 0n, threshold: 13n, migrationBase: 4n,
  sqrt: 1n, liquidity: 1n, migrated: false,
};
const finish = { kind: "trade", side: "buy", mode: "bounded-exact-in", cap: 13n, target: 0n } as const;

function entry(id: string, instruction: Instruction, pre = opening): SyntheticEntry {
  return {
    id, lane: "synthetic", synthetic: true, profile: "test", source: "scripted-mock", path,
    ideal: { sale: 11n, netBase: 4n, netQuote: 13n }, pre, instruction,
    observed: adapters[path].predict(pre, instruction),
  };
}

const zero = { units: 0n, sign: "zero" };
const positive = { units: 1n, sign: "positive" };
const negative = { units: -1n, sign: "negative" };

test("compareTrade reconciles the last token lost to conservative opening reserves", () => {
  const row = entry("finish", finish);
  const c = compareTrade(row, finish, row.observed);
  assert.deepEqual(c.adapter, { path, status: "fill", debit: 13n, receipt: 11n });
  assert.equal(c.engineR.status, "fill");
  assert.equal(c.engineI.status, "fill");
  assert.deepEqual(c.adapterMinusEngineR, { debit: zero, receipt: zero });
  assert.deepEqual(c.adapterMinusEngineI, { debit: zero, receipt: positive });
  assert.deepEqual(c.engineIMinusEngineR, { debit: zero, receipt: negative });
  // 17 × 13 / (8 + 13) = 10 + 11/21 tokens.
  assert.deepEqual(c.engineR.rounding, { direction: "floor-receipt", residual: fraction(0n), sign: "zero" });
  assert.deepEqual(c.engineI.rounding, { direction: "floor-receipt", residual: fraction(-11n, 21n), sign: "negative" });
  assert.equal(c.engineI.deviation.saleInventoryEffect, -1n);
  assert.equal(c.engineI.deviation.principalOvershoot, 2n);
});

test("compareTrade exact-out ceilings reconcile a one-unit debit difference", () => {
  const ix = { ...finish, mode: "exact-out", cap: 5n, target: 6n } as const;
  const row = entry("ceil", ix);
  const c = compareTrade(row, ix, row.observed);
  assert.deepEqual(c.adapter, { path, status: "fill", debit: 5n, receipt: 6n });
  assert.equal(c.engineR.status, "fill");
  assert.equal(c.engineI.status, "fill");
  // Buying six costs 312/79 on R and 48/11 on I.
  assert.deepEqual(c.engineR.rounding, { direction: "ceil-debit", residual: fraction(4n, 79n), sign: "positive" });
  assert.deepEqual(c.engineI.rounding, { direction: "ceil-debit", residual: fraction(7n, 11n), sign: "positive" });
  assert.deepEqual(c.adapterMinusEngineR, { debit: positive, receipt: zero });
  assert.deepEqual(c.adapterMinusEngineI, { debit: zero, receipt: zero });
  assert.deepEqual(c.engineIMinusEngineR, { debit: positive, receipt: zero });
});

test("compareTrade sells use actual backing and reverse the receipt asset", () => {
  const ix = { ...finish, side: "sell", cap: 5n } as const;
  const row = entry("sell", ix, { ...opening, base: 16n, quote: 18n, inventory: 5n, raised: 5n });
  const c = compareTrade(row, ix, row.observed);
  assert.equal(c.debitAsset, "base");
  assert.equal(c.receiptAsset, "quote");
  assert.deepEqual(c.adapter, { path, status: "fill", debit: 5n, receipt: 4n });
  assert.equal(c.engineR.status, "fill");
  assert.equal(c.engineI.status, "fill");
  // R returns 435/114 quote units, I returns 65/16.
  assert.deepEqual(c.engineR.rounding.residual, fraction(-31n, 38n));
  assert.deepEqual(c.engineI.rounding.residual, fraction(-1n, 16n));
  assert.deepEqual(c.adapterMinusEngineR, { debit: zero, receipt: positive });
  assert.deepEqual(c.adapterMinusEngineI, { debit: zero, receipt: zero });
  assert.deepEqual(c.engineIMinusEngineR, { debit: zero, receipt: positive });
});

test("compareTrade leaves differences unavailable for underfunded states", () => {
  const ix = { ...finish, cap: 1n };
  const row = entry("underfunded", ix, { ...opening, inventory: 10n });
  const c = compareTrade(row, ix, row.observed);
  assert.equal(c.adapter.status, "fill");
  assert.equal(c.engineR.status, "unrepresentable-state");
  assert.equal(c.engineI.status, "unrepresentable-state");
  assert.equal(c.adapterMinusEngineR, null);
  assert.equal(c.adapterMinusEngineI, null);
  assert.equal(c.engineIMinusEngineR, null);
});

test("distinct parity outcomes reduce only their own shortfall once", () => {
  const fill = entry("finish", finish);
  const migration = entry("migrate", { kind: "migrate", permission: true }, fill.observed.post);
  const over = { ...finish, cap: 14n };
  const limit = entry("limit", over);
  const denied = entry("denied", { kind: "migrate", permission: false }, fill.observed.post);
  const report = runSynthetic(path, [fill, { ...fill, id: "replay" }, migration, limit, denied]);
  assert.equal(report.verdict, "synthetic-incomplete");
  assert.deepEqual(report.failures, []);
  assert.deepEqual(report.count, { finalFills: 1, migrations: 1, negatives: 2 });
  assert.deepEqual(report.deficit, { finalFills: 99, migrations: 19, negatives: 28 });
  assert.deepEqual(report.deficit, shortfall(report.count));
  assert.deepEqual(report.comparisons, [
    compareTrade(fill, finish, fill.observed), compareTrade(limit, over, limit.observed),
  ]);
  const refused = report.comparisons[1];
  assert.equal(refused.adapter.status, "limit");
  assert.equal(refused.engineR.status, "refused");
  assert.equal(refused.adapterMinusEngineR, null);
  assert.equal(refused.adapterMinusEngineI, null);
  assert.equal(refused.engineIMinusEngineR, null);
});

test("a one-unit observation error disqualifies the fill without changing predicted parity", () => {
  const row = entry("tampered", finish);
  const observed = { ...row.observed, receipt: 10n };
  const report = runSynthetic(path, [{ ...row, observed }]);
  assert.equal(report.verdict, "synthetic-fail");
  assert.deepEqual(report.failures, [{ id: row.id, field: "receipt", expected: "11", observed: "10" }]);
  assert.deepEqual(report.comparisons, [compareTrade(row, finish, row.observed)]);
  assert.deepEqual(report.count, empty);
  assert.deepEqual(report.deficit, minima);
});
