import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { runInNewContext } from "node:vm";
import { ApiClientError, BarkApiClient, type FetchTransport } from "../src/index.js";

const origin = "http://synthetic.invalid";
const secret = "synthetic-private-detail";
const shortMs = 5;
/** Never reached: a test that waits for it would look like a hang. */
const longMs = 60_000;
const room = { params: { roomId: "synthetic-room" } } as const;
const denied = { eligible: false, reason: "eligibility-unknown" } as const;
const jsonHeaders = { "content-type": "application/json", "cache-control": "no-store" };

const read = (client: BarkApiClient) => client.request("GET /social/rooms/:roomId/eligibility", room);
const answering = (body: BodyInit | null, init: ResponseInit = {}, timeoutMs = longMs) =>
  new BarkApiClient(origin, async () => new Response(body, { status: 200, headers: jsonHeaders, ...init }), timeoutMs);
const turn = () => new Promise<void>(resolve => { setImmediate(resolve); });

/** The whole public error: nothing of the response, the URL or the transport's failure. */
const failed = (status: number, code: "transport-failure" | "invalid-response") => (error: unknown) => {
  assert.ok(error instanceof ApiClientError);
  assert.deepEqual({ status: error.status, code: error.code, requestId: error.requestId, message: error.message, cause: error.cause },
    { status, code, requestId: null, message: "Bark API request failed: " + code, cause: undefined });
  assert.equal(error.kind, code === "transport-failure" ? "unavailable" : "invalid-response");
  return true;
};

/** Sends its text, then neither ends nor fails. */
const stalled = (text: string) => new ReadableStream<Uint8Array>({
  start(controller) { if (text) controller.enqueue(new TextEncoder().encode(text)); },
});
/** Sends its text, then fails with the given reason. */
const broken = (text: string, reason: unknown) => {
  let sent = false;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (sent || !text) controller.error(reason);
      else { sent = true; controller.enqueue(new TextEncoder().encode(text)); }
    },
  });
};

/** Every timer of exactly this length that was started, and whether it was cleared. */
function watchTimers(t: TestContext, delayMs: number) {
  const started = t.mock.method(globalThis, "setTimeout");
  const cleared = t.mock.method(globalThis, "clearTimeout");
  return () => {
    const stopped = new Set<unknown>(cleared.mock.calls.map(call => call.arguments[0]));
    return started.mock.calls.filter(call => call.arguments[1] === delayMs).map(call => stopped.has(call.result));
  };
}
function watchRejections(t: TestContext) {
  const unhandled: unknown[] = [];
  const listener = (reason: unknown) => { unhandled.push(reason); };
  process.on("unhandledRejection", listener);
  t.after(() => { process.off("unhandledRejection", listener); });
  return unhandled;
}

test("a transport that never settles and ignores the signal still ends at the deadline", async () => {
  let signal: AbortSignal | null | undefined;
  const client = new BarkApiClient(origin, (_url, init) => {
    signal = init?.signal;
    return new Promise<Response>(() => {});
  }, shortMs);
  await assert.rejects(read(client), failed(0, "transport-failure"));
  assert.ok(signal instanceof AbortSignal);
  assert.equal(signal.aborted, true);
});

test("a transport that honours the signal reports the same failure", async () => {
  let abortedWith: unknown;
  const client = new BarkApiClient(origin, (_url, init) => new Promise<Response>((_resolve, reject) => {
    const signal = init!.signal!;
    signal.addEventListener("abort", () => { abortedWith = signal.reason; reject(signal.reason); });
  }), shortMs);
  await assert.rejects(read(client), failed(0, "transport-failure"));
  assert.equal((abortedWith as Error).name, "AbortError");
});

test("a transport that throws at once or rejects is a failure before the headers", async t => {
  const timers = watchTimers(t, longMs);
  const failures: FetchTransport[] = [
    () => { throw new Error(secret); },
    async () => { throw new SyntaxError(secret); },
    () => Promise.reject(null),
  ];
  for (const transport of failures) {
    await assert.rejects(read(new BarkApiClient(origin, transport, longMs)), failed(0, "transport-failure"));
  }
  assert.deepEqual(timers(), failures.map(() => true));
});

test("a body that never ends is a transport failure with the received status", async () => {
  for (const text of ["", '{"eligible":', JSON.stringify(denied)]) {
    await assert.rejects(read(answering(stalled(text), {}, shortMs)), failed(200, "transport-failure"), JSON.stringify(text));
  }
  await assert.rejects(read(answering(stalled('{"error":'), { status: 404 }, shortMs)), failed(404, "transport-failure"));
  const text = answering(stalled("synthetic_metric 1\n"),
    { headers: { ...jsonHeaders, "content-type": "text/plain; version=0.0.4; charset=utf-8" } }, shortMs);
  await assert.rejects(text.request("GET /metrics", {}), failed(200, "transport-failure"));
});

test("a body that the signal interrupts is not blamed on the server contract", async () => {
  const client = new BarkApiClient(origin, async (_url, init) => new Response(new ReadableStream({
    start(controller) { init!.signal!.addEventListener("abort", () => { controller.error(init!.signal!.reason); }); },
  }), { headers: jsonHeaders }), shortMs);
  await assert.rejects(read(client), failed(200, "transport-failure"));
});

test("a connection lost while reading the body is a transport failure", async () => {
  for (const reason of [new TypeError(secret), new Error(secret), secret, null, undefined]) {
    for (const text of ["", '{"eligible":', JSON.stringify(denied)]) {
      await assert.rejects(read(answering(broken(text, reason))), failed(200, "transport-failure"), String(reason) + text);
    }
  }
  await assert.rejects(read(answering(broken('{"error":', new TypeError(secret)), { status: 500 })), failed(500, "transport-failure"));
});

test("a complete body that is not JSON stays an invalid response", async () => {
  for (const text of ["", " ", "{", '{"eligible":false,}', "<html>" + secret + "</html>", JSON.stringify(denied) + "x"]) {
    await assert.rejects(read(answering(text)), failed(200, "invalid-response"), JSON.stringify(text));
  }
  await assert.rejects(read(answering("not json", { status: 404 })), failed(404, "invalid-response"));
});

test("a syntax error from another realm is recognised by its name", async () => {
  const foreign: unknown = runInNewContext('new SyntaxError("synthetic")');
  assert.equal(foreign instanceof SyntaxError, false);
  const response = new Response("{}", { headers: jsonHeaders });
  response.json = () => Promise.reject(foreign);
  await assert.rejects(read(new BarkApiClient(origin, async () => response, longMs)), failed(200, "invalid-response"));
});

test("a response refused unread has its body cancelled", async t => {
  const timers = watchTimers(t, longMs);
  const refusals: [string, ResponseInit][] = [
    ["undeclared status", { status: 418 }],
    ["undeclared media type", { headers: { ...jsonHeaders, "content-type": "text/html" } }],
    ["no media type", { headers: { "cache-control": "no-store" } }],
    ["missing required header", { headers: { "content-type": "application/json" } }],
    ["header outside its schema", { headers: { ...jsonHeaders, "cache-control": "public" } }],
  ];
  // A cancel may succeed, fail or hang; the refusal is the same and does not wait for it.
  const cancels: (() => void | Promise<void>)[] = [
    () => {}, () => { throw new Error(secret); }, () => Promise.reject(new Error(secret)), () => new Promise<void>(() => {}),
  ];
  const unhandled = watchRejections(t);
  for (const [label, init] of refusals) {
    for (const outcome of cancels) {
      let cancelled = 0;
      const body = new ReadableStream({ cancel() { cancelled++; return outcome(); } });
      await assert.rejects(read(answering(body, init)), failed(init.status ?? 200, "invalid-response"), label);
      assert.equal(cancelled, 1, label);
    }
    await assert.rejects(read(answering(null, init)), failed(init.status ?? 200, "invalid-response"), label + " without a body");
  }
  await turn();
  assert.deepEqual(unhandled, []);
  assert.deepEqual(timers(), Array.from({ length: refusals.length * (cancels.length + 1) }, () => true));
});

test("a fast success returns the body and leaves no timer running", async t => {
  const timers = watchTimers(t, longMs);
  let signal: AbortSignal | null | undefined;
  const client = new BarkApiClient(origin, async (_url, init) => {
    signal = init?.signal;
    return new Response(JSON.stringify(denied), { headers: jsonHeaders });
  }, longMs);
  assert.deepEqual(await read(client), denied);
  assert.deepEqual(timers(), [true]);
  assert.equal(signal?.aborted, false);
});

test("the timer is also cleared after a typed API error and each body failure", async t => {
  const timers = watchTimers(t, longMs);
  const notFound = { error: { code: "not_found", message: "record not found", requestId: "synthetic-id" } };
  await assert.rejects(read(answering(JSON.stringify(notFound), { status: 404 })), (error: unknown) =>
    error instanceof ApiClientError && error.status === 404 && error.code === "not_found" && error.requestId === "synthetic-id");
  await assert.rejects(read(answering("{")), failed(200, "invalid-response"));
  await assert.rejects(read(answering("{}")), failed(200, "invalid-response"));
  await assert.rejects(read(answering(broken("", new Error(secret)))), failed(200, "transport-failure"));
  assert.deepEqual(timers(), [true, true, true, true]);
});

test("the headers and the body share one deadline", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let deliver!: (response: Response) => void;
  const client = new BarkApiClient(origin, () => new Promise<Response>(resolve => { deliver = resolve; }), 100);
  let outcome: unknown = "pending";
  const request = read(client).then(value => { outcome = value; }, (error: unknown) => { outcome = error; });
  t.mock.timers.tick(60);
  deliver(new Response(stalled("{"), { headers: jsonHeaders }));
  await turn();
  t.mock.timers.tick(39);
  await turn();
  assert.equal(outcome, "pending");
  t.mock.timers.tick(1);
  await request;
  failed(200, "transport-failure")(outcome);
});

test("a rejection that loses the race never becomes unhandled", async t => {
  const unhandled = watchRejections(t);
  let rejectFetch!: (reason: Error) => void;
  await assert.rejects(read(new BarkApiClient(origin,
    () => new Promise<Response>((_resolve, reject) => { rejectFetch = reject; }), shortMs)), failed(0, "transport-failure"));
  let body!: ReadableStreamDefaultController;
  await assert.rejects(read(answering(new ReadableStream({ start(controller) { body = controller; } }), {}, shortMs)),
    failed(200, "transport-failure"));
  rejectFetch(new Error(secret));
  body.error(new Error(secret));
  await turn();
  assert.deepEqual(unhandled, []);
});

test("a response that arrives after the deadline is cancelled unread", async t => {
  const unhandled = watchRejections(t);
  let deliver!: (response: Response) => void;
  await assert.rejects(read(new BarkApiClient(origin,
    () => new Promise<Response>(resolve => { deliver = resolve; }), shortMs)), failed(0, "transport-failure"));
  let cancelled = 0;
  deliver(new Response(new ReadableStream({ cancel() { cancelled++; throw new Error(secret); } }), { headers: jsonHeaders }));
  await turn();
  assert.equal(cancelled, 1);
  assert.deepEqual(unhandled, []);
});

test("the default deadline is fifteen seconds", async t => {
  const timers = watchTimers(t, 15_000);
  const client = new BarkApiClient(origin, async () => new Response(JSON.stringify(denied), { headers: jsonHeaders }));
  assert.deepEqual(await read(client), denied);
  assert.deepEqual(timers(), [true]);
});

test("the constructor refuses a timeout that no timer can honour", async () => {
  const transport: FetchTransport = async () => new Response(JSON.stringify(denied), { headers: jsonHeaders });
  for (const timeoutMs of [NaN, Infinity, -Infinity, 0, -0, -1, 2 ** 31, Number.MAX_VALUE, "5000", null, 5000n]) {
    assert.throws(() => new BarkApiClient(origin, transport, timeoutMs as number),
      { name: "TypeError", message: "expected a positive timeout in milliseconds" }, String(timeoutMs));
  }
  assert.deepEqual(await read(new BarkApiClient(origin, transport, 2 ** 31 - 1)), denied);
});

test("a lone surrogate in a path parameter is refused before any request or timer", async t => {
  const timers = watchTimers(t, longMs);
  const urls: string[] = [];
  const client = new BarkApiClient(origin, async url => {
    urls.push(String(url));
    return new Response(JSON.stringify(denied), { headers: jsonHeaders });
  }, longMs);
  for (const roomId of ["\ud800", "\udc00", "room-\ud83d", "\udc36\ud83d", "a\udfffb"]) {
    await assert.rejects(client.request("GET /social/rooms/:roomId/eligibility", { params: { roomId } }),
      { name: "TypeError", message: "invalid path parameter" }, JSON.stringify(roomId));
  }
  assert.deepEqual({ urls, timers: timers() }, { urls: [], timers: [] });
  await client.request("GET /social/rooms/:roomId/eligibility", { params: { roomId: "\ud83d\udc36" } });
  assert.deepEqual(urls, [origin + "/social/rooms/%F0%9F%90%B6/eligibility"]);
});
