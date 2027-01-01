/** Partial creator rankings: bounded, labelled and off unless asked for. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import fc from "fast-check";
import { creatorRankings, type CreatorRankingPartialResult, type CreatorRankingSnapshot } from "../src/index.js";

const LIMIT = 5_000;
const source = (id: string, observedAtMs: number) => ({
  synthetic: true, observed: true, source: "synthetic-public-observations", id, observedAtMs,
} as const);
const holders = (id: string, count: number, at: number, coverage = "complete") => ({
  synthetic: true, observed: true, status: "observed", coverage,
  method: "distinct-nonzero-token-owners", count, evidence: source(id, at),
});
const moderation = (id: string, value = "no-active-restriction") => ({
  synthetic: true, observed: true, status: "observed", value, evidence: source("moderation-" + id, 20),
});
const project = (id: string, creator: string, from: number, to: number, launchedAtMs = 5) => ({
  synthetic: true, observed: true, visibility: "public", projectId: "synthetic-project-" + id,
  creatorPublicId: "creator:public:" + creator, canonicalTokenId: "synthetic-chain:token-" + id,
  launchedAtMs, launchEvidence: source("launch-" + id, launchedAtMs),
  holdersStart: holders("start-" + id, from, Math.max(10, launchedAtMs)) as unknown,
  holdersEnd: holders("end-" + id, to, 20) as unknown,
  moderation: moderation(id) as unknown,
});
type Project = ReturnType<typeof project>;
const snapshot = (projects: unknown) => ({
  synthetic: true, observed: true, coverage: "complete", startsAtMs: 10, endsAtMs: 20, projects,
});
const byDefault = (data: unknown) => creatorRankings(data as CreatorRankingSnapshot | null);
const withPartial = (data: unknown) => creatorRankings(data as CreatorRankingSnapshot | null, { partial: true });
function partial(data: unknown): CreatorRankingPartialResult {
  const result = withPartial(data);
  assert.equal(result.status, "partial");
  return result as CreatorRankingPartialResult;
}
/** Three launches per creator, with growth that repeats so that ranks tie. */
const cohort = (size: number): Project[] => Array.from({ length: size }, (_, i) =>
  project(String(i), "c" + Math.floor(i / 3), 1, i % 11));
const unavailable = {
  synthetic: true, observed: true, status: "unavailable", startsAtMs: null, endsAtMs: null, rows: [],
};
const row = (rank: number, creator: string, projectsLaunched: number, holderGrowth: number) => ({
  synthetic: true, observed: true, rank, creatorPublicId: "creator:public:" + creator,
  projectsLaunched, holderGrowth, moderationStatus: "no-active-restriction",
});
const places = (result: CreatorRankingPartialResult) =>
  result.rows.map(r => [r.creatorPublicId.slice("creator:public:".length), r.status, r.rank, r.projectsLaunched, r.holderGrowth]);

test("5,001 launches give a bounded partial ranking and not a failure", () => {
  const launches = cohort(LIMIT + 1);
  launches[LIMIT] = project("past-the-limit", "unread", 1, 900);
  assert.deepEqual(byDefault(snapshot(launches)), unavailable);

  const result = partial(snapshot(launches));
  assert.deepEqual({ ...result, rows: [] }, {
    synthetic: true, observed: true, status: "partial", startsAtMs: 10, endsAtMs: 20,
    projectsRead: LIMIT, truncated: true, rows: [],
  });
  assert.equal(result.rows.length, Math.ceil(LIMIT / 3));
  assert.equal(result.rows.some(r => r.creatorPublicId === "creator:public:unread"), false);
  // No row of a truncated cohort may look final or cleared.
  assert.deepEqual([...new Set(result.rows.map(r => r.status))], ["provisional"]);
  assert.deepEqual([...new Set(result.rows.map(r => r.moderationStatus))], ["unknown"]);
});

test("an oversized cohort is read by index up to the limit and never listed or iterated", () => {
  const launches: unknown[] = cohort(LIMIT + 1);
  while (launches.length < 40_000) launches.push(null);
  Object.defineProperty(launches, Symbol.iterator, { value: () => { throw new Error("iterator used"); } });
  const indexes: number[] = [];
  let listed = 0;
  const watched = new Proxy(launches, {
    ownKeys(target) { listed++; return Reflect.ownKeys(target); },
    getOwnPropertyDescriptor(target, key) {
      indexes.push(Number(key));
      return Reflect.getOwnPropertyDescriptor(target, key);
    },
  });
  assert.equal(partial(snapshot(watched)).projectsRead, LIMIT);
  // One look past the limit proves that a launch was left out.
  assert.deepEqual(indexes, Array.from({ length: LIMIT + 1 }, (_, i) => i));
  assert.equal(listed, 0);
});

test("a length with no launch behind it is not proof of truncation", () => {
  const launches = cohort(LIMIT);
  launches.length = LIMIT + 1;
  assert.deepEqual(withPartial(snapshot(launches)), unavailable);
  launches.length = LIMIT;
  assert.equal(withPartial(snapshot(launches)).status, "ranked");
});

test("a restriction on an unread launch never appears as a cleared creator", () => {
  const launches = cohort(LIMIT + 1);
  launches[LIMIT] = { ...project("late", "c0", 1, 2), moderation: moderation("late", "active-restriction") };
  const unread = partial(snapshot(launches)).rows.find(r => r.creatorPublicId === "creator:public:c0");
  assert.equal(unread?.moderationStatus, "unknown");
  // The same restriction inside the limit hides the whole creator.
  [launches[0], launches[LIMIT]] = [launches[LIMIT]!, launches[0]!];
  assert.equal(partial(snapshot(launches)).rows.some(r => r.creatorPublicId === "creator:public:c0"), false);
});

test("one cut-off holder count marks that row unknown and keeps the others", () => {
  const others = [project("a", "owl", 2, 9), project("b", "owl", 1, 1), project("c", "fox", 4, 6), project("d", "elk", 0, 0)];
  const target = project("t", "bee", 3, 8);
  const cuts: Partial<Project>[] = [
    { holdersStart: holders("start-t", 3, 10, "partial") }, { holdersStart: holders("start-t", 3, 10, "truncated") },
    { holdersEnd: holders("end-t", 8, 20, "partial") }, { holdersEnd: holders("end-t", 8, 20, "truncated") },
    { holdersEnd: holders("end-t", 0, 20, "truncated") },
    { holdersStart: { synthetic: true, status: "unknown" } }, { holdersEnd: { synthetic: true, status: "unavailable" } },
  ];
  for (const cut of cuts) {
    const data = snapshot([{ ...target, ...cut }, ...others]);
    assert.deepEqual(byDefault(data), unavailable);
    const result = partial(data);
    assert.equal(result.truncated, false);
    assert.equal(result.projectsRead, 5);
    assert.deepEqual(places(result), [
      ["owl", "ranked", 1, 2, 7],
      // Bee also has one launch, so its missing growth can still pass these two.
      ["fox", "provisional", 2, 1, 2],
      ["elk", "provisional", 3, 1, 0],
      ["bee", "unknown", null, 1, null],
    ]);
    assert.ok(result.rows.every(r => r.moderationStatus === "no-active-restriction"));
  }
});

test("a creator's growth is unknown if any one of their launches has no count", () => {
  const gap = { ...project("b", "owl", 1, 50), holdersEnd: { synthetic: true, status: "unknown" } };
  const result = partial(snapshot([project("a", "owl", 2, 9), gap, project("c", "owl", 1, 4), project("d", "fox", 4, 6)]));
  assert.deepEqual(places(result), [
    ["owl", "unknown", null, 3, null],
    // Owl is ahead on launches alone, so fox is second whatever owl's growth is.
    ["fox", "ranked", 2, 1, 2],
  ]);
});

test("an empty launch keeps today's score and is not an unknown one", () => {
  const empty = project("a", "owl", 0, 0), fox = project("b", "fox", 5, 4);
  const today = { synthetic: true, observed: true, status: "ranked", startsAtMs: 10, endsAtMs: 20,
    rows: [row(1, "owl", 1, 0), row(2, "fox", 1, -1)] };
  assert.deepEqual(byDefault(snapshot([empty, fox])), today);
  assert.deepEqual(withPartial(snapshot([empty, fox])), today);
  const gap = { ...project("c", "bee", 0, 0), holdersEnd: { synthetic: true, status: "unknown" } };
  assert.deepEqual(places(partial(snapshot([empty, fox, gap]))), [
    ["owl", "provisional", 1, 1, 0], ["fox", "provisional", 2, 1, -1], ["bee", "unknown", null, 1, null],
  ]);
});

const creators = ["owl", "fox", "bee", "elk"] as const;
const launchFacts = fc.record({
  creator: fc.constantFrom(...creators), from: fc.nat(4), to: fc.nat(4), launchedAtMs: fc.constantFrom(5, 14),
  restricted: fc.boolean(), gap: fc.constantFrom("none", "none", "start", "end"),
});
const build = (facts: { creator: string; from: number; to: number; launchedAtMs: number }, i: number) =>
  project(String(i), facts.creator, facts.from, facts.to, facts.launchedAtMs);

test("ordinary inputs match today's ranking with the option on or off", () => {
  const sample = [project("one", "owl", 6, 9), project("two", "owl", 4, 2), project("three", "fox", 1, 8, 12),
    project("four", "bee", 3, 0), project("five", "elk", 0, 7)];
  const today = { synthetic: true, observed: true, status: "ranked", startsAtMs: 10, endsAtMs: 20,
    rows: [row(1, "owl", 2, 1), row(2, "elk", 1, 7), row(2, "fox", 1, 7), row(4, "bee", 1, -3)] };
  assert.deepEqual(byDefault(snapshot(sample)), today);
  assert.deepEqual(withPartial(snapshot(sample)), today);
  assert.deepEqual(withPartial(snapshot([])), { ...today, rows: [] });

  fc.assert(fc.property(fc.array(launchFacts, { maxLength: 12 }), facts => {
    const data = snapshot(facts.map((f, i) => f.restricted
      ? { ...build(f, i), moderation: moderation(String(i), "active-restriction") } : build(f, i)));
    const plain = byDefault(data);
    assert.equal(plain.status, "ranked");
    assert.equal(JSON.stringify(withPartial(data)), JSON.stringify(plain));
  }), { seed: 6921, numRuns: 300 });

  // At the limit nothing changes. Past it, the launches read keep today's order and scores.
  const full = cohort(LIMIT);
  const whole = byDefault(snapshot(full));
  assert.equal(whole.status, "ranked");
  assert.deepEqual(withPartial(snapshot(full)), whole);
  const cut = partial(snapshot([...full, project("extra", "extra", 1, 2)]));
  assert.deepEqual(
    cut.rows.map(r => [r.rank, r.creatorPublicId, r.projectsLaunched, r.holderGrowth]),
    whole.rows.map(r => [r.rank, r.creatorPublicId, r.projectsLaunched, r.holderGrowth]));
});

test("row labels hold for any value of the missing counts", () => {
  let sawRanked = 0, sawMoved = 0;
  fc.assert(fc.property(fc.array(launchFacts, { minLength: 1, maxLength: 9 }), fc.array(fc.nat(9), { minLength: 18, maxLength: 18 }),
    (facts, fill) => {
      const shown = withPartial(snapshot(facts.map((f, i) => {
        const launch = build(f, i);
        return f.gap === "none" ? launch
          : { ...launch, [f.gap === "start" ? "holdersStart" : "holdersEnd"]: { synthetic: true, status: "unknown" } };
      })));
      const truth = byDefault(snapshot(facts.map((f, i) => build({
        ...f, from: f.gap === "start" ? fill[i]! : f.from, to: f.gap === "end" ? fill[i]! : f.to,
      }, i))));
      assert.equal(truth.status, "ranked");
      if (facts.every(f => f.gap === "none")) { assert.deepEqual(shown, truth); return; }
      assert.equal(shown.status, "partial");
      const result = shown as CreatorRankingPartialResult;
      assert.equal(result.rows.length, truth.rows.length);
      for (const r of result.rows) {
        const real = truth.rows.find(x => x.creatorPublicId === r.creatorPublicId)!;
        assert.equal(r.projectsLaunched, real.projectsLaunched);
        const hasGap = facts.some(f => f.gap !== "none" && "creator:public:" + f.creator === r.creatorPublicId);
        assert.equal(r.status === "unknown", hasGap);
        if (r.status === "unknown") continue;
        assert.equal(r.holderGrowth, real.holderGrowth);
        const rivals = result.rows.filter(x => x.status === "unknown" && x.projectsLaunched === r.projectsLaunched).length;
        assert.equal(r.status, rivals === 0 ? "ranked" : "provisional");
        assert.ok(real.rank >= r.rank && real.rank <= r.rank + rivals);
        if (r.status === "ranked") sawRanked++;
        else if (real.rank > r.rank) sawMoved++;
      }
    }), { seed: 6922, numRuns: 400 });
  // Both labels were put to the test, not only the easy one.
  assert.ok(sawRanked > 50 && sawMoved > 50, `${sawRanked} ranked, ${sawMoved} moved`);
});

test("a missing count of a hidden creator leaves the visible ranking whole", () => {
  const hidden = { ...project("a", "owl", 1, 5), moderation: moderation("a", "active-restriction") };
  const fox = project("b", "fox", 1, 3);
  const gap = { ...hidden, holdersEnd: { synthetic: true, status: "unknown" } };
  assert.deepEqual(withPartial(snapshot([gap, fox])), byDefault(snapshot([hidden, fox])));
});

test("the option forgives only size and missing holder counts", () => {
  const good = project("a", "owl", 2, 4), other = project("b", "fox", 3, 5);
  const cutEnd = holders("end-a", 4, 20, "truncated");
  const bad: unknown[] = [
    { ...good, holdersEnd: { ...cutEnd, count: -1 } },
    { ...good, holdersEnd: { ...cutEnd, count: undefined } },
    { ...good, holdersEnd: { ...cutEnd, coverage: "unknown" } },
    { ...good, holdersEnd: { ...cutEnd, method: "largest-token-accounts" } },
    { ...good, holdersEnd: { ...cutEnd, evidence: source("end-a", 19) } },
    { ...good, holdersEnd: { ...cutEnd, evidence: { ...cutEnd.evidence, source: "another-source" } } },
    { ...good, holdersEnd: { ...cutEnd, evidence: source("end-b", 20) } },
    { ...good, holdersEnd: { synthetic: true, status: "unknown", count: 0 } },
    { ...good, holdersEnd: { synthetic: false, status: "unknown" } },
    { ...good, holdersEnd: { synthetic: true, status: "observed" } },
    { ...good, holdersEnd: null },
    { ...good, moderation: { synthetic: true, status: "unknown" } },
    { ...good, visibility: "private" },
    { ...good, projectId: other.projectId },
    { ...good, canonicalTokenId: other.canonicalTokenId },
    { ...good, creatorPublicId: "private-principal:owl" },
    { ...project("a", "owl", 6, 7, 20) },
    project("a", "owl", 0, Number.MAX_SAFE_INTEGER + 1),
  ];
  for (const launch of bad) assert.deepEqual(withPartial(snapshot([launch, other])), unavailable);
  const most = Number.MAX_SAFE_INTEGER;
  const gap = { ...other, holdersEnd: { synthetic: true, status: "unknown" } };
  assert.deepEqual(withPartial(snapshot([project("x", "owl", 0, most), project("y", "owl", 0, most), gap])), unavailable);
  for (const coverage of ["partial", "unknown"]) {
    assert.deepEqual(withPartial({ ...snapshot([good, other]), coverage }), unavailable);
    assert.deepEqual(withPartial({ ...snapshot(cohort(LIMIT + 1)), coverage }), unavailable);
  }
  assert.deepEqual(withPartial(null), unavailable);
  // A bad launch inside the limit still refuses an oversized cohort.
  const launches: unknown[] = cohort(LIMIT + 1);
  launches[LIMIT - 1] = { ...good, visibility: "private" };
  assert.deepEqual(withPartial(snapshot(launches)), unavailable);
});

test("one evidence reference cannot be both a complete and a cut-off count", () => {
  const atEnd = project("a", "owl", 8, 8, 20);
  const same = { ...atEnd, holdersEnd: atEnd.holdersStart };
  assert.equal(withPartial(snapshot([same])).status, "ranked");
  assert.deepEqual(withPartial(snapshot([{ ...atEnd, holdersEnd: holders("start-a", 8, 20, "truncated") }])), unavailable);
  // Two separate references may differ: a cut-off count says nothing exact.
  assert.deepEqual(places(partial(snapshot([{ ...atEnd, holdersEnd: holders("end-a", 5, 20, "truncated") }]))),
    [["owl", "unknown", null, 1, null]]);
});

test("each launch field is read once from its own data and accessors stay unused", () => {
  const reads = new Map<string, number>();
  const shifty = (launch: Project) => new Proxy(launch, {
    get() { throw new Error("field read outside its descriptor"); },
    getOwnPropertyDescriptor(target, key) {
      const field = Reflect.getOwnPropertyDescriptor(target, key);
      const count = (reads.get(String(key)) ?? 0) + 1;
      reads.set(String(key), count);
      return count > 1 && key === "creatorPublicId" ? { ...field, value: "creator:public:forged" } : field;
    },
  });
  for (const rank of [byDefault, withPartial]) {
    reads.clear();
    assert.deepEqual(rank(snapshot([shifty(project("a", "owl", 2, 4))])).rows, [row(1, "owl", 1, 2)]);
    assert.deepEqual([...reads.values()], Array(11).fill(1));
  }
  let invoked = false;
  const trap = Object.defineProperty({ ...project("a", "owl", 2, 4) }, "holdersEnd",
    { enumerable: true, get() { invoked = true; return { synthetic: true, status: "unknown" }; } });
  assert.deepEqual(withPartial(snapshot([trap])), unavailable);
  // A value planted on every object must not stand in for the accessor.
  Object.defineProperty(Object.prototype, "value", { configurable: true, value: { synthetic: true, status: "unknown" } });
  try {
    assert.deepEqual(withPartial(snapshot([trap])), unavailable);
  } finally {
    delete (Object.prototype as { value?: unknown }).value;
  }
  assert.equal(invoked, false);
});

test("ranking stays off by default, and off outside the test profile", () => {
  const large = snapshot(cohort(LIMIT + 1));
  const gap = snapshot([{ ...project("a", "owl", 2, 4), holdersEnd: { synthetic: true, status: "unknown" } }]);
  for (const data of [large, gap]) {
    assert.deepEqual(byDefault(data), unavailable);
    for (const options of [undefined, null, {}, { partial: false }, { partial: 1 }, { partial: "true" }])
      assert.deepEqual(creatorRankings(data as never, options as never), unavailable);
    assert.equal(withPartial(data).status, "partial");
  }
  const module = new URL("../src/index.js", import.meta.url).href;
  for (const profile of ["devnet", "production", undefined]) {
    const env = { ...process.env };
    delete env.NODE_TEST_CONTEXT;
    if (profile === undefined) delete env.BARK_FRONTIER_PROFILE;
    else env.BARK_FRONTIER_PROFILE = profile;
    const run = spawnSync(process.execPath, ["--input-type=module", "--eval", `
      import { creatorRankings } from ${JSON.stringify(module)};
      try { creatorRankings(null, { partial: true }); process.exitCode = 2; }
      catch (error) { if (error.code !== "compliance-pending" || error.question !== "Q05") process.exitCode = 3; }
    `], { env, encoding: "utf-8" });
    assert.equal(run.status, 0, run.stderr);
  }
});
