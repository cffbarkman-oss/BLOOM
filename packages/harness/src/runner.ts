import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { readSyntheticJson } from "./synthetic-json.js";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createActionContext, type ScenarioAction } from "./action-context.js";
import { loadHarnessConfig, type HarnessConfig } from "./config.js";
import { lifecycleActions } from "./lifecycle-actions.js";
import { serviceActions } from "./service-actions.js";

export const HARNESS_RESULT_LABEL = "synthetic harness result, not provider qualification" as const;

const actions: Readonly<Record<string, ScenarioAction>> = Object.freeze({ ...lifecycleActions, ...serviceActions });
// Explicit frontier registry. An unrecognized action is an error, not a silently skipped test.
const frontiers = new Set([
  "curve-execution", "direct-pool-execution", "recovery", "provider-effect-quarantine",
  "abandonment-transition", "expiry-consent", "recipient-consent", "claim-settlement",
  "cross-fund-enforcement", "real-provider-qualification", "transaction-building", "final-fills", "network-execution",
]);

export interface AssertionStep {
  readonly kind: "assert";
  readonly action: string;
  readonly input?: Readonly<Record<string, unknown>>;
  readonly expected: Readonly<Record<string, unknown>>;
}
export interface FrontierStep {
  readonly kind: "frontier";
  readonly action: string;
  readonly expected: string;
  readonly reason: string;
}
export interface Scenario {
  readonly synthetic: true;
  readonly id: string;
  readonly name: string;
  readonly steps: readonly (AssertionStep | FrontierStep)[];
}

function record(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Object.getPrototypeOf(value) !== Object.prototype) {
    throw new TypeError("Expected a scenario data object");
  }
  for (const key of Reflect.ownKeys(value)) {
    const property = Object.getOwnPropertyDescriptor(value, key);
    if (typeof key !== "string" || key === "__proto__" || !property?.enumerable || !("value" in property)) {
      throw new TypeError("Expected scenario data fields");
    }
  }
  return value as Record<string, unknown>;
}
function denseArray(value: readonly unknown[]): readonly unknown[] {
  if (Object.getPrototypeOf(value) !== Array.prototype || Reflect.ownKeys(value).length !== value.length + 1) {
    throw new TypeError("Expected dense scenario array");
  }
  for (let i = 0; i < value.length; i++) {
    const property = Object.getOwnPropertyDescriptor(value, String(i));
    if (!property?.enumerable || !("value" in property)) throw new TypeError("Expected scenario array data");
  }
  return value;
}
function copyData(value: unknown, active = new Set<object>()): unknown {
  if (value === null || typeof value === "boolean" || typeof value === "string") return value;
  if (typeof value === "number" && Number.isFinite(value) &&
      (!Number.isInteger(value) || Number.isSafeInteger(value))) return value;
  if (typeof value !== "object" || active.has(value)) throw new TypeError("Expected finite scenario JSON data");
  active.add(value);
  try {
    if (Array.isArray(value)) return denseArray(value).map(item => copyData(item, active));
    return Object.fromEntries(Object.entries(record(value)).map(([key, entry]) => [key, copyData(entry, active)]));
  } finally {
    active.delete(value);
  }
}
function fields(value: Record<string, unknown>, required: string[], optional: string[] = []): void {
  if (!required.every(k => Object.hasOwn(value, k)) ||
    Object.keys(value).some(k => !required.includes(k) && !optional.includes(k))) throw new TypeError("Unexpected scenario fields");
}
function nonEmpty(value: unknown): value is string {
  return typeof value === "string" && value.trim().length !== 0;
}

/** Only explicitly registered actions may run or be marked frontier. */
export function parseScenario(value: unknown): Scenario {
  const v = record(value);
  fields(v, ["synthetic", "id", "name", "steps"]);
  if (v.synthetic !== true || !nonEmpty(v.id) || !/^[a-z0-9-]+$/.test(v.id) ||
    !nonEmpty(v.name) || !v.name.startsWith("SYNTHETIC ") || !Array.isArray(v.steps) || v.steps.length === 0) {
    throw new TypeError("Invalid synthetic scenario");
  }
  const steps = denseArray(v.steps).map((raw: unknown): AssertionStep | FrontierStep => {
    const step = record(raw);
    if (!nonEmpty(step.action)) throw new TypeError("Invalid scenario action");
    if (step.kind === "assert" && Object.hasOwn(actions, step.action)) {
      fields(step, ["kind", "action", "expected"], ["input"]);
      const expected = record(copyData(step.expected));
      if (Object.keys(expected).length === 0) throw new TypeError("Scenario assertion cannot be empty");
      return { kind: "assert", action: step.action, expected, ...(Object.hasOwn(step, "input") ? { input: record(copyData(step.input)) } : {}) };
    }
    if (step.kind === "frontier" && frontiers.has(step.action)) {
      fields(step, ["kind", "action", "expected", "reason"]);
      if (!nonEmpty(step.expected) || !nonEmpty(step.reason) || !/^TODO\(frontier: F(?:[1-9]|1[0-7])\): /.test(step.reason)) {
        throw new TypeError("Frontier requires expected behaviour and TODO reason");
      }
      return { kind: "frontier", action: step.action, expected: step.expected, reason: step.reason };
    }
    throw new TypeError("Unregistered scenario action/kind: " + step.action);
  });
  return { synthetic: true, id: v.id, name: v.name, steps };
}

export function loadScenarios(dir: string | URL = new URL("../../scenarios/", import.meta.url)): readonly Scenario[] {
  const directory = typeof dir === "string" ? dir : fileURLToPath(dir);
  const filenames = readdirSync(directory).filter(name => name.endsWith(".json")).sort();
  if (filenames.length === 0) throw new Error("No harness scenarios");
  const ids = new Set<string>();
  return filenames.map(name => {
    const scenario = parseScenario(readSyntheticJson(join(directory, name)));
    if (name !== scenario.id + ".synthetic.json" || ids.has(scenario.id)) throw new Error("Invalid scenario filename or duplicate: " + name);
    ids.add(scenario.id);
    return scenario;
  });
}

export interface ScenarioResult {
  readonly synthetic: true;
  readonly id: string;
  readonly status: "passed" | "not-covered";
  readonly assertions: readonly { readonly action: string; readonly observed: unknown }[];
  readonly notCovered: readonly FrontierStep[];
}

/** Execute all implemented assertions, including those in partially covered scenarios.
 * Assertion errors propagate; a TODO is never a catch-all for failure. */
export async function runScenario(scenario: Scenario, config: HarnessConfig): Promise<ScenarioResult> {
  const checked = parseScenario(scenario);
  const ctx = createActionContext(config.seed, checked.id, config.planning);
  const assertions: { action: string; observed: unknown }[] = [];
  const notCovered: FrontierStep[] = [];
  for (const step of checked.steps) {
    if (step.kind === "frontier") {
      notCovered.push(step);
    } else {
      try {
        const observed = await actions[step.action]!(ctx, step.input ?? {});
        assert.deepEqual(observed, step.expected);
        assertions.push({ action: step.action, observed });
      } catch (cause) {
        throw new Error("Scenario " + checked.id + ": assertion " + step.action + " failed", { cause });
      }
    }
  }
  return { synthetic: true, id: checked.id, status: notCovered.length === 0 ? "passed" : "not-covered", assertions, notCovered };
}

export interface HarnessReport {
  readonly synthetic: true;
  readonly label: typeof HARNESS_RESULT_LABEL;
  readonly config: HarnessConfig;
  readonly scenarioCount: number;
  readonly passes: number;
  readonly checkedAssertions: number;
  readonly results: readonly ScenarioResult[];
  readonly notCovered: readonly { readonly id: string; readonly steps: readonly FrontierStep[] }[];
}

export async function runHarness(config = loadHarnessConfig(), scenarios = loadScenarios()): Promise<HarnessReport> {
  const results: ScenarioResult[] = [];
  if (scenarios.length === 0) throw new Error("No harness scenarios");
  const ids = new Set<string>();
  for (const scenario of scenarios) {
    if (ids.has(scenario.id)) throw new Error("Duplicate scenario: " + scenario.id);
    ids.add(scenario.id);
    results.push(await runScenario(scenario, config));
  }
  return {
    synthetic: true, label: HARNESS_RESULT_LABEL, config,
    scenarioCount: results.length, passes: results.filter(r => r.status === "passed").length,
    checkedAssertions: results.reduce((sum, r) => sum + r.assertions.length, 0),
    results, notCovered: results.filter(r => r.status === "not-covered").map(r => ({ id: r.id, steps: r.notCovered })),
  };
}

export function formatHarnessResult(report: HarnessReport): string {
  return [
    report.label,
    report.config.name + " (seed " + report.config.seed + ", planning maxSupply " + report.config.planning.maxSupply + ")",
    "Scenarios: " + report.scenarioCount + "; passes: " + report.passes +
      "; checked assertions: " + report.checkedAssertions + "; not-covered: " + report.notCovered.length,
    "not-covered:",
    ...report.notCovered.flatMap(s => [s.id + ":", ...s.steps.map(step => "  " + step.action + " — " + step.reason)]),
  ].join("\n");
}
