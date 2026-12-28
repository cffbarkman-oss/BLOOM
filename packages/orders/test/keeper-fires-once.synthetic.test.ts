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

test("fires and expiries record the identity used for evaluation", () => {
  const due = order("due", { expiresAt: 20 });
  for (const [now, status] of [[20, "fired"], [21, "expired"]] as const) {
    let ids = 0;
    let mints = 0;
    // These reads used to supply the terminal write alone.
    const changing = {
      ...due,
      get id() { return ++ids === 10 ? "other" : due.id; },
      get mint() { return ++mints === 5 ? "other-mint" : mint; },
    };
    const first = tick([changing], market(now), emptyState());
    assert.deepEqual(first[status].map(({ order }) => [order.id, order.mint]), [["due", mint]]);
    assert.deepEqual(first.state.terminal, { due: { mint, status } });
    repeat(due, market(now), first.state, status);
  }
});

test("duplicate checks and reporting share the first identity", () => {
  let reads = 0;
  const changing = { ...order("due"), get id() { return ++reads === 1 ? "due" : "other"; } };
  const result = tick([changing, order("due")], market(20), emptyState());
  assert.deepEqual(result.fired, []);
  assert.deepEqual(result.refused.map(({ order }) => order.id), ["due", "due"]);
  assert.deepEqual(result.state, emptyState());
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

test("an empty tick preserves non-enumerable mark and decision fields", () => {
  const stop = order("stop", { trailing: { distanceBps: 500 } });
  const mark = { mint, quote: { ...quote }, highWater: 100, distanceBps: 500 };
  const decision = { mint, status: "expired" as const };
  Object.defineProperty(mark, "highWater", { enumerable: false });
  Object.defineProperty(mark.quote, "pool", { enumerable: false });
  Object.defineProperty(decision, "status", { enumerable: false });
  const carried = { trailing: { stop: mark }, terminal: { late: decision } };
  Object.defineProperty(carried.trailing, "stop", { enumerable: false });
  assert.deepEqual(summarizeOrderBatch([stop], market(21, 95), undefined, carried).fireable, ["stop"]);
  const { state } = tick([], market(20), carried);
  const next = tick([stop, order("late")], market(21, 95), state);
  assert.deepEqual(next.fired.map(({ order }) => order.id), ["stop"]);
  assert.match(next.refused[0].evaluation.reason, /already expired/);
  assert.notEqual(state.trailing.stop.quote, mark.quote);
  assert.notEqual(state.terminal!.late, decision);
});

test("a proxied quote survives a tick for another order", () => {
  const binding = new Proxy({ ...quote }, {});
  const mark = { mint, quote: binding, highWater: 100, distanceBps: 500 };
  const result = tick([order("due")], market(20), { trailing: { stop: mark } });
  assert.deepEqual(result.fired.map(({ order }) => order.id), ["due"]);
  binding.pool = "changed";
  assert.deepEqual(result.state.trailing.stop.quote, quote);
  const stop = order("stop", { trailing: { distanceBps: 500 } });
  assert.equal(tick([stop], market(21, 95), result.state).fired.length, 1);
});

test("malformed fields stay detached and still cause refusals", () => {
  const damaged = { value: 100 };
  const mark = { mint, quote, highWater: damaged, distanceBps: 500 };
  const carried = { trailing: { stop: mark }, terminal: { late: { mint, status: damaged } } } as unknown as KeeperState;
  const { state } = tick([], market(20), carried);
  damaged.value = 0;
  assert.deepEqual(state.trailing.stop.highWater, { value: 100 });
  assert.deepEqual(state.terminal!.late.status, { value: 100 });
  const stop = order("stop", { trailing: { distanceBps: 500 } });
  const result = tick([stop, order("late")], market(21, 95), state);
  assert.deepEqual(result.refused.map(({ evaluation }) => evaluation.reason), [
    "keeper decision record cannot be read", "carried trailing state has no valid high-water mark",
  ]);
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

test("summary cannot switch identities to bypass a recorded stop", () => {
  const stop = order("stop", { trailing: { distanceBps: 500 } });
  const started = tick([stop], market(20), emptyState());
  const hit = tick([stop], market(21, 95), started.state);
  for (const changeAt of [6, 2]) {
    let reads = 0;
    const changing = { ...stop, get id() { return ++reads === changeAt ? "other" : stop.id; } };
    const summary = summarizeOrderBatch([changing], market(22, 90), undefined, hit.state);
    assert.deepEqual(summary.fireable, []);
    assert.deepEqual(summary.refused.map(({ orderId }) => orderId), ["stop"]);
    assert.equal(summary.results[0].decision, "refuse");
  }
});

test("summary refuses identity changes between counting and evaluation", () => {
  for (const field of ["id", "mint"]) {
    let reads = 0;
    const due = order("due");
    const initial = field === "id" ? due.id : due.mint;
    Object.defineProperty(due, field, { get: () => ++reads === 2 ? "other" : initial });
    const summary = summarizeOrderBatch([due], market(20));
    assert.deepEqual(summary.fireable, []);
    assert.deepEqual(summary.refused, [
      { position: 0, orderId: "due", reason: "order identity changed while reading the batch" },
    ]);
  }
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
