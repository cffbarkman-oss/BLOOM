// Synthetic, offline inputs only: no provider is ever called and every number below is made up.
// estimateRpcBudget takes terms, a plan name and a workload from callers, config files or parsed
// JSON. A malformed one must stop with a named error. It must never surface as a runtime TypeError
// from deep inside the sums, or as a report whose headroom or share is NaN, because such a report
// reads like a real budget.
import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import {
  HELIUS_RPC_TERMS,
  estimateRpcBudget,
  type RpcBudgetReport,
  type RpcProviderTerms,
  type RpcWorkload,
} from "../src/index.js";

/** Passes values that the types forbid, as a plain JavaScript caller or a parsed config could. */
function estimate(terms: unknown, plan: unknown, workload: unknown): RpcBudgetReport {
  return estimateRpcBudget(terms as RpcProviderTerms, plan as string, workload as RpcWorkload);
}

type ErrorClass = typeof Error | typeof TypeError | typeof RangeError;

function refused(run: () => unknown, kind: ErrorClass, message: RegExp, label: string): void {
  assert.throws(run, (error: unknown) => {
    assert.ok(error instanceof kind, label + ": expected " + kind.name + ", got " + String(error));
    assert.match(error.message, message, label);
    return true;
  });
}

const valid: RpcWorkload = {
  name: "synthetic hardening",
  lines: [{ method: "getSlot", callsPerMonth: 1_000, peakCallsPerSecond: 1 }],
};

function withLine(line: unknown): unknown {
  return { name: "synthetic hardening", lines: [line] };
}

const TINY_PLAN = { usdPerMonth: 0, monthlyCredits: 100, requestsPerSecond: { all: 4 } };

/** One synthetic provider with a Tiny plan; `plan` replaces the Tiny plan terms. */
function syntheticTerms(plan: unknown = TINY_PLAN, extraPlans: Record<string, unknown> = {}): RpcProviderTerms {
  return {
    provider: "Example",
    checkedOn: "2026-12-20",
    sources: ["synthetic"],
    plans: { Tiny: plan, ...extraPlans } as RpcProviderTerms["plans"],
    methods: { getSlot: { weight: { kind: "fixed", credits: 2 }, rateLimits: ["all"] } },
  };
}

class Shaped {
  name = "synthetic hardening";
  lines = valid.lines;
}

test("terms that are not plain objects are refused before any lookup", () => {
  const notPlain: unknown[] = [
    null, undefined, "Helius", 7, true, [], [HELIUS_RPC_TERMS], new Date(0), new Map(), new Shaped(),
    Object.create(HELIUS_RPC_TERMS),
  ];
  for (const terms of notPlain) {
    refused(() => estimate(terms, "Free", valid), TypeError, /^RPC provider terms must be a plain object, got /, String(terms));
  }
});

test("terms missing a provider name, a plans table or a methods table are refused", () => {
  refused(() => estimate({ ...HELIUS_RPC_TERMS, provider: undefined }, "Free", valid), TypeError,
    /^RPC provider name must be a string, got undefined$/, "no provider");
  refused(() => estimate({ ...HELIUS_RPC_TERMS, provider: " " }, "Free", valid), RangeError,
    /^RPC provider name is empty or only whitespace$/, "blank provider");
  for (const plans of [null, undefined, [], "Free", new Map()]) {
    refused(() => estimate({ ...HELIUS_RPC_TERMS, plans }, "Free", valid), TypeError,
      /^Helius plans must be a plain object, got /, "plans " + String(plans));
  }
  for (const methods of [null, undefined, [], 1]) {
    refused(() => estimate({ ...HELIUS_RPC_TERMS, methods }, "Free", valid), TypeError,
      /^Helius methods must be a plain object, got /, "methods " + String(methods));
  }
});

test("a plan name must be a string and is never coerced to a key", () => {
  const coercible: unknown[] = [undefined, null, 0, 1, true, {}, ["Free"], { toString: () => "Free" }];
  for (const plan of coercible) {
    refused(() => estimate(HELIUS_RPC_TERMS, plan, valid), TypeError, /^Helius plan name must be a string, got /, String(plan));
  }
  // A provider that really names a plan "1" is reached by the string, not by the number.
  const numbered = { ...syntheticTerms(), plans: { "1": TINY_PLAN } };
  assert.equal(estimate(numbered, "1", valid).plan, "1");
  refused(() => estimate(numbered, 1, valid), TypeError, /plan name must be a string, got number/, "number 1");
});

test("blank, padded or control-character plan names are refused, not looked up", () => {
  for (const plan of ["", "   ", "\t", "\n"]) {
    refused(() => estimate(HELIUS_RPC_TERMS, plan, valid), RangeError, /^Helius plan name is empty or only whitespace$/, JSON.stringify(plan));
  }
  for (const plan of [" Free", "Free\n", "Free\u00a0"]) {
    refused(() => estimate(HELIUS_RPC_TERMS, plan, valid), RangeError, /^Helius plan name has leading or trailing whitespace$/, JSON.stringify(plan));
  }
  refused(() => estimate(HELIUS_RPC_TERMS, "Fr\u0000ee", valid), RangeError, /^Helius plan name contains a control character$/, "NUL");
  refused(() => estimate(HELIUS_RPC_TERMS, "Enterprise", valid), Error, /^unknown Helius plan: Enterprise$/, "unknown plan");
});

test("the selected plan's monthly credits must be a finite non-negative number", () => {
  for (const monthlyCredits of [Number.NaN, Infinity, -Infinity, -1, -0.5]) {
    refused(() => estimate(syntheticTerms({ ...TINY_PLAN, monthlyCredits }), "Tiny", valid), RangeError,
      /^Example plan Tiny monthly credits must be finite and non-negative, got /, String(monthlyCredits));
  }
  for (const monthlyCredits of ["100", null, undefined, 100n, {}]) {
    refused(() => estimate(syntheticTerms({ ...TINY_PLAN, monthlyCredits }), "Tiny", valid), TypeError,
      /^Example plan Tiny monthly credits must be a number, got /, String(monthlyCredits));
  }
  for (const plan of [null, [], "Tiny", new Map()]) {
    refused(() => estimate(syntheticTerms(plan), "Tiny", valid), TypeError,
      /^Example plan Tiny terms must be a plain object, got /, "plan " + String(plan));
  }
});

test("every per-second limit of the selected plan is checked, whether used or not", () => {
  const limits = (requestsPerSecond: unknown) => syntheticTerms({ ...TINY_PLAN, requestsPerSecond });
  // The workload only counts against "all"; the unused "bulk" limit is still checked.
  for (const bulk of [Number.NaN, Infinity, -Infinity, -1]) {
    refused(() => estimate(limits({ all: 4, bulk }), "Tiny", valid), RangeError,
      /^Example plan Tiny requests per second limit bulk must be finite and non-negative, got /, String(bulk));
  }
  for (const all of ["4", null, undefined, 4n]) {
    refused(() => estimate(limits({ all }), "Tiny", valid), TypeError,
      /^Example plan Tiny requests per second limit all must be a number, got /, String(all));
  }
  for (const requestsPerSecond of [null, undefined, [4], 4]) {
    refused(() => estimate(limits(requestsPerSecond), "Tiny", valid), TypeError,
      /^Example plan Tiny requests per second must be a plain object, got /, String(requestsPerSecond));
  }
});

test("a broken plan does not block another plan", () => {
  const terms = syntheticTerms(TINY_PLAN, { Broken: { monthlyCredits: Number.NaN, requestsPerSecond: { all: -1 } } });
  refused(() => estimate(terms, "Broken", valid), RangeError, /Broken monthly credits must be finite/, "broken plan");
  const report = estimate(terms, "Tiny", valid);
  assert.deepEqual(report.limits.map((limit) => [limit.id, limit.limit, limit.usage, limit.headroom, limit.share]), [
    ["monthly-credits", 100, 2_000, -1_900, 20],
    ["all", 4, 1, 3, 0.25],
  ]);
  assert.equal(report.firstLimitHit?.id, "monthly-credits");
});

test("a zero limit stays valid and any use of it is an infinite share", () => {
  const report = estimate(syntheticTerms({ ...TINY_PLAN, monthlyCredits: 0, requestsPerSecond: { all: 0 } }), "Tiny", valid);
  assert.deepEqual(report.limits.map((limit) => [limit.id, limit.headroom, limit.share, limit.exceeded]), [
    ["monthly-credits", -2_000, Infinity, true],
    ["all", -1, Infinity, true],
  ]);
});

test("workloads that are not plain objects are refused", () => {
  const notPlain: unknown[] = [null, undefined, "getSlot", 3, [], [valid], new Date(0), new Shaped(), Object.create(valid)];
  for (const workload of notPlain) {
    refused(() => estimate(HELIUS_RPC_TERMS, "Free", workload), TypeError, /^workload must be a plain object, got /, String(workload));
  }
});

test("workload names must be non-empty, trimmed and free of control characters", () => {
  const named = (name: unknown) => ({ ...valid, name });
  for (const name of [undefined, null, 5, {}, ["synthetic"]]) {
    refused(() => estimate(HELIUS_RPC_TERMS, "Free", named(name)), TypeError, /^workload name must be a string, got /, String(name));
  }
  for (const name of ["", "  ", "\n", "\u3000"]) {
    refused(() => estimate(HELIUS_RPC_TERMS, "Free", named(name)), RangeError, /^workload name is empty or only whitespace$/, JSON.stringify(name));
  }
  for (const name of [" synthetic", "synthetic ", "synthetic\r\n"]) {
    refused(() => estimate(HELIUS_RPC_TERMS, "Free", named(name)), RangeError, /^workload name has leading or trailing whitespace$/, JSON.stringify(name));
  }
  for (const name of ["first\nsecond", "synthetic\u0007run", "synthetic\u009brun"]) {
    refused(() => estimate(HELIUS_RPC_TERMS, "Free", named(name)), RangeError, /^workload name contains a control character$/, JSON.stringify(name));
  }
});

test("workload lines must be a real, non-empty array", () => {
  const line = valid.lines[0];
  for (const lines of [undefined, null, "getSlot", { 0: line, length: 1 }, new Set([line]), 1]) {
    refused(() => estimate(HELIUS_RPC_TERMS, "Free", { name: "synthetic", lines }), TypeError,
      /^workload lines must be an array, got /, String(lines));
  }
  refused(() => estimate(HELIUS_RPC_TERMS, "Free", { name: "synthetic", lines: [] }), Error, /^workload has no lines$/, "empty");
});

test("a sparse lines array is refused at its first hole", () => {
  const a = { method: "getSlot", callsPerMonth: 1 };
  const b = { method: "getBalance", callsPerMonth: 1 };
  const trailing: unknown[] = [a];
  trailing.length = 3;
  const deleted: unknown[] = [a, b];
  delete deleted[0];
  const cases: [unknown[], number][] = [
    [[, a], 0],
    [[a, , b], 1],
    [new Array(2), 0],
    [trailing, 1],
    [deleted, 0],
  ];
  for (const [lines, hole] of cases) {
    refused(() => estimate(HELIUS_RPC_TERMS, "Free", { name: "synthetic", lines }), TypeError,
      new RegExp("^workload lines\\[" + hole + "\\] is a hole in a sparse array$"), "hole at " + hole);
  }
  // An explicit undefined is an element, not a hole, and is refused as a malformed line instead.
  refused(() => estimate(HELIUS_RPC_TERMS, "Free", { name: "synthetic", lines: [a, undefined] }), TypeError,
    /^workload lines\[1\] must be a plain object, got undefined$/, "explicit undefined");
});

test("every workload line must be a plain object", () => {
  const first = { method: "getSlot", callsPerMonth: 1 };
  for (const second of [null, "getBalance", 1, [], ["getBalance", 1], new Date(0), new Shaped()]) {
    refused(() => estimate(HELIUS_RPC_TERMS, "Free", { name: "synthetic", lines: [first, second] }), TypeError,
      /^workload lines\[1\] must be a plain object, got /, String(second));
  }
});

test("method names that are blank or padded are refused, not priced as unknown", () => {
  for (const method of ["", "   ", "\t", "\n\n", "\u3000", "\ufeff"]) {
    // The older wording "method name is empty" stays a prefix of the message.
    refused(() => estimate(HELIUS_RPC_TERMS, "Free", withLine({ method, callsPerMonth: 1 })), RangeError,
      /^workload lines\[0\]: method name is empty or only whitespace$/, JSON.stringify(method));
  }
  for (const method of [" getSlot", "getSlot ", "\tgetSlot", "getSlot\n", "\ufeffgetSlot", "getSlot\u00a0"]) {
    refused(() => estimate(HELIUS_RPC_TERMS, "Free", withLine({ method, callsPerMonth: 1 })), RangeError,
      /^workload lines\[0\]: method name has leading or trailing whitespace$/, JSON.stringify(method));
  }
  for (const method of [undefined, null, 1, {}, ["getSlot"]]) {
    refused(() => estimate(HELIUS_RPC_TERMS, "Free", withLine({ method, callsPerMonth: 1 })), TypeError,
      /^workload lines\[0\]: method name must be a string, got /, String(method));
  }
});

test("every ASCII control character and the C1 controls are refused inside a method name", () => {
  const codes = [...Array.from({ length: 0x20 }, (_, code) => code), 0x7f, 0x80, 0x85, 0x9b, 0x9f];
  for (const code of codes) {
    const method = "get" + String.fromCharCode(code) + "Slot";
    refused(() => estimate(HELIUS_RPC_TERMS, "Free", withLine({ method, callsPerMonth: 1 })), RangeError,
      /^workload lines\[0\]: method name contains a control character$/, "U+" + code.toString(16).padStart(4, "0"));
  }
});

test("the second bad line is named by its index", () => {
  const lines = [{ method: "getSlot", callsPerMonth: 1 }, { method: "  ", callsPerMonth: 1 }];
  refused(() => estimate(HELIUS_RPC_TERMS, "Free", { name: "synthetic", lines }), RangeError,
    /^workload lines\[1\]: method name is empty or only whitespace$/, "second line");
  const twice = [{ method: "getSlot", callsPerMonth: 1 }, { method: "getSlot", callsPerMonth: 2 }];
  refused(() => estimate(HELIUS_RPC_TERMS, "Free", { name: "synthetic", lines: twice }), Error, /^workload lists method getSlot twice$/, "twice");
});

test("unusual but valid inputs still price exactly as plain literals do", () => {
  const plain = estimate(HELIUS_RPC_TERMS, "Free", valid);
  const nullProto = (fields: object) => Object.assign(Object.create(null) as object, fields);
  const bare = nullProto({ name: valid.name, lines: [nullProto({ method: "getSlot", callsPerMonth: 1_000, peakCallsPerSecond: 1 })] });
  assert.deepEqual(estimate(HELIUS_RPC_TERMS, "Free", bare), plain);
  assert.deepEqual(estimate(HELIUS_RPC_TERMS, "Free", Object.freeze({ ...valid, lines: Object.freeze([...valid.lines]) })), plain);
  assert.deepEqual(estimate(HELIUS_RPC_TERMS, "Free", { ...valid, lines: [{ ...valid.lines[0], peakCallsPerSecond: undefined }] }).lines,
    estimate(HELIUS_RPC_TERMS, "Free", { ...valid, lines: [{ method: "getSlot", callsPerMonth: 1_000 }] }).lines);
  // Inner spaces and non-ASCII letters are allowed: such a method is unknown and makes the total a lower bound.
  const odd = estimate(HELIUS_RPC_TERMS, "Free", {
    name: "synthetic odd names",
    lines: [{ method: "GET addresses transactions", callsPerMonth: 3 }, { method: "getSl\u00f6t", callsPerMonth: 1 }],
  });
  assert.deepEqual(odd.unknownMethods, ["GET addresses transactions", "getSl\u00f6t"]);
  assert.equal(odd.limits[0]?.usageIsLowerBound, true);
  assert.equal(odd.workload, "synthetic odd names");
});

test("the estimate prices the values it checked, reading each field once", () => {
  let reads = 0;
  const line = {
    method: "getSlot",
    get callsPerMonth(): number {
      reads += 1;
      return reads === 1 ? 1_000 : Number.NaN;
    },
  };
  const report = estimate(HELIUS_RPC_TERMS, "Free", withLine(line));
  assert.equal(reads, 1);
  assert.equal(report.lines[0]?.callsPerMonth, 1_000);
  assert.equal(report.lines[0]?.credits, 1_000);
  assert.equal(report.limits[0]?.headroom, 999_000);
});

const KNOWN_REFUSAL = new RegExp("^(?:" + [
  "RPC provider ", "Helius ", "Example ", "unknown (?:Helius|Example) plan: ", "workload ",
  "calls per month for ", "peak calls per second for ", "credits for ", "monthly credits exceed ",
].join("|") + ")");

/** Each run is either refused by name or fully numeric, because NaN anywhere would read as a real budget. */
function assertNamedOrNumeric(run: () => RpcBudgetReport): void {
  let report: RpcBudgetReport;
  try {
    report = run();
  } catch (error) {
    assert.ok(error instanceof Error, "threw a non-error " + String(error));
    assert.match(error.message, KNOWN_REFUSAL);
    return;
  }
  for (const line of report.lines) assert.ok(Number.isSafeInteger(line.callsPerMonth) && line.callsPerMonth >= 0);
  for (const limit of report.limits) {
    assert.ok(Number.isFinite(limit.limit) && limit.limit >= 0, limit.id + " limit " + limit.limit);
    assert.ok(Number.isFinite(limit.usage) && limit.usage >= 0, limit.id + " usage " + limit.usage);
    assert.ok(Number.isFinite(limit.headroom), limit.id + " headroom " + limit.headroom);
    assert.ok(!Number.isNaN(limit.share) && limit.share >= 0, limit.id + " share " + limit.share);
  }
}

test("arbitrary workloads are refused by name or priced with finite numbers", () => {
  const method = fc.oneof(
    fc.constantFrom("getSlot", "getAsset", "getProgramAccounts", "getTransactionsForAddress", "", "  ", " getSlot", "get\u0000Slot", "toString"),
    fc.string({ maxLength: 6 }),
    fc.anything(),
  );
  const count = fc.oneof(fc.nat({ max: 1_000_000 }), fc.double(), fc.anything());
  const line = fc.record({ method, callsPerMonth: count, peakCallsPerSecond: count }, { requiredKeys: ["method"] });
  const lines = fc.oneof(
    fc.array(fc.oneof(line, line, fc.anything()), { maxLength: 4 }),
    fc.sparseArray(line, { maxLength: 4 }),
    fc.anything(),
  );
  const workload = fc.oneof(
    fc.record({ name: fc.oneof(fc.constant("synthetic"), fc.string({ maxLength: 4 }), fc.anything()), lines }, { requiredKeys: [] }),
    fc.anything(),
  );
  const plan = fc.oneof(fc.constantFrom("Free", "Developer", "Business", "Professional", "Enterprise", "", " Free"), fc.anything());
  fc.assert(fc.property(plan, workload, (p, w) => assertNamedOrNumeric(() => estimate(HELIUS_RPC_TERMS, p, w))),
    { seed: 20261220, numRuns: 600 });
});

test("arbitrary plan limits are either refused by name or priced with finite numbers", () => {
  const limit = fc.oneof(fc.nat({ max: 1_000 }), fc.double(), fc.anything());
  const perSecond = fc.oneof(fc.dictionary(fc.constantFrom("all", "bulk", "rpc"), limit, { maxKeys: 3 }), fc.anything());
  const plan = fc.oneof(fc.record({ monthlyCredits: limit, requestsPerSecond: perSecond }, { requiredKeys: [] }), fc.anything());
  fc.assert(fc.property(plan, (terms) => assertNamedOrNumeric(() => estimate(syntheticTerms(terms), "Tiny", valid))),
    { seed: 20261221, numRuns: 600 });
});
