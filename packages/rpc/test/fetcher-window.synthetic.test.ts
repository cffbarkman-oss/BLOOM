// Synthetic and offline: what the fetcher does when a page is not the whole story, and when to hold back.
import assert from "node:assert/strict";
import { getEventListeners } from "node:events";
import { test, type TestContext } from "node:test";
import { createRpcFetcher, type FetchLike, type RpcFetchBatch } from "../src/fetcher.js";
import { createPause, paceAfterRefusal } from "../src/read-plan.js";

const url = "https://rpc.example.invalid";
const PAGE = 10;

const reply = (text: string, status = 200) => ({ ok: status === 200, status, text: async () => text });

/** A made-up address, one row per slot, whose provider shows no more than its newest page. */
function setup(t: TestContext) {
  let clock = 0;
  t.mock.method(performance, "now", () => clock);
  const rows: Array<{ signature: string; slot: number; blockTime: number; err: unknown }> = [];
  let calls: string[] = [];
  let refused = 0;
  const fetchImpl: FetchLike = async (_url, init) => {
    const { method, params } = JSON.parse(init.body) as { method: string; params: [string | number, Record<string, unknown>] };
    calls.push(method + (params[1].encoding === "base64" ? " sample" : "") + " " + params[0]);
    if (params[1].before !== undefined) return reply("no", 400);
    if (method === "getTransaction" && refused > 0) {
      refused -= 1;
      return reply("no", 503);
    }
    const row = rows.find((entry) => entry.signature === params[0]);
    return reply(JSON.stringify({ jsonrpc: "2.0", id: 1, result: method === "getSignaturesForAddress"
      ? rows.slice(-(params[1].limit as number)).reverse()
      : method === "getTransaction"
        ? { ...row, transaction: { message: { accountKeys: ["A"] } }, meta: { err: row!.err, logMessages: ["log"] } }
        : { signatures: ["vote", "s" + (Number(params[0]) - 1_000)] } }));
  };
  const fetcher = createRpcFetcher({ url, address: "ADDR", fetchImpl, limit: PAGE, versionSampleEvery: 10 });
  return {
    rows, fetcher,
    refuseReads(count: number) { refused = count; },
    grow(count: number, err: (at: number) => unknown = () => null) {
      for (let at = 0; at < count; at += 1) {
        rows.push({ signature: "s" + rows.length, slot: 1_000 + rows.length, blockTime: 1, err: err(at) });
      }
    },
    async poll() {
      calls = [];
      clock += 4_000;
      let error: unknown;
      const batch = await fetcher.fetchBatch().catch((cause: unknown) => {
        error = cause;
        return Object.assign([], { historyGaps: (cause as RpcFetchBatch).historyGaps }) as RpcFetchBatch;
      });
      return { batch, calls, error, loss: lossOf(batch) };
    },
  };
}

/** The slots of gaps that name no signature. */
const lossOf = (batch: RpcFetchBatch) =>
  ((batch.historyGaps ?? []) as ReadonlyArray<{ signature?: string; slot: number | null }>)
    .filter((entry) => entry.signature === undefined).map((entry) => entry.slot);

test("a page that does not reach back to the last one leaves a gap", async (t) => {
  const { rows, grow, poll } = setup(t);
  grow(30);
  assert.deepEqual((await poll()).loss, [], "a new process does not know what came before it");
  grow(PAGE - 1);
  assert.deepEqual((await poll()).loss, [], "one known row is enough");
  const known = rows.at(-1)!.slot;
  grow(60);
  const { batch, loss } = await poll();
  assert.equal(loss[0], null, "the history as a whole is incomplete");
  assert.equal(loss[1], known);
  assert.ok(loss[2]! > known && loss[2]! <= rows.at(-PAGE)!.slot);
  const next = await poll();
  assert.deepEqual(next.loss, []);
  const delivered = [...batch, ...next.batch].map((row) => row.signature);
  assert.deepEqual(rows.slice(-PAGE).filter((row) => !delivered.includes(row.signature)), [], "the page itself arrives");
});

test("the gap is not lost when the poll fails, and the null slot comes once", async (t) => {
  const { grow, poll, refuseReads } = setup(t);
  grow(30);
  await poll();
  grow(60);
  refuseReads(1);
  const failed = await poll();
  assert.ok(failed.error !== undefined);
  assert.equal(failed.loss[0], null);
  assert.equal(failed.loss.length, 3);
  assert.deepEqual((await poll()).loss, [], "the next poll sees the same page");
  grow(60);
  const again = await poll();
  assert.equal(again.loss.length, 2);
  assert.ok(!again.loss.includes(null));
});

test("one process records at most a thousand rows of loss", async (t) => {
  const { grow, poll } = setup(t);
  grow(30);
  await poll();
  let recorded = 0;
  for (let round = 0; round < 510; round += 1) {
    grow(60, () => "reverted");
    recorded += (await poll()).loss.length;
  }
  assert.ok(recorded >= 1_000 && recorded <= 1_002, String(recorded));
});

test("a transaction that the listing marks as reverted is delivered without a request", async (t) => {
  const { rows, grow, poll } = setup(t);
  // The last is no error that Solana writes, so the transaction itself decides.
  grow(4, (at) => [{ InstructionError: [0, "x"] }, null, "AccountInUse", false][at]);
  const { batch, calls } = await poll();
  assert.deepEqual(batch.map((row) => [row.signature, row.slot, row.meta?.err]), rows.map((row) => [row.signature, row.slot, row.err]));
  assert.deepEqual(calls.filter((call) => !call.includes("sample")),
    ["getSignaturesForAddress ADDR", "getTransaction s1", "getTransaction s3", "getBlock 1001", "getBlock 1003"]);
  assert.deepEqual((await poll()).batch.length, 0, "once");
});

test("requests start at once until a burst meets a 429, then one per 130 ms, then at once again", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let clock = 0;
  t.mock.method(performance, "now", () => clock);
  let status = 200;
  let sent = 0;
  const paced = paceAfterRefusal(async () => { sent += 1; return reply("", status); });
  const init = { method: "POST", headers: {}, body: "" };
  const turn = () => new Promise<void>((resolve) => { setImmediate(resolve); });
  const pass = async (ms: number) => { clock += ms; t.mock.timers.tick(ms); await turn(); };
  const burst = () => { for (let count = 0; count < 20; count += 1) void paced(url, init); };
  status = 429;
  for (let count = 0; count < 20; count += 1) {
    await paced(url, init);
    clock += 200;
  }
  assert.equal(sent, 20, "requests that come slowly do not wait, even when all are refused");
  status = 200;
  sent = 0;
  burst();
  assert.equal(sent, 20, "nor does a burst that is not refused");
  status = 429;
  await paced(url, init);
  status = 200;
  sent = 0;
  burst();
  await pass(0);
  assert.equal(sent, 1);
  await pass(129);
  assert.equal(sent, 1);
  await pass(1);
  assert.equal(sent, 2);
  const controller = new AbortController();
  void paced(url, { ...init, signal: controller.signal });
  controller.abort();
  await turn();
  assert.equal(sent, 3, "an abort does not wait for its turn");
  const patient = new AbortController();
  void paced(url, { ...init, signal: patient.signal });
  assert.equal(getEventListeners(patient.signal, "abort").length, 1);
  await pass(60_000);
  assert.equal(getEventListeners(patient.signal, "abort").length, 0, "nothing stays on the caller's signal");
  sent = 0;
  burst();
  assert.equal(sent, 20);
});

test("a pause doubles while the trouble returns, up to an hour, and starts small again after a quiet spell", (t) => {
  let clock = 0;
  t.mock.method(performance, "now", () => clock);
  const pause = createPause(300_000);
  const length = () => {
    pause.fail();
    const from = clock;
    while (pause.active()) clock += 1_000;
    return clock - from;
  };
  assert.equal(pause.active(), false);
  assert.deepEqual([length(), length(), length(), length(), length(), length()],
    [300_000, 600_000, 1_200_000, 2_400_000, 3_600_000, 3_600_000]);
  clock += 3_600_000;
  assert.equal(length(), 300_000);
});
