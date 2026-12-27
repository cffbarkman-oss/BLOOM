/**
 * SYNTHETIC tests of buildLifecycleActionMatrix (src/action-matrix.ts), queue item w6-05.
 * Offline and deterministic: no clock, network, keys or signing. The only file read is the
 * builder's own source, for the purity check.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import fc from "fast-check";
import { loadConfigurationA } from "@bark/curve";
import { canonicalJson } from "@bark/quote";
import {
  buildLifecycleActionMatrix, LIFECYCLE_ACTION_MATRIX_LABEL, LIFECYCLE_ACTION_MATRIX_LIMITS,
  type LifecycleActionMatrix, type LifecycleMatrixCell, type LifecycleMatrixLane, type LifecycleMatrixStep,
} from "../src/action-matrix.js";
import { parseHarnessConfig } from "../src/config.js";

const planning = loadConfigurationA();
// sha256 of the canonical replay bytes of baseScript(). A change here is a change in replay output.
const REPLAY_SHA256 = "a60c10868ade7d7c0f867828ca1e92cdbcd361e1ec9080d0c059f799f8c62112";
const undecided = () => ({
  provider: { status: "unknown", todo: "TODO(Q01)" },
  quoteAsset: { status: "unknown", todo: "TODO(Q01)" },
  quoteDecimals: { status: "unknown", todo: "TODO(Q01)" },
  antiSnipePolicy: { status: "unknown", todo: "TODO(Q04)" },
  feeSheet: { status: "unknown", todo: "TODO(Q03)" },
});
const rawConfig = (seed: number, name = "SYNTHETIC matrix"): Record<string, unknown> =>
  ({ synthetic: true, name, seed, planning: structuredClone(planning), undecided: undecided() });

const aliceSteps: LifecycleMatrixStep[] = [
  { kind: "mint-id", idKind: "order" },
  { kind: "advance", seconds: 30 },
  { kind: "action", action: "unknown-transition" },
  { kind: "mint-id", idKind: "order" },
  { kind: "action", action: "expired-quote" },
];
const bobSteps: LifecycleMatrixStep[] = [
  { kind: "action", action: "project-validation", input: { path: "directPool" } },
  { kind: "advance", seconds: 5 },
  { kind: "mint-id", idKind: "claim" },
];
const baseScript = () => ({
  matrixId: "w6-matrix",
  configs: [
    { label: "seed-13", rawConfig: rawConfig(13) },
    { label: "bad-seed", rawConfig: rawConfig(-1) },
  ],
  actors: [{ actor: "alice", steps: aliceSteps }, { actor: "bob", steps: bobSteps }],
});

const lane = (m: LifecycleActionMatrix, label: string, actor: string): LifecycleMatrixLane => {
  const column = m.columns.find(c => c.label === label);
  const found = column?.lanes.find(l => l.actor === actor);
  assert.ok(found, "lane " + label + "/" + actor + " missing");
  return found;
};
const minted = (l: LifecycleMatrixLane) => l.cells.flatMap(c => (c.minted === undefined ? [] : [c.minted]));
const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

test("replay bytes are identical for identical scripts and pinned", async () => {
  const first = await buildLifecycleActionMatrix(baseScript());
  const second = await buildLifecycleActionMatrix(baseScript());
  assert.notEqual(first, second);
  assert.equal(first.replay, second.replay);
  assert.deepEqual(first, second);
  const { replay, ...body } = first;
  assert.equal(replay, canonicalJson(body));
  assert.equal(sha256(replay), REPLAY_SHA256);
  assert.equal(first.label, LIFECYCLE_ACTION_MATRIX_LABEL);
  assert.deepEqual(first.summary, { configs: 2, accepted: 1, rejected: 1, lanes: 2, haltedLanes: 0 });
});

test("lane cells pin each synthetic state transition", async () => {
  const m = await buildLifecycleActionMatrix(baseScript());
  const alice = lane(m, "seed-13", "alice");
  assert.equal(alice.scenarioId, "w6-matrix-alice");
  assert.equal(alice.status, "completed");
  assert.equal(alice.startClock, 1_700_000_013);
  // 30 seconds by advance plus 2 seconds inside the expired-quote action.
  assert.equal(alice.endClock, 1_700_000_045);
  assert.deepEqual(alice.cells.map(c => [c.status, c.clockBefore, c.clockAfter]), [
    ["applied", 1_700_000_013, 1_700_000_013],
    ["applied", 1_700_000_013, 1_700_000_043],
    ["applied", 1_700_000_043, 1_700_000_043],
    ["applied", 1_700_000_043, 1_700_000_043],
    ["applied", 1_700_000_043, 1_700_000_045],
  ]);
  // unknown-transition mints six ids itself, so the second order id has serial 8.
  assert.deepEqual(minted(alice), ["SYNTHETIC-w6-matrix-alice-13-order-1", "SYNTHETIC-w6-matrix-alice-13-order-8"]);
  assert.equal(alice.cells[2]!.observed, '{"fundingRetryInGraph":false}');
  assert.equal(alice.cells[4]!.observed, '{"clockPastScriptedExpiry":true,"syntheticQuote":true}');
  const bob = lane(m, "seed-13", "bob");
  assert.equal(bob.cells[0]!.observed,
    '{"missingDisclosureRejected":true,"path":"directPool","supplyMatchesConfig":true,"valid":true}');
  assert.deepEqual(minted(bob), ["SYNTHETIC-w6-matrix-bob-13-claim-2"]);
  assert.equal(bob.endClock, 1_700_000_018);
});

test("each lane keeps its own clock and id serial", async () => {
  const quiet = await buildLifecycleActionMatrix({ ...baseScript(), actors: [{ actor: "alice", steps: aliceSteps }] });
  const busy = await buildLifecycleActionMatrix({
    ...baseScript(),
    actors: [
      { actor: "zed", steps: [{ kind: "advance", seconds: 999_999 }, { kind: "mint-id", idKind: "order" }] },
      { actor: "alice", steps: aliceSteps },
      { actor: "alice2", steps: aliceSteps },
    ],
  });
  assert.deepEqual(lane(busy, "seed-13", "alice"), lane(quiet, "seed-13", "alice"));
  const alice = lane(busy, "seed-13", "alice");
  const twin = lane(busy, "seed-13", "alice2");
  assert.equal(twin.endClock, alice.endClock);
  assert.notEqual(alice.idPrefix, twin.idPrefix);
  for (const l of busy.columns[0]!.lanes) {
    for (const id of minted(l)) {
      assert.ok(id.startsWith(l.idPrefix));
      for (const other of busy.columns[0]!.lanes) if (other !== l) assert.ok(!id.startsWith(other.idPrefix));
    }
  }
  assert.equal(lane(busy, "seed-13", "zed").endClock, 1_700_000_013 + 999_999);
});

test("generated actor sets never share a minted id", async () => {
  await fc.assert(fc.asyncProperty(
    fc.uniqueArray(fc.stringMatching(/^[a-z][a-z0-9]{0,5}$/), { minLength: 2, maxLength: 5 }),
    fc.constantFrom("order", "order-1", "13-order", "a-b"),
    async (actors, idKind) => {
      const m = await buildLifecycleActionMatrix({
        matrixId: "iso", configs: [{ label: "c", rawConfig: rawConfig(13) }],
        actors: actors.map(actor => ({ actor, steps: [{ kind: "mint-id", idKind }, { kind: "mint-id", idKind }] })),
      });
      const ids = m.columns[0]!.lanes.flatMap(minted);
      assert.equal(ids.length, actors.length * 2);
      assert.equal(new Set(ids).size, ids.length);
    },
  ), { seed: 60501, numRuns: 60 });
});

test("the seed alone moves every clock and id", async () => {
  const m = await buildLifecycleActionMatrix({
    ...baseScript(), configs: [{ label: "s13", rawConfig: rawConfig(13) }, { label: "s14", rawConfig: rawConfig(14) }],
  });
  const a13 = lane(m, "s13", "alice");
  const a14 = lane(m, "s14", "alice");
  assert.equal(a14.startClock - a13.startClock, 1);
  assert.equal(a14.endClock - a13.endClock, 1);
  assert.deepEqual(minted(a14), ["SYNTHETIC-w6-matrix-alice-14-order-1", "SYNTHETIC-w6-matrix-alice-14-order-8"]);
  assert.deepEqual(a14.cells.map(c => c.observed), a13.cells.map(c => c.observed));
  // Key order of the raw config does not matter: the parser rebuilds it.
  const reordered = Object.fromEntries(Object.entries(rawConfig(13)).reverse());
  const again = await buildLifecycleActionMatrix({ ...baseScript(), configs: [{ label: "s13", rawConfig: reordered }] });
  assert.deepEqual(lane(again, "s13", "alice"), a13);
});

test("malformed configs are rejected columns with no lanes", async () => {
  let getterCalled = false;
  const withGetter = rawConfig(13);
  Object.defineProperty(withGetter, "seed", { enumerable: true, get: () => { getterCalled = true; return 13; } });
  const decided = rawConfig(13);
  Reflect.set(decided.undecided as object, "feeSheet", { status: "decided", todo: "TODO(Q03)" });
  const cases: [string, unknown, string][] = [
    ["negative-seed", rawConfig(-1), "TypeError: Invalid synthetic harness label or seed"],
    ["fraction-seed", rawConfig(1.5), "TypeError: Invalid synthetic harness label or seed"],
    ["huge-seed", rawConfig(1_000_000_001), "TypeError: Invalid synthetic harness label or seed"],
    ["unlabelled", rawConfig(13, "matrix"), "TypeError: Invalid synthetic harness label or seed"],
    ["extra-key", { ...rawConfig(13), extra: 1 }, "TypeError: Invalid synthetic harness configuration"],
    ["getter", withGetter, "TypeError: Invalid synthetic harness configuration"],
    ["decided-fee", decided, "TypeError: Undecided policy: feeSheet TODO(Q03)"],
    ["bad-planning", { ...rawConfig(13), planning: { surprise: 1 } }, "ConfigurationError: unknown key: surprise"],
    ["null", null, "TypeError: Invalid synthetic harness configuration"],
    ["list", [rawConfig(13)], "TypeError: Invalid synthetic harness configuration"],
  ];
  const m = await buildLifecycleActionMatrix({
    ...baseScript(),
    configs: [{ label: "good", rawConfig: rawConfig(13) }, ...cases.map(([label, raw]) => ({ label, rawConfig: raw }))],
  });
  assert.equal(getterCalled, false);
  assert.deepEqual(m.summary, { configs: 11, accepted: 1, rejected: 10, lanes: 2, haltedLanes: 0 });
  for (const [label, , reason] of cases) {
    assert.deepEqual(m.columns.find(c => c.label === label), { label, status: "rejected", reason, lanes: [] });
  }
  const good = m.columns[0]!;
  assert.equal(good.status, "accepted");
  assert.equal(good.status === "accepted" && good.seed, 13);
});

test("the file-reading planning shorthand is refused", async () => {
  const shorthand = { ...rawConfig(13), planning: "configuration-a" };
  // The parser itself accepts the shorthand; the matrix refuses it to stay free of I/O.
  assert.equal(parseHarnessConfig(shorthand).seed, 13);
  const m = await buildLifecycleActionMatrix({ ...baseScript(), configs: [{ label: "short", rawConfig: shorthand }] });
  assert.deepEqual(m.columns, [{
    label: "short", status: "rejected", lanes: [],
    reason: "planning shorthand reads a file; supply an explicit Configuration A object",
  }]);
  assert.deepEqual(m.summary, { configs: 1, accepted: 0, rejected: 1, lanes: 0, haltedLanes: 0 });
});

test("a refused step halts only its own lane", async () => {
  const refusals: [string, LifecycleMatrixStep, string, string][] = [
    ["negative", { kind: "advance", seconds: -1 }, "-1", "Invalid synthetic clock advance"],
    ["fraction", { kind: "advance", seconds: 0.5 }, "0.5", "Invalid synthetic clock advance"],
    ["toolong", { kind: "advance", seconds: 1_000_000_001 }, "1000000001", "Invalid synthetic clock advance"],
    ["notanumber", { kind: "advance", seconds: Number.NaN }, "NaN", "Invalid synthetic clock advance"],
    ["badkind", { kind: "mint-id", idKind: "Order Id\u0000" }, "Order Id?", "Invalid synthetic id kind"],
    ["badpath", { kind: "action", action: "project-validation", input: { path: "bogus" } }, "project-validation",
      "Unknown project fixture path"],
  ];
  const m = await buildLifecycleActionMatrix({
    matrixId: "halt", configs: [{ label: "c", rawConfig: rawConfig(13) }],
    actors: [
      ...refusals.map(([actor, bad]) => ({
        actor, steps: [{ kind: "advance", seconds: 7 }, bad, { kind: "mint-id", idKind: "after" }, { kind: "advance", seconds: 1 }],
      })),
      { actor: "steady", steps: [{ kind: "advance", seconds: 7 }, { kind: "mint-id", idKind: "after" }] },
    ],
  });
  assert.equal(m.summary.haltedLanes, refusals.length);
  for (const [actor, step, target, reason] of refusals) {
    const l = lane(m, "c", actor);
    assert.equal(l.status, "halted");
    assert.equal(l.endClock, 1_700_000_020);
    assert.deepEqual(l.cells[1], {
      index: 1, kind: step.kind, target, status: "rejected",
      clockBefore: 1_700_000_020, clockAfter: 1_700_000_020, reason,
    } satisfies LifecycleMatrixCell);
    assert.deepEqual(l.cells.slice(2), [
      { index: 2, kind: "mint-id", target: "after", status: "not-run" },
      { index: 3, kind: "advance", target: "1", status: "not-run" },
    ]);
  }
  const steady = lane(m, "c", "steady");
  assert.equal(steady.status, "completed");
  assert.deepEqual(minted(steady), ["SYNTHETIC-halt-steady-13-after-1"]);
});

test("malformed scripts throw before any lane runs", async () => {
  const ok = baseScript();
  const sparse: unknown[] = [];
  sparse[1] = { kind: "advance", seconds: 1 };
  const stepWithGetter = { kind: "advance" };
  Object.defineProperty(stepWithGetter, "seconds", { enumerable: true, get: () => 1 });
  const tooMany = Array.from({ length: LIFECYCLE_ACTION_MATRIX_LIMITS.steps + 1 }, () => ({ kind: "advance", seconds: 1 }));
  const withSteps = (steps: unknown) => ({ ...ok, actors: [{ actor: "alice", steps }] });
  const bad: [string, unknown][] = [
    ["not an object", "w6-matrix"],
    ["extra script field", { ...ok, extra: true }],
    ["uppercase matrix id", { ...ok, matrixId: "W6" }],
    ["no configs", { ...ok, configs: [] }],
    ["duplicate label", { ...ok, configs: [ok.configs[0], ok.configs[0]] }],
    ["duplicate actor", { ...ok, actors: [ok.actors[0], ok.actors[0]] }],
    ["hyphenated actor", { ...ok, actors: [{ actor: "al-ice", steps: [] }] }],
    ["unknown step kind", withSteps([{ kind: "sign", seconds: 1 }])],
    ["loopback service action", withSteps([{ kind: "action", action: "api-double-submit" }])],
    ["inherited action name", withSteps([{ kind: "action", action: "toString" }])],
    ["object input value", withSteps([{ kind: "action", action: "mock-plan", input: { path: { deep: 1 } } }])],
    ["string seconds", withSteps([{ kind: "advance", seconds: "1" }])],
    ["extra step field", withSteps([{ kind: "mint-id", idKind: "a", seconds: 1 }])],
    ["getter step field", withSteps([stepWithGetter])],
    ["sparse steps", withSteps(sparse)],
    ["too many steps", withSteps(tooMany)],
  ];
  for (const [what, script] of bad) {
    await assert.rejects(buildLifecycleActionMatrix(script), (error: unknown) =>
      error instanceof TypeError && error.message.startsWith("Invalid lifecycle action matrix script: "), what);
  }
  assert.equal(tooMany.length, 65);
  await buildLifecycleActionMatrix(withSteps(tooMany.slice(1)));
});

test("the result is frozen and detached from its script", async () => {
  const script = baseScript();
  // A computed "__proto__" key is an own data field; the builder must keep it as data.
  const input = { path: "curve", ["__proto__"]: "ignored" };
  script.actors[1] = { actor: "bob", steps: [{ kind: "action", action: "project-validation", input } as LifecycleMatrixStep] };
  const m = await buildLifecycleActionMatrix(script);
  const before = m.replay;
  assert.ok(Object.isFrozen(m) && Object.isFrozen(m.columns[0]!.lanes[0]!.cells[0]));
  assert.throws(() => { (m as { replay: string }).replay = "x"; }, TypeError);
  assert.throws(() => { (m.columns[0]!.lanes[0]!.cells as LifecycleMatrixCell[]).push({} as LifecycleMatrixCell); });
  Reflect.set(script.configs[0]!.rawConfig, "seed", 99);
  script.actors.pop();
  assert.equal(m.replay, before);
  assert.equal(lane(m, "seed-13", "bob").cells[0]!.observed,
    '{"missingDisclosureRejected":true,"path":"curve","supplyMatchesConfig":true,"valid":true}');
});

test("the builder source has no file, network or environment access", () => {
  const source = readFileSync(new URL("../../src/action-matrix.ts", import.meta.url), "utf8");
  for (const forbidden of [/process\.env/, /\bfrom "node:/, /\bfetch\(/, /\brequire\(/, /\bimport\(/, /readFileSync|writeFileSync/]) {
    assert.doesNotMatch(source, forbidden);
  }
  assert.match(source, /export async function buildLifecycleActionMatrix\(/);
});
