/** Driver-free domain contracts. Each accepts a fresh implementation and
 * (where durable) a factory reopening that same isolated backing store. */
import assert from "node:assert/strict";
import type { AccountReference, Repository } from "@bark/project";
import { ListingService, MarketSearchStore, type ListingRecord, type SearchIndexSnapshot, type PrivateWatchlistStore, type WatchlistStore } from "../src/index.js";
import { synthetic as fixture, subject, searchDocuments } from "../test/fixtures/domain.synthetic.js";

export function listingRepositoryContract(
  repository: Repository<ListingRecord>,
  reopen: () => Repository<ListingRecord> = () => repository,
): void {
  const service = new ListingService(repository);
  assert.equal(service.get(fixture.projectId), null);
  assert.equal(service.delist(fixture.projectId, "owner-request", fixture.actor, fixture.delistedAt), null);
  const first = service.review(subject({ status: "unknown" }), fixture.actor, fixture.reviewAt);
  assert.equal(first.record.status, "pending");
  assert.equal(first.record.originState, "unknown");
  const admitted = service.review(subject({ status: "observed", value: "bark-launched", evidence: fixture.ref }), fixture.actor, fixture.secondReviewAt);
  assert.equal(admitted.record.status, "listed");
  assert.deepEqual(admitted.record.admission.evidenceReferences, [fixture.ref]);
  const result = service.delist(fixture.projectId, "owner-request", fixture.actor, fixture.delistedAt)!;
  assert.deepEqual(result.history.map(row => row.status), ["pending", "listed", "delisted"]);
  assert.deepEqual(result.history.map(row => row.audit.action), ["admission", "admission", "delist"]);
  const retained = structuredClone(result);
  Object.assign(result.record.audit, { actorId: "synthetic-mutation" });
  assert.deepEqual(service.get(fixture.projectId), retained);
  const again = reopen();
  const restored = new ListingService(again);
  assert.deepEqual(restored.get(fixture.projectId), retained);
  assert.deepEqual(again.history(fixture.projectId).map(row => row.version), [1, 2, 3]);
  assert.throws(() => restored.review(subject({ status: "unknown" }), fixture.actor, fixture.delistedAt), { name: "ListingConflictError" });
  assert.throws(() => restored.delist(fixture.projectId, "owner-request", fixture.actor, fixture.delistedAt), { name: "ListingConflictError" });
  assert.deepEqual(restored.get(fixture.projectId), retained, "terminal failures cannot rewrite history");
}

export function searchRepositoryContract(
  repository: Repository<SearchIndexSnapshot>,
  reopen: () => Repository<SearchIndexSnapshot> = () => repository,
): void {
  const id = "synthetic-feed/confirmed";
  const store = new MarketSearchStore(repository, id);
  assert.equal(store.get(), null);
  const docs = searchDocuments();
  const first = store.rebuild(docs).snapshot(id);
  assert.equal(first.documents.length, docs.length);
  assert.equal(store.get()!.search("MintAlpha").results[0]?.id, fixture.projectId);
  const again = reopen();
  const restored = new MarketSearchStore(again, id);
  assert.deepEqual(restored.get()?.snapshot(id), first);
  assert.deepEqual(restored.rebuild([...docs].reverse()).snapshot(id), first);
  assert.equal(again.history(id).length, 1, "equivalent ordering must be a no-op");
  Object.assign(docs[0], { id: "synthetic-mutated-input" });
  Object.assign(restored.get()!.snapshot(id).documents[0], { id: "synthetic-mutated-read" });
  assert.deepEqual(restored.get()?.snapshot(id), first);
  const final = restored.rebuild([]);
  assert.deepEqual(final.snapshot(id), { id, documents: [] });
  assert.equal(again.history(id).length, 2);
  assert.deepEqual(again.history(id)[0]?.value, first, "replacement must retain first fact set");
  const finalRepo = reopen();
  assert.deepEqual(new MarketSearchStore(finalRepo, id).get()?.snapshot(id), { id, documents: [] });
  assert.equal(new MarketSearchStore(finalRepo, "synthetic-feed/finalized").get(), null);
}

export function privateWatchlistRepositoryContract(
  store: Pick<PrivateWatchlistStore, "forAccount">,
  reopen: () => Pick<PrivateWatchlistStore, "forAccount"> = () => store,
): void {
  const owner = { id: "synthetic-owner", mode: "paper" } as const;
  const scopes: AccountReference[] = [
    owner, { ...owner, mode: "demo" }, { ...owner, mode: "event", eventId: "synthetic-event-a" },
    { ...owner, mode: "event", eventId: "synthetic-event-b" }, { ...owner, id: "synthetic-other" },
  ];
  const listId = "synthetic-watchlist";
  const projects = scopes.map((_, index) => "synthetic-project-" + index);
  const views = scopes.map(scope => store.forAccount(scope));
  for (const [index, view] of views.entries()) {
    assert.equal(view.get(listId), null);
    assert.equal(view.remove(listId, projects[index]), null);
    assert.equal(view.alertReference(listId), null);
    const record = { id: listId, projectIds: [projects[index]] };
    assert.deepEqual(view.add(listId, projects[index]), record);
    assert.deepEqual(view.add(listId, projects[index]), record, "duplicate add is a no-op");
    (view.get(listId)!.projectIds as string[]).push("synthetic-mutation");
    assert.deepEqual(view.get(listId), record);
  }
  const resumed = reopen();
  for (const [index, scope] of scopes.entries()) {
    const view = resumed.forAccount(scope);
    assert.deepEqual(view.list(), [{ id: listId, projectIds: [projects[index]] }]);
    assert.deepEqual(JSON.parse(view.exportJson()), { account: scope, watchlists: view.list() });
    assert.deepEqual(view.alertReference(listId), { watchlistId: listId });
    for (const [otherIndex, otherProject] of projects.entries()) {
      if (otherIndex !== index) view.remove(listId, otherProject);
    }
    assert.deepEqual(view.get(listId)?.projectIds, [projects[index]]);
  }
  const ownerView = resumed.forAccount(owner);
  assert.deepEqual(ownerView.remove(listId, projects[0]), { id: listId, projectIds: [] });
  assert.deepEqual(ownerView.remove(listId, projects[0]), { id: listId, projectIds: [] });
  const final = reopen();
  assert.deepEqual(final.forAccount(owner).get(listId), { id: listId, projectIds: [] });
  assert.deepEqual(final.forAccount(scopes[1]).get(listId)?.projectIds, [projects[1]]);
}

/** Deliberately mutable, unscoped legacy data store (not the private journal). */
export function legacyWatchlistRepositoryContract(store: Pick<WatchlistStore, "set" | "get" | "delete">): void {
  const id = "synthetic-legacy-list";
  const values = ["synthetic-project-b", "synthetic-project-a", "synthetic-project-b"];
  assert.equal(store.get(id), null);
  const result = store.set(id, values);
  const expected = { id, projectIds: values.slice(0, 2) };
  assert.deepEqual(result, expected, "first-occurrence order must remain intact");
  values.push("synthetic-mutation");
  (result.projectIds as string[]).push("synthetic-mutation");
  assert.deepEqual(store.get(id), expected);
  assert.deepEqual(store.set(id, []), { id, projectIds: [] });
  assert.deepEqual(store.get(id), { id, projectIds: [] });
  store.delete(id);
  store.delete(id);
  assert.equal(store.get(id), null);
}
