import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import fc from "fast-check";
import {
  formatHarnessResult, loadHarnessConfig, loadScenarios, parseHarnessConfig, parseScenario,
  runHarness, runScenario, type AssertionStep, type FrontierStep, type Scenario,
} from "../src/index.js";
import { createActionContext } from "../src/action-context.js";

const config = loadHarnessConfig();
const scenarios = loadScenarios();
const offline = scenarios.find(s => s.id === "missing-evidence")!;
const pending = scenarios.find(s => s.id === "provider-qualification")!;
const assertion = offline.steps[0]! as AssertionStep;
const frontier = pending.steps[0]! as FrontierStep;
const seeds = fc.integer({ min: 0, max: 1_000_000_000 });
const id = (n: number) => "synthetic-" + n;
const scenarioFor = (n: number, steps: Scenario["steps"]): Scenario => ({
  synthetic: true, id: id(n), name: "SYNTHETIC " + n, steps,
});
function directory(t: TestContext): string {
  const dir = mkdtempSync(join(realpathSync(tmpdir()), "bark-harness-hardening-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("config snapshots preserve each generated seed and undecided policy", () => {
  fc.assert(fc.property(seeds, fc.string({ maxLength: 200 }), (seed, label) => {
    const raw = structuredClone({ ...config, name: "SYNTHETIC " + label, seed });
    const parsed = parseHarnessConfig(raw);
    assert.deepEqual(parsed, raw);
    assert.notEqual(parsed.planning, raw.planning);
    assert.notEqual(parsed.undecided.provider, raw.undecided.provider);
    assert.ok(Object.isFrozen(parsed) && Object.isFrozen(parsed.undecided.provider));
    Reflect.set(raw, "seed", seed + 1);
    Reflect.set(raw.undecided.provider, "status", "changed");
    assert.equal(parsed.seed, seed);
    assert.equal(parsed.undecided.provider.status, "unknown");
  }), { seed: 52101, numRuns: 200 });
});

test("config denies seeds and undecided values outside the declared domain", () => {
  fc.assert(fc.property(
    fc.oneof(fc.integer({ min: -1_000_000, max: -1 }), fc.integer({ min: 1_000_000_001, max: Number.MAX_SAFE_INTEGER }),
      fc.integer({ min: 0, max: 100 }).map(n => n + 0.25), fc.constantFrom(NaN, Infinity, -Infinity, "13", null)),
    fc.constantFrom(...Object.keys(config.undecided)), (seed, key) => {
      assert.throws(() => parseHarnessConfig({ ...config, seed }));
      assert.throws(() => parseHarnessConfig({
        ...config, undecided: { ...config.undecided, [key]: { status: "observed", todo: "TODO(Q01)" } },
      }));
    }), { seed: 52102, numRuns: 200 });
});

test("raw config loader retains exact integer values", t => {
  const path = join(directory(t), "policy.synthetic.json");
  fc.assert(fc.property(seeds, fc.boolean(), (seed, useInlinePlanning) => {
    const expected = { ...config, seed, name: 'SYNTHETIC quoted "value": 12.32' };
    const source = JSON.stringify({ ...expected, planning: useInlinePlanning ? config.planning : "configuration-a" });
    writeFileSync(path, source);
    assert.deepEqual(loadHarnessConfig(path), expected);
    // Exact integer-valued decimal notation remains valid, as in Configuration A.
    const exact = source.replace('"seed":' + seed, '"seed":' + seed + '.0');
    writeFileSync(path, exact);
    assert.deepEqual(loadHarnessConfig(path), expected);
    // A fractional value promoted to an integer by Number rounding is not a seed.
    const fractional = source.replace('"seed":' + seed, '"seed":' + seed + '.' + '0'.repeat(70) + '1');
    writeFileSync(path, fractional);
    assert.throws(() => loadHarnessConfig(path));
  }), { seed: 52103, numRuns: 200 });
});

test("nested configuration field names are unique within their own objects", t => {
  const path = join(directory(t), "config.synthetic.json");
  const source = JSON.stringify(config);
  // Repeated names in different undecided records are required by the format.
  writeFileSync(path, source);
  assert.deepEqual(loadHarnessConfig(path), config);
  const duplicate = source.replace('"status":"unknown"', '"status":"unknown","status":"unknown"');
  writeFileSync(path, duplicate);
  assert.throws(() => loadHarnessConfig(path));
});

test("raw configuration files reject malformed text and incomplete UTF-8", t => {
  const path = join(directory(t), "config.synthetic.json");
  for (const source of ["{", "{\"synthetic\":true", "{\"synthetic\":true,}"]) {
    writeFileSync(path, source);
    assert.throws(() => loadHarnessConfig(path));
    assert.equal(readFileSync(path, "utf8"), source);
  }
  // Invalid text embedded in an otherwise valid label must not normalize into U+FFFD.
  const text = JSON.stringify({ ...config, name: "SYNTHETIC suffix" });
  const prefix = text.slice(0, text.indexOf("suffix"));
  const suffix = text.slice(text.indexOf("suffix") + 6);
  const bytes = Buffer.concat([Buffer.from(prefix), Buffer.of(0xc3), Buffer.from(suffix)]);
  writeFileSync(path, bytes);
  assert.throws(() => loadHarnessConfig(path));
  assert.deepEqual(readFileSync(path), bytes);
});

test("scenario parser owns dense nested JSON snapshots", () => {
  const data = fc.record({
    label: fc.string({ maxLength: 120 }),
    count: fc.integer(),
    observations: fc.array(fc.record({ label: fc.string(), seen: fc.boolean() }), { maxLength: 10 }),
  });
  fc.assert(fc.property(seeds, data, (seed, generated) => {
    // Round-trip the arbitrary first: fast-check may produce null-prototype records,
    // whereas this parser explicitly accepts ordinary JSON data objects only.
    const input = JSON.parse(JSON.stringify(generated)) as typeof generated;
    const raw = scenarioFor(seed, [{ ...assertion, input: { data: input }, expected: { data: input } }]);
    const expected = structuredClone(raw);
    const parsed = parseScenario(raw);
    assert.deepEqual(parsed, expected);
    Reflect.set(input, "count", input.count + 1);
    input.observations.push({ label: "SYNTHETIC edited", seen: false });
    assert.deepEqual(parsed, expected);
  }), { seed: 52104, numRuns: 200 });
});

test("scenario parser rejects invalid identity and action domains without rewriting Unicode", () => {
  fc.assert(fc.property(seeds, fc.string({ maxLength: 150 }), (seed, suffix) => {
    const raw = scenarioFor(seed, [assertion]);
    assert.throws(() => parseScenario({ ...raw, id: "sуnthetic-" + seed })); // Cyrillic lookalike.
    assert.throws(() => parseScenario({ ...raw, steps: [{ ...assertion, action: "unknown-" + suffix }] }));
    assert.throws(() => parseScenario({ ...raw, steps: [{ ...assertion, action: "missing-evidencе" }] }));
    assert.throws(() => parseScenario({ ...raw, name: "ＳＹＮＴＨＥＴＩＣ " + suffix }));
    assert.deepEqual(parseScenario({ ...raw, name: "SYNTHETIC multilingual " + suffix }).steps, raw.steps);
  }), { seed: 52105, numRuns: 200 });
});

test("scenario parser distinguishes malformed structural input from long inert display text", () => {
  const text = "SYNTHETIC " + "å".repeat(32_768);
  const raw = scenarioFor(1, [{ ...assertion, input: { note: text } }]);
  assert.equal(parseScenario({ ...raw, name: text }).name, text);
  assert.deepEqual(parseScenario(raw).steps, raw.steps);
  // Unsupported identifiers, not a newly imposed general text quota.
  assert.throws(() => parseScenario({ ...raw, steps: [{ ...assertion, action: text }] }));
  const cyclic: Record<string, unknown> = {};
  cyclic.self = cyclic;
  for (const input of [cyclic, { dates: new Date(0) }, { invalid: Infinity }, { missing: undefined }]) {
    assert.throws(() => parseScenario({ ...raw, steps: [{ ...assertion, input }] }));
  }
});

test("scenario files load by sorted filename, with no silent omission", t => {
  const dir = directory(t);
  const scenarios = [scenarioFor(9, [frontier]), scenarioFor(2, [assertion]), scenarioFor(1, [assertion])];
  for (const item of scenarios) writeFileSync(join(dir, item.id + ".synthetic.json"), JSON.stringify(item));
  assert.deepEqual(loadScenarios(dir), [scenarios[2], scenarios[1], scenarios[0]]);
  const extra = join(dir, "unexpected.synthetic.json");
  writeFileSync(extra, JSON.stringify(scenarios[0]));
  assert.throws(() => loadScenarios(dir), /filename or duplicate/);
  rmSync(extra);
  const path = join(dir, scenarios[0]!.id + ".synthetic.json");
  writeFileSync(path, "{");
  assert.throws(() => loadScenarios(dir));
  assert.equal(readFileSync(path, "utf8"), "{");
});

test("scenario files reject malformed UTF-8 and repeated object fields", t => {
  const dir = directory(t);
  const path = join(dir, "synthetic-1.synthetic.json");
  const source = JSON.stringify({ ...scenarioFor(1, [assertion]), name: "SYNTHETIC suffix" });
  const prefix = source.slice(0, source.indexOf("suffix"));
  const suffix = source.slice(source.indexOf("suffix") + 6);
  writeFileSync(path, source.replace('"synthetic":true', '"synthetic":true,"synthetic":true'));
  assert.throws(() => loadScenarios(dir));
  const bytes = Buffer.concat([Buffer.from(prefix), Buffer.of(0xc3), Buffer.from(suffix)]);
  writeFileSync(path, bytes);
  assert.throws(() => loadScenarios(dir));
  assert.deepEqual(readFileSync(path), bytes);
});

test("context clock and serial IDs satisfy an independent deterministic transition model", () => {
  fc.assert(fc.property(seeds, fc.array(fc.integer({ min: 0, max: 1_000_000_000 }), { maxLength: 30 }), (seed, increments) => {
    const a = createActionContext(seed, id(seed), config.planning);
    const b = createActionContext(seed, id(seed), config.planning);
    const initial = 1_700_000_000 + seed;
    let elapsed = 0;
    const identifiers = new Set<string>();
    for (const advance of increments) {
      const next = a.nextId("record");
      assert.equal(identifiers.has(next), false);
      identifiers.add(next);
      assert.equal(b.nextId("record"), next);
      a.advance(advance);
      b.advance(advance);
      elapsed += advance;
      assert.equal(a.now(), initial + elapsed);
      assert.equal(a.iso(), new Date((initial + elapsed) * 1000).toISOString());
      assert.equal(a.iso(), b.iso());
    }
    assert.throws(() => a.advance(-1));
    assert.throws(() => a.advance(1_000_000_001));
    assert.throws(() => a.advance(0.5));
    assert.equal(a.now(), initial + elapsed);
    const separate = createActionContext(seed, id(seed + 1), config.planning);
    assert.equal(separate.now(), initial);
    assert.equal(separate.nextId("record").includes(id(seed + 1)), true);
  }), { seed: 52106, numRuns: 200 });
});

test("offline harness reports partition fully passed scenarios from retained frontier steps", async () => {
  await fc.assert(fc.asyncProperty(seeds, fc.array(fc.boolean(), { minLength: 1, maxLength: 8 }), async (seed, hasFrontier) => {
    const supplied = hasFrontier.map((isPending, i) => scenarioFor(i, isPending ? [frontier, assertion] : [assertion]));
    const parsedConfig = parseHarnessConfig({ ...config, seed });
    const report = await runHarness(parsedConfig, supplied);
    const replay = await runHarness(parsedConfig, supplied);
    const ids = supplied.filter((_, i) => hasFrontier[i]).map(s => s.id);
    assert.deepEqual(report, replay);
    assert.equal(report.scenarioCount, supplied.length);
    assert.equal(report.checkedAssertions, supplied.length);
    assert.equal(report.passes, supplied.length - ids.length);
    assert.deepEqual(report.notCovered.map(s => s.id), ids);
    assert.deepEqual(report.results.map(r => r.status), hasFrontier.map(flag => flag ? "not-covered" : "passed"));
    assert.equal(formatHarnessResult(report), formatHarnessResult(replay));
    assert.match(formatHarnessResult(report), /not provider qualification/);
  }), { seed: 52107, numRuns: 200 });
});

test("duplicate scenario IDs and failed read-only assertions are never reported as passes", async () => {
  await fc.assert(fc.asyncProperty(seeds, async seed => {
    const local = scenarioFor(seed, [assertion]);
    await assert.rejects(runHarness(config, [local, local]), /Duplicate scenario/);
    await assert.rejects(runScenario(scenarioFor(seed, [frontier, {
      ...assertion, expected: { ...assertion.expected, state: "unavailable" },
    }]), config), /assertion.*failed/);
  }), { seed: 52108, numRuns: 200 });
});

async function denyFrontier(action: string) {
  const definitions = scenarios.flatMap(s => s.steps.filter((step): step is FrontierStep => step.kind === "frontier" && step.action === action));
  assert.ok(definitions.length > 0);
  for (const step of definitions) {
    const report = await runHarness(config, [scenarioFor(1, [step])]);
    assert.equal(report.passes, 0);
    assert.equal(report.checkedAssertions, 0);
    assert.equal(report.results[0]!.status, "not-covered");
    assert.deepEqual(report.notCovered, [{ id: id(1), steps: [step] }]);
  }
}

test("curve execution is not covered", () => denyFrontier("curve-execution"));
test("direct pool execution is not covered", () => denyFrontier("direct-pool-execution"));
test("recovery is not covered", () => denyFrontier("recovery"));
test("provider effect quarantine is not covered", () => denyFrontier("provider-effect-quarantine"));
test("abandonment transition is not covered", () => denyFrontier("abandonment-transition"));
test("expiry consent is not covered", () => denyFrontier("expiry-consent"));
test("recipient consent is not covered", () => denyFrontier("recipient-consent"));
test("claim settlement is not covered", () => denyFrontier("claim-settlement"));
test("cross-fund enforcement is not covered", () => denyFrontier("cross-fund-enforcement"));
test("real provider qualification is not covered", () => denyFrontier("real-provider-qualification"));
test("transaction building is not covered", () => denyFrontier("transaction-building"));
test("final fills are not covered", () => denyFrontier("final-fills"));
test("network execution is not covered", () => denyFrontier("network-execution"));

test("scenario files preserve finite fractional and nested display values", t => {
  const dir = directory(t);
  const path = join(dir, "synthetic-1.synthetic.json");
  fc.assert(fc.property(fc.integer({ min: -10000, max: 10000 }), fc.string({ maxLength: 100 }), (n, label) => {
    const raw = scenarioFor(1, [{
      ...assertion, input: { fraction: n + 0.25, entries: [{ text: label }, { text: 'SYNTHETIC {"value":3.14}' }] },
    }]);
    writeFileSync(path, JSON.stringify(raw));
    assert.deepEqual(loadScenarios(dir), [raw]);
  }), { seed: 52109, numRuns: 200 });
});

test("context rejects invalid identity and refuses a clock advance beyond its supported year", () => {
  for (const seed of [-1, 0.5, 1_000_000_001, Infinity]) {
    assert.throws(() => createActionContext(seed, "synthetic-id", config.planning));
  }
  for (const scenarioId of ["", "synthetic/invalid", "ѕynthetic-invalid"]) {
    assert.throws(() => createActionContext(1, scenarioId, config.planning));
  }
  const context = createActionContext(1, "synthetic-id", config.planning);
  assert.throws(() => context.nextId("invalid kind"));
  const upper = 253_402_300_799;
  while (context.now() + 1_000_000_000 < upper) context.advance(1_000_000_000);
  context.advance(upper - context.now());
  assert.equal(context.iso(), "9999-12-31T23:59:59.000Z");
  assert.throws(() => context.advance(1));
  assert.equal(context.now(), upper);
});

test("offline fixture path assertion rejects undeclared route values", async () => {
  await fc.assert(fc.asyncProperty(fc.string({ maxLength: 100 }), async label => {
    for (const action of ["project-validation", "mock-plan"]) {
      const scenario = scenarioFor(1, [{
        kind: "assert", action, input: { path: "synthetic-" + label }, expected: { valid: true },
      }]);
      await assert.rejects(runScenario(scenario, config),
        (error: unknown) => error instanceof Error && error.cause instanceof TypeError);
    }
  }), { seed: 52110, numRuns: 200 });
});
