import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import {
  loadHarnessConfig, loadScenarios, parseHarnessConfig, parseScenario, runScenario,
  formatHarnessResult, runHarness, type Scenario,
} from "../src/index.js";
import { createActionContext } from "../src/action-context.js";

const scenarios = loadScenarios();
const config = loadHarnessConfig();
const checked = new Set<string>();
const pending = new Set<string>();

function scenario(id: string): Scenario {
  const result = scenarios.find(s => s.id === id);
  assert.ok(result, "Missing scenario: " + id);
  return result;
}

// Explicit test registration keeps scripts/index.mjs's static test count in sync.
// Every handler/expected assertion still comes from scenario data. The inventory
// test below fails if a new scenario or frontier is added without registration.
function implemented(id: string) {
  const s = scenario(id);
  assert.ok(!checked.has(id) && s.steps.some(step => step.kind === "assert"));
  checked.add(id);
  return async () => {
    const result = await runScenario(s, config);
    const notCovered = s.steps.filter(step => step.kind === "frontier");
    assert.equal(result.assertions.length, s.steps.length - notCovered.length);
    assert.equal(result.status, notCovered.length ? "not-covered" : "passed");
    assert.deepEqual(result.notCovered, notCovered);
  };
}

function frontier(id: string) {
  const s = scenario(id);
  const steps = s.steps.filter(step => step.kind === "frontier");
  assert.ok(!pending.has(id) && steps.length > 0);
  pending.add(id);
  // Separate TODO test, never a TODO callback around implemented assertions.
  return { todo: steps.map(step => step.action + " (" + step.reason + ")").join("; ") };
}

test("SYNTHETIC curve path launch — implemented assertions", implemented("curve-launch"));
test("SYNTHETIC direct-pool launch — implemented assertions", implemented("direct-pool-launch"));
test("SYNTHETIC interruption and recovery — implemented assertions", implemented("interruption-recovery"));
test("SYNTHETIC double-submit and scope — implemented assertions", implemented("double-submit"));
test("SYNTHETIC unknown outcome — implemented assertions", implemented("unknown-outcome"));
test("SYNTHETIC abandoned launch — implemented assertions", implemented("abandoned-launch"));
test("SYNTHETIC quote expiry — implemented assertions", implemented("quote-expiry"));
test("SYNTHETIC changed recipient — implemented assertions", implemented("recipient-change"));
test("SYNTHETIC claim replay — implemented assertions", implemented("claim-replay"));
test("SYNTHETIC community announcement — implemented assertions", implemented("community-announcement"));
test("SYNTHETIC support audit — implemented assertions", implemented("support-audit"));
test("SYNTHETIC missing evidence — implemented assertions", implemented("missing-evidence"));
test("SYNTHETIC fund class separation — implemented assertions", implemented("fund-class-separation"));

test("SYNTHETIC curve path launch — not-covered", frontier("curve-launch"));
test("SYNTHETIC direct-pool launch — not-covered", frontier("direct-pool-launch"));
test("SYNTHETIC interruption and recovery — not-covered", frontier("interruption-recovery"));
test("SYNTHETIC unknown outcome — not-covered", frontier("unknown-outcome"));
test("SYNTHETIC abandoned launch — not-covered", frontier("abandoned-launch"));
test("SYNTHETIC quote expiry — not-covered", frontier("quote-expiry"));
test("SYNTHETIC changed recipient — not-covered", frontier("recipient-change"));
test("SYNTHETIC claim replay — not-covered", frontier("claim-replay"));
test("SYNTHETIC fund class separation — not-covered", frontier("fund-class-separation"));
test("SYNTHETIC provider qualification — not-covered", frontier("provider-qualification"));

test("scenario report includes every scenario, pass count and explicit not-covered list", async t => {
  assert.deepEqual([...checked].sort(), scenarios.filter(s => s.steps.some(step => step.kind === "assert")).map(s => s.id).sort());
  assert.deepEqual([...pending].sort(), scenarios.filter(s => s.steps.some(step => step.kind === "frontier")).map(s => s.id).sort());
  const report = await runHarness(config, scenarios);
  assert.equal(report.scenarioCount, 14);
  assert.equal(report.passes, 4);
  assert.equal(report.notCovered.length, 10);
  assert.equal(report.checkedAssertions, 30);
  assert.equal(report.passes + report.notCovered.length, report.scenarioCount);
  assert.deepEqual(report.notCovered.map(s => s.id), scenarios.filter(s => s.steps.some(step => step.kind === "frontier")).map(s => s.id));
  t.diagnostic(formatHarnessResult(report));
});

test("scenario runner is deterministic across two full runs", async () => {
  const hash = (report: unknown) => createHash("sha256").update(JSON.stringify(report)).digest("hex");
  const first = await runHarness(config);
  const second = await runHarness(config);
  assert.equal(hash(first), hash(second));
  assert.deepEqual(first, second);
});

test("seeded contexts have stable clocks and ids without sharing mutable state", () => {
  const one = createActionContext(config.seed, "test", config.planning);
  const two = createActionContext(config.seed, "test", config.planning);
  const other = createActionContext(config.seed + 1, "test", config.planning);
  const initial = one.now();
  assert.equal(one.iso(), two.iso());
  const firstId = one.nextId("project");
  assert.equal(firstId, two.nextId("project"));
  assert.notEqual(firstId, other.nextId("project"));
  assert.notEqual(firstId, one.nextId("project"));
  one.advance(17);
  assert.equal(one.now(), initial + 17);
  assert.equal(two.now(), initial);
  assert.throws(() => two.advance(-1), /clock advance/);
});

test("scenario parser rejects unknown actions and unlabelled or falsely frontier data", () => {
  const original = scenario("curve-launch");
  assert.throws(() => parseScenario({ ...original, synthetic: false }), /Invalid synthetic scenario/);
  assert.throws(() => parseScenario({ ...original, steps: [] }), /Invalid synthetic scenario/);
  assert.throws(() => parseScenario({ ...original, steps: [{ kind: "assert", action: "unknown-action", expected: { ok: true } }] }), /Unregistered/);
  assert.throws(() => parseScenario({ ...original, steps: [{ kind: "assert", action: "curve-execution", expected: { ok: true } }] }), /Unregistered/);
  assert.throws(() => parseScenario({ ...original, steps: [{ kind: "frontier", action: "project-validation", expected: "pass", reason: "TODO(frontier: F1): no" }] }), /Unregistered/);
  assert.throws(() => parseScenario({ ...original, steps: [{ kind: "frontier", action: "curve-execution", expected: "pass", reason: "skip" }] }), /TODO reason/);
  assert.throws(() => parseScenario({ ...original, steps: [{ kind: "assert", action: "project-validation", expected: {} }] }), /assertion cannot be empty/);
});

test("scenario parser requires a valid frontier item and diagnostic reason", () => {
  const original = scenario("curve-launch");
  const step = { kind: "frontier", action: "curve-execution", expected: "pass" };
  // Construct test inputs rather than introducing mock TODOs into the registry.
  const prefix = "TODO" + "(frontier";
  for (const reason of [prefix + ": F1): pending", prefix + ": F17): pending"]) {
    assert.deepEqual(parseScenario({ ...original, steps: [{ ...step, reason }] }).steps, [{ ...step, reason }]);
  }
  for (const reason of [prefix + "): pending", prefix + ": F0): pending", prefix + ": F18): pending",
    prefix + ": F01): pending", prefix + ": F1)", "unrelated " + prefix + ": F1): pending"]) {
    assert.throws(() => parseScenario({ ...original, steps: [{ ...step, reason }] }), /TODO reason/);
  }
});

test("a frontier declaration never masks a failed implemented assertion", async () => {
  const original = scenario("curve-launch");
  const notCovered = original.steps.find(step => step.kind === "frontier");
  const assertion = original.steps.find(step => step.kind === "assert");
  assert.ok(notCovered && assertion && assertion.kind === "assert");
  await assert.rejects(runScenario({
    ...original,
    steps: [notCovered, { ...assertion, expected: { ...assertion.expected, valid: false } }],
  }, config), /Scenario curve-launch: assertion project-validation failed/);
  await assert.rejects(runHarness(config, []), /No harness scenarios/);
  await assert.rejects(runHarness(config, [original, original]), /Duplicate scenario/);

  // Task 004 (BLOOM #34) buy/sell recovery contract cases, pinning owner decision 6 Dec 2026 #7.
  const recoveryCases = [
    ["unknown-outcome", "order-unknown-outcome"], ["unknown-outcome", "order-expiry-without-proof"],
    ["interruption-recovery", "order-partial-fill"], ["double-submit", "order-double-submit"],
  ] as const;
  // Named and not asserted. The two closures and the settlement input check wait for
  // prot-01c-unproven-closures. The retry after both proofs, and a height-only release refused while
  // complete proof releases, need the reconciler's test profile, which this harness does not set.
  // same-intent-new-request and held-order-after-restart have no queue item yet.
  const recoveryNotCovered = [
    ["unknown-outcome", ["sender-refusal-closes-signed-order", "wallet-handoff-closes-at-expiry",
      "same-intent-new-request", "held-order-after-restart", "height-only-release-refused-complete-proof-releases"]],
    ["interruption-recovery", ["retry-after-both-proofs-with-fresh-consent", "settlement-input-validation"]],
  ] as const;
  for (const [id, names] of recoveryNotCovered) {
    const listed = (await runScenario(scenario(id), config)).notCovered.map(step => step.expected).join("\n");
    for (const name of names) assert.ok(listed.includes(name), id + " must list " + name + " as not covered");
  }
  for (const [id, action] of recoveryCases) {
    const recovery = scenario(id);
    const steps = recovery.steps.flatMap(step => step.kind === "assert" && step.action === action ? [step] : []);
    // Every case is declared once for a buy and once for a sell.
    assert.deepEqual(steps.map(step => step.input?.side), ["buy", "sell"], id + "/" + action);
    // A case fails on a route reported as offered, on a changed state or remaining quantity,
    // and on a side that is neither buy nor sell. A not-covered entry beside it masks none of these.
    const failed = new RegExp("Scenario " + id + ": assertion " + action + " failed");
    const beside = recovery.steps.filter(step => step.kind === "frontier");
    for (const step of steps) {
      const refused = step.expected.refused;
      assert.ok(Array.isArray(refused) && refused.length === 10);
      for (const changed of [
        { ...step, expected: { ...step.expected, refused: refused.slice(1), offered: [refused[0]] } },
        { ...step, expected: { ...step.expected, [action === "order-partial-fill" ? "remaining" : "state"]: "SYNTHETIC mismatch" } },
        { ...step, input: { side: "hold" } },
      ]) await assert.rejects(runScenario({ ...recovery, steps: [...beside, changed] }, config), failed);
    }
  }
});

test("preferred and alternate configuration stay planning-only and all scenarios run against both", async () => {
  const alternate = loadHarnessConfig(new URL("../../config/alternate.synthetic.json", import.meta.url));
  assert.notEqual(config.seed, alternate.seed);
  assert.notEqual(config.planning.maxSupply, alternate.planning.maxSupply);
  assert.deepEqual(config.undecided, alternate.undecided);
  const report = await runHarness(alternate);
  assert.equal(report.config.planning.maxSupply, alternate.planning.maxSupply);
  assert.equal(report.scenarioCount, 14);
  assert.equal(report.passes, 4);
  assert.equal(report.checkedAssertions, 30);
  assert.equal(report.notCovered.length, 10);
  assert.throws(() => parseHarnessConfig({
    ...config,
    undecided: { ...config.undecided, provider: { status: "observed", todo: "TODO(Q01)" } },
  }), /Undecided policy/);
  assert.throws(() => parseHarnessConfig({ ...config, synthetic: false }), /Invalid synthetic/);
});
