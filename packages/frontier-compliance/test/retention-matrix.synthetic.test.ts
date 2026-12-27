import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { inspect } from "node:util";
import type { CommunityIdentity } from "@bark/community";
import type { MatrixSource } from "../src/hooks.js";
import {
  summarizeComplianceRetentionMatrix, type AcceptanceCheck, type ComplianceHookProfile,
  type PublicationProbe, type RetentionCheck,
} from "../src/retention-matrix.js";
import { SyntheticTermsReview, type Acceptance, type Terms } from "../src/review.js";
import { matrixFixture } from "../test-kit/index.js";

// Synthetic fixtures only: no keys, no network, no real subjects.
const subject = "synthetic-subject";
const terms: Terms = Object.freeze({ scope: "synthetic-publication", version: "V1", hash: "c".repeat(64) });
const accepted = new SyntheticTermsReview(() => 100n).accept(subject, terms, terms);
const schedule = Object.freeze({ matrixVersion: "M1", recordClass: "class-A", purpose: "purpose-A", duration: 30n });

const actor = subject, at = "2026-01-01T00:00:00.000Z", projectId = "synthetic-project";
const identity: CommunityIdentity = { principalId: actor, roles: [], chatProjects: [projectId],
  credential: { id: "synthetic-credential", scopes: ["read"] } };
const postInput = { projectId, kind: "chat", text: "synthetic text", source: { origin: "bark" },
  idempotencyKey: "synthetic-retry" } as const;
const listingProbes: readonly PublicationProbe[] = [
  { id: "p1-review", route: "review", args: [{ projectId, origin: { status: "unknown" } }, actor, at] },
  { id: "p2-delist", route: "delist", args: [projectId, "listing-policy", actor, at] },
  { id: "p3-admit", route: "admit", args: ["synthetic-listing", actor, at] },
  { id: "p4-remove", route: "remove", args: ["synthetic-listing", "listing-policy", actor, at] },
  { id: "p5-post", route: "post", args: [identity, postInput] },
  { id: "p6-publish", route: "publish", args: [actor, projectId, "synthetic-post", "synthetic-retry", {}] },
];
const reuseProbe: PublicationProbe = { id: "p7-reuse", route: "reuse",
  args: [{ revision: "synthetic-copy", audience: "synthetic-viewer", channel: "synthetic-feed" }] };
const permitAll = matrixFixture("listing-admit", "listing-remove", "community-post", "publication");

function acceptanceCheck(id: string, change: Partial<AcceptanceCheck> = {}): AcceptanceCheck {
  return { id, subject, current: terms, record: accepted, ...change };
}
function retentionCheck(id: string, change: Partial<RetentionCheck> = {}): RetentionCheck {
  return { id, rule: schedule, record: { ...schedule, trigger: 100n }, held: false, unresolved: false, ...change };
}
function profile(id: string, source: MatrixSource | undefined, change: Partial<ComplianceHookProfile> = {}): ComplianceHookProfile {
  return { id, source, acceptance: [acceptanceCheck("terms")], retention: [retentionCheck("rec-a")], ...change };
}
function summarize(profiles: readonly ComplianceHookProfile[], now = 110n, probes = listingProbes) {
  return summarizeComplianceRetentionMatrix({ now, probes, profiles });
}
// Shift the fixture's hook clock (effective 100, expires 200) without touching its matrix.
function hookClock(now: bigint): MatrixSource {
  return (hook, scope) => {
    const evidence = permitAll(hook, scope);
    return evidence && { ...evidence, now };
  };
}
const permitted = (id: string, route: PublicationProbe["route"], hook: string) =>
  ({ id, route, hook, status: "permitted", reason: "synthetic-match" });

test("clean snapshot pins every row field, blocker list and total", () => {
  const summary = summarize([profile("alpha", permitAll)]);
  assert.deepEqual(summary, {
    synthetic: true, profile: "test", now: 110n, verdict: "clean",
    rows: [{
      profile: "alpha", verdict: "clean",
      acceptance: [{ id: "terms", status: "accepted" }],
      retention: [{ id: "rec-a", outcome: "not-due" }],
      publication: [
        permitted("p1-review", "review", "listing-admit"),
        permitted("p2-delist", "delist", "listing-remove"),
        permitted("p3-admit", "admit", "listing-admit"),
        permitted("p4-remove", "remove", "listing-remove"),
        permitted("p5-post", "post", "community-post"),
        permitted("p6-publish", "publish", "publication"),
      ],
      expired: [], blockers: [],
    }],
    blockers: [],
    totals: {
      profiles: 1,
      verdicts: { clean: 1, "review-due": 0, blocked: 0 },
      acceptance: { accepted: 1, missing: 0, refused: 0 },
      retention: { "not-due": 1, held: 0, "disposal-review": 0, "policy-unavailable": 0 },
      publication: { permitted: 6, refused: 0, unavailable: 0 },
    },
  });
});

test("missing acceptance records and absent acceptance criteria both block the profile", () => {
  const summary = summarize([
    profile("missing-record", permitAll, { acceptance: [
      acceptanceCheck("a-undefined", { record: undefined }),
      acceptanceCheck("b-null", { record: null as unknown as undefined }),
    ] }),
    profile("no-criteria", permitAll, { acceptance: [] }),
  ]);
  assert.equal(summary.verdict, "blocked");
  assert.deepEqual(summary.blockers, [
    { profile: "missing-record", kind: "acceptance", id: "a-undefined", reason: "missing" },
    { profile: "missing-record", kind: "acceptance", id: "b-null", reason: "missing" },
    { profile: "no-criteria", kind: "coverage", id: "acceptance", reason: "no-checks" },
  ]);
  assert.deepEqual(summary.rows.map(row => [row.profile, row.verdict, row.acceptance]), [
    ["missing-record", "blocked", [{ id: "a-undefined", status: "missing" }, { id: "b-null", status: "missing" }]],
    ["no-criteria", "blocked", []],
  ]);
  assert.deepEqual(summary.totals.acceptance, { accepted: 0, missing: 2, refused: 0 });
  // Retention and publication stay clean here, so the acceptance gap alone blocks each row.
  assert.deepEqual(summary.totals.publication, { permitted: 12, refused: 0, unavailable: 0 });
  assert.deepEqual(summary.totals.retention["not-due"], 2);
});

test("stale, foreign, early, future, forged or malformed acceptance is refused", () => {
  const forged = (change: object) => ({ ...accepted, ...change }) as unknown as Acceptance;
  const cases: [string, Partial<AcceptanceCheck>, string][] = [
    ["r01-stale-version", { current: { ...terms, version: "V2" } }, "refused"],
    ["r02-stale-hash", { current: { ...terms, hash: "d".repeat(64) } }, "refused"],
    ["r03-other-scope", { current: { ...terms, scope: "synthetic-other" } }, "refused"],
    ["r04-other-subject", { subject: "synthetic-other" }, "refused"],
    ["r05-granted-before-acceptance", { grantedAt: 99n }, "refused"],
    ["r06-granted-at-acceptance", { grantedAt: 100n }, "accepted"],
    ["r07-accepted-after-now", { record: forged({ acceptedAt: 111n }) }, "refused"],
    ["r08-accepted-at-now", { record: forged({ acceptedAt: 110n }) }, "accepted"],
    ["r09-forged-profile", { record: forged({ profile: "devnet" }) }, "refused"],
    ["r10-forged-lane", { record: forged({ lane: "recorded" }) }, "refused"],
    ["r11-forged-synthetic", { record: forged({ synthetic: false }) }, "refused"],
    ["r12-malformed-terms", { current: null as unknown as Terms }, "refused"],
  ];
  const summary = summarize(cases.map(([id, change]) => profile(id, permitAll, { acceptance: [acceptanceCheck("terms", change)] })));
  assert.deepEqual(summary.rows.map(row => [row.profile, row.acceptance[0]?.status, row.verdict]),
    cases.map(([id, , status]) => [id, status, status === "accepted" ? "clean" : "blocked"]));
  assert.deepEqual(summary.totals.acceptance, { accepted: 2, missing: 0, refused: 10 });
  assert.deepEqual(summary.blockers.map(blocker => blocker.reason), Array(10).fill("refused"));
});

test("an expired retention period makes a clean row review-due at the exact bigint boundary", () => {
  const trigger = 2n ** 96n, duration = 2n ** 64n + 1n;
  const rule = { ...schedule, duration };
  const big = (now: bigint) => summarize([profile("alpha", permitAll, {
    retention: [retentionCheck("rec-big", { rule, record: { ...rule, trigger } })] })], now);
  const before = big(trigger + duration - 1n), after = big(trigger + duration);
  assert.deepEqual([before.verdict, before.rows[0]?.retention, before.rows[0]?.expired],
    ["clean", [{ id: "rec-big", outcome: "not-due" }], []]);
  assert.deepEqual([after.verdict, after.rows[0]?.verdict, after.rows[0]?.retention, after.rows[0]?.expired, after.blockers],
    ["review-due", "review-due", [{ id: "rec-big", outcome: "disposal-review" }], ["rec-big"], []]);
  assert.deepEqual(after.totals.verdicts, { clean: 0, "review-due": 1, blocked: 0 });
  // A zero-length schedule expires at its own trigger second.
  const zero = { ...schedule, duration: 0n };
  const instant = summarize([profile("alpha", permitAll, {
    retention: [retentionCheck("rec-zero", { rule: zero, record: { ...zero, trigger: 110n } })] })]);
  assert.deepEqual(instant.rows[0]?.expired, ["rec-zero"]);
});

test("unknown holds, mismatched schedules and malformed records block while a known hold does not", () => {
  const summary = summarize([
    profile("held-only", permitAll, { retention: [
      retentionCheck("h6-held", { held: true }), retentionCheck("h7-unresolved", { unresolved: true })] }),
    profile("no-retention", permitAll, { retention: [] }),
    profile("retention-mix", permitAll, { retention: [
      retentionCheck("h1-hold-unknown", { held: undefined }),
      retentionCheck("h2-obligation-unknown", { unresolved: undefined }),
      retentionCheck("h3-schedule-mismatch", { record: { ...schedule, matrixVersion: "M2", trigger: 100n } }),
      retentionCheck("h4-malformed-record", { record: null as unknown as RetentionCheck["record"] }),
      retentionCheck("h5-missing-schedule", { rule: undefined }),
      retentionCheck("h6-held", { held: true }),
    ] }),
  ]);
  assert.deepEqual(summary.rows.map(row => [row.profile, row.verdict]),
    [["held-only", "clean"], ["no-retention", "blocked"], ["retention-mix", "blocked"]]);
  assert.deepEqual(summary.rows[0]?.retention, [{ id: "h6-held", outcome: "held" }, { id: "h7-unresolved", outcome: "held" }]);
  assert.deepEqual(summary.blockers, [
    { profile: "no-retention", kind: "coverage", id: "retention", reason: "no-checks" },
    ...["h1-hold-unknown", "h2-obligation-unknown", "h3-schedule-mismatch", "h4-malformed-record", "h5-missing-schedule"]
      .map(id => ({ profile: "retention-mix", kind: "retention", id, reason: "policy-unavailable" })),
  ]);
  assert.deepEqual(summary.totals.retention, { "not-due": 0, held: 3, "disposal-review": 0, "policy-unavailable": 5 });
});

test("each route reports the hook the composition actually consulted and its denial reason", () => {
  const summary = summarize([profile("admit-only", matrixFixture("listing-admit"))]);
  const refused = (id: string, route: PublicationProbe["route"], hook: string) =>
    ({ id, route, hook, status: "refused", reason: "unknown-service" });
  assert.deepEqual(summary.rows[0]?.publication, [
    permitted("p1-review", "review", "listing-admit"),
    refused("p2-delist", "delist", "listing-remove"),
    permitted("p3-admit", "admit", "listing-admit"),
    refused("p4-remove", "remove", "listing-remove"),
    refused("p5-post", "post", "community-post"),
    refused("p6-publish", "publish", "publication"),
  ]);
  assert.deepEqual(summary.blockers.map(blocker => [blocker.kind, blocker.id, blocker.reason]),
    ["p2-delist", "p4-remove", "p5-post", "p6-publish"].map(id => ["publication", id, "unknown-service"]));
  assert.deepEqual(summary.totals.publication, { permitted: 2, refused: 4, unavailable: 0 });
});

test("expired, not yet effective, absent, failing and non-test evidence refuse with their own reason", () => {
  const productionLabel: MatrixSource = (hook, scope) =>
    ({ ...permitAll(hook, scope)!, profile: "production" }) as unknown as ReturnType<MatrixSource>;
  const summary = summarize([
    profile("e1-expired", hookClock(200n)),
    profile("e2-last-second", hookClock(199n)),
    profile("e3-not-effective", hookClock(99n)),
    profile("e4-first-second", hookClock(100n)),
    profile("e5-no-source", undefined),
    profile("e6-failing-source", () => { throw new Error("synthetic host outage"); }),
    profile("e7-production-label", productionLabel),
  ], 110n, [listingProbes[2]!]);
  assert.deepEqual(summary.rows.map(row => [row.profile, row.publication[0]?.status, row.publication[0]?.reason]), [
    ["e1-expired", "refused", "matrix-expired"],
    ["e2-last-second", "permitted", "synthetic-match"],
    ["e3-not-effective", "refused", "matrix-not-effective"],
    ["e4-first-second", "permitted", "synthetic-match"],
    ["e5-no-source", "refused", "matrix-unapproved"],
    ["e6-failing-source", "refused", "eligibility-unavailable"],
    ["e7-production-label", "refused", "context-invalid"],
  ]);
  assert.deepEqual(summary.totals.verdicts, { clean: 2, "review-due": 0, blocked: 5 });
});

test("promotional reuse stays unavailable even when the matrix permits promotion", () => {
  const summary = summarize([
    profile("promotion-permitted", matrixFixture("promotion")),
    profile("promotion-unlisted", undefined),
  ], 110n, [reuseProbe]);
  assert.deepEqual(summary.rows.map(row => row.publication), [
    [{ id: "p7-reuse", route: "reuse", hook: "promotion", status: "unavailable", reason: "frontier-pending" }],
    [{ id: "p7-reuse", route: "reuse", hook: "promotion", status: "refused", reason: "matrix-unapproved" }],
  ]);
  assert.deepEqual(summary.blockers, [
    { profile: "promotion-permitted", kind: "publication", id: "p7-reuse", reason: "frontier-pending" },
    { profile: "promotion-unlisted", kind: "publication", id: "p7-reuse", reason: "matrix-unapproved" },
  ]);
  assert.equal(summary.verdict, "blocked");
  assert.deepEqual(summary.totals.publication, { permitted: 0, refused: 1, unavailable: 1 });
});

test("the host source receives every probe's exact arguments as scope, in probe id order", () => {
  const seen: [string, unknown][] = [];
  const recording: MatrixSource = (hook, scope) => {
    seen.push([hook, scope]);
    return permitAll(hook, scope);
  };
  const probes = [reuseProbe, ...listingProbes].reverse();
  summarize([profile("alpha", recording)], 110n, probes);
  const hooks = ["listing-admit", "listing-remove", "listing-admit", "listing-remove", "community-post", "publication"];
  assert.deepEqual(seen, [
    ...listingProbes.map((probe, position) => [hooks[position], probe.args]),
    ["promotion", reuseProbe.args[0]],
  ]);
  // Forwarded by reference, so the host resolves evidence for the very objects the domain would get.
  assert.equal(seen[6]?.[1], reuseProbe.args[0]);
  assert.equal((seen[4]?.[1] as readonly unknown[])[0], identity);
});

test("hostile source errors are classified without echoing their text or forging a permit", () => {
  const secretText = "synthetic-host-detail-7f3a";
  const throwing = (thrown: unknown): MatrixSource => (hook, scope) =>
    Object.defineProperty({ ...permitAll(hook, scope)! }, "context", { get() { throw thrown; } });
  const summary = summarize([
    profile("t1-secret-error", throwing(new Error(secretText))),
    profile("t2-known-reason-string", throwing("matrix-expired")),
    profile("t3-lookalike-marker", throwing(Symbol("domain-reached"))),
    profile("t4-known-reason-error", throwing(new Error("row-refused"))),
  ], 110n, [listingProbes[2]!]);
  assert.deepEqual(summary.rows.map(row => [row.profile, row.publication[0]?.status, row.publication[0]?.reason]), [
    ["t1-secret-error", "refused", "refusal-unrecognized"],
    ["t2-known-reason-string", "refused", "refusal-unrecognized"],
    ["t3-lookalike-marker", "refused", "refusal-unrecognized"],
    ["t4-known-reason-error", "refused", "row-refused"],
  ]);
  assert.equal(inspect(summary, { depth: null }).includes(secretText), false);
  assert.equal(summary.totals.publication.permitted, 0);
});

test("output ignores input order, is deeply frozen and leaves inputs untouched", () => {
  const freeze = <T>(value: T): T => {
    if (typeof value === "object" && value !== null && !Object.isFrozen(value)) {
      Object.freeze(value);
      for (const inner of Object.values(value)) freeze(inner);
    }
    return value;
  };
  const build = () => [
    profile("gamma", undefined, { acceptance: [acceptanceCheck("t2", { record: undefined }), acceptanceCheck("t1")] }),
    profile("alpha", permitAll, { retention: [retentionCheck("r2", { held: true }), retentionCheck("r1")] }),
    profile("beta", hookClock(250n)),
  ];
  const forward = freeze({ now: 140n, probes: [...listingProbes, reuseProbe], profiles: build() });
  const backward = freeze({ now: 140n, probes: [reuseProbe, ...listingProbes].reverse(),
    profiles: build().reverse().map(entry => ({ ...entry, acceptance: [...entry.acceptance].reverse(),
      retention: [...entry.retention].reverse() })) });
  const first = summarizeComplianceRetentionMatrix(forward);
  assert.deepEqual(summarizeComplianceRetentionMatrix(backward), first);
  assert.deepEqual(first.rows.map(row => row.profile), ["alpha", "beta", "gamma"]);
  assert.deepEqual(forward.profiles.map(entry => entry.id), ["gamma", "alpha", "beta"]);
  for (const part of [first, first.rows, first.rows[0], first.rows[0]?.publication, first.rows[0]?.publication[0],
    first.rows[0]?.acceptance[0], first.rows[0]?.retention, first.rows[0]?.expired, first.blockers, first.blockers[0],
    first.totals, first.totals.verdicts, first.totals.retention]) assert.ok(Object.isFrozen(part));
  assert.throws(() => { (first.rows as unknown[]).push(1); }, TypeError);
  assert.throws(() => { (first.totals.verdicts as Record<string, number>).clean = 9; }, TypeError);
});

test("malformed structure throws instead of producing a partial summary", () => {
  const good = { now: 110n, probes: listingProbes, profiles: [profile("alpha", permitAll)] };
  const bad = (change: object) => ({ ...good, ...change }) as unknown as Parameters<typeof summarizeComplianceRetentionMatrix>[0];
  const inputs = [
    undefined, bad({ now: 110 }), bad({ now: -1n }), bad({ profiles: [] }), bad({ profiles: "alpha" }),
    bad({ profiles: [profile("", permitAll)] }), bad({ profiles: [profile("  ", permitAll)] }),
    bad({ profiles: [profile("alpha", permitAll), profile("alpha", undefined)] }),
    bad({ profiles: [{ ...profile("alpha", permitAll), id: 7 }] }), bad({ profiles: [null] }),
    bad({ profiles: [profile("alpha", permitAll, { acceptance: [acceptanceCheck("t"), acceptanceCheck("t")] })] }),
    bad({ profiles: [profile("alpha", permitAll, { retention: [retentionCheck("r"), retentionCheck("r")] })] }),
    bad({ profiles: [{ ...profile("alpha", permitAll), acceptance: undefined }] }),
    bad({ probes: undefined }), bad({ probes: [listingProbes[0], listingProbes[0]] }),
    bad({ probes: [{ id: "p-visible", route: "visible", args: [] }] }),
    bad({ probes: [{ ...listingProbes[0], args: "synthetic" }] }),
  ];
  for (const input of inputs) {
    assert.throws(() => summarizeComplianceRetentionMatrix(input as Parameters<typeof summarizeComplianceRetentionMatrix>[0]),
      /^Error: compliance-matrix-input-invalid$/, inspect(input, { depth: 1 }));
  }
  // An empty probe list is a coverage gap rather than a structural error.
  assert.deepEqual(summarizeComplianceRetentionMatrix({ ...good, probes: [] }).blockers,
    [{ profile: "alpha", kind: "coverage", id: "publication", reason: "no-checks" }]);
});

test("the summary verdict is the worst row and expiry stays visible on blocked rows", () => {
  const expiredRecord = { ...schedule, trigger: 50n };
  const profiles = [
    profile("a-clean", permitAll),
    profile("b-review", permitAll, { retention: [retentionCheck("old", { record: expiredRecord })] }),
    profile("c-blocked", permitAll, { acceptance: [acceptanceCheck("terms", { record: undefined })],
      retention: [retentionCheck("old", { record: expiredRecord })] }),
  ];
  const all = summarize(profiles);
  assert.deepEqual(all.rows.map(row => [row.profile, row.verdict, row.expired]),
    [["a-clean", "clean", []], ["b-review", "review-due", ["old"]], ["c-blocked", "blocked", ["old"]]]);
  assert.deepEqual([all.verdict, all.totals.verdicts, all.totals.profiles],
    ["blocked", { clean: 1, "review-due": 1, blocked: 1 }, 3]);
  assert.equal(summarize(profiles.slice(0, 2)).verdict, "review-due");
  assert.equal(summarize(profiles.slice(0, 1)).verdict, "clean");
});

test("the summary refuses outside the test profile and also while F14 is enabled", () => {
  const file = new URL("../src/retention-matrix.js", import.meta.url).href;
  const body = `const { summarizeComplianceRetentionMatrix: run } = await import(${JSON.stringify(file)});
    const input = process.argv[1] === "valid"
      ? { now: 1n, probes: [], profiles: [{ id: "p", source: undefined, acceptance: [], retention: [] }] } : undefined;
    console.log("verdict:" + run(input).verdict);`;
  const child = (environment: Record<string, string>, mode: string) =>
    spawnSync(process.execPath, ["--input-type=module", "-e", body, mode], { env: environment, encoding: "utf8" });
  const fenced: Record<string, string>[] = [{ BARK_FRONTIER_PROFILE: "devnet" }, { BARK_FRONTIER_PROFILE: "localnet" },
    { BARK_FRONTIER_PROFILE: "test", BARK_FRONTIER_F14: "test" }];
  for (const environment of fenced) {
    // Even undefined input reaches the fence first, so no input error can mask the refusal.
    const run = child(environment, "absent");
    assert.notEqual(run.status, 0);
    assert.match(run.stderr, /OwnerDecisionPending/);
    assert.doesNotMatch(run.stderr, /compliance-matrix-input-invalid/);
    assert.doesNotMatch(run.stdout, /verdict:/);
  }
  const allowed = child({ BARK_FRONTIER_PROFILE: "test" }, "valid");
  assert.equal(allowed.status, 0, allowed.stderr);
  assert.equal(allowed.stdout.trim(), "verdict:blocked");
});
