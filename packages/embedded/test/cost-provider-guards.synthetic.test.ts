import assert from "node:assert/strict";
import { test } from "node:test";
import { COST_TERMS, estimateMonthlyCost, rankByCost, type CostTerms, type Usage } from "../src/cost.js";
import { REQUIREMENTS, assess, chooseProvider, type ProviderProfile } from "../src/providers.js";

/*
 * Synthetic misuse cases for the guards in cost.ts and providers.ts. No vendor is contacted.
 * cost-provider-selection-invariants.synthetic.test.ts covers valid input; this file covers records
 * and keys that nobody type checked, such as parsed JSON.
 */

const CHAIN = "solana:devnet";
const VENDORS = ["privy", "turnkeyPayg", "turnkeyPro", "paraFree", "paraStarter"];
const TRADING: Usage = { maus: 1_000, signaturesPerUserPerDay: 20 };
const LIMIT = Number.MAX_SAFE_INTEGER;
const TOO_MANY_USERS = { name: "RangeError", message: "user count exceeds supported range" };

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

test("only an own key of the published terms names a vendor", () => {
  const refused: unknown[] = [
    // every name a plain object inherits, not a chosen few
    ...Object.getOwnPropertyNames(Object.prototype),
    // near misses of a real key
    "", " ", " privy", "privy ", "Privy", "PRIVY", "turnkey", "privy\0",
    // values that become a real key only by coercion
    ["privy"], new String("privy"), { toString: () => "privy" },
    undefined, null, 0, true, Symbol("privy"),
  ];
  assert.ok(refused.includes("toString") && refused.includes("__proto__"));
  for (const vendor of refused) {
    const refusal = { name: "Error", message: "no published terms for " + String(vendor) };
    assert.throws(() => estimateMonthlyCost(vendor as string, TRADING), refusal);
    assert.throws(() => rankByCost(TRADING, ["privy", vendor as string]), refusal);
  }
  for (const vendor of VENDORS) assert.equal(estimateMonthlyCost(vendor, TRADING).vendor, vendor);
});

test("terms planted on the object prototype are not published terms", () => {
  const planted: CostTerms = { ...COST_TERMS["turnkeyPayg"]!, perSignatureUsd: 0 };
  Object.defineProperty(Object.prototype, "plantedVendor", { value: planted, configurable: true });
  try {
    // The plain lookup finds the planted record. Only the own-key check refuses it.
    assert.equal(COST_TERMS["plantedVendor"], planted);
    assert.throws(() => estimateMonthlyCost("plantedVendor", TRADING), /^Error: no published terms for plantedVendor$/);
  } finally {
    Reflect.deleteProperty(Object.prototype, "plantedVendor");
  }
});

test("user counts are priced up to the safe integer limit and refused past it", () => {
  // The prices at the limit from before the guard existed.
  const atLimit: Array<[string, number]> = [
    ["privy", 299],
    ["turnkeyPayg", 0],
    ["turnkeyPro", 99],
    ["paraFree", 540_431_955_284_387.44],
    ["paraStarter", 540_431_955_284_509.44],
  ];
  assert.deepEqual(atLimit.map(([vendor]) => vendor), VENDORS);
  for (const [vendor, usdPerMonth] of atLimit) {
    assert.equal(estimateMonthlyCost(vendor, { maus: LIMIT, signaturesPerUserPerDay: 0 }).usdPerMonth, usdPerMonth, vendor);
    for (const maus of [LIMIT + 1, LIMIT + 3, 1e300, Number.MAX_VALUE]) {
      assert.throws(() => estimateMonthlyCost(vendor, { maus, signaturesPerUserPerDay: 0 }), TOO_MANY_USERS, vendor);
      // A tiny rate keeps the signature count in range. The user check must refuse alone.
      const quiet: Usage = { maus, signaturesPerUserPerDay: 1 / Number.MAX_VALUE, days: 1 };
      assert.throws(() => estimateMonthlyCost(vendor, quiet), TOO_MANY_USERS, vendor);
    }
  }
});

test("each usage field is read once, so the checked value is the billed value", () => {
  const honest: Usage = { maus: 1_300, signaturesPerUserPerDay: 2, days: 10 };
  const later: Usage = { maus: 1e308, signaturesPerUserPerDay: NaN, days: -1 };
  for (const vendor of VENDORS) {
    const reads: string[] = [];
    const shifting = new Proxy(honest, {
      get(target, field: keyof Usage & string) {
        reads.push(field);
        return reads.filter((name) => name === field).length === 1 ? target[field] : later[field];
      },
    });
    assert.deepEqual(estimateMonthlyCost(vendor, shifting), estimateMonthlyCost(vendor, honest), vendor);
    assert.deepEqual(reads.sort(), ["days", "maus", "signaturesPerUserPerDay"], vendor);
  }
});

test("no write can loosen what Bark requires of a provider", () => {
  assert.ok(Object.isFrozen(REQUIREMENTS));
  const before = { ...REQUIREMENTS };
  const open = REQUIREMENTS as unknown as Record<string, unknown>;
  assert.throws(() => { open["allowCustodial"] = true; }, TypeError);
  assert.throws(() => { delete open["requireExport"]; }, TypeError);
  assert.throws(() => { open["allowUnknown"] = true; }, TypeError);
  assert.throws(() => Object.assign(open, { requireRecovery: false }), TypeError);
  assert.throws(() => Object.defineProperty(open, "requireSolana", { value: false }), TypeError);
  assert.throws(() => Object.setPrototypeOf(open, { allowCustodial: true }), TypeError);
  assert.deepEqual({ ...REQUIREMENTS }, before);
  const custodial = profile({ custody: "custodial" });
  assert.deepEqual(assess(custodial, CHAIN).failures, ["custodial"]);
  assert.equal(chooseProvider([custodial], CHAIN), null);
});

test("a record without a visible string name is skipped wherever it is listed", () => {
  const { name: _dropped, ...withoutName } = profile();
  const records: unknown[] = [
    withoutName,
    null,
    undefined,
    ...[undefined, null, 0, 7, true, {}, ["Para"], new String("Para"), Symbol("Para")].map((name) => profile({ name })),
    // blank text: empty, spaces, line breaks, no-break space, zero-width characters, control, braille blank
    ...["", " ", "\t\r\n", "\u00a0", "\u200b\u2060", "\ufeff", "\u0000", "\u2800"].map((name) => profile({ name })),
  ];
  const equal = profile({ name: "Named" });
  const weaker = profile({ name: "Weaker", custody: "mpc", policyEngine: false });
  records.forEach((record, at) => {
    const nameless = record as ProviderProfile;
    const label = "record " + at;
    assert.equal(chooseProvider([nameless], CHAIN), null, label);
    assert.equal(chooseProvider([nameless, nameless], CHAIN), null, label);
    // An equal score reaches the name tiebreak; a better score would win outright.
    for (const named of [equal, weaker]) {
      assert.equal(chooseProvider([nameless, named], CHAIN), named, label);
      assert.equal(chooseProvider([named, nameless], CHAIN), named, label);
      assert.equal(chooseProvider([nameless, named, nameless], CHAIN), named, label);
    }
  });
  const everyone = Object.freeze([...records, weaker, ...records, equal, ...records]) as ProviderProfile[];
  assert.equal(chooseProvider(everyone, CHAIN), equal);
  assert.equal(chooseProvider(records as ProviderProfile[], CHAIN), null);
});

test("a visible name keeps its record and its exact text", () => {
  for (const name of ["0", "-", " Para ", "\u200bPara", "Пара", "钱包", "🦊", "null"]) {
    const only = Object.freeze(profile({ name }));
    assert.equal(chooseProvider([only], CHAIN), only, name);
    assert.equal(chooseProvider([only], CHAIN)?.name, name);
  }
  // A name earns nothing by itself: a named record that fails a requirement is still refused.
  assert.equal(chooseProvider([profile({ exportable: false })], CHAIN), null);
});

test("a name that changes after the check cannot break the tiebreak", () => {
  let reads = 0;
  const shifting = Object.defineProperty(profile(), "name", {
    get: () => (reads++ === 0 ? "Aaa" : undefined),
  });
  const rivals = [profile({ name: "Bbb" }), profile({ name: "Ccc" })];
  for (const listed of [[shifting, ...rivals], [...rivals, shifting]]) {
    reads = 0;
    assert.ok(chooseProvider(listed, CHAIN) === shifting, "the first read of the name decides the tie");
    assert.equal(reads, 1);
  }
});
