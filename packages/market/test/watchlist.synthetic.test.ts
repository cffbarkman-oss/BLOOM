import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import fc from "fast-check";
import { FileRepository, type AccountReference } from "@bark/project";
import {
  MAX_WATCHLIST_NAME_LENGTH, MAX_WATCHLIST_TOKENS, MAX_WATCHLISTS, PrivateWatchlistStore, WatchlistRefusedError,
  type AccountWatchlists, type WatchlistRefusal,
} from "../src/watchlist.js";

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

function journalPath(t: TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), "bark-private-watchlist-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return join(dir, "watchlists.synthetic.jsonl");
}
const numbered = (prefix: string, count: number): string[] =>
  Array.from({ length: count }, (_, i) => `synthetic-${prefix}-${String(i).padStart(3, "0")}`);

/** The exact refusal. Its message must not carry anything the account saved. */
function refused(reason: WatchlistRefusal, write: () => unknown): void {
  assert.throws(write, error => {
    assert.ok(error instanceof WatchlistRefusedError, String(error));
    assert.equal(error.reason, reason);
    assert.equal(error.message, "Private watchlist write refused: " + reason);
    return true;
  });
}
const malformed = (write: () => unknown): void =>
  assert.throws(write, { name: "TypeError", message: "Invalid private watchlist data" });

/** What a real file looked like before names existed: one list, saved twice. */
const oldFile = String.raw`{"id":"[\"paper\",\"synthetic-account-a\",null,\"synthetic-list-a\"]","version":1,"revisionId":"[\"[\\\"paper\\\",\\\"synthetic-account-a\\\",null,\\\"synthetic-list-a\\\"]\",1]","recordedAt":"2026-01-01T00:00:00.000Z","value":["object",[["id","[\"paper\",\"synthetic-account-a\",null,\"synthetic-list-a\"]"],["account",["object",[["id","synthetic-account-a"],["mode","paper"]]]],["watchlistId","synthetic-list-a"],["projectIds",["array",["synthetic-project-z"]]]]]}
{"id":"[\"paper\",\"synthetic-account-a\",null,\"synthetic-list-a\"]","version":2,"revisionId":"[\"[\\\"paper\\\",\\\"synthetic-account-a\\\",null,\\\"synthetic-list-a\\\"]\",2]","recordedAt":"2026-01-01T00:00:00.000Z","value":["object",[["id","[\"paper\",\"synthetic-account-a\",null,\"synthetic-list-a\"]"],["account",["object",[["id","synthetic-account-a"],["mode","paper"]]]],["watchlistId","synthetic-list-a"],["projectIds",["array",["synthetic-project-a","synthetic-project-z"]]]]]}
`;

test("a named list is created, renamed and deleted with one version per stored change", t => {
  const path = journalPath(t);
  const reopen = () => PrivateWatchlistStore.file(path, clock);
  const memory = PrivateWatchlistStore.memory(clock);
  for (const [store, again] of [[memory, () => memory], [reopen(), reopen]] as const) {
    const lists = store.forAccount(fixture.account);
    const id = fixture.list, base = { id, projectIds: [] as string[] };
    assert.equal(lists.saved(id), null);
    assert.deepEqual(lists.create(id, "  Synthetic gems "), { ...base, name: "Synthetic gems", version: 1 });
    assert.deepEqual(lists.rename(id, "Synthetic dogs", 1), { ...base, name: "Synthetic dogs", version: 2 });
    const one = { id, projectIds: [fixture.secondProject], name: "Synthetic dogs", version: 3 };
    assert.deepEqual(lists.addToken(id, fixture.secondProject, 2), one);
    // Writes that change nothing store nothing.
    assert.deepEqual(lists.rename(id, "Synthetic dogs", 3), one);
    assert.deepEqual(lists.addToken(id, fixture.secondProject, 3), one);
    assert.deepEqual(lists.removeToken(id, fixture.project, 3), one);
    // The unversioned calls keep the name, and their result keeps its old shape.
    assert.deepEqual(lists.add(id, fixture.project), { id, projectIds: [fixture.project, fixture.secondProject] });
    assert.deepEqual(lists.remove(id, fixture.project), { id, projectIds: [fixture.secondProject] });
    assert.deepEqual(lists.saved(id), { ...one, version: 5 });
    assert.deepEqual(lists.removeToken(id, fixture.secondProject, 5), { ...base, name: "Synthetic dogs", version: 6 });
    lists.create("synthetic-list-0", "Synthetic dogs");
    // A caller cannot change stored data through a returned list.
    (lists.saved(id)!.projectIds as string[]).push("synthetic-uncommitted");
    Object.assign(lists.allSaved()[0]!, { name: "synthetic-uncommitted", version: 99 });
    for (const view of [lists, again().forAccount(fixture.account)]) {
      assert.deepEqual(view.allSaved(), [
        { id: "synthetic-list-0", projectIds: [], name: "Synthetic dogs", version: 1 },
        { ...base, name: "Synthetic dogs", version: 6 },
      ]);
      assert.deepEqual(view.list(), [{ id: "synthetic-list-0", projectIds: [] }, base]);
      assert.deepEqual(JSON.parse(view.exportJson()), { account: fixture.account, watchlists: [
        { id: "synthetic-list-0", name: "Synthetic dogs", projectIds: [] },
        { id, name: "Synthetic dogs", projectIds: [] },
      ] });
    }
    assert.deepEqual(store.forAccount(fixture.other).allSaved(), []);

    assert.equal(lists.delete(id, 6), undefined);
    for (const view of [lists, again().forAccount(fixture.account)]) {
      assert.equal(view.get(id), null);
      assert.equal(view.saved(id), null);
      assert.equal(view.alertReference(id), null);
      assert.equal(view.remove(id, fixture.project), null);
      assert.deepEqual(view.allSaved().map(list => list.id), ["synthetic-list-0"]);
      assert.deepEqual(view.list().map(list => list.id), ["synthetic-list-0"]);
      assert.ok(!view.exportJson().includes(id));
      // A deleted list never comes back, whatever version the caller states.
      refused("deleted", () => view.create(id, "Synthetic dogs"));
      refused("deleted", () => view.add(id, fixture.project));
      for (const version of [6, 7]) {
        refused("deleted", () => view.rename(id, "Synthetic cats", version));
        refused("deleted", () => view.addToken(id, fixture.project, version));
        refused("deleted", () => view.removeToken(id, fixture.project, version));
        refused("deleted", () => view.delete(id, version));
      }
    }
    // The same ID in another account is another list.
    assert.equal(store.forAccount(fixture.other).create(id, "Synthetic other").version, 1);
  }
  // The last revision keeps neither the name nor a token.
  const last = readFileSync(path, "utf8").trimEnd().split("\n").filter(line => line.includes('"deleted"'));
  assert.equal(last.length, 1);
  assert.ok(!last[0]!.includes("Synthetic dogs") && last[0]!.includes('["projectIds",["array",[]]]'));
});

test("an old version is refused and the newer change is kept", t => {
  const path = journalPath(t);
  const store = PrivateWatchlistStore.file(path, clock);
  const phone = store.forAccount(fixture.account), laptop = store.forAccount(fixture.account);
  const seen = phone.create(fixture.list, "Synthetic first").version;
  const newer = laptop.rename(fixture.list, "Synthetic newer", seen);
  const stale = (lists: AccountWatchlists, version: number): void => {
    refused("version-conflict", () => lists.rename(fixture.list, "Synthetic older", version));
    // A stale write is refused even when it would change nothing.
    refused("version-conflict", () => lists.rename(fixture.list, "Synthetic newer", version));
    refused("version-conflict", () => lists.addToken(fixture.list, fixture.project, version));
    refused("version-conflict", () => lists.removeToken(fixture.list, fixture.project, version));
    refused("version-conflict", () => lists.delete(fixture.list, version));
  };
  const before = readFileSync(path);
  const reopened = PrivateWatchlistStore.file(path, clock).forAccount(fixture.account);
  for (const lists of [phone, laptop, reopened]) {
    for (const version of [seen, newer.version + 1, Number.MAX_SAFE_INTEGER]) stale(lists, version);
    assert.deepEqual(lists.saved(fixture.list), newer);
  }
  assert.deepEqual(readFileSync(path), before);
  // An unversioned token write also moves the version on.
  phone.add(fixture.list, fixture.project);
  stale(laptop, newer.version);
  assert.deepEqual(laptop.rename(fixture.list, "Synthetic agreed", newer.version + 1),
    { id: fixture.list, projectIds: [fixture.project], name: "Synthetic agreed", version: 4 });
});

test("a second open store cannot overwrite changes it has not read", t => {
  const path = journalPath(t);
  PrivateWatchlistStore.file(path, clock).forAccount(fixture.account).create(fixture.list, "Synthetic first");
  const behind = PrivateWatchlistStore.file(path, clock).forAccount(fixture.account);
  const newer = PrivateWatchlistStore.file(path, clock).forAccount(fixture.account).rename(fixture.list, "Synthetic newer", 1);
  const before = readFileSync(path);
  // The version still matches what this store read, but the file has moved on.
  assert.throws(() => behind.rename(fixture.list, "Synthetic older", 1), { message: "Private watchlist write failed" });
  assert.throws(() => behind.delete(fixture.list, 1), { message: "Private watchlist write failed" });
  assert.deepEqual(readFileSync(path), before);
  assert.deepEqual(PrivateWatchlistStore.file(path, clock).forAccount(fixture.account).saved(fixture.list), newer);
});

test("the 21st list is refused in one account until another list is deleted", t => {
  const path = journalPath(t);
  const store = PrivateWatchlistStore.file(path, clock);
  const lists = store.forAccount(fixture.account);
  assert.equal(MAX_WATCHLISTS, 20);
  const ids = numbered("list", 21), extra = ids.pop()!;
  // Both ways to start a list count towards the same limit.
  ids.forEach((id, i) => i % 2 ? lists.add(id, fixture.project) : lists.create(id, "Synthetic " + i));
  const before = readFileSync(path);
  for (const view of [lists, PrivateWatchlistStore.file(path, clock).forAccount(fixture.account)]) {
    refused("list-limit", () => view.create(extra, "Synthetic extra"));
    refused("list-limit", () => view.add(extra, fixture.project));
    refused("already-exists", () => view.create(ids[0]!, "Synthetic again"));
    assert.deepEqual(view.allSaved().map(list => list.id), ids);
  }
  assert.deepEqual(readFileSync(path), before);
  // The limit holds for one account, mode and event, and never blocks a list that exists.
  for (const scope of [fixture.other, { id: fixture.account.id, mode: "demo" }] as const)
    assert.equal(store.forAccount(scope).create(extra, "Synthetic elsewhere").version, 1);
  assert.deepEqual(lists.add(ids[0]!, fixture.project).projectIds, [fixture.project]);
  lists.delete(ids[7]!, 1);
  assert.equal(lists.create(extra, "Synthetic extra").version, 1);
  refused("list-limit", () => lists.create("synthetic-list-more", "Synthetic more"));
  assert.equal(lists.list().length, 20);
});

test("the 51st token is refused until another token is removed", t => {
  const path = journalPath(t);
  const lists = PrivateWatchlistStore.file(path, clock).forAccount(fixture.account);
  assert.equal(MAX_WATCHLIST_TOKENS, 50);
  const tokens = numbered("token", 51), extra = tokens.pop()!;
  lists.create(fixture.list, "Synthetic full");
  for (const token of tokens) lists.add(fixture.list, token);
  const full = lists.saved(fixture.list)!;
  assert.deepEqual(full, { id: fixture.list, projectIds: tokens, name: "Synthetic full", version: 51 });
  const before = readFileSync(path);
  refused("token-limit", () => lists.add(fixture.list, extra));
  refused("token-limit", () => lists.addToken(fixture.list, extra, full.version));
  // A token that is already there is still a repeat, not a 51st token.
  assert.deepEqual(lists.addToken(fixture.list, tokens[49]!, full.version), full);
  assert.deepEqual(lists.saved(fixture.list), full);
  assert.deepEqual(readFileSync(path), before);
  assert.equal(lists.rename(fixture.list, "Synthetic still full", 51).projectIds.length, 50);
  lists.removeToken(fixture.list, tokens[0]!, 52);
  assert.deepEqual(lists.addToken(fixture.list, extra, 53).projectIds, [...tokens.slice(1), extra]);
});

test("an old file still opens, and its lists can be named and deleted", t => {
  const path = journalPath(t);
  // The unversioned calls still write exactly the old bytes for an unnamed list.
  const written = PrivateWatchlistStore.file(path, clock).forAccount(fixture.account);
  written.add(fixture.list, fixture.secondProject);
  written.add(fixture.list, fixture.project);
  assert.equal(readFileSync(path, "utf8"), oldFile);

  writeFileSync(path, oldFile);
  const lists = PrivateWatchlistStore.file(path, clock).forAccount(fixture.account);
  const old = { id: fixture.list, projectIds: [fixture.project, fixture.secondProject] };
  assert.deepEqual(lists.get(fixture.list), old);
  assert.deepEqual(lists.allSaved(), [{ ...old, name: null, version: 2 }]);
  assert.deepEqual(JSON.parse(lists.exportJson()), { account: fixture.account, watchlists: [old] });
  assert.equal(readFileSync(path, "utf8"), oldFile);
  refused("version-conflict", () => lists.rename(fixture.list, "Synthetic named", 1));
  lists.rename(fixture.list, "Synthetic named", 2);
  assert.ok(readFileSync(path, "utf8").startsWith(oldFile), "the old rows stay as they were");
  const next = PrivateWatchlistStore.file(path, clock).forAccount(fixture.account);
  assert.deepEqual(next.saved(fixture.list), { ...old, name: "Synthetic named", version: 3 });
  next.delete(fixture.list, 3);
  assert.deepEqual(PrivateWatchlistStore.file(path, clock).forAccount(fixture.account).allSaved(), []);
});

test("an old file over both limits still opens but can only shrink in size", t => {
  const path = journalPath(t);
  const ids = numbered("list", 23), tokens = numbered("token", 60);
  const repo = new FileRepository<{ id: string }>(path, clock);
  for (const [i, watchlistId] of ids.entries()) repo.append({
    id: JSON.stringify([fixture.account.mode, fixture.account.id, null, watchlistId]),
    account: fixture.account, watchlistId, projectIds: i === 0 ? tokens : [fixture.project],
  } as { id: string }, 0);
  const before = readFileSync(path);
  const lists = PrivateWatchlistStore.file(path, clock).forAccount(fixture.account);
  assert.deepEqual(lists.allSaved().map(list => list.id), ids);
  assert.deepEqual(lists.get(ids[0]!)?.projectIds, tokens);
  refused("list-limit", () => lists.create("synthetic-list-new", "Synthetic new"));
  refused("token-limit", () => lists.addToken(ids[0]!, "synthetic-token-new", 1));
  assert.deepEqual(readFileSync(path), before);
  assert.deepEqual(lists.rename(ids[0]!, "Synthetic large", 1), { id: ids[0], projectIds: tokens, name: "Synthetic large", version: 2 });
  lists.removeToken(ids[0]!, tokens[0]!, 2);
  refused("token-limit", () => lists.add(ids[0]!, "synthetic-token-new"));
  for (const id of ids.slice(1, 4)) lists.delete(id, 1);
  refused("list-limit", () => lists.create("synthetic-list-new", "Synthetic new"));
  const next = PrivateWatchlistStore.file(path, clock).forAccount(fixture.account);
  assert.equal(next.saved(ids[0]!)?.projectIds.length, 59);
  next.delete(ids[4]!, 1);
  assert.equal(next.create("synthetic-list-new", "Synthetic new").version, 1);
});

test("a refused write changes no byte and leaves the store usable", t => {
  const path = journalPath(t);
  const lists = PrivateWatchlistStore.file(path, clock).forAccount(fixture.account);
  const badNames = ["", " \t ", "a\nb", "a\u0000b", "a\u2028b", "a\u202eb", "a\ud800", "\u200b", "\u3164", "\u2800",
    "x".repeat(MAX_WATCHLIST_NAME_LENGTH + 1), null, undefined, 7, ["Synthetic"], { toString: () => "Synthetic" }] as string[];
  // Nothing was ever written, so there is still no file.
  for (const name of badNames) malformed(() => lists.create(fixture.list, name));
  refused("not-found", () => lists.rename(fixture.list, "Synthetic", 1));
  refused("not-found", () => lists.delete(fixture.list, 1));
  assert.equal(existsSync(path), false);

  const kept = lists.create(fixture.list, "Synthetic kept");
  lists.create("synthetic-gone", "Synthetic gone");
  lists.delete("synthetic-gone", 1);
  const before = readFileSync(path), exported = lists.exportJson();
  const same = (check: () => void): void => {
    check();
    assert.deepEqual(readFileSync(path), before);
    assert.equal(lists.exportJson(), exported);
    assert.deepEqual(lists.allSaved(), [kept]);
  };
  for (const name of badNames) same(() => {
    malformed(() => lists.create("synthetic-new", name));
    malformed(() => lists.rename(fixture.list, name, 1));
  });
  // A missing or malformed version is never read as "any version".
  for (const version of [undefined, null, "1", 0, -1, 1.5, NaN, Infinity, 1n, true] as number[]) same(() => {
    malformed(() => lists.rename(fixture.list, "Synthetic next", version));
    malformed(() => lists.addToken(fixture.list, fixture.project, version));
    malformed(() => lists.removeToken(fixture.list, fixture.project, version));
    malformed(() => lists.delete(fixture.list, version));
  });
  for (const id of ["", " ", "a".repeat(257), 7 as unknown as string]) same(() => {
    malformed(() => lists.create(id, "Synthetic next"));
    malformed(() => lists.rename(id, "Synthetic next", 1));
    malformed(() => lists.saved(id));
    malformed(() => lists.delete(id, 1));
    malformed(() => lists.addToken(fixture.list, id, 1));
    malformed(() => lists.removeToken(fixture.list, id, 1));
  });
  same(() => refused("already-exists", () => lists.create(fixture.list, "Synthetic next")));
  same(() => refused("version-conflict", () => lists.delete(fixture.list, 2)));
  same(() => refused("not-found", () => lists.addToken("synthetic-new", fixture.project, 1)));
  same(() => refused("not-found", () => lists.removeToken("synthetic-new", fixture.project, 1)));
  same(() => refused("deleted", () => lists.add("synthetic-gone", fixture.project)));
  // After every refusal the next good write goes through.
  assert.equal(lists.rename(fixture.list, "Synthetic next", 1).version, 2);
  // Ordinary names in any script are kept as typed, up to the full length.
  for (const [i, name] of ["🐕‍🦺 dogs", "کتاب\u200cها", "x".repeat(MAX_WATCHLIST_NAME_LENGTH), "0", "__proto__"].entries())
    assert.equal(lists.rename(fixture.list, name, i + 2).name, name);
});

test("a failed rename or delete keeps the saved list and names nothing private", t => {
  for (const attempt of [
    (lists: AccountWatchlists) => lists.rename(fixture.list, "Synthetic next", 1),
    (lists: AccountWatchlists) => lists.delete(fixture.list, 1),
    (lists: AccountWatchlists) => lists.create("synthetic-new", "Synthetic next"),
  ]) {
    const path = journalPath(t), aside = path + ".aside";
    const lists = PrivateWatchlistStore.file(path, clock).forAccount(fixture.account);
    const kept = lists.create(fixture.list, "Synthetic kept");
    renameSync(path, aside);
    mkdirSync(path);
    assert.throws(() => attempt(lists), error => {
      assert.ok(error instanceof Error);
      assert.equal(error.message, "Private watchlist write failed");
      assert.equal(error.cause, undefined);
      return true;
    });
    assert.deepEqual(lists.allSaved(), [kept]);
    rmSync(path, { recursive: true });
    renameSync(aside, path);
    const next = PrivateWatchlistStore.file(path, clock).forAccount(fixture.account);
    assert.deepEqual(next.allSaved(), [kept]);
    attempt(next);
    assert.notDeepEqual(next.allSaved(), [kept]);
  }
});

test("reopening refuses a malformed name or deletion mark, and any row behind a deletion", t => {
  const path = journalPath(t);
  type Row = { readonly id: string; readonly [field: string]: unknown };
  const row: Row = {
    id: JSON.stringify([fixture.account.mode, fixture.account.id, null, fixture.list]),
    account: fixture.account, watchlistId: fixture.list, projectIds: [],
  };
  const gone = { ...row, deleted: true };
  const open = (...rows: Row[]): PrivateWatchlistStore => {
    rmSync(path, { force: true });
    const repo = new FileRepository<Row>(path, clock);
    rows.forEach((value, i) => repo.append(value, i));
    return PrivateWatchlistStore.file(path, clock);
  };
  assert.equal(open(row, { ...row, name: "Synthetic" }).forAccount(fixture.account).saved(fixture.list)?.name, "Synthetic");
  assert.deepEqual(open({ ...row, name: "Synthetic" }, gone).forAccount(fixture.account).allSaved(), []);
  for (const rows of [
    ...[null, "", " ", " Synthetic", "Synthetic ", "a\u202eb", 7, "x".repeat(MAX_WATCHLIST_NAME_LENGTH + 1)]
      .map(name => [{ ...row, name }]),
    ...[false, null, 1, "true"].map(deleted => [{ ...row, deleted }]),
    [{ ...gone, name: "Synthetic" }], [{ ...gone, projectIds: [fixture.project] }], [{ ...row, title: "Synthetic" }],
    [gone, row], [gone, gone], [{ ...row, name: "" }, row],
  ]) assert.throws(() => open(...rows), /^Error: Cannot open private watchlist store$/, JSON.stringify(rows));
});

test("two clients with random versions agree with a plain model, also after a reopen", t => {
  const path = journalPath(t);
  const key = fc.constantFrom("a", "b", "c"), token = fc.constantFrom("p", "q", "r"), name = fc.constantFrom("One", "Two");
  const step = fc.record({
    kind: fc.constantFrom("create", "rename", "addToken", "removeToken", "delete", "add", "remove", "reopen"),
    key, token, name, behind: fc.constantFrom(0, 0, 0, 1, -1), client: fc.nat(1),
  });
  let conflicts = 0, deletions = 0;
  fc.assert(fc.property(fc.array(step, { minLength: 15, maxLength: 30 }), steps => {
    rmSync(path, { force: true });
    const connect = () => {
      const store = PrivateWatchlistStore.file(path, clock);
      return [store.forAccount(fixture.account), store.forAccount(fixture.account)];
    };
    const bytes = () => existsSync(path) ? readFileSync(path, "utf8") : "";
    let clients = connect();
    const model = new Map<string, { name: string | null; tokens: Set<string>; version: number; deleted: boolean }>();
    for (const { kind, key: id, token: project, name: label, behind, client } of steps) {
      if (kind === "reopen") { clients = connect(); continue; }
      const lists = clients[client]!, entry = model.get(id), stated = Math.max(1, (entry?.version ?? 1) - behind);
      const versioned = kind === "rename" || kind === "addToken" || kind === "removeToken" || kind === "delete";
      const reason: WatchlistRefusal | null = kind === "remove" ? null
        : entry?.deleted ? "deleted"
        : kind === "create" ? entry ? "already-exists" : null
        : !versioned ? null : !entry ? "not-found" : stated !== entry.version ? "version-conflict" : null;
      const run = () => kind === "create" ? lists.create(id, label) : kind === "rename" ? lists.rename(id, label, stated)
        : kind === "delete" ? lists.delete(id, stated) : versioned ? lists[kind](id, project, stated) : lists[kind](id, project);
      const before = bytes();
      let changed = false;
      if (reason !== null) {
        refused(reason, run);
        if (reason === "version-conflict") conflicts++;
      } else {
        run();
        const live = entry ?? { name: null, tokens: new Set<string>(), version: 0, deleted: false };
        if (kind === "create") { live.name = label; changed = true; }
        else if (kind === "rename") { changed = live.name !== label; live.name = label; }
        else if (kind === "delete") { live.deleted = changed = true; deletions++; }
        else if (kind === "add" || kind === "addToken") { changed = !live.tokens.has(project); live.tokens.add(project); }
        else changed = !live.deleted && live.tokens.delete(project);
        if (changed) { live.version++; model.set(id, live); }
      }
      const after = bytes();
      assert.ok(after.startsWith(before));
      assert.equal(after.slice(before.length).split("\n").length - 1, changed ? 1 : 0);
      const expected = [...model].filter(([, list]) => !list.deleted).sort(([a], [b]) => a < b ? -1 : 1)
        .map(([key, list]) => ({ id: key, projectIds: [...list.tokens].sort(), name: list.name, version: list.version }));
      for (const view of clients) assert.deepEqual(view.allSaved(), expected);
    }
  }), { seed: 680501, numRuns: 150 });
  assert.ok(conflicts > 50 && deletions > 50, `the run must reach conflicts (${conflicts}) and deletions (${deletions})`);
});
