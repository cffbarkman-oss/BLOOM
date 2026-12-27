// Synthetic, offline profiles only: no provider is called and every number below is made up.
// A malformed profile must stop monthlyCost with a named error. It must never come back as a
// cost report, because a report built on NaN, Infinity or a coerced key looks like a real bill.
import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import { COST_TERMS } from "@bark/embedded";
import { monthlyCost, type CostReport, type Profile } from "../src/costs.js";

function profile(overrides: Partial<Record<keyof Profile, unknown>> = {}): Profile {
  return {
    traders: 1_000,
    signaturesPerTraderPerDay: 20,
    rpcCallsPerMonth: 5_000_000,
    senderTpsPeak: 0,
    streaming: false,
    walletVendor: "paraFree",
    ...overrides,
  } as Profile;
}

function line(report: CostReport, name: string) {
  return report.lines.find((l) => l.name === name);
}

function assertFiniteReport(report: CostReport): void {
  for (const l of report.lines) {
    if (l.usdPerMonth === null) continue;
    assert.ok(Number.isFinite(l.usdPerMonth) && l.usdPerMonth >= 0, `${l.name} priced at ${l.usdPerMonth}`);
  }
  assert.ok(Number.isSafeInteger(report.totalUsd) && report.totalUsd >= 0, `total ${report.totalUsd}`);
  assert.ok(Number.isFinite(report.estimatedShare), `estimated share ${report.estimatedShare}`);
}

const TRADERS = /trader count must be a nonnegative safe integer/;
const SIGNATURES = /signatures per trader per day must be a finite nonnegative number/;
const SENDER = /peak sender TPS must be a finite nonnegative number/;
const VENDOR_SHAPE = /wallet vendor must be a non-empty key without surrounding whitespace/;
const VENDOR_TYPE = /wallet vendor must be a string key/;
const VENDOR_UNKNOWN = /no published wallet terms for/;

test("trader counts that are not nonnegative safe integers are refused", () => {
  // signaturesPerTraderPerDay is 0 so the wallet signature range check cannot be what refuses them
  for (const traders of [NaN, Infinity, -Infinity, -1, 1.5, 0.000001, Number.MAX_SAFE_INTEGER + 1, Number.MAX_VALUE]) {
    assert.throws(
      () => monthlyCost(profile({ traders, signaturesPerTraderPerDay: 0 })),
      (error: unknown) => error instanceof RangeError && TRADERS.test(error.message),
      `traders=${traders}`,
    );
  }
});

test("trader counts of the wrong type are refused, not coerced", () => {
  for (const traders of ["1000", "", null, undefined, true, 1000n, {}, [1000]]) {
    assert.throws(
      () => monthlyCost(profile({ traders })),
      (error: unknown) => error instanceof TypeError && /trader count must be a number/.test(error.message),
      `traders=${String(traders)}`,
    );
  }
});

test("zero, negative zero and the largest safe trader count are accepted", () => {
  for (const traders of [0, -0, 1, Number.MAX_SAFE_INTEGER]) {
    const report = monthlyCost(profile({ traders, signaturesPerTraderPerDay: 0, walletVendor: "turnkeyPayg" }));
    assertFiniteReport(report);
    // turnkeyPayg meters signatures only, so no signatures means no wallet charge at any head count
    assert.equal(line(report, "wallets")?.usdPerMonth, 0, `traders=${traders}`);
    assert.equal(report.totalUsd, 199, "RPC 49 + wallets 0 + hosting 150");
  }
});

test("signature rates that are not finite and nonnegative are refused", () => {
  for (const signaturesPerTraderPerDay of [NaN, Infinity, -Infinity, -0.1, -1, -Number.MIN_VALUE]) {
    for (const traders of [0, 1_000]) {
      assert.throws(
        () => monthlyCost(profile({ traders, signaturesPerTraderPerDay })),
        (error: unknown) => error instanceof RangeError && SIGNATURES.test(error.message),
        `signaturesPerTraderPerDay=${signaturesPerTraderPerDay}, traders=${traders}`,
      );
    }
  }
});

test("signature rates of the wrong type are refused, not coerced", () => {
  for (const signaturesPerTraderPerDay of ["20", null, undefined, false, 20n]) {
    assert.throws(
      () => monthlyCost(profile({ signaturesPerTraderPerDay })),
      (error: unknown) => error instanceof TypeError && /signatures per trader per day must be a number/.test(error.message),
      `signaturesPerTraderPerDay=${String(signaturesPerTraderPerDay)}`,
    );
  }
});

test("fractional signature rates are averages and are priced as rounded-up monthly signatures", () => {
  // 1,000 traders at half a signature a day for 30 days is exactly 15,000 signatures
  const half = monthlyCost(profile({ signaturesPerTraderPerDay: 0.5, walletVendor: "turnkeyPayg" }));
  assert.equal(line(half, "wallets")?.detail, "turnkeyPayg at 15000 signatures/month");
  // 3 traders at 0.25 a day for 30 days is 22.5 signatures, billed as 23
  const quarter = monthlyCost(profile({ traders: 3, signaturesPerTraderPerDay: 0.25, walletVendor: "turnkeyPayg" }));
  assert.equal(line(quarter, "wallets")?.detail, "turnkeyPayg at 23 signatures/month");
  const none = monthlyCost(profile({ signaturesPerTraderPerDay: 0, walletVendor: "turnkeyPayg" }));
  assert.equal(line(none, "wallets")?.detail, "turnkeyPayg at 0 signatures/month");
});

test("peak sender rates that are not finite and nonnegative are refused instead of priced as no sender", () => {
  for (const senderTpsPeak of [NaN, Infinity, -Infinity, -1, -0.5, -Number.MIN_VALUE]) {
    assert.throws(
      () => monthlyCost(profile({ senderTpsPeak })),
      (error: unknown) => error instanceof RangeError && SENDER.test(error.message),
      `senderTpsPeak=${senderTpsPeak}`,
    );
  }
});

test("peak sender rates of the wrong type are refused, not coerced into a tier", () => {
  // "5" used to compare as 5 and buy the $249 tier; null and false used to mean no sender at all
  for (const senderTpsPeak of ["5", "", null, undefined, false, 5n]) {
    assert.throws(
      () => monthlyCost(profile({ senderTpsPeak })),
      (error: unknown) => error instanceof TypeError && /peak sender TPS must be a number/.test(error.message),
      `senderTpsPeak=${String(senderTpsPeak)}`,
    );
  }
});

test("finite sender rates keep their published tier, or an unknown price above it", () => {
  const free = monthlyCost(profile({ senderTpsPeak: 0 }));
  assert.equal(line(free, "sender"), undefined, "zero means no sender subscription");
  assert.equal(monthlyCost(profile({ senderTpsPeak: -0 })).totalUsd, free.totalUsd);
  for (const [senderTpsPeak, usd] of [[5, 249], [5.5, 749], [20, 749], [50, 1_749]] as const) {
    const sender = line(monthlyCost(profile({ senderTpsPeak })), "sender");
    assert.equal(sender?.usdPerMonth, usd, `senderTpsPeak=${senderTpsPeak}`);
    assert.equal(sender?.basis, "published");
  }
  for (const senderTpsPeak of [50.000001, 1e6, Number.MAX_VALUE]) {
    const report = monthlyCost(profile({ senderTpsPeak }));
    assert.equal(line(report, "sender")?.basis, "unavailable", `senderTpsPeak=${senderTpsPeak}`);
    assert.equal(report.totalIsLowerBound, true);
    assertFiniteReport(report);
  }
});

test("blank or whitespace-padded wallet vendor keys are refused", () => {
  for (const walletVendor of ["", " ", "   ", "\t", " paraFree", "paraFree ", "\tparaFree", "paraFree\n", "\u00a0paraFree", "paraFree\u2028"]) {
    assert.throws(
      () => monthlyCost(profile({ walletVendor })),
      (error: unknown) => error instanceof RangeError && VENDOR_SHAPE.test(error.message),
      `walletVendor=${JSON.stringify(walletVendor)}`,
    );
  }
});

test("wallet vendor values that are not strings are refused, even when they coerce to a known key", () => {
  // ["paraFree"] and new String("paraFree") both index COST_TERMS as "paraFree" when coerced
  for (const walletVendor of [undefined, null, 0, true, {}, ["paraFree"], new String("paraFree"), Symbol("paraFree")]) {
    assert.throws(
      () => monthlyCost(profile({ walletVendor })),
      (error: unknown) => error instanceof TypeError && VENDOR_TYPE.test(error.message),
      `walletVendor of type ${typeof walletVendor}`,
    );
  }
});

test("inherited object keys are not wallet vendors and are never priced as NaN", () => {
  for (const walletVendor of ["constructor", "toString", "valueOf", "hasOwnProperty", "__proto__", "isPrototypeOf"]) {
    assert.throws(
      () => monthlyCost(profile({ walletVendor })),
      (error: unknown) => error instanceof RangeError && VENDOR_UNKNOWN.test(error.message),
      `walletVendor=${walletVendor}`,
    );
  }
});

test("unknown or differently cased wallet vendors are refused", () => {
  for (const walletVendor of ["acmeWallet", "PARAFREE", "parafree", "turnkey"]) {
    assert.throws(
      () => monthlyCost(profile({ walletVendor })),
      (error: unknown) => error instanceof RangeError && VENDOR_UNKNOWN.test(error.message),
      `walletVendor=${walletVendor}`,
    );
  }
});

test("every vendor with published terms is accepted and priced finitely", () => {
  const vendors = Object.keys(COST_TERMS);
  assert.ok(vendors.length > 0);
  for (const walletVendor of vendors) {
    const report = monthlyCost(profile({ walletVendor }));
    assertFiniteReport(report);
    assert.match(line(report, "wallets")?.detail ?? "", new RegExp(`^${walletVendor} at \\d+ signatures/month$`));
  }
});

test("each profile field is read once, so a value cannot change between validation and pricing", () => {
  const valid = profile({ senderTpsPeak: 5, walletVendor: "turnkeyPayg" });
  const reads: Record<string, number> = {};
  const shifty = {} as Profile;
  for (const [key, value] of Object.entries(valid)) {
    Object.defineProperty(shifty, key, {
      enumerable: true,
      get() {
        const count = (reads[key] ?? 0) + 1;
        reads[key] = count;
        // first read is the valid value; any later read would smuggle in a malformed one
        if (count === 1) return value;
        return typeof value === "string" ? "toString" : typeof value === "boolean" ? "yes" : NaN;
      },
    });
  }
  const report = monthlyCost(shifty);
  assert.deepEqual(report, monthlyCost(valid));
  assertFiniteReport(report);
  assert.deepEqual(reads, Object.fromEntries(Object.keys(valid).map((key) => [key, 1])));
});

test("any double for a numeric field is either refused by name or priced finitely", () => {
  const anyDouble = fc.oneof(
    fc.double(),
    fc.constantFrom(NaN, Infinity, -Infinity, -0, Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER + 1),
    fc.integer({ min: -10, max: 10_000 }),
  );
  // Independent oracles for the documented domains, written without the production helpers.
  const isCount = (x: number) => x === Math.floor(x) && x >= 0 && x <= 2 ** 53 - 1;
  const isRate = (x: number) => x === x && x >= 0 && x !== Infinity;
  const fields = [
    { overrides: (x: number) => ({ traders: x, signaturesPerTraderPerDay: 0 }), valid: isCount, error: TRADERS },
    { overrides: (x: number) => ({ traders: 1, signaturesPerTraderPerDay: x }), valid: isRate, error: SIGNATURES },
    { overrides: (x: number) => ({ senderTpsPeak: x }), valid: isRate, error: SENDER },
  ];
  fc.assert(fc.property(fc.constantFrom(0, 1, 2), anyDouble, (field, x) => {
    const { overrides, valid, error } = fields[field]!;
    let report: CostReport | undefined;
    let thrown: unknown;
    try {
      report = monthlyCost(profile(overrides(x)));
    } catch (caught) {
      thrown = caught;
    }
    if (!valid(x)) {
      assert.ok(thrown instanceof RangeError && error.test(thrown.message), `field ${field} accepted ${x}`);
      return;
    }
    if (thrown !== undefined) {
      // a valid rate can still exceed the wallet vendor's supported signature range; that is not this field's error
      assert.ok(thrown instanceof RangeError && /signature count exceeds supported range/.test(thrown.message), `field ${field} refused ${x}`);
      return;
    }
    assert.ok(report);
    assertFiniteReport(report);
  }), { seed: 20261219, numRuns: 500 });
});
