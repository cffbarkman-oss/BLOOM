import assert from "node:assert/strict";
import fs, {
  existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync,
} from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test, { type TestContext } from "node:test";
import {
  CompliancePendingError, PRIVACY_STORES, PrivacyRequests, SyntheticPrivacyStore,
  type PrivacyRetentionFacts, type PrivacyStoreOutcome, type PrivacyStorePort,
} from "@bark/compliance";
import { MAX_REPLAY_REVISIONS, type AccountReference } from "@bark/project";
import fc from "fast-check";
import { PrivateWatchlistStore, watchlistPrivacyPort, type WatchlistRefusedError } from "../src/index.js";

const ALICE = "synthetic-alice";
const alice = { id: ALICE, mode: "demo" } as const;
const aliceLive = { id: ALICE, mode: "live" } as const;
const aliceEvent = { id: ALICE, mode: "event", eventId: "synthetic-alice-event" } as const;
/** The name of this account starts with the whole ID of the other one. */
const neighbour = { id: "synthetic-alice2", mode: "demo" } as const;
const bob = { id: "synthetic-bob", mode: "demo" } as const;
/** All that only Alice saved. Her ID is checked apart, because the neighbour's ID contains it. */
const ALICE_WORDS = ["alice-kept", "alice-removed", "alice-gone", "alice-live", "alice-played", "Alice picks",
  "alice-main", "alice-old", "alice-hers", "synthetic-alice-event"];
const released: PrivacyRetentionFacts = { triggerAt: 0n, hold: false };

/** Each write gets its own time, so a test can tell the revisions apart. */
function ticking(): () => string {
  let tick = 0;
  return () => new Date(Date.UTC(2026, 0, 1) + 1000 * tick++).toISOString();
}
const at = (tick: number): string => new Date(Date.UTC(2026, 0, 1) + 1000 * tick).toISOString();

function scratch(t: TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), "bark-watchlist-privacy-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}
const journalPath = (t: TestContext): string => join(scratch(t), "watchlists.synthetic.jsonl");

/** Alice has a removed token, a renamed list, a deleted list and lists in three scopes. */
function seed(store: PrivateWatchlistStore): void {
  const main = store.forAccount(alice);
  main.create("alice-main", "Alice picks"); // tick 0
  store.forAccount(bob).add("bob-main", "bob-kept"); // tick 1
  main.addToken("alice-main", "alice-kept", 1); // tick 2
  main.addToken("alice-main", "alice-removed", 2); // tick 3
  store.forAccount(neighbour).add("neighbour-main", "shared-token"); // tick 4
  main.removeToken("alice-main", "alice-removed", 3); // tick 5
  main.add("alice-old", "alice-gone"); // tick 6
  store.forAccount(bob).remove("bob-main", "bob-kept"); // tick 7
  main.delete("alice-old", 1); // tick 8
  store.forAccount(aliceLive).add("alice-hers", "alice-live"); // tick 9
  store.forAccount(aliceEvent).add("alice-hers", "alice-played"); // tick 10
  store.forAccount(bob).add("bob-main", "shared-token"); // tick 11
}

const exportOf = (store: PrivateWatchlistStore, account: AccountReference) => store.forAccount(account).exportJson();
const historyOf = (store: PrivateWatchlistStore, id: string) => store.accountHistory(id);

/** Every file below `dir`, so a forgotten temporary copy counts too. */
function allBytes(dir: string): string {
  return readdirSync(dir, { withFileTypes: true }).map(entry =>
    entry.isDirectory() ? allBytes(join(dir, entry.name)) : readFileSync(join(dir, entry.name), "utf8")).join("\n");
}
function assertNoTrace(dir: string): void {
  const bytes = allBytes(dir);
  assert.deepEqual(ALICE_WORDS.filter(word => bytes.includes(word)), []);
  // The quote ends the ID, so the neighbour does not match.
  assert.equal(new RegExp(ALICE + "(?!2)").test(bytes), false);
}
const lines = (path: string): string[] => readFileSync(path, "utf8").split("\n").filter(line => line !== "");
/** The exported rows as the subject reads them: plain values by field name. */
const plain = (port: PrivacyStorePort, subject: string) =>
  port.exportRows(subject).map(({ fields }) => Object.fromEntries(fields.map(({ name, value }) => [name, value])));

/** A real request service. Every store other than the saved watchlists is the synthetic reference. */
function service(port: PrivacyStorePort, subject = ALICE): PrivacyRequests {
  const others = PRIVACY_STORES.filter(({ id }) => id !== "privacy-requests" && id !== port.id).map(({ id }) => {
    const store = new SyntheticPrivacyStore(id);
    store.setFacts(subject, released);
    return store;
  });
  return new PrivacyRequests({
    synthetic: true, adapters: [port, ...others],
    retention: Object.fromEntries(PRIVACY_STORES.map(({ id, retentionKey }) => [retentionKey, id === "privacy-requests" ? 100n : 0n])),
  });
}
const outcomeIn = (stores: readonly PrivacyStoreOutcome[]) => stores.find(({ storeId }) => storeId === "market-watchlists");

test("export returns every stored list of that account and nothing of another account", t => {
  for (const store of [PrivateWatchlistStore.memory(ticking()), PrivateWatchlistStore.file(journalPath(t), ticking())]) {
    seed(store);
    const port = watchlistPrivacyPort(store);
    assert.equal(port.id, "market-watchlists");
    assert.ok(port.exportRows(ALICE).every(({ fields }) => fields.every(({ subject }) => subject === ALICE)));
    const main = { synthetic: true, mode: "demo", eventId: null, watchlistId: "alice-main" };
    const named = { record: "revision", name: "Alice picks", nameStatus: "withheld" };
    const old = { ...main, watchlistId: "alice-old" };
    const unnamed = { record: "revision", nameStatus: "none" };
    const live = { ...main, mode: "live", watchlistId: "alice-hers" };
    const event = { ...live, mode: "event", eventId: "synthetic-alice-event" };
    assert.deepEqual(plain(port, ALICE), [
      { ...main, ...named, version: 1, recordedAt: at(0), tokenCount: 0, status: "superseded" },
      { ...main, ...named, version: 2, recordedAt: at(2), tokenCount: 1, status: "superseded" },
      { ...main, record: "token", projectId: "alice-kept", status: "saved",
        addedVersion: 2, addedAt: at(2), removedVersion: null, removedAt: null },
      { ...main, ...named, version: 3, recordedAt: at(3), tokenCount: 2, status: "superseded" },
      { ...main, record: "token", projectId: "alice-removed", status: "removed",
        addedVersion: 3, addedAt: at(3), removedVersion: 4, removedAt: at(5) },
      { ...main, ...named, version: 4, recordedAt: at(5), tokenCount: 1, status: "current" },
      { ...old, ...unnamed, version: 1, recordedAt: at(6), tokenCount: 1, status: "superseded" },
      { ...old, record: "token", projectId: "alice-gone", status: "removed",
        addedVersion: 1, addedAt: at(6), removedVersion: 2, removedAt: at(8) },
      { ...old, ...unnamed, version: 2, recordedAt: at(8), tokenCount: 0, status: "deleted" },
      { ...live, ...unnamed, version: 1, recordedAt: at(9), tokenCount: 1, status: "current" },
      { ...live, record: "token", projectId: "alice-live", status: "saved",
        addedVersion: 1, addedAt: at(9), removedVersion: null, removedAt: null },
      { ...event, ...unnamed, version: 1, recordedAt: at(10), tokenCount: 1, status: "current" },
      { ...event, record: "token", projectId: "alice-played", status: "saved",
        addedVersion: 1, addedAt: at(10), removedVersion: null, removedAt: null },
    ]);
    // Alice's words are only in her own export, and a stranger gets nothing.
    for (const other of [bob.id, neighbour.id]) {
      const rows = JSON.stringify(plain(port, other));
      assert.ok(rows.includes("shared-token"));
      assert.deepEqual(ALICE_WORDS.filter(word => rows.includes(word)), []);
    }
    assert.deepEqual(port.exportRows("synthetic-alic"), []);
  }
});

test("a token that was removed and added again is two stays, each with its own times", () => {
  const store = PrivateWatchlistStore.memory(ticking());
  const lists = store.forAccount(alice);
  lists.add("list", "again");
  lists.add("list", "other");
  lists.remove("list", "again");
  lists.add("list", "again");
  const stays = plain(watchlistPrivacyPort(store), ALICE).filter(({ projectId }) => projectId === "again")
    .map(({ status, addedVersion, removedVersion, removedAt }) => ({ status, addedVersion, removedVersion, removedAt }));
  assert.deepEqual(stays, [
    { status: "removed", addedVersion: 1, removedVersion: 3, removedAt: at(2) },
    { status: "saved", addedVersion: 4, removedVersion: null, removedAt: null },
  ]);
});

test("an export bundle holds the rows and says that a list name was withheld", () => {
  const store = PrivateWatchlistStore.memory(ticking());
  seed(store);
  const requests = service(watchlistPrivacyPort(store, () => released));
  const { id } = requests.create(ALICE, "export", 1n);
  const record = requests.run(id, 1n)!;
  assert.equal(record.status, "complete");
  assert.deepEqual(outcomeIn(record.stores), { storeId: "market-watchlists", status: "exported" });
  const rows = requests.bundle(ALICE, id, 1n)!.stores.find(({ storeId }) => storeId === "market-watchlists")!.rows;
  assert.equal(rows.length, 13);
  assert.ok(rows.some(({ projectId, status }) => projectId === "alice-removed" && status === "removed"));
  assert.equal(rows.filter(({ nameStatus }) => nameStatus === "withheld").length, 4);
  assert.equal(rows.some(row => "name" in row), false);
  assert.equal(JSON.stringify(rows).includes("Alice picks"), false);
});

test("a purge leaves no byte with the account or its tokens, removed tokens included", t => {
  const path = journalPath(t), dir = dirname(path);
  const store = PrivateWatchlistStore.file(path, ticking());
  seed(store);
  for (const word of ALICE_WORDS) assert.ok(readFileSync(path, "utf8").includes(word), word);
  const others = lines(path).filter(line => !line.includes(ALICE + "\"") && !line.includes(ALICE + "\\"));
  assert.equal(others.length, 4);
  const kept = [bob, neighbour].map(account => ({ json: exportOf(store, account), history: historyOf(store, account.id) }));

  const requests = service(watchlistPrivacyPort(store, () => released));
  const record = requests.run(requests.create(ALICE, "delete", 1n).id, 1n)!;
  assert.deepEqual(outcomeIn(record.stores), { storeId: "market-watchlists", status: "purged" });

  assertNoTrace(dir);
  assert.deepEqual(readdirSync(dir), ["watchlists.synthetic.jsonl"]);
  // The other accounts keep every byte of every revision.
  assert.deepEqual(lines(path).sort(), others.sort());
  assert.equal(statSync(path).mode & 0o777, 0o600);
  for (const view of [store, PrivateWatchlistStore.file(path, ticking())]) {
    for (const account of [alice, aliceLive, aliceEvent]) assert.deepEqual(view.forAccount(account).allSaved(), []);
    assert.deepEqual(historyOf(view, ALICE), []);
    assert.deepEqual(watchlistPrivacyPort(view).exportRows(ALICE), []);
    assert.deepEqual([bob, neighbour].map(account =>
      ({ json: exportOf(view, account), history: historyOf(view, account.id) })), kept);
  }
  // The store still takes writes, and its next version follows the kept ones.
  assert.equal(store.forAccount(bob).addToken("bob-main", "bob-next", 3).version, 4);
  assert.deepEqual(PrivateWatchlistStore.file(path, ticking()).forAccount(bob).get("bob-main")?.projectIds,
    ["bob-next", "shared-token"]);
});

test("the last account leaves an empty file, and a store in memory forgets the same way", t => {
  const path = journalPath(t);
  for (const store of [PrivateWatchlistStore.file(path, ticking()), PrivateWatchlistStore.memory(ticking())]) {
    store.forAccount(alice).add("alice-main", "alice-kept");
    const port = watchlistPrivacyPort(store, () => released);
    port.tombstone(ALICE);
    port.purge(ALICE);
    assert.deepEqual(historyOf(store, ALICE), []);
    store.forAccount(bob).add("bob-main", "bob-kept");
    assert.deepEqual(store.forAccount(bob).list(), [{ id: "bob-main", projectIds: ["bob-kept"] }]);
  }
  assert.equal(lines(path).length, 1);
  // A store that never wrote a file does not get one.
  const unused = join(dirname(path), "unused.synthetic.jsonl");
  const port = watchlistPrivacyPort(PrivateWatchlistStore.file(unused, ticking()), () => released);
  port.tombstone(ALICE);
  port.purge(ALICE);
  assert.equal(existsSync(unused), false);
});

test("a hold stops the purge, and so does an unknown hold", t => {
  const path = journalPath(t);
  const store = PrivateWatchlistStore.file(path, ticking());
  seed(store);
  const before = readFileSync(path);
  const cases: [facts: unknown, reason: string][] = [
    [{ triggerAt: 0n, hold: true }, "legal-hold"],
    [{ triggerAt: 0n, hold: "unknown" }, "hold-unknown"],
    [{ triggerAt: 0n, hold: undefined }, "hold-unknown"],
    [{ triggerAt: 0n, hold: null }, "hold-unknown"],
    [{ triggerAt: 0n, hold: 0 }, "hold-unknown"],
    [{ triggerAt: 0n, hold: "false" }, "hold-unknown"],
  ];
  for (const [facts, reason] of cases) {
    const port = watchlistPrivacyPort(store, () => facts as PrivacyRetentionFacts);
    const requests = service(port);
    const record = requests.run(requests.create(ALICE, "delete", 1n).id, 1n)!;
    assert.deepEqual(outcomeIn(record.stores), { storeId: "market-watchlists", status: "review-required", reason });
    // The adapter itself refuses too, whoever calls it.
    for (const effect of [port.tombstone, port.purge]) assert.throws(() => effect(ALICE), /^Error: A hold on this/);
  }
  // Without facts from the host, a hold is unknown.
  const silent = watchlistPrivacyPort(store);
  assert.deepEqual(silent.retentionFacts(ALICE), { triggerAt: null, hold: "unknown" });
  for (const effect of [silent.tombstone, silent.purge]) assert.throws(() => effect(ALICE), /^Error: A hold on this/);
  assert.deepEqual(readFileSync(path), before);
  assert.equal(store.forAccount(alice).add("alice-main", "alice-kept").projectIds.length, 1);
});

test("a hold that arrives after the tombstone stops the purge until it is lifted", t => {
  const path = journalPath(t);
  const store = PrivateWatchlistStore.file(path, ticking());
  seed(store);
  // The service reads the facts once. The adapter reads them again before each of its two steps.
  const holds = [false, false, true];
  let reads = 0;
  const port = watchlistPrivacyPort(store, () => ({ triggerAt: 0n, hold: holds[reads++] ?? false }));
  const requests = service(port);
  const { id } = requests.create(ALICE, "delete", 1n);
  assert.deepEqual(outcomeIn(requests.run(id, 1n)!.stores),
    { storeId: "market-watchlists", status: "tombstoned", reason: "adapter-failed" });
  assert.equal(reads, 3);
  // Hidden, yet all there. So an export must not pass for an empty account.
  assert.deepEqual(store.forAccount(alice).allSaved(), []);
  assert.ok(ALICE_WORDS.every(word => readFileSync(path, "utf8").includes(word)));
  assert.throws(() => port.exportRows(ALICE), /^Error: Private watchlist deletion is not finished$/);
  assert.deepEqual(outcomeIn(requests.run(id, 2n)!.stores), { storeId: "market-watchlists", status: "purged" });
  assertNoTrace(dirname(path));
});

test("each retention fact is read once, so a later change has no effect", () => {
  const reads = { triggerAt: 0, hold: 0 };
  const port = watchlistPrivacyPort(PrivateWatchlistStore.memory(ticking()), () => ({
    get triggerAt() { reads.triggerAt++; return 0n; },
    get hold() { return reads.hold++ > 0; },
  }));
  const facts = port.retentionFacts(ALICE);
  assert.deepEqual([facts.hold, facts.hold, facts.triggerAt], [false, false, 0n]);
  assert.deepEqual(reads, { triggerAt: 1, hold: 1 });
});

/** The file calls of the rewrite. The simulated process dies at call number `dieAt`: that call fails and
 * so does every later one, as no cleanup runs in a dead process. A dying write leaves half its bytes. */
const STEPS = ["openSync", "closeSync", "fsyncSync", "appendFileSync", "renameSync", "rmSync", "ftruncateSync"] as const;
function crashing(t: TestContext, dieAt: number, operation: () => void): { calls: string[]; died: boolean } {
  const calls: string[] = [];
  const names = new Map<unknown, string>();
  let nested = false;
  const mocks = STEPS.map(step => {
    const real = fs[step] as (...args: unknown[]) => unknown;
    return t.mock.method(fs, step, ((...args: unknown[]) => {
      if (nested) return real(...args);
      const target = typeof args[0] === "number" ? names.get(args[0]) : String(args[0]);
      calls.push(`${step} ${target?.endsWith(".rewrite") ? "staged" : target?.endsWith(".jsonl") ? "file" : "directory"}`);
      nested = true;
      try {
        if (calls.length > dieAt) {
          if (step === "appendFileSync" && calls.length === dieAt + 1) {
            const text = String(args[1]);
            real(args[0], text.slice(0, Math.floor(text.length / 2)), "utf8");
          }
          throw new Error("synthetic crash");
        }
        const result = real(...args);
        if (step === "openSync") names.set(result, String(args[0]));
        return result;
      } finally {
        nested = false;
      }
    }) as never);
  });
  syncBuiltinESMExports();
  try {
    operation();
    return { calls, died: false };
  } catch {
    return { calls, died: true };
  } finally {
    for (const mock of mocks) mock.mock.restore();
    syncBuiltinESMExports();
  }
}

test("a crash at any file step leaves the old or the new file whole, and a rerun finishes the purge", t => {
  for (const step of ["tombstone", "purge"] as const) {
    /** A store where the next privacy step is `step`, always with the same bytes. */
    const prepared = () => {
      const path = journalPath(t);
      const store = PrivateWatchlistStore.file(path, ticking());
      seed(store);
      const port = watchlistPrivacyPort(store, () => released);
      if (step === "purge") port.tombstone(ALICE);
      return { path, store, port };
    };
    const whole = prepared();
    const old = readFileSync(whole.path, "utf8");
    const { calls, died } = crashing(t, Infinity, () => whole.port[step](ALICE));
    assert.equal(died, false);
    const next = readFileSync(whole.path, "utf8");
    assert.notEqual(next, old);
    // The data is on disk before the rename, and the rename is on disk before the step returns.
    assert.deepEqual(calls.filter(call => /^(?:append|fsync|rename)/.test(call)),
      ["appendFileSync staged", "fsyncSync staged", "renameSync staged", "fsyncSync directory"]);

    const seen = new Set<string>();
    for (let dieAt = 0; dieAt < calls.length; dieAt++) {
      const { path, store, port } = prepared();
      assert.equal(crashing(t, dieAt, () => port[step](ALICE)).died, true);
      const left = readFileSync(path, "utf8");
      assert.ok(left === old || left === next, `${step} torn at ${calls[dieAt]}`);
      seen.add(left);
      // Only a finished rename shows the new file.
      assert.equal(left === next, dieAt > calls.indexOf("renameSync staged"));
      // The same process reads the file that is in place, never the erased records from memory.
      assert.deepEqual(historyOf(store, bob.id), historyOf(PrivateWatchlistStore.file(path, ticking()), bob.id));
      assert.equal(store.forAccount(alice).list().length, left === old && step === "tombstone" ? 1 : 0);
      // A new process opens the file and finishes. What the crash left behind is gone as well.
      const rerun = watchlistPrivacyPort(PrivateWatchlistStore.file(path, ticking()), () => released);
      rerun.tombstone(ALICE);
      rerun.purge(ALICE);
      assertNoTrace(dirname(path));
      assert.equal(readdirSync(dirname(path)).length, 1);
    }
    assert.equal(seen.size, 2);
  }
});

test("a full disk fails either step, keeps the old file and leaves no copy", t => {
  const path = journalPath(t);
  const store = PrivateWatchlistStore.file(path, ticking());
  seed(store);
  const port = watchlistPrivacyPort(store, () => released);
  const failsOnFullDisk = (step: "tombstone" | "purge") => {
    const before = readFileSync(path);
    const full = t.mock.method(fs, "fsyncSync", () => { throw new Error("ENOSPC " + path); });
    syncBuiltinESMExports();
    try {
      assert.throws(() => port[step](ALICE), error => {
        // The message names neither the account nor the file.
        assert.equal(String(error), "Error: Private watchlist rewrite failed");
        assert.equal((error as Error).cause, undefined);
        return true;
      });
    } finally {
      full.mock.restore();
      syncBuiltinESMExports();
    }
    assert.deepEqual(readFileSync(path), before);
    assert.deepEqual(readdirSync(dirname(path)), ["watchlists.synthetic.jsonl"]);
    assert.equal(store.forAccount(bob).get("bob-main")?.projectIds.length, 1);
  };
  failsOnFullDisk("tombstone");
  // No deletion was stored, so the account is still in use.
  assert.equal(store.forAccount(alice).add("alice-main", "alice-kept").projectIds.length, 1);
  assert.equal(store.forAccount(alice).remove("alice-main", "alice-kept")?.projectIds.length, 0);
  port.tombstone(ALICE);
  failsOnFullDisk("purge");
  port.purge(ALICE);
  assertNoTrace(dirname(path));
});

test("a new file that is not whole on disk never replaces the old one", t => {
  const path = journalPath(t);
  const store = PrivateWatchlistStore.file(path, ticking());
  seed(store);
  const port = watchlistPrivacyPort(store, () => released);
  port.tombstone(ALICE);
  const before = readFileSync(path);
  // The write reports success, but its last bytes are missing.
  const real = fs.appendFileSync;
  const short = t.mock.method(fs, "appendFileSync", ((file: number, text: string) => real(file, text.slice(0, -9), "utf8")) as never);
  syncBuiltinESMExports();
  try {
    assert.throws(() => port.purge(ALICE), /^Error: Private watchlist rewrite failed$/);
    assert.equal(short.mock.callCount(), 1);
  } finally {
    short.mock.restore();
    syncBuiltinESMExports();
  }
  assert.deepEqual(readFileSync(path), before);
  assert.deepEqual(readdirSync(dirname(path)), ["watchlists.synthetic.jsonl"]);
});

test("a write made by the host's clock during a deletion is not lost", t => {
  const path = journalPath(t);
  let during: (() => void) | undefined;
  const time = ticking();
  const clock = () => {
    const write = during;
    during = undefined;
    write?.();
    return time();
  };
  for (const store of [PrivateWatchlistStore.file(path, clock), PrivateWatchlistStore.memory(clock)]) {
    seed(store);
    const port = watchlistPrivacyPort(store, () => released);
    during = () => { store.forAccount(bob).add("bob-main", "bob-meanwhile"); };
    port.tombstone(ALICE);
    assert.equal(during, undefined);
    port.purge(ALICE);
    assert.deepEqual(store.forAccount(bob).get("bob-main")?.projectIds, ["bob-meanwhile", "shared-token"]);
  }
});

test("a relative path still means the same file after the working directory changes", t => {
  const dir = scratch(t), elsewhere = scratch(t), start = process.cwd();
  t.after(() => process.chdir(start));
  process.chdir(dir);
  const store = PrivateWatchlistStore.file("watchlists.synthetic.jsonl", ticking());
  seed(store);
  process.chdir(elsewhere);
  const port = watchlistPrivacyPort(store, () => released);
  port.tombstone(ALICE);
  port.purge(ALICE);
  assertNoTrace(dir);
  assert.equal(lines(join(dir, "watchlists.synthetic.jsonl")).length, 4);
  assert.deepEqual(readdirSync(elsewhere), []);
});

test("a restart between the two steps keeps the lists hidden, and the purge needs its tombstone again", t => {
  const path = journalPath(t);
  const first = PrivateWatchlistStore.file(path, ticking());
  seed(first);
  watchlistPrivacyPort(first, () => released).tombstone(ALICE);
  const store = PrivateWatchlistStore.file(path, ticking());
  for (const account of [alice, aliceLive, aliceEvent]) assert.deepEqual(store.forAccount(account).list(), []);
  const port = watchlistPrivacyPort(store, () => released);
  const before = readFileSync(path), file = statSync(path).ino;
  assert.throws(() => port.purge(ALICE), /^Error: Private watchlist purge needs a tombstone first$/);
  assert.deepEqual(readFileSync(path), before);
  // After a restart an export is honest as well: it holds what is still stored.
  assert.ok(plain(port, ALICE).some(({ projectId }) => projectId === "alice-removed"));
  port.tombstone(ALICE);
  // No list was left to hide, so the repeat stored nothing and kept the very same file.
  assert.deepEqual(readFileSync(path), before);
  assert.equal(statSync(path).ino, file);
  port.purge(ALICE);
  assertNoTrace(dirname(path));
});

test("a session that was open before the deletion cannot bring the account back", t => {
  const path = journalPath(t);
  for (const store of [PrivateWatchlistStore.file(path, ticking()), PrivateWatchlistStore.memory(ticking())]) {
    seed(store);
    const open = store.forAccount(alice), openElsewhere = store.forAccount({ id: ALICE, mode: "paper" });
    const port = watchlistPrivacyPort(store, () => released);
    const refused = () => {
      for (const write of [() => open.add("late", "alice-late"), () => open.create("late", "Late"),
        () => openElsewhere.add("late", "alice-late"), () => store.forAccount(aliceLive).add("late", "alice-late")]) {
        assert.throws(write, error => (error as WatchlistRefusedError).reason === "account-deletion");
      }
      assert.deepEqual(open.list(), []);
    };
    port.tombstone(ALICE);
    refused();
    port.purge(ALICE);
    refused();
    assert.deepEqual(historyOf(store, ALICE), []);
    // A repeat is harmless, and other accounts are not fenced.
    port.tombstone(ALICE);
    port.purge(ALICE);
    assert.equal(store.forAccount(neighbour).add("neighbour-main", "neighbour-next").projectIds.length, 2);
  }
  assertNoTrace(dirname(path));
});

test("the purge works from the file on disk, not from older records in memory", t => {
  const path = journalPath(t);
  const stale = PrivateWatchlistStore.file(path, ticking());
  seed(stale);
  const other = PrivateWatchlistStore.file(path, ticking());
  other.forAccount(bob).add("bob-main", "bob-later");
  other.forAccount(alice).add("alice-main", "alice-later");
  const port = watchlistPrivacyPort(stale, () => released);
  port.tombstone(ALICE);
  port.purge(ALICE);
  assertNoTrace(dirname(path));
  assert.equal(readFileSync(path, "utf8").includes("alice-later"), false);
  assert.deepEqual(stale.forAccount(bob).get("bob-main")?.projectIds, ["bob-later", "shared-token"]);
});

test("a purge through a link empties the real file, and a damaged file is refused untouched", t => {
  const dir = scratch(t), real = join(dir, "real", "watchlists.jsonl"), link = join(dir, "link.jsonl");
  mkdirSync(dirname(real));
  seed(PrivateWatchlistStore.file(real, ticking()));
  symlinkSync(real, link);
  const store = PrivateWatchlistStore.file(link, ticking());
  const port = watchlistPrivacyPort(store, () => released);
  port.tombstone(ALICE);
  port.purge(ALICE);
  assertNoTrace(dir);
  assert.ok(lstatSync(link).isSymbolicLink());
  assert.equal(lines(real).length, 4);

  const torn = readFileSync(real, "utf8").slice(0, -5);
  writeFileSync(real, torn);
  assert.throws(() => port.purge(ALICE), /^Error: Cannot open private watchlist store$/);
  assert.equal(readFileSync(real, "utf8"), torn);
  assert.equal(readdirSync(dirname(real)).length, 1);
});

test("a file with more revisions than one replay batch keeps all of them", () => {
  const store = PrivateWatchlistStore.memory(ticking());
  const lists = store.forAccount(bob);
  store.forAccount(alice).add("alice-main", "alice-kept");
  const writes = MAX_REPLAY_REVISIONS + 1;
  for (let i = 0; i < writes; i++) i % 2 === 0 ? lists.add("busy", "token") : lists.remove("busy", "token");
  const port = watchlistPrivacyPort(store, () => released);
  port.tombstone(ALICE);
  port.purge(ALICE);
  const [history] = historyOf(store, bob.id);
  assert.equal(history?.length, writes);
  assert.equal(history?.at(-1)?.recordedAt, at(writes));
  assert.deepEqual(lists.saved("busy"), { id: "busy", projectIds: ["token"], name: null, version: writes });
});

test("any order of writes: the purge drops one account and keeps every other revision", t => {
  const accounts = [alice, aliceLive, neighbour, bob];
  const write = fc.record({
    who: fc.integer({ min: 0, max: accounts.length - 1 }), list: fc.constantFrom("one", "two"),
    token: fc.integer({ min: 0, max: 3 }), kind: fc.constantFrom("add", "remove", "delete"),
  });
  fc.assert(fc.property(fc.array(write, { minLength: 1, maxLength: 25 }), writes => {
    const path = journalPath(t);
    const views = [PrivateWatchlistStore.file(path, ticking()), PrivateWatchlistStore.memory(ticking())].map(store => {
      for (const { who, list, token, kind } of writes) {
        const account = accounts[who]!, lists = store.forAccount(account), current = lists.saved(list);
        const project = `${account.id}-${account.mode}-${token}`;
        if (kind === "remove") lists.remove(list, project);
        else if (kind === "delete") { if (current) lists.delete(list, current.version); }
        else if (current || !historyOf(store, account.id).some(([first]) =>
          first?.value.watchlistId === list && first.value.account.mode === account.mode)) lists.add(list, project);
      }
      const kept = [neighbour.id, bob.id].map(id => historyOf(store, id));
      const port = watchlistPrivacyPort(store, () => released);
      port.tombstone(ALICE);
      port.purge(ALICE);
      assert.deepEqual(historyOf(store, ALICE), []);
      const after = [neighbour.id, bob.id].map(id => historyOf(store, id));
      assert.deepEqual(after, kept);
      return after;
    });
    assert.deepEqual(views[0], views[1]);
    assertNoTrace(dirname(path));
  }), { numRuns: 40, seed: 68 });
});

test("a profile without an approval refuses every step before the store is read", t => {
  const path = journalPath(t);
  const store = PrivateWatchlistStore.file(path, ticking());
  seed(store);
  let asked = 0;
  const port = watchlistPrivacyPort(store, () => { asked++; return released; });
  const before = readFileSync(path);
  const overrides = { BARK_FRONTIER_PROFILE: "devnet" };
  const saved = Object.keys(overrides).map(name => [name, process.env[name]] as const);
  Object.assign(process.env, overrides);
  try {
    for (const step of [
      () => watchlistPrivacyPort(store), () => port.exportRows(ALICE), () => port.retentionFacts(ALICE),
      () => port.tombstone(ALICE), () => port.purge(ALICE), () => port.pseudonymize(ALICE, "synthetic-ref"),
      () => store.accountHistory(ALICE), () => store.closeAccount(ALICE), () => store.eraseAccount(ALICE),
    ]) assert.throws(step, CompliancePendingError);
  } finally {
    for (const [name, value] of saved) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
  assert.equal(asked, 0);
  assert.deepEqual(readFileSync(path), before);
  assert.throws(() => port.pseudonymize(ALICE, "synthetic-ref"), /^Error: Private watchlists are purged/);
});

test("the adapter refuses anything but a real store and a usable account ID", () => {
  const store = PrivateWatchlistStore.memory(ticking());
  for (const wrong of [null, {}, { accountHistory: () => [] }]) {
    assert.throws(() => watchlistPrivacyPort(wrong as never), TypeError);
  }
  assert.throws(() => watchlistPrivacyPort(store, null as never), TypeError);
  const port = watchlistPrivacyPort(store, () => released);
  for (const subject of ["", " ", "a".repeat(257), 7, null, undefined]) {
    for (const step of [port.exportRows, port.tombstone]) assert.throws(() => step(subject as string), TypeError);
    assert.throws(() => port.purge(subject as string));
  }
});
