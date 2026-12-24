import assert from "node:assert/strict";
import { test } from "node:test";
import { COST_TERMS, estimateMonthlyCost, type CostTerms, type Usage } from "../src/cost.js";
import type { ProviderProfile } from "../src/providers.js";
import {
  MAX_MATRIX_CENTS,
  summarizeEmbeddedProviderMatrix,
  type EmbeddedPlanCandidate,
  type EmbeddedProviderMatrix,
  type EmbeddedTierSummary,
} from "../src/provider-cost-matrix.js";

/*
 * Hardening of the provider matrix: exact cents, refused inputs, bounds and stable tie-breaks.
 * The profiles are synthetic and no vendor is contacted. Expected amounts are worked out in
 * whole tenths of a cent, never with the code under test.
 */

const CHAIN = "solana:devnet";
const PLANS = ["privy", "turnkeyPayg", "turnkeyPro", "paraFree", "paraStarter"];
const NOTHING: Usage = { maus: 0, signaturesPerUserPerDay: 0 };

function profile(name: string, overrides: Partial<ProviderProfile> = {}): ProviderProfile {
  return { name, custody: "enclave", exportable: true, policyEngine: true, chains: [CHAIN], recovery: "passkey", ...overrides };
}

// Fit scores: Turnkey 27, Privy 22, Para 17.
const TURNKEY = profile("Turnkey");
const PRIVY = profile("Privy", { policyEngine: false });
const PARA = profile("Para", { custody: "mpc" });
const OWNERS: Record<string, ProviderProfile> = {
  privy: PRIVY, turnkeyPayg: TURNKEY, turnkeyPro: TURNKEY, paraFree: PARA, paraStarter: PARA,
};

function candidates(plans: readonly string[] = PLANS, owners: Record<string, ProviderProfile> = OWNERS): EmbeddedPlanCandidate[] {
  return plans.map((plan) => ({ plan, provider: owners[plan]! }));
}

function matrixOf(usages: readonly unknown[], plans: readonly EmbeddedPlanCandidate[] = candidates()): EmbeddedProviderMatrix {
  const tiers = usages.map((usage, at) => ({ label: "t" + at, usage: usage as Usage }));
  return summarizeEmbeddedProviderMatrix({ chain: CHAIN, plans, tiers });
}

function tierOf(usage: unknown, plans?: readonly EmbeddedPlanCandidate[]): EmbeddedTierSummary {
  return matrixOf([usage], plans).tiers[0]!;
}

function centsOf(tier: EmbeddedTierSummary, plan: string): number {
  const entry = tier.ranking.find((candidate) => candidate.plan === plan);
  assert.ok(entry !== undefined, plan + " is not ranked");
  return entry.cents;
}

/** Runs with changed price terms for some plans and always puts the readings back. */
function withTerms<T>(changes: Record<string, Record<string, unknown>>, run: () => T): T {
  const saved = Object.keys(changes).map((plan): [string, CostTerms] => [plan, COST_TERMS[plan]!]);
  try {
    for (const [plan, terms] of saved) COST_TERMS[plan] = { ...terms, ...changes[plan] } as CostTerms;
    return run();
  } finally {
    for (const [plan, terms] of saved) COST_TERMS[plan] = terms;
  }
}

function permutations<T>(items: readonly T[]): T[][] {
  if (items.length <= 1) return [[...items]];
  return items.flatMap((first, at) =>
    permutations([...items.slice(0, at), ...items.slice(at + 1)]).map((rest) => [first, ...rest]));
}

/** The published readings in tenths of a cent, which makes every price whole. */
const METERS: Record<string, { meter: "signatures" | "users"; base: bigint; allowance: bigint; unit: bigint }> = {
  privy: { meter: "signatures", base: 299_000n, allowance: 50_000n, unit: 1n },
  turnkeyPayg: { meter: "signatures", base: 0n, allowance: 25n, unit: 100n },
  turnkeyPro: { meter: "signatures", base: 99_000n, allowance: 25n, unit: 50n },
  paraFree: { meter: "users", base: 0n, allowance: 1_200n, unit: 60n },
  paraStarter: { meter: "users", base: 200_000n, allowance: 2_500n, unit: 60n },
};

function oracleCents(plan: string, users: bigint, signatures: bigint): number {
  const { meter, base, allowance, unit } = METERS[plan]!;
  const used = meter === "signatures" ? signatures : users;
  const billable = used > allowance ? used - allowance : 0n;
  return Number((base + billable * unit + 9n) / 10n);
}

test("a bill of whole cents gains no extra cent", () => {
  // Each exact bill is a whole cent. The float product lands just above it.
  const cases: Array<[string, Usage, number]> = [
    ["turnkeyPayg", { maus: 1, signaturesPerUserPerDay: 28, days: 1 }, 30],
    ["turnkeyPro", { maus: 1, signaturesPerUserPerDay: 606, days: 1 }, 12_805],
    ["privy", { maus: 1, signaturesPerUserPerDay: 50_040, days: 1 }, 29_904],
    ["paraStarter", { maus: 3_434, signaturesPerUserPerDay: 0, days: 1 }, 25_604],
  ];
  for (const [plan, usage, cents] of cases) assert.equal(centsOf(tierOf(usage), plan), cents, plan);
  // One more signature costs a tenth of a cent on Privy. That part rounds up.
  assert.equal(centsOf(tierOf({ maus: 1, signaturesPerUserPerDay: 50_041, days: 1 }), "privy"), 29_905);
});

test("a decimal signing rate adds no phantom signature", () => {
  // 100 x 1.1 x 30 is 3,300. The float product is just above it.
  const tier = tierOf({ maus: 100, signaturesPerUserPerDay: 1.1 });
  assert.equal(tier.signatures, 3_300);
  assert.equal(centsOf(tier, "turnkeyPayg"), 32_750, "3,275 billable signatures at 10 cents");
  assert.equal(centsOf(tier, "turnkeyPro"), 26_275, "9,900 cents and 3,275 signatures at 5 cents");
  // A true part of a signature still counts as one.
  assert.equal(tierOf({ maus: 7, signaturesPerUserPerDay: 1.5, days: 1 }).signatures, 11);
  assert.equal(tierOf({ maus: 1, signaturesPerUserPerDay: Number.MIN_VALUE, days: 1 }).signatures, 1);
  // With 3,300 free signatures that usage fits the free tier.
  // One phantom signature would push it out.
  const edge = withTerms({ turnkeyPayg: { freeSignatures: 3_300 } }, () =>
    tierOf({ maus: 100, signaturesPerUserPerDay: 1.1 }, candidates(["turnkeyPayg"])).ranking[0]!);
  assert.deepEqual([edge.cents, edge.withinFreeTier], [0, true]);
});

test("every plan matches an integer oracle over a usage grid", () => {
  const users = [0, 1, 25, 26, 99, 100, 700, 1_199, 1_200, 1_201, 2_499, 2_500, 2_501, 3_434, 4_150, 12_840, 50_000];
  const tenths = [0, 1, 3, 7, 11, 22, 23, 44, 49, 200, 500, 3_017];
  const cases = users.flatMap((maus) => tenths.flatMap((rate) => [1, 7, 28, 30, 31].map((days) => ({ maus, rate, days }))));
  const matrix = matrixOf(cases.map(({ maus, rate, days }) => ({ maus, signaturesPerUserPerDay: rate / 10, days })));
  assert.equal(matrix.tiers.length, 1_020);
  let compared = 0;
  matrix.tiers.forEach((tier, at) => {
    const { maus, rate, days } = cases[at]!;
    const label = [maus, rate / 10, days].join(" x ");
    const signatures = (BigInt(maus) * BigInt(rate) * BigInt(days) + 9n) / 10n;
    assert.equal(tier.signatures, Number(signatures), label);
    assert.equal(tier.ranking.length, PLANS.length, label);
    for (const entry of tier.ranking) {
      assert.equal(entry.cents, oracleCents(entry.plan, BigInt(maus), signatures), entry.plan + " at " + label);
      // cost.ts prices the same terms in floats. It may add a cent and one signature, nothing more.
      const estimate = estimateMonthlyCost(entry.plan, { maus, signaturesPerUserPerDay: rate / 10, days });
      const gap = Math.round(estimate.usdPerMonth * 100) - entry.cents;
      assert.ok(gap >= 0 && gap <= 11, entry.plan + " at " + label + " differs from cost.ts by " + gap);
      if (estimate.signatures !== tier.signatures) continue;
      assert.equal(entry.withinFreeTier, estimate.withinFreeTier, entry.plan + " free tier at " + label);
      compared += 1;
    }
    for (let i = 1; i < tier.ranking.length; i += 1) {
      assert.ok(tier.ranking[i - 1]!.cents <= tier.ranking[i]!.cents, label);
    }
  });
  assert.ok(compared > 4_500, "most of the 5,100 cells compare the free tier too: " + compared);
});

test("an exact price tie goes to the better fit, not to float noise", () => {
  // Both plans of a pair bill the same exact amount. Float noise used to overprice the better fit.
  const ties: Array<[Usage, [string, string], number]> = [
    [{ maus: 2_500, signaturesPerUserPerDay: 0.81, days: 1 }, ["turnkeyPayg", "paraStarter"], 20_000],
    [{ maus: 2_500, signaturesPerUserPerDay: 1.61, days: 1 }, ["turnkeyPro", "privy"], 29_900],
    [{ maus: 2_780, signaturesPerUserPerDay: 0.35, days: 1 }, ["turnkeyPayg", "paraFree"], 9_480],
    [{ maus: 3_820, signaturesPerUserPerDay: 0.95, days: 1 }, ["turnkeyPro", "paraStarter"], 27_920],
    [{ maus: 12_840, signaturesPerUserPerDay: 1.25, days: 28 }, ["privy", "paraFree"], 69_840],
  ];
  for (const [usage, pair, cents] of ties) {
    for (const listed of [pair, [...pair].reverse()]) {
      const tier = tierOf(usage, candidates(listed));
      assert.deepEqual(tier.ranking.map((entry) => [entry.plan, entry.cents, entry.deltaCents, entry.tied]), [
        [pair[0], cents, 0, true],
        [pair[1], cents, 0, true],
      ]);
      assert.deepEqual(tier.pick, { plan: pair[0], provider: OWNERS[pair[0]]!.name, cents });
      assert.deepEqual(tier.tieBreak, { plans: pair, decidedBy: "fit-score" });
    }
  }
});

test("non-finite and negative usage is refused by field", () => {
  const good = { maus: 10, signaturesPerUserPerDay: 2, days: 30 };
  const notFinite = [NaN, Infinity, -Infinity, "5", null, undefined, 5n, [5], true];
  const negative = [-1, -0.5, -Number.MIN_VALUE, -Number.MAX_VALUE];
  for (const plan of PLANS) {
    const refuse = (usage: unknown, message: string): void => {
      assert.throws(() => tierOf(usage, candidates([plan])), { name: "RangeError", message }, plan + ": " + message);
    };
    for (const field of ["maus", "signaturesPerUserPerDay"]) {
      for (const value of notFinite) refuse({ ...good, [field]: value }, "usage tier t0: expected finite usage (" + field + ")");
      for (const value of negative) refuse({ ...good, [field]: value }, "usage tier t0: usage cannot be negative (" + field + ")");
    }
    for (const days of [NaN, Infinity, -Infinity, 0, -0, -1, "30", null, 30n]) {
      refuse({ ...good, days }, "usage tier t0: expected a finite and positive observation duration (days)");
    }
  }
  // One bad tier refuses the whole matrix, wherever it stands in the list.
  assert.throws(() => matrixOf([good, { ...good, maus: NaN }, good]), /^RangeError: usage tier t1: expected finite usage \(maus\)$/);
  // Only a missing duration means the default month.
  const month = tierOf(good);
  assert.equal(month.signatures, 600);
  assert.deepEqual(tierOf({ maus: 10, signaturesPerUserPerDay: 2 }), month);
  assert.deepEqual(tierOf({ ...good, days: undefined }), month);
});

test("a price term that is not a usable number is refused by field", () => {
  const paraOnly = candidates(["paraFree"]);
  const refuse = (field: string, value: unknown, reason: string): void => {
    withTerms({ privy: { [field]: value } }, () => {
      // No usage reaches any meter here, so the terms themselves must be checked.
      assert.throws(() => tierOf(NOTHING), { name: "RangeError", message: "plan privy: " + reason + " (" + field + ")" }, field + " " + String(value));
      assert.equal(tierOf(NOTHING, paraOnly).pick?.plan, "paraFree", "terms of an unlisted plan are not read");
    });
  };
  const prices = ["baseUsd", "perSignatureUsd", "perMauUsd"];
  const allowances = ["freeSignatures", "freeMau", "includedMau"];
  for (const field of [...prices, ...allowances]) {
    for (const value of [NaN, -Infinity, "0.06", undefined, 1n]) refuse(field, value, "expected finite price terms");
    for (const value of [-0.001, -10]) refuse(field, value, "price terms cannot be negative");
  }
  for (const field of prices) refuse(field, Infinity, "expected finite price terms");
  for (const field of ["baseUsd", ...allowances]) refuse(field, null, "expected finite price terms");
  assert.equal(centsOf(tierOf(NOTHING), "privy"), 29_900, "the readings are back in place");
});

test("an unlimited allowance and an absent meter bill nothing", () => {
  const busy: Usage = { maus: 100_000, signaturesPerUserPerDay: 50 };
  assert.equal(centsOf(tierOf(busy), "privy"), 15_024_900, "299 USD and 149,950,000 x 0.001 USD");
  assert.equal(withTerms({ privy: { freeSignatures: Infinity } }, () => centsOf(tierOf(busy), "privy")), 29_900);
  assert.equal(withTerms({ privy: { perSignatureUsd: null } }, () => centsOf(tierOf(busy), "privy")), 29_900);
  // A plan with both meters bills both, so 97,500 users at 6 cents come on top.
  assert.equal(withTerms({ privy: { perMauUsd: 0.06 } }, () => centsOf(tierOf(busy), "privy")), 15_609_900);
});

test("2^50 cents is accepted and one cent more is refused", () => {
  const paraFree = candidates(["paraFree"]);
  const refusal = (plan: string): { name: string; message: string } =>
    ({ name: "RangeError", message: "monthly cost of " + plan + " is not a whole number of cents up to 2^50" });
  // Users past 1,200 cost 6 cents each: 187,649,984,473,770.6 x 6 rounds up to 2^50.
  const atBound = tierOf({ maus: 187_649_984_474_970.6, signaturesPerUserPerDay: 0 }, paraFree);
  assert.deepEqual(atBound.pick, { plan: "paraFree", provider: "Para", cents: MAX_MATRIX_CENTS });
  assert.throws(() => tierOf({ maus: 187_649_984_474_970.7, signaturesPerUserPerDay: 0 }, paraFree), refusal("paraFree"));

  // The floor price has the same bound. In USD, 2^50 cents is 11,258,999,068,426.24.
  const floorAt = (baseUsd: number): number =>
    withTerms({ paraFree: { baseUsd } }, () => matrixOf([NOTHING], paraFree).providers[0]!.plans[0]!.floorCents);
  assert.equal(floorAt(11_258_999_068_426.24), MAX_MATRIX_CENTS);
  assert.throws(() => floorAt(11_258_999_068_426.25), refusal("paraFree"));

  // Far past the bound nothing wraps or turns into Infinity, and the cheapest offender is named.
  for (const maus of [1e15, 1e100, Number.MAX_VALUE]) {
    for (const plans of [["paraFree", "paraStarter"], ["paraStarter", "paraFree"], [...PLANS].reverse()]) {
      // Free costs 122 USD less than Starter here, so the refusal names Free.
      assert.throws(() => tierOf({ maus, signaturesPerUserPerDay: 0 }, candidates(plans)), refusal("paraFree"));
    }
  }
});

test("signature counts stop at the safe integer limit", () => {
  const paraFree = candidates(["paraFree"]);
  const count = (signaturesPerUserPerDay: number, maus = 1): number =>
    tierOf({ maus, signaturesPerUserPerDay, days: 1 }, paraFree).signatures;
  assert.equal(count(Number.MAX_SAFE_INTEGER), Number.MAX_SAFE_INTEGER);
  const refusal = { name: "RangeError", message: "usage tier t0: signature count exceeds supported range" };
  assert.throws(() => count(Number.MAX_SAFE_INTEGER + 1), refusal);
  assert.throws(() => count(Number.MAX_VALUE, Number.MAX_VALUE), refusal);
});

test("negative zero usage gives plain zeros", () => {
  // assert/strict tells -0 from 0, and a serialized record could not.
  const zero = matrixOf([{ maus: 0, signaturesPerUserPerDay: 5 }]);
  assert.deepEqual(matrixOf([{ maus: -0, signaturesPerUserPerDay: 5 }]), zero);
  assert.ok(Object.is(zero.tiers[0]!.signatures, 0));
});

test("all 120 plan orders give one identical matrix", () => {
  // Every plan has a zero base fee here, so the rules below the price must decide.
  const free = Object.fromEntries(PLANS.map((plan) => [plan, { baseUsd: 0 }]));
  const usages = [NOTHING, { maus: 2_500, signaturesPerUserPerDay: 0.81, days: 1 }, { maus: 5_000, signaturesPerUserPerDay: 2.3 }];
  const settings: Array<[string, Record<string, ProviderProfile>, string[], string]> = [
    ["scores differ", OWNERS, ["turnkeyPayg", "turnkeyPro", "privy", "paraFree", "paraStarter"], "Turnkey"],
    [
      // Provider names run against plan names, so the ranking must sort by plan.
      "equal scores",
      { paraFree: profile("Z"), paraStarter: profile("M"), privy: profile("Z"), turnkeyPayg: profile("A"), turnkeyPro: profile("M") },
      ["paraFree", "paraStarter", "privy", "turnkeyPayg", "turnkeyPro"],
      "A",
    ],
    [
      "best score rejected",
      { ...OWNERS, turnkeyPayg: profile("Turnkey", { recovery: "none" }), turnkeyPro: profile("Turnkey", { recovery: "none" }) },
      ["privy", "paraFree", "paraStarter", "turnkeyPayg", "turnkeyPro"],
      "Privy",
    ],
  ];
  withTerms(free, () => {
    for (const [name, owners, order, fitChoice] of settings) {
      const expected = matrixOf(usages, candidates(PLANS, owners));
      const idle = expected.tiers[0]!;
      assert.deepEqual(idle.ranking.map((entry) => entry.plan), order, name);
      assert.ok(idle.ranking.every((entry) => entry.cents === 0 && entry.tied), name);
      assert.equal(idle.pick?.plan, order[0], name);
      assert.equal(expected.fitChoice, fitChoice, name);
      const orders = permutations(PLANS);
      assert.equal(orders.length, 120);
      for (const plans of orders) assert.deepEqual(matrixOf(usages, candidates(plans, owners)), expected, name + ": " + plans.join());
    }
  });
});

test("a fit score tie goes by code unit, not by the machine's locale", () => {
  // Locale order puts alpha before Beta. Swedish puts Z before Ä, and English does the reverse.
  const pairs: Array<[string, string]> = [["Beta", "alpha"], ["Zorn", "\u00c4rla"], ["e\u0301", "\u00e9"]];
  for (const [first, second] of pairs) {
    for (const names of [[first, second], [second, first]]) {
      const plans = [{ plan: "paraFree", provider: profile(names[0]!) }, { plan: "privy", provider: profile(names[1]!) }];
      for (const listed of [plans, [...plans].reverse()]) {
        const matrix = matrixOf([NOTHING], listed);
        assert.equal(matrix.fitChoice, first);
        assert.equal(matrix.tiers[0]!.fitChoice?.provider, first);
        assert.deepEqual(matrix.providers.map((entry) => entry.provider), [first, second]);
      }
    }
  }
});

test("one reading of the usage prices every plan", () => {
  let reads = 0;
  const drifting = {
    get maus(): number {
      reads += 1;
      return reads * 1_000;
    },
    signaturesPerUserPerDay: 20,
  };
  const tier = tierOf(drifting);
  assert.equal(reads, 1);
  assert.deepEqual(tier, tierOf({ maus: 1_000, signaturesPerUserPerDay: 20 }));
});
