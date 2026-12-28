import assert from "node:assert/strict";
import test from "node:test";
import fc from "fast-check";
import { FileRepository, InMemoryRepository, type EvidenceReference, type Repository } from "@bark/project";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  barkOnlyAdmission, referenceCopy, ListingService, ListingConflictError, DELIST_REASONS,
  MarketSearchIndex, MarketSearchStore, MARKET_SORTS, RouteQuoteService,
  type AdmissionSubject, type AdmissionDecision, type ListingRecord, type SearchDocument, type SearchIndexSnapshot,
  type ReadOnlyQuoteVenue, type RouteQuotePreview, type RouteQuoteRequest, type SearchHit, type VenueQuoteObservation,
} from "../src/index.js";
import { synthetic as fixture, fact, missing, progress, subject, searchDocuments, tools } from "./fixtures/domain.synthetic.js";

const clock = () => fixture.reviewAt;
const seeds = (seed: number) => ({ seed, numRuns: 200 });
const iso = (offset: number) => new Date(Date.UTC(2026, 0, 1) + offset).toISOString();
const refArb = fc.record({
  id: fc.nat().map(n => "synthetic-ref-" + n),
  source: fc.nat().map(n => "synthetic-source-" + n),
  observedAt: fc.integer({ min: -100_000_000, max: 100_000_000 }).map(iso),
}).map(ref => ({ ...ref }));
type Origin = AdmissionSubject["origin"];
const origins: fc.Arbitrary<Origin> = fc.oneof(
  fc.constant({ status: "unknown" } as const),
  fc.constant({ status: "unavailable", reason: "Fixture absent" } as const),
  fc.record({ status: fc.constant("observed" as const), value: fc.constantFrom("external" as const, "bark-launched" as const), evidence: refArb }),
);
function expectedDecision(origin: Origin): AdmissionDecision {
  if (origin.status !== "observed") return { state: "pending", reason: "origin-not-established", evidenceReferences: [] };
  return {
    state: origin.value === "bark-launched" ? "admitted" : "refused",
    reason: origin.value === "bark-launched" ? "bark-origin-observed" : "external-origin-observed",
    evidenceReferences: [origin.evidence],
  };
}

test("default admission matches only explicitly observed Bark origins across generated references", () => {
  fc.assert(fc.property(origins, fc.nat(), (origin, n) => {
    const input = { projectId: "synthetic-project-" + n, origin };
    const expected = expectedDecision(origin);
    const result = barkOnlyAdmission.evaluate(input);
    assert.deepEqual(result, expected);
    if (origin.status === "observed") {
      const snapshot = referenceCopy(origin.evidence);
      assert.deepEqual(snapshot, origin.evidence);
      Object.assign(snapshot, { id: "synthetic-copy" });
      Object.assign(result.evidenceReferences[0], { source: "synthetic-result" });
      assert.deepEqual(barkOnlyAdmission.evaluate(input), expected);
    }
  }), seeds(51101));
});

test("admission reference validation requires nonempty text and canonical UTC time", () => {
  fc.assert(fc.property(refArb, ref => {
    for (const invalid of [
      { ...ref, id: "" }, { ...ref, id: " \t " }, { ...ref, source: null },
      { ...ref, source: " " },
      { ...ref, observedAt: ref.observedAt.slice(0, -1) },
      { ...ref, observedAt: ref.observedAt.replace("Z", "+00:00") },
      { ...ref, observedAt: "2026-02-30T00:00:00.000Z" },
    ]) {
      assert.throws(() => referenceCopy(invalid as EvidenceReference), TypeError);
    }
    assert.throws(() => barkOnlyAdmission.evaluate(subject({
      status: "observed", value: "unrecognized" as "external", evidence: ref,
    })), TypeError);
  }), seeds(51102));
});

type ListingAction =
  | { readonly action: "review"; readonly origin: Origin; readonly offset: number }
  | { readonly action: "delist"; readonly reason: typeof DELIST_REASONS[number]; readonly offset: number };
const actions: fc.Arbitrary<ListingAction[]> = fc.array(fc.oneof(
  fc.record({ action: fc.constant("review" as const), origin: origins, offset: fc.integer({ min: -10_000, max: 10_000 }) }),
  fc.record({ action: fc.constant("delist" as const), reason: fc.constantFrom(...DELIST_REASONS), offset: fc.integer({ min: -10_000, max: 10_000 }) }),
), { minLength: 1, maxLength: 12 });

function exerciseListing(repo: Repository<ListingRecord>, sequence: readonly ListingAction[]) {
  const service = new ListingService(repo);
  const model: ListingRecord[] = [];
  for (const action of sequence) {
    const previous = model.at(-1);
    const at = iso(action.offset);
    const run = () => action.action === "review"
      ? service.review(subject(action.origin), fixture.actor, at)
      : service.delist(fixture.projectId, action.reason, fixture.actor, at);
    if (previous?.status === "delisted") {
      assert.throws(run, ListingConflictError);
    } else if (action.action === "review") {
      const admission = expectedDecision(action.origin);
      const status = admission.state === "admitted" ? "listed" : admission.state;
      model.push({
        id: fixture.projectId, status, admission, originState: action.origin.status, delistReason: null,
        audit: { action: "admission", actorId: fixture.actor, at, reason: admission.reason, status },
      });
      assert.deepEqual(run(), { record: model.at(-1)!, history: model });
    } else if (!previous) {
      assert.equal(run(), null);
    } else {
      model.push({
        ...previous, status: "delisted", delistReason: action.reason,
        audit: { action: "delist", actorId: fixture.actor, at, reason: action.reason, status: "delisted" },
      });
      assert.deepEqual(run(), { record: model.at(-1)!, history: model });
    }
    const current = service.get(fixture.projectId);
    assert.deepEqual(current, model.length ? { record: model.at(-1)!, history: model } : null);
    assert.deepEqual(repo.history(fixture.projectId).map(row => row.version), model.map((_, i) => i + 1));
    // History is in revision order, independent of the caller's audit clock.
    if (current) Object.assign(current.history[0].audit, { actorId: "synthetic-copy" });
    assert.deepEqual(service.get(fixture.projectId), model.length ? { record: model.at(-1)!, history: model } : null);
  }
  return service.get(fixture.projectId);
}

test("listing transition model agrees in memory and after durable reopen, including skewed audit timestamps", t => {
  const dir = mkdtempSync(join(tmpdir(), "bark-market-listing-model-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "listing.synthetic.jsonl");
  fc.assert(fc.property(actions, sequence => {
    rmSync(path, { force: true });
    const expected = exerciseListing(new InMemoryRepository<ListingRecord>(clock), sequence);
    assert.deepEqual(exerciseListing(new FileRepository<ListingRecord>(path, clock), sequence), expected);
    assert.deepEqual(new ListingService(new FileRepository<ListingRecord>(path, clock)).get(fixture.projectId), expected);
  }), seeds(51103));
});

test("listing validators reject malformed administrative fields before appending", () => {
  fc.assert(fc.property(origins, origin => {
    const repo = new InMemoryRepository<ListingRecord>(clock);
    const service = new ListingService(repo);
    assert.throws(() => service.review({ ...subject(origin), projectId: " " }, fixture.actor, fixture.reviewAt), TypeError);
    assert.throws(() => service.review(subject(origin), "", fixture.reviewAt), TypeError);
    assert.throws(() => service.review(subject(origin), fixture.actor, "2026-04-31T00:00:00.000Z"), TypeError);
    const baseline = service.review(subject(origin), fixture.actor, fixture.reviewAt);
    assert.throws(() => service.delist(fixture.projectId, "unrecognized" as typeof DELIST_REASONS[number], fixture.actor, fixture.delistedAt), TypeError);
    for (const decision of [
      { ...expectedDecision(origin), state: "waiting" },
      { ...expectedDecision(origin), reason: "other" },
      { ...expectedDecision(origin), evidenceReferences: null },
      { state: "admitted", reason: "configured-policy", evidenceReferences: [] },
    ]) {
      const configured = new ListingService(repo, { evaluate: () => decision as AdmissionDecision });
      assert.throws(() => configured.review(subject(origin), fixture.actor, fixture.secondReviewAt), TypeError);
    }
    assert.deepEqual(service.get(fixture.projectId), baseline);
    assert.equal(repo.history(fixture.projectId).length, 1);
  }), seeds(51104));
});

const metrics = fc.oneof(fc.constant(null), fc.integer({ min: 0, max: 10_000 }));
// Graduation progress names its basis in the evidence method; a legacy method names none.
const progressMethods = ["quote-raised", "tokens-sold", "provider-unpublished:synthetic-provider", "synthetic.fact"] as const;
const documentRows = fc.uniqueArray(fc.record({
  id: fc.nat({ max: 150 }),
  recency: metrics, volume: metrics, holders: metrics, graduationProgress: metrics,
  progressMethod: fc.constantFrom(...progressMethods),
}), { selector: row => row.id, minLength: 1, maxLength: 15 });
const rankingEvidence = (n: number | null, unavailable = false) => n === null ? missing<number>(unavailable ? "unavailable" : "unknown") : fact(n);
type DocumentRow = {
  id: number; recency: number | null; volume: number | null; holders: number | null; graduationProgress: number | null;
  progressMethod: typeof progressMethods[number];
};
function documents(rows: readonly DocumentRow[]): SearchDocument[] {
  return rows.map(({ id, recency, volume, holders, graduationProgress, progressMethod }) => ({
    id: "synthetic-project-" + id,
    name: fact("Orchard " + id),
    symbol: fact("OR" + id),
    address: fact({ chain: "simulation", address: "SyntheticMint" + id }),
    rankingInputs: {
      recency: rankingEvidence(recency), volume: rankingEvidence(volume, true), holders: rankingEvidence(holders),
      graduationProgress: graduationProgress === null ? missing<number>("unavailable") : progress(graduationProgress, progressMethod),
    },
  }));
}
/** The model's rank key: graduation progress ranks only quote-raised values, others are unknown. */
const modelValue = (row: DocumentRow, sort: typeof MARKET_SORTS[number]): number | null =>
  sort === "graduationProgress" && row.progressMethod !== "quote-raised" ? null : row[sort];

test("all search sorts match an independent rank and stable-id model across input permutations", () => {
  fc.assert(fc.property(documentRows, fc.integer({ min: 1, max: 200 }), (rows, limit) => {
    const docs = documents(rows);
    const index = new MarketSearchIndex(docs);
    const reversed = new MarketSearchIndex([...docs].reverse());
    for (const sort of MARKET_SORTS) {
      const ids = [...rows].sort((a, b) => {
        const x = modelValue(a, sort), y = modelValue(b, sort);
        if (x === null && y !== null) return 1;
        if (x !== null && y === null) return -1;
        if (x !== null && y !== null && x !== y) return y - x;
        return String(a.id) < String(b.id) ? -1 : 1;
      }).map(row => "synthetic-project-" + row.id);
      const result = index.search("", sort, limit);
      assert.equal(result.total, rows.length);
      assert.deepEqual(result.results.map(row => row.id), ids.slice(0, limit));
      assert.deepEqual(result, reversed.search("", sort, limit));
      assert.equal(index.search(docs[0].address.value!.address, sort, 1).results[0]?.match, "exact-address");
      result.results.forEach(row => {
        const original = docs.find(doc => doc.id === row.id)!;
        assert.deepEqual(row.rankingInputs, original.rankingInputs);
      });
    }
    assert.deepEqual(index.snapshot("synthetic-snapshot"), reversed.snapshot("synthetic-snapshot"));
    Object.assign(docs[0], { id: "synthetic-input-edit" });
    assert.notEqual(index.snapshot("synthetic-snapshot").documents[0].id, "synthetic-input-edit");
  }), seeds(51105));
});

test("search text matching normalizes compatibility characters but exact addresses remain case-sensitive", () => {
  fc.assert(fc.property(fc.integer({ min: 0, max: 10_000 }), suffix => {
    const value = "ORCHARD" + suffix;
    const fullwidth = [...value].map(c => String.fromCharCode(c.charCodeAt(0) + 0xfee0)).join("");
    const base = searchDocuments()[0];
    const index = new MarketSearchIndex([{
      ...base, name: fact(fullwidth), address: fact({ chain: "simulation", address: value }),
    }]);
    assert.equal(index.search(value).results[0]?.match, "exact-address");
    assert.equal(index.search(value.toLowerCase()).results[0]?.match, "prefix");
    assert.equal(index.search(fullwidth).results[0]?.match, "prefix");
  }), seeds(51106));
});

test("search approximate matches label each permitted single edit in a generated name", () => {
  fc.assert(fc.property(fc.nat({ max: 999_999 }), n => {
    const name = "Orchard" + n;
    const base = searchDocuments()[0];
    const index = new MarketSearchIndex([{ ...base, name: fact(name) }]);
    for (const q of ["Ochard", "Orxchard", "Orzhard", "Ocrhard"].map(prefix => prefix + n)) {
      assert.equal(index.search(q).results[0]?.match, "approximate-prefix");
    }
    assert.equal(index.search("Oxxhard" + n).total, 0);
  }), seeds(51107));
});

test("search validates query limits and rank input domains consistently", () => {
  fc.assert(fc.property(documentRows, fc.integer({ min: 129, max: 500 }), (rows, length) => {
    const docs = documents(rows);
    const index = new MarketSearchIndex(docs);
    assert.throws(() => index.search("x".repeat(length)), TypeError);
    assert.throws(() => index.search("", "other" as typeof MARKET_SORTS[number]), TypeError);
    for (const limit of [0, -1, 1.5, 201, NaN, Infinity]) assert.throws(() => index.search("", "recency", limit), TypeError);
    assert.throws(() => index.snapshot(" "), TypeError);
    assert.throws(() => new MarketSearchIndex([docs[0], docs[0]]), TypeError);
    const base = docs[0];
    for (const changed of [
      { recency: fact(-1) }, { volume: fact(-1) }, { holders: fact(1.5) }, { graduationProgress: fact(10_001) },
    ]) {
      assert.throws(() => new MarketSearchIndex([{ ...base, rankingInputs: { ...base.rankingInputs, ...changed } }]), TypeError);
    }
  }), seeds(51108));
});

// The derived index and its checkpoint share the canonical plain-data contract
// of the injected repository: no signed-zero numeric representations.
test("search index rejects numeric values incompatible with canonical checkpoint storage", () => {
  const [base] = searchDocuments();
  for (const sort of MARKET_SORTS) {
    const doc = { ...base, rankingInputs: { ...base.rankingInputs, [sort]: fact(-0) } };
    assert.throws(() => new MarketSearchIndex([doc]), TypeError);
  }
});

test("search store: revision model across matching and changed rebuilds", t => {
  const dir = mkdtempSync(join(tmpdir(), "bark-market-search-model-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "search.synthetic.jsonl");
  const id = "synthetic-snapshot";
  fc.assert(fc.property(documentRows, rows => {
    rmSync(path, { force: true });
    const repo = new FileRepository<SearchIndexSnapshot>(path, clock);
    const store = new MarketSearchStore(repo, id);
    const memory = new MarketSearchStore(new InMemoryRepository<SearchIndexSnapshot>(clock), id);
    assert.equal(store.get(), null);
    const docs = documents(rows);
    const expected = memory.rebuild(docs).snapshot(id);
    assert.deepEqual(store.rebuild(docs).snapshot(id), expected);
    const bytes = readFileSync(path);
    assert.deepEqual(store.rebuild([...docs].reverse()).snapshot(id), expected);
    assert.equal(repo.history(id).length, 1);
    assert.deepEqual(readFileSync(path), bytes);
    const changed = docs.slice(1);
    const next = memory.rebuild(changed).snapshot(id);
    assert.deepEqual(store.rebuild(changed).snapshot(id), next);
    assert.equal(repo.history(id).length, 2);
    assert.deepEqual(new MarketSearchStore(new FileRepository<SearchIndexSnapshot>(path, clock), id).get()?.snapshot(id), next);
  }), seeds(51109));
});

test("listing history: refuse inconsistent records without revision changes", () => {
  fc.assert(fc.property(origins, origin => {
    const valid = new ListingService(new InMemoryRepository<ListingRecord>(clock))
      .review(subject(origin), fixture.actor, fixture.reviewAt).record;
    for (const invalid of [
      { ...valid, originState: "other" },
      { ...valid, delistReason: "administrative" },
      { ...valid, audit: { ...valid.audit, action: "other" } },
      { ...valid, audit: { ...valid.audit, reason: "administrative" } },
      { ...valid, audit: { ...valid.audit, actorId: "" } },
      { ...valid, comment: "unexpected-field" },
      { ...valid, status: "delisted", delistReason: "administrative",
        audit: { ...valid.audit, action: "delist", status: "delisted", reason: "administrative" } },
    ]) {
      const repo = new InMemoryRepository<ListingRecord>(clock);
      repo.append(invalid as ListingRecord, 0);
      const before = repo.history(valid.id);
      const listing = new ListingService(repo);
      assert.throws(() => listing.get(valid.id), TypeError);
      assert.deepEqual(repo.history(valid.id), before);
    }
  }), seeds(51113));
});

test("search evidence validator preserves valid metadata and refuses inconsistent metadata domains", () => {
  fc.assert(fc.property(fc.integer({ min: 0, max: 100 }), n => {
    const base = searchDocuments()[0];
    const confidence = { basis: "source-reported" as const, score: n / 100 };
    const recency = { ...fact(n), confidence };
    const doc = { ...base, rankingInputs: { ...base.rankingInputs, recency } };
    assert.deepEqual(new MarketSearchIndex([doc]).search("").results[0].rankingInputs.recency, recency);
    for (const metadata of [
      { observedAt: -1 }, { method: " " }, { source: " " }, { modelCard: [] },
      { confidence: { basis: "source-reported", score: -1 } },
      { confidence: { basis: "source-reported", score: 2 } },
      { confidence: { basis: "heuristic", level: "other" } },
      { confidence: { basis: "other" } },
    ]) {
      const changed = { ...recency, ...metadata } as typeof recency;
      assert.throws(() => new MarketSearchIndex([{ ...doc, rankingInputs: { ...doc.rankingInputs, recency: changed } }]), TypeError);
    }
  }), seeds(51114));
});

// Read-only route preview requests and the reports bound to them.
const previewRequest = fixture.request;
const refusedRequest = (error: unknown): boolean => {
  assert.ok(error instanceof TypeError);
  // The public market route maps this name to 400.
  assert.equal(error.name, "MarketInputError");
  assert.equal(error.message, "Invalid route preview request");
  return true;
};
const previewEntries = (preview: RouteQuotePreview) =>
  [...Object.values(preview.quote), ...Object.values(preview.fees), ...Object.values(preview.expiry)];

test("route preview refuses every request outside the four-field read-only contract", async () => {
  let calls = 0;
  const venue: ReadOnlyQuoteVenue = { quote: async () => { calls++; return { state: "unknown" }; } };
  const badNetworks = ["mainnet", "mainnet-beta", "testnet", "solana-devnet", "Devnet", "devnet ", "", null, undefined];
  const badMints = [
    "", " ", "\t\n", "\u00a0", " SyntheticOutput", "SyntheticOutput ", "Synthetic Output", "SyntheticOutput\u0000",
    "SyntheticOutput\u200b", "\u202eSyntheticOutput", "Synth\u0435ticOutput", "m".repeat(129), 7, null, undefined,
    { toString: () => "SyntheticOutput" },
  ];
  const badAmounts = [0n, -1n, 1, 1.5, -1, Number.NaN, Number.POSITIVE_INFINITY, "1", null, undefined];
  const extraFields = [
    "taker", "wallet", "userPublicKey", "owner", "referralAccount", "referralFee", "platformFeeBps", "feeAccount",
    "feeBps", "signature", "signer", "transaction", "slippageBps",
  ];
  const { network: _network, ...withoutNetwork } = previewRequest;
  const refused: unknown[] = [
    ...badNetworks.map(network => ({ ...previewRequest, network })),
    ...badMints.flatMap(mint => [{ ...previewRequest, inputMint: mint }, { ...previewRequest, outputMint: mint }]),
    ...badAmounts.map(amount => ({ ...previewRequest, amount })),
    ...extraFields.map(field => ({ ...previewRequest, [field]: "synthetic-value" })),
    { ...previewRequest, outputMint: previewRequest.inputMint },
    { ...previewRequest, taker: undefined },
    { ...previewRequest, [Symbol("taker")]: "synthetic-value" },
    Object.defineProperty({ ...previewRequest }, "taker", { value: "synthetic-value", enumerable: false }),
    Object.assign(Object.create({ taker: "synthetic-value" }), previewRequest),
    Object.assign(new (class SyntheticRequest {})(), previewRequest),
    Object.assign([], previewRequest),
    withoutNetwork, {}, null, undefined, "synthetic-request", 7,
  ];
  for (const service of [new RouteQuoteService(venue, tools), new RouteQuoteService(undefined, tools)]) {
    for (const request of refused) await assert.rejects(service.preview(request as RouteQuoteRequest), refusedRequest);
  }
  assert.equal(calls, 0);

  const accepted: RouteQuoteRequest[] = [
    { ...previewRequest, amount: 1n },
    { ...previewRequest, amount: 2n ** 64n - 1n, network: "devnet" },
    { ...previewRequest, inputMint: "m".repeat(128), outputMint: "fixture-credit", network: "localnet" },
    Object.assign(Object.create(null) as object, previewRequest),
  ];
  for (const request of accepted) {
    const preview = await new RouteQuoteService(venue, tools).preview(request);
    assert.deepEqual(preview.request, { ...request });
    assert.equal(preview.state, "unknown");
    for (const entry of previewEntries(preview)) assert.equal(entry.value, null);
  }
  assert.equal(calls, accepted.length);
});

test("route preview mint acceptance matches an independent printable ASCII model", async () => {
  const mints = fc.oneof(
    fc.string({ unit: "grapheme-ascii", maxLength: 4 }),
    fc.string({ unit: "binary", maxLength: 3 }),
    fc.constantFrom("Mint", "Mint ", "Mint\u200b", "m".repeat(128), "m".repeat(129)),
  );
  const wellFormed = (mint: string): boolean => mint.length >= 1 && mint.length <= 128 &&
    mint.split("").every(unit => unit.charCodeAt(0) > 0x20 && unit.charCodeAt(0) < 0x7f);
  const service = new RouteQuoteService(undefined, tools);
  await fc.assert(fc.asyncProperty(mints, mints, async (inputMint, outputMint) => {
    const request = { ...previewRequest, inputMint, outputMint };
    if (wellFormed(inputMint) && wellFormed(outputMint) && inputMint !== outputMint)
      assert.deepEqual((await service.preview(request)).request, request);
    else await assert.rejects(service.preview(request), refusedRequest);
  }), seeds(51115));
});

test("route preview keeps unbound or malformed venue reports unavailable", async () => {
  const step = {
    ammKey: "SyntheticPool", label: "Synthetic Venue", inputMint: previewRequest.inputMint,
    outputMint: previewRequest.outputMint, inAmount: previewRequest.amount, outAmount: 5n, percent: 100,
    updateContextSlot: null,
  };
  const report = (value: object): VenueQuoteObservation => ({
    state: "observed", context: fixture.context,
    value: { request: { ...previewRequest }, quote: { outAmount: 5n }, ...value },
  }) as VenueQuoteObservation;
  // Without this check an omitted context would read as observed, with no source.
  const { context: _context, ...unsourced } = report({}) as Extract<VenueQuoteObservation, { state: "observed" }>;
  const feeReport = (feeMint: unknown) => report({ fees: { feeBps: 25, feeMint } });
  const cases: Record<string, VenueQuoteObservation> = {
    "echo adds a taker": report({ request: { ...previewRequest, taker: "synthetic-taker" } }),
    "echo adds a referral": report({ request: { ...previewRequest, referralAccount: "synthetic-referral" } }),
    "echo changes network": report({ request: { ...previewRequest, network: "devnet" } }),
    "echo is absent": report({ request: null }),
    "no provenance context": unsourced as VenueQuoteObservation,
    "null provenance context": { ...unsourced, context: null } as unknown as VenueQuoteObservation,
    "padded step mint": report({ quote: { routePlan: [{ ...step, inputMint: step.inputMint + " " }] } }),
    "hidden step mint": report({ quote: { routePlan: [{ ...step, outputMint: step.outputMint + "\u200b" }] } }),
    "control pool key": report({ quote: { routePlan: [{ ...step, ammKey: "Synthetic\u0000Pool" }] } }),
    "sparse route plan": report({ quote: { routePlan: new Array(2) } }),
    "route plan is text": report({ quote: { routePlan: "" } }),
    "hidden fee mint": report({ fees: { feeMint: previewRequest.inputMint + "\u200b" } }),
    "fee mint of one invisible mark": feeReport("\u200b"),
    "fee mint of one bidi control": feeReport("\u202e"),
    "fee mint with a split listed word": feeReport("Sa\u200bfeMint"),
  };
  // Evidence refuses these marks itself, so the report must be withdrawn before that.
  const marks: Readonly<Record<string, string>> = {
    "null": "\u0000", "C1 control": "\u009b", "next line": "\u0085", "line separator": "\u2028",
    "paragraph separator": "\u2029", "Arabic letter mark": "\u061c", "left-to-right mark": "\u200e",
    "right-to-left override": "\u202e", "right-to-left isolate": "\u2067", "pop isolate": "\u2069",
  };
  for (const [name, mark] of Object.entries(marks)) {
    cases[name + " before the fee mint"] = feeReport(mark + "SyntheticFeeMint");
    cases[name + " inside the fee mint"] = feeReport("Synthetic" + mark + "FeeMint");
    cases[name + " after the fee mint"] = feeReport("SyntheticFeeMint" + mark);
  }
  for (const [name, observation] of Object.entries(cases)) {
    const preview = await new RouteQuoteService({ quote: async () => observation }, tools).preview(previewRequest);
    assert.equal(preview.state, "unavailable", name);
    for (const entry of previewEntries(preview)) assert.deepEqual([entry.state, entry.value], ["unavailable", null], name);
    assert.deepEqual(preview.request, previewRequest, name);
  }
  // A blank or missing fee mint names no other asset, so only its own field stays empty.
  for (const [feeMint, state] of [
    ["", "unavailable"], [" \t", "unavailable"], ["\u2028", "unavailable"], [null, "unknown"], [undefined, "unknown"],
  ] as const) {
    const { quote, fees } = await new RouteQuoteService({ quote: async () => feeReport(feeMint) }, tools).preview(previewRequest);
    const name = "fee mint " + JSON.stringify(feeMint);
    assert.deepEqual([fees.feeMint.state, fees.feeMint.value], [state, null], name);
    assert.deepEqual([quote.outAmount.value, fees.feeBps.value], [5n, 25], name);
  }
  const valid = await new RouteQuoteService({ quote: async () => report({
    quote: { routePlan: [{ ...step, taker: "synthetic-taker" }] }, fees: { referralAccount: "synthetic-referral" },
  }) }, tools).preview(previewRequest);
  assert.deepEqual(valid.quote.routePlan.value, [step]);
  assert.deepEqual(Object.keys(valid.fees).filter(key => /taker|referral|wallet|sign(er|ing)/i.test(key)), []);
});

test("route preview keeps an empty route plan unknown and observed zero fees observed", async () => {
  const preview = (quote: object, fees: object) => new RouteQuoteService({ quote: async request => ({
    state: "observed", context: fixture.context, value: { request, quote, fees },
  }) }, tools).preview(previewRequest);
  const empty = await preview({ routePlan: [] }, {});
  assert.equal(empty.state, "unknown");
  assert.deepEqual([empty.quote.routePlan.state, empty.quote.routePlan.value], ["unknown", null]);
  const zero = await preview({ routePlan: [], outAmount: 0n }, { feeBps: 0, signatureFeeLamports: 0n });
  assert.equal(zero.state, "observed");
  assert.equal(zero.quote.routePlan.state, "unknown");
  assert.deepEqual([zero.quote.outAmount.state, zero.quote.outAmount.value], ["observed", 0n]);
  assert.deepEqual([zero.fees.feeBps.state, zero.fees.feeBps.value], ["observed", 0]);
  assert.deepEqual([zero.fees.signatureFeeLamports.state, zero.fees.signatureFeeLamports.value], ["observed", 0n]);
  assert.deepEqual([zero.fees.rentFeeLamports.state, zero.fees.rentFeeLamports.value], ["unknown", null]);
});

// Marketplace search over hostile query and document text.
const named = (id: string, name: string, symbol: string, address: string): SearchDocument => ({
  ...searchDocuments()[0]!, id, name: fact(name), symbol: fact(symbol),
  address: fact({ chain: "simulation", address }),
});
const hostileDocuments = (): SearchDocument[] => [
  ...searchDocuments(),
  named("greek-project", "\u039f\u0394\u039f\u03a3\u039a\u039f\u0399\u039d", "ODO", "MintGreek"),
  named("cafe-project", "Caf\u00e9 Mead\u200bow", "CFM", "MintCafe"),
  named("frog-project", "C++ (Frog) [v2] .*", "\u{1f438}\u{1f438}ab", "MintFrog"),
];
const matchOf = (index: MarketSearchIndex, query: string, id: string) =>
  index.search(query).results.find(row => row.id === id)?.match;

test("search treats compatibility, invisible and spacing variants of a query alike", () => {
  const index = new MarketSearchIndex(hostileDocuments());
  const cases: readonly (readonly [string, readonly string[]])[] = [
    ["alpha-project", [
      "al\u0000pha", "al\u001bpha", "al\u009fpha", "al\u200bpha", "al\u00adpha", "al\ufe0fpha", "al\ud800pha",
      "\u202ealpha", "\u2066alpha\u2069", "\uff41\uff4c\uff50\uff48\uff41", "alpha  orchard", "alpha\torchard",
      "alpha\r\norchard", "alpha\u0085orchard", "alpha\u2028orchard", "alpha\u3000orchard", "alpha\u00a0orchard",
    ]],
    // Final sigma: each query here starts the same word.
    ["greek-project", ["\u039f\u0394\u039f\u03a3", "\u03bf\u03b4\u03bf\u03c2", "\u03bf\u03b4\u03bf\u03c3"]],
    ["cafe-project", ["cafe\u0301 meadow", "cafe\u200b\u0301", "CAF\u00c9 MEADOW"]],
    ["frog-project", ["c++ (f", "C++ (FROG) [V2] .*"]],
  ];
  for (const [id, queries] of cases) {
    for (const query of queries) {
      assert.equal(matchOf(index, query, id), "prefix", JSON.stringify(query));
      assert.equal(index.search(query).query, query.trim(), "the result echoes the trimmed input");
    }
  }
  // Metacharacters are literal text and never act as a pattern.
  for (const query of [".*", ".+", "^", "$", "\\", "(", "[a-z]+", "a|b", "(?:alpha)*"])
    assert.equal(index.search(query).total, 0, query);
});

test("search typo tolerance counts code points rather than UTF-16 units", () => {
  const index = new MarketSearchIndex(hostileDocuments());
  // One emoji left out of the symbol is a single typo.
  assert.equal(matchOf(index, "\u{1f438}ab", "frog-project"), "approximate-prefix");
  // Two characters are too short for approximation, whatever their UTF-16 length.
  assert.equal(matchOf(index, "\u{1f438}x", "frog-project"), undefined);
});

test("search browses on blank queries and keeps exact address matching byte-exact", () => {
  const documents = hostileDocuments();
  const index = new MarketSearchIndex(documents);
  for (const query of ["", "   ", "\t\r\n", "\u3000", "\u0085", "\u200b", "\u0000\u0007", "\u202e\u2066", "\ud800"]) {
    const result = index.search(query);
    assert.equal(result.total, documents.length, JSON.stringify(query));
    assert.ok(result.results.every(row => row.match === "browse"), JSON.stringify(query));
    assert.deepEqual(result.results, index.search("").results);
  }
  assert.equal(matchOf(index, " MintAlpha ", "alpha-project"), "exact-address");
  for (const query of ["mintalpha", "MintAlpha\u200b", "Mint\u0000Alpha", "\uff2dintAlpha"])
    assert.notEqual(matchOf(index, query, "alpha-project"), "exact-address", JSON.stringify(query));
});

test("search rejects oversized and non-string queries with one stable error", () => {
  const index = new MarketSearchIndex(hostileDocuments());
  const stable = { name: "TypeError", message: "Invalid search parameters" };
  assert.equal(index.search("x".repeat(128)).total, 0);
  assert.equal(index.search("  " + "x".repeat(128) + "  ").total, 0);
  // Eighteen-fold NFKC expansion of a maximal query is still handled.
  assert.equal(index.search("\ufdfa".repeat(128)).total, 0);
  for (const query of ["x".repeat(129), "\u200b".repeat(129), "x".repeat(1_000_000)])
    assert.throws(() => index.search(query), stable);
  for (const query of [undefined, null, 7, 7n, {}, ["alpha"], Symbol("alpha"), { trim: () => "alpha" }]) {
    // An explicit undefined query has no default, unlike sort and limit.
    assert.throws(() => index.search(query as unknown as string), stable);
  }
  for (const sort of ["toString", "__proto__", ""])
    assert.throws(() => index.search("alpha", sort as typeof MARKET_SORTS[number]), stable);
});

test("search handles arbitrary query text without internal errors or order dependence", () => {
  const documents = hostileDocuments();
  const index = new MarketSearchIndex(documents);
  const reversed = new MarketSearchIndex([...documents].reverse());
  fc.assert(fc.property(fc.string({ unit: "binary", maxLength: 128 }), query => {
    if (query.trim().length > 128) {
      assert.throws(() => index.search(query), { name: "TypeError", message: "Invalid search parameters" });
      return;
    }
    const result = index.search(query);
    assert.deepEqual(index.search(query), result);
    assert.deepEqual(reversed.search(query), result);
  }), seeds(51116));
});

test("search ignores invisible insertions, letter case and full-width forms", () => {
  const index = new MarketSearchIndex(searchDocuments());
  const typed = [..."alpha orchard"];
  const invisible = fc.constantFrom(
    "\u0000", "\u0007", "\u007f", "\u009f", "\u00ad", "\u034f", "\u200b", "\u200c", "\u200d", "\u200e", "\u202e",
    "\u2060", "\u2066", "\ufe0f", "\ufeff", "\u{e0041}", "\ud800",
  );
  const forms = fc.array(fc.constantFrom("lower", "upper", "wide"), { minLength: typed.length, maxLength: typed.length });
  const insertions = fc.array(fc.tuple(fc.nat({ max: typed.length }), invisible), { maxLength: 12 });
  fc.assert(fc.property(forms, insertions, (form, inserted) => {
    const units = typed.map((letter, i) => form[i] === "upper" ? letter.toUpperCase()
      : form[i] === "lower" ? letter
      : letter === " " ? "\u3000" : String.fromCharCode(letter.charCodeAt(0) + 0xfee0));
    for (const [position, character] of inserted) units.splice(position, 0, character);
    assert.equal(matchOf(index, units.join(""), "alpha-project"), "prefix");
  }), seeds(51117));
});

test("search matches plain ASCII text and the full Unicode fold alike", () => {
  const letters = fc.string({ unit: fc.constantFrom("a", "A", "b", "c", "I", " ", ".", "-"), maxLength: 8 });
  // Only the name can match. Other text fields hold one unrelated symbol.
  const matched = (name: string, query: string) =>
    new MarketSearchIndex([named("\u2603", name, "\u2603", "\u2603")]).search(query).results[0]?.match;
  fc.assert(fc.property(letters.filter(name => name.trim() !== ""), letters, (name, query) => {
    const expected = matched(name, query);
    // A soft hyphen sends the same letters down the non-ASCII path.
    assert.equal(matched(name + "\u00ad", query), expected);
    assert.equal(matched(name, query + "\u00ad"), expected);
  }), { seed: 51119, numRuns: 500 });
});

test("search ties resolve identically for every input order and repeated call", () => {
  // Tiny value domains force collisions on every rank key except the project id.
  // Several ids normalize alike, so their order must come from the raw text.
  const ids = ["A", "B", "a", "b", "\uff21", "\u00e9", "e\u0301", "orchard-1", "orchard-10", "orchard-2"];
  const row = fc.record({
    name: fc.constantFrom("Orchard", "Orchard Grove", "Orchrd", "Meadow"),
    address: fc.constantFrom("MintShared", "MintSharedLonger", "MintOther"),
    metric: fc.constantFrom(null, 0, 1),
    basis: fc.constantFrom("quote-raised", "tokens-sold"),
  });
  const rows = fc.shuffledSubarray(ids, { minLength: 2 }).chain(chosen =>
    fc.tuple(...chosen.map(id => row.map(values => ({ id, ...values })))));
  const cases = rows.chain(original => fc.tuple(fc.constant(original),
    fc.shuffledSubarray(original, { minLength: original.length, maxLength: original.length })));
  const build = (input: readonly { id: string; name: string; address: string; metric: number | null; basis: string }[]) =>
    new MarketSearchIndex(input.map(({ id, name, address, metric, basis }): SearchDocument => ({
      ...named(id, name, "TIE", address),
      rankingInputs: {
        recency: rankingEvidence(metric), volume: rankingEvidence(metric, true), holders: rankingEvidence(metric),
        graduationProgress: metric === null ? missing<number>() : progress(metric, basis),
      },
    })));
  const matchRank = { "exact-address": 0, prefix: 1, "approximate-prefix": 2, browse: 3 };
  fc.assert(fc.property(cases, ([original, shuffled]) => {
    const first = build(original), second = build(shuffled);
    for (const sort of MARKET_SORTS) {
      const value = (hit: SearchHit): number => {
        const entry = hit.rankingInputs[sort];
        const ranked = entry.state === "observed" && (sort !== "graduationProgress" || entry.method === "quote-raised");
        return ranked ? entry.value : -1;
      };
      const expected = (a: SearchHit, b: SearchHit): number =>
        Number(b.match === "exact-address") - Number(a.match === "exact-address") || value(b) - value(a) ||
        matchRank[a.match] - matchRank[b.match] || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
      for (const query of ["", "tie", "orchard", "Orchad", "MintShared", "a", "absent-query"]) {
        const result = first.search(query, sort);
        assert.deepEqual(first.search(query, sort), result);
        assert.deepEqual(second.search(query, sort), result);
        assert.deepEqual(result.results, [...result.results].sort(expected));
        // A page is always the head of the same total order.
        assert.deepEqual(second.search(query, sort, 2).results, result.results.slice(0, 2));
      }
    }
  }), seeds(51118));
});
