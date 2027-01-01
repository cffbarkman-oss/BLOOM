import assert from "node:assert/strict";
import { test } from "node:test";
import { COST_TERMS, estimateMonthlyCost, rankByCost, type CostTerms, type Usage } from "../src/cost.js";
import {
  REQUIREMENTS,
  assess,
  chooseProvider,
  describeFit,
  type Assessment,
  type Failure,
  type ProviderProfile,
} from "../src/providers.js";

/*
 * Synthetic invariants for cost.ts and providers.ts. No vendor is contacted.
 * Cases marked "Current behaviour" pin a known gap. A fix must update them.
 */

const CHAIN = "solana:devnet";
const VENDORS = ["privy", "turnkeyPayg", "turnkeyPro", "paraFree", "paraStarter"];
const TRADING: Usage = { maus: 1_000, signaturesPerUserPerDay: 20 };
// The two warning texts that assess() emits, copied by value.
const NO_POLICY = "no policy engine: " + "limits and allowlists cannot be enforced by the provider";
const MAILBOX = "email recovery makes the account " + "as strong as the mailbox";

/** The recorded price readings, copied here by value. */
const READINGS: Record<string, CostTerms> = {
  privy: { baseUsd: 299, freeSignatures: 50_000, freeMau: 2_500, perSignatureUsd: 0.001, perMauUsd: null, includedMau: 2_500 },
  turnkeyPayg: { baseUsd: 0, freeSignatures: 25, freeMau: 0, perSignatureUsd: 0.1, perMauUsd: null, includedMau: Infinity },
  turnkeyPro: { baseUsd: 99, freeSignatures: 25, freeMau: 0, perSignatureUsd: 0.05, perMauUsd: null, includedMau: Infinity },
  paraFree: { baseUsd: 0, freeSignatures: Infinity, freeMau: 1_200, perSignatureUsd: null, perMauUsd: 0.06, includedMau: 1_200 },
  paraStarter: { baseUsd: 200, freeSignatures: Infinity, freeMau: 1_200, perSignatureUsd: null, perMauUsd: 0.06, includedMau: 2_500 },
};

/** The one meter each plan bills, in tenths of a cent. */
const METERS: Record<string, { meter: "signatures" | "users"; base: bigint; allowance: bigint; unit: bigint }> = {
  privy: { meter: "signatures", base: 299_000n, allowance: 50_000n, unit: 1n },
  turnkeyPayg: { meter: "signatures", base: 0n, allowance: 25n, unit: 100n },
  turnkeyPro: { meter: "signatures", base: 99_000n, allowance: 25n, unit: 50n },
  paraFree: { meter: "users", base: 0n, allowance: 1_200n, unit: 60n },
  paraStarter: { meter: "users", base: 200_000n, allowance: 2_500n, unit: 60n },
};

/** A one-day usage that puts exactly `units` on the plan's meter. */
function usageFor(vendor: string, units: number): Usage {
  return METERS[vendor]!.meter === "signatures"
    ? { maus: 1, signaturesPerUserPerDay: units, days: 1 }
    : { maus: units, signaturesPerUserPerDay: 0, days: 1 };
}

/** The exact bill in whole cents, rounded up, without floating point. */
function exactCents(vendor: string, units: number): number {
  const { base, allowance, unit } = METERS[vendor]!;
  const billable = BigInt(units) > allowance ? BigInt(units) - allowance : 0n;
  return Number((base + billable * unit + 9n) / 10n);
}

function reportedCents(vendor: string, units: number): number {
  return Math.round(estimateMonthlyCost(vendor, usageFor(vendor, units)).usdPerMonth * 100);
}

function vendorsOf(usage: Usage, vendors?: string[]): string[] {
  return rankByCost(usage, vendors).map((estimate) => estimate.vendor);
}

function profile(overrides: Record<string, unknown> = {}): ProviderProfile {
  return {
    name: "Synthetic",
    custody: "enclave",
    exportable: true,
    policyEngine: true,
    chains: [CHAIN],
    recovery: "passkey",
    ...overrides,
  } as unknown as ProviderProfile;
}

function permutations<T>(items: readonly T[]): T[][] {
  if (items.length <= 1) return [[...items]];
  return items.flatMap((first, at) =>
    permutations([...items.slice(0, at), ...items.slice(at + 1)]).map((rest) => [first, ...rest]));
}

test("the recorded price readings are pinned in declared order", () => {
  // Declared order decides how the default ranking breaks price ties.
  assert.deepEqual(Object.keys(COST_TERMS), VENDORS);
  assert.deepEqual(COST_TERMS, READINGS);
});

test("zero usage costs exactly the base fee on every plan", () => {
  const expected: Array<[string, number, boolean]> = [
    ["privy", 299, false],
    ["turnkeyPayg", 0, true],
    ["turnkeyPro", 99, false],
    ["paraFree", 0, true],
    ["paraStarter", 200, false],
  ];
  for (const [vendor, usdPerMonth, withinFreeTier] of expected) {
    assert.deepEqual(
      estimateMonthlyCost(vendor, { maus: 0, signaturesPerUserPerDay: 0 }),
      { vendor, usdPerMonth, signatures: 0, withinFreeTier },
    );
    assert.equal(estimateMonthlyCost(vendor, { maus: -0, signaturesPerUserPerDay: -0 }).usdPerMonth, usdPerMonth);
  }
});

test("each allowance ends one unit past its recorded boundary", () => {
  // vendor, last included unit, price there, price one unit later, free before, free after
  const boundaries: Array<[string, number, number, number, boolean, boolean]> = [
    ["privy", 50_000, 299, 299.01, false, false],
    ["turnkeyPayg", 25, 0, 0.1, true, false],
    ["turnkeyPro", 25, 99, 99.05, false, false],
    ["paraFree", 1_200, 0, 0.06, true, false],
    ["paraStarter", 2_500, 200, 200.06, false, false],
  ];
  for (const [vendor, last, atPrice, pastPrice, atFree, pastFree] of boundaries) {
    const at = estimateMonthlyCost(vendor, usageFor(vendor, last));
    const past = estimateMonthlyCost(vendor, usageFor(vendor, last + 1));
    assert.deepEqual([at.usdPerMonth, at.withinFreeTier], [atPrice, atFree], vendor + " at " + last);
    assert.deepEqual([past.usdPerMonth, past.withinFreeTier], [pastPrice, pastFree], vendor + " past " + last);
  }
});

test("users past the Privy tier add nothing today", () => {
  // Current behaviour: the recorded tier stops at 2,500 users.
  // No rate is recorded beyond it, so the estimate can undershoot.
  const price = (maus: number): number =>
    estimateMonthlyCost("privy", { maus, signaturesPerUserPerDay: 0 }).usdPerMonth;
  assert.equal(price(2_500), 299);
  assert.equal(price(2_501), 299);
  assert.equal(price(1_000_000), 299);
});

test("price and signature count never fall as usage grows", () => {
  const maus = [0, 1, 25, 26, 1_199, 1_200, 1_201, 2_499, 2_500, 2_501, 100_000];
  const rates = [0, 0.1, 0.5, 1, 2, 20, 50];
  const days = [1, 28, 30, 31, 365];
  // Every axis is walked while the other two stay fixed.
  const axes: Array<(a: number, b: number, c: number) => Usage> = [
    (grow, rate, day) => ({ maus: maus[grow]!, signaturesPerUserPerDay: rates[rate]!, days: days[day]! }),
    (grow, user, day) => ({ maus: maus[user]!, signaturesPerUserPerDay: rates[grow]!, days: days[day]! }),
    (grow, user, rate) => ({ maus: maus[user]!, signaturesPerUserPerDay: rates[rate]!, days: days[grow]! }),
  ];
  const sizes: Array<[number, number, number]> = [
    [maus.length, rates.length, days.length],
    [rates.length, maus.length, days.length],
    [days.length, maus.length, rates.length],
  ];
  for (const vendor of VENDORS) {
    axes.forEach((usageAt, axis) => {
      const [growing, left, right] = sizes[axis]!;
      for (let b = 0; b < left; b += 1) {
        for (let c = 0; c < right; c += 1) {
          let previous = estimateMonthlyCost(vendor, usageAt(0, b, c));
          for (let a = 1; a < growing; a += 1) {
            const next = estimateMonthlyCost(vendor, usageAt(a, b, c));
            assert.ok(Number.isFinite(next.usdPerMonth), vendor + " price must stay finite");
            assert.ok(next.usdPerMonth >= previous.usdPerMonth, vendor + " price fell on axis " + axis);
            assert.ok(next.signatures >= previous.signatures, vendor + " signatures fell on axis " + axis);
            previous = next;
          }
        }
      }
    });
    // A flat estimator would pass the walk, so require growth.
    const small = estimateMonthlyCost(vendor, { maus: 0, signaturesPerUserPerDay: 0 });
    const large = estimateMonthlyCost(vendor, { maus: 100_000, signaturesPerUserPerDay: 50, days: 365 });
    assert.ok(large.usdPerMonth > small.usdPerMonth, vendor);
  }
});

test("partial signatures round up and omitted days means thirty", () => {
  const signatures = (maus: number, rate: number, days: number): number =>
    estimateMonthlyCost("turnkeyPayg", { maus, signaturesPerUserPerDay: rate, days }).signatures;
  assert.equal(signatures(1, 0.25, 1), 1);
  assert.equal(signatures(7, 1.5, 1), 11);
  assert.equal(signatures(1, 1, 0.5), 1);
  assert.equal(signatures(1, 0.1, 30), 3);
  // Current behaviour: the float product 3 x 0.1 x 10 lands above three.
  assert.equal(signatures(3, 0.1, 10), 4);
  for (const vendor of VENDORS) {
    assert.deepEqual(estimateMonthlyCost(vendor, TRADING), estimateMonthlyCost(vendor, { ...TRADING, days: 30 }), vendor);
  }
  // Fractional users are accepted and billed as fractions.
  assert.equal(estimateMonthlyCost("paraFree", { maus: 1_200.5, signaturesPerUserPerDay: 0 }).usdPerMonth, 0.03);
});

test("signature counts stop at the safe integer limit", () => {
  const atLimit: Usage = { maus: 1, signaturesPerUserPerDay: Number.MAX_SAFE_INTEGER, days: 1 };
  const pastLimit: Usage = { maus: 1, signaturesPerUserPerDay: Number.MAX_SAFE_INTEGER + 1, days: 1 };
  const overflow: Usage = { maus: Number.MAX_VALUE, signaturesPerUserPerDay: Number.MAX_VALUE, days: 1 };
  const refusal = { name: "RangeError", message: "signature count exceeds supported range" };
  for (const vendor of VENDORS) {
    const estimate = estimateMonthlyCost(vendor, atLimit);
    assert.equal(estimate.signatures, Number.MAX_SAFE_INTEGER, vendor);
    assert.ok(Number.isFinite(estimate.usdPerMonth), vendor);
    assert.ok(estimate.usdPerMonth >= COST_TERMS[vendor]!.baseUsd, vendor);
    assert.throws(() => estimateMonthlyCost(vendor, pastLimit), refusal);
    assert.throws(() => estimateMonthlyCost(vendor, overflow), refusal);
    const crowd = estimateMonthlyCost(vendor, { maus: Number.MAX_SAFE_INTEGER, signaturesPerUserPerDay: 0 });
    assert.ok(Number.isFinite(crowd.usdPerMonth), vendor);
  }
});

test("a user count past the safe integer limit is refused on every plan", () => {
  const refusal = { name: "RangeError", message: "user count exceeds supported range" };
  for (const maus of [Number.MAX_SAFE_INTEGER + 1, 1e308]) {
    const crowd: Usage = { maus, signaturesPerUserPerDay: 0 };
    for (const vendor of VENDORS) assert.throws(() => estimateMonthlyCost(vendor, crowd), refusal, vendor);
    assert.throws(() => rankByCost(crowd), refusal);
  }
});

test("bad usage is refused and unknown vendors are refused first", () => {
  const negative = { name: "Error", message: "usage cannot be negative" };
  const notFinite = { name: "RangeError", message: "expected finite usage and positive observation duration" };
  const cases: Array<[Record<string, unknown>, { name: string; message: string }]> = [
    [{ maus: 1, signaturesPerUserPerDay: -1 }, negative],
    [{ maus: -Infinity, signaturesPerUserPerDay: 0 }, negative],
    [{ maus: NaN, signaturesPerUserPerDay: 0 }, notFinite],
    [{ maus: 1, signaturesPerUserPerDay: NaN }, notFinite],
    [{ maus: 1, signaturesPerUserPerDay: Infinity }, notFinite],
    [{ maus: "5", signaturesPerUserPerDay: 1 }, notFinite],
    [{ maus: 1, signaturesPerUserPerDay: 1, days: "30" }, notFinite],
    [{ maus: 1 }, notFinite],
  ];
  for (const [usage, refusal] of cases) {
    for (const vendor of VENDORS) {
      assert.throws(() => estimateMonthlyCost(vendor, usage as unknown as Usage), refusal);
    }
    assert.throws(() => estimateMonthlyCost("unlisted", usage as unknown as Usage), /no published terms for unlisted/);
  }
});

test("inherited object names are refused as unknown vendors", () => {
  for (const name of ["toString", "constructor", "valueOf", "hasOwnProperty", "__proto__"]) {
    const refusal = { name: "Error", message: "no published terms for " + name };
    assert.throws(() => estimateMonthlyCost(name, TRADING), refusal);
    // One bad name stops the ranking, so it can never leave the real vendors out of order.
    assert.throws(() => rankByCost({ maus: 3_000, signaturesPerUserPerDay: 0 }, ["privy", name, "paraFree"]), refusal);
  }
});

test("estimates stay within one cent above the exact bill", () => {
  const spans: Record<"signatures" | "users", Array<[number, number]>> = {
    signatures: [[0, 3_000], [49_900, 50_700], [999_000, 1_000_000]],
    users: [[0, 6_000], [999_000, 1_000_000]],
  };
  for (const vendor of VENDORS) {
    for (const [from, to] of spans[METERS[vendor]!.meter]) {
      for (let units = from; units <= to; units += 1) {
        const gap = reportedCents(vendor, units) - exactCents(vendor, units);
        if (gap !== 0 && gap !== 1) assert.fail(vendor + " at " + units + " is off by " + gap + " cents");
      }
    }
  }
});

test("float rounding overstates some bills by one cent", () => {
  // Current behaviour: the float sum sits above the cent before ceil.
  const overstated: Array<[string, number, number]> = [
    ["turnkeyPayg", 28, 30],
    ["turnkeyPro", 606, 12_805],
    ["privy", 50_040, 29_904],
    ["paraStarter", 3_434, 25_604],
  ];
  for (const [vendor, units, cents] of overstated) {
    assert.equal(exactCents(vendor, units), cents, vendor);
    assert.equal(reportedCents(vendor, units), cents + 1, vendor);
  }
});

test("default ranking lists every vendor once, cheapest first", () => {
  const profiles: Usage[] = [
    { maus: 0, signaturesPerUserPerDay: 0 },
    { maus: 1, signaturesPerUserPerDay: 1 },
    TRADING,
    { maus: 2_501, signaturesPerUserPerDay: 0.5 },
    { maus: 50_000, signaturesPerUserPerDay: 50 },
    { maus: 10, signaturesPerUserPerDay: 3, days: 365 },
  ];
  for (const usage of profiles) {
    const ranked = rankByCost(usage);
    assert.deepEqual(ranked.map((estimate) => estimate.vendor).sort(), [...VENDORS].sort());
    for (const estimate of ranked) assert.deepEqual(estimate, estimateMonthlyCost(estimate.vendor, usage));
    for (let i = 1; i < ranked.length; i += 1) {
      assert.ok(ranked[i - 1]!.usdPerMonth <= ranked[i]!.usdPerMonth, JSON.stringify(usage));
    }
  }
});

test("equal prices rank by vendor name in any listed order", () => {
  const nothing: Usage = { maus: 0, signaturesPerUserPerDay: 0 };
  const byName = ["paraFree", "turnkeyPayg", "turnkeyPro", "paraStarter", "privy"];
  assert.deepEqual(vendorsOf(nothing), byName);
  assert.deepEqual(vendorsOf(nothing, [...VENDORS].reverse()), byName);
  // Each pair bills the same amount and stands in name order.
  const ties: Array<[Usage, string, string]> = [
    [{ maus: 4_150, signaturesPerUserPerDay: 0 }, "paraStarter", "privy"],
    [{ maus: 1, signaturesPerUserPerDay: 2_005, days: 1 }, "turnkeyPayg", "turnkeyPro"],
  ];
  for (const [usage, one, other] of ties) {
    assert.equal(estimateMonthlyCost(one, usage).usdPerMonth, estimateMonthlyCost(other, usage).usdPerMonth);
    assert.deepEqual(vendorsOf(usage, [one, other]), [one, other]);
    assert.deepEqual(vendorsOf(usage, [other, one]), [one, other]);
  }
});

test("ranking never edits the list or usage it receives", () => {
  const listed = Object.freeze(["turnkeyPayg", "paraStarter", "privy"]) as string[];
  const usage = Object.freeze({ maus: 1_000, signaturesPerUserPerDay: 20 });
  const ranked = rankByCost(usage, listed);
  assert.deepEqual(ranked.map((estimate) => estimate.vendor), ["paraStarter", "privy", "turnkeyPayg"]);
  assert.deepEqual(listed, ["turnkeyPayg", "paraStarter", "privy"]);
  // A frozen list cannot show edits made only to mutable input.
  const open = ["turnkeyPayg", "privy", "paraStarter"];
  const openUsage: Usage = { maus: 1_000, signaturesPerUserPerDay: 20 };
  const before = { list: [...open], usage: { ...openUsage } };
  assert.deepEqual(vendorsOf(openUsage, open), ["paraStarter", "privy", "turnkeyPayg"]);
  assert.deepEqual({ list: open, usage: openUsage }, before);
  assert.deepEqual(rankByCost(usage, []), []);
  // An unlisted vendor stops the ranking; it is never dropped quietly.
  assert.throws(() => rankByCost(usage, ["privy", "unlisted"]), /no published terms for unlisted/);
  // A repeated vendor stops it too, and the caller's list stays as it was.
  const repeated = ["paraStarter", "privy", "turnkeyPayg", "privy"];
  assert.throws(() => rankByCost(usage, repeated), { name: "RangeError", message: "vendor listed twice: privy" });
  assert.deepEqual(repeated, ["paraStarter", "privy", "turnkeyPayg", "privy"]);
});

test("every mix of profile fields matches an independent verdict table", () => {
  const custodyPoints: Record<string, number> = { self: 30, enclave: 20, mpc: 10, custodial: 0 };
  const recoveries = ["passkey", "email", "social", "seed-phrase"];
  let accepted = 0;
  for (const custody of ["self", "enclave", "mpc", "custodial", "hosted"]) {
    for (const exportable of [true, false, "yes"]) {
      for (const chain of [CHAIN, "solana:mainnet"]) {
        for (const recovery of [...recoveries, "none", "sms"]) {
          for (const policyEngine of [true, false, undefined]) {
            const failures: Failure[] = [];
            if (custody === "hosted") failures.push("unknown-custody");
            if (custody === "custodial") failures.push("custodial");
            if (exportable === "yes") failures.push("unknown-export");
            if (exportable === false) failures.push("not-exportable");
            if (chain !== CHAIN) failures.push("no-solana");
            if (recovery === "sms") failures.push("unknown-recovery");
            if (recovery === "none") failures.push("no-recovery");
            if (policyEngine === undefined) failures.push("unknown-policy-engine");
            const warnings = [...(policyEngine === false ? [NO_POLICY] : []), ...(recovery === "email" ? [MAILBOX] : [])];
            const score = (custodyPoints[custody] ?? 0) + (policyEngine === true ? 5 : 0) + (exportable === true ? 2 : 0);
            const expected: Assessment = { ok: failures.length === 0, failures, warnings, score };

            const candidate = Object.freeze(
              profile({ custody, exportable, chains: Object.freeze([chain]), recovery, policyEngine }),
            );
            const label = [custody, exportable, chain, recovery, policyEngine].join(" ");
            assert.deepEqual(assess(candidate, CHAIN), expected, label);
            assert.equal(chooseProvider([candidate], CHAIN), expected.ok ? candidate : null, label);
            const suffix = warnings.length > 0 ? " - " + warnings[0] : "";
            const line = expected.ok
              ? "acceptable (" + custody + ", score " + score + ")" + suffix
              : "rejected (" + failures.join(", ") + ")";
            assert.equal(describeFit(candidate, CHAIN), "Synthetic: " + line, label);
            if (expected.ok) accepted += 1;
          }
        }
      }
    }
  }
  // Three custodies, four recoveries and two policy answers pass.
  assert.equal(accepted, 24);
});

test("each requirement flag is frozen, read live and gates one rule", async () => {
  assert.deepEqual(REQUIREMENTS, {
    allowCustodial: false,
    requireExport: true,
    requireSolana: true,
    requireRecovery: true,
    preferPolicyEngine: true,
  });
  assert.equal(Object.isFrozen(REQUIREMENTS), true);
  // The flips need writable flags. They run on a second module copy, loaded without freezing.
  const secondCopy = "../src/providers.js?requirements=writable";
  const freeze = Object.freeze;
  let copy: typeof import("../src/providers.js");
  try {
    Object.freeze = ((value: unknown) => value) as typeof Object.freeze;
    copy = await import(secondCopy) as typeof import("../src/providers.js");
  } finally {
    Object.freeze = freeze;
  }
  assert.notEqual(copy.REQUIREMENTS, REQUIREMENTS);
  const worst = profile({
    custody: "custodial",
    exportable: false,
    chains: [],
    recovery: "none",
    policyEngine: false,
  });
  const allFailures: Failure[] = ["custodial", "not-exportable", "no-solana", "no-recovery"];
  const live = copy.REQUIREMENTS as unknown as Record<keyof typeof REQUIREMENTS, boolean>;
  const flips: Array<[keyof typeof REQUIREMENTS, Failure[], number]> = [
    ["allowCustodial", ["not-exportable", "no-solana", "no-recovery"], 1],
    ["requireExport", ["custodial", "no-solana", "no-recovery"], 1],
    ["requireSolana", ["custodial", "not-exportable", "no-recovery"], 1],
    ["requireRecovery", ["custodial", "not-exportable", "no-solana"], 1],
    ["preferPolicyEngine", allFailures, 0],
  ];
  for (const [flag, failures, warningCount] of flips) {
    const original = live[flag];
    live[flag] = !original;
    const assessment = copy.assess(worst, CHAIN);
    assert.deepEqual(assessment.failures, failures, flag);
    assert.equal(assessment.warnings.length, warningCount, flag);
    live[flag] = original;
    assert.deepEqual(copy.assess(worst, CHAIN).failures, allFailures, flag + " restored");
  }
});

test("only the exact named chain entry counts as Solana support", () => {
  const supports = (listed: unknown, required: unknown): boolean =>
    !assess(profile({ chains: listed }), required as string).failures.includes("no-solana");
  const refused: Array<[unknown, unknown]> = [
    [["solana:devnet-2"], CHAIN],
    [["solana:dev"], CHAIN],
    [["SOLANA:DEVNET"], CHAIN],
    [["Solana:devnet"], "Solana:devnet"],
    [[" solana:devnet"], " solana:devnet"],
    [[7], 7],
    [[null], null],
    [new Set([CHAIN]), CHAIN],
    [null, CHAIN],
    [undefined, CHAIN],
  ];
  for (const [listed, required] of refused) {
    assert.equal(supports(listed, required), false, String(listed) + " for " + String(required));
  }
  assert.equal(supports(["ethereum:mainnet", CHAIN], CHAIN), true);
  // Any listed cluster passes when the caller names it.
  assert.equal(supports(["solana:localnet"], "solana:localnet"), true);
});

test("a disqualified profile loses even when listed cheapest first", () => {
  const owners: Record<string, string> = {
    privy: "Privy", turnkeyPayg: "Turnkey", turnkeyPro: "Turnkey", paraFree: "Para", paraStarter: "Para",
  };
  const priceOrder = vendorsOf(TRADING);
  assert.equal(priceOrder[0], "paraFree");
  const listFor = (para: Record<string, unknown>): ProviderProfile[] => {
    const records: Record<string, ProviderProfile> = {
      // Para would win on fit, and its free plan is also the cheapest.
      Para: profile({ name: "Para", custody: "self", ...para }),
      Turnkey: profile({ name: "Turnkey" }),
      Privy: profile({ name: "Privy", policyEngine: false }),
    };
    return priceOrder.map((vendor) => records[owners[vendor]!]!);
  };
  assert.equal(chooseProvider(listFor({}), CHAIN)?.name, "Para");
  // A missing policy engine is a preference, not a refusal.
  assert.equal(chooseProvider(listFor({ policyEngine: false }), CHAIN)?.name, "Para");
  const violations: Array<Record<string, unknown>> = [
    { custody: "custodial" },
    { custody: "hosted" },
    { exportable: false },
    { exportable: "true" },
    { chains: ["solana:mainnet"] },
    { recovery: "none" },
    { recovery: "sms" },
    { policyEngine: undefined },
  ];
  for (const violation of violations) {
    const listed = listFor(violation);
    assert.equal(chooseProvider(listed, CHAIN)?.name, "Turnkey", JSON.stringify(violation));
    assert.equal(chooseProvider([...listed].reverse(), CHAIN)?.name, "Turnkey", JSON.stringify(violation));
    assert.equal(chooseProvider(listed.filter((entry) => entry.name === "Para"), CHAIN), null);
  }
});

test("custody outranks policy, which outranks name, in every order", () => {
  // Names run backwards, so sorting by name alone would fail.
  const ladder = [
    profile({ name: "F", custody: "self" }),
    profile({ name: "E", custody: "self", policyEngine: false }),
    profile({ name: "D", custody: "enclave" }),
    profile({ name: "C", custody: "enclave", policyEngine: false }),
    profile({ name: "B", custody: "mpc" }),
    profile({ name: "A", custody: "mpc", policyEngine: false }),
  ];
  assert.deepEqual(ladder.map((entry) => assess(entry, CHAIN).score), [37, 32, 27, 22, 17, 12]);
  for (const order of permutations(ladder)) {
    let remaining = order;
    const picks: string[] = [];
    while (remaining.length > 0) {
      const pick = chooseProvider(remaining, CHAIN)!;
      // A copied pick would never leave the list.
      assert.ok(remaining.includes(pick), "the pick must be a listed record");
      picks.push(pick.name);
      remaining = remaining.filter((entry) => entry !== pick);
    }
    assert.deepEqual(picks, ["F", "E", "D", "C", "B", "A"]);
  }
});

test("score ties fall to locale name order, then input order", () => {
  const lower = profile({ name: "alpha" });
  const upper = profile({ name: "Beta" });
  // Code unit order would put the capital first. Locale order does not.
  const listed = Object.freeze([upper, lower]) as ProviderProfile[];
  assert.equal(chooseProvider(listed, CHAIN), lower);
  assert.equal(chooseProvider([lower, upper], CHAIN), lower);
  assert.deepEqual(listed, [upper, lower]);

  const first = profile({ name: "Same", recovery: "passkey" });
  const second = profile({ name: "Same", recovery: "social" });
  assert.equal(chooseProvider([first, second], CHAIN), first);
  assert.equal(chooseProvider([second, first], CHAIN), second);
});

test("a nameless record is never chosen and cannot break a tie", () => {
  const nameless = profile({ name: undefined });
  const named = profile({ name: "Named" });
  assert.equal(chooseProvider([nameless], CHAIN), null);
  for (const listed of [[nameless, named], [named, nameless]]) assert.equal(chooseProvider(listed, CHAIN), named);
  // assess() judges fit, not identity, so the name is no failure reason there.
  assert.equal(assess(nameless, CHAIN).ok, true);
  assert.equal(describeFit(nameless, CHAIN), "undefined: acceptable (enclave, score 27)");
});

test("the decision line shows every failure but one warning", () => {
  const known = profile({ custody: "custodial", exportable: false, chains: [], recovery: "none" });
  assert.equal(describeFit(known, CHAIN), "Synthetic: rejected (custodial, not-exportable, no-solana, no-recovery)");
  const unknown = profile({ custody: 1, exportable: 1, chains: 1, recovery: 1, policyEngine: 1 });
  assert.equal(
    describeFit(unknown, CHAIN),
    "Synthetic: rejected (unknown-custody, unknown-export, no-solana, unknown-recovery, unknown-policy-engine)",
  );
  const emailOnly = profile({ recovery: "email" });
  assert.equal(describeFit(emailOnly, CHAIN), "Synthetic: acceptable (enclave, score 27) - " + MAILBOX);
  // Current behaviour: the second warning is left out of the line.
  const both = profile({ recovery: "email", policyEngine: false });
  assert.deepEqual(assess(both, CHAIN).warnings, [NO_POLICY, MAILBOX]);
  assert.equal(describeFit(both, CHAIN), "Synthetic: acceptable (enclave, score 22) - " + NO_POLICY);
});
