import assert from "node:assert/strict";
import test from "node:test";
import { evaluateF1Vector, f1Vectors } from "../src/f1-vectors.synthetic.js";
import type { CurveState, QuoteResult } from "../src/f1.js";
import type { Rational } from "../src/rational.js";

// Expected values derived from §4/§5a equations and hand vectors, never
// from the frontier implementation. Construct literal fractions without
// calling the oracle's rational normalization or quote helpers.
const F = (numerator: bigint, denominator = 1n): Rational => ({ numerator, denominator });
const S = (sold: bigint, x: Rational, y: Rational, backing: bigint): CurveState => ({ sold, x, y, backing });
const Z = [0n, 0n, 0n, 0n];
const Q = (
  debit: bigint, receipt: bigint, principal: bigint, fees: readonly bigint[],
  feeTotal: bigint, exact: Rational, stage: Rational, state: CurveState,
): QuoteResult => ({
  status: "quoted", debit, receipt, principal, fees, feeTotal, exact, stage, state, executable: receipt > 0n,
});
const refused = (reason: string): QuoteResult => ({ status: "refused", reason });
const preferredTerminal = S(800000000000000n, F(800000000000000n, 3n), F(100000000000n, 3n), 25000000000n);
const preferredOneShot = Q(
  25000000000n, 800000000000000n, 25000000000n, Z, 0n,
  F(800000000000000n), F(800000000000000n), preferredTerminal,
);
const preferredLastState = S(800000000000000n, F(800000000000000n, 3n), F(100000000003n, 3n), 25000000001n);
const preferredLastStage = F(79984199886355911534076328n, 100000000003n);
const U = 18446744073709551615n;

// Each vector included in the report-only differential has an independent
// expectation; coverage cannot silently discard a vector or a refusal.
const expected: Readonly<Record<string, unknown>> = {
  "preferred.opening-6x6": S(0n, F(3200000000000000n, 3n), F(25000000000n, 3n), 0n),
  "preferred.opening-budget": 25000000000n,
  "preferred.buy-one-quote": Q(1n, 127999n, 1n, Z, 0n,
    F(3200000000000000n, 25000000003n), F(3200000000000000n, 25000000003n),
    S(127999n, F(3199999999616003n, 3n), F(25000000003n, 3n), 1n)),
  "preferred.buy-one-token": Q(1n, 1n, 1n, Z, 0n,
    F(25000000000n, 3199999999999997n), F(3200000000000000n, 25000000003n),
    S(1n, F(3199999999999997n, 3n), F(25000000003n, 3n), 1n)),
  "preferred.buy-small": Q(1234567n, 158001168436n, 1234567n, Z, 0n,
    F(3950614400000000000000n, 25003703701n), F(3950614400000000000000n, 25003703701n),
    S(158001168436n, F(3199525996494692n, 3n), F(25003703701n, 3n), 1234567n)),
  "preferred.sell-small": Q(1234567n, 9n, 9n, Z, 0n,
    F(30868747467032467n, 3199526000198393n), F(30868747467032467n, 3199526000198393n),
    S(157999933869n, F(3199526000198393n, 3n), F(25003703674n, 3n), 1234558n)),
  "preferred.sell-one-quote": Q(127963n, 1n, 1n, Z, 0n,
    F(1599762998247346n, 12501851849n), F(3199548936691063n, 3199525996878581n),
    S(158001040473n, F(3199525996878581n, 3n), F(25003703698n, 3n), 1234566n)),
  "preferred.one-shot-in": preferredOneShot,
  "preferred.one-shot-out": { ...preferredOneShot, exact: F(25000000000n) },
  "preferred.cap-minus-one": Q(24999999999n, 799999999991999n, 24999999999n, Z, 0n,
    F(79999999996800000000000000n, 99999999997n), F(79999999996800000000000000n, 99999999997n),
    S(799999999991999n, F(800000000024003n, 3n), F(99999999997n, 3n), 24999999999n)),
  "preferred.cap-plus-one": refused("above-budget"),
  "preferred.after-small-budget": 24998765434n,
  "preferred.last-in": Q(24998765434n, 799841998831564n, 24998765434n, Z, 0n,
    F(799841998831564n), preferredLastStage, preferredLastState),
  "preferred.last-out": Q(24998765434n, 799841998831564n, 24998765434n, Z, 0n,
    F(4999753086600003615604591n, 200000000000000n), preferredLastStage, preferredLastState),
  "preferred.graduated-budget": 0n,
  "preferred.graduated-buy-refused": refused("sale-complete"),
  "preferred.graduated-sell-one": Q(1n, 0n, 0n, Z, 0n,
    F(100000000000n, 800000000000003n), F(100000000000n, 800000000000003n),
    S(799999999999999n, F(800000000000003n, 3n), F(100000000000n, 3n), 25000000000n)),
  "preferred.integer-disclosure": {
    openingTokenDifference: { sign: "negative", magnitude: F(2n, 3n) },
    openingQuoteDifference: { sign: "positive", magnitude: F(2n, 3n) },
    idealPrincipal: 25000000000n,
    venuePrincipal: 25000000003n,
    principalDifference: 3n,
    idealTerminalPrice: F(1n, 8000n),
    venueTerminalPrice: F(33333333337n, 266666666666666n),
    terminalPriceDifference: { sign: "positive", magnitude: F(14667n, 1066666666666664000n) },
    parityResidual: 29334n,
    saleShortfallAtTarget: 16001n,
  },
  "preferred.fee-bearing-terminal": Q(
    25201612904n, 800000000000000n, 25000000000n,
    [151209677n, 7560484n, 12600807n, 30241936n], 201612904n,
    F(800000000000000n), F(800000000000000n), preferredTerminal,
  ),

  "toy.opening": S(0n, F(16n), F(3n), 0n),
  "toy.buy-zero": refused("invalid-request"),
  "toy.buy-dust": Q(1n, 0n, 0n, [1n, 0n, 0n, 0n], 1n, F(48n, 13n), F(0n), S(0n, F(16n), F(3n), 0n)),
  "toy.buy-two": Q(2n, 4n, 1n, [1n, 0n, 0n, 0n], 1n, F(6n), F(4n), S(4n, F(12n), F(4n), 1n)),
  "toy.buy-five": Q(5n, 9n, 4n, [1n, 0n, 0n, 0n], 1n, F(48n, 5n), F(64n, 7n), S(9n, F(7n), F(7n), 4n)),
  "toy.buy-nine-out": Q(5n, 9n, 4n, [1n, 0n, 0n, 0n], 1n, F(30n, 7n), F(64n, 7n), S(9n, F(7n), F(7n), 4n)),
  "toy.sell-one": Q(1n, 0n, 0n, Z, 0n, F(63n, 80n), F(7n, 8n), S(8n, F(8n), F(7n), 4n)),
  "toy.sell-two": Q(2n, 0n, 1n, [1n, 0n, 0n, 0n], 1n, F(7n, 5n), F(14n, 9n), S(7n, F(9n), F(6n), 3n)),
  "toy.sell-nine": Q(9n, 2n, 3n, [1n, 0n, 0n, 0n], 1n, F(567n, 160n), F(63n, 16n), S(0n, F(16n), F(4n), 1n)),
  "toy.sell-two-out": Q(6n, 2n, 3n, [1n, 0n, 0n, 0n], 1n, F(21n, 4n), F(42n, 13n), S(3n, F(13n), F(4n), 1n)),
  "toy.sell-above-held": refused("above-inventory"),
  "toy.remaining-budget": 7n,
  "toy.final-minus-one": Q(6n, 2n, 5n, [1n, 0n, 0n, 0n], 1n, F(3n), F(35n, 12n), S(11n, F(5n), F(12n), 9n)),
  "toy.final-at-cap": Q(7n, 3n, 6n, [1n, 0n, 0n, 0n], 1n, F(3n), F(42n, 13n), S(12n, F(4n), F(13n), 10n)),
  "toy.final-above-cap": refused("above-budget"),

  "coarse.opening": S(0n, F(25n), F(3n, 2n), 0n),
  "coarse.finish": Q(1n, 10n, 1n, Z, 0n, F(10n), F(10n), S(10n, F(15n), F(5n, 2n), 1n)),
  "coarse.integer-disclosure": {
    openingTokenDifference: { sign: "zero", magnitude: F(0n) },
    openingQuoteDifference: { sign: "positive", magnitude: F(1n, 2n) },
    idealPrincipal: 1n, venuePrincipal: 2n, principalDifference: 1n,
    idealTerminalPrice: F(1n, 6n), venueTerminalPrice: F(4n, 15n),
    terminalPriceDifference: { sign: "positive", magnitude: F(1n, 10n) },
    parityResidual: 9n, saleShortfallAtTarget: 2n,
  },

  "minimum.finish-one": Q(1n, 2n, 1n, Z, 0n, F(2n), F(2n), S(2n, F(2n), F(2n), 1n)),
  "wide.cap-minus-one": Q(
    4611686018427387902n, 9223372036854775804n, 4611686018427387902n, Z, 0n,
    F(85070591730234615810503419636813398024n, 9223372036854775805n),
    F(85070591730234615810503419636813398024n, 9223372036854775805n),
    S(9223372036854775804n, F(9223372036854775808n), F(9223372036854775805n), 4611686018427387902n),
  ),
  "wide.cap": Q(
    4611686018427387903n, 9223372036854775806n, 4611686018427387903n, Z, 0n,
    F(9223372036854775806n), F(9223372036854775806n),
    S(9223372036854775806n, F(9223372036854775806n), F(9223372036854775806n), 4611686018427387903n),
  ),
  "wide.cap-plus-one": refused("above-budget"),
  "u64.max-minus-one": Q(U - 1n, 1n, U - 1n, Z, 0n, F(73786976294838206456n, 36893488147419103229n),
    F(73786976294838206456n, 36893488147419103229n), S(1n, F(3n), F(36893488147419103229n), U - 1n)),
  "u64.max-debit": Q(U, 2n, U, Z, 0n, F(2n), F(2n), S(2n, F(2n), F(36893488147419103230n), U)),
  "u64.max-plus-one": refused("above-budget"),
};

test("F1 fixed synthetic vector inputs and independent expectations have identical coverage", () => {
  assert.equal(new Set(f1Vectors.map(row => row.id)).size, f1Vectors.length);
  assert.deepEqual(f1Vectors.map(row => row.id).sort(), Object.keys(expected).map(id => `f1.${id}`).sort());
});
for (const vector of f1Vectors) {
  test(`F1 hand-derived synthetic vector ${vector.id}`, () => {
    assert.equal(vector.synthetic, true);
    assert.deepEqual(evaluateF1Vector(vector.input), expected[vector.id.slice(3)]);
  });
}
