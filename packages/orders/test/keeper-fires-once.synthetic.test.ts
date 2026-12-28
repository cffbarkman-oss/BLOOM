import assert from "node:assert/strict";
import { test } from "node:test";
import { emptyState, summarizeOrderBatch, tick, type KeeperState, type Market, type Order } from "../src/index.js";

const mint = "synthetic-mint";
const quote = { quoteMint: "synthetic-quote", venue: "synthetic-venue", pool: "synthetic-pool" };
const market = (now: number, price = 100): Market => ({ mint, now, price, priceSlot: now, priceObservedAt: now, ...quote });

function order(id: string, changes: Partial<Order> = {}): Order {
  return {
    id, mint, quote, side: "sell", sizeLamports: 1n, createdAt: 10, status: "open",
    trigger: { kind: "immediate" },
    settings: { priorityLamports: 0n, slippageBps: 0, maxPriceAgeSeconds: 0 },
    ...changes,
  };
}

function repeat(open: Order, input: Market, carried: KeeperState, status: "fired" | "expired") {
  const before = structuredClone(carried);
  const result = tick([open], input, carried);
  assert.deepEqual([result.fired, result.expired, result.waiting], [[], [], []]);
  assert.deepEqual(result.refused, [{
    order: open, evaluation: { decision: "refuse", reason: `keeper already ${status} this order id for mint ${mint}` },
  }]);
  assert.deepEqual(result.state, before);
  assert.deepEqual(carried, before);
  return result.state;
}

test("a fire blocks both another fire and a later expiry", () => {
  const open = order("due", { expiresAt: 20 });
  const first = tick([open], market(20), emptyState());
  assert.deepEqual(first.fired.map(({ order }) => order.id), ["due"]);
  const again = repeat({ ...open }, market(20), first.state, "fired");
  repeat(open, market(21), again, "fired");
});

test("an expiry blocks repeats even if the clock rewinds", () => {
  const open = order("late", { expiresAt: 20 });
  const first = tick([open], market(21), emptyState());
  assert.deepEqual(first.expired.map(({ order }) => order.id), ["late"]);
  const again = repeat(open, market(22), first.state, "expired");
  repeat(open, market(20), again, "expired");
});

test("legacy marks survive a fire and refused repeats", () => {
  const stop = order("stop", { trailing: { distanceBps: 500 }, expiresAt: 22 });
  const legacy = { trailing: { stop: { mint, quote, highWater: 100, distanceBps: 500 } } };
  const hit = tick([stop], market(20, 95), legacy);
  assert.deepEqual(hit.fired.map(({ order }) => order.id), ["stop"]);
  assert.deepEqual(hit.state, { ...legacy, terminal: { stop: { mint, status: "fired" } } });
  const higher = repeat(stop, market(21, 200), hit.state, "fired");
  repeat({ ...stop, trailing: { distanceBps: 0 } }, market(22, 300), higher, "fired");
  repeat(stop, market(23, 1), higher, "fired");

  // Neither the old mark nor its nested binding can alias a later snapshot.
  higher.trailing.stop.highWater = 1;
  higher.trailing.stop.quote.pool = "changed";
  higher.terminal!.stop.status = "expired";
  assert.equal(legacy.trailing.stop.highWater, 100);
  assert.equal(legacy.trailing.stop.quote.pool, "synthetic-pool");
  assert.deepEqual(hit.state, { ...legacy, terminal: { stop: { mint, status: "fired" } } });
});

test("absent and closed stops retain their decisions across mints", () => {
  const stop = order("stop", { trailing: { distanceBps: 500 } });
  const started = tick([stop], market(20), emptyState());
  const hit = tick([stop], market(21, 95), started.state);
  const absent = tick([], market(22), hit.state);
  assert.deepEqual(absent.state, hit.state);
  const other = "synthetic-other";
  const foreign = tick([order("new", { mint: other })], { mint: other, now: 23 }, absent.state);
  const terminal = { stop: { mint, status: "fired" }, new: { mint: other, status: "fired" } };
  assert.deepEqual(foreign.state, { trailing: started.state.trailing, terminal });
  repeat({ ...stop, mint: other }, { ...market(24), mint: other }, foreign.state, "fired");
  for (const status of ["fired", "expired", "cancelled"] as const) {
    const closed = tick([{ ...stop, status }], market(25), foreign.state);
    assert.deepEqual(closed, { fired: [], expired: [], refused: [], waiting: [], state: { trailing: {}, terminal } });
    repeat(stop, market(26), closed.state, "fired");
  }
});

test("prototype names work as own marks and terminal ids", () => {
  for (const id of ["__proto__", "toString", "constructor"]) {
    const stop = order(id, { trailing: { distanceBps: 500 } });
    const inherited = { [id]: { mint, status: "expired" } };
    const initial = { trailing: Object.create({ [id]: null }), terminal: Object.create(inherited) };
    const started = tick([stop], market(20), initial);
    assert.deepEqual(started.waiting.map(({ order }) => order.id), [id]);
    assert.deepEqual(started.state, { trailing: { [id]: { mint, quote, highWater: 100, distanceBps: 500 } } });
    const hit = tick([stop], market(21, 95), started.state);
    assert.deepEqual(hit.fired.map(({ order }) => order.id), [id]);
    assert.deepEqual(hit.state.terminal, { [id]: { mint, status: "fired" } });
    const restored: KeeperState = JSON.parse(JSON.stringify(hit.state));
    repeat(stop, market(22, 90), restored, "fired");
    const expired = order(id, { expiresAt: 19 });
    const late = tick([expired], market(20), emptyState());
    assert.deepEqual(late.state.terminal, { [id]: { mint, status: "expired" } });
    repeat(expired, market(21), late.state, "expired");

    const hidden = Object.defineProperty({}, id, { value: { mint, status: "expired" } });
    const copied = tick([], market(22), { trailing: {}, terminal: hidden });
    assert.deepEqual(copied.state, late.state);
  }
});

test("summary refuses recorded stops before expiry and price checks", () => {
  const fired = order("__proto__", { trailing: { distanceBps: 500 }, expiresAt: 21 });
  const expired = order("late", { trailing: { distanceBps: 500 }, expiresAt: 20 });
  const batch = [fired, expired];
  const running = tick(batch, market(20), emptyState());
  const first = tick(batch, market(21, 95), running.state);
  assert.deepEqual(first.fired.map(({ order }) => order.id), [fired.id]);
  assert.deepEqual(first.expired.map(({ order }) => order.id), [expired.id]);
  const before = structuredClone(first.state);
  for (const input of [market(20, 90), market(22), { ...market(20), pool: "other" }]) {
    const summary = summarizeOrderBatch(batch, input, undefined, first.state);
    assert.deepEqual([summary.fireable, summary.expired, summary.waiting, summary.closed], [[], [], [], []]);
    assert.deepEqual(summary.refused, [
      { orderId: fired.id, position: 0, reason: `keeper already fired this order id for mint ${mint}` },
      { orderId: expired.id, position: 1, reason: `keeper already expired this order id for mint ${mint}` },
    ]);
  }
  assert.deepEqual(first.state, before);
});

test("waiting and refused orders remain eligible alongside repeats", () => {
  const due = order("due");
  const later = order("later", { trigger: { kind: "time", at: 21 } });
  const first = tick([later, due, order("damaged", { sizeLamports: 0n })], market(20), emptyState());
  assert.deepEqual(first.waiting.map(({ order }) => order.id), ["later"]);
  assert.deepEqual(first.refused.map(({ order }) => order.id), ["damaged"]);
  assert.deepEqual(first.state, { trailing: {}, terminal: { due: { mint, status: "fired" } } });
  const next = tick([later, due, order("damaged")], market(21), first.state);
  assert.deepEqual(next.fired.map(({ order }) => order.id), ["damaged", "later"]);
  assert.deepEqual(next.refused.map(({ order }) => order.id), ["due"]);
  assert.deepEqual(first.state.terminal, { due: { mint, status: "fired" } });
  assert.deepEqual(Object.keys(next.state.terminal!).sort(), ["damaged", "due", "later"]);
});

test("damaged decision records fail closed across ticks", () => {
  const open = order("due");
  for (const terminal of [
    null, [], "bad", new Map([["due", { mint, status: "fired" }]]),
    { due: null }, { due: { mint, status: "unknown" } }, { due: { status: "fired" } },
  ]) {
    const carried = { trailing: {}, terminal } as unknown as KeeperState;
    const result = tick([open], market(20), carried);
    assert.deepEqual(result, {
      fired: [], expired: [], waiting: [], state: carried,
      refused: [{ order: open, evaluation: { decision: "refuse", reason: "keeper decision record cannot be read" } }],
    });
    assert.deepEqual(tick([open], market(21), result.state), result);
    const stop = { ...open, trailing: { distanceBps: 500 } };
    const summary = summarizeOrderBatch([stop], market(21), undefined, carried);
    assert.deepEqual(summary.refused, [{ orderId: open.id, position: 0, reason: "keeper decision record cannot be read" }]);
  }
});
