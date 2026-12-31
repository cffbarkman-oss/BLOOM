// Synthetic requests over loopback sockets. A 429 is the last answer of its connection, and it arrives whole.
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { Agent, request, type IncomingHttpHeaders, type ServerResponse } from "node:http";
import { connect, type AddressInfo, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { LIMIT_POLICY_V1 } from "@bark/api";
import { FileEventStore } from "@bark/runner";
import { closeGracefully, createServer, type ServerOptions } from "../src/index.js";
import { credential, observed, projectId, quote, scoped, startLaunchpad } from "./fixtures/launchpad.synthetic.js";

const NOW = 1_700_000_000;
const WINDOW = 60;
const get = (path: string, ...headers: string[]) =>
  ["GET " + path + " HTTP/1.1", "host: synthetic", ...headers, "", ""].join("\r\n");
const HEALTH = get("/health");
const HEALTH_BUDGET = 600;
const MISSING = get("/missing");
const MISSING_BUDGET = LIMIT_POLICY_V1.unmatched.max;

interface Answer { readonly status: number; readonly headers: Record<string, string>; readonly body: string }

/** Every answer in the bytes of one connection. An answer that is cut short fails here. */
function parse(raw: string): Answer[] {
  const answers: Answer[] = [];
  for (let at = 0; at < raw.length;) {
    const end = raw.indexOf("\r\n\r\n", at);
    assert.notEqual(end, -1, "an answer ended inside its headers");
    const [first = "", ...lines] = raw.slice(at, end).split("\r\n");
    const status = /^HTTP\/1\.1 (\d{3}) /.exec(first)?.[1];
    assert.ok(status, "not an answer: " + first.slice(0, 40));
    const headers = Object.fromEntries(lines.map(line => {
      const colon = line.indexOf(":");
      return [line.slice(0, colon).toLowerCase(), line.slice(colon + 1).trim()];
    }));
    const length = Number(status === "204" ? 0 : headers["content-length"]);
    const body = raw.slice(end + 4, end + 4 + length);
    assert.equal(body.length, length, "an answer ended inside its body");
    answers.push({ status: Number(status), headers, body });
    at = end + 4 + length;
  }
  return answers;
}

function assertWhole429(answer: Answer | undefined, note = ""): void {
  assert.equal(answer?.status, 429, note);
  assert.equal(answer.headers.connection, "close", note);
  assert.match(answer.headers["retry-after"] ?? "", /^[1-9][0-9]*$/, note);
  assert.equal(answer.headers["ratelimit-remaining"], "0", note);
  assert.equal((JSON.parse(answer.body) as { error: { code: string } }).error.code, "rate_limited", note);
}

/**
 * A raw client. `allowHalfOpen` keeps its own side open after the server has ended its side.
 * `noDelay` sends each write at once. Otherwise the kernel can hold a small write back and hide a race in a test.
 */
function client(port: number, allowHalfOpen = false) {
  const socket = connect({ port, host: "127.0.0.1", allowHalfOpen, noDelay: true });
  const seen = { raw: "", ended: false, error: null as string | null };
  socket.setEncoding("latin1").on("data", (chunk: string) => { seen.raw += chunk; });
  socket.on("end", () => { seen.ended = true; });
  socket.on("error", (error: NodeJS.ErrnoException) => { seen.error = error.code ?? error.message; });
  const closed = new Promise<void>(resolve => { socket.once("close", () => resolve()); });
  return {
    socket, seen,
    /** Resolves once the kernel has taken every byte. It does not show that the server read them. */
    send: (bytes: string) => new Promise<void>((resolve, reject) => {
      socket.write(bytes, error => { if (error) reject(error); else resolve(); });
    }),
    async answers(count: number) {
      while ((seen.raw.match(/HTTP\/1\.1 \d/g)?.length ?? 0) < count) await once(socket, "data");
    },
    /** What the client got by the time its socket closed. A reset is not a clean close. */
    async cleanClose(note = ""): Promise<Answer[]> {
      await closed;
      assert.deepEqual([seen.ended, seen.error], [true, null], note);
      return parse(seen.raw);
    },
  };
}

async function host(t: TestContext, options: Partial<ServerOptions> = {}) {
  const dir = mkdtempSync(join(tmpdir(), "bark-synthetic-close-after-429-"));
  const clock = { now: NOW };
  const count = { parsed: 0, handled: 0 };
  const server = createServer({ store: new FileEventStore(join(dir, "events.synthetic.jsonl")), now: () => clock.now,
    logger: { log(_level, event) { if (event === "request.start") count.handled += 1; } }, ...options });
  server.on("request", () => { count.parsed += 1; });
  const sockets: Socket[] = [];
  const gone: Promise<unknown>[] = [];
  server.on("connection", (socket: Socket) => { sockets.push(socket); gone.push(once(socket, "close")); });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    server.closeAllConnections();
    if (server.listening) await new Promise<void>(resolve => { server.close(() => resolve()); });
    rmSync(dir, { recursive: true, force: true });
  });
  const { port } = server.address() as AddressInfo;
  return {
    server, port, clock, count, sockets,
    client: (allowHalfOpen?: boolean) => client(port, allowHalfOpen),
    inFlight: () => (server as unknown as { inFlight(): number }).inFlight(),
    /** Waits for the server's side of the newest connection, and checks that it read every byte sent. */
    async readAll(bytes: number, note = "") {
      await gone.at(-1);
      assert.equal(sockets.at(-1)?.bytesRead, bytes, note);
    },
    async spend(line: string, budget: number) {
      const spender = client(port);
      spender.socket.write(line.repeat(budget));
      await spender.answers(budget);
      spender.socket.end();
      const answers = await spender.cleanClose();
      assert.ok(answers.every(answer => answer.status !== 429), "the whole budget was admitted");
    },
  };
}

test("600 kept-alive health reads get 200, and 40 more each get a whole 429", { timeout: 60_000 }, async t => {
  const h = await host(t);
  const agent = new Agent({ keepAlive: true, maxSockets: 1 });
  t.after(() => agent.destroy());
  const read = () => new Promise<{ status: number | undefined; headers: IncomingHttpHeaders; body: string }>((resolve, reject) => {
    request({ host: "127.0.0.1", port: h.port, path: "/health", agent }, response => {
      let body = "";
      response.setEncoding("latin1").on("data", (chunk: string) => { body += chunk; });
      response.on("end", () => resolve({ status: response.statusCode, headers: response.headers, body }));
      response.on("error", reject);
    }).on("error", reject).end();
  });
  for (let n = 0; n < HEALTH_BUDGET; n += 1) {
    const { status, headers } = await read();
    assert.deepEqual([status, headers.connection], [200, "keep-alive"], "read " + n);
  }
  assert.equal(h.sockets.length, 1, "admitted reads share one connection");
  for (let n = 0; n < 40; n += 1) {
    const { status, headers, body } = await read();
    assert.equal(Number(headers["content-length"]), body.length);
    assertWhole429({ status: status ?? 0, headers: headers as Record<string, string>, body }, "read " + (HEALTH_BUDGET + n));
  }
  assert.equal(h.sockets.length, 40, "the first 429 ends the shared connection, and each later one its own");
});

test("5,000 queued health reads: 600 answers, one 429, then the connection closes", { timeout: 60_000 }, async t => {
  const h = await host(t);
  const c = h.client();
  c.socket.write(HEALTH.repeat(5_000));
  const answers = await c.cleanClose();
  assert.equal(answers.length, HEALTH_BUDGET + 1);
  assert.ok(answers.slice(0, -1).every(answer => answer.status === 200));
  assertWhole429(answers.at(-1));
  assert.equal(h.count.handled, HEALTH_BUDGET + 1, "nothing behind the 429 is handled");
  await h.readAll(HEALTH.length * 5_000);
  assert.ok(h.count.parsed < 5_000, "the rest of the queue is not even parsed");
});

test("50 requests queued while limited get one whole 429 and a clean close", { timeout: 60_000 }, async t => {
  // The view route answers later than it is called, so all 50 of its requests are under way before the first 429.
  for (const [line, budget, handled] of [[HEALTH, HEALTH_BUDGET, 1], [get("/v1/views/r1/discovery"), 60, 50]] as const) {
    const h = await host(t);
    await h.spend(line, budget);
    const before = h.count.handled;
    const c = h.client();
    c.socket.write(line.repeat(50));
    const answers = await c.cleanClose(line);
    assert.equal(answers.length, 1, line);
    assertWhole429(answers[0], line);
    assert.equal(h.count.handled - before, handled, line);
    // The 49 answers that were never sent must not hold up a shutdown.
    assert.equal((await closeGracefully(h.server, { timeoutMs: 3_000 })).drained, true, line);
    assert.equal(h.inFlight(), 0, line);
  }
});

test("an admitted answer keeps the connection and every kind of 429 closes it", { timeout: 60_000 }, async t => {
  const origin = "https://synthetic.example";
  const h = await host(t, { httpSecurity: { cors: { allowedOrigins: [origin], credentials: false } } });
  const preflight = HEALTH.replace("GET", "OPTIONS").replace("\r\n\r\n",
    "\r\norigin: " + origin + "\r\naccess-control-request-method: GET\r\n\r\n");
  for (const [line, budget, admitted] of [
    [MISSING, MISSING_BUDGET, 404], [get("/v1/views/r1/discovery"), 60, 401], [preflight, LIMIT_POLICY_V1.preflight.max, 204],
  ] as const) {
    h.clock.now += WINDOW;
    const c = h.client();
    c.socket.write(line.repeat(budget));
    await c.answers(budget);
    c.socket.write(line.repeat(3));
    const answers = await c.cleanClose(line);
    assert.equal(answers.length, budget + 1, line);
    for (const answer of answers.slice(0, -1)) assert.deepEqual([answer.status, answer.headers.connection], [admitted, "keep-alive"], line);
    assertWhole429(answers.at(-1), line);
  }
});

test("bytes behind a queued 429 cannot cut it off or get an answer", { timeout: 60_000 }, async t => {
  const h = await host(t);
  for (const [name, rest] of [
    ["half a request", "GET /hea"],
    ["no request", "\u0000synthetic\r\n\r\n"],
    ["headers over the limit", "GET /health HTTP/1.1\r\nhost: synthetic\r\nx-synthetic: " + "a".repeat(20_000) + "\r\n\r\n"],
    ["a request without a host", "GET /health HTTP/1.1\r\n\r\n"],
    ["two body lengths", get("/health", "content-length: 1", "transfer-encoding: chunked")],
  ] as const) {
    h.clock.now += WINDOW;
    const c = h.client();
    c.socket.write(MISSING.repeat(MISSING_BUDGET + 1) + rest);
    const answers = await c.cleanClose(name);
    assert.equal(answers.length, MISSING_BUDGET + 1, name);
    assertWhole429(answers.at(-1), name);
  }
});

test("input that arrives after the 429 is thrown away unparsed", { timeout: 60_000 }, async t => {
  const h = await host(t);
  const upload = "POST /missing HTTP/1.1\r\nhost: synthetic\r\ncontent-length: 60000\r\n\r\n";
  for (const [name, refused, rest] of [
    ["more requests", MISSING, HEALTH.repeat(40_000)],
    ["the body of the refused request", upload + "a".repeat(1_000), "a".repeat(59_000) + HEALTH],
  ] as const) {
    // The answers in front of the 429 fill the queue, so Node has stopped reading when it is written.
    const first = MISSING.repeat(MISSING_BUDGET) + refused;
    const c = h.client(true);
    c.socket.write(first);
    await once(c.socket, "end");
    const { parsed } = h.count;
    // The next window would admit these reads. Only the closed connection can refuse them.
    h.clock.now += WINDOW;
    await c.send(rest);
    c.socket.end();
    const answers = await c.cleanClose(name);
    assert.equal(answers.length, MISSING_BUDGET + 1, name);
    assertWhole429(answers.at(-1), name);
    await h.readAll(first.length + rest.length, name);
    assert.equal(h.count.parsed, parsed, name);
    // The refusal belongs to the old connection only.
    const next = h.client();
    next.socket.end(HEALTH);
    assert.deepEqual((await next.cleanClose(name)).map(answer => answer.status), [200], name);
  }
});

test("a client that sends 4 MB before it reads still gets the whole 429", { timeout: 60_000 }, async t => {
  const h = await host(t);
  await h.spend(MISSING, MISSING_BUDGET);
  const { parsed } = h.count;
  const c = h.client();
  c.socket.pause();
  const queued = Math.ceil(4_000_000 / MISSING.length);
  await c.send(MISSING.repeat(queued));
  c.socket.resume();
  const answers = await c.cleanClose();
  assert.equal(answers.length, 1);
  assertWhole429(answers[0]);
  await h.readAll(MISSING.length * queued);
  assert.ok(h.count.parsed - parsed < queued / 10, "the backlog was not parsed: " + (h.count.parsed - parsed));
});

test("a 429 waits behind an unfinished answer while later input is thrown away", { timeout: 60_000 }, async t => {
  let open = () => {};
  const gate = new Promise<void>(resolve => { open = resolve; });
  let called = () => {};
  const held = new Promise<void>(resolve => { called = resolve; });
  const harness = await startLaunchpad({ overridePorts: { async readDraft() { called(); await gate; return null; } } });
  t.after(async () => { harness.server.closeAllConnections(); await harness.close(); });
  const { port } = harness.server.address() as AddressInfo;
  const spender = client(port);
  spender.socket.write(MISSING.repeat(MISSING_BUDGET));
  await spender.answers(MISSING_BUDGET);
  spender.socket.end();
  let parsed = 0;
  harness.server.on("request", () => { parsed += 1; });
  let accepted: Socket | undefined;
  harness.server.on("connection", (socket: Socket) => { accepted = socket; });

  t.mock.timers.enable({ apis: ["setTimeout"] });
  const c = client(port);
  const first = get("/launchpad/projects/" + projectId + "?mode=paper", "authorization: Bearer " + credential) + MISSING.repeat(3);
  const rest = MISSING.repeat(40_000);
  c.socket.write(first);
  await held;
  while (parsed < 4) await once(harness.server, "request");
  await c.send(rest);
  while (accepted!.bytesRead < first.length + rest.length) await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual([parsed, c.seen.raw], [4, ""], "nothing more is parsed, and nothing overtakes the first answer");
  // The first answer takes almost all of its request timeout, and the connection waits for it.
  t.mock.timers.tick(29_999);
  open();
  const answers = await c.cleanClose();
  assert.deepEqual(answers.map(answer => answer.status), [404, 429]);
  assert.equal(answers[0]?.headers.connection, "keep-alive");
  assertWhole429(answers[1]);
});

test("a client that never closes loses the connection when the linger time ends", { timeout: 60_000 }, async t => {
  const h = await host(t);
  await h.spend(MISSING, MISSING_BUDGET);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const c = h.client(true);
  c.socket.write(MISSING);
  await once(c.socket, "end");
  const limited = h.sockets.at(-1)!;
  t.mock.timers.tick(4_999);
  assert.equal(limited.destroyed, false, "the client still has time to read");
  t.mock.timers.tick(1);
  assert.equal(limited.destroyed, true);
  assertWhole429(parse(c.seen.raw)[0]);
  c.socket.destroy();
});

test("a client that keeps sending but never reads is still cut off at a fixed time", { timeout: 60_000 }, async t => {
  // These answers are ready only after every request is read, so Node keeps reading the socket.
  // They do not fit in the kernel's buffers, so the 429 behind them never leaves the server.
  const large = { ...quote, id: "s".repeat(250_000) };
  const harness = await startLaunchpad({ overridePorts: { readQuote: context => scoped(context, observed(large)) } });
  t.after(async () => { harness.server.closeAllConnections(); await harness.close(); });
  const inFlight = () => (harness.server as unknown as { inFlight(): number }).inFlight();
  let limited: Socket | undefined;
  harness.server.on("connection", (socket: Socket) => { limited = socket; });
  const responses: ServerResponse[] = [];
  harness.server.on("request", (_request, response: ServerResponse) => { responses.push(response); });
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const c = client((harness.server.address() as AddressInfo).port);
  c.socket.pause();
  const queue = get("/launchpad/projects/" + projectId + "/quote?mode=paper", "authorization: Bearer " + credential).repeat(200);
  await c.send(queue);
  // Before the 429 is written, a stray byte is an ordinary parse error, and that ends the connection at once.
  while (!t.signal.aborted && !responses.some(response => response.statusCode === 429)) {
    await new Promise(resolve => setImmediate(resolve));
  }
  // The server reads one byte in each second of the mocked clock, up to the last one.
  for (let second = 1; second <= 35; second += 1) {
    await c.send("s");
    while (!t.signal.aborted && !limited?.destroyed && (limited?.bytesRead ?? 0) < queue.length + second) {
      await new Promise(resolve => setImmediate(resolve));
    }
    t.mock.timers.tick(second < 35 ? 1_000 : 999);
  }
  assert.equal(limited!.destroyed, false, "a slow answer and the linger time still fit");
  assert.ok(inFlight() > 1, "the answers still wait for the client");
  t.mock.timers.tick(1);
  assert.equal(limited!.destroyed, true);
  await once(limited!, "close");
  assert.equal(inFlight(), 0);
  c.socket.destroy();
});

test("without a 429, a parse error on a kept-alive connection still gets a 400", { timeout: 60_000 }, async t => {
  const h = await host(t);
  const c = h.client();
  c.socket.write(HEALTH);
  await c.answers(1);
  c.socket.write("synthetic\r\n\r\n");
  assert.deepEqual((await c.cleanClose()).map(answer => [answer.status, answer.headers.connection]), [[200, "keep-alive"], [400, "close"]]);
});
