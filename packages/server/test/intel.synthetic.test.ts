import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { hashKey, KeyStore, type Scope } from "@bark/auth";
import { INTEL_ROUTES, matchRoute, encodeCursor } from "@bark/api";
import { evidence, holderDistribution, loadFreshnessPolicy, serializeBundle, isComplete, type Evidence, type DeveloperLaunch } from "@bark/evidence";
import { FileEventStore } from "@bark/runner";
import { createServer } from "../src/server.js";
import { amount, creator, mint, now, total, chain, at, context, event, events, projection, reader, options, holderRows } from "./fixtures/intel.synthetic.js";

function observed<T>(value: Evidence<T>): T {
  assert.equal(value.state, "observed");
  return value.value;
}
function neutral(value: unknown): void {
  assert.doesNotMatch(JSON.stringify(value, (_, v: unknown) => typeof v === "bigint" ? v.toString() : v),
    /safe|clean|trusted|scam/i);
}

test("projected launch history is address and commitment scoped, newest first by launch time", () => {
  const r = reader();
  const latest = observed(r.history(creator, now));
  assert.deepEqual(latest.map(row => row.projectId), ["later", "current", "latest"]);
  const extended = observed(reader({historyMaximum: 6}).history(creator, now));
  assert.deepEqual(extended.map(row => row.projectId), ["later", "current", "latest", "recent", "old", "oldest"]);
  assert.deepEqual(observed(reader({commitment: "confirmed"}).history(creator, now)).map(row => row.projectId), ["confirmed"]);
  assert.deepEqual(observed(reader({chain: "solana-devnet"}).history(creator, now)).map(row => row.projectId), ["different-chain"]);
  assert.equal(r.history("synthetic-absent-address", now).state, "unknown");
  assert.equal(r.history("synthetic-absent-address", now).value, null);
  assert.equal(r.history(creator, now).coverage.total, null);
  assert.throws(() => reader({historyMaximum: 0}), /maximum/);
  assert.throws(() => reader({historyMaximum: 201}), /maximum/);
  neutral(latest);
});

test("token history is strictly prior to the target launch and outcomes preserve independent source states", () => {
  const bundle = reader().token(mint, now);
  const history = bundle.entries.find(e => e.method === "projection.developerHistory")!;
  const prior = observed(history) as readonly DeveloperLaunch[];
  assert.deepEqual(prior.map(row => row.projectId), ["latest", "recent", "old"]);
  assert.equal(observed(prior[0]!.graduated), true);
  assert.equal(prior[0]!.abandoned.state, "unknown", "different commitment lifecycle record is not reused");
  assert.equal(prior[0]!.lastObservedActivity.state, "unknown");
  assert.equal(observed(prior[1]!.abandoned), true);
  assert.equal(prior[1]!.graduated.state, "unknown");
  assert.equal(observed(prior[1]!.lastObservedActivity), now - 100 + 17);
  assert.equal(prior[2]!.abandoned.state, "unknown");
  assert.equal(prior[2]!.graduated.value, null);
  const unknown = reader().token("synthetic-mint-no-launch", now).entries.find(e => e.method === history.method)!;
  assert.equal(unknown.state, "unknown");
  neutral(bundle);
});

test("only explicit launch observations establish attribution; conflicts refuse projection", () => {
  const p = projection();
  assert.equal(p.projects.get("no-launch")!.finalized.launch.status, "unknown");
  assert.throws(() => projection([...events, event("current", 20, {type: "launch", creatorAddress: "synthetic-creator-b"})]),
    /Conflicting launch observation/);
  const prior = observed(reader().history(creator, now));
  assert.equal(prior[0]!.launch.state, "observed");
  assert.equal(prior[0]!.launch.observedAt, now - 50);
});

test("holder distribution partitions exact bigint base units with all five labelled exclusions", () => {
  const result = reader().holders(mint, now);
  const data = observed(result);
  assert.equal(data.population, "token-accounts");
  assert.equal(data.truncated, true);
  assert.deepEqual(result.coverage, {examined: 6, total: null});
  assert.equal(isComplete(result.coverage), false);
  assert.equal(data.observedSupply, amount + 45n);
  assert.equal(observed(data.totalSupply), total);
  assert.deepEqual(data.observedShare, {numerator: amount + 45n, denominator: total});
  assert.deepEqual(data.exclusions.map(g => [g.classification, g.amount]), [
    ["curve", amount], ["pool", 11n], ["burn", 7n], ["team-vesting", 5n], ["known-program-account", 3n],
  ]);
  assert.equal(data.exclusions.reduce((sum, g) => sum + g.amount, 0n) + data.remainingObservedAmount, data.observedSupply);
  assert.deepEqual(data.remainingObservedShare, {numerator: 19n, denominator: total});
  assert.deepEqual(data.accounts[0]!.share, {numerator: amount, denominator: total});
  assert.equal(data.accounts.find(row => row.address === "synthetic-account-other")!.exclusion.state, "unknown");
  assert.equal(data.accounts[0]!.owner, null);
  assert.deepEqual(result.freshness, {ageSeconds: 50, state: "stale", limitSeconds: 30});
  neutral(result);
});

test("truncation does not become complete when all supply is observed or coverage is asserted equal", () => {
  const original = projection().projects.get("current")!.finalized.holderSnapshot;
  assert.equal(original.status, "observed");
  const fact = original.value;
  assert.equal(fact.totalSupply.status, "observed");
  const all = {...original, value: {...fact, totalSupply: {...fact.totalSupply, value: fact.observedSupply}}};
  const capped = holderDistribution(all, {totalAccounts: 6});
  assert.equal(isComplete(capped.coverage), false);
  assert.deepEqual(observed(capped).observedShare, {numerator: fact.observedSupply, denominator: fact.observedSupply});
  assert.deepEqual(holderDistribution(all, {totalAccounts: 8}).coverage, {examined: 6, total: 8});
  assert.throws(() => holderDistribution(all, {totalAccounts: 5}), /coverage|total/);
  const complete = holderDistribution({...all, value: {...all.value, truncated: false}}, {totalAccounts: 6});
  assert.equal(isComplete(complete.coverage), true);
  assert.equal(observed(complete).truncated, false);
});

test("AUD-131 regression: new distribution rejects impossible totals before applying exclusions", () => {
  const input = projection().projects.get("current")!.finalized.holderSnapshot;
  assert.equal(input.status, "observed");
  assert.equal(input.value.totalSupply.status, "observed");
  const invalid = {...input, value: {...input.value, totalSupply: {...input.value.totalSupply, value: 45n}}};
  assert.throws(() => holderDistribution(invalid, options().holders!.get(mint)), /totals/);
  const rows = [...events.filter(row => row.payload.type !== "holders"),
    event("current", 20, {type: "holders", snapshotReference: "synthetic-snapshot", accounts: holderRows, totalSupply: "45"})];
  const rejected = reader({projection: projection(rows)}).holders(mint, now);
  assert.equal(rejected.state, "unavailable");
  assert.equal(rejected.value, null);
  const mismatch = {...input, value: {...input.value, observedSupply: 1n}};
  assert.throws(() => holderDistribution(mismatch), /totals/);
});

test("unknown or zero denominator does not turn shares into numeric zero; classifications are snapshot-specific", () => {
  const input = projection().projects.get("current")!.finalized.holderSnapshot;
  assert.equal(input.status, "observed");
  const unknown = {...input, value: {...input.value, totalSupply: {status: "unknown", commitment: "finalized", source: null, observedAt: null} as const}};
  const data = observed(holderDistribution(unknown));
  assert.equal(data.totalSupply.state, "unknown");
  assert.equal(data.observedShare, null);
  assert.ok(data.accounts.every(row => row.share === null));
  const rows = [...events.filter(row => row.payload.type !== "holders"),
    event("current", 20, {type: "holders", snapshotReference: "synthetic-new-snapshot", accounts: holderRows})];
  const newer = observed(reader({projection: projection(rows)}).holders(mint, now));
  assert.equal(newer.remainingObservedAmount, newer.observedSupply);
  assert.ok(newer.accounts.every(a => a.exclusion.state === "unknown"));
  const zero = projection([event("empty", 1, {type: "holders", snapshotReference: "synthetic-empty", totalSupply: "0", accounts: []})]);
  const empty = observed(reader({projection: zero}).holders("synthetic-mint-empty", now));
  assert.equal(observed(empty.totalSupply), 0n);
  assert.equal(empty.observedShare, null);
  assert.equal(empty.truncated, true);
});

test("token bundle uses risk contributions and projected venue facts with benchmark limitations and no verdict", () => {
  const r = reader();
  const bundle = r.token(mint, now);
  assert.deepEqual(bundle.entries.map(e => e.method), ["market-intel.assessRisk", "projection.holderDistribution",
    "projection.developerHistory", "projection.venueFacts"]);
  for (const entry of bundle.entries) {
    assert.deepEqual(entry.modelCard?.labels, {total: 282, rug: 213, unclear: 47, survivor: 22});
    assert.equal(entry.modelCard?.heldOutValidated, false);
  }
  assert.deepEqual(observed(bundle.entries[0]!), [{id: "liquidity", severity: 0.5, weight: 0.15}]);
  const venue = observed(bundle.entries[3]!) as Record<string, Evidence<unknown>>;
  assert.equal(observed(venue.pool!), "synthetic-pool-current");
  assert.equal(venue.swapState!.state, "unknown");
  assert.equal(bundle.grade.freshness[1]!.ageSeconds, 50);
  assert.match(serializeBundle(bundle), /9007199254740993/);
  neutral(bundle);
  neutral(JSON.parse(serializeBundle(bundle)));
  assert.ok(r.token("synthetic-missing", now).entries.every(e => e.state === "unknown"));
});

test("freshness config has unresolved PREFERRED thresholds and age is independent of cutoff", () => {
  const policy = loadFreshnessPolicy();
  assert.equal(policy.status, "PREFERRED planning values, not final");
  assert.ok(Object.values(policy.freshnessSeconds).every(limit => limit === null));
  assert.deepEqual(reader({freshnessPolicy: policy}).holders(mint, now).freshness,
    {ageSeconds: 50, limitSeconds: null, state: "unknown"});
  assert.deepEqual(reader().holders(mint, now - 51).freshness, {ageSeconds: null, limitSeconds: 30, state: "unknown"});
  assert.deepEqual(reader().holders(mint, now - 20).freshness, {ageSeconds: 30, limitSeconds: 30, state: "fresh"});
  assert.throws(() => reader({freshnessPolicy: {...policy, freshnessSeconds: {"projection.holderDistribution": -1}}}), /policy/);
});

const readCredential = "bk_" + "synthetic-intel-read-fixture-only";
const tradeCredential = "bk_" + "synthetic-intel-trade-fixture-only";
function key(credential: string, scope: Scope) {
  return {id: "synthetic-" + scope, prefix: "bk_synthetic", hash: hashKey(credential),
    scopes: [scope], label: "inert fixture", createdAt: now, expiresAt: null};
}
function harness(t: TestContext, configured = true) {
  const dir = mkdtempSync(join(tmpdir(), "bark-intel-"));
  t.after(() => rmSync(dir, {recursive: true, force: true}));
  const server = createServer({
    store: new FileEventStore(join(dir, "events.synthetic.jsonl")), now: () => now,
    keys: new KeyStore([key(readCredential, "read"), key(tradeCredential, "trade")]),
    intel: configured ? {reader: reader({historyMaximum: 6})} : undefined,
  });
  return (url: string, credential: string | null = readCredential) => {
    let status = 0;
    let body: any;
    let headers: Record<string, string> = {};
    const res = Object.assign(new EventEmitter(), {
      headersSent: false,
      writeHead(code: number, values: Record<string, string>) { status = code; headers = values; res.headersSent = true; },
      end(payload: string) { body = JSON.parse(payload); res.emit("finish"); res.emit("close"); },
      destroy() { res.emit("close"); },
    });
    server.emit("request", {method: "GET", url, headers: credential === null ? {} : {authorization: "Bearer " + credential}}, res);
    neutral(body);
    return {status, body, headers};
  };
}
const historyPath = "/intel/creators/" + creator + "/history";
const holderPath = "/intel/tokens/" + mint + "/holders";
const bundlePath = "/intel/tokens/" + mint + "/evidence";

test("intelligence routes have exact read scope and unconfigured reader is distinct from missing observations", t => {
  assert.equal(INTEL_ROUTES.length, 3);
  const get = harness(t);
  const absent = harness(t, false);
  for (const path of [historyPath, holderPath, bundlePath]) {
    assert.equal(matchRoute("GET", path)!.route.intelScope, "read");
    assert.equal(matchRoute("POST", path), null);
    assert.equal(get(path, null).status, 401);
    assert.equal(get(path, tradeCredential).status, 401);
    assert.equal(absent(path).status, 501);
    assert.equal(get(path).status, 200);
    assert.equal(get(path).headers["cache-control"], "no-store");
  }
  const missing = get("/intel/creators/synthetic-absent/history");
  assert.equal(missing.status, 200);
  assert.equal(missing.body.history.state, "unknown");
  assert.equal(missing.body.history.value, null);
});

test("history pagination is address-scoped, bounded and ordered without expanding source coverage", t => {
  const get = harness(t);
  const first = get(historyPath + "?limit=2");
  assert.equal(first.status, 200);
  assert.deepEqual(first.body.history.value.map((r: {projectId: string}) => r.projectId), ["later", "current"]);
  assert.deepEqual(first.body.history.coverage, {examined: 6, total: null});
  const next = first.body.page.nextCursor;
  assert.ok(next);
  const second = get(historyPath + "?limit=2&cursor=" + next);
  assert.deepEqual(second.body.history.value.map((r: {projectId: string}) => r.projectId), ["latest", "recent"]);
  assert.equal(get("/intel/creators/synthetic-creator-b/history?cursor=" + next).status, 400);
  assert.equal(get(holderPath + "?cursor=" + next).status, 400);
  assert.equal(get(historyPath + "?limit=7").status, 400);
  assert.equal(get(historyPath + "?limit=1&limit=2").status, 400);
  assert.equal(get(historyPath + "?chain=solana-devnet").status, 400);
  assert.equal(get(historyPath + "?cursor=" + encodeCursor("nonexistent", JSON.stringify(["/intel/creators/:address/history", chain, "finalized", creator]))).status, 400);
});

test("holder pagination preserves full snapshot counts, exclusions, stale age and exact decimal fractions", t => {
  const get = harness(t);
  const first = get(holderPath + "?limit=2");
  assert.equal(first.status, 200);
  const {holders, page} = first.body;
  assert.equal(holders.value.accounts.length, 2);
  assert.equal(holders.value.truncated, true);
  assert.deepEqual(holders.coverage, {examined: 6, total: null});
  assert.deepEqual(holders.freshness, {ageSeconds: 50, state: "stale", limitSeconds: 30});
  assert.deepEqual(holders.value.accounts[0].share, {numerator: amount.toString(), denominator: total.toString()});
  assert.equal(holders.value.exclusions.length, 5);
  const second = get(holderPath + "?limit=2&cursor=" + page.nextCursor);
  assert.equal(second.status, 200);
  assert.notEqual(second.body.holders.value.accounts[0].address, holders.value.accounts[0].address);
  assert.deepEqual(second.body.holders.coverage, holders.coverage);
  assert.equal(second.body.holders.value.observedSupply, holders.value.observedSupply);
});

test("bundle pages use the existing evidence layer and recompute matching grade indices", t => {
  const get = harness(t);
  const first = get(bundlePath + "?limit=2");
  assert.equal(first.status, 200);
  const bundle = first.body.bundle;
  assert.equal(bundle.entries.length, 2);
  assert.deepEqual(bundle.grade.method.map((m: {index: number}) => m.index), [0, 1]);
  assert.equal(bundle.entries[0].modelCard.heldOutValidated, false);
  const next = get(bundlePath + "?limit=2&cursor=" + first.body.page.nextCursor);
  assert.equal(next.status, 200);
  assert.deepEqual(next.body.bundle.entries.map((e: {method: string}) => e.method), ["projection.developerHistory", "projection.venueFacts"]);
  assert.equal(next.body.page.nextCursor, null);
  assert.deepEqual(next.body.bundle.grade.method.map((m: {index: number}) => m.index), [0, 1]);
});

test("every new output suppresses disallowed verdict terms, including supplied identifiers and source text", t => {
  const get = harness(t);
  for (const word of ["safe", "clean", "trusted", "scam", "verified safe"]) {
    for (const path of ["/intel/creators/" + encodeURIComponent(word) + "/history",
      "/intel/tokens/" + encodeURIComponent(word) + "/evidence", "/intel/tokens/" + encodeURIComponent(word) + "/holders"]) {
      assert.equal(get(path).status, 400);
    }
    const risk = evidence("risk", "synthetic.risk", {state: "observed", value: word}, {...context, source: word});
    assert.equal(risk.state, "unavailable");
    neutral(risk);
  }
});

test("new read paths suppress unqualified lifecycle and exclusion predictions and retain rejected observation age", () => {
  const opts = options();
  const lifecycle = new Map(opts.lifecycle);
  const prior = lifecycle.get("recent")!;
  lifecycle.set("recent", {...prior, state: {...prior.state, kind: "prediction", state: "observed",
    value: "abandoned", horizonSeconds: 60, calibrationReference: "synthetic-reference"}});
  const holder = opts.holders!.get(mint)!;
  const exclusions = new Map(holder.exclusions);
  const entry = exclusions.get("synthetic-account-curve")!;
  exclusions.set("synthetic-account-curve", {...entry, kind: "prediction", state: "observed",
    value: "curve", horizonSeconds: 60, calibrationReference: "synthetic-reference"});
  const r = reader({lifecycle, holders: new Map([[mint, {...holder, exclusions}]])});
  const history = observed(r.token(mint, now).entries[2]!) as readonly DeveloperLaunch[];
  assert.equal(history.find(p => p.projectId === "recent")!.abandoned.state, "unavailable");
  const distribution = observed(r.holders(mint, now));
  assert.equal(distribution.accounts[0]!.exclusion.state, "unavailable");
  assert.equal(distribution.remainingObservedAmount, amount + 19n);
  const rows = [...events.filter(row => row.payload.type !== "holders"),
    event("current", 20, {type: "holders", snapshotReference: "synthetic-snapshot", accounts: holderRows, totalSupply: "45"})];
  const invalid = reader({projection: projection(rows)}).holders(mint, now);
  assert.equal(invalid.state, "unavailable");
  assert.deepEqual(invalid.freshness, {ageSeconds: 50, state: "stale", limitSeconds: 30});
});

test("direct snapshot reads support explicit age, while absent clocks and future observations remain unknown", () => {
  const snapshot = projection().projects.get("current")!.finalized.holderSnapshot;
  const policy = options().freshnessPolicy!;
  assert.equal(holderDistribution(snapshot).freshness.ageSeconds, null);
  assert.deepEqual(holderDistribution(snapshot, {}, now, policy).freshness,
    {ageSeconds: 50, limitSeconds: 30, state: "stale"});
  assert.equal(holderDistribution(snapshot, {}, now - 51, policy).freshness.ageSeconds, null);
  assert.equal(snapshot.status, "observed");
  const mismatched = {...snapshot, value: {...snapshot.value, totalSupply: {...snapshot.value.totalSupply, commitment: "confirmed" as const}}};
  assert.throws(() => holderDistribution(mismatched), /commitment/);
});

test("production/public intelligence input is not enabled by the synthetic read contract", () => {
  const p = projection();
  assert.throws(() => reader({projection: {...p, synthetic: false as unknown as true}}), /synthetic/);
});

test.todo("FRONTIER-WORK F14 / Q05/Q09: qualify public developer history and provider-backed attribution before enabling non-synthetic reads");

test("independent intelligence replays produce identical bundle digests at a fixed read clock", () => {
  const digest = (rows: typeof events | readonly (typeof events)[number][]) =>
    createHash("sha256").update(serializeBundle(reader({projection: projection(rows)}).token(mint, now))).digest("hex");
  const first = digest(structuredClone(events));
  assert.equal(digest(structuredClone(events)), first);
  assert.equal(digest([...events].reverse()), first);
  // A changed read clock changes age metadata, not the captured observation.
  const r = reader();
  assert.notEqual(serializeBundle(r.token(mint, now + 1)), serializeBundle(r.token(mint, now)));
  assert.equal(r.holders(mint, now + 1).observedAt, r.holders(mint, now).observedAt);
});
