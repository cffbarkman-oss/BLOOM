// Synthetic and offline: what the fetcher does when a page is not the whole story, and when to hold back.
import assert from "node:assert/strict";
import { getEventListeners } from "node:events";
import { test, type TestContext } from "node:test";
import { createRpcFetcher, RpcError, type FetchLike, type RpcFetchBatch, type RpcLossGap } from "../src/fetcher.js";
import { createPause, paceAfterRefusal } from "../src/read-plan.js";

const url = "https://rpc.example.invalid";
const PAGE = 10;

const reply = (text: string, status = 200) => ({ ok: status === 200, status, text: async () => text });

interface Row { signature: string; slot: number; blockTime: number; err: unknown }

/** A made-up address, one row per slot, whose provider shows no more than its newest page. */
function setup(t: TestContext, options: { limit?: number; remember?: number } = {}) {
  let clock = 0;
  t.mock.method(performance, "now", () => clock);
  const rows: Row[] = [];
  let list = (newest: Row[]) => newest;
  let asked = 0;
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
    const row = rows[Number(String(params[0]).slice(1))];
    if (method === "getSignaturesForAddress") asked = params[1].limit as number;
    return reply(JSON.stringify({ jsonrpc: "2.0", id: 1, result: method === "getSignaturesForAddress"
      ? list(rows.slice(-asked).reverse())
      : method === "getTransaction"
        ? { ...row, transaction: { message: { accountKeys: ["A"] } }, meta: { err: row!.err, logMessages: ["log"] } }
        : { signatures: ["vote", "s" + (Number(params[0]) - 1_000)] } }));
  };
  const start = () => createRpcFetcher({ url, address: "ADDR", fetchImpl, limit: PAGE, versionSampleEvery: 10, ...options });
  let fetcher = start();
  return {
    rows,
    asked: () => asked,
    restart() { fetcher = start(); },
    /** Change what the provider answers, from now on. */
    answer(next: (newest: Row[]) => Row[]) { list = next; },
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
        return Object.assign([], cause instanceof RpcError ? { historyGaps: cause.historyGaps } : {}) as RpcFetchBatch;
      });
      return { batch, calls, error, loss: lossOf(batch) };
    },
  };
}

/** The slots of gaps that name no signature. */
const lossOf = (batch: RpcFetchBatch) =>
  (batch.historyGaps ?? [])
    .filter((entry): entry is RpcLossGap => !("signature" in entry))
    .map((entry) => entry.slot);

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
  assert.equal(loss[1], rows.at(-(PAGE + 1))!.slot, "records the known skipped slot");
  assert.ok(loss[1]! > known && loss[1]! < rows.at(-PAGE)!.slot);
  const next = await poll();
  assert.deepEqual(next.loss, []);
  const delivered = [...batch, ...next.batch].map((row) => row.signature);
  assert.deepEqual(rows.slice(-PAGE).filter((row) => !delivered.includes(row.signature)), [], "the page itself arrives");
});

for (const reverted of [false, true]) {
  for (const count of [1, 9, 10, 11, 12, 25]) {
    test(count + " new rows" + (reverted ? ", some reverted" : "") + ": a gap only if one was not read", async (t) => {
      const { rows, grow, poll, asked } = setup(t);
      grow(30);
      await poll();
      assert.equal(asked(), PAGE, "the first page has nothing to be compared with");
      const read = new Set<string>();
      for (let round = 0; round < 4; round += 1) {
        grow(count, (at) => (reverted && at % 3 === 0 ? "reverted" : null));
        const { batch, loss, calls } = await poll();
        for (const row of batch) read.add(row.signature);
        const missed = rows.slice(-count).filter((row) => !read.has(row.signature));
        assert.equal(missed.length, Math.max(0, count - PAGE));
        assert.equal(loss.length > 0, missed.length > 0, "round " + round);
        assert.equal(asked(), PAGE + 1);
        assert.equal(calls.filter((call) => call.startsWith("getSignatures")).length, 1);
        assert.deepEqual((await poll()).batch.length, 0, "the extra row is not read later either");
      }
    });
  }
}

test("what is not a loss leaves no gap", async (t) => {
  const { rows, grow, poll, answer, restart } = setup(t);
  grow(30);
  await poll();
  const loss = async () => {
    const result = await poll();
    answer((newest) => newest);
    return result.loss;
  };
  grow(3);
  answer((newest) => [newest[1]!, newest[0]!, ...newest.slice(2, -1), newest[4]!]);
  assert.deepEqual(await loss(), [], "swapped and repeated rows");
  grow(PAGE);
  answer((newest) => [...newest.slice(0, 8), newest[10]!, newest[8]!, newest[9]!]);
  assert.deepEqual(await loss(), [], "the known row is not the last");
  answer(() => []);
  assert.deepEqual(await loss(), [], "an empty answer");
  answer(() => rows.slice(0, PAGE + 1).reverse());
  assert.deepEqual(await loss(), [], "a node that is far behind");
  grow(PAGE);
  assert.deepEqual(await loss(), [], "and then one that is not");
  restart();
  grow(60);
  assert.deepEqual(await loss(), [], "a new process does not know what came before it");
  grow(PAGE);
  assert.deepEqual(await loss(), []);
});

test("a new address is shown whole until the listing is full", async (t) => {
  for (const [count, lost] of [[PAGE, false], [PAGE + 1, true]] as const) {
    const { grow, poll } = setup(t);
    await poll();
    grow(count);
    assert.equal((await poll()).loss.length > 0, lost, count + " rows");
  }
});

test("a short page without a known row leaves a gap", async (t) => {
  const { grow, poll, answer } = setup(t);
  grow(30);
  await poll();
  grow(30);
  answer((newest) => newest.slice(0, PAGE - 1));
  assert.ok((await poll()).loss.length > 0);
});

test("a fetcher that remembers nothing still knows its last page", async (t) => {
  const { grow, poll } = setup(t, { remember: 0 });
  grow(30);
  for (let round = 0; round < 4; round += 1) assert.deepEqual((await poll()).loss, []);
  grow(PAGE + 1);
  assert.ok((await poll()).loss.length > 0);
});

test("the largest page has no room for one row more, so a full one without a known row leaves a gap", async (t) => {
  const { grow, poll, asked } = setup(t, { limit: 1_000 });
  grow(1_000, () => "reverted");
  await poll();
  grow(999, () => "reverted");
  assert.deepEqual((await poll()).loss, []);
  assert.equal(asked(), 1_000);
  grow(1_000, () => "reverted");
  assert.ok((await poll()).loss.length > 0);
});

test("over 10,000 polls at 0.5 trades per second every gap is a real loss, and no loss is without one", async (t) => {
  let state = 7;
  const random = () => (state = (state * 48_271) % 2_147_483_647) / 2_147_483_647;
  const { grow, poll } = setup(t);
  grow(30);
  await poll();
  const seen = { full: 0, lost: 0 };
  for (let round = 0; round < 10_000; round += 1) {
    // Random arrivals: 2 per poll of 4 seconds, and now and then a burst.
    let count = random() < 0.01 ? Math.floor(random() * 25) : 0;
    for (let left = Math.exp(-2), at = random(); at > left; at *= random()) count += 1;
    grow(count, () => (random() < 0.9 ? "reverted" : null));
    const { loss } = await poll();
    assert.equal(loss.length > 0, count > PAGE, count + " new rows in round " + round);
    if (count === PAGE) seen.full += 1;
    if (count > PAGE) seen.lost += 1;
  }
  assert.ok(seen.full >= 5 && seen.lost >= 40, JSON.stringify(seen));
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
  assert.equal(failed.loss.length, 2);
  assert.deepEqual((await poll()).loss, [], "the next poll sees the same page");
  grow(60);
  const again = await poll();
  assert.equal(again.loss.length, 1);
  assert.ok(!again.loss.includes(null));
});

test("one process records at most a thousand rows of loss", async (t) => {
  const { grow, poll } = setup(t);
  grow(30);
  await poll();
  let recorded = 0;
  for (let round = 0; round < 1_010; round += 1) {
    grow(60, () => "reverted");
    recorded += (await poll()).loss.length;
  }
  assert.equal(recorded, 1_000, String(recorded));
});

test("a transaction that the listing marks as reverted is delivered without a request", async (t) => {
  const { rows, grow, poll } = setup(t);
  // The last is no error that Solana writes, so the transaction itself decides.
  grow(4, (at) => [{ InstructionError: [0, "GenericError"] }, null, "AccountInUse", false][at]);
  const { batch, calls } = await poll();
  assert.deepEqual(batch.map((row) => [row.signature, row.slot, row.meta?.err]), rows.map((row) => [row.signature, row.slot, row.err]));
  assert.deepEqual(calls.filter((call) => !call.includes("sample")),
    ["getSignaturesForAddress ADDR", "getTransaction s1", "getTransaction s3", "getBlock 1001", "getBlock 1003"]);
  assert.deepEqual((await poll()).batch.length, 0, "once");
});

test("requests start at once until two bursts within a minute meet a 429, then one per 130 ms, then at once again", async (t) => {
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
  /** How many of a burst start at once, all to be refused. */
  const refusedBurst = async () => {
    sent = 0;
    status = 429;
    burst();
    await turn();
    return sent;
  };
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
  assert.equal(await refusedBurst(), 20);
  await pass(1_999);
  assert.equal(await refusedBurst(), 20, "one overload, however many requests it refuses");
  await pass(60_000);
  assert.equal(await refusedBurst(), 20, "a minute later it is a first one again");
  await pass(59_999);
  assert.equal(await refusedBurst(), 20);
  status = 200;
  sent = 0;
  burst();
  await pass(0);
  assert.equal(sent, 1, "and this was the second");
  await pass(129);
  assert.equal(sent, 1);
  await pass(1);
  assert.equal(sent, 2);
  const controller = new AbortController();
  const aborted = paced(url, { ...init, signal: controller.signal });
  controller.abort();
  await assert.rejects(aborted, (err: unknown) => err instanceof Error && err.name === "AbortError");
  await turn();
  assert.equal(sent, 2, "an aborted paced request is rejected without dispatching");
  const patient = new AbortController();
  void paced(url, { ...init, signal: patient.signal });
  assert.equal(getEventListeners(patient.signal, "abort").length, 1);
  for (let i = 0; i < 20; i += 1) await pass(130);
  await pass(60_000 - 20 * 130);
  assert.equal(getEventListeners(patient.signal, "abort").length, 0, "nothing stays on the caller's signal");
  assert.equal(await refusedBurst(), 20);
  await pass(0);
  // Right after the spacing one is enough.
  for (let count = 0; count < 1_300; count += 1) {
    if (count % 3 !== 0) void paced(url, init);
    // A real timer is not exact either: some groups of 8 start within 900 ms.
    await pass(90);
  }
  status = 200;
  await pass(5_000);
  sent = 0;
  burst();
  assert.equal(sent, 20, "a refusal of spaced requests does not make the spacing last longer");
});

/** Bursts of 20 requests, 4 s apart, on a mocked clock. Returns how many of each burst started at once. */
async function burstsAgainst(t: TestContext, bursts: number, refuses: (nth: number, inLastSecond: number) => boolean) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let clock = 0;
  t.mock.method(performance, "now", () => clock);
  let nth = 0;
  let accepted: number[] = [];
  const paced = paceAfterRefusal(async () => {
    nth += 1;
    accepted = accepted.filter((at) => clock - at < 1_000);
    if (refuses(nth, accepted.length)) return reply("", 429);
    accepted.push(clock);
    return reply("");
  });
  const atOnce: number[] = [];
  for (let burst = 0; burst < bursts; burst += 1) {
    nth = 0;
    for (let count = 0; count < 20; count += 1) void paced(url, { method: "POST", headers: {}, body: "" });
    atOnce.push(nth);
    for (let step = 0; step < 40; step += 1) {
      await new Promise<void>((resolve) => { setImmediate(resolve); });
      clock += 100;
      t.mock.timers.tick(100);
    }
  }
  return atOnce;
}

test("one 429 in every burst never makes requests wait", async (t) => {
  const atOnce = await burstsAgainst(t, 200, (nth) => nth === 15);
  assert.deepEqual(new Set(atOnce), new Set([20]));
});

test("a limit of 10 requests per second makes them wait from the third burst on", async (t) => {
  const atOnce = await burstsAgainst(t, 10, (_nth, inLastSecond) => inLastSecond >= 10);
  assert.deepEqual(atOnce, [20, 20, 0, 0, 0, 0, 0, 0, 0, 0]);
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


test("a reordered page with a known row inside the first PAGE entries still delivers all new rows", async (t) => {
  const { rows, grow, poll, answer } = setup(t);
  grow(32);
  const first = await poll();
  const delivered = new Set(first.batch.map((r) => r.signature));
  grow(PAGE);
  // Put the previously delivered newest row (newest[10]) before the last two new rows (newest[8], newest[9]).
  answer((newest) => [...newest.slice(0, 8), newest[10]!, newest[8]!, newest[9]!]);
  const second = await poll();
  assert.deepEqual(second.loss, []);
  for (const r of second.batch) delivered.add(r.signature);
  answer((newest) => newest);
  grow(PAGE);
  const third = await poll();
  assert.deepEqual(third.loss, []);
  for (const r of third.batch) delivered.add(r.signature);
  const expected = rows.slice(-2 * PAGE).map((r) => r.signature);
  assert.deepEqual(expected.filter((sig) => !delivered.has(sig)), [], "no signature silently dropped");
});

test("malformed listing errors fall back to getTransaction instead of becoming failed transactions", async (t) => {
  const { rows, grow, poll } = setup(t);
  grow(4, (at) => ["", {}, { InstructionError: [] }, { InstructionError: [0, { Custom: 7 }] }][at]);
  const { batch, calls } = await poll();
  const fetched = calls.filter((c) => c.startsWith("getTransaction") && !c.includes("sample")).map((c) => c.split(" ")[1]);
  assert.deepEqual(fetched.sort(), ["s0", "s1", "s2"], "malformed errors must be fetched");
  assert.equal(batch.find((r) => r.signature === "s3")?.meta?.err !== null, true, "valid InstructionError stays reverted");
  assert.equal(rows.length, 4);
});

test("a listing longer than asked for is refused before any read, and the next one starts from the same place", async (t) => {
  const { rows, grow, poll, answer } = setup(t);
  grow(20);
  await poll();
  grow(42);
  answer(() => rows.slice(-42).reverse());
  const refused = await poll();
  assert.ok(refused.error instanceof RpcError);
  assert.deepEqual(refused.calls, ["getSignaturesForAddress ADDR"]);
  assert.deepEqual(refused.loss, [null], "the refusal itself is on record");
  answer((newest) => newest);
  const { batch, loss } = await poll();
  assert.deepEqual(batch.map((row) => row.signature), rows.slice(-PAGE).map((row) => row.signature));
  assert.deepEqual(loss, [rows.at(-PAGE - 1)!.slot], "the rows it could not reach are still a loss");
});

test("delayed timers during active pacing never recreate a burst", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let clock = 0;
  t.mock.method(performance, "now", () => clock);
  let status = 429;
  const dispatchedAt: number[] = [];
  const paced = paceAfterRefusal(async () => {
    dispatchedAt.push(clock);
    return reply("", status);
  });
  const init = { method: "POST", headers: {}, body: "" };
  const url = "https://rpc.invalid";
  // Trigger two refused 8-request bursts 4s apart where only requests 7 and 8 return 429.
  for (let burstIdx = 0; burstIdx < 2; burstIdx += 1) {
    await Promise.all(Array.from({ length: 8 }, (_, i) => {
      status = i >= 6 ? 429 : 200;
      return paced(url, init);
    }));
    clock += 4_000;
  }
  status = 200;
  dispatchedAt.length = 0;
  const pending = Array.from({ length: 5 }, () => paced(url, init));
  t.mock.timers.tick(0);
  assert.equal(dispatchedAt.length, 1);
  // Simulate a huge 1000ms event-loop stall before the next 130ms timer fires.
  clock += 1_000;
  t.mock.timers.tick(130);
  assert.equal(dispatchedAt.length, 2, "only one overdue request dispatches after a timer stall");
  for (let i = 0; i < 4; i += 1) {
    clock += 130;
    t.mock.timers.tick(130);
  }
  await Promise.all(pending);
  assert.equal(dispatchedAt.length, 5);
  for (let i = 1; i < dispatchedAt.length; i += 1) {
    assert.ok(dispatchedAt[i]! - dispatchedAt[i - 1]! >= 130, "actual dispatch spacing >= 130ms");
  }
});


test("unrecognized listing errors fall back to getTransaction and corrected listings recover", async (t) => {
  const { rows, grow, poll } = setup(t);
  const errs: unknown[] = [
    "null",
    "UnknownError",
    { ok: false },
    { InstructionError: [0, { Custom: "bogus" }] },
    "ProgramExecutionTemporarilyRestricted",
    { InstructionError: [0, "InsufficientFundsForRent"] },
    { InstructionError: [0, "MaxInstructionStackDepthExceeded"] },
    "AccountNotFound",
    { InstructionError: [0, { Custom: 7 }] },
  ];
  grow(errs.length, (at) => errs[at]);
  const first = await poll();
  const fetched = first.calls
    .filter((c) => c.startsWith("getTransaction") && !c.includes("sample"))
    .map((c) => c.split(" ")[1])
    .sort();
  assert.deepEqual(fetched, ["s0", "s1", "s2", "s3", "s4", "s5", "s6"], "unrecognized errors must fall back to getTransaction");
  assert.equal(first.batch.length, 9, "all 9 rows delivered (7 via getTransaction, 2 valid reverted)");
  for (const sig of ["s7", "s8"]) {
    assert.notEqual(first.batch.find((r) => r.signature === sig)?.meta?.err, null, sig + " stays reverted");
  }
  for (const row of rows) row.err = null;
  const second = await poll();
  assert.deepEqual(second.batch.map((row) => [row.signature, row.meta?.err, row.meta?.logMessages]), [["s7", null, ["log"]], ["s8", null, ["log"]]],
    "only what was delivered on the word of the listing is read now");
  assert.deepEqual(second.loss, []);
  assert.equal((await poll()).batch.length, 0, "once");
});
