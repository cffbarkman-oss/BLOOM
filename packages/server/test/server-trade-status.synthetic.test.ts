// Synthetic orders, keys and signatures over loopback sockets. Nothing here reaches a chain or a wallet.
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { request, type IncomingMessage, type ServerResponse } from "node:http";
import { connect, type AddressInfo, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { issueKey, KeyStore } from "@bark/auth";
import { FileOrderStore, OrderReconciler, type OrderRecord } from "@bark/execution";
import { FileEventStore } from "@bark/runner";
import { closeGracefully, createServer, TRADE_STATUS_TYPE, type ServerOptions, type TradeStatus } from "../src/index.js";
import { orderRepresentation, streamTradeStatus, takeStreamPlace, tradeStatus } from "../src/server-trade-status.js";
import { resolveHttpLimits } from "../src/http-limits.js";

const NOW = 1_700_000_000;
const SIGNATURE = "4x".repeat(44);
const PRIVATE = "https://rpc.synthetic.invalid/?token=synthetic-private";
const STREAM = "text/event-stream";

const owner = issueKey({ scopes: ["read"], label: "synthetic-owner", now: NOW - 10 });
const other = issueKey({ scopes: ["read"], label: "synthetic-other", now: NOW - 10 });

function folder(t: TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), "bark-synthetic-trade-status-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** A listening server over a file-backed order store, as a host wires it. */
async function host(t: TestContext, options: Partial<ServerOptions> = {}) {
  const dir = folder(t);
  const store = new FileOrderStore(join(dir, "orders.json"));
  const orders = new OrderReconciler({ persister: store });
  const keys = new KeyStore([owner.record, other.record]);
  let reads = 0;
  const server = createServer({
    store: new FileEventStore(join(dir, "events.jsonl")), keys, now: () => NOW, logger: { log() {} },
    orders: { get: id => { reads += 1; return store.get(id); } }, ...options,
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  // Wait until every response is over: a mocked timer that is cleared late can remove one of the next test.
  t.after(async () => {
    const closed = new Promise<void>(resolve => { server.close(() => resolve()); });
    server.closeAllConnections();
    await closed;
    const { inFlight } = server as unknown as { inFlight(): number };
    while (inFlight() > 0) await new Promise(resolve => setImmediate(resolve));
  });
  const { port } = server.address() as AddressInfo;

  const ask = (accept: string | undefined, { id = "trade", key = owner.key, method = "GET", body = "" } = {}) =>
    new Promise<IncomingMessage>((resolve, reject) => {
      const headers = { authorization: "Bearer " + key, ...(accept === undefined ? {} : { accept }),
        ...(body === "" ? {} : { "content-length": String(body.length) }) };
      const call = request({ host: "127.0.0.1", port, path: "/orders/" + id, method, headers, agent: false }, resolve);
      call.on("error", reject);
      call.end(body);
    });
  const text = async (response: IncomingMessage) => {
    let all = "";
    for await (const chunk of response.setEncoding("utf8")) all += chunk;
    return all;
  };
  const snapshot = async (id = "trade") => {
    const response = await ask(TRADE_STATUS_TYPE, { id });
    assert.equal(response.statusCode, 200);
    assert.equal(response.headers["content-type"], TRADE_STATUS_TYPE);
    assert.equal(response.headers["cache-control"], "no-store");
    return JSON.parse(await text(response)) as TradeStatus;
  };
  const stream = async (id = "trade", key = owner.key) => {
    const response = await ask(STREAM, { id, key });
    assert.equal(response.statusCode, 200);
    assert.match(response.headers["content-type"] ?? "", /^text\/event-stream/);
    return { response, ...frames(response) };
  };
  return { server, port, store, orders, keys, ask, text, snapshot, stream, reads: () => reads };
}

/** Whole frames in arrival order: raw text, a status, or the reason of the planned end. Null after the end. */
function frames(response: IncomingMessage) {
  let waiting = "";
  let ended = false;
  let wake = () => {};
  response.setEncoding("utf8");
  response.on("data", (chunk: string) => { waiting += chunk; wake(); });
  response.on("error", () => {});
  response.on("close", () => { ended = true; wake(); });
  const raw = async (): Promise<string | null> => {
    for (;;) {
      const at = waiting.indexOf("\n\n");
      if (at !== -1) {
        const frame = waiting.slice(0, at);
        waiting = waiting.slice(at + 2);
        return frame;
      }
      if (ended) return null;
      await new Promise<void>(resolve => { wake = resolve; });
    }
  };
  const data = async (event: string) => {
    const frame = await raw();
    const lines = /^event: (\S+)\ndata: (.+)$/.exec(frame ?? "");
    assert.equal(lines?.[1], event, String(frame));
    return JSON.parse(lines![2]!) as unknown;
  };
  return {
    raw,
    status: async () => await data("status") as TradeStatus,
    bye: async () => (await data("bye") as { reason: string }).reason,
  };
}

const chain = (confirmationStatus: "processed" | "confirmed" | "finalized", err: unknown = null, slot = 7) =>
  ({ slot, err, confirmationStatus });

/** Registers one order and applies the steps to it, one clock tick apart. */
function drive(orders: OrderReconciler, id: string, signature: string,
  steps: readonly ("hand" | "sign" | "send" | "decline" | "refuse" | "expire" | "lost" | ReturnType<typeof chain>)[]) {
  let at = NOW * 1000;
  orders.register({ requestId: id, principal: owner.record.id, lastValidBlockHeight: 20n, now: at });
  for (const step of steps) {
    at += 1;
    if (step === "hand") orders.markHandedToWallet(id, at);
    else if (step === "sign") orders.markSigned(id, signature, at);
    else if (step === "send") orders.markSubmitted(id, at);
    else if (step === "decline" || step === "refuse") orders.markRejected(id, "user said no at " + PRIVATE, at);
    else if (step === "expire") orders.expireStale(21n, at);
    else orders.applyChainStatus(id, step === "lost" ? null : step, 19n, at);
  }
}

test("every recorded step of a trade has one status, a reason and an explanation", { timeout: 60_000 }, async t => {
  const { orders, store, snapshot } = await host(t);
  const reverted = { InstructionError: [0, PRIVATE] };
  const sent = ["hand", "sign", "send"] as const;
  const cases: [Parameters<typeof drive>[3], string, string, boolean, RegExp][] = [
    [[], "awaiting-review", "review", false, /approve it to continue/],
    [["hand"], "awaiting-review", "wallet-approval", false, /in your wallet/],
    [["hand", "sign"], "unknown", "signed", false, /no record yet that it was sent/],
    [sent, "submitted", "sent", false, /was sent/],
    [[...sent, chain("processed")], "processed", "in-block", false, /not confirmed yet/],
    [[...sent, chain("confirmed")], "confirmed", "confirmed", false, /not final yet/],
    [[...sent, chain("processed", reverted)], "processed", "reverting", false, /reported an error/],
    [[...sent, chain("confirmed", reverted)], "confirmed", "reverting", false, /Wait for the final result/],
    [[...sent, chain("finalized")], "finalized", "finalized", true, /succeeded and is final/],
    [[...sent, chain("finalized", reverted)], "failed", "reverted", true, /may still have charged a fee/],
    [["hand", "decline"], "failed", "wallet-rejected", true, /wallet declined.*no funds moved.*new quote/],
    [["refuse"], "failed", "refused", true, /before anything was signed/],
    [["expire"], "expired", "quote-expired", true, /quote ran out.*no funds moved.*new quote/],
    [["hand", "expire"], "unknown", "outcome-unknown", false, /Don't retry/],
    [["sign", "expire"], "unknown", "outcome-unknown", false, /Don't retry/],
    [["sign", "refuse"], "unknown", "outcome-unknown", false, /Don't retry/],
    [[...sent, "lost"], "unknown", "outcome-unknown", false, /may still have gone through/],
    [[...sent, chain("confirmed"), "lost"], "unknown", "outcome-unknown", false, /Don't retry/],
    [[...sent, "lost", chain("finalized")], "finalized", "finalized", true, /succeeded/],
  ];
  const seen = new Set<string>();
  for (const [index, [steps, status, reason, final, message]] of cases.entries()) {
    const id = "trade-" + index;
    const signature = "4x".repeat(43) + "1" + "23456789ABCDEFGHJKLMN"[index];
    drive(orders, id, signature, steps);
    const view = await snapshot(id);
    const stored = store.get(id)!;
    assert.match(view.message, message, reason);
    assert.deepEqual(view, { requestId: id, status, reason, message: view.message, final,
      signature: stored.signature, slot: stored.slot, updatedAt: stored.updatedAt, revision: stored.history.length }, id);
    assert.ok(!JSON.stringify(view).includes("synthetic-private"), "stored reasons and provider errors stay private");
    assert.ok(!JSON.stringify(view).includes(owner.record.id), "the key id stays private");
    seen.add(status);
  }
  assert.deepEqual([...seen].sort(),
    ["awaiting-review", "confirmed", "expired", "failed", "finalized", "processed", "submitted", "unknown"]);
});

test("an absence release is not final, and a later chain answer is shown as a contradiction", { timeout: 60_000 }, async t => {
  const at = NOW * 1000;
  const file = join(folder(t), "orders.json");
  const store = new FileOrderStore(file);
  const released: OrderRecord = {
    requestId: "trade", principal: owner.record.id, state: "rejected", signature: SIGNATURE, slot: null, error: null,
    lastValidBlockHeight: 20n, createdAt: at, updatedAt: at + 4, replaceable: false,
    recoveryTerms: { payer: "synthetic-payer", destination: "synthetic-destination", startSlot: 2, remainingQuantity: "5",
      synthetic: true, profile: "test" },
    absence: { slot: 30, blockHeight: "21", historyFromSlot: 1 },
    history: [{ state: "quoted", at }, { state: "signed", at: at + 1 }, { state: "submitted", at: at + 2 },
      { state: "unknown-pending-reconciliation", at: at + 3 },
      { state: "rejected", at: at + 4, note: "Finalized reconciliation found no execution." }],
  };
  for (const [answer, status, final] of [[chain("processed"), "processed", false], [chain("confirmed"), "confirmed", false],
    [chain("finalized"), "finalized", true], [chain("finalized", "synthetic-revert"), "failed", true]] as const) {
    const requestId = "trade-" + status;
    store.save({ ...released, requestId, signature: SIGNATURE.slice(0, -8) + status.replaceAll("l", "L").slice(0, 8) });
    // The reconciler accepts the hand-written release, and names it differently from the stored row.
    const orders = new OrderReconciler({ persister: store });
    assert.equal(orders.get(requestId)!.state, "reconciled-absent");
    for (const source of [orders, store]) {
      const view = tradeStatus(source.get(requestId)!);
      assert.deepEqual([view.status, view.reason, view.final], ["expired", "not-executed", false]);
      assert.match(view.message, /found no execution.*fresh approval/);
    }
    orders.applyChainStatus(requestId, answer, 40n, at + 5);
    for (const source of [orders, store]) {
      const view = tradeStatus(source.get(requestId)!);
      assert.deepEqual([view.status, view.reason, view.final], [status, "contradicted", final]);
      assert.match(view.message, /Don't retry/);
    }
  }
});

test("late and out-of-order steps cannot take a trade back from its final state", () => {
  const record = (steps: OrderRecord["history"], patch: Partial<OrderRecord> = {}): OrderRecord => ({
    requestId: "trade", principal: "synthetic", state: steps.at(-1)!.state, signature: SIGNATURE, slot: 7, error: null,
    lastValidBlockHeight: 20n, createdAt: 0, updatedAt: 0, history: steps, ...patch,
  });
  const shown = (order: OrderRecord) => { const { status, reason, final } = tradeStatus(order); return [status, reason, final]; };
  const step = (state: OrderRecord["state"], note?: string) => ({ state, at: 0, ...(note === undefined ? {} : { note }) });
  const processed = step("pending", "processed, awaiting confirmation");
  const confirmed = step("pending", "confirmed, awaiting finality");
  const lost = step("unknown-pending-reconciliation");

  for (const late of [processed, confirmed, lost, step("submitted"), step("failed")]) {
    assert.deepEqual(shown(record([step("quoted"), step("landed"), late])), ["finalized", "finalized", true], late.state);
  }
  for (const late of [processed, confirmed, lost, step("submitted"), step("landed")]) {
    assert.deepEqual(shown(record([step("quoted"), step("failed"), late])), ["failed", "reverted", true], late.state);
  }
  assert.deepEqual(shown(record([step("quoted"), step("expired"), step("quoted")], { signature: null })),
    ["expired", "quote-expired", true]);
  // A lagging node answers "processed" after another one said "confirmed".
  assert.deepEqual(shown(record([step("submitted"), confirmed, processed])), ["confirmed", "confirmed", false]);
  // After a lost lookup the older level proves nothing any more.
  assert.deepEqual(shown(record([step("submitted"), confirmed, lost, processed])), ["processed", "in-block", false]);

  // Older rows closed a signed order on a height or a refusal alone. The transaction may be on chain.
  for (const state of ["expired", "rejected"] as const) {
    for (const steps of [[step("quoted"), step("signed"), step(state)], [step("quoted"), step("signed"), step(state), lost]]) {
      assert.deepEqual(shown(record(steps)), ["unknown", "outcome-unknown", false], state);
    }
  }
  // Unreadable progress is unknown, never a guess.
  for (const order of [record([step("pending", "synthetic new note")]), record([step("synthetic-new-state" as "quoted")]),
    record([step("submitted")], { state: "landed" }), record([step("quoted")], { history: [] })]) {
    assert.deepEqual(shown(order), ["unknown", "unrecognized", false]);
  }
});

test("a signature field that is not a transaction id is withheld", () => {
  const base: OrderRecord = { requestId: "trade", principal: "synthetic", state: "signed", signature: null, slot: null, error: null,
    lastValidBlockHeight: 20n, createdAt: 0, updatedAt: 0, history: [{ state: "quoted", at: 0 }, { state: "signed", at: 0 }] };
  assert.equal(tradeStatus({ ...base, signature: SIGNATURE }).signature, SIGNATURE);
  assert.equal(tradeStatus({ ...base, signature: "1".repeat(64) }).signature, "1".repeat(64));
  for (const signature of [null, PRIVATE, "AQID".repeat(200), "1".repeat(63), "1".repeat(89), SIGNATURE + "\n"]) {
    assert.equal(tradeStatus({ ...base, signature }).signature, null);
  }
});

test("only an Accept header that names a progress type changes the order route", { timeout: 60_000 }, async t => {
  for (const [accept, chosen] of [
    [undefined, "order"], ["", "order"], ["*/*", "order"], ["application/json", "order"], ["text/*", "order"],
    [STREAM, "stream"], ["Text/Event-Stream; charset=utf-8", "stream"], [TRADE_STATUS_TYPE, "snapshot"],
    ["application/json, " + STREAM, "order"], [STREAM + ", application/json", "stream"],
    ["application/json;q=0.5, " + STREAM, "stream"], [STREAM + ";q=0.1, " + TRADE_STATUS_TYPE + " ; q=0.2", "snapshot"],
    [STREAM + ";q=0", "order"], [STREAM + ";q=", "order"], [STREAM + ";q=high", "order"],
    [STREAM + "x", "order"], [",;,q=1,", "order"],
  ] as const) assert.equal(orderRepresentation(accept), chosen, String(accept));

  const { orders, ask, text } = await host(t);
  drive(orders, "trade", SIGNATURE, []);
  const plain = await text(await ask(undefined));
  assert.equal((JSON.parse(plain) as { lastValidBlockHeight: string }).lastValidBlockHeight, "20");
  for (const accept of ["*/*", "application/json", "text/html"]) {
    const response = await ask(accept);
    assert.equal(response.headers["content-type"], "application/json; charset=utf-8");
    assert.equal(await text(response), plain, accept);
  }
});

test("a stream follows the trade from review to its final state, then ends", { timeout: 60_000 }, async t => {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout"] });
  const { orders, stream, snapshot, reads } = await host(t);
  drive(orders, "trade", SIGNATURE, []);
  const live = await stream();
  assert.equal(live.response.headers["cache-control"], "no-store");
  assert.equal(await live.raw(), "retry: 1000");
  assert.deepEqual(await live.status(), await snapshot(), "the first frame is the snapshot");

  let at = NOW * 1000;
  const next = async (step: (at: number) => unknown) => {
    step(at += 1);
    t.mock.timers.tick(500);
    const { status, reason, final, revision } = await live.status();
    return [status, reason, final, revision];
  };
  assert.deepEqual(await next(now => orders.markHandedToWallet("trade", now)), ["awaiting-review", "wallet-approval", false, 2]);
  assert.deepEqual(await next(now => orders.markSigned("trade", SIGNATURE, now)), ["unknown", "signed", false, 3]);
  assert.deepEqual(await next(now => orders.markSubmitted("trade", now)), ["submitted", "sent", false, 4]);
  // Three quiet polls send nothing: the next frame is the next change.
  const before = reads();
  t.mock.timers.tick(1_500);
  assert.equal(reads(), before + 3);
  assert.deepEqual(await next(now => orders.applyChainStatus("trade", chain("processed"), 19n, now)), ["processed", "in-block", false, 5]);
  assert.deepEqual(await next(now => orders.applyChainStatus("trade", null, 19n, now)), ["unknown", "outcome-unknown", false, 6]);
  assert.deepEqual(await next(now => orders.applyChainStatus("trade", chain("confirmed"), 19n, now)), ["confirmed", "confirmed", false, 7]);
  assert.deepEqual(await next(now => orders.applyChainStatus("trade", chain("finalized"), 19n, now)), ["finalized", "finalized", true, 8]);
  assert.equal(await live.bye(), "final");
  assert.equal(await live.raw(), null);

  const settled = reads();
  t.mock.timers.tick(20_000);
  assert.equal(reads(), settled, "nothing polls a finished stream");
  const again = await stream();
  await again.raw();
  assert.equal((await again.status()).status, "finalized");
  assert.equal(await again.bye(), "final");
  assert.equal(await again.raw(), null);
});

test("an old read never moves an open stream backwards", { timeout: 60_000 }, async t => {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout"] });
  const current: { order: OrderRecord | null } = { order: null };
  const { store, orders, stream } = await host(t, { orders: { get: () => current.order } });
  drive(orders, "trade", SIGNATURE, ["sign", "send"]);
  const old = store.get("trade")!;
  orders.applyChainStatus("trade", chain("confirmed"), 19n, NOW * 1000 + 3);
  current.order = store.get("trade");
  const live = await stream();
  await live.raw();
  assert.equal((await live.status()).status, "confirmed");
  current.order = old;
  t.mock.timers.tick(500);
  orders.applyChainStatus("trade", chain("finalized"), 19n, NOW * 1000 + 4);
  current.order = store.get("trade");
  t.mock.timers.tick(500);
  assert.equal((await live.status()).status, "finalized");
  assert.equal(await live.bye(), "final");
});

test("both forms refuse every caller the order itself refuses, with the same answer", { timeout: 60_000 }, async t => {
  const { orders, ask, text, port } = await host(t);
  drive(orders, "trade", SIGNATURE, ["sign", "send"]);
  orders.register({ requestId: "nobody", lastValidBlockHeight: 20n, now: NOW * 1000 });
  const answer = async (accept: string | undefined, options: Parameters<typeof ask>[1]) => {
    const response = await ask(accept, options);
    const { error } = JSON.parse(await text(response)) as { error: { code: string; message: string } };
    return [response.statusCode, response.headers["content-type"], response.headers["cache-control"], error.code, error.message];
  };
  const unknown = await answer(undefined, { id: "missing" });
  assert.equal(unknown[0], 404);
  for (const accept of [STREAM, TRADE_STATUS_TYPE]) {
    assert.deepEqual(await answer(accept, { id: "missing" }), unknown);
    assert.deepEqual(await answer(accept, { key: other.key }), unknown, "another key cannot learn that the order exists");
    assert.deepEqual(await answer(accept, { id: "nobody" }), unknown);
    assert.equal((await answer(accept, { key: owner.key + "x" }))[0], 401);
    // Nothing can be submitted here: the route has no write method and takes no body.
    assert.equal((await answer(accept, { method: "POST", body: SIGNATURE }))[0], 405);
    assert.equal((await answer(accept, { body: SIGNATURE }))[0], 400);
  }
  const anonymous = await new Promise<IncomingMessage>((resolve, reject) => {
    request({ host: "127.0.0.1", port, path: "/orders/trade", headers: { accept: STREAM }, agent: false }, resolve).on("error", reject).end();
  });
  assert.equal(anonymous.statusCode, 401);
  await text(anonymous);

  const bare = await host(t, { orders: undefined as never });
  assert.equal((await bare.ask(STREAM)).statusCode, 501);
});

test("an open stream stops before it shows anything to a caller who lost access", { timeout: 60_000 }, async t => {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout"] });
  for (const lose of ["key", "binding", "order", "store"] as const) {
    const changed: { get?: (order: OrderRecord) => OrderRecord | null } = {};
    const box: { store?: FileOrderStore } = {};
    const { orders, store, keys, stream } = await host(t, { orders: { get: id => {
      const order = box.store!.get(id);
      return order !== null && changed.get ? changed.get(order) : order;
    } } });
    box.store = store;
    drive(orders, "trade", SIGNATURE, ["sign", "send"]);
    const live = await stream();
    await live.raw();
    assert.equal((await live.status()).status, "submitted");
    orders.applyChainStatus("trade", chain("finalized"), 19n, NOW * 1000 + 3);
    if (lose === "key") assert.equal(keys.revoke(owner.record.id), true);
    if (lose === "binding") changed.get = order => ({ ...order, principal: other.record.id });
    if (lose === "order") changed.get = () => null;
    if (lose === "store") changed.get = () => { throw new Error(PRIVATE); };
    t.mock.timers.tick(500);
    assert.equal(await live.bye(), "unavailable", lose);
    assert.equal(await live.raw(), null);
  }
});

test("a disconnected client leaves no poll and no taken place behind", { timeout: 60_000 }, async t => {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout"] });
  const { server, port, orders, ask, text, stream, reads } = await host(t);
  drive(orders, "trade", SIGNATURE, ["sign", "send"]);
  const sockets: Promise<void>[] = [];
  server.on("connection", (socket: Socket) => {
    sockets.push(new Promise(resolve => { socket.once("close", () => resolve()); }));
  });
  const fill = async () => {
    const open = [];
    for (let n = 0; n < 8; n += 1) open.push(await stream());
    const refused = await ask(STREAM);
    assert.equal(refused.statusCode, 429);
    assert.equal(refused.headers["retry-after"], "5");
    assert.equal(refused.headers["cache-control"], "no-store");
    assert.equal((JSON.parse(await text(refused)) as { error: { code: string } }).error.code, "rate_limited");
    return open;
  };
  const gone = async () => { await Promise.all(sockets.splice(0)); };

  const first = await fill();
  assert.equal((await ask(STREAM, { key: other.key })).statusCode, 404, "another key is judged on its own");
  for (const { response } of first) response.destroy();
  await gone();
  const idle = reads();
  t.mock.timers.tick(20_000);
  assert.equal(reads(), idle, "no timer survives its client");

  // Pipelined requests share one socket. Only the first one gets a stream; the others get a status and an end.
  const socket = connect(port, "127.0.0.1");
  const line = "GET /orders/trade HTTP/1.1\r\nhost: synthetic\r\naccept: " + STREAM + "\r\nauthorization: Bearer " + owner.key + "\r\n\r\n";
  const before = reads();
  socket.write(line.repeat(8));
  await new Promise<void>(resolve => socket.once("data", () => resolve()));
  assert.equal(reads(), before + 8, "all eight requests were dispatched");
  const beside = [];
  for (let n = 0; n < 7; n += 1) beside.push(await stream());
  assert.equal((await ask(STREAM)).statusCode, 429, "the pipelined requests hold one place, not eight");
  let answers = "";
  socket.setEncoding("utf8").on("data", (chunk: string) => { answers += chunk; });
  t.mock.timers.tick(25_000);
  while (answers.split("0\r\n\r\n").length < 9) await new Promise<void>(resolve => socket.once("data", () => resolve()));
  assert.equal(answers.match(/event: bye\ndata: \{"reason":"reconnect"\}/g)?.length, 8);
  socket.destroy();
  for (const { response } of beside) response.destroy();
  await gone();
  for (const { response } of await fill()) response.destroy();
});

test("stream places are bounded per key and per server, and are released once", () => {
  const open = new Map<string, number>();
  const taken = Array.from({ length: 512 }, (_, n) => takeStreamPlace(open, "key-" + Math.floor(n / 8)));
  assert.ok(taken.every(release => release !== null));
  assert.equal(takeStreamPlace(open, "key-new"), null, "the server is full");
  taken[0]!();
  taken[0]!();
  assert.equal(open.get("key-0"), 7);
  assert.equal(takeStreamPlace(open, "key-1"), null, "this key is full");
  assert.notEqual(takeStreamPlace(open, "key-new"), null);
  for (const release of taken) release!();
  assert.deepEqual([...open], [["key-new", 1]], "a key with no stream is forgotten");
});

test("a quiet stream ends before its deadline and resumes with a snapshot frame", { timeout: 60_000 }, async t => {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout"] });
  const { orders, stream } = await host(t);
  drive(orders, "trade", SIGNATURE, ["sign", "send"]);
  const live = await stream();
  await live.raw();
  await live.status();
  for (let second = 5; second < 25; second += 5) {
    t.mock.timers.tick(5_000);
    assert.equal(await live.raw(), ": keep-alive");
  }
  t.mock.timers.tick(5_000);
  const rest: string[] = [];
  for (let frame = await live.raw(); frame !== null; frame = await live.raw()) rest.push(frame);
  assert.equal(rest.pop(), "event: bye\ndata: " + JSON.stringify({ reason: "reconnect" }));
  assert.ok(rest.every(frame => frame === ": keep-alive"), String(rest));
  assert.equal(live.response.complete, true, "a planned end, not a cut connection");
  // What happened between two connections is in the first frame of the next one.
  orders.applyChainStatus("trade", chain("confirmed"), 19n, NOW * 1000 + 3);
  const resumed = await stream();
  await resumed.raw();
  assert.equal((await resumed.status()).status, "confirmed");
});

test("tighter host limits shorten the heartbeat and the stream age", { timeout: 60_000 }, async t => {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout"] });
  const { orders, stream } = await host(t, { httpLimits: { idleTimeoutMs: 3_000, headersTimeoutMs: 6_000, requestTimeoutMs: 6_000 } });
  drive(orders, "trade", SIGNATURE, []);
  const live = await stream();
  await live.raw();
  await live.status();
  t.mock.timers.tick(1_500);
  assert.equal(await live.raw(), ": keep-alive");
  t.mock.timers.tick(1_500);
  assert.equal(await live.raw(), ": keep-alive");
  t.mock.timers.tick(2_000);
  assert.equal(await live.raw(), ": keep-alive");
  assert.equal(await live.bye(), "reconnect");
});

test("a slow reader gets no backlog, only the newest status once it reads again", t => {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout"] });
  const written: string[] = [];
  const res = Object.assign(new EventEmitter(), {
    writableNeedDrain: false,
    writeHead() {}, write(chunk: string) { written.push(chunk); }, end(chunk: string) { written.push(chunk); res.emit("close"); },
  });
  let revision = 1;
  let released = 0;
  const status = (): TradeStatus => ({ requestId: "trade", status: "submitted", reason: "sent", message: "synthetic", final: false,
    signature: null, slot: null, updatedAt: 0, revision });
  streamTradeStatus({ res: res as unknown as ServerResponse, headers: {},
    first: status(), read: () => { revision += 1; return status(); }, closing: () => false,
    limits: resolveHttpLimits(), release: () => { released += 1; } });
  const revisions = () => written.splice(0).flatMap(chunk => /"revision":(\d+)/.exec(chunk)?.[1] ?? []);
  assert.deepEqual(revisions(), ["1"]);
  res.writableNeedDrain = true;
  t.mock.timers.tick(10_000);
  assert.deepEqual(written, [], "a full buffer gets neither a status nor a heartbeat");
  res.writableNeedDrain = false;
  t.mock.timers.tick(500);
  assert.deepEqual(revisions(), ["2"]);
  res.emit("close");
  assert.equal(released, 1);
  t.mock.timers.tick(20_000);
  assert.deepEqual(written, []);
});

test("a graceful shutdown ends an open stream without waiting", { timeout: 60_000 }, async t => {
  const { server, orders, stream } = await host(t);
  drive(orders, "trade", SIGNATURE, ["sign", "send"]);
  const live = await stream();
  await live.raw();
  await live.status();
  const closed = closeGracefully(server, { timeoutMs: 30_000 });
  assert.equal(await live.bye(), "reconnect");
  assert.equal((await closed).drained, true);
});

test("an open stream does not count as route latency", { timeout: 60_000 }, async t => {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout"] });
  let clock = 0;
  t.mock.method(performance, "now", () => clock);
  const logged: Record<string, unknown>[] = [];
  let finish = (_: number) => {};
  const recorded = new Promise<number>(resolve => { finish = resolve; });
  const { orders, stream } = await host(t, {
    logger: { log: (_level: unknown, event: unknown, fields: unknown) => { if (event === "request.end") logged.push(fields as Record<string, unknown>); } } as never,
    sink: record => finish(record.durationMs),
  });
  drive(orders, "trade", SIGNATURE, ["sign", "send"]);
  const live = await stream();
  await live.raw();
  await live.status();
  clock = 20_000;
  orders.applyChainStatus("trade", chain("finalized"), 19n, NOW * 1000 + 3);
  t.mock.timers.tick(500);
  assert.equal((await live.status()).status, "finalized");
  assert.equal(await recorded, 0);
  assert.equal(logged[0]?.durationMs, 20_000, "the log keeps the open time");
});
