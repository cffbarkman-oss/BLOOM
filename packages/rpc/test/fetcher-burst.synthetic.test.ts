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

function setup(t: TestContext, answer?: (call: Call, chain: ReturnType<typeof createChain>) => Answer | Promise<Answer> | undefined, catchUp = true, options: { remember?: number; maxUnresolved?: number; spareAfterMs?: number } = {}) {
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
    async poll(signal?: AbortSignal): Promise<{ batch: RpcFetchBatch; error?: unknown; calls: Call[] }> {
      calls = [];
      clock += 4_000;
      try {
        return { batch: await fetcher.fetchBatch(signal), calls };
      } catch (error) {
        assert.ok(error instanceof RpcError);
        return { batch: Object.assign([], { historyGaps: error.historyGaps, waitingGaps: error.waitingGaps, forgottenSlots: error.forgottenSlots }), error, calls };
      }
    },
  };
}

const names = (batch: readonly { signature: string }[]) => batch.map((row) => row.signature);
const lossOf = (batch: RpcFetchBatch) =>
  (batch.historyGaps ?? []).filter((entry): entry is RpcLossGap => !("signature" in entry)).map((entry) => entry.slot);
const namedGaps = (batch: RpcFetchBatch) =>
  (batch.historyGaps ?? []).filter((entry): entry is RpcHistoryGap => "signature" in entry);
/** The slots of rows that wait, oldest first. Each slot names its rows. */
const waitingOf = (batch: RpcFetchBatch) => batch.waitingGaps?.map(({ slot, signatures, ...rest }) => {
  assert.deepEqual(rest, { reason: "fetch-unavailable" });
  assert.equal(new Set(signatures).size, signatures.length);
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
  ["with a stranger twice", (text: string) => streamed(text.replace(/"transactions":\[(.*?"version":"legacy"\}),/, "\"transactions\":[$1,$1,"))],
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

test("a block whose own rows contradict one position gives none", async (t) => {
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
  // With only some of them, a replay would put those first.
  for (const row of fromBlocks) assert.equal(batch.find((entry) => entry.signature === row.signature)!.transactionIndex, undefined);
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
  const [a, b, vote, other] = [inBlock("a"), inBlock("b"), inBlock("v", "V"), inBlock("w", "V")];
  const answer = (result: string) => "{\"jsonrpc\":\"2.0\",\"id\":1,\"result\":" + result + "}";
  const good = "\"transactions\": [ " + [vote, a, other, b].join(" ,\n") + " ]";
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
  test("two hundred rows instead of ten are refused after one request, and the next valid listing then recovers, catchUp " + catchUp, async (t) => {
    let oversized = true;
    const { chain, poll, fetcher } = setup(t, (call, world) => !oversized || call.method !== "getSignaturesForAddress" ? undefined
      : reply(json(world.rows.slice(-200).reverse().map((row) => ({ ...row, blockTime: 1 })))), catchUp);
    chain.grow(300);
    // In the first poll and in later ones, again and again.
    for (const count of [0, 5, 0]) {
      chain.grow(count);
      const { error, calls } = await poll();
      assert.ok(error instanceof RpcError);
      assert.deepEqual(calls.map((call) => call.method), ["getSignaturesForAddress"]);
      assert.equal(fetcher.seen(), 0);
    }
    oversized = false;
    assert.deepEqual(names((await poll()).batch), names(chain.rows.slice(-PAGE)));
    chain.grow(4);
    oversized = true;
    assert.ok((await poll()).error instanceof RpcError);
    oversized = false;
    const { batch } = await poll();
    assert.deepEqual(names(batch), names(chain.rows.slice(-4)), "nothing was skipped");
    assert.deepEqual(lossOf(batch), []);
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

for (const extra of [1, 9]) {
  test("a second listing with " + (1_000 + extra) + " rows is a failed one: nothing in it is read, and the stretch is a gap", async (t) => {
    const hidden = "s30";
    let long = true;
    const { chain, poll, fetcher } = setup(t, (call, world) => {
      if (!long || call.params[1].before === undefined) return undefined;
      // The rows that were asked for, then known ones again. The oldest new row stands behind the first thousand.
      const rows = world.list(call).filter((row) => row.signature !== hidden);
      const known = Array.from({ length: 1_000 + extra - rows.length - 1 }, () => world.rows[29]!);
      return reply(json([...rows, ...known, world.rows[30]!].map((row) => ({ ...row, blockTime: 1 }))));
    });
    chain.grow(30);
    await poll();
    const last = chain.rows.at(-1)!.slot;
    chain.grow(60, 6);
    const { batch, calls, error } = await poll();
    assert.equal(error, undefined);
    assert.equal(calls.filter((call) => call.params[1].before !== undefined).length, 1, "it was asked for");
    assert.ok(calls.length <= FULL_PAGE_COST);
    assert.deepEqual(names(chain.rows.slice(-PAGE - 1)).filter((signature) => !names(batch).includes(signature)), [], "the page itself arrives");
    assert.equal(batch.length + fetcher.status().unresolved, PAGE + 1, "and nothing of the listing");
    const loss = lossOf(batch);
    assert.deepEqual(loss, [null, last, chain.rows.at(-PAGE - 1)!.slot]);
    assert.ok(chain.rows[30]!.slot > loss[1]! && chain.rows[30]!.slot < loss[2]!, "the hidden row is in the stretch");
    long = false;
    chain.grow(60, 6);
    assert.equal((await poll()).calls.some((call) => call.params[1].before !== undefined), false, "and it is left alone for a while");
  });
}

for (const [name, single] of [["after a listing of one row, which leaves no row to list back to", true], ["from a provider that ignores until", false]] as const) {
  test("a late row behind the end of the last listing is read, and older history is not: " + name, async (t) => {
    const late = "s25";
    let hidden = true;
    let short = false;
    const { chain, poll, fetcher } = setup(t, (call, world) => {
      if (call.method !== "getSignaturesForAddress") return undefined;
      const { until: _until, ...options } = call.params[1];
      const rows = world.list({ ...call, params: [call.params[0], options] } as Call).filter((row) => !hidden || row.signature !== late);
      return reply(json((short ? rows.slice(0, 1) : rows).map((row) => ({ ...row, blockTime: 1 }))));
    });
    const got: string[] = [];
    const loss: unknown[] = [];
    const run = async () => {
      const { batch, calls } = await poll();
      got.push(...names(batch));
      loss.push(...lossOf(batch));
      assert.ok(calls.length <= FULL_PAGE_COST);
      return calls;
    };
    chain.grow(30);
    await run();
    chain.grow(PAGE);
    await run();
    short = single;
    if (single) await run();
    short = false;
    hidden = false;
    chain.grow(30);
    const calls = await run();
    const [older] = calls.filter((call) => call.params[1].before !== undefined);
    assert.equal(older!.params[1].until === undefined, single);
    while (fetcher.status().unresolved > 0) await run();
    assert.deepEqual(got.sort(), names(chain.rows.slice(20)).sort(), "from the end of the first page on");
    assert.deepEqual(loss, []);
    assert.equal((await run()).length, 1, "and nothing is read twice");
  });
}

test("no new row is lost, wherever a known row and an old stranger stand in the second listing order", async (t) => {
  for (let at = 0; at <= 9; at += 1) {
    let odd = false;
    const { chain, poll } = setup(t, (call, world) => {
      if (!odd || call.params[1].before === undefined) return undefined;
      // Row 5 is older than the last listing, which ends at row 20. No poll ever showed row 5.
      const rows = world.list(call).filter((row) => Number(row.signature.slice(1)) >= 30);
      rows.splice(at, 0, world.rows[29]!, world.rows[5]!);
      return reply(json(rows.map((row) => ({ ...row, blockTime: 1 }))));
    });
    chain.grow(30);
    await poll();
    chain.grow(PAGE + 1 + 9, 10);
    odd = true;
    const { batch } = await poll();
    assert.deepEqual(names(batch).sort(), names(chain.rows.slice(30)).sort(), "position " + at);
    assert.deepEqual(lossOf(batch), [null, chain.rows[5]!.slot], "the stranger is on record, position " + at);
    odd = false;
    assert.equal((await poll()).batch.length, 0);
  }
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
        if (mode === 2) {
          // Cut logs stay cut: a later read would bring no more.
          assert.deepEqual(names(batch), [signature]);
          assert.deepEqual(batch.incompleteGaps, [{ signature, slot: chain.rows.at(-1)!.slot, reason: "fetch-expired", attempts: 1 }]);
          assert.equal(batch.historyGaps, undefined);
          continue;
        }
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

for (const [name, stated, known] of [
  ["replaces what the block said", undefined, 25], ["is contradicted by one row", 7, 0],
] as const) {
  test("after a block that lacks the transaction of a stranger, a complete signature list " + name, async (t) => {
    const { chain, poll } = setup(t, (call, world) => {
      if (world.rows.length <= 30) return undefined;
      if (call.full) {
        // Without its first transaction, every position in the block is one too low. Nobody here knows of that one.
        const block = world.block(Number(call.target));
        return streamed(json({ ...block, transactions: block.transactions.slice(1).map((row) =>
          row.transaction.signatures[0] === "s39" ? { ...row, meta: null } : row) }));
      }
      if (call.method !== "getTransaction" || call.params[1].encoding !== "json") return undefined;
      const row = world.rows[Number(call.target.slice(1))]!;
      return reply(json({ slot: row.slot, blockTime: row.slot + 5, ...stated === undefined ? {} : { transactionIndex: stated }, ...world.record(row) }));
    });
    chain.grow(30);
    await poll();
    chain.grow(25, 25);
    const { batch, calls } = await poll();
    assert.equal(fullReads(calls), 1);
    assert.equal(batch.length, 25);
    assert.equal(calls.filter((call) => call.method === "getTransaction" && call.params[1].encoding === "json").length, 1);
    assert.equal(knownPositions(chain, batch), known);
  });
}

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

for (const catchUp of [false, true]) {
  test("transactions whose logs the runtime cut are read once and delivered with a gap each, catchUp " + catchUp, async (t) => {
    const cut = (record: Record<string, unknown>) =>
      ({ ...record, meta: { ...record.meta as object, logMessages: ["readable", "Log truncated"] } });
    const { chain, poll, fetcher } = setup(t, (call, world) => {
      if (world.rows.length <= 30 || call.params[1].encoding === "base64") return undefined;
      if (call.full) {
        const block = world.block(Number(call.target));
        return streamed(json({ ...block, transactions: block.transactions.map((row) => row.meta === null ? row : cut(row)) }));
      }
      if (call.method !== "getTransaction") return undefined;
      const row = world.rows[Number(call.target.slice(1))]!;
      return reply(json({ slot: row.slot, blockTime: row.slot + 5, ...cut(world.record(row)) }));
    }, catchUp);
    chain.grow(30);
    await poll();
    // First alone, and then as one full block, which only catch-up reads whole.
    for (const [count, expected] of [[1, 1], [30, catchUp ? 30 : PAGE]] as const) {
      chain.grow(count, count);
      const { batch, calls } = await poll();
      const fresh = chain.rows.slice(-expected);
      assert.deepEqual(names(batch).sort(), names(fresh).sort());
      assert.ok(batch.every((row) => row.meta!.logMessages![0] === "readable"));
      assert.deepEqual(batch.incompleteGaps?.map((entry) => "signature" in entry && entry.signature).sort(), names(fresh).sort());
      assert.equal(fullReads(calls), Number(catchUp && count > PAGE));
      const singles = calls.filter((call) => call.method === "getTransaction" && call.params[1].encoding === "json").length;
      assert.equal(singles, catchUp && count > PAGE ? 0 : expected);
      assert.equal(knownPositions(chain, batch), expected);
      assert.equal(fetcher.status().unresolved, 0);
    }
    assert.equal((await poll()).calls.length, 1, "none is read again");
  });

  test("no row gets a position from a list that lacks a row of its slot, catchUp " + catchUp, async (t) => {
    let missing = "";
    let refused = "";
    const { chain, poll } = setup(t, (call, world) => {
      if (call.method === "getTransaction" && call.target === refused) return reply(json(null));
      if (call.method !== "getBlock" || call.full || missing === "") return undefined;
      return reply(json({ signatures: names(world.rows.filter((row) => row.slot === Number(call.target) && row.signature !== missing)) }));
    }, catchUp);
    const positions = (batch: RpcFetchBatch) => batch.map((row) => row.transactionIndex);
    chain.grow(10);
    await poll();
    // A row of the same page, delivered or reverted.
    for (const err of [null, "AccountInUse"]) {
      chain.grow(3, 3, (at) => at === 1 ? err : null);
      missing = chain.rows.at(-2)!.signature;
      const { batch } = await poll();
      assert.deepEqual(names(batch), names(chain.rows.slice(-3)));
      assert.deepEqual(positions(batch), [undefined, undefined, undefined], String(err));
    }
    // A row that could not be read yet.
    chain.grow(3, 3);
    missing = refused = chain.rows.at(-2)!.signature;
    assert.deepEqual(positions((await poll()).batch), [undefined, undefined]);
    // One that an earlier poll delivered, before the rest of the slot was listed.
    refused = "";
    missing = "";
    await poll();
    chain.grow(3, 3);
    const slot = chain.rows.at(-1)!.slot;
    const late = chain.rows.splice(-2);
    missing = "none";
    await poll();
    chain.rows.push(...late);
    missing = chain.rows.at(-3)!.signature;
    const { batch } = await poll();
    assert.deepEqual(batch.map((row) => row.slot), [slot, slot]);
    assert.deepEqual(positions(batch), [undefined, undefined]);
    // And with the whole list, they are known.
    missing = "";
    chain.grow(3, 3);
    assert.equal(knownPositions(chain, (await poll()).batch), 3);
  });
}

/** A read that ends only when it is cancelled, as with a real fetch. */
const untilAborted = (signal: AbortSignal) => new Promise<Answer>((_resolve, reject) => {
  signal.addEventListener("abort", () => reject(signal.reason), { once: true });
});

for (const catchUp of [false, true]) {
  test("a malformed signature list clears the positions that transactions say themselves, a missing one does not, catchUp " + catchUp, async (t) => {
    let list: (signatures: string[]) => unknown = () => null;
    let silent = "";
    const { chain, poll } = setup(t, (call, world) => {
      if (call.method === "getBlock" && !call.full) return reply(json(list(names(world.rows.filter((row) => row.slot === Number(call.target))))));
      if (call.method !== "getTransaction" || call.params[1].encoding === "base64") return undefined;
      const row = world.rows[Number(call.target.slice(1))]!;
      return reply(json({ slot: row.slot, blockTime: row.slot + 5, ...world.record(row), ...row.signature === silent ? {} : { transactionIndex: world.position(row) } }));
    }, catchUp);
    chain.grow(10);
    await poll();
    for (const [name, answer, known] of [
      ["no block", () => null, 3], ["a block without a list", () => ({ blockhash: "h" }), 3], ["a null list", () => ({ signatures: null }), 3],
      ["a duplicate", ([one, , three]: string[]) => ({ signatures: [one, three, three] }), 0],
      ["a duplicate beside every row", (all: string[]) => ({ signatures: ["vote", ...all, all[0]] }), 0],
      ["an entry that is no signature", (all: string[]) => ({ signatures: [null, ...all] }), 0],
      ["an empty entry", (all: string[]) => ({ signatures: ["", ...all] }), 0],
      ["an empty list", () => ({ signatures: [] }), 0], ["no list at all", () => ({ signatures: "s1" }), 0],
      ["the whole list", (all: string[]) => ({ signatures: ["vote", ...all] }), 3],
    ] as const) {
      list = answer as typeof list;
      chain.grow(3, 3);
      const { batch } = await poll();
      assert.equal(batch.length, 3, name);
      assert.equal(knownPositions(chain, batch), known, name);
    }
    // Some of a slot with a position and some without would be replayed in a wrong order.
    list = () => null;
    chain.grow(3, 3);
    silent = chain.rows.at(-2)!.signature;
    assert.equal(knownPositions(chain, (await poll()).batch), 0);
  });

  test("a cancelled poll commits nothing, says which rows it had listed, and leaves them to the next one, catchUp " + catchUp, async (t) => {
    for (const first of [true, false]) {
      let held: (() => void) | undefined;
      const { chain, poll, fetcher, signals } = setup(t, (call) => {
        if (held === undefined || !(call.full || call.method === "getTransaction")) return undefined;
        held();
        return untilAborted(signals.at(-1)!);
      }, catchUp);
      chain.grow(30);
      if (!first) {
        await poll();
        chain.grow(30);
      }
      const before = fetcher.status();
      const caller = new AbortController();
      const reason = Object.freeze(new Error("synthetic"));
      const open = new Error("synthetic stop");
      const reading = new Promise<void>((resolve) => { held = resolve; });
      const running = fetcher.fetchBatch(caller.signal);
      await reading;
      caller.abort(open);
      const error = await running.then(() => undefined, (value: unknown) => value) as Error & Pick<RpcFetchBatch, "outstanding">;
      assert.equal(error, open);
      assert.deepEqual(Object.keys(error), []);
      assert.deepEqual(fetcher.status(), before);
      // Off, only the page was listed. The stretch below it starts at the last row of the earlier poll.
      const listed = first ? chain.rows.slice(-PAGE) : catchUp ? chain.rows.slice(29) : [chain.rows[29]!, ...chain.rows.slice(-PAGE - 1)];
      const { waitingGaps, historyGaps } = await error.outstanding!();
      assert.deepEqual(waitingGaps.map(({ slot }) => slot).sort(), listed.map((row) => row.slot));
      // That stretch was never listed. Its two ends do not say so, a gap without a slot does.
      assert.deepEqual(historyGaps, first || catchUp ? [] : [{ slot: null, reason: "fetch-expired" }]);
      // A reason that takes no field is passed on unchanged.
      await assert.rejects(fetcher.fetchBatch(AbortSignal.abort(reason)), (value: unknown) => value === reason);
      held = undefined;
      const { batch } = await poll();
      assert.ok(names(chain.rows.slice(-PAGE)).every((signature) => names(batch).includes(signature)));
      assert.deepEqual(lossOf(batch).filter((slot) => slot !== null), first || catchUp ? [] : [chain.rows.at(-PAGE - 1)!.slot]);
      const { waitingGaps: after } = await error.outstanding!();
      assert.equal(after.length, new Set(waitingOf(batch)).size, "the next poll answers for all of them");
    }
  });

  test("a row that only a cancelled poll was shown is lost when a newer listing does not have it, catchUp " + catchUp, async (t) => {
    let held: (() => void) | undefined;
    let hidden = "";
    let behind = 0;
    const { chain, poll, fetcher, signals } = setup(t, (call, world) => {
      if (held !== undefined && call.method === "getTransaction") {
        held();
        return untilAborted(signals.at(-1)!);
      }
      if (call.method !== "getSignaturesForAddress") return undefined;
      return reply(json(world.list(call).filter((row) => row.signature !== hidden).slice(behind).map((row) => ({ ...row, blockTime: 1 }))));
    }, catchUp);
    chain.grow(30);
    await poll();
    chain.grow(4);
    const caller = new AbortController();
    const reading = new Promise<void>((resolve) => { held = resolve; });
    const running = fetcher.fetchBatch(caller.signal);
    await reading;
    caller.abort();
    await assert.rejects(running);
    held = undefined;
    hidden = chain.rows.at(-2)!.signature;
    behind = 2;
    assert.deepEqual(lossOf((await poll()).batch), [], "a node that is behind it proves nothing");
    behind = 0;
    assert.deepEqual(lossOf((await poll()).batch), [null, chain.rows.at(-2)!.slot]);
    assert.deepEqual(lossOf((await poll()).batch), []);
  });
}

const turns = async () => { for (let count = 0; count < 20; count += 1) await new Promise<void>((resolve) => { setImmediate(resolve); }); };
const nothing = (): Promise<Answer> => new Promise(() => {});

/**
 * One listing goes quiet and gets a spare. The rows between two pages are then in no listing but the long list
 * that looks back. Returns the batch of that poll. `answerLong` answers the long list.
 */
async function afterSpare(t: TestContext, catchUp: boolean, answerLong: () => Answer | Promise<Answer> | undefined, fresh = 30, signal?: AbortSignal) {
  let stall = false;
  let longLists = 0;
  const { chain, poll, fetcher, pass } = setup(t, (call) => {
    if (call.method !== "getSignaturesForAddress") return undefined;
    if (call.params[1].before !== undefined) return reply("no", 400);
    if (call.params[1].limit === 1_000) {
      longLists += 1;
      return answerLong();
    }
    if (!stall) return undefined;
    stall = false;
    return nothing();
  }, catchUp, { spareAfterMs: 25_000 });
  chain.grow(30);
  await poll(signal);
  chain.grow(fresh);
  stall = true;
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const running = poll(signal);
  await turns();
  pass(25_000);
  t.mock.timers.tick(25_000);
  let { batch } = await running;
  const got = names(batch);
  assert.deepEqual(got, names(chain.rows.slice(-got.length)));
  // Whole blocks do not count as fast answers. It can take one more poll until the provider is trusted.
  if (fresh >= PAGE && longLists === 0) {
    chain.grow(4);
    ({ batch } = await poll(signal));
    got.push(...names(batch));
  }
  return { fetcher, batch, missed: chain.rows.slice(30).filter((row) => !got.includes(row.signature)), longLists: () => longLists };
}

for (const catchUp of [false, true]) {
  test("rows that a look back finds after its batch are told to a stopping caller, catchUp " + catchUp, async (t) => {
    let release!: (answer: Answer | undefined) => void;
    const { fetcher, batch, missed, longLists } = await afterSpare(t, catchUp, () =>
      new Promise((resolve) => { release = resolve as typeof release; }));
    assert.deepEqual(waitingOf(batch), [], "the batch cannot know them yet");
    let told: Awaited<ReturnType<NonNullable<RpcFetchBatch["outstanding"]>>> | undefined;
    const asking = batch.outstanding!().then((answer) => { told = answer; });
    await turns();
    assert.equal(told, undefined, "it waits for the look back");
    release(undefined);
    await asking;
    assert.equal(longLists(), 1);
    assert.ok(missed.length >= 19);
    assert.equal(fetcher.status().unresolved, missed.length);
    assert.deepEqual(told!.waitingGaps, missed.map((row) => ({ slot: row.slot, reason: "fetch-unavailable", signatures: [row.signature] })));
    assert.deepEqual(told!.historyGaps, []);
  });

  for (const [name, answer, stops] of [
    ["fails", () => reply("no", 503), false],
    ["is longer than asked for", () => reply(json(api!.rows.slice(-30).flatMap((row) => Array(34).fill({ ...row, blockTime: 1 })))), false],
    ["is cut off by a stop, over a transport that ignores its signal", nothing, true],
  ] as const) {
    test("a look back that " + name + " leaves one unknown gap for a caller that stops, catchUp " + catchUp, async (t) => {
      const caller = new AbortController();
      const { fetcher, batch, longLists } = await afterSpare(t, catchUp, answer, 30, caller.signal);
      if (stops) caller.abort();
      assert.deepEqual(await batch.outstanding!(), { historyGaps: [{ slot: null, reason: "fetch-expired" }], waitingGaps: [] });
      assert.equal(longLists(), 1);
      assert.equal(fetcher.status().unresolved, 0, "nothing of it is read");
      assert.deepEqual((await batch.outstanding!()).historyGaps, [], "once");
    });
  }

  test("a late row that a look back shows from before the last list is on record, catchUp " + catchUp, async (t) => {
    let late: Row | undefined;
    const { batch } = await afterSpare(t, catchUp, () => {
      const [row] = api!.rows.splice(25, 1);
      late = { ...row!, signature: "late" };
      return reply(json([...api!.rows, late].sort((a, b) => b.slot - a.slot).map((entry) => ({ ...entry, blockTime: 1 }))));
    });
    const { historyGaps } = await batch.outstanding!();
    assert.deepEqual(historyGaps, [{ slot: late!.slot, reason: "fetch-expired", signatures: ["late"] }], "rows from before the first page are none of it");
  });

  test("a slot with a late row that only a look back shows gives no position to a row that comes after it, catchUp " + catchUp, async (t) => {
    const { batch, fetcher } = await afterSpare(t, catchUp, () => {
      const rows = api!.rows.slice(20);
      rows.splice(6, 0, { ...rows[5]!, signature: "late" });
      return reply(json(rows.reverse().map((entry) => ({ ...entry, blockTime: entry.slot + 5 }))));
    });
    const { slot } = api!.rows[25]!;
    assert.deepEqual((await batch.outstanding!()).historyGaps, [{ slot, reason: "fetch-expired", signatures: ["late"] }]);
    // A page then shows one more row of that slot. The signature list of the slot has this one, but it still lacks the late one.
    const after = { signature: "s" + api!.rows.length, slot, err: null };
    api!.rows.push(after);
    const answer = api!.answer.bind(api);
    api!.answer = (call) => call.method === "getBlock" && call.target === String(slot) ? reply(json({ signatures: ["vote", "s25", after.signature] })) : answer(call);
    api!.grow(1);
    const next = await fetcher.fetchBatch();
    const positionOf = (wanted: string) => next.filter(({ signature }) => signature === wanted).map(({ transactionIndex }) => transactionIndex);
    assert.deepEqual([positionOf(after.signature), positionOf(api!.rows.at(-1)!.signature)], [[undefined], [1]]);
  });

  test("a look back still owed at a stop leaves the same gap, catchUp " + catchUp, async (t) => {
    const { batch, longLists } = await afterSpare(t, catchUp, () => undefined, 3);
    assert.equal(longLists(), 0, "the provider was not fast for long enough yet");
    assert.deepEqual((await batch.outstanding!()).historyGaps, [{ slot: null, reason: "fetch-expired" }]);
  });
}

const REVERTED = "AccountInUse";
type Saying = Partial<Pick<Row, "err" | "slot">>;

/** Cancels a poll at its first read. Returns the reason, which carries what the poll had listed. */
async function cutOffAt(fetcher: { fetchBatch(signal?: AbortSignal): Promise<RpcFetchBatch> }, reading: Promise<void>) {
  const caller = new AbortController();
  const reason = new Error("synthetic stop") as Error & Pick<RpcFetchBatch, "outstanding">;
  const running = fetcher.fetchBatch(caller.signal);
  await reading;
  caller.abort(reason);
  await assert.rejects(running, (error) => error === reason);
  return reason;
}

for (const catchUp of [false, true]) {
  for (const where of ["in one page", "in the second listing", "in the page and the second listing", "by a cancelled poll and the next", "by a failed poll and the next"]) {
    if (where.includes("second listing") && !catchUp) continue;
    test("two listings of one transaction that disagree are settled by the transaction, in either order: " + where + ", catchUp " + catchUp, async (t) => {
      for (const [truth, sayings] of [
        ["success", [{ err: null }, { err: REVERTED }]], ["reverted", [{ err: null }, { err: REVERTED }]], ["unavailable", [{ err: null }, { err: REVERTED }]],
        ["success", [{ err: REVERTED }, { err: { InstructionError: [0, "ErrorOfTomorrow"] } }]],
        ["success", [{ slot: 0 }, { slot: 1 }]], ["unavailable", [{ slot: 0 }, { slot: 1 }]],
        // One of the two slots is from before the first page. The other one decides that the row is new.
        ["success", [{ slot: 0 }, { slot: -60 }]],
      ] as ReadonlyArray<readonly [string, readonly Saying[]]>) {
        const outcomes = [sayings, [...sayings].reverse()].map(async (order) => {
          let target: Row | undefined;
          let said: readonly Saying[] = [];
          let trouble: (() => Promise<Answer> | Answer) | undefined;
          const { chain, poll, fetcher, signals } = setup(t, (call, world) => {
            if (call.method === "getSignaturesForAddress") {
              const second = call.params[1].before !== undefined;
              const as = (rows: readonly Saying[]) => rows.map((row) => ({ ...target!, ...row, slot: target!.slot + (row.slot ?? 0) }));
              const rows = world.list(call).flatMap((row) => row !== target ? [row]
                : as(where === "in the page and the second listing" ? said.slice(0, 1) : said));
              if (second && where === "in the page and the second listing") rows.unshift(...as(said.slice(1)));
              // One row twice takes the place of the oldest one. That is a known row in a page.
              return reply(json(rows.slice(0, call.params[1].limit as number).map((row) => ({ ...row, blockTime: row.slot + 5 }))));
            }
            if (trouble !== undefined && (call.full || call.method === "getTransaction")) return trouble();
            if (truth !== "unavailable" || target === undefined) return undefined;
            if (call.full) return without(world, call, [target.signature]);
            return call.method === "getTransaction" && call.target === target.signature ? reply(json(null)) : undefined;
          }, catchUp);
          chain.grow(30);
          await poll();
          const second = where.includes("second listing");
          chain.grow(second ? 24 : 8, second ? 4 : 1);
          target = chain.rows.at(where === "in the second listing" ? -20 : -3)!;
          if (truth === "reverted") target.err = REVERTED;
          if (where.endsWith("the next")) {
            said = order.slice(0, 1);
            if (where.startsWith("by a failed")) {
              trouble = () => reply("no", 503);
              assert.ok((await poll()).error !== undefined);
            } else {
              const reading = new Promise<void>((resolve) => {
                trouble = () => { resolve(); return untilAborted(signals.at(-1)!); };
              });
              await cutOffAt(fetcher, reading);
            }
            trouble = undefined;
            said = order.slice(1);
          } else said = order;
          const got: RpcTransactionLike[] = [];
          const expired: string[] = [];
          let reads = 0;
          for (let round = 0; round === 0 || fetcher.status().unresolved > 0; round += 1) {
            assert.ok(round < 6, "it settles");
            const { batch, calls, error } = await poll();
            assert.equal(error, undefined);
            got.push(...batch);
            expired.push(...names(namedGaps(batch).filter((entry) => entry.reason === "fetch-expired")));
            assert.deepEqual(lossOf(batch), []);
            assert.ok(calls.length <= FULL_PAGE_COST + 2 * PAGE, calls.length + " requests");
            reads += calls.filter((call) => call.method === "getTransaction" && call.target === target!.signature && call.params[1].encoding !== "base64").length;
          }
          const label = truth + " " + JSON.stringify(order);
          const settled = truth === "unavailable" ? [target.signature] : [];
          assert.deepEqual(expired, settled, label);
          assert.deepEqual(names(got).concat(expired).sort(), names(chain.rows.slice(30)).sort(), label);
          assert.ok(reads <= (truth === "unavailable" ? 3 : 1), label + ": " + reads + " reads");
          const own = got.find((row) => row.signature === target!.signature);
          if (truth === "success") assert.deepEqual([own!.meta!.err, own!.meta!.logMessages, own!.slot], [null, chain.record(target).meta.logMessages, target.slot], label);
          if (truth === "reverted") assert.equal(own!.meta!.err, REVERTED, label);
          return names(got).sort();
        });
        // One after the other, since the worlds share their globals.
        const first = await outcomes[0];
        assert.deepEqual(await outcomes[1], first, truth);
      }
    });
  }

  test("a row that only a cancelled poll had listed is read, kept or lost with a gap when a node that is behind shows it, catchUp " + catchUp, async (t) => {
    let held: (() => void) | undefined;
    let top: number | undefined;
    const { chain, poll, fetcher, signals } = setup(t, (call, world) => {
      if (held !== undefined && (call.full || call.method === "getTransaction")) {
        held();
        return untilAborted(signals.at(-1)!);
      }
      if (top === undefined || call.method !== "getSignaturesForAddress") return undefined;
      return reply(json(world.rows.slice(Math.max(0, top + 1 - (call.params[1].limit as number)), top + 1).reverse().map((row) => ({ ...row, blockTime: row.slot + 5 }))));
    }, catchUp);
    const slotsOf = (from: number, to: number) => chain.rows.slice(from, to).map((row) => row.slot);
    chain.grow(60);
    await poll();
    top = 39;
    const { outstanding } = await cutOffAt(fetcher, new Promise<void>((resolve) => { held = resolve; }));
    held = undefined;
    assert.deepEqual((await outstanding!()).waitingGaps.map(({ slot }) => slot).sort(), slotsOf(29, 40));
    const { batch } = await poll();
    const waits = (await outstanding!()).waitingGaps.map(({ slot }) => slot);
    assert.deepEqual(batch.map((row) => row.slot).concat(lossOf(batch).filter((slot) => slot !== null), waits).sort(), slotsOf(29, 40), "all eleven");
    assert.deepEqual(lossOf(batch), catchUp ? [] : [null, chain.rows[29]!.slot], "a page reads ten");

    // Without a cancelled poll it is the same, as long as the row is from after the first page.
    top = undefined;
    chain.grow(30);
    await poll();
    top = 75;
    const { batch: inside } = await poll();
    if (!catchUp) assert.deepEqual(names(inside), names(chain.rows.slice(66, 76)));
    assert.deepEqual(lossOf(inside), catchUp ? [] : [chain.rows[65]!.slot]);
    top = 20;
    const { batch: before } = await poll();
    assert.ok(names(before).includes("s20"));
    assert.deepEqual(lossOf(before), [], "history from before the first page is no loss");
  });

  test("a stretch that only a cancelled poll knew of stays on record while nodes are behind it, catchUp " + catchUp, async (t) => {
    let held: (() => void) | undefined;
    let top: number | undefined;
    const { chain, poll, fetcher, signals } = setup(t, (call, world) => {
      if (held !== undefined && (call.full || call.method === "getTransaction")) {
        held();
        return untilAborted(signals.at(-1)!);
      }
      if (top === undefined || call.method !== "getSignaturesForAddress") return undefined;
      return reply(json(world.rows.slice(top + 1 - (call.params[1].limit as number), top + 1).reverse().map((row) => ({ ...row, blockTime: row.slot + 5 }))));
    }, catchUp);
    chain.grow(30);
    await poll();
    chain.grow(30);
    const { outstanding } = await cutOffAt(fetcher, new Promise<void>((resolve) => { held = resolve; }));
    held = undefined;
    top = 35;
    assert.deepEqual(names((await poll()).batch), names(chain.rows.slice(30, 36)));
    const { waitingGaps, historyGaps } = await outstanding!();
    const listed = [chain.rows[29]!, ...chain.rows.slice(catchUp ? 36 : 49)];
    assert.deepEqual(waitingGaps.map(({ slot }) => slot).sort(), listed.map((row) => row.slot));
    assert.deepEqual(historyGaps, catchUp ? [] : [{ slot: null, reason: "fetch-expired" }], "what no list has shown has no slot");
    assert.deepEqual((await outstanding!()).historyGaps, [], "once");
    top = undefined;
    const { batch } = await poll();
    assert.deepEqual((await outstanding!()).waitingGaps.map(({ slot }) => slot).sort(), waitingOf(batch)?.sort() ?? []);
    assert.deepEqual(lossOf(batch), catchUp ? [] : [chain.rows[49]!.slot]);
  });

  /**
   * `episode()`: a listing goes quiet and gets a spare, and normal polls follow until the long list was asked for.
   * `inPage`: how a page shows a row.
   */
  const spareEpisodes = (t: TestContext, answerLong: (world: ReturnType<typeof createChain>, count: number) => object[], inPage: (row: Row) => object = (row) => row) => {
    let stall = false;
    let longLists = 0;
    const world = setup(t, (call, chain) => {
      if (call.method !== "getSignaturesForAddress") return undefined;
      if (call.params[1].limit === 1_000 && call.params[1].before === undefined) {
        longLists += 1;
        return reply(json(answerLong(chain, longLists)));
      }
      if (!stall) return reply(json(listedAs(chain.list(call).map(inPage))));
      stall = false;
      return nothing();
    }, catchUp, { spareAfterMs: 25_000 });
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const loss: Array<number | null> = [];
    return {
      ...world, loss,
      async episode(fresh = 4) {
        const before = longLists;
        world.chain.grow(fresh);
        stall = true;
        const running = world.poll();
        await turns();
        world.pass(25_000);
        t.mock.timers.tick(25_000);
        let { batch } = await running;
        for (let count = 0; longLists === before; count += 1) {
          assert.ok(count < 6, "a look back follows");
          loss.push(...lossOf(batch));
          world.chain.grow(4);
          ({ batch } = await world.poll());
        }
        loss.push(...lossOf(batch), ...(await batch.outstanding!()).historyGaps.map(({ slot }) => slot));
      },
    };
  };
  const listedAs = (rows: readonly object[]) => (rows as Row[]).map((row) => ({ ...row, blockTime: row.slot + 5 })).sort((a, b) => b.slot - a.slot);

  test("every slot with a row that a look back shows too late is on record once, catchUp " + catchUp, async (t) => {
    const lateIn = (slot: number, name = "") => ({ signature: "late" + slot + name, slot, err: null });
    const { chain, poll, loss, episode } = spareEpisodes(t, (world, count) => listedAs([...world.rows,
      ...[1_023, 1_024, 1_025, 1_026].map((slot) => lateIn(slot)), lateIn(1_025, "b"), ...count > 1 ? [lateIn(1_028)] : []]));
    chain.grow(30);
    await poll();
    assert.deepEqual([chain.rows[20]!.slot, chain.rows[29]!.slot], [1_021, 1_030], "the first page");
    await episode();
    assert.deepEqual(loss, [1_023, 1_024, 1_025, 1_026]);
    await episode();
    assert.deepEqual(loss, [1_023, 1_024, 1_025, 1_026, 1_028], "only what is new");
  });

  test("a second look back does not call rows lost that still wait since the first, catchUp " + catchUp, async (t) => {
    const { chain, poll, fetcher, loss, episode } = spareEpisodes(t, (world) => listedAs(world.rows));
    chain.grow(30);
    await poll();
    // Off, the page after the spare shows 11 of these. On, the second listing shows them all.
    await episode(60);
    assert.equal(loss.length > 0, !catchUp);
    loss.push(...lossOf((await poll()).batch));
    const told = loss.length;
    await episode();
    assert.ok(catchUp || fetcher.status().unresolved > 0);
    assert.deepEqual(loss.slice(told), []);
  });

  for (const [says, err, fresh] of [["long list", REVERTED, PAGE], ["page", null, PAGE - 1]] as const) {
    if (!catchUp) test("a row that waits since a look back is read if only the " + says + " calls it reverted, also when its turn comes later", async (t) => {
      let target: Row | undefined;
      const { chain, poll, fetcher, episode } = spareEpisodes(t, (world) => {
        // It is newer than the last page, so only the long list has it.
        world.grow(1);
        target = world.rows.at(-1)!;
        return listedAs(world.rows.map((row) => row === target ? { ...row, err } : row));
      }, (row) => row === target && err === null ? { ...row, err: REVERTED } : row);
      chain.grow(30);
      await poll();
      await episode(18);
      const row = target!;
      // The page shows it behind newer rows: once without room for it, once as the last one that it reads.
      chain.grow(fresh);
      const got = [...(await poll()).batch];
      assert.equal(got.some(({ signature }) => signature === row.signature), fresh < PAGE);
      for (let round = 0; fetcher.status().unresolved > 0; round += 1) {
        assert.ok(round < 6, "it settles");
        chain.grow(3);
        got.push(...(await poll()).batch);
      }
      const own = got.filter(({ signature }) => signature === row.signature);
      assert.equal(own.length, 1);
      assert.deepEqual([own[0]!.meta!.err, own[0]!.meta!.logMessages], [null, chain.record(row).meta.logMessages]);
    });
  }

  if (catchUp) test("a row that waits as reverted since a look back comes once if the block of its slot arrives when its turn does", async (t) => {
    let target: Row | undefined;
    let rest: Row[] = [];
    const says = (row: Row) => row === target ? { ...row, err: REVERTED } : row;
    const { chain, poll, fetcher, episode } = spareEpisodes(t, (world) => {
      // Only the long list has the first row of a slot that goes on later.
      world.grow(60, 60);
      rest = world.rows.splice(-59);
      target = world.rows.at(-1)!;
      return listedAs(world.rows.map(says));
    }, says);
    chain.grow(30);
    await poll();
    await episode();
    assert.equal(fetcher.status().unresolved, 1);
    chain.rows.push(...rest);
    const { batch, calls } = await poll();
    assert.ok(fullReads(calls) > 0);
    const { signature } = target!;
    assert.equal(calls.filter((call) => call.target === signature && call.params[1].encoding === "json").length, 0, "the block has it all");
    assert.deepEqual(names(batch).sort(), names([target!, ...rest]).sort(), "each once");
    assert.deepEqual(batch.find((row) => row.signature === signature)!.meta!.logMessages, chain.record(target!).meta.logMessages);
    assert.equal(fetcher.status().unresolved, 0);
  });

  test("when more slots come too late than there is room for, the last row says that the extent is unknown, catchUp " + catchUp, async (t) => {
    const late = (count: number) => Array.from({ length: 950 }, (_, at) => ({ signature: "late" + count + "-" + at, slot: 1_010 + 2 * at + count % 2, err: null }));
    const { chain, poll, loss, episode } = spareEpisodes(t, (world, count) => listedAs([...world.rows, ...late(count)]));
    for (let count = 0; count < 10; count += 1) {
      chain.grow(1);
      chain.skip(220);
    }
    await poll();
    await episode();
    assert.deepEqual(loss, late(1).map(({ slot }) => slot));
    await episode();
    assert.equal(loss.length, 1_000);
    assert.equal(loss.at(-1), null);
    assert.ok(loss.slice(0, -1).every((slot) => slot !== null));
    await episode();
    assert.equal(loss.length, 1_000, "the bound holds");
  });

  test("a later poll claims no position in a slot that has a trade without one, catchUp " + catchUp, async () => {
    for (const [name, firstList, explicit, known] of [
      ["the first list lacks a row", ["a", "c"], false, [[undefined, undefined], [undefined], [undefined]]],
      ["the first list was not there", null, false, [[undefined, undefined], [undefined], [undefined]]],
      ["the later trade says its position itself", ["a", "c"], true, [[undefined, undefined], [undefined], [undefined]]],
      ["the first list was whole", ["x", "a", "b", "c", "d"], false, [[1, 3], [2], [4]]],
    ] as ReadonlyArray<[string, string[] | null, boolean, Array<Array<number | undefined>>]>) {
      let listed = ["r", "a", "b", "c"];
      let ready = false;
      const fetcher = createRpcFetcher({
        url, address: ADDRESS, limit: PAGE, catchUp,
        fetchImpl: async (_url, init) => {
          const { method, params } = JSON.parse(init.body) as { method: string; params: [string, Record<string, unknown>] };
          // The reverted one is delivered without a position as well, but there is nothing of it to replay.
          if (method === "getSignaturesForAddress") return reply(json([...listed].reverse().map((signature) => ({ signature, slot: 9, blockTime: 1, err: signature === "r" ? REVERTED : null }))));
          if (method === "getBlock") return reply(json(ready ? { signatures: ["x", "a", "b", "c", "d", "r"] } : firstList === null ? null : { signatures: [...firstList, "r"] }));
          if (params[0] === "b" && !ready) return reply(json(null));
          return reply(json({
            slot: 9, blockTime: 1, transaction: { signatures: [params[0]], message: { accountKeys: [ADDRESS] } }, meta: { err: null, logMessages: ["log"], innerInstructions: [] },
            ...explicit && params[0] === "b" ? { transactionIndex: 2 } : {},
          }));
        },
      });
      const positions: Array<Array<number | undefined>> = [];
      for (const round of [["a", "c"], ["b"], ["d"]]) {
        const batch = (await fetcher.fetchBatch()).filter((row) => row.signature !== "r");
        assert.deepEqual(names(batch), round, name);
        positions.push(batch.map((row) => row.transactionIndex));
        ready = true;
        if (round[0] === "b") listed = [...listed, "d"];
      }
      assert.deepEqual(positions, known, name);
    }
  });
}

test("a slot without order is remembered as such even after thousands of others", async () => {
  let newest = 0;
  let ready = false;
  const fetcher = createRpcFetcher({
    url, address: ADDRESS, limit: 1_000, maxReadAttempts: 20,
    fetchImpl: async (_url, init) => {
      const { method, params } = JSON.parse(init.body) as { method: string; params: [string, Record<string, unknown>] };
      if (method === "getSignaturesForAddress") {
        const rows = Array.from({ length: Math.min(newest, 998) }, (_, at) => "s" + (newest - at)).concat(newest === 0 ? ["b", "a"] : []);
        return reply(json(rows.map((signature) => ({ signature, slot: newest === 0 ? 1 : 1 + Number(signature.slice(1)), blockTime: 1, err: null }))));
      }
      if (method === "getBlock") return reply(json(ready ? { signatures: ["a", "b", "s" + (Number(params[0]) - 1)] } : null));
      if (params[0] === "b" && !ready) return reply(json(null));
      const slot = params[0].startsWith("s") ? 1 + Number(params[0].slice(1)) : 1;
      return reply(json({ slot, blockTime: 1, transaction: { message: { accountKeys: [ADDRESS] } }, meta: { err: null, logMessages: ["log"] } }));
    },
  });
  assert.deepEqual(names(await fetcher.fetchBatch()), ["a"]);
  for (let count = 0; count < 6; count += 1) {
    newest += 998;
    assert.equal((await fetcher.fetchBatch()).length, 998);
  }
  ready = true;
  newest += 1;
  const last = await fetcher.fetchBatch();
  assert.deepEqual(last.map((row) => [row.signature, row.transactionIndex]), [["b", undefined], ["s" + newest, 2]]);
});

test("a slot whose positions are forgotten gives none to a later trade, whatever its list says", async () => {
  for (const [later, known] of [[["b"], undefined], [["x", "a", "y", "b", "c"], undefined]] as const) {
    let rows = ["c", "a"].map((signature) => ({ signature, slot: 9, blockTime: 1, err: null as unknown }));
    let list: readonly string[] = ["a", "c"];
    const fetcher = createRpcFetcher({
      url, address: ADDRESS, limit: 1_000,
      fetchImpl: async (_url, init) => {
        const { method, params } = JSON.parse(init.body) as { method: string; params: [string, Record<string, unknown>] };
        if (method === "getSignaturesForAddress") return reply(json(rows));
        if (method === "getBlock") return reply(json({ signatures: list }));
        return reply(json({ slot: 9, blockTime: 1, transaction: { message: { accountKeys: [ADDRESS] } }, meta: { err: null, logMessages: ["log"] } }));
      },
    });
    const poll = async () => (await fetcher.fetchBatch()).filter((row) => row.meta?.err === null).map((row) => [row.signature, row.transactionIndex]);
    assert.deepEqual(await poll(), [["a", 0], ["c", 1]]);
    for (let count = 0; count < 6; count += 1) {
      rows = Array.from({ length: 900 }, (_, at) => ({ signature: "r" + (count * 900 + at), slot: 10 + count * 900 + at, blockTime: 1, err: REVERTED })).reverse();
      await poll();
    }
    rows = [rows[0]!, { signature: "b", slot: 9, blockTime: 1, err: null }];
    list = later;
    assert.deepEqual(await poll(), [["b", known]], later.join());
  }
});

/** One row per slot, from 1 on. `says` decides what a listing says about a row's error. With two answers it has the row twice. */
function contradicting(t: TestContext, says: (signature: string) => unknown[], catchUp: boolean, truth: (signature: string) => unknown, options: { spareAfterMs?: number } = {}) {
  let trouble: ((call: Call) => Promise<Answer> | Answer | undefined) | undefined;
  const world = setup(t, (call, chain) => {
    const own = trouble?.(call);
    if (own !== undefined) return own;
    if (call.method === "getSignaturesForAddress") {
      const rows = chain.list(call).flatMap((row) => says(row.signature).map((err) => ({ ...row, err, blockTime: row.slot + 5 })));
      return reply(json(rows.slice(0, call.params[1].limit as number)));
    }
    if (call.full) return reply("no", 400);
    if (call.method !== "getTransaction" || call.params[1].encoding === "base64") return undefined;
    const row = chain.rows[Number(call.target.slice(1))]!;
    const err = truth(row.signature);
    return reply(json(err === undefined ? null : { slot: row.slot, blockTime: row.slot + 5, ...chain.record({ ...row, err }) }));
  }, catchUp, options);
  const reads = (calls: readonly Call[], signature: string) =>
    calls.filter((call) => call.method === "getTransaction" && call.target === signature && call.params[1].encoding !== "base64").length;
  return { ...world, reads, answer(next: typeof trouble) { trouble = next; } };
}

for (const catchUp of [false, true]) {
  for (const where of ["page", "second listing"]) {
    if (where === "second listing" && !catchUp) continue;
    test("a row delivered on the word of a listing is read again once when a later " + where + " contradicts it, catchUp " + catchUp, async (t) => {
      for (const truth of ["success", "reverted", "unavailable"]) {
        for (const later of [[null], [null, REVERTED], [REVERTED, null], [{ InstructionError: [0, "ErrorOfTomorrow"] }]]) {
          const label = truth + " " + JSON.stringify(later);
          let said: unknown[] = [REVERTED];
          const { chain, poll, fetcher, reads } = contradicting(t, (signature) => signature === "s28" ? said : [null], catchUp,
            (signature) => signature !== "s28" || truth === "success" ? null : truth === "reverted" ? REVERTED : undefined);
          chain.grow(30);
          const first = await poll();
          assert.equal(reads(first.calls, "s28"), 0);
          assert.deepEqual(first.batch.filter((row) => row.signature === "s28").map((row) => row.meta), [{ err: REVERTED, logMessages: null }]);
          said = later;
          // In a page of old and new rows, or behind a whole page of new ones.
          chain.grow(where === "page" ? 3 : 14);
          const got: RpcTransactionLike[] = [];
          const expired: string[] = [];
          let count = 0;
          for (let round = 0; round < 6; round += 1) {
            const before = fetcher.status().unresolved;
            const { batch, calls, error } = await poll();
            assert.equal(error, undefined);
            assert.ok(calls.length <= FULL_PAGE_COST + 2 * Math.min(5, before), label + ": " + calls.length + " requests");
            assert.deepEqual(lossOf(batch), [], label);
            count += reads(calls, "s28");
            got.push(...batch);
            expired.push(...names(namedGaps(batch).filter((entry) => entry.reason === "fetch-expired")));
          }
          assert.equal(fetcher.status().unresolved, 0, label);
          assert.equal(count, truth === "unavailable" ? 3 : 1, label + ": reads");
          assert.deepEqual(expired, truth === "unavailable" ? ["s28"] : [], label);
          assert.deepEqual(names(got).sort(), names(chain.rows.slice(30)).concat(truth === "success" ? ["s28"] : []).sort(), label + ": a revert is no news");
          const own = got.find((row) => row.signature === "s28");
          if (truth === "success") assert.deepEqual([own!.meta!.err, own!.meta!.logMessages], [null, chain.record(chain.rows[28]!).meta.logMessages]);
        }
      }
    });
  }

  test("a transaction that was read stays as it is if a listing calls it reverted later on, catchUp " + catchUp, async (t) => {
    let said: unknown = null;
    const { chain, poll, reads } = contradicting(t, () => [said], catchUp, () => null);
    chain.grow(PAGE);
    assert.equal((await poll()).batch.length, PAGE);
    for (said of [REVERTED, null, REVERTED]) {
      const { batch, calls } = await poll();
      assert.deepEqual([names(batch), lossOf(batch), reads(calls, "s9")], [[], [], 0]);
    }
  });

  test("a contradiction that only a cancelled or a failed poll was shown is not forgotten, catchUp " + catchUp, async (t) => {
    for (const how of ["cancelled", "failed"]) {
      let said: unknown = REVERTED;
      const { chain, poll, fetcher, signals, reads, answer } = contradicting(t, (signature) => [signature === "s28" ? said : null], catchUp, () => null);
      chain.grow(30);
      await poll();
      said = null;
      chain.grow(2);
      if (how === "failed") {
        answer((call) => call.method === "getTransaction" ? reply("no", 503) : undefined);
        assert.ok((await poll()).error !== undefined);
      } else {
        const { outstanding } = await cutOffAt(fetcher, new Promise<void>((resolve) => {
          answer((call) => {
            if (call.method !== "getTransaction") return undefined;
            resolve();
            return untilAborted(signals.at(-1)!);
          });
        }));
        assert.ok((await outstanding!()).waitingGaps.some(({ slot }) => slot === chain.rows[28]!.slot));
      }
      answer(undefined);
      // From here on every listing calls it reverted again.
      said = REVERTED;
      const got = [];
      for (let round = 0; round < 3; round += 1) {
        const { batch, calls } = await poll();
        got.push(...batch.filter((row) => row.signature === "s28"));
        assert.ok(reads(calls, "s28") <= 1);
      }
      assert.deepEqual(got.map((row) => row.meta!.err), [null], how);
    }
  });

  test("a row that waits for a retry as reverted is read if only a cancelled poll heard otherwise, catchUp " + catchUp, async (t) => {
    let said: unknown = REVERTED;
    const { chain, poll, fetcher, signals, answer } = contradicting(t, (signature) => [signature === "s31" ? said : null], catchUp, () => null);
    chain.grow(30);
    await poll();
    chain.grow(3);
    answer((call) => call.method === "getTransaction" ? reply("no", 503) : undefined);
    assert.ok((await poll()).error !== undefined);
    said = null;
    await cutOffAt(fetcher, new Promise<void>((resolve) => {
      answer((call) => {
        if (call.method !== "getTransaction") return undefined;
        resolve();
        return untilAborted(signals.at(-1)!);
      });
    }));
    answer(undefined);
    // The next page does not show it any more.
    chain.grow(PAGE + 1);
    const { batch } = await poll();
    assert.deepEqual(batch.filter((row) => row.signature === "s31").map((row) => row.meta!.err), [null]);
  });

  test("a look back that ends during a poll is heard about a row that the poll itself takes as reverted, catchUp " + catchUp, async (t) => {
    let release: (() => void) | undefined;
    let target = "";
    const { chain, poll, fetcher, answer, pass } = contradicting(t, (signature) => [signature === target ? REVERTED : null], catchUp, () => null, { spareAfterMs: 25_000 });
    t.mock.timers.enable({ apis: ["setTimeout"] });
    chain.grow(30);
    await poll();
    chain.grow(4);
    let stall = true;
    let hold: (() => void) | undefined;
    answer((call) => {
      if (call.method === "getSignaturesForAddress" && call.params[1].limit === 1_000 && call.params[1].before === undefined) {
        return new Promise((resolve) => { release = () => resolve(reply(json(chain.rows.map((row) => ({ ...row, blockTime: 1 })).reverse()))); });
      }
      if (call.method === "getSignaturesForAddress" && stall) {
        stall = false;
        return nothing();
      }
      if (call.method !== "getTransaction" || hold === undefined) return undefined;
      const go = hold;
      hold = undefined;
      // The poll has its listing and waits for its first read. The look back ends now.
      release!();
      return turns().then(() => { go(); return chain.answer(call); });
    });
    const late = poll();
    await turns();
    pass(25_000);
    t.mock.timers.tick(25_000);
    await late;
    for (let round = 0; release === undefined; round += 1) {
      assert.ok(round < 6, "a look back follows");
      chain.grow(4);
      await poll();
    }
    chain.grow(3);
    target = chain.rows.at(-2)!.signature;
    let held = false;
    hold = () => { held = true; };
    const got = (await poll()).batch.filter((row) => row.signature === target);
    assert.ok(held);
    assert.deepEqual(got.map((row) => row.meta!.logMessages), [null], "the poll took it for reverted");
    assert.ok(fetcher.status().unresolved > 0);
    for (let round = 0; fetcher.status().unresolved > 0; round += 1) {
      assert.ok(round < 6, "it settles");
      got.push(...(await poll()).batch.filter((row) => row.signature === target));
    }
    assert.deepEqual(got.map((row) => row.meta!.err), [REVERTED, null]);
  });
}

/** What a block shows of a row that the listing calls reverted, and that reads alone as the chain has it: a success. */
const SHOWN: ReadonlyArray<readonly [string, (meta: Record<string, unknown>) => unknown, boolean, number?]> = [
  ["a whole success", (meta) => meta, true],
  ["a success that was listed one slot too late", (meta) => meta, false, 1],
  ["a success without logs", (meta) => ({ ...meta, logMessages: null }), false],
  ["a success that cannot be parsed", ({ loadedAddresses: _gone, ...meta }) => meta, false],
  ["an error that Solana does not write", (meta) => ({ ...meta, err: { InstructionError: [0, "ErrorOfTomorrow"] } }), false],
];
for (const before of [false, true]) {
  for (const [name, show, enough, late = 0] of SHOWN) {
    for (const trouble of ["nothing", "a failed poll", "a cancelled poll"]) {
      test("a block with " + name + " overrules the listing that called a row reverted " + (before ? "in an earlier poll" : "just now") + ", despite " + trouble, async (t) => {
        for (const available of [true, false]) {
          const target = before ? "s28" : "s55";
          let held: (() => void) | undefined;
          let failing = false;
          let full = true;
          const { chain, poll, fetcher, signals } = setup(t, (call, world) => {
            if (call.method === "getSignaturesForAddress") {
              return reply(json(world.list(call).map((row) => ({
                ...row, ...row.signature === target ? { err: REVERTED, slot: row.slot + late } : {}, blockTime: row.slot + 5,
              }))));
            }
            if (call.full) {
              if (!full) return reply("no", 400);
              const block = world.block(Number(call.target));
              return streamed(json({ ...block, transactions: block.transactions.map((row) => row.transaction.signatures[0] !== target ? row
                // Without its loaded addresses, a success with a lookup table is not in order.
                : { ...row, meta: show(row.meta as Record<string, unknown>) }) }));
            }
            if (call.method !== "getTransaction" || call.params[1].encoding === "base64") return undefined;
            if (held !== undefined) {
              held();
              return untilAborted(signals.at(-1)!);
            }
            if (failing) return reply("no", 503);
            return call.target === target && !available ? reply(json(null)) : undefined;
          });
          // The last slot of the first page goes on after it, so its block is read for the other rows.
          chain.grow(20);
          chain.grow(50, 50);
          const rest = chain.rows.splice(30);
          const first = await poll();
          assert.deepEqual(first.batch.filter((row) => row.signature === target).map((row) => row.meta), before ? [{ err: REVERTED, logMessages: null }] : []);
          chain.rows.push(...rest);
          // It has to be read alone, and is not in the block. So there is a read that can fail.
          chain.grow(1);
          const got: RpcTransactionLike[] = [];
          const expired: string[] = [];
          const loss: unknown[] = [];
          const take = ({ batch, calls }: Awaited<ReturnType<typeof poll>>, leftOver: number) => {
            assert.ok(calls.length <= FULL_PAGE_COST + 2 * leftOver, calls.length + " requests");
            got.push(...batch);
            expired.push(...names(namedGaps(batch).filter((entry) => entry.reason === "fetch-expired")));
            loss.push(...lossOf(batch));
          };
          if (trouble === "a failed poll") {
            failing = true;
            const failed = await poll();
            assert.ok(failed.error !== undefined);
            assert.equal(fullReads(failed.calls), 1);
            assert.ok([...waitingOf(failed.batch)!, ...namedGaps(failed.batch).map(({ slot }) => slot)].includes(chain.rows[30]!.slot));
            failing = false;
          } else if (trouble === "a cancelled poll") {
            const reading = new Promise<void>((resolve) => { held = resolve; });
            const { outstanding } = await cutOffAt(fetcher, reading);
            held = undefined;
            assert.ok((await outstanding!()).waitingGaps.some(({ slot }) => slot === chain.rows[30]!.slot));
          }
          // From then on only what the fetcher remembers speaks against the listings.
          full = trouble === "nothing";
          for (let round = 0; round < 12; round += 1) take(await poll(), fetcher.status().unresolved);
          const label = JSON.stringify({ available });
          assert.equal(fetcher.status().unresolved, 0, label);
          const settled = available || (enough && trouble === "nothing");
          const own = got.filter((row) => row.signature === target);
          assert.deepEqual(own.map((row) => [row.meta!.err, row.meta!.logMessages, row.slot]),
            settled ? [[null, chain.record(chain.rows[Number(target.slice(1))]!).meta.logMessages, chain.rows[30]!.slot]] : [], label);
          assert.deepEqual(expired, settled ? [] : [target], label);
          assert.deepEqual(loss, [], label);
          assert.deepEqual(names(got).concat(expired).sort(), names(chain.rows.slice(30)).concat(before ? [target] : []).sort(), label + ": the others, each once");
        }
      });
    }
  }
}

/** `answer`, and what to do once its body has been read to the end. */
const thenRun = (answer: Answer, done: () => void): Answer => ({ ...answer, body: answer.body!.pipeThrough(new TransformStream({ flush: done })) });

for (const remembered of [false, true]) {
  const when = remembered ? "in an earlier poll" : "just now";
  for (const trouble of ["is refused", "is cut off by a stop"]) {
    test("blocks that arrived before a newer one " + trouble + " are believed over the listing that called a row reverted " + when, async (t) => {
      // It is in the fourth of the five slots that follow the single rows. All listings call this row reverted, and it is a success.
      const target = remembered ? "s58" : "s60";
      const asked: number[] = [];
      let arrived = 0;
      let bothArrived!: () => void;
      const both = new Promise<void>((resolve) => { bothArrived = resolve; });
      let refuseBlocks = false;
      const { chain, poll, fetcher, signals } = setup(t, (call, world) => {
        if (call.method === "getSignaturesForAddress") {
          return reply(json(world.list(call).map((row) => ({ ...row, err: row.signature === target ? REVERTED : null, blockTime: row.slot + 5 }))));
        }
        if (!call.full) return undefined;
        if (refuseBlocks) return reply("no", 400);
        asked.push(Number(call.target));
        // The newest block shows that there are blocks. Three are then under way, and the newest of these answers last of all.
        if (asked.length === 1 || asked.length > 4) return undefined;
        const signal = signals.at(-1)!;
        if (asked.length === 2) return both.then(turns).then(() => trouble === "is refused" ? reply("no", 503) : untilAborted(signal));
        return thenRun(world.answer(call), () => {
          arrived += 1;
          if (arrived === 2) bothArrived();
        });
      });
      chain.grow(29);
      chain.grow(5 * 29, 29);
      const slots = [...new Set(chain.rows.slice(29).map((row) => row.slot))].reverse();
      const first = remembered ? 59 : 29;
      const rest = chain.rows.splice(first);
      const page = await poll();
      assert.deepEqual(page.batch.filter((row) => row.signature === target).map((row) => row.meta), remembered ? [{ err: REVERTED, logMessages: null }] : []);
      chain.rows.push(...rest);
      const got: RpcTransactionLike[] = [];
      if (trouble === "is refused") {
        const { batch, calls, error } = await poll();
        assert.equal(error, undefined);
        assert.ok(calls.length <= FULL_PAGE_COST, calls.length + " requests");
        assert.equal(fullReads(calls), 4, "no block is asked for after the failure");
        assert.ok(chain.rows.slice(first).every((row) => ![slots[0], slots[2], slots[3]].includes(row.slot) || names(batch).includes(row.signature)), "the other three count");
        assert.ok(names(batch).includes(target));
        got.push(...batch);
      } else {
        const { outstanding } = await cutOffAt(fetcher, both.then(turns).then(turns));
        assert.ok((await outstanding!()).waitingGaps.some(({ slot }) => slot === slots[3]));
        // From here on, only the fetcher's memory of that block speaks for the row.
        refuseBlocks = true;
      }
      assert.deepEqual(asked, slots.slice(0, 4));
      for (let round = 0; round === 0 || fetcher.status().unresolved > 0; round += 1) {
        assert.ok(round < 40, "it settles");
        const before = fetcher.status().unresolved;
        const { batch, calls } = await poll();
        assert.ok(calls.length <= FULL_PAGE_COST + 2 * Math.min(5, before), calls.length + " requests");
        assert.deepEqual([lossOf(batch), namedGaps(batch)], [[], []]);
        got.push(...batch);
      }
      assert.deepEqual(names(got).sort(), names(chain.rows.slice(first)).concat(remembered ? [target] : []).sort(), "each once");
      assert.ok(got.every((row) => row.meta!.err === null && row.meta!.logMessages !== null), "and all as the successes that they are");
      knownPositions(chain, Object.assign(got, {}));
    });
  }

  const escaped = (text: string, signature: string) => text.replace(`"K${signature}","ADDR"`, `"K${signature}","\\u0041DDR"`);
  for (const [name, spoil, alone] of [
    ["spells the address with an escape", escaped, false],
    ["spells the address and the signature with escapes", (text: string, signature: string) =>
      escaped(text, signature).replace(`["${signature}"]`, `["\\u0073${signature.slice(1)}"]`), false],
    ["leaves out the loaded address", (text: string, signature: string) => text.replace(`"K${signature}","ADDR"`, `"K${signature}"`), true],
  ] as const) {
    test("a block that " + name + " still shows that a row succeeded, whether listed like that or as reverted " + when, async (t) => {
      for (const available of [true, false]) {
        const reverted = remembered ? "s28" : "s55";
        const spoiled = [reverted, "s60"];
        const { chain, poll, fetcher } = setup(t, (call, world) => {
          if (call.method === "getSignaturesForAddress") {
            return reply(json(world.list(call).map((row) => ({ ...row, err: row.signature === reverted ? REVERTED : null, blockTime: row.slot + 5 }))));
          }
          if (call.full) {
            return streamed(spoiled.reduce((text, signature) => {
              const other = spoil(text, signature);
              assert.notEqual(other, text);
              return other;
            }, json(world.block(Number(call.target)))));
          }
          return !available && spoiled.includes(call.target) ? reply(json(null)) : undefined;
        });
        chain.grow(20);
        chain.grow(50, 50);
        const rest = chain.rows.splice(30);
        await poll();
        chain.rows.push(...rest);
        const got: RpcTransactionLike[] = [];
        const expired: string[] = [];
        let reads = 0;
        for (let round = 0; round === 0 || fetcher.status().unresolved > 0; round += 1) {
          assert.ok(round < 8, "it settles");
          const before = fetcher.status().unresolved;
          const { batch, calls, error } = await poll();
          assert.equal(error, undefined);
          assert.ok(calls.length <= FULL_PAGE_COST + 2 * before, calls.length + " requests");
          if (round === 0) assert.equal(fullReads(calls), 1);
          reads += calls.filter((call) => spoiled.includes(call.target) && call.params[1].encoding === "json").length;
          assert.deepEqual(lossOf(batch), []);
          got.push(...batch);
          expired.push(...names(namedGaps(batch).filter((entry) => entry.reason === "fetch-expired")));
        }
        const lost = alone && !available ? spoiled : [];
        assert.deepEqual(expired.sort(), [...lost].sort(), "what cannot be read has its gap");
        assert.deepEqual(names(got).sort(), names(rest).concat(remembered ? [reverted] : []).filter((signature) => !lost.includes(signature)).sort(), "each once");
        assert.ok(got.every((row) => row.meta!.err === null && row.meta!.logMessages !== null && row.transaction.message.accountKeys.includes(ADDRESS)));
        assert.equal(reads, !alone ? 0 : available ? 2 : 6, "only what the block lacks is read alone");
        // The signature list of the slot has every row, and so has the block.
        if (lost.length === 0) assert.equal(knownPositions(chain, Object.assign(got, {})), got.length);
      }
    });
  }
}

test("a row that a listing called reverted is read after all if a second listing says otherwise, also when smaller caches have let go of it", async (t) => {
  for (const caches of [{ remember: 4, maxUnresolved: 4 }, { remember: 0, maxUnresolved: 1 }, {}]) {
    for (const truth of [null, REVERTED]) {
      const target = "s5";
      let said: unknown = REVERTED;
      const { chain, poll, fetcher } = setup(t, (call, world) => call.method !== "getSignaturesForAddress" ? undefined
        : reply(json(world.list(call).map((row) => ({ ...row, err: row.signature === target ? said : null, blockTime: row.slot + 5 })))), true, caches);
      chain.grow(PAGE, 1, (at) => "s" + at === target ? truth : null);
      assert.deepEqual((await poll()).batch.filter((row) => row.signature === target).map((row) => row.meta), [{ err: REVERTED, logMessages: null }]);
      said = null;
      chain.grow(PAGE + 1);
      const label = JSON.stringify({ caches, truth });
      const got: RpcTransactionLike[] = [];
      for (let round = 0; round < 4; round += 1) {
        const before = fetcher.status().unresolved;
        const { batch, calls } = await poll();
        if (round === 0) assert.ok(calls.some((call) => call.params[1].before !== undefined), "a second listing shows it");
        assert.ok(calls.length <= FULL_PAGE_COST + 2 * Math.min(5, before), calls.length + " requests");
        assert.deepEqual([lossOf(batch), namedGaps(batch)], [[], []], label);
        got.push(...batch);
      }
      assert.equal(fetcher.status().unresolved, 0, label);
      assert.deepEqual(chain.rows.slice(PAGE).filter((row) => !names(got).includes(row.signature)), [], label);
      assert.deepEqual(got.filter((row) => row.signature === target && row.meta!.err === null).map((row) => row.meta!.logMessages),
        truth === null ? [chain.record(chain.rows[5]!).meta.logMessages] : [], label);
    }
  }
});

for (const catchUp of [false, true]) {
  test("a look back is heard about a row that a listing called reverted, also when smaller caches have let go of it, catchUp " + catchUp, async (t) => {
    const target = "s32";
    let stall = false;
    let release: (() => void) | undefined;
    const { chain, poll, fetcher, pass } = setup(t, (call, world) => {
      if (call.method !== "getSignaturesForAddress") return undefined;
      const listedAs = (err: unknown) => reply(json(world.list(call).map((row) => ({ ...row, err: row.signature === target ? err : null, blockTime: row.slot + 5 }))));
      if (call.params[1].limit === 1_000 && call.params[1].before === undefined) return new Promise((resolve) => { release = () => resolve(listedAs(null)); });
      if (!stall) return listedAs(REVERTED);
      stall = false;
      return nothing();
    }, catchUp, { remember: 4, maxUnresolved: 4, spareAfterMs: 25_000 });
    t.mock.timers.enable({ apis: ["setTimeout"] });
    chain.grow(30);
    await poll();
    chain.grow(4);
    stall = true;
    const late = poll();
    await turns();
    pass(25_000);
    t.mock.timers.tick(25_000);
    const got = [...(await late).batch];
    // Enough new rows that no page and no cache has the row any more when the look back ends.
    for (let round = 0; release === undefined || round < 6; round += 1) {
      assert.ok(round < 12, "a look back follows");
      chain.grow(4);
      got.push(...(await poll()).batch);
    }
    // With caches as small as these, a page can bring it more than once. Each time it is only the word of the listing.
    const own = () => got.filter((row) => row.signature === target).map((row) => [row.meta!.err, row.meta!.logMessages]);
    assert.ok(own().length > 0 && own().every(([err, logs]) => err === REVERTED && logs === null));
    release();
    await turns();
    for (let round = 0; round === 0 || fetcher.status().unresolved > 0; round += 1) {
      assert.ok(round < 6, "it settles");
      got.push(...(await poll()).batch);
    }
    assert.deepEqual(own().filter(([err]) => err === null), [[null, chain.record(chain.rows[32]!).meta.logMessages]]);
  });

  test("a slot with a listed row that is given up and then forgotten has no order any more, catchUp " + catchUp, async () => {
    for (const how of ["cancelled", "cancelled often", "dropped", "expired", "expired long ago"]) {
      // With catch-up, a page drops nothing.
      if (how === "dropped" && catchUp) continue;
      const row = (signature: string, slot: number) => ({ signature, slot, blockTime: 1, err: null });
      const filler = (from: number, count: number) => Array.from({ length: count }, (_, at) => row("f" + (from + at), from + at)).reverse();
      let rows = filler(1, 1);
      let hold: (() => void) | undefined;
      const fetcher = createRpcFetcher({
        url, address: ADDRESS, limit: 3, maxUnresolved: 2, remember: 2, maxReadAttempts: 1, catchUp,
        fetchImpl: async (_url, init) => {
          const { method, params } = JSON.parse(init.body) as { method: string; params: [string | number, Record<string, unknown>] };
          const target = String(params[0]);
          if (method === "getSignaturesForAddress") return params[1].before === undefined ? reply(json(rows)) : reply("no", 400);
          if (params[1].transactionDetails === "full") return reply("no", 400);
          // Slot 9 has three rows, and its list lacks the first of them.
          if (method === "getBlock") return reply(json({ signatures: target === "9" ? ["b", "c"] : ["f" + target] }));
          if (hold !== undefined) {
            hold();
            return untilAborted(init.signal!);
          }
          // More rows are given up after it than the fetcher remembers.
          const unread = how === "expired" ? ["a", "f20", "f21", "f30", "f31"] : how === "expired long ago" ? ["a", "f30", "f31"] : [];
          if (unread.includes(target)) return reply(json(null));
          const slot = target.startsWith("f") ? Number(target.slice(1)) : target.startsWith("many") ? 10 : 9;
          return reply(json({ slot, blockTime: 1, transaction: { message: { accountKeys: [ADDRESS] } }, meta: { err: null, logMessages: ["log"] } }));
        },
      });
      const gaps: Array<number | null> = [];
      const poll = async () => {
        const batch = await fetcher.fetchBatch();
        gaps.push(...(batch.historyGaps ?? []).map(({ slot }) => slot));
        return batch;
      };
      await poll();
      // A page of four rows has room for three, so the last one is the one that it drops.
      rows = how === "dropped" ? [...filler(10, 3), row("a", 9)] : [row("a", 9), ...filler(1, 1)];
      if (how.startsWith("cancelled")) await cutOffAt(fetcher, new Promise<void>((resolve) => { hold = resolve; }));
      else await poll();
      // Each of these polls is shown four more rows. At most 2,001 rows are kept in all.
      for (let at = 0; how === "cancelled often" && at < 510; at += 1) {
        rows = [0, 1, 2, 3].map((place) => row("many" + (4 * at + place), 10));
        await cutOffAt(fetcher, new Promise<void>((resolve) => { hold = resolve; }));
      }
      hold = undefined;
      for (const from of [20, 30, 40]) {
        // Each page ends with a row that the last one had, and no page shows the first row of slot 9 again.
        rows = [...filler(from, 3), rows.find(({ slot }) => slot !== 9)!];
        await poll();
      }
      rows = [rows[0]!, row("c", 9), row("b", 9)];
      const late = (await poll()).filter(({ signature }) => signature === "b" || signature === "c");
      // Another row that waits can take its turn.
      if (late.length === 1) late.push(...(await poll()).filter(({ signature }) => signature === "b"));
      assert.deepEqual(late.map(({ signature, transactionIndex }) => [signature, transactionIndex]).sort(), [["b", undefined], ["c", undefined]],
        how + ": nobody can tell what the list lacks");
      assert.ok(gaps.includes(how === "cancelled often" ? null : 9), how + ": the row has its gap");
    }
  });
}

test("a block is one more list of its slot: a success that no list names any more, or not yet, comes with it", async (t) => {
  // Forgotten: smaller caches have let go of a row that was delivered as reverted, and of others that were read or given up.
  let refused = true;
  const target = "s35";
  const { chain, poll, fetcher, pass } = setup(t, (call, world) => {
    if (call.full && refused) return reply("no", 400);
    return call.method !== "getSignaturesForAddress" ? undefined
      : reply(json(world.list(call).map((row) => ({ ...row, err: row.signature === target ? REVERTED : row.err, blockTime: row.slot + 5 }))));
  }, true, { remember: 0, maxUnresolved: 20 });
  chain.grow(30);
  await poll();
  chain.grow(60, 60);
  chain.grow(31, 31, () => REVERTED);
  const first = await poll();
  assert.deepEqual(first.batch.filter((row) => row.signature === target).map((row) => row.meta), [{ err: REVERTED, logMessages: null }]);
  assert.deepEqual([fetcher.status().unresolved, lossOf(first.batch).length], [20, 2], "some wait, and the rest was given up with a gap");
  refused = false;
  pass(300_000);
  const { batch, calls } = await poll();
  assert.equal(fullReads(calls), 1);
  assert.ok(calls.length <= FULL_PAGE_COST, calls.length + " requests");
  assert.deepEqual(names(chain.rows.slice(30, 90)).filter((signature) => !names(batch).includes(signature)), names(chain.rows.slice(53, 73)),
    "the whole slot, except for the last twenty: they were given up: these are remembered, and have their gap");
  assert.ok(names(batch).includes(target));
  assert.ok(batch.every((row) => row.meta!.err === null && row.meta!.logMessages !== null && row.transactionIndex === undefined), "without an order");
  assert.equal(fetcher.status().unresolved, 0);

  // Not listed yet: the block has it first. When a list has it as well, it does not come a second time.
  const late = "s33";
  let hidden = true;
  const other = setup(t, (call, world) => call.method !== "getSignaturesForAddress" ? undefined
    : reply(json(world.list(call).filter((row) => !hidden || row.signature !== late).map((row) => ({ ...row, blockTime: row.slot + 5 })))));
  other.chain.grow(30);
  await other.poll();
  other.chain.grow(60, 60);
  const whole = await other.poll();
  assert.deepEqual(names(whole.batch).sort(), names(other.chain.rows.slice(30)).sort());
  assert.equal(knownPositions(other.chain, whole.batch), 60);
  hidden = false;
  other.chain.grow(PAGE + 1);
  assert.deepEqual(names((await other.poll()).batch).sort(), names(other.chain.rows.slice(90)).sort());
});

test("a success that only a block of a cancelled poll showed stays on record, and its slot gets no positions from a list without it", async (t) => {
  const late = "s53";
  let held: (() => void) | undefined;
  let blocks = 0;
  const { chain, poll, fetcher, signals } = setup(t, (call, world) => {
    if (call.method === "getSignaturesForAddress") {
      return reply(json(world.list(call).filter((row) => row.signature !== late).map((row) => ({ ...row, blockTime: row.slot + 5 }))));
    }
    if (!call.full) {
      return call.method !== "getBlock" ? undefined
        : reply(json({ signatures: world.block(Number(call.target)).transactions.map((row) => row.transaction.signatures[0]!).filter((signature) => signature !== late) }));
    }
    blocks += 1;
    if (blocks === 1) return undefined;
    if (held === undefined) return reply("no", 400);
    held();
    return untilAborted(signals.at(-1)!);
  });
  chain.grow(30);
  await poll();
  chain.grow(20, 20);
  chain.grow(40, 40);
  const { slot } = chain.rows.at(-1)!;
  // The newest block comes first. It has been read when the other one is asked for.
  await cutOffAt(fetcher, new Promise<void>((resolve) => { held = resolve; }));
  held = undefined;
  assert.equal(blocks, 2);
  const got: RpcTransactionLike[] = [];
  const lost: Array<number | null> = [];
  for (let round = 0; round === 0 || fetcher.status().unresolved > 0; round += 1) {
    assert.ok(round < 12, "it settles");
    const { batch } = await poll();
    got.push(...batch);
    lost.push(...lossOf(batch));
  }
  assert.deepEqual(names(got).sort(), names(chain.rows.slice(30)).filter((signature) => signature !== late).sort());
  assert.ok(lost.includes(slot), "no listing has it, so its slot is a gap");
  assert.deepEqual([...new Set(got.map((row) => [row.slot - slot, row.transactionIndex === undefined].join()))].sort(), ["-1,false", "0,true"]);
});

for (const catchUp of [false, true]) {
  test("a look back that shows one more row of a slot while its signature list is under way takes the positions back, catchUp " + catchUp, async (t) => {
    let stall = false;
    let hidden = "";
    let release: (() => void) | undefined;
    let during = false;
    const { chain, poll, fetcher, pass } = setup(t, (call, world) => {
      if (call.method === "getSignaturesForAddress") {
        const answer = (without: string) => reply(json(world.list(call).filter((row) => row.signature !== without).map((row) => ({ ...row, blockTime: row.slot + 5 }))));
        if (call.params[1].limit === 1_000 && call.params[1].before === undefined) return new Promise((resolve) => { release = () => resolve(answer("")); });
        if (!stall) return answer(hidden);
        stall = false;
        return nothing();
      }
      if (call.method !== "getBlock" || hidden === "") return undefined;
      // Like the page, the signature list lacks the row.
      const signatures = world.block(Number(call.target)).transactions.map((row) => row.transaction.signatures[0]!).filter((signature) => signature !== hidden);
      if (!during) return reply(json({ signatures }));
      during = false;
      release!();
      return turns().then(() => reply(json({ signatures })));
    }, catchUp, { spareAfterMs: 25_000 });
    t.mock.timers.enable({ apis: ["setTimeout"] });
    chain.grow(30);
    await poll();
    chain.grow(4);
    stall = true;
    const late = poll();
    await turns();
    pass(25_000);
    t.mock.timers.tick(25_000);
    await late;
    for (let round = 0; release === undefined; round += 1) {
      assert.ok(round < 6, "a look back follows");
      chain.grow(4);
      await poll();
    }
    chain.grow(3, 3);
    hidden = chain.rows.at(-2)!.signature;
    during = true;
    const { batch } = await poll();
    assert.equal(during, false);
    assert.deepEqual(batch.map((row) => [row.signature, row.transactionIndex]), [[chain.rows.at(-3)!.signature, undefined], [chain.rows.at(-1)!.signature, undefined]]);
    assert.equal(batch.positionLists?.has(chain.rows.at(-1)!.slot), false, "nor does a store get that list");
    assert.equal(fetcher.status().unresolved, 1, "the third one waits");
    assert.deepEqual((await poll()).batch.map((row) => [row.signature, row.transactionIndex]), [[hidden, undefined]]);
  });
}

test("a row that waits since a failed poll had it in hand, and is listed as reverted once more, comes once if a block has it too", async (t) => {
  let failing = false;
  const { chain, poll, fetcher } = setup(t, (call, world) => {
    // It ignores until, so the second listing shows the row again.
    if (call.method === "getSignaturesForAddress") {
      const { until: _until, ...options } = call.params[1];
      return reply(json(world.list({ ...call, params: [call.params[0], options] }).map((row) => ({ ...row, err: row.signature === "s29" ? REVERTED : null, blockTime: row.slot + 5 }))));
    }
    return failing && call.method === "getTransaction" ? reply("no", 503) : undefined;
  });
  chain.grow(20);
  chain.grow(90, 90);
  const rest = chain.rows.splice(30);
  assert.equal((await poll()).batch.find((row) => row.signature === "s29")!.meta!.logMessages, null);
  chain.rows.push(...rest);
  chain.grow(1);
  failing = true;
  const failed = await poll();
  assert.ok(failed.error !== undefined);
  assert.equal(fullReads(failed.calls), 1);
  failing = false;
  chain.grow(30);
  const got: RpcTransactionLike[] = [];
  for (let round = 0; round === 0 || fetcher.status().unresolved > 0; round += 1) {
    assert.ok(round < 8, "it settles");
    const { batch, calls, error } = await poll();
    assert.equal(error, undefined);
    if (round === 0) assert.ok(fullReads(calls) > 0);
    assert.deepEqual(lossOf(batch), []);
    got.push(...batch);
  }
  assert.deepEqual(names(got).sort(), names(chain.rows.slice(29)).sort());
  assert.equal(got.find((row) => row.signature === "s29")!.meta!.err, null);
});

test("a block that confirms a revert, or that has no metadata of it, changes nothing", async (t) => {
  for (const meta of ["as it is", "none"]) {
    const reverted = ["s28", "s55"];
    const { chain, poll, fetcher } = setup(t, (call, world) => {
      if (!call.full || meta === "as it is") return undefined;
      const block = world.block(Number(call.target));
      return streamed(json({ ...block, transactions: block.transactions.map((row) => reverted.includes(row.transaction.signatures[0]!) ? { ...row, meta: null } : row) }));
    });
    chain.grow(20);
    chain.grow(50, 50, (at) => reverted.includes("s" + (20 + at)) ? REVERTED : null);
    const rest = chain.rows.splice(30);
    const first = await poll();
    chain.rows.push(...rest);
    const { batch, calls } = await poll();
    assert.equal(fullReads(calls), 1);
    assert.deepEqual(names(batch).sort(), names(rest).sort(), meta);
    assert.deepEqual([...first.batch, ...batch].filter((row) => row.meta!.err !== null).map((row) => [row.signature, row.meta]),
      reverted.map((signature) => [signature, { err: REVERTED, logMessages: null }]), meta);
    assert.equal(calls.some((call) => call.method === "getTransaction" && reverted.includes(call.target)), false);
    assert.deepEqual([fetcher.status().unresolved, lossOf(batch), (await poll()).calls.length], [0, [], 1], meta);
  }
});

test("rows that a page contradicts while others wait are read later, within the requests of a page", async (t) => {
  let said: unknown = REVERTED;
  const own = (signature: string) => Number(signature.slice(1)) >= 65;
  const { chain, poll, fetcher } = contradicting(t, (signature) => [own(signature) ? said : null], true, () => null);
  chain.grow(30);
  await poll();
  chain.grow(40);
  const got = [...(await poll()).batch];
  assert.deepEqual(names(got.filter((row) => row.meta!.err !== null)), names(chain.rows.slice(65)));
  assert.ok(fetcher.status().unresolved > PAGE, "without blocks, most rows wait");
  said = null;
  const { batch, calls } = await poll();
  assert.ok(calls.length <= FULL_PAGE_COST, calls.length + " requests");
  assert.ok(chain.rows.slice(65).every((row) => waitingOf(batch)!.includes(row.slot)), "told to wait");
  got.push(...batch);
  for (let round = 0; fetcher.status().unresolved > 0; round += 1) {
    assert.ok(round < 12, "it settles");
    const next = await poll();
    assert.ok(next.calls.length <= FULL_PAGE_COST + 2 * 5, next.calls.length + " requests");
    got.push(...next.batch);
  }
  assert.deepEqual(names(got.filter((row) => row.meta!.err === null)).sort(), names(chain.rows.slice(30)).sort());
});

test("rows that a page contradicts stay within its requests, and one without room is told to wait", async (t) => {
  let said: unknown = REVERTED;
  const { chain, poll, fetcher } = contradicting(t, () => [said], false, () => null);
  chain.grow(PAGE);
  await poll();
  chain.grow(1);
  assert.equal(waitingOf((await poll()).batch), undefined, "nothing ever waited");
  said = null;
  const { batch, calls } = await poll();
  assert.deepEqual(names(batch), names(chain.rows.slice(1)));
  assert.ok(calls.length <= FULL_PAGE_COST, calls.length + " requests");
  assert.deepEqual([waitingOf(batch), lossOf(batch)], [[chain.rows[0]!.slot], []]);
  assert.deepEqual((await batch.outstanding!()).waitingGaps.map(({ slot }) => slot), [chain.rows[0]!.slot], "also to a caller that stops");
  const next = await poll();
  assert.deepEqual([names(next.batch), waitingOf(next.batch)], [["s0"], []]);
  assert.equal(fetcher.status().unresolved, 0);
});

test("contradicted rows that find no room to wait are told as lost, each once", async () => {
  let rows: Array<{ signature: string; slot: number; blockTime: number; err: unknown }> = [];
  let second: typeof rows = [];
  const row = (at: number, err: unknown) => ({ signature: "s" + at, slot: at, blockTime: 1, err });
  const range = (from: number, to: number, err: unknown) => Array.from({ length: to - from }, (_, at) => row(to - 1 - at, err));
  const fetcher = createRpcFetcher({
    url, address: ADDRESS, limit: PAGE, catchUp: true,
    fetchImpl: async (_url, init) => {
      const { method, params } = JSON.parse(init.body) as { method: string; params: [string, Record<string, unknown>] };
      if (method === "getSignaturesForAddress") return reply(json(params[1].before === undefined ? rows : second));
      if (method === "getBlock") return params[1].transactionDetails === "full" ? reply("no", 400) : reply(json({ signatures: ["s" + params[0]] }));
      return reply(json({ slot: Number(params[0].slice(1)), blockTime: 1, transaction: { message: { accountKeys: [ADDRESS] } }, meta: { err: null, logMessages: ["log"] } }));
    },
  });
  rows = range(1, 2, REVERTED);
  await fetcher.fetchBatch();
  for (const from of [2, 902]) {
    rows = range(from + 890, from + 900, REVERTED);
    second = range(from - 1, from + 890, REVERTED);
    await fetcher.fetchBatch();
  }
  assert.equal(fetcher.seen(), 1_801);
  const read = new Set<string>();
  const loss: Array<number | null> = [];
  const take = (batch: RpcFetchBatch) => {
    for (const { signature, meta } of batch) if (meta?.err === null) read.add(signature);
    loss.push(...lossOf(batch));
  };
  // Two lists that go on past the last one and call every row successful.
  for (const [top, from, to] of [[2_000, 900, 1_802], [2_100, 1, 900]] as const) {
    rows = range(top - PAGE, top, REVERTED);
    second = range(from, to, null);
    take(await fetcher.fetchBatch());
  }
  for (let round = 0; fetcher.status().unresolved > 0; round += 1) {
    assert.ok(round < 400, "it settles");
    take(await fetcher.fetchBatch());
  }
  const told = loss.filter((slot) => slot !== null);
  const own = told.filter((slot) => slot < 1_802);
  assert.ok(own.length > 700, String(own.length));
  assert.equal(new Set(own).size, own.length, "each once");
  assert.deepEqual(own.concat([...read].map((signature) => Number(signature.slice(1)))).sort((a, b) => a - b), Array.from({ length: 1_801 }, (_, at) => at + 1));
});

/**
 * A look back is under way. It ends at the next read that `endDuring` prepares, and `answer` then decides about that read and all that
 * follow. `says` tells what a list says about the error of a row, and `long` whether it is the list of the look back. Undefined: it lacks the row.
 */
async function withLookBack(
  t: TestContext, catchUp: boolean, caches: { remember?: number; maxUnresolved?: number }, says: (signature: string, long: boolean) => unknown,
) {
  let stall = false;
  let release: (() => void) | undefined;
  let prepared: (() => Answer | Promise<Answer> | undefined) | undefined;
  let ended = false;
  const world = setup(t, (call, chain) => {
    if (call.method === "getTransaction" && call.params[1].encoding !== "base64" && prepared !== undefined) {
      const answer = prepared;
      if (ended) return answer();
      ended = true;
      release!();
      return turns().then(() => answer() ?? chain.answer(call));
    }
    if (call.method !== "getSignaturesForAddress") return undefined;
    const listing = (long: boolean) => reply(json(chain.list(call)
      .map((row) => ({ ...row, err: says(row.signature, long), blockTime: row.slot + 5 })).filter(({ err }) => err !== undefined)));
    if (call.params[1].limit === 1_000 && call.params[1].before === undefined) {
      return new Promise((resolve) => { release = () => resolve(listing(true)); });
    }
    if (!stall) return listing(false);
    stall = false;
    return nothing();
  }, catchUp, { ...caches, spareAfterMs: 25_000 });
  const { chain, poll, pass } = world;
  t.mock.timers.enable({ apis: ["setTimeout"] });
  chain.grow(30);
  await poll();
  chain.grow(4);
  stall = true;
  const late = poll();
  await turns();
  pass(25_000);
  t.mock.timers.tick(25_000);
  await late;
  for (let round = 0; release === undefined; round += 1) {
    assert.ok(round < 6, "a look back follows");
    chain.grow(4);
    await poll();
  }
  return { ...world, ended: () => ended, endDuring(answer: typeof prepared) { prepared = answer; } };
}

for (const catchUp of [false, true]) {
  for (const caches of [{ remember: 4, maxUnresolved: 4 }, { remember: 0 }, { remember: 4, maxUnresolved: 100 }]) {
    for (const outcome of ["delivers", "fails"]) {
      test("a look back is heard about a forgotten revert that a page still has, while the poll " + outcome + ", " + JSON.stringify({ catchUp, ...caches }), async (t) => {
        let target = "";
        const { chain, poll, fetcher, ended, endDuring } = await withLookBack(t, catchUp, caches, (signature, long) => signature === target && !long ? REVERTED : null);
        const own = (batch: RpcFetchBatch) => batch.filter((row) => row.signature === target).map((row) => [row.meta!.err, row.meta!.logMessages]);
        // More rows come after it than the fetcher remembers, so the next page brings it once more.
        chain.grow(6);
        target = chain.rows.at(-6)!.signature;
        assert.deepEqual(own((await poll()).batch), [[REVERTED, null]]);
        chain.grow(2);
        endDuring(() => outcome === "fails" ? reply("no", 503) : undefined);
        const during = await poll();
        endDuring(undefined);
        assert.ok(ended());
        assert.equal(during.error !== undefined, outcome === "fails");
        assert.deepEqual(own(during.batch), outcome === "fails" ? [] : [[REVERTED, null]], "on the word of the page");
        const got: unknown[] = [];
        for (let round = 0; round === 0 || fetcher.status().unresolved > 0; round += 1) {
          assert.ok(round < 6, "it settles");
          const { batch, error } = await poll();
          assert.equal(error, undefined);
          assert.deepEqual(namedGaps(batch).filter(({ signature, reason }) => signature === target && reason === "fetch-expired"), []);
          got.push(...own(batch).filter(([err]) => err === null));
        }
        const { logMessages } = chain.record(chain.rows.find((row) => row.signature === target)!).meta;
        assert.deepEqual(got, [[null, logMessages]]);
      });
    }
  }

  test("a cancelled poll remembers what a look back that ended meanwhile said about its rows, catchUp " + catchUp, async (t) => {
    let target = "";
    let hidden = false;
    const { chain, poll, fetcher, signals, endDuring } = await withLookBack(t, catchUp, {}, (signature, long) =>
      signature !== target ? null : hidden ? undefined : long ? REVERTED : null);
    chain.grow(3);
    target = chain.rows.at(-2)!.signature;
    await cutOffAt(fetcher, new Promise<void>((resolve) => {
      endDuring(() => {
        resolve();
        return untilAborted(signals.at(-1)!);
      });
    }));
    endDuring(undefined);
    // No list shows it any more. The last one that did called it reverted.
    hidden = true;
    chain.grow(1);
    const got: unknown[] = [];
    for (let round = 0; round === 0 || fetcher.status().unresolved > 0; round += 1) {
      assert.ok(round < 6, "it settles");
      got.push(...(await poll()).batch.filter((row) => row.signature === target).map((row) => [row.meta!.err, row.meta!.logMessages]));
    }
    assert.deepEqual(got, [[null, chain.record(chain.rows.find((row) => row.signature === target)!).meta.logMessages]]);
  });
}

for (const [name, before, after] of [
  ["was delivered as reverted and is corrected by the second listing", [REVERTED], [null]],
  ["has its turn for a retry after contradictory listings", [REVERTED, null], [REVERTED]],
] as const) {
  test("a success that a block shows in full needs no single read for a row that " + name, async (t) => {
    // A read of its own would say that it reverted. After contradictory listings, that would be believed.
    const target = "s28";
    let said: readonly unknown[] = before;
    let available = false;
    const { chain, poll, fetcher } = setup(t, (call, world) => {
      if (call.method === "getSignaturesForAddress") {
        return reply(json(world.list(call).flatMap((row) => (row.signature === target ? said : [null]).map((err) => ({ ...row, err, blockTime: row.slot + 5 })))
          .slice(0, call.params[1].limit as number)));
      }
      if (call.method !== "getTransaction" || call.target !== target || call.params[1].encoding === "base64") return undefined;
      const row = world.rows[28]!;
      return reply(json(available ? { slot: row.slot, blockTime: row.slot + 5, ...world.record({ ...row, err: REVERTED }) } : null));
    });
    // The last slot of the first page goes on after it, so its block is read for the other rows.
    chain.grow(20);
    chain.grow(50, 50);
    const rest = chain.rows.splice(30);
    const first = await poll();
    assert.deepEqual(first.batch.filter((row) => row.signature === target).map((row) => row.meta!.logMessages), before.length === 1 ? [null] : []);
    assert.equal(fetcher.status().unresolved, before.length - 1);
    chain.rows.push(...rest);
    said = after;
    available = true;
    const got: RpcTransactionLike[] = [];
    for (let round = 0; round === 0 || fetcher.status().unresolved > 0; round += 1) {
      assert.ok(round < 6, "it settles");
      const { batch, calls, error } = await poll();
      assert.equal(error, undefined);
      assert.ok(calls.length <= FULL_PAGE_COST + 2, calls.length + " requests");
      if (round === 0) assert.equal(fullReads(calls), 1);
      assert.deepEqual([lossOf(batch), namedGaps(batch)], [[], []]);
      got.push(...batch);
    }
    const already = names(first.batch).filter((signature) => signature !== target);
    assert.deepEqual(names(got).sort(), names(chain.rows.slice(20)).filter((signature) => !already.includes(signature)).sort(), "each once");
    assert.deepEqual(got.filter((row) => row.signature === target).map((row) => [row.meta!.err, row.meta!.logMessages]),
      [[null, chain.record(chain.rows[28]!).meta.logMessages]]);
  });
}

for (const [name, fallback] of [
  ["calls it reverted", ({ meta, ...row }: ReturnType<ReturnType<typeof createChain>["record"]>) => ({ ...row, meta: { ...meta, err: REVERTED, logMessages: [] } })],
  ["also leaves out the address", ({ transaction, ...row }: ReturnType<ReturnType<typeof createChain>["record"]>) =>
    ({ ...row, transaction: { ...transaction, message: { ...transaction.message, accountKeys: transaction.message.accountKeys.slice(0, 1) } } })],
] as const) {
  for (const listed of [null, REVERTED]) {
    test("a success that a block shows without the address is retried, then a named gap, when the single read " + name + ", listed " + (listed === null ? "as a success" : "as reverted"), async (t) => {
      const target = "s55";
      const { chain, poll, fetcher } = setup(t, (call, world) => {
        if (call.method === "getSignaturesForAddress") {
          return reply(json(world.list(call).map((row) => ({ ...row, err: row.signature === target ? listed : null, blockTime: row.slot + 5 }))));
        }
        if (call.full) return streamed(json(world.block(Number(call.target))).replace(`"K${target}","ADDR"`, `"K${target}"`));
        if (call.method !== "getTransaction" || call.target !== target || call.params[1].encoding === "base64") return undefined;
        const row = world.rows[55]!;
        return reply(json({ slot: row.slot, blockTime: row.slot + 5, ...fallback(world.record(row)) }));
      });
      chain.grow(30);
      await poll();
      chain.grow(40, 40);
      const got: RpcTransactionLike[] = [];
      const gaps: RpcHistoryGap[] = [];
      let reads = 0;
      for (let round = 0; round === 0 || fetcher.status().unresolved > 0; round += 1) {
        assert.ok(round < 6, "it settles");
        const { batch, calls, error } = await poll();
        assert.equal(error, undefined);
        assert.ok(calls.length <= FULL_PAGE_COST + 2, calls.length + " requests");
        reads += calls.filter((call) => call.method === "getTransaction" && call.target === target && call.params[1].encoding !== "base64").length;
        assert.deepEqual(lossOf(batch), []);
        got.push(...batch);
        gaps.push(...namedGaps(batch));
      }
      assert.deepEqual(names(got).sort(), names(chain.rows.slice(30)).filter((signature) => signature !== target).sort(), "the others, each once");
      assert.equal(reads, 3);
      assert.deepEqual(gaps.at(-1), { signature: target, slot: chain.rows[55]!.slot, reason: "fetch-expired", attempts: 3 });
      assert.deepEqual(new Set(names(gaps)), new Set([target]));
    });
  }
}

for (const [name, change, known] of [
  ["is the same", (list: string[]) => list, 25],
  ["has one more", (list: string[]) => ["other", ...list], 25],
  ["has two of them the other way round", ([first, second, third, ...rest]: string[]) => [first!, third!, second!, ...rest], 0],
  ["lacks a stranger, so that all positions are one too low", (list: string[]) => list.slice(1), 0],
] as const) {
  test("a signature list that replaces the positions of a block counts only if it has its order: one that " + name, async (t) => {
    const { chain, poll } = setup(t, (call, world) => {
      if (world.rows.length <= 30 || call.method !== "getBlock") return undefined;
      const block = world.block(Number(call.target));
      // One transaction is no whole success in the block, so it is read alone. After that, the slot needs its list.
      if (call.full) return streamed(json({ ...block, transactions: block.transactions.map((row) => row.transaction.signatures[0] === "s39" ? { ...row, meta: null } : row) }));
      return reply(json({ signatures: change(block.transactions.map((row) => row.transaction.signatures[0]!)) }));
    });
    chain.grow(30);
    await poll();
    chain.grow(25, 25);
    const { slot } = chain.rows.at(-1)!;
    const { batch, calls } = await poll();
    assert.equal(fullReads(calls), 1);
    assert.ok(calls.some((call) => call.method === "getBlock" && !call.full && call.target === String(slot)));
    assert.deepEqual(names(batch).sort(), names(chain.rows.slice(30)).sort(), "no trade is lost over it");
    assert.equal(batch.filter((row) => row.transactionIndex !== undefined).length, known);
    assert.equal(batch.positionLists?.has(slot) === true, known > 0);
    if (known > 0) assert.deepEqual(names([...batch].sort((a, b) => a.transactionIndex! - b.transactionIndex!)), names(chain.rows.slice(30)));
  });
}

test("no block is asked for once one has failed, even while an earlier one is still awaited", async (t) => {
  const asked: number[] = [];
  let settled = 0;
  let bothSettled!: () => void;
  const both = new Promise<void>((resolve) => { bothSettled = resolve; });
  const { chain, poll, fetcher } = setup(t, (call, world) => {
    if (!call.full || asked.length > 3) return call.full ? (asked.push(Number(call.target)), undefined) : undefined;
    asked.push(Number(call.target));
    // The newest block shows that there are blocks. Of the next three, the second is refused. The first answers last of all.
    if (asked.length === 1) return undefined;
    if (asked.length === 2) return both.then(turns).then(() => world.answer(call));
    const done = () => {
      settled += 1;
      if (settled === 2) bothSettled();
    };
    if (asked.length === 4) return thenRun(world.answer(call), done);
    done();
    return reply("no", 503);
  });
  chain.grow(29);
  await poll();
  chain.grow(6 * 29, 29);
  const slots = [...new Set(chain.rows.slice(29).map((row) => row.slot))].reverse();
  const { batch, calls, error } = await poll();
  assert.equal(error, undefined);
  assert.deepEqual(asked, slots.slice(0, 4));
  assert.ok(calls.length <= FULL_PAGE_COST, calls.length + " requests");
  assert.ok(chain.rows.slice(29).every((row) => ![slots[0], slots[1], slots[3]].includes(row.slot) || names(batch).includes(row.signature)), "what was under way counts");
  const got = [...batch];
  for (let round = 0; fetcher.status().unresolved > 0; round += 1) {
    assert.ok(round < 40, "it settles");
    const next = await poll();
    assert.deepEqual([lossOf(next.batch), namedGaps(next.batch)], [[], []]);
    got.push(...next.batch);
  }
  assert.deepEqual(names(got).sort(), names(chain.rows.slice(29)).sort(), "each once");
});

/** Without the address among its accounts, as if the provider left one out. Alone, that is enough. */
const unaddressed = ({ transaction, ...rest }: ReturnType<ReturnType<typeof createChain>["record"]>) =>
  ({ ...rest, transaction: { ...transaction, message: { ...transaction.message, accountKeys: transaction.message.accountKeys.slice(0, 1) } } });

for (const catchUp of [false, true]) {
  for (const claimed of ["before it", "only after it"]) {
    for (const end of ["fails", "is cancelled at a later read", "is cancelled at the position"]) {
      test("a success that a single read showed outlives its poll, which " + end + ", when lists deny it " + claimed + ", catchUp " + catchUp, async (t) => {
        // If the next read is as good as the first one, that is enough. If it denies the success, that leaves a gap.
        for (const later of ["denies it", "shows it again"]) {
          // The first one is already delivered, as reverted. The other one is read ahead, and shown before the read that goes wrong has its turn.
          const target = claimed === "before it" ? "s28" : "s33";
          let phase: "first" | "shown" | "denied" = "first";
          let shown = 0;
          const caller = new AbortController();
          const stop = (): never => {
            caller.abort(new RpcError("transport failure", url));
            throw caller.signal.reason;
          };
          const { chain, poll, fetcher } = setup(t, (call, world) => {
            if (call.method === "getSignaturesForAddress") {
              return reply(json(world.list(call).map((row) => ({ ...row, err: row.signature === target && phase !== "shown" ? REVERTED : null, blockTime: row.slot + 5 }))));
            }
            if (call.method === "getBlock") return phase === "shown" && end === "is cancelled at the position" ? stop() : undefined;
            if (call.params[1].encoding === "base64") return undefined;
            if (phase === "shown" && call.target === "s32" && end !== "is cancelled at the position") {
              return turns().then(() => {
                assert.equal(shown, 1, "the success has arrived");
                return end === "fails" ? reply("no", 503) : stop();
              });
            }
            if (call.target !== target) return undefined;
            shown += Number(phase === "shown");
            const row = world.rows[Number(target.slice(1))]!;
            const denied = phase === "denied" && later === "denies it";
            return reply(json({ slot: row.slot, blockTime: row.slot + 5, ...unaddressed(world.record(denied ? { ...row, err: REVERTED } : row)) }));
          }, catchUp);
          chain.grow(30);
          await poll();
          chain.grow(4);
          phase = "shown";
          assert.ok((await poll(caller.signal)).error !== undefined);
          assert.equal(shown, 1);
          phase = "denied";
          const got: unknown[] = [];
          const gaps: string[] = [];
          for (let round = 0; round === 0 || fetcher.status().unresolved > 0; round += 1) {
            assert.ok(round < 6, "it settles");
            const { batch, error, calls } = await poll();
            assert.equal(error, undefined);
            assert.ok(calls.length <= FULL_PAGE_COST + 10, calls.length + " requests");
            got.push(...batch.filter((row) => row.signature === target && row.meta!.err === null).map((row) => row.meta!.logMessages));
            gaps.push(...names([...namedGaps(batch), ...(batch.incompleteGaps ?? []) as RpcHistoryGap[]].filter(({ reason }) => reason === "fetch-expired")));
          }
          const { logMessages } = chain.record(chain.rows[Number(target.slice(1))]!).meta;
          assert.deepEqual([got, gaps], later === "denies it" ? [[], [target]] : [[logMessages], []], later);
        }
      });
    }
  }

  test("a success that only the spare copy showed is never taken back by the copy that counts, with catchUp " + catchUp, async (t) => {
    const target = "s28";
    let says: unknown = REVERTED;
    let answerFirst: (() => void) | undefined;
    const copies: Array<"denies" | "shows"> = [];
    const { chain, poll, fetcher, pass } = setup(t, (call, world) => {
      if (call.method === "getSignaturesForAddress") {
        return reply(json(world.list(call).map((row) => ({ ...row, err: row.signature === target ? says : null, blockTime: row.slot + 5 }))));
      }
      if (call.method !== "getTransaction" || call.target !== target || call.params[1].encoding === "base64") return undefined;
      const row = world.rows[28]!;
      const answer = (err: unknown, logs = world.record(row).meta.logMessages) => {
        const { meta, ...rest } = world.record({ ...row, err });
        return reply(json({ slot: row.slot, blockTime: row.slot + 5, ...rest, meta: { ...meta, logMessages: logs } }));
      };
      // The read itself goes quiet, so a spare follows. That one lacks the logs, so it does not win.
      copies.push(copies.length === 1 ? "shows" : "denies");
      if (copies.length === 1) return new Promise((resolve) => { answerFirst = () => resolve(answer(REVERTED)); });
      return copies.length === 2 ? answer(null, []) : answer(REVERTED);
    }, catchUp, { spareAfterMs: 25_000 });
    t.mock.timers.enable({ apis: ["setTimeout"] });
    chain.grow(30);
    await poll();
    chain.grow(4);
    says = null;
    const running = poll();
    await turns();
    pass(25_000);
    t.mock.timers.tick(25_000);
    await turns();
    assert.deepEqual(copies, ["denies", "shows"]);
    answerFirst!();
    const expired: string[] = [];
    let { batch } = await running;
    for (let round = 0; ; round += 1) {
      assert.ok(round < 6, "it settles");
      assert.deepEqual(batch.filter((row) => row.signature === target && row.meta!.err === null), []);
      expired.push(...names([...namedGaps(batch), ...(batch.incompleteGaps ?? []) as RpcHistoryGap[]].filter(({ reason }) => reason === "fetch-expired")));
      if (fetcher.status().unresolved === 0) break;
      ({ batch } = await poll());
    }
    assert.deepEqual(expired, [target]);
  });
}

for (const catchUp of [false, true]) {
  test("a fetcher that remembers nothing still owes a denied trade that only a cancelled poll read as a success, catchUp " + catchUp, async (t) => {
    const target = "s28";
    let denied = true;
    let stopAt = "";
    const caller = new AbortController();
    const { chain, poll } = setup(t, (call, world) => {
      if (call.method === "getSignaturesForAddress") {
        return reply(json(world.list(call).map((row) => ({ ...row, err: row.signature === target && world.rows.length === 30 ? REVERTED : null, blockTime: row.slot + 5 }))));
      }
      if (call.method === "getTransaction" && call.target === stopAt) {
        caller.abort(new RpcError("transport failure", url));
        throw caller.signal.reason;
      }
      if (call.method !== "getTransaction" || call.target !== target || call.params[1].encoding === "base64" || !denied) return undefined;
      const row = world.rows[28]!;
      return reply(json({ slot: row.slot, blockTime: row.slot + 5, ...world.record({ ...row, err: REVERTED }) }));
    }, catchUp, { remember: 0 });
    chain.grow(30);
    await poll();
    // A later list denies the revert, and the read confirms it.
    chain.grow(1);
    assert.equal((await poll()).calls.filter((call) => call.target === target).length, 1);
    denied = false;
    chain.grow(1);
    stopAt = "s31";
    assert.ok((await poll(caller.signal)).calls.some((call) => call.target === target), "the page brings it once more");
    stopAt = "";
    chain.grow(PAGE);
    const { batch } = await poll();
    assert.ok(!names(batch).includes(target));
    const lost = (batch.historyGaps ?? []).flatMap((entry) => "signature" in entry ? [] : entry.signatures ?? []);
    assert.deepEqual(lost.filter((signature) => signature === target), [target]);
  });
}

test("a block that the pacer still holds back is not sent once another one has failed, and one that was sent still counts", async (t) => {
  let counted = true;
  const asked: number[] = [];
  let late: (() => void) | undefined;
  const { chain, poll, fetcher, pass } = setup(t, (call, world) => {
    // A provider that counts requests refuses those at the end of a full page.
    if (call.method === "getBlock" && !call.full && counted) return reply("slow down", 429);
    if (!call.full) return undefined;
    asked.push(Number(call.target));
    if (asked.length === 2) return new Promise((resolve) => { late = () => resolve(world.answer(call)); });
    return asked.length === 3 ? reply("no", 503) : undefined;
  }, true, { spareAfterMs: 25_000 });
  chain.grow(29);
  await poll();
  chain.grow(PAGE);
  await poll();
  counted = false;
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const sentAt: number[] = [];
  /** One poll whose requests the pacer spaces. The clock runs on until it ends. */
  const spaced = async () => {
    let ended = false;
    const running = poll().finally(() => { ended = true; });
    for (let step = 0; !ended; step += 1) {
      assert.ok(step < 100, "it ends");
      const before = asked.length;
      await turns();
      pass(130);
      t.mock.timers.tick(130);
      await turns();
      if (asked.length > before) sentAt.push(step);
      if (step === sentAt[2]! + 4) late!();
    }
    return running;
  };
  const from = chain.rows.length;
  chain.grow(6 * 29, 29);
  const slots = [...new Set(chain.rows.slice(from).map((row) => row.slot))].reverse();
  const { batch, calls, error } = await spaced();
  assert.equal(error, undefined);
  assert.ok(sentAt[1]! > sentAt[0]! && sentAt[2]! > sentAt[1]!, "one at a time");
  assert.deepEqual(asked, slots.slice(0, 3), "the fourth one was waiting for its turn");
  assert.ok(calls.length <= FULL_PAGE_COST, calls.length + " requests");
  const arrived = new Set(names(batch));
  assert.ok(chain.rows.slice(from).every((row) => ![slots[0], slots[1]].includes(row.slot) || arrived.has(row.signature)), "what was under way counts");
  const got = [...batch];
  for (let round = 0; fetcher.status().unresolved > 0; round += 1) {
    assert.ok(round < 40, "it settles");
    const next = await spaced();
    assert.deepEqual([lossOf(next.batch), namedGaps(next.batch)], [[], []]);
    got.push(...next.batch);
  }
  assert.deepEqual(names(got).sort(), names(chain.rows.slice(from)).sort(), "each once");
});

test("slots of lost rows that no gap names are told once, so that they get no positions after a restart", async (t) => {
  const told = (from: object) => ((from as RpcFetchBatch).forgottenSlots ?? []).flatMap((range) => Array.from({ length: range.to - range.from + 1 }, (_, at) => range.from + at));
  // Given up together: the gaps are only about both ends.
  const waits = setup(t, (call) => call.full ? reply("no", 400) : undefined);
  waits.chain.grow(30);
  assert.equal((await waits.poll()).batch.forgottenSlots, undefined);
  waits.chain.grow(60);
  const first = await waits.poll();
  const left = waitingOf(first.batch)!;
  waits.chain.skip(1_000);
  waits.chain.grow(PAGE);
  const second = await waits.poll();
  assert.deepEqual(lossOf(second.batch), [null, left[0], left.at(-1)]);
  assert.deepEqual(told(second.batch).sort((a, b) => a - b), left.slice(1, -1));
  assert.ok(!Object.keys(second.batch).includes("forgottenSlots"), "the array looks as before");
  assert.equal((await waits.poll()).batch.forgottenSlots, undefined, "once");

  // A node that is behind shows more from before the first page than there is room for.
  let top: number | undefined;
  const behind = setup(t, (call, world) => call.method === "getSignaturesForAddress" && top !== undefined
    ? reply(json(world.rows.slice(Math.max(0, top - (call.params[1].limit as number)), top).reverse().map((row) => ({ ...row, blockTime: 1 })))) : undefined, false);
  behind.chain.grow(60);
  await behind.poll();
  top = 40;
  const { batch } = await behind.poll();
  assert.equal(batch.historyGaps, undefined, "it is no loss");
  assert.deepEqual(told(batch), [behind.chain.rows[29]!.slot]);

  // Only a stop can ask about the rows that cancelled polls had listed and that were too many to keep.
  top = undefined;
  let hold: (() => void) | undefined;
  let signals: Array<AbortSignal | undefined> = [];
  const stopped = setup(t, (call) => {
    if (hold === undefined || call.method !== "getTransaction") return undefined;
    hold();
    return untilAborted(signals.at(-1)!);
  }, true);
  signals = stopped.signals;
  stopped.chain.grow(30);
  await stopped.poll();
  let reason: Pick<RpcFetchBatch, "outstanding"> | undefined;
  for (let round = 0; round < 3; round += 1) {
    stopped.chain.grow(900);
    reason = await cutOffAt(stopped.fetcher, new Promise<void>((resolve) => { hold = resolve; }));
  }
  const open = await reason!.outstanding!();
  const known = new Set([...open.waitingGaps.map(({ slot }) => slot), ...told(open)]);
  assert.ok(told(open).length > 0);
  // The second listing of a poll ends after a thousand rows, and the first page has eleven.
  assert.deepEqual(stopped.chain.rows.slice(30).filter(({ slot }) => !known.has(slot)), []);
});

test("random histories with cancelled polls, nodes that are behind and contradictory rows: after every poll each listed row is on some record", async (t) => {
  const met = { cancelled: 0, behind: 0, contradicted: 0, changed: 0, readAgain: 0, rejected: 0, unordered: 0, waiting: 0, blocks: 0, overruled: 0, forgotten: 0 };
  for (let seed = 1; seed <= 60; seed += 1) {
    let state = seed * 7_919;
    const random = () => (state = (state * 1_103_515_245 + 12_345) & 0x7fff_ffff) / 0x8000_0000;
    const catchUp = seed % 2 === 0;
    let faults = false;
    let behind = 0;
    let sentUntilStop = Infinity;
    let caller = new AbortController();
    /** What the fetcher was shown, and which of these rows some listing called successful. */
    const listed = new Set<string>();
    const called = new Set<string>();
    const { chain, poll } = setup(t, (call, world) => {
      if (sentUntilStop-- === 0) {
        caller.abort(new RpcError("transport failure", url));
        throw caller.signal.reason;
      }
      if (call.method === "getSignaturesForAddress") {
        if (faults && random() < 0.05) return reply("no", 503);
        const ahead = new Set(behind === 0 ? [] : names(world.rows.slice(-behind)));
        const limit = call.params[1].limit as number;
        const rows = world.list({ ...call, params: [call.params[0], { ...call.params[1], limit: limit + behind }] })
          .filter((row) => !ahead.has(row.signature)).slice(0, limit);
        if (faults && rows.length > 0 && random() < 0.3) {
          const at = Math.floor(random() * rows.length);
          // Half of them disagree within one list, the others only with an earlier or a later one.
          const alone = random() < 0.5;
          rows.splice(at + Number(!alone && random() < 0.5), Number(alone), { ...rows[at]!, err: rows[at]!.err === null ? REVERTED : null });
          met[alone ? "changed" : "contradicted"] += 1;
        }
        // Some lists never say otherwise about a row. Then only a block can, and this fetcher must believe it.
        const answer = rows.slice(0, limit).map((row) => seed % 3 === 0 && Number(row.signature.slice(1)) % 9 === 0 ? { ...row, err: REVERTED } : row);
        for (const row of answer) {
          listed.add(row.signature);
          if (row.err === null) called.add(row.signature);
        }
        return reply(json(answer.map((row) => ({ ...row, blockTime: row.slot + 5 }))));
      }
      if (!faults) return undefined;
      const kind = random();
      if (call.method === "getTransaction") {
        if (kind < 0.03) throw new TypeError("synthetic connection reset");
        return kind < 0.1 ? reply(json(null)) : undefined;
      }
      if (kind < 0.15) return reply(json(null));
      return kind < 0.3 && !call.full ? without(world, call, [chain.rows[Math.floor(random() * chain.rows.length)]!.signature]) : undefined;
    }, catchUp);
    chain.grow(5 + Math.floor(random() * 30), 3, () => random() < 0.2 ? REVERTED : null);
    const delivered = new Map<string, RpcTransactionLike>();
    const expired = new Set<string>();
    const lostSlots = new Set<number>();
    /** What a store can know after a restart: names of lost rows, and slots of the others. */
    const lostNames = new Set<string>();
    const forgotten = new Set<number>();
    const told = ({ historyGaps = [], forgottenSlots = [] }: Partial<Pick<RpcFetchBatch, "historyGaps" | "forgottenSlots">>) => {
      for (const entry of historyGaps) if (!("signature" in entry)) entry.signatures?.forEach((signature) => lostNames.add(signature));
      for (const { from, to } of forgottenSlots) for (let slot = from; slot <= to; slot += 1) forgotten.add(slot);
    };
    /** Delivered as reverted on the word of a listing, although it succeeded. */
    const wrong = (row: Row) => row.err === null && delivered.get(row.signature)?.meta?.logMessages === null;
    /** And another list, or a block, called it successful. */
    const mistaken = (row: Row) => wrong(row) && called.has(row.signature);
    let unknownExtent = false;
    let pendingNames = new Set<string>();
    let ask: RpcFetchBatch["outstanding"];
    let oldest: number | undefined;
    const lose = (slot: number | null) => {
      if (slot === null) unknownExtent = true;
      else lostSlots.add(slot);
    };
    for (let round = 0; round < 25; round += 1) {
      const label = "seed " + seed + " round " + round;
      faults = round > 0 && round < 18;
      // A third of the slots are full enough that their blocks are read.
      if (faults && random() < 0.7) chain.grow(1 + Math.floor(random() * 60), 1 + Math.floor(random() * (seed % 3 === 0 ? 40 : 5)), () => random() < 0.2 ? REVERTED : null);
      // Long enough that all rows which wait are given up together.
      if (faults && seed % 4 === 0 && random() < 0.3) {
        chain.skip(800);
        chain.grow(1);
      }
      behind = faults && random() < 0.25 ? 1 + Math.floor(random() * 25) : 0;
      met.behind += Number(behind > 0);
      caller = new AbortController();
      sentUntilStop = faults && random() < 0.2 ? Math.floor(random() * 12) : Infinity;
      // Also one that did revert, if another list denied it: nobody knows before it is read.
      const again = chain.rows.filter((row) => wrong(row) || (called.has(row.signature) && delivered.get(row.signature)?.meta?.logMessages === null)).length;
      const { batch, error, calls } = await poll(caller.signal);
      assert.ok(calls.length <= FULL_PAGE_COST + 2 * (pendingNames.size + Math.min(5, again)), label + ": " + calls.length + " requests");
      if (caller.signal.aborted) {
        met.cancelled += 1;
        ask = (error as RpcError).outstanding;
      } else {
        met.rejected += Number(error !== undefined);
        // A failed listing says nothing about the rows that were outstanding before it.
        if (error === undefined || batch.historyGaps !== undefined) {
          pendingNames = new Set(names(namedGaps(batch).filter((entry) => entry.reason === "fetch-unavailable")));
        }
        for (const entry of namedGaps(batch)) if (entry.reason === "fetch-expired") expired.add(entry.signature);
        lossOf(batch).forEach(lose);
        told(batch);
        ask = batch.outstanding ?? ask;
      }
      const open = await ask?.();
      open?.historyGaps.forEach(({ slot }) => lose(slot));
      if (open !== undefined) told(open);
      const waits = new Set(open?.waitingGaps.map(({ slot }) => slot));
      const waitingNames = new Set(open?.waitingGaps.flatMap(({ signatures }) => signatures));
      met.waiting += Number(waits.size > 0);
      // What came without a read of its own came from a whole block, which then called each success in it successful.
      const single = new Set(calls.filter((call) => call.method === "getTransaction").map((call) => call.target));
      const whole = new Set(batch.filter((row) => row.meta?.logMessages != null && !single.has(row.signature)).map((row) => row.slot));
      met.blocks += whole.size;
      for (const row of chain.rows) {
        if (!whole.has(row.slot) || row.err !== null || !listed.has(row.signature) || called.has(row.signature)) continue;
        met.overruled += 1;
        called.add(row.signature);
      }
      for (const transaction of batch) {
        const row = chain.rows[Number(transaction.signature.slice(1))]!;
        // A second time only with news: what a listing called reverted did not revert. A cancelled poll may have learned it.
        assert.ok(!delivered.has(row.signature) || (wrong(row) && transaction.meta?.err === null), label + ": " + row.signature + " twice");
        if (transaction.meta?.err === null) assert.deepEqual(transaction.meta.logMessages, chain.record(row).meta.logMessages, label + ": " + row.signature);
        met.readAgain += Number(delivered.delete(row.signature));
        delivered.set(row.signature, transaction);
      }
      oldest ??= listed.size === 0 ? undefined : Math.min(...[...listed].map((signature) => Number(signature.slice(1))));
      const [from, to] = [Math.min(...lostSlots), Math.max(...lostSlots)];
      const silent = chain.rows.slice(oldest).filter((row) => listed.has(row.signature) && (!delivered.has(row.signature) || mistaken(row))).filter(({ signature, slot }) => !expired.has(signature)
        && !pendingNames.has(signature) && !waits.has(slot) && !lostSlots.has(slot)
        // The ends of a stretch stand for the slots between them only together with an unknown extent.
        && !(unknownExtent && slot > from && slot < to));
      assert.deepEqual(names(silent), [], label);
      const unnamed = chain.rows.filter((row) => listed.has(row.signature) && (!delivered.has(row.signature) || mistaken(row))).filter(({ signature, slot }) =>
        ![expired, pendingNames, waitingNames, lostNames].some((named) => named.has(signature)) && !forgotten.has(slot));
      assert.deepEqual(names(unnamed), [], label + ": the next process takes a list without them for whole");
      met.forgotten += forgotten.size;
    }
    const open = new Map<number, number | null>();
    for (const { slot, meta, transactionIndex, signature } of delivered.values()) {
      if (meta?.err !== null) continue;
      if (transactionIndex === undefined) open.set(slot, null);
      else assert.notEqual(open.get(slot), null, "seed " + seed + ": " + signature + " claims a position after one without");
    }
    met.unordered += open.size;
    const placed = chain.rows.map((row) => delivered.get(row.signature)).filter((row) => row?.transactionIndex !== undefined);
    for (const [at, row] of placed.entries()) {
      const next = placed[at + 1];
      if (next?.slot === row!.slot) assert.ok(next.transactionIndex! > row!.transactionIndex!, "seed " + seed + ": order of " + next.signature);
    }
  }
  for (const [name, count] of Object.entries(met)) assert.ok(count > 20, name + ": " + count);
});
