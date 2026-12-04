import assert from "node:assert/strict";
import { test } from "node:test";
import { loadHarnessConfig, parseHarnessConfig, loadScenarios, parseScenario } from "../src/index.js";

// Bounded, local, synthetic validation inputs only.
const synthetic = { synthetic: true, huge: "x".repeat(32_768), unsafe: Number.MAX_SAFE_INTEGER + 1, reserved: JSON.parse('{"__proto__":null}') as Record<string, unknown> };

test("synthetic harness config parser rejects malformed JSON and does not freeze caller input", () => {
  const config = loadHarnessConfig();
  for (const input of [null, [], synthetic.huge, synthetic.unsafe, "-1",
    { ...config, ...synthetic.reserved }, { ...config, name: synthetic.huge },
    { ...config, seed: synthetic.unsafe }, { ...config, seed: "-1" },
    { ...config, undecided: { ...config.undecided, ...synthetic.reserved } },
  ]) assert.throws(() => parseHarnessConfig(input));
  const input = structuredClone(config);
  const parsed = parseHarnessConfig(input);
  assert.equal(Object.isFrozen(input.undecided), false);
  assert.equal(Object.isFrozen(input.undecided.provider), false);
  assert.notEqual(parsed.undecided, input.undecided);
  Reflect.set(input.undecided.provider, "status", "changed");
  assert.equal(parsed.undecided.provider.status, "unknown");
});

test("synthetic scenario parser rejects malformed nested input and owns detached assertion data", () => {
  const scenario = loadScenarios().find(item => item.id === "curve-launch")!;
  const step = scenario.steps.find(item => item.kind === "assert")!;
  assert.equal(step.kind, "assert");
  if (step.kind !== "assert") return;
  for (const input of [null, [], synthetic.huge, synthetic.unsafe, "-1",
    { ...scenario, ...synthetic.reserved },
    { ...scenario, steps: [{ ...step, action: synthetic.huge }] },
    { ...scenario, steps: [{ ...step, expected: { ...step.expected, count: synthetic.unsafe } }] },
    { ...scenario, steps: [{ ...step, expected: { ...step.expected, ...synthetic.reserved } }] },
    { ...scenario, steps: [{ ...step, input: { nested: synthetic.reserved } }] },
    { ...scenario, steps: [step, , step] },
  ]) assert.throws(() => parseScenario(input));
  const input = { ...scenario, steps: [{ ...step, expected: { sample: { units: "-1" } } }] };
  const parsed = parseScenario(input);
  const first = parsed.steps[0];
  assert.equal(first.kind, "assert");
  if (first.kind !== "assert") return;
  input.steps[0].expected.sample.units = "changed";
  assert.deepEqual(first.expected, { sample: { units: "-1" } });
});
