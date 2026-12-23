import assert from "node:assert/strict";
import test from "node:test";
import { exact, type Exact } from "../src/exact.js";
import {
  summarizeLedgerCapacityAudit,
  type LedgerCapacityAuditInput,
  type LedgerCapacityRecorded,
  type LedgerCapacityStep,
} from "../src/capacity-replay-audit.js";

// Zero-fee profile: chargeCapBps 0n. Boost ceiling 50000 cents, upper price 3/2 cents per unit.
function window(steps: readonly LedgerCapacityStep[], overrides: Partial<LedgerCapacityAuditInput> = {}): LedgerCapacityAuditInput {
  return {
    principal: 10000n,
    chargeCapBps: 0n,
    boost: { eligibleCents: 1000000n, absoluteCents: 100000n, capBps: 500n },
    upperPrice: exact(3n, 2n),
    steps,
    ...overrides,
  };
}

function step(id: string, units: bigint, charge = 0n, recorded?: LedgerCapacityRecorded): LedgerCapacityStep {
  return recorded === undefined ? { id, units, charge } : { id, units, charge, recorded };
}

function figures(used: Exact, remainingUnits: bigint, charged: bigint): LedgerCapacityRecorded {
  return { used, remainingUnits, charged };
}

const codes = (input: LedgerCapacityAuditInput) => summarizeLedgerCapacityAudit(input).findings.map(f => f.code);

test("an empty sequence is empty and never verified", () => {
  assert.deepEqual(summarizeLedgerCapacityAudit(window([])), {
    status: "empty",
    verified: false,
    chargeCapacity: 0n,
    boostCeiling: exact(50000n),
    boostClamped: false,
    upperPrice: exact(3n, 2n),
    openingUnits: 33333n,
    steps: [],
    totals: {
      units: 0n, used: exact(0n), charged: 0n, remainingUnits: 33333n,
      remainingQuote: exact(50000n), overdrawnQuote: exact(0n), remainingCharge: 0n, overcharged: 0n,
    },
    findings: [],
    gaps: [],
  });
});

test("a fully recorded replay inside both bounds is consistent", () => {
  const summary = summarizeLedgerCapacityAudit(window([
    step("a", 3n, 0n, figures(exact(9n, 2n), 33330n, 0n)),
    step("b", 10n, 0n, figures(exact(39n, 2n), 33320n, 0n)),
  ]));
  assert.equal(summary.status, "consistent");
  assert.equal(summary.verified, true);
  assert.deepEqual(summary.steps, [
    { id: "a", position: 0, units: 3n, charge: 0n, availableUnits: 33333n, availableCharge: 0n,
      usedAfter: exact(9n, 2n), chargedAfter: 0n, remainingUnitsAfter: 33330n, saturated: false },
    { id: "b", position: 1, units: 10n, charge: 0n, availableUnits: 33330n, availableCharge: 0n,
      usedAfter: exact(39n, 2n), chargedAfter: 0n, remainingUnitsAfter: 33320n, saturated: false },
  ]);
  assert.deepEqual(summary.totals, {
    units: 13n, used: exact(39n, 2n), charged: 0n, remainingUnits: 33320n,
    remainingQuote: exact(99961n, 2n), overdrawnQuote: exact(0n), remainingCharge: 0n, overcharged: 0n,
  });
  assert.deepEqual(summary.findings, []);
  assert.deepEqual(summary.gaps, []);
});

test("drawing exactly to the ceiling saturates without a breach", () => {
  // 200 cents at 100% clamps to 10 cents, so 4 units at 5/2 fill it exactly.
  const boost = { eligibleCents: 200n, absoluteCents: 10n, capBps: 10000n };
  const summary = summarizeLedgerCapacityAudit(window([
    step("fill", 4n, 0n, figures(exact(10n), 0n, 0n)),
    step("noop", 0n, 0n, figures(exact(10n), 0n, 0n)),
  ], { boost, upperPrice: exact(5n, 2n) }));
  assert.equal(summary.openingUnits, 4n);
  assert.equal(summary.status, "consistent");
  assert.deepEqual(summary.steps.map(s => [s.availableUnits, s.remainingUnitsAfter, s.saturated]),
    [[4n, 0n, true], [0n, 0n, true]]);
  assert.deepEqual([summary.totals.remainingQuote, summary.totals.overdrawnQuote], [exact(0n), exact(0n)]);

  // One more whole unit is one too many.
  const over = summarizeLedgerCapacityAudit(window([step("fill", 4n), step("extra", 1n)],
    { boost, upperPrice: exact(5n, 2n) }));
  assert.equal(over.status, "flagged");
  assert.deepEqual(over.findings, [
    { code: "units-over-capacity", step: "extra", position: 1, expected: "0", observed: "1" },
  ]);
  assert.deepEqual([over.totals.used, over.totals.remainingQuote, over.totals.overdrawnQuote],
    [exact(25n, 2n), exact(0n), exact(5n, 2n)]);

  // Whole units round down: at 3 cents, 3 units saturate with 1 cent left.
  const floor = summarizeLedgerCapacityAudit(window([step("fill", 3n)], { boost, upperPrice: exact(3n) }));
  assert.deepEqual([floor.openingUnits, floor.steps[0]?.saturated, floor.totals.remainingQuote],
    [3n, true, exact(1n)]);
  assert.deepEqual(codes(window([step("fill", 4n)], { boost, upperPrice: exact(3n) })), ["units-over-capacity"]);
});

test("charge capacity bounds the cumulative charge, split or not", () => {
  // 500 base units at 100 bps give a capacity of 5.
  const capped = { principal: 500n, chargeCapBps: 100n };
  const exactFit = summarizeLedgerCapacityAudit(window([step("c1", 0n, 3n), step("c2", 0n, 2n)], capped));
  assert.equal(exactFit.chargeCapacity, 5n);
  assert.deepEqual(exactFit.findings, []);
  assert.deepEqual([exactFit.totals.remainingCharge, exactFit.totals.overcharged], [0n, 0n]);
  assert.deepEqual(exactFit.steps.map(s => s.availableCharge), [5n, 2n]);

  const split = summarizeLedgerCapacityAudit(window([step("c1", 0n, 3n), step("c2", 0n, 3n), step("c3", 0n, 1n)], capped));
  assert.deepEqual(split.findings, [
    { code: "charge-over-capacity", step: "c2", position: 1, expected: "2", observed: "3" },
    { code: "charge-over-capacity", step: "c3", position: 2, expected: "0", observed: "1" },
  ]);
  assert.deepEqual([split.totals.charged, split.totals.remainingCharge, split.totals.overcharged], [7n, 0n, 2n]);

  // Capacity rounds down: 199 at 100 bps allows 1, and 99 allows nothing.
  assert.equal(summarizeLedgerCapacityAudit(window([], { principal: 199n, chargeCapBps: 100n })).chargeCapacity, 1n);
  assert.deepEqual(codes(window([step("c", 0n, 1n)], { principal: 99n, chargeCapBps: 100n })), ["charge-over-capacity"]);
});

test("the zero-fee profile flags any charge above zero", () => {
  const summary = summarizeLedgerCapacityAudit(window([step("free", 2n, 0n), step("paid", 0n, 1n)]));
  assert.equal(summary.chargeCapacity, 0n);
  assert.deepEqual(summary.findings, [
    { code: "charge-over-capacity", step: "paid", position: 1, expected: "0", observed: "1" },
  ]);
  assert.equal(summary.totals.overcharged, 1n);
});

test("boost ceiling clamps only when the absolute cap is lower", () => {
  const ceiling = (eligibleCents: bigint, absoluteCents: bigint, capBps: bigint) => {
    const s = summarizeLedgerCapacityAudit(window([], { boost: { eligibleCents, absoluteCents, capBps } }));
    return [s.boostCeiling, s.boostClamped, s.openingUnits];
  };
  assert.deepEqual(ceiling(1000000n, 100000n, 500n), [exact(50000n), false, 33333n]);
  assert.deepEqual(ceiling(3000000n, 100000n, 500n), [exact(100000n), true, 66666n]);
  assert.deepEqual(ceiling(2000000n, 100000n, 500n), [exact(100000n), false, 66666n]);
  assert.deepEqual(ceiling(1n, 1n, 1n), [exact(1n, 10000n), false, 0n]);
  assert.deepEqual(ceiling(1000000n, 0n, 500n), [exact(0n), true, 0n]);

  // A disabled boost (0 bps) leaves no unit to draw.
  const disabled = { boost: { eligibleCents: 1000000n, absoluteCents: 100000n, capBps: 0n } };
  assert.deepEqual(ceiling(1000000n, 100000n, 0n), [exact(0n), false, 0n]);
  assert.deepEqual(summarizeLedgerCapacityAudit(window([step("boost", 1n)], disabled)).findings, [
    { code: "units-over-capacity", step: "boost", position: 0, expected: "0", observed: "1" },
  ]);
});

test("exact tenths fill a ceiling that float sums would overshoot", () => {
  // 3 cents at 1000 bps is 3/10 cents; three draws at 1/10 land on it exactly.
  // In binary floats 0.1 + 0.1 + 0.1 exceeds 0.3, which would flag the last draw.
  const boost = { eligibleCents: 3n, absoluteCents: 1n, capBps: 1000n };
  const summary = summarizeLedgerCapacityAudit(window([
    step("t1", 1n, 0n, figures(exact(1n, 10n), 2n, 0n)),
    step("t2", 1n, 0n, figures(exact(2n, 10n), 1n, 0n)),
    step("t3", 1n, 0n, figures(exact(3n, 10n), 0n, 0n)),
  ], { boost, upperPrice: exact(1n, 10n) }));
  assert.equal(summary.boostCeiling.numerator * 10n, summary.boostCeiling.denominator * 3n);
  assert.equal(summary.status, "consistent");
  assert.deepEqual(summary.steps.map(s => s.availableUnits), [3n, 2n, 1n]);
  assert.equal(summary.steps[2]?.saturated, true);
  assert.deepEqual(summary.totals.remainingQuote, exact(0n));
});

test("values beyond 2^64 replay without rounding", () => {
  const boost = { eligibleCents: 10n ** 30n, absoluteCents: 10n ** 28n, capBps: 2500n };
  const opening = 4285714285714285714285714285n;
  const summary = summarizeLedgerCapacityAudit(window([
    step("huge", opening, 368934881474191032n, figures(exact(opening * 7n, 3n), 0n, 368934881474191032n)),
  ], { principal: (1n << 64n) - 1n, chargeCapBps: 200n, boost, upperPrice: exact(7n, 3n) }));
  assert.deepEqual([summary.chargeCapacity, summary.boostCeiling, summary.boostClamped, summary.openingUnits],
    [368934881474191032n, exact(10n ** 28n), true, opening]);
  assert.equal(summary.status, "consistent");
  assert.deepEqual(summary.totals.remainingQuote, exact(5n, 3n));
  assert.equal(summary.steps[0]?.saturated, true);
  assert.deepEqual(codes(window([step("huge", opening + 1n)], { boost, upperPrice: exact(7n, 3n) })),
    ["units-over-capacity"]);
});

test("the replay continues after a breach and flags every overdraw", () => {
  const summary = summarizeLedgerCapacityAudit(window([
    step("ok", 33000n),
    step("over", 400n, 1n),
    step("after", 1n),
    step("zero", 0n),
  ]));
  assert.deepEqual(summary.findings, [
    { code: "units-over-capacity", step: "over", position: 1, expected: "333", observed: "400" },
    { code: "charge-over-capacity", step: "over", position: 1, expected: "0", observed: "1" },
    { code: "units-over-capacity", step: "after", position: 2, expected: "0", observed: "1" },
  ]);
  assert.deepEqual(summary.steps.map(s => s.availableUnits), [33333n, 333n, 0n, 0n]);
  // 33401 units at 3/2 is 100203/2 cents: 203/2 past the ceiling.
  assert.deepEqual([summary.totals.used, summary.totals.overdrawnQuote, summary.totals.remainingQuote],
    [exact(100203n, 2n), exact(203n, 2n), exact(0n)]);
  assert.equal(summary.status, "flagged");
  assert.equal(summary.verified, false);
});

test("recorded figures that differ from the replay are mismatches", () => {
  const summary = summarizeLedgerCapacityAudit(window([
    step("a", 3n, 0n, figures(exact(5n), 33331n, 1n)),
  ]));
  assert.deepEqual(summary.findings, [
    { code: "used-mismatch", step: "a", position: 0, expected: "9/2", observed: "5" },
    { code: "remaining-mismatch", step: "a", position: 0, expected: "33330", observed: "33331" },
    { code: "charged-mismatch", step: "a", position: 0, expected: "0", observed: "1" },
  ]);
  assert.equal(summary.status, "flagged");

  // An equal value in non-canonical form is not a mismatch.
  const scaled = window([step("a", 3n, 0n, figures({ numerator: 18n, denominator: 4n }, 33330n, 0n))]);
  assert.equal(summarizeLedgerCapacityAudit(scaled).status, "consistent");
});

test("recorded figures moving backwards are monotonicity violations", () => {
  // Step b matches the replay; only the recorded series runs the wrong way.
  const summary = summarizeLedgerCapacityAudit(window([
    step("a", 3n, 0n, figures(exact(20n), 33000n, 50n)),
    step("b", 10n, 40n, figures(exact(39n, 2n), 33320n, 40n)),
  ], { chargeCapBps: 100n }));
  assert.deepEqual(summary.findings.filter(f => f.step === "b"), [
    { code: "used-decreased", step: "b", position: 1, expected: "20", observed: "39/2" },
    { code: "remaining-increased", step: "b", position: 1, expected: "33000", observed: "33320" },
    { code: "charged-decreased", step: "b", position: 1, expected: "50", observed: "40" },
  ]);
  assert.deepEqual(summary.findings.filter(f => f.step === "a").map(f => f.code),
    ["used-mismatch", "remaining-mismatch", "charged-mismatch"]);

  // The first recorded figure is held against the opening state.
  assert.deepEqual(codes(window([step("a", 0n, 0n, figures(exact(0n), 33334n, 0n))])),
    ["remaining-mismatch", "remaining-increased"]);
});

test("missing figures are gaps, so the replay stays unverified", () => {
  const summary = summarizeLedgerCapacityAudit(window([
    step("bare", 3n),
    step("partial", 10n, 0n, { used: exact(39n, 2n) }),
  ]));
  assert.equal(summary.status, "incomplete");
  assert.equal(summary.verified, false);
  assert.deepEqual(summary.gaps, [
    { step: "bare", position: 0, figure: "used" },
    { step: "bare", position: 0, figure: "remainingUnits" },
    { step: "bare", position: 0, figure: "charged" },
    { step: "partial", position: 1, figure: "remainingUnits" },
    { step: "partial", position: 1, figure: "charged" },
  ]);
  assert.deepEqual(summary.findings, []);

  // One missing figure is enough.
  const one = summarizeLedgerCapacityAudit(window([step("a", 3n, 0n, { used: exact(9n, 2n), remainingUnits: 33330n })]));
  assert.deepEqual([one.status, one.verified, one.gaps], ["incomplete", false, [{ step: "a", position: 0, figure: "charged" }]]);

  // A gap after an unrecorded step keeps the last recorded figure as its baseline.
  const later = summarizeLedgerCapacityAudit(window([
    step("a", 3n, 0n, { remainingUnits: 33330n }),
    step("b", 10n),
    step("c", 0n, 0n, { remainingUnits: 33331n }),
  ]));
  assert.deepEqual(later.findings.map(f => [f.code, f.expected, f.observed]),
    [["remaining-mismatch", "33320", "33331"], ["remaining-increased", "33330", "33331"]]);
  assert.equal(later.status, "flagged");
  assert.equal(later.gaps.length, 7);
});

test("malformed or negative input is refused with nothing returned", () => {
  const refuse = (input: unknown, message: string) =>
    assert.throws(() => summarizeLedgerCapacityAudit(input as LedgerCapacityAuditInput), { name: "RangeError", message });
  const bad = (value: Record<string, unknown>) => window([{ ...step("a", 1n), ...value } as LedgerCapacityStep]);

  refuse(null, "invalid capacity audit input");
  refuse(bad({ units: -1n }), "step 0: invalid units");
  refuse(bad({ units: 1 }), "step 0: invalid units");
  refuse(bad({ charge: -1n }), "step 0: invalid charge");
  refuse(bad({ id: "" }), "step 0: invalid step id");
  refuse(bad({ id: 7 }), "step 0: invalid step id");
  refuse(bad({ recorded: null }), "step 0: invalid recorded figures");
  refuse(bad({ recorded: { used: { numerator: -1n, denominator: 1n } } }), "step 0: invalid recorded used");
  refuse(bad({ recorded: { used: { numerator: 1n, denominator: 0n } } }), "step 0: invalid recorded used");
  refuse(bad({ recorded: { used: null } }), "step 0: invalid recorded used");
  refuse(bad({ recorded: { remainingUnits: -1n } }), "step 0: invalid recorded remaining units");
  refuse(bad({ recorded: { charged: 1 } }), "step 0: invalid recorded charge");
  refuse(window([step("a", 1n), step("b", 1n), step("a", 1n)]), "step 2: repeats step 0");
  refuse(window([step("a", 1n), null as unknown as LedgerCapacityStep]), "step 1: invalid step");
  refuse(window("steps" as unknown as LedgerCapacityStep[]), "invalid capacity steps");

  // A valid breach before a malformed step still returns nothing.
  refuse(window([step("over", 40000n), step("neg", -1n)]), "step 1: invalid units");

  for (const upperPrice of [exact(0n), { numerator: 1n, denominator: 0n }, { numerator: -1n, denominator: 1n },
    { numerator: 3, denominator: 2 }, null]) refuse(window([], { upperPrice: upperPrice as Exact }), "unknown upper price");
  const charges = [{ principal: 0n }, { principal: -5n }, { principal: 1 }, { chargeCapBps: 10001n }, { chargeCapBps: -1n }];
  for (const charge of charges)
    refuse(window([], charge as Partial<LedgerCapacityAuditInput>), "invalid charge cap");
  const boosts = [{ capBps: 10001n }, { capBps: -1n }, { capBps: 5 }, { eligibleCents: -1n }, { absoluteCents: 1 }];
  for (const boost of boosts)
    refuse(window([], { boost: { ...window([]).boost, ...boost } as LedgerCapacityAuditInput["boost"] }), "invalid boost cap");
  refuse(window([], { boost: null as unknown as LedgerCapacityAuditInput["boost"] }), "invalid boost cap");
});

test("prototype-named ids are ordinary ids, and repeats are refused", () => {
  const summary = summarizeLedgerCapacityAudit(window([step("__proto__", 1n), step("constructor", 1n), step("toString", 1n)]));
  assert.deepEqual(summary.steps.map(s => s.id), ["__proto__", "constructor", "toString"]);
  assert.throws(() => summarizeLedgerCapacityAudit(window([step("__proto__", 1n), step("__proto__", 1n)])),
    { name: "RangeError", message: "step 1: repeats step 0" });
});

test("the audit is pure: frozen input, unchanged input, repeatable output", () => {
  const freeze = <T>(value: T): T => {
    if (typeof value === "object" && value !== null) {
      for (const inner of Object.values(value)) freeze(inner);
      Object.freeze(value);
    }
    return value;
  };
  const build = () => window([
    step("a", 3n, 0n, figures({ numerator: 18n, denominator: 4n }, 33330n, 0n)),
    step("b", 40000n, 2n),
  ], { upperPrice: { numerator: 6n, denominator: 4n } });
  const input = freeze(build());
  const first = summarizeLedgerCapacityAudit(input);
  assert.deepEqual(summarizeLedgerCapacityAudit(input), first);
  assert.deepEqual(input, build());
  assert.deepEqual(first.upperPrice, exact(3n, 2n));
  assert.notEqual(first.upperPrice, input.upperPrice);
  assert.deepEqual(first.findings.map(f => f.code), ["units-over-capacity", "charge-over-capacity"]);
});
