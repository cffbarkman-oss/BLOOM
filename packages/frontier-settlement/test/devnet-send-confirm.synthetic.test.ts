// synthetic: true
import assert from "node:assert/strict";
import test from "node:test";
import { ClusterNotAllowed } from "@bark/frontier-gates/cluster";
import { encodeBase58, type FetchLike } from "@bark/solana";
import { confirmDevnetSend } from "../src/devnet-send-confirm.js";

// Public cluster identities. All transaction data below is synthetic.
const DEVNET = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
const MAINNET = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";
const TESTNET = "4uhcVJyU9pJkvQyS88uRDiswHXSCkY3zQawwpjk2NsNY";
const endpoint = "https://synthetic.invalid/";
const submitted = encodeBase58(new Uint8Array(64).fill(7));
// A one-character mismatch hidden by any abbreviated display.
const other = submitted.slice(0, 40) + (submitted[40] === "1" ? "2" : "1") + submitted.slice(41);
const slot = 123;
const receipt = {
  slot, version: 0, transaction: { signatures: [submitted, other] }, meta: { err: null },
};
const expectedUnknown = { outcome: "unknown", retry: false, message: "Outcome unknown. Don't retry." };

// Record before replying. Assertions belong outside the injected fetch, since a
// thrown transport error is itself a case under test. Never print signatures.
function synthetic(reply: (id: number) => Response, genesis: unknown = DEVNET) {
  const calls: unknown[] = [];
  const fetch: FetchLike = async (url, init) => {
    const { method, params, id } = JSON.parse(String(init?.body));
    calls.push({
      method, url, verb: init?.method, redirect: init?.redirect,
      params: method === "getTransaction" ? [params[0] === submitted, ...params.slice(1)] : params,
    });
    if (method === "getGenesisHash") return Response.json({ jsonrpc: "2.0", id, result: genesis });
    return reply(id);
  };
  return { calls, transport: { endpoint, fetch } };
}

const request = { url: endpoint, verb: "POST", redirect: "error" };
const genesisRead = { ...request, method: "getGenesisHash", params: [] };
const receiptRead = {
  ...request, method: "getTransaction",
  params: [true, { commitment: "finalized", encoding: "json", maxSupportedTransactionVersion: 0 }],
};

async function checkOnce(reply: (id: number) => Response) {
  const { calls, transport } = synthetic(reply);
  const result = await confirmDevnetSend("devnet", submitted, transport);
  assert.deepEqual(calls, [genesisRead, receiptRead]);
  return result;
}

function checkReceipt(result: unknown) {
  return checkOnce(id => Response.json({ jsonrpc: "2.0", id, result }));
}

test("a matching finalized receipt confirms only explicit success", async () => {
  assert.deepEqual(await checkReceipt(receipt), { outcome: "confirmed", slot, retry: false });
  const legacy = { ...receipt, version: "legacy", slot: Number.MAX_SAFE_INTEGER,
    meta: { err: null, status: { Ok: null } } };
  assert.deepEqual(await checkReceipt(legacy), { outcome: "confirmed", slot: Number.MAX_SAFE_INTEGER, retry: false });
});

test("a matching transaction error reports failed without leaking provider details", async () => {
  for (const err of ["AccountNotFound", { InstructionError: [0, { Custom: 7 }] }]) {
    for (const meta of [{ err }, { err, status: { Err: err } }]) {
      assert.deepEqual(await checkReceipt({ ...receipt, meta }), { outcome: "failed", slot, retry: false });
    }
  }
});

test("missing receipts and missing status stay unknown", async () => {
  for (const reply of [null, undefined, {}, { ...receipt, meta: null }, { ...receipt, meta: undefined },
    { ...receipt, meta: {} }, { ...receipt, meta: { status: { Ok: null } } }]) {
    assert.deepEqual(await checkReceipt(reply), expectedUnknown);
  }
});

test("a different first signature proves neither success nor failure", async () => {
  for (const signatures of [[other], [other, submitted], [], null, submitted, { 0: submitted }]) {
    for (const err of [null, "AccountNotFound"]) {
      assert.deepEqual(await checkReceipt({ ...receipt, transaction: { signatures }, meta: { err } }), expectedUnknown);
    }
  }
});

test("invalid or contradictory status never settles the transaction", async () => {
  for (const meta of [
    { err: false }, { err: 0 }, { err: "" }, { err: [] }, { err: {} },
    { err: null, status: { Err: "AccountNotFound" } }, { err: "AccountNotFound", status: { Ok: null } },
    { err: null, status: { Ok: null, Err: "AccountNotFound" } },
  ]) {
    assert.deepEqual(await checkReceipt({ ...receipt, meta }), expectedUnknown);
  }
});

test("inherited fields and accessors cannot supply evidence", async () => {
  let reads = 0;
  const hole = Object.setPrototypeOf(new Array(1), [submitted]);
  for (const result of [
    { ...receipt, transaction: { signatures: hole } },
    { ...receipt, meta: Object.create({ err: null }) },
    { ...receipt, meta: { get err() { reads++; return null; } } },
  ]) {
    const outcome = await checkOnce(id => {
      const response = new Response();
      response.json = async () => ({ jsonrpc: "2.0", id, result });
      return response;
    });
    assert.deepEqual(outcome, expectedUnknown);
  }
  assert.equal(reads, 0);
});

test("invalid slots and unsupported receipt versions stay unknown", async () => {
  for (const slot of [undefined, null, "123", -1, 0.25, Number.MAX_SAFE_INTEGER + 1]) {
    assert.deepEqual(await checkReceipt({ ...receipt, slot }), expectedUnknown);
  }
  for (const version of [undefined, 1, "0"]) {
    assert.deepEqual(await checkReceipt({ ...receipt, version }), expectedUnknown);
  }
});

test("malformed transaction ids cause no lookup", async () => {
  const { calls, transport } = synthetic(() => Response.json({ result: receipt }));
  for (const signature of ["", "0".repeat(88), "1".repeat(64), "2".repeat(89),
    encodeBase58(new Uint8Array(63).fill(1)), encodeBase58(new Uint8Array(65).fill(1)),
    null, [submitted]]) {
    assert.deepEqual(await confirmDevnetSend("devnet", signature as string, transport), expectedUnknown);
  }
  assert.deepEqual(calls, []);
});

test("non-devnet labels are refused before any read", async () => {
  const { calls, transport } = synthetic(() => Response.json({ result: receipt }));
  for (const cluster of ["mainnet", "mainnet-beta", "localnet", "testnet", "Devnet", "", null, ["devnet"]]) {
    await assert.rejects(confirmDevnetSend(cluster as string, submitted, transport), ClusterNotAllowed);
  }
  assert.deepEqual(calls, []);
});

test("a devnet label cannot override mainnet or unknown genesis", async () => {
  for (const genesis of [MAINNET, TESTNET, encodeBase58(new Uint8Array(32).fill(8))]) {
    const { calls, transport } = synthetic(() => Response.json({ result: receipt }), genesis);
    await assert.rejects(confirmDevnetSend("devnet", submitted, transport), ClusterNotAllowed);
    assert.deepEqual(calls, [genesisRead]);
  }
});

test("missing or malformed genesis hashes leave the outcome unknown", async () => {
  for (const genesis of [null, "invalid"]) {
    const { calls, transport } = synthetic(() => Response.json({ result: receipt }), genesis);
    assert.deepEqual(await confirmDevnetSend("devnet", submitted, transport), expectedUnknown);
    assert.deepEqual(calls, [genesisRead]);
  }
});

test("failed genesis reads stay unknown without retry or receipt lookup", async () => {
  for (const reply of [
    () => { throw Error("synthetic transport detail"); },
    () => new Response(null, { status: 429 }),
  ]) {
    const methods: string[] = [];
    const fetch: FetchLike = async (_, init) => {
      methods.push(JSON.parse(String(init?.body)).method);
      return reply();
    };
    assert.deepEqual(await confirmDevnetSend("devnet", submitted, { endpoint, fetch }), expectedUnknown);
    assert.deepEqual(methods, ["getGenesisHash"]);
  }
});

test("both reads use the original endpoint and transport", async () => {
  const { calls, transport } = synthetic(id => Response.json({ id, result: receipt }));
  const original = transport.fetch;
  transport.fetch = (url, init) => {
    transport.endpoint = "https://other.invalid/";
    transport.fetch = async () => { throw Error("swapped transport"); };
    return original(url, init);
  };
  assert.deepEqual(await confirmDevnetSend("devnet", submitted, transport),
    { outcome: "confirmed", slot, retry: false });
  assert.deepEqual(calls, [genesisRead, receiptRead]);
});

test("an unreadable transport leaves the outcome unknown", async () => {
  const transport = {
    endpoint,
    get fetch(): FetchLike { throw Error("synthetic transport detail"); },
  };
  assert.deepEqual(await confirmDevnetSend("devnet", submitted, transport), expectedUnknown);
});

test("read failures and mismatched RPC replies stay unknown without retry", async () => {
  for (const reply of [
    () => { throw Error("synthetic transport detail"); },
    () => new Response(null, { status: 429 }),
    (id: number) => Response.json({ id, error: { code: -32005, message: "synthetic node behind" } }),
    (id: number) => Response.json({ id: id + 1, result: receipt }),
    (id: number) => Response.json({ id, error: { code: 1, message: "synthetic" }, result: receipt }),
  ]) {
    assert.deepEqual(await checkOnce(reply), expectedUnknown);
  }
});
