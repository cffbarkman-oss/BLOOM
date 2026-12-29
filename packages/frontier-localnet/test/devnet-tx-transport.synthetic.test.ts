import assert from "node:assert/strict";
import { test } from "node:test";
import { encodeBase58 } from "@bark/solana";
import {
  submitDevnetTransaction, type DevnetTxSender, type DevnetTxConfirmation,
} from "../src/devnet-tx-transport.js";

const devnet = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
const mainnet = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";
const testnet = "4uhcVJyU9pJkvQyS88uRDiswHXSCkY3zQawwpjk2NsNY";

// Synthetic non-landable packet. Each signer has a distinct filled slot.
function packet(version: "legacy" | 0 = "legacy", count = 1): Uint8Array {
  const signatures = Uint8Array.from({ length: 64 * count }, (_, i) => 7 + Math.floor(i / 64));
  const accounts = Uint8Array.from({ length: 32 * count }, (_, i) => 8 + Math.floor(i / 32));
  const blockhash = new Uint8Array(32).fill(9);
  return Uint8Array.of(count, ...signatures, ...(version === 0 ? [0x80] : []),
    count, 0, 0, count, ...accounts, ...blockhash, 0, ...(version === 0 ? [0] : []));
}

function confirmed(bytes: Uint8Array): DevnetTxConfirmation {
  return { signature: encodeBase58(bytes.subarray(1, 65)), confirmationStatus: "confirmed", execution: "succeeded" };
}

function syntheticSender(
  getGenesisHash: DevnetTxSender["getGenesisHash"] = async () => devnet,
  sendAndConfirm: DevnetTxSender["sendAndConfirm"] = async bytes => confirmed(bytes),
) {
  const calls: string[] = [];
  const sender: DevnetTxSender = {
    getGenesisHash(signal) {
      calls.push("genesis");
      return getGenesisHash(signal);
    },
    sendAndConfirm(bytes, options) {
      calls.push("send");
      return sendAndConfirm(bytes, options);
    },
  };
  return { calls, sender };
}

test("devnet sends the exact signed view once after checking genesis", async () => {
  for (const original of [packet(), packet(0, 2)]) {
    const backing = Buffer.alloc(original.length + 10, 123);
    const view = backing.subarray(5, -5);
    view.set(original);
    const { sender, calls } = syntheticSender(async () => {
      view.fill(0);
      return devnet;
    }, async (bytes, options) => {
      assert.deepEqual(bytes, original);
      assert.notEqual(bytes.buffer, backing.buffer);
      assert.equal(options.maxRetries, 0);
      assert.equal(options.skipPreflight, false);
      assert.equal(options.signal.aborted, false);
      const receipt = confirmed(bytes);
      bytes.fill(1);
      return receipt;
    });
    assert.deepEqual(await submitDevnetTransaction(view, sender), { status: "confirmed" });
    assert.deepEqual(calls, ["genesis", "send"]);
    assert.ok(view.every(byte => byte === 0));
  }
});

test("mainnet, testnet and unknown clusters never reach submission", async () => {
  for (const genesis of [mainnet, testnet, "1".repeat(32), "devnet", "", devnet + " ", devnet.toLowerCase(),
    devnet.slice(0, -1) + "H", undefined, null, [devnet], { toString: () => devnet }]) {
    const { sender, calls } = syntheticSender(async () => genesis as string);
    assert.deepEqual(await submitDevnetTransaction(packet(), sender), { status: "refused", reason: "cluster" });
    assert.deepEqual(calls, ["genesis"]);
  }
});

test("each attempt rechecks genesis even after a confirmed send", async () => {
  let genesis = devnet;
  const { sender, calls } = syntheticSender(async () => genesis);
  assert.deepEqual(await submitDevnetTransaction(packet(), sender), { status: "confirmed" });
  genesis = mainnet;
  assert.deepEqual(await submitDevnetTransaction(packet(0), sender), { status: "refused", reason: "cluster" });
  assert.deepEqual(calls, ["genesis", "send", "genesis"]);
});

test("genesis errors refuse before sending and disclose no diagnostics", async () => {
  for (const read of [() => { throw Error("synthetic read fault"); }, async () => { throw Error("synthetic rejection"); }]) {
    const { sender, calls } = syntheticSender(read);
    assert.deepEqual(await submitDevnetTransaction(packet(), sender), { status: "refused", reason: "cluster" });
    assert.deepEqual(calls, ["genesis"]);
  }
});

test("missing or replaced sender methods cannot dispatch", async () => {
  const { sender, calls } = syntheticSender(async () => {
    sender.sendAndConfirm = async () => {
      calls.push("replacement");
      return "unknown";
    };
    return devnet;
  });
  const refusal = { status: "refused", reason: "sender" };
  assert.deepEqual(await submitDevnetTransaction(packet(), {} as DevnetTxSender), refusal);
  assert.deepEqual(await submitDevnetTransaction(packet(), sender), refusal);
  assert.deepEqual(calls, ["genesis"]);
});

test("the packet limit admits exactly 1232 bytes and refuses overflow", async () => {
  const { sender, calls } = syntheticSender();
  // Two static accounts and one instruction with a compact-u16 data length.
  const data = new Uint8Array(1062);
  const bytes = Uint8Array.of(...packet().subarray(0, 65), 1, 0, 1, 2,
    ...new Uint8Array(64).fill(2), ...new Uint8Array(32).fill(3), 1, 1, 0,
    (data.length & 127) | 128, data.length >> 7, ...data);
  assert.equal(bytes.length, 1232);
  assert.deepEqual(await submitDevnetTransaction(bytes, sender), { status: "confirmed" });
  const overflow = Uint8Array.of(...bytes, 0);
  const refusal = { status: "refused", reason: "invalid-transaction" };
  assert.deepEqual(await submitDevnetTransaction(overflow, sender), refusal);
  Object.defineProperty(overflow, "byteLength", { value: 1 });
  assert.deepEqual(await submitDevnetTransaction(overflow, sender), refusal);
  assert.deepEqual(calls, ["genesis", "send"]);
});

test("invalid inputs and empty signature slots fail before any I/O", async () => {
  const { sender, calls } = syntheticSender();
  const detached = packet();
  structuredClone(detached.buffer, { transfer: [detached.buffer] });
  const shared = new Uint8Array(new SharedArrayBuffer(packet().length));
  shared.set(packet());
  for (const invalid of [null, {}, "bytes", [...packet()], new Uint16Array(90), detached, shared,
    new Uint8Array(), packet().slice(0, 65), packet().slice(0, 66), packet().slice(0, -1),
    packet(0).slice(0, -1), packet().fill(0, 0, 1), packet().fill(0, 1, 65), packet(0, 2).fill(0, 65, 129),
    packet().fill(1, 66, 67), packet().fill(1, 67, 68), packet().fill(0x81, 0, 1),
    packet().fill(2, 65, 66), packet().fill(0x82, 65, 66), packet().fill(0, 68, 69)]) {
    assert.deepEqual(await submitDevnetTransaction(invalid as Uint8Array, sender),
      { status: "refused", reason: "invalid-transaction" });
  }
  assert.deepEqual(calls, []);
});

test("only explicit execution results for this transaction are definitive", async () => {
  for (const execution of ["succeeded", "failed"] as const) {
    const { sender, calls } = syntheticSender(undefined, async bytes => ({
      ...confirmed(bytes), confirmationStatus: "finalized", execution,
    }));
    assert.deepEqual(await submitDevnetTransaction(packet(), sender),
      { status: execution === "succeeded" ? "confirmed" : "failed" });
    assert.deepEqual(calls, ["genesis", "send"]);
  }
});

test("timeout, missing or contradictory evidence stays outcome-unknown without retry", async () => {
  const receipt = confirmed(packet());
  const other = confirmed(packet().fill(8, 1, 65));
  let reads = 0;
  for (const reply of ["timeout", "unknown", null, undefined, true, receipt.signature, {}, [receipt],
    other, { ...receipt, execution: undefined }, { ...receipt, execution: "unknown" },
    { ...receipt, confirmationStatus: "processed" }, { ...receipt, err: "synthetic failure" },
    Object.create(receipt), new Proxy(receipt, {}), Object.assign(Object.create({ err: "fault" }), receipt),
    { ...receipt, get execution() { reads++; return "succeeded"; } }]) {
    const { sender, calls } = syntheticSender(undefined, async () => reply as DevnetTxConfirmation);
    assert.deepEqual(await submitDevnetTransaction(packet(), sender), { status: "outcome-unknown" });
    assert.deepEqual(calls, ["genesis", "send"]);
  }
  assert.equal(reads, 0);
});

test("synchronous and asynchronous sender failures never leak or retry", async () => {
  for (const send of [() => { throw Error("synthetic sender fault"); }, async () => { throw Error("synthetic timeout"); }]) {
    const { sender, calls } = syntheticSender(undefined, send);
    assert.deepEqual(await submitDevnetTransaction(packet(), sender), { status: "outcome-unknown" });
    assert.deepEqual(calls, ["genesis", "send"]);
  }
});

test("a stalled send times out even when the sender ignores cancellation", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let started!: (signal: AbortSignal) => void;
  const sending = new Promise<AbortSignal>(resolve => { started = resolve; });
  let finish!: (value: DevnetTxConfirmation) => void;
  const { sender, calls } = syntheticSender(undefined, (_bytes, { signal }) => {
    started(signal);
    return new Promise(resolve => { finish = resolve; });
  });
  const result = submitDevnetTransaction(packet(), sender);
  const signal = await sending;
  t.mock.timers.tick(29_999);
  assert.equal(signal.aborted, false);
  t.mock.timers.tick(1);
  assert.deepEqual(await result, { status: "outcome-unknown" });
  assert.equal(signal.aborted, true);
  finish(confirmed(packet()));
  assert.deepEqual(calls, ["genesis", "send"]);
});

test("the shared deadline wins over a simultaneous confirmation", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { sender, calls } = syntheticSender(async () => {
    t.mock.timers.tick(10_000);
    return devnet;
  }, async bytes => {
    t.mock.timers.tick(20_000);
    return confirmed(bytes);
  });
  assert.deepEqual(await submitDevnetTransaction(packet(), sender), { status: "outcome-unknown" });
  assert.deepEqual(calls, ["genesis", "send"]);
});

test("late genesis evidence cannot trigger a send after the deadline", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let finish!: (hash: string) => void;
  const { sender, calls } = syntheticSender(() => new Promise(resolve => { finish = resolve; }));
  const result = submitDevnetTransaction(packet(), sender);
  t.mock.timers.tick(30_000);
  assert.deepEqual(await result, { status: "refused", reason: "cluster" });
  finish(devnet);
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.deepEqual(calls, ["genesis"]);
});
