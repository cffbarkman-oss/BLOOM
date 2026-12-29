import assert from "node:assert/strict";
import test from "node:test";
import {
  evaluatePaperTrigger, PaperLedgerError, paperPerformance, paperRank, PaperRecords, PaperRecordsError,
  ReferenceSimulator, referenceDisclosure, UnassignedLeaderboard,
  type PaperAccount, type PaperAccountId, type PaperExternalFlow, type PaperFill, type PaperOrder,
  type PaperOrderId, type PaperOrderIntent, type PaperPnlReader, type PaperTriggerOrder,
} from "../src/index.js";
import { checkAccount, checkContext, checkOrder, validId } from "../src/validation.js";
import { fillFixture, orderFixture } from "./fixtures/ledger.synthetic.js";
import { depositWithGrowth, performanceAccount, performanceInput, seen } from "./fixtures/performance.synthetic.js";
import { simulationOrder, simulationQuote } from "./fixtures/simulator.synthetic.js";

// One table of malformed ids, run through every paper entry point outside PaperLedger that takes an id.
// The ledger's own methods are pinned in trigger-coverage-ledger-ids.synthetic.test.ts.
// Offline synthetic inputs only: no clock, network or environment reads.
const SEED = 42;
const NAMESPACES = ["paper:account:", "paper:order:", "paper:fill:", "paper:flow:", "paper:receipt:"] as const;
const UNKNOWN = { status: "unknown" } as const;

type Case = readonly [label: string, value: unknown];

/** The 32 ASCII C0 controls, then DEL. */
const CONTROLS: readonly string[] = [...Array.from({ length: 0x20 }, (_, code) => code), 0x7f]
  .map(code => String.fromCharCode(code));

/** Absent, empty and non-string values. Several of them would read as `text` after a string coercion. */
function notText(text: string): readonly Case[] {
  return [
    ["null", null], ["undefined", undefined], ["empty", ""], ["zero", 0], ["NaN", NaN], ["bigint", 1n],
    ["boolean", true], ["symbol", Symbol(text)], ["object", {}], ["function", () => text],
    ["array", [text]], ["boxed string", new String(text)],
    ["toString object", { toString: () => text }], ["toPrimitive object", { [Symbol.toPrimitive]: () => text }],
  ];
}

/** `text` with each control character placed first, inside and last. */
function withControls(text: string): readonly Case[] {
  return CONTROLS.flatMap((control): Case[] => [
    `${control}${text}`, `${text.slice(0, -1)}${control}${text.slice(-1)}`, `${text}${control}`,
  ].map((value): Case => [JSON.stringify(value), value]));
}

function malformedIds(prefix: string): readonly Case[] {
  return [...notText(`${prefix}a`), ["bare prefix", prefix], ["no prefix", "a"], ...withControls(`${prefix}ab`)];
}

/** Checks the message too, so a stray engine TypeError never counts as a refusal. */
function refusesType(run: () => unknown, message: string, label: string): void {
  assert.throws(run, (error: unknown) => {
    assert.ok(error instanceof TypeError, label);
    assert.equal(error.message, message, label);
    return true;
  }, label);
}

function refusesInput(
  run: () => unknown, kind: typeof PaperLedgerError | typeof PaperRecordsError, message: string, label: string,
): void {
  assert.throws(run, (error: unknown) => {
    assert.ok(error instanceof kind, label);
    assert.deepEqual([error.code, error.message, error.mode], ["invalid-input", message, "paper"], label);
    assert.deepEqual(error.disclosure, referenceDisclosure(SEED), label);
    return true;
  }, label);
}

/** Forwards reads to `target` and counts each attempted write. */
function writeCounting<T extends object>(target: T): { readonly value: T; readonly writes: () => number } {
  let writes = 0;
  const refuse = (): boolean => { writes += 1; return false; };
  const value = new Proxy(target, {
    set: refuse, defineProperty: refuse, deleteProperty: refuse, setPrototypeOf: refuse, preventExtensions: refuse,
  });
  return { value, writes: () => writes };
}

const unusedAnalytics: PaperPnlReader = {
  portfolio: () => assert.fail("refused input reached portfolio"),
  weightedAverageCost: () => assert.fail("refused input reached weighted average cost"),
  roundTrips: () => assert.fail("refused input reached round trips"),
  xirr: () => assert.fail("refused input reached XIRR"),
};

function openRecords() {
  const records = new PaperRecords(SEED);
  const account = records.createAccount("synthetic-pin-owner", 1_000);
  const intent: PaperOrderIntent = {
    mode: "paper", simulator: "reference-naive", accountId: account.id, kind: "market", side: "buy",
    baseAssetId: "synthetic-base", baseUnits: 10n, quoteRequestId: "synthetic-quote",
    createdAtMs: 1_100, limitQuoteUnits: null,
  };
  return { records, account, intent, order: records.createOrder(intent) };
}

test("every paper namespace refuses the same malformed ids", () => {
  assert.equal(CONTROLS.length, 33);
  for (const prefix of NAMESPACES) {
    for (const [label, value] of malformedIds(prefix)) assert.equal(validId(value, prefix), false, `${prefix} ${label}`);
    // Only its own namespace accepts a clean id.
    const accepting = NAMESPACES.filter(other => validId(`${prefix}ab`, other));
    assert.deepEqual(accepting, [prefix]);
  }
});

test("an id verdict is independent of earlier checks", () => {
  // A global or sticky pattern would carry its position into the next call.
  for (const dirty of ["paper:order:abcdef\u0000", "paper:order:\u0000abcdef", "paper:order:a\u007fb"]) {
    for (let round = 0; round < 4; round++) {
      assert.equal(validId(dirty, "paper:order:"), false, `${JSON.stringify(dirty)} round ${round}`);
      assert.equal(validId(dirty, "paper:order:"), false, `${JSON.stringify(dirty)} repeated in round ${round}`);
      assert.equal(validId("paper:order:ab", "paper:order:"), true, `clean id in round ${round}`);
    }
  }
});

test("account checks give one error for every malformed id field", () => {
  const account = performanceAccount();
  const message = "Invalid paper account";
  for (const [label, id] of malformedIds("paper:account:")) {
    const bad = { ...account, id } as PaperAccount;
    refusesType(() => checkAccount(bad), message, `id ${label}`);
    refusesType(() => paperRank(bad, UNKNOWN), message, `rank ${label}`);
    refusesType(() => new UnassignedLeaderboard().list(bad), message, `leaderboard ${label}`);
    refusesType(() => paperPerformance(bad, performanceInput(account), unusedAnalytics), message, `performance ${label}`);
    // Null is valid here: a founding account has no predecessor.
    if (id !== null) refusesType(() => checkAccount({ ...account, resetFrom: id } as PaperAccount), message, `resetFrom ${label}`);
  }
  for (const [label, creatorId] of notText("synthetic-creator")) {
    refusesType(() => checkAccount({ ...account, creatorId } as PaperAccount), message, `creatorId ${label}`);
  }
  assert.deepEqual(checkAccount(account), account.disclosure);
});

test("order checks give one error for every malformed id field", () => {
  const order = simulationOrder(SEED);
  const message = "Invalid paper order";
  const simulator = new ReferenceSimulator(SEED);
  const refused = (change: object, label: string): void => {
    const bad = { ...order, ...change } as PaperOrder;
    refusesType(() => checkOrder(bad, SEED), message, `check ${label}`);
    refusesType(() => simulator.simulate(bad, UNKNOWN), message, `simulator ${label}`);
    const trigger: PaperTriggerOrder = { ...bad, trigger: { kind: "limit", quoteUnits: 1n } };
    refusesType(() => evaluatePaperTrigger(trigger, [], { atMs: 2_000, maxObservationAgeMs: 1 }), message, `trigger ${label}`);
  };
  for (const [label, id] of malformedIds("paper:order:")) refused({ id }, `id ${label}`);
  for (const [label, accountId] of malformedIds("paper:account:")) refused({ accountId }, `accountId ${label}`);
  for (const key of ["baseAssetId", "quoteRequestId"] as const) {
    for (const [label, value] of notText("synthetic")) refused({ [key]: value }, `${key} ${label}`);
  }
  assert.doesNotThrow(() => checkOrder(order, SEED));
});

test("performance reports refuse malformed fill, order and flow ids before running analytics on them", () => {
  const account = performanceAccount();
  const fill = fillFixture(orderFixture(account), { filledAtMs: 1_500 });
  const reportFill = (change: object) => () => paperPerformance(
    account, performanceInput(account, { fillHistory: seen([{ ...fill, ...change } as PaperFill]) }), unusedAnalytics);
  const reportFlow = (id: unknown) => () => paperPerformance(account, performanceInput(account, {
    fillHistory: UNKNOWN, externalFlows: seen([{ ...depositWithGrowth(), id } as PaperExternalFlow]),
  }), unusedAnalytics);
  for (const [label, id] of malformedIds("paper:fill:")) refusesType(reportFill({ id }), "Invalid paper fill history", `fill ${label}`);
  for (const [label, orderId] of malformedIds("paper:order:")) {
    refusesType(reportFill({ orderId }), "Invalid paper fill history", `order ${label}`);
  }
  for (const [label, id] of malformedIds("paper:flow:")) refusesType(reportFlow(id), "Invalid paper external flow", `flow ${label}`);
  // Clean ids do reach the reader, so only the ids caused those refusals.
  assert.throws(reportFill({}), { name: "AssertionError", message: /^refused input reached/ });
  assert.throws(reportFlow(depositWithGrowth().id), { name: "AssertionError", message: "refused input reached XIRR" });
});

test("paper records refuse malformed account and order ids without changing history", () => {
  const { records, account, intent, order } = openRecords();
  const before = [records.snapshot(account.id), records.allRecords(account.id)];
  for (const [label, value] of malformedIds("paper:account:")) {
    const id = value as PaperAccountId;
    const calls: readonly (readonly [string, () => unknown])[] = [
      ["snapshot", () => records.snapshot(id)], ["createOrder", () => records.createOrder({ ...intent, accountId: id })],
      ["getOrder", () => records.getOrder(id, order.id)], ["simulate", () => records.simulate(id, order.id, UNKNOWN)],
      ["cancel", () => records.cancel(id, order.id, 1_200)], ["allRecords", () => records.allRecords(id)],
      ["history", () => records.history(id)], ["reset", () => records.reset(id, 1_200)], ["archive", () => records.archive(id)],
    ];
    for (const [name, call] of calls) refusesInput(call, PaperLedgerError, "Expected a paper account id", `${name} ${label}`);
  }
  for (const [label, value] of malformedIds("paper:order:")) {
    const id = value as PaperOrderId;
    const calls: readonly (readonly [string, () => unknown])[] = [
      ["getOrder", () => records.getOrder(account.id, id)], ["simulate", () => records.simulate(account.id, id, UNKNOWN)],
      ["cancel", () => records.cancel(account.id, id, 1_200)],
    ];
    for (const [name, call] of calls) refusesInput(call, PaperRecordsError, "Expected a paper order id", `${name} ${label}`);
  }
  assert.deepEqual([records.snapshot(account.id), records.allRecords(account.id)], before);
  assert.equal(records.cancel(account.id, order.id, 1_200).status, "cancelled");
});

test("paper order intents refuse malformed asset and quote request ids and record nothing", () => {
  const { records, account, intent } = openRecords();
  const before = [records.snapshot(account.id), records.allRecords(account.id)];
  for (const key of ["baseAssetId", "quoteRequestId"] as const) {
    for (const [label, value] of [...notText("synthetic"), ...withControls("synthetic"), ["129 units", "x".repeat(129)] as const]) {
      refusesInput(() => records.createOrder({ ...intent, [key]: value } as PaperOrderIntent),
        PaperRecordsError, "Invalid paper order intent", `${key} ${label}`);
    }
  }
  for (const [label, creatorId] of notText("synthetic-other-owner")) {
    refusesInput(() => records.createAccount(creatorId as string, 1_000),
      PaperLedgerError, "Creator id and opening time are required", `creatorId ${label}`);
  }
  assert.deepEqual([records.snapshot(account.id), records.allRecords(account.id)], before);
  const longest = "x".repeat(128);
  const accepted = records.createOrder({ ...intent, baseAssetId: longest, quoteRequestId: longest });
  assert.deepEqual([accepted.baseAssetId, accepted.quoteRequestId], [longest, longest]);
});

test("accepted ids are carried through paper results without any normalisation", () => {
  // Most tails here would change under case folding, Unicode normalisation or invisible-character stripping.
  for (const tail of ["a", "A b", "caf\u00e9", "cafe\u0301", "\ufb01", "a\u200bb", "a:b/c", "0"]) {
    const account: PaperAccount = { ...performanceAccount(), id: `paper:account:${tail}`, resetFrom: `paper:account:${tail}-old` };
    assert.equal(paperRank(account, UNKNOWN).accountId, `paper:account:${tail}`);
    const order = orderFixture(account, tail);
    const result = new ReferenceSimulator(SEED).simulate(order, seen(simulationQuote(order)));
    assert.equal(result.status, "filled");
    assert.deepEqual(
      [result.accountId, result.orderId, result.fill.accountId, result.fill.orderId, result.fill.id],
      [`paper:account:${tail}`, `paper:order:${tail}`, `paper:account:${tail}`, `paper:order:${tail}`, `paper:fill:${tail}`],
    );
  }
});

test("validation never writes to the record it checks, accepted or refused", () => {
  const account = performanceAccount();
  const order = simulationOrder(SEED);
  const dirtyAccount = { ...account, id: "paper:account:a\u0000b" } as PaperAccount;
  const dirtyOrder = { ...order, id: "paper:order:a\u0000b" } as PaperOrder;
  const cases: readonly (readonly [string, object, (value: never) => unknown, boolean])[] = [
    ["context", account, (value: PaperAccount) => checkContext(value, SEED), true],
    ["account", account, checkAccount, true],
    ["dirty account", dirtyAccount, checkAccount, false],
    ["order", order, (value: PaperOrder) => checkOrder(value, SEED), true],
    ["dirty order", dirtyOrder, (value: PaperOrder) => checkOrder(value, SEED), false],
  ];
  for (const [label, source, check, accepted] of cases) {
    // The disclosure is copied, so it is writable here and a nested write would show too.
    const target = structuredClone(source) as { disclosure: object };
    const disclosure = writeCounting(target.disclosure);
    const record = writeCounting({ ...target, disclosure: disclosure.value });
    const run = (): unknown => check(record.value as never);
    if (accepted) assert.doesNotThrow(run, label);
    else assert.throws(run, TypeError, label);
    assert.deepEqual([record.writes(), disclosure.writes()], [0, 0], label);
    assert.deepEqual(target, source, label);
    // A frozen record gets the same verdict, so callers may pass immutable data.
    const frozen = Object.freeze(structuredClone(source));
    if (accepted) assert.doesNotThrow(() => check(frozen as never), `frozen ${label}`);
    else assert.throws(() => check(frozen as never), TypeError, `frozen ${label}`);
  }
});
