import assert from "node:assert/strict";
import test from "node:test";
import fc from "fast-check";
import {
  PaperLedger, PaperLedgerError, referenceDisclosure, PAPER_QUOTE_ASSET,
  type PaperAccount, type PaperAccountId, type PaperFill, type PaperLedgerSnapshot,
  type PaperOrder, type PaperResult,
} from "../src/index.js";
import { fillFixture, orderFixture } from "./fixtures/ledger.synthetic.js";

const fixtures = {
  synthetic: true,
  creator: "synthetic-model-creator",
  otherCreator: "synthetic-second-creator",
  quoteUnits: 1n,
  baseUnits: 1n,
} as const;
const seeds = fc.integer({ min: 0, max: 0xffff_ffff });
const times = fc.nat({ max: 100_000 });
const actions = ["order", "fill", "reset", "refill", "repeat-opening", "stale-order", "stale-reset", "replay-order", "replay-fill"] as const;

function expectCode(code: PaperLedgerError["code"], seed: number) {
  return (error: unknown): boolean => error instanceof PaperLedgerError &&
    error.code === code &&
    (assert.deepEqual(error.disclosure, referenceDisclosure(seed)), true);
}

function assertDisclosed(value: PaperResult, seed: number): void {
  assert.equal(value.mode, "paper");
  assert.equal(value.disclosure.model, "reference-naive");
  assert.equal(value.disclosure.verification, "not-verified");
  assert.deepEqual(value.disclosure, referenceDisclosure(seed));
}

function assertSnapshot(snapshot: PaperLedgerSnapshot, seed: number): void {
  for (const value of [
    snapshot, snapshot.account, snapshot.balance, ...snapshot.orders, ...snapshot.fills, ...snapshot.receipts,
  ]) assertDisclosed(value, seed);
  for (const receipt of snapshot.receipts) {
    assert.equal(receipt.accountId, snapshot.account.id);
    assert.match(receipt.id, /^paper:receipt:/);
    if (receipt.kind === "founding-allocation") assertDisclosed(receipt.account, seed);
    if (receipt.kind === "order-recorded") assertDisclosed(receipt.order, seed);
    if (receipt.kind === "fill-recorded") assertDisclosed(receipt.fill, seed);
  }
  assert.equal(new Set(snapshot.receipts.map(receipt => receipt.id)).size, snapshot.receipts.length);
  assert.equal(snapshot.receipts[0]?.kind, "founding-allocation");
  assert.deepEqual(snapshot.receipts.flatMap(r => r.kind === "order-recorded" ? [r.order] : []), snapshot.orders);
  assert.deepEqual(snapshot.receipts.flatMap(r => r.kind === "fill-recorded" ? [r.fill] : []), snapshot.fills);
}

test("paper ledger models appended orders, fills, resets and rejected retries against retained local history", () => {
  fc.assert(fc.property(
    seeds, times, fc.array(fc.constantFrom(...actions), { minLength: 1, maxLength: 30 }),
    (seed, opening, steps) => {
      const ledger = new PaperLedger(seed);
      let current = ledger.createAccount(fixtures.creator, opening + 1);
      const second = ledger.createAccount(fixtures.otherCreator, opening);
      const secondBefore = ledger.snapshot(second.id);
      const retired = new Map<PaperAccountId, PaperLedgerSnapshot>();
      const ids = new Set<PaperAccountId>([current.id, second.id]);
      let time = opening + 1;
      let orders: PaperOrder[] = [];
      let fills: PaperFill[] = [];
      let knownLength = 1;
      for (let step = 0; step < steps.length; step++) {
        const before = ledger.snapshot(current.id);
        const order = orderFixture(current, `synthetic-${step}`, { createdAtMs: time, baseUnits: fixtures.baseUnits });
        const action = steps[step]!;
        switch (action) {
          case "order":
            ledger.registerOrder(order);
            orders.push(order);
            ++knownLength;
            assert.deepEqual(ledger.snapshot(current.id).balance, before.balance);
            break;
          case "fill": {
            const pending = orders.find(candidate => !fills.some(fill => fill.orderId === candidate.id));
            if (pending === undefined) {
              assert.throws(() => ledger.recordFill(fillFixture(order, {
                quoteUnits: fixtures.quoteUnits,
                filledAtMs: time + current.disclosure.latencyModel.delayMs,
              })), expectCode("unknown-order", seed));
              assert.deepEqual(ledger.snapshot(current.id), before);
              break;
            }
            time += current.disclosure.latencyModel.delayMs;
            const fill = fillFixture(pending, { quoteUnits: fixtures.quoteUnits, filledAtMs: time });
            ledger.recordFill(fill);
            fills.push(fill);
            ++knownLength;
            break;
          }
          case "reset": {
            const previous = current;
            current = ledger.resetAccount(previous.id, time);
            assert.equal(current.resetFrom, previous.id);
            assert.equal(current.creatorId, previous.creatorId);
            assert.equal(ids.has(current.id), false);
            ids.add(current.id);
            const after = ledger.snapshot(previous.id);
            assert.equal(after.status, "retired");
            assert.deepEqual(after.receipts.slice(0, -1), before.receipts);
            assert.deepEqual(after.balance, before.balance);
            assert.deepEqual(after.orders, orders);
            assert.deepEqual(after.fills, fills);
            const reset = after.receipts.at(-1)!;
            assert.equal(reset.kind, "reset");
            assert.equal(reset.nextAccountId, current.id);
            assertSnapshot(after, seed);
            assert.throws(() => ledger.resetAccount(previous.id, time), expectCode("retired-account", seed));
            retired.set(previous.id, after);
            orders = [];
            fills = [];
            knownLength = 1;
            break;
          }
          case "refill":
            assert.equal(ledger.refill(current.id).status, "denied");
            assert.deepEqual(ledger.snapshot(current.id), before);
            break;
          case "repeat-opening":
            assert.throws(() => ledger.createAccount(fixtures.creator, time), expectCode("existing-account", seed));
            assert.deepEqual(ledger.snapshot(current.id), before);
            break;
          case "stale-order":
            assert.throws(() => ledger.registerOrder({ ...order, createdAtMs: time - 1 }), expectCode("invalid-input", seed));
            assert.deepEqual(ledger.snapshot(current.id), before);
            break;
          case "stale-reset":
            assert.throws(() => ledger.resetAccount(current.id, time - 1), expectCode("invalid-input", seed));
            assert.deepEqual(ledger.snapshot(current.id), before);
            break;
          case "replay-order": {
            const prior = orders[0];
            if (prior) assert.throws(() => ledger.registerOrder({ ...prior, createdAtMs: time }), expectCode("duplicate-id", seed));
            assert.deepEqual(ledger.snapshot(current.id), before);
            break;
          }
          case "replay-fill": {
            const prior = fills[0];
            if (prior) assert.throws(() => ledger.recordFill({ ...prior, filledAtMs: time }), expectCode("duplicate-id", seed));
            assert.deepEqual(ledger.snapshot(current.id), before);
            break;
          }
        }
        const active = ledger.snapshot(current.id);
        assert.equal(active.status, "active");
        assert.deepEqual(active.orders, orders);
        assert.deepEqual(active.fills, fills);
        assert.equal(active.receipts.length, knownLength);
        assert.deepEqual(ledger.getAccount(current.id), current);
        assertSnapshot(active, seed);
        assert.deepEqual(ledger.snapshot(second.id), secondBefore);
        for (const [id, snapshot] of retired) assert.deepEqual(ledger.snapshot(id), snapshot);
      }
    },
  ), { seed: 52021, numRuns: 200 });
});

test("paper ledger validates record kinds, namespaces, exact seed, chronology and unit representations", () => {
  fc.assert(fc.property(seeds, times, (seed, opening) => {
    const ledger = new PaperLedger(seed);
    for (const creator of ["", " ", "\u00a0", null, 1]) {
      assert.throws(() => ledger.createAccount(creator as string, opening), expectCode("invalid-input", seed));
    }
    const account = ledger.createAccount(fixtures.creator, opening);
    const initial = ledger.snapshot(account.id);
    const order = orderFixture(account, "synthetic-order", { createdAtMs: opening });
    assert.throws(() => ledger.getAccount("live:account:synthetic" as PaperAccountId), expectCode("invalid-input", seed));
    assert.throws(() => ledger.refill("paper:account:missing"), expectCode("unknown-account", seed));
    for (const bad of [
      { ...order, mode: "live" }, { ...order, mode: "demo" }, { ...order, mode: "event" },
      { ...order, disclosure: referenceDisclosure(seed === 0 ? 1 : seed - 1) },
      { ...order, id: "paper:order: " }, { ...order, baseAssetId: "" },
      { ...order, baseAssetId: PAPER_QUOTE_ASSET }, { ...order, quoteRequestId: " " },
      { ...order, baseUnits: 1 }, { ...order, baseUnits: -1n },
      { ...order, side: "unknown" }, { ...order, createdAtMs: -1 }, null,
    ]) {
      assert.throws(() => ledger.registerOrder(bad as PaperOrder), expectCode("invalid-input", seed));
      assert.deepEqual(ledger.snapshot(account.id), initial);
    }
    ledger.registerOrder(order);
    const pending = ledger.snapshot(account.id);
    const fill = fillFixture(order);
    for (const bad of [
      { ...fill, mode: "live" }, { ...fill, id: "paper:fill: " }, { ...fill, orderId: "live:order:synthetic" },
      { ...fill, baseAssetId: PAPER_QUOTE_ASSET }, { ...fill, baseAssetId: "" },
      { ...fill, quoteRequestId: " " }, { ...fill, side: "wrong" }, { ...fill, baseUnits: 1 },
      { ...fill, baseUnits: 0n }, { ...fill, quoteUnits: 1 }, { ...fill, quoteUnits: -1n },
      { ...fill, filledAtMs: Number.MAX_SAFE_INTEGER + 1 },
      null,
    ]) {
      assert.throws(() => ledger.recordFill(bad as PaperFill), expectCode("invalid-input", seed));
      assert.deepEqual(ledger.snapshot(account.id), pending);
    }
    assert.throws(() => ledger.recordFill({ ...fill, filledAtMs: opening }), expectCode("fill-order-mismatch", seed));
    assert.deepEqual(ledger.snapshot(account.id), pending);
    ledger.recordFill(fill);
    const recorded = ledger.snapshot(account.id);
    assert.throws(() => ledger.recordFill({ ...fill, id: "paper:fill:new-id" }), expectCode("fill-already-recorded", seed));
    assert.deepEqual(ledger.snapshot(account.id), recorded);
    assertSnapshot(recorded, seed);
  }), { seed: 52022, numRuns: 200 });
});

test("paper ledger keeps returned records and opaque unicode identity spellings detached across local instances", () => {
  fc.assert(fc.property(seeds, times, (seed, atMs) => {
    const ledger = new PaperLedger(seed);
    const independent = new PaperLedger(seed);
    const first = ledger.createAccount("synthetic-café", atMs);
    const second = ledger.createAccount("synthetic-cafe\u0301", atMs);
    const separate = independent.createAccount(first.creatorId, atMs);
    assert.notEqual(first.id, second.id);
    assert.notEqual(first.id, separate.id);
    const secondBefore = ledger.snapshot(second.id);
    assert.throws(() => independent.getAccount(first.id), expectCode("unknown-account", seed));
    assert.throws(() => ledger.getAccount(separate.id), expectCode("unknown-account", seed));
    const order = orderFixture(first, "unicode-é", { createdAtMs: atMs });
    const distinct = orderFixture(first, "unicode-e\u0301", { createdAtMs: atMs });
    const receipt = ledger.registerOrder(order);
    ledger.registerOrder(distinct);
    const fill = fillFixture(order);
    const fillReceipt = ledger.recordFill(fill);
    const before = ledger.snapshot(first.id);
    assert.deepEqual(before.orders, [order, distinct]);
    assert.deepEqual(before.fills, [fill]);
    assert.deepEqual(before.receipts.map(r => r.kind), ["founding-allocation", "order-recorded", "order-recorded", "fill-recorded"]);
    // Consumer edits of read snapshots, caller inputs and acknowledgements are not journal writes.
    Object.assign(ledger.getAccount(first.id), { creatorId: "synthetic-annotation" });
    Object.assign(first, { creatorId: "synthetic-annotation" });
    Object.assign(order, { baseAssetId: "annotated-asset" });
    Object.assign(fill, { quoteRequestId: "annotated" });
    if (receipt.kind === "order-recorded") Object.assign(receipt.order, { quoteRequestId: "annotated" });
    if (fillReceipt.kind === "fill-recorded") Object.assign(fillReceipt.fill, { baseAssetId: "annotated" });
    const copy = ledger.snapshot(first.id);
    Object.assign(copy.disclosure.latencyModel, { delayMs: -1 });
    Object.assign(copy.orders[0]!, { quoteRequestId: "annotated" });
    assert.deepEqual(ledger.snapshot(first.id), before);
    assert.deepEqual(ledger.snapshot(second.id), secondBefore);
    assertSnapshot(before, seed);
  }), { seed: 52023, numRuns: 200 });
});

test("competing callers of one memory-only paper ledger receive only one local acknowledgement per ID", async () => {
  await fc.assert(fc.asyncProperty(seeds, times, async (seed, atMs) => {
    const ledger = new PaperLedger(seed);
    // These promises share one synchronous owner, not a cross-process locking claim.
    const openings = await Promise.allSettled([0, 1].map(async () => ledger.createAccount(fixtures.creator, atMs)));
    const successful = openings.filter((result): result is PromiseFulfilledResult<PaperAccount> => result.status === "fulfilled");
    const refused = openings.find(result => result.status === "rejected");
    assert.equal(successful.length, 1);
    assert.equal(refused?.status, "rejected");
    assert.equal(expectCode("existing-account", seed)(refused.reason), true);
    const account = successful[0]!.value;
    const order = orderFixture(account, "competing-synthetic", { createdAtMs: atMs });
    const registrations = await Promise.allSettled([0, 1].map(async () => ledger.registerOrder(order)));
    assert.equal(registrations.filter(result => result.status === "fulfilled").length, 1);
    const duplicate = registrations.find(result => result.status === "rejected");
    assert.equal(duplicate?.status, "rejected");
    assert.equal(expectCode("duplicate-id", seed)(duplicate.reason), true);
    const fill = fillFixture(order);
    const recordings = await Promise.allSettled([0, 1].map(async () => ledger.recordFill(fill)));
    assert.equal(recordings.filter(result => result.status === "fulfilled").length, 1);
    const repeated = recordings.find(result => result.status === "rejected");
    assert.equal(repeated?.status, "rejected");
    assert.equal(expectCode("duplicate-id", seed)(repeated.reason), true);
    const before = ledger.snapshot(account.id);
    assert.equal(before.receipts.length, 3);
    assert.deepEqual(before.orders, [order]);
    assert.deepEqual(before.fills, [fill]);
    const resets = await Promise.allSettled([0, 1].map(async () => ledger.resetAccount(account.id, fill.filledAtMs)));
    assert.equal(resets.filter(result => result.status === "fulfilled").length, 1);
    const retired = resets.find(result => result.status === "rejected");
    assert.equal(retired?.status, "rejected");
    assert.equal(expectCode("retired-account", seed)(retired.reason), true);
    const after = ledger.snapshot(account.id);
    assert.equal(after.status, "retired");
    assert.deepEqual(after.receipts.slice(0, -1), before.receipts);
    assertSnapshot(after, seed);
  }), { seed: 52024, numRuns: 200 });
});
