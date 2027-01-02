// Synthetic and offline: more new rows than the fetcher can list or read must reach the health history.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createRpcFetcher, type FetchLike } from "@bark/rpc";
import { FileEventStore, runOnce, startScheduler } from "@bark/runner";

for (const catchUp of [false, true]) test("a stretch that was never listed is recorded as unknown history, and survives a restart, catchUp " + catchUp, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "bark-fetch-burst-synthetic-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "events.jsonl");
  let newest = 10;
  const fetchImpl: FetchLike = async (_url, init) => {
    const { method, params } = JSON.parse(init.body) as { method: string; params: [string, { before?: string; limit: number }] };
    if (method === "getSignaturesForAddress" && params[1].before !== undefined) {
      return { ok: false, status: 400, text: async () => "synthetic: no older pages" };
    }
    const result = method === "getSignaturesForAddress"
      ? Array.from({ length: Math.min(newest, params[1].limit) }, (_, at) => ({ signature: "s" + (newest - at), slot: newest - at, blockTime: 1, err: null }))
      : method === "getTransaction"
        ? { slot: Number(params[0].slice(1)), blockTime: 1, transaction: { message: { accountKeys: ["A"] } }, meta: { err: null, logMessages: ["log"] } }
        : null;
    return { ok: true, status: 200, text: async () => JSON.stringify({ jsonrpc: "2.0", id: 1, result }) };
  };
  const fetcher = createRpcFetcher({ url: "https://rpc.invalid", address: "fixture-address", fetchImpl, limit: 10, catchUp });
  let polls = 0;
  let afterFullPage: boolean | undefined;
  let done!: () => void;
  const thrice = new Promise<void>((resolve) => { done = resolve; });
  const scheduler = startScheduler({
    store: new FileEventStore(file), source: "pumpfun", intervalMs: 10, fetchBatch: fetcher.fetchBatch, decode: () => [],
    sleep: () => {
      polls += 1;
      if (polls === 2) afterFullPage = scheduler.status().history?.unknownExtent;
      newest = polls === 1 ? 20 : 100;
      if (polls < 3) return Promise.resolve();
      done();
      return new Promise<void>(() => {});
    },
  });
  await thrice;
  const { runs, history } = scheduler.status();
  await scheduler.stop();
  assert.equal(runs, 3, "the poll itself succeeds");
  assert.equal(afterFullPage, false, "ten new rows fit in a page");
  assert.equal(history?.unknownExtent, true);
  // Off, the row next to the page is known as lost for good. On, 90 is listed too, and the requests for older
  // rows and for one block leave none for 91 in this poll.
  assert.deepEqual(history?.unknownIntervals, catchUp
    ? [{ from: 20, to: 20, status: "unknown" }, { from: 90, to: 91, status: "unknown" }]
    : [{ from: 90, to: 90, status: "unknown" }]);
  assert.deepEqual(new FileEventStore(file).historyStatus().unknownIntervals, history?.unknownIntervals);
});

test("rows that wait are on record after the poll that leaves them, also after a stop, and off it once stored", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "bark-fetch-burst-synthetic-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "events.jsonl");
  let newest = 10;
  const fetchImpl: FetchLike = async (_url, init) => {
    const { method, params } = JSON.parse(init.body) as {
      method: string; params: [string, { before?: string; until?: string; limit: number; transactionDetails?: string }];
    };
    if (params[1].transactionDetails === "full") return { ok: false, status: 400, text: async () => "synthetic: no blocks" };
    const top = params[1].before === undefined ? newest : Number(params[1].before.slice(1)) - 1;
    const bottom = Math.max(params[1].until === undefined ? 0 : Number(params[1].until.slice(1)), top - params[1].limit);
    const result = method === "getSignaturesForAddress"
      ? Array.from({ length: top - bottom }, (_, at) => ({ signature: "s" + (top - at), slot: top - at, blockTime: 1, err: null }))
      : method === "getTransaction"
        ? { slot: Number(params[0].slice(1)), blockTime: 1, transaction: { message: { accountKeys: ["A"] } }, meta: { err: null, logMessages: ["log"] } }
        : null;
    return { ok: true, status: 200, text: async () => JSON.stringify({ jsonrpc: "2.0", id: 1, result }) };
  };
  /** Polls until `enough`, then stops. What the status said and what a new process would read, after each poll. */
  const run = async (enough: (polls: number) => boolean) => {
    const fetcher = createRpcFetcher({ url: "https://rpc.invalid", address: "fixture-address", fetchImpl, limit: 10, catchUp: true });
    const seen: Array<{ waiting: number; status: unknown[]; disk: unknown[] }> = [];
    let done!: () => void;
    const finished = new Promise<void>((resolve) => { done = resolve; });
    const scheduler = startScheduler({
      store: new FileEventStore(file), source: "pumpfun", intervalMs: 10, fetchBatch: fetcher.fetchBatch, decode: () => [],
      sleep: () => {
        seen.push({
          waiting: fetcher.status().unresolved, status: scheduler.status().history!.unknownIntervals,
          disk: new FileEventStore(file).historyStatus().unknownIntervals,
        });
        if (seen.length === 1) newest += 40;
        if (!enough(seen.length)) return Promise.resolve();
        done();
        return new Promise<void>(() => {});
      },
    });
    await finished;
    await scheduler.stop();
    return seen;
  };
  const whole = await run((polls) => polls === 8);
  assert.ok(whole[1]!.waiting > 0);
  assert.equal(whole.at(-1)!.waiting, 0);
  for (const { waiting, status, disk } of whole) {
    assert.equal(status.length > 0, waiting > 0);
    assert.deepEqual(disk, status);
  }
  const [, cut] = await run((polls) => polls === 2);
  assert.ok(cut!.waiting > 0);
  const left = new FileEventStore(file).historyStatus().unknownIntervals;
  assert.deepEqual(left, cut!.status);
  const restarted = await run((polls) => polls === 8);
  assert.deepEqual(restarted.at(-1)!.disk, left, "a new process cannot read them any more, so they stay on record");
});

/** Runs in its own process, as serve.mjs does: the script reads the environment when it loads. */
const served = `
  // Fifty rows in each slot, listed in pages and served in blocks, as a node does. The first poll sees ten.
  const signatures = Array.from({ length: 250 }, (_, at) => "s" + at);
  const slotOf = (signature) => 1000 + Math.floor(Number(signature.slice(1)) / 50);
  let shown = 50;
  const errOf = (signature) => signature === "s242" ? "AccountInUse" : null;
  const record = (signature) => ({
    transaction: { signatures: [signature], message: { accountKeys: ["fixture-address"] } }, meta: { err: errOf(signature), logMessages: ["log"] },
  });
  const answers = {
    getSignaturesForAddress(_address, { limit, before, until }) {
      const end = before === undefined ? shown : signatures.indexOf(before);
      const start = Math.max(until === undefined ? 0 : signatures.indexOf(until) + 1, end - limit);
      return signatures.slice(start, end).reverse()
        .map((signature) => ({ signature, slot: slotOf(signature), blockTime: 1, err: errOf(signature) }));
    },
    getTransaction: (signature) => ({ slot: slotOf(signature), blockTime: 1, ...record(signature) }),
    getBlock(slot, { transactionDetails }) {
      const own = signatures.filter((signature) => slotOf(signature) === slot);
      return transactionDetails === "full" ? { blockTime: 1, transactions: own.map(record) } : { signatures: own };
    },
  };
  let requests = 0;
  globalThis.fetch = async (_url, init) => {
    requests += 1;
    const { method, params } = JSON.parse(init.body);
    return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: answers[method](...params) }));
  };
  // Time that jumps, so that every decode counts as a long one.
  let clock = 0;
  performance.now = () => (clock += 5);
  const { fetchBatch, decode } = await import(process.argv[1]);
  await fetchBatch();
  shown = 250;
  requests = 0;
  let turns = 0;
  let running = true;
  const count = () => { turns += 1; if (running) setImmediate(count); };
  setImmediate(count);
  const batch = await fetchBatch();
  running = false;
  const same = (one, other) => JSON.stringify(one) === JSON.stringify(other);
  console.log(JSON.stringify({
    turns, requests, length: batch.length, reason: decode(batch.at(-1)).reason,
    lost: (batch.historyGaps ?? []).length > 0,
    equal: batch.filter((row) => same(decode(row), decode({ ...row }))).length,
    ahead: batch.filter((row) => decode(row) === decode(row)).length,
  }));
`;

const script = new URL("../../../../scripts/fetcher-rpc.mjs", import.meta.url);
const environment = (setting: string | undefined): NodeJS.ProcessEnv => ({
  BARK_RPC_URL: "https://rpc.invalid", BARK_ADDRESS: "fixture-address", ...setting === undefined ? {} : { BARK_RPC_CATCH_UP: setting },
});

for (const [setting, length, ahead] of [["1", 200, 199], ["0", 10, 0], ["", 10, 0], [undefined, 10, 0]] as const) {
  test("BARK_RPC_CATCH_UP " + JSON.stringify(setting) + ": of 200 new trades " + length + " arrive, " + ahead + " decoded ahead with room for web requests", () => {
    const result = spawnSync(process.execPath, ["--input-type=module", "--eval", served, script.href], {
      env: environment(setting), encoding: "utf8", timeout: 20_000,
    });
    assert.equal(result.status, 0, result.stderr);
    const { turns, requests, reason, ...counts } = JSON.parse(result.stdout) as Record<string, number | string>;
    // One of them reverted, and is never decoded.
    assert.deepEqual(counts, { length, equal: length, ahead, lost: length < 200 });
    assert.ok(Number(requests) <= 22, "within the listing, ten reads, ten positions and one version sample: " + requests);
    assert.ok(Number(turns) >= ahead, turns + " turns");
    assert.equal(typeof reason, "string");
  });
}

/** Loads the script anew for each case, in one process, and polls once if it loads. */
const guarded = `
  let hosts = [];
  globalThis.fetch = async (url, init) => {
    hosts.push(new URL(url).host);
    return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: [] }));
  };
  const outcomes = [];
  for (const [at, [url, permission, catchUp]] of JSON.parse(process.argv[2]).entries()) {
    hosts = [];
    process.env.BARK_RPC_URL = url;
    for (const [name, value] of [["BARK_MAINNET_READ", permission], ["BARK_RPC_CATCH_UP", catchUp]]) {
      if (value === null) delete process.env[name]; else process.env[name] = value;
    }
    try {
      const { fetchBatch } = await import(process.argv[1] + "?case=" + at);
      await fetchBatch();
      outcomes.push({ hosts });
    } catch (error) {
      outcomes.push({ hosts, message: error.message });
    }
  }
  console.log(JSON.stringify(outcomes));
`;

test("without the exact BARK_MAINNET_READ=1 an endpoint that may be mainnet gets no request at all", () => {
  const never = ["http://localhost:8899", "http://127.0.0.1:8899", "http://[::1]:8899", "https://api.devnet.solana.com", "https://rpc.invalid"];
  const maybe = [
    "https://api.mainnet-beta.solana.com", "https://rpc.example/hidden?key=hidden", "https://api.devnet.solana.com.example",
    "http://api.devnet.solana.com", "https://api.devnet.solana.com:8443", "https://localhost.example",
  ];
  const cases = [null, "", "0", "true", " 1", "1"].flatMap((permission) => [null, "1"].flatMap((catchUp) =>
    [...never, ...maybe].map((url) => ({ url, permission, catchUp, allowed: permission === "1" || never.includes(url) }))));
  const result = spawnSync(process.execPath, ["--input-type=module", "--eval", guarded, script.href,
    JSON.stringify(cases.map(({ url, permission, catchUp }) => [url, permission, catchUp]))], {
    env: environment(undefined), encoding: "utf8", timeout: 20_000,
  });
  assert.equal(result.status, 0, result.stderr);
  const outcomes = JSON.parse(result.stdout) as Array<{ hosts: string[]; message?: string }>;
  assert.equal(outcomes.length, cases.length);
  for (const [at, { url, allowed, ...rest }] of cases.entries()) {
    const label = JSON.stringify({ url, ...rest });
    assert.deepEqual(outcomes[at]!.hosts, allowed ? [new URL(url).host] : [], label);
    assert.equal(outcomes[at]!.message === undefined, allowed, label);
    if (!allowed) assert.match(outcomes[at]!.message!, /may be mainnet; set BARK_MAINNET_READ=1/);
    assert.doesNotMatch(outcomes[at]!.message ?? "", /hidden|example/, "the endpoint stays out of the message");
  }
});

test("an endpoint that is not a URL is refused as well", () => {
  const result = spawnSync(process.execPath, ["--input-type=module", "--eval", guarded, script.href, JSON.stringify([["localhost", null, null]])], {
    env: environment(undefined), encoding: "utf8", timeout: 20_000,
  });
  assert.equal(result.status, 0, result.stderr);
  const [outcome] = JSON.parse(result.stdout) as Array<{ hosts: string[]; message?: string }>;
  assert.deepEqual(outcome!.hosts, []);
  assert.match(outcome!.message!, /may be mainnet/);
});

test("serve.mjs does not start with any other value", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "bark-fetch-burst-synthetic-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const setting of ["true", "2", " 1"]) {
    const result = spawnSync(process.execPath, [fileURLToPath(new URL("serve.mjs", script)),
      "--port", "0", "--data", join(dir, "data"), "--fetcher", fileURLToPath(script)], {
      env: environment(setting), encoding: "utf8", timeout: 20_000,
    });
    assert.equal(result.signal, null);
    assert.equal(result.status, 1, setting);
    assert.match(result.stderr, /BARK_RPC_CATCH_UP must be 1 \(on\), or 0, empty or unset \(off\)/);
    assert.doesNotMatch(result.stdout, /127\.0\.0\.1:/);
  }
});

/** A made-up trade event in the oldest known layout. One that moved no tokens has no price. */
function tradeLine(tokens: bigint): string {
  const event = Buffer.alloc(225, 1);
  Buffer.from("bddb7fd34ee661ee", "hex").copy(event);
  event.writeBigUInt64LE(5_000n, 40);
  event.writeBigUInt64LE(tokens, 48);
  event.writeBigInt64LE(105n, 89);
  return "Program data: " + event.toString("base64");
}

/** Serves one transaction through the script, with the logs of the case, and stores what the runner makes of it. */
const servedPartial = `
  const program = "6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P";
  const logs = ["Program " + program + " invoke [1]", ...JSON.parse(process.argv[4]), "Program " + program + " success"];
  globalThis.fetch = async (_url, init) => {
    const { method } = JSON.parse(init.body);
    const result = method === "getSignaturesForAddress"
      ? [{ signature: "partial", slot: 100, blockTime: 105, err: null }]
      : method === "getTransaction"
        ? { slot: 100, blockTime: 105, transaction: { signatures: ["partial"], message: { accountKeys: ["fixture-address"] } },
            meta: { err: null, logMessages: logs, innerInstructions: [] } }
        : { signatures: ["partial"] };
    return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result }));
  };
  const adapter = await import(process.argv[1]);
  const batch = await adapter.fetchBatch();
  const { FileEventStore, runOnce } = await import(process.argv[2]);
  runOnce(new FileEventStore(process.argv[3]), batch, "pumpfun", adapter.decode);
  const { trades, unreadable, unpriceable } = adapter.decode(batch[0]);
  console.log(JSON.stringify({ trades: trades.length, unreadable, unpriceable }));
`;

for (const [name, lines, counts] of [
  ["unreadable data alone", ["Program data: AA=="], { trades: 0, unreadable: 1, unpriceable: 0 }],
  ["one unpriceable trade", [tradeLine(0n)], { trades: 0, unreadable: 0, unpriceable: 1 }],
  ["an unpriceable and a readable trade", [tradeLine(7n), tradeLine(0n)], { trades: 1, unreadable: 0, unpriceable: 1 }],
  ["readable trades", [tradeLine(7n), tradeLine(8n)], { trades: 2, unreadable: 0, unpriceable: 0 }],
] as const) {
  test("the served decoder keeps what is readable and leaves a gap for the rest: " + name, (t) => {
    const dir = mkdtempSync(join(tmpdir(), "bark-fetch-partial-synthetic-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    for (const catchUp of ["0", "1"]) {
      const file = join(dir, catchUp + ".jsonl");
      const result = spawnSync(process.execPath, ["--input-type=module", "--eval", servedPartial, script.href,
        new URL("../../../runner/dist/src/index.js", import.meta.url).href, file, JSON.stringify(lines)],
        { env: environment(catchUp), encoding: "utf8", timeout: 20_000 });
      assert.equal(result.status, 0, result.stderr);
      assert.deepEqual(JSON.parse(result.stdout), counts);
      const reopened = new FileEventStore(file);
      assert.equal(reopened.size(), counts.trades);
      const lost = counts.unreadable + counts.unpriceable > 0;
      assert.deepEqual(reopened.historyStatus().unknownIntervals, lost ? [{ from: 100, to: 100, status: "unknown" }] : []);
      if (lost) assert.equal(readFileSync(file + ".history-gaps.jsonl", "utf8").trim().split("\n").length, 1);
    }
  });
}

/** One row per slot, all of them listed as asked. `read` answers for a transaction, `listing` for a listing if it wants to. */
function lineChain(read: (signature: string) => unknown, listing: (params: { limit: number; before?: string }) => Promise<unknown> | undefined = () => undefined) {
  const chain = { newest: 0 };
  const fetchImpl: FetchLike = async (_url, init) => {
    const { method, params } = JSON.parse(init.body) as {
      method: string; params: [string, { limit: number; before?: string; until?: string; transactionDetails?: string }];
    };
    const answer = async (): Promise<unknown> => {
      if (method === "getTransaction") return read(params[0]);
      if (method === "getBlock") return params[1].transactionDetails === "full" ? null : { signatures: ["s" + params[0]] };
      const own = listing(params[1]);
      if (own !== undefined) return own;
      const top = params[1].before === undefined ? chain.newest : Number(params[1].before.slice(1)) - 1;
      const bottom = Math.max(params[1].until === undefined ? 0 : Number(params[1].until.slice(1)), top - params[1].limit);
      return Array.from({ length: top - bottom }, (_, at) => ({ signature: "s" + (top - at), slot: top - at, blockTime: 1, err: null }));
    };
    const text = JSON.stringify({ jsonrpc: "2.0", id: 1, result: await answer() });
    return { ok: true, status: 200, text: async () => text };
  };
  return { chain, fetchImpl };
}
const transaction = (signature: string, logMessages = ["log"]) => ({
  slot: Number(signature.slice(1)), blockTime: 1, transaction: { message: { accountKeys: ["A"] } }, meta: { err: null, logMessages },
});
const journalOf = (file: string) => readFileSync(file + ".history-gaps.jsonl", "utf8").trim().split("\n")
  .map((line) => JSON.parse(line) as { signature?: string; slot: number | null });

for (const catchUp of [false, true]) {
  for (const [name, read] of [
    ["no transaction", () => null],
    ["cut logs", (signature: string) => transaction(signature, ["log", "Log truncated"])],
  ] as const) {
    test("2,000 reads that bring " + name + " fill at most a thousand rows of the journal, catchUp " + catchUp, async (t) => {
      const dir = mkdtempSync(join(tmpdir(), "bark-fetch-bound-synthetic-"));
      t.after(() => rmSync(dir, { recursive: true, force: true }));
      const file = join(dir, "events.jsonl");
      const { chain, fetchImpl } = lineChain(read);
      const fetcher = createRpcFetcher({ url: "https://rpc.invalid", address: "fixture-address", fetchImpl, limit: 100, catchUp });
      let polls = 0;
      let done!: () => void;
      const finished = new Promise<void>((resolve) => { done = resolve; });
      const scheduler = startScheduler({
        store: new FileEventStore(file), source: "pumpfun", intervalMs: 10, fetchBatch: fetcher.fetchBatch, decode: () => [], logger: { log() {} },
        sleep: () => {
          polls += 1;
          if (polls <= 20) chain.newest += 100;
          if (polls < 24) return Promise.resolve();
          done();
          return new Promise<void>(() => {});
        },
      });
      await finished;
      await scheduler.stop();
      assert.equal(fetcher.status().unresolved, 0);
      assert.equal(name === "no transaction" ? fetcher.status().expired : fetcher.seen(), 2_000, "each was tried to the end");
      const rows = journalOf(file);
      assert.equal(rows.length, 1_000);
      assert.deepEqual(rows.at(-1), { source: "pumpfun", slot: null, reason: "fetch-expired" });
      assert.equal(new Set(rows.map((row) => row.signature)).size, 1_000, "none twice");
      const { unknownExtent, unknownIntervals } = new FileEventStore(file).historyStatus();
      assert.deepEqual([unknownExtent, unknownIntervals], [true, [{ from: 1, to: 999, status: "unknown" }]]);
    });
  }

  test("trades of a slot whose signature list is incomplete are replayed without a claimed position, catchUp " + catchUp, async (t) => {
    const dir = mkdtempSync(join(tmpdir(), "bark-fetch-replay-synthetic-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    for (const [listed, positions] of [
      [["s0", "s2"], [undefined, undefined, undefined]], [["other", "s0", "s1", "s2"], [1, 2, 3]],
    ] as const) {
      const file = join(dir, listed.length + ".jsonl");
      const answers: Record<string, unknown> = {
        getSignaturesForAddress: ["s2", "s1", "s0"].map((signature) => ({ signature, slot: 9, blockTime: 1, err: null })),
        getTransaction: { ...transaction("s9"), meta: { err: null, logMessages: ["log"] } },
        getBlock: { signatures: listed },
      };
      const fetcher = createRpcFetcher({
        url: "https://rpc.invalid", address: "fixture-address", limit: 10, catchUp,
        fetchImpl: async (_url, init) => {
          const { method } = JSON.parse(init.body) as { method: string };
          return { ok: true, status: 200, text: async () => JSON.stringify({ jsonrpc: "2.0", id: 1, result: answers[method] }) };
        },
      });
      runOnce(new FileEventStore(file), await fetcher.fetchBatch(), "pumpfun", () => [{
        mint: "A", price: 1, baseSize: 1n, quoteSize: 1n, trader: "T", side: "buy",
      }]);
      const store = new FileEventStore(file);
      assert.deepEqual(store.all().map((event) => event.signature), ["s0", "s1", "s2"]);
      assert.deepEqual(store.all().map((event) => event.transactionIndex), positions);
      assert.equal(store.historyStatus().orderingUncertain, positions[0] === undefined);
    }
  });

  test("trades of one slot are replayed in chain order or without a claimed position, whatever list was wrong, catchUp " + catchUp, async (t) => {
    const dir = mkdtempSync(join(tmpdir(), "bark-fetch-replay-synthetic-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    // Thirty trades behind the transaction of another program. The first ten are there from the start.
    const own = Array.from({ length: 30 }, (_, at) => "t" + String(at).padStart(2, "0"));
    const record = (signature: string) => ({
      transaction: { signatures: [signature], message: { accountKeys: ["fixture-address"] } }, meta: { err: null, logMessages: ["log"], innerInstructions: [] },
    });
    for (const [name, signatures, explicit, known] of [
      ["a whole list after a block that lacks the stranger", ["other", ...own], false, true],
      ["a list with a duplicate beside explicit positions", ["other", own[0], ...own.slice(2), own[2]], true, false],
    ] as const) {
      const file = join(dir, String(explicit) + ".jsonl");
      let started = false;
      const fetcher = createRpcFetcher({
        url: "https://rpc.invalid", address: "fixture-address", limit: catchUp ? 10 : 30, catchUp,
        fetchImpl: async (_url, init) => {
          const { method, params } = JSON.parse(init.body) as { method: string; params: [string, { limit: number; before?: string; transactionDetails?: string }] };
          let result: unknown;
          if (method === "getSignaturesForAddress") {
            const end = params[1].before === undefined ? own.length : own.indexOf(params[1].before);
            result = !started ? [] : own.slice(Math.max(0, end - params[1].limit), end).reverse().map((signature) => ({ signature, slot: 9, blockTime: 1, err: null }));
          } else if (method === "getTransaction") {
            const at = own.indexOf(params[0]);
            result = { slot: 9, blockTime: 1, ...record(params[0]), ...explicit && at % 9 !== 1 ? { transactionIndex: at + 1 } : {} };
          } else if (params[1].transactionDetails === "full") {
            // The ninth trade is there without its metadata, so it is read alone.
            const transactions = own.map((signature) => signature === "t08" ? { ...record(signature), meta: null } : record(signature));
            const text = JSON.stringify({ jsonrpc: "2.0", id: 1, result: { blockTime: 1, transactions } });
            return { ok: true, status: 200, text: async () => text, body: new Response(text).body };
          } else result = { signatures };
          return { ok: true, status: 200, text: async () => JSON.stringify({ jsonrpc: "2.0", id: 1, result }) };
        },
      });
      const store = new FileEventStore(file);
      const poll = async () => runOnce(store, await fetcher.fetchBatch(), "pumpfun", () => [{ mint: "A", price: 1, baseSize: 1n, quoteSize: 1n, trader: "T", side: "buy" }]);
      await poll();
      started = true;
      await poll();
      const replayed = new FileEventStore(file);
      assert.deepEqual(replayed.all().map((event) => event.signature), own, name);
      assert.deepEqual(replayed.all().map((event) => event.transactionIndex), own.map((_, at) => known ? at + 1 : undefined), name);
      assert.equal(replayed.historyStatus().orderingUncertain, !known, name);
    }
  });

  for (const first of [true, false]) {
    test("a stop that cuts off " + (first ? "the first poll" : "a burst") + " leaves what was listed on record, also after a restart, catchUp " + catchUp, async (t) => {
      const dir = mkdtempSync(join(tmpdir(), "bark-fetch-cut-synthetic-"));
      t.after(() => rmSync(dir, { recursive: true, force: true }));
      const file = join(dir, "events.jsonl");
      const { chain, fetchImpl } = lineChain(transaction);
      let hold = first;
      let held!: () => void;
      const reading = new Promise<void>((resolve) => { held = resolve; });
      const start = (enough: (polls: number) => void) => {
        const fetcher = createRpcFetcher({
          url: "https://rpc.invalid", address: "fixture-address", limit: 10, catchUp, spareAfterMs: 25_000,
          fetchImpl: (url, init) => {
            const { method, params } = JSON.parse(init.body) as { method: string; params: [unknown, { transactionDetails?: string }] };
            if (!hold || !(method === "getTransaction" || params[1].transactionDetails === "full")) return fetchImpl(url, init);
            // The first read of the poll never answers. Like a real one, it ends with its signal.
            held();
            return new Promise((_resolve, reject) => { init.signal!.addEventListener("abort", () => reject(init.signal!.reason), { once: true }); });
          },
        });
        let polls = 0;
        return startScheduler({
          store: new FileEventStore(file), source: "pumpfun", intervalMs: 10, fetchBatch: fetcher.fetchBatch, decode: () => [], logger: { log() {} },
          sleep: () => {
            polls += 1;
            enough(polls);
            return polls === 1 && !first && hold ? Promise.resolve() : new Promise<void>(() => {});
          },
        });
      };
      chain.newest = 30;
      const scheduler = start(() => {
        chain.newest = 60;
        hold = true;
      });
      await reading;
      await scheduler.stop();
      // Off, a burst lists one page and the extra row. What lies between that and row 30 was never listed.
      const expected = first ? [{ from: 21, to: 30, status: "unknown" }]
        : catchUp ? [{ from: 30, to: 60, status: "unknown" }] : [{ from: 30, to: 30, status: "unknown" }, { from: 50, to: 60, status: "unknown" }];
      assert.deepEqual(scheduler.status().history!.unknownIntervals, expected);
      assert.deepEqual(new FileEventStore(file).historyStatus().unknownIntervals, expected);
      assert.equal(new FileEventStore(file).historyStatus().unknownExtent, !first && !catchUp, "a stretch without a listing has no slots to name");
      hold = false;
      let done!: () => void;
      const once = new Promise<void>((resolve) => { done = resolve; });
      const next = start(done);
      await once;
      await next.stop();
      assert.deepEqual(new FileEventStore(file).historyStatus().unknownIntervals, expected, "for good");
    });
  }

  for (const [name, ends] of [["ends between last poll and stop", true], ["is cut off by the stop", false]] as const) {
    test("what a look back leaves is still on record after stop and restart: it " + name + ", catchUp " + catchUp, async (t) => {
      const dir = mkdtempSync(join(tmpdir(), "bark-fetch-stop-synthetic-"));
      t.after(() => rmSync(dir, { recursive: true, force: true }));
      const file = join(dir, "events.jsonl");
      let clock = 0;
      t.mock.method(performance, "now", () => clock);
      t.mock.timers.enable({ apis: ["setTimeout"] });
      const turns = async () => { for (let count = 0; count < 50; count += 1) await new Promise<void>((resolve) => { setImmediate(resolve); }); };
      let stall = false;
      let release: (() => void) | undefined;
      const { chain, fetchImpl } = lineChain(transaction, ({ limit, before }) => {
        // No older pages, so only the long list has the rows between two pages. It is held until the test lets it go.
        if (before !== undefined) return Promise.reject(new Error("synthetic: no older pages"));
        if (limit === 1_000) {
          return new Promise((resolve) => {
            release = () => resolve(Array.from({ length: chain.newest }, (_, at) => ({ signature: "s" + (chain.newest - at), slot: chain.newest - at, blockTime: 1, err: null })));
          });
        }
        if (!stall) return undefined;
        stall = false;
        return new Promise(() => {});
      });
      const start = (enough: () => boolean) => {
        const fetcher = createRpcFetcher({
          url: "https://rpc.invalid", address: "fixture-address", fetchImpl, limit: 10, catchUp, spareAfterMs: 25_000,
        });
        let polls = 0;
        let done!: () => void;
        const finished = new Promise<void>((resolve) => { done = resolve; });
        const scheduler = startScheduler({
          store: new FileEventStore(file), source: "pumpfun", intervalMs: 10, fetchBatch: fetcher.fetchBatch, decode: () => [],
          sleep: () => {
            polls += 1;
            if (polls === 1) {
              chain.newest += 40;
              stall = true;
            } else chain.newest += 4;
            if (!enough()) return Promise.resolve();
            done();
            return new Promise<void>(() => {});
          },
        });
        return { fetcher, scheduler, finished };
      };
      chain.newest = 30;
      const { fetcher, scheduler, finished } = start(() => release !== undefined);
      await turns();
      clock += 25_000;
      t.mock.timers.tick(25_000);
      await finished;
      const nulls = () => journalOf(file).filter((row) => row.slot === null).length;
      assert.equal(nulls(), 1, "the rows between the two pages");
      if (ends) {
        release!();
        await turns();
        assert.ok(fetcher.status().unresolved >= 20);
      }
      const waits = fetcher.status().unresolved;
      await scheduler.stop();
      assert.equal(nulls(), ends ? 1 : 2, "one more only for the look back that did not end");
      const last = chain.newest;
      const unknown = () => new FileEventStore(file).historyStatus().unknownIntervals
        .flatMap(({ from, to }) => Array.from({ length: to - from + 1 }, (_, at) => from + at)).filter((slot) => slot <= last);
      const missed = unknown();
      assert.ok(missed.length >= waits, missed.length + " slots for " + waits + " rows");
      const next = start(() => true);
      await next.finished;
      await next.scheduler.stop();
      assert.deepEqual(unknown(), missed, "for good");
      assert.equal(new FileEventStore(file).historyStatus().unknownExtent, true);
    });
  }

  test("rows that a look back shows too late are all on record after stop and restart, catchUp " + catchUp, async (t) => {
    const dir = mkdtempSync(join(tmpdir(), "bark-fetch-late-synthetic-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const file = join(dir, "events.jsonl");
    let clock = 0;
    t.mock.method(performance, "now", () => clock);
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const turns = async () => { for (let count = 0; count < 50; count += 1) await new Promise<void>((resolve) => { setImmediate(resolve); }); };
    let stall = false;
    let lookedBack = false;
    const { chain, fetchImpl } = lineChain(transaction, ({ limit, before }) => {
      if (limit === 1_000 && before === undefined) {
        lookedBack = true;
        // Four more trades in the slots of the first page, which that page did not show.
        return Promise.resolve(Array.from({ length: chain.newest }, (_, at) => chain.newest - at)
          .flatMap((slot) => (slot >= 26 && slot <= 29 ? ["late" + slot, "s" + slot] : ["s" + slot])
            .map((signature) => ({ signature, slot, blockTime: 1, err: null }))));
      }
      if (!stall) return undefined;
      stall = false;
      return new Promise(() => {});
    });
    const start = (enough: () => boolean) => {
      const fetcher = createRpcFetcher({
        url: "https://rpc.invalid", address: "fixture-address", fetchImpl, limit: 10, catchUp, spareAfterMs: 25_000,
      });
      let polls = 0;
      let done!: () => void;
      const finished = new Promise<void>((resolve) => { done = resolve; });
      const scheduler = startScheduler({
        store: new FileEventStore(file), source: "pumpfun", intervalMs: 10, fetchBatch: fetcher.fetchBatch, decode: () => [], logger: { log() {} },
        sleep: () => {
          polls += 1;
          if (enough()) {
            done();
            return new Promise<void>(() => {});
          }
          chain.newest += 4;
          stall = polls === 1;
          return Promise.resolve();
        },
      });
      return { scheduler, finished };
    };
    chain.newest = 30;
    const { scheduler, finished } = start(() => lookedBack);
    await turns();
    clock += 25_000;
    t.mock.timers.tick(25_000);
    await finished;
    await turns();
    await scheduler.stop();
    const expected = [{ from: 26, to: 29, status: "unknown" }];
    const history = () => new FileEventStore(file).historyStatus();
    assert.deepEqual([history().unknownIntervals, history().unknownExtent], [expected, false]);
    const next = start(() => true);
    await next.finished;
    await next.scheduler.stop();
    assert.deepEqual([history().unknownIntervals, history().unknownExtent], [expected, false], "for good");
    assert.deepEqual(journalOf(file).map((row) => row.slot), [26, 27, 28, 29]);
  });

  test("a trade that only a cancelled poll had listed is in the store or its journal after the next one, catchUp " + catchUp, async (t) => {
    const dir = mkdtempSync(join(tmpdir(), "bark-fetch-cancelled-synthetic-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const file = join(dir, "events.jsonl");
    const { chain, fetchImpl } = lineChain(transaction);
    let hold = false;
    let held!: () => void;
    const reading = new Promise<void>((resolve) => { held = resolve; });
    const fetcher = createRpcFetcher({
      url: "https://rpc.invalid", address: "fixture-address", limit: 10, catchUp,
      fetchImpl: (url, init) => {
        const { method, params } = JSON.parse(init.body) as { method: string; params: [unknown, { transactionDetails?: string }] };
        if (!hold || !(method === "getTransaction" || params[1].transactionDetails === "full")) return fetchImpl(url, init);
        held();
        return new Promise((_resolve, reject) => { init.signal!.addEventListener("abort", () => reject(init.signal!.reason), { once: true }); });
      },
    });
    const poll = async () => {
      const batch = await fetcher.fetchBatch();
      runOnce(new FileEventStore(file), batch, "pumpfun", () => [{ mint: "A", price: 1, baseSize: 1n, quoteSize: 1n, trader: "T", side: "buy" }]);
      return batch;
    };
    chain.newest = 40;
    await poll();
    // From here on the node is behind. It shows slots 19 to 9, first to a poll that is cancelled.
    chain.newest = 19;
    hold = true;
    const caller = new AbortController();
    const cancelled = fetcher.fetchBatch(caller.signal);
    await reading;
    caller.abort();
    await assert.rejects(cancelled);
    hold = false;
    const waits = (await poll()).waitingGaps?.map(({ slot }) => slot) ?? [];
    const store = new FileEventStore(file);
    const stored = store.all().map((event) => event.slot).filter((slot) => slot < 30);
    const lost = store.historyStatus().unknownIntervals.flatMap(({ from, to }) => Array.from({ length: to - from + 1 }, (_, at) => from + at));
    assert.deepEqual([...stored, ...lost, ...waits].sort((a, b) => a - b), Array.from({ length: 11 }, (_, at) => at + 9));
    if (!catchUp) assert.deepEqual(lost, [9]);
  });

  test("trades of one slot that arrive in two polls are replayed in order, or none of them claims a position, catchUp " + catchUp, async (t) => {
    const dir = mkdtempSync(join(tmpdir(), "bark-fetch-two-polls-synthetic-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const own = ["t1", "t2", "t3"];
    const buy = (price: number) => [{ mint: "A", price, baseSize: 1n, quoteSize: 1n, trader: "T", side: "buy" as const }];
    for (const [name, firstList, positions] of [
      ["the first list lacks a trade", ["t1", "t3"], [undefined, undefined, undefined]], ["the first list is whole", ["x", ...own], [1, 2, 3]],
    ] as const) {
      const file = join(dir, firstList.length + ".jsonl");
      let polls = 0;
      const start = (slow: string) => {
        const fetcher = createRpcFetcher({
          url: "https://rpc.invalid", address: "fixture-address", limit: 10, catchUp,
          fetchImpl: async (_url, init) => {
            const { method, params } = JSON.parse(init.body) as { method: string; params: [string] };
            const result = method === "getSignaturesForAddress" ? [...own].reverse().map((signature) => ({ signature, slot: 9, blockTime: 1, err: null }))
              : method === "getBlock" ? { signatures: polls === 0 ? firstList : ["x", ...own] }
                : params[0] === slow && polls === 0 ? null : { ...transaction("s9"), transaction: { signatures: [params[0]], message: { accountKeys: ["A"] } } };
            return { ok: true, status: 200, text: async () => JSON.stringify({ jsonrpc: "2.0", id: 1, result }) };
          },
        });
        return async () => {
          runOnce(new FileEventStore(file), await fetcher.fetchBatch(), "pumpfun", (tx) => buy(Number(tx.signature.slice(1))));
          polls += 1;
        };
      };
      const poll = start("t2");
      await poll();
      assert.deepEqual(new FileEventStore(file).tradesFor("A").map(({ price }) => price), [1, 3], name);
      await poll();
      const reopened = new FileEventStore(file);
      assert.deepEqual(reopened.tradesFor("A").map(({ price }) => price), [1, 2, 3], name);
      const bySignature = (store: FileEventStore) => store.all().sort((a, b) => a.signature < b.signature ? -1 : 1);
      assert.deepEqual(bySignature(reopened).map((event) => event.transactionIndex), positions, name);
      assert.equal(reopened.orderingUncertainFor("A"), positions[0] === undefined, name);
      // The next process reads all three again, with one whole list, and the store takes the positions from that.
      await start("")();
      const enriched = new FileEventStore(file);
      assert.deepEqual(enriched.tradesFor("A").map(({ price }) => price), [1, 2, 3], name);
      assert.deepEqual(bySignature(enriched).map((event) => [event.signature, event.transactionIndex]), [["t1", 1], ["t2", 2], ["t3", 3]], name);
    }
  });
}

const buyOf = (tx: { signature: string }) => [{ mint: "A", price: Number(tx.signature.replace(/\D/g, "")), baseSize: 1n, quoteSize: 1n, trader: "T", side: "buy" as const }];
const quiet = { logger: { log() {} } };
const listedRow = (signature: string, slot: number, err: unknown = null) => ({ signature, slot, blockTime: 1, err });

/** A fetcher over a listing and the signature list of each slot, which both may change between two polls. With `hold`, no read ends but by a stop. */
function slotFetcher(world: { rows: Array<ReturnType<typeof listedRow>>; lists: Record<number, readonly string[] | null>; states?: Record<string, number>; hold?: () => void }, catchUp: boolean, limit = 10) {
  return createRpcFetcher({
    url: "https://rpc.invalid", address: "fixture-address", limit, catchUp,
    fetchImpl: async (_url, init) => {
      const { method, params } = JSON.parse(init.body) as { method: string; params: [string, { limit: number; before?: string; transactionDetails?: string }] };
      if (params[1].transactionDetails === "full" || params[1].before !== undefined) return { ok: false, status: 400, text: async () => "synthetic: none" };
      if (method === "getTransaction" && world.hold !== undefined) {
        world.hold();
        return new Promise((_resolve, reject) => { init.signal!.addEventListener("abort", () => reject(init.signal!.reason), { once: true }); });
      }
      const at = world.states?.[params[0]];
      const result = method === "getSignaturesForAddress" ? world.rows.slice(0, params[1].limit)
        : method === "getBlock" ? { signatures: world.lists[Number(params[0])] ?? null }
          : { ...transaction("s" + world.rows.find((row) => row.signature === params[0])!.slot),
            transaction: { signatures: [params[0]], message: { accountKeys: ["fixture-address"] } }, ...at === undefined ? {} : { transactionIndex: at } };
      return { ok: true, status: 200, text: async () => JSON.stringify({ jsonrpc: "2.0", id: 1, result }) };
    },
  });
}

test("trades that a whole block brings later keep their positions, because it counts the stored ones the same way", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "bark-fetch-block-synthetic-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const own = Array.from({ length: 30 }, (_, at) => "t" + String(at).padStart(2, "0"));
  const record = (signature: string) => ({
    transaction: { signatures: [signature], message: { accountKeys: ["fixture-address"] } }, meta: { err: null, logMessages: ["log"], innerInstructions: [] },
  });
  for (const [name, stranger, known] of [["the same", ["other"], true], ["one more", ["other", "another"], false]] as const) {
    const file = join(dir, name + ".jsonl");
    let shown = 10;
    let blocks = 0;
    const fetcher = createRpcFetcher({
      url: "https://rpc.invalid", address: "fixture-address", limit: 10, catchUp: true,
      fetchImpl: async (_url, init) => {
        const { method, params } = JSON.parse(init.body) as { method: string; params: [string, { limit: number; before?: string; transactionDetails?: string }] };
        const end = params[1].before === undefined ? shown : own.indexOf(params[1].before);
        const result = method === "getSignaturesForAddress" ? own.slice(Math.max(0, end - params[1].limit), end).reverse().map((signature) => listedRow(signature, 9))
          : method === "getTransaction" ? { slot: 9, blockTime: 1, ...record(params[0]) }
            : params[1].transactionDetails !== "full" ? { signatures: ["other", ...own] }
              : { blockTime: 1, transactions: [...stranger, ...own].map((signature) => own.includes(signature) ? record(signature)
                : { transaction: { signatures: [signature], message: { accountKeys: ["V"] } }, meta: null }) };
        if (params[1].transactionDetails === "full") blocks += 1;
        const text = JSON.stringify({ jsonrpc: "2.0", id: 1, result });
        return { ok: true, status: 200, text: async () => text, body: new Response(text).body };
      },
    });
    const poll = async () => runOnce(new FileEventStore(file), await fetcher.fetchBatch(), "pumpfun", buyOf, quiet);
    assert.equal((await poll()).stats.stored, 10);
    shown = 30;
    assert.equal((await poll()).stats.stored, 20, "the ten are not read again");
    const store = new FileEventStore(file);
    assert.equal(blocks, 1, name);
    assert.deepEqual(store.tradesFor("A").map(({ price }) => price), own.map((_, at) => at), name);
    const positions = new Map(store.all().map((event) => [event.signature, event.transactionIndex]));
    assert.deepEqual(own.map((signature) => positions.get(signature)), own.map((_, at) => known || at < 10 ? at + 1 : undefined), name);
    assert.equal(store.orderingUncertainFor("A"), !known, name);
  }
});

for (const [name, target, shownBefore] of [["in the same poll", "t25", false], ["in an earlier poll", "t05", true]] as const) {
  test("a trade that a listing called reverted " + name + " is stored if its whole block shows a success, and a real revert is not", async (t) => {
    const dir = mkdtempSync(join(tmpdir(), "bark-fetch-block-evidence-synthetic-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const own = Array.from({ length: 40 }, (_, at) => "t" + String(at).padStart(2, "0"));
    for (const truth of [null, "AccountInUse"]) {
      const file = join(dir, String(truth) + ".jsonl");
      const record = (signature: string) => ({
        transaction: { signatures: [signature], message: { accountKeys: ["fixture-address"] } },
        meta: { err: signature === target ? truth : null, logMessages: ["log"], innerInstructions: [] },
      });
      let shown = 10;
      let blocks = 0;
      const reads: string[] = [];
      const fetcher = createRpcFetcher({
        url: "https://rpc.invalid", address: "fixture-address", limit: 10, catchUp: true,
        fetchImpl: async (_url, init) => {
          const { method, params } = JSON.parse(init.body) as { method: string; params: [string, { limit: number; before?: string; transactionDetails?: string }] };
          const full = params[1].transactionDetails === "full";
          blocks += Number(full);
          if (method === "getTransaction") reads.push(params[0]);
          const end = params[1].before === undefined ? shown : own.indexOf(params[1].before);
          const result = method === "getSignaturesForAddress"
            ? own.slice(Math.max(0, end - params[1].limit), end).reverse().map((signature) => listedRow(signature, 9, signature === target ? "AccountInUse" : null))
            : method === "getTransaction" ? { slot: 9, blockTime: 1, ...record(params[0]) }
              : full ? { blockTime: 1, transactions: own.map(record) } : { signatures: own };
          const text = JSON.stringify({ jsonrpc: "2.0", id: 1, result });
          return { ok: true, status: 200, text: async () => text, body: new Response(text).body };
        },
      });
      const poll = async () => runOnce(new FileEventStore(file), await fetcher.fetchBatch(), "pumpfun", buyOf, quiet);
      assert.equal((await poll()).stats.stored, shownBefore ? 9 : 10);
      assert.equal(blocks, 0);
      shown = 40;
      await poll();
      assert.equal(blocks, 1);
      const expected = own.filter((signature) => truth === null || signature !== target);
      const store = new FileEventStore(file);
      assert.deepEqual(store.tradesFor("A").map(({ price }) => price), expected.map((signature) => own.indexOf(signature)), String(truth));
      assert.deepEqual(store.all().map((event) => event.transactionIndex).sort((a, b) => a! - b!), expected.map((signature) => own.indexOf(signature)));
      const { unknownIntervals, unknownExtent, conflicts, orderingUncertain } = store.historyStatus();
      assert.deepEqual([unknownIntervals, unknownExtent, conflicts, orderingUncertain], [[], false, 0, false]);
      assert.equal(fetcher.status().unresolved, 0);
      assert.equal(reads.includes(target), false, "the block has it all");
      const events = store.size();
      await poll();
      assert.equal(new FileEventStore(file).size(), events, "and nothing comes twice");
    }
  });
}

/** Answers that the test gives itself, over a stream as `fetch` has it. */
const streamedReply = (result: unknown, change: (text: string) => string = (text) => text) => {
  const text = change(JSON.stringify({ jsonrpc: "2.0", id: 1, result }));
  return { ok: true, status: 200, text: async () => text, body: new Response(text).body };
};
const refusal = { ok: false, status: 503, text: async () => "synthetic: refused" };
type RpcCall = { method: string; params: [string | number, { limit: number; before?: string; until?: string; transactionDetails?: string }] };
/** Everything that the fetcher did so far has had its effect. */
const settle = async () => { for (let count = 0; count < 20; count += 1) await new Promise<void>((resolve) => { setImmediate(resolve); }); };

for (const catchUp of [false, true]) {
  // Three trades are read one by one. Thirty are read as a whole block, if that is allowed.
  for (const count of catchUp ? [3, 30] : [3]) {
    test("a trade that only a cancelled poll had listed keeps the others of its slot from claiming any, across restarts of the store, " + count + " trades, catchUp " + catchUp, async (t) => {
      const dir = mkdtempSync(join(tmpdir(), "bark-fetch-cancelled-order-synthetic-"));
      t.after(() => rmSync(dir, { recursive: true, force: true }));
      const file = join(dir, "events.jsonl");
      const own = Array.from({ length: count }, (_, at) => "t" + String(at + 1).padStart(2, "0"));
      const missing = own.at(-2)!;
      let listed: readonly string[] = [];
      let block: readonly string[] = ["x", ...own];
      let blocks = 0;
      let hold: (() => void) | undefined;
      const record = (signature: string) => ({
        transaction: { signatures: [signature], message: { accountKeys: [signature === "x" ? "V" : "fixture-address"] } }, meta: { err: null, logMessages: ["log"], innerInstructions: [] },
      });
      const fetchImpl: FetchLike = async (_url, init) => {
        const { method, params: [target, options] } = JSON.parse(init.body) as RpcCall;
        if (method === "getSignaturesForAddress") {
          const end = options.before === undefined ? listed.length : listed.indexOf(options.before);
          return streamedReply(listed.slice(Math.max(0, end - options.limit), end).reverse().map((signature) => listedRow(signature, 9)));
        }
        const full = options.transactionDetails === "full";
        if (hold !== undefined && (full || method === "getTransaction")) {
          hold();
          return new Promise((_resolve, reject) => { init.signal!.addEventListener("abort", () => reject(init.signal!.reason), { once: true }); });
        }
        if (method === "getTransaction") return streamedReply({ slot: 9, blockTime: 1, ...record(String(target)) });
        blocks += Number(full);
        return streamedReply(full ? { blockTime: 1, transactions: block.map(record) } : { signatures: block });
      };
      const start = (limit: number) => {
        const fetcher = createRpcFetcher({ url: "https://rpc.invalid", address: "fixture-address", limit, catchUp, fetchImpl });
        return { fetcher, poll: async () => runOnce(new FileEventStore(file), await fetcher.fetchBatch(), "pumpfun", buyOf, quiet) };
      };
      const stored = () => {
        const store = new FileEventStore(file);
        const positions = new Map(store.all().map((event) => [event.signature, event.transactionIndex]));
        return {
          prices: store.tradesFor("A").map(({ price }) => price), positions: [...positions].sort().map(([, position]) => position),
          uncertain: store.orderingUncertainFor("A"), unknown: store.historyStatus().unknownIntervals, conflicts: store.historyStatus().conflicts,
        };
      };
      const { fetcher, poll } = start(10);
      await poll();
      listed = own;
      const caller = new AbortController();
      const reading = new Promise<void>((resolve) => { hold = resolve; });
      const cancelled = fetcher.fetchBatch(caller.signal);
      await reading;
      caller.abort();
      await assert.rejects(cancelled);
      hold = undefined;
      assert.equal(existsSync(file), false, "a cancelled poll stores nothing");

      // The next answers all lack one trade that the cancelled poll was shown, so they count the later ones wrong.
      const others = own.filter((signature) => signature !== missing);
      listed = others;
      block = ["x", ...others];
      await poll();
      const gap = [{ from: 9, to: 9, status: "unknown" }];
      const priced = (signatures: readonly string[]) => signatures.map((signature) => Number(signature.slice(1)));
      assert.deepEqual(stored(), { prices: priced(others), positions: others.map(() => undefined), uncertain: true, unknown: gap, conflicts: 0 });
      assert.equal(blocks, count > 3 ? 1 : 0, "the block was compared");

      // The trade is listed again, and the whole block with it. What is stored has no position, so it gets none either.
      // The replay then goes by signature, and says that this order is uncertain.
      listed = own;
      block = ["x", ...own];
      await poll();
      assert.deepEqual(stored(), { prices: priced(own), positions: own.map(() => undefined), uncertain: true, unknown: gap, conflicts: 0 });

      // Only a process that reads the whole slot once more can order it.
      await start(30).poll();
      assert.deepEqual(stored(), { prices: priced(own), positions: own.map((_, at) => at + 1), uncertain: false, unknown: gap, conflicts: 0 });
    });
  }
}

// What scripts/fetcher-rpc.mjs makes of the setting, here with caches so small that they forget.
for (const setting of ["0", "1"]) {
  test("BARK_RPC_CATCH_UP=" + setting + ": blocks out of order, a refused one, forgotten rows and a stop hide no trade and give no false position to any", async (t) => {
    const catchUp = setting === "1";
    const dir = mkdtempSync(join(tmpdir(), "bark-fetch-combined-synthetic-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const file = join(dir, "events.jsonl");
    /** The trades of each slot in chain order, always behind a stranger's transaction. */
    const chain: Array<{ signature: string; slot: number; position: number }> = [];
    const grow = (slots: number, perSlot: number) => {
      const from = (chain.at(-1)?.slot ?? 0) + 1;
      for (let slot = from; slot < from + slots; slot += 1) {
        for (let position = 1; position <= perSlot; position += 1) chain.push({ signature: "t" + chain.length, slot, position });
      }
    };
    const own = (slot: number) => chain.filter((trade) => trade.slot === slot).map(({ signature }) => signature);
    const record = (signature: string) => ({
      transaction: { signatures: [signature], message: { accountKeys: [signature.startsWith("x") ? "V" : "fixture-address", "K" + signature] } },
      meta: { err: null, logMessages: ["log"], innerInstructions: [] },
    });
    /** Every trade is a success. These are listed as reverted. */
    const libelled = new Set<string>();
    const hidden = new Set<string>();
    /** What the lists said of a trade so far. One success is enough. */
    const said = new Map<string, "success" | "reverted">();
    let top = Infinity;
    let requests = 0;
    let hold: (() => void) | undefined;
    let onBlock: ((slot: number) => Promise<"refused" | "escaped" | "plain">) | undefined;
    const fetchImpl: FetchLike = async (_url, init) => {
      requests += 1;
      const { method, params: [target, options] } = JSON.parse(init.body) as RpcCall;
      if (method === "getSignaturesForAddress") {
        const rows = chain.filter(({ signature, slot }) => slot <= top && !hidden.has(signature));
        const find = (signature: string) => rows.findIndex((row) => row.signature === signature);
        const end = options.before === undefined ? rows.length : find(options.before);
        const from = options.until === undefined ? 0 : find(options.until) + 1;
        const answer = rows.slice(Math.max(from, end - options.limit), end).reverse();
        for (const { signature } of answer) if (said.get(signature) !== "success") said.set(signature, libelled.has(signature) ? "reverted" : "success");
        return streamedReply(answer.map(({ signature, slot }) => listedRow(signature, slot, libelled.has(signature) ? "AccountInUse" : null)));
      }
      if (method === "getTransaction") {
        if (hold !== undefined) {
          hold();
          return new Promise((_resolve, reject) => { init.signal!.addEventListener("abort", () => reject(init.signal!.reason), { once: true }); });
        }
        return streamedReply({ slot: chain.find(({ signature }) => signature === target)!.slot, blockTime: 1, ...record(String(target)) });
      }
      const signatures = ["x" + target, ...own(Number(target)).filter((signature) => !hidden.has(signature))];
      if (options.transactionDetails !== "full") return streamedReply({ signatures });
      const how = await onBlock?.(Number(target)) ?? "plain";
      if (how === "refused") return refusal;
      return streamedReply({ blockTime: 1, transactions: signatures.map(record) }, (text) => how === "plain" ? text : text.replaceAll("fixture-address", "fixture\\u002daddress"));
    };
    const fetcher = createRpcFetcher({ url: "https://rpc.invalid", address: "fixture-address", limit: 10, remember: 4, maxUnresolved: 4, catchUp, fetchImpl });
    const check = () => {
      const store = new FileEventStore(file);
      const { unknownIntervals, unknownExtent } = store.historyStatus();
      const stored = new Map(store.all().map((event) => [event.signature, event.transactionIndex]));
      const waits = new Set(waiting);
      for (const { signature, slot, position } of chain) {
        if (stored.has(signature)) {
          const claimed = stored.get(signature);
          assert.ok(claimed === undefined || claimed === position, signature + " stands at " + position + ", not at " + claimed);
        } else if (said.get(signature) === "success") {
          assert.ok(waits.has(slot) || unknownIntervals.some(({ from, to }) => slot >= from && slot <= to), signature + " of slot " + slot + " is on no record");
        } else assert.ok(said.has(signature) || hidden.has(signature) || unknownExtent, signature + " was never listed, and nothing says so");
      }
      // A replay keeps the order of the chain wherever it claims to know it.
      const placed = store.tradesFor("A").map(({ price }) => "t" + price).filter((signature) => stored.get(signature) !== undefined);
      assert.deepEqual(placed, chain.map(({ signature }) => signature).filter((signature) => stored.get(signature) !== undefined));
      return { stored, unknownIntervals, uncertain: store.orderingUncertainFor("A") };
    };
    let waiting: number[] = [];
    const poll = async () => {
      const ceiling = 21 + 2 * fetcher.status().unresolved;
      requests = 0;
      const batch = await fetcher.fetchBatch();
      assert.ok(requests <= ceiling, requests + " requests");
      waiting = (batch.waitingGaps ?? []).map(({ slot }) => slot);
      runOnce(new FileEventStore(file), batch, "pumpfun", buyOf, quiet);
      return check();
    };

    // A first page. One of its trades is listed as reverted, and the caches soon forget that it ever came.
    grow(10, 1);
    libelled.add("t5");
    assert.equal((await poll()).stored.has("t5"), false);
    libelled.delete("t5");
    grow(11, 1);
    // Later lists call it a success: the second one of this poll, or the page of a lagging node.
    await poll();
    top = 10;
    await poll();
    top = Infinity;
    assert.equal((await poll()).stored.has("t5"), true);

    // Three trades in one slot. A stop cuts off the poll that lists them, and then the second one is nowhere to be seen.
    grow(1, 3);
    const slot = chain.at(-1)!.slot;
    const caller = new AbortController();
    const reading = new Promise<void>((resolve) => { hold = resolve; });
    const cancelled = fetcher.fetchBatch(caller.signal);
    await reading;
    caller.abort();
    await assert.rejects(cancelled);
    hold = undefined;
    hidden.add(own(slot)[1]!);
    const partial = await poll();
    assert.deepEqual(own(slot).map((signature) => partial.stored.has(signature)), [true, false, true]);
    assert.ok(partial.uncertain);
    assert.ok(partial.unknownIntervals.some(({ from, to }) => from <= slot && to >= slot));
    hidden.clear();
    const whole = await poll();
    assert.deepEqual(own(slot).map((signature) => [whole.stored.has(signature), whole.stored.get(signature)]), own(slot).map(() => [true, undefined]));

    // Five full slots. The newest block shows that there are blocks. Of the next three the newest is refused after the others have arrived.
    grow(5, 29);
    const [e, d, c, b, a] = Array.from({ length: 5 }, (_, at) => chain.at(-1)!.slot - at) as [number, number, number, number, number];
    const target = own(b)[14]!;
    libelled.add(target);
    const asked: number[] = [];
    onBlock = async (at) => {
      asked.push(at);
      if (at !== d) return at === b ? "escaped" : "plain";
      await settle();
      return asked.length === 4 ? "refused" : "plain";
    };
    const burst = await poll();
    assert.deepEqual(asked, catchUp ? [e, d, c, b] : [], "nothing is asked for after the refusal");
    const complete = (at: number) => own(at).every((signature) => burst.stored.get(signature) === chain.find((trade) => trade.signature === signature)!.position);
    assert.deepEqual([e, d, c, b, a].map(complete), catchUp ? [true, false, true, true, false] : [false, false, false, false, false]);
    assert.equal(burst.stored.has(target), catchUp, "its block has the trade, whatever the listing says");
    for (let round = 0; round === 0 || fetcher.status().unresolved > 0; round += 1) {
      assert.ok(round < 10, "it settles");
      await poll();
    }
    const last = check();
    assert.equal(waiting.length, 0);
    assert.equal(new FileEventStore(file).historyStatus().conflicts, 0);
    assert.ok(catchUp ? last.unknownIntervals.some(({ from, to }) => from <= a && to >= a) : new FileEventStore(file).historyStatus().unknownExtent);
  });
}

for (const order of [[null, "AccountInUse"], ["AccountInUse", null]] as const) {
  test("a trade that was first listed as reverted is stored once a second listing says both, " + order.map(String).join(" then "), async (t) => {
    const dir = mkdtempSync(join(tmpdir(), "bark-fetch-contradicted-synthetic-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const file = join(dir, "events.jsonl");
    let first = true;
    let reads = 0;
    const { chain, fetchImpl } = lineChain((signature) => {
      reads += Number(signature === "s11");
      return transaction(signature);
    }, ({ limit, before }) => {
      const top = before === undefined ? chain.newest : Number(before.slice(1)) - 1;
      const rows = Array.from({ length: top }, (_, at) => top - at)
        .flatMap((slot) => slot === 11 ? (first ? ["AccountInUse"] : order).map((err) => listedRow("s11", 11, err)) : [listedRow("s" + slot, slot)]);
      return Promise.resolve(rows.slice(0, limit));
    });
    const fetcher = createRpcFetcher({ url: "https://rpc.invalid", address: "fixture-address", fetchImpl, limit: 10, catchUp: true });
    const poll = async () => runOnce(new FileEventStore(file), await fetcher.fetchBatch(), "pumpfun", buyOf, quiet);
    chain.newest = 12;
    await poll();
    first = false;
    // All fourteen new trades are above the page of ten. So the second listing shows slot 11 again.
    chain.newest = 26;
    for (let polls = 0; polls === 0 || fetcher.status().unresolved > 0; polls += 1) {
      assert.ok(polls < 8, "it settles");
      await poll();
    }
    await poll();
    const store = new FileEventStore(file);
    assert.equal(reads, 1);
    assert.deepEqual(store.tradesFor("A").map(({ price }) => price), Array.from({ length: 24 }, (_, at) => at + 3), "slots 3 to 26");
    assert.deepEqual([store.historyStatus().unknownIntervals, store.historyStatus().unknownExtent], [[], false]);
  });
}

for (const catchUp of [false, true]) {
  test("after a restart, trades of a stored slot take positions only if they all can, catchUp " + catchUp, async (t) => {
    const dir = mkdtempSync(join(tmpdir(), "bark-fetch-restart-synthetic-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const own = ["t1", "t2", "t3"];
    const whole = ["x", ...own];
    for (const { name, listed = own, firstList, page, list = whole, states, prices, positions } of [
      { name: "the page lacks a trade that has none", firstList: ["t1", "t3"], page: ["t3", "t2"], prices: [1, 2, 3, 4], positions: [undefined, undefined, undefined] },
      { name: "only the last trade is listed again", firstList: null, page: ["t3"], prices: [1, 2, 3, 4], positions: [undefined, undefined, undefined] },
      { name: "the page has all of them", firstList: ["t1", "t3"], page: ["t3", "t2", "t1"], prices: [1, 2, 3, 4], positions: [1, 2, 3] },
      // A late one. The first list counted the other two without the strangers.
      { name: "a late trade beside positions of a shorter list", listed: ["t1", "t3"], firstList: ["t1", "t3"], page: ["t2"], list: ["x", "t1", "y", "t2", "t3"],
        prices: [1, 3, 2, 4], positions: [0, undefined, 1] },
      { name: "a late trade that says its position itself, without any list", listed: ["t1", "t3"], firstList: ["t1", "t3"], page: ["t2"], list: null, states: { t2: 3 },
        prices: [1, 3, 2, 4], positions: [0, undefined, 1] },
      { name: "a late trade beside positions that its list confirms", listed: ["t1", "t3"], firstList: whole, page: ["t2"], prices: [1, 2, 3, 4], positions: [1, 2, 3] },
    ] as Array<{ name: string; listed?: string[]; firstList: string[] | null; page: string[]; list?: string[] | null; states?: Record<string, number>; prices: number[]; positions: Array<number | undefined> }>) {
      const file = join(dir, name + ".jsonl");
      const run = async (...world: Parameters<typeof slotFetcher>) => runOnce(new FileEventStore(file), await slotFetcher(...world).fetchBatch(), "pumpfun", buyOf, quiet);
      await run({ rows: [...listed].reverse().map((signature) => listedRow(signature, 9)), lists: { 9: firstList } }, catchUp);
      // A new process sees the end of that slot and one newer trade.
      await run({ rows: [listedRow("t4", 10), ...page.map((signature) => listedRow(signature, 9))], lists: { 9: list, 10: ["t4"] }, states }, catchUp);
      const store = new FileEventStore(file);
      assert.deepEqual(store.tradesFor("A").map(({ price }) => price), prices, name);
      const stored = new Map(store.all().map((event) => [event.signature, event.transactionIndex]));
      assert.deepEqual([...own.map((signature) => stored.get(signature)), stored.get("t4")], [...positions, 0], name);
      assert.equal(store.orderingUncertainFor("A"), positions.includes(undefined), name);
      assert.equal(store.historyStatus().conflicts, 0, name);
    }
  });

  test("after a stop and a restart, a slot with rows that the stop left behind takes positions only from a list that has them, catchUp " + catchUp, async (t) => {
    const dir = mkdtempSync(join(tmpdir(), "bark-fetch-stopped-synthetic-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const file = join(dir, "events.jsonl");
    const logged: unknown[] = [];
    /** A new store, fetcher and scheduler for one poll. It ends by itself, or only by the stop. */
    const serve = async (rows: readonly string[], list: readonly string[], stopped = false) => {
      let ready!: () => void;
      const once = new Promise<void>((resolve) => { ready = resolve; });
      const world = { rows: rows.map((signature) => listedRow(signature, 9)).reverse(), lists: { 9: list }, ...stopped ? { hold: ready } : {} };
      const scheduler = startScheduler({
        store: new FileEventStore(file), source: "pumpfun", intervalMs: 10, decode: buyOf, logger: { log: (...line: unknown[]) => { logged.push(line); } },
        fetchBatch: slotFetcher(world, catchUp).fetchBatch, sleep: () => { ready(); return new Promise<void>(() => {}); },
      });
      await once;
      await scheduler.stop();
      logged.push(scheduler.status());
      const store = new FileEventStore(file);
      logged.push(store.historyStatus());
      const stored = new Map(store.all().map((event) => [event.signature, event.transactionIndex]));
      return {
        prices: store.tradesFor("A").map(({ price }) => price), positions: ["t1", "t2", "t3"].map((signature) => stored.get(signature)),
        uncertain: store.orderingUncertainFor("A"),
      };
    };
    const unknown = [undefined, undefined, undefined];
    assert.deepEqual(await serve(["t1", "t2", "t3"], [], true), { prices: [], positions: unknown, uncertain: false });
    assert.deepEqual(new FileEventStore(file).historyStatus().unknownIntervals, [{ from: 9, to: 9, status: "unknown" }]);
    // The next nodes do not know the second one yet. First the marker of the stopped process says so, and after that the journal.
    for (let count = 0; count < 2; count += 1) {
      assert.deepEqual(await serve(["t1", "t3"], ["t1", "t3"]), { prices: [1, 3], positions: unknown, uncertain: true });
    }
    // It comes alone. Its list is whole, but the other two have no position beside it. So nothing claims that it is the last one.
    assert.deepEqual(await serve(["t2"], ["t1", "t2", "t3"]), { prices: [1, 2, 3], positions: unknown, uncertain: true });
    assert.deepEqual(await serve(["t1", "t2", "t3"], ["t1", "t2", "t3"]), { prices: [1, 2, 3], positions: [0, 1, 2], uncertain: false });
    assert.doesNotMatch(JSON.stringify(logged), /"t[123]"|fixture-address/, "neither a status nor a log line names a transaction");
  });

  // Only catch-up lets rows wait, and gives them up together.
  if (catchUp) test("slots inside a stretch that was given up get no false order from a later process", async (t) => {
    const dir = mkdtempSync(join(tmpdir(), "bark-fetch-interior-synthetic-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const file = join(dir, "events.jsonl");
    // Ten slots of three trades wait behind newer ones, until the chain is more than 750 slots ahead of them.
    const chain = Array.from({ length: 10 }, (_, at) => listedRow("h" + at, 1 + at));
    const fetchImpl: FetchLike = async (_url, init) => {
      const { method, params: [target, options] } = JSON.parse(init.body) as RpcCall;
      if (method === "getSignaturesForAddress") {
        const find = (signature: string) => chain.findIndex((row) => row.signature === signature);
        const end = options.before === undefined ? chain.length : find(options.before);
        return streamedReply(chain.slice(Math.max(options.until === undefined ? 0 : find(options.until) + 1, end - options.limit), end).reverse());
      }
      if (options.transactionDetails === "full") return refusal;
      if (method === "getBlock") return streamedReply({ signatures: chain.filter(({ slot }) => slot === Number(target)).map(({ signature }) => signature) });
      return streamedReply({ ...transaction("s" + chain.find(({ signature }) => signature === target)!.slot), transaction: { message: { accountKeys: ["fixture-address"] } } });
    };
    /** One scheduler with a store of its own, for as many polls as there are steps. */
    const serve = async (fetchBatch: () => ReturnType<ReturnType<typeof createRpcFetcher>["fetchBatch"]>, steps: Array<() => void> = []) => {
      let ready!: () => void;
      const once = new Promise<void>((resolve) => { ready = resolve; });
      const scheduler = startScheduler({
        store: new FileEventStore(file), source: "pumpfun", intervalMs: 10, decode: buyOf, logger: { log() {} }, fetchBatch,
        sleep: () => {
          const step = steps.shift();
          if (step !== undefined) return Promise.resolve(step());
          ready();
          return new Promise<void>(() => {});
        },
      });
      await once;
      await scheduler.stop();
      assert.equal(scheduler.status().failures, 0);
    };
    await serve(createRpcFetcher({ url: "https://rpc.invalid", address: "fixture-address", limit: 10, catchUp, fetchImpl }).fetchBatch, [
      () => {
        for (let slot = 101; slot <= 110; slot += 1) for (const trade of [1, 2, 3]) chain.push(listedRow("t" + (10 * slot + trade), slot));
        for (let slot = 201; slot <= 210; slot += 1) chain.push(listedRow("h" + slot, slot));
      },
      () => { for (let slot = 2_001; slot <= 2_010; slot += 1) chain.push(listedRow("h" + slot, slot)); },
    ]);
    const before = new FileEventStore(file);
    assert.deepEqual(journalOf(file).map(({ slot }) => slot), [null, 101, 201], "the journal names both ends");
    for (let slot = 101; slot <= 110; slot += 1) {
      const own = [1, 2, 3].map((trade) => "t" + (10 * slot + trade));
      assert.equal(before.all().some((event) => event.slot === slot), false, "none of them was read");
      for (const list of [[own[0]!, own[2]!], own]) {
        await serve(slotFetcher({ rows: list.map((signature) => listedRow(signature, slot)).reverse(), lists: { [slot]: list } }, catchUp).fetchBatch);
        const store = new FileEventStore(file);
        const stored = new Map(store.all().map((event) => [event.signature, event.transactionIndex]));
        // The first slot has names, so a whole list can still order it. Inside, nobody knows which ones a list has to have.
        const known = list === own && slot === 101;
        assert.deepEqual(list.map((signature) => stored.get(signature)), list.map((_, at) => known ? at : undefined), "slot " + slot);
        const claimed = store.tradesFor("A").filter(({ price }) => stored.get("t" + price) !== undefined && Math.floor(price / 10) === slot);
        assert.deepEqual(claimed.map(({ price }) => "t" + price), known ? own : []);
      }
    }
    assert.ok(new FileEventStore(file).orderingUncertainFor("A"));
  });

  test("after a restart, a transaction with several trades gives a position to all of them or to none in its slot, catchUp " + catchUp, async (t) => {
    const dir = mkdtempSync(join(tmpdir(), "bark-fetch-siblings-synthetic-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const world = (list: readonly string[] | null) => ({ rows: [listedRow("t4", 10), listedRow("t3", 9), listedRow("t1", 9)], lists: { 9: list, 10: ["t4"] } });
    const buy = (price: number, baseSize = 1n) => ({ mint: "A", price, baseSize, quoteSize: 1n, trader: "T", side: "buy" as const });
    // The first transaction makes the trades 1 and 2, the other ones one trade each.
    for (const { name, first, again, positions, conflicts } of [
      { name: "all are there again", first: [buy(1), buy(2)], again: [buy(1), buy(2)], positions: [0, 0, 1], conflicts: 0 },
      { name: "the second one is missing", first: [buy(1), buy(2)], again: [buy(1)], positions: [undefined, undefined, undefined], conflicts: 0 },
      { name: "the second one is contradicted", first: [buy(1), buy(2)], again: [buy(1), buy(2, 7n)], positions: [undefined, undefined, undefined], conflicts: 1 },
      { name: "the first one is contradicted", first: [buy(1), buy(2)], again: [buy(1, 7n), buy(2)], positions: [undefined, undefined, undefined], conflicts: 1 },
      { name: "the second one is new", first: [buy(1)], again: [buy(1), buy(2)], positions: [0, 0, 1], conflicts: 0 },
    ] as Array<{ name: string; first: Array<ReturnType<typeof buy>>; again: Array<ReturnType<typeof buy>>; positions: Array<number | undefined>; conflicts: number }>) {
      const file = join(dir, name + ".jsonl");
      const run = async (list: readonly string[] | null, trades: Array<ReturnType<typeof buy>>) =>
        runOnce(new FileEventStore(file), await slotFetcher(world(list), catchUp).fetchBatch(), "pumpfun", (tx) => tx.signature === "t1" ? trades : buyOf(tx), quiet);
      await run(null, first);
      assert.equal(new FileEventStore(file).orderingUncertainFor("A"), true);
      await run(["t1", "t3"], again);
      const store = new FileEventStore(file);
      assert.deepEqual(store.tradesFor("A").map(({ price }) => price), [1, 2, 3, 4], name);
      const stored = new Map(store.all().map((event) => [event.signature + ":" + event.index, event.transactionIndex]));
      assert.deepEqual(["t1:0", "t1:1", "t3:0", "t4:0"].map((id) => stored.get(id)), [...positions, 0], name);
      assert.equal(store.orderingUncertainFor("A"), positions.includes(undefined), name);
      assert.equal(store.historyStatus().conflicts, conflicts, name);
      if (conflicts > 0) {
        const [row] = journalOf(file) as Array<{ signature?: string; slot: number | null; reason?: string; conflictFields?: string[] }>;
        assert.deepEqual([row!.signature, row!.slot, row!.reason, row!.conflictFields], ["t1", 9, "conflicting-occurrence", ["/payload/baseSize"]], name);
      }
    }
  });

  if (!catchUp) test("a batch from elsewhere that knows only some positions of a stored slot adds none", (t) => {
    const dir = mkdtempSync(join(tmpdir(), "bark-fetch-partial-positions-synthetic-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const file = join(dir, "events.jsonl");
    const row = (signature: string, transactionIndex?: number) => ({ ...transaction("s9"), signature, ...transactionIndex === undefined ? {} : { transactionIndex } });
    runOnce(new FileEventStore(file), [row("t1")], "pumpfun", buyOf, quiet);
    runOnce(new FileEventStore(file), [row("t1", 1), row("t2"), row("t3", 3)], "pumpfun", buyOf, quiet);
    const store = new FileEventStore(file);
    assert.deepEqual(store.tradesFor("A").map(({ price }) => price), [1, 2, 3]);
    assert.deepEqual(store.all().map((event) => event.transactionIndex), [undefined, undefined, undefined]);
  });

  test("a late trade claims no position that was given out over five thousand deliveries ago, catchUp " + catchUp, async (t) => {
    const dir = mkdtempSync(join(tmpdir(), "bark-fetch-evicted-synthetic-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const file = join(dir, "events.jsonl");
    const world: Parameters<typeof slotFetcher>[0] = { rows: [listedRow("t3", 9), listedRow("t1", 9)], lists: { 9: ["t1", "t3"] } };
    const fetcher = slotFetcher(world, catchUp, 1_000);
    const store = new FileEventStore(file);
    const poll = async () => runOnce(store, await fetcher.fetchBatch(), "pumpfun", buyOf, quiet);
    await poll();
    for (let count = 0; count < 6; count += 1) {
      world.rows = Array.from({ length: 835 }, (_, at) => listedRow("r" + (count * 835 + at), 10 + count * 835 + at, "AccountInUse")).reverse();
      await poll();
    }
    // Its list is as incomplete as the first one was, and has it where the first trade stands already.
    world.rows = [world.rows[0]!, listedRow("t2", 9)];
    world.lists = { 9: ["t2"] };
    await poll();
    const reopened = new FileEventStore(file);
    assert.deepEqual(reopened.tradesFor("A").map(({ price }) => price), [1, 3, 2], "a stored position stays, and an unknown one comes last");
    assert.deepEqual(reopened.all().map((event) => [event.signature, event.transactionIndex]), [["t1", 0], ["t3", 1], ["t2", undefined]]);
    assert.deepEqual([reopened.orderingUncertainFor("A"), reopened.historyStatus().orderingUncertain], [true, true]);
  });
}
