import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { queryObjects } from "node:v8";
import {
  createFanoutHub,
  MAX_TOPIC_LENGTH,
  type FanoutEnd,
  type FanoutHub,
  type FanoutLimits,
  type FanoutPublish,
  type FanoutRead,
  type FanoutSubscription,
} from "../src/fanout-hub.js";
import { runFanoutBench } from "./fanout-hub-bench.synthetic.js";

const ROOMY: FanoutLimits = { maxSubscribers: 100, maxQueueDepth: 100 };

function join<T>(hub: FanoutHub<T>, topic: string): FanoutSubscription<T> {
  const result = hub.subscribe(topic);
  assert.equal(result.status, "subscribed");
  if (result.status !== "subscribed") throw new Error("unreachable");
  return result.subscription;
}

/** Publishes to a topic that must have a listener and returns the event's id. */
function send<T>(hub: FanoutHub<T>, topic: string, payload: T): number {
  const result = hub.publish(topic, payload);
  assert.equal(result.status, "published");
  if (result.status !== "published") throw new Error("unreachable");
  return result.seq;
}

function seqs<T>(read: FanoutRead<T>): number[] {
  return read.status === "events" ? read.events.map(({ seq }) => seq) : [];
}

function payloads<T>(read: FanoutRead<T>): T[] {
  return read.status === "events" ? read.events.map(({ payload }) => payload) : [];
}

const ended = (reason: FanoutEnd): FanoutRead<never> => ({ status: "ended", reason });
const nextTurn = (): Promise<void> => new Promise((done) => { setImmediate(done); });

describe("fan-out hub: order and sequence ids", () => {
  test("every subscriber gets each event of its topic once, in order, with consecutive ids", () => {
    const hub = createFanoutHub<string>(ROOMY);
    const topics = ["mint-a", "mint-b", "mint-c"];
    const subscriptions = topics.flatMap((topic) => [join(hub, topic), join(hub, topic), join(hub, topic)]);
    // Interleaved unevenly, so a shared or misplaced counter would show up.
    const sent: Record<string, string[]> = { "mint-a": [], "mint-b": [], "mint-c": [] };
    for (let step = 0; step < 60; step += 1) {
      const topic = topics[(step * step) % 3]!;
      const payload = topic + "#" + step;
      sent[topic]!.push(payload);
      const { seq, ...rest } = hub.publish(topic, payload) as Extract<FanoutPublish, { status: "published" }>;
      assert.deepEqual(rest, { status: "published", queued: 3, evicted: 0 });
      assert.equal(typeof seq, "number");
    }
    assert.deepEqual(topics.map((topic) => sent[topic]!.length), [20, 40, 0]);
    for (const subscription of subscriptions) {
      const expected = sent[subscription.topic]!;
      const read = subscription.take();
      if (expected.length === 0) {
        assert.deepEqual(read, { status: "idle" });
        continue;
      }
      assert.deepEqual(read, {
        status: "events",
        events: expected.map((payload, index) => ({
          topic: subscription.topic, seq: subscription.afterSeq + 1 + index, payload,
        })),
      });
      assert.deepEqual(subscription.take(), { status: "idle" });
    }
  });

  test("a late subscriber gets only the events after afterSeq", () => {
    const hub = createFanoutHub<string>(ROOMY);
    const early = join(hub, "mint-a");
    const first = send(hub, "mint-a", "one");
    const second = send(hub, "mint-a", "two");
    const late = join(hub, "mint-a");
    assert.equal(late.afterSeq, second);
    const third = send(hub, "mint-a", "three");
    assert.deepEqual(seqs(early.take()), [first, second, third]);
    assert.deepEqual(late.take(), { status: "events", events: [{ topic: "mint-a", seq: third, payload: "three" }] });
    assert.equal(third, second + 1);
  });

  test("a returning consumer finds an equal afterSeq only if it missed no event", () => {
    const hub = createFanoutHub<string>(ROOMY);
    const keeper = join(hub, "mint-a");
    const visitor = join(hub, "mint-a");
    const seen = send(hub, "mint-a", "one");
    assert.deepEqual(seqs(visitor.take()), [seen]);
    visitor.unsubscribe();

    const nothingMissed = join(hub, "mint-a");
    assert.equal(nothingMissed.afterSeq, seen);
    nothingMissed.unsubscribe();
    send(hub, "mint-a", "two");
    const oneMissed = join(hub, "mint-a");
    assert.equal(oneMissed.afterSeq, seen + 1);

    // From here nobody listens, so nobody knows what is missed. The next id must not look like the old one.
    const last = oneMissed.afterSeq;
    oneMissed.unsubscribe();
    keeper.unsubscribe();
    assert.deepEqual(hub.publish("mint-a", "lost"), { status: "no-subscribers" });
    const afterSilence = join(hub, "mint-a");
    assert.ok(afterSilence.afterSeq > last);
    assert.equal(send(hub, "mint-a", "three"), afterSilence.afterSeq + 1);

    // The same holds when no event was delivered at all in the previous life of the topic.
    const quiet = join(hub, "mint-b");
    quiet.unsubscribe();
    assert.deepEqual(hub.publish("mint-b", "lost"), { status: "no-subscribers" });
    assert.ok(join(hub, "mint-b").afterSeq > quiet.afterSeq);
  });

  test("a topic without subscribers is forgotten, but its ids are never used again", () => {
    const hub = createFanoutHub<number>(ROOMY);
    const used: number[] = [];
    const busy = join(hub, "busy");
    for (let life = 0; life < 20; life += 1) {
      for (let n = 0; n < life % 4; n += 1) send(hub, "busy", n);
      busy.take();
      const subscription = join(hub, "mint-a");
      used.push(subscription.afterSeq);
      for (let n = 0; n < life % 3; n += 1) used.push(send(hub, "mint-a", n));
      subscription.unsubscribe();
    }
    assert.equal(used.length, 39);
    for (let index = 1; index < used.length; index += 1) {
      assert.ok(used[index]! > used[index - 1]!, "id " + index + " did not rise");
    }
  });

  test("subscribers share one frozen event, and each owns the array it was given", () => {
    const hub = createFanoutHub<{ price: string }>(ROOMY);
    const one = join(hub, "mint-a");
    const two = join(hub, "mint-a");
    const payload = { price: "1" };
    send(hub, "mint-a", payload);
    send(hub, "mint-a", payload);
    const mine = one.take();
    assert.ok(mine.status === "events");
    const event = mine.events[0]!;
    assert.ok(Object.isFrozen(event));
    assert.equal(event.payload, payload);
    mine.events.length = 0;
    const theirs = two.take();
    assert.ok(theirs.status === "events");
    assert.equal(theirs.events.length, 2);
    assert.equal(theirs.events[0], event);
  });
});

describe("fan-out hub: bounds and eviction", () => {
  test("a queue holds exactly maxQueueDepth events, and the next event evicts only that subscriber", () => {
    const hub = createFanoutHub<number>({ maxSubscribers: 2, maxQueueDepth: 3 });
    const slow = join(hub, "mint-a");
    const fast = join(hub, "mint-a");
    const received: number[] = [];
    for (let n = 1; n <= 3; n += 1) {
      assert.deepEqual(hub.publish("mint-a", n), { status: "published", seq: slow.afterSeq + n, queued: 2, evicted: 0 });
      received.push(...payloads(fast.take()));
    }
    assert.deepEqual(hub.counts(), { topics: 1, subscribers: 2, queued: 3, published: 3, evicted: 0 });
    assert.deepEqual(hub.publish("mint-a", 4), { status: "published", seq: slow.afterSeq + 4, queued: 1, evicted: 1 });
    assert.deepEqual(hub.counts(), { topics: 1, subscribers: 1, queued: 1, published: 4, evicted: 1 });
    // The three waiting events are gone too: a partial backlog would look complete.
    assert.deepEqual(slow.take(), ended("overflow"));
    assert.deepEqual(hub.publish("mint-a", 5), { status: "published", seq: slow.afterSeq + 5, queued: 1, evicted: 0 });
    assert.deepEqual(slow.take(), ended("overflow"));
    received.push(...payloads(fast.take()));
    assert.deepEqual(received, [1, 2, 3, 4, 5]);
  });

  test("a subscriber that reads as fast as events arrive survives at full depth", () => {
    const hub = createFanoutHub<number>({ maxSubscribers: 1, maxQueueDepth: 4 });
    const subscription = join(hub, "mint-a");
    for (let n = 0; n < 4; n += 1) send(hub, "mint-a", n);
    for (let n = 4; n < 40; n += 1) {
      assert.deepEqual(payloads(subscription.take(1)), [n - 4]);
      send(hub, "mint-a", n);
      assert.equal(hub.counts().queued, 4);
    }
    assert.deepEqual(payloads(subscription.take(3)), [36, 37, 38]);
    assert.deepEqual(payloads(subscription.take(3)), [39]);
    assert.deepEqual(subscription.take(3), { status: "idle" });
    assert.equal(hub.counts().evicted, 0);
  });

  test("one event evicts any set of full queues, and all other subscribers get it exactly once", () => {
    const size = 5;
    for (let mask = 0; mask < 1 << size; mask += 1) {
      const hub = createFanoutHub<string>({ maxSubscribers: size, maxQueueDepth: 1 });
      const subscriptions = Array.from({ length: size }, () => join(hub, "mint-a"));
      const isFull = (index: number): boolean => (mask >> index & 1) === 1;
      send(hub, "mint-a", "first");
      subscriptions.forEach((subscription, index) => {
        if (!isFull(index)) assert.deepEqual(payloads(subscription.take()), ["first"]);
      });
      const full = subscriptions.filter((_, index) => isFull(index)).length;
      const seq = subscriptions[0]!.afterSeq + 2;
      assert.deepEqual(hub.publish("mint-a", "second"), { status: "published", seq, queued: size - full, evicted: full });
      const counts = hub.counts();
      assert.deepEqual([counts.subscribers, counts.queued, counts.evicted], [size - full, size - full, full]);
      assert.equal(counts.topics, full === size ? 0 : 1);
      subscriptions.forEach((subscription, index) => {
        const read = subscription.take();
        if (isFull(index)) assert.deepEqual(read, ended("overflow"));
        else assert.deepEqual(read, { status: "events", events: [{ topic: "mint-a", seq, payload: "second" }] });
      });
      // The moved subscribers can still be removed one by one.
      subscriptions.forEach((subscription, index) => assert.equal(subscription.unsubscribe(), !isFull(index)));
      assert.deepEqual([hub.counts().subscribers, hub.counts().topics], [0, 0]);
    }
  });

  test("the subscriber limit spans all topics, refuses the newcomer and never displaces anyone else", () => {
    const hub = createFanoutHub<string>({ maxSubscribers: 3, maxQueueDepth: 1 });
    const held = [join(hub, "mint-a"), join(hub, "mint-a"), join(hub, "mint-b")];
    assert.deepEqual(hub.subscribe("mint-a"), { status: "refused", reason: "full" });
    assert.deepEqual(hub.subscribe("mint-c"), { status: "refused", reason: "full" });
    assert.deepEqual([hub.counts().subscribers, hub.counts().topics], [3, 2]);
    send(hub, "mint-a", "one");
    assert.deepEqual(held.map((subscription) => subscription.take().status), ["events", "events", "idle"]);

    // A place is free again at once after an unsubscribe, and after an eviction.
    assert.equal(held[2]!.unsubscribe(), true);
    const next = join(hub, "mint-c");
    assert.equal(hub.subscribe("mint-c").status, "refused");
    send(hub, "mint-c", "one");
    assert.deepEqual(hub.publish("mint-c", "two"), { status: "published", seq: next.afterSeq + 2, queued: 0, evicted: 1 });
    assert.deepEqual(hub.counts(), { topics: 1, subscribers: 2, queued: 0, published: 3, evicted: 1 });
    join(hub, "mint-d");
    assert.equal(hub.subscribe("mint-d").status, "refused");
  });

  test("limits and batch sizes must be positive safe integers", () => {
    const bad: unknown[] = [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 53, "5", 5n, null, undefined, [5]];
    for (const value of bad) {
      assert.throws(() => createFanoutHub({ maxSubscribers: value as number, maxQueueDepth: 1 }), RangeError);
      assert.throws(() => createFanoutHub({ maxSubscribers: 1, maxQueueDepth: value as number }), RangeError);
    }
    const hub = createFanoutHub<string>(ROOMY);
    const subscription = join(hub, "mint-a");
    send(hub, "mint-a", "one");
    // For take(), undefined selects the default.
    for (const value of bad.filter((candidate) => candidate !== undefined)) {
      assert.throws(() => subscription.take(value as number), RangeError);
    }
    assert.deepEqual(payloads(subscription.take(undefined)), ["one"]);
  });

  test("the limits are read once, so changing the object later moves no bound", () => {
    let reads = 0;
    const limits = { maxSubscribers: 1, get maxQueueDepth() { reads += 1; return reads === 1 ? 1 : Number.NaN; } };
    const hub = createFanoutHub<number>(limits);
    limits.maxSubscribers = 50;
    const subscription = join(hub, "mint-a");
    assert.equal(hub.subscribe("mint-a").status, "refused");
    send(hub, "mint-a", 1);
    send(hub, "mint-a", 2);
    assert.deepEqual(subscription.take(), ended("overflow"));
    assert.equal(reads, 1);
  });
});

describe("fan-out hub: waking subscribers", () => {
  test("publish returns before any subscriber code runs", async () => {
    const hub = createFanoutHub<string>(ROOMY);
    const log: string[] = [];
    const consumers = ["one", "two"].map(async (name) => {
      const subscription = join(hub, "mint-a");
      await subscription.ready();
      log.push(name + " " + payloads(subscription.take()).join("+"));
    });
    send(hub, "mint-a", "a");
    log.push("published a");
    send(hub, "mint-a", "b");
    log.push("published b");
    await Promise.all(consumers);
    // One wake covers the whole burst.
    assert.deepEqual(log, ["published a", "published b", "one a+b", "two a+b"]);
  });

  test("a consumer that throws reaches neither the publisher nor another consumer", async () => {
    const hub = createFanoutHub<string>(ROOMY);
    const failing = join(hub, "mint-a").ready().then(() => { throw new Error("consumer failed"); });
    const refused = assert.rejects(failing, /consumer failed/);
    const healthy = join(hub, "mint-a");
    send(hub, "mint-a", "one");
    await refused;
    send(hub, "mint-a", "two");
    assert.deepEqual(payloads(healthy.take()), ["one", "two"]);
  });

  test("ready waits only while there is nothing to report", async () => {
    const hub = createFanoutHub<string>(ROOMY);
    const subscription = join(hub, "mint-a");
    let woken = 0;
    const waiting = subscription.ready();
    assert.equal(subscription.ready(), waiting);
    void waiting.then(() => { woken += 1; });
    await nextTurn();
    assert.equal(woken, 0);
    join(hub, "mint-b");
    send(hub, "mint-b", "elsewhere");
    await nextTurn();
    assert.equal(woken, 0);
    send(hub, "mint-a", "one");
    await waiting;
    assert.equal(woken, 1);
    // An unread event, or the rest of a partial read, keeps it ready.
    send(hub, "mint-a", "two");
    await subscription.ready();
    assert.deepEqual(payloads(subscription.take(1)), ["one"]);
    await subscription.ready();
    assert.deepEqual(payloads(subscription.take(1)), ["two"]);
    assert.notEqual(subscription.ready(), waiting);
    assert.deepEqual(subscription.take(), { status: "idle" });
  });

  test("unsubscribe and close wake a waiting subscriber", async () => {
    const hub = createFanoutHub<string>(ROOMY);
    const leaver = join(hub, "mint-a");
    const stayer = join(hub, "mint-a");
    const left = leaver.ready().then(() => leaver.take());
    const closed = stayer.ready().then(() => stayer.take());
    leaver.unsubscribe();
    assert.deepEqual(await left, ended("unsubscribed"));
    hub.close();
    assert.deepEqual(await closed, ended("closed"));
    await leaver.ready();
    await stayer.ready();
  });

  test("ended reaches the host of a consumer that is stuck and never reads again", async () => {
    const hub = createFanoutHub<number>({ maxSubscribers: 3, maxQueueDepth: 2 });
    const [stuck, leaver, stayer] = [join(hub, "mint-a"), join(hub, "mint-a"), join(hub, "mint-b")];
    const log: string[] = [];
    void stuck!.ended.then((reason) => log.push("stuck " + reason));
    void leaver!.ended.then((reason) => log.push("leaver " + reason));
    void stayer!.ended.then((reason) => log.push("stayer " + reason));
    send(hub, "mint-a", 1);
    send(hub, "mint-a", 2);
    leaver!.unsubscribe();
    assert.deepEqual(log, [], "no subscriber code runs inside a call");
    await nextTurn();
    assert.deepEqual(log, ["leaver unsubscribed"]);
    assert.deepEqual(hub.publish("mint-a", 3), { status: "published", seq: stuck!.afterSeq + 3, queued: 0, evicted: 1 });
    await nextTurn();
    assert.deepEqual(log, ["leaver unsubscribed", "stuck overflow"]);
    // Later causes do not replace the first one.
    stuck!.unsubscribe();
    hub.close();
    await nextTurn();
    assert.deepEqual(log, ["leaver unsubscribed", "stuck overflow", "stayer closed"]);
    assert.deepEqual(await Promise.all([stuck!.ended, leaver!.ended, stayer!.ended]), ["overflow", "unsubscribed", "closed"]);
  });

  test("the documented consumer loop delivers all events and ends on overflow", async () => {
    const hub = createFanoutHub<number>({ maxSubscribers: 2, maxQueueDepth: 4 });
    let markSent!: () => void;
    const allSent = new Promise<void>((done) => { markSent = done; });
    const consume = async (subscription: FanoutSubscription<number>, stallAt: number): Promise<[number[], string]> => {
      const got: number[] = [];
      for (;;) {
        await subscription.ready();
        const read = subscription.take(1);
        if (read.status === "ended") return [got, read.reason];
        got.push(...payloads(read));
        // Stands for a socket that does not drain until all events are sent.
        if (got.length === stallAt) await allSent;
      }
    };
    const healthy = consume(join(hub, "mint-a"), -1);
    const stalled = consume(join(hub, "mint-a"), 3);
    const all = Array.from({ length: 12 }, (_, index) => index);
    for (const n of all) {
      send(hub, "mint-a", n);
      await nextTurn();
    }
    markSent();
    hub.close();
    assert.deepEqual(await stalled, [[0, 1, 2], "overflow"]);
    assert.deepEqual(await healthy, [all, "closed"]);
  });
});

describe("fan-out hub: end of a subscription and close", () => {
  test("unsubscribe works once, leaves the others alone and keeps its reason", () => {
    const hub = createFanoutHub<string>(ROOMY);
    const [one, two, three] = [join(hub, "mint-a"), join(hub, "mint-a"), join(hub, "mint-a")];
    send(hub, "mint-a", "first");
    assert.equal(one!.unsubscribe(), true);
    assert.equal(one!.unsubscribe(), false);
    assert.deepEqual(hub.counts(), { topics: 1, subscribers: 2, queued: 2, published: 1, evicted: 0 });
    assert.deepEqual(one!.take(), ended("unsubscribed"));
    send(hub, "mint-a", "second");
    assert.deepEqual(payloads(two!.take()), ["first", "second"]);
    assert.deepEqual(payloads(three!.take()), ["first", "second"]);
    hub.close();
    assert.deepEqual(one!.take(), ended("unsubscribed"));
  });

  test("an old handle cannot touch a new life of its topic", () => {
    const hub = createFanoutHub<string>(ROOMY);
    const old = join(hub, "mint-a");
    old.unsubscribe();
    const fresh = join(hub, "mint-a");
    assert.equal(old.unsubscribe(), false);
    assert.deepEqual(hub.publish("mint-a", "one"), {
      status: "published", seq: fresh.afterSeq + 1, queued: 1, evicted: 0,
    });
    assert.deepEqual(old.take(), ended("unsubscribed"));
    assert.deepEqual(payloads(fresh.take()), ["one"]);
  });

  test("close ends every subscription once, and later calls are refused without a change", () => {
    const hub = createFanoutHub<string>({ maxSubscribers: 5, maxQueueDepth: 1 });
    const evicted = join(hub, "mint-a");
    send(hub, "mint-a", "one");
    send(hub, "mint-a", "two");
    const open = [join(hub, "mint-a"), join(hub, "mint-a"), join(hub, "mint-b"), join(hub, "mint-c")];
    send(hub, "mint-a", "three");
    assert.equal(hub.counts().queued, 2);

    assert.equal(hub.close(), true);
    const after = { topics: 0, subscribers: 0, queued: 0, published: 3, evicted: 1 };
    assert.deepEqual(hub.counts(), after);
    for (let round = 0; round < 2; round += 1) {
      for (const subscription of open) {
        assert.deepEqual(subscription.take(), ended("closed"));
        assert.equal(subscription.unsubscribe(), false);
      }
      assert.deepEqual(evicted.take(), ended("overflow"));
      assert.deepEqual(hub.publish("mint-a", "four"), { status: "refused", reason: "closed" });
      assert.deepEqual(hub.subscribe("mint-a"), { status: "refused", reason: "closed" });
      assert.equal(hub.close(), false);
      assert.deepEqual(hub.counts(), after);
    }
  });

  test("closing an unused hub works, and two hubs share nothing", () => {
    const one = createFanoutHub<string>(ROOMY);
    const two = createFanoutHub<string>(ROOMY);
    const subscription = join(two, "mint-a");
    assert.deepEqual(one.publish("mint-a", "x"), { status: "no-subscribers" });
    assert.equal(one.close(), true);
    send(two, "mint-a", "y");
    assert.deepEqual(payloads(subscription.take()), ["y"]);
  });
});

describe("fan-out hub: topic names", () => {
  test("names that exist on Object.prototype, and numeric names, are ordinary topics", () => {
    const hub = createFanoutHub<string>(ROOMY);
    const names = ["__proto__", "constructor", "toString", "hasOwnProperty", "0", "4294967295", " ", "é", "e\u0301"];
    for (const name of names) assert.deepEqual(hub.publish(name, "early"), { status: "no-subscribers" });
    const subscriptions = names.map((name) => join(hub, name));
    assert.equal(hub.counts().topics, names.length);
    for (const name of names) send(hub, name, "to " + name);
    subscriptions.forEach((subscription, index) => {
      assert.deepEqual(payloads(subscription.take()), ["to " + names[index]]);
      assert.equal(subscription.unsubscribe(), true);
    });
    assert.equal(hub.counts().topics, 0);
    assert.equal(({} as Record<string, unknown>)["subscribers"], undefined);
  });

  test("an empty, overlong or non-string name is refused by both calls and never converted", () => {
    const hub = createFanoutHub<string>(ROOMY);
    let conversions = 0;
    const sly = { length: 6, toString() { conversions += 1; return "mint-a"; } };
    join(hub, "mint-a");
    const bad: unknown[] = ["", "m".repeat(MAX_TOPIC_LENGTH + 1), 7, null, undefined, ["mint-a"], sly, Symbol("mint-a")];
    for (const name of bad) {
      assert.deepEqual(hub.subscribe(name as string), { status: "refused", reason: "bad-topic" });
      assert.deepEqual(hub.publish(name as string, "x"), { status: "refused", reason: "bad-topic" });
    }
    assert.equal(conversions, 0);
    assert.deepEqual(hub.counts(), { topics: 1, subscribers: 1, queued: 0, published: 0, evicted: 0 });
    join(hub, "m".repeat(MAX_TOPIC_LENGTH));
  });
});

describe("fan-out hub: released references", () => {
  // queryObjects runs a full collection and counts what is still reachable. The hub and all subscriptions are
  // used again after each count, so only a reference that the hub dropped can lower it.
  test("take, unsubscribe, eviction and close release their events at once", () => {
    class Payload { constructor(readonly n: number) {} }
    const alive = (): number => queryObjects(Payload, { format: "count" });
    const hub = createFanoutHub<Payload>({ maxSubscribers: 10, maxQueueDepth: 8 });
    const fill = (topic: string, count: number): void => {
      for (let n = 0; n < count; n += 1) send(hub, topic, new Payload(n));
    };
    const discard = (subscription: FanoutSubscription<Payload>, max: number): number => seqs(subscription.take(max)).length;
    const [a1, a2, b, c, d] = [join(hub, "a"), join(hub, "a"), join(hub, "b"), join(hub, "c"), join(hub, "d")];
    assert.equal(alive(), 0);

    fill("a", 8);
    assert.equal(alive(), 8);
    assert.equal(discard(a1!, 5), 5);
    assert.equal(alive(), 8, "the other subscriber still holds all eight");
    assert.equal(discard(a2!, 6), 6);
    assert.equal(alive(), 3, "the slower of the two holds the last three");
    assert.equal(a1!.unsubscribe(), true);
    assert.equal(alive(), 2);
    assert.equal(discard(a2!, 8), 2);
    assert.equal(alive(), 0);

    fill("b", 7);
    assert.equal(b!.unsubscribe(), true);
    assert.equal(alive(), 0);

    fill("c", 8);
    assert.equal(alive(), 8);
    fill("c", 1);
    assert.equal(alive(), 0, "neither the backlog nor the event that evicted stays");

    fill("d", 4);
    fill("a", 3);
    assert.equal(alive(), 7);
    assert.equal(hub.close(), true);
    assert.equal(alive(), 0);

    assert.deepEqual([a1, a2, b, c, d].map((subscription) => subscription!.take()), [
      ended("unsubscribed"), ended("closed"), ended("unsubscribed"), ended("overflow"), ended("closed"),
    ]);
    assert.equal(hub.counts().published, 31);
  });

  test("short-lived subscribers on ever new topics leave nothing behind", () => {
    class Payload { constructor(readonly n: number) {} }
    const hub = createFanoutHub<Payload>({ maxSubscribers: 2, maxQueueDepth: 2 });
    for (let n = 0; n < 5_000; n += 1) {
      const subscription = join(hub, "mint-" + n);
      for (let event = 0; event <= n % 4; event += 1) hub.publish("mint-" + n, new Payload(event));
      assert.equal(subscription.unsubscribe(), n % 4 < 2);
    }
    assert.deepEqual(hub.counts(), { topics: 0, subscribers: 0, queued: 0, published: 11_250, evicted: 2_500 });
    assert.equal(queryObjects(Payload, { format: "count" }), 0);
    assert.equal(hub.close(), true);
  });
});

describe("fan-out hub: against a plain model", () => {
  interface Modelled {
    readonly topic: string;
    readonly subscription: FanoutSubscription<number>;
    readonly queue: number[];
    nextSeq: number;
    end: FanoutEnd | undefined;
  }

  /** Small deterministic generator (mulberry32), so that a failure names a seed that repeats it. */
  function generator(seed: number): (below: number) => number {
    let state = seed;
    return (below) => {
      state = (state + 0x6d2b79f5) | 0;
      let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
      mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
      return ((mixed ^ (mixed >>> 14)) >>> 0) % below;
    };
  }

  test("random runs of all calls match a model that scans one list of subscribers", () => {
    let evictions = 0, refusals = 0, unheard = 0;
    for (let seed = 1; seed <= 150; seed += 1) {
      const pick = generator(seed);
      const limits = { maxSubscribers: 1 + pick(6), maxQueueDepth: 1 + pick(4) };
      const hub = createFanoutHub<number>(limits);
      const everyone: Modelled[] = [];
      const live = (topic?: string): Modelled[] =>
        everyone.filter((one) => one.end === undefined && (topic === undefined || one.topic === topic));
      let published = 0, evicted = 0;
      for (let step = 0; step < 200; step += 1) {
        const at = "seed " + seed + ", step " + step;
        const topic = "t" + pick(3);
        const action = pick(10);
        const target = everyone.length > 0 ? everyone[pick(everyone.length)] : undefined;
        if (action < 2) {
          const full = live().length >= limits.maxSubscribers;
          const result = hub.subscribe(topic);
          assert.equal(result.status, full ? "refused" : "subscribed", at);
          if (result.status === "subscribed") {
            const { subscription } = result;
            everyone.push({ topic, subscription, queue: [], nextSeq: subscription.afterSeq + 1, end: undefined });
          } else refusals += 1;
        } else if (action < 7) {
          const listeners = live(topic);
          const full = listeners.filter((one) => one.queue.length === limits.maxQueueDepth);
          for (const one of full) { one.end = "overflow"; one.queue.length = 0; }
          for (const one of live(topic)) one.queue.push(step);
          const result = hub.publish(topic, step);
          if (listeners.length === 0) {
            assert.deepEqual(result, { status: "no-subscribers" }, at);
            unheard += 1;
          } else {
            assert.ok(result.status === "published", at);
            assert.deepEqual([result.queued, result.evicted], [listeners.length - full.length, full.length], at);
            published += 1;
            evicted += full.length;
          }
        } else if (target !== undefined && action < 9) {
          const max = 1 + pick(limits.maxQueueDepth);
          const read = target.subscription.take(max);
          if (target.end !== undefined) assert.deepEqual(read, ended(target.end), at);
          else if (target.queue.length === 0) assert.deepEqual(read, { status: "idle" }, at);
          else {
            const events = target.queue.splice(0, max)
              .map((payload, index) => ({ topic: target.topic, seq: target.nextSeq + index, payload }));
            target.nextSeq += events.length;
            assert.deepEqual(read, { status: "events", events }, at);
          }
        } else if (target !== undefined) {
          assert.equal(target.subscription.unsubscribe(), target.end === undefined, at);
          target.end ??= "unsubscribed";
          target.queue.length = 0;
        }
        const now = live();
        assert.deepEqual(hub.counts(), {
          topics: ["t0", "t1", "t2"].filter((name) => now.some((one) => one.topic === name)).length,
          subscribers: now.length,
          queued: now.reduce((sum, one) => sum + one.queue.length, 0),
          published,
          evicted,
        }, at);
      }
      evictions += evicted;
      hub.close();
      for (const one of everyone) assert.deepEqual(one.subscription.take(), ended(one.end ?? "closed"), "seed " + seed);
    }
    // The runs really reached the paths that matter.
    assert.ok(evictions > 1_000 && refusals > 1_000 && unheard > 1_000, [evictions, refusals, unheard].join());
  });
});

describe("fan-out hub: benchmark", () => {
  test("the benchmark checks deliveries and evictions, whatever the clock says", async () => {
    let tick = 0;
    const report = await runFanoutBench({ subscribers: 3, events: 10, maxQueueDepth: 4, now: () => tick++ });
    assert.equal(report.paced.deliveries, 30);
    assert.equal(report.paced.count, 10);
    assert.equal(report.paced.clockSkewCount, 0);
    // The clock is read once for the call of publish and once for the last delivery.
    assert.deepEqual([report.paced.lagP50Ms, report.paced.lagP95Ms, report.paced.lagMaxMs], [1, 1, 1]);
    assert.deepEqual([report.burst.events, report.burst.deliveries, report.burst.evicted], [10, 30, 1]);
    // Three batches of four, four and two events.
    assert.deepEqual([report.burst.publishMs, report.burst.totalMs], [3, 7]);

    const still = await runFanoutBench({ subscribers: 2, events: 4, maxQueueDepth: 4, now: () => 0 });
    assert.deepEqual([still.paced.deliveries, still.burst.deliveries, still.burst.evicted], [8, 8, 0]);
    assert.equal(still.burst.deliveriesPerSecond, null);
  });
});
