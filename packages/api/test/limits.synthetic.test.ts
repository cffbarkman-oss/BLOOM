import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Worker } from "node:worker_threads";
import fc from "fast-check";
import { FileBucketStore, InMemoryBucketStore, TokenBucketService, rollingBudget, type BucketKey } from "../src/limits.js";

const principal: BucketKey = { route: "GET /synthetic/:id", subject: { kind: "principal", id: "sample" } };
const windowPolicy = { max: 5, windowSeconds: 60, refill: "window" } as const;

test("window bucket retains the exact quota and reset boundaries", () => {
  let now = 100;
  const limiter = new TokenBucketService(new InMemoryBucketStore(), { now: () => now });
  limiter.prime(principal, windowPolicy);
  now = 119;
  for (let i = 4; i >= 0; i--) {
    assert.deepEqual(limiter.consume(principal, windowPolicy),
      { allowed: true, limit: 5, remaining: i, resetAt: 160, retryAfterSeconds: 0 });
  }
  for (let i = 0; i < 8; i++) {
    assert.deepEqual(limiter.consume(principal, windowPolicy),
      { allowed: false, limit: 5, remaining: 0, resetAt: 160, retryAfterSeconds: 41 });
  }
  now = 159;
  assert.equal(limiter.consume(principal, windowPolicy).retryAfterSeconds, 1);
  now = 160;
  assert.deepEqual(limiter.consume(principal, windowPolicy),
    { allowed: true, limit: 5, remaining: 4, resetAt: 220, retryAfterSeconds: 0 });
  now = 340;
  assert.equal(limiter.consume(principal, windowPolicy).resetAt, 400);
});

test("continuous refill has exact integer accounting across clock jumps", () => {
  fc.assert(fc.property(
    fc.integer({ min: 1, max: 50 }), fc.integer({ min: 1, max: 120 }),
    fc.array(fc.integer({ min: -90, max: 150 }), { minLength: 1, maxLength: 100 }),
    (max, windowSeconds, jumps) => {
      let now = 1000;
      let high = now;
      const limiter = new TokenBucketService(new InMemoryBucketStore(), { now: () => now });
      const policy = { max, windowSeconds };
      limiter.prime(principal, policy);
      const cap = BigInt(max) * BigInt(windowSeconds);
      const token = BigInt(windowSeconds);
      const velocity = BigInt(max);
      let balance = cap;
      const ceil = (numerator: bigint, denominator: bigint) => Number((numerator + denominator - 1n) / denominator);
      for (const delta of jumps) {
        now = Math.max(0, now + delta);
        const nextHigh = Math.max(high, now);
        balance += BigInt(nextHigh - high) * velocity;
        if (balance > cap) balance = cap;
        high = nextHigh;
        const allowed = balance >= token;
        if (allowed) balance -= token;
        const decision = limiter.consume(principal, policy);
        assert.ok(decision.remaining >= 0 && decision.remaining <= max);
        assert.deepEqual(decision, {
          allowed, limit: max, remaining: Number(balance / token),
          resetAt: high + ceil(cap - balance, velocity),
          retryAfterSeconds: allowed ? 0 : high - now + ceil(token - balance, velocity),
        });
      }
    },
  ), { seed: 7310, numRuns: 250 });
});

test("discrete refills preserve anchored windows across forward and backward jumps", () => {
  fc.assert(fc.property(
    fc.integer({ min: 1, max: 30 }), fc.integer({ min: 1, max: 120 }),
    fc.array(fc.integer({ min: -80, max: 150 }), { minLength: 1, maxLength: 100 }),
    (max, windowSeconds, jumps) => {
      const limiter = new TokenBucketService();
      const policy = { max, windowSeconds, refill: "window" } as const;
      let now = 500;
      let remaining = max;
      let resetAt = 0;
      for (const delta of jumps) {
        now = Math.max(0, now + delta);
        if (now >= resetAt) {
          remaining = max;
          resetAt = now + windowSeconds;
        }
        const allowed = remaining > 0;
        if (allowed) remaining--;
        const actual = limiter.consume(principal, policy, now);
        assert.deepEqual(actual, { allowed, limit: max, remaining, resetAt,
          retryAfterSeconds: allowed ? 0 : resetAt - now });
      }
    },
  ), { seed: 7311, numRuns: 250 });
});

test("subject namespaces and route templates remain independent", () => {
  const limiter = new TokenBucketService();
  const policy = { ...windowPolicy, max: 1 };
  const keys: BucketKey[] = [
    principal,
    { ...principal, subject: { kind: "key", id: "sample" } },
    { ...principal, subject: { kind: "ip-hash", id: "a".repeat(64) } },
    { ...principal, subject: { kind: "ip-hash", id: "b".repeat(64) } },
    { ...principal, subject: { kind: "anonymous" } },
    { ...principal, subject: { kind: "global" } },
    { ...principal, route: "POST /synthetic/:id" },
    { ...principal, route: "GET /other/:id" },
  ];
  for (const key of keys) assert.equal(limiter.consume(key, policy, 100).allowed, true);
  for (const key of keys) assert.equal(limiter.consume(key, policy, 100).allowed, false);
  assert.throws(() => limiter.consume({ ...principal, subject: { kind: "ip-hash", id: "192.0.2.1" } }, policy, 100),
    /Invalid IP digest/);
});

test("prune retains active spend and rollback protection", () => {
  const limiter = new TokenBucketService();
  const policy = { ...windowPolicy, max: 1 };
  assert.equal(limiter.consume(principal, policy, 100).allowed, true);
  assert.equal(limiter.prune(159), 0);
  assert.equal(limiter.consume(principal, policy, 101).allowed, false);
  assert.equal(limiter.prune(160), 1);
  assert.equal(limiter.consume(principal, policy, 101).allowed, true);
  assert.deepEqual(limiter.consume(principal, policy, 160), {
    allowed: false, limit: 1, remaining: 0, resetAt: 220, retryAfterSeconds: 60,
  });
});

test("invalid clocks or bucket policies fail without replacing active state", () => {
  const limiter = new TokenBucketService();
  const policy = { ...windowPolicy, max: 1 };
  limiter.consume(principal, policy, 100);
  for (const now of [-1, NaN, Infinity, 100.5]) assert.throws(() => limiter.consume(principal, policy, now));
  for (const invalid of [{ ...policy, max: 0 }, { ...policy, max: Number.MAX_SAFE_INTEGER },
    { ...policy, windowSeconds: NaN }, { ...policy, refill: "continuous" } as const])
    assert.throws(() => limiter.consume(principal, invalid, 101));
  const denied = limiter.consume(principal, policy, 101);
  assert.equal(denied.allowed, false);
  assert.equal(denied.retryAfterSeconds, 59);
});

test("concurrent callers share the same in-memory tokens", async () => {
  const store = new InMemoryBucketStore();
  const decisions = await Promise.all(Array.from({ length: 80 }, async () => {
    await Promise.resolve();
    return new TokenBucketService(store).consume(principal, windowPolicy, 100);
  }));
  assert.equal(decisions.filter(result => result.allowed).length, windowPolicy.max);
  assert.equal(decisions.filter(result => !result.allowed && result.remaining === 0 && result.retryAfterSeconds === 60).length, 75);
});

test("file buckets preserve spend and clock through reopen", t => {
  const dir = mkdtempSync(join(tmpdir(), "buckets-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "limits.synthetic.json");
  const policy = { ...windowPolicy, max: 1 };
  const first = new TokenBucketService(new FileBucketStore(path));
  const second = new TokenBucketService(new FileBucketStore(path));
  assert.equal(first.consume(principal, policy, 100).allowed, true);
  second.prime(principal, policy, 120);
  assert.equal(second.consume(principal, policy, 101).retryAfterSeconds, 59);
  assert.equal(second.prune(160), 1);
  assert.equal(first.consume(principal, policy, 101).allowed, true);
  assert.equal(second.consume(principal, policy, 160).retryAfterSeconds, 60);
  assert.throws(() => first.consume(principal, { ...policy, max: 2 }, 161), /Bucket policy changed/);
  assert.equal(second.consume(principal, policy, 161).allowed, false);
});

test("file buckets reject malformed snapshots without resetting spend", t => {
  const dir = mkdtempSync(join(tmpdir(), "buckets-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "limits.synthetic.json");
  const limiter = new TokenBucketService(new FileBucketStore(path));
  limiter.consume(principal, windowPolicy, 100);
  const valid = JSON.parse(readFileSync(path, "utf8"));
  const badState = structuredClone(valid);
  badState.buckets[0][1].units = -1;
  for (const text of ["{", JSON.stringify({ ...valid, version: 99 }), JSON.stringify(badState),
    JSON.stringify({ ...valid, buckets: [...valid.buckets, ...valid.buckets] })]) {
    writeFileSync(path, text);
    assert.throws(() => limiter.consume(principal, windowPolicy, 101));
    assert.equal(readFileSync(path, "utf8"), text);
  }
  writeFileSync(path, JSON.stringify(valid));
  assert.equal(limiter.consume(principal, windowPolicy, 101).remaining, 3);
});

test("overlapping file writers fail closed and preserve the committed charge", { timeout: 15_000 }, async t => {
  const dir = mkdtempSync(join(tmpdir(), "buckets-"));
  const path = join(dir, "limits.synthetic.json");
  const moduleURL = new URL("../src/limits.js", import.meta.url).href;
  const barrier = new Int32Array(new SharedArrayBuffer(4));
  const worker = new Worker(`
    const { parentPort, workerData } = require("node:worker_threads");
    import(workerData.moduleURL).then(({ FileBucketStore }) => {
      const store = new FileBucketStore(workerData.path);
      store.update(workerData.key, 100, (_state, at) => {
        parentPort.postMessage("locked");
        if (Atomics.wait(workerData.barrier, 0, 0, 10000) === "timed-out") throw new Error("Writer timeout");
        return { state: { max: 1, windowSeconds: 60, refill: "window", units: 0,
          lastAt: at, resetAt: at + 60 }, result: null };
      });
    }).catch(error => { throw error; });
  `, { eval: true, workerData: { path, moduleURL, barrier, key: JSON.stringify([principal.route, "principal", "sample"]) } });
  t.after(async () => {
    Atomics.store(barrier, 0, 1);
    Atomics.notify(barrier, 0);
    await worker.terminate();
    rmSync(dir, { recursive: true, force: true });
  });
  const exit = once(worker, "exit");
  assert.deepEqual(await once(worker, "message"), ["locked"]);
  const contender = new TokenBucketService(new FileBucketStore(path));
  const policy = { ...windowPolicy, max: 1 };
  assert.throws(() => contender.consume(principal, policy, 100), { code: "EEXIST" });
  Atomics.store(barrier, 0, 1);
  Atomics.notify(barrier, 0);
  assert.deepEqual(await exit, [0]);
  assert.equal(contender.consume(principal, policy, 100).allowed, false);
});

test("rolling budgets only charge accepted records in the live interval", () => {
  const policy = { max: 2, windowSeconds: 60 };
  assert.deepEqual(rollingBudget(policy, [100], 150), { allowed: true, retryAfterSeconds: 0 });
  assert.deepEqual(rollingBudget(policy, [100, 110], 159), { allowed: false, retryAfterSeconds: 1 });
  assert.deepEqual(rollingBudget(policy, [100, 110], 160), { allowed: true, retryAfterSeconds: 0 });
  assert.deepEqual(rollingBudget(policy, [110, 100, 120, 130], 159), { allowed: false, retryAfterSeconds: 21 });
  assert.deepEqual(rollingBudget({ max: 1, windowSeconds: Number.MAX_SAFE_INTEGER }, [Number.MAX_SAFE_INTEGER], Number.MAX_SAFE_INTEGER),
    { allowed: false, retryAfterSeconds: Number.MAX_SAFE_INTEGER });
  assert.throws(() => rollingBudget(policy, [151], 150));
});
