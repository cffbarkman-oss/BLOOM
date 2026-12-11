import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FileRepository, InMemoryRepository, type Repository } from "@bark/project";
import {
  ListingService, MarketSearchIndex, MarketSearchStore, MARKET_SORTS,
  type ListingRecord, type SearchIndexSnapshot,
} from "../src/index.js";
import { synthetic as fixture, fact, subject, searchDocuments } from "./fixtures/domain.synthetic.js";

const clock = () => fixture.reviewAt;

test("listing memory and file histories agree; admission and delist audit survive a reopen", t => {
  const dir = mkdtempSync(join(tmpdir(), "bark-market-listings-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const filePath = join(dir, "listing.synthetic.jsonl");
  const memory = new InMemoryRepository<ListingRecord>(clock);
  const file = new FileRepository<ListingRecord>(filePath, clock);
  const history = (repository: Repository<ListingRecord>) => {
    const service = new ListingService(repository);
    service.review(subject({ status: "unknown" }), fixture.actor, fixture.reviewAt);
    service.review(subject({ status: "observed", value: "bark-launched", evidence: fixture.ref }), fixture.actor, fixture.secondReviewAt);
    return service.delist(fixture.projectId, "owner-request", fixture.actor, fixture.delistedAt)!;
  };
  const expected = history(memory);
  assert.deepEqual(history(file), expected);
  const service = new ListingService(new FileRepository<ListingRecord>(filePath, clock));
  const replayed = service.get(fixture.projectId)!;
  assert.deepEqual(replayed, expected);
  assert.deepEqual(replayed.history.map(record => record.audit.action), ["admission", "admission", "delist"]);
  assert.deepEqual(replayed.history.map(record => record.status), ["pending", "listed", "delisted"]);
  assert.deepEqual(replayed.record.admission.evidenceReferences, [fixture.ref]);
  Object.assign(replayed.record.admission.evidenceReferences[0], { id: "synthetic-edited" });
  assert.deepEqual(service.get(fixture.projectId), expected);
  assert.throws(() => service.review(subject({ status: "unknown" }), fixture.actor, fixture.delistedAt), { name: "ListingConflictError" });
});

test("listing refuses malformed persisted domain history rather than publishing a partial record", t => {
  const dir = mkdtempSync(join(tmpdir(), "bark-market-listings-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "listing.synthetic.jsonl");
  const repo = new FileRepository<ListingRecord>(path, clock);
  const valid = new ListingService(new InMemoryRepository<ListingRecord>(clock))
    .review(subject({ status: "unknown" }), fixture.actor, fixture.reviewAt).record;
  const malformed = {
    ...valid, synthetic: true, audit: { ...valid.audit, status: "refused" as const },
  };
  // Generic repository envelopes do not establish valid domain history.
  repo.append(malformed, 0);
  repo.append(valid, 1);
  const before = readFileSync(path);
  const reopened = new ListingService(new FileRepository<ListingRecord>(path, clock));
  assert.throws(() => reopened.get(fixture.projectId), /Invalid listing decision/);
  assert.throws(() => reopened.review(subject({ status: "unknown" }), fixture.actor, fixture.secondReviewAt), /Invalid listing decision/);
  assert.deepEqual(readFileSync(path), before);
});

test("persisted search rebuilds deterministically across input order and file reopen", t => {
  const dir = mkdtempSync(join(tmpdir(), "bark-market-search-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "search.synthetic.jsonl");
  const id = "synthetic-feed/confirmed";
  const repository = new FileRepository<SearchIndexSnapshot>(path, clock);
  const store = new MarketSearchStore(repository, id);
  const memory = new MarketSearchStore(new InMemoryRepository<SearchIndexSnapshot>(clock), id);
  assert.equal(store.get(), null);
  const docs = structuredClone(searchDocuments());
  const first = store.rebuild(docs);
  assert.deepEqual(memory.rebuild(docs).snapshot(id), first.snapshot(id));
  assert.deepEqual(repository.get(id)?.value, first.snapshot(id));
  const bytes = readFileSync(path);
  const reopenedRepo = new FileRepository<SearchIndexSnapshot>(path, clock);
  const reopened = new MarketSearchStore(reopenedRepo, id);
  const reordered = docs.map(doc => ({
    rankingInputs: doc.rankingInputs, address: doc.address, symbol: doc.symbol, id: doc.id, name: doc.name,
  })).reverse();
  const rebuilt = reopened.rebuild(reordered);
  assert.deepEqual(rebuilt.snapshot(id), first.snapshot(id));
  assert.equal(reopenedRepo.history(id).length, 1);
  assert.deepEqual(readFileSync(path), bytes);
  for (const sort of MARKET_SORTS) {
    assert.deepEqual(reopened.get()!.search("", sort), first.search("", sort));
    const exact = reopened.get()!.search("MintAlpha", sort).results[0];
    assert.equal(exact.match, "exact-address");
    assert.deepEqual(Object.keys(exact.rankingInputs).sort(), [...MARKET_SORTS].sort());
  }
  assert.ok(reopened.get()!.search("Alpa").results.some(hit => hit.id === "alpha-project" && hit.match === "approximate-prefix"));
  assert.deepEqual(reopened.get()!.search("", "volume").results.at(-1)?.rankingInputs.volume.value, null);
  Object.assign(docs[0], { id: "synthetic-edited" });
  Object.assign(rebuilt.snapshot(id).documents[0], { id: "synthetic-edited-output" });
  assert.deepEqual(reopened.get()!.snapshot(id), first.snapshot(id));
});

test("search snapshot replacement persists changed listed facts including the empty listing set", t => {
  const dir = mkdtempSync(join(tmpdir(), "bark-market-search-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "search.synthetic.jsonl");
  const id = "synthetic-feed/finalized";
  const repo = new FileRepository<SearchIndexSnapshot>(path, clock);
  const store = new MarketSearchStore(repo, id);
  store.rebuild(searchDocuments());
  const docs = searchDocuments().slice(1).map(doc => ({
    ...doc, rankingInputs: { ...doc.rankingInputs, holders: fact(100) },
  }));
  const changed = store.rebuild(docs);
  assert.equal(changed.search("MintAlpha").results.some(hit => hit.id === "alpha-project"), false);
  assert.equal(changed.search("", "holders").results[0].rankingInputs.holders.value, 100);
  store.rebuild([]);
  const reopened = new MarketSearchStore(new FileRepository<SearchIndexSnapshot>(path, clock), id);
  assert.deepEqual(reopened.get()?.search("").results, []);
  assert.equal(repo.history(id).length, 3);
});

test("search allowlists ranking evidence and omits arbitrary placement metadata", () => {
  const docs = structuredClone(searchDocuments());
  const volume = docs[0].rankingInputs.volume;
  Object.assign(volume, { paidPlacement: 1000 });
  Object.assign(volume.coverage, { paidPlacement: 1000 });
  Object.assign(docs[0].rankingInputs, { paidPlacement: 1000 });
  const index = new MarketSearchIndex(docs);
  assert.equal(JSON.stringify(index.snapshot("synthetic-feed/confirmed")).includes("paidPlacement"), false);
  assert.equal(JSON.stringify(index.search("")).includes("paidPlacement"), false);
});

test("search store validates persisted snapshot content before reuse or replacement", t => {
  const dir = mkdtempSync(join(tmpdir(), "bark-market-search-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "search.synthetic.jsonl");
  const id = "synthetic-feed/confirmed";
  const docs = searchDocuments();
  const repo = new FileRepository<SearchIndexSnapshot>(path, clock);
  repo.append({ id, documents: [docs[0], docs[0]] }, 0);
  const bytes = readFileSync(path);
  const reopened = new MarketSearchStore(new FileRepository<SearchIndexSnapshot>(path, clock), id);
  assert.throws(() => reopened.get(), /duplicate project id/);
  assert.throws(() => reopened.rebuild(docs), /duplicate project id/);
  assert.deepEqual(readFileSync(path), bytes);
});
