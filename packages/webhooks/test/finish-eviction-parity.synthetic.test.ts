import assert from "node:assert/strict";
import { test } from "node:test";
import { WebhookInputError, WebhookService } from "../src/service.js";
import type { DeliveryLog } from "../src/types.js";

/* Which finished deliveries stay, and how many sends an owner gets per tick. Each scenario runs twice: on
 * WebhookService and on a model of the original rule. That rule copied, filtered and stable-sorted all rows for every
 * finish, and kept one array entry per attempt for the owner limit. Both must give the same results, sends and logs.
 * Offline: literal clocks and an in-process endpoint. */

const KEPT = 100, DAY = 86_400;

interface Limits { readonly maxDeliveries?: number; readonly maxAttempts?: number; readonly maxBatch?: number }
type LogLine = Pick<DeliveryLog, "eventId" | "at" | "attempt" | "outcome" | "status">;
/** The scripted outside world of one queue. */
interface World {
  /** Event IDs without permission. A row that was queued before its ID came in here is cancelled when it is due. */
  readonly denied: Set<string>;
  /** Event IDs answered with 503 instead of 204. */
  readonly failing: Set<string>;
  /** One send: returns the response status. */
  readonly send: (subscription: string, eventId: string) => number;
}
interface Engine {
  subscribe(name: string, owner: string): void;
  remove(name: string, owner: string): boolean;
  enqueue(eventId: string, owners: readonly string[], now: number): number;
  tick(now: number, maxPerOwner: number | undefined): Promise<number>;
  logs(name: string, owner: string): LogLine[] | null;
}

function current(limits: Limits, world: World): Engine {
  const ids = new Map<string, string>();
  const service = new WebhookService({ synthetic: true, random: () => 0, allows: (_owner, event) => !world.denied.has(event.id),
    transport: async ({ url, body }) => world.send(new URL(url).pathname.slice(1), JSON.parse(body).eventId), ...limits });
  return {
    subscribe(name, owner) {
      ids.set(name, service.create(owner, { url: "https://receiver.example/" + name, scopes: ["project.observed"] }).subscription.id);
    },
    remove: (name, owner) => service.delete(owner, ids.get(name)!),
    enqueue: (id, recipientIds, now) =>
      service.enqueue({ synthetic: true, id, kind: "project.observed", subjectId: "project-one", observedAt: 10, recipientIds }, now),
    tick: (now, maxPerOwner) => service.runDue(now, { maxPerOwner }),
    logs: (name, owner) => service.logs(owner, ids.get(name)!),
  };
}

interface Row { readonly key: string; readonly name: string; readonly owner: string; readonly eventId: string;
  readonly logs: LogLine[]; attempts: number; due: number | null }

function original({ maxDeliveries = 1000, maxAttempts = 5, maxBatch = 100 }: Limits, world: World): Engine {
  const subscriptions = new Map<string, string>(), rows = new Map<string, Row>();
  let sending: string | undefined;
  const refuse = (): never => { throw new WebhookInputError(); };
  const finishedAt = (row: Row): number => row.logs.at(-1)!.at;
  const log = (row: Row, at: number, outcome: LogLine["outcome"], status?: number): void => {
    row.logs.push({ eventId: row.eventId, at, attempt: row.attempts, outcome, status });
  };
  const finish = (row: Row, at: number, outcome: LogLine["outcome"], status?: number): void => {
    row.due = null;
    log(row, at, outcome, status);
    const older = [...rows.values()].filter(other => other !== row && other.name === row.name && other.due === null)
      .sort((a, b) => finishedAt(a) - finishedAt(b));
    for (const other of older.slice(0, Math.max(0, older.length - (KEPT - 1)))) rows.delete(other.key);
  };
  const expire = (now: number): void => {
    for (const row of [...rows.values()]) if (row.due === null && finishedAt(row) <= now - DAY) rows.delete(row.key);
  };
  return {
    subscribe(name, owner) { subscriptions.set(name, owner); },
    remove(name) {
      if (!subscriptions.has(name)) return false;
      if (sending === name) refuse();
      for (const row of [...rows.values()]) if (row.name === name) rows.delete(row.key);
      return subscriptions.delete(name);
    },
    enqueue(eventId, owners, now) {
      expire(now);
      const fresh = [...subscriptions].map(([name, owner]): Row =>
        ({ key: name + " " + eventId, name, owner, eventId, logs: [], attempts: 0, due: now }))
        .filter(row => owners.includes(row.owner) && !rows.has(row.key) && !world.denied.has(eventId));
      const queued = [...rows.values()].filter(row => row.due !== null);
      const share = Math.max(1, Math.floor(maxDeliveries / new Set(subscriptions.values()).size));
      const full = fresh.filter(row => [...queued, ...fresh].filter(other => other.owner === row.owner).length > share);
      const admitted = fresh.length - full.length;
      if ((fresh.length > 0 && admitted === 0) || admitted + queued.length > maxDeliveries) refuse();
      for (const row of fresh) {
        rows.set(row.key, row);
        if (full.includes(row)) finish(row, now, "dead-letter");
      }
      return admitted;
    },
    async tick(now, maxPerOwner = 10) {
      expire(now);
      const owners: string[] = [];
      let processed = 0;
      for (const row of [...rows.values()]) {
        if (processed >= maxBatch) break;
        if (!rows.has(row.key) || row.due === null || row.due > now) continue;
        if (owners.filter(owner => owner === row.owner).length >= maxPerOwner) continue;
        processed++;
        if (world.denied.has(row.eventId)) { finish(row, now, "cancelled"); continue; }
        row.attempts++;
        owners.push(row.owner);
        sending = row.name;
        const status = world.send(row.name, row.eventId);
        sending = undefined;
        if (status === 204) finish(row, now, "delivered", status);
        else if (row.attempts >= maxAttempts) finish(row, now, "dead-letter", status);
        else {
          row.due = now + Math.ceil(Math.min(300, 10 * 2 ** (row.attempts - 1)) / 2);
          log(row, now, "retry", status);
        }
      }
      return owners.length;
    },
    logs: name => !subscriptions.has(name) ? null :
      [...rows.values()].filter(row => row.name === name).flatMap(row => row.logs).sort((a, b) => a.at - b.at),
  };
}

/** One engine with its scripted world. Subscriptions are named "owner/0", "owner/1", ... in order of creation. */
function setup(limits: Limits, engineOf: typeof current) {
  /** Every step and send in order. After each tick and each deletion also the logs, one entry per subscription. */
  const trace: string[] = [];
  const owners = new Map<string, string>();
  const denied = new Set<string>(), failing = new Set<string>();
  /** Each entry runs once, inside the next send. */
  const duringSend: (() => void)[] = [];
  const engine = engineOf(limits, { denied, failing, send(name, eventId) {
    trace.push(`send ${name} ${eventId}`);
    duringSend.shift()?.();
    return failing.has(eventId) ? 503 : 204;
  } });
  const step = <T>(action: string, result: T): T => { trace.push(`${action} = ${String(result)}`); return result; };
  const stepWithLogs = <T>(action: string, result: T): T => {
    step(action, result);
    for (const [name, owner] of owners) {
      const lines = engine.logs(name, owner);
      trace.push(lines === null ? name + " is gone" : [name, ...lines.map(row =>
        `${row.eventId} ${row.outcome} ${row.status} at ${row.at}, attempt ${row.attempt}`)].join("\n"));
    }
    return result;
  };
  const orRefused = <T>(action: () => T): T | "refused" => {
    try { return action(); } catch (error) { assert.ok(error instanceof WebhookInputError, String(error)); return "refused"; }
  };
  return {
    trace, denied, failing, duringSend,
    subscribe(owner: string): string {
      const name = owner + "/" + [...owners.values()].filter(other => other === owner).length;
      engine.subscribe(name, owner);
      owners.set(name, owner);
      return step("subscribe " + name, name);
    },
    remove: (name: string) => stepWithLogs("remove " + name, orRefused(() => engine.remove(name, owners.get(name)!))),
    enqueue: (eventId: string, to: readonly string[], now: number) =>
      step(`enqueue ${eventId} for ${to.join()} at ${now}`, orRefused(() => engine.enqueue(eventId, to, now))),
    tick: async (now: number, maxPerOwner?: number) => stepWithLogs(`tick at ${now}`, await engine.tick(now, maxPerOwner)),
    sends: (): string[] => trace.filter(line => line.startsWith("send ")).map(line => line.slice(5)),
    /** The finished rows that are still there, as `logs()` orders them: by finish time, then by queue order. */
    finished: (name: string): LogLine[] => engine.logs(name, owners.get(name)!)!.filter(row => row.outcome !== "retry"),
  };
}
type Queue = ReturnType<typeof setup>;

/** Runs the scenario on both engines and compares every step. Returns the WebhookService queue. */
async function parity(limits: Limits, scenario: (queue: Queue) => Promise<void>): Promise<Queue> {
  const service = setup(limits, current), model = setup(limits, original);
  await scenario(service);
  await scenario(model);
  const first = service.trace.findIndex((entry, index) => entry !== model.trace[index]);
  if (first >= 0) {
    // Only the first different line: a diff of whole logs is slow and hard to read.
    const actual = service.trace[first]!.split("\n"), expected = (model.trace[first] ?? "").split("\n");
    const line = [...actual, ""].findIndex((_, index) => actual[index] !== expected[index]);
    assert.equal(actual[line], expected[line], `trace entry ${first} (${actual[0]}), line ${line}`);
  }
  assert.equal(service.trace.length, model.trace.length);
  return service;
}
const events = (from: number, to: number, prefix = "event-"): string[] =>
  Array.from({ length: to - from }, (_, index) => prefix + (from + index));
const ids = (rows: readonly LogLine[]): string[] => rows.map(row => row.eventId);

test("99 and 100 finished rows all stay, and each one above that evicts exactly the oldest", async () => {
  for (const total of [99, 100, 101, 102]) {
    const queue = await parity({}, async queue => {
      queue.subscribe("alice");
      for (const [index, id] of events(0, total).entries()) {
        assert.equal(queue.enqueue(id, ["alice"], 10 + index), 1);
        assert.equal(await queue.tick(10 + index), 1);
      }
    });
    const evicted = Math.max(0, total - 100);
    assert.deepEqual(ids(queue.finished("alice/0")), events(evicted, total));
    // The row itself is gone, not only its log: event-0 can be queued again exactly if it was evicted.
    assert.equal(queue.enqueue("event-0", ["alice"], 500), evicted > 0 ? 1 : 0, `${total} rows`);
  }
});

test("at equal finish times the row queued first goes first", async () => {
  const oneTick = await parity({ maxBatch: 1000 }, async queue => {
    queue.subscribe("alice");
    for (const id of events(0, 103)) queue.enqueue(id, ["alice"], 10);
    assert.equal(await queue.tick(10, 1000), 103);
  });
  assert.deepEqual(ids(oneTick.finished("alice/0")), events(3, 103));

  // Queue order decides, not the order of finishing. Alice's share of 101 is full, so she gets 100 dead-letters that
  // were queued after her own rows but finished before them, all in the same second.
  const reversed = await parity({ maxDeliveries: 202 }, async queue => {
    queue.subscribe("alice"); queue.subscribe("bob");
    for (const id of events(0, 101, "own-")) assert.equal(queue.enqueue(id, ["alice"], 10), 1);
    for (const id of events(0, 100, "shared-")) assert.equal(queue.enqueue(id, ["alice", "bob"], 10), 1);
    await queue.tick(10, 1);
    assert.deepEqual(ids(queue.finished("alice/0")), ["own-0", ...events(1, 100, "shared-")]);
    await queue.tick(10, 1);
  });
  // "own-0" finished after every dead-letter, but it was queued first.
  assert.deepEqual(ids(reversed.finished("alice/0")), ["own-1", ...events(1, 100, "shared-")]);
});

test("delivered, cancelled and dead-lettered rows share one limit and leave by finish time", async () => {
  const total = 160;
  const queue = await parity({ maxAttempts: 2 }, async queue => {
    queue.subscribe("alice");
    for (let index = 0; index < total + 5; index++) {
      const id = "event-" + index;
      if (index < total) assert.equal(queue.enqueue(id, ["alice"], 10 + index), 1);
      if (index % 3 === 1) queue.denied.add(id);
      if (index % 3 === 2) queue.failing.add(id);
      await queue.tick(10 + index);
    }
  });
  // A failing row gets its second and last attempt five seconds later, so it finishes after rows queued later.
  const expected = events(0, total).map((eventId, index) => ({ eventId, index, at: 10 + index + (index % 3 === 2 ? 5 : 0),
    outcome: ["delivered", "cancelled", "dead-letter"][index % 3] })).sort((a, b) => a.at - b.at || a.index - b.index).slice(-100);
  assert.deepEqual(queue.finished("alice/0").map(row => [row.eventId, row.at, row.outcome]), expected.map(row => [row.eventId, row.at, row.outcome]));
  assert.deepEqual(["delivered", "cancelled", "dead-letter"].map(outcome => expected.filter(row => row.outcome === outcome).length), [33, 33, 34]);
  assert.notDeepEqual(ids(queue.finished("alice/0")), events(60, total), "queue order alone gives another result");
});

test("one subscription never evicts the rows of another, not even of the same owner", async () => {
  const queue = await parity({}, async queue => {
    queue.subscribe("alice"); queue.subscribe("bob");
    for (const [index, id] of events(0, 150).entries()) {
      if (index === 90) queue.subscribe("alice");
      queue.enqueue(id, index % 2 === 0 ? ["alice", "bob"] : ["alice"], 10 + index);
      await queue.tick(10 + index);
    }
  });
  assert.deepEqual(ids(queue.finished("alice/0")), events(50, 150));
  assert.deepEqual(ids(queue.finished("alice/1")), events(90, 150));
  assert.deepEqual(ids(queue.finished("bob/0")), events(0, 150).filter((_, index) => index % 2 === 0));
});

test("rows that enqueue dead-letters during an awaited send count for the next eviction", async () => {
  const queue = await parity({ maxDeliveries: 6 }, async queue => {
    queue.subscribe("alice"); queue.subscribe("bob");
    for (const [index, id] of events(0, 99).entries()) {
      queue.enqueue(id, ["alice"], 10 + index);
      await queue.tick(10 + index);
    }
    // Alice's share is three rows. The third one fails and stays pending through the tick.
    queue.failing.add("stuck");
    for (const id of ["own-0", "own-1", "stuck"]) assert.equal(queue.enqueue(id, ["alice"], 200), 1);
    queue.duringSend.push(() => {
      for (const id of ["shared-0", "shared-1"]) assert.equal(queue.enqueue(id, ["alice", "bob"], 200), 1);
      assert.equal(queue.finished("alice/0").length, 100);
    }, () => {
      assert.equal(queue.enqueue("alice-only", ["alice"], 200), 1);
      assert.equal(queue.enqueue("shared-2", ["alice", "bob"], 200), 1);
    });
    assert.equal(await queue.tick(200), 3);
  });
  assert.deepEqual(queue.sends().slice(-3), ["alice/0 own-0", "alice/0 own-1", "alice/0 stuck"]);
  // 99 rows when the tick starts and five more during it: three dead-letters and two deliveries.
  assert.deepEqual(ids(queue.finished("alice/0")), [...events(4, 99), "own-0", "own-1", "shared-0", "shared-1", "shared-2"]);
  assert.deepEqual(queue.finished("alice/0").slice(-5).map(row => row.attempt), [1, 1, 0, 0, 0]);
});

test("a subscription deleted during a tick takes only its own rows with it", async () => {
  const queue = await parity({}, async queue => {
    queue.subscribe("alice"); queue.subscribe("bob");
    for (const [index, id] of events(0, 100).entries()) {
      queue.enqueue(id, ["alice", "bob"], 10 + index);
      await queue.tick(10 + index);
    }
    queue.enqueue("first", ["bob"], 200);
    queue.enqueue("second", ["alice", "bob"], 200);
    queue.duringSend.push(() => {
      assert.equal(queue.remove("bob/0"), "refused", "its send is in flight");
      assert.equal(queue.remove("alice/0"), true);
      queue.subscribe("alice");
      assert.equal(queue.enqueue("third", ["alice", "bob"], 200), 2);
    });
    assert.equal(await queue.tick(200), 2);
    assert.equal(await queue.tick(201), 2);
  });
  // Alice's old copy of "second" is never sent. Rows queued during the tick wait for the next one.
  assert.deepEqual(queue.sends().slice(200), ["bob/0 first", "bob/0 second", "bob/0 third", "alice/1 third"]);
  assert.ok(queue.trace.includes("alice/0 is gone"));
  assert.deepEqual(ids(queue.finished("bob/0")), [...events(3, 100), "first", "second", "third"]);
  assert.deepEqual(ids(queue.finished("alice/1")), ["third"]);
});

test("the owner limit spans all subscriptions of an owner and ignores cancelled rows", async () => {
  // Owner IDs named like members of Object.prototype, or like an array index, are ordinary owners.
  for (const owner of ["constructor", "toString", "hasOwnProperty", "7"]) {
    const queue = await parity({}, async queue => {
      queue.subscribe(owner); queue.subscribe(owner); queue.subscribe("alice");
      for (const id of events(0, 5)) assert.equal(queue.enqueue(id, [owner, "alice"], 10), 3);
      queue.denied.add("event-0");
      // A failed attempt counts like a delivered one.
      queue.failing.add("event-1");
      assert.equal(await queue.tick(10, 3), 6);
      assert.equal(await queue.tick(11, 3), 4, "each tick starts from zero");
      assert.equal(await queue.tick(12, 3), 2);
    });
    assert.deepEqual(queue.sends(), [
      `${owner}/0 event-1`, `${owner}/1 event-1`, "alice/0 event-1", `${owner}/0 event-2`, "alice/0 event-2", "alice/0 event-3",
      `${owner}/1 event-2`, `${owner}/0 event-3`, `${owner}/1 event-3`, "alice/0 event-4",
      `${owner}/0 event-4`, `${owner}/1 event-4`,
    ]);
    for (const name of [owner + "/0", owner + "/1", "alice/0"])
      assert.deepEqual(queue.finished(name).map(row => row.outcome), ["cancelled", "delivered", "delivered", "delivered"], name);
  }
});

test("random queues, sends, refusals and deletions keep both engines equal", async () => {
  const seen = { nested: 0, refused: 0, removed: 0, repeated: 0, full: 0 };
  for (const start of [1, 2]) {
    const queue = await parity({ maxDeliveries: 24, maxAttempts: 2, maxBatch: 12 }, async queue => {
      let state = start, now = 10, next = 0;
      const draw = (below: number): number => { state = state * 48_271 % 2_147_483_647; return state % below; };
      const names = ["alice", "alice", "bob", "constructor"].map(owner => queue.subscribe(owner));
      const publish = (): void => {
        const repeat = next > 0 && draw(12) === 0;
        const id = "event-" + (repeat ? draw(next) : next++);
        const result = queue.enqueue(id, [["alice"], ["bob"], ["alice", "bob"], ["alice", "bob", "constructor"]][draw(4)]!, now);
        if (result === "refused") seen.refused++;
        if (repeat && result !== 0) seen.repeated++;
        // Only after the enqueue, so that the row is there to be cancelled or to fail.
        const fate = draw(8);
        if (fate === 0) queue.denied.add(id);
        if (fate === 1) queue.failing.add(id);
      };
      for (let step = 0; step < 240; step++) {
        for (let count = draw(4); count > 0; count--) publish();
        if (draw(3) === 0) queue.duringSend.push(() => { seen.nested++; publish(); publish(); });
        if (draw(70) === 0) queue.duringSend.push(() => {
          const index = draw(names.length);
          if (queue.remove(names[index]!) !== true) return;
          seen.removed++;
          names[index] = queue.subscribe(names[index]!.split("/")[0]!);
        });
        await queue.tick(now, 1 + draw(6));
        now += draw(5);
      }
      seen.full += names.filter(name => queue.finished(name).length === 100).length;
    });
    assert.ok(queue.sends().length > 500);
  }
  for (const [what, count] of Object.entries(seen)) assert.ok(count > 0, "never happened: " + what);
});

test("finishing a row filters and sorts nothing that grows with the queue or with the tick", async () => {
  // Counts the array elements that filter() and sort() receive. No clock is needed.
  let elements = 0;
  const arrays = Array.prototype as unknown as Record<"filter" | "sort", (this: unknown[], ...args: unknown[]) => unknown>;
  const { filter, sort } = arrays;
  const work = async (engineOf: typeof current, waiting: number, sends: number): Promise<number> => {
    const engine = engineOf({ maxDeliveries: 1000 },
      { denied: new Set(), failing: new Set(), send: (_name, id) => id.startsWith("retry") ? 503 : 204 });
    engine.subscribe("alice/0", "alice"); engine.subscribe("bob/0", "bob");
    // Bob's rows have failed once and are not due again in the measured tick.
    for (const id of events(0, waiting, "retry-")) engine.enqueue(id, ["bob"], 10);
    while (await engine.tick(10, 1000) > 0) { /* until each has failed once */ }
    for (const id of events(0, sends)) engine.enqueue(id, ["alice"], 11);
    elements = 0;
    let sent: number;
    arrays.filter = function (...args) { elements += this.length; return filter.apply(this, args); };
    arrays.sort = function (...args) { elements += this.length; return sort.apply(this, args); };
    try { sent = await engine.tick(11, 1000); } finally { Object.assign(arrays, { filter, sort }); }
    assert.equal(sent, sends);
    return elements;
  };
  const base = await work(current, 100, 20);
  assert.equal(await work(current, 400, 20), base, "more waiting rows");
  assert.equal(await work(current, 100, 40), 2 * base, "twice the sends");
  // Control: the same counter sees the original rule grow in both directions.
  const before = await work(original, 100, 20);
  assert.ok(await work(original, 400, 20) > 3 * before);
  assert.ok(await work(original, 100, 40) > 2 * before);
});
