import assert from "node:assert/strict";
import { test } from "node:test";
import { COST_TERMS, estimateMonthlyCost, rankByCost, type CostEstimate, type CostTerms, type Usage } from "../src/cost.js";

/*
 * Synthetic cases for price ties in rankByCost and for the edges of estimateMonthlyCost.
 * No vendor is contacted. Expected prices are worked out by hand from the recorded readings.
 */

const VENDORS = ["privy", "turnkeyPayg", "turnkeyPro", "paraFree", "paraStarter"];
const TRADING: Usage = { maus: 1_000, signaturesPerUserPerDay: 20 };
const LIMIT = Number.MAX_SAFE_INTEGER;
const BAD_DURATION = { name: "RangeError", message: "expected finite usage and positive observation duration" };
const TOO_MANY_SIGNATURES = { name: "RangeError", message: "signature count exceeds supported range" };
const NOT_A_LIST = { name: "TypeError", message: "expected a list of vendor names" };

/** Three workloads with equal bills, and the one ranking each must always give. */
const TIED: Array<{ usage: Usage; ranking: Array<[string, number]> }> = [
  {
    usage: { maus: 0, signaturesPerUserPerDay: 0 },
    ranking: [["paraFree", 0], ["turnkeyPayg", 0], ["turnkeyPro", 99], ["paraStarter", 200], ["privy", 299]],
  },
  {
    // 1,650 users past the Starter tier add 99 USD. That equals the Privy base fee.
    usage: { maus: 4_150, signaturesPerUserPerDay: 0 },
    ranking: [["turnkeyPayg", 0], ["turnkeyPro", 99], ["paraFree", 177], ["paraStarter", 299], ["privy", 299]],
  },
  {
    // 1,980 billed signatures: 198 USD at the full rate, or 99 USD plus half the rate.
    usage: { maus: 1, signaturesPerUserPerDay: 2_005, days: 1 },
    ranking: [["paraFree", 0], ["turnkeyPayg", 198], ["turnkeyPro", 198], ["paraStarter", 200], ["privy", 299]],
  },
];

function namesOf(estimates: readonly CostEstimate[]): string[] {
  return estimates.map((estimate) => estimate.vendor);
}

function pricesOf(estimates: readonly CostEstimate[]): Array<[string, number]> {
  return estimates.map((estimate) => [estimate.vendor, estimate.usdPerMonth]);
}

function permutations<T>(items: readonly T[]): T[][] {
  if (items.length <= 1) return [[...items]];
  return items.flatMap((first, at) =>
    permutations([...items.slice(0, at), ...items.slice(at + 1)]).map((rest) => [first, ...rest]));
}

/** One day of usage by one user, so the rate is the signature count. */
function signing(signatures: number): Usage {
  return { maus: 1, signaturesPerUserPerDay: signatures, days: 1 };
}

/** One day of usage without any signature. */
function holding(maus: number): Usage {
  return { maus, signaturesPerUserPerDay: 0, days: 1 };
}

/** Runs with extra vendors on record and always removes them again. */
function withVendors<T>(names: readonly string[], terms: CostTerms, run: () => T): T {
  for (const name of names) assert.ok(!Object.hasOwn(COST_TERMS, name), name + " is already on record");
  try {
    for (const name of names) COST_TERMS[name] = { ...terms };
    return run();
  } finally {
    for (const name of names) delete COST_TERMS[name];
  }
}

test("equal prices rank by vendor name in all 120 listed orders", () => {
  const orders = permutations(VENDORS);
  assert.equal(new Set(orders.map((order) => order.join())).size, 120);
  for (const { usage, ranking } of TIED) {
    assert.deepEqual(pricesOf(rankByCost(usage)), ranking);
    for (const order of orders) assert.deepEqual(pricesOf(rankByCost(usage, order)), ranking, order.join());
  }
});

test("leaving vendors out never reorders the ones that stay", () => {
  for (const { usage, ranking } of [...TIED, { usage: TRADING, ranking: pricesOf(rankByCost(TRADING)) }]) {
    for (let mask = 0; mask < 2 ** VENDORS.length; mask += 1) {
      const listed = VENDORS.filter((_, at) => (mask >> at) % 2 === 1);
      const expected = ranking.filter(([vendor]) => listed.includes(vendor));
      assert.deepEqual(pricesOf(rankByCost(usage, listed)), expected, listed.join());
      assert.deepEqual(pricesOf(rankByCost(usage, listed.reverse())), expected, listed.join());
    }
  }
});

test("price decides before the name does", () => {
  // A name that sorts first must not lift a dearer plan.
  const dearer = ["AAA", "\u0000"];
  withVendors(dearer, { ...COST_TERMS["paraStarter"]!, baseUsd: 200.01 }, () => {
    const ranked = rankByCost(TIED[0]!.usage);
    assert.deepEqual(namesOf(ranked), ["paraFree", "turnkeyPayg", "turnkeyPro", "paraStarter", "\u0000", "AAA", "privy"]);
  });
});

test("the name rule compares UTF-16 code units and no locale", () => {
  // Any locale puts "alpha" before "Zeta" and may file the accent under "e".
  // Code point order would put the full-width tilde before the fox.
  const planted = ["Zeta", "a10", "a9", "alpha", "\u00e9tude", "\u{1F98A}", "\uFF5E"];
  const readings = structuredClone(COST_TERMS);
  withVendors(planted, COST_TERMS["turnkeyPayg"]!, () => {
    for (let turn = 0; turn < planted.length; turn += 1) {
      const order = [...planted.slice(turn), ...planted.slice(0, turn)];
      assert.deepEqual(namesOf(rankByCost(TRADING, order)), planted);
      assert.deepEqual(namesOf(rankByCost(TRADING, order.reverse())), planted);
    }
    assert.equal(rankByCost(TRADING).length, VENDORS.length + planted.length);
  });
  assert.deepEqual(COST_TERMS, readings);
});

test("a vendor listed twice is refused wherever it repeats", () => {
  for (const vendor of VENDORS) {
    const refusal = { name: "RangeError", message: "vendor listed twice: " + vendor };
    const others = VENDORS.filter((name) => name !== vendor);
    for (const usage of [TRADING, ...TIED.map((tie) => tie.usage)]) {
      assert.throws(() => rankByCost(usage, [vendor, vendor]), refusal);
      for (let at = 0; at <= others.length; at += 1) {
        const list = [vendor, ...others.slice(0, at), vendor, ...others.slice(at)];
        const before = [...list];
        assert.throws(() => rankByCost(usage, list), refusal, list.join());
        assert.throws(() => rankByCost(usage, [...list].reverse()), refusal, list.join());
        assert.deepEqual(list, before);
      }
    }
  }
});

test("the first fault in the list decides the refusal", () => {
  const unlisted = { name: "Error", message: "no published terms for unlisted" };
  const twice = { name: "RangeError", message: "vendor listed twice: privy" };
  assert.throws(() => rankByCost(TRADING, ["privy", "privy", "unlisted"]), twice);
  assert.throws(() => rankByCost(TRADING, ["privy", "unlisted", "privy"]), unlisted);
  // An unknown vendor stays unknown, however often it is listed.
  assert.throws(() => rankByCost(TRADING, ["unlisted", "unlisted"]), unlisted);
  for (let at = 0; at <= VENDORS.length; at += 1) {
    assert.throws(() => rankByCost(TRADING, [...VENDORS.slice(0, at), "unlisted", ...VENDORS.slice(at)]), unlisted);
  }
  // Bad usage is refused on the first vendor, before any repeat is seen.
  const negative = { name: "Error", message: "usage cannot be negative" };
  assert.throws(() => rankByCost({ maus: -1, signaturesPerUserPerDay: 1 }, ["privy", "privy"]), negative);
  assert.throws(() => rankByCost({ ...TRADING, days: 0 }), BAD_DURATION);
});

test("one reading of the usage prices every vendor", () => {
  const honest: Usage = { maus: 1_300, signaturesPerUserPerDay: 2, days: 10 };
  const reads: string[] = [];
  // Each later reading is a valid but larger workload, so a mixed ranking would not throw.
  const growing = new Proxy(honest, {
    get(target, field: keyof Usage & string) {
      reads.push(field);
      return target[field]! * reads.filter((name) => name === field).length;
    },
  });
  assert.deepEqual(rankByCost(growing), rankByCost(honest));
  assert.deepEqual(reads.sort(), ["days", "maus", "signaturesPerUserPerDay"]);
});

test("one reading of each list entry names its vendor", () => {
  const reads: string[] = [];
  const shifting = new Proxy(["privy", "turnkeyPro"], {
    get(target, key: string) {
      reads.push(key);
      if (reads.filter((name) => name === key).length > 1) return key === "length" ? 1 : "paraFree";
      return Reflect.get(target, key);
    },
  });
  assert.deepEqual(namesOf(rankByCost(TRADING, shifting)), ["privy", "turnkeyPro"]);
  assert.deepEqual(reads, ["length", "0", "1"]);
});

test("a list with its own methods is ranked entry by entry", () => {
  class Loud extends Array<string> {}
  const own = Loud.from(["turnkeyPro", "privy"]);
  Object.assign(own, { map: () => [], sort: () => [], [Symbol.iterator]: () => [][Symbol.iterator]() });
  const ranked = rankByCost(TRADING, own);
  assert.deepEqual(ranked, [estimateMonthlyCost("privy", TRADING), estimateMonthlyCost("turnkeyPro", TRADING)]);
  // The answer is a plain array, whatever class the caller passed.
  assert.equal(Object.getPrototypeOf(ranked), Array.prototype);
});

test("a hole, an endless list or a non-list is refused", () => {
  const nobody = { name: "Error", message: "no published terms for undefined" };
  const holed = ["privy"];
  holed[2] = "paraFree";
  assert.throws(() => rankByCost(TRADING, holed), nobody);
  assert.throws(() => rankByCost(TRADING, new Array<string>(3)), nobody);
  // A list that claims to be endless still stops at its first bad entry.
  const endless = new Proxy([...VENDORS], {
    get: (target, key) => key === "length" ? Infinity : Reflect.get(target, key),
  });
  assert.throws(() => rankByCost(TRADING, endless), nobody);
  for (const value of [null, "privy", 5, {}, { length: 0 }, { map: () => [] }, new Set(["privy"])]) {
    assert.throws(() => rankByCost(TRADING, value as unknown as string[]), NOT_A_LIST);
  }
  // An empty list ranks nobody. An omitted one ranks everybody.
  assert.deepEqual(rankByCost(TRADING, []), []);
  assert.equal(rankByCost(TRADING, undefined).length, VENDORS.length);
});

test("any started cent is billed as a whole cent", () => {
  // Extra users on the free Para plan, at six cents each.
  const users: Array<[number, number]> = [
    [0, 0],
    [1 / 60, 0.01], // 0.001 USD
    [0.01, 0.01], // 0.0006 USD
    [0.2, 0.02], // 0.012 USD
    [1, 0.06],
  ];
  for (const [extra, usd] of users) {
    assert.equal(estimateMonthlyCost("paraFree", holding(1_200 + extra)).usdPerMonth, usd, "users past the tier: " + extra);
  }
  // Extra signatures on Privy, at a tenth of a cent each.
  const signatures: Array<[number, number]> = [[0, 299], [1, 299.01], [9, 299.01], [10, 299.01], [11, 299.02], [999, 300]];
  for (const [extra, usd] of signatures) {
    assert.equal(estimateMonthlyCost("privy", signing(50_000 + extra)).usdPerMonth, usd, "signatures past the tier: " + extra);
  }
});

test("the last safe signature count is priced, the next is refused", () => {
  // The same limit, reached by the rate alone and as a product of all three fields.
  const atLimit: Usage = { maus: 69_431, signaturesPerUserPerDay: 20_394_401, days: 6_361 };
  const pastLimit: Usage = { maus: 2 ** 20, signaturesPerUserPerDay: 2 ** 20, days: 2 ** 13 };
  for (const vendor of VENDORS) {
    assert.equal(estimateMonthlyCost(vendor, signing(LIMIT - 1)).signatures, LIMIT - 1, vendor);
    assert.equal(estimateMonthlyCost(vendor, signing(LIMIT)).signatures, LIMIT, vendor);
    assert.equal(estimateMonthlyCost(vendor, atLimit).signatures, LIMIT, vendor);
    assert.throws(() => estimateMonthlyCost(vendor, signing(LIMIT + 1)), TOO_MANY_SIGNATURES, vendor);
    assert.throws(() => estimateMonthlyCost(vendor, pastLimit), TOO_MANY_SIGNATURES, vendor);
  }
  assert.equal(rankByCost(atLimit).length, VENDORS.length);
  assert.throws(() => rankByCost(pastLimit), TOO_MANY_SIGNATURES);
});

test("days must be positive and finite, and default to thirty", () => {
  for (const vendor of VENDORS) {
    for (const days of [0, -0, NaN, -1, -Number.MIN_VALUE, Infinity, -Infinity]) {
      assert.throws(() => estimateMonthlyCost(vendor, { ...TRADING, days }), BAD_DURATION, vendor + " over " + days);
    }
    const month = estimateMonthlyCost(vendor, { ...TRADING, days: 30 });
    assert.equal(month.signatures, 600_000);
    assert.deepEqual(estimateMonthlyCost(vendor, TRADING), month, vendor);
    assert.deepEqual(estimateMonthlyCost(vendor, { ...TRADING, days: undefined }), month, vendor);
    // The shortest window there is still counts one started signature.
    assert.equal(estimateMonthlyCost(vendor, { ...TRADING, days: Number.MIN_VALUE }).signatures, 1, vendor);
  }
  assert.deepEqual(rankByCost({ ...TRADING, days: undefined }), rankByCost({ ...TRADING, days: 30 }));
});

test("the free tier includes its last unit and ends there", () => {
  const cases: Array<[string, Usage, number, boolean]> = [
    ["turnkeyPayg", signing(24), 0, true],
    ["turnkeyPayg", signing(25), 0, true],
    ["turnkeyPayg", signing(24.5), 0, true], // rounds up to the last free signature
    ["turnkeyPayg", signing(25.5), 0.1, false], // rounds up to the first paid one
    ["turnkeyPayg", signing(26), 0.1, false],
    ["paraFree", holding(1_199), 0, true],
    ["paraFree", holding(1_200), 0, true],
    ["paraFree", holding(1_200.5), 0.03, false],
    ["paraFree", holding(1_201), 0.06, false],
    // An unbilled meter cannot end the free tier.
    ["turnkeyPayg", { maus: 25, signaturesPerUserPerDay: 1, days: 1 }, 0, true],
    ["paraFree", { maus: 1_200, signaturesPerUserPerDay: 1_000 }, 0, true],
    // A base fee is never free, even with every allowance unused.
    ["privy", signing(50_000), 299, false],
    ["turnkeyPro", signing(25), 99, false],
    ["paraStarter", holding(1_200), 200, false],
    ["paraStarter", holding(0), 200, false],
  ];
  for (const [vendor, usage, usdPerMonth, withinFreeTier] of cases) {
    const estimate = estimateMonthlyCost(vendor, usage);
    assert.deepEqual([estimate.usdPerMonth, estimate.withinFreeTier], [usdPerMonth, withinFreeTier], vendor + " " + JSON.stringify(usage));
  }
});

test("an unknown vendor has no price at all", () => {
  for (const vendor of ["unlisted", "", "Privy", "privy ", "turnkey"]) {
    const refusal = { name: "Error", message: "no published terms for " + vendor };
    assert.throws(() => estimateMonthlyCost(vendor, TRADING), refusal);
    assert.throws(() => rankByCost(TRADING, [vendor]), refusal);
  }
});
