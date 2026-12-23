import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { encodeBase58 } from "../packages/solana/dist/src/base58.js";
import { captureTransaction, captureTransactionEvidence, endpointFor, observationStatus, runCapture } from "./capture-tx.mjs";
import { fixtureDigest, isAddress, isSignature, sha256, validateRecordedFixture, recordedFixtureFilename } from "./check-recorded-fixtures.mjs";

// All RPC replies, addresses, and signature-prefix bytes here are invented. No transaction
// is serialized, signed, sent, or captured from a provider. Files made by exercising
// the recorder live only within disposable test directories.
const address = (byte) => encodeBase58(new Uint8Array(32).fill(byte));
const signatureBytes = Buffer.alloc(64, 7);
const signature = encodeBase58(signatureBytes);
const primary = address(3);
const secondary = address(4);
const cpi = address(5);
const payer = address(6);
const tokenAccount = address(8);
const mint = address(9);
const data = "2abc";
// Only a signature-count prefix and invented bytes; not a serialized transaction.
const wire = Buffer.concat([Buffer.of(1), signatureBytes, Buffer.of(0, 255)]);
const sdkHost = "api.devnet.solana.com";
const omittedPath = "path-not-retained";
const rpcUrl = `https://${sdkHost}/`;
const env = { BARK_CAPTURE_ENABLED: "1", BARK_RPC_URL: rpcUrl };
const capturedAt = "2026-12-04T05:06:07.000Z";
const now = () => new Date(capturedAt);
const cluster = "devnet";
const gate = fileURLToPath(new URL("./check-recorded-fixtures.mjs", import.meta.url));

const digest = (bytes) => "sha256:" + createHash("sha256").update(bytes).digest("hex");
const balance = (amount) => ({
  accountIndex: 1, mint, programId: cpi,
  owner: payer, uiTokenAmount: { amount, decimals: 6, uiAmount: null, uiAmountString: amount },
});
const parsedInstruction = (programId, type) => ({
  programId, program: "synthetic", parsed: { type, info: { ignored: "unretained" } }, stackHeight: 2,
});

function responses() {
  const meta = {
    err: null,
    status: { Ok: null },
    fee: 5000,
    preBalances: [1, 2, 3, 4, 5],
    postBalances: [1, 2, 3, 4, 5],
    preTokenBalances: [balance("9007199254740993")],
    postTokenBalances: [balance("0")],
    innerInstructions: [{
      index: 0,
      instructions: [
        parsedInstruction(cpi, "transfer"),
        { programId: primary, accounts: [tokenAccount], data, stackHeight: 2 },
      ],
    }],
    logMessages: [
      `Program ${primary} invoke [1]`,
      "Program log: synthetic observation",
      `Program ${primary} success`,
    ],
  };
  const accountKeys = [payer, tokenAccount, primary, secondary, cpi]
    .map((pubkey, index) => ({ pubkey, signer: index === 0, writable: index < 2, source: "transaction" }));
  const parsed = {
    slot: 123456,
    blockTime: 0,
    version: "legacy",
    transaction: {
      signatures: [signature],
      message: {
        accountKeys,
        recentBlockhash: address(10),
        instructions: [
          { programId: primary, accounts: [tokenAccount, payer], data, stackHeight: null },
          parsedInstruction(secondary, "initializeAccount"),
        ],
      },
    },
    meta,
  };
  const raw = {
    slot: parsed.slot,
    blockTime: parsed.blockTime,
    version: parsed.version,
    transaction: [wire.toString("base64"), "base64"],
    meta: structuredClone(meta),
  };
  raw.meta.innerInstructions = [{
    index: 0,
    instructions: [
      { programIdIndex: 4, accounts: [1], data, stackHeight: 2 },
      { programIdIndex: 2, accounts: [1], data, stackHeight: 2 },
    ],
  }];
  return { parsed, raw };
}

function stub(pair = responses()) {
  const calls = [];
  const fetchImpl = async (url, options) => {
    const body = JSON.parse(options.body);
    calls.push({ url: String(url), options, body });
    assert.ok(calls.length <= 2, "no extra RPC calls");
    const encoding = body.params[1].encoding;
    assert.ok(["jsonParsed", "base64"].includes(encoding));
    const result = encoding === "jsonParsed" ? pair.parsed : pair.raw;
    return Response.json({ jsonrpc: "2.0", id: body.id, result });
  };
  return { calls, fetchImpl };
}

function opts(fetchImpl, overrides = {}) {
  return { env, now, fetchImpl, ...overrides };
}
function capture(fetchImpl, overrides = {}) {
  return captureTransaction({ cluster, signature }, opts(fetchImpl, overrides));
}

function tempDir(t) {
  const root = mkdtempSync(join(tmpdir(), "bark-capture-test.synthetic."));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}
function fixturePath(root, selectedCluster = cluster) {
  const dir = join(root, selectedCluster);
  mkdirSync(dir, { recursive: true });
  return join(dir, primary + "-" + signature.slice(0, 12) + ".recorded.json");
}
function args(out, selectedCluster = cluster) {
  return ["--cluster", selectedCluster, "--signature", signature, "--out", out];
}
function runGate(...paths) {
  const run = spawnSync(process.execPath, [gate, ...paths], { encoding: "utf8" });
  assert.equal(run.error, undefined);
  return run;
}

test("capture binds both getTransaction views, hashes opaque bytes, and preserves base-unit strings", async () => {
  const { calls, fetchImpl } = stub();
  const fixture = await capture(fetchImpl);
  assert.deepEqual(calls.map(({ body }) => body.params[1].encoding), ["jsonParsed", "base64"]);
  for (const { url, options, body } of calls) {
    assert.equal(url, rpcUrl);
    assert.equal(options.method, "POST");
    assert.equal(options.redirect, "error");
    assert.equal(options.credentials, "omit");
    assert.equal(new Headers(options.headers).has("authorization"), false);
    assert.equal(new Headers(options.headers).has("cookie"), false);
    assert.equal(body.jsonrpc, "2.0");
    assert.equal(body.method, "getTransaction");
    assert.equal(body.params.length, 2);
    assert.equal(body.params[0], signature);
    assert.equal(body.params[1].commitment, "finalized");
    assert.equal(body.params[1].maxSupportedTransactionVersion, 1);
  }
  assert.equal(fixture.schemaVersion, 2);
  assert.equal(fixture.recorded, true);
  assert.equal(fixture.synthetic, false);
  assert.equal(fixture.cluster, cluster);
  assert.equal(fixture.captureProfile, "devnet-read-only");
  assert.equal(fixture.signature, signature);
  assert.equal(fixture.slot, "123456");
  assert.equal(fixture.blockTime, "0");
  assert.equal(fixture.programId, primary);
  assert.deepEqual(fixture.programIds, [primary, secondary, cpi]);
  assert.deepEqual(fixture.preTokenBalances, [{
    tokenAccount, mint, tokenProgramId: cpi, decimals: 6, amount: "9007199254740993",
  }]);
  assert.equal(fixture.postTokenBalances[0].amount, "0");
  assert.deepEqual(fixture.outerInstructions, [
    { programId: primary, accounts: [tokenAccount, payer], dataSha256: digest(data), parsedType: null, stackHeight: null },
    { programId: secondary, accounts: null, dataSha256: null, parsedType: "initializeAccount", stackHeight: 2 },
  ]);
  assert.deepEqual(fixture.innerInstructions, [{
    index: 0,
    instructions: [
      { programId: cpi, accounts: null, dataSha256: null, parsedType: "transfer", stackHeight: 2 },
      { programId: primary, accounts: [tokenAccount], dataSha256: digest(data), parsedType: null, stackHeight: 2 },
    ],
  }]);
  assert.deepEqual(fixture.logMessages, responses().parsed.meta.logMessages);
  assert.equal(fixture.rawAccountDataHashes, null);
  assert.equal(fixture.providerIntegers, null);
  assert.equal(fixture.sourceHost, sdkHost);
  assert.equal(fixture.source, "Solana JSON-RPC getTransaction");
  assert.equal(fixture.licenceNote, "Public chain data; no program source or signed transaction bytes retained.");
  assert.equal(fixture.capturedAt, capturedAt);
  assert.equal(fixture.provenance.method, "getTransaction");
  assert.deepEqual(fixture.provenance.encodings, ["jsonParsed", "base64"]);
  assert.equal(fixture.provenance.commitment, "finalized");
  assert.equal(fixture.provenance.transactionSha256, digest(wire));
  assert.equal(fixture.provenance.fixtureSha256, fixtureDigest(fixture));
  assert.equal(sha256(wire), digest(wire));
  const json = JSON.stringify(fixture);
  assert.ok(!json.includes(wire.toString("base64")));
  assert.ok(!json.includes(omittedPath));
  assert.ok(!json.includes("unretained"));
  validateRecordedFixture(fixture);
});

test("opaque runtime data and return logs retain digests, not arbitrary payloads", async () => {
  const pair = responses();
  const payload = Buffer.from("invented-event-bytes").toString("base64");
  const opaqueData = "Program data: " + payload;
  const opaqueReturn = "Program return: " + primary + " " + payload;
  for (const view of Object.values(pair)) view.meta.logMessages.push(opaqueData, opaqueReturn);
  const fixture = await capture(stub(pair).fetchImpl);
  assert.deepEqual(fixture.logMessages.slice(-2), [
    "Program data: [omitted " + digest(opaqueData) + "]",
    "Program return: [omitted " + digest(opaqueReturn) + "]",
  ]);
  assert.ok(!JSON.stringify(fixture).includes(payload));
  validateRecordedFixture(fixture);
});

test("explicit mainnet-beta declaration still performs only the two public reads", async () => {
  const { calls, fetchImpl } = stub();
  const env = { BARK_CAPTURE_ENABLED: "1", BARK_RPC_URL: "https://api.mainnet-beta.solana.com", BARK_MAINNET_READ: "1" };
  const fixture = await captureTransaction({ cluster: "mainnet-beta", signature }, opts(fetchImpl, { env }));
  assert.equal(fixture.cluster, "mainnet-beta");
  assert.equal(fixture.captureProfile, "mainnet-read-only");
  assert.ok(calls.every(call => call.url === "https://api.mainnet-beta.solana.com/"));
  assert.deepEqual(calls.map(({ body }) => body.method), ["getTransaction", "getTransaction"]);
  validateRecordedFixture(fixture);
});

test("capture requires exact canonical read permission before mainnet-beta transport", async () => {
  const mainnetRoot = "https://api.mainnet-beta.solana.com";
  let deniedCalls = 0;
  const deniedFetch = async () => { deniedCalls++; throw new Error("unexpected transport"); };
  const base = { BARK_CAPTURE_ENABLED: "1", BARK_RPC_URL: mainnetRoot };
  const denied = [
    ...[undefined, "", "0", "true", " 1", "1 "].map(BARK_MAINNET_READ => ({ ...base, BARK_MAINNET_READ })),
    // Projection-specific permission is distinct from runner authorization.
    { ...base, BARK_RPC_ALLOW_MAINNET: "1" },
  ];
  for (const config of denied) {
    await assert.rejects(() => captureTransaction({ cluster: "mainnet-beta", signature }, opts(deniedFetch, { env: config })));
  }
  assert.equal(deniedCalls, 0);
});

test("capture refuses unbound and non-root endpoints before transport, without logging URL paths", async () => {
  const inventedPath = "invented-provider-path";
  let calls = 0;
  const fetchImpl = async () => { calls++; throw new Error("unexpected transport"); };
  for (const url of [
    "https://rpc.example.invalid/",
    "https://api.devnet.solana.com/" + inventedPath,
    "https://api.devnet.solana.com/" + inventedPath + "/..",
    "https://api.devnet.solana.com:443/",
  ]) {
    await assert.rejects(() => capture(fetchImpl, { env: { ...env, BARK_RPC_URL: url } }),
      error => !error.message.includes(inventedPath) && !error.message.includes(url));
  }
  assert.equal(calls, 0);
});

test("capture binds explicit read-only capture profile and cluster to retained fixture digest", async () => {
  const fixture = await capture(stub().fetchImpl);
  assert.equal(fixture.captureProfile, "devnet-read-only");
  for (const change of [
    value => { delete value.captureProfile; },
    value => { value.captureProfile = "mainnet-read-only"; },
    value => { value.captureProfile = "test"; },
    value => { value.sourceHost = "rpc.example.invalid"; },
  ]) {
    const changed = structuredClone(fixture);
    change(changed);
    changed.provenance.fixtureSha256 = fixtureDigest(changed);
    assert.throws(() => validateRecordedFixture(changed));
  }
});

test("direct capture and offline intake require a deterministic recorded filename", async t => {
  const root = tempDir(t);
  const fixture = await capture(stub().fetchImpl);
  assert.equal(recordedFixtureFilename(fixture), primary + "-" + signature.slice(0, 12) + ".recorded.json");
  const directory = join(root, cluster);
  mkdirSync(directory, { recursive: true });
  const unmarked = join(directory, primary + "-" + signature.slice(0, 12) + ".json");
  const wrongMarker = join(directory, primary + "-" + signature.slice(0, 12) + ".synthetic.json");
  for (const filename of [unmarked, wrongMarker]) {
    let calls = 0;
    await assert.rejects(() => runCapture(args(filename), opts(async () => { calls++; throw new Error("unexpected transport"); })));
    assert.equal(calls, 0);
    assert.equal(existsSync(filename), false);
    writeFileSync(filename, JSON.stringify(fixture));
    assert.equal(runGate(filename).status, 1);
  }
});

test("capture refuses without exact opt-in and a public HTTPS endpoint", async () => {
  let calls = 0;
  const fetchImpl = async () => { calls++; throw new Error("unexpected fetch"); };
  const invalid = [
    {},
    { BARK_RPC_URL: rpcUrl },
    { ...env, BARK_CAPTURE_ENABLED: "true" },
    { ...env, BARK_CAPTURE_ENABLED: "0" },
    { BARK_CAPTURE_ENABLED: "1" },
    { ...env, BARK_RPC_URL: "not-a-url" },
    { ...env, BARK_RPC_URL: "http://rpc.example.invalid" },
    { ...env, BARK_RPC_URL: "https://user:marker@rpc.example.invalid" },
    { ...env, BARK_RPC_URL: "https://@rpc.example.invalid" },
    { ...env, BARK_RPC_URL: "https://rpc.example.invalid?marker=omitted" },
    { ...env, BARK_RPC_URL: "https://rpc.example.invalid#marker" },
    { ...env, BARK_RPC_URL: "https://api.mainnet-beta.solana.com" },
    { ...env, BARK_RPC_URL: "https://127.0.0.1" },
  ];
  for (const candidate of invalid) {
    await assert.rejects(async () => capture(fetchImpl, { env: candidate }));
  }
  assert.equal(calls, 0);
});

test("invalid CLI flags and public identity shapes fail before RPC", async (t) => {
  const out = fixturePath(tempDir(t));
  let calls = 0;
  const fetchImpl = async () => { calls++; throw new Error("unexpected fetch"); };
  const bad = [
    [],
    args(out).slice(0, -2),
    [...args(out), "--cluster", "mainnet-beta"],
    [...args(out), "--unknown", "anything"],
    args(out, "localnet"),
    ["--cluster", cluster, "--signature", "bad", "--out", out],
    ["--cluster", cluster, "--signature", primary, "--out", out],
    args(out + ".txt"),
    args(out + ".synthetic.json"),
  ];
  for (const candidate of bad) {
    await assert.rejects(async () => runCapture(candidate, opts(fetchImpl)));
  }
  assert.equal(calls, 0);
  assert.equal(existsSync(out), false);
  assert.ok(isAddress(primary));
  assert.ok(isSignature(signature));
  assert.equal(isAddress(signature), false);
  assert.equal(isSignature(primary), false);
  assert.equal(isAddress("0".repeat(32)), false);
});

test("transport, HTTP, malformed JSON, RPC error and missing result failures are sanitized", async () => {
  const marker = "unretained-rpc-error-text";
  const invalid = [
    async () => { throw new Error(rpcUrl + " " + marker); },
    async () => new Response(marker, { status: 503 }),
    async () => new Response(marker, { status: 200 }),
    async () => Response.json({ jsonrpc: "2.0", id: 1, error: { code: -1, message: marker } }),
    async () => Response.json({ jsonrpc: "2.0", id: 1, result: null }),
    async () => Response.json({ jsonrpc: "2.0", id: 99, result: responses().parsed }),
    async () => Response.json({ jsonrpc: "1.0", id: 1, result: responses().parsed }),
  ];
  for (const fetchImpl of invalid) {
    await assert.rejects(async () => capture(fetchImpl), (error) => {
      assert.ok(error instanceof Error);
      assert.ok(!error.message.includes(marker));
      assert.ok(!error.message.includes(rpcUrl));
      return true;
    });
  }
});

test("the two RPC views must agree on transaction identity, context and shared observations", async () => {
  const mismatches = [
    ({ raw }) => { raw.slot++; },
    ({ raw }) => { raw.blockTime++; },
    ({ raw }) => { raw.version = 0; },
    ({ parsed }) => { parsed.transaction.signatures[0] = encodeBase58(Buffer.alloc(64, 11)); },
    ({ raw }) => {
      const changed = Buffer.from(wire);
      changed[1]++;
      raw.transaction[0] = changed.toString("base64");
    },
    ({ raw }) => { raw.transaction[0] = "not canonical base64"; },
    ({ raw }) => { raw.transaction[1] = "base58"; },
    ({ raw }) => { raw.transaction[0] = Buffer.of(1, 7).toString("base64"); },
    ({ raw }) => { raw.meta.preTokenBalances[0].uiTokenAmount.amount = "1"; },
    ({ raw }) => { raw.meta.postTokenBalances[0].uiTokenAmount.amount = "2"; },
    ({ raw }) => { raw.meta.logMessages.push("Program log: changed observation"); },
    ({ raw }) => { raw.meta.err = { InstructionError: [0, "InvalidArgument"] }; },
    ({ raw }) => { raw.meta.innerInstructions[0].index = 1; },
    ({ raw }) => { raw.meta.innerInstructions[0].instructions.pop(); },
    ({ raw }) => { raw.meta.innerInstructions[0].instructions.reverse(); },
    ({ raw }) => { raw.meta.innerInstructions[0].instructions[0].programIdIndex = 3; },
    ({ raw }) => { raw.meta.innerInstructions[0].instructions[1].data = "3abc"; },
    ({ raw }) => { raw.meta.innerInstructions[0].instructions[1].accounts = [0]; },
    ({ raw }) => { raw.meta.innerInstructions[0].instructions[1].stackHeight = 3; },
    ({ raw }) => { raw.meta.innerInstructions = null; },
  ];
  for (const change of mismatches) {
    const pair = responses();
    change(pair);
    await assert.rejects(async () => capture(stub(pair).fetchImpl));
  }
});

test("the base64 observation must bind every public signature and a canonical prefix", async () => {
  const second = Buffer.alloc(64, 11);
  const two = responses();
  two.parsed.transaction.signatures.push(encodeBase58(second));
  const twoPrefix = Buffer.concat([Buffer.of(2), signatureBytes, second, Buffer.of(0)]);
  two.raw.transaction[0] = twoPrefix.toString("base64");
  const fixture = await capture(stub(two).fetchImpl);
  assert.equal(fixture.provenance.transactionSha256, digest(twoPrefix));

  const changed = Buffer.from(twoPrefix);
  changed[65]++;
  two.raw.transaction[0] = changed.toString("base64");
  await assert.rejects(async () => capture(stub(two).fetchImpl));

  const malformed = responses();
  malformed.raw.transaction[0] = Buffer.concat([
    Buffer.of(129, 0), signatureBytes, Buffer.of(0),
  ]).toString("base64");
  await assert.rejects(async () => capture(stub(malformed).fetchImpl));
});

test("unsafe JSON-number context, invalid balance values and unknown account identity are rejected", async () => {
  const faults = [
    (view) => { view.slot = Number.MAX_SAFE_INTEGER + 1; },
    (view) => { view.slot = -1; },
    (view) => { view.blockTime = 1.5; },
    (view) => { view.meta.preTokenBalances[0].accountIndex = 99; },
    (view) => { view.meta.preTokenBalances[0].uiTokenAmount.amount = 5; },
    (view) => { view.meta.preTokenBalances[0].uiTokenAmount.amount = "01"; },
    (view) => { view.meta.preTokenBalances[0].uiTokenAmount.amount = "-1"; },
    (view) => { view.meta.preTokenBalances[0].uiTokenAmount.decimals = 256; },
    (view) => { delete view.meta.preTokenBalances[0].programId; },
    (view) => { view.meta.preTokenBalances.push(structuredClone(view.meta.preTokenBalances[0])); },
  ];
  for (const fault of faults) {
    const pair = responses();
    fault(pair.parsed);
    fault(pair.raw);
    await assert.rejects(async () => capture(stub(pair).fetchImpl));
  }
});

test("unavailable observations stay null instead of being manufactured as zeros or empty lists", async () => {
  const pair = responses();
  for (const view of Object.values(pair)) {
    view.blockTime = null;
    delete view.meta.preTokenBalances;
    view.meta.postTokenBalances = [];
    view.meta.innerInstructions = null;
    delete view.meta.logMessages;
  }
  const fixture = await capture(stub(pair).fetchImpl);
  assert.equal(fixture.blockTime, null);
  assert.equal(fixture.preTokenBalances, null);
  assert.deepEqual(fixture.postTokenBalances, []);
  assert.equal(fixture.innerInstructions, null);
  assert.equal(fixture.logMessages, null);
  assert.equal(fixture.rawAccountDataHashes, null);
  assert.equal(fixture.providerIntegers, null);
  validateRecordedFixture(fixture);
});

test("explicit empty inner instructions and logs remain observed empty arrays", async () => {
  const pair = responses();
  for (const view of Object.values(pair)) {
    view.meta.innerInstructions = [];
    view.meta.logMessages = [];
  }
  const fixture = await capture(stub(pair).fetchImpl);
  assert.deepEqual(fixture.innerInstructions, []);
  assert.deepEqual(fixture.logMessages, []);
  validateRecordedFixture(fixture);
});

test("v0 balance indices resolve using the full parsed account key order including table lookups", async () => {
  const pair = responses();
  const loadedTokenAccount = address(12);
  pair.parsed.transaction.message.accountKeys.push({
    pubkey: loadedTokenAccount, signer: false, writable: true, source: "lookupTable",
  });
  for (const view of Object.values(pair)) {
    view.version = 0;
    view.meta.postTokenBalances[0].accountIndex = 5;
    // Keys loaded from a table have lamport balances too.
    view.meta.preBalances.push(6);
    view.meta.postBalances.push(6);
  }
  const fixture = await capture(stub(pair).fetchImpl);
  assert.equal(fixture.postTokenBalances[0].tokenAccount, loadedTokenAccount);
  validateRecordedFixture(fixture);
});

test("capture writes only a complete validated fixture and cannot clobber a previous file", async (t) => {
  const out = fixturePath(tempDir(t));
  await runCapture(args(out), opts(stub().fetchImpl));
  const original = readFileSync(out, "utf8");
  const fixture = JSON.parse(original);
  validateRecordedFixture(fixture);
  const checked = runGate(out);
  assert.equal(checked.status, 0, checked.stderr);
  const existing = stub();
  await assert.rejects(async () => runCapture(args(out), opts(existing.fetchImpl)));
  assert.equal(existing.calls.length, 0, "existing file refused before provider interaction");
  assert.equal(readFileSync(out, "utf8"), original);
});

test("capture cannot publish a recorded filename inconsistent with the observed primary program", async t => {
  const root = tempDir(t);
  const directory = join(root, cluster);
  mkdirSync(directory);
  const wrongProgram = join(directory, secondary + "-" + signature.slice(0, 12) + ".recorded.json");
  const { calls, fetchImpl } = stub();
  await assert.rejects(() => runCapture(args(wrongProgram), opts(fetchImpl)), /filename/);
  assert.equal(calls.length, 2);
  assert.equal(existsSync(wrongProgram), false);
});

test("a racing destination file is not overwritten", async (t) => {
  const out = fixturePath(tempDir(t));
  const { calls, fetchImpl } = stub();
  const race = async (...request) => {
    const response = await fetchImpl(...request);
    if (calls.length === 2) writeFileSync(out, "synthetic competing writer", { flag: "wx" });
    return response;
  };
  await assert.rejects(async () => runCapture(args(out), opts(race)));
  assert.equal(calls.length, 2);
  assert.equal(readFileSync(out, "utf8"), "synthetic competing writer");
});

test("invalid second RPC view or secret-like logs leave no partial file", async (t) => {
  const root = tempDir(t);
  const badSlot = responses();
  badSlot.raw.slot++;
  const secret = responses();
  const marker = ["api", "key"].join("_") + "=invented-marker";
  for (const view of Object.values(secret)) view.meta.logMessages.push(marker);
  for (const pair of [badSlot, secret]) {
    const out = fixturePath(root);
    const { calls, fetchImpl } = stub(pair);
    await assert.rejects(async () => runCapture(args(out), opts(fetchImpl)), (error) => {
      assert.ok(!error.message.includes(marker));
      return true;
    });
    assert.equal(calls.length, 2, "capture reached both observations before failing");
    assert.equal(existsSync(out), false);
  }
});

test("offline validator distinguishes wrong hash from canonical key reordering", async () => {
  const fixture = await capture(stub().fetchImpl);
  const reordered = Object.fromEntries(Object.entries(fixture).reverse());
  reordered.provenance = Object.fromEntries(Object.entries(fixture.provenance).reverse());
  assert.equal(fixtureDigest(reordered), fixture.provenance.fixtureSha256);
  validateRecordedFixture(reordered);

  for (const change of [
    (value) => { value.slot = "999"; },
    (value) => { value.provenance.transactionSha256 = digest("different opaque bytes"); },
    (value) => { value.provenance.fixtureSha256 = digest("unrelated digest"); },
  ]) {
    const value = structuredClone(fixture);
    change(value);
    assert.throws(() => validateRecordedFixture(value));
  }
});

test("offline validator rejects closed-shape, wrong-marker and unknown-cluster fixtures even if rehashed", async () => {
  const fixture = await capture(stub().fetchImpl);
  for (const change of [
    (value) => { value.schemaVersion = 1; },
    (value) => { value.recorded = false; },
    (value) => { value.synthetic = true; },
    (value) => { value.cluster = "testnet"; },
    (value) => { delete value.captureProfile; },
    (value) => { value.captureProfile = "mainnet-read-only"; },
    (value) => { delete value.cluster; },
    (value) => { value.slot = "01"; },
    (value) => { value.sourceHost = rpcUrl; },
    (value) => { value.programId = cpi; },
    (value) => { value.programIds.push(primary); },
    (value) => { value.programIds.reverse(); },
    (value) => { value.innerInstructions[0].index = 22; },
    (value) => { value.innerInstructions.push(structuredClone(value.innerInstructions[0])); },
    (value) => { value.preTokenBalances.push(structuredClone(value.preTokenBalances[0])); },
    (value) => { value.rawAccountDataHashes = []; },
    (value) => { value.outerInstructions[0].dataSha256 = "invalid hash"; },
    (value) => { value.provenance.encodings = ["jsonParsed"]; },
    (value) => { value.provenance.commitment = "confirmed"; },
    (value) => { value.transaction = wire.toString("base64"); },
  ]) {
    const value = structuredClone(fixture);
    change(value);
    value.provenance.fixtureSha256 = fixtureDigest(value);
    assert.throws(() => validateRecordedFixture(value));
  }
});

test("offline validator rejects credential-like observations even with a matching digest", async () => {
  const fixture = await capture(stub().fetchImpl);
  const markers = [
    ["api", "key"].join("_") + "=invented-marker",
    ["sk", "invented-not-a-key"].join("-"),
    "-----" + "BEGIN " + "PRIVATE KEY" + "-----",
    "https://user:invented-marker@rpc.example.invalid",
    "a".repeat(64),
    "Program data: " + Buffer.from("invented-event-bytes").toString("base64"),
  ];
  for (const marker of markers) {
    const value = structuredClone(fixture);
    value.logMessages.push(marker.startsWith("Program data:") ? marker : "Program log: " + marker);
    value.provenance.fixtureSha256 = fixtureDigest(value);
    assert.throws(() => validateRecordedFixture(value), (error) => {
      assert.ok(!error.message.includes(marker));
      return true;
    });
  }
});

test("offline file gate enforces cluster and filename binding, digest and strict JSON", async (t) => {
  const root = tempDir(t);
  const fixture = await capture(stub().fetchImpl);
  const correct = fixturePath(root);
  const wrongCluster = fixturePath(root, "mainnet-beta");
  const wrongName = join(root, cluster, "incorrect.recorded.json");
  const json = JSON.stringify(fixture);
  for (const path of [correct, wrongCluster, wrongName]) writeFileSync(path, json);
  assert.equal(runGate(correct).status, 0);
  assert.equal(runGate(wrongCluster).status, 1);
  assert.equal(runGate(wrongName).status, 1);
  assert.equal(runGate(wrongName, correct).status, 1, "later valid file must not hide prior failure");
  writeFileSync(correct, json.replace('"recorded":true', '"recorded":false,"recorded":true'));
  assert.equal(runGate(correct).status, 1, "duplicate raw JSON keys rejected");
  writeFileSync(correct, json.replace('"slot":"123456"', '"slot":"654321"'));
  assert.equal(runGate(correct).status, 1, "digest mismatch rejected");
  writeFileSync(correct, "{bad JSON");
  assert.equal(runGate(correct).status, 1);
});

test("default corpus audit accepts no captures but rejects invalid entries and checks every file", async (t) => {
  // The gate locates its corpus relative to its module, not the working
  // directory. Copy just its source/schema into an isolated test root.
  const root = tempDir(t);
  const scripts = join(root, "scripts");
  const docs = join(root, "docs", "fixtures");
  mkdirSync(scripts, { recursive: true });
  mkdirSync(docs, { recursive: true });
  const copiedGate = join(scripts, "check-recorded-fixtures.mjs");
  copyFileSync(gate, copiedGate);
  copyFileSync(fileURLToPath(new URL("../docs/fixtures/recorded-tx.v2.schema.json", import.meta.url)),
    join(docs, "recorded-tx.v2.schema.json"));
  symlinkSync(fileURLToPath(new URL("../packages", import.meta.url)), join(root, "packages"), "dir");

  const run = () => spawnSync(process.execPath, [copiedGate], { encoding: "utf8" });
  assert.equal(run().status, 0, "no capture corpus is not a parity pass");
  const corpus = join(root, "fixtures", "recorded");
  mkdirSync(join(corpus, "testnet"), { recursive: true });
  assert.equal(run().status, 1);
  rmSync(join(corpus, "testnet"), { recursive: true, force: true });
  const path = fixturePath(corpus);
  assert.equal(run().status, 0, "known cluster may have no captures");
  const fixture = await capture(stub().fetchImpl);
  writeFileSync(path, JSON.stringify(fixture));
  assert.equal(run().status, 0);
  const unexpected = join(corpus, cluster, "unapproved.txt");
  writeFileSync(unexpected, "synthetic invalid entry");
  assert.equal(run().status, 1);
  rmSync(unexpected);
  writeFileSync(path, "{}");
  assert.equal(run().status, 1);
});

test("offline file gate rejects symlink fixtures", async (t) => {
  const root = tempDir(t);
  const path = fixturePath(root);
  const target = join(root, "target.synthetic.json");
  const fixture = await capture(stub().fetchImpl);
  writeFileSync(target, JSON.stringify(fixture));
  symlinkSync(target, path);
  assert.equal(runGate(path).status, 1);
});

test.todo("TODO(frontier: F2) qualified historical raw account hashes and independent exact provider parity corpus");
test.todo("TODO(frontier: F6) qualify executed provenance and native parity; public RPC observation alone is not execution proof");

test("a v1 or unknown-format response is refused by name before a second read, never captured as v0", async () => {
  for (const [version, message] of [
    [1, /Error: Unsupported transaction version: v1 capture is not supported$/],
    [2, /Error: Unsupported transaction version$/],
    ["v1", /Error: Unsupported transaction version$/],
  ]) {
    const pair = responses();
    for (const view of Object.values(pair)) view.version = version;
    const { calls, fetchImpl } = stub(pair);
    await assert.rejects(async () => capture(fetchImpl), message);
    assert.equal(calls.length, 1, "refused on the first view, without the base64 read");
    assert.equal(calls[0].body.params[1].maxSupportedTransactionVersion, 1);
  }
});

// Kept here: audit documents cite line numbers above.
import { inspect } from "node:util";

const credential = "invented-credential-marker";
const recordedName = primary + "-" + signature.slice(0, 12) + ".recorded.json";

/** Expect one fixed message, and no trace of a credential anywhere on the error. */
function refusal(message) {
  return error => {
    assert.ok(error instanceof Error);
    assert.equal(error.message, message);
    assert.equal(error.cause, undefined);
    assert.ok(!inspect(error, { depth: Infinity, showHidden: true }).includes(credential));
    return true;
  };
}
/** A transport that must never be reached. */
function sealed() {
  const seen = { calls: 0 };
  seen.fetchImpl = async () => { seen.calls++; throw new Error("unexpected transport"); };
  return seen;
}
const evidence = (fetchImpl, overrides = {}) =>
  captureTransactionEvidence({ cluster, signature, programId: primary }, opts(fetchImpl, overrides));
/** Apply one change to both views, so only a check inside a view can catch it. */
function bothViews(change) {
  const pair = responses();
  for (const view of Object.values(pair)) change(view);
  return pair;
}

test("endpointFor accepts only the two pinned roots and never echoes a refused URL", () => {
  assert.equal(endpointFor("devnet", env).href, rpcUrl);
  assert.equal(endpointFor("devnet", { ...env, BARK_RPC_URL: rpcUrl.slice(0, -1) }).href, rpcUrl);

  const query = "?" + ["api", "key"].join("-") + "=" + credential;
  const refused = [
    rpcUrl + query,
    rpcUrl + "#" + credential,
    rpcUrl + credential,
    rpcUrl + credential + "/..",
    "https://" + credential + "@" + sdkHost + "/",
    "https://user:" + credential + "@" + sdkHost + "/",
    "https://" + sdkHost + "@" + credential + ".example.invalid/",
    "https://" + sdkHost + "." + credential + ".example.invalid/",
    ...["http", "ws", "wss", "ftp", "file", "data", "javascript"].map(scheme => scheme + "://" + sdkHost + "/" + query),
    "//" + sdkHost + "/" + query,
    "https://[" + credential,
    "https://%" + credential,
    credential,
    "https://" + sdkHost.toUpperCase() + "/",
    "https://" + sdkHost + "./",
    "https://" + sdkHost + ":443/",
    rpcUrl + "/",
    " " + rpcUrl,
    rpcUrl + "\n",
    rpcUrl.replace("//", "\\\\"),
    "", undefined, null, 5, [rpcUrl], new URL(rpcUrl), { toString: () => rpcUrl },
  ];
  const message = "Set BARK_RPC_URL to the official public HTTPS cluster root without credentials";
  for (const value of refused) {
    assert.throws(() => endpointFor("devnet", { ...env, BARK_RPC_URL: value }), refusal(message));
  }
});

test("endpointFor refuses unknown clusters and a missing environment with fixed messages", () => {
  for (const name of ["testnet", "localnet", "mainnet", "Devnet", "devnet ", "", "__proto__", credential, undefined, null, 1, ["devnet"]]) {
    assert.throws(() => endpointFor(name, { ...env, BARK_MAINNET_READ: "1" }),
      refusal("Declare devnet or mainnet-beta as the cluster"));
  }
  for (const missing of [undefined, null, credential, []]) {
    assert.throws(() => endpointFor("devnet", missing),
      refusal("Set BARK_CAPTURE_ENABLED=1 to enable public transaction capture"));
  }
  // Each cluster is bound to its own host.
  const mainnetRoot = "https://api.mainnet-beta.solana.com/";
  for (const [name, root] of [["devnet", mainnetRoot], ["mainnet-beta", rpcUrl]]) {
    assert.throws(() => endpointFor(name, { ...env, BARK_RPC_URL: root, BARK_MAINNET_READ: "1" }), /official public HTTPS/);
  }
});

test("the command line refuses a credential URL without printing it", t => {
  const out = fixturePath(tempDir(t));
  const run = spawnSync(process.execPath, [fileURLToPath(new URL("./capture-tx.mjs", import.meta.url)), ...args(out)], {
    encoding: "utf8",
    env: { BARK_CAPTURE_ENABLED: "1", BARK_RPC_URL: "https://" + credential + ".example.invalid/" + credential },
  });
  assert.equal(run.status, 1);
  assert.equal(run.stdout, "");
  assert.equal(run.stderr, "Set BARK_RPC_URL to the official public HTTPS cluster root without credentials\n");
  assert.equal(existsSync(out), false);
});

test("both capture functions refuse a malformed signature before any request", async () => {
  const seen = sealed();
  const bad = [
    encodeBase58(Buffer.alloc(63, 7)),
    encodeBase58(Buffer.alloc(65, 7)),
    "1" + signature,
    signature.slice(0, -1),
    primary,
    ...["0", "O", "I", "l", "+", "\u0000", "\u00e9"].map(symbol => symbol + signature.slice(1)),
    signature + "\n",
    " " + signature,
    "", undefined, null, 7, [signature], { toString: () => signature }, new String(signature),
  ];
  for (const value of bad) {
    for (const call of [captureTransaction, captureTransactionEvidence]) {
      await assert.rejects(() => call({ cluster, signature: value, programId: primary }, opts(seen.fetchImpl)),
        refusal("Expected a public transaction signature"));
    }
  }
  assert.equal(seen.calls, 0);
});

test("both capture functions refuse a missing or malformed request cleanly", async () => {
  const seen = sealed();
  for (const input of [undefined, null, credential, 5, [cluster, signature]]) {
    await assert.rejects(() => captureTransaction(input, opts(seen.fetchImpl)),
      refusal("Expected a cluster and a public transaction signature"));
    await assert.rejects(() => captureTransactionEvidence(input, opts(seen.fetchImpl)),
      refusal("Expected a public discovery program address"));
  }
  for (const programId of [undefined, null, "", signature, "0" + primary.slice(1), [primary]]) {
    await assert.rejects(() => captureTransactionEvidence({ cluster, signature, programId }, opts(seen.fetchImpl)),
      refusal("Expected a public discovery program address"));
  }
  assert.equal(seen.calls, 0);
});

test("a malformed JSON-RPC envelope is refused on either read", async () => {
  const error = { code: -32000, message: credential, data: { url: rpcUrl + credential } };
  const envelopes = [
    () => null, () => [], () => 5, () => credential, () => ({}),
    reply => [reply],
    reply => ({ ...reply, jsonrpc: "1.0" }),
    reply => ({ ...reply, jsonrpc: 2 }),
    reply => ({ ...reply, id: String(reply.id) }),
    reply => ({ ...reply, id: reply.id + 1 }),
    reply => ({ ...reply, id: null }),
    ({ id, jsonrpc }) => ({ id, jsonrpc }),
    ({ id, jsonrpc }) => ({ id, jsonrpc, error }),
    reply => ({ ...reply, error }),
    reply => ({ ...reply, error: null }),
    reply => ({ ...reply, result: null }),
    reply => ({ ...reply, result: [reply.result] }),
    reply => ({ ...reply, result: credential }),
  ];
  for (const position of [1, 2]) {
    for (const envelope of envelopes) {
      for (const run of [capture, evidence]) {
        const { calls, fetchImpl } = stub();
        await assert.rejects(() => run(async (...request) => {
          const response = await fetchImpl(...request);
          return calls.length === position ? Response.json(envelope(await response.json())) : response;
        }), refusal("Public RPC returned an error, missing transaction or invalid envelope"));
        assert.equal(calls.length, position, "no request follows a refused reply");
      }
    }
  }
});

test("transport and HTTP failures keep request URLs and nested causes out of the error", async () => {
  const cause = new Error(rpcUrl + credential);
  const transport = "Public RPC transport or JSON failure", http = "Public RPC HTTP failure";
  for (const [fetchImpl, message] of [
    [async () => { throw new TypeError(credential, { cause }); }, transport],
    [async () => { throw credential; }, transport],
    [async () => undefined, transport],
    [async () => ({ ok: true, json: async () => { throw cause; } }), transport],
    [async () => new Response("{" + credential), transport],
    [async () => new Response(credential, { status: 429, headers: { "x-provider": credential } }), http],
    [async () => ({ ok: true, redirected: true, url: rpcUrl + credential, json: async () => ({}) }), http],
    [async () => ({ ok: credential }), http],
  ]) {
    await assert.rejects(() => capture(fetchImpl), refusal(message));
    await assert.rejects(() => evidence(fetchImpl), refusal(message));
  }
});

test("a malformed first view is refused before the second read", async () => {
  const slot = "RPC slot is absent or not a safe nonnegative integer";
  const time = "RPC block time is not a safe integer";
  const outcome = "Invalid transaction error observation";
  const disagree = "Transaction error and status observations disagree";
  const lamports = "Account balances do not match the account list";
  const failure = { InstructionError: [0, "InvalidArgument"] };
  const faults = [
    ...[undefined, null, "123456", 1.5, -1, [1]].map(value => [view => { view.slot = value; }, slot]),
    ...["0", 1.5, {}, true].map(value => [view => { view.blockTime = value; }, time]),
    ...[[], credential, 1].map(value => [view => { view.meta = value; }, "Invalid transaction metadata"]),
    ...["", false, 0, [], {}, { One: 1, Two: 2 }].map(value => [view => {
      view.meta.err = value;
      delete view.meta.status;
    }, outcome]),
    // The same view claims two different outcomes.
    [view => { view.meta.err = failure; }, disagree],
    [view => { view.meta.status = { Err: failure }; }, disagree],
    [view => { delete view.meta.err; }, disagree],
    [view => { view.meta.err = failure; view.meta.status = { Err: "AccountInUse" }; }, disagree],
    [view => { view.meta.status = { Ok: null, Err: failure }; }, disagree],
    [view => { view.meta.status = {}; }, disagree],
    [view => { view.meta.status = "Ok"; }, disagree],
    ...["preBalances", "postBalances"].flatMap(field => [
      [view => { view.meta[field].pop(); }, lamports],
      [view => { view.meta[field].push(0); }, lamports],
      [view => { view.meta[field][0] = -1; }, lamports],
      [view => { view.meta[field][0] = 0.5; }, lamports],
      [view => { view.meta[field][0] = "1"; }, lamports],
      [view => { view.meta[field] = {}; }, lamports],
    ]),
  ];
  for (const [change, message] of faults) {
    for (const run of [capture, evidence]) {
      const { calls, fetchImpl } = stub(bothViews(change));
      await assert.rejects(() => run(fetchImpl), refusal(message));
      assert.equal(calls.length, 1);
    }
  }
});

test("both views must agree on fee, lamport balances and outcome", async () => {
  const observations = "RPC encodings disagree on transaction observations";
  for (const [change, message] of [
    [meta => { meta.fee++; }, observations],
    [meta => { delete meta.fee; }, observations],
    [meta => { meta.preBalances[4]++; }, observations],
    [meta => { meta.postBalances.pop(); }, observations],
    [meta => { delete meta.postBalances; }, observations],
    // Without the older status field, only the outcome check sees a dropped err.
    [(meta, parsed) => { delete meta.err; delete meta.status; delete parsed.status; }, "RPC encodings disagree on transaction status"],
  ]) {
    for (const run of [capture, evidence]) {
      const pair = responses();
      change(pair.raw.meta, pair.parsed.meta);
      await assert.rejects(() => run(stub(pair).fetchImpl), refusal(message));
    }
  }
});

test("evidence keeps succeeded, failed and unknown outcomes distinct", async () => {
  const observed = [{ outerIndex: 0, innerIndex: null, discriminator: null }, { outerIndex: 0, innerIndex: 1, discriminator: null }];
  const success = await evidence(stub().fetchImpl);
  assert.equal(success.status, "succeeded");
  assert.deepEqual(success.observations, observed);
  assert.deepEqual(success.fixture, await capture(stub().fetchImpl));

  for (const err of ["AccountInUse", { InstructionError: [0, { Custom: 6001 }] }]) {
    const failed = await evidence(stub(bothViews(({ meta }) => { meta.err = err; meta.status = { Err: err }; })).fetchImpl);
    assert.equal(failed.status, "failed");
    const withoutOlderField = await evidence(stub(bothViews(({ meta }) => { meta.err = err; delete meta.status; })).fetchImpl);
    assert.equal(withoutOlderField.status, "failed");
  }

  const unreported = await evidence(stub(bothViews(({ meta }) => { delete meta.err; delete meta.status; })).fetchImpl);
  assert.equal(unreported.status, "unknown");
  const unavailable = await evidence(stub(bothViews(view => { view.meta = null; })).fetchImpl);
  assert.equal(unavailable.status, "unknown");
  assert.equal(unavailable.fixture.preTokenBalances, null);
  assert.deepEqual(unavailable.observations, observed.slice(0, 1));
});

test("lamport balances above the safe integer range are accepted", async () => {
  // A devnet faucet account can hold more lamports than a double counts exactly.
  const pair = bothViews(({ meta }) => { meta.preBalances[4] = meta.postBalances[4] = 500_000_000_000_000_000; });
  validateRecordedFixture(await capture(stub(pair).fetchImpl));
  // Absent balances stay unavailable: nothing is invented for them.
  const absent = bothViews(({ meta }) => { delete meta.preBalances; meta.postBalances = null; });
  validateRecordedFixture(await capture(stub(absent).fetchImpl));
});

test("observationStatus reads only an absent record or field as unknown", () => {
  for (const record of [undefined, null, {}, { status: { Ok: null } }]) assert.equal(observationStatus(record), "unknown");
  assert.equal(observationStatus({ err: null }), "succeeded");
  for (const err of ["AccountInUse", { DuplicateInstruction: 5 }]) assert.equal(observationStatus({ err }), "failed");
  for (const record of ["", credential, 0, true, [], [null]]) {
    assert.throws(() => observationStatus(record), refusal("Invalid transaction outcome observation"));
  }
  for (const err of [undefined, "", 0, false, [], ["AccountInUse"], {}, { One: 1, Two: 2 }]) {
    assert.throws(() => observationStatus({ err }), refusal("Invalid transaction error observation"));
  }
});

test("capture refuses parent segments in the output path before any request", async t => {
  const root = tempDir(t);
  const out = fixturePath(root);
  const outside = join(root, "outside");
  mkdirSync(outside);
  const seen = sealed();
  for (const path of [
    // Joined by hand: path.join would remove the segments under test.
    [root, "outside", "..", cluster, recordedName].join("/"),
    [root, cluster, "..", cluster, recordedName].join("/"),
    [root, "missing", "..", cluster, recordedName].join("/"),
    [root, "outside\\..\\" + cluster, cluster, recordedName].join("/"),
    ["..", cluster, recordedName].join("/"),
    relative(process.cwd(), out),
  ]) {
    assert.ok(path.includes(".."));
    await assert.rejects(() => runCapture(args(path), opts(seen.fetchImpl)),
      refusal("Output path must not contain parent directory segments"));
  }
  assert.equal(seen.calls, 0);
  assert.deepEqual(readdirSync(join(root, cluster)), []);
  assert.deepEqual(readdirSync(outside), []);
  // Two dots inside a name are not a parent segment.
  const dotted = fixturePath(join(root, "run..1"));
  await runCapture(args(dotted), opts(stub().fetchImpl));
  assert.deepEqual(readdirSync(join(root, "run..1", cluster)), [recordedName]);
});

test("capture refuses a missing or symlinked output directory before any request", async t => {
  const root = tempDir(t);
  const victim = join(root, "victim");
  mkdirSync(join(victim, cluster), { recursive: true });
  const direct = join(root, "direct"), file = join(root, "file");
  mkdirSync(direct);
  mkdirSync(file);
  symlinkSync(join(victim, cluster), join(direct, cluster), "dir");
  symlinkSync(victim, join(root, "ancestor"), "dir");
  writeFileSync(join(file, cluster), "not a directory");
  const seen = sealed();
  for (const parent of [direct, join(root, "ancestor"), file, join(root, "missing")]) {
    await assert.rejects(() => runCapture(args(join(parent, cluster, recordedName)), opts(seen.fetchImpl)),
      refusal("Capture output directory must already exist without symbolic links"));
  }
  assert.equal(seen.calls, 0);
  assert.deepEqual(readdirSync(join(victim, cluster)), []);
});

test("capture refuses any existing output and leaves it unchanged", async t => {
  const root = tempDir(t);
  const out = fixturePath(root), target = join(root, "target.synthetic.json");
  const seen = sealed();
  const refuse = () => assert.rejects(() => runCapture(args(out), opts(seen.fetchImpl)), refusal("Capture output already exists"));
  symlinkSync(target, out);
  await refuse();
  assert.equal(existsSync(target), false, "a dangling link is not followed");
  writeFileSync(target, "retained evidence");
  await refuse();
  assert.equal(readFileSync(target, "utf8"), "retained evidence");
  rmSync(out);
  mkdirSync(out);
  await refuse();
  assert.deepEqual(readdirSync(out), []);
  assert.equal(seen.calls, 0);
});

test("an output directory swapped during the requests receives no evidence", async t => {
  const swaps = {
    symlink: (directory, victim) => symlinkSync(victim, directory, "dir"),
    directory: directory => mkdirSync(directory),
  };
  for (const [kind, swap] of Object.entries(swaps)) {
    const root = tempDir(t);
    const out = fixturePath(root), directory = join(root, cluster), moved = join(root, "moved"), victim = join(root, "victim");
    mkdirSync(victim);
    const { calls, fetchImpl } = stub();
    await assert.rejects(() => runCapture(args(out), opts(async (...request) => {
      const response = await fetchImpl(...request);
      if (calls.length === 2) {
        renameSync(directory, moved);
        swap(directory, victim);
      }
      return response;
    })), refusal(kind === "symlink" ? "Capture output directory must already exist without symbolic links" :
      "Capture output directory changed during capture"));
    for (const place of [directory, moved, victim]) assert.deepEqual(readdirSync(place), [], kind + " swap");
  }
});

test("a link planted at the output mid-capture is not followed", async t => {
  const root = tempDir(t);
  const out = fixturePath(root), target = join(root, "target.synthetic.json");
  const { calls, fetchImpl } = stub();
  await assert.rejects(() => runCapture(args(out), opts(async (...request) => {
    const response = await fetchImpl(...request);
    if (calls.length === 2) symlinkSync(target, out);
    return response;
  })), refusal("Capture output unavailable or already exists"));
  assert.equal(existsSync(target), false);
  assert.deepEqual(readdirSync(join(root, cluster)), [recordedName], "staging is removed");
});
