import assert from "node:assert/strict";
import { test } from "node:test";
import { RpcError, RpcTransportError, SolanaRpc } from "../src/rpc.js";

/*
 * Replies recorded from api.devnet.solana.com on 17 Dec 2026 (read-only,
 * keyless, encoding base64, commitment finalized). Account bytes are kept as
 * hex and turned back into base64 at run time. Offline: every reply is
 * replayed through an injected fetch.
 */

const NATIVE_MINT = "So11111111111111111111111111111111111111112";
const CLOCK_SYSVAR = "SysvarC1ock11111111111111111111111111111111";
const TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const SYSVAR_OWNER = "Sysvar1111111111111111111111111111111111111";

/** The wrapped SOL mint: 82 bytes, no mint or freeze authority, 9 decimals. */
const NATIVE_MINT_HEX = [
  "000000000000000000000000000000000000000000000000000000000000000000000000000000000000000009010000",
  "00000000000000000000000000000000000000000000000000000000000000000000",
].join("");
/** The Clock sysvar read with the native mint at slot 534121343: slot, epoch start, epoch 1236, leader epoch, time. */
const CLOCK_HEX = "7f0bd61f000000009070236b00000000d404000000000000d504000000000000ed0e246b00000000";

function base64(hex: string): string {
  return Buffer.from(hex, "hex").toString("base64");
}

/** An account object as the node writes it, rentEpoch u64::MAX included. */
function accountJson(owner: string, lamports: number, hex: string): string {
  return `{"data":["${base64(hex)}","base64"],"executable":false,"lamports":${lamports},` +
    `"owner":"${owner}","rentEpoch":18446744073709551615,"space":${hex.length / 2}}`;
}

const NATIVE_ACCOUNT = accountJson(TOKEN_PROGRAM, 1_512_439_952_450, NATIVE_MINT_HEX);
const CLOCK_ACCOUNT = accountJson(SYSVAR_OWNER, 1_169_280, CLOCK_HEX);
/** getAccountInfo for the native mint, recorded at context slot 534119031. */
const RECORDED_SINGLE = `{"context":{"apiVersion":"4.5.0","slot":534119031},"value":${NATIVE_ACCOUNT}}`;
/** getMultipleAccounts for the native mint and the Clock, recorded at context slot 534121343. */
const RECORDED_MULTIPLE = `{"context":{"apiVersion":"4.5.0","slot":534121343},"value":[${NATIVE_ACCOUNT},${CLOCK_ACCOUNT}]}`;

interface Sent {
  method: string;
  params: unknown[];
}

/** A client whose fetch answers every request with `result` (raw JSON) and records what was sent. */
function replaying(result: string): { rpc: SolanaRpc; sent: Sent[] } {
  const sent: Sent[] = [];
  const rpc = new SolanaRpc({
    endpoint: "https://example.invalid",
    maxRetries: 0,
    fetch: async (_input, init) => {
      const body = JSON.parse(String(init?.body)) as { id: number; method: string; params: unknown[] };
      sent.push({ method: body.method, params: body.params });
      return new Response(`{"jsonrpc":"2.0","id":${body.id},"result":${result}}`);
    },
  });
  return { rpc, sent };
}

/** The typed error for a malformed reply; shape checks run after the HTTP exchange, so no status. */
function invalidResponse(error: unknown): boolean {
  assert.ok(error instanceof RpcError);
  assert.equal(error.code, 0);
  assert.equal(error.message, "invalid response (code=0, status=unknown, host=example.invalid)");
  return true;
}

test("getAccountInfoAt returns the recorded account with its context slot", async () => {
  const { rpc, sent } = replaying(RECORDED_SINGLE);
  const read = await rpc.getAccountInfoAt(NATIVE_MINT, "finalized");
  assert.equal(read.slot, 534_119_031);
  assert.deepEqual(read.value, JSON.parse(NATIVE_ACCOUNT));
  assert.equal(Buffer.from(read.value?.data[0] ?? "", "base64").toString("hex"), NATIVE_MINT_HEX);
  assert.deepEqual(Object.keys(read).sort(), ["slot", "value"]);
  assert.deepEqual(sent, [{ method: "getAccountInfo", params: [NATIVE_MINT, { encoding: "base64", commitment: "finalized" }] }]);
});

test("getAccountInfoAt sends the commitment it is given", async () => {
  const { rpc, sent } = replaying(RECORDED_SINGLE);
  assert.equal((await rpc.getAccountInfoAt(NATIVE_MINT, "confirmed")).slot, 534_119_031);
  assert.deepEqual(sent[0]?.params[1], { encoding: "base64", commitment: "confirmed" });
});

test("a missing account reads as null with the slot it was read at", async () => {
  const { rpc } = replaying('{"context":{"slot":7},"value":null}');
  assert.deepEqual(await rpc.getAccountInfoAt(NATIVE_MINT, "finalized"), { slot: 7, value: null });
  const several = replaying(`{"context":{"slot":0},"value":[null,${CLOCK_ACCOUNT}]}`);
  const read = await several.rpc.getMultipleAccountsAt([NATIVE_MINT, CLOCK_SYSVAR], "confirmed");
  assert.equal(read.slot, 0);
  assert.equal(read.value[0], null);
  assert.equal(read.value[1]?.owner, SYSVAR_OWNER);
});

test("processed or unknown commitments are refused before sending", async () => {
  const { rpc, sent } = replaying(RECORDED_MULTIPLE);
  for (const commitment of ["processed", "Finalized", "", undefined, null, 1]) {
    const refused = { name: "RangeError", message: "a slot-stamped read needs commitment confirmed or finalized" };
    await assert.rejects(() => rpc.getAccountInfoAt(NATIVE_MINT, commitment as "finalized"), refused);
    await assert.rejects(() => rpc.getMultipleAccountsAt([NATIVE_MINT], commitment as "finalized"), refused);
  }
  await assert.rejects(() => rpc.getMultipleAccountsAt([], "finalized"), {
    name: "RangeError", message: "getMultipleAccountsAt needs at least one address",
  });
  assert.equal(sent.length, 0);
});

test("a reply without a usable context slot is refused as invalid", async () => {
  const value = `"value":${NATIVE_ACCOUNT}`;
  const results = [
    "null", "7", "[]", "{}", `{${value}}`, `{"context":null,${value}}`, `{"context":7,${value}}`,
    `{"context":{},${value}}`, `{"context":{"slot":null},${value}}`, `{"context":{"slot":"534119031"},${value}}`,
    `{"context":{"slot":-1},${value}}`, `{"context":{"slot":1.5},${value}}`,
    `{"context":{"slot":9007199254740992},${value}}`, '{"context":{"slot":7}}',
  ];
  for (const result of results) {
    await assert.rejects(() => replaying(result).rpc.getAccountInfoAt(NATIVE_MINT, "finalized"), invalidResponse, result);
    const several = result.replace(value, `"value":[${NATIVE_ACCOUNT}]`);
    await assert.rejects(() => replaying(several).rpc.getMultipleAccountsAt([NATIVE_MINT], "finalized"), invalidResponse, several);
  }
  // The largest safe slot is still a slot.
  const top = replaying(`{"context":{"slot":9007199254740991},"value":null}`);
  assert.equal((await top.rpc.getAccountInfoAt(NATIVE_MINT, "finalized")).slot, Number.MAX_SAFE_INTEGER);
});

test("an account of the wrong shape is an invalid response, never a payload", async () => {
  const good = JSON.parse(NATIVE_ACCOUNT) as Record<string, unknown>;
  const variants: Array<Record<string, unknown> | number | string | unknown[]> = [
    7, "account", [], {},
    { ...good, data: "AAAA" }, { ...good, data: ["AAAA"] }, { ...good, data: ["AAAA", "base58"] },
    { ...good, data: ["AAAA", "base64", "zstd"] }, { ...good, data: [7, "base64"] }, { ...good, data: null },
    { ...good, owner: undefined }, { ...good, owner: 7 }, { ...good, executable: "false" }, { ...good, executable: undefined },
    { ...good, lamports: -1 }, { ...good, lamports: 1.5 }, { ...good, lamports: "1512439952450" },
    { ...good, space: -1 }, { ...good, space: "82" }, { ...good, space: null },
  ];
  for (const variant of variants) {
    const text = JSON.stringify(variant);
    await assert.rejects(
      () => replaying(`{"context":{"slot":1},"value":${text}}`).rpc.getAccountInfoAt(NATIVE_MINT, "finalized"),
      invalidResponse, text,
    );
    await assert.rejects(
      () => replaying(`{"context":{"slot":1},"value":[null,${text}]}`).rpc.getMultipleAccountsAt([NATIVE_MINT, CLOCK_SYSVAR], "finalized"),
      invalidResponse, text,
    );
  }
  // A balance past 2^53 cannot be held exactly, so it is malformed too.
  const unsafe = NATIVE_ACCOUNT.replace('"lamports":1512439952450', '"lamports":9007199254740993');
  await assert.rejects(() => replaying(`{"context":{"slot":1},"value":${unsafe}}`).rpc.getAccountInfoAt(NATIVE_MINT, "finalized"), invalidResponse);
  // Boundary values pass: the largest safe balance, no reported size, and rentEpoch u64::MAX.
  const edge = NATIVE_ACCOUNT.replace('"lamports":1512439952450', '"lamports":9007199254740991').replace(',"space":82', "");
  const read = await replaying(`{"context":{"slot":1},"value":${edge}}`).rpc.getAccountInfoAt(NATIVE_MINT, "finalized");
  assert.equal(read.value?.lamports, Number.MAX_SAFE_INTEGER);
  assert.equal(read.value?.space, undefined);
});

test("getMultipleAccountsAt keeps request order from one bank", async () => {
  const { rpc, sent } = replaying(RECORDED_MULTIPLE);
  const addresses = [NATIVE_MINT, CLOCK_SYSVAR];
  const read = await rpc.getMultipleAccountsAt(addresses, "finalized");
  assert.equal(read.slot, 534_121_343);
  assert.deepEqual(read.value, [JSON.parse(NATIVE_ACCOUNT), JSON.parse(CLOCK_ACCOUNT)]);
  // The Clock read in the same request names the same slot.
  assert.equal(Buffer.from(read.value[1]?.data[0] ?? "", "base64").readBigUInt64LE(0), 534_121_343n);
  assert.deepEqual(sent, [{
    method: "getMultipleAccounts",
    params: [[NATIVE_MINT, CLOCK_SYSVAR], { encoding: "base64", commitment: "finalized" }],
  }]);
  assert.deepEqual(addresses, [NATIVE_MINT, CLOCK_SYSVAR]);
});

test("getMultipleAccountsAt refuses a reply with another entry count", async () => {
  const context = '"context":{"slot":534121343}';
  for (const value of ["[]", `[${NATIVE_ACCOUNT}]`, `[${NATIVE_ACCOUNT},${CLOCK_ACCOUNT},null]`, "null", "{}", `[${NATIVE_ACCOUNT},7]`]) {
    await assert.rejects(
      () => replaying(`{${context},"value":${value}}`).rpc.getMultipleAccountsAt([NATIVE_MINT, CLOCK_SYSVAR], "finalized"),
      invalidResponse, value,
    );
  }
});

test("transport, HTTP and JSON-RPC failures keep their typed errors", async () => {
  const failing = (fetch: () => Promise<Response>): SolanaRpc =>
    new SolanaRpc({ endpoint: "https://example.invalid", maxRetries: 0, fetch });
  const offline = failing(async () => { throw new TypeError("fetch failed"); });
  await assert.rejects(() => offline.getAccountInfoAt(NATIVE_MINT, "finalized"), RpcTransportError);
  await assert.rejects(() => offline.getMultipleAccountsAt([NATIVE_MINT], "finalized"), RpcTransportError);
  const unavailable = failing(async () => new Response("busy", { status: 503 }));
  await assert.rejects(() => unavailable.getAccountInfoAt(NATIVE_MINT, "finalized"), (error: unknown) => {
    assert.ok(error instanceof RpcTransportError);
    assert.equal(error.status, 503);
    return true;
  });
  const refused = failing(async () => new Response('{"jsonrpc":"2.0","id":1,"error":{"code":-32602,"message":"Invalid param"}}'));
  await assert.rejects(() => refused.getMultipleAccountsAt([NATIVE_MINT], "finalized"), (error: unknown) => {
    assert.ok(error instanceof RpcError);
    assert.equal(error.code, -32602);
    return true;
  });
});

test("getAccountInfo still sends confirmed and returns the bare account", async () => {
  const { rpc, sent } = replaying(RECORDED_SINGLE);
  assert.deepEqual(await rpc.getAccountInfo(NATIVE_MINT), JSON.parse(NATIVE_ACCOUNT));
  assert.deepEqual(sent, [{ method: "getAccountInfo", params: [NATIVE_MINT, { encoding: "base64", commitment: "confirmed" }] }]);
});
