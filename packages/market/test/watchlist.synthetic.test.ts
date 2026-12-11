import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { FileRepository, type AccountReference } from "@bark/project";
import { PrivateWatchlistStore, type AccountWatchlists } from "../src/watchlist.js";

const fixture = {
  synthetic: true,
  account: { id: "synthetic-account-a", mode: "paper" } as const,
  other: { id: "synthetic-account-b", mode: "paper" } as const,
  list: "synthetic-list-a",
  project: "synthetic-project-a",
  secondProject: "synthetic-project-z",
};
const clock = () => "2026-01-01T00:00:00.000Z";

function exerciseChanges(watchlists: AccountWatchlists): void {
  assert.equal(watchlists.get(fixture.list), null);
  assert.equal(watchlists.remove(fixture.list, fixture.project), null);
  assert.deepEqual(watchlists.list(), []);
  const first = watchlists.add(fixture.list, fixture.secondProject);
  assert.deepEqual(first, { id: fixture.list, projectIds: [fixture.secondProject] });
  const both = watchlists.add(fixture.list, fixture.project);
  assert.deepEqual(both, { id: fixture.list, projectIds: [fixture.project, fixture.secondProject] });
  assert.deepEqual(watchlists.add(fixture.list, fixture.project), both);
  assert.deepEqual(watchlists.remove(fixture.list, fixture.secondProject), { id: fixture.list, projectIds: [fixture.project] });
  assert.deepEqual(watchlists.remove(fixture.list, fixture.secondProject), watchlists.get(fixture.list));
  // A caller cannot change stored data by mutating a returned array or record.
  (watchlists.get(fixture.list)!.projectIds as string[]).push("synthetic-uncommitted");
  Object.assign(watchlists.list()[0]!, { id: "synthetic-renamed" });
  assert.deepEqual(watchlists.get(fixture.list), { id: fixture.list, projectIds: [fixture.project] });
}

test("private watchlists add and remove idempotently in memory; export is detached JSON", () => {
  const store = PrivateWatchlistStore.memory(clock);
  const watchlists = store.forAccount(fixture.account);
  exerciseChanges(watchlists);
  watchlists.add("synthetic-list-z", fixture.secondProject);
  const exported = watchlists.exportJson();
  assert.deepEqual(JSON.parse(exported), {
    account: fixture.account,
    watchlists: [
      { id: fixture.list, projectIds: [fixture.project] },
      { id: "synthetic-list-z", projectIds: [fixture.secondProject] },
    ],
  });
  const empty = watchlists.remove(fixture.list, fixture.project);
  assert.deepEqual(empty, { id: fixture.list, projectIds: [] });
  assert.deepEqual(watchlists.remove(fixture.list, fixture.project), empty);
  assert.deepEqual(store.forAccount(fixture.account).get(fixture.list), empty);
  assert.notEqual(watchlists.exportJson(), exported);
});

test("private lists and alert references never cross account scopes, even for the same id", () => {
  const store = PrivateWatchlistStore.memory(clock);
  const a = store.forAccount(fixture.account);
  const b = store.forAccount(fixture.other);
  a.add(fixture.list, fixture.project);
  assert.equal(b.get(fixture.list), null);
  assert.equal(b.alertReference(fixture.list), null);
  assert.equal(b.remove(fixture.list, fixture.project), null);
  assert.deepEqual(JSON.parse(b.exportJson()).watchlists, []);
  b.add(fixture.list, fixture.secondProject);
  a.add("synthetic-only-a-list", fixture.project);
  assert.equal(b.alertReference("synthetic-only-a-list"), null);
  assert.deepEqual(b.list(), [{ id: fixture.list, projectIds: [fixture.secondProject] }]);
  assert.deepEqual(a.alertReference(fixture.list), { watchlistId: fixture.list });
  assert.deepEqual(b.alertReference(fixture.list), { watchlistId: fixture.list });
  assert.ok(!b.exportJson().includes(fixture.project));
  assert.ok(!b.exportJson().includes(fixture.account.id));
  assert.equal(a.get(fixture.list)!.projectIds[0], fixture.project);
});

test("identical account and watchlist ids are partitioned by mode and event id", () => {
  const store = PrivateWatchlistStore.memory(clock);
  const scopes = [
    fixture.account,
    { id: fixture.account.id, mode: "demo" },
    { id: fixture.account.id, mode: "live" },
    { id: fixture.account.id, mode: "event", eventId: "synthetic-event-a" },
    { id: fixture.account.id, mode: "event", eventId: "synthetic-event-b" },
  ] satisfies AccountReference[];
  for (const [index, scope] of scopes.entries()) {
    const watchlists = store.forAccount(scope);
    assert.equal(watchlists.get(fixture.list), null);
    assert.equal(watchlists.alertReference(fixture.list), null);
    watchlists.add(fixture.list, "synthetic-project-" + index);
  }
  for (const [index, scope] of scopes.entries()) {
    const watchlists = store.forAccount(scope);
    assert.deepEqual(JSON.parse(watchlists.exportJson()), {
      account: scope,
      watchlists: [{ id: fixture.list, projectIds: ["synthetic-project-" + index] }],
    });
  }
});

test("private watchlist scope is captured and malformed scopes or ids do not change a list", () => {
  const store = PrivateWatchlistStore.memory(clock);
  const input = { ...fixture.account };
  const watchlists = store.forAccount(input);
  watchlists.add(fixture.list, fixture.project);
  Object.assign(input, { id: fixture.other.id, mode: "live" });
  const expected = watchlists.get(fixture.list);
  assert.deepEqual(JSON.parse(watchlists.exportJson()).account, fixture.account);
  for (const scope of [
    { id: fixture.account.id, mode: "event" },
    { id: fixture.account.id, mode: "unknown" },
    { id: " ", mode: "paper" },
    { id: fixture.account.id, mode: "demo", eventId: "synthetic-extra" },
  ]) assert.throws(() => store.forAccount(scope as AccountReference), /Invalid private watchlist data/);
  for (const id of ["", " ", "a".repeat(257)]) {
    assert.throws(() => watchlists.add(id, fixture.project), /Invalid private watchlist data/);
    assert.throws(() => watchlists.remove(fixture.list, id), /Invalid private watchlist data/);
  }
  assert.deepEqual(watchlists.get(fixture.list), expected);
});

test("file watchlists replay the same account-isolated snapshots and idempotent operations do not append", t => {
  const dir = mkdtempSync(join(tmpdir(), "bark-private-watchlist-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "watchlists.synthetic.jsonl");
  const store = PrivateWatchlistStore.file(path, clock);
  const a = store.forAccount(fixture.account);
  exerciseChanges(a);
  const other = store.forAccount(fixture.other);
  other.add(fixture.list, fixture.secondProject);
  const before = readFileSync(path);
  const expectedA = a.exportJson();
  const expectedB = other.exportJson();
  const reopened = PrivateWatchlistStore.file(path, clock);
  const next = reopened.forAccount(fixture.account);
  assert.deepEqual(next.exportJson(), expectedA);
  assert.deepEqual(reopened.forAccount(fixture.other).exportJson(), expectedB);
  next.add(fixture.list, fixture.project);
  next.remove(fixture.list, fixture.secondProject);
  next.remove("synthetic-missing-list", fixture.project);
  assert.deepEqual(readFileSync(path), before);
});

test("private watchlist append failures preserve committed state and require reopening", t => {
  const dir = mkdtempSync(join(tmpdir(), "bark-private-watchlist-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "watchlists.synthetic.jsonl");
  const saved = join(dir, "saved.synthetic.jsonl");
  const store = PrivateWatchlistStore.file(path, clock);
  const watchlists = store.forAccount(fixture.account);
  watchlists.add(fixture.list, fixture.project);
  const expected = watchlists.exportJson();
  renameSync(path, saved);
  mkdirSync(path);
  assert.throws(() => watchlists.add(fixture.list, fixture.secondProject), /Private watchlist write failed/);
  assert.equal(watchlists.exportJson(), expected);
  rmSync(path, { recursive: true });
  renameSync(saved, path);
  assert.throws(() => watchlists.add(fixture.list, fixture.secondProject), /Private watchlist write failed/);
  const next = PrivateWatchlistStore.file(path, clock).forAccount(fixture.account);
  assert.equal(next.exportJson(), expected);
  assert.deepEqual(next.add(fixture.list, fixture.secondProject).projectIds, [fixture.project, fixture.secondProject]);
});

test("private watchlist replay refuses malformed historical domain rows without exposing private data", t => {
  const dir = mkdtempSync(join(tmpdir(), "bark-private-watchlist-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "watchlists.synthetic.jsonl");
  const row = {
    id: JSON.stringify([fixture.account.mode, fixture.account.id, null, fixture.list]),
    account: fixture.account, watchlistId: fixture.list, projectIds: [fixture.project],
  };
  const repo = new FileRepository<typeof row>(path, clock);
  repo.append({ ...row, projectIds: [fixture.project, fixture.project] }, 0);
  repo.append(row, 1);
  const before = readFileSync(path);
  assert.throws(() => PrivateWatchlistStore.file(path, clock), error => {
    assert.ok(error instanceof Error);
    assert.equal(error.message, "Cannot open private watchlist store");
    assert.equal(error.cause, undefined);
    return true;
  });
  assert.deepEqual(readFileSync(path), before);
});

test("reopened account capabilities retain independent private exports after interleaved changes", t => {
  const dir = mkdtempSync(join(tmpdir(), "bark-watchlist-reverify-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "watchlists.synthetic.jsonl");
  const scopes: AccountReference[] = [
    fixture.account,
    fixture.other,
    { id: fixture.account.id, mode: "demo" },
    { id: fixture.account.id, mode: "event", eventId: "synthetic-event-a" },
    { id: fixture.account.id, mode: "event", eventId: "synthetic-event-b" },
  ];
  const store = PrivateWatchlistStore.file(path, clock);
  const projects = scopes.map((_, i) => "synthetic-private-project-" + i);
  scopes.forEach((scope, i) => store.forAccount(scope).add(fixture.list, projects[i]!));
  const reopened = PrivateWatchlistStore.file(path, clock);
  const clients = scopes.map(scope => reopened.forAccount(scope));
  for (const [i, client] of clients.entries()) {
    const before = client.exportJson();
    for (const [j, project] of projects.entries()) if (i !== j) {
      client.remove(fixture.list, project);
    }
    assert.equal(client.exportJson(), before);
    assert.deepEqual(JSON.parse(before), {
      account: scopes[i], watchlists: [{ id: fixture.list, projectIds: [projects[i]] }],
    });
  }
  clients[0]!.remove(fixture.list, projects[0]!);
  const final = PrivateWatchlistStore.file(path, clock);
  assert.deepEqual(final.forAccount(scopes[0]!).get(fixture.list)?.projectIds, []);
  for (let i = 1; i < scopes.length; i++) {
    assert.deepEqual(final.forAccount(scopes[i]!).get(fixture.list)?.projectIds, [projects[i]]);
  }
});
