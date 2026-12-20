import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import type { Evidence } from "@bark/evidence";
import { observed, unavailable, unknown, type HolderFact, type Observation } from "@bark/projection";
import { fromProjection, holderView, type EvidenceTools } from "../src/index.js";
import { synthetic as fixture, fact, holderEvent, holderObservation, tools } from "./fixtures/domain.synthetic.js";

const synthetic = true;
const runs = (seed: number) => ({ seed, numRuns: 300, verbose: true as const });
// Date.parse covers +/-8.64e15 ms around the epoch; anything outside that range is NaN.
const MAX_MILLIS = 8_640_000_000_000_000;

/** A permissive host injection: it records every call and validates nothing,
 * so whatever fromProjection or holderView forwards is visible to the test. */
function recorder() {
  const contexts: unknown[] = [];
  const stub = {
    evidence: (kind: string, method: string, input: { readonly state: string; readonly value?: unknown }, context?: unknown) => {
      contexts.push(context);
      return { kind, method, ...input, context };
    },
    createEvidenceBundle: () => {
      throw new Error("bundles are outside these views");
    },
  } as unknown as EvidenceTools;
  return { contexts, stub };
}

/** A selector that counts its calls and returns the value it was given. */
function counted<T>() {
  const seen = { calls: 0 };
  return { seen, select: (value: T) => {
    seen.calls++;
    return value;
  } };
}

/** Replace only observedAt on an otherwise valid projection observation. */
function timed(observedAt: unknown, status: "observed" | "unavailable" = "observed"): Observation<bigint> {
  const base = status === "observed" ? observed(holderEvent, 7n) : unavailable<bigint>(holderEvent, "synthetic outage");
  return { ...base, observedAt } as unknown as Observation<bigint>;
}

const unparseable = [
  "not-a-timestamp", "", "   ", "NaN", "Infinity", "2026-13-01T00:00:00.000Z", "+275760-09-13T00:00:00.001Z",
];
const preEpoch = ["1969-12-31T23:59:59.999Z", "-000001-01-01T00:00:00.000Z", "-271821-04-20T00:00:00.000Z"];
const nonStrings: unknown[] = [undefined, 0, fixture.asOf, Number.NaN, true, 0n, {}, [], new Date(0)];

test("fromProjection rejects unparseable and pre-epoch observation times before the selector or tools run", () => {
  for (const status of ["observed", "unavailable"] as const) {
    for (const observedAt of [...unparseable, ...preEpoch]) {
      const { contexts, stub } = recorder();
      const { seen, select } = counted<bigint>();
      assert.throws(() => fromProjection(stub, "synthetic.time", timed(observedAt, status), select),
        (error: unknown) => error instanceof RangeError && /Invalid projection observation time/.test(error.message),
        "observedAt " + JSON.stringify(observedAt) + " with status " + status);
      assert.deepEqual(contexts, [], "no context may reach the evidence tools");
      assert.equal(seen.calls, 0, "the selector never runs on a rejected observation");
    }
  }
});

test("fromProjection with the real evidence tools also fails closed before selecting an invalid observation", () => {
  for (const observedAt of [...unparseable, ...preEpoch]) {
    const { seen, select } = counted<bigint>();
    assert.throws(() => fromProjection(tools, "synthetic.time", timed(observedAt), select),
      { name: "RangeError", message: "Invalid projection observation time" });
    assert.equal(seen.calls, 0);
  }
});

test("fromProjection rejects non-string observation times as a type error", () => {
  for (const observedAt of nonStrings) {
    const { contexts, stub } = recorder();
    const { seen, select } = counted<bigint>();
    assert.throws(() => fromProjection(stub, "synthetic.time", timed(observedAt), select),
      { name: "TypeError", message: "Invalid projection observation time" });
    assert.deepEqual(contexts, []);
    assert.equal(seen.calls, 0);
  }
});

test("fromProjection converts boundary timestamps to exact Unix seconds", () => {
  const cases: [string, number][] = [
    ["1970-01-01T00:00:00.000Z", 0],
    ["2026-01-01T00:00:00.500Z", 1_767_225_600.5],
    [holderEvent.observedAt, fixture.context.observedAt],
    ["+275760-09-13T00:00:00.000Z", MAX_MILLIS / 1000],
  ];
  for (const [observedAt, seconds] of cases) {
    for (const status of ["observed", "unavailable"] as const) {
      const result = fromProjection(tools, "synthetic.time", timed(observedAt, status), units => units);
      assert.equal(result.observedAt, seconds, observedAt);
      assert.equal(result.state, status);
      assert.equal(result.source, holderEvent.source);
    }
  }
});

test("fromProjection maps each representable non-negative instant to its exact Unix seconds (seed 52001)", () => {
  fc.assert(fc.property(fc.integer({ min: 0, max: MAX_MILLIS }), millis => {
    const { contexts, stub } = recorder();
    fromProjection(stub, "synthetic.time", timed(new Date(millis).toISOString()), units => units);
    assert.equal(contexts.length, 1);
    assert.equal((contexts[0] as { observedAt: number }).observedAt, millis / 1000);
  }), runs(52001));
});

test("fromProjection rejects every representable pre-epoch instant without touching the evidence tools (seed 52002)", () => {
  fc.assert(fc.property(fc.integer({ min: -MAX_MILLIS, max: -1 }), millis => {
    const { contexts, stub } = recorder();
    assert.throws(() => fromProjection(stub, "synthetic.time", timed(new Date(millis).toISOString()), units => units),
      RangeError);
    assert.deepEqual(contexts, []);
  }), runs(52002));
});

test("fromProjection never forwards a non-finite or negative time for arbitrary strings (seed 52003)", () => {
  fc.assert(fc.property(fc.string({ maxLength: 40 }), observedAt => {
    const { contexts, stub } = recorder();
    const millis = Date.parse(observedAt);
    if (Number.isFinite(millis) && millis >= 0) {
      fromProjection(stub, "synthetic.time", timed(observedAt), units => units);
      assert.equal((contexts[0] as { observedAt: number }).observedAt, millis / 1000);
    } else {
      assert.throws(() => fromProjection(stub, "synthetic.time", timed(observedAt), units => units), RangeError);
      assert.deepEqual(contexts, []);
    }
  }), runs(52003));
});

test("fromProjection keeps a null time for unknown observations and never selects", () => {
  const { contexts, stub } = recorder();
  const { seen, select } = counted<bigint>();
  fromProjection(stub, "synthetic.time", unknown<bigint>("confirmed"), select);
  assert.equal((contexts[0] as { observedAt: unknown }).observedAt, null);
  assert.equal(seen.calls, 0);
  const real = fromProjection(tools, "synthetic.time", unknown<bigint>("confirmed"), select);
  assert.equal(real.state, "unknown");
  assert.equal(real.observedAt, null);
  assert.equal(real.value, null);
});

test("fromProjection rejects missing or malformed evidence tools before any dereference", () => {
  const malformed: unknown[] = [null, undefined, 0, "tools", true, {}, { evidence: "not a function" }, { createEvidenceBundle: tools.createEvidenceBundle }];
  for (const candidate of malformed) {
    const { seen, select } = counted<bigint>();
    assert.throws(() => fromProjection(candidate as EvidenceTools, "synthetic.tools", timed(holderEvent.observedAt), select),
      { name: "TypeError", message: "Invalid evidence tools" });
    assert.equal(seen.calls, 0);
  }
});

test("fromProjection rejects missing or non-object observations before any dereference", () => {
  for (const candidate of [null, undefined, 0, "observed", true, 1n]) {
    const { contexts, stub } = recorder();
    const { seen, select } = counted<bigint>();
    assert.throws(() => fromProjection(stub, "synthetic.observation", candidate as unknown as Observation<bigint>, select),
      { name: "TypeError", message: "Invalid projection observation" });
    assert.deepEqual(contexts, []);
    assert.equal(seen.calls, 0);
  }
});

test("fromProjection refuses an unrecognised status so it never becomes a published evidence state", () => {
  for (const status of ["safe", "verified", "", "OBSERVED", "quarantined", undefined, null, 1]) {
    const observation = { ...unknown<bigint>("confirmed"), status } as unknown as Observation<bigint>;
    const { contexts, stub } = recorder();
    assert.throws(() => fromProjection(stub, "synthetic.status", observation, units => units),
      { name: "TypeError", message: "Invalid projection observation status" });
    assert.deepEqual(contexts, []);
    assert.throws(() => fromProjection(tools, "synthetic.status", observation, units => units), TypeError);
  }
  const arrayInput = [] as unknown as Observation<bigint>;
  assert.throws(() => fromProjection(tools, "synthetic.status", arrayInput, units => units),
    { name: "TypeError", message: "Invalid projection observation status" });
});

test("fromProjection requires a selector function for every status, even one it never calls", () => {
  const observations = [timed(holderEvent.observedAt), timed(holderEvent.observedAt, "unavailable"), unknown<bigint>("confirmed")];
  for (const observation of observations) {
    for (const select of [null, undefined, "value", {}, 0]) {
      const { contexts, stub } = recorder();
      assert.throws(() => fromProjection(stub, "synthetic.select", observation, select as unknown as (value: bigint) => bigint),
        { name: "TypeError", message: "Invalid projection selector" });
      assert.deepEqual(contexts, []);
    }
  }
});

test("fromProjection keeps source, coverage, state and selected value for valid observations", () => {
  const { seen, select } = counted<bigint>();
  const result = fromProjection(tools, "synthetic.valid", timed(holderEvent.observedAt), select, { examined: 2, total: 5 });
  assert.equal(result.state, "observed");
  assert.equal(result.value, 7n);
  assert.equal(result.source, holderEvent.source);
  assert.equal(result.observedAt, Date.parse(holderEvent.observedAt) / 1000);
  assert.deepEqual(result.coverage, { examined: 2, total: 5 });
  assert.equal(result.method, "synthetic.valid");
  assert.equal(seen.calls, 1);
});

test("holderView rejects missing or malformed tools before it evaluates its default owner count", () => {
  const malformed: unknown[] = [null, undefined, 0, "tools", {}, { evidence: 1 }];
  for (const candidate of malformed) {
    assert.throws(() => holderView(candidate as EvidenceTools, fixture.projectId, holderObservation()),
      { name: "TypeError", message: "Invalid evidence tools" });
    assert.throws(() => holderView(candidate as EvidenceTools, fixture.projectId, holderObservation(), fact(3)),
      { name: "TypeError", message: "Invalid evidence tools" });
  }
});

test("holderView rejects missing, non-object or unrecognised observations without calling the tools", () => {
  const malformed: unknown[] = [null, undefined, 0, "observed", { ...unknown<HolderFact>("confirmed"), status: "safe" }];
  for (const candidate of malformed) {
    const { contexts, stub } = recorder();
    assert.throws(() => holderView(stub, fixture.projectId, candidate as Observation<HolderFact>), TypeError);
    assert.throws(() => holderView(stub, fixture.projectId, candidate as Observation<HolderFact>, fact(3)), TypeError);
    assert.deepEqual(contexts, []);
  }
});

test("holderView rejects an invalid snapshot time and invalid nested supply observations", () => {
  const snapshot = holderObservation();
  assert.throws(() => holderView(tools, fixture.projectId, { ...snapshot, observedAt: "not-a-timestamp" }),
    { name: "RangeError", message: "Invalid projection observation time" });
  for (const field of ["totalSupply", "coverageFraction"] as const) {
    const nested = { ...snapshot, value: { ...snapshot.value, [field]: { ...snapshot.value[field], observedAt: "not-a-timestamp" } } } as unknown as Observation<HolderFact>;
    assert.throws(() => holderView(tools, fixture.projectId, nested),
      { name: "RangeError", message: "Invalid projection observation time" });
    const absent = { ...snapshot, value: { ...snapshot.value, [field]: null } } as unknown as Observation<HolderFact>;
    assert.throws(() => holderView(tools, fixture.projectId, absent),
      { name: "TypeError", message: "Invalid projection observation" });
  }
});

test("holderView still defaults an omitted or undefined owner count to unknown", () => {
  for (const view of [
    holderView(tools, fixture.projectId, holderObservation()),
    holderView(tools, fixture.projectId, holderObservation(), undefined),
  ]) {
    assert.equal(view.holderCount.state, "unknown");
    assert.equal(view.holderCount.value, null);
    assert.equal(view.snapshot.state, "observed");
    assert.equal(view.snapshot.observedAt, fixture.context.observedAt);
    assert.equal(view.totalSupply.observedAt, fixture.context.observedAt);
  }
  const counted3: Evidence<number> = fact(3);
  assert.equal(holderView(tools, fixture.projectId, holderObservation(), counted3).holderCount.value, 3);
  const missingView = holderView(tools, fixture.projectId, unavailable<HolderFact>(holderEvent, "synthetic outage"));
  assert.equal(missingView.snapshot.state, "unavailable");
  assert.equal(missingView.totalSupply.state, "unavailable");
});
