import assert from "node:assert/strict";
import test from "node:test";
import fc from "fast-check";
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { FileRepository, InMemoryRepository, type AccountReference } from "@bark/project";
import {
  PrivateWatchlistStore, WatchlistStore, ListingService, ListingConflictError, MarketSearchStore,
  type Watchlist, type ListingRecord, type SearchIndexSnapshot,
} from "../src/index.js";
import { synthetic as fixture, subject, searchDocuments } from "./fixtures/domain.synthetic.js";

const clock = () => fixture.reviewAt;
const seedOptions = (seed: number) => ({ seed, numRuns: 200 });
const ids = fc.constantFrom("synthetic-a", "synthetic-b", "synthetic-c", "synthetic-ａ", "synthetic-é", "synthetic-e\u0301");
const scopes = [
  { id: "synthetic-acct", mode: "paper" },
  { id: "synthetic-acct", mode: "demo" },
  { id: "synthetic-acct", mode: "live" },
  { id: "synthetic-acct", mode: "event", eventId: "synthetic-event" },
  { id: "synthetic-acct", mode: "event", eventId: "synthetic-event-other" },
  { id: "synthetic-acct-other", mode: "paper" },
] satisfies AccountReference[];
type Action = { account: number; list: string; project: string; add: boolean };
const changes = fc.array(fc.record({
  account: fc.integer({ min: 0, max: scopes.length - 1 }), list: ids, project: ids, add: fc.boolean(),
}), { minLength: 1, maxLength: 16 });

function exerciseWatchlists(store: PrivateWatchlistStore, actions: readonly Action[]): readonly string[] {
  const clients = scopes.map(scope => store.forAccount(scope));
  const model = scopes.map(() => new Map<string, Set<string>>());
  const expectLists = (i: number): Watchlist[] => Array.from(model[i], ([id, projects]) => ({
    id, projectIds: [...projects].sort(),
  })).sort((a, b) => a.id < b.id ? -1 : 1);
  for (const { account, list, project, add } of actions) {
    const existing = model[account].get(list);
    if (add) {
      const projects = existing ?? new Set<string>();
      projects.add(project);
      model[account].set(list, projects);
    } else existing?.delete(project);
    const expected = expectLists(account).find(row => row.id === list) ?? null;
    const client = clients[account];
    const observed = add ? client.add(list, project) : client.remove(list, project);
    assert.deepEqual(observed, expected);
    if (observed) (observed.projectIds as string[]).push("synthetic-output-only");
    assert.deepEqual(client.get(list), expected);
    // Repeat operation: it must remain a no-op with the same detached result.
    assert.deepEqual(add ? client.add(list, project) : client.remove(list, project), expected);
    for (let i = 0; i < clients.length; i++) {
      assert.deepEqual(clients[i].list(), expectLists(i));
      const exists = model[i].has(list);
      assert.deepEqual(clients[i].alertReference(list), exists ? { watchlistId: list } : null);
      assert.deepEqual(JSON.parse(clients[i].exportJson()), { account: scopes[i], watchlists: expectLists(i) });
    }
  }
  return clients.map(client => client.exportJson());
}

test("private watchlist account state models agree in memory and file, preserving opaque Unicode ids", t => {
  const dir = mkdtempSync(join(tmpdir(), "bark-private-watchlist-model-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "watchlists.synthetic.jsonl");
  fc.assert(fc.property(changes, actions => {
    rmSync(path, { force: true });
    const expected = exerciseWatchlists(PrivateWatchlistStore.memory(clock), actions);
    assert.deepEqual(exerciseWatchlists(PrivateWatchlistStore.file(path, clock), actions), expected);
    const restored = PrivateWatchlistStore.file(path, clock);
    assert.deepEqual(scopes.map(scope => restored.forAccount(scope).exportJson()), expected);
  }), seedOptions(51110));
});

test("private watchlist: invalid scopes and IDs leave list unchanged", () => {
  fc.assert(fc.property(ids, fc.integer({ min: 257, max: 1024 }), (project, length) => {
    const store = PrivateWatchlistStore.memory(clock);
    const scope = scopes[0];
    const watchlists = store.forAccount(scope);
    const list = "synthetic-list";
    const expected = watchlists.add(list, project);
    for (const id of ["", " \t ", "x".repeat(length)]) {
      assert.throws(() => watchlists.add(id, project), TypeError);
      assert.throws(() => watchlists.remove(list, id), TypeError);
      assert.throws(() => watchlists.get(id), TypeError);
      assert.throws(() => watchlists.alertReference(id), TypeError);
      assert.throws(() => store.forAccount({ ...scope, id }), TypeError);
    }
    for (const malformed of [
      { mode: "event", id: scope.id },
      { mode: "event", id: scope.id, eventId: "" },
      { ...scope, eventId: "synthetic-extra" },
      { mode: "other", id: scope.id },
      { ...scope, id: 123 },
      { ...scope, notes: "synthetic-extra" },
      null,
    ]) assert.throws(() => store.forAccount(malformed as AccountReference), TypeError);
    assert.deepEqual(watchlists.get(list), expected);
  }), seedOptions(51111));
});

test("legacy local watchlist CRUD agrees with a first-occurrence ordered-set model", () => {
  const operations = fc.array(fc.record({ list: ids, projects: fc.option(fc.array(ids, { maxLength: 10 }), { nil: null }) }), { minLength: 1, maxLength: 15 });
  fc.assert(fc.property(operations, actions => {
    const store = new WatchlistStore();
    const model = new Map<string, readonly string[]>();
    for (const { list, projects } of actions) {
      if (projects === null) {
        store.delete(list);
        model.delete(list);
      } else {
        const input: string[] = projects.slice();
        const expected = Array.from(new Set(projects));
        model.set(list, expected);
        const result = store.set(list, input);
        assert.deepEqual(result.projectIds, expected);
        input.push("synthetic-input-only");
        (result.projectIds as string[]).push("synthetic-output-only");
      }
      assert.deepEqual(store.get(list), model.has(list) ? { id: list, projectIds: model.get(list) } : null);
      const before = store.get(list);
      assert.throws(() => store.set(list, [""]), TypeError);
      assert.throws(() => store.set(" ", [list]), TypeError);
      assert.throws(() => store.set(list, new Array<string>(3)), TypeError);
      assert.deepEqual(store.get(list), before);
    }
  }), seedOptions(51112));
});

test("all durable market stores reject malformed or truncated local journals without repairing them", t => {
  const dir = mkdtempSync(join(tmpdir(), "bark-market-corrupt-journals-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const paths = [
    join(dir, "listing.synthetic.jsonl"),
    join(dir, "search.synthetic.jsonl"),
    join(dir, "watchlist.synthetic.jsonl"),
  ];
  const open = [
    () => new ListingService(new FileRepository<ListingRecord>(paths[0], clock)),
    () => new MarketSearchStore(new FileRepository<SearchIndexSnapshot>(paths[1], clock), "synthetic-snapshot"),
    () => PrivateWatchlistStore.file(paths[2], clock),
  ];
  new ListingService(new FileRepository<ListingRecord>(paths[0], clock)).review(subject({ status: "unknown" }), fixture.actor, fixture.reviewAt);
  new MarketSearchStore(new FileRepository<SearchIndexSnapshot>(paths[1], clock), "synthetic-snapshot").rebuild(searchDocuments());
  PrivateWatchlistStore.file(paths[2], clock).forAccount(scopes[0]).add("synthetic-list", "synthetic-project");
  const original = paths.map(path => readFileSync(path));
  for (let i = 0; i < paths.length; i++) {
    for (const damaged of [
      original[i].subarray(0, -1), // missing line terminator
      original[i].subarray(0, -5), // torn final row
      Buffer.concat([original[i], Buffer.from("{\n")]), // invalid JSON line
      Buffer.concat([original[i], Buffer.from("null\n")]), // valid JSON, wrong envelope
      Buffer.concat([original[i], original[i]]), // duplicate revision
    ]) {
      writeFileSync(paths[i], damaged);
      assert.throws(open[i]);
      assert.deepEqual(readFileSync(paths[i]), damaged);
    }
    // The original journal is still usable once restored by the fixture owner.
    writeFileSync(paths[i], original[i]);
    assert.doesNotThrow(open[i]);
  }
});

test("one local writer serializes competing listing, watchlist and search callers", async t => {
  const dir = mkdtempSync(join(tmpdir(), "bark-market-concurrent-model-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const listingPath = join(dir, "listing.synthetic.jsonl");
  const listing = new ListingService(new FileRepository<ListingRecord>(listingPath, clock));
  listing.review(subject({ status: "unknown" }), fixture.actor, fixture.reviewAt);
  const delists = await Promise.allSettled(Array.from({ length: 8 }, () =>
    Promise.resolve().then(() => listing.delist(fixture.projectId, "owner-request", fixture.actor, fixture.delistedAt))));
  assert.equal(delists.filter(result => result.status === "fulfilled").length, 1);
  for (const result of delists) if (result.status === "rejected") assert.ok(result.reason instanceof ListingConflictError);
  assert.equal(new ListingService(new FileRepository<ListingRecord>(listingPath, clock)).get(fixture.projectId)?.history.length, 2);

  const watchlistPath = join(dir, "watchlist.synthetic.jsonl");
  const store = PrivateWatchlistStore.file(watchlistPath, clock);
  const clients = [store.forAccount(scopes[0]), store.forAccount(scopes[0])];
  await Promise.all(Array.from({ length: 8 }, (_, i) => Promise.resolve().then(() =>
    clients[i % clients.length].add("synthetic-list", "synthetic-project-" + (i % 4)))));
  const restored = PrivateWatchlistStore.file(watchlistPath, clock).forAccount(scopes[0]);
  assert.deepEqual(restored.get("synthetic-list")?.projectIds, Array.from({ length: 4 }, (_, i) => "synthetic-project-" + i));
  assert.equal(readFileSync(watchlistPath, "utf8").trimEnd().split("\n").length, 4);

  const repo = new InMemoryRepository<SearchIndexSnapshot>(clock);
  const search = new MarketSearchStore(repo, "synthetic-snapshot");
  const docs = searchDocuments();
  const snapshots = await Promise.all(Array.from({ length: 8 }, (_, i) => Promise.resolve().then(() =>
    search.rebuild(i % 2 ? docs : [...docs].reverse()).snapshot(search.id))));
  for (const snapshot of snapshots) assert.deepEqual(snapshot, snapshots[0]);
  assert.equal(repo.history(search.id).length, 1);
});

test("private watchlist reopen rejects malformed historical domain snapshots", t => {
  const dir = mkdtempSync(join(tmpdir(), "bark-private-watchlist-history-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "watchlist.synthetic.jsonl");
  fc.assert(fc.property(ids, ids, (list, project) => {
    const account = scopes[0];
    const valid = {
      id: JSON.stringify([account.mode, account.id, null, list]), account, watchlistId: list, projectIds: [project],
    };
    for (const invalid of [
      { ...valid, projectIds: [project, project] },
      { ...valid, projectIds: ["synthetic-z", "synthetic-a"] },
      { ...valid, watchlistId: "" },
      { ...valid, projectIds: "not-an-array" },
      { ...valid, projectIds: [123] },
      { ...valid, extra: "unexpected-field" },
    ]) {
      // A correct generic envelope does not certify the private domain record.
      rmSync(path, { force: true });
      const repo = new FileRepository<{ id: string }>(path, clock);
      repo.append(invalid, 0);
      repo.append(valid, 1);
      const before = readFileSync(path);
      assert.throws(() => PrivateWatchlistStore.file(path, clock), /^Error: Cannot open private watchlist store$/);
      assert.deepEqual(readFileSync(path), before);
    }
  }), { ...seedOptions(51115), numRuns: 5, examples: [["synthetic-a", "synthetic-e\u0301"]] });
});
