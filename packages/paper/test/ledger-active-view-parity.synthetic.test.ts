/** The uncloned account view must answer exactly as a full snapshot() of that account.
 * Every expectation is computed here from snapshot() output, and never from the view. */
import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import {
  PaperLedger, PaperLedgerError, PaperRecords, PaperRecordsError, PAPER_QUOTE_ASSET, ReferenceSimulator,
  referenceDisclosure, type PaperAccount, type PaperAccountId, type PaperFill, type PaperLedgerSnapshot,
  type PaperOrder, type PaperOrderIntent, type PaperOrderRecord, type PaperQuoteInput,
} from "../src/index.js";
import { fillFixture, orderFixture } from "./fixtures/ledger.synthetic.js";

const fixture = {
  synthetic: true,
  seed: 42,
  startMs: 1_000,
  assets: ["synthetic-base", "synthetic-other"],
  liveId: "live:account:synthetic" as PaperAccountId,
  missingId: "paper:account:synthetic-missing" as PaperAccountId,
} as const;
const delayMs = referenceDisclosure(fixture.seed).latencyModel.delayMs;

type Refusal = readonly [type: "ledger" | "records", code: string, message: string];
const badAccount: Refusal = ["ledger", "invalid-input", "Expected a paper account id"];
const unknownAccount: Refusal = ["ledger", "unknown-account", "Unknown paper account"];
const retiredAccount: Refusal = ["ledger", "retired-account", "Paper account was retired by reset"];
const staleLedger: Refusal = ["ledger", "invalid-input", "Paper event time must not precede existing account history"];
const duplicateOrder: Refusal = ["ledger", "duplicate-id", "Duplicate paper order id"];
const duplicateFill: Refusal = ["ledger", "duplicate-id", "Duplicate paper fill id"];
const unknownOrder: Refusal = ["ledger", "unknown-order", "No paper order with that id in this account"];
const alreadyFilled: Refusal = ["ledger", "fill-already-recorded", "Paper order already has a fill"];
const mismatch: Refusal = ["ledger", "fill-order-mismatch", "Paper fill does not match the registered full order"];
const insufficient: Refusal = ["ledger", "insufficient-paper-balance", "Insufficient fictional paper balance"];
const staleRecords: Refusal = ["records", "invalid-input", "Paper event time must not precede local history"];
const badOrder: Refusal = ["records", "invalid-input", "Expected a paper order id"];
const unknownRecord: Refusal = ["records", "unknown-order", "No paper order with that id in this account"];
const terminal: Refusal = ["records", "terminal-order", "Paper order is not open"];
const badLimit: Refusal = ["records", "invalid-input", "Invalid paper history limit"];
const badCursor: Refusal = ["records", "invalid-cursor", "Invalid paper history cursor"];

/** Runs a call and reports its value or its exact refusal: class, code, message and disclosure. */
function outcome<T>(call: () => T): { readonly value: T } | { readonly refusal: Refusal } {
  try {
    return { value: call() };
  } catch (error) {
    if (!(error instanceof PaperLedgerError) && !(error instanceof PaperRecordsError)) throw error;
    assert.equal(error.mode, "paper");
    assert.deepEqual(error.disclosure, referenceDisclosure(fixture.seed));
    return { refusal: [error instanceof PaperLedgerError ? "ledger" : "records", error.code, error.message] };
  }
}

function refuses(call: () => unknown, expected: Refusal, label?: string): void {
  assert.deepEqual(outcome(call), { refusal: expected }, label);
}

/** Small seeded generator (mulberry32): the same run every time, whatever the clock says. */
function generator(seed: number): (bound: number) => number {
  let state = seed;
  return bound => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) % bound;
  };
}

/** Overwrites every scalar in a returned value, however deep, so any alias into the ledger would show. */
function scramble(value: unknown, seen = new Set<unknown>()): void {
  if (typeof value !== "object" || value === null || seen.has(value)) return;
  seen.add(value);
  for (const [key, item] of Object.entries(value)) {
    scramble(item, seen);
    if (typeof item !== "object" || item === null) Object.assign(value, { [key]: "scrambled" });
  }
  if (Array.isArray(value)) value.length = 0;
}

function lastAt(snapshot: PaperLedgerSnapshot): number {
  return snapshot.receipts.at(-1)!.atMs;
}

function heldUnits(snapshot: PaperLedgerSnapshot, baseAssetId: string): bigint {
  return snapshot.balance.baseBalances.find(entry => entry.baseAssetId === baseAssetId)?.baseUnits ?? 0n;
}

/** The snapshot-only rules that the first gate of every ledger write must reproduce. */
function gateRefusal(snapshot: PaperLedgerSnapshot, atMs: number): Refusal | null {
  if (snapshot.status !== "active") return retiredAccount;
  return atMs < lastAt(snapshot) ? staleLedger : null;
}

function orderRefusal(all: readonly PaperLedgerSnapshot[], order: PaperOrder): Refusal | null {
  const own = all.find(snapshot => snapshot.account.id === order.accountId)!;
  return gateRefusal(own, order.createdAtMs) ??
    (all.some(snapshot => snapshot.orders.some(row => row.id === order.id)) ? duplicateOrder : null);
}

function fillRefusal(all: readonly PaperLedgerSnapshot[], fill: PaperFill): Refusal | null {
  const own = all.find(snapshot => snapshot.account.id === fill.accountId)!;
  const gate = gateRefusal(own, fill.filledAtMs);
  if (gate) return gate;
  if (all.some(snapshot => snapshot.fills.some(row => row.id === fill.id))) return duplicateFill;
  const order = own.orders.find(row => row.id === fill.orderId);
  if (!order) return unknownOrder;
  if (own.fills.some(row => row.orderId === order.id)) return alreadyFilled;
  if (fill.quoteRequestId !== order.quoteRequestId || fill.side !== order.side ||
      fill.baseAssetId !== order.baseAssetId || fill.baseUnits !== order.baseUnits ||
      fill.filledAtMs < order.createdAtMs + delayMs) return mismatch;
  const short = fill.side === "buy" ? own.balance.quoteUnits < fill.quoteUnits
    : heldUnits(own, fill.baseAssetId) < fill.baseUnits;
  return short ? insufficient : null;
}

test("a seeded ledger run accepts and refuses exactly what a full snapshot of each account implies", () => {
  const pick = generator(20_031);
  const ledger = new PaperLedger(fixture.seed);
  let current = ledger.createAccount("synthetic-parity-first", fixture.startMs);
  const second = ledger.createAccount("synthetic-parity-second", fixture.startMs);
  const accounts: PaperAccount[] = [current, second];
  const seen = new Map<string, number>();
  const count = (kind: string) => seen.set(kind, (seen.get(kind) ?? 0) + 1);
  let now: number = fixture.startMs;

  for (let step = 0; step < 900; step++) {
    const before = accounts.map(account => ledger.snapshot(account.id));
    const account = pick(4) === 0 ? accounts[pick(accounts.length)]! : current;
    const own = before.find(snapshot => snapshot.account.id === account.id)!;
    now += pick(40);
    const atMs = pick(12) === 0 ? Math.max(0, lastAt(own) - 1) : now;
    let result: ReturnType<typeof outcome>;
    let expected: Refusal | null;
    let kind: string;
    if (step === 300 || step === 600) {
      kind = "reset";
      expected = gateRefusal(before.find(snapshot => snapshot.account.id === current.id)!, now);
      const previous = current;
      result = outcome(() => ledger.resetAccount(previous.id, now));
      assert.ok("value" in result);
      current = result.value as PaperAccount;
      assert.equal(current.creatorId, previous.creatorId, "a reset keeps the creator the snapshot names");
      assert.equal(current.resetFrom, previous.id);
      accounts.push(current);
    } else if (pick(5) < 2) {
      kind = "order";
      const known = before.flatMap(snapshot => snapshot.orders);
      const reused = known.length > 0 && pick(8) === 0 ? known[pick(known.length)]!.id : undefined;
      const order = orderFixture(account, `parity-${step}`, {
        ...(reused === undefined ? {} : { id: reused }), createdAtMs: atMs,
        side: pick(3) === 0 ? "sell" : "buy", baseAssetId: fixture.assets[pick(2)]!, baseUnits: BigInt(1 + pick(20)),
      });
      expected = orderRefusal(before, order);
      result = outcome(() => ledger.registerOrder(order));
    } else {
      kind = "fill";
      const filled = new Set(own.fills.map(fill => fill.orderId));
      const waiting = own.orders.filter(order => !filled.has(order.id));
      const foreign = before.flatMap(snapshot => snapshot.orders);
      const pool = waiting.length > 0 && pick(6) !== 0 ? waiting : foreign;
      const order = pool.length > 0 ? pool[pick(pool.length)]! : orderFixture(account, `never-${step}`);
      const known = before.flatMap(snapshot => snapshot.fills);
      const fill = fillFixture(order, {
        accountId: account.id, id: `paper:fill:parity-${step}`,
        filledAtMs: atMs === now ? Math.max(now, order.createdAtMs + delayMs - (pick(10) === 0 ? 1 : 0)) : atMs,
        // The exact balance, one unit more, or a small amount; never zero, which is malformed input.
        quoteUnits: pick(7) === 0 ? own.balance.quoteUnits + BigInt(pick(2)) || 1n : BigInt(1 + pick(900)),
        ...(known.length > 0 && pick(10) === 0 ? { id: known[pick(known.length)]!.id } : {}),
        ...(pick(10) === 0 ? { baseUnits: order.baseUnits + 1n } : {}),
        ...(pick(12) === 0 ? { quoteRequestId: "synthetic-wrong-quote" } : {}),
      });
      expected = fillRefusal(before, fill);
      result = outcome(() => ledger.recordFill(fill));
      if (expected === null) now = Math.max(now, fill.filledAtMs);
    }

    count(expected === null ? `${kind}:ok` : `${kind}:${expected[1]}`);
    const after = accounts.map(row => ledger.snapshot(row.id));
    if (expected !== null) {
      assert.deepEqual(result, { refusal: expected }, `step ${step}`);
      assert.deepEqual(after, before, `step ${step} refused without a trace`);
    } else {
      assert.ok("value" in result, `step ${step} should be accepted`);
      if (kind !== "reset") {
        const next = after.find(snapshot => snapshot.account.id === account.id)!;
        assert.deepEqual(next.receipts, [...own.receipts, result.value], `step ${step} appends its one receipt`);
      }
    }
    for (const snapshot of after) {
      assert.deepEqual(ledger.activity(snapshot.account.id), { status: snapshot.status, lastAtMs: lastAt(snapshot) });
    }
  }

  // The run is only evidence if every branch was really taken.
  for (const kind of [
    "reset:ok", "order:ok", "order:retired-account", "order:invalid-input", "order:duplicate-id",
    "fill:ok", "fill:retired-account", "fill:invalid-input", "fill:duplicate-id", "fill:unknown-order",
    "fill:fill-already-recorded", "fill:fill-order-mismatch", "fill:insufficient-paper-balance",
  ]) assert.ok((seen.get(kind) ?? 0) > 0, `the seeded run never reached ${kind}`);
});

test("ledger refusals keep their exact precedence when one input breaks several rules at once", () => {
  const ledger = new PaperLedger(fixture.seed);
  const old = ledger.createAccount("synthetic-precedence", fixture.startMs);
  const account = ledger.resetAccount(old.id, 1_050);
  const other = ledger.createAccount("synthetic-precedence-other", fixture.startMs);
  const filled = orderFixture(account, "filled", { createdAtMs: 1_100 });
  const open = orderFixture(account, "open", { createdAtMs: 1_100 });
  const sell = orderFixture(account, "sell", { createdAtMs: 1_100, side: "sell", baseUnits: 11n });
  const elsewhere = orderFixture(other, "elsewhere", { createdAtMs: 1_100 });
  for (const order of [filled, open, sell, elsewhere]) ledger.registerOrder(order);
  const done = fillFixture(filled, { quoteUnits: 400_000n });
  ledger.recordFill(done);
  const at = done.filledAtMs;
  const accounts = [old, account, other];
  const before = accounts.map(row => ledger.snapshot(row.id));

  // Each row repairs only the fault that the row above was refused for.
  const orders: readonly (readonly [Refusal, Partial<PaperOrder>])[] = [
    [badAccount, { accountId: fixture.liveId, createdAtMs: 0 }],
    [unknownAccount, { accountId: fixture.missingId, createdAtMs: 0 }],
    [retiredAccount, { accountId: old.id, createdAtMs: 0 }],
    [staleLedger, { createdAtMs: at - 1 }],
    [duplicateOrder, { createdAtMs: at }],
    [duplicateOrder, { createdAtMs: at, id: elsewhere.id }],
  ];
  for (const [expected, change] of orders) refuses(() => ledger.registerOrder({ ...open, ...change }), expected);

  const worst: PaperFill = {
    ...done, orderId: elsewhere.id, baseUnits: 999n, quoteUnits: 600_001n, filledAtMs: 0,
  };
  const fills: readonly (readonly [Refusal, Partial<PaperFill>])[] = [
    [badAccount, { accountId: fixture.liveId }],
    [unknownAccount, { accountId: fixture.missingId }],
    [retiredAccount, { accountId: old.id }],
    [staleLedger, { filledAtMs: at - 1 }],
    [duplicateFill, { filledAtMs: at }],
    [unknownOrder, { filledAtMs: at, id: "paper:fill:fresh" }],
    [alreadyFilled, { filledAtMs: at, id: "paper:fill:fresh", orderId: filled.id }],
    [mismatch, { filledAtMs: at, id: "paper:fill:fresh", orderId: open.id }],
    [mismatch, { ...fillFixture(open), id: "paper:fill:fresh", quoteUnits: 600_001n, side: "sell", filledAtMs: at }],
    [insufficient, { ...fillFixture(open), id: "paper:fill:fresh", quoteUnits: 600_001n, filledAtMs: at }],
    [insufficient, { ...fillFixture(sell), id: "paper:fill:fresh", filledAtMs: at }],
  ];
  for (const [expected, change] of fills) refuses(() => ledger.recordFill({ ...worst, ...change }), expected);

  refuses(() => ledger.resetAccount(fixture.liveId, 0), badAccount);
  refuses(() => ledger.resetAccount(fixture.missingId, 0), unknownAccount);
  refuses(() => ledger.resetAccount(old.id, 0), retiredAccount);
  for (const time of [at - 1, Number.NaN, -1, 1.5]) refuses(() => ledger.resetAccount(account.id, time), staleLedger);
  refuses(() => ledger.activity(fixture.liveId), badAccount);
  refuses(() => ledger.activity(undefined as unknown as PaperAccountId), badAccount);
  refuses(() => ledger.activity(fixture.missingId), unknownAccount);
  assert.deepEqual(accounts.map(row => ledger.snapshot(row.id)), before, "no refusal leaves a trace");

  // One cent less is exactly affordable, which pins the boundary to the last unit.
  ledger.recordFill(fillFixture(open, { quoteUnits: 600_000n, filledAtMs: at }));
  assert.equal(ledger.snapshot(account.id).balance.quoteUnits, 0n);
  ledger.registerOrder(orderFixture(account, "exact-sell", { createdAtMs: at, side: "sell", baseUnits: 20n }));
  ledger.recordFill(fillFixture(orderFixture(account, "exact-sell", { createdAtMs: at, side: "sell", baseUnits: 20n })));
  assert.equal(heldUnits(ledger.snapshot(account.id), "synthetic-base"), 0n);
});

function intent(accountId: PaperAccountId, createdAtMs: number, overrides: Partial<PaperOrderIntent> = {}): PaperOrderIntent {
  return {
    mode: "paper", simulator: "reference-naive", accountId, kind: "market", side: "buy",
    baseAssetId: fixture.assets[0], baseUnits: 7n, quoteRequestId: "synthetic-parity-quote",
    createdAtMs, limitQuoteUnits: null, ...overrides,
  };
}

function quote(order: PaperOrderRecord, allInQuoteUnits: bigint, quotedAtMs: number): PaperQuoteInput {
  return {
    status: "observed",
    value: {
      mode: "paper", accountId: order.accountId, orderId: order.id, requestId: order.quoteRequestId,
      baseAssetId: order.baseAssetId, side: order.side, baseUnits: order.baseUnits, allInQuoteUnits, quotedAtMs,
    },
  };
}

test("a seeded records run of creates, fills, cancels, rejections and a reset matches its snapshot model", () => {
  const pick = generator(20_032);
  const records = new PaperRecords(fixture.seed);
  const simulator = new ReferenceSimulator(fixture.seed);
  let account = records.createAccount("synthetic-records-parity", fixture.startMs);
  const bystander = records.createAccount("synthetic-records-bystander", fixture.startMs);
  records.createOrder(intent(bystander.id, fixture.startMs));
  const untouched = [records.snapshot(bystander.id), records.allRecords(bystander.id)];
  let model: PaperOrderRecord[] = []; // newest first, as history reports it
  let now: number = fixture.startMs;
  const seen = new Map<string, number>();
  const count = (kind: string) => seen.set(kind, (seen.get(kind) ?? 0) + 1);
  const latest = () => Math.max(lastAt(records.snapshot(account.id)), ...model.map(row => row.updatedAtMs));
  const close = (row: PaperOrderRecord, status: "filled" | "rejected" | "cancelled", atMs: number,
    reason: string | null, fill: PaperFill | null = null): PaperOrderRecord => {
    const context = { mode: "paper", simulator: "reference-naive", disclosure: row.disclosure } as const;
    const next: PaperOrderRecord = {
      ...row, status, reason, updatedAtMs: atMs, fill: fill && { ...fill, ...context },
      transitions: [...row.transitions, { ...context, status, atMs, reason }],
    };
    model = model.map(item => item.id === row.id ? next : item);
    return next;
  };

  for (let step = 0; step < 500; step++) {
    const before = records.snapshot(account.id);
    const floor = latest();
    now = Math.max(now, floor) + pick(30);
    const target = model.length > 0 ? model[pick(Math.min(model.length, 6))] : undefined;
    const action = step === 250 ? 9 : pick(9);
    if (action === 9) {
      refuses(() => records.reset(account.id, floor - 1), staleRecords);
      const result = records.reset(account.id, now);
      for (const row of model) if (row.status === "open") close(row, "cancelled", now, "account-reset");
      assert.deepEqual(result.archive.records, model);
      assert.deepEqual(result.archive.snapshot, records.snapshot(account.id));
      assert.deepEqual(result.archive.snapshot.balance, before.balance);
      assert.deepEqual(records.allRecords(account.id), model, "a retired account stays readable");
      refuses(() => records.createOrder(intent(account.id, floor - 1)), retiredAccount);
      refuses(() => records.cancel(account.id, model[0]!.id, now), retiredAccount);
      refuses(() => records.simulate(account.id, model[0]!.id, { status: "unknown" }), retiredAccount);
      refuses(() => records.reset(account.id, floor - 1), retiredAccount);
      account = result.account;
      model = [];
      count("reset");
    } else if (action < 4 || target === undefined) {
      if (floor > fixture.startMs && pick(6) === 0) {
        refuses(() => records.createOrder(intent(account.id, floor - 1)), staleRecords);
        count("stale-create");
        continue;
      }
      const limit = pick(5) === 0;
      const created = records.createOrder(intent(account.id, now, {
        side: pick(3) === 0 ? "sell" : "buy", baseAssetId: fixture.assets[pick(2)]!, baseUnits: BigInt(1 + pick(9)),
        kind: limit ? "limit" : "market", limitQuoteUnits: limit ? BigInt(1 + pick(50)) : null,
      }));
      assert.deepEqual([created.status, created.updatedAtMs, created.fill], ["open", now, null]);
      const recorded = records.snapshot(account.id).orders.at(-1)!;
      for (const key of Object.keys(recorded) as (keyof PaperOrder)[]) assert.deepEqual(created[key], recorded[key]);
      model.unshift(created);
      count("create");
    } else if (action === 4) {
      refuses(() => records.cancel(account.id, target.id, floor - 1), staleRecords);
      if (target.status !== "open") {
        refuses(() => records.cancel(account.id, target.id, now), terminal);
        count("terminal");
      } else {
        assert.deepEqual(records.cancel(account.id, target.id, now), close(target, "cancelled", now, "user-cancelled"));
        count("cancel");
      }
    } else if (target.status !== "open" || target.kind === "limit") {
      const expected: Refusal = target.status === "open"
        ? ["records", "limit-unavailable", "Limit orders are records only"] : terminal;
      refuses(() => records.simulate(account.id, target.id, quote(target, 1n, now)), expected);
      count(expected[1]);
    } else if (action === 5) {
      const timed = pick(2) === 0;
      const result = records.simulate(account.id, target.id, { status: "unknown" }, timed ? now : undefined);
      assert.deepEqual(result, close(target, "rejected", timed ? now : floor, "unknown-quote"));
      count(timed ? "rejected-at" : "rejected-latest");
    } else {
      const supplied = quote(target, pick(6) === 0 ? before.balance.quoteUnits + 1n : BigInt(1 + pick(5_000)), now);
      const candidate = simulator.simulate(target, supplied);
      assert.equal(candidate.status, "filled");
      if (candidate.status !== "filled") throw new Error("expected a candidate fill");
      const { fill } = candidate;
      const affordable = fill.side === "buy" ? before.balance.quoteUnits >= fill.quoteUnits
        : heldUnits(before, fill.baseAssetId) >= fill.baseUnits;
      const result = records.simulate(account.id, target.id, supplied);
      assert.deepEqual(result, affordable ? close(target, "filled", fill.filledAtMs, null, fill)
        : close(target, "rejected", fill.filledAtMs, "insufficient-paper-balance"));
      assert.deepEqual(records.snapshot(account.id).fills, affordable ? [...before.fills, fill] : before.fills);
      count(affordable ? `filled-${fill.side}` : `insufficient-${fill.side}`);
    }
    assert.deepEqual(records.allRecords(account.id), model, `step ${step}`);
    assert.deepEqual(records.history(account.id, { limit: 5 }).records, model.slice(0, 5));
    if (model[0]) assert.deepEqual(records.getOrder(account.id, model[0].id), model[0]);
    assert.deepEqual(records.snapshot(account.id).orders.map(row => row.id), model.map(row => row.id).reverse());
  }
  assert.deepEqual([records.snapshot(bystander.id), records.allRecords(bystander.id)], untouched);
  for (const kind of [
    "reset", "create", "stale-create", "cancel", "terminal-order", "terminal", "limit-unavailable", "rejected-at",
    "rejected-latest", "filled-buy", "filled-sell", "insufficient-buy", "insufficient-sell",
  ]) assert.ok((seen.get(kind) ?? 0) > 0, `the seeded run never reached ${kind}`);
});

test("record reads check the account first, then the order id, page limit and cursor in that order", () => {
  const records = new PaperRecords(fixture.seed);
  const account = records.createAccount("synthetic-read-order", fixture.startMs);
  const other = records.createAccount("synthetic-read-other", fixture.startMs);
  const order = records.createOrder(intent(account.id, 1_100));
  const badId = "live:order:synthetic" as PaperOrder["id"];
  for (const [id, expected] of [[fixture.liveId, badAccount], [fixture.missingId, unknownAccount]] as const) {
    refuses(() => records.getOrder(id, badId), expected);
    refuses(() => records.allRecords(id), expected);
    refuses(() => records.history(id, { limit: 0, cursor: "!" }), expected);
    refuses(() => records.createOrder(intent(id, 0)), expected);
    refuses(() => records.cancel(id, badId, 0), expected);
    refuses(() => records.simulate(id, badId, { status: "unknown" }, -1), expected);
    refuses(() => records.reset(id, 0), expected);
  }
  refuses(() => records.getOrder(account.id, badId), badOrder);
  refuses(() => records.getOrder(other.id, order.id), unknownRecord);
  refuses(() => records.history(account.id, { limit: 0, cursor: "!" }), badLimit);
  refuses(() => records.history(account.id, { limit: 1, cursor: "!" }), badCursor);
  // With no order yet, only the ledger's opening receipt bounds the first event.
  refuses(() => records.createOrder(intent(other.id, fixture.startMs - 1)), staleRecords);
  refuses(() => records.reset(other.id, fixture.startMs - 1), staleRecords);
  assert.deepEqual(records.allRecords(other.id), []);
  // A cancel leaves no ledger receipt, yet its time must bound the next event.
  records.cancel(account.id, order.id, 1_500);
  assert.equal(lastAt(records.snapshot(account.id)), 1_100);
  refuses(() => records.createOrder(intent(account.id, 1_499)), staleRecords);
  assert.equal(records.createOrder(intent(account.id, 1_500)).createdAtMs, 1_500);
});

function filledAccount(count: number): { readonly records: PaperRecords; readonly account: PaperAccount } {
  const records = new PaperRecords(fixture.seed);
  const account = records.createAccount("synthetic-pages", fixture.startMs);
  for (let index = 0; index < count; index++) {
    // Three orders share each timestamp, so ties have to stay in append order.
    records.createOrder(intent(account.id, fixture.startMs + Math.floor(index / 3), { quoteRequestId: `synthetic-page-${index}` }));
  }
  return { records, account };
}

test("cursor pages cover every order once at 0, 1, 50, 51 and 200 orders", () => {
  for (const total of [0, 1, 50, 51, 200]) {
    const { records, account } = filledAccount(total);
    const newestFirst = records.snapshot(account.id).orders.map(order => order.id).reverse();
    assert.equal(newestFirst.length, total);
    const everything = records.allRecords(account.id);
    assert.deepEqual(everything.map(row => row.id), newestFirst);
    for (const limit of [undefined, 1, 49, 50, 51, 200]) {
      const size = limit ?? 50;
      const sizes: number[] = [];
      const walked: PaperOrderRecord[] = [];
      let cursor: string | undefined;
      do {
        const page = records.history(account.id, {
          ...(limit === undefined ? {} : { limit }), ...(cursor === undefined ? {} : { cursor }),
        });
        assert.equal(page.mode, "paper");
        assert.equal(page.simulator, "reference-naive");
        assert.deepEqual(page.disclosure, account.disclosure);
        sizes.push(page.records.length);
        walked.push(...page.records);
        const expected = walked.length < total
          ? Buffer.from(JSON.stringify([1, "paper-orders", account.id, newestFirst[walked.length - 1]])).toString("base64url")
          : null;
        assert.equal(page.nextCursor, expected);
        cursor = page.nextCursor ?? undefined;
      } while (cursor !== undefined);
      assert.deepEqual(walked, everything, `${total} orders in pages of ${size}`);
      const full = Array.from({ length: Math.floor(total / size) }, () => size);
      assert.deepEqual(sizes, total % size > 0 || total === 0 ? [...full, total % size] : full);
    }
  }
});

test("scrambling any returned order, page, account, receipt or activity never changes a later read", () => {
  const { records, account } = filledAccount(4);
  const open = records.history(account.id).records;
  records.simulate(account.id, open[3]!.id, quote(open[3]!, 90n, 1_010));
  records.cancel(account.id, open[2]!.id, 1_300);
  const read = () => [records.snapshot(account.id), records.allRecords(account.id), records.history(account.id, { limit: 2 })];
  const before = read();
  scramble(account);
  const id = (before[0] as PaperLedgerSnapshot).account.id;
  const again = () => [records.snapshot(id), records.allRecords(id), records.history(id, { limit: 2 })];
  assert.deepEqual(again(), before);
  for (const value of [
    records.getOrder(id, open[3]!.id), records.getOrder(id, open[0]!.id), records.allRecords(id),
    records.history(id), records.history(id, { limit: 1 }), records.snapshot(id), ...again(),
  ]) {
    scramble(value);
    assert.deepEqual(again(), before);
  }
  const created = records.createOrder(intent(id, 1_400));
  const kept = structuredClone(created);
  scramble(created);
  assert.deepEqual(records.getOrder(id, kept.id), kept);
  const filled = records.simulate(id, kept.id, quote(kept, 3n, 1_400));
  const keptFill = structuredClone(filled);
  scramble(filled);
  assert.deepEqual(records.getOrder(id, kept.id), keptFill);
  const reset = records.reset(id, 2_000);
  const archived = structuredClone(reset.archive);
  scramble(reset);
  assert.deepEqual(records.archive(id), archived);
  assert.deepEqual(records.allRecords(id), archived.records);

  const ledger = new PaperLedger(fixture.seed);
  const first = ledger.createAccount("synthetic-detached", fixture.startMs);
  const firstId = first.id;
  const input = orderFixture(first, "detached");
  const fill = fillFixture(input);
  const receipts = [ledger.registerOrder(input), ledger.recordFill(fill)];
  const activity = ledger.activity(firstId);
  const journal = ledger.snapshot(firstId);
  assert.deepEqual(journal.receipts.slice(1), receipts);
  for (const value of [...receipts, activity, first]) scramble(value);
  Object.assign(input, { baseUnits: 1n });
  Object.assign(fill, { quoteUnits: 1n });
  assert.deepEqual(ledger.snapshot(firstId), journal);
  assert.deepEqual(ledger.activity(firstId), { status: "active", lastAtMs: lastAt(journal) });
  const next = ledger.resetAccount(firstId, 5_000);
  const nextId = next.id;
  scramble(next);
  assert.equal(ledger.snapshot(nextId).account.creatorId, "synthetic-detached");
  assert.equal(ledger.snapshot(nextId).balance.quoteAsset, PAPER_QUOTE_ASSET);
});

/** Largest number of distinct orders that any one structuredClone call copied while `call` ran. */
function mostOrdersCloned(t: TestContext, call: () => unknown): number {
  const original = globalThis.structuredClone;
  let most = 0;
  const probe = t.mock.method(globalThis, "structuredClone", ((value: unknown) => {
    const ids = new Set<string>();
    const walk = (item: unknown): void => {
      if (typeof item === "string" && item.startsWith("paper:order:")) ids.add(item);
      else if (typeof item === "object" && item !== null) Object.values(item).forEach(walk);
    };
    walk(value);
    most = Math.max(most, ids.size);
    return original(value);
  }) as typeof structuredClone);
  try {
    call();
  } finally {
    probe.mock.restore();
  }
  return most;
}

test("writes and single reads clone one order, and a page clones only itself, whatever the history length", t => {
  for (const total of [3, 120]) {
    const { records, account } = filledAccount(total);
    const oldest = records.allRecords(account.id).at(-1)!;
    let created: PaperOrderRecord | undefined;
    assert.equal(mostOrdersCloned(t, () => { created = records.createOrder(intent(account.id, 2_000)); }), 1);
    assert.equal(mostOrdersCloned(t, () => records.getOrder(account.id, oldest.id)), 1);
    assert.equal(mostOrdersCloned(t, () => records.history(account.id, { limit: 2 })), 2);
    assert.equal(mostOrdersCloned(t, () => records.simulate(account.id, created!.id, quote(created!, 5n, 2_000))), 1);
    assert.equal(mostOrdersCloned(t, () => records.cancel(account.id, oldest.id, 3_000)), 1);
    // The probe does see a whole-history copy where the contract still promises one.
    assert.equal(mostOrdersCloned(t, () => records.snapshot(account.id)), total + 1);
    assert.equal(mostOrdersCloned(t, () => records.allRecords(account.id)), total + 1);
  }
  const ledger = new PaperLedger(fixture.seed);
  const account = ledger.createAccount("synthetic-clone-count", fixture.startMs);
  ledger.registerOrder(orderFixture(account, "one"));
  assert.equal(mostOrdersCloned(t, () => ledger.registerOrder(orderFixture(account, "two"))), 1);
  assert.equal(mostOrdersCloned(t, () => ledger.activity(account.id)), 0);
  assert.equal(mostOrdersCloned(t, () => ledger.resetAccount(account.id, 9_000)), 0);
});
