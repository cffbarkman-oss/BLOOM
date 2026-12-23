import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import {
  existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, symlinkSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { encodeBase58, decodeBase58 } from "../packages/solana/dist/src/base58.js";
import { runDiscovery } from "./discover-tx.mjs";
import { candidatePrograms, classifyTransaction } from "./devnet-programs.mjs";
import { corpusRecordFilename, readProgramCorpus } from "./recorded-corpus.mjs";

// Public candidate identity, but every response, signature and instruction
// observation is invented. The raw view contains only a synthetic signature
// prefix (not a serialized transaction). Never use a network fetch in tests.
const programId = "DRay6fNdQ5J82H7xV6uq2aV3mNrUZ1J4PgSKsWgptcm6";
const other = encodeBase58(Buffer.alloc(32, 6));
const payer = encodeBase58(Buffer.alloc(32, 7));
const sig = byte => encodeBase58(Buffer.alloc(64, byte));
const rpcUrl = "https://api.devnet.solana.com/";
const env = { BARK_CAPTURE_ENABLED: "1", BARK_RPC_URL: rpcUrl };
const capturedAt = "2026-12-05T05:06:07.000Z";
const instructionDiscriminator = name => createHash("sha256").update("global:" + name).digest().subarray(0, 8);
const instructionData = name => encodeBase58(Buffer.concat([instructionDiscriminator(name), Buffer.of(7, 9, 11)]));

function tempDir(t) {
  const root = mkdtempSync(join(tmpdir(), "bark-discovery-test.synthetic."));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const devnet = join(root, "devnet");
  mkdirSync(devnet);
  return devnet;
}
function args(limit, before) {
  return ["--cluster", "devnet", "--program", programId, "--limit", String(limit),
    ...(before === undefined ? [] : ["--before", before])];
}
function listed(signature, slot, err = null) {
  return { signature, slot, err, memo: null, blockTime: null, confirmationStatus: "finalized" };
}
function pair(row, { names = ["buy_exact_in"], inner = false, logs = [], missing = false } = {}) {
  const target = name => ({ programId, accounts: [payer], data: instructionData(name), stackHeight: inner ? 2 : null });
  const meta = {
    err: row.err,
    preTokenBalances: [],
    postTokenBalances: [],
    logMessages: logs,
    innerInstructions: inner ? [{ index: 0, instructions: names.map(target) }] : [],
  };
  const parsed = {
    slot: row.slot,
    blockTime: null,
    version: "legacy",
    transaction: { signatures: [row.signature], message: {
      accountKeys: [payer, other, programId],
      instructions: inner ? [{ programId: other, accounts: [payer], data: "2", stackHeight: null }] : names.map(target),
    } },
    meta,
  };
  const raw = {
    slot: row.slot, blockTime: null, version: "legacy",
    transaction: [Buffer.concat([Buffer.of(1), decodeBase58(row.signature), Buffer.of(255)]).toString("base64"), "base64"],
    meta: structuredClone(meta),
  };
  if (inner) raw.meta.innerInstructions = [{
    index: 0, instructions: names.map(name => ({ programIdIndex: 2, accounts: [0], data: instructionData(name), stackHeight: 2 })),
  }];
  if (missing) {
    delete parsed.meta.err;
    delete raw.meta.err;
  }
  return { parsed, raw };
}
function fixture(root, signature) {
  return JSON.parse(readFileSync(join(root, programId, corpusRecordFilename(signature)), "utf8"));
}
function stub(pages, pairs) {
  const history = [], waits = [], order = [], progress = [];
  const queue = [...pages];
  const fetchImpl = async (url, options) => {
    const body = JSON.parse(options.body);
    history.push(body);
    order.push("rpc");
    assert.equal(String(url), rpcUrl);
    assert.equal(options.method, "POST");
    assert.equal(options.redirect, "error");
    assert.equal(options.credentials, "omit");
    const headers = new Headers(options.headers);
    assert.equal(headers.has("authorization"), false);
    assert.equal(headers.has("cookie"), false);
    assert.equal(body.jsonrpc, "2.0");
    assert.equal(body.params.length, 2);
    assert.equal(body.params[1].commitment, "finalized");
    let result;
    switch (body.method) {
      case "getSignaturesForAddress": {
        assert.equal(body.params[0], programId);
        assert.ok(queue.length, "unexpected additional page");
        result = queue.shift();
        break;
      }
      case "getTransaction": {
        const observations = pairs.get(body.params[0]);
        assert.ok(observations, "unexpected signature");
        const { encoding, maxSupportedTransactionVersion } = body.params[1];
        assert.equal(maxSupportedTransactionVersion, 1);
        assert.ok(["jsonParsed", "base64"].includes(encoding));
        result = encoding === "jsonParsed" ? observations.parsed : observations.raw;
        break;
      }
      default: assert.fail("unexpected RPC method");
    }
    return Response.json({ jsonrpc: "2.0", id: body.id, result });
  };
  return {
    history, waits, order, progress, queue,
    options: {
      env, fetchImpl, now: () => new Date(capturedAt),
      wait: async ms => { waits.push(ms); order.push("wait"); },
      onProgress: cursor => progress.push(cursor),
    },
  };
}

test("discovery refuses disabled or missing opt-in, unsuitable endpoint, and invalid flags before RPC", async t => {
  const root = tempDir(t);
  const canonical = args(2);
  const missingProgram = canonical.slice(0, 2).concat(canonical.slice(4));
  const malformedArgs = [
    missingProgram,
    [...canonical, "--limit", "1"],
    [...canonical, "--out", "unexpected.json"],
    args("2.5"), args("0"), args("-1"), args("1e2"), args("1001"), args(1, "not-a-signature"),
    ["--cluster", "mainnet-beta", ...canonical.slice(2)],
    [...canonical.slice(0, 3), other, ...canonical.slice(4)],
  ];
  const badEnvs = [
    {}, { ...env, BARK_CAPTURE_ENABLED: "true" }, { ...env, BARK_RPC_URL: "" },
    { ...env, BARK_RPC_URL: "http://rpc.example.invalid" },
    { ...env, BARK_RPC_URL: "https://rpc.example.invalid/" },
    { ...env, BARK_RPC_URL: "https://invented-user@rpc.example.invalid" },
    { ...env, BARK_RPC_URL: "https://rpc.example.invalid/provider-path" },
    { ...env, BARK_RPC_URL: "https://rpc.example.invalid/?token=invented" },
    { ...env, BARK_RPC_URL: "https://rpc.example.invalid/#invented" },
    { ...env, BARK_RPC_URL: "https://api.mainnet-beta.solana.com/" },
  ];
  let calls = 0;
  const options = {
    corpusRoot: root, env,
    fetchImpl: async () => { calls++; throw new Error("unexpected fetch"); },
    wait: async () => assert.fail("unexpected rate delay"),
  };
  for (const input of malformedArgs) await assert.rejects(() => runDiscovery(input, options));
  for (const config of badEnvs) await assert.rejects(() => runDiscovery(canonical, { ...options, env: config }));
  assert.equal(calls, 0);
  assert.deepEqual(readdirSync(root), []);
});

test("discovery paginates finalized list using before, limits rows, and throttles all RPCs", async t => {
  const root = tempDir(t);
  const a = listed(sig(1), 2000), b = listed(sig(2), 1999), c = listed(sig(3), 1998);
  const pages = [[a, b], [c]];
  const io = stub(pages, new Map([[a.signature, pair(a)], [b.signature, pair(b, { inner: true, names: ["sell_exact_out"] })], [c.signature, pair(c, { names: ["migrate_to_cpswap"] })]]));
  const manifest = await runDiscovery(args(3, sig(8)), { ...io.options, corpusRoot: root });
  assert.equal(io.queue.length, 0);
  const listCalls = io.history.filter(body => body.method === "getSignaturesForAddress");
  assert.deepEqual(listCalls.map(body => body.params[1]), [
    { commitment: "finalized", limit: 3, before: sig(8) },
    { commitment: "finalized", limit: 1, before: b.signature },
  ]);
  assert.deepEqual(io.history.map(body => body.method), [
    "getSignaturesForAddress", "getTransaction", "getTransaction", "getTransaction", "getTransaction",
    "getSignaturesForAddress", "getTransaction", "getTransaction",
  ]);
  assert.deepEqual(io.waits, Array(7).fill(500));
  assert.deepEqual(io.order, ["rpc", ...Array.from({ length: 7 }, () => ["wait", "rpc"]).flat()]);
  assert.deepEqual(io.progress, [a.signature, b.signature, c.signature]);
  assert.deepEqual(manifest.counts, { buy: 1, sell: 1, migrate: 1, create: 0, failed: 0, unknown: 0 });
  assert.deepEqual(manifest.slotRange, { min: "1998", max: "2000" });
  assert.equal(manifest.capturedAt, capturedAt);

  const top = fixture(root, a.signature);
  assert.equal(top.recorded, true);
  assert.equal(top.synthetic, false);
  assert.equal(top.classification, "buy");
  assert.deepEqual(top.observations, [{ outerIndex: 0, innerIndex: null, discriminator: instructionDiscriminator("buy_exact_in").toString("hex") }]);
  const nested = fixture(root, b.signature);
  assert.equal(nested.classification, "sell");
  assert.equal(nested.fixture.programId, other, "candidate can appear only in inner instructions");
  assert.deepEqual(nested.observations, [{ outerIndex: 0, innerIndex: 0, discriminator: instructionDiscriminator("sell_exact_out").toString("hex") }]);
  assert.equal(JSON.stringify(nested).includes(instructionData("sell_exact_out")), false, "arguments not persisted");
  assert.deepEqual(readProgramCorpus(join(root, programId), programId).manifest, manifest);
});

test("discovery bounds a large page and stops at empty history without treating absence as evidence", async t => {
  const root = tempDir(t);
  const io = stub([[]], new Map());
  const manifest = await runDiscovery(args(101), { ...io.options, corpusRoot: root });
  assert.equal(io.history.length, 1);
  assert.equal(io.history[0].params[1].limit, 100);
  assert.equal(io.history[0].params[1].before, undefined);
  assert.equal(manifest.slotRange, null);
  assert.equal(manifest.capturedAt, null);
  assert.deepEqual(manifest.counts, { buy: 0, sell: 0, migrate: 0, create: 0, failed: 0, unknown: 0 });
});

test("partial discovery failure preserves records for no-clobber resume", async t => {
  const root = tempDir(t);
  const a = listed(sig(3), 2000), b = listed(sig(4), 1999);
  const broken = pair(b);
  broken.raw.slot++;
  const io = stub([[a, b]], new Map([[a.signature, pair(a)], [b.signature, broken]]));
  await assert.rejects(() => runDiscovery(args(2), { ...io.options, corpusRoot: root }));
  const directory = join(root, programId);
  const path = join(directory, corpusRecordFilename(a.signature));
  const original = readFileSync(path, "utf8");
  assert.equal(existsSync(join(directory, corpusRecordFilename(b.signature))), false);
  assert.deepEqual(io.progress, [a.signature]);
  const resumed = stub([[a, b]], new Map([[b.signature, pair(b)]]));
  const manifest = await runDiscovery(args(2), { ...resumed.options, corpusRoot: root });
  assert.deepEqual(resumed.history.map(body => body.method), ["getSignaturesForAddress", "getTransaction", "getTransaction"]);
  assert.equal(readFileSync(path, "utf8"), original, "existing record was not overwritten");
  assert.equal(manifest.counts.buy, 2);
  assert.deepEqual(readProgramCorpus(directory, programId).manifest, manifest);

  const conflicting = stub([[{ ...a, slot: a.slot + 1 }]], new Map());
  await assert.rejects(() => runDiscovery(args(1), { ...conflicting.options, corpusRoot: root }));
  assert.equal(conflicting.history.length, 1);
  assert.equal(readFileSync(path, "utf8"), original);
});

test("discovery refuses malformed or repeated pagination entries without spinning", async t => {
  const root = tempDir(t);
  const row = listed(sig(1), 500);
  for (const page of [
    [{ ...row, signature: "invalid" }],
    [{ ...row, slot: -1 }],
    [{ ...row, slot: Number.MAX_SAFE_INTEGER + 1 }],
    [{ ...row, confirmationStatus: "confirmed" }],
    [row, row],
  ]) {
    const io = stub([page], new Map());
    await assert.rejects(() => runDiscovery(args(2), { ...io.options, corpusRoot: root }));
    assert.equal(io.history.length, 1, "validate page before capture");
  }
  const io = stub([[row], [row]], new Map([[row.signature, pair(row)]]));
  await assert.rejects(() => runDiscovery(args(2), { ...io.options, corpusRoot: root }));
  assert.equal(io.history.length, 4);
  assert.deepEqual(io.progress, [row.signature]);
});

test("failed, absent, and conflicting action observations do not inflate successful fill classes", async t => {
  const root = tempDir(t);
  const failed = listed(sig(4), 400, { InstructionError: [0, "InvalidArgument"] });
  const mixed = listed(sig(5), 399), unobserved = listed(sig(6), 398);
  delete unobserved.err;
  const io = stub([[failed, mixed, unobserved]], new Map([
    [failed.signature, pair(failed)],
    [mixed.signature, pair(mixed, { names: ["buy_exact_in", "sell_exact_in"] })],
    [unobserved.signature, pair(unobserved, { missing: true })],
  ]));
  const manifest = await runDiscovery(args(3), { ...io.options, corpusRoot: root });
  assert.deepEqual(manifest.counts, { buy: 0, sell: 0, migrate: 0, create: 0, failed: 1, unknown: 2 });
  assert.equal(fixture(root, failed.signature).status, "failed");
  assert.equal(fixture(root, unobserved.signature).status, "unknown");
});

test("secret-shaped provider observations and inconsistent listing status fail before publication", async t => {
  const root = tempDir(t);
  const row = listed(sig(7), 123);
  const marker = ["api", "key"].join("_") + "=invented-marker";
  const bad = pair(row, { logs: ["Program log: " + marker] });
  const disagree = pair({ ...row, err: { InstructionError: [0, "InvalidArgument"] } });
  for (const observations of [bad, disagree]) {
    const io = stub([[row]], new Map([[row.signature, observations]]));
    await assert.rejects(() => runDiscovery(args(1), { ...io.options, corpusRoot: root }), error => {
      assert.ok(!error.message.includes(marker));
      return true;
    });
    assert.equal(existsSync(join(root, programId, corpusRecordFilename(row.signature))), false);
  }
});

// Refusals are fixed text without markers, paths or original errors.
async function refusal(run, pattern, ...hidden) {
  let caught;
  await assert.rejects(run, error => { caught = error; return true; });
  assert.match(caught.message, pattern);
  assert.equal(caught.cause, undefined);
  for (const text of hidden) assert.equal((caught.message + caught.stack).includes(text), false, "refusal leaked input");
}
const offline = root => ({
  corpusRoot: root, env,
  fetchImpl: async () => assert.fail("unexpected fetch"),
  wait: async () => assert.fail("unexpected rate delay"),
});

test("each flag mistake is named without echoing the rejected text", async t => {
  const root = tempDir(t);
  const marker = "invented-marker";
  const canonical = args(2);
  for (const [input, pattern] of [
    [[...canonical, "--" + marker, "1"], /^Unknown flag; expected --cluster/u],
    [[...canonical, "--limit=" + marker, "1"], /^Unknown flag/u],
    [[marker, ...canonical], /^Unknown flag/u],
    [[...canonical, "--cluster", marker], /^Repeated flag/u],
    [canonical.slice(0, -1), /^Missing flag argument/u],
    [[...canonical, "--before", ""], /^Missing flag argument/u],
    [["--cluster", "--program", programId, "--limit", "2"], /^Missing flag argument/u],
    [["--cluster", marker, ...canonical.slice(2)], /^Discovery is devnet-only$/u],
    [["--cluster", "devnet ", ...canonical.slice(2)], /^Discovery is devnet-only$/u],
    [["--cluster", "Devnet", ...canonical.slice(2)], /^Discovery is devnet-only$/u],
    [args("01"), /between 1 and 1000$/u], [args("1\n"), /between 1 and 1000$/u],
    [args("+1"), /between 1 and 1000$/u], [args("0x1"), /between 1 and 1000$/u],
    [args("10000"), /between 1 and 1000$/u], [args("Infinity"), /between 1 and 1000$/u],
    [[], /^Discovery is devnet-only$/u],
  ]) await refusal(() => runDiscovery(input, offline(root)), pattern, marker);
  assert.deepEqual(readdirSync(root), []);
});

test("the command line refuses bad input with fixed text", () => {
  const script = fileURLToPath(new URL("./discover-tx.mjs", import.meta.url));
  const marker = "invented-marker";
  // Both runs stop in validation. The second has no capture opt-in.
  for (const [input, message] of [
    [[...args(1), "--" + marker, "1"], /^Unknown flag; expected [^\n]+\n$/u],
    [args(1), /^Discovery rejected: [^\n]+\n$/u],
  ]) {
    const result = spawnSync(process.execPath, [script, ...input], { encoding: "utf8", env: { BARK_RPC_URL: rpcUrl } });
    assert.equal(result.status, 1);
    assert.equal(result.stdout, "");
    assert.match(result.stderr, message);
    assert.equal(result.stderr.includes(marker), false);
  }
});

test("output roots with traversal or a non-devnet name are refused before any directory exists", async t => {
  const root = tempDir(t), parent = dirname(root);
  const pattern = /^Corpus output root must be a devnet directory/u;
  for (const corpusRoot of [
    root + "/../devnet", root + "/../escaped/devnet", root + "/..", "../devnet", root + "\\..\\devnet",
    join(parent, "mainnet-beta"), join(root, "nested"), parent, "/", "", root + "\0", null, 7, [root],
  ]) await refusal(() => runDiscovery(args(1), offline(corpusRoot)), pattern, parent);
  assert.deepEqual(readdirSync(parent), ["devnet"]);
  assert.deepEqual(readdirSync(root), []);

  // Two dots inside a longer name are not a traversal segment.
  const dotted = join(parent, "a..b", "devnet");
  const manifest = await runDiscovery(args(1), { ...stub([[]], new Map()).options, corpusRoot: dotted });
  assert.deepEqual(readProgramCorpus(join(dotted, programId), programId).manifest, manifest);
});

test("symlinks at any output level are refused, targets untouched", async t => {
  for (const level of ["ancestor", "root", "program", "dangling", "manifest", "record"]) {
    await t.test(level, async t => {
      const root = tempDir(t), parent = dirname(root), outside = join(parent, "outside");
      const directory = join(root, programId);
      mkdirSync(outside);
      let corpusRoot = root;
      if (level === "ancestor") {
        symlinkSync(outside, join(parent, "alias"));
        corpusRoot = join(parent, "alias", "devnet");
      } else if (level === "root") {
        rmSync(root, { recursive: true });
        symlinkSync(outside, root);
      } else if (level === "program") {
        symlinkSync(outside, directory);
      } else if (level === "dangling") {
        symlinkSync(join(outside, "absent"), directory);
      } else {
        mkdirSync(directory);
        writeFileSync(join(outside, "target"), "untouched");
        symlinkSync(join(outside, "target"),
          join(directory, level === "manifest" ? "manifest.recorded.json" : corpusRecordFilename(sig(1))));
      }
      const before = readdirSync(outside);
      await refusal(() => runDiscovery(args(1), offline(corpusRoot)), /^(?:Nonregular corpus|Discovery rejected)/u, parent);
      assert.deepEqual(readdirSync(outside), before);
      if (before.length > 0) assert.equal(readFileSync(join(outside, "target"), "utf8"), "untouched");
    });
  }
});

// Run `act` while the numbered request is in flight, after the startup checks.
function during(io, request, act) {
  const { fetchImpl } = io.options;
  let count = 0;
  return { ...io.options, fetchImpl: async (...call) => {
    if (++count === request) act();
    return fetchImpl(...call);
  } };
}

test("a program directory swapped for a symlink during the run receives no output", async t => {
  const root = tempDir(t), parent = dirname(root), outside = join(parent, "outside");
  const directory = join(root, programId), row = listed(sig(1), 10);
  mkdirSync(outside);
  const io = stub([[row]], new Map([[row.signature, pair(row)]]));
  await refusal(() => runDiscovery(args(1), { ...during(io, 3, () => {
    renameSync(directory, join(parent, "moved"));
    symlinkSync(outside, directory);
  }), corpusRoot: root }), /^Corpus output unavailable/u, parent);
  assert.equal(io.history.length, 3);
  assert.deepEqual(readdirSync(outside), []);
  assert.deepEqual(readdirSync(join(parent, "moved")), ["manifest.recorded.json"]);
  assert.deepEqual(io.progress, [], "no cursor for an unpublished row");
});

test("a replaced program directory is refused even when it is an ordinary directory", async t => {
  const root = tempDir(t), directory = join(root, programId), row = listed(sig(1), 10);
  const io = stub([[row]], new Map([[row.signature, pair(row)]]));
  await refusal(() => runDiscovery(args(1), { ...during(io, 2, () => {
    renameSync(directory, join(dirname(root), "moved"));
    mkdirSync(directory);
  }), corpusRoot: root }), /^Corpus output unavailable/u);
  assert.deepEqual(readdirSync(directory), []);
});

test("files that appear or change during the run are never clobbered", async t => {
  const row = listed(sig(1), 10), record = corpusRecordFilename(row.signature), manifest = "manifest.recorded.json";
  for (const [name, act, kept] of [
    ["planted record", directory => writeFileSync(join(directory, record), "foreign"), record],
    ["rewritten manifest", directory => writeFileSync(join(directory, manifest), "foreign"), manifest],
    ["replaced manifest", directory => {
      writeFileSync(join(directory, "other"), "foreign");
      renameSync(join(directory, "other"), join(directory, manifest));
    }, manifest],
  ]) {
    await t.test(name, async t => {
      const root = tempDir(t), directory = join(root, programId);
      const io = stub([[row]], new Map([[row.signature, pair(row)]]));
      await refusal(() => runDiscovery(args(1), { ...during(io, 2, () => act(directory)), corpusRoot: root }),
        /^Corpus output unavailable, changed or already exists$/u, root);
      assert.equal(readFileSync(join(directory, kept), "utf8"), "foreign");
      assert.deepEqual(readdirSync(directory).filter(entry => entry.startsWith(".")), [], "staging removed");
      assert.deepEqual(io.progress, []);
    });
  }
});

test("a foreign file already in the program directory stops the run before RPC", async t => {
  for (const name of ["manifest.recorded.json", corpusRecordFilename(sig(1)), "notes.txt"]) {
    const root = tempDir(t), directory = join(root, programId);
    mkdirSync(directory);
    writeFileSync(join(directory, name), "foreign");
    await refusal(() => runDiscovery(args(1), offline(root)), /^Discovery rejected/u, root);
    assert.deepEqual(readdirSync(directory), [name]);
    assert.equal(readFileSync(join(directory, name), "utf8"), "foreign");
  }
});

test("every failed or malformed reply ends the run after one request without leaking it", async t => {
  const marker = "invented-marker";
  const row = listed(sig(1), 10);
  const reply = body => async (_url, options) => Response.json({ jsonrpc: "2.0", id: JSON.parse(options.body).id, ...body });
  const failures = {
    transport: async () => { throw new TypeError("fetch failed " + marker, { cause: new Error(marker) }); },
    timeout: async () => { throw new DOMException(marker, "TimeoutError"); },
    throttled: async () => new Response(marker, { status: 429, headers: { "retry-after": "1" } }),
    unavailable: async () => new Response(marker, { status: 503 }),
    redirected: async () => ({ ok: true, redirected: true, json: async () => ({ jsonrpc: "2.0", id: 1, result: [] }) }),
    html: async () => new Response("<html>" + marker),
    empty: async () => new Response(""),
    array: async () => Response.json([{ jsonrpc: "2.0", id: 1, result: [] }]),
    wrongId: async () => Response.json({ jsonrpc: "2.0", id: 9, result: [] }),
    rpcError: reply({ error: { code: -32005, message: marker } }),
    errorWithResult: reply({ error: null, result: [] }),
    missingResult: reply({}),
    nullPage: reply({ result: null }),
    objectPage: reply({ result: { 0: row, length: 1 } }),
    oversizedPage: reply({ result: [row, listed(sig(2), 9), listed(sig(3), 8)] }),
    nullRow: reply({ result: [null] }),
    textSlot: reply({ result: [{ ...row, slot: "10" }] }),
    ascending: reply({ result: [row, listed(sig(2), 11)] }),
    startingCursor: reply({ result: [listed(sig(8), 10)] }),
    badOutcome: reply({ result: [{ ...row, err: "" }] }),
  };
  for (const [name, fail] of Object.entries(failures)) {
    await t.test(name, async t => {
      const root = tempDir(t);
      let calls = 0;
      const progress = [];
      await refusal(() => runDiscovery(args(2, sig(8)), {
        // The delay must pass: a throwing one hides a second request.
        ...offline(root), wait: async () => {}, onProgress: cursor => progress.push(cursor),
        fetchImpl: async (...call) => { calls++; return fail(...call); },
      }), /^(?:Public (?:RPC HTTP|discovery RPC)|Invalid, unordered|Discovery rejected)/u, marker, rpcUrl);
      assert.equal(calls, 1);
      assert.deepEqual(progress, []);
      assert.deepEqual(readdirSync(join(root, programId)), ["manifest.recorded.json"]);
    });
  }
});

test("a transport failure during capture keeps earlier records", async t => {
  const marker = "invented-marker";
  const a = listed(sig(1), 10), b = listed(sig(2), 9);
  // Requests: one page, two reads for a, two reads for b.
  for (const request of [4, 5]) {
    const root = tempDir(t);
    const io = stub([[a, b]], new Map([[a.signature, pair(a)], [b.signature, pair(b)]]));
    await refusal(() => runDiscovery(args(2), {
      ...during(io, request, () => { throw new Error(marker); }), corpusRoot: root,
    }), /^Discovery rejected/u, marker, rpcUrl);
    assert.equal(io.history.length, request - 1, "no request follows the failure");
    assert.deepEqual(io.progress, [a.signature]);
    const { records } = readProgramCorpus(join(root, programId), programId);
    assert.deepEqual(records.map(record => record.fixture.signature), [a.signature]);
  }
});

test("discovery catalog pins four candidate devnet identities and discriminators without inferring swap direction", () => {
  const dbc = "dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN";
  const damm = "cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG";
  const cpmm = "DRaycpLY18LhpbydsBWbVJtxpNv9oXPgjRSfpF2bWpYb";
  const hashes = {
    [dbc]: ["63035b9a", "4a04b6a7", "f8fb9f81", "77827504", "9c129a70", "d6f8bf6e", "08866516", "cf3da4cc"].join(""),
    [damm]: ["7f5e5f5e", "9cab57cd", "208575dc", "53359676", "550e41ee", "0c19fc82", "2560fe10", "62fd3ac5"].join(""),
    [programId]: ["94f2405a", "89d172ef", "6cf63268", "2076455d", "ba927f9c", "103ed321", "78d0b237", "c643b3bb"].join(""),
    [cpmm]: ["e970d765", "469559c6", "2089c0cf", "0bdceb65", "24c36eb9", "fd1ae724", "4d1ef85d", "d3afcaac"].join(""),
  };
  assert.deepEqual(Object.keys(candidatePrograms).sort(), Object.keys(hashes).sort());
  for (const [id, hash] of Object.entries(hashes)) {
    const entry = candidatePrograms[id];
    assert.equal(entry.id, id);
    assert.equal(entry.idlSha256, hash);
    for (const [prefix, { instruction }] of Object.entries(entry.discriminators)) {
      assert.equal(prefix, instructionDiscriminator(instruction).toString("hex"));
    }
  }
  const witness = (name, index = 0) => ({ outerIndex: index, innerIndex: null, discriminator: instructionDiscriminator(name).toString("hex") });
  const checks = [
    [dbc, "initialize_virtual_pool_with_spl_token", "create"],
    [dbc, "migration_damm_v2", "migrate"],
    [dbc, "migration_damm_v2_create_metadata", "unknown"],
    [dbc, "swap2", "unknown"],
    [damm, "initialize_pool", "create"],
    [damm, "swap", "unknown"],
    [programId, "buy_exact_in", "buy"],
    [programId, "buy_exact_out", "buy"],
    [programId, "sell_exact_in", "sell"],
    [programId, "sell_exact_out", "sell"],
    [programId, "initialize_v2", "create"],
    [programId, "migrate_to_cpswap", "migrate"],
    [cpmm, "initialize_with_permission", "create"],
    [cpmm, "swap_base_input", "unknown"],
    [cpmm, "swap_base_output", "unknown"],
  ];
  for (const [id, instruction, classification] of checks) {
    const observations = [witness(instruction)];
    assert.equal(classifyTransaction(id, "succeeded", observations), classification, instruction);
    assert.equal(classifyTransaction(id, "failed", observations), "failed", instruction);
    assert.equal(classifyTransaction(id, "unknown", observations), "unknown", instruction);
  }
  const buy = witness("buy_exact_in");
  const sell = witness("sell_exact_out", 1);
  assert.equal(classifyTransaction(programId, "succeeded", [buy, sell]), "unknown");
  assert.equal(classifyTransaction(programId, "failed", [buy, sell]), "failed");
  assert.equal(classifyTransaction(programId, "failed", []), "unknown", "address alone is not an instruction witness");
  assert.equal(classifyTransaction(programId, "succeeded", [buy, { ...sell, discriminator: null }]), "unknown");
  assert.equal(classifyTransaction(programId, "succeeded", [{ ...buy, discriminator: "0".repeat(16) }]), "unknown");
  assert.equal(classifyTransaction(programId, "succeeded", [buy, witness("buy_exact_out", 1)]), "buy");
  assert.equal(classifyTransaction(dbc, "succeeded", [buy]), "unknown", "candidate discriminator tables are separate");
});

test.todo("TODO(frontier: F2) separately qualify per-path recorded final-fill, migration, and failure/refusal coverage against exact matching execution evidence");
test.todo("TODO(frontier: F6) qualify deployment and executed native parity; third-party discriminator labels do not prove final-fill or migration effects");
