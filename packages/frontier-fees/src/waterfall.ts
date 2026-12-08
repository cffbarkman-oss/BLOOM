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

/** Q03 prices every leg on the same trade notional. Stage order remains part of the reviewed sheet. */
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

/** Historical aggregate-ceiling candidate used by the comparison kit. */
export function waterfall(gross: bigint, sheet: FeeSheet) {
  validate(sheet);
  let net = amount(gross);
  const rows = sheet.stages.flatMap(stage => {
    const basis = net;
    const charged = ceil(basis * stageRate(stage), denominator);
    const lines = stage.map(({ category, bps }) => {
      const numerator = basis * bps;
      return { category, basis, exactUnits: { numerator, denominator }, units: numerator / denominator };
    });
    let dust = charged - lines.reduce((n, line) => n + line.units, 0n);
    const ranked = [...lines].sort((a, b) => {
      const diff = b.exactUnits.numerator % denominator - a.exactUnits.numerator % denominator;
      return diff > 0n ? 1 : diff < 0n ? -1 : 0;
    });
    for (const line of ranked) {
      if (dust === 0n) break;
      line.units++;
      dust--;
    }
    net -= charged;
    return lines;
  });
  return { ...evidence, gross, total: gross - net, net, rows };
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
