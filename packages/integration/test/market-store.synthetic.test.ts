import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { FileRepository } from "@bark/project";
import { ListingService, MarketSearchStore, type ListingRecord, type SearchIndexSnapshot } from "@bark/market";
import { fileStoreContract, type StoreAdapter } from "./store-contract.js";

const clock = () => "2026-01-01T00:00:00.000Z";
type SyntheticListing = ListingRecord & { readonly synthetic: true };
function listing(suffix: string): SyntheticListing {
  return {
    synthetic: true,
    id: "synthetic-listing-" + suffix,
    status: "listed",
    admission: {
      state: "admitted", reason: "bark-origin-observed",
      evidenceReferences: [{ id: "synthetic-evidence", source: "synthetic", observedAt: clock() }],
    },
    originState: "observed", delistReason: null,
    audit: { action: "admission", actorId: "synthetic-reviewer", at: clock(), reason: "bark-origin-observed", status: "listed" },
  };
}

// The marketplace delegates versions, append and replay to the dedicated
// project repository. A stale create is a conflict; review itself supports
// intentional new revisions, not global idempotency.
const listings: StoreAdapter<SyntheticListing> = {
  open(path) {
    const repo = new FileRepository<SyntheticListing>(path, clock);
    const service = new ListingService(repo);
    return {
      append(record) { return repo.append(record, 0); },
      read() { return repo.all().map(row => service.get(row.id)!.record); },
    };
  },
  record: listing,
  mutateInput(record) { Object.assign(record.admission.evidenceReferences[0]!, { id: "synthetic-mutated" }); },
  mutateRead(rows) { Object.assign((rows[0] as ListingRecord).admission.evidenceReferences[0]!, { id: "synthetic-mutated-read" }); },
  duplicate: "reject",
  poisonedReads: "committed",
  diagnostic: /Invalid repository log at line 2/,
};

test("market listing repository satisfies the shared strict store contract", t => fileStoreContract(t, listings));

type SyntheticSnapshot = SearchIndexSnapshot & { readonly synthetic: true };
function searchCheckpoint(suffix: string): SyntheticSnapshot {
  const fact = <T>(value: T) => ({
    kind: "fact", state: "observed", value,
    source: "synthetic", observedAt: 1_799_999_900, modelCard: null,
    confidence: null, coverage: { examined: 1, total: null }, method: "synthetic.fact",
  }) as const;
  return {
    synthetic: true,
    id: "synthetic-market-source/" + suffix,
    documents: [{
      id: "synthetic-project-" + suffix,
      name: fact("Synthetic " + suffix), symbol: fact("SYN"),
      address: fact({ chain: "simulation", address: "SyntheticMint" + suffix }),
      rankingInputs: { recency: fact(1), volume: fact(2), holders: fact(3), graduationProgress: fact(4) },
    }],
  };
}

// Two source namespaces in one dedicated search repository. Rebuilding the
// same snapshot is a no-op, not an additional acknowledged revision.
const searchSnapshots: StoreAdapter<SyntheticSnapshot> = {
  open(path) {
    const repo = new FileRepository<SearchIndexSnapshot>(path, clock);
    return {
      append(record) { return new MarketSearchStore(repo, record.id).rebuild(record.documents); },
      read() { return repo.all().map(row => new MarketSearchStore(repo, row.id).get()!.snapshot(row.id)); },
    };
  },
  record: searchCheckpoint,
  mutateInput(record) { Object.assign(record.documents[0].name, { value: "Synthetic Edit" }); },
  mutateRead(rows) { Object.assign((rows[0] as SearchIndexSnapshot).documents[0].name, { value: "Synthetic Read Edit" }); },
  duplicate: "no-op",
  poisonedReads: "committed",
  diagnostic: /Invalid repository log at line 2/,
};

test("market search checkpoints satisfy the shared strict store contract", t => fileStoreContract(t, searchSnapshots));

test("market review does not advance listing history on a failed persistence", t => {
  const dir = mkdtempSync(join(tmpdir(), "bark-market-journal-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "listings.synthetic.jsonl");
  const saved = join(dir, "saved.synthetic.jsonl");
  const service = new ListingService(new FileRepository<ListingRecord>(path, clock));
  const projectId = "synthetic-listing";
  const actor = "synthetic-reviewer";
  const pending = service.review({ projectId, origin: { status: "unknown" } }, actor, clock());
  const bytes = readFileSync(path);
  const observed = { projectId, origin: { status: "observed", value: "bark-launched",
    evidence: { id: "synthetic-origin", source: "synthetic", observedAt: clock() } } } as const;
  renameSync(path, saved);
  mkdirSync(path);
  assert.throws(() => service.review(observed, actor, clock()));
  assert.deepEqual(service.get(projectId), pending);
  rmSync(path, { recursive: true });
  renameSync(saved, path);
  assert.throws(() => service.review(observed, actor, clock()));
  assert.deepEqual(readFileSync(path), bytes);
  const reopened = new ListingService(new FileRepository<ListingRecord>(path, clock));
  assert.deepEqual(reopened.get(projectId), pending);
  const result = reopened.review(observed, actor, clock());
  assert.equal(result.record.status, "listed");
  assert.equal(result.history.length, 2);
  assert.deepEqual(new ListingService(new FileRepository<ListingRecord>(path, clock)).get(projectId), result);
});
