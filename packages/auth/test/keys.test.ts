import assert from "node:assert/strict";
import crypto from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { request, type IncomingMessage, type Server } from "node:http";
import { syncBuiltinESMExports } from "node:module";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { hashKey, issueKey, KeyStore, parseAuthorization, KEY_PREFIX, type ApiKey, type Scope,
  type Verification } from "../src/keys.js";

const NOW = 1_700_000_000;

test("an issued key is returned once and stored only as a hash", () => {
  const { key, record } = issueKey({ scopes: ["read"], label: "test", now: NOW });
  assert.match(key, new RegExp("^" + KEY_PREFIX));
  assert.equal(record.hash, hashKey(key));
  assert.notEqual(record.hash, key);
  assert.equal(JSON.stringify(record).includes(key), false, "the plaintext must not survive in the record");
});

test("a valid key verifies and reports its scopes", () => {
  const { key, record } = issueKey({ scopes: ["read", "trade"], label: "bot", now: NOW });
  const store = new KeyStore([record]);
  const result = store.verify(key, { now: NOW, requiredScope: "trade" });
  assert.equal(result.ok, true);
  if (result.ok) assert.deepEqual(result.key.scopes, ["read", "trade"]);
});

test("an unknown key is refused, and a one-character change is still unknown", () => {
  const { key, record } = issueKey({ scopes: ["read"], label: "x", now: NOW });
  const store = new KeyStore([record]);
  assert.equal(store.verify("bk_" + "a".repeat(32), { now: NOW }).ok, false);
  const tampered = key.slice(0, -1) + (key.endsWith("A") ? "B" : "A");
  const outcome = store.verify(tampered, { now: NOW });
  assert.equal(outcome.ok, false);
  // CLAUDE-wallet-authority-009: a revoked key answers "unknown", by id or by stored hash.
  const other = issueKey({ scopes: ["trade"], label: "y", now: NOW });
  store.add(other.record);
  assert.equal(store.verify(key, { now: NOW }).ok, true);
  assert.equal(store.revoke("no-such-key"), false);
  assert.equal(store.revoke(record.id), true);
  assert.deepEqual(store.verify(key, { now: NOW }), { ok: false, reason: "unknown" });
  assert.equal(store.revoke(record.id), false);
  assert.equal(store.verify(other.key, { now: NOW, requiredScope: "trade" }).ok, true);
  assert.equal(store.revoke(hashKey(other.key)), true);
  assert.deepEqual(store.verify(other.key, { now: NOW }), { ok: false, reason: "unknown" });
  assert.equal(store.size(), 0);
});

test("an expired key is expired, not unknown", () => {
  const { key, record } = issueKey({ scopes: ["read"], label: "x", now: NOW, expiresAt: NOW + 10 });
  const store = new KeyStore([record]);
  assert.deepEqual(store.verify(key, { now: NOW + 11 }), { ok: false, reason: "expired" });
  assert.equal(store.verify(key, { now: NOW + 9 }).ok, true);
});

test("a key without the required scope is refused with a distinct reason", () => {
  const { key, record } = issueKey({ scopes: ["read"], label: "x", now: NOW });
  const store = new KeyStore([record]);
  assert.deepEqual(store.verify(key, { now: NOW, requiredScope: "trade" }), {
    ok: false,
    reason: "insufficient-scope",
  });
});

test("bearer parsing is strict", () => {
  assert.deepEqual(parseAuthorization(undefined), { ok: false, reason: "missing" });
  assert.deepEqual(parseAuthorization("Bearer"), { ok: false, reason: "malformed" });
  assert.deepEqual(parseAuthorization("bearer bk_" + "a".repeat(24)), { ok: false, reason: "malformed" });
  assert.deepEqual(parseAuthorization("Bearer key extra"), { ok: false, reason: "malformed" });
  assert.deepEqual(parseAuthorization("Bearer nope_" + "a".repeat(24)), { ok: false, reason: "malformed" });
  const { key } = issueKey({ scopes: ["read"], label: "x", now: NOW });
  assert.deepEqual(parseAuthorization("Bearer " + key), { ok: true, key });
});

test("keys are unique and a store reports its size", () => {
  const a = issueKey({ scopes: ["read"], label: "a", now: NOW });
  const b = issueKey({ scopes: ["read"], label: "b", now: NOW });
  assert.notEqual(a.key, b.key);
  assert.equal(new KeyStore([a.record, b.record]).size(), 2);
});

test("issuing without a scope is refused", () => {
  assert.throws(() => issueKey({ scopes: [], label: "x", now: NOW }), /at least one scope/);
});

test("duplicate scopes collapse", () => {
  const { record } = issueKey({ scopes: ["read", "read", "trade"], label: "x", now: NOW });
  assert.deepEqual(record.scopes, ["read", "trade"]);
});

test("AUD-086 validates key metadata and isolates stored scopes", () => {
  const { key, record } = issueKey({ scopes: ["read"], label: "synthetic", now: NOW });
  assert.throws(() => new KeyStore([{ ...record, expiresAt: NaN }]), /metadata/);
  const unprivileged = new KeyStore([{ ...record, scopes: [] }]);
  assert.deepEqual(unprivileged.verify(key, { now: NOW, requiredScope: "read" }), { ok: false, reason: "insufficient-scope" });
  const store = new KeyStore([record]);
  record.scopes.push("admin");
  assert.equal(store.verify(key, { now: NOW, requiredScope: "admin" }).ok, false);
  assert.equal(store.verify(key, { now: NaN }).ok, false);
  // CLAUDE-wallet-authority-009: issueKey refuses what add refuses, so no unusable key is handed out.
  assert.throws(() => issueKey({ scopes: ["root" as "read"], label: "x", now: NOW }), /metadata/);
  assert.throws(() => issueKey({ scopes: ["read"], label: "x", now: NOW, expiresAt: NOW - 5 }), /metadata/);
  assert.throws(() => issueKey({ scopes: ["read"], label: "x", now: NOW, expiresAt: NOW }), /metadata/);
  assert.throws(() => issueKey({ scopes: ["read"], label: "x", now: -1 }), /metadata/);
  assert.throws(() => issueKey({ scopes: ["read"], label: "x", now: 1.5 }), /metadata/);
  assert.doesNotThrow(() => new KeyStore([issueKey({ scopes: ["admin"], label: "x", now: NOW, expiresAt: NOW + 1 }).record]));
});

/** Synthetic key number `n`, in the shape issueKey makes. The same number always gives the same key. */
function syntheticKey(n: number): string {
  return KEY_PREFIX + crypto.createHash("sha256").update("synthetic key " + n).digest("base64url").slice(0, 32);
}

function syntheticRecord(n: number, fields: Partial<ApiKey> = {}): ApiKey {
  const key = syntheticKey(n);
  return { id: "synthetic-" + n, prefix: key.slice(0, KEY_PREFIX.length + 6), hash: hashKey(key),
    scopes: ["read"], label: "synthetic", createdAt: NOW, expiresAt: null, ...fields };
}

function storeOf(count: number): KeyStore {
  return new KeyStore(Array.from({ length: count }, (_, n) => syntheticRecord(n)));
}

/**
 * Counts each record that the store's index hands out, by lookup or by any kind of iteration. The
 * returned function gives the count since its last call.
 */
function countRecordReads(store: KeyStore): () => number {
  const index = store["byHash"];
  const plain = Map.prototype;
  let reads = 0;
  function* counted<T>(items: Iterable<T>): Generator<T> {
    for (const item of items) { reads += 1; yield item; }
  }
  const entries = () => counted(plain.entries.call(index));
  Object.assign(index, {
    get: (hash: string) => { const record: unknown = plain.get.call(index, hash); if (record !== undefined) reads += 1; return record; },
    keys: () => counted(plain.keys.call(index)),
    values: () => counted(plain.values.call(index)),
    forEach: (visit: (record: unknown, hash: unknown) => void) => { for (const [hash, record] of entries()) visit(record, hash); },
    entries, [Symbol.iterator]: entries,
  });
  return () => { const seen = reads; reads = 0; return seen; };
}

/** The full scan that verify used before the lookup, over a plain list. It is the reference for every answer. */
function scanVerify(records: readonly ApiKey[], key: string, now: number, requiredScope: Scope | undefined): Verification {
  if (!Number.isSafeInteger(now) || now < 0) return { ok: false, reason: "expired" };
  const hash = hashKey(key);
  let matched: ApiKey | undefined;
  for (const record of records) if (record.hash === hash) matched = record;
  if (matched === undefined) return { ok: false, reason: "unknown" };
  if (matched.createdAt > now || (matched.expiresAt !== null && matched.expiresAt <= now)) return { ok: false, reason: "expired" };
  if (requiredScope !== undefined && !matched.scopes.includes(requiredScope)) return { ok: false, reason: "insufficient-scope" };
  return { ok: true, key: matched };
}

test("20,000 seeded checks match a full scan and read at most one record each", () => {
  let seed = 0x6b69_0402;
  const below = (limit: number): number => {
    // mulberry32
    seed = (seed + 0x6d2b79f5) | 0;
    let x = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) % limit;
  };
  const pick = <T>(items: readonly T[]): T => items[below(items.length)]!;
  const KEYS = 64;
  const store = new KeyStore();
  const reads = countRecordReads(store);
  let model: ApiKey[] = [];
  const seen: Record<string, number> = {};
  for (let round = 0; round < 20_000; round += 1) {
    const change = below(10);
    if (change < 4) {
      // Ids repeat on purpose, and adding a known hash again replaces its record.
      const createdAt = NOW + below(40);
      const record = syntheticRecord(below(KEYS), { id: "synthetic-" + below(KEYS / 2), createdAt,
        scopes: (["read", "trade", "admin"] as const).filter(() => below(2) === 0),
        expiresAt: below(3) === 0 ? null : createdAt + 1 + below(40) });
      store.add(record);
      model = [...model.filter(({ hash }) => hash !== record.hash), structuredClone(record)];
      // The caller may reuse its object. The store keeps its own copy.
      record.scopes.push("admin");
      record.expiresAt = null;
    } else if (change === 4) {
      const target = pick([pick(["synthetic-" + below(KEYS), hashKey(syntheticKey(below(KEYS)))]), "synthetic-none", ""]);
      const left = model.filter(({ id, hash }) => id !== target && hash !== target);
      assert.equal(store.revoke(target), left.length < model.length, "revoke in round " + round);
      model = left;
    }
    assert.equal(store.size(), model.length);

    const key = syntheticKey(below(KEYS + 8)) + pick(["", "", "", "", "", "", "", "x"]);
    const edge = model.find(({ hash }) => hash === hashKey(key));
    const now = pick([NOW + below(90), NOW + below(90), edge?.createdAt ?? NOW, (edge?.createdAt ?? NOW) - 1,
      edge?.expiresAt ?? NOW, (edge?.expiresAt ?? NOW) - 1, NaN, Infinity, -1, NOW + 0.5]);
    const requiredScope = pick([undefined, "read", "trade", "admin"] as const);
    const expected = scanVerify(model, key, now, requiredScope);
    reads();
    const answer = requiredScope === undefined ? store.verify(key, { now }) : store.verify(key, { now, requiredScope });
    const clock = Number.isSafeInteger(now) && now >= 0;
    assert.equal(reads(), clock && edge !== undefined ? 1 : 0, "records read in round " + round);
    assert.deepEqual(answer, expected, "answer in round " + round);
    const outcome = answer.ok ? "ok" : answer.reason;
    seen[outcome] = (seen[outcome] ?? 0) + 1;
    // An answer is a copy: changing it must not change the next answer.
    if (answer.ok) { answer.key.scopes.push("admin"); answer.key.expiresAt = 1; answer.key.hash = "0".repeat(64); }
  }
  assert.deepEqual(Object.keys(seen).sort(), ["expired", "insufficient-scope", "ok", "unknown"]);
  for (const [outcome, count] of Object.entries(seen)) assert.ok(count > 1_000, outcome + " " + count);
});

test("with 1,000 keys one verify reads one record", t => {
  const real = crypto.timingSafeEqual;
  const compared: number[][] = [];
  const counting = t.mock.method(crypto, "timingSafeEqual", (a: NodeJS.ArrayBufferView, b: NodeJS.ArrayBufferView) => {
    compared.push([a.byteLength, b.byteLength]);
    return real(a, b);
  });
  syncBuiltinESMExports();
  t.after(() => { counting.mock.restore(); syncBuiltinESMExports(); });
  for (const count of [1, 1_000]) {
    const store = storeOf(count);
    const reads = countRecordReads(store);
    for (let n = 0; n < count; n += count === 1 ? 1 : 37) {
      const answer = store.verify(syntheticKey(n), { now: NOW, requiredScope: "read" });
      assert.equal(answer.ok && answer.key.id, "synthetic-" + n);
      assert.equal(reads(), 1, "records read with " + count + " keys");
      assert.deepEqual(compared.splice(0), [[32, 32]]);
    }
  }
});

test("a key revoked by id or by hash is unknown, and the answer reads no record", () => {
  const store = storeOf(100);
  store.add(syntheticRecord(100, { id: "synthetic-7" }));
  const reads = countRecordReads(store);
  const check = (n: number) => { reads(); return [store.verify(syntheticKey(n), { now: NOW }).ok, reads()]; };
  for (const n of [7, 42, 99, 100]) assert.deepEqual(check(n), [true, 1]);
  // Two records share this id, so both keys go.
  assert.equal(store.revoke("synthetic-7"), true);
  assert.equal(store.revoke(hashKey(syntheticKey(42))), true);
  assert.equal(store.size(), 98);
  for (const n of [7, 42, 100]) {
    reads();
    assert.deepEqual(store.verify(syntheticKey(n), { now: NOW }), { ok: false, reason: "unknown" });
    assert.equal(reads(), 0);
  }
  assert.deepEqual(check(99), [true, 1]);
  // Adding the record again is a new grant, and only for that key.
  store.add(syntheticRecord(42));
  assert.deepEqual([check(42), check(7)], [[true, 1], [false, 0]]);
});

test("a key with one changed character is unknown at every position", () => {
  const store = storeOf(50);
  const reads = countRecordReads(store);
  const key = syntheticKey(11);
  const near = Array.from(key, (character, at) => key.slice(0, at) + (character === "A" ? "B" : "A") + key.slice(at + 1));
  for (const guess of [...near, key.slice(0, -1), key + "A", key + " ", " " + key, key.toUpperCase(), ""]) {
    assert.notEqual(guess, key);
    assert.deepEqual(store.verify(guess, { now: NOW }), { ok: false, reason: "unknown" });
    assert.equal(reads(), 0);
  }
  assert.equal(near.length, 35);
  assert.equal(store.verify(key, { now: NOW }).ok, true);
});

test("the hash stored in the record decides, not its place in the index", () => {
  const store = storeOf(3);
  const index = store["byHash"];
  index.set(hashKey(syntheticKey(1)), index.get(hashKey(syntheticKey(2)))!);
  assert.deepEqual(store.verify(syntheticKey(1), { now: NOW }), { ok: false, reason: "unknown" });
  assert.equal(store.verify(syntheticKey(2), { now: NOW }).ok, true);
});

test("add reads each field once and keeps the record it checked", () => {
  const good = syntheticRecord(1, { expiresAt: NOW + 10 });
  const later: ApiKey = { ...good, hash: hashKey(syntheticKey(2)), scopes: ["admin"], expiresAt: null };
  const readsOf: Record<string, number> = {};
  const shifting = {} as ApiKey;
  for (const name of Object.keys(good) as (keyof ApiKey)[]) {
    Object.defineProperty(shifting, name, { enumerable: true, get: () => {
      readsOf[name] = (readsOf[name] ?? 0) + 1;
      return (readsOf[name] === 1 ? good : later)[name];
    } });
  }
  const store = new KeyStore([shifting]);
  assert.deepEqual(readsOf, Object.fromEntries(Object.keys(good).map(name => [name, 1])));
  assert.deepEqual(store.verify(syntheticKey(1), { now: NOW }), { ok: true, key: good });
  assert.deepEqual(store.verify(syntheticKey(1), { now: NOW + 10 }), { ok: false, reason: "expired" });
  assert.deepEqual(store.verify(syntheticKey(2), { now: NOW }), { ok: false, reason: "unknown" });
  for (const broken of [null, undefined, {}, { ...good, scopes: "read" }, { ...good, scopes: null }, { ...good, scopes: new Array(1) }]) {
    assert.throws(() => store.add(broken as unknown as ApiKey), /invalid key metadata/);
  }
  assert.equal(store.size(), 1);
});

test("add takes scopes from a class getter or a hidden field, reads them once and keeps its own copy", () => {
  const { scopes: _, ...rest } = syntheticRecord(1, { expiresAt: NOW + 10 });
  for (const kind of ["class getter", "hidden field", "hidden getter"]) {
    for (const granted of [["read"], ["read", "trade"], []] as Scope[][]) {
      const callers = [...granted];
      let scopeReads = 0;
      // Only the first read shows the real scopes. A second read would grant admin.
      const read = (): Scope[] => { scopeReads += 1; return scopeReads === 1 ? callers : ["admin"]; };
      class Row { get scopes(): Scope[] { return read(); } }
      const record = Object.assign(kind === "class getter" ? new Row() : {}, rest) as ApiKey;
      if (kind === "hidden field") Object.defineProperty(record, "scopes", { value: callers });
      if (kind === "hidden getter") Object.defineProperty(record, "scopes", { get: read });
      assert.equal(Object.keys(record).includes("scopes"), false);

      const store = new KeyStore([record]);
      assert.equal(scopeReads, kind === "hidden field" ? 0 : 1, kind);
      callers.push("admin");
      const wanted = { ...rest, scopes: granted };
      assert.deepEqual(store.verify(syntheticKey(1), { now: NOW }), { ok: true, key: wanted }, kind);
      for (const requiredScope of ["read", "trade", "admin"] as const) {
        assert.deepEqual(store.verify(syntheticKey(1), { now: NOW, requiredScope }),
          granted.includes(requiredScope) ? { ok: true, key: wanted } : { ok: false, reason: "insufficient-scope" }, kind);
      }
      assert.deepEqual(store.verify(syntheticKey(1), { now: NOW + 10 }), { ok: false, reason: "expired" }, kind);
    }
  }
  // Scopes found this way are checked like any others.
  for (const bad of ["read", null, undefined, ["root"], new Array(1)]) {
    const record = Object.defineProperty({ ...rest }, "scopes", { value: bad }) as unknown as ApiKey;
    assert.throws(() => new KeyStore([record]), /invalid key metadata/);
  }
});

test("add keeps every check for a field that is a class getter or hidden", () => {
  const good = syntheticRecord(1, { scopes: ["read", "trade"], createdAt: NOW + 5, expiresAt: NOW + 10 });
  const names = Object.keys(good) as (keyof ApiKey)[];
  const key = syntheticKey(1);
  const unknown = { ok: false, reason: "unknown" };
  const expired = { ok: false, reason: "expired" };
  /** The good record, with the named fields where a spread cannot see them. `value` replaces what they hold. */
  const outOfSight = (kind: string, hidden: readonly (keyof ApiKey)[], value?: { bad: unknown }) => {
    const reads: Record<string, number> = {};
    const row = {};
    const target = kind === "class getter" ? row : {};
    const record = (kind === "class getter" ? Object.create(row) : target) as ApiKey;
    for (const name of names) {
      const held = value === undefined ? good[name] : value.bad;
      if (!hidden.includes(name)) Object.assign(record, { [name]: good[name] });
      else if (kind === "hidden field") Object.defineProperty(target, name, { value: held });
      else Object.defineProperty(target, name, { get: () => { reads[name] = (reads[name] ?? 0) + 1; return held; } });
    }
    return { record, reads };
  };
  for (const kind of ["class getter", "hidden field", "hidden getter"]) {
    for (const hidden of [...names.map(name => [name]), names]) {
      const what = kind + " " + hidden.join();
      const { record, reads } = outOfSight(kind, hidden);
      assert.equal(Object.keys({ ...record }).some(name => hidden.includes(name as keyof ApiKey)), false, what);
      const store = new KeyStore([record]);
      assert.deepEqual(reads, kind === "hidden field" ? {} : Object.fromEntries(hidden.map(name => [name, 1])), what);

      // An answer leaves such a field out, as before. The id and the scopes are always there.
      const shown = Object.fromEntries(Object.entries(good).filter(([name]) =>
        name === "id" || name === "scopes" || !hidden.includes(name as keyof ApiKey)));
      assert.deepEqual(store.verify(key, { now: NOW + 5, requiredScope: "trade" }), { ok: true, key: shown }, what);
      assert.deepEqual(store.verify(key, { now: NOW + 9 }), { ok: true, key: shown }, what);
      assert.deepEqual(store.verify(key, { now: NOW + 5, requiredScope: "admin" }), { ok: false, reason: "insufficient-scope" }, what);
      assert.deepEqual(store.verify(key, { now: NOW + 4 }), expired, what);
      assert.deepEqual(store.verify(key, { now: NOW + 10 }), expired, what);
      assert.deepEqual(store.verify(syntheticKey(2), { now: NOW + 5 }), unknown, what);
      for (const target of [good.id, good.hash]) {
        const revoked = new KeyStore([outOfSight(kind, hidden).record]);
        assert.equal(revoked.revoke(target), true, what);
        assert.deepEqual(revoked.verify(key, { now: NOW + 5 }), unknown, what);
      }
    }
    // A bad value found this way is refused like any other.
    for (const name of names) {
      assert.throws(() => new KeyStore([outOfSight(kind, [name], { bad: undefined }).record]), /invalid key metadata/, kind + " " + name);
    }
  }
});

test("an open order stream with 10,000 keys reads one record per check and ends with its key", { timeout: 60_000 }, async t => {
  // The server depends on this package, so its build is loaded at run time and not as a dependency.
  const { createServer } = await import(new URL("../../../server/dist/src/index.js", import.meta.url).href) as {
    createServer(options: Record<string, unknown>): Server & { inFlight(): number };
  };
  const { FileEventStore } = await import(new URL("../../../runner/dist/src/store.js", import.meta.url).href) as {
    FileEventStore: new (path: string) => object;
  };
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout"] });
  const dir = mkdtempSync(join(tmpdir(), "bark-synthetic-key-stream-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const KEYS = 10_000;
  const EXPIRES = NOW + 5;
  const keys = storeOf(KEYS);
  // Keys 0, 1 and 2 each own one order. Only key 0 expires.
  keys.add(syntheticRecord(0, { expiresAt: EXPIRES }));
  assert.equal(keys.size(), KEYS);
  const reads = countRecordReads(keys);
  let clock = NOW;
  let state = "submitted";
  let orderReads = 0;
  const server = createServer({
    store: new FileEventStore(join(dir, "events.synthetic.jsonl")), keys, now: () => clock, logger: { log() {} },
    orders: { get: (id: string) => {
      orderReads += 1;
      return { requestId: id, principal: id.replace("order", "synthetic"), state, signature: null, slot: null, error: null,
        lastValidBlockHeight: 20n, createdAt: NOW * 1000, updatedAt: NOW * 1000, history: [{ state, at: NOW * 1000, note: "" }] };
    } },
  });
  await new Promise<void>(resolve => { server.listen(0, "127.0.0.1", resolve); });
  t.after(async () => {
    const closed = new Promise<void>(resolve => { server.close(() => resolve()); });
    server.closeAllConnections();
    await closed;
    // A mocked timer that is cleared after this test could remove one of the next test.
    while (server.inFlight() > 0) await new Promise(resolve => setImmediate(resolve));
  });
  const { port } = server.address() as AddressInfo;
  const open = (n: number) => new Promise<IncomingMessage>((resolve, reject) => {
    request({ host: "127.0.0.1", port, path: "/orders/order-" + n, agent: false,
      headers: { authorization: "Bearer " + syntheticKey(n), accept: "text/event-stream" } }, resolve).on("error", reject).end();
  });
  const text = async (response: IncomingMessage) => {
    let all = "";
    for await (const chunk of response.setEncoding("utf8")) all += chunk as string;
    return all;
  };
  /** One poll of the open stream: the records read, and whether the key still let it read the order. */
  const check = () => {
    reads();
    orderReads = 0;
    t.mock.timers.tick(500);
    return { records: reads(), order: orderReads === 1 };
  };

  for (const [n, end] of [
    [0, () => { clock = EXPIRES; }],
    [1, () => { assert.equal(keys.revoke("synthetic-1"), true); }],
    [2, () => { assert.equal(keys.revoke(hashKey(syntheticKey(2))), true); }],
  ] as const) {
    clock = NOW;
    state = "submitted";
    reads();
    const response = await open(n);
    assert.equal(response.statusCode, 200);
    assert.match(response.headers["content-type"] ?? "", /^text\/event-stream/);
    assert.equal(reads(), 1, "opening the stream is one check");
    const body = text(response);
    for (let second = 0; second < 5; second += 1) {
      clock = NOW + second;
      assert.deepEqual(check(), { records: 1, order: true }, "stream " + n + " at second " + second);
    }
    // The loss of another key changes nothing here.
    assert.equal(keys.revoke("synthetic-" + (KEYS - 1 - n)), true);
    assert.deepEqual(check(), { records: 1, order: true });

    end();
    state = "landed";
    // An expired record is still read. A revoked one is gone.
    assert.deepEqual(check(), { records: n === 0 ? 1 : 0, order: false });
    const frames = (await body).split("\n\n");
    assert.equal(frames.filter(frame => frame.startsWith("event: status")).length, 1);
    assert.match(frames.find(frame => frame.startsWith("event: status"))!, /"status":"submitted"/);
    assert.deepEqual(frames.slice(-2), ['event: bye\ndata: {"reason":"unavailable"}', ""]);
    assert.deepEqual(check(), { records: 0, order: false }, "an ended stream checks nothing more");
    const again = await open(n);
    assert.equal(again.statusCode, 401);
    assert.doesNotMatch(await text(again), /landed|finalized/);
  }
});
