/**
 * SYNTHETIC checks of the devnet rehearsal scenario list. No rehearsal has run yet.
 * Every recorded result here is made up, so a `passed` in this file says nothing about devnet.
 * Offline, no wallet, no network.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createContext, runInContext } from "node:vm";
import ts from "typescript";
import {
  DEVNET_REHEARSAL_LABEL, DEVNET_REHEARSAL_SCENARIOS, assessDevnetRehearsal,
} from "../src/devnet-rehearsal-scenarios.js";
import type {
  DevnetRehearsalOutcome, DevnetRehearsalReport, DevnetRehearsalResult, DevnetRehearsalScenario, DevnetRehearsalScenarioName,
} from "../src/devnet-rehearsal-scenarios.js";

const RUN = "devnet-e2e-20261229T0930Z";
const REQUIRED: readonly DevnetRehearsalScenarioName[] = ["preflight", "launch", "buy", "sell", "receipt", "outcome-unknown-recovery"];
const repoFile = (path: string): string => readFileSync(new URL("../../../../" + path, import.meta.url), "utf8");

/** A synthetic result that records every condition of the scenario's exit check as held. */
function held(scenario: DevnetRehearsalScenario, changes: Partial<DevnetRehearsalResult> = {}): DevnetRehearsalResult {
  return {
    scenario: scenario.name, runId: RUN, cluster: "devnet", mode: "send", exitCheck: scenario.exitCheck.id,
    conditions: Object.fromEntries(scenario.exitCheck.conditions.map(({ id }) => [id, "held" as const])), ...changes,
  };
}
const allHeld = (): DevnetRehearsalResult[] => DEVNET_REHEARSAL_SCENARIOS.map(scenario => held(scenario));
/** A complete run in which one scenario has other results than the held one. */
const runWith = (name: DevnetRehearsalScenarioName, ...results: DevnetRehearsalResult[]): DevnetRehearsalResult[] =>
  [...allHeld().filter(result => result.scenario !== name), ...results];
const statuses = (report: DevnetRehearsalReport): Record<string, string> =>
  Object.fromEntries(report.verdicts.map(verdict => [verdict.scenario, verdict.status]));
/** Every scenario passed except the named one. */
const onlyShort = (name: string, status: string): Record<string, string> =>
  Object.fromEntries(REQUIRED.map(required => [required, required === name ? status : "passed"]));
const reasonsOf = (report: DevnetRehearsalReport, name: string): readonly string[] =>
  report.verdicts.find(verdict => verdict.scenario === name)!.reasons;

test("the list names the six required scenarios in run order", () => {
  assert.deepEqual(DEVNET_REHEARSAL_SCENARIOS.map(scenario => scenario.name), REQUIRED);
});

test("each scenario names its own exit check with distinct, described conditions", () => {
  const ids = DEVNET_REHEARSAL_SCENARIOS.map(scenario => scenario.exitCheck.id);
  assert.equal(new Set(ids).size, REQUIRED.length);
  for (const { exitCheck, purpose } of DEVNET_REHEARSAL_SCENARIOS) {
    assert.match(exitCheck.id, /^[a-z]+(?:-[a-z]+)+$/);
    assert.match(purpose, /^[A-Z].+\.$/);
    // More than the hard-stop condition that every exit check shares.
    assert.ok(exitCheck.conditions.length > 1, exitCheck.id);
    assert.equal(new Set(exitCheck.conditions.map(({ id }) => id)).size, exitCheck.conditions.length, exitCheck.id);
    assert.equal(exitCheck.conditions.at(-1)!.id, "no-hard-stop");
    for (const { id, holds } of exitCheck.conditions) {
      assert.match(id, /^[a-z]+(?:-[a-z]+)*$/);
      assert.match(holds, /^[A-Z].+\.$/, id);
    }
  }
});

/** The literal string fields of each STEPS row, read from the script's syntax tree. The script is not run. */
function scriptSteps(): Record<string, string>[] {
  const file = ts.createSourceFile("rehearsal.mjs", repoFile("scripts/frontier/devnet-e2e-rehearsal.mjs"), ts.ScriptTarget.Latest, true);
  const declarations = file.statements.filter(ts.isVariableStatement).flatMap(statement => [...statement.declarationList.declarations]);
  const steps = declarations.find(declaration => declaration.name.getText(file) === "STEPS")?.initializer;
  assert.ok(steps && ts.isCallExpression(steps) && steps.arguments.length === 1, "STEPS = Object.freeze([...])");
  const list = steps.arguments[0]!;
  assert.ok(ts.isArrayLiteralExpression(list));
  return list.elements.map(row => {
    assert.ok(ts.isObjectLiteralExpression(row));
    return Object.fromEntries(row.properties.flatMap(property =>
      ts.isPropertyAssignment(property) && ts.isStringLiteral(property.initializer) ? [[property.name.getText(file), property.initializer.text]] : []));
  });
}

test("each scenario matches its step, evidence file and send flag in the rehearsal script", () => {
  const steps = scriptSteps();
  const positions = DEVNET_REHEARSAL_SCENARIOS.map(scenario => {
    const at = steps.findIndex(step => step.id === scenario.step);
    const { name, target, kind, file } = steps[at] ?? {};
    assert.deepEqual({ name, target, sends: kind === "send", evidence: file + "." + target + ".json" },
      { name: scenario.stepName, target: "devnet", sends: scenario.sends, evidence: scenario.evidence });
    return at;
  });
  assert.deepEqual(positions, [...positions].sort((a, b) => a - b), "the list follows the order of the script");
});

test("the preflight exit check covers each wallet rule of the spec", () => {
  const spec = repoFile("docs/bark/backend/DEVNET-E2E-REHEARSAL.md");
  const rules = Array.from(spec.matchAll(/^\| (W\d+) /gm), match => match[1]);
  assert.ok(rules.length > 0);
  const covered = DEVNET_REHEARSAL_SCENARIOS[0]!.exitCheck.conditions.flatMap(({ holds }) => /^(W\d+): /.exec(holds)?.[1] ?? []);
  assert.deepEqual(covered, rules);
  assert.ok(spec.includes("`label: \"" + DEVNET_REHEARSAL_LABEL + "\"`"));
});

test("the list is deeply frozen data without a single function", () => {
  let visited = 0;
  const visit = (value: unknown): void => {
    assert.notEqual(typeof value, "function");
    if (value === null || typeof value !== "object") return;
    visited++;
    assert.ok(Object.isFrozen(value));
    for (const key of Reflect.ownKeys(value)) visit(Reflect.get(value, key));
  };
  visit(DEVNET_REHEARSAL_SCENARIOS);
  assert.ok(visited > REQUIRED.length * 4);
});

test("the module imports nothing and works where no process, network or timer exists", () => {
  const compiled = readFileSync(new URL("../src/devnet-rehearsal-scenarios.js", import.meta.url), "utf8");
  assert.deepEqual(ts.preProcessFile(compiled, true, true).importedFiles, []);
  // A fresh context holds the language built-ins only, so a send path would have nothing to call.
  const context = createContext({});
  assert.equal(runInContext("[typeof process, typeof fetch, typeof require, typeof setTimeout, typeof WebSocket].join()", context),
    "undefined,undefined,undefined,undefined,undefined");
  runInContext(compiled.replace(/^export (?=const |function )/gm, ""), context);
  context.input = JSON.stringify(allHeld());
  assert.equal(runInContext("JSON.stringify(assessDevnetRehearsal(" + JSON.stringify(RUN) + ", JSON.parse(input)))", context),
    JSON.stringify(assessDevnetRehearsal(RUN, allHeld())));
});

test("a run with nothing recorded has no passed scenario", () => {
  const report = assessDevnetRehearsal(RUN, []);
  assert.deepEqual(report.verdicts.map(({ scenario, status, reasons }) => ({ scenario, status, reasons })),
    REQUIRED.map(scenario => ({ scenario, status: "not-recorded", reasons: ["no result is recorded"] })));
  assert.equal(report.allPassed, false);
});

test("one unrecorded scenario stays not passed while the other five pass", () => {
  for (const name of REQUIRED) {
    const report = assessDevnetRehearsal(RUN, runWith(name));
    assert.deepEqual(statuses(report), onlyShort(name, "not-recorded"));
    assert.equal(report.allPassed, false);
  }
});

test("a complete run passes every exit check and leaves the sign-off to Charlie", () => {
  // Recording order does not matter: verdicts follow the list.
  const report = assessDevnetRehearsal(RUN, allHeld().reverse());
  assert.deepEqual(report, {
    label: "devnet rehearsal: not production, not qualification evidence", runId: RUN,
    verdicts: DEVNET_REHEARSAL_SCENARIOS.map(({ name, step, exitCheck }) => ({ scenario: name, step, exitCheck: exitCheck.id, status: "passed", reasons: [] })),
    allPassed: true, signOff: { by: "Charlie", status: "pending" },
  });
});

test("every single condition decides: failed, unknown or left out is never a pass", () => {
  for (const scenario of DEVNET_REHEARSAL_SCENARIOS) {
    for (const { id } of scenario.exitCheck.conditions) {
      const { [id]: _held, ...others } = held(scenario).conditions;
      const cases: [Record<string, DevnetRehearsalOutcome>, string, string][] = [
        [{ ...others, [id]: "failed" }, "failed", "failed"],
        [{ ...others, [id]: "unknown" }, "unknown", "unknown"],
        [others, "unknown", "not recorded"],
      ];
      for (const [conditions, status, reason] of cases) {
        const report = assessDevnetRehearsal(RUN, runWith(scenario.name, held(scenario, { conditions })));
        assert.deepEqual(statuses(report), onlyShort(scenario.name, status));
        assert.deepEqual(reasonsOf(report, scenario.name), [id + ": " + reason]);
        assert.equal(report.allPassed, false);
      }
    }
  }
});

test("a fully held result counts only for this devnet send run and its own exit check", () => {
  for (const [index, scenario] of DEVNET_REHEARSAL_SCENARIOS.entries()) {
    const nextCheck = DEVNET_REHEARSAL_SCENARIOS[(index + 1) % REQUIRED.length]!.exitCheck.id;
    const cases: [Partial<DevnetRehearsalResult>, string][] = [
      [{ runId: "devnet-e2e-20261229T0931Z" }, "recorded in another run"],
      [{ cluster: "localnet" }, "the cluster is not verified as devnet"],
      [{ cluster: "unknown" }, "the cluster is not verified as devnet"],
      [{ mode: "dry-run" }, "recorded by a dry run"],
      [{ exitCheck: nextCheck }, "another exit check was applied"],
      [{ exitCheck: "" }, "another exit check was applied"],
      [{ conditions: { ...held(scenario).conditions, "looks-fine": "held" } }, "a recorded condition is not part of the exit check"],
    ];
    for (const [changes, reason] of cases) {
      const report = assessDevnetRehearsal(RUN, runWith(scenario.name, held(scenario, changes)));
      assert.deepEqual(statuses(report), onlyShort(scenario.name, "unknown"), reason);
      assert.deepEqual(reasonsOf(report, scenario.name), [reason]);
    }
  }
});

test("a second result for a scenario never overrules the first", () => {
  const buy = DEVNET_REHEARSAL_SCENARIOS[2]!;
  const failedBuy = held(buy, { conditions: { ...held(buy).conditions, "minimum-received": "failed" } });
  assert.deepEqual(statuses(assessDevnetRehearsal(RUN, runWith("buy", held(buy), held(buy)))), onlyShort("buy", "unknown"));
  for (const pair of [[failedBuy, held(buy)], [held(buy), failedBuy]]) {
    const report = assessDevnetRehearsal(RUN, runWith("buy", ...pair));
    assert.deepEqual(statuses(report), onlyShort("buy", "failed"));
    assert.deepEqual(reasonsOf(report, "buy"), ["more than one result is recorded", "minimum-received: failed"]);
  }
});

test("a failed condition outranks missing evidence, and each reason is kept", () => {
  const sell = DEVNET_REHEARSAL_SCENARIOS[3]!;
  const report = assessDevnetRehearsal(RUN, [held(sell, { cluster: "unknown", mode: "dry-run", conditions: {
    "within-bought-amount": "held", "one-use-consent": "unknown", finalized: "held", "exact-token-debit": "failed", "zero-bark-fee": "held",
  } })]);
  assert.equal(statuses(report).sell, "failed");
  assert.deepEqual(reasonsOf(report, "sell"), [
    "the cluster is not verified as devnet", "recorded by a dry run", "one-use-consent: unknown",
    "minimum-received: not recorded", "exact-token-debit: failed", "no-hard-stop: not recorded",
  ]);
});

test("malformed results are refused, and no error repeats their values", () => {
  const good = held(DEVNET_REHEARSAL_SCENARIOS[1]!);
  const { mode: _mode, ...withoutMode } = good;
  const marker = "PRIVATE-MARKER";
  const bad: unknown[] = [
    null, undefined, marker, 1, [], [good], new Date(0), withoutMode,
    { ...good, signOff: marker }, { ...good, status: "passed" }, { ...good, [Symbol("extra")]: 1 },
    { ...good, scenario: marker }, { ...good, scenario: "migrate" }, { ...good, scenario: ["launch"] },
    { ...good, cluster: "mainnet-beta" }, { ...good, mode: "sent" }, { ...good, runId: 1 }, { ...good, exitCheck: null },
    { ...good, conditions: null }, { ...good, conditions: [] }, { ...good, conditions: { finalized: true } },
    { ...good, conditions: { ...good.conditions, finalized: marker } }, { ...good, conditions: { ...good.conditions, finalized: "Held" } },
    Object.create(good), { ...good, conditions: Object.create(good.conditions) },
    JSON.parse("{\"__proto__\":" + JSON.stringify(good) + "}"),
  ];
  for (const [index, value] of bad.entries()) {
    assert.throws(() => assessDevnetRehearsal(RUN, [...allHeld(), value as DevnetRehearsalResult]), (error: unknown) => {
      assert.ok(error instanceof TypeError, "case " + index);
      assert.match(error.message, /^Invalid devnet rehearsal result: /);
      assert.ok(!error.message.includes(marker), "case " + index);
      return true;
    }, "case " + index);
  }
  const sparse = allHeld();
  delete sparse[2];
  assert.throws(() => assessDevnetRehearsal(RUN, sparse), /^TypeError: Invalid devnet rehearsal result: /);
  for (const list of [undefined, null, {}, "results", { length: 0 }])
    assert.throws(() => assessDevnetRehearsal(RUN, list as unknown as DevnetRehearsalResult[]), /expected an array/);
});

test("the run id must be one the rehearsal script accepts", () => {
  assert.ok(repoFile("scripts/frontier/devnet-e2e-rehearsal.mjs").includes("const RUN_ID = /^devnet-e2e-\\d{8}T\\d{4}Z$/;"));
  for (const id of ["", "devnet-e2e-", "mainnet-e2e-20261229T0930Z", "devnet-e2e-20261229T093000Z", RUN + "\n", " " + RUN, undefined, [RUN]])
    assert.throws(() => assessDevnetRehearsal(id as string, allHeld()), /^TypeError: Invalid devnet rehearsal run id$/);
});

test("an accessor is refused without being run, and an inherited outcome never counts", () => {
  const launch = DEVNET_REHEARSAL_SCENARIOS[1]!;
  let reads = 0;
  const lazy = Object.defineProperty({ ...held(launch) }, "mode", { enumerable: true, get() { reads++; return "send"; } });
  assert.throws(() => assessDevnetRehearsal(RUN, [lazy]), /expected data fields only/);
  assert.equal(reads, 0);
  const { finalized: _finalized, ...conditions } = held(launch).conditions;
  const pollution = { configurable: true, value: "held" };
  Object.defineProperty(Object.prototype, "finalized", pollution);
  let report: DevnetRehearsalReport;
  try { report = assessDevnetRehearsal(RUN, runWith("launch", held(launch, { conditions }))); }
  finally { Reflect.deleteProperty(Object.prototype, "finalized"); }
  assert.deepEqual(statuses(report), onlyShort("launch", "unknown"));
  assert.deepEqual(reasonsOf(report, "launch"), ["finalized: not recorded"]);
});

test("the report is frozen and does not follow later changes to its input", () => {
  const results = allHeld().slice(0, 1);
  const report = assessDevnetRehearsal(RUN, results);
  const before = structuredClone(report);
  Reflect.set(results[0]!.conditions, "cluster", "failed");
  results.length = 0;
  assert.deepEqual(report, before);
  for (const part of [report, report.verdicts, report.signOff, ...report.verdicts, ...report.verdicts.map(verdict => verdict.reasons)])
    assert.ok(Object.isFrozen(part));
  assert.equal(Reflect.set(report.signOff, "status", "approved"), false);
});
