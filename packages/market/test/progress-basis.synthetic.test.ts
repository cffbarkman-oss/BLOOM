import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { evidence, type Evidence } from "@bark/evidence";
import { InMemoryRepository } from "@bark/project";
import { discover, FixtureReplaySource, projectEvents } from "@bark/projection";
import {
  graduationProgressBasis, ListingService, MarketSearchIndex, MarketSearchStore, MarketService,
  RANKED_GRADUATION_PROGRESS_BASIS,
  type ListingRecord, type MarketProjectInputs, type SearchDocument, type SearchIndexSnapshot,
} from "../src/index.js";
import { fact, missing, progress, synthetic as domain } from "./fixtures/domain.synthetic.js";
import { at, context, event, originReference, registry, tools } from "./fixtures/service.synthetic.js";

// Values from the res-pump-effective-reserves report, section 2. One fresh pump.fun
// curve with half its tokens sold reads 5000 bps as tokens-sold and 2069 bps
// as quote-raised.
const TOKENS_SOLD_HALF = 5_000;
const QUOTE_RAISED_HALF = 2_069;

/** One browsable project whose only varying input is its graduation progress. */
function doc(id: string, graduationProgress: Evidence<number>): SearchDocument {
  return {
    id, name: fact("Orchard " + id), symbol: fact("ORC"),
    address: fact({ chain: "simulation", address: "SyntheticMint-" + id }),
    rankingInputs: { recency: fact(1), volume: fact(1), holders: fact(1), graduationProgress },
  };
}
const byProgress = (docs: readonly SearchDocument[], limit?: number) =>
  new MarketSearchIndex(docs).search("", "graduationProgress", limit).results;
const ids = (docs: readonly SearchDocument[], limit?: number) => byProgress(docs, limit).map(hit => hit.id);
const withMethod = (method: string, value: number) =>
  evidence("fact", method, { state: "observed", value }, domain.context);

describe("graduation progress ranks only the quote-raised basis", () => {
  test("mixed bases: only quote-raised values rank; tokens-sold and provider values follow as unknown", () => {
    const docs = [
      doc("a-tokens", progress(TOKENS_SOLD_HALF, "tokens-sold")),
      doc("b-provider", progress(9_000, "provider-unpublished:geckoterminal")),
      doc("c-quote-low", progress(QUOTE_RAISED_HALF)),
      doc("d-quote-high", progress(4_390)),
      doc("e-missing", missing()),
    ];
    assert.deepEqual(ids(docs), ["d-quote-high", "c-quote-low", "a-tokens", "b-provider", "e-missing"]);
    assert.deepEqual(ids([...docs].reverse()), ids(docs), "input order never decides the ranking");
    assert.deepEqual(ids(docs, 2), ["d-quote-high", "c-quote-low"], "a page holds no unranked value above a ranked one");

    // Unranked values stay observed and keep their named basis for display.
    const hits = new Map(byProgress(docs).map(hit => [hit.id, hit.rankingInputs.graduationProgress]));
    assert.equal(hits.get("a-tokens")?.state, "observed");
    assert.equal(hits.get("a-tokens")?.value, TOKENS_SOLD_HALF);
    assert.equal(graduationProgressBasis(hits.get("a-tokens")!.method), "tokens-sold");
    assert.equal(hits.get("b-provider")?.value, 9_000);
    assert.equal(graduationProgressBasis(hits.get("b-provider")!.method), "provider-unpublished:geckoterminal");
    assert.equal(graduationProgressBasis(hits.get("c-quote-low")!.method), RANKED_GRADUATION_PROGRESS_BASIS);

    // Other sorts ignore the basis; every basis keeps the basis-point domain.
    assert.deepEqual(new MarketSearchIndex(docs).search("", "volume").results.map(hit => hit.id),
      ["a-tokens", "b-provider", "c-quote-low", "d-quote-high", "e-missing"]);
    for (const invalid of [progress(10_001, "tokens-sold"), progress(-1, "provider-unpublished:geckoterminal"),
      progress(1.5, "synthetic.fact"), progress(10_001)]) {
      assert.throws(() => new MarketSearchIndex([doc("x-invalid", invalid)]), TypeError);
    }
  });

  test("an equal value on two bases is no tie: the quote-raised value ranks first", () => {
    const docs = [
      doc("a-provider", progress(TOKENS_SOLD_HALF, "provider-unpublished:geckoterminal")),
      doc("m-tokens", progress(TOKENS_SOLD_HALF, "tokens-sold")),
      doc("z-quote", progress(TOKENS_SOLD_HALF)),
    ];
    assert.deepEqual(ids(docs), ["z-quote", "a-provider", "m-tokens"]);
    assert.deepEqual(ids(docs, 1), ["z-quote"]);
    // A true tie inside the ranked basis still falls back to project id.
    assert.deepEqual(ids([...docs, doc("b-quote", progress(TOKENS_SOLD_HALF))]), ["b-quote", "z-quote", "a-provider", "m-tokens"]);
  });

  test("a missing or unnamed basis sorts as unknown below every ranked value and never as 0", () => {
    const docs = [
      doc("a-legacy", withMethod("market.graduation-progress", 0)),
      // The evidence layer rewrites a method holding a control character to "method not disclosed".
      doc("b-undisclosed", withMethod("quote-raised\u0007", 10_000)),
      doc("c-unknown", missing()),
      doc("d-quote-unavailable", evidence("fact", "quote-raised", { state: "unavailable" })),
      doc("z-quote-zero", progress(0)),
    ];
    const hits = byProgress(docs);
    assert.deepEqual(hits.map(hit => hit.id), ["z-quote-zero", "a-legacy", "b-undisclosed", "c-unknown", "d-quote-unavailable"]);
    const legacy = hits[1]!.rankingInputs.graduationProgress;
    assert.equal(legacy.state, "observed", "the legacy value is kept, only its rank is unknown");
    assert.equal(legacy.value, 0);
    assert.equal(graduationProgressBasis(legacy.method), null);
    assert.equal(hits[2]!.rankingInputs.graduationProgress.method, "method not disclosed");
    assert.equal(graduationProgressBasis(hits[2]!.rankingInputs.graduationProgress.method), null);
  });

  test("near-miss and spoofed method names never rank, even at full progress", () => {
    const spoofed = [
      "Quote-Raised", "quote-raised ", " quote-raised", "quote_raised", "quote-raised:geckoterminal",
      "\uff51\uff55\uff4f\uff54\uff45-raised", "quote-raised\u200b", "provider-unpublished:",
      "provider-unpublished:Gecko Terminal", "provider-unpublished:quote-raised",
    ];
    const docs = [doc("z-quote", progress(1)), ...spoofed.map((method, i) => doc("s-" + String(i).padStart(2, "0"), withMethod(method, 10_000)))];
    const ranked = ids(docs);
    assert.equal(ranked[0], "z-quote");
    assert.deepEqual(ranked.slice(1), spoofed.map((_, i) => "s-" + String(i).padStart(2, "0")));
    // The index keeps each spoofed method exactly as supplied.
    assert.deepEqual(byProgress(docs).slice(1).map(hit => hit.rankingInputs.graduationProgress.method), spoofed);
  });
});

describe("graduation progress basis names", () => {
  test("the three named bases are recognised, and every other method string names no basis", () => {
    assert.equal(RANKED_GRADUATION_PROGRESS_BASIS, "quote-raised");
    for (const method of ["quote-raised", "tokens-sold", "provider-unpublished:geckoterminal",
      "provider-unpublished:coingecko.onchain", "provider-unpublished:a", "provider-unpublished:" + "a".repeat(64)]) {
      assert.equal(graduationProgressBasis(method), method);
    }
    for (const method of ["", "market.graduation-progress", "synthetic.fact", "method not disclosed", "QUOTE-RAISED",
      "quote-raised ", "tokens-sold\n", "provider-unpublished", "provider-unpublished:", "provider-unpublished:-x",
      "provider-unpublished:Gecko", "provider-unpublished:gecko terminal", "provider-unpublished:" + "a".repeat(65),
      "provider-unpublished:gecko\n", "curveGraduation"]) {
      assert.equal(graduationProgressBasis(method), null, JSON.stringify(method));
    }
    for (const method of [null, undefined, 1, ["quote-raised"], { toString: () => "quote-raised" }]) {
      assert.equal(graduationProgressBasis(method), null);
    }
  });
});

describe("basis-less legacy inputs", () => {
  const listed = (inputs: ReadonlyMap<string, MarketProjectInputs>) => {
    const projection = projectEvents(new FixtureReplaySource([...inputs.keys()].map((id, slot) =>
      event(id, slot + 1, { type: "stage", stage: "published" }))), registry);
    const listings = new ListingService(new InMemoryRepository<ListingRecord>(() => at));
    const service = new MarketService({ projection, discover, commitment: "confirmed", tools, listings, inputs });
    for (const id of inputs.keys()) service.review(id, "synthetic-admin", at);
    return service;
  };
  const origin = { status: "observed", value: "bark-launched", evidence: originReference } as const;

  test("market service: a basis-less host input keeps its observed value but never ranks", () => {
    const service = listed(new Map<string, MarketProjectInputs>([
      ["alpha", { origin, ranking: { graduationProgress: evidence("fact", "synthetic.graduation-progress", { state: "observed", value: 9_000 }, context) } }],
      ["bravo", { origin, ranking: { graduationProgress: evidence("fact", "quote-raised", { state: "observed", value: QUOTE_RAISED_HALF }, context) } }],
      ["charlie", { origin }],
    ]));
    const hits = service.discovery("graduationProgress").results;
    assert.deepEqual(hits.map(hit => hit.id), ["bravo", "alpha", "charlie"]);
    const alpha = hits[1]!.rankingInputs.graduationProgress;
    assert.deepEqual([alpha.state, alpha.value, alpha.method], ["observed", 9_000, "synthetic.graduation-progress"]);
    assert.equal(hits[1]!.fieldAges.rankingInputs.graduationProgress.observedAt, context.observedAt);
    assert.deepEqual([hits[2]!.rankingInputs.graduationProgress.state, hits[2]!.rankingInputs.graduationProgress.method],
      ["unknown", "market.graduation-progress"]);
  });

  test("a search checkpoint from before bases existed still restores, with its old values ranked as unknown", () => {
    const repository = new InMemoryRepository<SearchIndexSnapshot>(() => domain.reviewAt);
    // The checkpoint shape is unchanged. Old writers used methods such as "synthetic.fact" for progress.
    new MarketSearchStore(repository, "synthetic-legacy").rebuild([
      doc("a-old", fact(9_000)), doc("b-old", fact(0)), doc("z-quote", progress(QUOTE_RAISED_HALF)),
    ]);
    const restored = new MarketSearchStore(repository, "synthetic-legacy").get();
    assert.ok(restored);
    assert.deepEqual(restored.search("", "graduationProgress").results.map(hit => hit.id), ["z-quote", "a-old", "b-old"]);
    assert.equal(repository.history("synthetic-legacy").length, 1);
  });
});
