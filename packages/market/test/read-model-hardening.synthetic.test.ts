import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import fc from "fast-check";
import { InMemoryRepository, type CanonicalTokenId } from "@bark/project";
import {
  discover, FixtureReplaySource, projectEvents, ProjectionPipelineFeed,
  FilePipelineStore, createProgramRegistry, observed, unknown, unavailable, type Commitment, type HolderFact,
} from "@bark/projection";
import type { Evidence } from "@bark/evidence";
import {
  discoveryRows, evidenceAge, marketAge, pipelineRows, projectionAge,
  evidenceView, fromProjection, holderView, MarketService, ListingService, MarketSearchStore,
  RouteQuoteService, type ListingRecord, type SearchIndexSnapshot, type RouteQuoteRequest,
  type VenueQuoteReport, type RouteQuoteStep,
} from "../src/index.js";
import { assertEvidence, marketCopy } from "../src/data.js";
import {
  synthetic as fixture, fact, missing, holderEvent, holderObservation, tools,
} from "./fixtures/domain.synthetic.js";
import {
  at, events, registry, fixture as serviceFixture,
} from "./fixtures/service.synthetic.js";

const synthetic = true;
const runs = (seed: number) => ({ seed, numRuns: 200, verbose: true as const });
const time = fc.integer({ min: 0, max: 2_000_000_000 });
const nullableTime = fc.option(time, { nil: null });
const units = fc.bigInt({ min: 0n, max: 2n ** 64n - 1n });
const label = fc.nat().map(n => "item-" + n);
const state = fc.constantFrom("observed", "unknown", "unavailable");

function assertContext(entry: Evidence<unknown>) {
  assert.ok(Object.hasOwn(entry, "source"));
  assert.ok(Object.hasOwn(entry, "observedAt"));
  assert.ok(Object.hasOwn(entry, "method"));
  assert.ok(Object.hasOwn(entry, "coverage"));
  assert.ok(Object.hasOwn(entry.coverage, "examined"));
  assert.ok(Object.hasOwn(entry.coverage, "total"));
  if (entry.state !== "observed") {
    assert.equal(entry.value, null);
    assert.equal(entry.confidence, null);
  }
}

test("market age matches an independent nullable clock model with no replay-time defaults (seed 51301)", () => {
  fc.assert(fc.property(nullableTime, nullableTime, nullableTime, (observedAt, asOf, limit) => {
    const age = observedAt !== null && asOf !== null && observedAt <= asOf ? asOf - observedAt : null;
    assert.deepEqual(marketAge(observedAt, asOf, limit), {
      observedAt, asOf, ageSeconds: age, limitSeconds: limit,
      freshness: age === null || limit === null ? "unknown" : age <= limit ? "fresh" : "stale",
    });
  }), runs(51301));
  for (const value of [-1, NaN, Infinity, -Infinity]) {
    assert.throws(() => marketAge(value, 1, 1), TypeError);
    assert.throws(() => marketAge(1, value, 1), TypeError);
    assert.throws(() => marketAge(1, 1, value), TypeError);
  }
});

test("projection age uses the latest observation across reordered reference lists (seed 51302)", () => {
  const row = discover(projectEvents(new FixtureReplaySource(events), registry),
    { commitment: "confirmed" }).items[0]!;
  fc.assert(fc.property(fc.array(time, { maxLength: 20 }), nullableTime, nullableTime, (times, asOf, limit) => {
    const refs = times.map((value, i) => {
      const reference = { id: "synthetic-ref-" + i, source: "synthetic-feed", observedAt: new Date(value * 1000).toISOString() };
      return observed({ ...holderEvent, ...reference, source: holderEvent.source }, reference);
    });
    const latest = times.length ? Math.max(...times) : null;
    for (const evidenceReferences of [refs, [...refs].reverse()]) {
      const sample = { ...row, facts: { ...row.facts, evidenceReferences } };
      assert.deepEqual(projectionAge(sample, asOf, limit), marketAge(latest, asOf, limit));
    }
  }), runs(51302));
  const invalid = { ...row, facts: { ...row.facts,
    evidenceReferences: [{ ...row.facts.evidenceReferences[0]!, observedAt: "not-a-date" }] } };
  assert.throws(() => projectionAge(invalid, 0, null), TypeError);
});

test("evidence age never upgrades missing states even with source-attempt timestamps (seed 51303)", () => {
  fc.assert(fc.property(time, nullableTime, nullableTime, state, (observedAt, asOf, limit, status) => {
    const item = status === "observed"
      ? tools.evidence("fact", "synthetic.measurement", { state: status, value: 0 }, { ...fixture.context, observedAt })
      : tools.evidence("fact", "synthetic.measurement", { state: status }, { ...fixture.context, observedAt });
    assertContext(item);
    assert.deepEqual(evidenceAge(item, asOf, limit), marketAge(status === "observed" ? observedAt : null, asOf, limit));
  }), runs(51303));
});

test("discovery reader visits every page in the selected commitment and detaches results (seed 51304)", () => {
  const projection = projectEvents(new FixtureReplaySource(events), registry);
  fc.assert(fc.property(fc.constantFrom("confirmed", "finalized"), fc.integer({ min: 1, max: 8 }),
    (commitment, size) => {
      const expected = discover(projection, { commitment, sort: "projectId" }).items;
      const result = discoveryRows(projection, (p, query) => {
        assert.equal(query.commitment, commitment);
        assert.equal(query.sort, "projectId");
        return discover(p, { ...query, limit: size });
      }, commitment);
      assert.deepEqual(result, expected);
      if (result.length) {
        Object.assign(result[0]!, { id: "changed" });
        assert.deepEqual(discover(projection, { commitment, sort: "projectId" }).items, expected);
      }
    }), runs(51304));
});

test("discovery rejects invalid commitments on empty pages", () => {
  const projection = projectEvents(new FixtureReplaySource([]), registry);
  const emptyRead: typeof discover = () => discover(projection, { commitment: "confirmed" });
  assert.throws(() => discoveryRows(projection, emptyRead, "unrecognized" as Commitment), /commitment/i);
});

test("discovery pagination rejects inconsistent pages rather than returning a partial snapshot", () => {
  const projection = projectEvents(new FixtureReplaySource(events), registry);
  const page = discover(projection, { commitment: "confirmed", limit: 1 });
  assert.ok(page.nextCursor);
  assert.throws(() => discoveryRows(projection, () => page, "confirmed"), /Inconsistent discovery/);
  assert.throws(() => discoveryRows(projection, () => ({ ...page, items: [] }), "confirmed"), /cursor did not advance/);
  assert.throws(() => discoveryRows(projection, () => page, "finalized"), /Inconsistent discovery/);
});

test("pipeline partition reads detach replayed snapshots and refuse inconsistent rows (seed 51305)", t => {
  const dir = mkdtempSync(join(tmpdir(), "bark-market-partitions-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const programs = createProgramRegistry();
  const pump = [...programs.values()].find(row => row.venue === "pumpfun")!;
  const records = events.map(row => ({ ...row, source: "pumpfun" as const, programId: pump.programId }));
  const pipeline = new ProjectionPipelineFeed(new FilePipelineStore(dir), programs);
  const initial = pipeline.run(new FixtureReplaySource(records), { sourceId: "synthetic-partition", from: 1, to: 10 });
  assert.deepEqual(pipeline.replay().discovery, initial.discovery);
  fc.assert(fc.property(fc.constantFrom("confirmed", "finalized"), fc.boolean(), (commitment, reverse) => {
    const selected = initial.discovery[commitment];
    const ordered = reverse ? [...selected].reverse() : selected;
    const snapshot = { ...initial, discovery: { ...initial.discovery, [commitment]: ordered } };
    const rows = pipelineRows(snapshot, commitment);
    assert.deepEqual(rows, ordered);
    if (rows.length) {
      Object.assign(rows[0]!, { id: "changed" });
      assert.notEqual(ordered[0]?.id, "changed");
      const duplicate = { ...snapshot, discovery: { ...snapshot.discovery, [commitment]: [ordered[0]!, ordered[0]!] } };
      assert.throws(() => pipelineRows(duplicate, commitment), /Inconsistent discovery/);
    }
  }), runs(51305));
  assert.throws(() => pipelineRows(initial, "unrecognized" as Commitment), /Invalid projection feed/);
});

test("market plain-data copies preserve finite values and independent nested references (seed 51306)", () => {
  fc.assert(fc.property(label, units, fc.boolean(), fc.array(fc.integer(), { maxLength: 12 }), (name, amount, active, counts) => {
    const record = { synthetic, name, detail: { amount, active, counts: [...counts] }, optional: null };
    const copy = marketCopy(record);
    assert.deepEqual(copy, record);
    copy.detail.counts.push(99);
    assert.deepEqual(record.detail.counts, counts);
    record.detail.amount = 0n;
    assert.equal(copy.detail.amount, amount);
  }), runs(51306));
  for (const value of [undefined, NaN, Infinity, new Date(0), new Map()]) {
    assert.throws(() => marketCopy({ synthetic, value }), TypeError);
  }
  // The existing compatibility-normalization field-name rule also covers full-width text.
  assert.throws(() => marketCopy({ synthetic, "ｐａｉｄＰｌａｃｅｍｅｎｔ": 1 }), /disallowed field/);
});

test("market evidence validation accepts only well-formed observation states and values (seed 51307)", () => {
  fc.assert(fc.property(fc.integer({ min: 0, max: 1000 }), state, (value, status) => {
    const entry = status === "observed" ? fact(value) : missing<number>(status);
    assert.doesNotThrow(() => assertEvidence(entry, Number.isSafeInteger));
    if (status === "observed") {
      assert.throws(() => assertEvidence(entry, () => false), /Invalid observed value/);
    } else {
      assert.throws(() => assertEvidence({ ...entry, value } as Evidence<number>, Number.isSafeInteger), /Invalid missing/);
    }
    for (const coverage of [{ examined: -1, total: null }, { examined: 2, total: 1 }, { examined: 0.5, total: 1 }]) {
      assert.throws(() => assertEvidence({ ...entry, coverage }, Number.isSafeInteger), /Invalid coverage/);
    }
  }), runs(51307));
});

test("market evidence validator rejects unrecognized kind tags", () => {
  const entry = { ...fact(1), kind: "measurement" } as unknown as Evidence<number>;
  assert.throws(() => assertEvidence(entry, Number.isSafeInteger), TypeError);
});

test("projection observation mapping retains source, time and qualified coverage, invoking selectors only for observations (seed 51308)", () => {
  fc.assert(fc.property(units, state, fc.integer({ min: 0, max: 20 }), (amount, status, examined) => {
    const input = status === "observed" ? observed(holderEvent, amount)
      : status === "unavailable" ? unavailable<bigint>(holderEvent, "fixture absent") : unknown<bigint>("confirmed");
    let calls = 0;
    const result = fromProjection(tools, "synthetic.balance", input, value => {
      calls++;
      return { amount: value };
    }, { examined, total: null });
    assertContext(result);
    assert.equal(result.state, status);
    assert.equal(result.source, input.source);
    assert.equal(result.observedAt, input.observedAt === null ? null : Date.parse(input.observedAt) / 1000);
    assert.deepEqual(result.coverage, { examined, total: null });
    assert.equal(calls, status === "observed" ? 1 : 0);
    assert.deepEqual(result.value, status === "observed" ? { amount } : null);
  }), runs(51308));
});

test("holder view keeps independent owner-count observations and never infers a census (seed 51309)", () => {
  fc.assert(fc.property(fc.integer({ min: 0, max: 500 }), state, (count, status) => {
    const input = status === "observed" ? holderObservation()
      : status === "unknown" ? unknown<HolderFact>("confirmed") : unavailable<HolderFact>(holderEvent, "missing");
    const result = holderView(tools, fixture.projectId, input, fact(count));
    assert.equal(result.holderCount.value, count);
    assert.equal(result.snapshot.state, status);
    assert.equal(result.snapshot.coverage.total, null);
    if (result.snapshot.state === "observed") {
      assert.equal(result.snapshot.value.truncated, true);
      assert.equal(result.snapshot.value.population, "token-accounts");
    }
    for (const entry of [result.holderCount, result.snapshot, result.supplyCoverage, result.totalSupply]) assertContext(entry);
  }), runs(51309));
});

test("evidence view uses distinct field states and never pools incomparable denominators (seed 51310)", () => {
  const address = fact<CanonicalTokenId>({ chain: "simulation", address: "MintAlpha" });
  fc.assert(fc.property(fc.array(state, { maxLength: 16 }), time, (states, asOf) => {
    const entries = states.map((status, i) => status === "observed" ? fact(i) : missing<number>(status));
    const view = evidenceView(tools, fixture.projectId, address, entries, asOf);
    assert.equal(view.state, states.includes("observed") ? "observed" : states.includes("unavailable") ? "unavailable" : "unknown");
    assert.deepEqual(view.coverage, { examined: null, total: null });
    const expected = entries.length ? entries : [tools.evidence("fact", "market.evidence", { state: "unknown" })];
    assert.deepEqual(view.bundle?.entries, expected);
    view.bundle?.entries.forEach(assertContext);
  }), runs(51310));
});

test("route preview is labelled with the non-binding preview discriminator for partial, missing and observed reports (seed 51311)", async () => {
  await fc.assert(fc.asyncProperty(units, fc.option(units, { nil: null }), fc.option(time, { nil: null }),
    fc.integer({ min: 0, max: 10_000 }), state, async (outAmount, reportedFee, expiresAt, feeBps, status) => {
      const request = { ...fixture.request };
      const report: VenueQuoteReport = { request, quote: { outAmount }, fees: { feeBps, signatureFeeLamports: reportedFee },
        expiry: { expiresAt } };
      const service = new RouteQuoteService({ quote: async input => {
        assert.deepEqual(input, request);
        return status === "observed" ? { state: status, value: report, context: fixture.context } : { state: status };
      } }, tools);
      const preview = await service.preview(request);
      assert.equal(preview.kind, "route-quote-preview");
      assert.equal(preview.state, status);
      assert.deepEqual(preview.request, request);
      assert.deepEqual(preview.coverage, { examined: null, total: null });
      const entries = [...Object.values(preview.quote), ...Object.values(preview.fees), ...Object.values(preview.expiry)];
      entries.forEach(assertContext);
      assert.equal(preview.quote.outAmount.value, status === "observed" ? outAmount : null);
      assert.equal(preview.fees.signatureFeeLamports.value, status === "observed" ? reportedFee : null);
      assert.equal(preview.expiry.expiresAt.value, status === "observed" ? expiresAt : null);
      assert.equal(preview.fees.feeBps.value, status === "observed" ? feeBps : null);
      assert.equal(preview.quote.inAmount.value, null);
      for (const entry of entries.filter(entry => entry.state === "observed")) {
        assert.equal(entry.source, fixture.context.source);
        assert.equal(entry.observedAt, fixture.context.observedAt);
        assert.deepEqual(entry.coverage, fixture.context.coverage);
      }
    }), runs(51311));
});

test("quote-only request and route-step validators retain supplied inert fields (seed 51312)", async () => {
  await fc.assert(fc.asyncProperty(fc.bigInt({ min: 1n, max: 2n ** 64n - 1n }), units, label,
    fc.constantFrom("simulation", "devnet", "localnet"),
    fc.integer({ min: 0, max: 100 }), fc.option(time, { nil: null }),
    async (amount, outAmount, name, network, percent, slot) => {
      const request: RouteQuoteRequest = { ...fixture.request, amount, network };
      const step: RouteQuoteStep = { ammKey: "FixturePool", label: name, inputMint: request.inputMint, outputMint: request.outputMint,
        inAmount: amount, outAmount, percent, updateContextSlot: slot };
      const service = new RouteQuoteService({ quote: async input => ({ state: "observed", context: fixture.context,
        value: { request: input, quote: { inAmount: amount, routePlan: [step] } } }) }, tools);
      const preview = await service.preview(request);
      assert.equal(preview.state, "observed");
      assert.deepEqual(preview.quote.routePlan.value, [step]);
      assert.equal(preview.quote.inAmount.value, amount);
      assert.equal(preview.quote.outAmount.state, "unknown");
      assert.equal(preview.kind, "route-quote-preview");
    }), runs(51312));
});

test("quote preview rejects malformed numeric observations and requests without calling an absent port (seed 51313)", async () => {
  await fc.assert(fc.asyncProperty(fc.integer({ min: 10_001, max: 100_000 }), fc.bigInt({ min: -100_000n, max: 0n }),
    async (badBps, badAmount) => {
      const invalid = new RouteQuoteService({ quote: async request => ({ state: "observed", context: fixture.context,
        value: { request, quote: { slippageBps: badBps } } }) }, tools);
      const preview = await invalid.preview(fixture.request);
      assert.equal(preview.kind, "route-quote-preview");
      assert.equal(preview.state, "unavailable");
      assert.equal(preview.quote.slippageBps.value, null);
      const absent = new RouteQuoteService(undefined, tools);
      await assert.rejects(absent.preview({ ...fixture.request, amount: badAmount }), TypeError);
      const noPort = await absent.preview(fixture.request);
      assert.equal(noPort.kind, "route-quote-preview");
      assert.equal(noPort.state, "unknown");
    }), runs(51313));
});

test("market search reads reflect actual listing decisions before limits and retain hidden detail (seed 51314)", () => {
  fc.assert(fc.property(fc.array(fc.tuple(fc.constantFrom("alpha", "beta", "gamma", "delta"), fc.boolean()), { maxLength: 14 }),
    fc.integer({ min: 1, max: 4 }), (actions, limit) => {
      const base = serviceFixture();
      const listings = new ListingService(new InMemoryRepository<ListingRecord>(() => at));
      const index = new MarketSearchStore(new InMemoryRepository<SearchIndexSnapshot>(() => at), "synthetic-index");
      const service = new MarketService({ projection: base.projection, discover, tools, commitment: "confirmed",
        listings, inputs: base.inputs, searchStore: index });
      const statuses = new Map<string, "listed" | "pending" | "refused" | "delisted">();
      for (const [id, remove] of actions) {
        if (statuses.get(id) === "delisted") continue;
        if (remove) {
          if (statuses.has(id)) {
            service.delist(id, "administrative", "synthetic-admin", at);
            statuses.set(id, "delisted");
          }
        } else {
          service.review(id, "synthetic-admin", at);
          statuses.set(id, id === "alpha" || id === "delta" ? "listed" : id === "beta" ? "refused" : "pending");
        }
        const eligible = [...statuses].filter(([, value]) => value === "listed").map(([id]) => id);
        const result = service.discovery("recency", limit);
        assert.equal(result.total, eligible.length);
        assert.equal(result.results.length, Math.min(limit, eligible.length));
        assert.ok(result.results.every(hit => eligible.includes(hit.id)));
        assert.equal(index.get()?.search("").total, eligible.length);
        for (const [projectId, expected] of statuses) {
          assert.equal(service.project(projectId)?.listing.value?.status, expected);
          assert.equal(service.search("mint-" + projectId).results.some(hit => hit.id === projectId), expected === "listed");
        }
      }
      service.close();
      base.service.close();
    }), runs(51314));
});

test("market input snapshot and read clocks remain independent across repeated reads (seed 51315)", () => {
  fc.assert(fc.property(time, time, (first, second) => {
    const base = serviceFixture();
    let clock = first;
    const service = new MarketService({ projection: base.projection, discover, tools, listings: base.listings,
      commitment: "confirmed", inputs: base.inputs, clock: () => clock, freshnessLimitSeconds: 10 });
    service.review("alpha", "synthetic-admin", at);
    const initial = service.project("alpha")!;
    base.inputs.delete("alpha");
    clock = second;
    const next = service.project("alpha")!;
    assert.deepEqual(next.name, initial.name);
    assert.deepEqual(next.history, initial.history);
    assert.equal(next.projectionAge.observedAt, initial.projectionAge.observedAt);
    assert.equal(next.projectionAge.asOf, second);
    assert.equal(next.listing.value?.status, "listed");
    service.close();
    base.service.close();
  }), runs(51315));
});
