import { amount, check, evidence } from "./guard.js";

export interface FeeSheet {
  readonly synthetic: true;
  readonly provisional: true;
  readonly profile: "test";
  readonly version: string;
  // Stages are ordered. Each stage uses its opening balance as the common basis.
  // Stable row order breaks equal remainders.
  readonly stages: readonly (readonly { category: string; bps: bigint }[])[];
}
const denominator = 10_000n;
const ceil = (n: bigint, d: bigint) => (n + d - 1n) / d;

function stageRate(stage: FeeSheet["stages"][number]) {
  check(stage.length > 0, "missing stage");
  const sum = stage.reduce((n, r) => n + amount(r.bps), 0n);
  check(sum < denominator, "stage consumes entire basis");
  return sum;
}
function validate(sheet: FeeSheet) {
  check(sheet.synthetic === true && sheet.provisional === true && sheet.profile === "test" && sheet.version.trim() && sheet.stages.length, "missing provisional sheet");
  const ids = sheet.stages.flat().map(row => row.category);
  check(ids.every(id => id.trim()) && new Set(ids).size === ids.length, "duplicate or empty charge");
}

/**
 * Candidate rule, not approved (owner pick A2, 8 Dec 2026). Nothing selects it: priceTerms prices
 * with `waterfall` below, the trunk's rule. A66 proposed it for Q03: every leg is priced on the same
 * trade notional and floored. The rule is chosen with the zero-fee work (F1-F10). Stage order
 * remains part of the reviewed sheet.
 */
export function notionalWaterfall(notional: bigint, sheet: FeeSheet) {
  validate(sheet);
  amount(notional);
  sheet.stages.forEach(stageRate);
  const rates = sheet.stages.flat();
  const aggregate = notional * stageRate(rates) / denominator; // floor of the summed rates
  const rows = rates.map(({ category, bps }) => {
    const numerator = notional * bps;
    return { category, exactUnits: { numerator, denominator }, units: numerator / denominator };
  });
  const floors = rows.reduce((sum, row) => sum + row.units, 0n);
  // Only Bark's own positive-rate service row may take the rounding residual. A sheet without one
  // (a 0% Bark fee) stays valid on every notional: the residual is then not charged at all, so the
  // payer pays the sum of the floored legs and no recipient is paid above its own rate.
  const service = rows.find(row => row.category === "service" && row.exactUnits.numerator > 0n);
  const disclosedResidual = service ? aggregate - floors : 0n;
  if (service) service.units += disclosedResidual;
  const total = floors + disclosedResidual;
  return { ...evidence, total, net: notional - total, rows, disclosedResidual };
}

/** Signed carry per charge category, in ten-thousandths of a base unit. Omitted categories carry nothing. */
export type FeeCarry = Readonly<Record<string, bigint>>;

function carried(sheet: FeeSheet, carry: FeeCarry) {
  const rows = sheet.stages.flat();
  check(carry !== null && typeof carry === "object" &&
    Object.keys(carry).every(category => rows.some(row => row.category === category)), "unknown carry category");
  const of = (category: string) => Object.hasOwn(carry, category) ? carry[category] : 0n;
  for (const stage of sheet.stages) {
    check(stage.every(({ category, bps }) => {
      const value = of(category);
      return typeof value === "bigint" && value > -denominator && (bps > 0n || value === 0n);
    }) && stage.reduce((n, row) => n + of(row.category), 0n) === 0n, "invalid fee carry");
  }
  return of;
}

/**
 * Aggregate ceiling per stage, allocated by largest remainder with carry.
 *
 * The amount charged is unchanged by the carry: ceil(basis × stage rate). Each row's target is its
 * carry plus its exact share of this charge. Whole units of a non-negative target are allocated and
 * the units left go one each to the largest remainders, in stable row order on a tie. Called without
 * a carry this is the stateless rule. Passing each result's `carry` into the next call makes a
 * fraction that loses a unit on one charge owed on the next, so no row's earned share is dropped.
 *
 * Carry invariants, per stage: rows sum to zero, each is above −1 unit, a zero-rate row stays at
 * zero. `roundUp` is what the ceiling charged above the exact shares; it is credited to the row
 * furthest ahead of its entitlement. For every row, units allocated so far + carry = exact shares
 * earned + round-ups credited.
 */
export function waterfall(gross: bigint, sheet: FeeSheet, carry: FeeCarry = {}) {
  validate(sheet);
  const carryOf = carried(sheet, carry);
  let net = amount(gross);
  const roundUps: bigint[] = [];
  const rows = sheet.stages.flatMap(stage => {
    const basis = net;
    const charged = ceil(basis * stageRate(stage), denominator);
    const lines = stage.map(({ category, bps }) => {
      const numerator = basis * bps;
      const target = carryOf(category) + numerator;
      const units = target < 0n ? 0n : target / denominator;
      return { category, basis, exactUnits: { numerator, denominator }, units, carry: target - units * denominator };
    });
    let left = charged - lines.reduce((n, line) => n + line.units, 0n);
    if (left > 0n) {
      const ranked = lines.filter(line => line.carry > 0n)
        .sort((a, b) => a.carry === b.carry ? 0 : a.carry < b.carry ? 1 : -1);
      for (const line of ranked) {
        if (left === 0n) break;
        line.units++;
        line.carry -= denominator;
        left--;
      }
      check(left === 0n, "inconsistent fee carry");
    }
    // Rows allocated ahead cannot be debited, so the others wait: least owed first.
    for (; left < 0n; left++) {
      const line = lines.reduce<typeof lines[number] | undefined>((least, candidate) =>
        candidate.units > 0n && (!least || candidate.carry <= least.carry) ? candidate : least, undefined);
      check(line, "inconsistent fee carry");
      line.units--;
      line.carry += denominator;
    }
    const roundUp = charged * denominator - lines.reduce((n, line) => n + line.exactUnits.numerator, 0n);
    if (roundUp > 0n) lines.reduce((ahead, line) => line.carry < ahead.carry ? line : ahead).carry += roundUp;
    roundUps.push(roundUp);
    net -= charged;
    return lines;
  });
  return { ...evidence, gross, total: gross - net, net, rows,
    carry: Object.fromEntries(rows.map(row => [row.category, row.carry])) as FeeCarry,
    rounding: { denominator, roundUps } };
}

export function minimumGross(target: bigint, sheet: FeeSheet) {
  validate(sheet);
  return [...sheet.stages].reverse().reduce((n, stage) =>
    amount(ceil(n * denominator, denominator - stageRate(stage))), amount(target));
}

export function boundedCharge(basis: bigint, numerator: bigint, divisor: bigint, min: bigint, max: bigint) {
  check(divisor > 0n && amount(min) <= amount(max), "invalid fee bounds");
  const raw = amount(basis) * amount(numerator);
  const bounded = raw < min * divisor ? min * divisor : raw > max * divisor ? max * divisor : raw;
  return { ...evidence, raw, bounded, denominator: divisor, payable: ceil(bounded, divisor) };
}

export function networkCost(limit: bigint, microPrice: bigint, fullMessageFee: bigint | null) {
  const priority = boundedCharge(limit, microPrice, 1_000_000n, 0n, (1n << 64n) - 1n);
  check(priority.raw === priority.bounded, "priority overflow");
  if (fullMessageFee !== null) check(amount(fullMessageFee) >= priority.payable, "inconsistent message fee");
  return { ...evidence, priority, gas: fullMessageFee ?? "unknown" };
}

export function benchmark(reference: bigint, execution: bigint) {
  check(amount(reference) > 0n, "missing benchmark basis");
  const difference = reference - amount(execution);
  return { ...evidence, adverse: difference > 0n ? difference : 0n, favourable: difference < 0n ? -difference : 0n, basis: reference };
}
