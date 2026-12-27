// Synthetic bounds for F11 report provenance, withheld figures and serialization.
// The validators bind provenance only. They do not recompute a figure, so a report whose
// provenance is intact is still not proof that its totals are the ones researchReport wrote.
import assert from "node:assert/strict";
import test from "node:test";
import {
  researchReport, serializeReport, validateReportProvenance, validateWindowProvenance,
  type Intent, type RecordedTrade, type Window,
} from "../src/measurement.js";
import { intents, trades, window } from "./fixtures/opening.synthetic.js";

type Profile = Parameters<typeof validateWindowProvenance>[1];
const profiles: readonly Profile[] = ["test", "localnet", "devnet"];
const windowError = { name: "TypeError", message: "Invalid F11 window provenance" };
const reportError = { name: "TypeError", message: "Invalid F11 report provenance" };
const evidenceError = { name: "TypeError", message: "Invalid F11 evidence provenance" };

// Written by hand, not derived from the module under test.
const provenance = {
  synthetic: true, environment: "simulation", profile: "test", cluster: "synthetic",
  genesisHash: null, adapterVersions: { "synthetic-opening": "1" }, lane: "rpc",
};
const fields = ["synthetic", "environment", "profile", "cluster", "genesisHash", "adapterVersions", "lane"];
const unknownOpening = {
  status: "unknown", totalUnits: null, hhi: null, topShare: null, patternWindows: null, provenance,
};
const emptyOpening = {
  status: "observed", totalUnits: 0n, hhi: null, topShare: null, patternWindows: 0n, provenance,
};
// A bought 2+3 units, B 3 and C 2. The buy by D is on the exclusive end slot.
const fullOpening = {
  status: "observed", totalUnits: 10n, hhi: { numerator: 19n, denominator: 50n },
  topShare: { numerator: 4n, denominator: 5n }, patternWindows: 1n, provenance,
};
const devnet = { status: "unavailable", reason: "No qualified F6 execution receipts or paired observations." };

const text = serializeReport(researchReport(window, trades, intents));
// Each parse is an independent plain copy. In a report, all rows share one provenance object.
const wire = () => JSON.parse(text);

function refuse(changed: ReturnType<typeof wire>, error: object, label: string) {
  assert.throws(() => validateReportProvenance(changed), error, label);
  assert.throws(() => serializeReport(changed), error, label);
}

// Finds every object with its own provenance by walking, so no list here can miss one.
function carriers(node: ReturnType<typeof wire>, path = "report"): [path: string, row: ReturnType<typeof wire>][] {
  if (node === null || typeof node !== "object") return [];
  const below = Object.entries(node).filter(([key]) => key !== "provenance")
    .flatMap(([key, child]) => carriers(child, path + "." + key));
  return Object.hasOwn(node, "provenance") ? [[path, node], ...below] : below;
}

test("a window validates only under the profile it was recorded with", () => {
  for (const recorded of profiles) {
    const detached = { chain: "synthetic", provenance: { ...provenance, profile: recorded } };
    for (const claimed of profiles) {
      const check = () => validateWindowProvenance(detached as Parameters<typeof validateWindowProvenance>[0], claimed);
      if (recorded === claimed) assert.equal(check(), undefined);
      else assert.throws(check, windowError, recorded + " as " + claimed);
    }
  }
  // Agreement between window and caller does not admit a profile outside the three.
  for (const profile of ["mainnet", "mainnet-beta", "Test", "", null, undefined, ["test"]]) {
    const agreed = { chain: "synthetic", provenance: { ...provenance, profile } };
    assert.throws(() => validateWindowProvenance(agreed as never, profile as never), windowError, String(profile));
  }
});

test("forged, mixed or missing window fields are all refused with the window error", () => {
  const check = (changed: unknown) => validateWindowProvenance(changed as never, "test");
  assert.equal(check(wire().window), undefined);
  for (const missing of [null, undefined, {}, [], "synthetic", { chain: "synthetic" }, { provenance }]) {
    assert.throws(() => check(missing), windowError, JSON.stringify(missing));
  }
  for (const chain of [undefined, null, "", "solana", "devnet", "Synthetic", "synthetic ", ["synthetic"], true]) {
    assert.throws(() => check({ ...wire().window, chain }), windowError, "chain " + String(chain));
  }
  const forged: readonly (readonly [string, readonly unknown[]])[] = [
    ["synthetic", [false, "true", 1, null]],
    ["environment", ["localnet", "Simulation", null]],
    ["profile", ["localnet", "devnet", "mainnet", null]],
    ["cluster", ["devnet", "mainnet-beta", null]],
    ["genesisHash", ["fixture-genesis", "", 0]],
    ["adapterVersions", [null, {}, { "synthetic-opening": 1 }, { "synthetic-opening": "2" },
      { "synthetic-opening": "1", other: "1" }, { other: "1" }, ["1"]]],
    ["lane", ["fanout", "exclusive-relay", null]],
  ];
  assert.deepEqual(forged.map(([field]) => field), fields);
  for (const [field, values] of forged) {
    const dropped = wire().window;
    delete dropped.provenance[field];
    assert.throws(() => check(dropped), windowError, "missing " + field);
    for (const value of [undefined, ...values]) {
      const changed = { ...wire().window, provenance: { ...provenance, [field]: value } };
      assert.throws(() => check(changed), windowError, field + " " + JSON.stringify(value));
    }
  }
  // An extra claim, and fields that are only inherited, are not the recorded provenance.
  for (const changed of [{ ...provenance, qualified: true }, Object.create(provenance), [provenance], "synthetic", null]) {
    assert.throws(() => check({ ...wire().window, provenance: changed }), windowError);
  }
});

test("every report field that names provenance must be present and exact", () => {
  assert.equal(validateReportProvenance(wire()), undefined);
  for (const field of [...fields, "baselineLane", "devnet"]) {
    const dropped = wire();
    delete dropped[field];
    refuse(dropped, reportError, "missing " + field);
    refuse({ ...wire(), [field]: field === "genesisHash" ? "fixture-genesis" : null }, reportError, "forged " + field);
  }
  // Agreeing on another lane is no better than disagreeing on one.
  refuse({ ...wire(), lane: "fanout", baselineLane: "fanout" }, reportError, "both lanes");
  for (const status of ["observed", "unknown", undefined]) {
    refuse({ ...wire(), devnet: { ...devnet, status } }, reportError, "devnet " + status);
  }
  for (const adapterVersions of [{}, { "synthetic-opening": 1 }, { "synthetic-opening": "1", other: "1" }]) {
    refuse({ ...wire(), adapterVersions }, reportError, JSON.stringify(adapterVersions));
  }
  for (const nothing of [null, undefined, {}, [], text]) refuse(nothing, reportError, "not a report");
  const windowless = wire();
  delete windowless.window;
  refuse(windowless, windowError, "missing window");
});

test("a consistent relabel to an unsupported profile is still refused", () => {
  const from = '"profile": "test"';
  // The report itself, its window and 59 evidence rows each name the profile once.
  assert.equal(text.split(from).length - 1, 61);
  const relabel = (profile: string) => text.replaceAll(from, '"profile": ' + JSON.stringify(profile));
  for (const profile of profiles) assert.equal(serializeReport(JSON.parse(relabel(profile))), relabel(profile));
  for (const profile of ["mainnet", "mainnet-beta", "TEST", ""]) {
    refuse(JSON.parse(relabel(profile)), reportError, "relabelled " + profile);
  }
  // A window or an outer label from another valid report does not mix with this one.
  const other = JSON.parse(relabel("devnet"));
  refuse({ ...wire(), window: other.window }, windowError, "foreign window");
  refuse({ ...wire(), profile: "devnet" }, windowError, "foreign label");
  refuse({ ...wire(), opening: other.opening }, evidenceError, "foreign opening");
  refuse({ ...wire(), comparisons: other.comparisons }, evidenceError, "foreign comparisons");
});

test("no row that carries provenance escapes the check for a field", () => {
  const paths = carriers(wire()).map(([path]) => path);
  // One window, one opening, eight issues, then five groups with five rows and four cohorts each.
  assert.equal(paths.length, 1 + 1 + 8 + 5 * (1 + 4 + 5));
  for (const [at, path] of paths.entries()) {
    const error = path === "report.window" ? windowError : evidenceError;
    for (const field of fields) {
      const changed = wire();
      delete carriers(changed)[at][1].provenance[field];
      refuse(changed, error, path + " without " + field);
    }
    for (const value of [undefined, null, {}, { ...provenance, profile: "localnet" }, { ...provenance, lane: "fanout" }]) {
      const changed = wire();
      carriers(changed)[at][1].provenance = value;
      refuse(changed, error, path + " with " + JSON.stringify(value));
    }
  }
});

test("a report that lost a whole evidence group never validates", () => {
  const cohorts = ["assigned", "preAdmissionEligible", "eligibleSubmitted", "unknownEligibility"];
  const groups = [["baseline"], ["comparisons", "0"], ["comparisons", "3"]];
  const lost = [["opening"], ["issues"], ["baseline"], ["comparisons"], ["comparisons", "2"],
    ["baseline", "attemptsPerIntent"], ["comparisons", "0", "pairs"], ["comparisons", "3", "pairs"],
    ...groups.flatMap(group => cohorts.map(cohort => [...group, cohort]))];
  for (const path of lost) {
    const changed = wire();
    const parent = path.slice(0, -1).reduce((node, key) => node[key], changed);
    assert.ok(Object.hasOwn(parent, path.at(-1)!), path.join("."));
    parent[path.at(-1)!] = undefined;
    // The type is the contract here. The wording for a lost group is the engine's own.
    refuse(changed, { name: "TypeError" }, path.join("."));
  }
});

test("empty slices are an observed zero only under complete coverage", () => {
  const at = (row: RecordedTrade, slot: number) => ({ ...row, projection: { ...row.projection, slot } });
  // Nothing at all, one slot before the window, and the exclusive end slot.
  for (const slice of [[], [at(trades[0], 99)], [trades[4]], [at(trades[0], 99), trades[4]]]) {
    const report = researchReport(window, slice, []);
    assert.equal(report.verdict, "clean");
    assert.deepEqual(report.issues, []);
    assert.deepEqual(report.opening, emptyOpening);
    assert.deepEqual(report.devnet, devnet);
    for (const group of [report.baseline, ...report.comparisons]) {
      for (const cohort of [group.assigned, group.preAdmissionEligible, group.eligibleSubmitted, group.unknownEligibility]) {
        assert.equal(cohort.intents, 0n);
        assert.equal(cohort.availability, null);
        assert.ok(Object.values(cohort.counts).every(count => count === 0n));
      }
    }
    assert.deepEqual(report.baseline.attemptsPerIntent, []);
    // The wire keeps "no share" as null. It never becomes a zero share.
    const { opening } = JSON.parse(serializeReport(report));
    assert.deepEqual(opening, { ...emptyOpening, totalUnits: "0", patternWindows: "0" });
  }
  // Only the literal true claims coverage.
  for (const complete of [false, undefined, null, 1, "true"]) {
    const report = researchReport({ ...window, complete } as Window, [], []);
    assert.equal(report.verdict, "incomplete");
    assert.deepEqual(report.opening, unknownOpening);
  }
  // A claimed signature without its trade is an open issue, not a zero fill.
  const claim: Intent = { ...intents[0], finalizedSignature: "fixture-event-100-0" };
  const claimed = researchReport(window, [], [claim]);
  assert.equal(claimed.verdict, "incomplete");
  assert.deepEqual(claimed.issues, [
    { kind: "unmatched-intent", intent: "early", signature: "fixture-event-100-0", provenance },
  ]);
});

test("sells and zero-unit buys leave shares undefined, not zero", () => {
  const sell = trades[5];
  const zero = { ...trades[0], receipt: { ...trades[0].receipt!, spendableUnits: 0n } };
  for (const slice of [[sell], [zero], [zero, sell]]) {
    assert.deepEqual(researchReport(window, slice, []).opening, emptyOpening);
  }
  // One real unit beside them is the whole distribution.
  const unit = { ...trades[1], receipt: { ...trades[1].receipt!, spendableUnits: 1n } };
  const whole = { numerator: 1n, denominator: 1n };
  assert.deepEqual(researchReport(window, [zero, unit], []).opening,
    { ...emptyOpening, totalUnits: 1n, hhi: whole, topShare: whole });
});

test("one unverified trade withholds every figure of its window", () => {
  // Every trade inside the window has exactly one claim, so only the evidence can spoil the verdict.
  const claims = [trades[0], trades[1], trades[2], trades[3], trades[5]].map(({ projection }): Intent => ({
    id: projection.signature, finalizedSignature: projection.signature,
    eligible: true, submitted: true, outcome: "full", attempts: 1n, paired: {},
  }));
  const clean = researchReport(window, trades, claims);
  assert.equal(clean.verdict, "clean");
  assert.deepEqual(clean.opening, fullOpening);

  const [first, ...rest] = trades;
  const receipt = (change: object) => ({ ...first, receipt: { ...first.receipt!, ...change } });
  const projection = (change: object) => ({ ...first, projection: { ...first.projection, ...change } });
  const unverified: readonly (readonly [string, object])[] = [
    ["stale", { ...first, evidenceStatus: "stale" }], ["incomplete", { ...first, evidenceStatus: "incomplete" }],
    ["unavailable", { ...first, evidenceStatus: "unavailable" }], ["unknown", { ...first, evidenceStatus: "unknown" }],
    ["observed", { ...first, evidenceStatus: "observed" }], ["no status", { ...first, evidenceStatus: undefined }],
    ["no receipt", { ...first, receipt: null }], ["no authority", receipt({ authority: "" })],
    ["receipt mint", receipt({ mint: "fixture-Q" })], ["negative units", receipt({ spendableUnits: -1n })],
    ["number units", { ...first, receipt: { ...first.receipt, spendableUnits: 2 } }],
    ["confirmed", projection({ commitment: "confirmed" })], ["processed", projection({ commitment: "processed" })],
    ["side", projection({ payload: { ...first.projection.payload, side: "unknown" } })],
  ];
  const foreign: readonly (readonly [string, object])[] = [
    ["phase", { ...first, phase: "curve" }], ["not synthetic", projection({ synthetic: false })],
    ["chain", projection({ chain: "solana" })], ["project", projection({ projectId: "other" })],
    ["mint", { ...projection({ mint: "other" }), receipt: { ...first.receipt, mint: "other" } }], ["pool", projection({ pool: "other" })],
    ["program", projection({ programId: "other" })], ["no signature", projection({ signature: "" })],
    ["index", projection({ index: -1 })], ["unsafe slot", projection({ slot: 2 ** 53 })],
    ["payload", projection({ payload: { ...first.projection.payload, type: "account" } })],
  ];
  for (const [label, row] of [...unverified, ...foreign]) {
    const spoiled = row as RecordedTrade;
    const report = researchReport(window, [spoiled, ...rest], claims);
    assert.equal(report.verdict, "incomplete", label);
    assert.deepEqual(report.opening, unknownOpening, label);
    assert.deepEqual(report.devnet, devnet, label);
    const json = serializeReport(report);
    assert.deepEqual(JSON.parse(json).opening, unknownOpening, label);
    assert.equal(serializeReport(researchReport(window, [...rest, spoiled], claims)), json, label);
  }
  // On the exclusive end slot, a missing receipt affects no figure of this window.
  const outside = { ...trades[4], evidenceStatus: "incomplete" as const, receipt: null };
  assert.deepEqual(researchReport(window, trades.map((row, i) => i === 4 ? outside : row), claims), clean);
  // Beside the original it is a conflicting reading of one event, so every figure is withheld.
  assert.deepEqual(researchReport(window, [...trades, outside], claims).opening, unknownOpening);
});

test("an unknown trade order withholds only the pattern count", () => {
  for (const transactionIndex of [undefined, -1, 0.5]) {
    const unordered = { ...trades[0], projection: { ...trades[0].projection, transactionIndex } } as RecordedTrade;
    const report = researchReport(window, [unordered, ...trades.slice(1)], []);
    assert.deepEqual(report.opening, { ...fullOpening, patternWindows: null });
    assert.equal(report.verdict, "incomplete");
    assert.deepEqual(report.issues[0], {
      kind: "unmatched-position", signature: "fixture-event-100-0", slot: 100, transactionIndex: null, provenance,
    });
  }
});

test("unknown intent observations stay null and out of the eligible cohorts", () => {
  const unknown: readonly Intent[] = [
    { id: "a", eligible: null, submitted: null, outcome: "unresolved", attempts: null, paired: {} },
    { id: "b", eligible: null, submitted: false, outcome: "held", attempts: null, paired: {} },
  ];
  const report = researchReport(window, [], unknown);
  assert.deepEqual(report.baseline.attemptsPerIntent.map(row => row.attempts), [null, null]);
  assert.equal(report.baseline.assigned.counts.held, 1n);
  for (const group of [report.baseline, ...report.comparisons]) {
    assert.equal(group.assigned.intents, 2n);
    assert.equal(group.unknownEligibility.intents, 2n);
    assert.deepEqual(group.assigned.availability, { numerator: 0n, denominator: 1n });
    for (const cohort of [group.preAdmissionEligible, group.eligibleSubmitted]) {
      assert.equal(cohort.intents, 0n);
      assert.equal(cohort.availability, null);
    }
  }
  for (const comparison of report.comparisons) {
    assert.equal(comparison.assigned.counts.unresolved, 2n);
    assert.deepEqual(comparison.pairs.map(pair => [pair.baseline, pair.prerequisite, pair.candidate]),
      [["unresolved", "unknown", "unresolved"], ["held", "unknown", "unresolved"]]);
  }
  const { baseline } = JSON.parse(serializeReport(report));
  assert.deepEqual(baseline.attemptsPerIntent, [
    { provenance, intent: "a", attempts: null }, { provenance, intent: "b", attempts: null },
  ]);
});

test("forged windows and tampered intents never reach a report", () => {
  for (const change of [{ chain: "solana" }, { chain: undefined }, { startSlot: -1n }, { endSlot: 99n }, { endSlot: 100n },
    { decimals: -1n }, { decimals: 256n }, { topK: 0n }, { topK: -1n }]) {
    assert.throws(() => researchReport({ ...window, ...change } as Window, [], []),
      { name: "Error", message: "Invalid opening window" }, Object.keys(change)[0]);
  }
  for (const change of [{ startSlot: 0n }, { endSlot: 101n }, { decimals: 255n }, { topK: 1n }]) {
    assert.equal(researchReport({ ...window, ...change }, [], []).verdict, "clean");
  }

  const intent: Intent = { id: "case", eligible: true, submitted: true, outcome: "full", attempts: 1n, paired: {} };
  assert.equal(researchReport(window, [], [intent, { ...intent }]).baseline.assigned.intents, 1n);
  for (const change of [
    { id: "" }, { eligible: undefined }, { eligible: "unknown" }, { submitted: undefined }, { submitted: null },
    { submitted: false }, { outcome: "observed" }, { outcome: "held" }, { outcome: "denied" }, { attempts: undefined },
    { attempts: 1 }, { attempts: -1n }, { attempts: 0n }, { finalizedSignature: "" }, { finalizedSignature: 5 },
    { finalizedSignature: "claimed", submitted: null, outcome: "unresolved" },
    { paired: { "exclusive-relay": null } },
    { paired: { "exclusive-relay": { outcome: "full", submitted: null } } },
    { paired: { "scheduled-opening": { outcome: "observed", submitted: true } } },
    { paired: { "scheduled-opening": { outcome: "unresolved" } } },
  ]) {
    assert.throws(() => researchReport(window, [], [{ ...intent, ...change } as Intent]),
      { name: "Error", message: "Invalid intent evidence" }, Object.entries(change).join());
  }
  // A second row under one id must repeat the first exactly, in either order.
  for (const change of [{ eligible: null }, { outcome: "partial" }, { attempts: 2n }, { attempts: null },
    { finalizedSignature: "claimed" }, { paired: { "exclusive-relay": { outcome: "held", submitted: false } } }]) {
    const rival = { ...intent, ...change } as Intent;
    for (const pair of [[intent, rival], [rival, intent]]) {
      assert.throws(() => researchReport(window, [], pair), { name: "Error", message: "Conflicting intent evidence" });
    }
  }
});

test("a finished report is frozen and detached from the caller's inputs", () => {
  const given = structuredClone({ window, trades, intents });
  const report = researchReport(given.window, given.trades, given.intents);
  assert.deepEqual(given, { window, trades, intents });
  let objects = 0;
  const frozen = (node: unknown) => {
    if (node === null || typeof node !== "object") return;
    objects++;
    assert.ok(Object.isFrozen(node));
    Object.values(node).forEach(frozen);
  };
  frozen(report);
  assert.ok(objects > 60);
  assert.throws(() => Object.assign(report.opening, { totalUnits: 999n }), TypeError);
  assert.throws(() => Object.assign(report.window.provenance, { profile: "devnet" }), TypeError);
  assert.throws(() => Object.assign(report.adapterVersions, { "synthetic-opening": "2" }), TypeError);
  assert.equal(serializeReport(report), text);
  // These writes also show that the inputs themselves were left unfrozen.
  Object.assign(given.window, { chain: "solana", endSlot: 1n });
  Object.assign(given.trades[0].receipt!, { spendableUnits: 999n });
  Object.assign(given.intents[0], { outcome: "failed", attempts: 9n });
  assert.equal(serializeReport(report), text);
});

test("serialization repeats byte for byte and loses no field or unit", () => {
  // The largest u64 and one more unit: a double could not tell this total from its neighbours.
  const max = (1n << 64n) - 1n;
  const large = trades.map((row, i) => i === 0 ? { ...row, receipt: { ...row.receipt!, spendableUnits: max } } : row);
  const report = researchReport(window, large, intents);
  const json = serializeReport(report);
  for (let run = 0; run < 5; run++) {
    assert.equal(serializeReport(report), json);
    assert.equal(serializeReport(researchReport(window, large, intents)), json);
  }
  assert.equal(serializeReport(researchReport(window, [...large].reverse(), [...intents].reverse())), json);
  assert.equal(serializeReport(structuredClone(report)), json);
  assert.equal(serializeReport(JSON.parse(json)), json);
  assert.equal(JSON.parse(json).opening.totalUnits, "18446744073709551623");
  assert.notEqual(json, text);

  let integers = 0;
  const same = (value: unknown, written: unknown, path: string) => {
    if (typeof value === "bigint") {
      integers++;
      assert.equal(written, value.toString(), path);
    } else if (value !== null && typeof value === "object") {
      assert.deepEqual(Object.keys(written as object), Object.keys(value), path);
      for (const [key, child] of Object.entries(value)) same(child, (written as Record<string, unknown>)[key], path + "." + key);
    } else assert.equal(written, value, path);
  };
  same(report, JSON.parse(json), "report");
  assert.ok(integers > 200);
});

test("a report that changes after its first check is refused", () => {
  const { window: checkedWindow, opening } = wire();
  const swaps: readonly (readonly [string, unknown, object])[] = [
    ["profile", "devnet", windowError], ["profile", "mainnet", reportError], ["synthetic", false, reportError],
    ["lane", "fanout", reportError], ["devnet", { status: "observed" }, reportError],
    ["window", { ...checkedWindow, chain: "solana" }, windowError],
    ["opening", { ...opening, provenance: { ...provenance, lane: "fanout" } }, evidenceError],
    ["comparisons", undefined, { name: "TypeError" }],
  ];
  for (const [key, forged, error] of swaps) {
    const honest = wire()[key];
    for (const swap of [false, true]) {
      let writing = false;
      // JSON.stringify calls toJSON before it reads a field, so the first check sees only honest values.
      const hostile = { ...wire(), toJSON() { writing = true; return this; } };
      Object.defineProperty(hostile, key, { enumerable: true, get: () => writing && swap ? forged : honest });
      assert.equal(validateReportProvenance(hostile), undefined);
      if (swap) assert.throws(() => serializeReport(hostile), error, key);
      else assert.equal(serializeReport(hostile), text, key);
      assert.equal(writing, true, key);
    }
  }
  // The second check also catches a nested hook that drops or rewrites provenance.
  for (const rewrite of [{ provenance: undefined }, { provenance: { ...provenance, cluster: "devnet" } }]) {
    const changed = wire();
    const pair = changed.comparisons[1].pairs[2];
    pair.toJSON = () => ({ ...pair, ...rewrite });
    assert.equal(validateReportProvenance(changed), undefined);
    assert.throws(() => serializeReport(changed), evidenceError);
  }
});
