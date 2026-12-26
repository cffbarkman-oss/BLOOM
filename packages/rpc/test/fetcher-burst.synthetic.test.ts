// Synthetic and offline: a made-up chain behind a stub transport. More new rows than one page shows.
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { createRpcFetcher, getTransaction, type FetchLike, type RpcFetchBatch, type RpcTransactionLike } from "../src/fetcher.js";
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

function setup(t: TestContext, answer?: (call: Call, chain: ReturnType<typeof createChain>) => Answer | Promise<Answer> | undefined, catchUp = true, remember = 5_000) {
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
  const fetcher = createRpcFetcher({ url, address: ADDRESS, fetchImpl, limit: PAGE, remember, versionSampleEvery: 10, ...catchUp ? { catchUp } : {} });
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
        return { batch: Object.assign([], { historyGaps: (error as RpcFetchBatch).historyGaps }), error, calls };
      }
    },
  };
}

const names = (batch: readonly { signature: string }[]) => batch.map((row) => row.signature);
const lossOf = (batch: RpcFetchBatch) =>
  ((batch.historyGaps ?? []) as ReadonlyArray<{ signature?: string; slot: number | null }>)
    .filter((entry) => entry.signature === undefined).map((entry) => entry.slot);
/** The slots of rows that wait, oldest first. */
const waitingOf = (batch: object) => (batch as RpcFetchBatch).waitingGaps?.map(({ slot, ...rest }) => {
  assert.deepEqual(rest, { reason: "fetch-unavailable" });
  return slot!;
}).sort((a, b) => a - b);
const fullReads = (calls: readonly Call[]) => calls.filter((call) => call.full).length;

test("up to one page of new rows sends the plain window's requests, in order", async (t) => {
  const { chain, poll } = setup(t);
  chain.grow(30);
  await poll();
  for (const count of [0, 1, 4, PAGE - 1, PAGE]) {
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
  const last = chain.rows.at(-1)!.slot;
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
  assert.deepEqual(lossOf(batch), [null, last, page[0]!.slot]);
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
  chain.grow(200, 14, (at) => at % 5 === 0 ? { InstructionError: [0, "x"] } : null);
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
  ["with a stray object in another list", (text: string) => streamed(text.replace("\"blockhash\":\"h\"", "\"rewards\":[{}]"))],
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
  assert.equal(cancelled, name === "block" ? 1 : 0, "the connection of a block is closed, even if fetch forgot the signal");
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
  const { chain, poll } = setup(t, undefined, true, 0);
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
  const { error } = await poll();
  assert.equal(new Set(waitingOf(error as object)).size, waitingOf(error as object)!.length, "each slot once");
  assert.ok(waitingOf(error as object)!.length > 0);
  refused = "getSignaturesForAddress";
  assert.equal(waitingOf((await poll()).error as object), undefined);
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

test("randomised histories: nothing twice, nothing silently lost, never over the price of a full page", async (t) => {
  const met = { bursts: 0, blocks: 0, rejected: 0, loss: 0, expired: 0 };
  for (let seed = 1; seed <= 60; seed += 1) {
    let state = seed * 7_919;
    const random = () => (state = (state * 1_103_515_245 + 12_345) & 0x7fff_ffff) / 0x8000_0000;
    const faultRate = [0, 0.02, 0.1, 0.3][seed % 4]!;
    const burst = [8, 30, 200, 1_400][Math.floor(random() * 4)]!;
    let faults = true;
    const { chain, poll, fetcher } = setup(t, (call, world) => {
      if (call.full) met.blocks += 1;
      if (!faults || random() >= faultRate) return undefined;
      if (call.full) return streamed(json(world.block(Number(call.target))).slice(0, -30));
      if (random() < 0.5) throw new TypeError("synthetic connection reset");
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
        chain.grow(1 + Math.floor(random() * burst), 1 + Math.floor(random() * 15), () => random() < 0.3 ? { e: 1 } : null);
      }
      const { batch, error, calls } = await poll();
      assert.ok(calls.length <= FULL_PAGE_COST + 2 * retries, "seed " + seed + " round " + round + ": " + calls.length);
      met.bursts += Number(calls.some((call) => call.params[1].before !== undefined));
      met.rejected += Number(error !== undefined);
      const gaps = batch.historyGaps ?? [];
      if (error === undefined || gaps.length > 0) retries = gaps.filter((entry) => entry.reason === "fetch-unavailable").length;
      for (const entry of gaps) if (entry.reason === "fetch-expired" && entry.signature !== undefined) expired.add(entry.signature);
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
        if (transaction.transactionIndex !== undefined) assert.equal(transaction.transactionIndex, chain.position(row));
      }
      quiet = !faults && batch.length === 0 && error === undefined && fetcher.status().unresolved === 0 ? quiet + 1 : 0;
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
