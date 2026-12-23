import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { ApiClientError, BarkApiClient, ReadModelError, paginateReadModel, parseBaseUnits, readModelContinuation, readModelError,
  type Inputs, type R1Activity, type R1Claims, type R1Discovery, type ReadModelEnvelope, type ReadModelErrorKind } from "../src/index.js";

const synthetic = { synthetic: true, origin: "http://synthetic.invalid" } as const;
const fixture = <T>(name: string): T => JSON.parse(readFileSync(new URL(
  "../../../../docs/fixtures/r1/" + name + ".synthetic.json", import.meta.url), "utf8")) as T;
const success = (view: unknown) => new Response(JSON.stringify(view), {
  status: 200, headers: { "content-type": "application/json", "cache-control": "no-store" },
});
function discovery(cursor?: string): R1Discovery {
  const view = fixture<R1Discovery>("r1-01.observed");
  const evidence = view.data!.projects.evidence;
  assert.equal(evidence.state, "observed");
  return { ...view, data: { ...view.data!, projects: { ...view.data!.projects, evidence: {
    ...evidence, value: { ...evidence.value, ...(cursor === undefined ? {} : { nextCursor: cursor }) },
  } } } };
}
async function collect<T>(iterable: AsyncIterable<T>): Promise<T[]> {
  const result: T[] = [];
  for await (const item of iterable) result.push(item);
  return result;
}
const operation = "GET /v1/views/r1/discovery" as const;
const input: Inputs[typeof operation] = { query: { mode: "demo", commitment: "confirmed", limit: 1 } };

test("base-unit parser accepts exact signed integers without Number coercion", () => {
  assert.equal(parseBaseUnits("90071992547409931234567890"), 90071992547409931234567890n);
  assert.equal(parseBaseUnits("-90071992547409931234567890"), -90071992547409931234567890n);
  assert.equal(parseBaseUnits("0", "unsigned"), 0n);
  assert.equal(parseBaseUnits("-0"), 0n);
  assert.equal(parseBaseUnits("1", "positive"), 1n);
  for (const value of ["-1", "-0"]) assert.throws(() => parseBaseUnits(value, "unsigned"), TypeError);
  assert.throws(() => parseBaseUnits("0", "positive"), TypeError);
  for (const invalid of ["1.5", "1e9", "0xff", "+2", " 2", "2 ", "2\n", "2\r\n", "01", "", "NaN", "Infinity",
    0, null, undefined, 10n, { units: "2" }]) {
    assert.throws(() => parseBaseUnits(invalid as string), TypeError);
  }
  if (false) {
    // @ts-expect-error a numeric base-unit amount loses precision
    parseBaseUnits(9007199254740993);
  }
});

test("read-model client errors preserve the wire code and classify compliance and availability", async () => {
  const refusal = new BarkApiClient(synthetic.origin, async () => new Response(JSON.stringify({
    error: { code: "compliance-pending", message: "synthetic service details", requestId: "synthetic-id" }, mode: "demo",
  }), { status: 403, headers: { "content-type": "application/json", "cache-control": "no-store" } }));
  await assert.rejects(refusal.request(operation, input), (error: unknown) =>
    error instanceof ApiClientError && error.kind === "compliance-pending" && error.code === "compliance-pending" &&
    error.status === 403 && error.requestId === "synthetic-id" && !error.message.includes("details"));
  const upstream = new BarkApiClient(synthetic.origin, async () => new Response(JSON.stringify({
    error: { code: "upstream_unavailable", message: "synthetic service unavailable", requestId: "synthetic-id" }, mode: "demo",
  }), { status: 500, headers: { "content-type": "application/json", "cache-control": "no-store" } }));
  await assert.rejects(upstream.request(operation, input), (error: unknown) =>
    error instanceof ApiClientError && error.kind === "unavailable" && error.code === "upstream_unavailable");
  const offline = new BarkApiClient(synthetic.origin, async () => { throw new Error("synthetic details"); });
  await assert.rejects(offline.request(operation, input), (error: unknown) =>
    error instanceof ApiClientError && error.kind === "unavailable" && error.code === "transport-failure");
});

test("read-model issue classification retains original evidence and never invents freshness or compliance", () => {
  const observed = discovery();
  assert.equal(readModelError(observed), null);
  assert.equal(observed.freshness, "not-established");
  for (const [state, kind] of [["stale", "stale"], ["partial", "partial"], ["error", "unavailable"],
    ["loading", "unavailable"], ["frontier-pending", "unavailable"], ["blocked", "unavailable"]] as const) {
    const view = { ...observed, state };
    const issue = readModelError(view);
    assert.equal(issue?.kind, kind);
    assert.equal(issue?.view, view);
    assert.equal(issue?.view.action, "blocked");
    assert.equal(issue?.view.synthetic, true);
  }
  assert.equal(readModelError({ ...observed, state: "empty" }), null);
  assert.equal(readModelError({ ...observed, state: "partial", freshness: "stale" })?.kind, "stale");
  assert.equal(readModelError({ ...observed, data: null })?.kind, "unavailable");
});

/** The issue of each declared state for a view with data and without a stale marker. */
const issueByState: Record<ReadModelEnvelope["state"], ReadModelErrorKind | null> = {
  "loading": "unavailable",
  "empty": null,
  "partial": "partial",
  "stale": "stale",
  "blocked": "unavailable",
  "error": "unavailable",
  "frontier-pending": "unavailable",
  "observed": null,
};
const envelopeStates = Object.keys(issueByState) as ReadModelEnvelope["state"][];
/** Classifies any runtime value, as an untyped direct caller could. */
function classify(value: unknown, label: string): ReadModelErrorKind | null {
  const issue = readModelError(value as ReadModelEnvelope);
  if (issue === null) return null;
  assert.ok(issue instanceof ReadModelError, label);
  assert.equal(issue.message, "Bark read model: " + issue.kind, label);
  assert.equal(issue.view, value, label);
  return issue.kind;
}

test("each valid envelope state keeps its classification with recorded data", () => {
  const observed = discovery();
  for (const state of envelopeStates) {
    assert.equal(classify({ ...observed, state, freshness: "not-established" }, state), issueByState[state], state);
    assert.equal(classify({ ...observed, state, freshness: "stale" }, state + " stale"), "stale", state);
    assert.equal(classify({ ...observed, state, data: null }, state + " null"), state === "stale" ? "stale" : "unavailable", state);
  }
});

test("every recorded view fixture keeps the classification of its state", () => {
  let healthy = 0;
  for (const release of ["r1", "r2"]) {
    const root = new URL("../../../../docs/fixtures/" + release + "/", import.meta.url);
    const names = readdirSync(root).filter(name => name.endsWith(".synthetic.json"));
    assert.ok(names.length > 0, release);
    for (const name of names) {
      const view = JSON.parse(readFileSync(new URL(name, root), "utf8")) as ReadModelEnvelope;
      const expected = view.data === null && view.state !== "stale" ? "unavailable" : issueByState[view.state];
      assert.equal(classify(view, name), expected, name);
      if (expected === null) healthy++;
    }
  }
  // The stricter checks must leave some recorded views without an issue.
  assert.ok(healthy > 0);
});

test("undefined or omitted data is missing evidence in every state", () => {
  const observed = discovery();
  const { data: _data, ...omitted } = observed;
  assert.equal(Object.hasOwn(omitted, "data"), false);
  for (const state of envelopeStates) {
    const expected = state === "stale" ? "stale" : "unavailable";
    for (const [label, view] of [["undefined", { ...observed, state, data: undefined }], ["omitted", { ...omitted, state }]] as const) {
      assert.equal(classify(view, state + " " + label), expected, state + " " + label);
      // A stale marker still says more than the missing data does.
      assert.equal(classify({ ...view, freshness: "stale" }, state + " stale " + label), "stale", state + " " + label);
    }
  }
});

test("an undeclared or omitted freshness value never yields a healthy or partial view", () => {
  const observed = discovery();
  const { freshness: _freshness, ...omitted } = observed;
  const undeclared: readonly unknown[] = ["expired", "unknown", "fresh", "", "Stale", "STALE", " stale", "stale ", "not-established ",
    "Not-Established", "not_established", "toString", "__proto__", undefined, null, true, false, 0, 1, Number.NaN, 1n, {},
    ["not-established"], ["stale"], new String("not-established"), new String("stale"), Symbol.for("not-established")];
  for (const state of envelopeStates) {
    const expected = state === "stale" ? "stale" : "unavailable";
    assert.equal(classify({ ...omitted, state }, state + " omitted"), expected, state + " omitted");
    for (const [index, freshness] of undeclared.entries()) {
      const label = state + " undeclared freshness " + index;
      assert.equal(classify({ ...observed, state, freshness }, label), expected, label);
    }
  }
});

test("an absent or shapeless view is unavailable instead of throwing", () => {
  for (const [index, value] of [null, undefined, {}, [], Object.create(null) as unknown, "", "observed", 0, false,
    { state: "observed" }, { state: "observed", freshness: "not-established" }, { state: "observed", data: {} },
    { freshness: "not-established", data: {} }].entries()) {
    assert.equal(classify(value, "value " + index), "unavailable", "value " + index);
  }
});

test("discovery pagination keeps scoped filters and provenance on every page", async () => {
  const cursor = "synthetic-opaque+/?=cursor";
  const first = discovery(cursor);
  const last = discovery();
  const calls: URL[] = [];
  const group = ["new", "graduated"] as ("new" | "graduated")[];
  const query = { ...input.query, group, chain: "solana:localnet" };
  const client = new BarkApiClient(synthetic.origin, async url => {
    calls.push(new URL(String(url)));
    return success(calls.length === 1 ? first : last);
  });
  const results = [];
  for await (const result of paginateReadModel(client, operation, { query }, { maxPages: 3 })) {
    const view: R1Discovery = result.view;
    assert.equal(view.synthetic, true);
    assert.equal(view.freshness, "not-established");
    results.push(structuredClone(result));
    if (result.continuation.kind === "next") {
      // A caller mutating its local page cannot redirect the traversal.
      (result.continuation as { cursor: string }).cursor = "other-synthetic-cursor";
    }
    group.push("new");
    query.chain = "other-synthetic-chain";
  }
  assert.deepEqual(results, [{ view: first, continuation: { kind: "next", cursor } }, { view: last, continuation: { kind: "end" } }]);
  assert.equal(calls.length, 2);
  assert.equal(calls[0]!.searchParams.get("cursor"), null);
  assert.equal(calls[1]!.searchParams.get("cursor"), cursor);
  for (const url of calls) {
    assert.equal(url.pathname, "/v1/views/r1/discovery");
    assert.deepEqual(url.searchParams.getAll("group"), ["new", "graduated"]);
    assert.equal(url.searchParams.get("chain"), "solana:localnet");
    assert.equal(url.searchParams.get("mode"), "demo");
    assert.equal(url.searchParams.get("limit"), "1");
    assert.equal(url.searchParams.get("commitment"), "confirmed");
  }
});

test("pagination does not convert absent, stale or incomplete page evidence to an observed end", () => {
  const first = discovery();
  const evidence = first.data!.projects.evidence;
  assert.equal(evidence.state, "observed");
  for (const state of ["unknown", "unavailable"] as const) {
    const absent: R1Discovery = { ...first, state: "partial", data: { ...first.data!, projects: {
      evidence: { state, source: null, observedAt: null, coverage: "unknown", value: null },
    } } };
    assert.deepEqual(readModelContinuation(absent), { kind: "unavailable" });
  }
  for (const coverage of ["unknown", "truncated", "partial"] as const) {
    const incomplete: R1Discovery = { ...first, state: "partial", data: { ...first.data!, projects: {
      evidence: { ...evidence, coverage },
    } } };
    assert.deepEqual(readModelContinuation(incomplete), { kind: "partial" });
  }
  assert.deepEqual(readModelContinuation({ ...discovery("synthetic-cursor"), freshness: "stale" }), { kind: "stale" });
  assert.deepEqual(readModelContinuation({ ...first, data: null }), { kind: "unavailable" });
  assert.deepEqual(readModelContinuation(discovery("")), { kind: "unavailable" });
  assert.deepEqual(readModelContinuation(first), { kind: "end" });
});

test("pagination is bounded, rejects cyclic cursors and cannot cross read tracks", async () => {
  let requests = 0;
  const cursor = "synthetic-cursor";
  const client = new BarkApiClient(synthetic.origin, async () => { requests++; return success(discovery(cursor)); });
  const limited = await collect(paginateReadModel(client, operation, input, { maxPages: 1 }));
  assert.deepEqual(limited[0]?.continuation, { kind: "limit", cursor });
  assert.equal(requests, 1);
  const repeated = await collect(paginateReadModel(client, operation, input, { maxPages: 3 }));
  assert.deepEqual(repeated.map(page => page.continuation), [{ kind: "next", cursor }, { kind: "repeated-cursor" }]);
  assert.equal(requests, 3);
  for (const maxPages of [0, -1, Infinity, 1.5]) {
    await assert.rejects(collect(paginateReadModel(client, operation, input, { maxPages })), TypeError);
  }
  assert.equal(requests, 3);
  await assert.rejects(collect(paginateReadModel(client, operation, {
    query: { ...input.query, commitment: "finalized" },
  }, { maxPages: 3 })), TypeError);
  assert.equal(requests, 4);
  if (false) {
    // @ts-expect-error R2 marketplace has no cursor input
    paginateReadModel(client, "GET /v1/views/r2/marketplace", { query: { mode: "demo" } }, { maxPages: 2 });
  }
});

test("activity and claims pagination use receipt evidence without upgrading frontier authority", async () => {
  const cursor = "synthetic-receipt-cursor";
  const activity = fixture<R1Activity>("r1-05.empty");
  const claims = fixture<R1Claims>("r1-07.partial");
  const activityEvidence = activity.data!.receipts.evidence;
  const claimsEvidence = claims.data!.receipts.evidence;
  assert.equal(activityEvidence.state, "observed");
  assert.equal(claimsEvidence.state, "observed");
  const activityView: R1Activity = { ...activity, state: "partial", synthetic: true, data: { ...activity.data!, receipts: {
    evidence: { ...activityEvidence, coverage: "partial", value: { ...activityEvidence.value, nextCursor: cursor } },
  } } };
  const claimsView: R1Claims = { ...claims, state: "frontier-pending", data: { ...claims.data!, receipts: {
    evidence: { ...claimsEvidence, coverage: "truncated", value: { ...claimsEvidence.value, nextCursor: cursor } },
  } } };
  const params = { projectId: "synthetic-project" };
  const query = { mode: "demo" as const, limit: 1 };
  const activityClient = new BarkApiClient(synthetic.origin, async () => success(activityView));
  const activityPages = await collect(paginateReadModel(activityClient, "GET /v1/views/r1/activity/:projectId", { params, query }, { maxPages: 1 }));
  assert.deepEqual(activityPages, [{ view: activityView, continuation: { kind: "limit", cursor } }]);
  const claimsClient = new BarkApiClient(synthetic.origin, async () => success(claimsView));
  const claimsPages = await collect(paginateReadModel(claimsClient, "GET /v1/views/r1/claims/:projectId", { params, query }, { maxPages: 1 }));
  assert.deepEqual(claimsPages, [{ view: claimsView, continuation: { kind: "limit", cursor } }]);
  assert.equal(claimsPages[0]?.view.action, "blocked");
  assert.deepEqual(claimsPages[0]?.view.data?.claimable, { status: "frontier-pending", item: "F5" });
});
