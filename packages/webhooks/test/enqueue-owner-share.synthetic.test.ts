import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { WebhookInputError, WebhookService, type WebhookServiceOptions } from "../src/service.js";
import type { WebhookRequest } from "../src/transport.js";
import type { DeliveryLog, WebhookEvent, WebhookScope } from "../src/types.js";

/* Each owner's share of the delivery queue: max(1, floor(maxDeliveries / owners with a subscription)).
 * Offline: literal clocks and an in-process transport. */

const DAY = 86_400;

/** A service with a scripted endpoint per owner: 204 unless `status` names another code. All sends are recorded. */
function setup(options: Partial<WebhookServiceOptions> = {}) {
  const requests: WebhookRequest[] = [];
  const status = new Map<string, number>(), accepted = new Map<string, number>();
  /** `duringSend` runs once, inside the next send. */
  const hooks: { duringSend?: () => void } = {};
  const service = new WebhookService({ synthetic: true, allows: () => true, random: () => 0, transport: async request => {
    requests.push(request);
    const run = hooks.duringSend;
    delete hooks.duringSend;
    run?.();
    return status.get(new URL(request.url).pathname.slice(1)) ?? 204;
  }, ...options });
  const subscribe = (owner: string, scopes: readonly WebhookScope[] = ["project.observed"]): string =>
    service.create(owner, { url: "https://receiver.example/" + owner, scopes }).subscription.id;
  /** Event IDs sent to one owner's endpoint, in order. */
  const sent = (owner: string): string[] => requests.filter(row => row.url.endsWith("/" + owner)).map(row => JSON.parse(row.body).eventId);
  /** Queue events "owner-0", "owner-1", ... for one owner until one is refused; returns how many were accepted. */
  const fill = (owner: string, now: number, kind: WebhookScope = "project.observed"): number => {
    const before = accepted.get(owner) ?? 0;
    for (let index = before; index < before + 10_000; index++) {
      try { assert.equal(service.enqueue(observed(`${owner}-${index}`, [owner], kind), now), 1); }
      catch (error) { assert.ok(error instanceof WebhookInputError, String(error)); accepted.set(owner, index); return index - before; }
    }
    return assert.fail("the queue never refused");
  };
  return { service, status, hooks, subscribe, sent, fill };
}
const observed = (id: string, recipientIds: readonly string[], kind: WebhookScope = "project.observed"): WebhookEvent =>
  ({ synthetic: true, id, kind, subjectId: "project-one", observedAt: 10, recipientIds });
const refuses = (action: () => unknown, label?: string): void => assert.throws(action, WebhookInputError, label);
const outcomes = (logs: readonly DeliveryLog[] | null): (readonly [string, number, string])[] =>
  logs!.map(row => [row.eventId, row.attempt, row.outcome]);

test("a full owner does not block another owner's copy of the same event", async () => {
  const { service, status, subscribe, sent, fill } = setup({ maxDeliveries: 4, baseDelaySeconds: 3600, maxDelaySeconds: 3600 });
  subscribe("alice"); subscribe("bob");
  status.set("alice", 503);
  // Without a share, alice could take all four places. Bob's events were then refused.
  assert.equal(fill("alice", 10), 2);
  assert.equal(await service.runDue(10), 2);
  refuses(() => service.enqueue(observed("alice-more", ["alice"]), 10), "failed rows are still pending retries");
  assert.equal(service.enqueue(observed("shared", ["alice", "bob"]), 11), 1);
  assert.equal(service.enqueue(observed("bob-only", ["bob"]), 11), 1);
  assert.equal(await service.runDue(11), 2);
  assert.deepEqual(sent("bob"), ["shared", "bob-only"]);
  assert.deepEqual(sent("alice"), ["alice-0", "alice-1"]);
});

test("the full owner sees one dead-letter row with attempt 0, which is never sent", async () => {
  const { service, subscribe, sent, fill } = setup({ maxDeliveries: 2 });
  const alice = subscribe("alice"), bob = subscribe("bob");
  assert.equal(fill("alice", 10), 1);
  assert.equal(service.enqueue(observed("shared", ["bob", "alice"]), 12), 1);
  // The whole record: no `status` key, because nothing was sent.
  assert.deepEqual(service.logs("alice", alice), [{
    synthetic: true, deliveryId: createHash("sha256").update(JSON.stringify([alice, "shared"])).digest("hex"),
    eventId: "shared", kind: "project.observed", at: 12, attempt: 0, outcome: "dead-letter",
  }]);
  assert.deepEqual(service.logs("bob", bob), []);
  assert.equal(await service.runDue(12), 2);
  assert.equal(await service.runDue(12 + 300), 0);
  assert.deepEqual([sent("alice"), sent("bob")], [["alice-0"], ["shared"]]);
  assert.deepEqual(outcomes(service.logs("alice", alice)), [["alice-0", 1, "delivered"], ["shared", 0, "dead-letter"]]);
});

test("one owner with two subscriptions and room for one gets neither", async () => {
  const { service, subscribe, sent } = setup({ maxDeliveries: 6 });
  const first = subscribe("alice"), second = subscribe("alice", ["project.observed", "alert.fired"]), bob = subscribe("bob");
  assert.equal(service.enqueue(observed("one", ["alice"]), 10), 2);
  // Alice uses two of three places, and the next event needs two more.
  assert.equal(service.enqueue(observed("two", ["alice", "bob"]), 10), 1);
  for (const id of [first, second]) assert.deepEqual(outcomes(service.logs("alice", id)), [["two", 0, "dead-letter"]]);
  // The refusal used no place: an event for only one of the subscriptions still takes the last one.
  assert.equal(service.enqueue(observed("three", ["alice"], "alert.fired"), 10), 1);
  refuses(() => service.enqueue(observed("four", ["alice"], "alert.fired"), 10));
  assert.equal(await service.runDue(10), 4);
  assert.deepEqual([sent("alice"), sent("bob")], [["one", "one", "three"], ["two"]]);
  assert.deepEqual(outcomes(service.logs("bob", bob)), [["two", 1, "delivered"]]);
});

test("if no owner has room the call throws and changes nothing", async () => {
  const { service, subscribe, sent, fill } = setup({ maxDeliveries: 5 });
  const alice = subscribe("alice"), bob = subscribe("bob");
  assert.deepEqual([fill("alice", 10), fill("bob", 10)], [2, 2]);
  // One of the five places is free, but it is in nobody's share.
  refuses(() => service.enqueue(observed("shared", ["alice", "bob"]), 10));
  assert.deepEqual([service.logs("alice", alice), service.logs("bob", bob)], [[], []]);
  assert.equal(await service.runDue(10), 4);
  // The refused event left no row behind. Both owners get it once they have room.
  assert.equal(service.enqueue(observed("shared", ["alice", "bob"]), 11), 2);
  assert.equal(await service.runDue(11), 2);
  for (const owner of ["alice", "bob"]) assert.deepEqual(sent(owner), [owner + "-0", owner + "-1", "shared"]);
});

test("the global cap still refuses admitted rows before any dead-letter", async () => {
  const { service, subscribe, fill } = setup({ maxDeliveries: 4 });
  const alice = subscribe("alice");
  assert.equal(fill("alice", 10), 4);
  // Bob's arrival halves the share to two. Alice's four rows stay queued and still fill the queue.
  const bob = subscribe("bob");
  refuses(() => service.enqueue(observed("shared", ["alice", "bob"]), 10));
  refuses(() => service.enqueue(observed("bob-only", ["bob"]), 10));
  assert.deepEqual([service.logs("alice", alice), service.logs("bob", bob)], [[], []]);
  // One sent row frees one place. Bob gets it, and alice (three rows against a share of two) does not.
  assert.equal(await service.runDue(10, { maxPerOwner: 1 }), 1);
  assert.equal(service.enqueue(observed("shared", ["alice", "bob"]), 10), 1);
  assert.deepEqual(outcomes(service.logs("alice", alice)), [["alice-0", 1, "delivered"], ["shared", 0, "dead-letter"]]);
  refuses(() => service.enqueue(observed("bob-only", ["bob"]), 10), "full again");
  assert.equal(await service.runDue(10), 4);
  assert.deepEqual([fill("alice", 11), fill("bob", 11)], [2, 2]);
});

test("150 dead-lettered events leave the newest 100 finished rows and all pending ones untouched", async () => {
  const { service, status, subscribe, sent, fill } = setup({ maxDeliveries: 4, baseDelaySeconds: 3600, maxDelaySeconds: 3600 });
  const alice = subscribe("alice"), bob = subscribe("bob");
  status.set("alice", 503);
  assert.equal(fill("alice", 10), 2);
  for (let index = 0; index < 150; index++) {
    assert.equal(service.enqueue(observed("shared-" + index, ["alice", "bob"]), 10 + index), 1);
    await service.runDue(10 + index);
  }
  const newest = Array.from({ length: 100 }, (_, index) => "shared-" + (50 + index));
  const finished = service.logs("alice", alice)!.filter(row => row.outcome !== "retry");
  assert.deepEqual(outcomes(finished), newest.map(id => [id, 0, "dead-letter"]));
  assert.deepEqual(outcomes(service.logs("bob", bob)), newest.map(id => [id, 1, "delivered"]));
  assert.equal(sent("bob").length, 150);
  // Eviction never took alice's two pending rows: they are delivered once the endpoint recovers.
  status.set("alice", 204);
  assert.equal(await service.runDue(10 + 3600), 2);
  assert.deepEqual(sent("alice").slice(2), ["alice-0", "alice-1"]);
});

test("a repeat enqueue returns 0 while the dead-letter row is retained", async () => {
  const { service, subscribe, sent, fill } = setup({ maxDeliveries: 2 });
  const alice = subscribe("alice");
  subscribe("bob");
  assert.equal(fill("alice", 10), 1);
  const shared = observed("shared", ["alice", "bob"]);
  assert.equal(service.enqueue(shared, 10), 1);
  assert.equal(service.enqueue(shared, 10), 0);
  assert.equal(await service.runDue(10), 2);
  assert.equal(service.enqueue(shared, 11), 0);
  assert.equal(service.enqueue(shared, 10 + DAY - 1), 0);
  assert.equal(service.logs("alice", alice)!.filter(row => row.eventId === "shared").length, 1);
  assert.deepEqual(sent("alice"), ["alice-0"]);
  // One day after it finished the row is gone, and the same occurrence is new again.
  assert.equal(service.enqueue(shared, 10 + DAY), 2);
  assert.equal(await service.runDue(10 + DAY), 2);
  assert.deepEqual(sent("alice"), ["alice-0", "shared"]);
});

test("a conflicting identity refuses the whole call before a full owner is dead-lettered", async () => {
  const { service, subscribe, sent, fill } = setup({ maxDeliveries: 6 });
  // Alice comes first: that new row is already built when bob's conflict appears.
  const alice = subscribe("alice"), bob = subscribe("bob"), carol = subscribe("carol");
  assert.equal(fill("alice", 10), 2);
  assert.equal(service.enqueue(observed("shared", ["bob"]), 10), 1);
  const conflicting = { ...observed("shared", ["alice", "bob", "carol"]), subjectId: "project-two" };
  refuses(() => service.enqueue(conflicting, 10));
  for (const [owner, id] of [["alice", alice], ["bob", bob], ["carol", carol]] as const) assert.deepEqual(service.logs(owner, id), [], owner);
  assert.equal(await service.runDue(10), 3);
  assert.deepEqual(sent("carol"), []);
  // A dead-letter row pins its occurrence in the same way.
  const other = setup({ maxDeliveries: 2 });
  other.subscribe("alice"); other.subscribe("bob");
  assert.equal(other.fill("alice", 10), 1);
  assert.equal(other.service.enqueue(observed("shared", ["alice", "bob"]), 10), 1);
  assert.equal(other.service.enqueue(observed("shared", ["alice"]), 10), 0);
  refuses(() => other.service.enqueue({ ...observed("shared", ["alice"]), subjectId: "project-two" }, 10));
});

test("the share is the cap over distinct owners, rounded down, at least one", () => {
  // Owner IDs named like members of Object.prototype still count.
  const names = ["constructor", "toString", "hasOwnProperty", "valueOf", "alice"];
  for (let cap = 1; cap <= 11; cap++) for (let owners = 1; owners <= names.length; owners++) {
    const { service, subscribe, fill } = setup({ maxDeliveries: cap });
    const present = names.slice(0, owners);
    for (const owner of present) {
      subscribe(owner);
      subscribe(owner, ["alert.fired"]); // A second subscription does not make a second owner.
    }
    let free = cap;
    for (const owner of present) {
      const expected = Math.min(free, Math.max(1, Math.floor(cap / owners)));
      assert.equal(fill(owner, 10), expected, `cap ${cap}, ${owners} owners, ${owner}`);
      free -= expected;
    }
  }
});

test("two owners' queues and subscriptions: each mix is decided per owner, all or nothing at all", () => {
  let whole = 0, partial = 0, refused = 0;
  for (const cap of [2, 5, 8]) {
    const share = Math.floor(cap / 2);
    for (let grid = 0; grid < 9 * (share + 1) ** 2; grid++) {
      const cells = Math.floor(grid / 9);
      const mix = [
        { owner: "alice", subscriptions: 1 + grid % 3, queued: cells % (share + 1) },
        { owner: "bob", subscriptions: 1 + Math.floor(grid / 3) % 3, queued: Math.floor(cells / (share + 1)) },
      ].map(row => ({ ...row, room: row.queued + row.subscriptions <= share }));
      const { service, subscribe, fill } = setup({ maxDeliveries: cap });
      const label = `cap ${cap}: ` + JSON.stringify(mix);
      const ids = mix.map(({ owner, subscriptions, queued }) => {
        // Only the first subscription takes alerts, so `queued` alerts are exactly that many rows.
        const own = Array.from({ length: subscriptions }, (_, index) =>
          subscribe(owner, index === 0 ? ["project.observed", "alert.fired"] : ["project.observed"]));
        for (let index = 0; index < queued; index++)
          assert.equal(service.enqueue(observed(`${owner}-queued-${index}`, [owner], "alert.fired"), 10), 1, label);
        return own;
      });
      const shared = observed("shared", ["alice", "bob"]);
      const admitted = mix.reduce((sum, row) => sum + (row.room ? row.subscriptions : 0), 0);
      if (admitted === 0) { refuses(() => service.enqueue(shared, 10), label); refused++; }
      else {
        assert.equal(service.enqueue(shared, 10), admitted, label);
        if (mix.every(row => row.room)) whole++; else partial++;
      }
      mix.forEach((row, side) => {
        const expected = admitted > 0 && !row.room ? [["shared", 0, "dead-letter"]] : [];
        for (const id of ids[side]!) assert.deepEqual(outcomes(service.logs(row.owner, id)), expected, label);
        // What is left of the share shows how many rows the owner holds now.
        const held = row.queued + (row.room ? row.subscriptions : 0);
        assert.equal(fill(row.owner, 10, "alert.fired"), share - held, label);
      });
    }
  }
  assert.deepEqual([whole > 0, partial > 0, refused > 0], [true, true, true]);
});

test("room returns when rows finish or another owner leaves", async () => {
  const { service, status, subscribe, fill } = setup({ maxDeliveries: 4, maxAttempts: 2, baseDelaySeconds: 2 });
  const alice = subscribe("alice"), bob = subscribe("bob");
  status.set("alice", 503);
  assert.equal(fill("alice", 10), 2);
  assert.equal(await service.runDue(10), 2);
  refuses(() => service.enqueue(observed("next-one", ["alice"]), 10));
  // The second failure is the last allowed attempt, so both rows finish and give their places back.
  assert.equal(await service.runDue(11), 2);
  assert.deepEqual(service.logs("alice", alice)!.map(row => row.outcome), ["retry", "retry", "dead-letter", "dead-letter"]);
  for (const id of ["next-one", "next-two"]) assert.equal(service.enqueue(observed(id, ["alice"]), 11), 1);
  refuses(() => service.enqueue(observed("next-three", ["alice"]), 11));
  // Without bob, alice is the only owner and may use the whole queue.
  assert.equal(service.delete("bob", bob), true);
  for (const id of ["next-three", "next-four"]) assert.equal(service.enqueue(observed(id, ["alice"]), 11), 1);
  refuses(() => service.enqueue(observed("next-five", ["alice"]), 11));
});

test("a row in flight still counts against its owner", async () => {
  const { service, hooks, subscribe, sent } = setup({ maxDeliveries: 2 });
  const alice = subscribe("alice"), bob = subscribe("bob");
  assert.equal(service.enqueue(observed("one", ["alice"]), 10), 1);
  let admitted: number | undefined;
  hooks.duringSend = () => { admitted = service.enqueue(observed("two", ["alice", "bob"]), 10); };
  assert.equal(await service.runDue(10), 1);
  assert.equal(admitted, 1);
  assert.deepEqual(outcomes(service.logs("alice", alice)), [["one", 1, "delivered"], ["two", 0, "dead-letter"]]);
  assert.equal(await service.runDue(10), 1);
  assert.deepEqual(outcomes(service.logs("bob", bob)), [["two", 1, "delivered"]]);
  assert.deepEqual([sent("alice"), sent("bob")], [["one"], ["two"]]);
});
