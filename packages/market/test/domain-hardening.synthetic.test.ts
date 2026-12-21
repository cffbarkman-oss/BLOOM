import assert from "node:assert/strict";
import test from "node:test";
import fc from "fast-check";
import { FileRepository, InMemoryRepository, type EvidenceReference, type Repository } from "@bark/project";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  barkOnlyAdmission, referenceCopy, ListingService, ListingConflictError, DELIST_REASONS,
  MarketSearchIndex, MarketSearchStore, MARKET_SORTS,
  type AdmissionSubject, type AdmissionDecision, type ListingRecord, type SearchDocument, type SearchIndexSnapshot,
} from "../src/index.js";
import { synthetic as fixture, fact, missing, progress, subject, searchDocuments } from "./fixtures/domain.synthetic.js";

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
