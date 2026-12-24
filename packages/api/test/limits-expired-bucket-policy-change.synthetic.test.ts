import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test, type TestContext } from "node:test";
import fc from "fast-check";
import {
  FileBucketStore, InMemoryBucketStore, TokenBucketService,
  type BucketDecision, type BucketKey, type BucketPolicy, type BucketState, type BucketStore,
} from "../src/limits.js";

// Synthetic and offline: every call passes its own time, and files live in a temporary directory.

type Refill = "continuous" | "window";
type FullPolicy = Required<BucketPolicy>;

const KEY: BucketKey = { route: "GET /synthetic/:id", subject: { kind: "global" } };
const OTHER: BucketKey = { route: "GET /synthetic-other/:id", subject: { kind: "global" } };
const WIRE = JSON.stringify([KEY.route, "global"]);
const REFUSED = { name: "Error", message: "Bucket policy changed; use a reviewed store migration" };

const STORES: readonly (readonly [string, (t: TestContext) => BucketStore])[] = [
  ["memory", () => new InMemoryBucketStore()],
  ["file", t => new FileBucketStore(temporaryPath(t))],
];
const MODES: readonly Refill[] = ["continuous", "window"];

function temporaryPath(t: TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), "expired-bucket-policy-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return join(dir, "limits.synthetic.json");
}
const other = (mode: Refill): Refill => mode === "window" ? "continuous" : "window";

/** One token spent from a full bucket at `at`, in either refill mode. */
function firstSpend(policy: FullPolicy, at: number): BucketDecision {
  const wait = policy.refill === "window" ? policy.windowSeconds : Math.ceil(policy.windowSeconds / policy.max);
  return { allowed: true, limit: policy.max, remaining: policy.max - 1, resetAt: at + wait, retryAfterSeconds: 0 };
}
/** The bucket a store holds, read through a transaction that is always abandoned. */
function stored(store: BucketStore, now: number): { state: BucketState | undefined; at: number } {
  const abandoned = new Error("abandoned read");
  let seen: { state: BucketState | undefined; at: number } | undefined;
  assert.throws(() => store.update(WIRE, now, (state, at) => {
    seen = { state, at };
    throw abandoned;
  }), error => error === abandoned);
  assert.ok(seen);
  return seen;
}

for (const [name, open] of STORES) for (const mode of MODES) {
  describe(`${name} store, ${mode} refill`, () => {
    const old: FullPolicy = { max: 1, windowSeconds: 60, refill: mode };
    const changes: readonly (readonly [string, FullPolicy])[] = [
      ["a higher max", { ...old, max: 2 }],
      ["a longer window", { ...old, windowSeconds: 90 }],
      ["a shorter window", { ...old, windowSeconds: 30 }],
      ["the other refill mode", { ...old, refill: other(mode) }],
      ["all three fields", { max: 7, windowSeconds: 35, refill: other(mode) }],
    ];

    for (const [change, next] of changes) {
      test(`an expired bucket takes ${change}`, t => {
        const store = open(t);
        const limiter = new TokenBucketService(store);
        assert.deepEqual(limiter.consume(KEY, old, 100), firstSpend(old, 100));
        const decision = limiter.consume(KEY, next, 500);
        assert.deepEqual(decision, firstSpend(next, 500));
        // The stored bucket carries the new policy only; nothing of the old one is mixed in.
        assert.deepEqual(stored(store, 500), { at: 500, state: {
          ...next, units: (next.max - 1) * next.windowSeconds, lastAt: 500, resetAt: decision.resetAt,
        } });
      });

      test(`a live bucket refuses ${change} until resetAt`, t => {
        const store = open(t);
        const limiter = new TokenBucketService(store);
        assert.equal(limiter.consume(KEY, old, 100).resetAt, 160);
        const before = stored(store, 100);
        for (const at of [100, 101, 159]) {
          assert.throws(() => limiter.consume(KEY, next, at), REFUSED, `consume at ${at}`);
          assert.throws(() => limiter.prime(KEY, next, at), REFUSED, `prime at ${at}`);
        }
        // A refusal records neither a new bucket nor the time of the refused call.
        assert.deepEqual(stored(store, 100), before);
        assert.deepEqual(limiter.consume(KEY, next, 160), firstSpend(next, 160));
      });
    }

    test("the example from the item: max 1 becomes max 2", t => {
      const limiter = new TokenBucketService(open(t));
      assert.equal(limiter.consume(KEY, old, 100).allowed, true);
      const { allowed, limit, remaining } = limiter.consume(KEY, { ...old, max: 2 }, 500);
      assert.deepEqual({ allowed, limit, remaining }, { allowed: true, limit: 2, remaining: 1 });
    });

    test("a live bucket keeps its spend through a refused raise and a refused cut", t => {
      const limiter = new TokenBucketService(open(t));
      const policy: FullPolicy = { max: 3, windowSeconds: 60, refill: mode };
      for (const remaining of [2, 1, 0]) assert.equal(limiter.consume(KEY, policy, 100).remaining, remaining);
      for (const max of [1, 2, 4, 300]) {
        assert.throws(() => limiter.consume(KEY, { ...policy, max }, 119), REFUSED, `max ${max}`);
      }
      // Continuous refill returns a token every 20 s: none is back at 119.
      assert.deepEqual(limiter.consume(KEY, policy, 119), {
        allowed: false, limit: 3, remaining: 0, resetAt: 160, retryAfterSeconds: mode === "window" ? 41 : 1,
      });
    });

    test("prime replaces an expired bucket and refuses a live one", t => {
      const store = open(t);
      const limiter = new TokenBucketService(store);
      const next: FullPolicy = { ...old, max: 2 };
      limiter.consume(KEY, old, 100);
      assert.throws(() => limiter.prime(KEY, next, 159), REFUSED);
      limiter.prime(KEY, next, 500);
      assert.deepEqual(stored(store, 500).state, {
        ...next, units: 120, lastAt: 500, resetAt: mode === "window" ? 560 : 500,
      });
      assert.equal(limiter.consume(KEY, next, 500).remaining, 1);
      assert.throws(() => limiter.prime(KEY, old, 501), REFUSED);
      assert.equal(limiter.consume(KEY, next, 501).remaining, 0);
    });

    test("expiry follows the observed time when the clock moves back", t => {
      const limiter = new TokenBucketService(open(t));
      const next: FullPolicy = { ...old, max: 2 };
      limiter.consume(KEY, old, 100);
      limiter.consume(OTHER, old, 500);
      // The store has seen 500, so the bucket that ended at 160 is expired even for a call at 100.
      assert.deepEqual(limiter.consume(KEY, next, 100), firstSpend(next, 500));
      // The new bucket is live at the observed time, whatever a caller reports.
      for (const now of [0, 100, 500]) assert.throws(() => limiter.consume(KEY, old, now), REFUSED, `now ${now}`);
      assert.equal(limiter.consume(KEY, next, 100).remaining, 0);
    });

    test("an invalid new policy is refused before the bucket is read", t => {
      const store = open(t);
      const limiter = new TokenBucketService(store);
      limiter.consume(KEY, old, 100);
      const before = stored(store, 100);
      for (const bad of [{ ...old, max: 0 }, { ...old, windowSeconds: 0.5 }, { ...old, max: Number.MAX_SAFE_INTEGER }]) {
        assert.throws(() => limiter.consume(KEY, bad, 500), { name: "RangeError", message: "Invalid bucket policy" });
      }
      assert.throws(() => limiter.prime(KEY, { ...old, refill: "hourly" as Refill }, 500),
        { name: "RangeError", message: "Invalid bucket refill" });
      assert.deepEqual(stored(store, 100), before);
    });
  });
}

describe("policy changes against a model", () => {
  const policy = fc.record({
    max: fc.integer({ min: 1, max: 4 }),
    windowSeconds: fc.integer({ min: 1, max: 40 }),
    refill: fc.constantFrom<Refill>("continuous", "window"),
  });
  const step = fc.record({ policy: fc.option(policy, { nil: undefined }), delta: fc.integer({ min: -30, max: 45 }) });

  test("a change is refused exactly while the bucket is live", () => {
    let accepted = 0;
    let refused = 0;
    fc.assert(fc.property(policy, fc.array(step, { minLength: 1, maxLength: 60 }), (first, steps) => {
      const limiter = new TokenBucketService();
      let current = first;
      let now = 1000;
      let observed = now;
      let resetAt = limiter.consume(KEY, current, now).resetAt;
      for (const { policy: wanted = current, delta } of steps) {
        now = Math.max(0, now + delta);
        const at = Math.max(observed, now);
        const changed = wanted.max !== current.max || wanted.windowSeconds !== current.windowSeconds ||
          wanted.refill !== current.refill;
        if (changed && at < resetAt) {
          assert.throws(() => limiter.consume(KEY, wanted, now), REFUSED);
          refused++;
          continue; // A refused call leaves the observed time and the bucket alone.
        }
        const decision = limiter.consume(KEY, wanted, now);
        if (at >= resetAt) assert.deepEqual(decision, firstSpend(wanted, at));
        if (changed) accepted++;
        current = wanted;
        observed = at;
        resetAt = decision.resetAt;
      }
    }), { seed: 2409, numRuns: 300 });
    assert.ok(accepted > 100 && refused > 100, `accepted ${accepted}, refused ${refused}`);
  });
});

describe("durable quota change", () => {
  for (const mode of MODES) {
    const old: FullPolicy = { max: 1, windowSeconds: 60, refill: mode };
    const next: FullPolicy = { ...old, max: 2 };

    test(`${mode}: a refusal keeps the file bytes, a later restart works`, t => {
      const path = temporaryPath(t);
      const before = new TokenBucketService(new FileBucketStore(path));
      before.consume(KEY, old, 100);
      const bytes = readFileSync(path);
      for (const max of [2, 5]) {
        const live = new TokenBucketService(new FileBucketStore(path));
        assert.throws(() => live.consume(KEY, { ...old, max }, 159), REFUSED);
        assert.throws(() => live.prime(KEY, { ...old, max }, 159), REFUSED);
      }
      assert.deepEqual(readFileSync(path), bytes);
      // Neither the lock nor a staging directory is left behind.
      assert.deepEqual(readdirSync(join(path, "..")), ["limits.synthetic.json"]);

      const restarted = new TokenBucketService(new FileBucketStore(path));
      assert.deepEqual(restarted.consume(KEY, next, 160), firstSpend(next, 160));
      assert.deepEqual(JSON.parse(readFileSync(path, "utf8")), { version: 1, observedAt: 160, buckets: [
        [WIRE, { ...next, units: 60, lastAt: 160, resetAt: firstSpend(next, 160).resetAt }],
      ] });
      // Another reader accepts the written file and sees the new spend.
      assert.equal(new TokenBucketService(new FileBucketStore(path)).consume(KEY, next, 160).remaining, 0);
    });

    test(`${mode}: a host primes both global buckets under a new quota`, t => {
      const path = temporaryPath(t);
      const start = (policy: FullPolicy, now: number): void => {
        const service = new TokenBucketService(new FileBucketStore(path));
        service.prime(KEY, policy, now);
        service.prime(OTHER, policy, now);
      };
      start(old, 100);
      new TokenBucketService(new FileBucketStore(path)).consume(OTHER, old, 100);
      assert.throws(() => start(next, 159), REFUSED);
      start(next, 160);
      const file = JSON.parse(readFileSync(path, "utf8")) as { buckets: [string, BucketState][] };
      assert.deepEqual(file.buckets.map(([, state]) => [state.max, state.units]), [[2, 120], [2, 120]]);
    });
  }
});
