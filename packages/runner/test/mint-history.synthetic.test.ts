/**
 * Indexing a mint on its first read must answer exactly as one index over every trade does.
 *
 * The reference is that one index: a new HistoryReadIndex over the valid rows the store holds now.
 * All rows are made up (seeded, synthetic data).
 */
import assert from "node:assert/strict";
import { appendFileSync, copyFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { test, type TestContext } from "node:test";
import { INTERVAL_SECONDS, type Interval } from "@bark/chart";
import { canonicalEventId, type EventEnvelope } from "@bark/stream";
import { HistoryReadIndex } from "../src/history-read.js";
import { BUSY_MINT_TRADES, MintHistoryIndex } from "../src/mint-history.js";
import { FileEventStore } from "../src/store.js";

const INTERVALS = Object.keys(INTERVAL_SECONDS) as Interval[];
const quiet = { logger: { log() {} } } as unknown as ConstructorParameters<typeof FileEventStore>[1];
const mintName = (n: number) => "SyntheticMint" + n;

function random(seed: number): () => number {
  let state = seed;
  return () => (state = (state * 48_271) % 2_147_483_647) / 2_147_483_647;
}

function row(n: number, mint: string | undefined, slot: number, extra: Record<string, unknown> = {}, kind = "trade"): EventEnvelope {
  const signature = "synthetic-signature-" + String(n).padStart(8, "0");
  return {
    id: signature + ":pumpfun:" + kind + ":0", signature, kind, source: "pumpfun", ...(mint === undefined ? {} : { mint }),
    slot, index: 0, transactionIndex: n % 7, blockTime: 1_700_000_000 + slot * 3,
    payload: kind === "trade" ? { price: 1 + (n % 13), baseSize: BigInt(n) * 1_000_003n, quoteSize: BigInt(n + 1),
      quoteMint: "SyntheticQuoteMintAddress", quoteDecimals: 9, trader: "SyntheticTraderAddress" + (n % 5) } : { creator: "SyntheticCreator" },
    ...extra,
  } as unknown as EventEnvelope;
}

const valid = (event: EventEnvelope) => Number.isSafeInteger(event.slot) && event.slot >= 0 && Number.isFinite(event.blockTime);
const text = (value: unknown) => JSON.stringify(value, (_, item: unknown) => typeof item === "bigint" ? item + "n" : item);
function answer(read: () => unknown): string {
  try { return text(read()); } catch (error) { return "refused " + text({ ...(error as object), text: String(error) }); }
}

/** Every history page of these mints, and of all mints together, against the reference. */
function assertPages(store: FileEventStore, mints: readonly string[], next: () => number, label: string): void {
  const rows = store.all().filter(valid);
  const byId = new Map(rows.map(event => [canonicalEventId(event), event]));
  const reference = new HistoryReadIndex(rows);
  const stale = store.healthObservation().state === "stale-unknown" ? { stale: true } : {};
  const same = (name: string, actual: () => unknown, expected: () => object) =>
    assert.equal(answer(actual), answer(() => ({ ...expected(), ...stale })), label + " " + name);
  const from = next() < 0.5 ? undefined : rows[Math.floor(next() * rows.length)]?.id;
  for (const mint of [undefined, ...mints]) {
    const limit = next() < 0.5 ? 500 : 1 + Math.floor(next() * 20);
    for (const start of [undefined, from, "no-such-position"]) {
      const position = start === undefined ? undefined : byId.get(start);
      same("trades " + mint, () => store.tradeHistoryPage(mint, limit, start), () => reference.tradePage(mint, limit, position));
      if (mint !== undefined) same("markers " + mint, () => store.markerHistoryPage(mint, limit, start), () => reference.markerPage(mint, limit, position));
    }
    if (mint === undefined) continue;
    for (const interval of INTERVALS) {
      const time = String(1_700_000_000 - (1_700_000_000 % INTERVAL_SECONDS[interval]) + INTERVAL_SECONDS[interval]);
      for (const start of [undefined, time]) for (const page of [false, true]) {
        same(interval + " " + mint, () => store.candleHistoryPage(mint, interval, limit, start, page),
          () => reference.candlePage(mint, interval, limit, start, page));
      }
    }
  }
}

function directory(t: TestContext): string {
  const path = mkdtempSync(join(tmpdir(), "bark-mint-history-"));
  t.after(() => rmSync(path, { recursive: true, force: true }));
  return path;
}

test("random journals page exactly like one index over all trades", t => {
  const dir = directory(t);
  const seen = new Set<string>();
  for (let seed = 1; seed <= 3; seed += 1) {
    const next = random(seed * 7_919), pick = <T>(items: readonly T[]) => items[Math.floor(next() * items.length)]!;
    const path = join(dir, seed + ".jsonl");
    let n = 0, slot = 100;
    // Mint 0 is busy at load, mint 1 becomes busy on the way, the rest stay quiet.
    const start = [...Array.from({ length: BUSY_MINT_TRADES + 5 }, () => row(n++, mintName(0), slot += n % 3)),
      ...Array.from({ length: BUSY_MINT_TRADES - 40 }, () => row(n++, mintName(1), 100 + Math.floor(next() * 900))),
      ...Array.from({ length: 150 }, () => row(n++, mintName(2 + Math.floor(next() * 80)), 100 + Math.floor(next() * 900)))];
    let writer = new FileEventStore(path, quiet);
    writer.append(start);
    writer = new FileEventStore(path, quiet);
    const reader = new FileEventStore(path, quiet);
    for (let step = 0; step < 15; step += 1) {
      const known = writer.all(), touched = new Set<string>(), batch: EventEnvelope[] = [];
      for (let count = Math.floor(next() * 12); count >= 0; count -= 1) {
        const old = pick(known), mint = mintName(next() < 0.5 ? Math.floor(next() * 2) : Math.floor(next() * 85));
        const late = next() < 0.2 ? Math.floor(next() * 500) : 0, kind = next();
        slot += 1;
        const payload = row(n, mint, slot).payload as object;
        if (kind < 0.45) batch.push(row(n++, mint, slot - late));
        else if (kind < 0.55) batch.push({ ...old, payload: { ...(old.payload as object), ["note" + step]: 1 } } as unknown as EventEnvelope);
        else if (kind < 0.6) batch.push({ ...old, payload: { ...(old.payload as object), quoteDecimals: 6 } } as unknown as EventEnvelope);
        else if (kind < 0.65) batch.push(old);
        else if (kind < 0.72) batch.push(row(n, undefined, slot), row(n++, mint, slot)); // gains its mint later
        else if (kind < 0.79) batch.push(row(n, mint, slot, { transactionIndex: undefined }), row(n++, mint, slot)); // gains its position
        else if (kind < 0.85) batch.push(row(n++, mint, slot, { payload: { ...payload, price: null } }));
        else if (kind < 0.86) batch.push(row(n++, mint, slot, { payload: { ...payload, price: -1 } }));
        else if (kind < 0.87) batch.push(row(n++, mint, slot, { payload: { ...payload, quoteMint: "SyntheticOtherQuote" } }));
        else if (kind < 0.88) batch.push(row(n++, mint, slot, { chain: "base" }));
        else if (kind < 0.9) batch.push(row(n++, mint, -1)); // a typed caller's invalid row stays out of every page
        else batch.push(row(n++, mint, slot, {}, "launch"));
        touched.add(mint);
        if (old.mint !== undefined) touched.add(old.mint);
      }
      // A second writer's rows reach `reader` and `writer` only through their refresh.
      if (step % 5 === 3) { seen.add("second writer"); new FileEventStore(path, quiet).append(batch); }
      else writer.append(batch);
      const mints = [...[...touched].slice(-6), mintName(next() < 0.5 ? 0 : 1), mintName(2 + Math.floor(next() * 80)), "SyntheticAbsentMint"];
      assertPages(writer, mints, next, seed + "." + step + " writer");
      if (step % 3 === 0) assertPages(reader, mints, next, seed + "." + step + " reader");
      if (step % 10 === 6) {
        seen.add("torn row");
        appendFileSync(path, '{"id":"torn');
        writer = new FileEventStore(path, quiet);
        assertPages(writer, mints, next, seed + "." + step + " torn");
        writer.append([row(n++, mintName(1), slot += 1)]);
        assertPages(writer, mints, next, seed + "." + step + " recovered");
      }
    }
    // Another file at the path: both keep their last known view and say so.
    copyFileSync(path, path + ".copy");
    rmSync(path);
    writeFileSync(path, "");
    assert.equal(reader.candleHistoryPage(mintName(2), "1m", 5).stale, true);
    assertPages(reader, [mintName(0), mintName(1), mintName(2), mintName(3)], next, seed + " stale");
  }
  assert.deepEqual([...seen].sort(), ["second writer", "torn row"]);
});

/** The store's side of a view, kept by hand so a test can leave out a call to the index. */
function handView(events: EventEnvelope[]) {
  const tradesByMint = new Map<string, EventEnvelope[]>();
  for (const event of events) tradesByMint.set(event.mint!, [...tradesByMint.get(event.mint!) ?? [], event]);
  return { events, tradesByMint, tradeRewrites: new Map<string, number>(), invalid: new Set<EventEnvelope>() };
}

for (const [size, trades] of [["quiet", 20], ["busy", BUSY_MINT_TRADES + 3]] as const) {
  test("a kept index of a " + size + " mint that missed a change is not used", () => {
    const mint = mintName(0);
    const view = handView(Array.from({ length: trades }, (_, n) => row(n, mint, 100 + n)));
    const index = new MintHistoryIndex(view);
    const rows = view.tradesByMint.get(mint)!;
    const check = (label: string) => {
      const reference = new HistoryReadIndex(rows);
      assert.equal(text(index.tradePage(view, mint, 500)), text(reference.tradePage(mint, 500)), label);
      for (const interval of INTERVALS) {
        assert.equal(text(index.candlePage(view, mint, interval, 500)), text(reference.candlePage(mint, interval, 500)), label);
      }
    };
    check("first read");
    rows.push(row(9_001, mint, 90)); // the index is never told
    check("missed add");
    const changed = rows[4]!;
    changed.payload = { ...(changed.payload as object), price: 99 } as EventEnvelope["payload"];
    view.tradeRewrites.set(mint, 1);
    check("missed rewrite");
    index.remove(rows.at(-1)!);
    rows.pop();
    rows.push(row(9_002, mint, 5_000)); // same count, one rewrite the store did not count
    index.add(rows.at(-1)!);
    index.prepare(view, new Set([mint]));
    check("rewrite without a count");
  });
}

test("a busy mint's index is followed, not rebuilt, and reads of other mints keep nothing", t => {
  const path = join(directory(t), "events.jsonl"), store = new FileEventStore(path, quiet);
  let n = 0;
  store.append(Array.from({ length: 400 }, () => row(n, mintName(n++ % 200), 100 + n)));
  type Followed = Map<string, object>;
  const busy = (of: FileEventStore) => (of as unknown as { view: { readHistory: { busy: Followed } } }).view.readHistory.busy;
  for (let mint = 0; mint < 200; mint += 1) store.candleHistoryPage(mintName(mint), "1m", 10);
  store.candleHistoryPage("SyntheticAbsentMint", "1m", 10);
  assert.equal(busy(store).size, 0);

  store.append(Array.from({ length: BUSY_MINT_TRADES }, () => row(n++, mintName(199), 900 + n)));
  // Indexing a mint again replaces this record, so the same object means the index was only updated.
  const record = busy(store).get(mintName(199))!;
  assert.ok(record);
  const old = store.all().find(event => event.mint === mintName(199))!;
  store.append([row(n++, mintName(199), 5_000), { ...old, payload: { ...(old.payload as object), note: 1 } } as unknown as EventEnvelope]);
  assert.equal(store.candleHistoryPage(mintName(199), "1m", 10).total > 0, true);
  assert.equal(busy(store).get(mintName(199)), record);

  // The journal now holds a rewrite of the busy mint; its index from the start still serves the first read.
  const reopened = new FileEventStore(path, quiet), atLoad = busy(reopened).get(mintName(199))!;
  reopened.candleHistoryPage(mintName(199), "1m", 10);
  assert.equal(busy(reopened).get(mintName(199)), atLoad);
});

test("sharing one copy of an address changes no value and adds no field", t => {
  const path = join(directory(t), "events.jsonl"), store = new FileEventStore(path, quiet);
  const rows = [row(1, mintName(1), 1), row(2, mintName(1), 2, { pool: "SyntheticPool" }), row(3, mintName(1), 3, { payload: null }),
    row(4, mintName(2), 4, { payload: null }), row(5, mintName(2), 5), row(6, mintName(2), 6, { pool: "SyntheticPool" })];
  store.append(rows);
  assert.deepStrictEqual(store.all(), rows);
  assert.deepStrictEqual(new FileEventStore(path, quiet).all(), rows);
});

test("a quiet mint's chart is refused for the same reason as from one index", () => {
  const good = row(1, mintName(0), 100), payload = good.payload as object;
  const bad: Record<string, unknown>[] = [{ payload: { ...payload, quoteDecimals: 300 } }, { payload: null }, { payload: { ...payload, price: -1 } },
    { payload: { ...payload, price: null } }, { payload: { ...payload, quoteMint: "SyntheticOtherQuote" } }, { chain: "base" }, { blockTime: -5 }];
  for (const extra of bad) for (const count of [1, 2]) {
    const rows = [good, row(2, mintName(0), 101, extra)].slice(-count), view = handView(rows);
    const index = new MintHistoryIndex(view), reference = new HistoryReadIndex(rows);
    assert.equal(answer(() => index.tradePage(view, mintName(0), 5)), answer(() => reference.tradePage(mintName(0), 5)));
    for (const interval of [...INTERVALS, "2m" as Interval]) for (const page of [false, true]) {
      assert.equal(answer(() => index.candlePage(view, mintName(0), interval, 5, undefined, page)),
        answer(() => reference.candlePage(mintName(0), interval, 5, undefined, page)), text(extra) + interval);
    }
  }
});

test("an invalid row does not make a busy mint's index build again", t => {
  const path = join(directory(t), "events.jsonl"), store = new FileEventStore(path, quiet), mint = mintName(0);
  const trades = BUSY_MINT_TRADES * 4;
  store.append(Array.from({ length: trades }, (_, n) => row(n, mint, 100 + n)));
  // Building a mint's index is the one thing that adopts all its trades: count them.
  let adopted = 0;
  const { index } = (store as unknown as { view: { readHistory: { index: HistoryReadIndex } } }).view.readHistory;
  const adopt = index.adopt.bind(index);
  index.adopt = (of, rows) => { adopted += rows.length; adopt(of, rows); };
  const bad = row(9_000, mint, 9_000, { blockTime: undefined });
  const steps: EventEnvelope[] = [bad, row(9_001, mint, 9_001, { blockTime: 0 }), row(9_002, mint, -1),
    { ...bad, payload: { ...(bad.payload as object), note: 1 } } as unknown as EventEnvelope, // enriched, still invalid
    row(9_000, mint, 9_000, { payload: { ...(bad.payload as object), note: 1 } }), // its block time arrives: now valid
    row(9_003, mint, 9_003)];
  for (const [step, event] of steps.entries()) {
    store.append([event]);
    const isValid = (item: EventEnvelope) => Number.isSafeInteger(item.slot) && item.slot >= 0 && Number(item.blockTime) > 0;
    const reference = new HistoryReadIndex(store.all().filter(isValid));
    assert.equal(answer(() => store.candleHistoryPage(mint, "1m", 500)), answer(() => reference.candlePage(mint, "1m", 500)), "step " + step);
    assert.equal(answer(() => store.tradeHistoryPage(mint, 500)), answer(() => reference.tradePage(mint, 500)), "step " + step);
  }
  assert.equal(store.tradeHistoryPage(mint, 500).total, trades + 2);
  assert.equal(adopted, 0);
});

for (const [size, trades] of [["quiet", 20], ["busy", BUSY_MINT_TRADES + 20]] as const) {
  const open = (t: TestContext) => {
    const path = join(directory(t), "events.jsonl"), store = new FileEventStore(path, quiet), mint = mintName(0);
    store.append(Array.from({ length: trades }, (_, n) => row(n, mint, 100 + n)));
    return { store, mint, second: () => new FileEventStore(path, quiet) };
  };

  test("a " + size + " mint shows a trade once when a second writer's valid row follows an invalid one", t => {
    for (const bad of [{ transactionIndex: -1 }, { transactionIndex: "1" }, { pool: 5 }, { mint: 5 }]) {
      const { store, mint, second } = open(t), good: EventEnvelope = row(9_000, mint, 9_000, { transactionIndex: 3, pool: "SyntheticPool" });
      for (const key of Object.keys(bad)) delete good[key as "mint"]; // the valid row does not have the bad field
      const noted = (note: number) => ({ ...good, payload: { ...(good.payload as object), ["note" + note]: 1 } }) as unknown as EventEnvelope;
      store.append([{ ...good, ...bad } as unknown as EventEnvelope]);
      assert.equal(store.tradeHistoryPage(undefined, 500).total, trades);
      const steps: [string, () => unknown][] = [["second writer", () => second().append([good])], ["own enrichment", () => store.append([noted(1)])],
        ["second writer's enrichment", () => second().append([noted(2)])], ["own again", () => store.append([noted(3)])]];
      for (const [name, step] of steps) {
        step();
        const label = JSON.stringify(bad) + " " + name, reopened = second();
        assert.equal(store.tradeHistoryPage(undefined, 500).total, trades + 1, label);
        assert.equal(store.tradeCountFor(5 as unknown as string), 0, label);
        for (const of of [undefined, mint]) {
          assert.equal(answer(() => store.tradeHistoryPage(of, 500)), answer(() => reopened.tradeHistoryPage(of, 500)), label);
        }
        for (const interval of INTERVALS) {
          assert.equal(answer(() => store.candleHistoryPage(mint, interval, 500)), answer(() => reopened.candleHistoryPage(mint, interval, 500)), label);
        }
      }
      // Optional metadata inherited solely from a rejected row is cleared on replacement to match reopen.
      const late = row(9_500, mint, 9_500, { pool: "SyntheticPool", transactionIndex: 3 });
      store.append([{ ...late, blockTime: undefined } as unknown as EventEnvelope]);
      delete late.pool;
      second().append([late]);
      assert.equal(store.tradeHistoryPage(mint, 1).items[0]?.pool, undefined);
      assert.equal(store.tradeHistoryPage(mint, 1).items[0]?.pool, second().tradeHistoryPage(mint, 1).items[0]?.pool);
    }
  });

  test("a " + size + " mint's evidence follows rows that become valid, invalid or unchartable", t => {
    const { store, mint } = open(t), chart = () => store.candleHistoryPage(mint, "1m", 500);
    const before = chart(), late = row(9_000, mint, 9_000), unplaced = row(9_001, mint, 9_100);
    delete unplaced.transactionIndex;
    store.append([{ ...late, blockTime: undefined } as unknown as EventEnvelope]);
    assert.deepEqual(chart(), before);
    store.append([late, unplaced]);
    assert.equal(chart().total, before.total + 2);
    store.append([{ ...unplaced, transactionIndex: -1 }]); // malformed overwrite of valid occurrence is skipped
    assert.equal(chart().total, before.total + 2);
    assert.equal(chart().orderingUncertain, true);
    store.append([row(9_002, mint, 9_200, { payload: { ...(late.payload as object), quoteDecimals: 999 } })]);
    assert.throws(chart, { code: "chart-history-unavailable", reason: "invalid-history" });
  });

  test("a " + size + " mint drops mint and ordering evidence from a rejected row when a valid suffix replaces it", t => {
    const { store, mint: mintA, second } = open(t);
    const mintB = "ReplacementMint" + size;
    const beforeA = store.candleHistoryPage(mintA, "1m", 500).total;
    const base = row(9_500, mintA, 9_500);
    store.append([{ ...base, transactionIndex: -1 }]);
    const withoutMintAndTx: EventEnvelope = { ...base };
    delete withoutMintAndTx.mint;
    delete withoutMintAndTx.transactionIndex;
    second().append([withoutMintAndTx]);
    const checkParity = (label: string) => {
      const reopened = second();
      assert.equal(store.candleHistoryPage(mintA, "1m", 500).total, reopened.candleHistoryPage(mintA, "1m", 500).total, label + " mintA");
      assert.equal(store.candleHistoryPage(mintB, "1m", 500).total, reopened.candleHistoryPage(mintB, "1m", 500).total, label + " mintB");
      assert.equal(store.healthObservation().history?.conflicts ?? 0, reopened.healthObservation().history?.conflicts ?? 0, label + " conflicts");
    };
    checkParity("after valid replacement without mint");
    assert.equal(store.candleHistoryPage(mintA, "1m", 500).total, beforeA);
    assert.equal(store.candleHistoryPage(mintB, "1m", 500).total, 0);
    second().append([{ ...withoutMintAndTx, mint: mintB }]);
    checkParity("after mintB enrichment");
    assert.equal(store.candleHistoryPage(mintA, "1m", 500).total, beforeA);
    assert.equal(store.candleHistoryPage(mintB, "1m", 500).total, 1);
    assert.equal(store.healthObservation().history?.conflicts ?? 0, 0);
  });

  test("a " + size + " mint preserves earlier valid chain, pool and ordering evidence across direct JSONL suffix after invalid enrichment", t => {
    const path = join(directory(t), "events.jsonl"), store = new FileEventStore(path, quiet), mint = mintName(0);
    store.append(Array.from({ length: trades }, (_, n) => row(n, mint, 100 + n)));
    const validFirst = { ...row(9_600, mint, 9_600, { pool: "OrigPool" }), chain: "base" } as EventEnvelope & { chain?: string };
    delete validFirst.transactionIndex;
    store.append([validFirst]);
    store.append([{ ...validFirst, transactionIndex: -1 }]);
    const suffix = { ...validFirst, transactionIndex: 2 } as EventEnvelope & { chain?: string };
    delete suffix.chain;
    delete suffix.pool;
    // Write raw JSONL directly so the suffix genuinely omits chain and pool.
    appendFileSync(path, JSON.stringify(suffix, (_k, v) => typeof v === "bigint" ? v.toString() : v) + "\n");
    const reopened = new FileEventStore(path, quiet);
    const liveItem = store.tradeHistoryPage(mint, 1).items[0] as (EventEnvelope & { chain?: string }) | undefined;
    const reopenedItem = reopened.tradeHistoryPage(mint, 1).items[0] as (EventEnvelope & { chain?: string }) | undefined;
    assert.equal(liveItem?.pool, "OrigPool");
    assert.equal(liveItem?.chain, "base");
    assert.equal(liveItem?.transactionIndex, 2);
    assert.deepEqual(liveItem, reopenedItem);
    assert.throws(() => store.candleHistoryPage(mint, "1m", 500, undefined, true), { name: "PageIdentityMismatch" });
    assert.throws(() => reopened.candleHistoryPage(mint, "1m", 500, undefined, true), { name: "PageIdentityMismatch" });
    assert.equal(answer(() => store.tradeHistoryPage(mint, 500)), answer(() => reopened.tradeHistoryPage(mint, 500)));
    for (const interval of INTERVALS) {
      assert.equal(answer(() => store.candleHistoryPage(mint, interval, 500)), answer(() => reopened.candleHistoryPage(mint, interval, 500)));
    }
  });

  test("a " + size + " mint matches fresh replay when unnormalized or conflicting suffix follows invalid enrichment", t => {
    // Case A: unnormalized string amount -> invalid enrichment with rejected pool -> valid bigint correction.
    const pathA = join(directory(t), "events-a.jsonl"), storeA = new FileEventStore(pathA, quiet), mint = mintName(0);
    storeA.append(Array.from({ length: trades }, (_, n) => row(n, mint, 100 + n)));
    const strBase = row(9_700, mint, 9_700);
    delete strBase.transactionIndex;
    delete strBase.pool;
    (strBase.payload as Record<string, unknown>).baseSize = 10n;
    storeA.append([strBase]);
    storeA.append([{ ...strBase, transactionIndex: -1, pool: "InvalidPool" }]);
    const corr = row(9_700, mint, 9_700, { transactionIndex: 3, pool: "CorrectPool" });
    (corr.payload as Record<string, unknown>).baseSize = 10n;
    new FileEventStore(pathA, quiet).append([corr]);
    const freshA = new FileEventStore(pathA, quiet);
    assert.equal(storeA.tradeHistoryPage(mint, 500).total, freshA.tradeHistoryPage(mint, 500).total);
    assert.equal(storeA.healthObservation().history?.conflicts ?? 0, freshA.healthObservation().history?.conflicts ?? 0);
    assert.equal(storeA.tradeHistoryPage(mint, 1).items[0]?.pool, "CorrectPool");
    assert.deepEqual(storeA.all(), freshA.all());

    // Case B: valid base-chain trade -> invalid enrichment with rejected pool -> conflicting external JSONL suffix.
    const pathB = join(directory(t), "events-b.jsonl"), storeB = new FileEventStore(pathB, quiet);
    storeB.append(Array.from({ length: trades }, (_, n) => row(n, mint, 100 + n)));
    const validB = { ...row(9_800, mint, 9_800), chain: "base" } as EventEnvelope & { chain?: string };
    delete validB.transactionIndex;
    delete validB.pool;
    storeB.append([validB]);
    storeB.append([{ ...validB, transactionIndex: -1, pool: "RejectedPool" }]);
    const conflicting = { ...row(9_800, mint, 9_800, { transactionIndex: 2 }), payload: { ...(validB.payload as object), price: 999 } };
    appendFileSync(pathB, JSON.stringify(conflicting, (_k, v) => typeof v === "bigint" ? v.toString() : v) + "\n");
    const freshB = new FileEventStore(pathB, quiet);
    assert.equal(storeB.tradeHistoryPage(mint, 500).total, freshB.tradeHistoryPage(mint, 500).total);
    assert.equal(storeB.healthObservation().history?.conflicts ?? 0, freshB.healthObservation().history?.conflicts ?? 0);
    assert.equal(storeB.tradeHistoryPage(mint, 1).items[0]?.pool, undefined);
    assert.throws(() => storeB.candleHistoryPage(mint, "1m", 500, undefined, true), { name: "PageIdentityMismatch" });
    assert.throws(() => freshB.candleHistoryPage(mint, "1m", 500, undefined, true), { name: "PageIdentityMismatch" });
    assert.deepEqual(storeB.all(), freshB.all());
  });

  test("a " + size + " mint preserves untouched invalid evidence across unrelated and mixed-mint suffixes", t => {
    const path = join(directory(t), "events-unrelated.jsonl"), store = new FileEventStore(path, quiet);
    const mintA = mintName(0), mintB = "OtherMintB" + size, mintC = "MixedMintC" + size;
    store.append(Array.from({ length: trades }, (_, n) => row(n, mintA, 100 + n)));
    // Newer invalid observation on mintA (blockTime 0, price 1) must stay retained after unrelated mintB append.
    const badNewer = row(9_900, mintA, 9_900, { blockTime: 0 });
    (badNewer.payload as Record<string, unknown>).price = 1;
    store.append([badNewer]);
    assert.equal(store.healthObservation().history?.malformedRows ?? 0, 1);
    assert.equal(store.tradeHistoryPage(mintA, 500).total, trades);
    const beforeCount = store.all().filter(e => e.mint === mintA).length;
    assert.equal(beforeCount, trades + 1);
    // Unrelated append on mintB by another writer.
    new FileEventStore(path, quiet).append([row(9_901, mintB, 500)]);
    assert.equal(store.all().filter(e => e.mint === mintA).length, beforeCount, "unrelated suffix keeps mintA invalid row");
    assert.equal((store.all().find(e => e.slot === 9_900)?.payload as { price?: number } | undefined)?.price, 1);
    // Mixed-mint suffix: reconcile invalid row on mintC while still keeping untouched invalid row on mintA.
    const validC = { ...row(9_902, mintC, 600, { pool: "PoolC" }), chain: "base" } as EventEnvelope & { chain?: string };
    delete validC.transactionIndex;
    store.append([validC]);
    store.append([{ ...validC, transactionIndex: -1 }]);
    const suffixC = { ...validC, transactionIndex: 2 } as EventEnvelope & { chain?: string };
    delete suffixC.chain;
    delete suffixC.pool;
    const mintB2 = row(9_903, mintB, 601);
    const ser = (e: unknown) => JSON.stringify(e, (_k, v) => typeof v === "bigint" ? v.toString() : v);
    appendFileSync(path, ser(suffixC) + "\n" + ser(mintB2) + "\n");
    assert.equal(store.tradeHistoryPage(mintB, 500).total, 2);
    assert.equal(store.tradeHistoryPage(mintC, 1).items[0]?.pool, "PoolC");
    assert.throws(() => store.candleHistoryPage(mintC, "1m", 500, undefined, true), { name: "PageIdentityMismatch" });
    assert.equal(store.all().filter(e => e.mint === mintA).length, beforeCount, "mixed suffix still keeps untouched mintA invalid row");
  });

  test("a " + size + " mint bounds staged reconciliation payloads, preserves conflict-only recency, and orders first-accepted rejected rows", t => {
    // 1) Repeated sparse enrichments of one reconciled occurrence stage a single merged event.
    const path1 = join(directory(t), "events-sparse.jsonl"), store1 = new FileEventStore(path1, quiet), mint = mintName(0);
    store1.append(Array.from({ length: trades }, (_, n) => row(n, mint, 100 + n)));
    const bad = row(9_950, mint, 9_950, { transactionIndex: -1 });
    store1.append([bad]);
    const ser = (e: unknown) => JSON.stringify(e, (_k, v) => typeof v === "bigint" ? v.toString() : v);
    const lines: string[] = [ser(row(9_950, mint, 9_950, { transactionIndex: 1, payload: { ...(bad.payload as object), k0: 0 } }))];
    for (let i = 1; i <= 100; i++) {
      lines.push(ser(row(9_950, mint, 9_950, { transactionIndex: 1, payload: { ...(bad.payload as object), ["k" + i]: i } })));
    }
    appendFileSync(path1, lines.join("\n") + "\n");
    const fresh1 = new FileEventStore(path1, quiet);
    assert.deepEqual(store1.all(), fresh1.all());
    assert.equal(store1.tradeHistoryPage(mint, 500).total, fresh1.tradeHistoryPage(mint, 500).total);

    // 2) Conflict-only suffix after a newer unrelated event preserves pre-refresh lastAppendedAt.
    const path2 = join(directory(t), "events-conflict-recency.jsonl"), store2 = new FileEventStore(path2, quiet);
    store2.append(Array.from({ length: trades }, (_, n) => row(n, mint, 100 + n)));
    const evA = row(9_960, mint, 10_100);
    const evB = row(9_961, mint, 10_200);
    store2.append([evA]);
    store2.append([{ ...evA, transactionIndex: -1 }]);
    store2.append([evB]);
    const conflictA = { ...evA, payload: { ...(evA.payload as object), price: 999 } };
    appendFileSync(path2, ser(conflictA) + "\n");
    const fresh2 = new FileEventStore(path2, quiet);
    assert.equal(store2.healthObservation().lastAppendedAt, fresh2.healthObservation().lastAppendedAt);
    assert.equal(store2.healthObservation().lastAppendedAt, evB.blockTime);

    // 3) First acceptance of a previously rejected occurrence lands at its suffix position (all/lastEvent parity).
    const path3 = join(directory(t), "events-first-accept.jsonl"), store3 = new FileEventStore(path3, quiet);
    store3.append(Array.from({ length: trades }, (_, n) => row(n, mint, 100 + n)));
    const rejA = row(9_970, mint, 10_300, { transactionIndex: -1, payload: { ...(bad.payload as object), creator: "CreatorA" } });
    const valB = row(9_971, mint, 10_301, { payload: { ...(bad.payload as object), creator: "CreatorB" } });
    const accA = row(9_970, mint, 10_300, { transactionIndex: 0, payload: { ...(bad.payload as object), creator: "CreatorA" } });
    store3.append([rejA]);
    appendFileSync(path3, [ser(valB), ser(accA)].join("\n") + "\n");
    const fresh3 = new FileEventStore(path3, quiet);
    assert.deepEqual(store3.all(), fresh3.all());
    assert.deepEqual(store3.lastEvent(), fresh3.lastEvent());
  });

  test("a " + size + " mint preserves suffix append order and health recency during invalid-row reconciliation", t => {
    const path = join(directory(t), "events-recency.jsonl"), store = new FileEventStore(path, quiet), mint = mintName(0);
    store.append(Array.from({ length: trades }, (_, n) => row(n, mint, 100 + n)));
    const badA = row(9_950, mint, 9_950, { blockTime: 0 });
    delete badA.mint;
    store.append([badA]);
    const validB = row(9_951, mint, 9_951, { blockTime: 1_800_000_200 });
    const fixedA = row(9_950, mint, 9_950, { blockTime: 1_800_000_100 });
    new FileEventStore(path, quiet).append([validB, fixedA]);
    const fresh = new FileEventStore(path, quiet);
    assert.equal(store.healthObservation().lastAppendedAt, fresh.healthObservation().lastAppendedAt);
    assert.equal(store.healthObservation().newestEventTime, fresh.healthObservation().newestEventTime);
    assert.equal(store.healthObservation().lastAppendedAt, 1_800_000_100);
    assert.equal(store.healthObservation().newestEventTime, 1_800_000_200);
    assert.deepEqual(store.tradeSnapshotFor(mint).map(e => e.slot), fresh.tradeSnapshotFor(mint).map(e => e.slot));
  });

  test("a " + size + " mint preserves ordering uncertainty when a primed rejected row is replaced without a transaction position", t => {
    const path = join(directory(t), "events-ordering-uncertain.jsonl"), store = new FileEventStore(path, quiet), mint = mintName(0);
    store.append(Array.from({ length: trades }, (_, n) => row(n, mint, 100 + n)));
    const bad = row(9_960, mint, 9_960, { blockTime: 0, transactionIndex: 0 });
    store.append([bad]);
    assert.equal(store.historyStatus().orderingUncertain, false);
    const fixed = row(9_960, mint, 9_960, { blockTime: 1_800_000_100 });
    delete fixed.transactionIndex;
    new FileEventStore(path, quiet).append([fixed]);
    const fresh = new FileEventStore(path, quiet);
    assert.equal(store.historyStatus().orderingUncertain, true);
    assert.equal(store.historyStatus().orderingUncertain, fresh.historyStatus().orderingUncertain);
  });
}

test("a malformed journal line does not make reads validate a quiet mint's rows", t => {
  const path = join(directory(t), "events.jsonl");
  new FileEventStore(path, quiet).append([row(1, mintName(0), 100)]);
  appendFileSync(path, '{"slot":5}\n');
  const store = new FileEventStore(path, quiet);
  assert.equal(store.healthObservation().state, "degraded");
  const stored = (store as unknown as { view: { events: EventEnvelope[] } }).view.events[0]!, source = stored.source;
  let checks = 0;
  Object.defineProperty(stored, "source", { enumerable: true, get() { checks += 1; return source; } });
  assert.equal(store.candleHistoryPage(mintName(0), "1m", 10).total, 1);
  assert.equal(checks, 0);
});

test("trades of a mint keep one copy of its addresses, also of a pool that comes later", t => {
  setFlagsFromString("--expose-gc");
  const gc = runInNewContext("gc") as () => void, path = join(directory(t), "events.jsonl"), length = 20_000, count = 200;
  // Addresses far longer than real ones, so that a second copy per row shows in the heap.
  const mint = "M".repeat(length), pool = "P".repeat(length), quoteMint = "Q".repeat(length);
  for (let n = 0; n < count; n += 1) {
    const event = row(n, mint, 100 + n, n === 0 ? {} : { pool });
    const line = { ...event, payload: { ...(event.payload as object), quoteMint } };
    appendFileSync(path, JSON.stringify(line, (_, item: unknown) => typeof item === "bigint" ? String(item) : item) + "\n");
  }
  gc();
  const before = process.memoryUsage().heapUsed, store = new FileEventStore(path, quiet);
  gc();
  const used = process.memoryUsage().heapUsed - before;
  assert.equal(store.size(), count);
  assert.ok(used < length * count / 2, "a copy per row of any one address is " + length * count + " bytes; used " + used);
});
