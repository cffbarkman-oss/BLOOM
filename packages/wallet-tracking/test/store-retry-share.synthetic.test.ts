import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { encodeBase58 } from "@bark/solana";
import { WalletTrackingInputError, WalletTrackingStore, type TrackedWallet } from "../src/index.js";

/** Written out here on purpose: changing the source constant must fail these tests. */
const SHARE = 1000;
const NOW = 1_800_000_000;
const CAPACITY = "Synthetic wallet tracking capacity reached";
const RETRY = "Tracking retry conflict";
const wallet = (value: number) => encodeBase58(new Uint8Array(32).fill(value));
const ADDRESS = wallet(7);
const OTHER = wallet(8);

function enabled(maxEntries?: number): WalletTrackingStore {
  return new WalletTrackingStore({ enabled: true, ...(maxEntries === undefined ? {} : { maxEntries }) });
}
function add(store: WalletTrackingStore, user: string, key: string, address = ADDRESS, label = "Watch"): TrackedWallet {
  const record = store.add(user, { address, label }, NOW, key);
  assert.ok(record);
  return record;
}
/** Retain `count` keys and no wallet, the way a repeated add and remove does. */
function cycle(store: WalletTrackingStore, user: string, count: number, prefix = "cycle-"): void {
  for (let i = 0; i < count; i += 1) assert.equal(store.remove(user, add(store, user, prefix + i).id), true);
}
/** Both refusals share the code "conflict", so the message tells a full share from a changed retry. */
function refused(message: string) {
  return (error: unknown) => error instanceof WalletTrackingInputError && error.code === "conflict" && error.message === message;
}
function outcome(action: () => TrackedWallet | null): string {
  try {
    return action()?.id ?? "retired";
  } catch (error) {
    assert.ok(error instanceof WalletTrackingInputError && error.code === "conflict");
    return error.message;
  }
}

test("add and remove cycles stop at one share per user", () => {
  const store = enabled();
  cycle(store, "alice", SHARE - 1);
  const last = add(store, "alice", "last");
  assert.equal(store.remove("alice", last.id), true);
  assert.throws(() => add(store, "alice", "over"), refused(CAPACITY));
  assert.throws(() => add(store, "alice", "over", OTHER), refused(CAPACITY));
  assert.deepEqual(store.list("alice").items, []);
  const bob = add(store, "bob", "cycle-0");
  assert.deepEqual(store.list("bob").items, [bob]);
  cycle(store, "bob", SHARE - 1, "bob-");
  assert.throws(() => add(store, "bob", "over"), refused(CAPACITY));
  assert.ok(add(store, "carol", "first"));
});

test("a user at the limit can still replay, and a changed replay still conflicts", () => {
  const store = enabled();
  cycle(store, "alice", SHARE - 1);
  const live = add(store, "alice", "live", OTHER, "Kept");
  assert.throws(() => add(store, "alice", "over"), refused(CAPACITY));
  assert.equal(store.add("alice", { address: OTHER, label: "Kept" }, NOW + 9, "live"), live);
  for (const key of ["cycle-0", "cycle-" + (SHARE - 2)]) {
    assert.equal(store.add("alice", { address: ADDRESS, label: "Watch" }, NOW + 9, key), null);
    assert.throws(() => add(store, "alice", key, OTHER), refused(RETRY));
    assert.throws(() => add(store, "alice", key, ADDRESS, "Changed"), refused(RETRY));
  }
  assert.throws(() => add(store, "alice", "live", OTHER, "Changed"), refused(RETRY));
  assert.deepEqual(store.list("alice").items, [live]);
  // Removing the live wallet frees no share, so its delayed retry cannot recreate it.
  assert.equal(store.remove("alice", live.id), true);
  assert.equal(store.add("alice", { address: OTHER, label: "Kept" }, NOW + 9, "live"), null);
  assert.throws(() => add(store, "alice", "over"), refused(CAPACITY));
});

test("label edits count toward the share, unlike replays and refused input", () => {
  const store = enabled();
  const first = add(store, "alice", "edit-0", ADDRESS, "Label 0");
  for (let i = 1; i < SHARE - 1; i += 1) assert.equal(add(store, "alice", "edit-" + i, ADDRESS, "Label " + i).id, first.id);
  for (let i = 0; i < 50; i += 1) {
    assert.equal(add(store, "alice", "edit-0", ADDRESS, "Label 0").id, first.id);
    assert.throws(() => add(store, "alice", "edit-0", OTHER), refused(RETRY));
    assert.throws(() => add(store, "alice", "invalid-" + i, "not-a-wallet"), { code: "bad_request" });
  }
  const final = add(store, "alice", "final", ADDRESS, "Final");
  assert.equal(final.id, first.id);
  assert.throws(() => add(store, "alice", "over", ADDRESS, "Over"), refused(CAPACITY));
  assert.deepEqual(store.list("alice").items, [final]);
});

test("a small maxEntries keeps the global limit for one user and across users", () => {
  const alone = enabled(2);
  cycle(alone, "alice", 2);
  assert.throws(() => add(alone, "alice", "over"), refused(CAPACITY));
  assert.throws(() => add(alone, "bob", "first"), refused(CAPACITY));
  assert.equal(alone.add("alice", { address: ADDRESS, label: "Watch" }, NOW, "cycle-0"), null);

  const shared = enabled(3);
  const alice = add(shared, "alice", "one");
  const bob = add(shared, "bob", "one");
  assert.equal(add(shared, "alice", "two", ADDRESS, "Edited").id, alice.id);
  for (const user of ["alice", "bob", "carol"]) assert.throws(() => add(shared, user, "three"), refused(CAPACITY));
  assert.equal(add(shared, "bob", "one"), bob);
  assert.deepEqual(shared.list("carol").items, []);

  const single = enabled(1);
  assert.ok(add(single, "alice", "one"));
  assert.throws(() => add(single, "alice", "two"), refused(CAPACITY));
});

test("a refusal changes no list, membership or retry state", () => {
  // Room for exactly one more key once the first user holds a full share.
  const store = enabled(SHARE + 1);
  cycle(store, "alice", SHARE - 1);
  const live = add(store, "alice", "live", OTHER, "Kept");
  const before = structuredClone(store.list("alice"));
  for (let i = 0; i < 5; i += 1) {
    // A new wallet and a label edit, retried with changed input after each refusal.
    assert.throws(() => add(store, "alice", "over", ADDRESS, "New " + i), refused(CAPACITY));
    assert.throws(() => add(store, "alice", "edit", OTHER, "Edited " + i), refused(CAPACITY));
  }
  assert.deepEqual(store.list("alice"), before);
  assert.equal(store.get("alice", live.id), live);
  assert.equal(add(store, "alice", "live", OTHER, "Kept"), live);
  // The refusals took none of the global capacity: one key is still free, and only one.
  const bob = add(store, "bob", "first");
  assert.throws(() => add(store, "carol", "first"), refused(CAPACITY));
  assert.deepEqual(store.list("bob").items, [bob]);
  assert.deepEqual(store.list("carol").items, []);
  assert.equal(store.remove("alice", live.id), true);
  assert.deepEqual(store.list("alice").items, []);
});

test("user ids that resemble the full user never share its limit", () => {
  const store = enabled();
  const digest = createHash("sha256").update(JSON.stringify(["wallet-tracking-retry-owner", "alice"])).digest("hex");
  cycle(store, "alice", SHARE);
  assert.throws(() => add(store, "alice", "over"), refused(CAPACITY));
  for (const user of ["a", "alic", "alice:", "alice:cycle-0", "alice.b", "Alice", digest, digest + ":"]) {
    assert.ok(add(store, user, "cycle-0"), user);
  }
});

test("retained keys hold digests with one prefix per user and no raw identifiers", t => {
  const store = enabled();
  const set = t.mock.method(Map.prototype, "set");
  add(store, "alice-user", "first-key");
  add(store, "alice-user", "second-key", OTHER);
  add(store, "bob-user", "first-key");
  const keys = set.mock.calls
    .filter(call => typeof call.arguments[1] === "object" && call.arguments[1] !== null && "fingerprint" in call.arguments[1])
    .map(call => String(call.arguments[0]));
  set.mock.restore();
  assert.equal(keys.length, 3);
  assert.equal(new Set(keys).size, 3);
  for (const key of keys) assert.match(key, /^[a-f0-9]{64}:[a-f0-9]{64}$/);
  const [first, second, bob] = keys.map(key => key.slice(0, 64));
  assert.equal(first, second);
  assert.notEqual(first, bob);
});

test("mixed users follow a plain model of the share and the global limit", () => {
  const limit = SHARE + 700;
  const store = enabled(limit);
  const users = ["alice", "bob", "carol"];
  const held = new Map(users.map(user => [user, 0]));
  const live = new Map<string, string>();
  const answers = new Map<string, string>();
  const seen = new Set<string>();
  let total = 0;
  let state = 20261223;
  const random = (below: number) => {
    state = (Math.imul(state, 1103515245) + 12345) >>> 0;
    return Math.floor(state / 65536) % below;
  };
  for (let step = 0; step < 4200; step += 1) {
    // The first user asks most often, so its share fills before the global limit.
    const user = users[[0, 0, 0, 0, 1, 2][random(6)]!]!;
    const count = held.get(user)!;
    const current = live.get(user);
    if (current !== undefined && random(2) === 0) {
      assert.equal(store.remove(user, current), true);
      live.delete(user);
    } else if (count > 0 && random(4) === 0) {
      const key = "key-" + random(count);
      const id = answers.get(user + "/" + key)!;
      assert.equal(outcome(() => store.add(user, { address: ADDRESS, label: "Watch" }, NOW, key)), id === current ? id : "retired");
      seen.add("replay");
    } else {
      const result = outcome(() => store.add(user, { address: ADDRESS, label: "Watch" }, NOW, "key-" + count));
      if (count >= SHARE || total >= limit) {
        assert.equal(result, CAPACITY);
        seen.add(count >= SHARE ? "share" : "global");
      } else {
        assert.match(result, /^[a-f0-9]{64}$/);
        if (current !== undefined) assert.equal(result, current);
        live.set(user, result);
        answers.set(user + "/key-" + count, result);
        held.set(user, count + 1);
        total += 1;
      }
    }
    assert.deepEqual(store.list(user).items.map(item => item.id), live.has(user) ? [live.get(user)] : []);
  }
  assert.deepEqual([...seen].sort(), ["global", "replay", "share"]);
  assert.equal(total, limit);
});
