import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createDigestBatcher, type Digest } from "../src/digest.js";
import { createEngine } from "../src/engine.js";
import { fileChannel, type Delivery } from "../src/delivery.js";
import type { AlertRule } from "../src/alerts.js";

const MINT_A = "MintAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const MINT_B = "MintBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB";

const delivery = (ruleId: string, mint: string, at: number, overrides: Partial<Delivery> = {}): Delivery => ({
  ruleId, mint, channels: ["app"], message: ruleId + " " + mint.slice(0, 5) + " @" + String(at), at, ...overrides,
});

const only = (flush: { digests: Digest[] }): Digest => {
  assert.equal(flush.digests.length, 1);
  return flush.digests[0]!;
};

describe("alerts digest", () => {
  test("repeats of a rule on one subject fold into a line with a count", () => {
    const batcher = createDigestBatcher({ periodSeconds: 3_600 });
    for (const at of [100, 400, 250]) assert.equal(batcher.add("alice", delivery("whale", MINT_A, at)).accepted, true);
    batcher.add("alice", delivery("whale", MINT_B, 300));
    const digest = only(batcher.flush(3_600));
    assert.equal(digest.recipient, "alice");
    assert.deepEqual([digest.fromAt, digest.toAt, digest.at], [0, 3_600, 3_600]);
    assert.equal(digest.total, 4);
    assert.deepEqual(digest.lines.map(line => [line.mint, line.count, line.firstAt, line.lastAt]), [
      [MINT_A, 3, 100, 400],
      [MINT_B, 1, 300, 300],
    ]);
    assert.equal(digest.lines[0]!.message, "whale MintA @100", "the earliest occurrence's message is kept");
  });

  test("an exact replay is refused and counted, not folded twice", () => {
    const batcher = createDigestBatcher({ periodSeconds: 60 });
    assert.deepEqual(batcher.add("alice", delivery("r", MINT_A, 10)), { accepted: true, reason: "buffered" });
    assert.deepEqual(batcher.add("alice", delivery("r", MINT_A, 10)), { accepted: false, reason: "duplicate delivery" });
    assert.equal(batcher.add("bob", delivery("r", MINT_A, 10)).accepted, true, "another recipient is not a replay");
    assert.equal(batcher.stats().replays, 1);
    const flush = batcher.flush(60);
    assert.deepEqual(flush.digests.map(d => [d.recipient, d.total]), [["alice", 1], ["bob", 1]]);
  });

  test("a replay after its key expired counts again, and the eviction is visible", () => {
    const batcher = createDigestBatcher({ periodSeconds: 60, replayCapacity: 1 });
    batcher.add("alice", delivery("r", MINT_A, 10));
    batcher.add("alice", delivery("r", MINT_B, 11));
    assert.equal(batcher.add("alice", delivery("r", MINT_A, 10)).accepted, true);
    assert.equal(batcher.stats().replayKeys.evictions, 2);
    assert.equal(only(batcher.flush(60)).total, 3);
  });

  test("period boundaries: start is inclusive, end is exclusive", () => {
    const batcher = createDigestBatcher({ periodSeconds: 100, originSeconds: 50 });
    batcher.add("alice", delivery("r", MINT_A, 49));
    batcher.add("alice", delivery("r", MINT_A, 50));
    batcher.add("alice", delivery("r", MINT_A, 149));
    batcher.add("alice", delivery("r", MINT_A, 150));
    assert.deepEqual(batcher.flush(49), { digests: [], held: [] }, "the period [-50, 50) is still open at 49");
    const early = only(batcher.flush(50));
    assert.deepEqual([early.fromAt, early.toAt, early.total], [-50, 50, 1]);
    assert.deepEqual(batcher.flush(149), { digests: [], held: [] }, "the period [50, 150) is still open at 149");
    const first = only(batcher.flush(150));
    assert.deepEqual([first.fromAt, first.toAt, first.total], [50, 150, 2], "50 and 149 share a period");
    assert.equal(batcher.stats().buffered, 1, "150 opens the next period");
    const second = only(batcher.flush(250));
    assert.deepEqual([second.fromAt, second.toAt, second.total], [150, 250, 1]);
    assert.deepEqual(batcher.flush(10_000).digests, [], "nothing is delivered twice");
  });

  test("a recipient whose last digest is too recent is held, not dropped", () => {
    const batcher = createDigestBatcher({ periodSeconds: 60, throttleSeconds: 300 });
    batcher.add("alice", delivery("r", MINT_A, 0));
    assert.equal(only(batcher.flush(60)).total, 1);
    batcher.add("alice", delivery("r", MINT_A, 70));
    batcher.add("alice", delivery("r", MINT_B, 130));
    const held = batcher.flush(359);
    assert.deepEqual(held, { digests: [], held: [{ recipient: "alice", reason: "throttled", nextAt: 360, waiting: 2 }] });
    const released = only(batcher.flush(360));
    assert.deepEqual([released.fromAt, released.toAt, released.total, released.late], [60, 180, 2, 0]);
  });

  test("throttling is per recipient", () => {
    const batcher = createDigestBatcher({ periodSeconds: 60, throttleSeconds: 600 });
    batcher.add("alice", delivery("r", MINT_A, 0));
    batcher.flush(60);
    batcher.add("alice", delivery("r", MINT_A, 61));
    batcher.add("bob", delivery("r", MINT_A, 61));
    const flush = batcher.flush(120);
    assert.deepEqual(flush.digests.map(d => d.recipient), ["bob"]);
    assert.deepEqual(flush.held.map(h => h.recipient), ["alice"]);
  });

  test("a delivery for an already covered period is reported as late", () => {
    const batcher = createDigestBatcher({ periodSeconds: 60 });
    batcher.add("alice", delivery("r", MINT_A, 10));
    batcher.flush(60);
    batcher.add("alice", delivery("r", MINT_A, 20));
    const digest = only(batcher.flush(61));
    assert.deepEqual([digest.fromAt, digest.toAt, digest.total, digest.late], [0, 60, 1, 1]);
  });

  test("output is independent of arrival order", () => {
    const inputs: Array<[string, Delivery]> = [
      ["zed", delivery("b", MINT_A, 5, { channels: ["telegram"] })],
      ["alice", delivery("b", MINT_B, 5)],
      ["alice", delivery("a", MINT_B, 5, { channels: ["webhook", "app"] })],
      ["alice", delivery("a", MINT_B, 5, { message: "a different text", channels: ["discord"] })],
      ["alice", delivery("a", MINT_A, 9)],
      ["alice", delivery("a", MINT_A, 2)],
    ];
    const run = (order: Array<[string, Delivery]>) => {
      const batcher = createDigestBatcher({ periodSeconds: 60 });
      for (const [recipient, item] of order) batcher.add(recipient, item);
      return batcher.flush(60);
    };
    const forward = run(inputs);
    assert.deepEqual(run([...inputs].reverse()), forward);
    assert.deepEqual(run([inputs[3]!, inputs[0]!, inputs[5]!, inputs[1]!, inputs[4]!, inputs[2]!]), forward);
    assert.deepEqual(forward.digests.map(d => d.recipient), ["alice", "zed"]);
    const alice = forward.digests[0]!;
    assert.deepEqual(alice.lines.map(line => [line.ruleId, line.mint, line.count]), [
      ["a", MINT_A, 2], ["a", MINT_B, 2], ["b", MINT_B, 1],
    ]);
    assert.equal(alice.lines[1]!.message, "a MintB @5", "same-time tie keeps the smaller message by code unit");
    assert.deepEqual(alice.lines[1]!.channels, ["app", "discord", "webhook"]);
    assert.deepEqual(alice.channels, ["app", "discord", "webhook"]);
  });

  test("the line bound counts what it leaves out", () => {
    const batcher = createDigestBatcher({ periodSeconds: 60, maxLinesPerRecipient: 1 });
    batcher.add("alice", delivery("r", MINT_A, 1));
    assert.equal(batcher.add("alice", delivery("r", MINT_B, 2)).reason, "line bound reached; counted as omitted");
    batcher.add("alice", delivery("r", MINT_B, 3));
    assert.equal(batcher.add("alice", delivery("r", MINT_A, 4)).reason, "folded into an existing line");
    const digest = only(batcher.flush(60));
    assert.deepEqual([digest.lines.length, digest.total, digest.omitted], [1, 2, 2]);
    batcher.add("alice", delivery("r", MINT_B, 61));
    assert.equal(only(batcher.flush(120)).lines[0]!.mint, MINT_B, "a flush frees the bound");
  });

  test("unknown and malformed data is refused with a reason and counted", () => {
    const batcher = createDigestBatcher({ periodSeconds: 60 });
    const cases: Array<[unknown, unknown, string]> = [
      ["", delivery("r", MINT_A, 1), "recipient must be a nonempty string"],
      [7, delivery("r", MINT_A, 1), "recipient must be a nonempty string"],
      ["alice", null, "delivery must be an object"],
      ["alice", delivery(" ", MINT_A, 1), "rule id must be a nonempty string"],
      ["alice", delivery("r", "", 1), "subject must be a nonempty string"],
      ["alice", { ...delivery("r", MINT_A, 1), message: undefined }, "message must be a string"],
      ["alice", delivery("r", MINT_A, -1), "time must be whole nonnegative unix seconds"],
      ["alice", delivery("r", MINT_A, 1.5), "time must be whole nonnegative unix seconds"],
      ["alice", delivery("r", MINT_A, Number.NaN), "time must be whole nonnegative unix seconds"],
      ["alice", { ...delivery("r", MINT_A, 1), at: 1n }, "time must be whole nonnegative unix seconds"],
      ["alice", { ...delivery("r", MINT_A, 1), channels: "app" }, "channels must be a list"],
      ["alice", delivery("r", MINT_A, 1, { channels: [] }), "no delivery channel configured"],
      ["alice", { ...delivery("r", MINT_A, 1), channels: ["app", "sms"] }, "unknown channel"],
    ];
    for (const [recipient, item, reason] of cases) {
      assert.deepEqual(batcher.add(recipient as string, item as Delivery), { accepted: false, reason }, reason);
    }
    assert.deepEqual(batcher.stats(), {
      accepted: 0, replays: 0, rejected: cases.length, buffered: 0,
      replayKeys: { size: 0, capacity: 100_000, evictions: 0 },
    });
    assert.deepEqual(batcher.flush(1_000), { digests: [], held: [] });
  });

  test("invalid options and flush times throw", () => {
    assert.throws(() => createDigestBatcher({ periodSeconds: 0 }), /period/);
    assert.throws(() => createDigestBatcher({ periodSeconds: 1.5 }), /period/);
    assert.throws(() => createDigestBatcher({ periodSeconds: 60, originSeconds: -1 }), /origin/);
    assert.throws(() => createDigestBatcher({ periodSeconds: 60, throttleSeconds: -5 }), /throttle/);
    assert.throws(() => createDigestBatcher({ periodSeconds: 60, maxLinesPerRecipient: 0 }), /line bound/);
    assert.throws(() => createDigestBatcher({ periodSeconds: 60, replayCapacity: 0 }), /positive integer capacity/);
    assert.throws(() => createDigestBatcher({ periodSeconds: 60 }).flush(-1), /flush time/);
  });

  test("special recipient names stay ordinary keys", () => {
    const batcher = createDigestBatcher({ periodSeconds: 60 });
    batcher.add("__proto__", delivery("r", MINT_A, 1));
    batcher.add("constructor", delivery("r", MINT_A, 1));
    assert.deepEqual(batcher.flush(60).digests.map(d => [d.recipient, d.total]), [["__proto__", 1], ["constructor", 1]]);
  });

  test("engine deliveries batch into a digest without a network send", async () => {
    const written: Delivery[] = [];
    const capture = fileChannel("app", "unused", (_path, text) => written.push(JSON.parse(text) as Delivery));
    const rule: AlertRule = { id: "watch", source: { kind: "token", mint: MINT_A }, channels: ["app"] };
    const engine = createEngine({ rules: [rule], channels: [capture] });
    for (const [key, at] of [["e1", 10], ["e2", 20], ["e1", 10], ["e3", 70]] as const) {
      await engine.handle({ mint: MINT_A, quoteSize: 1n, at }, key);
    }
    const batcher = createDigestBatcher({ periodSeconds: 60 });
    for (const item of written) batcher.add("alice", item);
    const digest = only(batcher.flush(60));
    assert.deepEqual([digest.total, digest.lines[0]!.firstAt, digest.lines[0]!.lastAt], [2, 10, 20]);
    assert.equal(batcher.stats().buffered, 1, "the 70 s delivery waits for its period");
  });

  test("distinct engine events in one second count twice when keyed", async () => {
    const written: Array<[string, Delivery]> = [];
    let current = "";
    const capture = fileChannel("app", "unused", (_path, text) => written.push([current, JSON.parse(text) as Delivery]));
    const rule: AlertRule = { id: "watch", source: { kind: "token", mint: MINT_A }, channels: ["app"] };
    const engine = createEngine({ rules: [rule], channels: [capture] });
    for (const key of ["sigA", "sigB", "sigA"]) {
      current = key;
      await engine.handle({ mint: MINT_A, quoteSize: 5n, at: 10 }, key);
    }
    assert.equal(written.length, 2, "the engine keeps the two events apart and drops the retry");
    assert.equal(written[0]![1].message, written[1]![1].message, "the two deliveries have identical content");

    const keyed = createDigestBatcher({ periodSeconds: 60 });
    for (const [key, item] of written) assert.equal(keyed.add("alice", item, key).accepted, true);
    assert.deepEqual(keyed.add("alice", written[0]![1], "sigA"), { accepted: false, reason: "duplicate delivery" });
    assert.equal(only(keyed.flush(60)).total, 2);
    assert.equal(keyed.stats().replays, 1);

    const unkeyed = createDigestBatcher({ periodSeconds: 60 });
    for (const [, item] of written) unkeyed.add("alice", item);
    assert.equal(only(unkeyed.flush(60)).total, 1, "without a key, identical content in one second counts once");
  });

  test("a replay key is scoped to recipient, rule and subject", () => {
    const batcher = createDigestBatcher({ periodSeconds: 60 });
    assert.equal(batcher.add("alice", delivery("r", MINT_A, 10), "ev1").accepted, true);
    assert.equal(batcher.add("alice", delivery("s", MINT_A, 10), "ev1").accepted, true, "another rule on the same event");
    assert.equal(batcher.add("bob", delivery("r", MINT_A, 10), "ev1").accepted, true, "another recipient");
    assert.equal(batcher.add("alice", delivery("r", MINT_A, 10)).accepted, true, "an unkeyed copy never matches a keyed one");
    assert.equal(batcher.add("alice", delivery("r", MINT_A, 12), "ev1").reason, "duplicate delivery");
    assert.deepEqual(batcher.add("alice", delivery("r", MINT_A, 10), ""), {
      accepted: false, reason: "replay key must be a nonempty string when given",
    });
    assert.equal(batcher.add("alice", delivery("r", MINT_A, 10), 7 as unknown as string).reason, "replay key must be a nonempty string when given");
    assert.deepEqual(batcher.stats(), {
      accepted: 4, replays: 1, rejected: 2, buffered: 4,
      replayKeys: { size: 4, capacity: 100_000, evictions: 0 },
    });
  });
});
