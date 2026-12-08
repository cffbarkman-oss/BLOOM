import test, { it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { benchmark, boundedCharge, minimumGross, networkCost, notionalWaterfall, waterfall } from "../src/waterfall.js";
import { outcome } from "../src/outcome.js";
import { grant, sheet, reviewQuote } from "./fixtures.synthetic.js";
import { priceTerms } from "../src/terms.js";
import { vectors } from "./vectors.synthetic.js";

test("Tables A and B literal base units, allocation, exact witnesses and minimal inverse", () => {
  for (const v of [...vectors.common, ...vectors.illustrative]) {
    const policy = sheet(v.id.startsWith("sequential"));
    const w = waterfall(v.gross, policy);
    assert.deepEqual([w.total, w.net, w.rows.map(d => d.units)], [v.total,v.net,v.allocation]);
    const exact = "exact" in v ? v.exact : "lpExact" in v ? [,,,v.lpExact] : [];
    exact.forEach((f,i) => { if (f) assert.equal(w.rows[i].exactUnits.numerator * f.denominator, f.numerator * w.rows[i].exactUnits.denominator); });
  }
  const M = (1n << 64n) - 1n;
  for (const [target, gross] of [[124n,125n],[125n,127n],[9920n,10000n],[18299170121119875202n,M]]) {
    assert.equal(minimumGross(target,sheet()), gross);
    assert.equal(waterfall(gross-1n,sheet()).net,target-1n);
  }
  assert.equal(minimumGross(99200n,sheet(true)),100000n);
  assert.equal(waterfall(99999n,sheet(true)).net,99199n);
  assert.throws(() => minimumGross(18299170121119875203n,sheet()));
  for (const invalid of [-1n,M+1n]) assert.throws(() => waterfall(invalid,sheet()));
  const custom = (...rates: bigint[]) => ({ ...sheet(), stages: [rates.map((bps,i) => ({ category: String(i), bps }))] });
  for (const [basis, expected] of [[1n,[1n,0n]],[5000n,[1n,0n]],[5001n,[1n,1n]]] as const)
    assert.deepEqual(waterfall(basis,custom(1n,1n,0n,0n)).rows.map(r => r.units), [...expected,0n,0n]);
  assert.equal(waterfall(9999n,custom(9999n)).net,0n);
  assert.equal(waterfall(10000n,custom(9999n)).net,1n);
  assert.equal(waterfall(M,custom(0n)).net,M);
  for (const [basis, bounded] of [[5n,5n],[6n,6n],[7n,6n]]) {
    const r = boundedCharge(basis,1n,3n,0n,2n);
    assert.deepEqual([r.raw,r.bounded,r.payable], [basis,bounded,2n]);
  }
  assert.equal(boundedCharge(1n,1n,3n,1n,2n).payable,1n);
  for (const [rate, payable] of [[9n,1n],[10n,1n],[11n,2n]]) assert.equal(networkCost(100000n,rate,12n).priority.payable,payable);
  assert.equal(networkCost(100000n,11n,12n).gas,12n);
  assert.equal(networkCost(100000n,11n,null).gas,"unknown");
  assert.equal(benchmark(2000n,1990n).adverse,10n);
  assert.equal(benchmark(2000n,2010n).favourable,10n);
});

test("Table C source, recipient, charges and recoverable reserve per branch", () => {
  const source = (resource: string, units: bigint) => ({ resource,units });
  const caps = new Map<string, bigint>();
  for (const [principal,fee,gas,reserve,receipt,withheld,min,x,g] of [
    [0n,0n,0n,0n,0n,0n,0n,0n,0n], [0n,0n,10n,0n,0n,0n,0n,0n,10n],
    [992n,8n,10n,0n,2000n,5n,1995n,1000n,10n], [992n,8n,10n,30n,2000n,5n,1995n,1000n,40n],
    [496n,4n,10n,30n,1000n,3n,997n,500n,40n]]) {
    const r = outcome({ principal: [source("payer/X",principal)], charges: [source("payer/X",fee),source("sponsor/G",gas)],
      reserves: [{ ...source("sponsor/G",reserve), recovery: "sponsor" }], receipts: receipt ? [{ destination: "R/Y", gross: receipt, withholding: withheld, minimum: min }] : [] });
    assert.deepEqual(r.gross.map(d => d.units), [x,g]);
    assert.deepEqual(r.receipts.map(d => d.net), receipt ? [min] : []);
    assert.deepEqual(r.expense, [
      ...(fee ? [{ ...source("payer/X", fee), basis: "debit" }] : []),
      ...(gas ? [{ ...source("sponsor/G", gas), basis: "debit" }] : []),
      ...(withheld ? [{ ...source("R/Y", withheld), basis: "proceeds" }] : [])
    ]);
    assert.deepEqual(r.reserve, [{ ...source("sponsor/G", reserve), recovery: "sponsor" }]);
    for (const line of r.gross) if (line.units > (caps.get(line.resource) ?? 0n)) caps.set(line.resource, line.units);
    assert.deepEqual([r.synthetic, r.profile, r.incurred], [true, "test", []]);
    assert.deepEqual(r.incurred, []);
  }
  assert.deepEqual([...caps], [["sponsor/G", 40n], ["payer/X", 1000n]]);
  assert.throws(() => outcome({ principal: [], charges: [], reserves: [], receipts: [
    { destination: "R1/Y", gross: 1001n, withholding: 0n, minimum: 1000n }, { destination: "R2/Y", gross: 994n, withholding: 0n, minimum: 995n }] }), /shortfall/);
});

test("seeded aggregate ceiling, conservation, bounds and predecessor across both staged policies", () => {
  for (const seed of [0n,1n,42n,20261203n,2147483647n]) {
    let n = seed;
    for (let i=0; i<10000; i++) {
      n = BigInt.asUintN(64, n * 6364136223846793005n + 1442695040888963407n);
      const sequential = i % 2 === 0, policy = sheet(sequential);
      const r = waterfall(n,policy);
      const expected = sequential ? (n * 9932n / 10000n) * 9988n / 10000n : n * 9920n / 10000n;
      assert.equal(r.net, expected);
      assert.equal(r.rows.reduce((a,b) => a+b.units,0n) + expected,n);
      assert.ok(r.rows.every(row => row.units >= 0n));
      const inverse = minimumGross(expected,policy);
      assert.ok(inverse <= n && waterfall(inverse,policy).net === expected);
      if (inverse) assert.ok(waterfall(inverse-1n,policy).net < expected);
    }
  }
});

test("wave-3 F3 kit on provisional sheets and local advisory consent projection", () => {
  const script = new URL("../../../../scripts/frontier-fees-kit.synthetic.mjs", import.meta.url);
  execFileSync(process.execPath, [fileURLToPath(script)]);
});

test("Table A exhaustive planning inverses and all four-component small-rate tuples", () => {
  const planning = sheet();
  for (let gross = 0n; gross <= 20000n; gross++) {
    const expectedNet = gross * 124n / 125n;
    const w = waterfall(gross, planning);
    assert.equal(w.net, expectedNet);
    assert.equal(minimumGross(expectedNet, planning), (expectedNet * 125n + 123n) / 124n);
  }
  for (let tuple = 0; tuple < 256; tuple++) {
    const rows = planning.stages[0].map((row, i) => ({ ...row, bps: BigInt((tuple >> (2*i)) & 3) }));
    const candidate = { ...planning, stages: [rows] };
    const largest = rows.reduce((best, row, i) => row.bps > rows[best].bps ? i : best, 0);
    for (let gross = 0n; gross <= 200n; gross++) {
      // Here even the maximum aggregate charge is 2400/10000. The first
      // largest rate wins the single unit whenever the exact charge is positive.
      const charged = gross > 0n && tuple > 0 ? 1n : 0n;
      const w = waterfall(gross, candidate);
      assert.equal(w.net, gross - charged);
      assert.deepEqual(w.rows.map(r => r.units), rows.map((_, i) => i === largest ? charged : 0n));
    }
  }
});

it("Q03 reviewed quote floors notional rates and discloses the residual on service", () => {
  const review = grant("rounding", "op", 9_999n, 40n, 9_999n).review;
  assert.equal(review.disclosedResidual, 3n);
  const diverted = { ...review.terms, recipients: { ...review.terms.recipients, service: "other" } };
  assert.throws(() => reviewQuote(review.quote, review.scope, diverted), /residual destination/);
  assert.equal(review.quote.minimumReceipt.units, 9_920n);
  for (const [category, units] of [["service", 62n], ["creator", 2n], ["restrictedSupport", 4n], ["venueOrLp", 11n]] as const) {
    const row = review.quote.waterfall[category];
    assert.ok(row !== "unknown");
    assert.equal(row.amount.units, units);
  }
});

// rev12-w-002: a sheet with a 0% Bark service rate is priced on every notional (owner picks F1 B, F2, N6).
// Expected values are floors written out here; they are not taken from notionalWaterfall.
it("Q03 notional rule prices a zero Bark service rate on every notional", () => {
  const withRates = (...bps: bigint[]) => ({ ...sheet(), stages: [sheet().stages[0].map((row, i) => ({ ...row, bps: bps[i] }))] });
  assert.deepEqual(sheet().stages[0].map(row => row.category), ["service", "creator", "restrictedSupport", "venueOrLp"]);
  const priced = notionalWaterfall(9_999n, withRates(0n, 30n, 0n, 12n));
  assert.deepEqual([priced.total, priced.net, priced.disclosedResidual, priced.rows.map(row => row.units)],
    [40n, 9_959n, 0n, [0n, 29n, 0n, 11n]]);
  const largest = (1n << 64n) - 1n;
  for (const rates of [[0n, 30n, 0n, 12n], [0n, 3n, 5n, 12n], [0n, 30n, 0n, 0n], [0n, 0n, 0n, 0n]]) {
    const candidate = withRates(...rates);
    for (const notional of [...Array.from({ length: 20_001 }, (_, i) => BigInt(i)), largest - 1n, largest]) {
      const w = notionalWaterfall(notional, candidate);
      const floors = rates.map(bps => notional * bps / 10_000n);
      assert.deepEqual(w.rows.map(row => row.units), floors);
      assert.equal(w.total, floors.reduce((sum, units) => sum + units, 0n));
      assert.equal(w.net, notional - w.total);
      assert.equal(w.disclosedResidual, 0n);
    }
  }
  // A reviewed quote on such a sheet is issued and carries no residual.
  const base = grant("zero-service", "op", 9_999n, 40n, 9_999n).review;
  const terms = { ...base.terms, sheet: withRates(0n, 30n, 0n, 12n) };
  const zero = priceTerms(terms);
  assert.equal(zero.disclosedResidual, 0n);
  assert.equal(zero.minimumReceipt.units, 9_959n);
  assert.equal(zero.waterfall.service !== "unknown" && zero.waterfall.service.amount.units, 0n);
  const { minimumReceipt, waterfall: charges, costs, totalPotentialDebit } = zero;
  const review = reviewQuote({ ...base.quote, minimumReceipt, waterfall: charges, costs, totalPotentialDebit,
    id: "zero-service-quote", idempotencyKey: "review-zero-service-quote" }, base.scope, terms);
  assert.equal(review.disclosedResidual, 0n);
  // With a positive service rate nothing changes: the residual still goes to the service row only.
  const positive = notionalWaterfall(9_999n, sheet());
  assert.deepEqual([positive.total, positive.disclosedResidual, positive.rows.map(row => row.units)], [79n, 3n, [62n, 2n, 4n, 11n]]);
});
