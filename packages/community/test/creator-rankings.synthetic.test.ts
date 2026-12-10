import assert from "node:assert/strict";
import test from "node:test";
import { creatorRankings, type CreatorRankingSnapshot } from "../src/index.js";
import { spawnSync } from "node:child_process";

const source = (id: string, observedAtMs: number) => ({
  synthetic: true, observed: true, source: "synthetic-public-observations", id, observedAtMs,
} as const);
const holders = (id: string, count: number, at: number) => ({
  synthetic: true, observed: true, status: "observed", coverage: "complete",
  method: "distinct-nonzero-token-owners", count, evidence: source(id, at),
} as const);
const project = (id: string, creator: string, from: number, to: number, launchedAtMs = 5) => ({
  synthetic: true, observed: true, visibility: "public", projectId: "synthetic-project-" + id,
  creatorPublicId: "creator:public:" + creator, canonicalTokenId: "synthetic-chain:token-" + id,
  launchedAtMs, launchEvidence: source("launch-" + id, launchedAtMs),
  holdersStart: holders("start-" + id, from, Math.max(10, launchedAtMs)),
  holdersEnd: holders("end-" + id, to, 20),
  moderation: { synthetic: true, observed: true, status: "observed", value: "no-active-restriction",
    evidence: source("moderation-" + id, 20) } as const,
} as const);
const snapshot = (projects: readonly unknown[]) => ({
  synthetic: true, observed: true, coverage: "complete", startsAtMs: 10, endsAtMs: 20, projects,
} as const);
const rank = (data: unknown) => creatorRankings(data as CreatorRankingSnapshot | null);

test("creator rankings aggregate exclusively public observed project facts", () => {
  const result = rank(snapshot([project("one", "owl", 6, 9), project("two", "owl", 4, 2),
    project("three", "fox", 1, 8, 12), project("four", "bee", 3, 0)]));
  assert.deepEqual(result, {
    synthetic: true, observed: true, status: "ranked", startsAtMs: 10, endsAtMs: 20,
    rows: [
      { synthetic: true, observed: true, rank: 1, creatorPublicId: "creator:public:owl",
        projectsLaunched: 2, holderGrowth: 1, moderationStatus: "no-active-restriction" },
      { synthetic: true, observed: true, rank: 2, creatorPublicId: "creator:public:fox",
        projectsLaunched: 1, holderGrowth: 7, moderationStatus: "no-active-restriction" },
      { synthetic: true, observed: true, rank: 3, creatorPublicId: "creator:public:bee",
        projectsLaunched: 1, holderGrowth: -3, moderationStatus: "no-active-restriction" },
    ],
  });
});

const unavailable = {
  synthetic: true, observed: true, status: "unavailable", startsAtMs: null, endsAtMs: null, rows: [],
};

test("creator rankings deterministically share tie ranks without identity or source leakage", () => {
  const projects = [project("one", "bee", 2, 4), project("two", "owl", 6, 8), project("three", "fox", 2, 3)];
  const result = rank(snapshot(projects.reverse()));
  assert.deepEqual(result.rows.map(row => [row.rank, row.creatorPublicId]), [
    [1, "creator:public:bee"], [1, "creator:public:owl"], [3, "creator:public:fox"],
  ]);
  assert.deepEqual(rank(snapshot(projects.reverse())), result);
  for (const row of result.rows) {
    assert.deepEqual(Object.keys(row).sort(), [
      "creatorPublicId", "holderGrowth", "moderationStatus", "observed", "projectsLaunched", "rank", "synthetic",
    ]);
  }
  const encoded = JSON.stringify(result);
  for (const hidden of ["synthetic-project", "token-", "synthetic-public-observations", "launch-", "moderation-"]) {
    assert.equal(encoded.includes(hidden), false);
  }
});

test("creator rankings treat missing evidence and partial holder coverage as unavailable", () => {
  const good = project("one", "owl", 3, 6);
  const partial = {
    ...good.holdersStart, coverage: "truncated",
  };
  for (const p of [
    { ...good, holdersStart: { synthetic: true, status: "unknown" } },
    { ...good, holdersEnd: { synthetic: true, status: "unavailable" } },
    { ...good, holdersStart: partial },
    { ...good, moderation: { synthetic: true, status: "unknown" } },
    { ...good, launchedAtMs: 21 },
    { ...good, launchEvidence: { ...good.launchEvidence, observedAtMs: 4 } },
    { ...good, moderation: { ...good.moderation, evidence: source("old-moderation", 19) } },
    { ...good, holdersStart: { ...good.holdersStart, evidence: source("wrong-start", 9) } },
    { ...good, holdersEnd: { ...good.holdersEnd, evidence: { ...good.holdersEnd.evidence, source: "another-source" } } },
    { ...project("new", "bee", 6, 7, 14), holdersStart: holders("prelaunch", 0, 10) },
    { ...project("at-end", "bee", 6, 7, 20) },
  ]) {
    // No cherry picking of complete creators when the supplied cohort is incomplete.
    assert.deepEqual(rank(snapshot([project("second", "fox", 3, 5), p])), unavailable);
  }
  assert.deepEqual(rank({ ...snapshot([good]), coverage: "partial" }), unavailable);
  assert.deepEqual(rank({ ...snapshot([good]), coverage: "unknown" }), unavailable);
  assert.deepEqual(rank(null), unavailable);
  assert.deepEqual(rank(snapshot([])), {
    synthetic: true, observed: true, status: "ranked", startsAtMs: 10, endsAtMs: 20, rows: [],
  });
});

test("creator rankings suppress a creator with an active restriction and reflect changed public status", () => {
  const allowed = project("one", "owl", 3, 6);
  const restricted = project("two", "owl", 5, 7);
  const other = project("other", "fox", 1, 3);
  const restrictedCase = { ...restricted, moderation: { ...restricted.moderation, value: "active-restriction" } };
  const result = rank(snapshot([allowed, restrictedCase, other]));
  assert.deepEqual(result.rows.map(row => row.creatorPublicId), ["creator:public:fox"]);
  assert.equal(JSON.stringify(result).includes("owl"), false);
  const updated = rank(snapshot([allowed, restricted, other]));
  assert.deepEqual(updated.rows.map(row => row.creatorPublicId), ["creator:public:owl", "creator:public:fox"]);
  const privateCase = { ...restricted, visibility: "private" };
  assert.deepEqual(rank(snapshot([allowed, privateCase, other])), unavailable);
});

test("creator rankings refuse duplicate project, canonical token and unapproved identity rows", () => {
  const first = project("one", "owl", 2, 4);
  const second = project("two", "fox", 3, 5);
  for (const invalid of [
    first,
    { ...first, creatorPublicId: "creator:public:other" },
    { ...second, canonicalTokenId: first.canonicalTokenId },
    { ...second, creatorPublicId: "private-principal:fox" },
    { ...second, creatorPublicId: "creator:public:" },
    { ...second, walletAddress: "not-a-public-profile-id" },
    { ...second, feeRevenue: "500" },
    { ...second, synthetic: false },
    { ...second, launchEvidence: { ...second.launchEvidence, synthetic: false } },
    { ...second, holdersStart: { ...second.holdersStart, observed: false } },
    { ...second, visibility: undefined },
  ]) assert.deepEqual(rank(snapshot([first, invalid])), unavailable);
  assert.deepEqual(rank({ ...snapshot([first]), synthetic: false }), unavailable);
});

test("creator ranking identifiers reject terminal newline characters", () => {
  const row = project("not-newline", "owl", 2, 4);
  for (const invalid of [
    { ...row, projectId: row.projectId + "\n" },
    { ...row, creatorPublicId: row.creatorPublicId + "\n" },
    { ...row, canonicalTokenId: row.canonicalTokenId + "\n" },
    { ...row, launchEvidence: { ...row.launchEvidence, id: row.launchEvidence.id + "\n" } },
    { ...row, moderation: { ...row.moderation, evidence: { ...row.moderation.evidence,
      source: row.moderation.evidence.source + "\n" } } },
  ]) assert.deepEqual(rank(snapshot([invalid])), unavailable);
});

test("creator ranking evidence identities cannot support contradictory project facts", () => {
  const one = project("one", "owl", 2, 4);
  const two = project("two", "fox", 3, 5);
  assert.deepEqual(rank(snapshot([one, { ...two, launchEvidence: one.launchEvidence }])), unavailable);
  assert.deepEqual(rank(snapshot([{ ...one, holdersEnd: { ...one.holdersEnd, evidence:
    { ...one.holdersStart.evidence, observedAtMs: 20 } } }])), unavailable);
  assert.deepEqual(rank(snapshot([one, { ...two, moderation: { ...two.moderation,
    evidence: one.moderation.evidence } }])), unavailable);
  const terminalLaunch = project("three", "bee", 8, 8, 20);
  assert.equal(rank(snapshot([{ ...terminalLaunch, holdersEnd: terminalLaunch.holdersStart }])).rows[0]?.holderGrowth, 0);
});

test("creator rankings refuse malformed counts and preserve observed zero", () => {
  const zero = project("zero", "owl", 0, 0);
  assert.deepEqual(rank(snapshot([zero])).rows[0], {
    synthetic: true, observed: true, rank: 1, creatorPublicId: "creator:public:owl",
    projectsLaunched: 1, holderGrowth: 0, moderationStatus: "no-active-restriction",
  });
  for (const count of [-1, -0, NaN, Infinity, 1.5, Number.MAX_SAFE_INTEGER + 1, "10", undefined]) {
    assert.deepEqual(rank(snapshot([{ ...zero, holdersEnd: { ...zero.holdersEnd, count } }])), unavailable);
  }
  assert.deepEqual(rank(snapshot([project("one", "owl", 0, Number.MAX_SAFE_INTEGER),
    project("two", "owl", 0, Number.MAX_SAFE_INTEGER)])), unavailable);
  // Accumulate with integer arithmetic before converting the signed change to a bounded number.
  assert.equal(rank(snapshot([project("a", "owl", 0, Number.MAX_SAFE_INTEGER),
    project("b", "owl", 0, Number.MAX_SAFE_INTEGER), project("c", "owl", Number.MAX_SAFE_INTEGER, 1),
    project("d", "owl", 1, 0)])).rows[0]?.holderGrowth, Number.MAX_SAFE_INTEGER);
});

test("creator ranking snapshot rejects accessors, inherited data and sparse project arrays", () => {
  let invoked = false;
  const row = project("one", "owl", 2, 4);
  const accessor = { ...row };
  Object.defineProperty(accessor, "creatorPublicId", { enumerable: true, get() { invoked = true; return "private"; } });
  assert.deepEqual(rank(snapshot([accessor])), unavailable);
  assert.equal(invoked, false);
  assert.deepEqual(rank(snapshot([Object.create(row)])), unavailable);
  assert.deepEqual(rank(snapshot(Array(3))), unavailable);
  const result = rank(snapshot([row]));
  (result.rows[0] as {rank: number}).rank = 900;
  assert.equal(rank(snapshot([row])).rows[0]?.rank, 1);
});

test("creator ranking computation refuses all non-test deployment profiles", () => {
  const module = new URL("../src/index.js", import.meta.url).href;
  for (const profile of ["localnet", "devnet", "production", "unknown", undefined]) {
    const env = { ...process.env };
    delete env.NODE_TEST_CONTEXT;
    if (profile === undefined) delete env.BARK_FRONTIER_PROFILE;
    else env.BARK_FRONTIER_PROFILE = profile;
    const run = spawnSync(process.execPath, ["--input-type=module", "--eval", `
      import { creatorRankings } from ${JSON.stringify(module)};
      try { creatorRankings(null); process.exitCode = 2; }
      catch (error) { if (error.code !== "compliance-pending" || error.question !== "Q05") process.exitCode = 3; }
    `], { env, encoding: "utf-8" });
    assert.equal(run.status, 0, run.stderr);
  }
});

test.todo("TODO(frontier: F14) creator rankings require counsel-approved publication scope and qualified public observations");
