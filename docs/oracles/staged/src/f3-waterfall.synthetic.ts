// Literal, independent witnesses transcribed from F3 §5a Tables A and B.
import { rational } from "./rational.js";
import { boundedFee, inverse, messageFee, priorityFee, referenceGap, waterfall, U64_MAX } from "./f3-waterfall.js";
import type { Sheet, Leg } from "./f3-waterfall.js";

const legs: readonly Leg[] = [
  { id: "bark", rate: rational(60n, 10000n) }, { id: "creator", rate: rational(3n, 10000n) },
  { id: "support", rate: rational(5n, 10000n) }, { id: "pool", rate: rational(12n, 10000n) },
];
export const common: Sheet = { synthetic: true, stages: [{ policy: "printed-largest-remainder", legs }] };
export const sequential: Sheet = { synthetic: true, stages: [
  { policy: "printed-largest-remainder", legs: legs.slice(0, 3) },
  { policy: "printed-largest-remainder", legs: legs.slice(3) },
] };
const reverseSequential: Sheet = { synthetic: true, stages: [...sequential.stages].reverse() };
export const q03: Sheet = { synthetic: true, stages: [{ policy: "bark-residual", legs, barkId: "bark", barkMaximum: U64_MAX }] };
const tie: Sheet = { synthetic: true, stages: [{ policy: "printed-largest-remainder", legs: [
  { id: "bark", rate: rational(1n, 10000n) }, { id: "creator", rate: rational(1n, 10000n) },
  { id: "support", rate: rational(0n) }, { id: "pool", rate: rational(0n) },
] }] };
const nearOne: Sheet = { synthetic: true, stages: [{ policy: "printed-largest-remainder", legs: [
  { id: "bark", rate: rational(9999n, 10000n) },
] }] };
const zero: Sheet = { synthetic: true, stages: [{ policy: "printed-largest-remainder", legs: [
  { id: "bark", rate: rational(0n) },
] }] };

export type WaterfallInput =
  | { op: "waterfall"; sheet: Sheet; gross: bigint }
  | { op: "inverse"; sheet: Sheet; target: bigint }
  | { op: "bounded"; base: bigint; numerator: bigint; denominator: bigint; minimum: bigint; maximum: bigint }
  | { op: "impact"; reference: bigint; execution: bigint }
  | { op: "priority"; units: bigint; micros: bigint }
  | { op: "message"; full: bigint | null; base: bigint; priority: bigint };

export function evaluateWaterfall(input: WaterfallInput) {
  try {
    switch (input.op) {
      case "waterfall": {
        const w = waterfall(input.sheet, input.gross);
        // Every stage base, exact charge and beneficiary allocation is exposed.
        return { gross: w.gross, fee: w.fee, net: w.net, idealRate: w.idealRate,
          stages: w.stages.map(s => ({ base: s.base, rawTotal: s.rawTotal, fee: s.fee, net: s.net,
            allocations: s.legs.map(l => l.payable), exact: s.legs.map(l => l.exact) })) };
      }
      case "inverse": return inverse(input.sheet, input.target);
      case "bounded": return boundedFee(input.base, rational(input.numerator, input.denominator), input.minimum, input.maximum);
      case "impact": return referenceGap(input.reference, input.execution);
      case "priority": return priorityFee(input.units, input.micros);
      case "message": return messageFee(input.full, input.base, input.priority);
    }
  } catch (e) {
    if (!(e instanceof RangeError)) throw e;
    return { refused: true };
  }
}
type Vector = { id: string; synthetic: true; input: WaterfallInput; expected: unknown };
const vec = (id: string, input: WaterfallInput, expected: unknown): Vector => ({ id: "f3." + id, synthetic: true, input, expected });

const aRows: readonly (readonly [bigint, bigint, readonly bigint[], bigint])[] = [
  [0n, 0n, [0n,0n,0n,0n], 0n], [1n,1n,[1n,0n,0n,0n],0n], [2n,1n,[1n,0n,0n,0n],1n],
  [125n,1n,[1n,0n,0n,0n],124n], [126n,2n,[1n,0n,0n,1n],124n],
  [208n,2n,[1n,0n,0n,1n],206n], [209n,2n,[2n,0n,0n,0n],207n],
  [9999n,80n,[60n,3n,5n,12n],9919n], [10000n,80n,[60n,3n,5n,12n],9920n],
  [10001n,81n,[61n,3n,5n,12n],9920n],
  [18446744073709551615n,147573952589676413n,[110680464442257310n,5534023222112865n,9223372036854776n,22136092888451462n],18299170121119875202n],
];
// Literal rates transcribed separately (no implementation result used to form expected values).
function expectedA(gross: bigint, fee: bigint, allocations: readonly bigint[], net: bigint) {
  return { gross, fee, net, idealRate: rational(1n,125n), stages: [{
    base: gross, rawTotal: rational(gross*80n,10000n), fee, net, allocations,
    exact: [60n,3n,5n,12n].map(b => rational(gross*b,10000n)),
  }] };
}
function seqExpected(gross: bigint, first: bigint, lpExactN: bigint, lpExactD: bigint,
  lp: bigint, service: bigint, creator: bigint, support: bigint, net: bigint) {
  const base = gross - first;
  const lpExact = rational(lpExactN, lpExactD);
  return { gross, fee: first+lp, net, idealRate: rational(49949n,6250000n), stages: [
    { base: gross, rawTotal: rational(first), fee: first, net: base,
      allocations: [service,creator,support], exact: [service,creator,support].map(n => rational(n)) },
    { base, rawTotal: lpExact, fee: lp, net, allocations: [lp], exact: [lpExact] },
  ] };
}
function singleExpected(gross: bigint, rateN: bigint, rateD: bigint, fee: bigint, net: bigint) {
  const exact = rational(gross*rateN,rateD);
  return { gross, fee, net, idealRate: rational(rateN,rateD), stages: [
    { base: gross, rawTotal: exact, fee, net, allocations: [fee], exact: [exact] }
  ] };
}
function tieExpected(gross: bigint, fee: bigint, allocations: bigint[], net: bigint) {
  return { gross, fee, net, idealRate: rational(1n,5000n), stages: [
    { base: gross, rawTotal: rational(gross,5000n), fee, net, allocations,
      exact: [rational(gross,10000n),rational(gross,10000n),rational(0n),rational(0n)] }
  ] };
}
export const waterfallVectors: readonly Vector[] = [
  ...aRows.map(([gross,fee,allocations,net]) => vec("A.gross-"+gross,{op:"waterfall",sheet:common,gross}, expectedA(gross,fee,allocations,net))),
  vec("A.negative",{op:"waterfall",sheet:common,gross:-1n},{refused:true}),
  vec("A.overflow",{op:"waterfall",sheet:common,gross:U64_MAX+1n},{refused:true}),
  vec("A.zero-rate",{op:"waterfall",sheet:zero,gross:10000n},singleExpected(10000n,0n,1n,0n,10000n)),
  vec("A.near-one-9999",{op:"waterfall",sheet:nearOne,gross:9999n},singleExpected(9999n,9999n,10000n,9999n,0n)),
  vec("A.near-one-10000",{op:"waterfall",sheet:nearOne,gross:10000n},singleExpected(10000n,9999n,10000n,9999n,1n)),
  ...([[1n,1n,[1n,0n,0n,0n],0n],[5000n,1n,[1n,0n,0n,0n],4999n],[5001n,2n,[1n,1n,0n,0n],4999n]] as const)
    .map(([gross,fee,allocation,net])=>vec("A.tie-"+gross,{op:"waterfall",sheet:tie,gross},tieExpected(gross,fee,[...allocation],net))),
  ...([[124n,125n,123n],[125n,127n,124n],[9920n,10000n,9919n],
    [18299170121119875202n,18446744073709551615n,18299170121119875201n]] as const)
    .map(([target,gross,predecessorNet])=>vec("A.inverse-"+target,{op:"inverse",sheet:common,target},{gross,net:target,predecessorNet})),
  vec("A.inverse-zero",{op:"inverse",sheet:common,target:0n},{refused:true}),
  vec("A.inverse-unreachable",{op:"inverse",sheet:common,target:18299170121119875203n},{refused:true}),
  ...([5n,6n,7n]).map(base => vec("A.cap-"+base,{op:"bounded",base,numerator:1n,denominator:3n,minimum:0n,maximum:2n},
    {raw:rational(base,3n),bounded:base===5n?rational(5n,3n):rational(2n),payable:2n})),
  vec("A.minimum",{op:"bounded",base:1n,numerator:1n,denominator:3n,minimum:1n,maximum:2n},
    {raw:rational(1n,3n),bounded:rational(1n),payable:1n}),
  vec("Q03.bark-only-residual",{op:"waterfall",sheet:q03,gross:10001n},expectedA(10001n,81n,[61n,3n,5n,12n],9920n)),
  vec("Q03.excess-residual-refused",{op:"waterfall",sheet:q03,gross:126n},{refused:true}),
  vec("Q03.inverse-with-unproven-domain",{op:"inverse",sheet:q03,target:124n},{refused:true}),
  vec("B.sequential-six",{op:"waterfall",sheet:sequential,gross:1000000000n},seqExpected(1000000000n,6800000n,1191840n,1n,1191840n,6000000n,300000n,500000n,992008160n)),
  vec("B.common-six",{op:"waterfall",sheet:common,gross:1000000000n},expectedA(1000000000n,8000000n,[6000000n,300000n,500000n,1200000n],992000000n)),
  vec("B.sequential-two",{op:"waterfall",sheet:sequential,gross:100000n},seqExpected(100000n,680n,14898n,125n,120n,600n,30n,50n,99200n)),
  vec("B.reverse-two",{op:"waterfall",sheet:reverseSequential,gross:100000n},{
    gross:100000n,fee:800n,net:99200n,idealRate:rational(49949n,6250000n),stages:[
      {base:100000n,rawTotal:rational(120n),fee:120n,net:99880n,allocations:[120n],exact:[rational(120n)]},
      {base:99880n,rawTotal:rational(84898n,125n),fee:680n,net:99200n,allocations:[600n,30n,50n],
        exact:[rational(14982n,25n),rational(7491n,250n),rational(2497n,50n)]},
    ]
  }),
  vec("B.inverse",{op:"inverse",sheet:sequential,target:99200n},{gross:100000n,net:99200n,predecessorNet:99199n}),
  vec("B.adverse",{op:"impact",reference:2000n,execution:1990n},{adverse:10n,favourable:0n,ratio:rational(1n,200n)}),
  vec("B.favourable",{op:"impact",reference:2000n,execution:2010n},{adverse:0n,favourable:10n,ratio:rational(0n)}),
  ...([9n,10n,11n]).map(micros => vec("B.priority-"+micros,{op:"priority",units:100000n,micros},{raw:rational(micros,10n),payable:micros===11n?2n:1n})),
  vec("B.message",{op:"message",full:12n,base:10n,priority:2n},{payable:12n}),
  vec("B.message-unknown",{op:"message",full:null,base:10n,priority:2n},{payable:null}),
];
