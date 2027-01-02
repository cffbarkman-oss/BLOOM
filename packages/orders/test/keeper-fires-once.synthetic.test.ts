import assert from "node:assert/strict";
import { test } from "node:test";
import { emptyState, OrderError, summarizeOrderBatch, tick, type KeeperState, type Market, type Order } from "../src/index.js";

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
    const inherited = Object.assign(Object.create(null), { [id]: { mint, status: "expired" } });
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
    // Make the change observable without invoking an identity getter twice.
    Object.defineProperty(due, "trigger", { get() {
      Object.defineProperty(due, field, { value: "other" });
      return { kind: "immediate" };
    } });
    const summary = summarizeOrderBatch([due], market(20));
    assert.equal(reads, 1);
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

test("tagged records keep hidden fires across empty ticks", () => {
  const stop = order("stop", { trailing: { distanceBps: 500 } });
  const running = tick([stop], market(20), emptyState());
  const hit = tick([stop], market(21, 95), running.state);
  const record = hit.state.terminal!;
  Object.defineProperty(record, "stop", { enumerable: false });
  Object.defineProperty(record, Symbol.toStringTag, { value: "History" });
  const carried = tick([], market(22), hit.state).state;
  assert.deepEqual(carried.terminal, { stop: { mint, status: "fired" } });
  repeat(stop, market(23, 90), carried, "fired");
  assert.match(summarizeOrderBatch([stop], market(23, 90), undefined, hit.state).refused[0].reason, /already fired/);
});

test("unreadable histories stay refused even under misleading tags", () => {
  const stop = order("stop", { trailing: { distanceBps: 500 } });
  const running = tick([stop], market(20), emptyState());
  const records = new Map([["stop", { mint, status: "fired" }]]);
  Object.defineProperty(records, Symbol.toStringTag, { value: "Object" });
  const broken = (): never => { throw new Error("unreadable"); };
  for (const terminal of [
    records, new Proxy(records, {}), new Proxy({}, { ownKeys: broken }),
    { get stop(): never { return broken(); } },
    { stop: { mint, get status(): never { return broken(); } } },
  ]) {
    const carried = { ...running.state, terminal } as KeeperState;
    const next = tick([], market(21), carried).state;
    for (const state of [carried, next]) {
      const result = tick([stop], market(22, 95), state);
      assert.equal(result.refused[0].evaluation.reason, "keeper decision record cannot be read");
      const summary = summarizeOrderBatch([stop], market(22, 95), undefined, state);
      assert.equal(summary.refused[0].reason, result.refused[0].evaluation.reason);
    }
  }
});

test("stop getters keep their receiver under both age limits", () => {
  const stop = {
    ...order("stop"), positionId: "position",
    settings: { ...order("stop").settings, maxPriceAgeSeconds: 30 },
    get trailing(): Order["trailing"] { return Object.hasOwn(this, "positionId") ? { distanceBps: 500 } : undefined; },
  };
  const running = tick([stop], market(20), emptyState());
  const hit = tick([stop], market(21, 95), running.state);
  for (const reported of [running.waiting[0].order, hit.fired[0].order]) {
    assert.notEqual(reported, stop);
    assert.deepEqual(reported, { ...stop });
    assert.deepEqual(Object.getOwnPropertyDescriptor(reported, "trailing")?.value, { distanceBps: 500 });
  }
  for (const settings of [undefined, { maxPriceAgeSeconds: 10 }]) {
    const first = summarizeOrderBatch([stop], market(20), settings, emptyState());
    assert.deepEqual(first.waiting, ["stop"]);
    const replay = summarizeOrderBatch([stop], market(22, 90), settings, hit.state);
    assert.deepEqual(replay.fireable, []);
    assert.match(replay.refused[0].reason, /already fired/);
  }
});

test("reported proxy orders retain readable fields", () => {
  // A proxy that shows both guards is decided. One that shows neither could be hiding them.
  for (const [guards, list] of [[{ trailing: { distanceBps: 500 }, expiresAt: 30 }, "waiting"], [{}, "refused"]] as const) {
    const due = order("due", { positionId: "position", ...guards });
    const proxy = new Proxy({} as Order, { get: (_, field) => Reflect.get(due, field) });
    const result = tick([proxy], market(20), emptyState());
    assert.deepEqual(result.fired, []);
    const reported = result[list][0].order;
    assert.notEqual(reported, proxy);
    assert.equal(reported.trigger, due.trigger);
    assert.equal(reported.positionId, due.positionId);
    assert.equal(reported.status, due.status);
    assert.equal(reported.sizeLamports, due.sizeLamports);
    due.id = "changed";
    assert.equal(reported.id, "due");
  }
});

test("changing trailing access cannot hide a recorded fire", () => {
  const stop = order("stop", { trailing: { distanceBps: 500 } });
  const running = tick([stop], market(20), emptyState());
  const hit = tick([stop], market(21, 95), running.state);
  assert.equal(hit.fired.length, 1);
  let reads = 0;
  const changing = { ...stop, get trailing() { return ++reads === 6 ? undefined : stop.trailing; } };
  const summary = summarizeOrderBatch([changing], market(22, 90), undefined, hit.state);
  assert.deepEqual(summary.fireable, []);
  assert.match(summary.refused[0].reason, /already fired/);
  assert.equal(reads, 1);
});

test("unneeded mark fields cannot cancel fires or expiries", () => {
  const stop = order("stop", { trailing: { distanceBps: 500 } });
  const late = { ...stop, id: "late", expiresAt: 19 };
  const mark = { mint, quote, highWater: 100, distanceBps: 500 };
  const carried = { trailing: {
    stop: { ...mark, get distanceBps(): never { throw new Error("old distance"); } },
    late: { ...mark, get highWater(): never { throw new Error("old peak"); } },
    absent: { ...mark, get quote(): never { throw new Error("old binding"); } },
  } };
  const result = tick([stop, order("due"), late], market(20, 95), carried);
  assert.deepEqual(result.fired.map(({ order }) => order.id), ["due", "stop"]);
  assert.deepEqual(result.expired.map(({ order }) => order.id), ["late"]);
  assert.deepEqual(result.state.trailing.stop, mark);
  assert.equal(result.state.trailing.late.mint, mint);
  assert.equal(result.state.trailing.absent.highWater, 100);
  assert.deepEqual(summarizeOrderBatch([stop], market(20, 95), undefined, carried).fireable, ["stop"]);
  const marks = { ...carried.trailing, get broken(): never { throw new Error("old mark"); } };
  const isolated = tick([stop, { ...stop, id: "broken" }], market(20, 95), { trailing: marks });
  assert.equal(isolated.fired[0].order, stop);
  assert.equal(isolated.refused[0].order.id, "broken");
  assert.equal(isolated.state.trailing.broken, null);
});

test("function values detach without reopening malformed records", () => {
  const damaged = () => 100;
  const mark = { mint, quote, highWater: damaged, distanceBps: 500 };
  const carried = {
    trailing: { stop: mark, other: damaged, broken: { ...mark, quote: damaged } },
    terminal: { late: { mint, status: damaged }, due: damaged },
  } as unknown as KeeperState;
  const { state } = tick([], market(20), carried);
  assert.notEqual(state.trailing.stop.highWater, damaged);
  assert.notEqual(state.trailing.other, damaged);
  assert.notEqual(state.trailing.broken.quote, damaged);
  assert.notEqual(state.terminal!.late.status, damaged);
  assert.notEqual(state.terminal!.due, damaged);
  const stop = order("stop", { trailing: { distanceBps: 500 } });
  const result = tick([stop, { ...stop, id: "other" }, order("due"), order("late")], market(21), state);
  assert.deepEqual(result.refused.map(({ order }) => order.id), ["due", "late", "other", "stop"]);
  assert.match(result.refused[3].evaluation.reason, /no valid high-water mark/);
});

test("closed entries without eligible marks need no mint", () => {
  for (const status of ["fired", "cancelled", "expired"] as const) {
    const closed = { ...order("closed", { status }), get mint(): never { throw new Error("unused mint"); } };
    const batch = [closed, order("due")];
    const result = tick(batch, market(20), emptyState());
    assert.deepEqual(result.fired.map(({ order }) => order.id), ["due"]);
    assert.deepEqual(result.refused, []);
    const summary = summarizeOrderBatch(batch, market(20));
    assert.deepEqual(summary.closed, ["closed"]);
    assert.deepEqual(summary.fireable, ["due"]);
    const carried = { trailing: { closed: { mint, quote, highWater: 100, distanceBps: 500 } } };
    const twins = [closed, order("closed")];
    const duplicate = tick(twins, market(20), carried);
    assert.deepEqual(duplicate.state, carried);
    assert.match(duplicate.refused[0].evaluation.reason, /more than once/);
    assert.deepEqual(summarizeOrderBatch(twins, market(20)).closed, ["closed"]);
    assert.deepEqual(tick([order("closed", { status })], market(20), carried).state, emptyState());
  }
});

test("batch positions survive a shortened iterator", () => {
  const batch = [order("due"), order("due")];
  Object.defineProperty(batch, Symbol.iterator, { value: function* () { yield batch[0]; } });
  const summary = summarizeOrderBatch(batch, market(20));
  assert.equal(summary.total, 2);
  assert.deepEqual(summary.fireable, []);
  assert.deepEqual(summary.refused.map(({ position }) => position), [0, 1]);
  for (const refusal of summary.refused) assert.match(refusal.reason, /more than once/);
});

function recordedStops() {
  const trailing = { distanceBps: 500 };
  const batch = [order("hit", { trailing }), order("late", { trailing, expiresAt: 20 })];
  const mark = { mint, quote, highWater: 100, distanceBps: 500 };
  const state: KeeperState = {
    trailing: { hit: mark, late: { ...mark } },
    terminal: { hit: { mint, status: "fired" }, late: { mint, status: "expired" } },
  };
  return { batch, state };
}

const recordedReasons = [
  `keeper already fired this order id for mint ${mint}`,
  `keeper already expired this order id for mint ${mint}`,
];
const unknownHistory = "keeper decision record cannot be read";

function checkReplay(batch: Order[], state: KeeperState, reasons: string[]) {
  const input = market(21, 95);
  const result = tick(batch, input, state);
  assert.deepEqual([result.fired, result.expired, result.waiting], [[], [], []]);
  assert.deepEqual(result.refused.map(({ order, evaluation }) => [order.id, evaluation.decision, evaluation.reason]),
    batch.map(({ id }, index) => [id, "refuse", reasons[index]]));
  const summary = summarizeOrderBatch(batch, input, undefined, state);
  assert.deepEqual(summary.results, batch.map(({ id }, position) => ({
    position, orderId: id, decision: "refuse", reason: reasons[position],
  })));
}

test("prototype accessors preserve both outcomes across empty ticks", () => {
  const { batch, state } = recordedStops();
  class Stored implements KeeperState {
    readonly trailing = state.trailing;
    get terminal() { return state.terminal; }
  }
  const stored = new Stored();
  checkReplay(batch, stored, recordedReasons);
  const after = tick([], market(20), stored).state;
  assert.deepEqual(after, state);
  checkReplay(batch, after, recordedReasons);
});

test("filtered terminal enumeration cannot reopen orders after serialization", () => {
  const { batch, state } = recordedStops();
  const terminal = new Proxy(state.terminal!, { ownKeys: () => [] });
  assert.deepEqual(Object.keys(terminal), []);
  for (const { id } of batch) assert.ok(Object.hasOwn(terminal, id));
  const filtered = { ...state, terminal };
  const after = tick([], market(20), filtered).state;
  const restored = JSON.parse(JSON.stringify(tick([], market(21), after).state));
  for (const carried of [filtered, after, restored]) {
    checkReplay(batch, carried, [unknownHistory, unknownHistory]);
  }
});

test("missing tick state cannot repeat decisions", () => {
  const batch = [order("due"), order("late", { expiresAt: 20 })];
  const input = market(21);
  const first = tick(batch, input, emptyState());
  assert.deepEqual([first.fired.length, first.expired.length], [1, 1]);
  for (const missing of [null, undefined, 0]) {
    const result = tick(batch, input, missing as never);
    assert.deepEqual([result.fired, result.expired, result.waiting], [[], [], []]);
    assert.deepEqual(result.refused.map(r => r.evaluation.reason), [unknownHistory, unknownHistory]);
    checkReplay(batch, JSON.parse(JSON.stringify(result.state)), [unknownHistory, unknownHistory]);
  }
});

test("masked state history stays refused through empty ticks", () => {
  const { batch, state } = recordedStops();
  const masked = new Proxy(state, {
    get: (target, key) => key === "terminal" ? {} : Reflect.get(target, key),
  });
  assert.equal(Object.getOwnPropertyDescriptor(masked, "terminal")?.value, state.terminal);
  const after = tick([], market(20), masked).state;
  for (const carried of [masked, after, JSON.parse(JSON.stringify(after))]) {
    checkReplay(batch, carried, [unknownHistory, unknownHistory]);
  }
});

test("inherited proxies cannot mask terminal history", () => {
  const { batch, state } = recordedStops();
  let reads = 0;
  const masked = new Proxy(state, {
    get(target, key) {
      if (key !== "terminal") return Reflect.get(target, key);
      reads++;
      return {};
    },
  });
  const wrapped = Object.create(masked);
  const after = tick([], market(20), wrapped).state;
  for (const carried of [wrapped, after, JSON.parse(JSON.stringify(after))]) {
    checkReplay(batch, carried, [unknownHistory, unknownHistory]);
  }
  assert.equal(reads, 0);
});

test("a terminal getter cannot replace its own history during capture", () => {
  const { batch, state } = recordedStops();
  let reads = 0;
  function wrapped() {
    return {
      trailing: state.trailing,
      get terminal() {
        reads++;
        Object.defineProperty(this, "terminal", { value: state.terminal });
        return {};
      },
    };
  }
  const input = market(21, 95);
  const reasons = [unknownHistory, unknownHistory];
  assert.deepEqual(tick(batch, input, wrapped()).refused.map(r => r.evaluation.reason), reasons);
  assert.deepEqual(summarizeOrderBatch(batch, input, undefined, wrapped()).refused.map(r => r.reason), reasons);
  const after = tick([], input, wrapped()).state;
  checkReplay(batch, JSON.parse(JSON.stringify(after)), reasons);
  assert.equal(reads, 3);
});

test("unsupported history containers stay refused after serialization", () => {
  const { batch, state } = recordedStops();
  const records = new Map(Object.entries(state.terminal!));
  class Stored {
    #history = records;
    get(id: string) { return this.#history.get(id); }
  }
  for (const terminal of [
    records.entries(), new Stored(), new URLSearchParams("hit=fired&late=expired"),
    new Headers({ hit: "fired", late: "expired" }), new WeakRef(records),
    Object.setPrototypeOf(new Map(records), null), Object.setPrototypeOf(records.entries(), null),
    Object.setPrototypeOf(new Set(records.keys()), null), Object.setPrototypeOf(new Set(records.keys()).values(), null),
  ]) {
    const prior = { ...state, terminal } as unknown as KeeperState;
    const after = tick([], market(20), prior).state;
    for (const carried of [prior, after, JSON.parse(JSON.stringify(after))]) {
      checkReplay(batch, carried, [unknownHistory, unknownHistory]);
    }
  }
});

test("duplicate references share one captured id per batch", () => {
  const state = tick([order("hit")], market(20), emptyState()).state;
  for (const carried of [emptyState(), state]) {
    let reads = 0;
    const changing = { ...order("hit"), get id() { return ++reads === 1 ? "hit" : "other"; } };
    const batch = [changing, changing];
    const result = tick(batch, market(21), carried);
    assert.equal(reads, 1);
    assert.deepEqual(result.fired, []);
    assert.deepEqual(result.refused.map(r => r.order.id), ["hit", "hit"]);
    assert.deepEqual(result.state, carried);
    reads = 0;
    const summary = summarizeOrderBatch(batch, market(21), undefined, carried);
    assert.equal(reads, 1);
    assert.deepEqual(summary.refused.map(r => r.orderId), ["hit", "hit"]);
    const reason = carried.terminal ? /already fired/ : /more than once/;
    for (const r of result.refused) assert.match(r.evaluation.reason, reason);
    for (const r of summary.refused) assert.match(r.reason, reason);
  }
});

test("legacy tick state starts a new mark immediately", () => {
  const stop = order("stop", { trailing: { distanceBps: 500 } });
  const started = tick([stop], market(20), {} as KeeperState);
  assert.equal(started.state.trailing.stop.highWater, 100);
  assert.equal(tick([stop], market(21, 95), started.state).fired.length, 1);
});

test("unreadable marks cannot restart a stop after JSON restoration", () => {
  const stop = order("stop", { trailing: { distanceBps: 500 } });
  const started = tick([stop], market(20), emptyState());
  const broken = (): never => { throw new Error("unreadable marks"); };
  for (const state of [
    { get trailing(): never { return broken(); } },
    { trailing: new Proxy(started.state.trailing, { ownKeys: broken }) },
  ]) {
    for (const orders of [[], [stop]]) {
      const first = tick(orders, market(21, 95), state);
      assert.equal(first.refused.length, orders.length);
      const restored = JSON.parse(JSON.stringify(first.state));
      const next = tick([stop], market(22, 95), restored);
      assert.equal(next.state.trailing, null);
      assert.equal(next.refused[0].evaluation.reason, "carried trailing state cannot be read");
      assert.equal(summarizeOrderBatch([stop], market(22, 95), undefined, restored).refused.length, 1);
    }
  }
  assert.equal(tick([stop], market(22, 95), started.state).fired.length, 1);
});

test("an absent first expiry read cannot authorize a fire", () => {
  for (const inherited of [false, true]) {
    let reads = 0;
    const entry = order("late");
    const holder = inherited ? Object.create(Object.prototype) : entry;
    Object.defineProperty(holder, "expiresAt", { get: () => ++reads === 1 ? undefined : 11 });
    if (inherited) Object.setPrototypeOf(entry, holder);
    const result = tick([entry], market(21), emptyState());
    assert.equal(reads, 1);
    assert.deepEqual(result.fired, []);
    assert.equal(result.refused.length, 1);
    assert.notEqual(result.refused[0].order, entry);
    assert.equal(result.refused[0].order.expiresAt, undefined);
    assert.equal(reads, 1);
    reads = 0;
    const summary = summarizeOrderBatch([entry], market(21), undefined, emptyState());
    assert.equal(reads, 1);
    assert.deepEqual(summary.results.map(r => r.decision), ["refuse"]);
  }
});

test("proxy descriptors cannot conceal a stop or expiry", () => {
  for (const field of ["trailing", "expiresAt"] as const) {
    let reads = 0;
    const target = Object.defineProperty(order("guarded"), field, {
      configurable: true,
      get() { return ++reads === 1 ? undefined : field === "trailing" ? { distanceBps: 500 } : 11; },
    });
    const guarded = new Proxy(target, {
      getOwnPropertyDescriptor: (source, key) => key === field
        ? { configurable: true, value: undefined } : Reflect.getOwnPropertyDescriptor(source, key),
    });
    const result = tick([guarded], market(21), emptyState());
    assert.deepEqual(result.refused.map(r => r.order.id), ["guarded"]);
    assert.deepEqual(result.state, emptyState());
    assert.equal(reads, 1);
    reads = 0;
    const summary = summarizeOrderBatch([guarded], market(21), undefined, emptyState());
    assert.deepEqual(summary.results.map(r => r.decision), ["refuse"]);
    assert.equal(reads, 1);
  }
});

test("reports detach inherited accessors even when initially undefined", () => {
  let reads = 0;
  class Stored {
    get positionId() { return ++reads === 1 ? undefined : "changed"; }
  }
  const due = Object.assign(new Stored(), order("due"));
  const reported = tick([due], market(21), emptyState()).fired[0].order;
  assert.notEqual(reported, due);
  assert.equal(reported.positionId, undefined);
  assert.equal(reads, 1);
});

test("extended orders retain their metadata and original identity", () => {
  class Stored {
    owner = "synthetic-owner";
  }
  const stop = Object.assign(new Stored(), order("stop"), {
    settings: { ...order("stop").settings, label: "settings" },
    trigger: { kind: "immediate" as const, label: "trigger" },
    quote: { ...quote, label: "quote" },
    trailing: { distanceBps: 500, label: "stop" },
  });
  const started = tick([stop], market(20), emptyState());
  assert.equal(started.waiting[0].order, stop);
  const hit = tick([stop], market(21, 95), started.state);
  assert.equal(hit.fired[0].order, stop);
  hit.fired[0].order.status = "fired";
  assert.equal(stop.status, "fired");
});

test("price failures spare immediate orders and expired stops", () => {
  const batch = [order("due"), order("late", { expiresAt: 20, trailing: { distanceBps: 500 } }),
    order("limit", { trigger: { kind: "price", op: "above", price: 90 } })];
  for (const field of ["price", "priceSlot", "priceObservedAt", "quoteMint", "pool", "venue"]) {
    let reads = 0;
    const input = Object.defineProperty(market(21), field, { get() { reads++; throw new Error(field); } });
    const result = tick(batch, input, emptyState());
    assert.deepEqual(result.fired.map(r => r.order.id), ["due"]);
    assert.deepEqual(result.expired.map(r => r.order.id), ["late"]);
    assert.deepEqual(result.refused.map(r => r.order.id), ["limit"]);
    assert.deepEqual(summarizeOrderBatch(batch, input, undefined, emptyState()).results.map(r => r.decision),
      ["fire", "expire", "refuse"]);
    assert.equal(reads, 2);
  }
});

test("event field failures affect only dependent triggers", () => {
  const migration = order("migration", { trigger: { kind: "event", event: "migration" } });
  const batch = [order("due"), migration, { ...migration, id: "late", expiresAt: 20 }];
  const broken = (): never => { throw new Error("unreadable event"); };
  for (const input of [
    { ...market(21), lastEvent: { at: 20, get kind(): never { return broken(); } } },
    { ...market(21), lastEvent: { at: 20, kind: "migration" as const }, get migrationSupport(): never { return broken(); } },
  ]) {
    const result = tick(batch, input, emptyState());
    assert.deepEqual(result.fired.map(r => r.order.id), ["due"]);
    assert.deepEqual(result.expired.map(r => r.order.id), ["late"]);
    assert.deepEqual(result.refused.map(r => r.order.id), ["migration"]);
    assert.deepEqual(summarizeOrderBatch(batch, input).results.map(r => r.decision), ["fire", "refuse", "expire"]);
  }
});

test("undefined and sparse entries sort after malformed orders", () => {
  const malformed = { id: "z" } as Order;
  const sparse = new Array<Order>(2);
  sparse[1] = malformed;
  for (const batch of [sparse, [undefined as never, malformed]]) {
    const result = tick(batch, market(21), emptyState());
    assert.deepEqual(result.refused.map(r => r.order), [malformed, undefined]);
  }
});

test("callable entries cannot claim ids or interrupt valid orders", () => {
  const broken = (): never => { throw new Error("unexpected callable field"); };
  const unreadable = Object.defineProperties(() => {}, {
    id: { get: broken }, status: { get: broken }, createdAt: { get: broken },
  });
  const duplicate = Object.assign(() => {}, { id: "due", status: "expired" });
  const due = order("due");
  const batch = [unreadable as never, duplicate as never, due];
  const result = tick(batch, market(21), emptyState());
  assert.deepEqual(result.fired.map(r => r.order), [due]);
  assert.deepEqual(result.refused.map(r => r.order), [unreadable, duplicate]);
  assert.deepEqual(result.refused.map(r => r.evaluation.reason), ["not an order", "not an order"]);
  const summary = summarizeOrderBatch(batch, market(21));
  assert.deepEqual(summary.fireable, ["due"]);
  assert.deepEqual(summary.refused, [0, 1].map(position => ({ position, orderId: "", reason: "not an order" })));
});

test("invalid settings precede unreadable fields on unrecorded orders", () => {
  const { batch, state } = recordedStops();
  const broken = { ...order("new"), get expiresAt(): never { throw new Error("expiry"); } };
  const orders = [...batch, broken, order("closed", { status: "cancelled" })];
  const summary = summarizeOrderBatch(orders, market(21), { maxPriceAgeSeconds: -1 }, state);
  assert.deepEqual(summary.closed, ["closed"]);
  assert.deepEqual(summary.refused.map(r => r.reason),
    [...recordedReasons, "batch maximum price age must be whole seconds, 0 or more"]);
});

test("an absent first trailing read cannot authorize an immediate sale", () => {
  const { batch, state } = recordedStops();
  function changing() {
    let reads = 0;
    return { ...batch[0], get trailing() { return ++reads === 1 ? undefined : batch[0].trailing; } };
  }
  const first = tick([changing()], market(20), emptyState());
  assert.deepEqual(first.fired, []);
  assert.deepEqual(first.refused.map(({ order }) => order.id), ["hit"]);
  assert.deepEqual(first.state, emptyState());
  const summary = summarizeOrderBatch([changing()], market(20), undefined, emptyState());
  assert.deepEqual(summary.results.map(({ decision }) => decision), ["refuse"]);
  const replay = summarizeOrderBatch([changing()], market(21, 95), undefined, state);
  assert.deepEqual(replay.refused, [{ position: 0, orderId: "hit", reason: recordedReasons[0] }]);
});

test("a fresh stop cannot consume the next stop's history", () => {
  const { batch, state } = recordedStops();
  const orders = [order("fresh", { trailing: { distanceBps: 500 } }), batch[0]];
  let reads = 0;
  const carried = { trailing: state.trailing, get terminal() { return ++reads === 1 ? state.terminal : {}; } };
  const summary = summarizeOrderBatch(orders, market(21, 95), undefined, carried);
  assert.deepEqual(summary.waiting, ["fresh"]);
  assert.deepEqual(summary.fireable, []);
  assert.deepEqual(summary.refused, [{ position: 1, orderId: "hit", reason: recordedReasons[0] }]);
  assert.equal(reads, 1);
  reads = 0;
  const result = tick(orders, market(21, 95), carried);
  assert.deepEqual(result.waiting.map(({ order }) => order.id), ["fresh"]);
  assert.deepEqual(result.refused.map(({ evaluation }) => evaluation.reason), [recordedReasons[0]]);
  assert.equal(reads, 1);
});

test("an unreadable mint cannot abort early refusals or unrelated orders", () => {
  const { batch, state } = recordedStops();
  const broken = { ...batch[0], get mint(): never { throw new Error("unreadable mint"); } };
  const orders = [broken, order("new")];
  const replay = tick(orders, market(21), state);
  assert.deepEqual(replay.refused.map(({ order, evaluation }) => [order.id, evaluation.reason]), [["hit", recordedReasons[0]]]);
  assert.deepEqual(replay.fired.map(({ order }) => order.id), ["new"]);
  const unnamed = tick(orders, { ...market(21), mint: "" }, emptyState());
  assert.deepEqual(unnamed.refused.map(({ order, evaluation }) => [order.id, evaluation.reason]), [
    ["hit", "market input names no mint"], ["new", "market input names no mint"],
  ]);
  assert.deepEqual(unnamed.state, emptyState());
});

test("closed statuses survive an unreadable id", () => {
  for (const status of ["fired", "expired", "cancelled"] as const) {
    const closed = { ...order("closed", { status }), get id(): never { throw new Error("unreadable id"); } };
    const summary = summarizeOrderBatch([closed], market(21));
    assert.deepEqual(summary.closed, [""]);
    assert.deepEqual(summary.results, [{ orderId: "", position: 0, decision: "cancelled", reason: "order is " + status }]);
    assert.deepEqual(tick([closed], market(21), emptyState()), {
      fired: [], expired: [], refused: [], waiting: [], state: emptyState(),
    });
  }
});

test("recorded outcomes precede broken clocks and batch settings", () => {
  const { batch, state } = recordedStops();
  const orders = [...batch, order("fresh", { trailing: { distanceBps: 500 } })];
  const broken = { ...market(21), get now(): never { throw new Error("unreadable clock"); } };
  for (const [input, settings, reason] of [
    [broken, undefined, "the order or the market input threw when read"],
    [market(21), { maxPriceAgeSeconds: -1 }, "batch maximum price age must be whole seconds, 0 or more"],
  ] as const) {
    const summary = summarizeOrderBatch(orders, input, settings, state);
    assert.deepEqual(summary.refused, [...recordedReasons, reason].map((reason, position) => ({
      orderId: orders[position].id, position, reason,
    })));
  }
});

test("nested order, price and peak getters are sampled once", () => {
  for (const summary of [false, true]) {
    const reads: Record<string, number> = {};
    function once<T>(key: string, value: T): T {
      reads[key] = (reads[key] ?? 0) + 1;
      if (reads[key] > 1) throw new Error(key);
      return value;
    }
    const stop = {
      ...order("hit"),
      get id() { return once("id", "hit"); },
      get mint() { return once("mint", mint); },
      get status() { return once("status", "open" as const); },
      get createdAt() { return once("created", 10); },
      get trailing() { return once("stop", { get distanceBps() { return once("distance", 500); } }); },
      get trigger() { return { get kind() { return once("trigger", "immediate" as const); } }; },
      quote: { ...quote, get pool() { return once("pool", quote.pool); } },
    };
    const input = { ...market(21), get price() { return once("price", 95); } };
    const hit = { mint, quote, distanceBps: 500, get highWater() { return once("peak", 100); } };
    const state = { trailing: { hit } };
    if (summary) {
      assert.deepEqual(summarizeOrderBatch([stop], input, undefined, state).fireable, ["hit"]);
    } else {
      const result = tick([stop], input, state);
      assert.deepEqual(result.fired[0].order, order("hit", { trailing: { distanceBps: 500 } }));
      assert.deepEqual(result.state.terminal, { hit: { mint, status: "fired" } });
      assert.equal(result.state.trailing.hit.highWater, 100);
    }
    assert.deepEqual(reads, { id: 1, mint: 1, status: 1, created: 1, stop: 1, trigger: 1, distance: 1, pool: 1, price: 1, peak: 1 });
  }
});

test("unknown history and damaged own ids survive JSON", () => {
  const { batch, state } = recordedStops();
  const bad = (): never => { throw new Error("unreadable history"); };
  for (const carried of [
    { ...state, get terminal(): never { return bad(); } },
    { ...state, get terminal() { return undefined; } },
    { ...state, terminal: new Map(Object.entries(state.terminal!)) },
    { ...state, terminal: { hit: undefined, get late(): never { return bad(); } } },
  ]) {
    const after = tick([], market(20), carried as KeeperState).state;
    checkReplay(batch, JSON.parse(JSON.stringify(after)), [unknownHistory, unknownHistory]);
  }
});

test("shared triggers give both orders the same captured price", () => {
  for (const throws of [false, true]) {
    let reads = 0;
    const trigger = {
      kind: "price" as const, op: "above" as const,
      get price() {
        if (++reads === 1) {
          if (throws) throw new Error("price");
          return 90;
        }
        return 110;
      },
    };
    const batch = [order("a", { trigger }), order("b", { trigger })];
    const result = tick(batch, market(21), emptyState());
    assert.equal(reads, 1);
    assert.deepEqual(result[throws ? "refused" : "fired"].map(r => r.order.id), ["a", "b"]);
    reads = 0;
    const summary = summarizeOrderBatch(batch, market(21));
    assert.equal(reads, 1);
    assert.deepEqual(summary.results.map(r => r.decision), throws ? ["refuse", "refuse"] : ["fire", "fire"]);
  }
});

test("shared marks and order quotes use one reading per batch", () => {
  for (const summary of [false, true]) {
    let peaks = 0;
    let pools = 0;
    const binding = { ...quote, get pool() { return ++pools === 1 ? quote.pool : "changed"; } };
    const mark = { mint, quote: binding, distanceBps: 500, get highWater() { return ++peaks === 1 ? 100 : 95; } };
    const state = { trailing: { a: mark, b: mark } };
    const batch = ["a", "b"].map(id => order(id, { trailing: { distanceBps: 500 }, quote: binding }));
    const fired = summary ? summarizeOrderBatch(batch, market(21, 95), undefined, state).fireable
      : tick(batch, market(21, 95), state).fired.map(r => r.order.id);
    assert.deepEqual(fired, ["a", "b"]);
    assert.deepEqual([peaks, pools], [1, 1]);
  }
});

test("batch settings reuse the captured order age and read failures", () => {
  for (const throws of [false, true]) {
    let reads = 0;
    const settings = {
      ...order("limit").settings,
      get maxPriceAgeSeconds() {
        if (++reads > 1) return -1;
        if (throws) throw new Error("age");
        return 10;
      },
    };
    const trigger = { kind: "price" as const, op: "above" as const, price: 90 };
    const batch = [order("a", { settings, trigger }), order("b", { settings, trigger }), order("due")];
    const summary = summarizeOrderBatch(batch, market(21), settings);
    assert.equal(reads, 1);
    if (throws) {
      assert.deepEqual(summary.refused.map(r => r.reason), batch.map(() => "batch settings cannot be read"));
    } else {
      assert.deepEqual(summary.fireable, ["a", "b", "due"]);
    }
  }
});

test("malformed history cannot prevent persistence of a new fire", () => {
  const cycle: Record<string, unknown> = {};
  cycle.self = cycle;
  for (const invalid of [1n, { nested: 1n }, cycle]) {
    const carried = {
      trailing: {}, terminal: { broken: { mint, status: invalid }, other: { mint: invalid, status: "expired" } },
    } as unknown as KeeperState;
    const batch = [order("broken"), order("new"), order("other")];
    const result = tick(batch, market(21), carried);
    assert.deepEqual(result.fired.map(r => r.order.id), ["new"]);
    const restored = JSON.parse(JSON.stringify(result.state));
    assert.equal(restored.terminal.broken.status, null);
    assert.equal(restored.terminal.other.mint, null);
    checkReplay(batch, restored, [unknownHistory, recordedReasons[0], unknownHistory]);
  }
});

test("seeded mixed batches reserve every outcome through JSON replays", () => {
  let seed = 1151;
  function draw(limit: number) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.floor(seed / 2 ** 32 * limit);
  }
  const totals = { fired: 0, expired: 0, waiting: 0, refused: 0 };
  for (let run = 0; run < 128; run++) {
    const batch: Order[] = Array.from({ length: 16 }, () => {
      const id = ["__proto__", "constructor", "toString"][draw(5)] ?? "id-" + draw(16);
      const triggers: Order["trigger"][] = [
        { kind: "immediate" }, { kind: "price", op: draw(2) ? "above" : "below", price: 95 },
        { kind: "time", at: 20 + draw(5) }, { kind: "event", event: "graduation" },
      ];
      const entry = order(id, {
        createdAt: 10 + draw(6), expiresAt: draw(3) ? undefined : 18 + draw(6),
        trigger: triggers[draw(4)], status: draw(7) ? "open" : "cancelled",
        trailing: draw(3) ? undefined : { distanceBps: [0, 100, 500, 10000][draw(4)] },
        mint: draw(8) ? mint : "foreign",
      });
      return Object.assign(entry, { owner: "synthetic-owner", settings: { ...entry.settings, label: "synthetic" } });
    });
    let state: KeeperState = { trailing: { constructor: { mint, quote, highWater: 100, distanceBps: 500 } } };
    const recorded: NonNullable<KeeperState["terminal"]> = {};
    for (const now of [20, 24, 19, 25]) {
      const input = { ...market(now, 90 + draw(21)), lastEvent: { kind: "graduation" as const, at: 18 } };
      const result = tick(batch, input, state);
      const summary = summarizeOrderBatch(batch, input, undefined, state);
      for (const list of ["fired", "expired", "waiting", "refused"] as const) {
        totals[list] += result[list].length;
        for (const { order: entry, evaluation } of result[list]) {
          const position = batch.indexOf(entry);
          assert.notEqual(position, -1);
          assert.equal(summary.results[position].decision, evaluation.decision);
          if (list === "fired" || list === "expired") {
            assert.equal(Object.hasOwn(recorded, entry.id), false, entry.id);
            Object.defineProperty(recorded, entry.id, { value: { mint, status: list }, enumerable: true });
          }
        }
      }
      state = JSON.parse(JSON.stringify(result.state));
      assert.deepEqual(state.terminal ?? {}, recorded);
    }
  }
  for (const count of Object.values(totals)) assert.ok(count > 0);
});

test("later entries cannot change a captured trigger or its report", () => {
  const due = order("first");
  const next = {
    ...order("next"),
    get trigger(): Order["trigger"] {
      due.trigger = { kind: "time", at: 100 };
      due.trailing = { distanceBps: 500 };
      return { kind: "immediate" };
    },
  };
  const result = tick([due, next], market(21), emptyState());
  assert.deepEqual(result.fired.map(({ order }) => order), [order("first"), order("next")]);
  assert.deepEqual(result.state.terminal, {
    first: { mint, status: "fired" }, next: { mint, status: "fired" },
  });
  const replay = summarizeOrderBatch([order("first"), order("next")], market(21), undefined, result.state);
  assert.deepEqual(replay.refused.map(({ reason }) => reason), [recordedReasons[0], recordedReasons[0]]);

  const early = order("early");
  const later = {
    ...order("later"),
    get trigger(): Order["trigger"] {
      Object.setPrototypeOf(early, { expiresAt: 11, trailing: { distanceBps: 500 } });
      return { kind: "immediate" };
    },
  };
  const reported = tick([early, later], market(21), emptyState()).fired[0].order;
  assert.notEqual(reported, early);
  assert.equal(reported.expiresAt, undefined);
  assert.equal(reported.trailing, undefined);
  assert.deepEqual(summarizeOrderBatch([reported], market(21)).fireable, ["early"]);
});

test("a batch that is not a real array throws instead of skipping due orders", () => {
  const due = order("due");
  const state = emptyState();
  for (const batch of [
    new Set([due]), new Map([["due", due]]), {}, { orders: [due] }, { length: 1, 0: due }, [due].values(), null, undefined, "due",
    new Proxy([due], { get: (target, key) => key === "length" ? 0 : Reflect.get(target, key) }),
  ]) {
    for (const decide of [
      () => tick(batch as never, market(20), state), () => summarizeOrderBatch(batch as never, market(20), undefined, state),
    ]) {
      assert.throws(decide, (error: unknown) =>
        error instanceof OrderError && error.message.startsWith("an order batch must be an array"));
    }
  }
  assert.deepEqual(state, emptyState());
  assert.deepEqual(tick([due], market(20), state).fired.map(r => r.order), [due]);
});

test("damaged nested arrays are reported inside the original order", () => {
  // The second input runs caller code, so each report is checked against its readings.
  for (const input of [market(20), { ...market(20), get price() { return 100; } }]) {
    for (const field of ["trigger", "settings", "quote", "trailing"] as const) {
      const value: never[] = [];
      const damaged = order("damaged", { [field]: value });
      const { refused } = tick([damaged], input, emptyState());
      assert.equal(refused.length, 1, field);
      assert.equal(refused[0].order, damaged, field);
      assert.equal(damaged[field], value);
    }
    class Trigger {
      kind = "immediate" as const;
      at() { return 0; }
    }
    const due = order("due", { trigger: new Trigger() });
    assert.equal(tick([due], input, emptyState()).fired[0].order, due);
  }
});

type Hook = (run: () => void) => { orders?: Order[]; input?: Partial<Market>; trailing?: unknown };
const sharedMark = { mint, quote, highWater: 100, distanceBps: 500 };
/** Every place where reading a batch can run code of the caller after the history was read. */
const hooks: Record<string, Hook> = {
  marks: run => ({ get trailing() { run(); return {}; } }),
  "a mark": run => ({ trailing: { get other() { run(); return sharedMark; } } }),
  "a mark field": run => ({ trailing: { other: { ...sharedMark, get highWater() { run(); return 100; } } } }),
  "a damaged mark": run => ({ trailing: { other: { ...sharedMark, highWater: { get peak() { run(); return 100; } } } } }),
  "a mark list": run => ({ trailing: new Proxy({}, { ownKeys() { run(); return []; } }) }),
  "the market": run => ({ input: { get now() { run(); return 21; } } }),
  "the last event": run => ({ input: { lastEvent: { kind: "graduation", get at() { run(); return 20; } } } }),
  "an order": run => ({ orders: [{ ...order("extra"), get id() { run(); return "extra"; } }] }),
  "a proxied order": run => ({ orders: [new Proxy(order("extra"), { get(target, key) { run(); return Reflect.get(target, key); } })] }),
  "a trigger": run => ({ orders: [order("extra", { trigger: { get kind() { run(); return "immediate" as const; } } })] }),
  "a printed distance": run => ({ orders: [order("extra", { trailing: { distanceBps: { toString() { run(); return "x"; } } as never } })] }),
  "a batch entry": run => ({ orders: Object.defineProperty([order("extra")], 0, { get() { run(); return order("extra"); } }) }),
};

const historyKinds = ["absent", "cleared", "grown", "replaced", "stored"] as const;
/** A carried state, and a change that puts both recorded decisions into its history. */
function changingState(kind: typeof historyKinds[number]): { state: KeeperState; change: () => void } {
  const recorded = recordedStops().state.terminal!;
  const old = { mint, status: "fired" as const };
  if (kind === "stored") {
    const store: NonNullable<KeeperState["terminal"]> = { old };
    return { state: { trailing: {}, get terminal() { return { ...store }; } }, change: () => { Object.assign(store, recorded); } };
  }
  const state: KeeperState = { trailing: {} };
  if (kind === "cleared") state.terminal = undefined;
  if (kind === "grown" || kind === "replaced") state.terminal = { old };
  return { state, change: () => {
    if (kind === "grown") Object.assign(state.terminal!, recorded);
    else state.terminal = { old, ...recorded };
  } };
}

/** Both orders are due, so a missed decision shows as a second fire and a second expiry. */
const dueAgain = () => [order("hit"), order("late", { expiresAt: 20 })];

function checkUnprovable(build: () => { batch: Order[]; input: Market; state: KeeperState; settings?: object }, label: string) {
  const first = build();
  const result = tick(first.batch, first.input, first.state);
  assert.deepEqual([result.fired, result.expired, result.waiting], [[], [], []], label);
  assert.deepEqual(result.refused.map(r => r.evaluation.reason), first.batch.map(() => unknownHistory), label);
  checkReplay(dueAgain(), JSON.parse(JSON.stringify(result.state)), [unknownHistory, unknownHistory]);
  const second = build();
  const summary = summarizeOrderBatch(second.batch, second.input, second.settings, second.state);
  assert.deepEqual(summary.refused.map(r => r.reason), second.batch.map(() => unknownHistory), label);
}

test("history that grows during capture refuses the whole batch", () => {
  for (const [place, hook] of Object.entries(hooks)) {
    for (const kind of historyKinds) {
      let runs = 0;
      checkUnprovable(() => {
        const { state, change } = changingState(kind);
        const parts = hook(() => { runs++; change(); });
        const trailing = Object.getOwnPropertyDescriptor(parts, "trailing");
        if (trailing) Object.defineProperty(state, "trailing", trailing);
        const input = Object.defineProperties(market(21), Object.getOwnPropertyDescriptors(parts.input ?? {}));
        const batch = parts.orders ?? [];
        batch.push(...dueAgain());
        return { batch, input, state };
      }, `${kind} history, changed by ${place}`);
      assert.ok(runs >= 2, place);
    }
  }
});

test("a recorded entry cannot extend or replace its own history", () => {
  for (const kind of ["grown", "replaced"] as const) {
    for (const nested of [false, true]) {
      checkUnprovable(() => {
        const { state, change } = changingState(kind);
        Object.defineProperty(state.terminal, "old", nested
          ? { value: { mint, get status() { change(); return "fired"; } } }
          : { get() { change(); return { mint, status: "fired" }; } });
        return { batch: dueAgain(), input: market(21), state };
      }, kind);
    }
  }
});

test("batch settings cannot change history behind the summary", () => {
  for (const kind of historyKinds) {
    const { state, change } = changingState(kind);
    const settings = { get maxPriceAgeSeconds() { change(); return 10; } };
    const summary = summarizeOrderBatch(dueAgain(), market(21), settings, state);
    assert.deepEqual(summary.refused.map(r => r.reason), [unknownHistory, unknownHistory], kind);
  }
});

test("a getter cannot clear a recorded decision during capture", () => {
  const { state } = recordedStops();
  const eraser = { ...order("extra"), get id() {
    delete state.terminal!.hit;
    delete state.terminal!.late;
    return "extra";
  } };
  const result = tick([eraser, ...dueAgain()], market(21), state);
  assert.deepEqual(state.terminal, {});
  assert.deepEqual(result.fired.map(r => r.order.id), ["extra"]);
  assert.deepEqual(result.refused.map(r => r.evaluation.reason), recordedReasons);
  checkReplay(dueAgain(), JSON.parse(JSON.stringify(result.state)), recordedReasons);
});

test("containers that hide their entries never count as empty history", () => {
  class Private {
    #records = new Map(Object.entries(recordedStops().state.terminal!));
    get(id: string) { return this.#records.get(id); }
  }
  const bare = (value: object) => Object.setPrototypeOf(value, null);
  const disguised = (value: object) => Object.setPrototypeOf(value, Object.prototype);
  const containers: Array<() => object> = [
    () => new URLSearchParams("hit=fired&late=expired"), () => new WeakRef(recordedStops()), () => new Headers({ hit: "fired" }),
    () => Promise.resolve(recordedStops()), () => new Map([["hit", "fired"]]), () => new Date(0), () => new Intl.NumberFormat("en"),
  ];
  const hidden = [
    ...containers.flatMap(make => [bare(make()), disguised(make())]),
    // Nothing can tell a private field behind an ordinary prototype from an empty object.
    bare(new Private()), bare(Object.assign(new Private(), { version: 1 })), Object.create(null),
    // A decision beside the hidden entries does not make a collection a record.
    ...[bare, disguised].map(hide => hide(Object.assign(new Map([["hit", "fired"]]), { old: { mint, status: "fired" } }))),
  ];
  for (const container of hidden) {
    checkUnprovable(() => ({ batch: dueAgain(), input: market(21), state: { trailing: {}, terminal: container as never } }), "history");
    checkUnprovable(() => ({ batch: dueAgain(), input: market(21), state: container as KeeperState }), "state");
  }
  const callable = () => Object.assign(() => {}, recordedStops().state);
  for (const make of [...containers, () => new Private(), () => [recordedStops().state], callable]) {
    checkUnprovable(() => ({ batch: dueAgain(), input: market(21), state: make() as KeeperState }), "state");
  }
});

test("plain records stay readable with and without a prototype", () => {
  const { state } = recordedStops();
  const batch = [...dueAgain(), order("new")];
  for (const terminal of [state.terminal!, Object.assign(Object.create(null), state.terminal)]) {
    const result = tick(batch, market(21), { trailing: {}, terminal });
    assert.deepEqual(result.fired.map(r => r.order.id), ["new"]);
    assert.deepEqual(result.refused.map(r => r.evaluation.reason), recordedReasons);
  }
  for (const carried of [
    { trailing: {}, terminal: {} }, { trailing: {}, terminal: undefined }, { trailing: {} }, {},
    Object.assign(Object.create(null), { trailing: {} }),
  ]) {
    const result = tick(batch, market(21), carried as KeeperState);
    assert.deepEqual([result.fired.length, result.expired.length], [2, 1]);
  }
});

test("a proxy that denies its stop or expiry cannot fire", () => {
  for (const [field, value] of [["trailing", { distanceBps: 500 }], ["expiresAt", 11]] as const) {
    const guarded = order("guarded", { [field]: value });
    const denied = new Proxy(guarded, {
      get: (target, key) => key === field ? undefined : Reflect.get(target, key),
      has: (target, key) => key !== field && Reflect.has(target, key),
      getOwnPropertyDescriptor: (target, key) => key === field ? undefined : Reflect.getOwnPropertyDescriptor(target, key),
      ownKeys: target => Reflect.ownKeys(target).filter(key => key !== field),
    });
    assert.deepEqual([field in denied, Object.hasOwn(denied, field), Object.keys(denied).includes(field)], [false, false, false]);
    for (const entry of [denied, Object.create(denied) as Order]) {
      const result = tick([entry, order("plain")], market(21), emptyState());
      assert.deepEqual(result.fired.map(r => r.order.id), ["plain"]);
      assert.deepEqual(result.refused.map(r => r.order.id), ["guarded"]);
      assert.deepEqual(result.state.terminal, { plain: { mint, status: "fired" } });
      assert.deepEqual(summarizeOrderBatch([entry], market(21)).results.map(r => r.decision), ["refuse"]);
    }
  }
});

test("an order getter cannot hide its own stop or expiry", () => {
  for (const [field, value] of [["trailing", { distanceBps: 500 }], ["expiresAt", 11]] as const) {
    const removed = () => Object.defineProperty(order("guarded", { [field]: value }), "id", { get() {
      delete this[field];
      return "guarded";
    } });
    // The trigger's own fields are read after both guards.
    const added = () => {
      const entry = order("guarded");
      entry.trigger = { get kind() { Object.assign(entry, { [field]: value }); return "immediate" as const; } };
      return entry;
    };
    for (const build of [removed, added]) {
      const result = tick([build()], market(21), emptyState());
      assert.deepEqual([result.fired, result.refused.length], [[], 1]);
      assert.deepEqual(summarizeOrderBatch([build()], market(21)).fireable, []);
    }
  }
});

test("one object in two roles shows both the same value", () => {
  for (const summary of [false, true]) {
    let distances = 0;
    const mark = { ...sharedMark, get distanceBps() { return ++distances === 1 ? 5000 : 100; } };
    const stop = order("stop", { trailing: mark });
    let kinds = 0;
    const event = { at: 20, get kind() { return ++kinds === 1 ? "graduation" : "immediate"; } };
    const triggered = order("triggered", { trigger: event as never });
    const input = { ...market(21, 95), lastEvent: event } as Market;
    const state = { trailing: { stop: mark } };
    if (summary) {
      assert.deepEqual(summarizeOrderBatch([stop, triggered], input, undefined, state).results.map(r => r.decision), ["wait", "refuse"]);
    } else {
      const result = tick([stop, triggered], input, state);
      assert.deepEqual(result.fired, []);
      assert.deepEqual(result.waiting.map(r => [r.order.id, r.order.trailing?.distanceBps]), [["stop", 5000]]);
      assert.deepEqual(result.refused.map(r => r.evaluation.reason), ["invalid order: unknown trigger kind"]);
    }
    assert.deepEqual([distances, kinds], [1, 1]);
  }
});

test("an object in every role has each field read once", () => {
  for (const summary of [false, true]) {
    const reads: Record<string, number> = {};
    const all = {};
    const values = {
      ...order("all", { positionId: "position", expiresAt: 30 }), ...market(21), ...sharedMark, kind: "immediate", op: "above",
      event: "graduation", at: 20, priorityLamports: 0n, slippageBps: 0, maxPriceAgeSeconds: 10, migrationSupport: undefined,
    };
    // These fields hold an object, always this one.
    for (const field of ["trailing", "quote", "settings", "trigger", "lastEvent", "terminal"]) Object.assign(values, { [field]: all });
    for (const [field, value] of Object.entries(values)) {
      Object.defineProperty(all, field, { get() { reads[field] = (reads[field] ?? 0) + 1; return value; } });
    }
    const [orders, input, state] = [[all as Order], all as Market, all as KeeperState];
    if (summary) assert.deepEqual(summarizeOrderBatch(orders, input, all as Order["settings"], state).fireable, []);
    else assert.deepEqual(tick(orders, input, state).fired, []);
    assert.deepEqual(reads, Object.fromEntries(Object.keys(values).map(field => [field, 1])));
  }
});

test("callable inputs are refused without reading their fields", () => {
  const broken = (): never => { throw new Error("unexpected callable field"); };
  const callable = (...fields: string[]) =>
    Object.defineProperties(() => {}, Object.fromEntries(fields.map(field => [field, { get: broken }]))) as never;
  const batch = [order("due"), order("late", { expiresAt: 20 })];
  for (const input of [callable("lastEvent"), callable("mint", "now", "price", "lastEvent"), Object.assign(() => {}, market(21))]) {
    const result = tick(batch, input, emptyState());
    assert.deepEqual(result, {
      fired: [], expired: [], waiting: [], state: emptyState(),
      refused: batch.map(order => ({ order, evaluation: { decision: "refuse", reason: "market input names no mint" } })),
    });
    assert.deepEqual(summarizeOrderBatch(batch, input).refused.map(r => r.reason), batch.map(() => "market input names no mint"));
  }
  const damaged = Object.entries({
    trigger: callable("kind"), settings: callable("maxPriceAgeSeconds"), quote: callable("pool"), trailing: callable("distanceBps"),
  }).map(([field, value]) => order(field, { [field]: value }));
  const mixed = tick([...damaged, ...batch], market(21), emptyState());
  assert.deepEqual([mixed.fired, mixed.expired].map(list => list.map(r => r.order.id)), [["due"], ["late"]]);
  assert.equal(mixed.refused.length, damaged.length);
  for (const { order: reported } of mixed.refused) assert.ok(damaged.includes(reported));
  assert.deepEqual(summarizeOrderBatch([...damaged, ...batch], market(21)).fireable, ["due"]);
});

test("a distance with no text form costs only its own stop", () => {
  const unprintable = JSON.parse('{"toString":1,"valueOf":1}');
  for (const [distanceBps, text] of [[unprintable, "unreadable"], [Object.create(null), "unreadable"], [[500], "500"], [{}, "[object Object]"]]) {
    const stop = order("stop", { trailing: { distanceBps } });
    const batch = [stop, { ...stop, id: "late", expiresAt: 20 }, order("due")];
    const result = tick(batch, market(21), emptyState());
    assert.deepEqual([result.fired, result.expired].map(list => list.map(r => r.order.id)), [["due"], ["late"]]);
    assert.deepEqual(result.refused.map(r => r.evaluation.reason), [`invalid trailing distance ${text} bps`]);
    assert.equal(result.refused[0].order.trailing?.distanceBps, distanceBps);
    assert.deepEqual(summarizeOrderBatch(batch, market(21)).results.map(r => r.decision), ["refuse", "expire", "fire"]);
  }
});
