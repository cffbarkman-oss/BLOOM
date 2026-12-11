import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { FileEventStore } from "../src/store.js";
import { fetchEvidence, pageFromStore, runOnce, type HistoryBatch } from "../src/runner.js";
import { startScheduler } from "../src/scheduler.js";
import { marketFromStore } from "../src/market.js";
import type { RpcTransaction } from "@bark/indexer";
import type { EventEnvelope } from "@bark/stream";

const MINT = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";

function storePath(): string {
  return join(mkdtempSync(join(tmpdir(), "bark-runner-")), "events.jsonl");
}

function tx(signature: string, slot: number, price: number): RpcTransaction {
  return {
    signature,
    slot,
    blockTime: 1_700_000_000 + slot,
    transaction: { message: { accountKeys: ["A", "B"] } },
    meta: { err: null },
  };
}

const decode = (_tx: RpcTransaction) => [{ mint: MINT, price: 1.5, baseSize: 10n, quoteSize: 15n }];

test("the store appends, reloads and preserves bigints", async (t) => {
  const path = storePath();
  const store = new FileEventStore(path);
  const result = runOnce(store, [tx("sig-1", 100, 1.5)], "pumpfun", decode);
  assert.equal(result.stats.stored, 1);

  const reloaded = new FileEventStore(path);
  assert.equal(reloaded.size(), 1);
  const trade = reloaded.tradesFor(MINT)[0];
  assert.equal(trade?.baseSize, 10n);
  assert.equal(trade?.quoteSize, 15n);
  assert.equal(trade?.timestamp, 1_700_000_100);

  // F7: fetchEvidence sanitization table. Only identity + stable reason codes may be
  // persisted; malformed rows degrade to a single unknown fetch gap, never provider text.
  await t.test("F7: fetchEvidence passes only identity and stable reasons, degrading malformed rows", () => {
    const source = "pumpfun" as const;
    const unknown = { source, slot: null, reason: "fetch-unavailable" };
    // Non-object input or absent evidence carries no gaps at all.
    for (const value of [undefined, null, 42, "text", true, {}, { historyGaps: undefined }]) {
      assert.deepEqual(fetchEvidence(value, source), [], JSON.stringify(value));
    }
    // Evidence that is present but not an array degrades to one unknown gap.
    for (const historyGaps of [null, 42, "text", {}, true]) {
      assert.deepEqual(fetchEvidence({ historyGaps }, source), [unknown], JSON.stringify(historyGaps));
    }
    // Well-formed rows keep identity, slot, reason and attempts, and nothing else.
    assert.deepEqual(fetchEvidence({ historyGaps: [
      { signature: "sig-a", slot: 5, reason: "fetch-unavailable", attempts: 2 },
      { slot: null, reason: "fetch-expired" },
    ] }, source), [
      { source, signature: "sig-a", slot: 5, reason: "fetch-unavailable", attempts: 2 },
      { source, slot: null, reason: "fetch-expired" },
    ]);
    // Each malformed row degrades individually to the unknown gap.
    const badRows: unknown[] = [
      null, 42, "text",
      { slot: 5, reason: "provider-text" },
      { slot: 5, reason: "fetch-unavailable", signature: "" },
      { slot: 5, reason: "fetch-unavailable", signature: 7 },
      { slot: -1, reason: "fetch-unavailable" },
      { slot: 1.5, reason: "fetch-unavailable" },
      { slot: "5", reason: "fetch-unavailable" },
      { reason: "fetch-unavailable" },
      { slot: 5, reason: "fetch-unavailable", attempts: -1 },
      { slot: 5, reason: "fetch-unavailable", attempts: 1.5 },
      { slot: 5, reason: "fetch-unavailable", attempts: "2" },
    ];
    for (const row of badRows) {
      assert.deepEqual(fetchEvidence({ historyGaps: [row] }, source), [unknown], JSON.stringify(row));
    }
    // Extra provider fields are stripped, never persisted.
    assert.deepEqual(fetchEvidence({ historyGaps: [
      { signature: "s", slot: 1, reason: "fetch-expired", message: "provider secret text", stack: "trace" },
    ] }, source), [{ source, signature: "s", slot: 1, reason: "fetch-expired" }]);
    // Boundaries: slot 0 and attempts 0 are valid; a non-integer or past-safe-range number is not.
    assert.deepEqual(fetchEvidence({ historyGaps: [
      { signature: "z", slot: 0, reason: "fetch-expired", attempts: 0 },
    ] }, source), [{ source, signature: "z", slot: 0, reason: "fetch-expired", attempts: 0 }]);
    const boundaryRows: unknown[] = [
      { slot: Number.MAX_SAFE_INTEGER + 1, reason: "fetch-unavailable" },
      { slot: Number.NaN, reason: "fetch-unavailable" },
      { slot: 5, reason: "fetch-unavailable", attempts: Number.MAX_SAFE_INTEGER + 1 },
      { slot: 5, reason: "fetch-unavailable", signature: null },
    ];
    boundaryRows.forEach((row, index) => {
      assert.deepEqual(fetchEvidence({ historyGaps: [row] }, source), [unknown], `boundary row ${index}`);
    });
  });

  await t.test("F7: a fetch-unresolved journal reason is downgraded to an unknown fetch gap", () => {
    // characterization, not qualification: F7 — history.ts accepts "fetch-unresolved",
    // but fetchEvidence only admits fetch-unavailable/fetch-expired, so the row is downgraded.
    assert.deepEqual(fetchEvidence({ historyGaps: [
      { signature: "u", slot: 9, reason: "fetch-unresolved", attempts: 1 },
    ] }, "pumpfun"), [{ source: "pumpfun", slot: null, reason: "fetch-unavailable" }]);
  });

  await t.test("F7: runOnce persists only sanitized gap evidence, never provider text", () => {
    const path = storePath();
    const store = new FileEventStore(path);
    // The cast stands for untrusted provider evidence: the second row is deliberately invalid.
    const batch = Object.assign([tx("sig-e", 100, 1.5)], { historyGaps: [
      { signature: "ok", slot: 3, reason: "fetch-expired", attempts: 1 },
      { slot: 4, reason: "provider exception text" },
    ] }) as unknown as HistoryBatch;
    runOnce(store, batch, "pumpfun", decode);
    const journalPath = path + ".history-gaps.jsonl";
    const raw = readFileSync(journalPath, "utf8");
    assert.deepEqual(raw.trim().split("\n").map((line) => JSON.parse(line)), [
      { source: "pumpfun", signature: "ok", slot: 3, reason: "fetch-expired", attempts: 1 },
      { source: "pumpfun", slot: null, reason: "fetch-unavailable" },
    ]);
    assert.equal(raw.includes("provider exception text"), false);
  });

  // F9 stop-with-failed-write: when the retained fetch-gap evidence cannot be written, stop must
  // reject with the distinct evidence fault instead of reporting a clean shutdown.
  await t.test("F9: stop rejects with the evidence fault when retained fetch-gap evidence cannot be written", async () => {
    const path = storePath();
    const store = new FileEventStore(path);
    // Obstruct the history-gaps sidecar so the evidence write fails with EISDIR.
    mkdirSync(path + ".history-gaps.jsonl");
    const handle = startScheduler({
      store,
      // synthetic provider failure carrying one synthetic fetch gap
      fetchBatch: async () => {
        throw Object.assign(new Error("synthetic provider down"), {
          historyGaps: [{ signature: "synthetic-gap-sig", slot: 7, reason: "fetch-unavailable", attempts: 1 }],
        });
      },
      decode,
      source: "pumpfun",
      intervalMs: 10,
      sleep: () => new Promise<void>(() => {}),
    });
    // One macrotask drains the rejected fetch and its failed evidence write; the injected sleep never wakes.
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.equal(handle.status().failures, 1);
    await assert.rejects(handle.stop(), { message: "indexer stopped with unpersisted history evidence" });
    assert.equal(handle.status().running, false);
    assert.equal(store.size(), 0);
  });

  // F8 one-shot unknown fetch gap (scheduler.ts unknownFetchFailureRecorded): consecutive fetch
  // failures without evidence journal one unknown gap, not one per retry; a successful fetch
  // journals none and re-arms the flag, so the next evidence-less failure journals one more.
  await t.test("F8: evidence-less fetch failures journal one unknown gap until a successful fetch re-arms it", async (st) => {
    const path = storePath();
    st.after(() => rmSync(dirname(path), { recursive: true, force: true }));
    const store = new FileEventStore(path);
    const journalPath = path + ".history-gaps.jsonl";
    const journal = (): unknown[] => {
      try {
        return readFileSync(journalPath, "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line));
      } catch (error) {
        if ((error as { code?: unknown }).code === "ENOENT") return [];
        throw error;
      }
    };
    const unknown = { source: "pumpfun", slot: null, reason: "fetch-unavailable" };
    // synthetic provider script: fail, fail, succeed, fail, then park until stop aborts the fetch
    const script = ["fail", "fail", "ok", "fail"] as const;
    const journalLinesAtFetch: number[] = [];
    let parked!: () => void;
    const reachedPark = new Promise<void>((resolve) => { parked = resolve; });
    const handle = startScheduler({
      store,
      fetchBatch: async (signal) => {
        // Snapshot what earlier polls journalled before this poll starts.
        journalLinesAtFetch.push(journal().length);
        const step = script[journalLinesAtFetch.length - 1];
        // A plain Error carries no historyGaps, so fetchEvidence returns no evidence for it.
        if (step === "fail") throw new Error("synthetic provider down");
        if (step === "ok") return [tx("synthetic-f8-ok", 100, 1.5)];
        parked();
        return new Promise<HistoryBatch>((_resolve, reject) => {
          signal.addEventListener("abort", () => reject(signal.reason), { once: true });
        });
      },
      decode,
      source: "pumpfun",
      intervalMs: 10,
      // Yield one macrotask per backoff so the loop advances without real time.
      sleep: () => new Promise<void>((resolve) => setImmediate(resolve)),
    });
    await reachedPark;
    // Before polls 1..5: nothing; one unknown gap after the first failure; still one after the
    // second (one-shot); still one after the success (it journals none); two after the next failure.
    assert.deepEqual(journalLinesAtFetch, [0, 1, 1, 1, 2]);
    assert.equal(handle.status().failures, 3);
    assert.equal(handle.status().runs, 1);
    await handle.stop();
    assert.deepEqual(journal(), [unknown, unknown]);
    // A slot-less gap leaves the history extent unknown after reopening.
    assert.equal(new FileEventStore(path).historyStatus().unknownExtent, true);
    assert.equal(store.size(), 1);
  });

  // F9 loopFailed: a fault outside the per-batch try (here the injected sleep) terminates the
  // loop; status must say the loop failed rather than look like an orderly stop.
  await t.test("F9: a fault outside the batch try ends the loop with loopFailed: true", async (st) => {
    const path = storePath();
    st.after(() => rmSync(dirname(path), { recursive: true, force: true }));
    const store = new FileEventStore(path);
    let faulted!: () => void;
    const fault = new Promise<void>((resolve) => { faulted = resolve; });
    const handle = startScheduler({
      store,
      // synthetic provider: one successful empty poll, so the loop reaches its sleep
      fetchBatch: async () => [],
      decode,
      source: "pumpfun",
      intervalMs: 10,
      sleep: () => {
        faulted();
        throw new Error("synthetic sleep fault");
      },
    });
    await fault;
    // One macrotask drains the loop's rejection into its terminal catch.
    await new Promise<void>((resolve) => setImmediate(resolve));
    const failed = handle.status();
    assert.equal(failed.loopFailed, true);
    assert.equal(failed.running, false);
    assert.equal(failed.lastError, "internal");
    assert.equal(failed.runs, 1);
    assert.equal(failed.failures, 0);
    await handle.stop();
    assert.equal(handle.status().loopFailed, true);
  });
});

test("re-running the same batch stores nothing new", () => {
  const store = new FileEventStore(storePath());
  runOnce(store, [tx("sig-1", 100, 1.5)], "pumpfun", decode);
  const again = runOnce(store, [tx("sig-1", 100, 1.5)], "pumpfun", decode);
  assert.equal(again.stats.stored, 0);
  assert.equal(again.stats.duplicates, 1);
  assert.equal(store.size(), 1);
});

test("independent venue decodes of the same transaction persist and replay independently", (t) => {
  const path = storePath();
  t.after(() => rmSync(dirname(path), { recursive: true, force: true }));
  const store = new FileEventStore(path);
  const batch = [tx("two-venues", 100, 1.5)];
  const otherMint = "So11111111111111111111111111111111111111112";
  const swap = () => [{ mint: otherMint, price: 2, baseSize: 4n, quoteSize: 8n }];
  assert.equal(runOnce(store, batch, "pumpfun", decode).stats.stored, 1);
  const second = runOnce(store, batch, "pumpswap", swap);
  assert.equal(second.stats.stored, 1);
  assert.equal(second.stats.duplicates, 0);

  const reloaded = new FileEventStore(path);
  assert.deepEqual(reloaded.all().map((event) => event.source), ["pumpfun", "pumpswap"]);
  assert.deepEqual(reloaded.all().map((event) => event.id), [
    "two-venues:pumpfun:trade:0", "two-venues:pumpswap:trade:0",
  ]);
  assert.equal(reloaded.tradesFor(MINT)[0]?.baseSize, 10n);
  assert.equal(reloaded.tradesFor(otherMint)[0]?.baseSize, 4n);
  for (const replay of [
    runOnce(reloaded, batch, "pumpfun", decode),
    runOnce(reloaded, batch, "pumpswap", swap),
  ]) {
    assert.equal(replay.stats.stored, 0);
    assert.equal(replay.stats.duplicates, 1);
  }
  assert.equal(new FileEventStore(path).size(), 2);
});

test("legacy envelopes appended together receive distinct qualified ids", (t) => {
  const path = storePath();
  t.after(() => rmSync(dirname(path), { recursive: true, force: true }));
  const store = new FileEventStore(path);
  const first = {
    id: "shared:0",
    kind: "trade" as const,
    source: "pumpfun" as const,
    signature: "shared",
    index: 0,
    slot: 100,
    blockTime: 1_700_000_100,
    mint: MINT,
    payload: { price: 1.5, baseSize: 10n, quoteSize: 15n },
  };
  const second = { ...first, source: "pumpswap" as const };
  const incoming = [first, second, first];
  assert.deepEqual(store.append(incoming), { added: 2, duplicates: 1 });
  const reloaded = new FileEventStore(path);
  assert.deepEqual(reloaded.all().map((event) => event.id), [
    "shared:pumpfun:trade:0", "shared:pumpswap:trade:0",
  ]);
  assert.deepEqual(reloaded.append(incoming), { added: 0, duplicates: 3 });
  assert.equal(new FileEventStore(path).size(), 2);
});

test("legacy event ids deduplicate against new ids without hiding another venue", (t) => {
  const path = storePath();
  t.after(() => rmSync(dirname(path), { recursive: true, force: true }));
  const batch = [tx("legacy", 100, 1.5)];
  const legacy = {
    id: "legacy:0",
    kind: "trade",
    source: "pumpfun",
    slot: 100,
    index: 0,
    blockTime: 1_700_000_100,
    signature: "legacy",
    mint: MINT,
    payload: { price: 1.5, baseSize: "10", quoteSize: "15" },
  };
  const content = JSON.stringify(legacy) + "\n";
  writeFileSync(path, content);
  const store = new FileEventStore(path);
  const same = runOnce(store, batch, "pumpfun", decode);
  assert.equal(same.stats.stored, 0);
  assert.equal(same.stats.duplicates, 1);
  assert.equal(readFileSync(path, "utf8"), content);
  const other = runOnce(store, batch, "pumpswap", decode);
  assert.equal(other.stats.stored, 1);
  assert.equal(other.stats.duplicates, 0);

  const reloaded = new FileEventStore(path);
  assert.equal(reloaded.size(), 2);
  assert.equal(reloaded.all()[0]?.id, legacy.id);
  assert.equal(new Set(reloaded.all().map((event) => event.id)).size, 2);
  for (const source of ["pumpfun", "pumpswap"] as const) {
    const replay = runOnce(reloaded, batch, source, decode);
    assert.equal(replay.stats.stored, 0);
    assert.equal(replay.stats.duplicates, 1);
  }
  assert.equal(new FileEventStore(path).size(), 2);
});

test("trades are filtered by mint and ordered by slot", async (t) => {
  const store = new FileEventStore(storePath());
  const other = { ...tx("sig-other", 50, 2), transaction: { message: { accountKeys: ["X"] } } };
  runOnce(
    store,
    [tx("sig-b", 200, 1.2), other, tx("sig-a", 100, 1.1)],
    "pumpfun",
    (t) => (t.signature === "sig-other" ? [{ mint: "So11111111111111111111111111111111111111112", price: 2, baseSize: 1n, quoteSize: 2n }] : decode(t)),
  );
  const trades = store.tradesFor(MINT);
  assert.equal(trades.length, 2);
  assert.equal(trades[0]?.timestamp, 1_700_000_100);

  // F10: market snapshot edges. The snapshot is derived from stored events only; these
  // subtests pin the conservative price choice and the empty-mint graduation seam without
  // touching the F17-protected market.ts source or its own test file.
  const trade = (signature: string, slot: number, price: number | undefined): EventEnvelope & { synthetic: true } => ({
    synthetic: true,
    id: signature + ":pumpfun:trade:0",
    kind: "trade", source: "pumpfun", signature, slot, index: 0,
    blockTime: 1_700_000_000 + slot, mint: MINT,
    payload: price === undefined ? { baseSize: 1n, quoteSize: 1n } : { price, baseSize: 1n, quoteSize: 1n },
  });

  await t.test("F10: an invalid last trade suppresses the price even when earlier trades are valid", () => {
    // Positive control: a valid last trade does supply the price.
    const control = new FileEventStore(storePath());
    control.append([trade("early", 100, 1.5)]);
    assert.equal(marketFromStore(control, MINT, 1_700_001_000).price, 1.5);
    // An invalid LAST trade suppresses the price entirely; no fallback to the earlier valid trade.
    for (const invalid of [0, -1, NaN, Infinity, undefined]) {
      const s = new FileEventStore(storePath());
      s.append([trade("early", 100, 1.5), trade("late", 200, invalid)]);
      const snapshot = marketFromStore(s, MINT, 1_700_001_000);
      assert.equal(snapshot.price, undefined, "invalid last price: " + String(invalid));
      assert.equal(snapshot.priceObservedAt, undefined);
      assert.equal(snapshot.priceSlot, undefined);
    }
  });

  await t.test("F10: an empty-string mint query adopts no graduation (the !mint guard rejects it)", () => {
    // characterization, not qualification: F10 — the report described the empty-mint edge as
    // "matches any", but the current `!mint` guard (market.ts latestEventOf) skips every event
    // when the mint is empty, so an unspecified mint adopts NO graduation. Pin the actual behaviour.
    const s = new FileEventStore(storePath());
    const graduation: EventEnvelope & { synthetic: true } = {
      synthetic: true, id: "g:pumpfun:graduation:0", kind: "graduation", source: "pumpfun",
      signature: "g", slot: 300, index: 0, blockTime: 1_700_000_300, mint: "SomeOtherMint", payload: {},
    };
    s.append([graduation]);
    // The attributed mint does receive its graduation: the event is stored and matchable.
    assert.deepEqual(marketFromStore(s, "SomeOtherMint", 1_700_001_000).lastEvent, { kind: "graduation", at: 1_700_000_300 });
    // An empty mint query is rejected, not treated as a wildcard over other mints.
    assert.equal(marketFromStore(s, "", 1_700_001_000).lastEvent, undefined);
    // A different non-empty mint also adopts nothing.
    assert.equal(marketFromStore(s, MINT, 1_700_001_000).lastEvent, undefined);
  });
});

test("a corrupt line does not prevent the store from loading", () => {
  const path = storePath();
  const store = new FileEventStore(path);
  runOnce(store, [tx("sig-1", 100, 1.5)], "pumpfun", decode);
  const content = readFileSync(path, "utf8");
  writeFileSync(path, content + '{"torn":');
  const reloaded = new FileEventStore(path);
  assert.equal(reloaded.size(), 1);
});

test("a torn event tail does not consume the next append after reopening", (t) => {
  const path = storePath();
  t.after(() => rmSync(dirname(path), { recursive: true, force: true }));
  const store = new FileEventStore(path);
  runOnce(store, [tx("sig-1", 100, 1.5)], "pumpfun", decode);
  writeFileSync(path, readFileSync(path, "utf8") + '{"torn":');

  const reloaded = new FileEventStore(path);
  assert.deepEqual(reloaded.all().map((event) => event.id), ["sig-1:pumpfun:trade:0"]);
  assert.deepEqual(reloaded.tradesFor(MINT), store.tradesFor(MINT));
  const result = runOnce(reloaded, [tx("sig-2", 200, 1.5)], "pumpfun", decode);
  assert.equal(result.stats.stored, 1);
  assert.equal(reloaded.size(), 2);
  const persisted = new FileEventStore(path);
  assert.deepEqual(persisted.all().map((event) => event.id), ["sig-1:pumpfun:trade:0", "sig-2:pumpfun:trade:0"]);
  assert.deepEqual(persisted.tradesFor(MINT), reloaded.tradesFor(MINT));
});

test("a complete event without a final newline survives the next append", (t) => {
  const path = storePath();
  t.after(() => rmSync(dirname(path), { recursive: true, force: true }));
  const store = new FileEventStore(path);
  runOnce(store, [tx("sig-1", 100, 1.5)], "pumpfun", decode);
  const unterminated = readFileSync(path, "utf8").trimEnd();
  writeFileSync(path, unterminated);

  const reloaded = new FileEventStore(path);
  assert.deepEqual(reloaded.all().map((event) => event.id), ["sig-1:pumpfun:trade:0"]);
  assert.deepEqual(reloaded.tradesFor(MINT), store.tradesFor(MINT));
  assert.equal(readFileSync(path, "utf8"), unterminated);
  const result = runOnce(reloaded, [tx("sig-1", 100, 1.5), tx("sig-2", 200, 1.5)], "pumpfun", decode);
  assert.equal(result.stats.stored, 1);
  assert.equal(result.stats.duplicates, 1);
  assert.equal(reloaded.size(), 2);
  const persisted = new FileEventStore(path);
  assert.deepEqual(persisted.all().map((event) => event.id), ["sig-1:pumpfun:trade:0", "sig-2:pumpfun:trade:0"]);
  assert.deepEqual(persisted.tradesFor(MINT), reloaded.tradesFor(MINT));
});

test("a page is composed from stored trades", () => {
  const store = new FileEventStore(storePath());
  runOnce(store, [tx("sig-1", 100, 1.5), tx("sig-2", 160, 1.8)], "pumpfun", decode);
  const page = pageFromStore(
    store,
    MINT,
    {
      identity: { mint: MINT, symbol: "BONK", name: "Bonk", decimals: 5 },
      cost: { platformFeeBps: 95, priorityLamports: 1n, rentLamports: 2n, totalLamports: 3n },
      risks: [],
      concentration: { holders: 2, top10Bps: 0, hhi: 0 },
      flow: { lateBuyerNetLamports: 0n, earlyBuyerNetLamports: 0n, topClusterVolumeBps: 0 },
      launch: { targetLamports: 85_000_000_000n, raisedLamports: 1n, reservedReleasedBps: 0 },
      authenticity: { verified: false, warnings: [] },
    },
    1_700_001_000,
  );
  assert.equal(page.phase, "curve");
  // the two trades fall in different minute buckets, so each candle carries one trade
  assert.equal(page.candles.length, 2);
  assert.equal(page.candles[0]?.trades, 1);
});

test("AUD-171: page inputs are validated against the mint-scoped Solana store", (t) => {
  const path = storePath();
  t.after(() => rmSync(dirname(path), { recursive: true, force: true }));
  const store = new FileEventStore(path);
  const mint = "synthetic-mint";
  const inputs = {
    synthetic: true,
    identity: { mint, chain: "solana", symbol: "TST", name: "Synthetic", decimals: 6 },
    cost: { platformFeeBps: 0, priorityLamports: 0n, rentLamports: 0n, totalLamports: 0n },
    concentration: { holders: 1, top10Bps: 0, hhi: 0 },
    flow: { lateBuyerNetLamports: 0n, earlyBuyerNetLamports: 0n, topClusterVolumeBps: 0 },
    launch: { targetLamports: 1n, raisedLamports: 0n, reservedReleasedBps: 0 },
    authenticity: { verified: false, warnings: [] },
    risks: [],
  };
  assert.equal(pageFromStore(store, mint, inputs, 1).identity.mint, mint);
  for (const identity of [
    { ...inputs.identity, mint: "synthetic-other-mint" },
    { ...inputs.identity, chain: "ethereum" },
  ]) {
    const candidate = { ...inputs, identity };
    assert.throws(() => pageFromStore(store, mint, candidate, 1), /identity-mismatch/);
  }
});

test("AUD-171: a page trade series retains its scope before projecting to anonymous chart trades", t => {
  const path = storePath();
  t.after(() => rmSync(dirname(path), { recursive: true, force: true }));
  const store = new FileEventStore(path);
  const mint = "synthetic-mint";
  const row = {
    synthetic: true,
    kind: "trade" as const,
    source: "pumpfun" as const,
    id: "synthetic-row:pumpfun:trade:0",
    signature: "synthetic-row",
    slot: 1, index: 0, blockTime: 1,
    mint, chain: "solana",
    payload: { price: 1, baseSize: 1n, quoteSize: 1n },
  };
  store.append([row]);
  const series = store.pageTradeSeries(mint);
  assert.deepEqual(series.subject, { mint, chain: "solana" });
  assert.equal(series.trades.length, 1);
  assert.equal(store.pageTradeSeries("synthetic-other-mint").trades.length, 0);
  const incompatibleImport = { ...row, id: "synthetic-import:pumpfun:trade:0",
    signature: "synthetic-import", chain: "ethereum" };
  store.append([incompatibleImport]);
  assert.throws(() => store.pageTradeSeries(mint), /identity-mismatch/);
});
