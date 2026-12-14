import test, { it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { benchmark, boundedCharge, minimumGross, networkCost, notionalWaterfall, waterfall } from "../src/waterfall.js";
import { outcome } from "../src/outcome.js";
import { grant, sheet, reviewQuote } from "./fixtures.synthetic.js";
import { priceTerms } from "../src/terms.js";
import { vectors } from "./vectors.synthetic.js";

// CLAUDE-money-curve-001 carry cases. They run inside the declared tests below.
const D = 10000n;
type Carry = Parameters<typeof waterfall>[2];

// Hand-worked on the common sheet (60, 3, 5, 12 bps), in ten-thousandths of a unit.
function carryLiterals() {
  const common = sheet();
  const [service, creator, support, pool] = common.stages[0].map(row => row.category);
  const of = (...values: bigint[]) => Object.fromEntries(common.stages[0].map((row, i) => [row.category, values[i]]));
  // Gross 100 earns 0.60, 0.03, 0.05 and 0.12; one unit is charged and the round-up is 0.20.
  const one = waterfall(100n, common);
  assert.deepEqual([one.total, one.rows.map(row => row.units), one.rounding.roundUps], [1n, [1n,0n,0n,0n], [2000n]]);
  // Service took a whole unit for 0.60 plus the 0.20 round-up: 0.20 ahead. The others are owed what they earned.
  assert.deepEqual(one.carry, of(-2000n, 300n, 500n, 1200n));
  const two = waterfall(100n, common, one.carry);
  assert.deepEqual([two.rows.map(row => row.units), two.carry], [[1n,0n,0n,0n], of(-4000n, 600n, 1000n, 2400n)]);
  // Third charge: service is still 0.20 short of a unit it can claim and the pool is owed 0.36, so the pool is paid.
  const three = waterfall(100n, common, two.carry);
  assert.deepEqual([three.rows.map(row => row.units), three.carry], [[0n,0n,0n,1n], of(2000n, 900n, 1500n, -4400n)]);
  assert.deepEqual(three.rows.map(row => row.carry), [2000n, 900n, 1500n, -4400n]);
  // The same three charges without a carry pay service every time and the other rows never.
  assert.deepEqual(waterfall(100n, common).rows.map(row => row.units), [1n,0n,0n,0n]);
  // An omitted carry, an empty carry and an all-zero carry are the same stateless rule.
  for (const gross of [0n, 1n, 100n, 126n, 208n, 209n, 9999n, 10001n]) {
    const stateless = waterfall(gross, common);
    assert.deepEqual(waterfall(gross, common, {}), stateless);
    assert.deepEqual(waterfall(gross, common, of(0n, 0n, 0n, 0n)), stateless);
    assert.deepEqual(waterfall(gross, common, { [creator]: 0n }), stateless);
  }
  // 1,000 charges of gross 1,000 earn exactly 6, 0.3, 0.5 and 1.2 each. Stateless, the 3 bps row is never paid.
  assert.equal(waterfall(1000n, common).rows[1].units, 0n);
  let carry: Carry = {};
  const paid = [0n, 0n, 0n, 0n];
  for (let i = 1; i <= 1000; i++) {
    const charge = waterfall(1000n, common, carry);
    assert.equal(charge.total, 8n);
    charge.rows.forEach((row, k) => paid[k] += row.units);
    carry = charge.carry;
    // Every tenth charge the exact shares are whole units, and each row has been paid exactly its own.
    if (i % 10 === 0) {
      assert.deepEqual(paid, [60n, 3n, 5n, 12n].map(units => units * BigInt(i / 10)));
      assert.deepEqual(carry, of(0n, 0n, 0n, 0n));
    }
  }
  assert.deepEqual(paid, [6000n, 300n, 500n, 1200n]);

  // Invalid carries are refused before anything is charged.
  const refused = (value: unknown, reason: RegExp, policy = common) =>
    assert.throws(() => waterfall(100n, policy, value as Carry), reason);
  refused(null, /unknown carry category/);
  refused("carry", /unknown carry category/);
  refused({ stranger: 0n }, /unknown carry category/);
  refused({ ...one.carry, stranger: 0n }, /unknown carry category/);
  for (const value of [1, "1", null, undefined, 1.5]) refused({ [service]: value, [pool]: -1n }, /invalid fee carry/);
  // A stage's carries sum to zero: nothing is owed that was not charged.
  refused({ [creator]: 1n }, /invalid fee carry/);
  refused({ [service]: -1n }, /invalid fee carry/);
  refused(of(-2000n, 300n, 500n, 1201n), /invalid fee carry/);
  // No row is ever a whole unit ahead.
  refused({ [service]: -D, [pool]: D }, /invalid fee carry/);
  assert.equal(waterfall(100n, common, { [service]: 1n - D, [pool]: D - 1n }).total, 1n);
  // The zero sum holds per stage, not across stages.
  const staged = sheet(true);
  refused({ [service]: -5n, [pool]: 5n }, /invalid fee carry/, staged);
  assert.equal(waterfall(100n, staged, { [service]: -5n, [creator]: 5n }).total, waterfall(100n, staged).total);
  // A zero-rate row earns nothing, so it can carry nothing.
  const partial = { ...common, stages: [common.stages[0].map(row => row.category === creator ? { ...row, bps: 0n } : row)] };
  refused({ [creator]: 5n, [service]: -5n }, /invalid fee carry/, partial);
  refused({ [creator]: -5n, [service]: 5n }, /invalid fee carry/, partial);
  assert.equal(waterfall(100n, partial, { [support]: 5n, [service]: -5n }).rows[1].units, 0n);
}

// Chains `count` charges through the carry and checks every step against sums kept here, not against the carry.
function carryChain(policy: ReturnType<typeof sheet>, seed: bigint, count: number) {
  const stageOf = policy.stages.flatMap((stage, index) => stage.map(() => index));
  const rates = policy.stages.flat().map(row => row.bps);
  const paid = rates.map(() => 0n), earned = rates.map(() => 0n), stateless = rates.map(() => 0n);
  const roundUps = policy.stages.map(() => 0n);
  let carry: Carry = {};
  let n = seed;
  for (let i = 0; i < count; i++) {
    n = BigInt.asUintN(64, n * 6364136223846793005n + 1442695040888963407n);
    // Mostly dust, where a stateless split pays the small rows nothing; every seventh charge is large.
    const gross = i % 7 === 0 ? n >> 20n : 1n + (n >> 33n) % 400n;
    const base = waterfall(gross, policy);
    const charge = waterfall(gross, policy, carry);
    // The carry never changes what is charged: per stage, the ceiling of the basis times the stage rate.
    assert.deepEqual([charge.total, charge.net, charge.gross], [base.total, base.net, gross]);
    let basis = gross;
    policy.stages.forEach((stage, index) => {
      const rate = stage.reduce((sum, row) => sum + row.bps, 0n);
      const charged = (basis * rate + D - 1n) / D;
      const lines = charge.rows.filter((_, k) => stageOf[k] === index);
      assert.ok(lines.every(line => line.basis === basis));
      assert.equal(lines.reduce((sum, line) => sum + line.units, 0n), charged);
      assert.equal(charge.rounding.roundUps[index], charged * D - basis * rate);
      // Stage carries sum to zero, and no row is a whole unit ahead.
      assert.equal(lines.reduce((sum, line) => sum + line.carry, 0n), 0n);
      assert.ok(lines.every(line => line.carry > -D));
      roundUps[index] += charge.rounding.roundUps[index];
      basis -= charged;
    });
    assert.equal(basis, charge.net);
    charge.rows.forEach((row, k) => {
      assert.ok(row.units >= 0n);
      assert.equal(row.exactUnits.numerator, row.basis * rates[k]);
      assert.equal(charge.carry[row.category], row.carry);
      paid[k] += row.units;
      earned[k] += row.basis * rates[k];
      stateless[k] += base.rows[k].units;
      const width = BigInt(policy.stages[stageOf[k]].length);
      // Units paid so far plus the carry are the exact shares earned plus the round-ups credited to the row.
      const credited = paid[k] * D + row.carry - earned[k];
      assert.ok(credited >= 0n && credited <= roundUps[stageOf[k]], "row " + k + " ledger broken at charge " + i);
      // So cumulative units follow the exact cumulative share within a fixed bound, however long the chain.
      assert.ok(paid[k] * D > earned[k] - (width - 1n) * D, "row " + k + " eroded at charge " + i);
      assert.ok(paid[k] * D < earned[k] + roundUps[stageOf[k]] + D, "row " + k + " overpaid at charge " + i);
      if (rates[k] === 0n) assert.deepEqual([row.units, row.carry], [0n, 0n]);
    });
    carry = charge.carry;
  }
  return { paid, earned, stateless };
}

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
  carryLiterals();
  malformedSheets();
});

// research-01 fees, malformed sheets: every sheet-validation branch refuses at every pricing entry point,
// before anything is charged. A 0% sheet is valid (owner picks F1 B, F3) and so is a 100% aggregate
// reached only across stages. No rate here is a proposed fee; the rows are the provisional synthetic sheet's.
function malformedSheets() {
  const base = sheet(), rows = base.stages[0], M = (1n << 64n) - 1n;
  const rated = (...bps: unknown[]) => rows.map((row, i) => ({ ...row, bps: bps[i] as bigint }));
  const reviewed = grant("malformed-sheets").review, terms = reviewed.terms;
  const entryPoints: [string, (policy: ReturnType<typeof sheet>) => unknown][] = [
    ["waterfall", policy => waterfall(100n, policy)], ["waterfall at 0", policy => waterfall(0n, policy)],
    ["minimumGross", policy => minimumGross(0n, policy)], ["notionalWaterfall", policy => notionalWaterfall(100n, policy)],
    ["priceTerms", policy => priceTerms({ ...terms, sheet: policy })],
  ];
  const malformed: [string, unknown, RegExp][] = [
    ["not synthetic", { ...base, synthetic: false }, /missing provisional sheet/],
    ["not provisional", { ...base, provisional: false }, /missing provisional sheet/],
    ["live profile", { ...base, profile: "live" }, /missing provisional sheet/],
    ["empty version", { ...base, version: "" }, /missing provisional sheet/],
    ["blank version", { ...base, version: "  " }, /missing provisional sheet/],
    ["no stages", { ...base, stages: [] }, /missing provisional sheet/],
    ["empty first stage", { ...base, stages: [[], rows] }, /missing stage/],
    ["empty last stage", { ...base, stages: [rows, []] }, /missing stage/],
    ["category repeated in a stage", { ...base, stages: [[...rows, rows[0]]] }, /duplicate or empty charge/],
    ["category repeated across stages", { ...base, stages: [rows.slice(0, 3), [rows[3], rows[0]]] }, /duplicate or empty charge/],
    ["empty category", { ...base, stages: [[...rows, { category: "", bps: 0n }]] }, /duplicate or empty charge/],
    ["blank category", { ...base, stages: [[...rows, { category: " ", bps: 0n }]] }, /duplicate or empty charge/],
    ["one row at 100%", { ...base, stages: [rated(10_000n, 0n, 0n, 0n)] }, /stage consumes entire basis/],
    ["rows summing to 100%", { ...base, stages: [rated(2_500n, 2_500n, 2_500n, 2_500n)] }, /stage consumes entire basis/],
    ["rows above 100%", { ...base, stages: [rated(9_999n, 0n, 0n, 2n)] }, /stage consumes entire basis/],
    ["second stage at 100%", { ...base, stages: [rows.slice(0, 3), [{ ...rows[3], bps: 10_000n }]] }, /stage consumes entire basis/],
    ["negative rate", { ...base, stages: [rated(61n, 3n, 5n, -1n)] }, /outside unsigned base-unit range/],
    ["number rate", { ...base, stages: [rated(60, 3n, 5n, 12n)] }, /outside unsigned base-unit range/],
    ["rate above u64", { ...base, stages: [rated(M + 1n, 3n, 5n, 12n)] }, /outside unsigned base-unit range/],
  ];
  for (const [name, policy, reason] of malformed) {
    for (const [entry, price] of entryPoints) assert.throws(() => price(policy as ReturnType<typeof sheet>), reason, name + " / " + entry);
  }

  const zero = rated(0n, 0n, 0n, 0n);
  const accepted: [string, ReturnType<typeof sheet>][] = [
    ["0% common", { ...base, stages: [zero] }], ["0% sequential", { ...base, stages: [zero.slice(0, 3), zero.slice(3)] }],
    ["100% only across stages", { ...base, stages: [rated(5_000n, 0n, 0n, 0n).slice(0, 3), [{ ...rows[3], bps: 5_000n }]] }],
  ];
  for (const [name, policy] of accepted) {
    const free = name.startsWith("0%");
    // The unapproved candidate rule sums every stage into one rate, so only the 0% sheets reach it here.
    for (const [entry, price] of entryPoints) if (free || entry !== "notionalWaterfall") assert.doesNotThrow(() => price(policy), name + " / " + entry);
    for (const gross of [0n, 1n, 2n, 125n, 9_999n, 10_001n, M]) {
      const w = waterfall(gross, policy);
      assert.equal(w.total + w.net, gross, name);
      if (free) {
        assert.deepEqual([w.total, w.net, w.rows.map(row => row.units)], [0n, gross, policy.stages.flat().map(() => 0n)], name);
        assert.deepEqual([notionalWaterfall(gross, policy).total, minimumGross(gross, policy)], [0n, gross], name);
      }
    }
    if (!free) assert.deepEqual([waterfall(3n, policy).net, waterfall(4n, policy).net, waterfall(10_000n, policy).net], [0n, 1n, 2_500n]);
  }
  // A 0% sheet prices and reviews: every fee row is 0, the receipt is the whole gross and no residual is disclosed.
  const freeTerms = { ...terms, sheet: accepted[0][1] };
  const { minimumReceipt, waterfall: charges, costs, totalPotentialDebit, disclosedResidual } = priceTerms(freeTerms);
  assert.deepEqual([minimumReceipt.units, costs.potentialCost[0].units, disclosedResidual], [terms.grossInput.units, 0n, 0n]);
  const review = reviewQuote({ ...reviewed.quote, minimumReceipt, waterfall: charges, costs, totalPotentialDebit }, reviewed.scope, freeTerms);
  assert.deepEqual([review.quote.minimumReceipt.units, review.disclosedResidual], [terms.grossInput.units, 0n]);
}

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
    // CLAUDE-money-curve-001: the same charges chained through the carry, on both staged policies.
    for (const policy of [sheet(), sheet(true)]) {
      const { paid, earned, stateless } = carryChain(policy, seed, 4000);
      assert.ok(paid.every(units => units > 0n));
      // The same charges split without a carry leave the 3 bps row further behind its exact share than the carry can.
      assert.ok(stateless[1] * D < earned[1] - 3n * D && paid[1] * D > earned[1] - 3n * D);
    }
    // A zero-rate row is never paid and a 0% sheet charges nothing, with or without a carry.
    const rows = sheet().stages[0];
    for (const zeroed of [[1], [0, 2], [0, 1, 2, 3]]) {
      const policy = { ...sheet(), stages: [rows.map((row, k) => zeroed.includes(k) ? { ...row, bps: 0n } : row)] };
      const { paid } = carryChain(policy, seed, 500);
      assert.deepEqual(paid.map(units => units > 0n), rows.map((_, k) => !zeroed.includes(k)));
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

// Owner pick A2 (8 Dec 2026): the trunk's ceiling rule prices the reviewed quote. Hand-worked on 9,999:
// shares 59.994, 2.9997, 4.9995 and 11.9988; ceil(79.992) = 80 charged; floors 59, 2, 4 and 11 leave 4
// round-ups, one to each row by largest remainder. The A66 candidate would charge 79 as 62, 2, 4 and 11.
it("A2: the reviewed quote keeps the trunk's ceiling rule and discloses no residual", () => {
  const review = grant("rounding", "op", 9_999n, 40n, 9_999n).review;
  assert.equal(review.disclosedResidual, 0n);
  assert.equal(review.quote.minimumReceipt.units, 9_919n);
  for (const [category, units] of [["service", 60n], ["creator", 3n], ["restrictedSupport", 5n], ["venueOrLp", 12n]] as const) {
    const row = review.quote.waterfall[category];
    assert.ok(row !== "unknown");
    assert.equal(row.amount.units, units);
  }
});

// rev12-w-002: a sheet with a 0% Bark service rate is priced on every notional (owner picks F1 B, F2, N6).
// Expected values are floors written out here; they are not taken from notionalWaterfall.
it("Q03 candidate rule (A66, not approved, pick A2) prices a zero Bark service rate on every notional", () => {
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
  // Under the live trunk rule a reviewed quote on such a sheet is issued, pays the 0% service row nothing and
  // carries no residual: ceil(41.9958) = 42 is charged as 0, 30, 0 and 12 (largest remainders 0.9988, 0.997).
  const base = grant("zero-service", "op", 9_999n, 40n, 9_999n).review;
  const terms = { ...base.terms, sheet: withRates(0n, 30n, 0n, 12n) };
  const zero = priceTerms(terms);
  assert.equal(zero.disclosedResidual, 0n);
  assert.equal(zero.minimumReceipt.units, 9_957n);
  assert.deepEqual((["service", "creator", "restrictedSupport", "venueOrLp"] as const).map(category => {
    const row = zero.waterfall[category];
    return row !== "unknown" && row.amount.units;
  }), [0n, 30n, 0n, 12n]);
  const { minimumReceipt, waterfall: charges, costs, totalPotentialDebit } = zero;
  const review = reviewQuote({ ...base.quote, minimumReceipt, waterfall: charges, costs, totalPotentialDebit,
    id: "zero-service-quote", idempotencyKey: "review-zero-service-quote" }, base.scope, terms);
  assert.equal(review.disclosedResidual, 0n);
  // With a positive service rate nothing changes: the residual still goes to the service row only.
  const positive = notionalWaterfall(9_999n, sheet());
  assert.deepEqual([positive.total, positive.disclosedResidual, positive.rows.map(row => row.units)], [79n, 3n, [62n, 2n, 4n, 11n]]);
});

// Owner pick A2 (8 Dec 2026): the trunk's fee rule stays live, and the fold changes no fee amount. This is
// the trunk's stateless rule (frontier/round3b-2026-12 at f8908e90, waterfall.ts), written out here and not
// imported. Per stage: charge ceil(basis x stage rate / 10,000), floor each row's exact share, and give the
// units left one each to the largest positive remainders, in row order on a tie. The next stage's basis is
// the previous stage's net.
function trunkRule(gross: bigint, stages: Parameters<typeof waterfall>[1]["stages"]) {
  let net = gross;
  const units: bigint[] = [];
  for (const stage of stages) {
    const basis = net;
    const charged = (basis * stage.reduce((sum, row) => sum + row.bps, 0n) + 9_999n) / 10_000n;
    const exact = stage.map(row => basis * row.bps);
    const own = exact.map(value => value / 10_000n);
    let left = charged - own.reduce((sum, value) => sum + value, 0n);
    const ranked = exact.map((value, i) => [value % 10_000n, i] as const).filter(([rest]) => rest > 0n)
      .sort(([a, i], [b, j]) => a === b ? i - j : a > b ? -1 : 1);
    for (const [, i] of ranked) if (left > 0n) { own[i]++; left--; }
    assert.equal(left, 0n);
    units.push(...own);
    net -= charged;
  }
  return { units, total: gross - net, net };
}

test("A2: every fee amount and split equals the trunk's rule on a wide sample, and 0% Bark stays valid", () => {
  let seed = 0x5eed_a2n;
  const draw = (bound: bigint) => {
    seed = (seed * 6_364_136_223_846_793_005n + 1_442_695_040_888_963_407n) & ((1n << 64n) - 1n);
    return (seed >> 11n) % bound;
  };
  const largest = (1n << 64n) - 1n;
  const fixed = [[60n, 3n, 5n, 12n], [0n, 30n, 0n, 12n], [0n, 3n, 5n, 12n], [0n, 30n, 0n, 0n], [0n, 0n, 0n, 0n],
    [60n, 0n, 0n, 0n], [0n, 0n, 0n, 1n], [9_999n, 0n, 0n, 0n], [2_500n, 2_500n, 2_499n, 2_499n]];
  const drawn = Array.from({ length: 40 }, (_, i) => [i % 4 ? draw(2_500n) : 0n, draw(2_500n), draw(2_500n), draw(2_500n)]);
  const grosses = [...Array.from({ length: 1_201 }, (_, i) => BigInt(i)), 9_999n, 10_000n, 10_001n, 99_999n, 100_000n,
    1_000_003n, 123_456_789n, (1n << 53n) - 1n, 1n << 53n, 1n << 63n, largest - 1n, largest,
    ...Array.from({ length: 100 }, () => draw(largest + 1n))];
  const base = grant("a2-differential").review.terms;
  const categories = sheet().stages[0].map(row => row.category);
  let cases = 0, priced = 0, candidateDiffers = 0;
  for (const rates of [...fixed, ...drawn]) {
    const rows = categories.map((category, i) => ({ category, bps: rates[i] }));
    for (const stages of [[rows], [rows.slice(0, 3), rows.slice(3)]]) {
      const policy = { ...sheet(), stages };
      for (const [index, gross] of grosses.entries()) {
        const expected = trunkRule(gross, stages);
        const live = waterfall(gross, policy);
        const want = expected.units.join() + " total " + expected.total + " net " + expected.net;
        assert.equal(live.rows.map(row => row.units).join() + " total " + live.total + " net " + live.net, want, rates + " / " + gross);
        if (stages.length === 1 && notionalWaterfall(gross, policy).rows.map(row => row.units).join() !== expected.units.join()) candidateDiffers++;
        cases++;
        // priceTerms is slower: every rate set and layout, on the first 201 amounts and every 25th one after.
        if (index > 200 && index % 25) continue;
        const quote = priceTerms({ ...base, sheet: policy, grossInput: { ...base.grossInput, units: gross } });
        assert.equal(categories.map(category => {
          const row = quote.waterfall[category as keyof typeof quote.waterfall];
          return row !== "unknown" && row.amount.units;
        }).join() + " total " + quote.costs.potentialCost[0].units + " net " + quote.minimumReceipt.units, want, rates + " / " + gross);
        assert.equal(quote.disclosedResidual, 0n);
        // A 0% Bark service rate is valid on every amount, and the service row is paid nothing.
        if (rates[0] === 0n) assert.equal(expected.units[0], 0n);
        priced++;
      }
    }
  }
  // The sample separates the two rules, so pricing with the A66 candidate would fail above.
  assert.ok(candidateDiffers > 5_000, String(candidateDiffers));
  assert.ok(cases > 120_000 && priced > 20_000, cases + " / " + priced);
});
