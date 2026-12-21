/**
 * The rehearsal reads of plan-03 devnet-20: getGenesisHash, isBlockhashValid and getFinalizedReceipt.
 *
 * Replies recorded from the public devnet endpoint on 18 Dec 2026, keyless and read-only.
 * The node reported Agave 4.5.0. Every reply is replayed offline through an injected fetch.
 *
 * - getGenesisHash: the devnet genesis hash.
 * - isBlockhashValid at finalized commitment: true for a hash from getLatestBlockhash (finalized),
 *   false for the hash of a block 3000 slots older, false for 32 bytes of 7 (never a blockhash).
 * - getTransaction with the receipt config: a legacy System transfer of 1 lamport at slot 534573216.
 *   Its result is kept verbatim, except the signature (WaQFKtCQ...CuEpZwyx).
 *   Request and reply carry a stand-in made at run time.
 * - The same read failed with -32015 for a version 1 transaction (29AKrH4r...vMzY4dVW).
 *   It sat in the same block.
 *   Its message is cut after the first sentence; the client never shows it.
 * - A signature the node does not hold read null.
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import { encodeBase58 } from "../src/base58.js";
import { RECEIPT_READ_CONFIG, replayReceipts, type ReceiptTransactionReader } from "../src/receipt-replay.js";
import { RpcError, RpcTransportError, SolanaRpc } from "../src/rpc.js";

const DEVNET_GENESIS = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
const MAINNET_GENESIS = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";

/** From getLatestBlockhash (finalized) at context slot 534572617, lastValidBlockHeight 521558742. */
const RECENT_BLOCKHASH = "4kk45shvZJ7g1n6gHAof25kDCCmRyAH6xV4HDsdrcxMt";
/** The blockhash of slot 534569617, block height 521555631. */
const OLD_BLOCKHASH = "8LEwjQUdgMTD61HhFNSv7LQpBt8DSACZnDe9GUf1QQHF";
/** 32 bytes of 7: well formed, never a blockhash. */
const UNSEEN_BLOCKHASH = encodeBase58(new Uint8Array(32).fill(7));

const VALID_AT_FINALIZED = '{"context":{"apiVersion":"4.5.0","slot":534572622},"value":true}';
const OLD_AT_FINALIZED = '{"context":{"apiVersion":"4.5.0","slot":534572633},"value":false}';
const UNSEEN_AT_FINALIZED = '{"context":{"apiVersion":"4.5.0","slot":534572644},"value":false}';
/** The node's answer to a blockhash it cannot read. */
const INVALID_PARAM = '{"code":-32602,"message":"Invalid"}';
/** The refusal of a version 1 transaction read at version 0. Its message is cut (see above). */
const VERSION_ONE_REFUSED = '{"code":-32015,"message":"Transaction version (1) is not supported by the requesting client."}';

const SYSTEM = "11111111111111111111111111111111";
const PAYER = "HyAsnPj3rG86hEFtjpBCtmLP8scDLkomSFcPkmaMHyuj";
const RECIPIENT = "6FuY7QSGGetW1yofhDCvJCgqjZvLAEWxL4fC9PARZvQr";
/** Stand-in for the recorded signature: 64 bytes, made at run time. */
const SIGNATURE = encodeBase58(new Uint8Array(64).fill(0x5a));

/** The recorded getTransaction result, verbatim except the signature. */
function recordedReceipt(signature: string): string {
  return '{"blockTime":1797633435,"meta":{"computeUnitsConsumed":150,"costUnits":1481,"err":null,"fee":5000,'
    + '"innerInstructions":[],"loadedAddresses":{"readonly":[],"writable":[]},'
    + '"logMessages":["Program ' + SYSTEM + ' invoke [1]","Program ' + SYSTEM + ' success"],'
    + '"postBalances":[78875716,78895725,1],"postTokenBalances":[],"preBalances":[78880717,78895724,1],'
    + '"preTokenBalances":[],"rewards":[],"status":{"Ok":null}},"slot":534573216,'
    + '"transaction":{"message":{"accountKeys":["' + PAYER + '","' + RECIPIENT + '","' + SYSTEM + '"],'
    + '"header":{"numReadonlySignedAccounts":0,"numReadonlyUnsignedAccounts":1,"numRequiredSignatures":1},'
    + '"instructions":[{"accounts":[0,1],"data":"3Bxs412MvVNQj175","programIdIndex":2,"stackHeight":1}],'
    + '"recentBlockhash":"s8Wd9WeYqwdC3MgtkEoBoKhne2SyFvkLqYH7Hojde1N"},"signatures":["' + signature + '"]},'
    + '"transactionIndex":15,"version":"legacy"}';
}

/** Base58 text of `length` bytes, each `fill`. */
function bytes58(length: number, fill: number): string {
  return encodeBase58(new Uint8Array(length).fill(fill));
}

/** Swaps the last character for one outside the base58 alphabet. */
function withForeignChar(text: string, char: "0" | "O" | "I" | "l"): string {
  return text.slice(0, -1) + char;
}

interface Sent {
  method: string;
  params: unknown[];
  /** The request body exactly as sent. */
  body: string;
}

/** A client whose node answers request number `count` with `reply`. Requests count from 1. */
function answering(reply: (id: number, count: number) => Response, maxRetries = 0): { rpc: SolanaRpc; sent: Sent[] } {
  const sent: Sent[] = [];
  const rpc = new SolanaRpc({
    endpoint: "https://example.invalid",
    maxRetries,
    retryBaseMs: 1,
    retryMaxMs: 2,
    fetch: async (_input, init) => {
      const body = String(init?.body);
      const request = JSON.parse(body) as { id: number; method: string; params: unknown[] };
      sent.push({ method: request.method, params: request.params, body });
      return reply(request.id, sent.length);
    },
  });
  return { rpc, sent };
}

/** The node answers `result` (raw JSON text), members in devnet's order. */
function replaying(result: string): { rpc: SolanaRpc; sent: Sent[] } {
  return answering((id) => new Response(`{"jsonrpc":"2.0","result":${result},"id":${id}}`));
}

/** The node answers with the error object `error` (raw JSON text). */
function refusing(error: string, maxRetries = 0): { rpc: SolanaRpc; sent: Sent[] } {
  return answering((id) => new Response(`{"jsonrpc":"2.0","error":${error},"id":${id}}`), maxRetries);
}

/** The typed error for a malformed result; shape checks run after the HTTP exchange. */
function invalidResponse(error: unknown): boolean {
  assert.ok(error instanceof RpcError);
  assert.equal(error.code, 0);
  assert.equal(error.message, "invalid response (code=0, status=unknown, host=example.invalid)");
  return true;
}

/** Text that is not base58 of 32 bytes, as a node reply or as a blockhash. */
function notHashText(): string[] {
  return [
    "", "abc", bytes58(31, 9), bytes58(33, 9), "1".repeat(31), "1".repeat(33), "1".repeat(45),
    withForeignChar(DEVNET_GENESIS, "0"), withForeignChar(DEVNET_GENESIS, "O"),
    withForeignChar(DEVNET_GENESIS, "I"), withForeignChar(DEVNET_GENESIS, "l"),
    " " + DEVNET_GENESIS, DEVNET_GENESIS + " ", DEVNET_GENESIS + "\n", DEVNET_GENESIS + DEVNET_GENESIS, SIGNATURE,
  ];
}

test("getGenesisHash sends no params and returns the recorded devnet hash", async () => {
  const { rpc, sent } = replaying(`"${DEVNET_GENESIS}"`);
  assert.equal(await rpc.getGenesisHash(), DEVNET_GENESIS);
  assert.deepEqual(sent.map((request) => request.body), ['{"jsonrpc":"2.0","id":1,"method":"getGenesisHash","params":[]}']);

  // Read afresh on every call: an endpoint that moved to another cluster is seen.
  const moving = answering((id, count) => new Response(
    `{"jsonrpc":"2.0","result":"${count === 1 ? DEVNET_GENESIS : MAINNET_GENESIS}","id":${id}}`,
  ));
  assert.equal(await moving.rpc.getGenesisHash(), DEVNET_GENESIS);
  assert.equal(await moving.rpc.getGenesisHash(), MAINNET_GENESIS);
  assert.equal(moving.sent.length, 2);
});

test("getGenesisHash refuses any reply but base58 text of 32 bytes", async () => {
  const results = [
    "null", "7", "true", "[]", "{}", `["${DEVNET_GENESIS}"]`, `{"value":"${DEVNET_GENESIS}"}`,
    ...notHashText().map((text) => JSON.stringify(text)),
  ];
  for (const result of results) {
    const { rpc, sent } = replaying(result);
    await assert.rejects(() => rpc.getGenesisHash(), invalidResponse, result);
    assert.equal(sent.length, 1, result);
  }
});

// Base58 decoding is quadratic in the length: uncapped, this string costs seconds of CPU.
// The cap refuses it after one length check, in milliseconds.
// Process CPU time ignores other work on the machine; wall time does not.
test("a huge reply or input is refused before decoding", async () => {
  const huge = "z".repeat(200_000);
  const { rpc, sent } = replaying(`"${huge}"`);
  const refusals: Array<[string, () => Promise<unknown>, (error: unknown) => boolean]> = [
    ["getGenesisHash", () => rpc.getGenesisHash(), invalidResponse],
    ["isBlockhashValid", () => rpc.isBlockhashValid(huge), (error) => error instanceof TypeError],
    ["getFinalizedReceipt", () => rpc.getFinalizedReceipt(huge), (error) => error instanceof TypeError],
  ];
  for (const [name, read, refused] of refusals) {
    const before = process.cpuUsage();
    await assert.rejects(read, refused, name);
    const used = process.cpuUsage(before);
    assert.ok(used.user + used.system < 1_000_000, name + " used " + (used.user + used.system) + " microseconds of CPU");
  }
  assert.equal(sent.length, 1);
});

test("getGenesisHash checks shape only: cluster policy stays with the caller", async () => {
  const smallest = "1".repeat(32);
  const largest = bytes58(32, 255);
  assert.equal(largest.length, 44);
  // Boundary shapes pass, and so does the mainnet hash.
  // Refusing it is the job of the cluster check.
  for (const hash of [smallest, largest, MAINNET_GENESIS, DEVNET_GENESIS]) {
    assert.equal(await replaying(`"${hash}"`).rpc.getGenesisHash(), hash);
  }
});

test("isBlockhashValid always sends finalized and returns the bank slot", async () => {
  const valid = replaying(VALID_AT_FINALIZED);
  const read = await valid.rpc.isBlockhashValid(RECENT_BLOCKHASH);
  assert.deepEqual(read, { slot: 534_572_622, value: true });
  assert.deepEqual(Object.keys(read), ["slot", "value"]);
  assert.deepEqual(valid.sent.map((request) => request.body), [
    '{"jsonrpc":"2.0","id":1,"method":"isBlockhashValid","params":["' + RECENT_BLOCKHASH + '",{"commitment":"finalized"}]}',
  ]);

  const old = replaying(OLD_AT_FINALIZED);
  assert.deepEqual(await old.rpc.isBlockhashValid(OLD_BLOCKHASH), { slot: 534_572_633, value: false });
  const unseen = replaying(UNSEEN_AT_FINALIZED);
  assert.deepEqual(await unseen.rpc.isBlockhashValid(UNSEEN_BLOCKHASH), { slot: 534_572_644, value: false });

  // No argument changes the commitment, not even one the types do not allow.
  const loose = valid.rpc.isBlockhashValid as (blockhash: string, options: unknown) => Promise<unknown>;
  await loose.call(valid.rpc, RECENT_BLOCKHASH, { commitment: "processed" });
  assert.deepEqual(valid.sent.map((request) => request.params), [
    [RECENT_BLOCKHASH, { commitment: "finalized" }],
    [RECENT_BLOCKHASH, { commitment: "finalized" }],
  ]);

  // Boundary hashes are sent as they are.
  const edges = replaying(VALID_AT_FINALIZED);
  for (const hash of ["1".repeat(32), bytes58(32, 255)]) await edges.rpc.isBlockhashValid(hash);
  assert.deepEqual(edges.sent.map((request) => request.params[0]), ["1".repeat(32), bytes58(32, 255)]);
});

test("isBlockhashValid refuses a malformed blockhash before any fetch", async () => {
  const { rpc, sent } = replaying(VALID_AT_FINALIZED);
  const inputs: unknown[] = [...notHashText(), undefined, null, 7, {}, [RECENT_BLOCKHASH], new String(RECENT_BLOCKHASH)];
  for (const input of inputs) {
    await assert.rejects(() => rpc.isBlockhashValid(input as string), {
      name: "TypeError", message: "isBlockhashValid needs a base58 blockhash of 32 bytes",
    }, String(input));
  }
  assert.equal(sent.length, 0);
});

test("isBlockhashValid refuses a reply without a boolean and a slot", async () => {
  const results = [
    "null", "true", "false", "[]", "{}", '{"value":true}', '{"context":null,"value":true}', '{"context":{},"value":true}',
    '{"context":{"slot":7}}', '{"context":{"slot":7},"value":null}', '{"context":{"slot":7},"value":"true"}',
    '{"context":{"slot":7},"value":1}', '{"context":{"slot":7},"value":0}', '{"context":{"slot":7},"value":[]}',
    '{"context":{"slot":-1},"value":true}', '{"context":{"slot":1.5},"value":true}',
    '{"context":{"slot":"7"},"value":true}', '{"context":{"slot":9007199254740992},"value":false}',
  ];
  for (const result of results) {
    await assert.rejects(() => replaying(result).rpc.isBlockhashValid(RECENT_BLOCKHASH), invalidResponse, result);
  }
  // Slot 0 and the largest safe slot are still slots.
  const first = replaying('{"context":{"slot":0},"value":false}');
  assert.deepEqual(await first.rpc.isBlockhashValid(RECENT_BLOCKHASH), { slot: 0, value: false });
  const top = replaying('{"context":{"slot":9007199254740991},"value":true}');
  assert.deepEqual(await top.rpc.isBlockhashValid(RECENT_BLOCKHASH), { slot: Number.MAX_SAFE_INTEGER, value: true });
});

test("getFinalizedReceipt sends exactly the receipt-replay config", async () => {
  const { rpc, sent } = replaying(recordedReceipt(SIGNATURE));
  await rpc.getFinalizedReceipt(SIGNATURE);
  assert.deepEqual(sent.map((request) => request.body), [
    '{"jsonrpc":"2.0","id":1,"method":"getTransaction","params":["' + SIGNATURE
      + '",{"commitment":"finalized","encoding":"json","maxSupportedTransactionVersion":0}]}',
  ]);
  assert.deepEqual(sent[0]?.params, [SIGNATURE, { ...RECEIPT_READ_CONFIG }]);

  // A second argument, as replayReceipts passes one, changes nothing.
  const loose = rpc.getFinalizedReceipt as (signature: string, config: unknown) => Promise<unknown>;
  await loose.call(rpc, SIGNATURE, { commitment: "confirmed", encoding: "jsonParsed", maxSupportedTransactionVersion: 1 });
  assert.equal(sent[1]?.body, sent[0]?.body.replace('"id":1', '"id":2'));

  // Boundary signatures are sent as they are.
  const edges = replaying("null");
  const largest = bytes58(64, 255);
  assert.equal(largest.length, 88);
  for (const signature of ["1".repeat(64), largest]) assert.equal(await edges.rpc.getFinalizedReceipt(signature), null);
  assert.deepEqual(edges.sent.map((request) => request.params[0]), ["1".repeat(64), largest]);
});

test("getFinalizedReceipt returns the recorded receipt unchanged, or null", async () => {
  const text = recordedReceipt(SIGNATURE);
  const receipt = await replaying(text).rpc.getFinalizedReceipt(SIGNATURE);
  assert.deepEqual(receipt, JSON.parse(text));
  assert.equal(JSON.stringify(receipt), text);

  assert.equal(await replaying("null").rpc.getFinalizedReceipt(SIGNATURE), null);
  // Fields are not checked here, so an empty object passes; replayReceipts refuses it.
  assert.deepEqual(await replaying("{}").rpc.getFinalizedReceipt(SIGNATURE), {});
});

test("a version 1 transaction is a typed RPC error, not null", async () => {
  const { rpc, sent } = refusing(VERSION_ONE_REFUSED, 3);
  await assert.rejects(() => rpc.getFinalizedReceipt(SIGNATURE), (error: unknown) => {
    assert.ok(error instanceof RpcError);
    assert.equal(error.code, -32015);
    // The provider's text stays out of the error.
    assert.equal(error.message, "RPC error (code=-32015, status=200, host=example.invalid)");
    assert.equal(error.data, undefined);
    return true;
  });
  // Not retried: the same request gets the same answer.
  assert.equal(sent.length, 1);
});

test("getFinalizedReceipt refuses any result but an object or null", async () => {
  for (const result of ["[]", "[null]", `[${recordedReceipt(SIGNATURE)}]`, '"receipt"', '""', "7", "0", "true", "false"]) {
    await assert.rejects(() => replaying(result).rpc.getFinalizedReceipt(SIGNATURE), invalidResponse, result);
  }
});

test("getFinalizedReceipt refuses a malformed signature before any fetch", async () => {
  const { rpc, sent } = replaying("null");
  const inputs: unknown[] = [
    "", DEVNET_GENESIS, bytes58(63, 9), bytes58(65, 9), "1".repeat(63), "1".repeat(65), "1".repeat(89),
    withForeignChar(SIGNATURE, "0"), withForeignChar(SIGNATURE, "l"), " " + SIGNATURE, SIGNATURE + "\n",
    undefined, null, 7, {}, [SIGNATURE], new String(SIGNATURE),
  ];
  for (const input of inputs) {
    await assert.rejects(() => rpc.getFinalizedReceipt(input as string), {
      name: "TypeError", message: "getFinalizedReceipt needs a base58 signature of 64 bytes",
    }, String(input));
  }
  assert.equal(sent.length, 0);
});

test("the recorded receipt replays to matched through getFinalizedReceipt", async () => {
  const { rpc, sent } = replaying(recordedReceipt(SIGNATURE));
  const reader: ReceiptTransactionReader = (signature) => rpc.getFinalizedReceipt(signature);
  const input = {
    account: PAYER,
    opening: { lamports: 78_880_717n, slot: 534_573_215 },
    closing: { lamports: 78_875_716n, slot: 534_573_216 },
    signatures: [SIGNATURE],
    programs: [SYSTEM],
    barkFeeAccounts: [bytes58(32, 9)],
  };
  const replay = await replayReceipts({ ...input, getTransaction: reader });
  assert.equal(replay.disposition, "matched");
  assert.deepEqual(replay.reasons, []);
  assert.equal(replay.replayedClosing, 78_875_716n);
  const [row] = replay.rows;
  assert.equal(row?.disposition, "matched");
  assert.equal(row?.finality, "finalized");
  assert.equal(row?.slot, 534_573_216);
  assert.equal(row?.outcome, "succeeded");
  assert.equal(row?.fee, 5_000n);
  assert.deepEqual(row?.balance, { pre: 78_880_717n, post: 78_875_716n });
  assert.deepEqual(row?.lamportDeltas, [{ account: PAYER, delta: -5_001n }, { account: RECIPIENT, delta: 1n }]);
  assert.deepEqual(row?.tokenDeltas, []);
  assert.deepEqual(row?.programs, [SYSTEM]);
  assert.deepEqual(row?.barkFeeLeg, []);
  assert.deepEqual(row?.reasons, []);
  // The reader sent the one request the replay is built for.
  assert.deepEqual(sent.map((request) => request.params), [[SIGNATURE, { ...RECEIPT_READ_CONFIG }]]);

  // Missing and refused reads stay unknown, never matched.
  const missing = replaying("null").rpc;
  const absent = await replayReceipts({ ...input, getTransaction: (signature) => missing.getFinalizedReceipt(signature) });
  assert.equal(absent.disposition, "unknown");
  assert.match(absent.rows[0]?.reasons[0]?.text ?? "", /^no transaction at finalized commitment/);
  const refused = refusing(VERSION_ONE_REFUSED).rpc;
  const failed = await replayReceipts({ ...input, getTransaction: (signature) => refused.getFinalizedReceipt(signature) });
  assert.equal(failed.disposition, "unknown");
  assert.match(failed.rows[0]?.reasons[0]?.text ?? "", /^the read failed/);
});

test("send, airdrop and simulate stay refused before any fetch", async () => {
  const { rpc, sent } = replaying(`"${DEVNET_GENESIS}"`);
  const refused = [
    "sendTransaction", "requestAirdrop", "simulateTransaction",
    "GetGenesisHash", "getgenesishash", "getGenesisHash ", "isblockhashvalid", "getFinalizedReceipt",
  ];
  for (const method of refused) {
    await assert.rejects(() => rpc.call(method, ["AQID"]), (error: unknown) => {
      assert.ok(error instanceof Error && !(error instanceof RpcError) && !(error instanceof RpcTransportError));
      const named = /^SolanaRpc is read-only: JSON-RPC method (\S+) is not an admitted read/.exec(error.message);
      assert.ok(named !== null && (named[1] === method || named[1] === "(unprintable)"), method);
      return true;
    });
  }
  assert.equal(sent.length, 0);

  // The two new methods are admitted reads of call() itself.
  assert.equal(await rpc.call("getGenesisHash"), DEVNET_GENESIS);
  const validity = replaying(VALID_AT_FINALIZED);
  await validity.rpc.call("isBlockhashValid", [RECENT_BLOCKHASH, { commitment: "finalized" }]);
  assert.deepEqual([...sent, ...validity.sent].map((request) => request.method), ["getGenesisHash", "isBlockhashValid"]);
});

test("typed reads go through call, so a narrower subclass still refuses", async () => {
  let fetches = 0;
  class NarrowRpc extends SolanaRpc {
    readonly asked: string[] = [];
    override async call<T>(method: string, params: unknown[] = []): Promise<T> {
      this.asked.push(method);
      if (method !== "getSlot") throw new Error("not admitted here: " + method);
      return super.call<T>(method, params);
    }
  }
  const narrow = new NarrowRpc({
    endpoint: "https://example.invalid",
    fetch: async () => {
      fetches += 1;
      throw new Error("unexpected synthetic fetch");
    },
  });
  await assert.rejects(() => narrow.getGenesisHash(), { message: "not admitted here: getGenesisHash" });
  await assert.rejects(() => narrow.isBlockhashValid(RECENT_BLOCKHASH), { message: "not admitted here: isBlockhashValid" });
  await assert.rejects(() => narrow.getFinalizedReceipt(SIGNATURE), { message: "not admitted here: getTransaction" });
  // A malformed input is refused before call() is reached at all.
  await assert.rejects(() => narrow.isBlockhashValid("abc"), TypeError);
  await assert.rejects(() => narrow.getFinalizedReceipt(RECENT_BLOCKHASH), TypeError);
  assert.deepEqual(narrow.asked, ["getGenesisHash", "isBlockhashValid", "getTransaction"]);
  assert.equal(fetches, 0);
});

test("getTransaction keeps its jsonParsed, confirmed, version 1 defaults", async () => {
  const { rpc, sent } = replaying("null");
  await rpc.getTransaction(SIGNATURE);
  await rpc.getTransaction(SIGNATURE, { version: 0 });
  assert.deepEqual(sent.map((request) => request.params), [
    [SIGNATURE, { encoding: "jsonParsed", commitment: "confirmed", maxSupportedTransactionVersion: 1 }],
    [SIGNATURE, { encoding: "jsonParsed", commitment: "confirmed", maxSupportedTransactionVersion: 0 }],
  ]);
});

test("failures stay typed errors, never false, null or a hash", async () => {
  // A rate limit is retried, as for every read. The second answer counts.
  const limited = answering((id, count) => count === 1
    ? new Response("busy", { status: 429 })
    : new Response(`{"jsonrpc":"2.0","result":"${DEVNET_GENESIS}","id":${id}}`), 1);
  assert.equal(await limited.rpc.getGenesisHash(), DEVNET_GENESIS);
  assert.equal(limited.sent.length, 2);

  // The recorded refusal of an unreadable blockhash is an RPC error, never false.
  await assert.rejects(() => refusing(INVALID_PARAM).rpc.isBlockhashValid(RECENT_BLOCKHASH), (error: unknown) => {
    assert.ok(error instanceof RpcError);
    assert.equal(error.code, -32602);
    return true;
  });

  // A dropped connection is a transport failure after the retry budget, never null.
  let attempts = 0;
  const offline = new SolanaRpc({
    endpoint: "https://example.invalid",
    maxRetries: 1,
    retryBaseMs: 1,
    retryMaxMs: 2,
    fetch: async () => {
      attempts += 1;
      throw new TypeError("fetch failed");
    },
  });
  await assert.rejects(() => offline.getFinalizedReceipt(SIGNATURE), RpcTransportError);
  await assert.rejects(() => offline.isBlockhashValid(RECENT_BLOCKHASH), RpcTransportError);
  await assert.rejects(() => offline.getGenesisHash(), RpcTransportError);
  assert.equal(attempts, 6);
});
