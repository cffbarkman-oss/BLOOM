import assert from "node:assert/strict";
import test from "node:test";
import fc from "fast-check";
import {
  adaptBeliefSplit, adaptBelieveMarket, adaptBundles, adaptConcentration, adaptDeveloperHistory,
  adaptFlow, adaptFullHolders, adaptFundingClusters, adaptHistoricalLabel, adaptHolderSnapshot,
  adaptLabel, adaptLabelProgress, adaptLabelResolution, adaptLookalikes, adaptOrigin,
  adaptPageConcentration, adaptPageRisks, adaptSentiment, adaptTokenPage, adaptTokenRisk,
  adaptTradeMetrics, adaptWalletAttribution, createEvidenceBundle, evidence, isComplete,
  renderPlain, serializeBundle, type Context, type Evidence, type Input, type PageFieldContext,
  type LensStackOutput, type WashDetectorOutput, type UpstreamGradeOutput,
} from "../src/index.js";
import { marketFixture as m } from "./fixtures/market-intel.synthetic.js";
import { labelsTokenpageFixture as l } from "./fixtures/labels-tokenpage.synthetic.js";
import { developerFixture as d } from "./fixtures/developer-bundle.synthetic.js";
import { FakeAstraSolClient } from "./fixtures/astrasol.synthetic.js";
import { renderFixture } from "./fixtures/render.synthetic.js";

const observed = <T>(value: T): Input<T> => ({state: "observed", value});
const params = (seed: number) => ({seed, numRuns: 200});
const count = fc.nat({max: 1_000});
const amount = fc.bigInt({min: 0n, max: (1n << 80n) - 1n});
const text = count.map(i => "synthetic-" + i);
const state = fc.constantFrom("unknown" as const, "unavailable" as const, "observed" as const);
const input = <T>(status: Input<T>["state"], value: T): Input<T> =>
  status === "observed" ? observed(value) : {state: status};
const context = fc.record({
  source: text, observedAt: count,
  coverage: fc.tuple(count, fc.option(count, {nil: null})).map(([examined, extra]) =>
    ({examined, total: extra === null ? null : examined + extra})),
  confidence: fc.constant(null),
}) satisfies fc.Arbitrary<Context>;

function valueOf<T>(entry: Evidence<T>): T {
  assert.equal(entry.state, "observed");
  return entry.value;
}
function assertMetadata(entry: Evidence<unknown>, ctx: Context): void {
  assert.equal(entry.source, ctx.source);
  assert.equal(entry.observedAt, ctx.observedAt);
  assert.deepEqual(entry.coverage, ctx.coverage);
  assert.equal(entry.modelCard?.detector, entry.method);
  assert.ok(Object.isFrozen(entry));
  assert.ok(Object.isFrozen(entry.coverage));
}
function assertPublished(entries: readonly Evidence<unknown>[], now: number): void {
  const bundle = createEvidenceBundle(m.subject, entries, now);
  for (const output of [serializeBundle(bundle), renderPlain(bundle)]) {
    assert.doesNotMatch(output, /safe|clean|trusted|scam/i);
  }
  assert.equal(bundle.entries.length, entries.length);
  for (const [index, entry] of entries.entries()) {
    assert.equal(bundle.grade.method[index]?.source, entry.source);
    assert.equal(bundle.grade.freshness[index]?.observedAt, entry.observedAt);
    assert.deepEqual(bundle.grade.coverage[index]?.counts, entry.coverage);
  }
}

test("typed market-intel adapters preserve the observation state, source metadata and published limitations", () => {
  fc.assert(fc.property(context, state, (ctx, status) => {
    // All these methods carry the caller's context; coverage-specialized adapters are tested below.
    const entries = [
      adaptTokenRisk(input(status, m.risk), ctx),
      adaptBundles(input(status, m.bundles), ctx),
      adaptFundingClusters(input(status, m.clusters), ctx),
      adaptTradeMetrics(input(status, m.metrics), ctx),
      adaptLookalikes(input(status, m.lookalikes), ctx),
      adaptSentiment(input(status, m.sentiment), ctx),
      adaptBeliefSplit(input(status, m.belief), ctx),
      adaptConcentration(input(status, m.concentration), ctx),
    ];
    for (const entry of entries) {
      assert.equal(entry.state, status);
      assertMetadata(entry, ctx);
      assert.equal(entry.modelCard?.heldOutValidated, false);
      if (status !== "observed") {
        assert.equal(entry.value, null);
        assert.equal(entry.confidence, null);
      }
    }
    assertPublished(entries, ctx.observedAt! + 1);
  }), params(511101));
});

test("specialized holder, concentration and origin coverage is complete only for a qualified population count", () => {
  fc.assert(fc.property(count, fc.option(count, {nil: null}), fc.boolean(), (examined, total, partial) => {
    const ctx = {...m.context, coverage: {examined: 0, total}};
    const expected = {examined, total: total !== null && (partial ? total > examined : total >= examined) ? total : null};
    const snapshot = {...m.snapshot, coveredAccounts: examined, truncated: partial};
    const entries = [
      adaptHolderSnapshot(observed(snapshot), ctx),
      adaptFullHolders(observed({...m.fullHolders, accountsScanned: examined, skipped: partial ? 1 : 0}), ctx),
      adaptConcentration(observed(m.concentration), ctx, snapshot),
      adaptOrigin(observed({...m.origin, signaturesWalked: examined, reachedEnd: !partial}), ctx),
    ];
    // The upstream scan reports its skip and truncation flags; no population completeness is inferred from balance totals.
    for (const entry of entries) {
      assert.equal(entry.state, "observed");
      assertMetadata(entry, {...ctx, coverage: expected});
      assert.equal(isComplete(entry.coverage), !partial && total !== null && total > 0 && total === examined);
    }
    assertPublished(entries, m.asOf);
    for (const missing of ["unknown", "unavailable"] as const) {
      assertMetadata(adaptHolderSnapshot({state: missing}, ctx), ctx);
      assertMetadata(adaptFullHolders({state: missing}, ctx), ctx);
      assertMetadata(adaptOrigin({state: missing}, ctx), ctx);
    }
  // The seed never draws an empty population, so it is pinned as an example.
  }), {...params(511102), examples: [[0, 0, false]]});
});

test("legacy holder adapter: exact amounts, detached token-account identity", () => {
  fc.assert(fc.property(amount, fc.boolean(), (units, hasIdentity) => {
    const balance = {owner: "synthetic-account", amount: units, ...(hasIdentity ? {identity: "token-account" as const} : {})};
    const snapshot = {...m.snapshot, balances: [balance], observedSupply: units, totalSupply: units};
    const entry = adaptHolderSnapshot(observed(snapshot), m.context);
    const result = valueOf(entry);
    assert.deepEqual(result.balances, [{owner: balance.owner, amount: units, identity: hasIdentity ? "token-account" : "owner"}]);
    balance.amount = units + 1n;
    assert.equal(result.balances[0]?.amount, units);
    assert.equal(result.observedSupply, units);
    assert.equal(result.totalSupply, units);
  }), params(511103));
});

test("risk adapters retain only individual permitted contributions, including genuine zero", () => {
  const ids = ["holder-concentration", "bundled-entry", "liquidity", "holder-base", "age", "creator-history", "developer-history"] as const;
  fc.assert(fc.property(fc.uniqueArray(fc.constantFrom(...ids), {maxLength: ids.length}), count, (selected, n) => {
    const factors = selected.map(id => ({...m.risk.factors[0]!, id, severity: n / 1_000}));
    const upstream = {...m.risk, factors};
    const result = adaptTokenRisk(observed(upstream), m.context);
    const expected = factors.filter(f => !["creator-history", "developer-history"].includes(f.id))
      .map(({id, severity, weight}) => ({id, severity, weight}));
    assert.deepEqual(result.value, expected.length ? expected : null);
    const page = adaptPageRisks(observed(selected.map(id => ({...l.risk, id}))), l.context);
    assert.deepEqual(page.value, expected.length ? expected.map(({id}) =>
      ({id, severity: l.risk.severity, reference: l.risk.evidence})) : null);
  }), params(511104));
});

test("sentiment, origin and belief adapters distinguish empty measurements from observed absence of participants", () => {
  fc.assert(fc.property(count, count, fc.boolean(), (believers, doubters, hasPrograms) => {
    const total = believers + doubters;
    // Supply the upstream summary rather than recalculate a published score.
    const beliefPct = total === 0 ? null : believers / total * 100;
    const summary = {synthetic: true, believers, doubters, total, beliefPct};
    assert.deepEqual(valueOf(adaptBeliefSplit(observed(summary), m.context)),
      {believers, doubters, total, beliefPct});
    const sentiment = adaptSentiment(observed({...m.emptySentiment, posts: total, authors: total}), m.context);
    if (total === 0) {
      assert.equal(sentiment.state, "unknown");
      assert.equal(sentiment.confidence, null);
    } else {
      assert.equal(valueOf(sentiment).authors, total);
      assert.deepEqual(sentiment.confidence, {basis: "source-reported", score: 0});
    }
    const origin = valueOf(adaptOrigin(observed({...m.origin, programs: hasPrograms ? m.origin.programs : []}), m.context));
    assert.deepEqual(origin.programs, hasPrograms ? m.origin.programs : null);
  }), params(511105));
});

test("label and history-of-labelling adapters use source timestamps and individual claim confidence", () => {
  fc.assert(fc.property(context, count, count, fc.option(text, {nil: undefined}), (ctx, at, score, reference) => {
    const label = {...l.label, observedAt: at, confidence: score / 1_000, evidence: reference};
    const entry = adaptLabel(observed(label), ctx);
    const value = valueOf(entry);
    assert.equal(entry.observedAt, at);
    assert.equal(entry.source, label.source);
    assert.deepEqual(entry.confidence, {basis: "source-reported", score: label.confidence});
    assert.equal(value.reference, reference ?? null);
    assert.equal(value.sourceConfidence, label.confidence);
    const resolved = adaptLabelResolution(observed({...l.resolution, best: label}), ctx);
    assert.deepEqual(valueOf(resolved).selectedClaim, value);
    assert.equal(resolved.observedAt, at);
    assert.deepEqual(resolved.confidence, entry.confidence);
    const historical = adaptHistoricalLabel(observed({...l.historicalLabel, labelledAt: new Date(at * 1_000).toISOString()}), ctx);
    assert.equal(historical.observedAt, at);
    assert.equal(historical.source, l.historicalLabel.verifier);
    const progress = adaptLabelProgress(observed({...l.labelProgress, labelled: at, target: at + score, remaining: score}), ctx);
    assertMetadata(progress, ctx);
    assert.equal(valueOf(progress).remaining, score);
    for (const missing of ["unknown", "unavailable"] as const) {
      for (const item of [adaptLabel({state: missing}, ctx), adaptLabelResolution({state: missing}, ctx),
        adaptHistoricalLabel({state: missing}, ctx), adaptLabelProgress({state: missing}, ctx)]) {
        assert.equal(item.state, missing);
        assert.equal(item.value, null);
        assertMetadata(item, ctx);
      }
    }
    assertPublished([entry, resolved, historical, progress], Math.max(at, ctx.observedAt!));
  }), params(511106));
});

test("tokenpage composition takes each section's independent provenance instead of defaults or composition time", () => {
  const field = fc.tuple(state, context).map(([status, ctx]): PageFieldContext =>
    status === "observed" ? {state: status, context: ctx} : {state: status});
  fc.assert(fc.property(state, field, field, field, count, (pageState, flow, concentration, risks, generatedAt) => {
    const entries = adaptTokenPage(input(pageState, {...l.page, generatedAt}), {flow, concentration, risks});
    for (const [entry, attested] of [[entries.flow, flow], [entries.concentration, concentration], [entries.risks, risks]] as const) {
      assert.equal(entry.state, pageState === "observed" ? attested.state : pageState);
      if (attested.state === "observed") assertMetadata(entry, attested.context);
      else {
        assert.equal(entry.observedAt, null);
        assert.equal(entry.source, null);
        assert.deepEqual(entry.coverage, {examined: null, total: null});
      }
      if (entry.state !== "observed") assert.equal(entry.value, null);
    }
    assertPublished(Object.values(entries), generatedAt);
  }), params(511107));
});

test("tokenpage adapters: exact fields and missing observations", () => {
  fc.assert(fc.property(context, state, amount, count, fc.option(count, {nil: null}), (ctx, status, units, holders, volume) => {
    const flow = adaptFlow(input(status, {...l.flow, lateBuyerNetLamports: -units, earlyBuyerNetLamports: units}), ctx);
    const concentration = adaptPageConcentration(input(status, {...l.concentration, holders}), ctx);
    const summary = {...l.believe.marketSummary, volume24hUsd: volume};
    const market = adaptBelieveMarket(input(status, {...l.believe, marketSummary: summary}), ctx);
    for (const entry of [flow, concentration, market]) {
      assertMetadata(entry, ctx);
      assert.equal(entry.state, status);
      if (status !== "observed") assert.equal(entry.value, null);
    }
    if (status === "observed") {
      assert.equal(valueOf(flow).lateBuyerNetLamports, -units);
      assert.equal(valueOf(flow).earlyBuyerNetLamports, units);
      assert.equal(valueOf(concentration).holders, holders);
      assert.deepEqual(valueOf(market).market, summary);
    }
  }), params(511108));
});

test("legacy developer history applies strict cutoff, distinct project identity and bounded newest-first display", () => {
  const launches = fc.array(fc.record({
    createdAt: count.map(at => at * 1_000),
    peakMarketCap: amount, graduated: fc.option(fc.boolean(), {nil: undefined}),
  }), {maxLength: 15});
  fc.assert(fc.property(launches, count, (raw, before) => {
    const records = raw.map((item, index) => ({synthetic: true as const, mint: "synthetic-mint-" + index,
      ...item, currentMarketCap: 0n}));
    const scope = {before, currentMint: "synthetic-mint-0"};
    const ctx = {...d.historyContext, coverage: {examined: records.length, total: records.length}};
    const eligible = records.filter(r => r.mint !== scope.currentMint && r.createdAt < before * 1_000);
    const expected = [...eligible].sort((a, b) => b.createdAt - a.createdAt || (a.mint < b.mint ? -1 : a.mint > b.mint ? 1 : 0)).slice(0, 3);
    const result = adaptDeveloperHistory(observed(records), scope, ctx);
    assert.equal(result.state, expected.length ? "observed" : "unknown");
    assert.deepEqual(result.coverage, {examined: expected.length, total: records.length});
    if (expected.length) {
      assert.deepEqual(valueOf(result).map(row => [row.mint, row.createdAt, row.peakMarketCap, row.graduated]),
        expected.map(row => [row.mint, row.createdAt / 1_000, row.peakMarketCap, row.graduated ?? null]));
      const duplicated = [...records, expected[0]!];
      assert.equal(adaptDeveloperHistory(observed(duplicated), scope, ctx).state, "unavailable");
    }
    assert.deepEqual(adaptDeveloperHistory(observed([...records].reverse()), scope, ctx), result);
    assert.throws(() => adaptDeveloperHistory(observed(records), {...scope, before: -before - 1}, ctx), /cutoff/);
    assert.equal(adaptDeveloperHistory(observed([...records, {...records[0], mint: "synthetic-no-time",
      currentMarketCap: 0n, peakMarketCap: 0n, createdAt: NaN}]), scope, ctx).state, "unavailable");
  }), params(511109));
});

test("wallet attribution retains only explicit supplied claim and requires independent confidence", () => {
  fc.assert(fc.property(context, state, count, text, (ctx, status, confidence, reference) => {
    const claim = {...d.claim, reference};
    const missingConfidence = adaptWalletAttribution(input(status, claim), ctx);
    assert.equal(missingConfidence.state, status === "observed" ? "unknown" : status);
    assert.equal(missingConfidence.value, null);
    const qualified = adaptWalletAttribution(input(status, claim), {...ctx, confidence: {basis: "source-reported", score: confidence / 1_000}});
    assert.equal(qualified.state, status);
    assertMetadata(qualified, ctx);
    if (status === "observed") assert.deepEqual(valueOf(qualified),
      {wallet: claim.wallet, personReference: claim.personReference, reference});
    else assert.equal(qualified.confidence, null);
  }), params(511110));
});

test("local AstraSol interface preserves distinct states and returns detached synthetic snapshots", async () => {
  await fc.assert(fc.asyncProperty(state, amount, context, async (status, units, ctx) => {
    const readings = [evidence("fact", "synthetic-observation", observed(units), ctx)];
    const fake = new FakeAstraSolClient(input(status, readings));
    const subject = {...renderFixture.subject};
    const first = await fake.read(subject);
    const second = await fake.read(subject);
    assert.deepEqual(first, second);
    assert.equal(first.state, status);
    assert.deepEqual(fake.requests, [subject, subject]);
    assert.notEqual(fake.requests[0], subject);
    if (first.state === "observed" && second.state === "observed") {
      assert.equal(first.value[0]?.value, units);
      assert.notEqual(first.value, second.value);
      assert.notEqual(first.value[0], readings[0]);
    }
  }), params(511111));
});

// These pending ports have no runtime implementation; compile-time checks pin the
// impossible observed value type rather than inventing behavior for the TODO interfaces.
type ObservedValue<P extends {observation: Input<unknown>}> =
  Extract<P["observation"], {state: "observed"}>["value"];
type IsNever<T> = [T] extends [never] ? true : false;
test("pending wash, lens and upstream grade interfaces cannot supply observed values", () => {
  const wash: IsNever<ObservedValue<WashDetectorOutput>> = true;
  const lens: IsNever<ObservedValue<LensStackOutput>> = true;
  const grade: IsNever<ObservedValue<UpstreamGradeOutput>> = true;
  assert.deepEqual([wash, lens, grade], [true, true, true]);
});

test("equal-time legacy launch records have deterministic ordering across input permutations and opaque identities", () => {
  fc.assert(fc.property(count, amount, (at, units) => {
    // The read contract has opaque synthetic identifiers, not a locale-defined
    // collation or normalized identity. Two display-equivalent forms remain distinct.
    const records = ["synthetic-é", "synthetic-e\u0301", "synthetic-а"].map(mint => ({
      synthetic: true, mint, createdAt: at * 1_000, peakMarketCap: units, currentMarketCap: units,
    }));
    const scope = {before: at + 1, currentMint: null};
    const first = adaptDeveloperHistory(observed(records), scope, d.historyContext);
    const second = adaptDeveloperHistory(observed([...records].reverse()), scope, d.historyContext);
    assert.deepEqual(second, first);
    assert.deepEqual(valueOf(first).map(row => row.mint), records.map(row => row.mint).sort());
  }), params(511112));
});

test("long multilingual claims and references remain detached attributed fields with their exact text", () => {
  const label = {...l.label, label: "synthetic observation: " + "観測α".repeat(4_096), evidence: "synthetic-reference-α"};
  const entry = adaptLabel(observed(label), l.context);
  assert.equal(entry.kind, "interpretation");
  assert.equal(valueOf(entry).claim, label.label);
  assert.equal(valueOf(entry).reference, label.evidence);
  assertPublished([entry], l.asOf);
});
