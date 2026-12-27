// Offline synthetic tests for the F4 lifecycle comparison adapters. Expected values are
// written out here or come from the hand-entered V1 truth sheet, not from the adapters.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import fc from "fast-check";
import {
  admissionProofGroups, evaluateAdmission, lifecycleEvents, lifecycleStates, stepKinds,
} from "../docs/oracles/staged/dist/src/f4-lifecycle.js";
import { f4LifecycleVectors } from "../docs/oracles/staged/dist/src/f4-lifecycle.synthetic.js";
import { LIFECYCLE_EVENT_TYPES } from "../packages/lifecycle/dist/src/events.js";
import { LIFECYCLE_STATES } from "../packages/lifecycle/dist/src/states.js";
import { canTransition } from "../packages/lifecycle/dist/src/transition.js";
import {
  compareLifecycleAdmissionImplementation as admission, compareLifecycleImplementation as membership,
} from "./oracle-diff-f4-lifecycle.mjs";
import { buildReport } from "./oracle-diff.mjs";

const BAD_PATH = { unavailable: "path not represented by the synthetic frontier admission API" };
const BAD_STATE = { unavailable: "state not in the lifecycle vocabulary" };
const BAD_STEP = { unavailable: "step not in the V1 admission vocabulary" };

// Names that are close to a real one, inherited from Object.prototype, or not strings at all.
const hostile = real => [
  "", " ", "__proto__", "constructor", "prototype", "toString", "hasOwnProperty", "unknown", "undefined",
  real.toUpperCase(), real[0].toUpperCase() + real.slice(1), real + " ", " " + real, real + "\0", real + "\n",
  real.slice(0, -1), real + real, undefined, null, 0, 1, NaN, true, false, 7n, Symbol(real), [], [real], {},
  new String(real), { toString: () => real },
];

test("membership matches the hand-entered truth sheet and canTransition on every V1 cell", () => {
  assert.deepEqual([...LIFECYCLE_STATES].sort(), [...lifecycleStates].sort());
  assert.deepEqual([...LIFECYCLE_EVENT_TYPES].sort(), [...lifecycleEvents].sort());
  assert.equal(f4LifecycleVectors.length, 13 * 12 * 2);
  for (const { id, input, expected } of f4LifecycleVectors) {
    assert.equal(membership(input), expected, id);
    assert.equal(canTransition(input.state, input.event), expected, id);
  }
  const members = LIFECYCLE_STATES.flatMap(state => LIFECYCLE_EVENT_TYPES.filter(event => membership({ state, event })));
  assert.equal(members.length, 41);
});

test("membership denies unknown states and events exactly as canTransition does", () => {
  const cells = [
    ...hostile("draft").map(state => ({ state, event: "validation-recorded" })),
    // canTransition reads the type of a non-string event, so null and undefined are covered below.
    ...hostile("validation-recorded").filter(event => event !== null && event !== undefined)
      .map(event => ({ state: "draft", event })),
    { state: "validation-recorded", event: "draft" },
    { state: "graduated", event: "validation-recorded" },
  ];
  assert.equal(membership({ state: "draft", event: "validation-recorded" }), true);
  for (const { state, event } of cells) {
    const label = String(typeof state) + "/" + String(typeof event);
    assert.equal(canTransition(state, event), false, label);
    assert.equal(membership({ state, event }), false, label);
  }
});

test("membership keeps canTransition's event-object form and its refusal of a missing event", () => {
  assert.equal(membership({ state: "validated", event: { type: "funding-started" } }), true);
  assert.equal(membership({ state: "draft", event: { type: "funding-started" } }), false);
  for (const event of [undefined, null]) {
    assert.throws(() => canTransition("draft", event), TypeError);
    assert.throws(() => membership({ state: "draft", event }), TypeError);
  }
});

test("membership does not depend on the path", () => {
  for (const path of hostile("curve")) {
    assert.equal(membership({ state: "funding", event: "publication-observed", path }), true);
    assert.equal(membership({ state: "funding", event: "graduation-observed", path }), false);
  }
});

// The ordinary candidate cells of reconciliation.md §5a.4 that the frontier API represents.
const candidates = [
  "curve/validated/initial-funding", "direct/validated/initial-funding",
  "curve/funding/funding-continuation", "direct/funding/funding-continuation",
  "curve/funding/publish-curve", "direct/funding/create-direct-pool-and-deposit",
  "curve/curve-trading/ordinary-buy", "curve/curve-trading/ordinary-sell", "curve/curve-trading/final-fill",
];

test("admission answers a boolean on the full V1 grid and true only for the listed cells", async () => {
  const admitted = [];
  let cells = 0;
  for (const path of ["curve", "direct"]) for (const state of lifecycleStates) for (const step of stepKinds) {
    const result = await admission({ state, path, step });
    const id = [path, state, step].join("/");
    assert.equal(typeof result, "boolean", id);
    if (result) admitted.push(id);
    cells++;
  }
  assert.equal(cells, 234);
  assert.deepEqual(admitted.sort(), [...candidates].sort());
});

test("the two migration steps stay a reported disagreement (R4-ORACLE-009)", async () => {
  for (const [state, step] of [["graduation-pending", "migration-entry"], ["migrating", "migration-continuation"]]) {
    const [row] = await report([{ state, step }]);
    assert.deepEqual([row.oracle, row.implementation, row.verdict], [true, false, "disagree"], step);
  }
});

test("admission is unavailable for every path other than curve and direct", async () => {
  const paths = [...hostile("curve"), ...hostile("direct"), "dbc-damm-v2", "direct-pool", "launchlab-cpmm", "\u0441urve"];
  for (const path of paths) {
    // Cells that are admissible on the curve path, on the direct path and on neither.
    for (const [state, step] of [["curve-trading", "ordinary-buy"], ["funding", "create-direct-pool-and-deposit"],
      ["validated", "initial-funding"], ["failed", "ordinary-sell"], ["no-such-state", "no-such-step"]]) {
      assert.deepEqual(await admission({ state, path, step }), BAD_PATH);
    }
  }
  assert.deepEqual(await admission({ state: "validated", step: "initial-funding" }), BAD_PATH);
  assert.deepEqual(await admission({}), BAD_PATH);
});

test("no generated path string is ever classified as a curve or direct cell", async () => {
  await fc.assert(fc.asyncProperty(
    fc.oneof(fc.string(), fc.string({ unit: "binary" }), fc.constantFrom("curve", "direct").chain(real =>
      fc.tuple(fc.nat(real.length), fc.string({ minLength: 1, maxLength: 2 }))
        .map(([at, extra]) => real.slice(0, at) + extra + real.slice(at)))),
    async path => {
      fc.pre(path !== "curve" && path !== "direct");
      assert.deepEqual(await admission({ state: "validated", path, step: "initial-funding" }), BAD_PATH);
    }), { seed: 1717, numRuns: 500 });
});

test("admission is unavailable, not a checked denial, for an unknown state or step", async () => {
  for (const path of ["curve", "direct"]) {
    for (const state of [...hostile("validated"), "publish-curve"]) {
      assert.deepEqual(await admission({ state, path, step: "initial-funding" }), BAD_STATE);
    }
    for (const step of [...hostile("initial-funding"), "validated", "retry"]) {
      assert.deepEqual(await admission({ state: "validated", path, step }), BAD_STEP);
    }
    assert.deepEqual(await admission({ path }), BAD_STATE);
    assert.deepEqual(await admission({ path, state: "validated" }), BAD_STEP);
  }
});

const proofs = Object.fromEntries(admissionProofGroups.map(group => [group, "verified"]));
const report = overrides => buildReport(overrides.map((override, i) => ({
  id: "f4.admission.synthetic-" + i, synthetic: true,
  input: { synthetic: true, state: "validated", path: "curve", step: "initial-funding", variant: "ordinary", proofs, ...override },
})), input => evaluateAdmission(input).classification === "synthetic-candidate", admission);

test("a misspelt path, state or step is a disagreement row, never an agreement", async () => {
  const rows = await report([{}, { state: "draft" }, { path: "Curve" }, { state: "Validated" }, { step: "initial-fundng" }]);
  assert.deepEqual(rows.map(row => row.verdict), ["agree", "agree", "disagree", "disagree", "disagree"]);
  // The oracle denies all three, so a plain false from the adapter would have agreed.
  assert.deepEqual(rows.slice(2).map(row => row.oracle), [false, false, false]);
  assert.deepEqual(rows.slice(2).map(row => row.implementation), [BAD_PATH, BAD_STATE, BAD_STEP]);
});

test("the adapters reproduce all 546 lifecycle and admission rows of the committed report", async () => {
  const rows = JSON.parse(readFileSync(new URL("../docs/oracles/f4-diffs.synthetic.json", import.meta.url), "utf8"));
  const seen = { lifecycle: 0, admission: 0 };
  for (const { id, implementation } of rows) {
    const [, kind, path, state, name] = id.split(".");
    if (kind !== "lifecycle" && kind !== "admission") continue;
    const actual = kind === "lifecycle" ? membership({ state, event: name, path }) : await admission({ state, path, step: name });
    assert.deepEqual(actual, implementation, id);
    seen[kind]++;
  }
  assert.deepEqual(seen, { lifecycle: 312, admission: 234 });
});

// The profile is fixed when its module loads, so each value needs a process of its own.
const adapter = fileURLToPath(new URL("./oracle-diff-f4-lifecycle.mjs", import.meta.url));
const probe = `
  const { compareLifecycleAdmissionImplementation: admission } = await import(process.argv[1]);
  const outcomes = [];
  for (const path of ["curve", "direct", "", "__proto__", "other"]) {
    try { outcomes.push({ value: await admission({ state: "validated", path, step: "initial-funding" }) }); }
    catch (error) { outcomes.push({ refused: error.message }); }
  }
  console.log(JSON.stringify(outcomes));`;
async function underProfile(value, worker) {
  const env = { ...process.env };
  delete env.BARK_FRONTIER_PROFILE;
  delete env.NODE_TEST_CONTEXT;
  if (value !== undefined) env.BARK_FRONTIER_PROFILE = value;
  if (worker !== undefined) env.NODE_TEST_CONTEXT = worker;
  const { stdout } = await promisify(execFile)(process.execPath, ["--input-type=module", "-e", probe, adapter], { env });
  return JSON.parse(stdout);
}

test("admission refuses any profile except test before it reads the path", async () => {
  const every = refused => Array(5).fill({ refused });
  const wrong = every("F4 synthetic differential requires test profile");
  const unsupported = every("Unsupported frontier profile");
  const answered = [{ value: true }, { value: true }, { value: BAD_PATH }, { value: BAD_PATH }, { value: BAD_PATH }];
  const cases = [
    ["test", undefined, answered],
    ["devnet", undefined, wrong], ["localnet", undefined, wrong],
    // An explicit profile wins over the test-worker default.
    ["devnet", "child-v8", wrong],
    ["mainnet", undefined, unsupported], ["TEST", undefined, unsupported], ["", undefined, unsupported],
    [undefined, undefined, every("Frontier profile unset; set BARK_FRONTIER_PROFILE explicitly")],
  ];
  const outcomes = await Promise.all(cases.map(([value, worker]) => underProfile(value, worker)));
  cases.forEach(([value, worker, expected], i) => assert.deepEqual(outcomes[i], expected, value + "/" + worker));
});
