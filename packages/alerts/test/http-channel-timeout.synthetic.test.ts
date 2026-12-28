import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test, type TestContext } from "node:test";
import type { AlertEvent, AlertRule } from "../src/alerts.js";
import { deliver, type Delivery, type DeliveryResult } from "../src/delivery.js";
import { type FetchLike, httpChannel, type HttpChannelOptions, webhookRequest } from "../src/network-channels.js";

// Synthetic and offline: the one real request goes to a server that this file starts on loopback.
const delivery: Delivery = { ruleId: "r1", mint: "Mint1", channels: ["webhook"], message: "BONK jumped 12%", at: 1_700_000_000_000 };
const TOKEN = "synthetic-token-0001";
const HOOK = "https://example.org/hooks/" + TOKEN;
/** Never reached: a test that waited for it would look like a hang. */
const LONG_MS = 60_000;

type Init = Parameters<FetchLike>[1];
type Answer = Awaited<ReturnType<FetchLike>>;

const answer = (status: number, body = ""): Answer => ({ status, text: async () => body });
const failure = (error: string): DeliveryResult => ({ channel: "webhook", ok: false, error });
const noAnswer = (ms: number) => failure("no response within " + ms + " ms; delivery is unconfirmed");
const noBody = (status: number, ms: number) => failure("HTTP " + status + ": the response body did not end within " + ms + " ms");
const send = (fetch: FetchLike, options: Partial<HttpChannelOptions> = {}) =>
  httpChannel("webhook", { url: HOOK, fetch, timeoutMs: LONG_MS, ...options }).send(delivery);
/** Lets every settled promise run its reactions; setImmediate is never mocked here. */
const turn = () => new Promise<void>(resolve => { setImmediate(resolve); });

/** The outcome of a running send, readable before and after a tick. */
function watch(pending: Promise<DeliveryResult>): () => DeliveryResult | "pending" | { threw: unknown } {
  let outcome: DeliveryResult | "pending" | { threw: unknown } = "pending";
  pending.then(result => { outcome = result; }, (threw: unknown) => { outcome = { threw }; });
  return () => outcome;
}

/** For every timer started from now on: its delay, and whether it was cleared. */
function watchTimers(t: TestContext) {
  const started = t.mock.method(globalThis, "setTimeout");
  const cleared = t.mock.method(globalThis, "clearTimeout");
  return () => {
    const stopped = cleared.mock.calls.map(call => call.arguments[0] as unknown);
    return started.mock.calls.map(call => [call.arguments[1], stopped.includes(call.result)]);
  };
}

/** Runs one step under another deployment profile, then puts the old one back. */
async function underProfile<T>(profile: string, run: () => Promise<T>): Promise<T> {
  const overrides = { BARK_FRONTIER_PROFILE: profile };
  const before = Object.keys(overrides).map(name => [name, process.env[name]] as const);
  Object.assign(process.env, overrides);
  try { return await run(); } finally {
    for (const [name, value] of before) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
}

test("a fetch that never settles and ignores the signal ends exactly at the deadline", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let init: Init | undefined;
  const outcome = watch(send((_url, given) => { init = given; return new Promise<Answer>(() => {}); }, { timeoutMs: 250 }));
  t.mock.timers.tick(249);
  await turn();
  assert.equal(outcome(), "pending");
  assert.equal(init?.signal?.aborted, false);
  t.mock.timers.tick(1);
  await turn();
  assert.deepEqual(outcome(), noAnswer(250));
  assert.equal(init?.signal?.aborted, true, "the transport is told to stop");
});

test("a fetch that honours the signal gives the same result", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let reason: unknown;
  const outcome = watch(send((url, init) => new Promise<Answer>((_resolve, reject) => {
    init.signal!.addEventListener("abort", () => { reason = init.signal!.reason; reject(new Error("aborted " + url)); });
  }), { timeoutMs: 250 }));
  t.mock.timers.tick(250);
  await turn();
  assert.equal((reason as Error).name, "AbortError");
  assert.deepEqual(outcome(), noAnswer(250));
});

test("a failure body that never ends stops at the deadline and keeps the status", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const honours of [false, true]) {
    let reading = 0;
    const outcome = watch(send(async (_url, init) => ({
      status: 503,
      text: () => new Promise<string>((_resolve, reject) => {
        reading++;
        if (honours) init.signal!.addEventListener("abort", () => { reject(new Error("terminated")); });
      }),
    }), { timeoutMs: 250 }));
    await turn();
    assert.equal(reading, 1, "the send waits for the body");
    t.mock.timers.tick(249);
    await turn();
    assert.equal(outcome(), "pending");
    t.mock.timers.tick(1);
    await turn();
    assert.deepEqual(outcome(), noBody(503, 250), "honours the signal: " + honours);
  }
});

test("the request and the body share one deadline", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let respond!: (response: Answer) => void;
  const outcome = watch(send(() => new Promise<Answer>(resolve => { respond = resolve; }), { timeoutMs: 100 }));
  t.mock.timers.tick(60);
  respond({ status: 500, text: () => new Promise<string>(() => {}) });
  await turn();
  t.mock.timers.tick(39);
  await turn();
  assert.equal(outcome(), "pending");
  t.mock.timers.tick(1);
  await turn();
  assert.deepEqual(outcome(), noBody(500, 100));
});

test("a hung channel costs only its own alert", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const posted: string[] = [];
  const channels = [
    httpChannel("webhook", { url: HOOK, fetch: () => new Promise<Answer>(() => {}), timeoutMs: 250 }),
    httpChannel("discord", { url: "https://example.org/second", fetch: async url => { posted.push(url); return answer(204); } }),
  ];
  const rule: AlertRule = { id: "r1", source: { kind: "token", mint: "Mint1" }, channels: ["webhook", "discord"] };
  const event: AlertEvent = { mint: "Mint1", quoteSize: 1n, at: 1_700_000_000 };
  const pending = deliver({ fire: true }, rule, event, channels);
  await turn();
  assert.deepEqual(posted, []);
  t.mock.timers.tick(250);
  const outcome = await pending;
  assert.deepEqual(posted, ["https://example.org/second"]);
  assert.deepEqual(outcome, { attempted: true, sent: 1, failed: 1, results: [noAnswer(250), { channel: "discord", ok: true, error: null }] });
});

test("no timer outlives a send, whatever its outcome", async t => {
  const timers = watchTimers(t);
  const cases: [string, FetchLike, DeliveryResult][] = [
    ["success", async () => answer(204), { channel: "webhook", ok: true, error: null }],
    ["refused with text", async () => answer(403, "blocked"), failure("HTTP 403: blocked")],
    ["rejected", async () => { throw new Error("ECONNREFUSED"); }, failure("ECONNREFUSED")],
    ["thrown at once", () => { throw new Error("no transport"); }, failure("no transport")],
    ["body lost", async () => ({ status: 500, text: async () => { throw new Error("terminated"); } }), failure("terminated")],
  ];
  for (const [label, fetch, expected] of cases) {
    let signal: AbortSignal | undefined;
    assert.deepEqual(await send((url, init) => { signal = init.signal; return fetch(url, init); }), expected, label);
    assert.equal(signal?.aborted, false, label);
  }
  assert.deepEqual(timers(), cases.map(() => [LONG_MS, true]));
  // A body that cannot be serialized fails inside the bounded part as well.
  const circular: { self?: unknown } = {};
  circular.self = circular;
  const unsent = await send(async () => answer(204), { build: () => ({ url: HOOK, body: circular }) });
  assert.equal(unsent.ok, false);
  assert.match(unsent.error!, /circular/);
  assert.deepEqual(timers().at(-1), [LONG_MS, true]);
});

test("the timer is also cleared after a timeout of either stage", async t => {
  const timers = watchTimers(t);
  assert.deepEqual(await send(() => new Promise<Answer>(() => {}), { timeoutMs: 5 }), noAnswer(5));
  assert.deepEqual(await send(async () => ({ status: 500, text: () => new Promise<string>(() => {}) }), { timeoutMs: 6 }), noBody(500, 6));
  assert.deepEqual(timers(), [[5, true], [6, true]]);
});

test("an answer or a failure after the deadline changes nothing and is never unhandled", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const unhandled: unknown[] = [];
  const listener = (reason: unknown) => { unhandled.push(reason); };
  process.on("unhandledRejection", listener);
  t.after(() => { process.off("unhandledRejection", listener); });
  const late: ((settle: { resolve: (value: Answer) => void; reject: (reason: Error) => void }) => void)[] = [
    ({ resolve }) => { resolve(answer(204)); },
    ({ resolve }) => { resolve({ status: 500, text: async () => { throw new Error("late body"); } }); },
    ({ reject }) => { reject(new Error("late failure")); },
  ];
  for (const finish of late) {
    let settle!: Parameters<typeof finish>[0];
    const outcome = watch(send(() => new Promise<Answer>((resolve, reject) => { settle = { resolve, reject }; }), { timeoutMs: 250 }));
    t.mock.timers.tick(250);
    await turn();
    finish(settle);
    await turn();
    assert.deepEqual(outcome(), noAnswer(250));
  }
  assert.deepEqual(unhandled, []);
});

test("the default deadline is ten seconds, also for an explicit undefined", async t => {
  const timers = watchTimers(t);
  const fetch: FetchLike = async () => answer(204);
  assert.equal((await httpChannel("webhook", { url: HOOK, fetch }).send(delivery)).ok, true);
  assert.equal((await send(fetch, { timeoutMs: undefined })).ok, true);
  assert.deepEqual(timers(), [[10_000, true], [10_000, true]]);
});

test("a deadline that no timer can keep is refused when the channel is made", async t => {
  const fetch: FetchLike = async () => answer(204);
  for (const timeoutMs of [Number.NaN, Infinity, -Infinity, 0, -0, -1, 2 ** 31, Number.MAX_VALUE, "5000", null, 5_000n, {}]) {
    assert.throws(() => httpChannel("webhook", { url: HOOK, fetch, timeoutMs: timeoutMs as number }),
      { name: "RangeError", message: "timeoutMs must be a positive number of milliseconds, at most 2147483647" }, String(timeoutMs));
  }
  const timers = watchTimers(t);
  for (const timeoutMs of [0.5, 1, 2 ** 31 - 1]) assert.equal((await send(fetch, { timeoutMs })).ok, true);
  assert.deepEqual(timers(), [[0.5, true], [1, true], [2 ** 31 - 1, true]]);
});

test("every send asks the transport to refuse redirects and passes a fresh signal", async () => {
  const seen: { url: string; init: Init }[] = [];
  const channel = httpChannel("webhook", { url: "", build: item => webhookRequest(HOOK, item), fetch: async (url, init) => { seen.push({ url, init }); return answer(204); } });
  await channel.send(delivery);
  await channel.send(delivery);
  for (const { url, init } of seen) {
    const { signal, body, ...rest } = init;
    assert.equal(url, HOOK);
    assert.deepEqual(rest, { method: "POST", headers: { "content-type": "application/json" }, redirect: "error" });
    assert.deepEqual(JSON.parse(body), { ruleId: "r1", mint: "Mint1", message: delivery.message, at: delivery.at, channels: ["webhook"] });
    assert.ok(signal instanceof AbortSignal);
  }
  assert.equal(seen.length, 2);
  assert.notEqual(seen[0]!.init.signal, seen[1]!.init.signal);
});

test("the platform fetch fits the transport type and posts nothing to a redirect target", async t => {
  const hits: string[] = [];
  const server = createServer((request, response) => {
    hits.push(request.method + " " + request.url);
    request.resume();
    if (request.url === "/moved") response.writeHead(204).end();
    else response.writeHead(307, { location: "/moved" }).end();
  });
  t.after(() => { server.closeAllConnections(); server.close(); });
  await new Promise<void>(resolve => { server.listen(0, "127.0.0.1", resolve); });
  const origin = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
  const platform: FetchLike = fetch;
  assert.deepEqual(await send(platform, { url: origin + "/hook" }), failure("fetch failed"));
  assert.deepEqual(hits, ["POST /hook"]);
  assert.deepEqual(await send(platform, { url: origin + "/moved" }), { channel: "webhook", ok: true, error: null });
});

test("an error that quotes the webhook URL comes back without it", async () => {
  const marker = "[redacted URL]";
  const query = "https://example.org/hooks/in?key=" + TOKEN;
  const cases: [label: string, url: string, text: string, expected: string][] = [
    ["whole URL", HOOK, "Failed to parse URL from " + HOOK, "Failed to parse URL from " + marker],
    ["every repeat", HOOK, Array(6).fill(HOOK).join(" "), Array(6).fill(marker).join(" ")],
    ["normalized spelling", "HTTPS://EXAMPLE.org:443/a/../hooks/" + TOKEN, "request to " + HOOK + " failed", "request to " + marker + " failed"],
    ["raw spelling", " " + HOOK + "\n", "bad URL ' " + HOOK + "\n'", "bad URL '" + marker + "'"],
    ["path only", HOOK, "Cannot POST /hooks/" + TOKEN, "Cannot POST " + marker],
    ["path and query", query, "Route POST:/hooks/in?key=" + TOKEN + " not found", "Route POST:" + marker + " not found"],
    ["path without its query", "https://example.org/in/a1b2c3?wait=true", "Cannot POST /in/a1b2c3", "Cannot POST " + marker],
    ["fragment", "https://example.org/in#" + TOKEN, "unused part " + TOKEN, "unused part " + marker],
    ["query value only", query, "unknown key " + TOKEN, "unknown key " + marker],
    ["no leading slash", HOOK, "The route hooks/" + TOKEN + " is unknown", "The route hooks/" + marker + " is unknown"],
    ["JSON slashes", HOOK, "{\"at\":\"https:\\/\\/example.org\\/hooks\\/" + TOKEN + "\"}", "{\"at\":\"https:\\/\\/example.org\\/hooks\\/" + marker + "\"}"],
    ["percent-encoded text", HOOK, "next=" + encodeURIComponent(HOOK), "next=https%3A%2F%2Fexample.org%2Fhooks%2F" + marker],
    ["percent-encoded URL", "https://example.org/bot42%3A" + TOKEN + "/send", "no bot42:" + TOKEN, "no bot42:" + marker],
    ["credentials", "https://user:" + TOKEN + "@example.org/", "bad login user:" + TOKEN, "bad login user:" + marker],
    ["not a URL", "example.org/hooks/" + TOKEN, "Failed to parse URL from example.org/hooks/" + TOKEN, "Failed to parse URL from " + marker],
  ];
  for (const [label, url, text, expected] of cases) {
    assert.deepEqual(await send(async () => { throw new Error(text); }, { url }), failure(expected), label + ", thrown");
    assert.deepEqual(await send(async () => { throw text; }, { url }), failure(expected), label + ", thrown as a string");
    assert.deepEqual(await send(async () => answer(404, text), { url }), failure("HTTP 404: " + expected), label + ", answered");
    assert.deepEqual(await send(async () => { throw new Error(text); }, { url: "", build: () => ({ url, body: null }) }),
      failure(expected), label + ", built URL");
  }
});

test("the trim to 200 characters cannot leave part of the token", async () => {
  for (let lead = 150; lead <= 210; lead++) {
    const result = await send(async () => answer(404, "x".repeat(lead) + " " + HOOK + " " + "y".repeat(50)));
    assert.ok(result.error!.length <= "HTTP 404: ".length + 200);
    assert.doesNotMatch(result.error!, /example|hooks|synthetic/, "lead " + lead);
  }
});

test("a failing builder cannot leak the configured URL or make the send throw", async t => {
  const timers = watchTimers(t);
  let fetched = 0;
  const fetch: FetchLike = async () => { fetched++; return answer(204); };
  assert.deepEqual(await send(fetch, { build: () => { throw new Error("cannot use " + HOOK); } }), failure("cannot use [redacted URL]"));
  const empty = await send(fetch, { url: undefined as unknown as string, build: () => undefined as never });
  assert.equal(empty.ok, false);
  assert.match(empty.error!, /undefined/, "the reason is kept when there is no URL to remove");
  assert.equal(fetched, 0);
  assert.deepEqual(timers(), []);
});

test("ordinary failure text is unchanged, also beside short path names", async () => {
  const page = "<html><h1>blocked</h1><p>see https://help.example.org/hook</p></html>";
  for (const url of [HOOK, "https://example.org/h", "https://example.org/p", "https://example.org"]) {
    assert.deepEqual(await send(async () => answer(403, "blocked"), { url }), failure("HTTP 403: blocked"));
    assert.deepEqual(await send(async () => { throw new Error("ECONNREFUSED"); }, { url }), failure("ECONNREFUSED"));
    assert.deepEqual(await send(async () => answer(403, page), { url }), failure("HTTP 403: " + page));
  }
  assert.deepEqual(await send(async () => ({ status: 500, text: async () => 7 as unknown as string })), failure("message text must be a string"));
});

test("a Q05 refusal still comes before any payload, timer or request", async t => {
  const timers = watchTimers(t);
  let touched = 0;
  const options: HttpChannelOptions = {
    url: HOOK, timeoutMs: 5,
    build: () => { touched++; return { url: HOOK, body: null }; },
    fetch: async () => { touched++; return answer(204); },
  };
  for (const profile of ["devnet", "production", ""]) {
    assert.deepEqual(await underProfile(profile, () => httpChannel("webhook", options).send(delivery)), failure("compliance-pending (Q05)"), profile);
  }
  assert.deepEqual({ touched, timers: timers() }, { touched: 0, timers: [] });
  assert.equal((await underProfile("test", () => httpChannel("webhook", options).send(delivery))).ok, true);
  assert.equal(touched, 2, "the same channel does send under the test profile");
});
