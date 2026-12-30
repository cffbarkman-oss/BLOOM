// Synthetic and offline: more new rows than the fetcher can list or read must reach the health history.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createRpcFetcher, type FetchLike } from "@bark/rpc";
import { FileEventStore, runOnce, startScheduler, type HistoryBatch } from "@bark/runner";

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
  const record = (signature) => ({
    transaction: { signatures: [signature], message: { accountKeys: ["fixture-address"] } }, meta: { err: null, logMessages: ["log"] },
  });
  const answers = {
    getSignaturesForAddress(_address, { limit, before, until }) {
      const end = before === undefined ? shown : signatures.indexOf(before);
      const start = Math.max(until === undefined ? 0 : signatures.indexOf(until) + 1, end - limit);
      return signatures.slice(start, end).reverse()
        .map((signature) => ({ signature, slot: slotOf(signature), blockTime: 1, err: signature === "s242" ? "AccountInUse" : null }));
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

test("the served decoder keeps readable evidence and persists unreadable event data as a history gap", () => {
  const dir = mkdtempSync(join(tmpdir(), "bark-fetch-partial-synthetic-"));
  try {
    const code = [
      'const program = "6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P";',
      'const logs = ["Program " + program + " invoke [1]", "Program data: AA==", "Program " + program + " success"];',
      'globalThis.fetch = async (_url, init) => {',
      ' const { method } = JSON.parse(init.body);',
      ' const result = method === "getSignaturesForAddress"',
      '  ? [{ signature: "partial", slot: 100, blockTime: 105, err: null }]',
      '  : method === "getTransaction"',
      '   ? { slot: 100, blockTime: 105, transaction: { signatures: ["partial"], message: { accountKeys: ["fixture-address"] } },',
      '       meta: { err: null, logMessages: logs, innerInstructions: [] } }',
      '   : { signatures: ["partial"] };',
      ' return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result }));',
      '};',
      'const adapter = await import(process.argv[1]);',
      'const batch = await adapter.fetchBatch();',
      'const { FileEventStore, runOnce } = await import(process.argv[2]);',
      'runOnce(new FileEventStore(process.argv[3]), batch, "pumpfun", adapter.decode);',
      'console.log(JSON.stringify(adapter.decode(batch[0])));',
    ].join("\n");
    for (const catchUp of ["0", "1"]) {
      const result = spawnSync(process.execPath, ["--input-type=module", "--eval", code,
        script.href, new URL("../../../runner/dist/src/index.js", import.meta.url).href, join(dir, catchUp + ".jsonl")],
        { env: environment(catchUp), encoding: "utf8", timeout: 20_000 });
      assert.equal(result.status, 0, result.stderr);
      assert.equal((JSON.parse(result.stdout) as { unreadable: number }).unreadable, 1);
      const journal = readFileSync(join(dir, catchUp + ".jsonl.history-gaps.jsonl"), "utf8");
      assert.ok(journal.includes('"signature":"partial"'), journal);
      assert.equal(new FileEventStore(join(dir, catchUp + ".jsonl")).historyStatus().unknownIntervals.length, 1);
    }
    // A complete decode adds no gap.
    const file = join(dir, "complete.jsonl");
    const complete: HistoryBatch = [{ signature: "complete", slot: 101, blockTime: 105,
      transaction: { message: { accountKeys: ["fixture-address"] } }, meta: { err: null, logMessages: ["log"] } }];
    runOnce(new FileEventStore(file), complete, "pumpfun", () => ({ trades: [], unreadable: 0 }));
    assert.equal(new FileEventStore(file).historyStatus().unknownIntervals.length, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
