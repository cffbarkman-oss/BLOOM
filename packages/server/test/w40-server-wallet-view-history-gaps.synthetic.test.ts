// Synthetic journals and in-process requests only.
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdirSync, mkdtempSync, rmdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { issueKey, KeyStore } from "@bark/auth";
import { FileEventStore, type HistoryStatus } from "@bark/runner";
import type { EventEnvelope } from "@bark/stream";
import { createServer, type ServerOptions } from "../src/server.js";

const NOW = 1_700_000_000;
const WALLET = "synthetic-wallet";
const BASE = ["labels (no label store on this server)", "unrealised PnL (no price source)"];
const GAP = "exact PnL and holdings (trade history has known gaps)";
const UNKNOWN = "exact PnL and holdings (trade history unknown)";
const FEES = "exact PnL (venue fees not included)";
const PRIVATE = "synthetic-internal-diagnostic";

function trade(slot: number, fields: Record<string, unknown> = {}): EventEnvelope {
  const signature = "synthetic-trade-" + slot;
  return {
    id: signature + ":pumpfun:trade:0", signature, kind: "trade", source: "pumpfun",
    mint: "synthetic-mint", slot, transactionIndex: 0, index: 0, blockTime: NOW + slot,
    payload: { price: 1, baseSize: 1n, quoteSize: 10n, side: "buy", trader: WALLET, ...fields },
  };
}

function host(t: TestContext, indexer?: ServerOptions["indexer"]) {
  const dir = mkdtempSync(join(tmpdir(), "bark-synthetic-wallet-gaps-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "synthetic.jsonl");
  const logger = { log() {} };
  const store = new FileEventStore(path, { logger });
  const key = issueKey({ scopes: ["read"], label: "synthetic", now: NOW });
  const server = createServer({ store, indexer, keys: new KeyStore([key.record]), now: () => NOW, logger });
  function get<T>(url: string): T {
    let status = 0;
    let text = "";
    const response = Object.assign(new EventEmitter(), {
      headersSent: false,
      writeHead(code: number) { status = code; response.headersSent = true; },
      end(payload: string) { text = payload; response.emit("finish"); response.emit("close"); },
      destroy() { response.emit("close"); },
    });
    server.emit("request", { method: "GET", url, headers: { authorization: "Bearer " + key.key } }, response);
    assert.equal(status, 200);
    assert.ok(!text.includes(PRIVATE), "internal diagnostics must stay private");
    return JSON.parse(text) as T;
  }
  const health = () => get<{ status: string; history: HistoryStatus | null;
    components: { store: { state: string } } }>("/health");
  const wallet = (address = WALLET) => get<{ missing: string[]; fills: number; realizedPnl: string;
    positions: { baseHeld: string; costBasis: string }[] }>("/wallets/" + address);
  return { store, health, wallet, path };
}

test("synthetic wallet follows pending gaps and recovery without changing amounts", (t) => {
  const { store, health, wallet } = host(t);
  store.append([trade(1)]);
  const before = wallet();
  assert.deepEqual(before.missing, [...BASE, FEES]);
  assert.equal(health().status, "ok");
  store.recordPendingBatch([{ source: "pumpfun", slot: 2, reason: "unpersisted-batch", signature: PRIVATE }]);
  const observed = health();
  assert.equal(observed.status, "degraded");
  assert.deepEqual(observed.history?.unknownIntervals, [{ from: 2, to: 2, status: "unknown" }]);
  assert.deepEqual(wallet(), { ...before, missing: [...BASE, FEES, GAP] });
  assert.deepEqual(wallet("synthetic-empty").missing, [...BASE, GAP]);
  store.clearPendingBatch();
  assert.equal(health().status, "ok");
  assert.deepEqual(wallet(), before);
});

test("synthetic wallet distinguishes uncertain ordering from gaps and failed writes", (t) => {
  const { store, health, wallet } = host(t);
  const clean = store.healthObservation();
  const cases: Partial<HistoryStatus>[] = [
    { unknownExtent: true }, { unknownIntervals: [{ from: 0, to: 0, status: "unknown" }] },
    { malformedRows: 1 }, { conflicts: 1 }, { quarantined: 1 },
  ];
  for (const gap of cases) {
    const history = { ...clean.history!, ...gap };
    const original = structuredClone(history);
    store.healthObservation = () => ({ ...clean, history });
    assert.equal(health().status, "degraded");
    assert.deepEqual(wallet().missing, [...BASE, GAP]);
    assert.deepEqual(history, original);
  }
  store.healthObservation = () => ({ ...clean, history: { ...clean.history!, orderingUncertain: true } });
  assert.equal(health().status, "ok");
  assert.deepEqual(wallet().missing, BASE);
  store.healthObservation = () => ({ ...clean, state: "degraded" });
  assert.equal(health().status, "degraded");
  assert.deepEqual(wallet().missing, [...BASE, GAP]);
});

test("synthetic wallet follows store health after a failed append and retry", (t) => {
  const { store, health, wallet, path } = host(t);
  const before = health();
  const batch = [trade(1, { walletQuoteSize: "11" })];
  mkdirSync(path);
  assert.throws(() => store.append(batch), { code: "EISDIR" });
  rmdirSync(path);
  const failed = health();
  assert.equal(failed.status, "degraded");
  assert.equal(failed.components.store.state, "degraded");
  assert.deepEqual(failed.history, before.history);
  assert.deepEqual(wallet().missing, [...BASE, GAP]);
  store.append(batch);
  assert.equal(health().status, "ok");
  assert.deepEqual(wallet().missing, BASE);
});

test("synthetic indexer history cannot mask a store gap", (t) => {
  const history: HistoryStatus = { status: "unknown", finality: "unverified", unknownIntervals: [],
    unknownExtent: false, malformedRows: 0, conflicts: 0, quarantined: 0, orderingUncertain: false };
  const { store, health, wallet } = host(t, { status: () => ({
    running: true, runs: 1, failures: 0, consecutiveFailures: 0, lastRunAt: NOW * 1_000,
    lastSuccessAt: NOW * 1_000, freshnessWindowMs: 30_000, nextDelayMs: 1_000,
    lastError: null, lastBatch: null, history,
  }) });
  assert.equal(health().status, "ok");
  store.recordHistoryGaps([{ source: "pumpfun", slot: null, reason: "fetch-unavailable" }]);
  const observed = health();
  assert.deepEqual(observed.history, history);
  assert.equal(observed.status, "degraded");
  assert.deepEqual(wallet().missing, [...BASE, GAP]);
});

test("synthetic unreadable and invalid coverage stays unknown until recovery", (t) => {
  const { store, health, wallet } = host(t);
  store.append([trade(1, { walletQuoteSize: "11" })]);
  const before = wallet();
  assert.deepEqual(before.missing, BASE);
  const read = store.healthObservation.bind(store);
  const clean = read();
  for (const history of [null, { ...clean.history!, conflicts: -1 },
    { ...clean.history!, unknownIntervals: [{ from: 2, to: 1, status: "unknown" as const }] }]) {
    store.healthObservation = () => ({ ...clean, history });
    assert.equal(health().history, null);
    assert.deepEqual(wallet(), { ...before, missing: [...BASE, UNKNOWN] });
  }
  store.healthObservation = () => { throw new Error(PRIVATE); };
  assert.equal(health().status, "degraded");
  assert.deepEqual(wallet(), { ...before, missing: [...BASE, UNKNOWN] });
  store.healthObservation = read;
  assert.deepEqual(wallet(), before);
});

test("synthetic retained fills keep both warnings when coverage fails", (t) => {
  const { store, wallet, path } = host(t);
  store.append([trade(1)]);
  const before = wallet();
  rmSync(path);
  store.historyStatus = () => { throw new Error(PRIVATE); };
  assert.deepEqual(wallet(), { ...before, missing: [
    ...BASE, FEES, UNKNOWN, "history (last verified view; freshness unknown)",
  ] });
});

test("synthetic fee coverage counts only accepted fills for this wallet", (t) => {
  const { store, wallet } = host(t);
  store.append([
    trade(1, { walletQuoteSize: "9007199254740993" }),
    trade(2, { side: "sell", walletQuoteSize: "9007199254740994" }),
    trade(3, { trader: "synthetic-other", quoteSize: 0n }),
  ]);
  const net = wallet();
  assert.deepEqual(net.missing, BASE);
  assert.equal(net.fills, 2);
  assert.equal(net.realizedPnl, "1");
  assert.deepEqual(wallet("synthetic-other").missing, [...BASE, FEES]);
  store.append([trade(4, { walletQuoteSize: "01" })]);
  assert.deepEqual(wallet().missing, [...BASE, "exact PnL (malformed trades)", "exact PnL (unknown trade costs excluded)"]);
});

test("synthetic gross fills in either batch warn once", (t) => {
  const { store, wallet } = host(t);
  for (const gross of [1, 2]) {
    const batches = [1, 2].map(slot => [trade(slot, slot === gross ? {} : { walletQuoteSize: "11" })]);
    const original = structuredClone(batches);
    store.snapshotBatches = visit => batches.forEach(visit);
    const body = wallet();
    assert.deepEqual(body.missing, [...BASE, FEES]);
    assert.equal(body.positions[0]?.baseHeld, "2");
    assert.equal(body.positions[0]?.costBasis, "21");
    assert.deepEqual(batches, original);
  }
});
