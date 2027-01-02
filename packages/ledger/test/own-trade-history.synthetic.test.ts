// synthetic: true
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { pathToFileURL } from "node:url";
import ts from "typescript";
import type { DevnetTradeEvidence } from "../src/devnet-trade-receipt.js";
import {
  ownTradeHistory, type HistoryOrder, type HistoryTradeStatus, type OwnTradeHistoryQuery,
} from "../src/own-trade-history.js";
import { FileTradeJournal } from "../src/trade-journal.js";

// Exercise the real projector even on a clean, ledger-only build.
const folder = mkdtempSync(join(tmpdir(), "bark-history-"));
after(() => rmSync(folder, { recursive: true, force: true }));
const server = new URL("../../../server/src/server-trade-status.ts", import.meta.url);
const compiled = join(folder, "trade-status.mjs");
writeFileSync(compiled, ts.transpileModule(readFileSync(server, "utf8"), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
}).outputText);
const { tradeStatus } = await import(pathToFileURL(compiled).href) as {
  tradeStatus(record: object): HistoryTradeStatus & { message: string };
};

const owner = "5".repeat(44);
const stranger = "6".repeat(44);
const principal = "synthetic-trader";
const signature = "3".repeat(87);
const tokenMint = "2".repeat(44);
const quoteMint = "4".repeat(44);
const slot = 421;
const now = 1_798_800_000_000;
const intent = { owner, cluster: "devnet", requestId: "trade", tokenMint, quoteMint, side: "buy" } as const;
const amounts = { tokenUnits: (1n << 64n) - 1n, quoteUnits: 9_007_199_254_740_993n, barkFeeBps: 0, barkFeeUnits: 0n } as const;
const unknown = { tokenUnits: "unknown", quoteUnits: "unknown", barkFeeBps: "unknown", barkFeeUnits: "unknown", venueFeeBps: "unknown" };
const signed = { cluster: "devnet", signature, confirmation: null, commitment: null, fill: null } as const;
const success = {
  ...signed, commitment: "finalized", confirmation: { outcome: "confirmed", slot, retry: false },
  fill: { ...amounts, cluster: "devnet", signature, slot, tokenMint, quoteMint, side: "buy", commitment: "finalized", status: "confirmed" },
} as const;
const failure = { ...signed, commitment: "finalized", confirmation: { outcome: "failed", slot, retry: false } } as const;

let file = 0;
function start(evidence?: DevnetTradeEvidence) {
  const path = join(folder, String(file++));
  const open = () => new FileTradeJournal(path, () => now);
  const journal = open();
  journal.appendIntent(intent);
  if (evidence) journal.appendResult(owner, intent.requestId, evidence);
  return { journal, open, path };
}

const step = (state: string, note?: string) => ({ state, at: now, note });
const quoted = step("quoted");
const wallet = step("quoted", "handed to a wallet; awaiting its answer");
const approved = step("signed");
const sent = step("submitted");
const processed = step("pending", "processed, awaiting confirmation");
const confirmed = step("pending", "confirmed, awaiting finality");
const landed = step("landed");
const failed = step("failed");
const lost = step("unknown-pending-reconciliation");
const expired = step("expired");
const refused = step("rejected");
const base = { requestId: intent.requestId, principal, signature, slot, createdAt: now, updatedAt: now + 1, error: null };

function projection(history: ReturnType<typeof step>[], patch: object = {}) {
  return tradeStatus({ ...base, history, state: history.at(-1)?.state, ...patch });
}

const finalized = projection([quoted, approved, sent, landed]);
function order(status: HistoryTradeStatus = finalized): HistoryOrder {
  const { requestId, revision, updatedAt } = status;
  return { owner, cluster: "devnet", principal, requestId, revision, updatedAt, tradeStatus: status };
}

function one(journal: FileTradeJournal, source: HistoryOrder = order()) {
  const page = ownTradeHistory(journal, owner, principal, () => source).page();
  assert.equal(page.rows.length, 1);
  assert.equal(page.nextCursor, null);
  return page.rows[0];
}

test("finalized without a receipt keeps both legs unknown", () => {
  for (const evidence of [undefined, signed, { ...success, commitment: "confirmed" } as const]) {
    const { journal } = start(evidence);
    assert.deepEqual(one(journal, { ...order(), venueFeeBps: 0 }), {
      ...intent, startedAtMs: now, status: "finalized", reason: "finalized", revision: 4, slot,
      outcome: "missing-receipt", updatedAt: now + 1, final: true, ...unknown,
    });
  }
});

test("only a matching settlement exposes exact units and fees", () => {
  const { journal } = start(success);
  for (const fee of [undefined, null, 0, 27, 10_000]) {
    const source = fee === undefined ? order() : { ...order(), venueFeeBps: fee };
    assert.deepEqual(one(journal, source), {
      ...intent, startedAtMs: now, status: "finalized", reason: "finalized", revision: 4, slot,
      outcome: "filled", updatedAt: now + 1, final: true, ...amounts, venueFeeBps: fee ?? "unknown",
    });
  }
  for (const fee of [-0, -1, 0.1, NaN, 10_001, "0", 0n]) {
    const row = one(journal, { ...order(), venueFeeBps: fee as number });
    assert.equal(row.outcome, "disputed");
    assert.equal(row.tokenUnits, "unknown");
    assert.equal(row.venueFeeBps, "unknown");
  }
});

test("opposite sides keep their own receipts and fee evidence", () => {
  const { journal, open } = start(signed);
  const sale = { ...intent, side: "sell", requestId: "sale" } as const;
  const otherSignature = "4".repeat(87);
  journal.appendIntent(sale);
  journal.appendResult(owner, sale.requestId, {
    ...success, signature: otherSignature, confirmation: { ...success.confirmation, slot: 0 },
    fill: { ...success.fill, side: sale.side, signature: otherSignature, slot: 0, tokenUnits: 1n, quoteUnits: 2n },
  });
  journal.appendResult(owner, intent.requestId, success);
  const sell = projection([quoted, approved, sent, landed], { requestId: sale.requestId, signature: otherSignature, slot: 0 });
  const { page } = ownTradeHistory(open(), owner, principal, id =>
    id === sale.requestId ? { ...order(sell), venueFeeBps: 19 } : order());
  const { rows } = page({ outcome: "filled" });
  assert.deepEqual(rows.map(row => [row.requestId, row.side, row.slot, row.tokenUnits, row.quoteUnits, row.venueFeeBps]), [
    ["sale", "sell", 0, 1n, 2n, 19], ["trade", "buy", slot, amounts.tokenUnits, amounts.quoteUnits, "unknown"],
  ]);
});

test("every status and reason agrees with tradeStatus", () => {
  const { journal } = start();
  const unsigned = { signature: null, slot: null };
  const chain = [quoted, approved, sent];
  const contradiction = { contradiction: { commitment: "confirmed", slot } };
  const cases: [ReturnType<typeof step>[], object?][] = [
    [[quoted], unsigned], [[quoted, wallet], unsigned], [[quoted, approved], { slot: null }], [chain, { slot: null }],
    [[...chain, processed]], [[...chain, confirmed]], [[...chain, confirmed, processed]],
    [[...chain, processed], { error: "reverting" }], [[...chain, confirmed], { error: "reverting" }],
    [[...chain, landed]], [[...chain, failed]], [[quoted, wallet, refused], unsigned], [[quoted, refused], unsigned],
    [[quoted, expired], unsigned], [[...chain, step("reconciled-absent")], { absence: { slot } }],
    [[...chain, confirmed], contradiction], [[...chain, landed], contradiction], [[...chain, failed], contradiction],
    [[...chain, lost]], [[...chain, step("pending", "new note")]], [[...chain, lost, expired]],
  ];
  const seen = new Set<string>();
  for (const [history, patch] of cases) {
    const expected = projection(history, patch);
    const row = one(journal, order(expected));
    assert.deepEqual([row.status, row.reason, row.slot, row.revision, row.final, row.updatedAt],
      [expected.status, expected.reason, expected.slot, expected.revision, expected.final, expected.updatedAt], expected.reason);
    assert.equal(row.tokenUnits, "unknown");
    assert.equal(row.quoteUnits, "unknown");
    assert.equal(row.venueFeeBps, "unknown");
    assert.equal(row.outcome, expected.status === "finalized" ? "missing-receipt" :
      expected.status === "failed" || expected.status === "expired" ? expected.status : "unknown");
    seen.add(expected.status);
  }
  assert.deepEqual([...seen].sort(), ["awaiting-review", "confirmed", "expired", "failed", "finalized", "processed", "submitted", "unknown"]);
});

test("wallet and principal both bind the request ID", () => {
  const { journal } = start(success);
  journal.appendIntent({ ...intent, owner: stranger });
  journal.appendIntent({ ...intent, owner: stranger, requestId: "hidden" });
  for (const patch of [{ owner: stranger }, { principal: "different" }, { principal: null }, { requestId: "different" },
    { cluster: "mainnet" }]) {
    const lookedUp: string[] = [];
    const view = ownTradeHistory(journal, owner, principal, requestId => {
      lookedUp.push(requestId);
      return { ...order(), ...patch } as HistoryOrder;
    });
    assert.deepEqual(lookedUp, [intent.requestId]);
    assert.deepEqual(view.page(), { rows: [], nextCursor: null });
  }
  assert.deepEqual(ownTradeHistory(journal, owner, principal, () => null).page().rows, []);
  assert.throws(() => ownTradeHistory(journal, owner, " ", () => order()));
  assert.throws(() => ownTradeHistory(journal, "invalid", principal, () => order()));
});

test("disagreements cannot supply a fill or a current label", () => {
  const { journal } = start(success);
  for (const status of [
    { ...finalized, signature: "4".repeat(87) }, { ...finalized, slot: slot - 1 },
    projection([quoted, approved, sent, failed]),
  ]) {
    const row = one(journal, order(status));
    assert.deepEqual([row.status, row.outcome, row.slot, row.tokenUnits, row.quoteUnits], [null, "disputed", null, "unknown", "unknown"]);
  }
  const rejected = start(failure).journal;
  const status = projection([quoted, approved, sent, failed]);
  assert.equal(one(rejected, order(status)).outcome, "failed");
  assert.equal(one(rejected, order({ ...status, slot: slot + 1 })).outcome, "disputed");
  assert.equal(one(rejected).outcome, "disputed");
});

test("missing and stale projections withhold the order label", () => {
  const { journal } = start(success);
  for (const source of [
    { ...order(), revision: finalized.revision + 1 }, { ...order(), updatedAt: finalized.updatedAt + 1 },
    order({ ...finalized, updatedAt: now - 1 }), order(projection([quoted, approved, sent, confirmed])),
  ]) {
    const row = one(journal, source);
    assert.deepEqual([row.status, row.outcome, row.tokenUnits, row.revision, row.final, row.updatedAt],
      [null, "stale", "unknown", null, null, null]);
  }
  for (const patch of [null, { requestId: "other" }, { signature: null }, { signature: "1".repeat(64) }, { final: false },
    { slot: -1 }, { slot: null }, { slot: 1.1 }, { slot: Number.MAX_SAFE_INTEGER + 1 }, { revision: 0 }, { updatedAt: NaN },
    { reason: "refused" }, { status: "constructor" }, { status: "live" }, { stale: true }, { slot: undefined }]) {
    const tradeStatus = patch && { ...finalized, ...patch } as HistoryTradeStatus;
    const row = one(journal, { ...order(), tradeStatus });
    assert.deepEqual([row.status, row.outcome, row.reason, row.slot, row.tokenUnits], [null, "unavailable", null, null, "unknown"]);
  }
});

test("late answers and restart preserve one outcome per trade", () => {
  const { journal, open } = start(signed);
  const old = ownTradeHistory(journal, owner, principal, () => order());
  journal.appendResult(owner, intent.requestId, success);
  journal.appendResult(owner, intent.requestId, signed);
  journal.appendResult(owner, intent.requestId, success);
  assert.equal(old.page().rows[0].outcome, "missing-receipt");
  const current = one(open());
  assert.equal(current.outcome, "filled");
  for (const late of [processed, lost, failed]) {
    const status = projection([quoted, approved, sent, landed, late]);
    assert.deepEqual(one(journal, order(status)), { ...current, revision: 5 });
  }
  journal.appendResult(owner, intent.requestId, failure);
  journal.appendResult(owner, intent.requestId, signed);
  for (const source of [journal, open()]) {
    const disputed = one(source);
    assert.deepEqual([disputed.status, disputed.outcome, disputed.tokenUnits], [null, "disputed", "unknown"]);
  }
});

test("stable filtered pages survive clock ties and appends", () => {
  const { journal, open } = start();
  const otherMint = "7".repeat(44);
  for (const requestId of ["a", "denied", "b:2", "sell", "c", "different", "d", "e"]) {
    journal.appendIntent({ ...intent, requestId, side: requestId === "sell" ? "sell" : "buy",
      tokenMint: requestId === "different" ? otherMint : tokenMint });
  }
  journal.appendResult(owner, intent.requestId, success);
  const calls: string[] = [];
  function read(requestId: string): HistoryOrder | null {
    calls.push(requestId);
    if (requestId === "denied") return null;
    if (requestId === "trade") return order();
    const history = requestId === "d" ? [quoted, expired] : [quoted, refused];
    return order(projection(history, { requestId, signature: null, slot: null }));
  }
  const filters = { side: "buy", tokenMint, status: "failed", limit: 2 } as const;
  const { page } = ownTradeHistory(journal, owner, principal, read);
  assert.deepEqual(calls, ["trade", "a", "denied", "b:2", "sell", "c", "different", "d", "e"]);
  const ids = (query: OwnTradeHistoryQuery) => page(query).rows.map(row => row.requestId);
  assert.deepEqual(ids({}), ["e", "d", "different", "c", "sell", "b:2", "a", "trade"]);
  assert.deepEqual(ids({ side: "sell" }), ["sell"]);
  assert.deepEqual(ids({ tokenMint: otherMint }), ["different"]);
  assert.deepEqual(ids({ outcome: "filled" }), ["trade"]);
  assert.deepEqual(ids({ status: "expired" }), ["d"]);
  const first = page(filters);
  assert.deepEqual(ids(filters), ["e", "c"]);
  assert.ok(first.nextCursor);
  const next = { ...filters, cursor: first.nextCursor };
  const last = page(next);
  assert.deepEqual(ids(next), ["b:2", "a"]);
  assert.equal(last.nextCursor, null);
  assert.deepEqual(page({ ...filters, side: "sell", status: "expired" }), { rows: [], nextCursor: null });
  assert.equal(calls.length, 9);
  journal.appendIntent({ ...intent, requestId: "new" });
  assert.deepEqual(page(filters), first);
  const restarted = ownTradeHistory(open(), owner, principal, read);
  assert.deepEqual(restarted.page(next), last);
  assert.deepEqual(restarted.page(filters).rows.map(row => row.requestId), ["new", "e"]);
  assert.throws(() => page({ ...next, side: "sell" }));
  assert.throws(() => page({ ...next, cursor: first.nextCursor + "!" }));
});

test("invalid queries cannot silently widen a page", () => {
  const { journal } = start();
  const { page } = ownTradeHistory(journal, owner, principal, () => order());
  for (const limit of [0, -1, 0.1, 101, Infinity, NaN, "1", null]) {
    assert.throws(() => page({ limit } as OwnTradeHistoryQuery));
  }
  for (const query of [{ cursor: "" }, { cursor: -1 }, { cursor: "99:trade" }, { cursor: null }, { status: "toString" },
    { side: "both" }, { outcome: "settled" }, { tokenMint: "1".repeat(32) }, { other: true }, null]) {
    assert.throws(() => page(query as OwnTradeHistoryQuery));
  }
  assert.equal(page({ limit: 100 }).rows.length, 1);
});

test("caller code cannot forge evidence or control iteration", () => {
  const { journal } = start(success);
  let traps = 0;
  const trap = () => { traps++; throw new Error("unexpected caller code"); };
  const hostile = <T extends object>(source: T, key: keyof T): T[] => [
    Object.create(source), new Proxy(source, { get: trap, ownKeys: trap, getPrototypeOf: trap }),
    Object.defineProperty({ ...source }, key, { get: trap }),
  ];
  for (const source of hostile(order(), "principal")) {
    assert.deepEqual(ownTradeHistory(journal, owner, principal, () => source).page().rows, []);
  }
  for (const tradeStatus of hostile(finalized, "slot")) {
    assert.equal(one(journal, { ...order(), tradeStatus }).outcome, "unavailable");
  }
  Object.defineProperty(journal, "trades", { get: trap });
  const { page } = ownTradeHistory(journal, owner, principal, () => order());
  for (const query of hostile({ limit: 1 }, "limit")) assert.throws(() => page(query));
  const bogus = Object.create(FileTradeJournal.prototype, { trades: { value: () => ({ get length() { return trap(); }, [Symbol.iterator]: trap }) } });
  assert.throws(() => ownTradeHistory(bogus, owner, principal, () => order()));
  assert.equal(traps, 0);
  assert.equal(page().rows[0].outcome, "filled");
});

test("failures abort reads and preserve earlier pages", () => {
  const { journal, path, open } = start(success);
  const before = readFileSync(path);
  const status = { ...finalized };
  const source = { ...order(status), venueFeeBps: 17 };
  const { page } = ownTradeHistory(journal, owner, principal, () => source);
  source.venueFeeBps = 0;
  status.slot = 999;
  const original = page();
  assert.ok(Object.isFrozen(original) && Object.isFrozen(original.rows) && Object.isFrozen(original.rows[0]));
  assert.equal(original.rows[0].venueFeeBps, 17);
  assert.equal(original.rows[0].slot, slot);
  assert.deepEqual(readFileSync(path), before);
  open().appendIntent({ ...intent, requestId: "another" });
  assert.throws(() => ownTradeHistory(journal, owner, principal, () => order()));
  assert.throws(() => ownTradeHistory(open(), owner, principal, requestId => {
    if (requestId === "another") throw new Error("status unavailable");
    return order();
  }), /status unavailable/);
  assert.deepEqual(page(), original);
});
