import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { fetchUnlessQuiet, QUIET_MS } from "../src/quiet-fetch.js";

// SYNTHETIC. Invented answers from a server on this machine. No test measures how long anything takes.

const POOL = Symbol.for("undici.globalDispatcher.1");
type Pool = { dispatch(options: Record<string, unknown>, handler: object): boolean };
const pools = globalThis as unknown as Record<symbol, Pool | undefined>;

async function serve(t: TestContext, answer: (request: IncomingMessage, response: ServerResponse) => void): Promise<string> {
  const server = createServer((request, response) => { request.resume(); answer(request, response); });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => { server.closeAllConnections(); server.close(); });
  return "http://127.0.0.1:" + (server.address() as AddressInfo).port;
}

test("only fetch's two silence limits change, and every other option is passed on", async (t) => {
  const url = await serve(t, (request, response) => { response.end(JSON.stringify({ agent: request.headers["user-agent"] })); });
  await (await fetch(url)).text();
  const seen: Array<Record<string, unknown>> = [];
  const real = pools[POOL]!;
  t.after(() => { pools[POOL] = real; });
  pools[POOL] = { dispatch: (options, handler) => { seen.push(options); return real.dispatch(options, handler); } };
  const headers = { "user-agent": "synthetic-agent" };
  const plain = await (await fetch(url + "/a?b=1", { headers })).json();
  const bounded = await fetchUnlessQuiet(url + "/a?b=1", headers);
  assert.equal(bounded.status, 200);
  assert.deepEqual(await bounded.json(), plain);
  assert.deepEqual(plain, { agent: "synthetic-agent" });
  const [first, second] = seen;
  assert.equal(seen.length, 2);
  assert.deepEqual({ ...second }, { ...first, headersTimeout: 30_000, bodyTimeout: 30_000 });
});

test("a fetch without a pool to wrap keeps its own limits", async (t) => {
  const real = pools[POOL];
  t.after(() => { pools[POOL] = real; });
  const calls: unknown[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    calls.push([url, Object.keys(init), new Headers(init.headers).get("a")]);
    return Response.json({});
  });
  for (const pool of [undefined, {} as Pool]) {
    pools[POOL] = pool;
    await fetchUnlessQuiet("https://synthetic.invalid/", { a: "b" });
  }
  const plain = ["https://synthetic.invalid/", ["headers"], "b"];
  assert.deepEqual(calls, [plain, plain]);
});

test("the limits already hold for the first request of a process", async () => {
  // Node sets up the pool only when fetch is first used, so this needs a process that has not used it.
  const script = `
    const { fetchUnlessQuiet } = await import(${JSON.stringify(new URL("../src/quiet-fetch.js", import.meta.url).href)});
    globalThis.fetch = async (_, init) => { process.stdout.write(typeof init.dispatcher?.dispatch); };
    await fetchUnlessQuiet("https://synthetic.invalid/");`;
  const child = spawn(process.execPath, ["--input-type=module", "-e", script], { env: {}, stdio: ["ignore", "pipe", "inherit"] });
  let text = "";
  child.stdout.on("data", (chunk) => { text += chunk; });
  await once(child, "close");
  assert.equal(text, "function");
});

// The real commands in a child process, over real sockets. The hook sends every request to the local server and
// makes the quiet time short. A command that does not ask for the quiet time keeps fetch's five minutes and is killed.
const at = (path: string) => fileURLToPath(new URL(path, import.meta.url));
const MINT = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const hook = (origin: string) => "data:text/javascript;base64," + Buffer.from(`
  await fetch("data:,");
  const key = Symbol.for("undici.globalDispatcher.1");
  const real = globalThis[key];
  const short = (ms) => ms === ${QUIET_MS} ? 200 : ms;
  globalThis[key] = { dispatch: (options, handler) => real.dispatch({ ...options, origin: "${origin}",
    headersTimeout: short(options.headersTimeout), bodyTimeout: short(options.bodyTimeout) }, handler) };
`).toString("base64");

const servers: Record<string, { answer: (request: IncomingMessage, response: ServerResponse) => void; message: string }> = {
  "never answers": { answer: () => {}, message: "fetch failed" },
  "stops after the headers": { answer: (_, response) => { response.writeHead(200, { "content-length": "1000" }); response.flushHeaders(); }, message: "terminated" },
  "stops halfway": { answer: (_, response) => { response.writeHead(200, { "content-length": "1000" }); response.write('{"pairs":'); }, message: "terminated" },
  // For comparison: failures that never needed a limit end in the same words.
  "hangs up": { answer: (request) => { request.socket.destroy(); }, message: "fetch failed" },
  "hangs up halfway": { answer: (request, response) => { response.writeHead(200, { "content-length": "1000" }); response.write("{", () => { setImmediate(() => request.socket.destroy()); }); }, message: "terminated" },
};

test("each command ends on a silent server exactly as it ends on a failed request", async (t) => {
  const directory = mkdtempSync(join(tmpdir(), "bark-quiet-fetch-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const run = async (origin: string, args: string[]) => {
    const child = spawn(process.execPath, ["--import", hook(origin), ...args], { cwd: directory, env: {}, timeout: 60_000 });
    const text = { stdout: "", stderr: "" };
    child.stdout.on("data", (chunk) => { text.stdout += chunk; });
    child.stderr.on("data", (chunk) => { text.stderr += chunk; });
    const [status] = await once(child, "close") as [number | null];
    return { status, ...text };
  };
  for (const [name, { answer, message }] of Object.entries(servers)) {
    await t.test(name, async (t) => {
      const origin = await serve(t, answer);
      const [basis, lag, watchlist] = await Promise.all([
        run(origin, [at("../src/entry.js"), "basis", MINT, "--venues"]),
        run(origin, [at("../src/entry.js"), "lag", "--watch", "1", "--out", join(directory, "lag.jsonl")]),
        run(origin, [at("../../../../scripts/watchlist.mjs"), "--out", join(directory, "list.txt")]),
      ]);
      assert.deepEqual(basis, { status: 1, stdout: "", stderr: "venues: could not load pairs: " + message + "\n" });
      assert.deepEqual([lag.status, lag.stderr], [0, ""]);
      assert.match(lag.stdout, /no usable samples[^]*\n  fetch failures 1 \(not written as samples\)\n/);
      assert.deepEqual([watchlist.status, watchlist.stdout], [1, ""]);
      assert.match(watchlist.stderr, new RegExp("^TypeError: " + message + "$", "m"));
    });
  }
});
