import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { test } from "node:test";
import {
  createWebhookTransport, isPublicWebhookAddress, resolveWebhookTarget, validateWebhookUrl,
  type WebhookRequest,
} from "../src/transport.js";

const synthetic = true as const;
const request = (url: string): WebhookRequest => ({
  url, body: JSON.stringify({ synthetic }), headers: { "x-bark-signature": "synthetic-signature", "idempotency-key": "synthetic-delivery" },
});

test("synthetic SSRF policy rejects non-public IPv4 and IPv6 address classes offline", () => {
  for (const address of [
    "0.0.0.0", "10.0.0.1", "100.64.0.1", "127.0.0.1", "169.254.0.1", "172.16.0.1",
    "192.0.0.1", "192.0.2.1", "192.168.0.1", "198.18.0.1", "198.51.100.1",
    "203.0.113.1", "224.0.0.1", "255.255.255.255", "168.63.129.16",
    "::", "::1", "::ffff:8.8.8.8", "::ffff:192.0.2.1", "fc00::1", "fe80::1", "fe80::1%eth0", "ff02::1",
    "2001:db8::1", "2002::1", "3fff::1", "not-an-ip",
  ]) {
    assert.equal(isPublicWebhookAddress(address), false, address);
  }
  // Pure classification samples; no connection or lookup is attempted.
  for (const address of ["8.8.8.8", "2606:4700::1111"]) assert.equal(isPublicWebhookAddress(address), true, address);
});

test("synthetic URL policy: HTTPS and loopback test exception", () => {
  assert.equal(validateWebhookUrl("https://receiver.example.com/events").href, "https://receiver.example.com/events");
  assert.equal(validateWebhookUrl("http://127.0.0.1:12345/events", true).hostname, "127.0.0.1");
  assert.equal(validateWebhookUrl("http://[::1]:12345/events", true).hostname, "[::1]");
  for (const url of [
    "http://receiver.example.com/events", "https://localhost/events", "https://user@receiver.example.com/events",
    "https://receiver.example.com/events#fragment", "https://receiver.example.com/events#",
    "https://127.0.0.1/events", "https://[::1]/events", "https://receiver.example.com./events",
    "http://127.0.0.1:12345/events", "http://192.168.0.1/events",
  ]) assert.throws(() => validateWebhookUrl(url), { code: "destination-refused" });
  assert.throws(() => validateWebhookUrl("http://receiver.example.com/events", true), { code: "destination-refused" });
});

test("synthetic resolution refuses missing, malformed and mixed-visibility address sets", async () => {
  const url = "https://receiver.example.com/events";
  for (const addresses of [
    [],
    [{ address: "8.8.8.8", family: 6 }],
    [{ address: "8.8.8.8", family: 4 }, { address: "192.168.0.1", family: 4 }],
    [{ address: "2606:4700::1111", family: 6 }, { address: "fc00::1", family: 6 }],
  ]) {
    await assert.rejects(resolveWebhookTarget(url, async () => addresses), { code: "destination-refused" });
  }
  await assert.rejects(resolveWebhookTarget(url, async () => { throw new Error("synthetic DNS detail"); }),
    { code: "resolution-failed", message: "resolution-failed" });
});

test("synthetic checked connection snapshot pins a numeric peer and retains TLS identity", async () => {
  let resolutions = 0;
  const answers = [{ address: "8.8.8.8", family: 4 }, { address: "2606:4700::1111", family: 6 }];
  const target = await resolveWebhookTarget("https://receiver.example.com:8443/events", async hostname => {
    assert.equal(hostname, "receiver.example.com");
    resolutions++;
    return answers;
  });
  assert.equal(resolutions, 1);
  // The resolver owns its answers; later changes do not alter the checked snapshot.
  answers[0].address = "192.168.0.1";
  assert.equal(target.address, "8.8.8.8");
  assert.equal(target.family, 4);
  assert.equal(target.hostname, "receiver.example.com");
  assert.equal(target.hostHeader, "receiver.example.com:8443");
  assert.equal(target.port, 8443);
  assert.equal(target.path, "/events");
  assert.equal(Object.isFrozen(target), true);
});

async function localReceiver(server: Server): Promise<string> {
  await new Promise<void>((resolve, reject) => {
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("synthetic receiver failed to bind");
  return "http://127.0.0.1:" + address.port;
}

test("synthetic local receiver receives POST bytes and a redirect is returned, never followed", async t => {
  let calls = 0;
  const server = createServer((req, res) => {
    calls++;
    let body = "";
    req.setEncoding("utf8");
    req.on("data", chunk => { body += chunk; });
    req.on("end", () => {
      assert.equal(req.method, "POST");
      assert.equal(req.url, "/events");
      assert.equal(req.headers["content-type"], "application/json");
      assert.equal(req.headers["x-bark-signature"], "synthetic-signature");
      assert.equal(req.headers["idempotency-key"], "synthetic-delivery");
      assert.deepEqual(JSON.parse(body), { synthetic: true });
      assert.equal(req.headers.host, new URL(base).host);
      res.writeHead(302, { location: "/other" }).end();
    });
  });
  const base = await localReceiver(server);
  t.after(() => { server.closeAllConnections(); server.close(); });
  const transport = createWebhookTransport({ syntheticLocal: true });
  await assert.rejects(transport(request("https://receiver.example.com/events")), { code: "destination-refused" });
  assert.equal(await transport(request(base + "/events")), 302);
  assert.equal(calls, 1);
  await assert.rejects(transport({ ...request(base + "/events"), headers: { host: "not-allowed" } }),
    { code: "invalid-request" });
  assert.equal(calls, 1);
});

test("synthetic local receiver response size is bounded", async t => {
  const server = createServer((_req, res) => {
    res.writeHead(200).end("synthetic response exceeds configured cap");
  });
  const base = await localReceiver(server);
  t.after(() => { server.closeAllConnections(); server.close(); });
  const transport = createWebhookTransport({ syntheticLocal: true, maxResponseBytes: 8 });
  await assert.rejects(transport(request(base + "/events")), { code: "response-too-large" });
});

test("synthetic delivery deadline bounds a stalled resolver without opening a connection", async () => {
  const transport = createWebhookTransport({ timeoutMs: 20, resolve: async () => new Promise(() => {}) });
  await assert.rejects(transport(request("https://receiver.example.com/events")), { code: "timeout" });
});

test("non-test publication refuses all outbound transport before resolution", async () => {
  const prior = process.env.BARK_FRONTIER_PROFILE;
  let resolutions = 0;
  try {
    process.env.BARK_FRONTIER_PROFILE = "devnet";
    const transport = createWebhookTransport({ resolve: async () => { resolutions++; return []; } });
    await assert.rejects(transport(request("https://receiver.example.com/events")), { code: "compliance-pending" });
    assert.equal(resolutions, 0);
  } finally {
    if (prior === undefined) delete process.env.BARK_FRONTIER_PROFILE;
    else process.env.BARK_FRONTIER_PROFILE = prior;
  }
});
