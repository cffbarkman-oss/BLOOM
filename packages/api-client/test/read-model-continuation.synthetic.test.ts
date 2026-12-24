import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { readModelContinuation, readModelError, schemaProblems,
  type R1Activity, type R1Claims, type R1Discovery, type ReadModelContinuation, type ReadModelCursorView,
  type ReadModelEnvelope } from "../src/index.js";
import { schemas } from "../src/generated.js";

const cursor = "synthetic-opaque+/?=cursor";
const fixture = <T>(name: string): T => JSON.parse(readFileSync(new URL(
  "../../../../docs/fixtures/r1/" + name + ".synthetic.json", import.meta.url), "utf8")) as T;

const discovery = fixture<R1Discovery>("r1-01.observed");
const activity = fixture<R1Activity>("r1-05.empty");
const claims = fixture<R1Claims>("r1-07.partial");
/** One recorded view per cursor route, with the panel that owns its cursor. */
const routes = [
  { schema: "R1Discovery", panel: "projects", view: discovery, evidence: discovery.data!.projects.evidence },
  { schema: "R1Activity", panel: "receipts", view: activity, evidence: activity.data!.receipts.evidence },
  { schema: "R1Claims", panel: "receipts", view: claims, evidence: claims.data!.receipts.evidence },
] as const;
type Route = (typeof routes)[number];

/** The route's view with its page evidence, collection and envelope overridden. */
function page(route: Route, change: { envelope?: object; evidence?: object; value?: object } = {}): object {
  const { nextCursor: _nextCursor, ...value } = route.evidence.value as { items: unknown[]; nextCursor?: string };
  return { ...route.view, state: "observed", freshness: "not-established", data: { ...route.view.data, [route.panel]: {
    ...(route.view.data as unknown as Record<string, object>)[route.panel],
    evidence: { ...route.evidence, coverage: "observed", value: { ...value, ...change.value }, ...change.evidence },
  } }, ...change.envelope };
}
/** Accepts any runtime value, as an untyped direct caller could pass. */
const continuation = (value: unknown): ReadModelContinuation => readModelContinuation(value as ReadModelCursorView);
const unavailable: ReadModelContinuation = { kind: "unavailable" };

/** The continuation of each declared state, for a complete page without a stale freshness. */
const expectedByState: Record<ReadModelEnvelope["state"], {
  readonly withCursor: ReadModelContinuation; readonly withoutCursor: ReadModelContinuation;
}> = {
  "observed": { withCursor: { kind: "next", cursor }, withoutCursor: { kind: "end" } },
  "empty": { withCursor: { kind: "next", cursor }, withoutCursor: { kind: "end" } },
  "partial": { withCursor: { kind: "next", cursor }, withoutCursor: { kind: "end" } },
  "frontier-pending": { withCursor: { kind: "next", cursor }, withoutCursor: { kind: "end" } },
  "stale": { withCursor: { kind: "stale" }, withoutCursor: { kind: "stale" } },
  "loading": { withCursor: { kind: "unavailable" }, withoutCursor: { kind: "unavailable" } },
  "blocked": { withCursor: { kind: "unavailable" }, withoutCursor: { kind: "unavailable" } },
  "error": { withCursor: { kind: "unavailable" }, withoutCursor: { kind: "unavailable" } },
};
const states = Object.keys(expectedByState) as ReadModelEnvelope["state"][];

const undeclaredFreshness: readonly unknown[] = ["expired", "unknown", "fresh", "", "Stale", " stale", "not-established ", "NOT-ESTABLISHED",
  "not_established", "toString", "__proto__", undefined, null, true, false, 0, 1, Number.NaN, 1n, {}, ["not-established"], ["stale"],
  new String("not-established"), new String("stale"), Symbol.for("not-established")];
const undeclaredStates: readonly unknown[] = ["expired", "ready", "complete", "", "Observed", " observed", "observed ", "frontier_pending",
  "Stale", "toString", "__proto__", undefined, null, true, false, 0, 1, Number.NaN, 1n, {}, ["observed"], ["stale"],
  new String("observed"), new String("stale"), Symbol.for("observed")];

test("every declared state matches its continuation with and without a cursor", () => {
  assert.equal(states.length, 8);
  for (const route of routes) {
    assert.equal(route.evidence.state, "observed", route.schema);
    for (const state of states) {
      const label = route.schema + " " + state;
      for (const [value, expected] of [[{ nextCursor: cursor }, expectedByState[state].withCursor],
        [{}, expectedByState[state].withoutCursor]] as const) {
        const view = page(route, { envelope: { state }, value });
        // The wire contract accepts every view in this table.
        assert.deepEqual(schemaProblems(schemas[route.schema]!, view, schemas), [], label);
        assert.deepEqual(continuation(view), expected, label);
        assert.deepEqual(continuation({ ...view, freshness: "stale" }), { kind: "stale" }, label + " stale freshness");
        assert.deepEqual(continuation({ ...view, data: null }), state === "stale" ? { kind: "stale" } : unavailable, label + " null data");
      }
    }
  }
});

test("incomplete coverage ends as partial and keeps an observed cursor", () => {
  for (const route of routes) for (const coverage of ["unknown", "partial", "truncated"]) {
    const label = route.schema + " " + coverage;
    assert.deepEqual(continuation(page(route, { evidence: { coverage } })), { kind: "partial" }, label);
    assert.deepEqual(continuation(page(route, { evidence: { coverage,
      value: { ...route.evidence.value, nextCursor: cursor } } })), { kind: "next", cursor }, label);
  }
});

test("undeclared freshness is unavailable unless the state is stale", () => {
  for (const route of routes) for (const state of states) for (const value of [{}, { nextCursor: cursor }]) {
    const view = page(route, { envelope: { state }, value });
    const expected: ReadModelContinuation = state === "stale" ? { kind: "stale" } : unavailable;
    const { freshness: _freshness, ...omitted } = view as { freshness: unknown };
    assert.deepEqual(continuation(omitted), expected, route.schema + " " + state + " omitted");
    for (const [index, freshness] of undeclaredFreshness.entries())
      assert.deepEqual(continuation({ ...view, freshness }), expected, route.schema + " " + state + " freshness " + index);
  }
});

test("undeclared state is unavailable unless the freshness is stale", () => {
  for (const route of routes) for (const value of [{}, { nextCursor: cursor }]) {
    const view = page(route, { value });
    const { state: _state, ...omitted } = view as { state: unknown };
    assert.deepEqual(continuation(omitted), unavailable, route.schema + " omitted");
    for (const [index, state] of undeclaredStates.entries()) {
      assert.deepEqual(continuation({ ...view, state }), unavailable, route.schema + " state " + index);
      assert.deepEqual(continuation({ ...view, state, freshness: "stale" }), { kind: "stale" }, route.schema + " stale state " + index);
    }
  }
});

test("absent views, data, panels, evidence and collections are unavailable without throwing", () => {
  for (const [index, value] of [null, undefined, {}, [], Object.create(null) as unknown, "", "observed", 0, false, 1n, () => 0].entries())
    assert.deepEqual(continuation(value), unavailable, "view " + index);
  // None of these is an object holding the next expected level.
  const absent: readonly unknown[] = [undefined, null, {}, [], "", "observed", 0, 1, true, Symbol.for("observed")];
  for (const route of routes) {
    const view = page(route) as { data: Record<string, object> };
    // Control: the page is healthy until one level is taken away.
    assert.deepEqual(continuation(view), { kind: "end" }, route.schema);
    const { data: _data, ...withoutData } = view;
    assert.deepEqual(continuation(withoutData), unavailable, route.schema + " omitted data");
    for (const [index, value] of absent.entries()) {
      const label = route.schema + " value " + index;
      assert.deepEqual(continuation({ ...view, data: value }), unavailable, label + " data");
      assert.deepEqual(continuation({ ...view, data: { ...view.data, [route.panel]: value } }), unavailable, label + " panel");
      assert.deepEqual(continuation({ ...view, data: { ...view.data, [route.panel]: { evidence: value } } }), unavailable, label + " evidence");
      assert.deepEqual(continuation(page(route, { evidence: { value } })), unavailable, label + " collection");
      // An empty array is a recorded page without items, so only that value ends the collection.
      assert.deepEqual(continuation(page(route, { value: { items: value } })), Array.isArray(value) ? { kind: "end" } : unavailable, label + " items");
    }
    for (const state of ["unknown", "unavailable", "Observed", undefined])
      assert.deepEqual(continuation(page(route, { evidence: { state } })), unavailable, route.schema + " evidence state " + String(state));
  }
});

test("only the declared screen selects the panel that owns the cursor", () => {
  for (const route of routes) {
    const view = page(route, { value: { nextCursor: cursor } });
    for (const screen of ["R1-02", "R2-01", "r1-01", "R1-01 ", "", "toString", undefined, null, 1, ["R1-01"], new String("R1-01")])
      assert.deepEqual(continuation({ ...view, screen }), unavailable, route.schema + " screen " + String(screen));
    // A declared screen never reads the panel of another route.
    assert.deepEqual(continuation({ ...view, screen: route.panel === "projects" ? "R1-05" : "R1-01" }), unavailable, route.schema);
  }
});

test("a cursor that is not a non-blank string is unavailable, never an end", () => {
  for (const route of routes) {
    for (const [index, nextCursor] of [null, 0, {}, " ", "", "\t\r\n", "\u00a0", 1, 1n, true, false, Number.NaN, [], [cursor],
      new String(cursor), { trim: () => cursor }, Symbol.for(cursor)].entries()) {
      for (const coverage of ["observed", "partial"]) assert.deepEqual(continuation(page(route, { evidence: { coverage,
        value: { ...route.evidence.value, nextCursor } } })), unavailable, route.schema + " cursor " + index);
    }
    // A usable cursor is returned as recorded, without trimming the opaque value.
    assert.deepEqual(continuation(page(route, { value: { nextCursor: " opaque " } })), { kind: "next", cursor: " opaque " }, route.schema);
    assert.deepEqual(continuation(page(route, { value: { nextCursor: undefined } })), { kind: "end" }, route.schema);
  }
});

test("throwing accessors and revoked proxies are unavailable", () => {
  const { proxy, revoke } = Proxy.revocable({}, {});
  revoke();
  assert.deepEqual(continuation(proxy), unavailable);
  const trap = (target: object, name: string): object => Object.defineProperty({ ...target }, name, {
    enumerable: true, get() { throw new Error("synthetic accessor"); },
  });
  for (const route of routes) {
    const view = page(route) as Record<string, object>;
    for (const name of ["freshness", "state", "data", "screen"])
      assert.deepEqual(continuation(trap(view, name)), unavailable, route.schema + " " + name);
    assert.deepEqual(continuation({ ...view, data: trap(view.data!, route.panel) }), unavailable, route.schema + " panel");
    assert.deepEqual(continuation({ ...view, data: proxy }), unavailable, route.schema + " data proxy");
    for (const name of ["state", "value", "coverage"]) assert.deepEqual(continuation({ ...view, data: { ...view.data,
      [route.panel]: { evidence: trap({ ...route.evidence }, name) } } }), unavailable, route.schema + " evidence " + name);
    for (const name of ["items", "nextCursor"])
      assert.deepEqual(continuation(page(route, { evidence: { value: trap(route.evidence.value!, name) } })), unavailable, route.schema + " " + name);
  }
});

test("an unavailable read model never continues or ends outside frontier-pending", () => {
  let checked = 0;
  let healthy = 0;
  for (const route of routes) for (const state of [...states, ...undeclaredStates]) {
    for (const freshness of ["not-established", "stale", ...undeclaredFreshness]) for (const nextCursor of [undefined, cursor, " ", null]) {
      for (const coverage of ["observed", "partial"]) for (const missing of [false, true]) {
        const view = page(route, { envelope: { state, freshness, ...(missing ? { data: null } : {}) }, evidence: { coverage,
          value: { ...route.evidence.value, nextCursor } } });
        const issue = readModelError(view as ReadModelEnvelope)?.kind;
        const { kind } = continuation(view);
        const label = [route.schema, String(state), String(freshness), String(nextCursor), coverage, missing].join(" ");
        // Both helpers always agree on staleness.
        assert.equal(kind === "stale", issue === "stale", label);
        if (issue === "unavailable" && state !== "frontier-pending") {
          assert.equal(kind, "unavailable", label);
          checked++;
        } else if (kind === "next" || kind === "end") healthy++;
      }
    }
  }
  // Both branches must have run, or the property above says nothing.
  assert.ok(checked > 0 && healthy > 0);
});
