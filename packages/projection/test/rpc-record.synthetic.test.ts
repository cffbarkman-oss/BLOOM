import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FetchLike } from "@bark/rpc";
import { RpcEventSource } from "../src/index.js";

const { createRpcRecorder, recordRpc } = await import(new URL("../../../../scripts/record-rpc.mjs", import.meta.url).href);
const publicAddress = "fabricated-request-address";
const privateMarker = "fictional-provider-credential";
const privateUrl = "https://example.invalid/path/" + privateMarker;
const env = { BARK_RPC_URL: "http://127.0.0.1:8899/" + privateMarker, BARK_ADDRESS: publicAddress };
const fast = { minIntervalMs: 0, backoffMs: 0, maxAttempts: 1 };

function response(result: unknown) {
  return { ok: true, status: 200, async text() {
    return JSON.stringify({ jsonrpc: "2.0", id: 1, result, providerDetail: privateUrl });
  } };
}

test("manual recorder writes an offline replayable response fixture without original identifiers or provider data", async t => {
  const dir = mkdtempSync(join(tmpdir(), "bark-rpc-record-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "captured.synthetic.json");
  const originalSignature = "fabricated-original-signature";
  const otherSignature = "fabricated-other-signature";
  const originalAccount = "fabricated-original-account";
  const methods: string[] = [];
  const fetchImpl: FetchLike = async (url, init) => {
    assert.equal(url, env.BARK_RPC_URL);
    assert.equal(init.method, "POST");
    const request = JSON.parse(init.body);
    methods.push(request.method);
    switch (request.method) {
      case "getSlot": return response(100);
      case "getSignaturesForAddress": return response([{
        signature: originalSignature, slot: 100, blockTime: 1_700_000_100, err: null,
        confirmationStatus: "finalized", memo: privateMarker,
      }]);
      case "getTransaction": return response({
        slot: 100, blockTime: 1_700_000_100,
        transaction: { signatures: [originalSignature], message: {
          accountKeys: [publicAddress, originalAccount], instructions: [privateMarker],
        } },
        meta: { err: null, logMessages: [privateUrl], innerInstructions: [{ data: privateMarker }] },
        apiKey: privateMarker,
      });
      case "getBlock": return response({ signatures: [otherSignature, originalSignature], blockhash: privateMarker });
      default: throw new Error("Unexpected synthetic RPC request");
    }
  };
  const fixture = await recordRpc(path, { env, fetchImpl, ...fast });
  assert.equal(fixture.synthetic, true);
  assert.deepEqual(methods, ["getSlot", "getSignaturesForAddress", "getTransaction", "getBlock"]);
  assert.equal(fixture.responses.length, methods.length);
  const text = readFileSync(path, "utf8");
  for (const sensitive of [publicAddress, originalSignature, otherSignature, originalAccount, privateMarker, privateUrl, env.BARK_RPC_URL]) {
    assert.ok(!text.includes(sensitive));
  }
  assert.deepEqual(JSON.parse(text), fixture);
  assert.equal(fixture.responses[2].params[0], fixture.responses[1].body.result[0].signature);
  assert.equal(fixture.responses[3].body.result.signatures[1], fixture.responses[2].params[0]);
  assert.deepEqual(fixture.responses[2].body.result.transaction.message.accountKeys, [fixture.address, "synthetic-address-2"]);

  // The recording has synthetic response envelopes, not a second input format for the adapter.
  // Use only the in-memory envelopes as the transport, checking the adapter's replay request shape.
  let cursor = 0;
  const replay: FetchLike = async (_url, init) => {
    const expected = fixture.responses[cursor++];
    const actual = JSON.parse(init.body);
    assert.equal(actual.method, expected.method);
    assert.deepEqual(actual.params, expected.params);
    return { ok: true, status: expected.status, async text() { return JSON.stringify(expected.body); } };
  };
  const source = new RpcEventSource({ env, address: fixture.address, fetchImpl: replay, ...fast });
  await source.refresh();
  assert.equal(cursor, fixture.responses.length);
  assert.equal(source.read().length, 1);
  assert.match(JSON.stringify(source.read()), /synthetic-signature-1/);
});

test("recorder fabricates account bytes and retains null evidence, not provider fields", async () => {
  const encodedMarker = Buffer.from(privateMarker).toString("base64");
  const originalOwner = "fabricated-program-owner";
  let read = 0;
  const transport: FetchLike = async () => response({ context: { slot: 200, detail: privateUrl }, value: read++ === 0 ? {
    owner: originalOwner, executable: false, data: [encodedMarker, "base64"], lamports: 123456789,
    arbitraryKey: privateMarker,
  } : null });
  const recorder = createRpcRecorder(transport, publicAddress);
  for (let i = 0; i < 2; i++) {
    const result = await recorder.fetchImpl(env.BARK_RPC_URL, { method: "POST", headers: {}, body: JSON.stringify({
      jsonrpc: "2.0", id: 1, method: "getAccountInfo", params: [publicAddress, { commitment: "finalized", encoding: "base64" }],
    }) });
    // The adapter would receive the real response in a manual run; only the fixture is fabricated.
    await result.text();
  }
  const fixture = recorder.fixture();
  assert.deepEqual(fixture.responses.map((r: { body: { result: unknown } }) => r.body.result), [
    { context: { slot: 200 }, value: { owner: "synthetic-address-2", executable: false, data: ["AA==", "base64"] } },
    { context: { slot: 200 }, value: null },
  ]);
  const text = JSON.stringify(fixture);
  for (const sensitive of [privateMarker, privateUrl, originalOwner, encodedMarker, "123456789"]) assert.ok(!text.includes(sensitive));
  fixture.responses[0].body.result.value.data[0] = "modified";
  assert.equal(recorder.fixture().responses[0].body.result.value.data[0], "AA==");
});

test("recorder preserves failures as failures without copying exception, HTTP or malformed response details", async () => {
  let calls = 0;
  const transport: FetchLike = async () => {
    switch (calls++) {
      case 0: throw new Error(privateMarker);
      case 1: return { ok: true, status: 200, async text() { throw new Error(privateMarker); } };
      case 2: return { ok: false, status: 429, async text() { return privateUrl; } };
      case 3: return { ok: true, status: 200, async text() { return privateMarker; } };
      case 4: return { ok: true, status: 200, async text() { return JSON.stringify({ jsonrpc: "2.0", id: 1,
        error: { code: -32000, message: privateMarker, data: privateUrl } }); } };
      default: return response({ unexpected: privateUrl }); // malformed getSlot result
    }
  };
  const recorder = createRpcRecorder(transport, publicAddress);
  const request = { method: "POST", headers: {}, body: JSON.stringify({
    jsonrpc: "2.0", id: 1, method: "getSlot", params: [{ commitment: "finalized" }],
  }) };
  const read = async () => (await recorder.fetchImpl(env.BARK_RPC_URL, request)).text();
  await assert.rejects(read);
  await assert.rejects(read);
  for (let i = 0; i < 4; i++) await read();
  const { responses } = recorder.fixture();
  assert.deepEqual(responses.map((r: { status: number | null }) => r.status), [null, 200, 429, 200, 200, 200]);
  assert.equal(responses[0].failure, "transport");
  assert.equal(responses[1].failure, "body");
  assert.equal(responses[2].body, "synthetic HTTP failure");
  assert.equal(responses[3].body, "synthetic malformed JSON");
  assert.deepEqual(responses[4].body, { jsonrpc: "2.0", id: 1, error: { code: -32000, message: "synthetic RPC error" } });
  assert.deepEqual(responses[5].body, { jsonrpc: "2.0", id: 1 });
  assert.ok(!JSON.stringify(responses).includes(privateMarker));
});

test("manual recorder refuses non-synthetic filenames, existing files and remote mainnet before I/O", async t => {
  const dir = mkdtempSync(join(tmpdir(), "bark-rpc-record-guards-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  let calls = 0;
  const fetchImpl: FetchLike = async () => { calls++; throw new Error("Unexpected network attempt"); };
  await assert.rejects(recordRpc(join(dir, "capture.json"), { env, fetchImpl, ...fast }), /\.synthetic\.json/);
  const existing = join(dir, "existing.synthetic.json");
  writeFileSync(existing, "unchanged");
  await assert.rejects(recordRpc(existing, { env, fetchImpl, ...fast }), /already exists/);
  assert.equal(readFileSync(existing, "utf8"), "unchanged");
  const path = join(dir, "new.synthetic.json");
  for (const url of ["https://api.mainnet-beta.solana.com", "https://example.invalid/rpc"]) {
    await assert.rejects(recordRpc(path, { env: { ...env, BARK_RPC_URL: url, BARK_RPC_ALLOW_MAINNET: "1" }, fetchImpl, ...fast }), /restricted/);
  }
  await assert.rejects(recordRpc(path, { env: {}, fetchImpl, ...fast }), /BARK_RPC_URL/);
  assert.equal(calls, 0);
});
