import assert from "node:assert/strict";
import test from "node:test";
import fc from "fast-check";
import {
  evaluatePaperTrigger, PaperLedger, PaperLedgerError, referenceDisclosure,
  type PaperAccountId, type PaperFill, type PaperFillId, type PaperOrder, type PaperOrderId,
  type PaperPriceObservation, type PaperTriggerCoverage, type PaperTriggerOrder, type PaperTriggerPolicy,
} from "../src/index.js";
import { checkOrder } from "../src/validation.js";
import { fillFixture, ledgerFixture, orderFixture } from "./fixtures/ledger.synthetic.js";

// Offline synthetic inputs only: no clock, network or file reads.
const SEED = ledgerFixture.seed;
const CREATED = 1_000;
const UNKNOWN = { status: "unknown" } as const;
const UNAVAILABLE = { status: "unavailable", reason: "synthetic feed down" } as const;

/** A sell stop at 5 cents per unit: 6 cents never fires it, 4 cents would. */
function stopOrder(createdAtMs = CREATED): PaperTriggerOrder {
  return {
    mode: "paper", disclosure: referenceDisclosure(SEED), id: "paper:order:coverage", accountId: "paper:account:coverage",
    baseAssetId: ledgerFixture.baseAssetId, side: "sell", baseUnits: 10n, quoteRequestId: "synthetic-coverage",
    createdAtMs, trigger: { kind: "stop", quoteUnits: 50n },
  };
}

function at(observedAtMs: number, quoteUnits = 6n): PaperPriceObservation {
  return {
    status: "observed",
    value: { baseAssetId: ledgerFixture.baseAssetId, baseUnits: 1n, quoteUnits, observedAtMs, source: "synthetic-feed" },
  };
}

function coverage(
  series: readonly PaperPriceObservation[], policy: PaperTriggerPolicy, createdAtMs = CREATED,
): PaperTriggerCoverage & { readonly reason: "not-crossed" | "stale-price" } {
  const result = evaluatePaperTrigger(stopOrder(createdAtMs), series, policy);
  assert.ok(result.status === "waiting" || (result.status === "undecided" && result.reason === "stale-price"), result.status);
  return result;
}

function undecidedReason(series: readonly PaperPriceObservation[], createdAtMs = CREATED): string {
  const result = evaluatePaperTrigger(stopOrder(createdAtMs), series, { atMs: createdAtMs + 1_000, maxObservationAgeMs: 500 });
  assert.equal(result.status, "undecided");
  assert.equal("longestGapMs" in result, false, "no coverage is claimed without a usable price");
  return result.reason;
}

test("the silence after the latest observation counts as a gap, fresh or stale", () => {
  const series = [at(1_100), at(1_200)];
  const fresh = coverage(series, { atMs: 1_700, maxObservationAgeMs: 500 });
  assert.deepEqual([fresh.reason, fresh.lastObservedAtMs, fresh.longestGapMs], ["not-crossed", 1_200, 500]);
  const stale = coverage(series, { atMs: 1_701, maxObservationAgeMs: 500 });
  assert.deepEqual([stale.reason, stale.lastObservedAtMs, stale.longestGapMs], ["stale-price", 1_200, 501]);
  // A missing reading after the latest price carries no time, so it cannot shorten the silence.
  const missing = coverage([...series, UNKNOWN, UNAVAILABLE], { atMs: 1_700, maxObservationAgeMs: 500 });
  assert.deepEqual([missing.longestGapMs, missing.missingSinceLastObservation], [500, 2]);
});

test("the longest gap may be the first, a middle or the last one", () => {
  const policy = { atMs: 1_900, maxObservationAgeMs: 900 };
  assert.equal(coverage([at(1_700), at(1_800)], policy).longestGapMs, 700);
  assert.equal(coverage([at(1_100), at(1_600), at(1_700)], policy).longestGapMs, 500);
  assert.equal(coverage([at(1_100), at(1_200)], policy).longestGapMs, 700);
  // A price from before creation neither opens nor closes a gap.
  assert.equal(coverage([at(10), at(1_800)], policy).longestGapMs, 800);
  assert.equal(coverage([at(10), at(CREATED)], policy).longestGapMs, 900);
});

test("gap edges stay exact at zero and the largest safe time", () => {
  assert.equal(coverage([at(CREATED)], { atMs: CREATED, maxObservationAgeMs: 1 }).longestGapMs, 0);
  assert.equal(coverage([at(CREATED), at(CREATED + 1)], { atMs: CREATED + 1, maxObservationAgeMs: 1 }).longestGapMs, 1);
  const last = Number.MAX_SAFE_INTEGER;
  const whole = coverage([at(0)], { atMs: last, maxObservationAgeMs: last }, 0);
  assert.deepEqual([whole.reason, whole.longestGapMs], ["not-crossed", last]);
});

test("without a usable price the reason ignores entries proven to predate the order", () => {
  // Below the trigger, so either price would have fired if it had counted.
  const early = at(CREATED - 2, 4n);
  const before = at(CREATED - 1, 4n);
  const cases: readonly (readonly [string, readonly PaperPriceObservation[]])[] = [
    ["no-price", [UNKNOWN, before]],
    ["no-price", [UNAVAILABLE, before]],
    ["no-price", [UNAVAILABLE, early, UNKNOWN, before]],
    ["unknown-price", [UNAVAILABLE, before, UNKNOWN]],
    ["unavailable-price", [UNKNOWN, before, UNAVAILABLE]],
    ["unavailable-price", [before, UNAVAILABLE, UNKNOWN]],
    ["unknown-price", [early, UNAVAILABLE, before, UNKNOWN]],
    // Nothing proves these predate the order, so they still count.
    ["unknown-price", [UNKNOWN]],
    ["unavailable-price", [UNKNOWN, UNAVAILABLE]],
    ["no-price", []],
  ];
  for (const [index, [reason, series]] of cases.entries()) assert.equal(undecidedReason(series), reason, `case ${index}`);
  // An order created at time zero has no earlier moment to be proven against.
  assert.equal(undecidedReason([UNAVAILABLE], 0), "unavailable-price");
});

test("an entry that predates the order is still validated", () => {
  const blank = { status: "unavailable", reason: " " } as const;
  const result = evaluatePaperTrigger(stopOrder(), [blank, at(CREATED - 1)], { atMs: 2_000, maxObservationAgeMs: 500 });
  assert.deepEqual([result.status, "position" in result && result.position], ["refused", 0]);
});

test("coverage and reasons match a millisecond walk over generated series", () => {
  const seen = new Set<string>();
  fc.assert(fc.property(
    fc.array(fc.oneof(
      fc.integer({ min: 1, max: 12 }), fc.constantFrom<"unknown" | "unavailable">("unknown", "unavailable"),
    ), { maxLength: 10 }),
    fc.nat({ max: 40 }), fc.nat({ max: 15 }), fc.integer({ min: 1, max: 20 }),
    (steps, created, tail, maxObservationAgeMs) => {
      const series: PaperPriceObservation[] = [];
      const times = new Set<number>();
      let now = 0;
      for (const step of steps) {
        if (typeof step !== "number") { series.push(step === "unknown" ? UNKNOWN : UNAVAILABLE); continue; }
        now += step;
        times.add(now);
        series.push(at(now));
      }
      const atMs = Math.max(now, created) + tail;
      const result = evaluatePaperTrigger(stopOrder(created), series, { atMs, maxObservationAgeMs });

      // Walk every millisecond since creation; only an observation ends the silence.
      let silence = 0;
      let longest = 0;
      let latest = -1;
      for (let ms = created; ms <= atMs; ms += 1) {
        if (ms > created) silence += 1;
        longest = Math.max(longest, silence);
        if (times.has(ms)) { silence = 0; latest = ms; }
      }
      const proof = series.map(entry => entry.status === "observed" && entry.value.observedAtMs < created).lastIndexOf(true);
      const counted = series.slice(proof + 1).map(entry => entry.status);
      const unknown = counted.filter(status => status === "unknown").length;
      const unavailable = counted.filter(status => status === "unavailable").length;
      const expected = latest >= 0
        ? {
          status: silence <= maxObservationAgeMs ? "waiting" : "undecided",
          reason: silence <= maxObservationAgeMs ? "not-crossed" : "stale-price",
          lastObservedAtMs: latest, longestGapMs: longest, unknownEntries: unknown, unavailableEntries: unavailable,
          missingSinceLastObservation: counted.length - 1 - counted.lastIndexOf("observed"),
        }
        : { status: "undecided", reason: unavailable > 0 ? "unavailable-price" : unknown > 0 ? "unknown-price" : "no-price" };
      const { mode, disclosure, accountId, orderId, atMs: evaluatedAt, ...answer } = result;
      assert.deepEqual(answer, expected);
      assert.deepEqual([mode, disclosure.seed, accountId, orderId, evaluatedAt],
        ["paper", SEED, "paper:account:coverage", "paper:order:coverage", atMs]);
      seen.add(expected.reason);
    },
  ), { seed: 37_019, numRuns: 1_000 });
  // The run is only evidence if every answer was really reached.
  assert.deepEqual([...seen].sort(), ["no-price", "not-crossed", "stale-price", "unavailable-price", "unknown-price"]);
});

/** Spellings of one id that the shared rule refuses. */
function badSpellings(id: string, prefix: string): readonly unknown[] {
  return [
    `${id} `, ` ${id}`, `${id}\n`, `\t${id}`, `${id}\u00a0`, `${id}\u2028`, `${id}\ufeff`, `${id}\u0000`, `${id}\u007f`,
    `${prefix}a\u001fb`, prefix, `${prefix} `, `live:${id}`, id.toUpperCase(), "", null, undefined, 7, [id], new String(id),
  ];
}

function refusesInput(call: () => unknown, message: string, label: string): void {
  assert.throws(call, (error: unknown) => {
    assert.ok(error instanceof PaperLedgerError, label);
    assert.deepEqual([error.code, error.message], ["invalid-input", message], label);
    assert.deepEqual(error.disclosure, referenceDisclosure(SEED), label);
    return true;
  }, label);
}

function setup() {
  const ledger = new PaperLedger(SEED);
  return { ledger, account: ledger.createAccount(ledgerFixture.creatorId, ledgerFixture.openedAtMs) };
}

test("every ledger method refuses a malformed account id without a trace", () => {
  const { ledger, account } = setup();
  const order = orderFixture(account);
  ledger.registerOrder(order);
  const before = ledger.snapshot(account.id);
  for (const [index, raw] of badSpellings(account.id, "paper:account:").entries()) {
    const accountId = raw as PaperAccountId; // Malformed runtime input, as an untyped host could pass it.
    const calls: readonly (readonly [string, () => unknown])[] = [
      ["snapshot", () => ledger.snapshot(accountId)],
      ["getAccount", () => ledger.getAccount(accountId)],
      ["activity", () => ledger.activity(accountId)],
      ["refill", () => ledger.refill(accountId)],
      ["resetAccount", () => ledger.resetAccount(accountId, 2_000)],
      ["registerOrder", () => ledger.registerOrder(orderFixture(account, "next", { accountId }))],
      ["recordFill", () => ledger.recordFill(fillFixture(order, { accountId }))],
    ];
    for (const [name, call] of calls) refusesInput(call, "Expected a paper account id", `${name}, spelling ${index}`);
  }
  assert.deepEqual(ledger.snapshot(account.id), before);
});

test("malformed order and fill ids are refused without a trace", () => {
  const { ledger, account } = setup();
  const order = orderFixture(account);
  ledger.registerOrder(order);
  const fill = fillFixture(order, { id: "paper:fill:buy" });
  const before = ledger.snapshot(account.id);
  for (const [index, raw] of badSpellings(order.id, "paper:order:").entries()) {
    const id = raw as PaperOrderId;
    refusesInput(() => ledger.registerOrder({ ...order, id }), "Invalid paper order", `order id ${index}`);
    refusesInput(() => ledger.recordFill({ ...fill, orderId: id }), "Invalid paper fill", `fill order id ${index}`);
  }
  for (const [index, raw] of badSpellings(fill.id, "paper:fill:").entries()) {
    refusesInput(() => ledger.recordFill({ ...fill, id: raw as PaperFillId }), "Invalid paper fill", `fill id ${index}`);
  }
  assert.deepEqual(ledger.snapshot(account.id), before);
  // The clean spelling still works once, so a refusal reserves nothing.
  ledger.recordFill(fill);
  assert.throws(() => ledger.recordFill(fill), { code: "duplicate-id" });
  assert.throws(() => ledger.registerOrder({ ...order, createdAtMs: fill.filledAtMs }), { code: "duplicate-id" });
});

test("tails that the shared rule accepts are stored exactly as given", () => {
  const { ledger, account } = setup();
  // Interior spaces, C1 controls, zero-width and surrogate code units stay part of the tail.
  const tails = ["a b", "a\u0085b", "a\u200bb", "\ud800", "caf\u00e9", "cafe\u0301", "a:b/c"];
  const orders: PaperOrder[] = [];
  const fills: PaperFill[] = [];
  for (const tail of tails) orders.push(orderFixture(account, tail));
  for (const order of orders) ledger.registerOrder(order);
  for (const [index, order] of orders.entries()) fills.push(fillFixture(order, { id: `paper:fill:${tails[index]!}` }));
  for (const fill of fills) ledger.recordFill(fill);
  const { orders: storedOrders, fills: storedFills } = ledger.snapshot(account.id);
  assert.deepEqual([storedOrders, storedFills], [orders, fills]);
});

test("ledger and trigger evaluation accept the same order ids, and receipt fills are recordable", () => {
  const pieces = fc.constantFrom("a", "B", "7", ":", "-", " ", "\t", "\n", "\u0000", "\u007f", "\u00a0", "\ufeff", "\u200b", "\ud800");
  const counts = { accepted: 0, refused: 0 };
  fc.assert(fc.property(
    fc.constantFrom("paper:order:", "paper:order", "live:order:", " paper:order:"),
    fc.array(pieces, { maxLength: 4 }), (prefix, tail) => {
      const { ledger, account } = setup();
      const id = `${prefix}${tail.join("")}` as PaperOrderId;
      const order: PaperTriggerOrder = {
        ...orderFixture(account, "shared", { id }), trigger: { kind: "limit", quoteUnits: 50n },
      };
      let shared = true;
      try { checkOrder(order, SEED); } catch { shared = false; }
      if (!shared) {
        counts.refused += 1;
        refusesInput(() => ledger.registerOrder(order), "Invalid paper order", JSON.stringify(id));
        return;
      }
      counts.accepted += 1;
      const evaluated = evaluatePaperTrigger(order, [at(order.createdAtMs, 4n)], {
        atMs: order.createdAtMs, maxObservationAgeMs: 1,
      });
      assert.equal(evaluated.status, "triggered");
      ledger.registerOrder(order);
      ledger.recordFill(evaluated.receipt.fill);
      const stored = ledger.snapshot(account.id);
      assert.deepEqual(stored.fills, [evaluated.receipt.fill]);
      assert.equal(stored.orders[0]!.id, id);
      assert.equal(stored.balance.quoteUnits, ledgerFixture.foundingAllocationUnits - 40n);
    },
  ), { seed: 37_020, numRuns: 400 });
  assert.ok(counts.accepted > 25 && counts.refused > 25, JSON.stringify(counts));
});
