// Synthetic and offline: a made-up chain behind a stub transport. More new rows than one page shows.
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import {
  createRpcFetcher, getTransaction, RpcError,
  type FetchLike, type RpcFetchBatch, type RpcHistoryGap, type RpcLossGap, type RpcTransactionLike,
} from "../src/fetcher.js";
import { readBlock } from "../src/block-read.js";
import { createPause } from "../src/read-plan.js";

const url = "https://rpc.example.invalid";
const ADDRESS = "ADDR";
const PAGE = 10;
/** The listing, ten reads, ten positions and one version sample. */
const FULL_PAGE_COST = 22;

interface Row { signature: string; slot: number; err: unknown }
interface Call { method: string; target: string; params: [string | number, Record<string, unknown>]; full: boolean }
type Answer = Awaited<ReturnType<FetchLike>> & { body?: ReadableStream<Uint8Array> | null };

const json = (result: unknown) => JSON.stringify({ jsonrpc: "2.0", id: 1, result });
const reply = (text: string, status = 200): Answer => ({ ok: status === 200, status, text: async () => text });
/** The body in pieces of `step` bytes, so that every boundary falls inside a transaction sooner or later. */
function streamed(text: string, step = 997, onCancel = () => {}): Answer {
  const bytes = Buffer.from(text);
  let at = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (at >= bytes.length) return controller.close();
      controller.enqueue(new Uint8Array(bytes.subarray(at, at + step)));
      at += step;
    },
    cancel: onCancel,
  });
  return { ...reply(text), body };
}

function createChain() {
  const rows: Row[] = [];
  const blocks = new Map<number, string[]>();
  let slot = 1_000;
  return {
    rows,
    /** `count` rows, `perSlot` in each slot. */
    grow(count: number, perSlot = 1, err: (at: number) => unknown = () => null) {
      for (let at = 0; at < count; at += 1) {
        if (at % perSlot === 0) slot += 1;
        const row = { signature: "s" + rows.length, slot, err: err(at) };
        rows.push(row);
        if (!blocks.has(slot)) blocks.set(slot, ["vote" + slot]);
        blocks.get(slot)!.push(row.signature);
      }
    },
    skip(slots: number) { slot += slots; },
    position: (row: Row) => blocks.get(row.slot)!.indexOf(row.signature),
    /** The same body, alone or inside its block. Text with quotes, brackets and non-ASCII on purpose. */
    record: ({ signature, err }: Row) => ({
      transaction: { signatures: [signature], message: { accountKeys: ["K" + signature, ADDRESS], addressTableLookups: [{}] } },
      meta: {
        err, logMessages: ["log \"{[\\" + signature + "]}é"], innerInstructions: [{ index: 0, of: signature }],
        loadedAddresses: { writable: ["W" + signature], readonly: ["R"] },
      },
      version: 0,
    }),
    list({ params: [, options] }: Call): Row[] {
      const find = (key: string) => rows.findIndex((row) => row.signature === options[key]);
      const end = options.before === undefined ? rows.length : find("before");
      const start = options.until === undefined ? 0 : find("until") + 1;
      return rows.slice(Math.max(start, end - (options.limit as number)), end).reverse();
    },
    answer(call: Call): Answer {
      if (call.method === "getSignaturesForAddress") {
        return reply(json(this.list(call).map((row) => ({ ...row, blockTime: row.slot + 5 }))));
      }
      if (call.method === "getTransaction") {
        const row = rows[Number(call.target.slice(1))]!;
        if (call.params[1].encoding === "base64") {
          return reply(json({ transaction: [Buffer.from([0x81, 1, 0, 16]).toString("base64"), "base64"] }));
        }
        return reply(json({ slot: row.slot, blockTime: row.slot + 5, ...this.record(row) }));
      }
      const listed = blocks.get(Number(call.target))!;
      return call.full ? streamed(json(this.block(Number(call.target)))) : reply(json({ signatures: listed }));
    },
    block: (at: number) => ({
      blockhash: "h", blockTime: at + 5,
      transactions: blocks.get(at)!.map((signature) => signature.startsWith("vote")
        ? { transaction: { signatures: [signature], message: { accountKeys: ["V"] } }, meta: null, version: "legacy" }
        : chainRecord(signature)),
    }),
  };
  function chainRecord(signature: string) {
    const { transaction, meta, version } = chain().record(rows[Number(signature.slice(1))]!);
    return { transaction, meta, version };
  }
  function chain() { return api!; }
}
let api: ReturnType<typeof createChain> | undefined;

function setup(t: TestContext, answer?: (call: Call, chain: ReturnType<typeof createChain>) => Answer | Promise<Answer> | undefined, catchUp = true, options: { remember?: number; maxUnresolved?: number } = {}) {
  const chain = createChain();
  api = chain;
  let calls: Call[] = [];
  let clock = 0;
  t.mock.method(performance, "now", () => clock);
  const signals: Array<AbortSignal | undefined> = [];
  const fetchImpl: FetchLike = async (_url, init) => {
    const { method, params } = JSON.parse(init.body) as { method: string; params: Call["params"] };
    const call = { method, params, target: String(params[0]), full: params[1].transactionDetails === "full" };
    calls.push(call);
    signals.push(init.signal);
    return await answer?.(call, chain) ?? chain.answer(call);
  };
  const fetcher = createRpcFetcher({ url, address: ADDRESS, fetchImpl, limit: PAGE, versionSampleEvery: 10, ...options, ...catchUp ? { catchUp } : {} });
  return {
    chain, fetcher, fetchImpl, signals,
    pass(ms: number) { clock += ms; },
    /** One poll, a few seconds after the last one, and the requests it sent. */
    async poll(): Promise<{ batch: RpcFetchBatch; error?: unknown; calls: Call[] }> {
      calls = [];
      clock += 4_000;
      try {
        return { batch: await fetcher.fetchBatch(), calls };
      } catch (error) {
        assert.ok(error instanceof RpcError);
        return { batch: Object.assign([], { historyGaps: error.historyGaps, waitingGaps: error.waitingGaps }), error, calls };
      }
    },
  };
}

const names = (batch: readonly { signature: string }[]) => batch.map((row) => row.signature);
const lossOf = (batch: RpcFetchBatch) =>
  (batch.historyGaps ?? []).filter((entry): entry is RpcLossGap => !("signature" in entry)).map((entry) => entry.slot);
const namedGaps = (batch: RpcFetchBatch) =>
  (batch.historyGaps ?? []).filter((entry): entry is RpcHistoryGap => "signature" in entry);
/** The slots of rows that wait, oldest first. */
const waitingOf = (batch: RpcFetchBatch) => batch.waitingGaps?.map(({ slot, ...rest }) => {
  assert.deepEqual(rest, { reason: "fetch-unavailable" });
  return slot;
}).sort((a, b) => a - b);
const fullReads = (calls: readonly Call[]) => calls.filter((call) => call.full).length;

test("up to one page of new rows sends the plain window's requests, in order", async (t) => {
  const { chain, poll } = setup(t);
  chain.grow(30);
  await poll();
  for (const count of [1, 4, PAGE - 1, PAGE, 0]) {
    chain.grow(count, 2);
    const fresh = chain.rows.slice(chain.rows.length - count);
    const { batch, calls } = await poll();
    assert.deepEqual(names(batch), names(fresh));
    const plain = calls.filter((call) => call.params[1].encoding !== "base64");
    assert.deepEqual(plain.map((call) => call.method + " " + call.target), [
      "getSignaturesForAddress ADDR", ...names(fresh).map((name) => "getTransaction " + name),
      ...[...new Set(fresh.map((row) => row.slot))].map((slot) => "getBlock " + slot),
    ]);
    assert.deepEqual(calls[0]!.params, [ADDRESS, { limit: PAGE + 1, commitment: "finalized" }]);
    assert.equal(fullReads(calls), 0);
    assert.equal(batch.historyGaps, undefined);
  }
});

test("switched off, a burst costs the plain page's requests and leaves a gap", async (t) => {
  const { chain, poll, fetcher } = setup(t, undefined, false);
  chain.grow(30);
  await poll();
  chain.grow(200, 14);
  const { batch, calls } = await poll();
  const page = chain.rows.slice(-PAGE);
  assert.deepEqual(names(batch), names(page));
  assert.deepEqual(calls[0]!.params, [ADDRESS, { limit: PAGE + 1, commitment: "finalized" }]);
  assert.deepEqual(calls.filter((call) => call.params[1].encoding !== "base64").map((call) => call.method + " " + call.target), [
    "getSignaturesForAddress ADDR", ...names(page).map((name) => "getTransaction " + name),
    ...[...new Set(page.map((row) => row.slot))].map((slot) => "getBlock " + slot),
  ]);
  assert.equal(fullReads(calls), 0);
  assert.deepEqual(lossOf(batch), [null, chain.rows.at(-PAGE - 1)!.slot], "the row next to the page is known to be lost");
  assert.equal(fetcher.status().unresolved, 0, "nothing waits");
  assert.equal(batch.waitingGaps, undefined);
  for (const catchUp of ["1", 1, null] as unknown[]) {
    assert.throws(() => createRpcFetcher({ url, address: ADDRESS, fetchImpl: async () => reply(""), catchUp: catchUp as boolean }),
      { name: "TypeError", message: "catchUp must be true or false" });
  }
});

test("a burst arrives whole, equal to single reads, for the price of one full page", async (t) => {
  const { chain, poll, fetchImpl } = setup(t);
  chain.grow(30);
  await poll();
  chain.grow(200, 14, (at) => at % 5 === 0 ? { InstructionError: [0, { Custom: 6_000 }] } : null);
  const { batch, calls } = await poll();
  const fresh = chain.rows.slice(30);
  assert.deepEqual(calls[1]!.params[1], {
    limit: 1_000, commitment: "finalized", before: chain.rows.at(-PAGE - 1)!.signature, until: chain.rows[30 - PAGE]!.signature,
  });
  assert.deepEqual(names(batch).sort(), names(fresh).sort());
  assert.deepEqual(batch.map((row) => row.slot), [...batch.map((row) => row.slot)].sort((a, b) => a - b), "oldest slot first");
  assert.ok(calls.length <= FULL_PAGE_COST, calls.length + " requests");
  assert.ok(fullReads(calls) > 0);
  for (const transaction of batch) {
    const row = fresh.find((entry) => entry.signature === transaction.signature)!;
    if (row.err !== null) {
      assert.deepEqual(transaction.meta?.err, row.err);
      continue;
    }
    const single: RpcTransactionLike = { ...(await getTransaction({ url, fetchImpl, signature: row.signature }))!, transactionIndex: chain.position(row) };
    const { version: _sampled, ...received } = transaction;
    assert.deepEqual(received, single);
  }
  assert.equal(batch.filter((row) => row.version !== undefined).length, 1, "one version sample, as in a plain poll");
  assert.equal(batch.historyGaps, undefined);
  assert.deepEqual((await poll()).calls.length, 1, "nothing is left over");
});

test("few rows over a page are read singly when that fits", async (t) => {
  const { chain, poll } = setup(t);
  chain.grow(30);
  await poll();
  chain.grow(14, 7);
  const { batch, calls } = await poll();
  assert.equal(batch.length, 14);
  assert.equal(fullReads(calls), 0);
  assert.ok(calls.length <= FULL_PAGE_COST);
});

for (const [name, refuse] of [
  ["refused", () => reply("no", 400)],
  ["refused with a body that looks right", (text: string) => ({ ...streamed(text), ok: false, status: 500 })],
  ["served without a stream", (text: string) => reply(text)],
  ["an RPC error", () => streamed(JSON.stringify({ jsonrpc: "2.0", id: 1, error: { code: -32_009, message: "x", data: [[{}]] } }))],
  ["cut off", (text: string) => streamed(text.slice(0, -40))],
  ["listed under another name", (text: string) => streamed(text.replace("\"transactions\"", "\"rewards\""))],
  ["with one signature twice", (text: string) => streamed(text.replaceAll(/"signatures":\["s\d+"\]/g, "\"signatures\":[\"s1\"]"))],
] as const) {
  test("blocks " + name + ": one probe, then single reads of the newest rows until a long pause ends", async (t) => {
    let probes = 0;
    const { chain, poll, pass } = setup(t, (call, world) => {
      if (!call.full) return undefined;
      probes += 1;
      return refuse(json(world.block(Number(call.target))));
    });
    chain.grow(30);
    await poll();
    for (let round = 0; round < 5; round += 1) {
      chain.grow(40, 5);
      const { batch, calls, error } = await poll();
      assert.equal(error, undefined);
      assert.ok(calls.length <= FULL_PAGE_COST);
      const newest = names(chain.rows.slice(-PAGE));
      assert.deepEqual(newest.filter((signature) => !names(batch).includes(signature)), [], "all that the plain window reads");
      assert.ok(batch.every((row) => row.transactionIndex !== undefined));
    }
    assert.equal(probes, 1);
    pass(300_000);
    chain.grow(40, 5);
    await poll();
    assert.equal(probes, 2);
  });
}

for (const [name, stalls] of [
  ["block", (call: Call) => call.full],
  ["second listing", (call: Call) => call.params[1].before !== undefined],
] as const) test("a " + name + " that never answers costs two seconds", async (t) => {
  let cancelled = 0;
  const { chain, poll, signals } = setup(t, (call) => stalls(call) ? {
    ...reply(""), text: () => new Promise(() => {}), body: new ReadableStream<Uint8Array>({ cancel() { cancelled += 1; } }),
  } : undefined);
  chain.grow(30);
  await poll();
  chain.grow(40, 5);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  signals.length = 0;
  const running = poll();
  const turn = () => new Promise<void>((resolve) => { setImmediate(resolve); });
  while (!signals.some((signal) => signal !== undefined)) await turn();
  for (let count = 0; count < 5; count += 1) await turn();
  t.mock.timers.tick(1_999);
  await turn();
  assert.equal(signals.at(-1)?.aborted, false);
  t.mock.timers.tick(1);
  const { batch, error } = await running;
  assert.equal(error, undefined);
  assert.ok(batch.length >= PAGE);
  assert.equal(cancelled, 1, "the connection is closed, even if fetch forgot the signal");
});

test("a position that the block's own rows contradict stays unknown", async (t) => {
  const { chain, poll } = setup(t, (call, world) => {
    if (!call.full) return undefined;
    const block = world.block(Number(call.target));
    return streamed(json({ ...block, transactions: block.transactions.map((row, at) => ({ ...row, transactionIndex: at === 2 ? 9 : at })) }));
  });
  chain.grow(30);
  await poll();
  chain.grow(200, 14);
  const { batch, calls } = await poll();
  const full = new Set(calls.filter((call) => call.full).map((call) => Number(call.target)));
  const fromBlocks = chain.rows.filter((row) => full.has(row.slot));
  assert.ok(fromBlocks.length > 0);
  for (const row of fromBlocks) {
    const position = chain.position(row);
    assert.equal(batch.find((entry) => entry.signature === row.signature)!.transactionIndex, position === 2 ? undefined : position);
  }
});

test("reading a block stops at the size limit", async (t) => {
  let sent = 0;
  let cancelled = false;
  const megabyte = new Uint8Array(1_048_576).fill(0x20);
  const { chain, poll } = setup(t, (call) => call.full ? {
    ...reply(""),
    body: new ReadableStream<Uint8Array>({ pull(to) { sent += 1; to.enqueue(megabyte); }, cancel() { cancelled = true; } }),
  } : undefined);
  chain.grow(30);
  await poll();
  chain.grow(40, 5);
  assert.ok((await poll()).batch.length >= PAGE);
  assert.ok(cancelled);
  assert.ok(sent <= 19, sent + " MiB asked for");
});

test("a provider that ignores `until` causes no gap and no read of old history", async (t) => {
  const { chain, poll } = setup(t, (call, world) => {
    if (call.method !== "getSignaturesForAddress") return undefined;
    const { until: _ignored, ...options } = call.params[1];
    return world.answer({ ...call, params: [call.params[0], options] });
  });
  chain.grow(300);
  await poll();
  const start = names(chain.rows).slice(-PAGE - PAGE);
  chain.grow(60, 6);
  const { batch } = await poll();
  assert.equal(batch.historyGaps, undefined);
  assert.deepEqual(names(batch).filter((signature) => Number(signature.slice(1)) < Number(start[0]!.slice(1))), []);
  assert.deepEqual(names(chain.rows.slice(300)).filter((signature) => !names(batch).includes(signature)), []);
});

test("a fetcher that remembers nothing still sees that the second listing reaches back", async (t) => {
  const { chain, poll } = setup(t, undefined, true, { remember: 0 });
  chain.grow(30);
  await poll();
  chain.grow(60, 6);
  const { batch } = await poll();
  assert.equal(batch.historyGaps, undefined);
  assert.deepEqual(names(batch).sort(), names(chain.rows.slice(30)).sort());
});

for (const [name, broken] of [
  ["is refused", () => reply("no", 400)],
  ["is shorter than asked and does not reach back", (rows: unknown[]) => reply(json(rows.slice(0, 3)))],
] as const) {
  test("when the second listing " + name + ", the page is read as before and the loss is recorded", async (t) => {
    const { chain, poll } = setup(t, (call, world) => call.params[1].before === undefined ? undefined
      : broken(world.list(call).map((row) => ({ ...row, blockTime: 1 }))));
    chain.grow(30);
    await poll();
    const last = chain.rows.at(-1)!.slot;
    chain.grow(60, 6);
    const { batch, error } = await poll();
    assert.equal(error, undefined);
    assert.deepEqual(names(chain.rows.slice(-PAGE)).filter((signature) => !names(batch).includes(signature)), []);
    const [unknown, from, to] = lossOf(batch);
    assert.equal(unknown, null);
    assert.equal(from, last);
    assert.ok(to! > last && to! <= chain.rows.at(-PAGE)!.slot);
    chain.grow(60, 6);
    const { calls } = await poll();
    assert.equal(calls.some((call) => call.params[1].before !== undefined), !name.includes("refused"), "asked again");
  });
}

test("rows that do not fit wait behind newer ones, and are given up with a gap", async (t) => {
  const { chain, poll, fetcher } = setup(t, (call) => call.full ? reply("no", 400) : undefined);
  chain.grow(30);
  await poll();
  chain.grow(60);
  const first = await poll();
  assert.deepEqual(names(first.batch), names(chain.rows.slice(-first.batch.length)), "the newest");
  assert.equal(first.batch.historyGaps, undefined, "waiting is not lost");
  const waiting = 60 - first.batch.length;
  assert.equal(fetcher.status().unresolved, waiting);
  assert.deepEqual(waitingOf(first.batch), chain.rows.slice(30, 30 + waiting).map((row) => row.slot), "but it is named");

  chain.grow(2);
  const second = await poll();
  assert.deepEqual(names(chain.rows.slice(-2)).filter((signature) => !names(second.batch).includes(signature)), []);
  assert.ok(second.batch.length > 2, "spare requests go to the rows that wait");

  chain.skip(160);
  chain.grow(1);
  const late = await poll();
  assert.deepEqual(lossOf(late.batch), []);
  const still = fetcher.status().unresolved;
  assert.equal(waitingOf(late.batch)!.length, still);
  chain.skip(1_000);
  chain.grow(1);
  const third = await poll();
  const delivered = new Set([first, second, late, third].flatMap(({ batch }) => names(batch)));
  const lost = chain.rows.slice(30).filter((row) => !delivered.has(row.signature));
  assert.ok(lost.length > 0 && lost.length < still);
  assert.deepEqual(lossOf(third.batch), [null, lost[0]!.slot, lost.at(-1)!.slot]);
  assert.deepEqual(waitingOf(third.batch), []);
  assert.equal(fetcher.status().expired, lost.length);
  assert.equal(fetcher.status().unresolved, 0);
});

test("a poll that fails names the rows that wait, unless it did not get as far as the listing", async (t) => {
  let refused = "";
  const { chain, poll, fetcher } = setup(t, (call) => call.full ? reply("no", 400) : call.method === refused ? reply("no", 503) : undefined);
  chain.grow(30);
  await poll();
  chain.grow(60, 5);
  refused = "getTransaction";
  const failed = await poll();
  assert.ok(failed.error !== undefined);
  assert.equal(new Set(waitingOf(failed.batch)).size, waitingOf(failed.batch)!.length, "each slot once");
  assert.ok(waitingOf(failed.batch)!.length > 0);
  refused = "getSignaturesForAddress";
  assert.equal(waitingOf((await poll()).batch), undefined);
  refused = "";
  for (let left = Infinity; left > 0;) {
    const { batch } = await poll();
    assert.ok(waitingOf(batch)!.length <= left);
    left = waitingOf(batch)!.length;
  }
  assert.equal(fetcher.status().unresolved, 0);
});

test("without blocks, older rows are only listed when some of them can be read", async (t) => {
  const { chain, poll } = setup(t, (call) => call.full ? reply("no", 400) : undefined);
  chain.grow(30);
  await poll();
  chain.grow(40, 5);
  await poll();
  chain.grow(60);
  const { calls, batch } = await poll();
  assert.equal(calls.filter((call) => call.method === "getSignaturesForAddress").length, 1);
  assert.equal(batch.length, PAGE);
  assert.equal(lossOf(batch).filter((slot) => slot !== null).length, 2);
});

test("at most a thousand rows wait", async (t) => {
  const { chain, poll, fetcher } = setup(t, (call) => call.full ? reply("no", 400) : undefined);
  chain.grow(30);
  await poll();
  chain.grow(900, 10);
  await poll();
  chain.grow(900, 10);
  const { batch } = await poll();
  assert.equal(fetcher.status().unresolved, 1_000);
  assert.ok(lossOf(batch).length > 0);
});

for (const catchUp of [false, true]) {
  test("wherever the known row stands in a page, all rows beside it arrive, catchUp " + catchUp, async (t) => {
    for (let at = 0; at <= PAGE; at += 1) {
      let odd = false;
      const { chain, poll } = setup(t, (call, world) => {
        if (!odd || call.method !== "getSignaturesForAddress") return undefined;
        const rows = world.list(call);
        rows.splice(at, 0, rows.pop()!);
        return reply(json(rows.map((row) => ({ ...row, blockTime: 1 }))));
      }, catchUp);
      chain.grow(30);
      const got = names((await poll()).batch);
      chain.grow(PAGE, PAGE);
      odd = true;
      const page = await poll();
      odd = false;
      got.push(...names(page.batch));
      assert.deepEqual(page.batch.historyGaps, undefined, "position " + at);
      // New rows at once: a quiet poll would show, and so repair, what the odd page lost.
      for (const count of [PAGE, 4, 0]) {
        chain.grow(count, 2);
        const { batch } = await poll();
        got.push(...names(batch));
        assert.deepEqual(lossOf(batch), []);
      }
      assert.deepEqual(got.sort(), names(chain.rows.slice(20)).sort(), "position " + at);
    }
  });
}

test("rows behind a known one also arrive while others wait", async (t) => {
  let odd = false;
  const { chain, poll, fetcher } = setup(t, (call, world) => {
    if (call.full) return reply("no", 400);
    if (!odd || call.method !== "getSignaturesForAddress") return undefined;
    const rows = world.list(call);
    rows.splice(PAGE - 1, 0, rows.pop()!);
    return reply(json(rows.map((row) => ({ ...row, blockTime: 1 }))));
  });
  chain.grow(30);
  const got = names((await poll()).batch);
  chain.grow(60);
  got.push(...names((await poll()).batch));
  assert.ok(fetcher.status().unresolved > 0);
  chain.grow(PAGE, PAGE);
  odd = true;
  got.push(...names((await poll()).batch));
  odd = false;
  chain.grow(PAGE, PAGE);
  while (fetcher.status().unresolved > 0) got.push(...names((await poll()).batch));
  assert.deepEqual(got.sort(), names(chain.rows.slice(20)).sort());
});

/** A block without these rows. All behind them move up one place. */
const without = (world: ReturnType<typeof createChain>, call: Call, missing: readonly string[]) => {
  const block = world.block(Number(call.target));
  return streamed(json({ ...block, transactions: block.transactions.filter((row) => !missing.includes(row.transaction.signatures[0]!)) }));
};
/** No position is wrong, and so no two rows of a slot share one. Returns how many are known. */
const knownPositions = (chain: ReturnType<typeof createChain>, batch: RpcFetchBatch) => batch.filter((entry) => {
  if (entry.transactionIndex === undefined) return false;
  assert.equal(entry.transactionIndex, chain.position(chain.rows[Number(entry.signature.slice(1))]!), entry.signature);
  return true;
}).length;

for (const [name, listLacks, known] of [["has every row", false, 60], ["lacks it too", true, 0]] as const) {
  test("a block without a listed row gives no positions: they come from the signature list, unless that " + name, async (t) => {
    const missing = "s88";
    const { chain, poll } = setup(t, (call, world) => {
      if (call.full) return without(world, call, [missing]);
      if (!listLacks || call.method !== "getBlock") return undefined;
      return reply(json({ signatures: names(world.rows.filter((row) => row.slot === Number(call.target) && row.signature !== missing)) }));
    });
    chain.grow(30);
    await poll();
    chain.grow(60, 60);
    const { batch, calls } = await poll();
    assert.equal(fullReads(calls), 1);
    assert.deepEqual(names(batch).sort(), names(chain.rows.slice(30)).sort(), "the missing one is read alone");
    assert.equal(knownPositions(chain, batch), known);
    assert.ok(calls.length <= FULL_PAGE_COST);
  });
}

test("a block without a reverted row, or without one that an earlier poll delivered, gives no positions", async (t) => {
  let missing: string[] | undefined;
  const { chain, poll, pass } = setup(t, (call, world) => !call.full ? undefined
    : missing === undefined ? reply("no", 400) : without(world, call, missing));
  chain.grow(30);
  await poll();
  chain.grow(60, 60);
  const first = await poll();
  assert.ok(first.batch.length > 0 && first.batch.length < 60);
  assert.equal(knownPositions(chain, first.batch), first.batch.length);
  // The newest of a slot are read first. Take one that has rows both before and behind it out of the block.
  missing = [first.batch[0]!.signature];
  chain.grow(1);
  pass(300_000);
  const second = await poll();
  assert.equal(fullReads(second.calls), 1);
  const slot = first.batch[0]!.slot;
  assert.equal(knownPositions(chain, Object.assign(second.batch.filter((row) => row.slot === slot), {})), 0);
  assert.equal(new Set([...names(first.batch), ...names(second.batch)]).size, 61, "all are delivered all the same");

  chain.grow(60, 60, (at) => at === 5 ? "AccountInUse" : null);
  missing = [chain.rows.at(-55)!.signature];
  const third = await poll();
  assert.equal(fullReads(third.calls), 1);
  assert.equal(third.batch.length, 60);
  assert.equal(knownPositions(chain, third.batch), 0);
});

test("a row read in a later poll shares no position with what a short block gave", async (t) => {
  let missing = "s50";
  const { chain, poll, fetcher } = setup(t, (call, world) => {
    // Without the transaction of another program, which nobody can know of, every position is one too low.
    if (call.full) {
      const { transactions, ...block } = world.block(Number(call.target));
      return streamed(json({ ...block, transactions: transactions.slice(1).map((row) =>
        row.transaction.signatures[0] === "s50" ? { ...row, meta: null } : row) }));
    }
    return call.method === "getTransaction" && call.target === missing ? reply(json(null)) : undefined;
  });
  chain.grow(30);
  await poll();
  chain.grow(60, 60);
  const first = await poll();
  assert.equal(first.batch.length, 59);
  missing = "";
  const { batch } = await poll();
  assert.deepEqual(names(batch), ["s50"]);
  assert.equal(fetcher.status().unresolved, 0);
  const positions = [...first.batch, ...batch].flatMap((row) => row.transactionIndex ?? []);
  assert.equal(new Set(positions).size, positions.length);
});

const POOR_EVIDENCE: ReadonlyArray<readonly [string, (row: Record<string, unknown>) => Record<string, unknown>]> = [
  ["no metadata", (row) => ({ ...row, meta: null })],
  ["no logs", (row) => ({ ...row, meta: { ...row.meta as object, logMessages: null } })],
  ["an empty list of logs", (row) => ({ ...row, meta: { ...row.meta as object, logMessages: [] } })],
  ["an error that the listing does not have", (row) => ({ ...row, meta: { ...row.meta as object, err: "AccountInUse" } })],
];
for (const [name, spoil] of POOR_EVIDENCE) {
  test("a row that its block shows with " + name + " is read alone", async (t) => {
    const poor = ["s35", "s80"];
    const { chain, poll } = setup(t, (call, world) => {
      if (!call.full) return undefined;
      const block = world.block(Number(call.target));
      return streamed(json({ ...block, transactions: block.transactions.map((row) =>
        poor.includes(row.transaction.signatures[0]!) ? spoil(row) : row) }));
    });
    chain.grow(30);
    await poll();
    chain.grow(60, 60);
    const { batch, calls } = await poll();
    assert.deepEqual(calls.filter((call) => call.method === "getTransaction" && call.params[1].encoding === "json").map((call) => call.target).sort(), poor);
    assert.deepEqual(names(batch).sort(), names(chain.rows.slice(30)).sort());
    for (const signature of poor) {
      assert.deepEqual(batch.find((row) => row.signature === signature)!.meta?.logMessages, chain.record(chain.rows[Number(signature.slice(1))]!).meta.logMessages);
    }
    assert.equal(knownPositions(chain, batch), 60);
    assert.equal(batch.historyGaps, undefined);
  });
}

for (const recovers of [true, false]) {
  test("a success without logs or time is never taken as seen: retried, then " + (recovers ? "delivered" : "a gap"), async (t) => {
    let poor = true;
    const { chain, poll, fetcher } = setup(t, (call, world) => {
      if (!poor) return undefined;
      if (call.full) return streamed(json({ ...world.block(Number(call.target)), blockTime: null }));
      if (call.target !== "s88" || call.params[1].encoding === "base64") return undefined;
      const row = world.rows[88]!;
      return reply(json({ slot: row.slot, blockTime: null, ...world.record(row) }));
    });
    chain.grow(30);
    await poll();
    chain.grow(60, 60);
    const got = new Map<string, string>();
    for (let round = 1; fetcher.status().unresolved > 0 || round === 1; round += 1) {
      const { batch } = await poll();
      for (const row of batch) got.set(row.signature, "delivered");
      for (const entry of namedGaps(batch)) got.set(entry.signature, entry.reason + " " + entry.attempts);
      if (round === 1) assert.equal(got.get("s88"), "fetch-unavailable 1");
      if (round === 2 && recovers) poor = false;
      assert.ok(round < 20);
    }
    assert.equal(got.get("s88"), recovers ? "delivered" : "fetch-expired 3");
    got.delete("s88");
    assert.deepEqual([...got].filter(([, state]) => state !== "delivered"), []);
    assert.equal(got.size, 59);
  });
}

/** What readBlock makes of a body that arrives in pieces of `step` bytes. */
const blockOf = async (body: string, step = 7) => {
  try {
    const { transactions } = await readBlock({
      url, address: ADDRESS, slot: 1, signal: new AbortController().signal, fetchImpl: async () => streamed(body, step),
    });
    return [...transactions].map(([signature, { index }]) => signature + "@" + index);
  } catch {
    return "refused";
  }
};
const inBlock = (signature: string, address = ADDRESS) =>
  JSON.stringify({ transaction: { signatures: [signature], message: { accountKeys: [address, "{\"transactions\":["] } }, meta: { list: [[{}]] } });

test("only the objects of result.transactions are transactions of the block", async () => {
  const [a, b, vote] = [inBlock("a"), inBlock("b"), inBlock("v", "V")];
  const answer = (result: string) => "{\"jsonrpc\":\"2.0\",\"id\":1,\"result\":" + result + "}";
  const good = "\"transactions\": [ " + [vote, a, vote, b].join(" ,\n") + " ]";
  for (const body of [
    answer("{" + good + "}"),
    answer("{\"rewards\":[" + a + ",{}],\"blockTime\":1," + good + "}"),
    answer("{" + good + ",\"rewards\":[" + b + "],\"other\":{\"transactions\":[" + a + "]}}"),
    "{\"transactions\":[" + a + "],\"other\":{\"transactions\":[1]},\"result\":{" + good + "},\"jsonrpc\":\"2.0\",\"id\":1}",
  ]) for (let step = 1; step < 40; step += 1) assert.deepEqual(await blockOf(body, step), ["a@1", "b@3"], body);
  assert.deepEqual(await blockOf(answer("{\"transactions\":[]}")), []);

  for (const element of ["0", "1", "null", "true", "\"" + ADDRESS + "\"", "[" + a + "]", "[]"]) {
    for (const list of [[element], [a, element], [element, a], [a, element, b]]) {
      assert.equal(await blockOf(answer("{\"transactions\":[" + list.join() + "]}")), "refused", list.join());
    }
  }
  for (const body of [
    answer("{\"rewards\":[" + a + "," + b + "],\"transactions\":[0,0]}"),
    answer("{\"transactions\":[0,0],\"rewards\":[" + a + "," + b + "]}"),
    answer("{\"rewards\":[" + a + "]}"),
    answer("{\"other\":{\"transactions\":[" + a + "]}}"),
    answer("[{\"transactions\":[" + a + "]}]"),
    answer("[[" + a + "]]"),
    answer("{\"transactions\":{\"transactions\":[" + a + "]}}"),
    answer("{\"transactions\":{\"0\":" + a + "}}"),
    answer("{\"transactions\":[" + a + "],\"transactions\":[" + b + "]}"),
    answer("{\"transactions\":[],\"transactions\":[" + b + "]}"),
    answer("{\"\\u0074ransactions\":[" + a + "]}"),
    answer("{\"transactions\":[" + a + a + "]}"),
    answer("{\"transactions\":[" + a + ",]}"),
    "[" + answer("{\"transactions\":[" + a + "]}") + "]",
    "{\"jsonrpc\":\"2.0\",\"id\":1,\"other\":{\"result\":{\"transactions\":[" + a + "]}}}",
    "{\"jsonrpc\":\"2.0\",\"id\":1,\"result\":null,\"transactions\":[" + a + "]}",
  ]) assert.equal(await blockOf(body), "refused", body);
});

test("a block whose rewards look like its transactions is not believed", async (t) => {
  const { chain, poll } = setup(t, (call, world) => {
    if (!call.full) return undefined;
    const { transactions, ...block } = world.block(Number(call.target));
    return streamed(json({ ...block, rewards: transactions, transactions: transactions.map(() => 0) }));
  });
  chain.grow(30);
  await poll();
  chain.grow(60, 60);
  const { batch, calls } = await poll();
  assert.equal(fullReads(calls), 1);
  assert.equal(calls.filter((call) => call.method === "getTransaction" && call.params[1].encoding === "json").length, batch.length, "each was read alone");
});

for (const catchUp of [false, true]) {
  test("200 listed rows instead of ten cost no more than a full page, catchUp " + catchUp, async (t) => {
    let oversized = true;
    const { chain, poll, fetcher } = setup(t, (call, world) => !oversized || call.method !== "getSignaturesForAddress" ? undefined
      : reply(json(world.rows.slice(-200).reverse().map((row) => ({ ...row, blockTime: 1 })))), catchUp);
    chain.grow(300);
    if (catchUp) {
      const refused = await poll();
      assert.ok(refused.error instanceof RpcError);
      assert.deepEqual(refused.calls.map((call) => call.method), ["getSignaturesForAddress"]);
      assert.equal(fetcher.seen(), 0);
      oversized = false;
      const recovered = await poll();
      assert.equal(recovered.error, undefined);
      assert.ok(recovered.batch.length > 0);
      return;
    }
    const told = new Set<string>();
    let lost = 0;
    for (const count of [0, 0, 5, 40, 0, 0, 0, 0, 0, 0]) {
      chain.grow(count);
      const { batch, calls } = await poll();
      assert.ok(calls.length <= FULL_PAGE_COST, calls.length + " requests");
      for (const name of names(batch)) {
        assert.ok(!told.has(name));
        told.add(name);
      }
      if (told.size === PAGE) assert.ok(lossOf(batch).length > 0, "the first poll already says that it did not read all it was sent");
      lost += lossOf(batch).length;
    }
    assert.ok(lost > 0, "what it sent and nobody read is on record");
    const fresh = names(chain.rows.slice(300));
    if (catchUp) assert.deepEqual(fresh.filter((name) => !told.has(name)), []);
    assert.equal(fetcher.status().unresolved, 0);
  });

  test("two version samples due in one poll with a retry: one waits for the next poll, catchUp " + catchUp, async (t) => {
    let missing = "";
    const { chain, poll } = setup(t, (call) => call.method === "getTransaction" && call.target === missing ? reply(json(null)) : undefined, catchUp);
    chain.grow(30);
    await poll();
    chain.grow(1);
    missing = chain.rows.at(-1)!.signature;
    assert.deepEqual(namedGaps((await poll()).batch).map((entry) => entry.attempts), [1]);
    missing = "";
    chain.grow(PAGE);
    const { batch, calls } = await poll();
    assert.equal(batch.length, PAGE + 1);
    assert.ok(calls.length <= FULL_PAGE_COST + 2, calls.length + " requests");
    assert.deepEqual(batch.map((row) => row.version !== undefined), batch.map((_row, at) => at === 0));
    chain.grow(2);
    assert.deepEqual((await poll()).batch.map((row) => row.version !== undefined), [true, false], "the sample that was due");
  });
}

test("a second listing longer than asked for is cut, and the rest of it is on record", async (t) => {
  const { chain, poll, fetcher } = setup(t, (call, world) => call.params[1].before === undefined ? undefined
    : reply(json(world.rows.slice(30, world.rows.findIndex((row) => row.signature === call.params[1].before)).reverse().map((row) => ({ ...row, blockTime: 1 })))));
  chain.grow(30);
  await poll();
  const last = chain.rows.at(-1)!.slot;
  chain.grow(3_000, 10);
  const { batch, calls } = await poll();
  assert.ok(calls.length <= FULL_PAGE_COST);
  assert.ok(batch.length + fetcher.status().unresolved <= 1_000 + PAGE + 1);
  assert.deepEqual(lossOf(batch), [null, last, chain.rows.at(-1_000 - PAGE - 1)!.slot]);
});

test("a rejected poll leaves no more rows waiting than allowed, and the rest is given up with a gap", async (t) => {
  let refused = true;
  const { chain, poll, fetcher } = setup(t, (call) => refused && call.method === "getTransaction" ? reply("no", 503) : undefined,
    true, { maxUnresolved: 100 });
  chain.grow(30);
  refused = false;
  await poll();
  refused = true;
  // Too many for single reads: three full slots and the four newest of the others are read as blocks.
  chain.grow(10);
  chain.grow(120, 40);
  const { batch, error, calls } = await poll();
  assert.ok(error !== undefined);
  assert.equal(fullReads(calls), 7, "124 rows were in hand");
  const { unresolved, expired } = fetcher.status();
  const pending = namedGaps(batch).filter((entry) => entry.reason === "fetch-unavailable").length;
  assert.equal(unresolved - pending, 100);
  assert.equal(unresolved + expired, 130, "every row is accounted for");
  const slots = lossOf(batch).filter((slot) => slot !== null);
  assert.deepEqual(slots, [chain.rows[36]!.slot, chain.rows[40]!.slot], "the oldest of them go first");
  refused = false;
  const delivered = new Set<string>();
  while (fetcher.status().unresolved > 0) for (const name of names((await poll()).batch)) delivered.add(name);
  assert.equal(delivered.size, unresolved);
});

test("in a burst, an error that Solana does not write is no proof that a row reverted", async (t) => {
  const { chain, poll } = setup(t, (call, world) => call.method !== "getSignaturesForAddress" ? undefined
    : reply(json(world.list(call).map((row) => ({ ...row, blockTime: 1, err: Number(row.signature.slice(1)) % 7 === 0 ? odd[Number(row.signature.slice(1)) % odd.length] : row.err })))));
  const odd = [false, {}, "UnknownError", { InstructionError: [0, { Custom: "x" }] }, 0, ""];
  chain.grow(30);
  await poll();
  chain.grow(120, 20);
  const { batch, calls } = await poll();
  assert.ok(fullReads(calls) > 0);
  assert.deepEqual(names(batch).sort(), names(chain.rows.slice(30)).sort());
  for (const row of batch) {
    assert.equal(row.meta?.err, null);
    assert.ok(row.meta!.logMessages!.length > 0);
  }
});

test("randomised histories: nothing twice, nothing silently lost, never over the price of a full page", async (t) => {
  const met = { bursts: 0, blocks: 0, rejected: 0, loss: 0, expired: 0, poorBlocks: 0 };
  for (let seed = 1; seed <= 60; seed += 1) {
    let state = seed * 7_919;
    const random = () => (state = (state * 1_103_515_245 + 12_345) & 0x7fff_ffff) / 0x8000_0000;
    const faultRate = [0, 0.02, 0.1, 0.3][seed % 4]!;
    const burst = [8, 30, 200, 1_400][Math.floor(random() * 4)]!;
    let faults = true;
    const { chain, poll, fetcher } = setup(t, (call, world) => {
      if (call.full) met.blocks += 1;
      if (!faults || random() >= faultRate) return undefined;
      const kind = random();
      if (call.full) {
        const block = world.block(Number(call.target));
        const at = Math.floor(random() * block.transactions.length);
        met.poorBlocks += Number(kind >= 0.3);
        if (kind < 0.3) return streamed(json(block).slice(0, -30));
        if (kind < 0.6) return without(world, call, [block.transactions[at]!.transaction.signatures[0]!]);
        const spoil = POOR_EVIDENCE[Math.floor(random() * POOR_EVIDENCE.length)]![1];
        return streamed(json({ ...block, transactions: block.transactions.map((row, index) => index === at ? spoil(row) : row) }));
      }
      if (call.method === "getSignaturesForAddress" && kind < 0.5 && call.params[1].before === undefined) {
        // Out of order, but with every row.
        const rows = world.list(call);
        rows.splice(Math.floor(random() * rows.length), 0, rows.pop()!);
        return reply(json(rows.map((row) => ({ ...row, blockTime: row.slot + 5 }))));
      }
      if (kind < 0.7) throw new TypeError("synthetic connection reset");
      if (call.method === "getTransaction" && kind < 0.8) {
        const row = world.rows[Number(call.target.slice(1))]!;
        return reply(json({ slot: row.slot, blockTime: null, ...world.record(row) }));
      }
      return call.method === "getSignaturesForAddress" ? reply("no", 503) : reply(json(null));
    });
    chain.grow(30);
    const delivered = new Map<string, RpcTransactionLike>();
    const expired = new Set<string>();
    const stretches: Array<[number, number]> = [];
    let retries = 0;
    let quiet = 0;
    for (let round = 0; quiet < 3; round += 1) {
      assert.ok(round < 400, "seed " + seed + " settles");
      faults = round < 15;
      if (faults && random() < 0.8) {
        chain.grow(1 + Math.floor(random() * burst), 1 + Math.floor(random() * 15), () => random() < 0.3 ? "AccountInUse" : null);
      }
      const { batch, error, calls } = await poll();
      assert.ok(calls.length <= FULL_PAGE_COST + 2 * retries, "seed " + seed + " round " + round + ": " + calls.length);
      met.bursts += Number(calls.some((call) => call.params[1].before !== undefined));
      met.rejected += Number(error !== undefined);
      const gaps = batch.historyGaps ?? [];
      if (error === undefined || gaps.length > 0) retries = gaps.filter((entry) => entry.reason === "fetch-unavailable").length;
      for (const entry of namedGaps(batch)) if (entry.reason === "fetch-expired") expired.add(entry.signature);
      const pendingRows = gaps.filter((entry) => entry.reason === "fetch-unavailable").length;
      if (error === undefined) assert.equal(waitingOf(batch)!.length > 0, fetcher.status().unresolved > pendingRows, "seed " + seed);
      const loss = lossOf(batch).filter((slot) => slot !== null);
      if (loss.length > 0) stretches.push([Math.min(...loss), Math.max(...loss)]);
      for (const transaction of batch) {
        assert.ok(!delivered.has(transaction.signature), "seed " + seed + ": " + transaction.signature + " twice");
        delivered.set(transaction.signature, transaction);
        const row = chain.rows[Number(transaction.signature.slice(1))]!;
        assert.equal(transaction.slot, row.slot);
        assert.deepEqual(transaction.meta?.err, row.err);
        if (row.err === null) assert.deepEqual(transaction.meta?.logMessages, chain.record(row).meta.logMessages);
      }
      quiet = !faults && batch.length === 0 && error === undefined && fetcher.status().unresolved === 0 ? quiet + 1 : 0;
    }
    // A block may lack a row that nobody knew of. Then its positions are too low, but they never disagree.
    const inOrder = chain.rows.map((row) => delivered.get(row.signature)).filter((row) => row?.transactionIndex !== undefined);
    for (const [at, row] of inOrder.entries()) {
      const next = inOrder[at + 1];
      if (next?.slot === row!.slot) assert.ok(next.transactionIndex! > row!.transactionIndex!, "seed " + seed + ": order of " + next.signature);
    }
    const from = Math.min(...[...delivered.keys()].map((signature) => Number(signature.slice(1))));
    const silent = chain.rows.slice(from).filter((row) => row.err === null && !delivered.has(row.signature)
      && !expired.has(row.signature) && !stretches.some(([first, last]) => row.slot >= first && row.slot <= last));
    assert.deepEqual(names(silent), [], "seed " + seed);
    met.loss += stretches.length;
    met.expired += expired.size;
  }
  for (const [name, count] of Object.entries(met)) assert.ok(count > 0, name + " never happened");
});

test("after something worked, the first pause is short", (t) => {
  let clock = 0;
  t.mock.method(performance, "now", () => clock);
  const pause = createPause(300_000, 10_000);
  for (const ms of [300_000, 600_000]) {
    pause.fail();
    clock += ms - 1;
    assert.ok(pause.active());
    clock += 1;
    assert.ok(!pause.active());
  }
  pause.worked();
  for (const ms of [10_000, 20_000]) {
    pause.fail();
    clock += ms - 1;
    assert.ok(pause.active());
    clock += 1;
    assert.ok(!pause.active());
  }
});

for (const catchUp of [false, true]) {
  test("incomplete, truncated and contradictory transaction reads are never silently accepted, catchUp " + catchUp, async (t) => {
    let mode = 0;
    const { chain, poll } = setup(t, (call, world) => {
      if (mode === 0 || call.method !== "getTransaction" || call.params[1].encoding === "base64") return undefined;
      const row = world.rows[Number(call.target.slice(1))]!;
      const record = world.record(row);
      const meta = mode === 1 ? null
        : mode === 2 ? { ...record.meta, logMessages: ["log", "Log truncated"] }
        : mode === 3 ? { ...record.meta, err: false }
        : mode === 4 ? { ...record.meta, err: "AccountInUse" }
        : record.meta;
      return reply(json({ slot: row.slot, blockTime: mode === 5 ? null : row.slot + 5, ...record, meta }));
    }, catchUp);
    chain.grow(1);
    await poll();
    for (mode = 1; mode <= 5; mode += 1) {
      chain.grow(1);
      const signature = chain.rows.at(-1)!.signature;
      const { batch } = await poll();
      if (catchUp) {
        assert.ok(!names(batch).includes(signature), "incomplete mode " + mode);
        assert.ok(namedGaps(batch).some((entry) => entry.signature === signature && entry.reason === "fetch-unavailable"),
          "retryable gap for mode " + mode);
      } else {
        assert.ok((batch.incompleteGaps ?? []).some((entry) => "signature" in entry && entry.signature === signature && entry.reason === "fetch-expired"),
          "explicit gap for mode " + mode);
      }
      if (catchUp) {
        const failedMode = mode;
        mode = 6;
        const recovered = await poll();
        mode = failedMode;
        assert.deepEqual(names(recovered.batch), [signature], "a complete later read recovers mode " + mode);
      }
    }
  });
}

test("catch-up rejects an oversized listing before scheduling reads and recovers on the next poll", async (t) => {
  let oversized = false;
  const { chain, poll, fetcher } = setup(t, (call, world) => {
    if (!oversized || call.method !== "getSignaturesForAddress") return undefined;
    return reply(json(world.rows.slice(30).reverse().map((row) => ({ ...row, blockTime: row.slot + 5 }))));
  }, true);
  chain.grow(30);
  await poll();
  chain.grow(32);
  oversized = true;
  const refused = await poll();
  assert.ok(refused.error instanceof RpcError);
  assert.deepEqual(refused.calls.map((call) => call.method), ["getSignaturesForAddress"]);
  assert.equal(fetcher.seen(), 10);
  oversized = false;
  const { batch } = await poll();
  const delivered = new Set(names(batch));
  const gaps = new Set(namedGaps(batch).map((entry) => entry.signature));
  for (const row of chain.rows.slice(30)) {
    assert.ok(delivered.has(row.signature) || gaps.has(row.signature) || fetcher.status().unresolved > 0,
      row.signature + " is delivered, waiting or recorded as lost");
  }
  assert.ok(delivered.size > 0);
});

for (const catchUp of [false, true]) {
  test("position requests for unexpected transaction slots stay within the request ceiling, catchUp " + catchUp, async (t) => {
    const { chain, poll } = setup(t, (call, world) => {
      if (call.method === "getTransaction" && call.params[1].encoding !== "base64") {
        const row = world.rows[Number(call.target.slice(1))]!;
        return reply(json({ slot: 5_000 + Number(call.target.slice(1)), blockTime: row.slot + 5, ...world.record(row) }));
      }
      if (call.method === "getBlock" && !call.full) {
        return reply(json({ signatures: world.rows.map((row) => row.signature) }));
      }
      return undefined;
    }, catchUp);
    chain.grow(PAGE, PAGE);
    const { batch, calls } = await poll();
    assert.equal(batch.length, PAGE);
    assert.ok(calls.length <= FULL_PAGE_COST, calls.length + " requests");
    assert.ok(calls.some((call) => call.method === "getBlock"));
  });
}

test("a later burst remembers position evidence after a poll with nothing outstanding", async () => {
  interface Entry { signature: string; slot: number }
  const rows: Entry[] = [];
  let omit = false;
  const add = (count: number): void => {
    for (let i = 0; i < count; i += 1) rows.push({ signature: "s" + rows.length, slot: 100 });
  };
  const record = (row: Entry) => ({
    transaction: { signatures: [row.signature], message: { accountKeys: [ADDRESS] } },
    meta: { err: null, logMessages: ["log"], innerInstructions: [] },
  });
  let full = 0;
  const fetcher = createRpcFetcher({
    url, address: ADDRESS, limit: PAGE, catchUp: true,
    fetchImpl: async (_url, init) => {
      const { method, params } = JSON.parse(init.body) as { method: string; params: [string | number, Record<string, unknown>] };
      if (method === "getSignaturesForAddress") {
        const before = params[1].before;
        const until = params[1].until;
        const end = before === undefined ? rows.length : rows.findIndex((row) => row.signature === before);
        const start = until === undefined ? 0 : rows.findIndex((row) => row.signature === until) + 1;
        return reply(json(rows.slice(Math.max(0, end - Number(params[1].limit)), end).reverse()
          .map((row) => ({ ...row, err: null, blockTime: 105 }))));
      }
      if (method === "getTransaction") {
        const row = rows.find((entry) => entry.signature === params[0])!;
        return reply(json({ slot: row.slot, blockTime: 105, ...record(row) }));
      }
      const visible = rows.filter((row) => !omit || row.signature !== "s0");
      if (params[1].transactionDetails === "full") {
        full += 1;
        return streamed(json({ blockhash: "h", blockTime: 105, transactions: visible.map(record) }));
      }
      return reply(json({ signatures: visible.map((row) => row.signature) }));
    },
  });
  add(10);
  const first = await fetcher.fetchBatch();
  assert.equal(first.length, 10);
  assert.equal(fetcher.status().unresolved, 0);
  omit = true;
  add(25);
  const second = await fetcher.fetchBatch();
  assert.equal(second.length, 25);
  assert.equal(full, 1);
  assert.ok(second.every((row) => row.transactionIndex === undefined), "the contradictory block gives no positions");
});

for (const catchUp of [false, true]) {
  test("a transaction explicitly signed for another request is never marked seen, catchUp " + catchUp, async (t) => {
    let wrong = true;
    const { chain, poll, fetcher } = setup(t, (call, world) => {
      if (!wrong || call.method !== "getTransaction" || call.params[1].encoding === "base64") return undefined;
      const row = world.rows[Number(call.target.slice(1))]!;
      return reply(json({ slot: row.slot, blockTime: row.slot + 5, ...world.record(world.rows[0]!) }));
    }, catchUp);
    chain.grow(1);
    const initial = await poll();
    assert.equal(initial.batch.length, 1);
    chain.grow(1);
    const failed = await poll();
    assert.equal(failed.batch.length, 0);
    assert.equal(fetcher.seen(), 1);
    wrong = false;
    const recovered = await poll();
    assert.deepEqual(names(recovered.batch), ["s1"]);
  });

  test("an older first row does not hide rows dropped from an out-of-order listing, catchUp " + catchUp, async (t) => {
    let disordered = false;
    const { chain, poll, fetcher } = setup(t, (call, world) => {
      if (!disordered || call.method !== "getSignaturesForAddress") return undefined;
      if (call.params[1].before !== undefined) return reply(json([world.rows[29]!].map((row) => ({ ...row, blockTime: row.slot + 5 }))));
      return reply(json([world.rows[19]!, ...world.rows.slice(30, 40).reverse()].map((row) => ({ ...row, blockTime: row.slot + 5 }))));
    }, catchUp);
    chain.grow(30);
    await poll();
    chain.grow(10);
    disordered = true;
    const first = await poll();
    disordered = false;
    chain.grow(10);
    const second = await poll();
    const delivered = new Set([...names(first.batch), ...names(second.batch)]);
    assert.ok(delivered.has("s30"), "sorting delivers the newest ten rows instead of an already delivered old row");
    assert.equal(fetcher.status().unresolved, 0);
  });
}

test("mixed block and fallback reads leave positions unknown without a complete signature list", async (t) => {
  const { chain, poll } = setup(t, (call, world) => {
    if (world.rows.length <= 30) return undefined;
    if (call.method === "getBlock" && call.full) {
      const block = world.block(Number(call.target));
      return streamed(json({ ...block, transactions: block.transactions.slice(1).map((item) => {
        const signatures = (item.transaction as { signatures: string[] }).signatures;
        return signatures[0] === "s39" ? { ...item, meta: null } : item;
      }) }));
    }
    if (call.method === "getBlock") return reply(json(null));
    if (call.method === "getTransaction" && call.params[1].encoding === "json") {
      const row = world.rows[Number(call.target.slice(1))]!;
      return reply(json({ slot: row.slot, blockTime: row.slot + 5, transactionIndex: world.position(row), ...world.record(row) }));
    }
    return undefined;
  }, true);
  chain.grow(30);
  await poll();
  chain.grow(25, 25);
  const { batch, calls } = await poll();
  assert.equal(fullReads(calls), 1);
  assert.equal(batch.length, 25);
  assert.ok(calls.some((call) => call.method === "getTransaction" && call.target === "s39"));
  assert.ok(batch.every((row) => row.transactionIndex === undefined));
});

test("incomplete transaction gaps stay bounded", async (t) => {
  const { chain, poll } = setup(t, (call, world) => {
    if (call.method !== "getTransaction" || call.params[1].encoding === "base64") return undefined;
    const row = world.rows[Number(call.target.slice(1))]!;
    return reply(json({ slot: row.slot, blockTime: null, ...world.record(row) }));
  }, false);
  const gaps: unknown[] = [];
  for (let round = 0; round < 102; round += 1) {
    chain.grow(10);
    gaps.push(...(await poll()).batch.incompleteGaps ?? []);
  }
  assert.equal(gaps.length, 1_000);
  assert.deepEqual(gaps.at(-1), { slot: null, reason: "fetch-expired" });
});
