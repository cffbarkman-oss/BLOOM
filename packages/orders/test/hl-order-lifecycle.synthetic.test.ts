import assert from "node:assert/strict";
import { test } from "node:test";
import { hlOrder as hl } from "../src/index.js";

// Synthetic testnet evidence. All times are venue milliseconds.
const user = "0x" + "ab".repeat(20);
const draft = { network: "testnet", user, coin: "BTC", intentId: "intent-1", side: "buy", size: "1" } as const;
const target = { network: draft.network, user, coin: draft.coin, clientOrderId: "0x7a7bcb0ed17e88a2fbf7e4a4f5b1bb0e" };
const signed = { ...target, kind: "signed", signedAtMs: 100, expiresAtMs: 500 } as const;
const lost = { ...target, kind: "answer-lost" } as const;
const missing = { ...target, kind: "not-found", venueMs: 60_501 } as const;
const pruned = { ...missing, venueMs: 400_000_000 };
const request = { ...target, kind: "cancel-requested" } as const;
const opened = {
  ...target, kind: "status", status: "open", orderId: 99n, statusAtMs: 120, originalSize: "1.00", executedSize: null,
} as const;
const cancelled = { ...opened, status: "cancelled", statusAtMs: 300 } as const;
const rejected = { ...opened, status: "rejected", executedSize: "0" } as const;
const first = {
  ...target, kind: "fill", orderId: 99n, tradeId: 123n, size: "0.40", side: "buy", timeMs: 150,
} as const;
const last = { ...first, tradeId: 124n, size: "0.6", timeMs: 200 } as const;
const row = { ...first, known: true };
const unmatched = { ...row, orderId: 88n, clientOrderId: null, known: false };

function read(fills: readonly hl.Fill[] = [], startMs = 100, endMs = 60_501) {
  return {
    network: draft.network, user, kind: "fills-read", status: "complete", startMs, endMs,
    covered: { fromMs: startMs, toMs: endMs }, fills, unmatchedFills: fills.filter(f => !f.known).length,
  } as const;
}
function replay(...input: hl.Event[]) {
  return input.reduce(hl.record, hl.openOrder(draft));
}
function checkUnknown(view: ReturnType<typeof hl.view>, reason: string) {
  assert.equal(view.state, "unknown");
  assert.equal(view.reason, reason);
  assert.equal(view.message, "Outcome unknown. Don't retry.");
  assert.equal(view.canRetry, false);
  assert.equal(view.replacementSize, null);
}

test("testnet identity binds the account and intent across restarts", () => {
  const order = hl.openOrder(draft);
  assert.equal(order.clientOrderId, target.clientOrderId);
  assert.equal(hl.clientOrderId("0x" + "AB".repeat(20), draft.intentId), order.clientOrderId);
  assert.notEqual(hl.clientOrderId(user, "intent-2"), order.clientOrderId);
  assert.notEqual(hl.clientOrderId("0x" + "cd".repeat(20), draft.intentId), order.clientOrderId);
  assert.equal(hl.view(order).state, "draft");
  assert.equal(hl.view(hl.record(order, signed)).state, "signed");
  assert.equal(hl.view(replay(signed, opened)).state, "open");
});

test("fills add exactly across both delivery paths", () => {
  const partial = replay(signed, opened, first);
  const seen = hl.view(partial);
  assert.equal(seen.state, "partially-filled");
  assert.equal(seen.executedSize, "0.4");
  assert.equal(seen.canRetry, false);
  const full = hl.view(hl.record(hl.record(partial, read([row], 100, 160)), last));
  assert.equal(full.state, "filled");
  assert.equal(full.executedSize, "1");
  assert.equal(full.executionKnown, true);
  assert.equal(full.canRetry, false);
});

test("a proven partial cancellation offers only the exact remainder", () => {
  const result = hl.view(replay(signed, first, { ...cancelled, executedSize: "0.400" }));
  assert.equal(result.state, "cancelled");
  assert.equal(result.executedSize, "0.4");
  assert.equal(result.canRetry, true);
  assert.equal(result.replacementSize, "0.6");
  const tiny = "0." + "0".repeat(29) + "1";
  assert.equal(hl.view(replay(signed, { ...cancelled, executedSize: "0." + "9".repeat(30) })).replacementSize, tiny);
});

test("cancellation with no figure waits for complete history through cancellation", () => {
  const pending = replay(first, cancelled, signed);
  for (const insufficient of [read([row], 101), read([row], 100, 299), { ...read([row]), status: "incomplete" as const }]) {
    const v = hl.view(hl.record(pending, insufficient));
    assert.equal(v.state, "cancelled");
    assert.equal(v.executedSize, "0.4");
    assert.equal(v.executionKnown, false);
    assert.equal(v.canRetry, false);
    assert.equal(v.replacementSize, null);
  }
  const done = hl.view(hl.record(pending, read([{ ...row, clientOrderId: null, known: false }], 100, 300)));
  assert.equal(done.canRetry, true);
  assert.equal(done.replacementSize, "0.6");
  assert.equal(hl.view(replay(signed, cancelled, read())).replacementSize, "1");
});

test("expiry requires a late client lookup and complete unambiguous coverage", () => {
  const pending = replay(signed, lost);
  checkUnknown(hl.view(pending), "answer-lost");
  checkUnknown(hl.view(hl.record(pending, missing)), "answer-lost");
  for (const page of [read([unmatched]), read([{ ...unmatched, timeMs: 60_502 }], 100, 60_505),
    read([], 101), read([], 100, 60_499),
    { ...read(), status: "incomplete" as const, covered: null }]) {
    checkUnknown(hl.view(hl.record(hl.record(pending, missing), page)), "answer-lost");
  }
  checkUnknown(hl.view(replay(lost, missing, read())), "answer-lost");
  checkUnknown(hl.view(replay(signed, lost, read())), "answer-lost");
  checkUnknown(hl.view(replay(signed, lost, { ...missing, venueMs: 60_500 }, read())), "answer-lost");
  for (const page of [read(), read([{ ...unmatched, side: "sell" }]), read([{ ...unmatched, coin: "ETH" }])]) {
    const v = hl.view(replay(signed, lost, missing, page));
    assert.equal(v.state, "expired");
    assert.equal(v.executedSize, "0");
    assert.equal(v.replacementSize, "1");
    assert.equal(v.canRetry, true);
  }
});

test("numeric fills prevent expiry on a stale order copy", () => {
  const stale = replay(signed);
  const current = hl.record(stale, opened);
  const [{ knownOrders, startMs }] = hl.resyncPlan([stale, current]).fillReads;
  assert.ok(knownOrders.includes(row.orderId));
  for (const known of [false, true]) {
    const numeric = read([{ ...row, size: "1", clientOrderId: null, known }], startMs);
    const result = hl.view(hl.record(hl.record(stale, missing), numeric));
    checkUnknown(result, "answer-lost");
    assert.equal(result.executionKnown, false);
    assert.equal(result.executedSize, null);
  }
});

test("a matching open status binds numeric fills in either order", () => {
  for (const known of [false, true]) {
    const numeric = read([{ ...row, size: "1", clientOrderId: null, known }]);
    const result = hl.view(replay(signed, opened, missing, numeric));
    assert.equal(result.state, "filled");
    assert.equal(result.executedSize, "1");
    assert.equal(result.canRetry, false);
    assert.equal(result.replacementSize, null);
    assert.deepEqual(hl.view(replay(signed, missing, numeric, opened)), result);
  }
});

test("a pruned lookup cannot extend an earlier empty read", () => {
  const pending = replay(signed, lost, read([], 100, 60_500), pruned);
  checkUnknown(hl.view(pending), "answer-lost");
  const late = { ...row, timeMs: 70_000, size: "1" };
  const recovered = hl.view(hl.record(pending, read([late], 100, pruned.venueMs)));
  assert.equal(recovered.state, "filled");
  assert.equal(recovered.executedSize, "1");
  assert.equal(recovered.canRetry, false);

  const earlier = hl.record(pending, missing);
  checkUnknown(hl.view(earlier), "answer-lost");
  assert.equal(hl.view(hl.record(earlier, read())).state, "expired");
});

test("resync covers clock skew and the lookup boundary", () => {
  const localMs = 100, maxSkewMs = 50;
  const pending = replay({ ...signed, signedAtMs: localMs - maxSkewMs }, lost, pruned);
  const [{ startMs }] = hl.resyncPlan([pending]).fillReads;
  assert.equal(startMs, 50);
  for (const page of [read([], localMs, pruned.venueMs), read([], startMs, pruned.venueMs - 1)]) {
    checkUnknown(hl.view(hl.record(pending, page)), "answer-lost");
  }
  const quick = { ...row, timeMs: 50, size: "1" };
  const recovered = hl.view(hl.record(pending, read([quick], startMs, pruned.venueMs)));
  assert.equal(recovered.state, "filled");
  assert.equal(recovered.canRetry, false);
});

test("a vanished venue order cannot expire or lose its partial execution", () => {
  checkUnknown(hl.view(replay(signed, opened, missing, read())), "venue-lost-order");
  const partial = hl.view(replay(signed, missing, read([row])));
  checkUnknown(partial, "venue-lost-order");
  assert.equal(partial.executedSize, "0.4");
  assert.equal(hl.view(replay(signed, opened, { ...missing, venueMs: 110 })).state, "open");
});

test("requesting cancellation cannot outrun the last fill", () => {
  const waiting = replay(signed, first, request);
  assert.equal(hl.view(waiting).state, "partially-filled");
  assert.equal(hl.view(waiting).cancelRequest, "requested");
  const late = hl.view(hl.record(waiting, last));
  assert.equal(late.state, "filled");
  assert.equal(late.cancelRequest, "too-late");
  assert.equal(late.canRetry, false);
});

function permutations<T>(values: T[]): T[][] {
  return values.length === 0 ? [[]] : values.flatMap((v, i) =>
    permutations(values.filter((_, j) => i !== j)).map(rest => [v, ...rest]));
}

test("conflicting proofs stay unknown in every arrival order", () => {
  for (const conflict of [
    [first, { ...first, size: "0.5" }], [first, rejected], [first, last, cancelled],
    [first, { ...cancelled, executedSize: "0.2" }], [first, { ...last, size: "0.7" }],
    [opened, { ...cancelled, orderId: 100n }], [first, missing, read()],
    [cancelled, { ...opened, statusAtMs: 301 }], [first, { ...cancelled, statusAtMs: 149 }],
    [first, last, { ...opened, statusAtMs: 201 }], [{ ...signed, expiresAtMs: 499 }],
    [rejected, { ...cancelled, statusAtMs: 120 }], [first, read([], 150, 150)],
  ]) {
    for (const order of permutations([signed, ...conflict])) {
      checkUnknown(hl.view(replay(...order)), "contradictory-evidence");
    }
  }
  for (const pair of permutations([first, { ...first, size: "0.5" }])) {
    assert.equal(hl.view(replay(signed, ...pair)).executedSize, "0.5");
  }
});

function shuffle<T>(input: T[], seed: number) {
  const copy = input.slice();
  for (let i = copy.length - 1; i > 0; i--) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const j = seed % (i + 1);
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

test("reordered duplicates and JSON restarts converge without losing units", () => {
  const inputs = [signed, opened, request, first, last, read([row, { ...last, known: true }])];
  const expected = replay(...inputs);
  assert.equal(hl.view(expected).state, "filled");
  for (let seed = 0; seed < 80; seed++) {
    let order = hl.openOrder(draft);
    let units = 0n;
    for (const evidence of shuffle([...inputs, ...inputs], seed)) {
      order = hl.record(JSON.parse(JSON.stringify(order)), evidence);
      const [whole, fraction = ""] = (hl.view(order).executedSize ?? "0").split(".");
      const next = BigInt(whole + fraction.padEnd(30, "0"));
      assert.ok(next >= units);
      units = next;
    }
    assert.deepEqual(order, expected);
    assert.deepEqual(hl.view(order), hl.view(expected));
  }
});

test("synthetic venue loses answers and prunes history after execution", () => {
  for (let seed = 0; seed < 128; seed++) {
    const lookup = seed & 32 ? pruned : missing;
    const execution = { ...first, timeMs: seed & 32 ? 70_000 : first.timeMs };
    function venueHistory(keptFrom: number, includesClientId: boolean) {
      const known = includesClientId || (seed & 64) !== 0;
      const fill = { ...execution, clientOrderId: includesClientId ? target.clientOrderId : null, known };
      const page = read(fill.timeMs >= keptFrom ? [fill] : [], 100, lookup.venueMs);
      return keptFrom <= page.startMs ? page : {
        ...page, covered: { fromMs: keptFrom, toMs: page.endMs }, status: "incomplete" as const,
      };
    }
    const observations: hl.Event[] = [signed, lost, lookup, lookup, venueHistory(execution.timeMs + 1, false)];
    if (seed & 32) observations.push(read([], 100, 60_500));
    if (seed & 1) observations.push(execution);
    if (seed & 2) observations.push(opened);
    if (seed & 4) observations.push(venueHistory(100, true));
    if (seed & 8) observations.push(venueHistory(100, false));
    if (seed & 16) observations.push(venueHistory(120, true));
    let order = hl.openOrder(draft);
    for (const e of shuffle(observations, seed)) {
      order = hl.record(JSON.parse(JSON.stringify(order)), e);
      assert.notEqual(hl.view(order).state, "expired");
      assert.equal(hl.view(order).canRetry, false);
    }
    assert.equal(hl.view(order).state, "unknown");
    if (seed & 21) assert.equal(hl.view(order).executedSize, "0.4");
  }
});

test("failed account reads prove nothing and cannot undo later evidence", () => {
  const failure = {
    kind: "fills-read", network: draft.network, user, startMs: 100, endMs: 60_500,
    status: "unknown", reason: "unavailable",
  } as const;
  checkUnknown(hl.view(replay(signed, failure)), "answer-lost");
  checkUnknown(hl.view(replay(signed, missing, failure)), "answer-lost");
  assert.equal(hl.view(replay(signed, cancelled, failure)).canRetry, false);
  const proved = replay(signed, cancelled, read([row]));
  assert.deepEqual(hl.view(hl.record(proved, failure)), hl.view(proved));
  assert.equal(hl.view(replay(signed, missing, failure, read())).state, "expired");
});

test("adjacent uint64 trade IDs stay distinct across JSON reload", () => {
  const max = (1n << 64n) - 1n;
  const a = { ...first, orderId: max, tradeId: max };
  const b = { ...last, orderId: max, tradeId: max - 1n };
  const order = hl.record(JSON.parse(JSON.stringify(replay(signed, a))), b);
  assert.equal(hl.view(order).state, "filled");
  assert.equal(hl.view(order).executedSize, "1");
  assert.deepEqual(hl.record(order, { ...a, tradeId: max.toString() }), order);
});

test("late conflicting order IDs preserve earlier numeric matches", () => {
  const numeric = read([{ ...row, clientOrderId: null }]);
  const old = replay(signed, opened, numeric);
  assert.equal(hl.view(old).executedSize, "0.4");
  const conflict = hl.view(hl.record(old, { ...opened, orderId: 11n }));
  checkUnknown(conflict, "contradictory-evidence");
  assert.equal(conflict.executedSize, "0.4");
});

test("an empty page cannot erase an earlier ambiguous trade", () => {
  const ambiguous = { ...read([unmatched]), status: "incomplete" as const, covered: null };
  for (const pair of permutations<hl.Event>([ambiguous, read()])) {
    checkUnknown(hl.view(replay(signed, missing, ...pair)), "answer-lost");
  }
  const different = { ...row, coin: "ETH" };
  const collision = hl.view(replay(signed, read([different])));
  checkUnknown(collision, "contradictory-evidence");
  assert.equal(collision.executedSize, null);
});

test("a mixed late page cannot overturn an earlier expiry proof", () => {
  const late = { ...row, timeMs: 60_502, size: "1" };
  const mixed = read([unmatched, late], 100, 60_502);
  const expired = replay(signed, missing, read());
  assert.equal(hl.view(expired).state, "expired");
  for (const pair of permutations<hl.Event>([read(), mixed])) {
    const result = hl.view(replay(signed, missing, ...pair));
    checkUnknown(result, "contradictory-evidence");
    assert.equal(result.executedSize, "1");
  }
  const inconsistent = replay(signed, { ...cancelled, executedSize: "0.4" }, read());
  checkUnknown(hl.view(hl.record(inconsistent, read([unmatched]))), "contradictory-evidence");
});

test("a terminal report needs an execution figure before offering any retry", () => {
  const refused = hl.view(replay(signed, rejected));
  assert.equal(refused.state, "rejected");
  assert.equal(refused.executedSize, "0");
  assert.equal(refused.replacementSize, "1");
  const noFigure = hl.view(replay(signed, { ...rejected, executedSize: null }));
  assert.equal(noFigure.executionKnown, false);
  assert.equal(noFigure.canRetry, false);
  const closed = { ...cancelled, status: "filled" } as const;
  checkUnknown(hl.view(replay(signed, closed)), "answer-lost");
  const proven = hl.view(replay(signed, { ...closed, executedSize: "1" }));
  assert.equal(proven.state, "filled");
  assert.equal(proven.canRetry, false);
  assert.equal(proven.executedSize, "1");
});

test("no terminal evidence can return to an active phase", () => {
  const finals: hl.Event[][] = [
    [first, last], [cancelled], [{ ...cancelled, executedSize: "0.4" }], [rejected], [missing, read()],
  ];
  for (const initial of finals) {
    const order = replay(signed, ...initial);
    const before = hl.view(order);
    assert.ok(["cancelled", "expired", "rejected", "filled"].includes(before.state));
    for (const extra of [first, opened, { ...opened, statusAtMs: 65_000 }, rejected, cancelled,
      { ...cancelled, statusAtMs: 65_000 }, { ...cancelled, executedSize: "0" }, request, missing, lost, last]) {
      const after = hl.view(hl.record(order, extra));
      if (after.state === before.state || after.state === "unknown") continue;
      assert.ok(before.state === "rejected" || before.state === "expired");
      assert.ok(after.state === "cancelled" || after.state === "rejected");
      assert.equal(after.executedSize, "0");
    }
  }
});

test("resync coalesces signed intents per account without a clock", () => {
  const one = replay(signed, opened);
  function another(address: string, start: number) {
    const order = hl.openOrder({ ...draft, user: address, intentId: "intent-2" });
    return hl.record(order, { ...signed, user: address, clientOrderId: order.clientOrderId, signedAtMs: start });
  }
  const two = another(user, 80);
  const other = another("0x" + "cd".repeat(20), 135);
  assert.deepEqual(hl.resyncPlan([hl.openOrder(draft)]), { lookups: [], fillReads: [] });
  const plan = hl.resyncPlan([one, two, one, other]);
  assert.deepEqual(plan, hl.resyncPlan([other, two, one]));
  assert.equal(plan.lookups.length, 3);
  assert.equal(plan.fillReads.length, 2);
  for (const { clientOrderId, user: address } of [one, two, other]) {
    assert.ok(plan.lookups.some(l => l.clientOrderId === clientOrderId && l.user === address && l.coin === draft.coin));
    const query = plan.fillReads.find(r => r.user === address)!;
    assert.equal(query.startMs, address === user ? 80 : 135);
    assert.ok(query.knownOrders.includes(clientOrderId));
    assert.equal(Object.hasOwn(query, "endMs"), false);
  }
  assert.ok(plan.fillReads.find(r => r.user === user)!.knownOrders.includes(99n));
  const otherCoin = hl.openOrder({ ...draft, coin: "ETH" });
  assert.throws(() => hl.resyncPlan([one, hl.record(otherCoin, { ...signed, coin: "ETH" })]));
});

test("invalid inputs and cross-order evidence fail closed, including on reload", () => {
  const order = replay(signed, lost, missing);
  for (const size of ["-1", "0", "01", "1e1", "1.0 ", "0." + "0".repeat(30) + "1"]) {
    assert.throws(() => hl.openOrder({ ...draft, size }));
  }
  assert.throws(() => hl.openOrder({ ...draft, network: "other" } as unknown as hl.Draft));
  assert.throws(() => hl.clientOrderId(user, ""));
  assert.throws(() => hl.clientOrderId("bad", "one"));
  for (const invalid of [
    { ...signed, expiresAtMs: Number.MAX_SAFE_INTEGER }, { ...signed, signedAtMs: 500 },
    { ...first, orderId: 1n << 64n }, { ...first, tradeId: 0n }, { ...first, size: "1e-1" },
    { ...first, tradeId: Number.MAX_SAFE_INTEGER + 1 }, { ...first, side: "sell" },
    { ...missing, venueMs: Infinity }, { ...missing, orderId: 99n }, { ...missing, coin: "ETH" },
    { ...opened, originalSize: "2" }, { ...cancelled, executedSize: "-1" },
    { ...cancelled, clientOrderId: "0x" + "ab".repeat(16) }, { ...read(), network: "other" },
    { ...read(), user: "0x" + "cd".repeat(20) }, { ...read(), covered: null },
    { ...read(), covered: { fromMs: 101, toMs: 60_500 } }, { ...read(), unmatchedFills: 1 },
    { ...read(), fills: Array(1) }, read([{ ...row, timeMs: 1 }]), { ...read(), status: "failed" },
    { ...read(), kind: "other" }, Object.create(missing),
  ]) {
    assert.throws(() => hl.record(order, invalid as hl.Event));
  }
  assert.throws(() => hl.view({ ...order, intentId: "bad-reload" }));
  checkUnknown(hl.view(order), "answer-lost");
});

test("private snapshots ignore hostile iterators and reject lying proxies", () => {
  let accesses = 0;
  const f = { ...row, get size() { accesses++; return accesses === 1 ? "0.4" : "1"; } };
  const values = [f];
  Object.defineProperty(values, Symbol.iterator, { value() { throw new Error("hostile"); } });
  const input = { ...read(), fills: values };
  const order = replay(signed, input);
  assert.equal(accesses, 1);
  values.length = 0;
  assert.equal(hl.view(order).executedSize, "0.4");
  assert.equal(hl.view(order).state, "partially-filled");
  const proxy = new Proxy([unmatched], { get: (a, k) => k === "length" ? 0 : Reflect.get(a, k) });
  assert.throws(() => replay(signed, missing, { ...read(), fills: proxy }));
  assert.throws(() => hl.resyncPlan(new Proxy([order], {})));
  assert.throws(() => hl.view({ ...order, evidence: new Proxy(order.evidence, {}) }));
});
