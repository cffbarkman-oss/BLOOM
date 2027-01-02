/**
 * Live reads: what is sent, when it is sent and which answers count.
 *
 * Synthetic and offline. A fake node answers through the injected fetch. No address, hash or key here is real, except the
 * public genesis hashes.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { getEventListeners } from "node:events";
import { describe, test } from "node:test";
import { inspect } from "node:util";
import {
  createLiveReads, RpcError, WrongClusterError,
  type FetchLike, type LiveCommitment, type LiveReads, type LiveReadsOptions,
} from "../src/index.js";

const DEVNET = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
const MAINNET = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";
/** Made-up 32 byte texts and a made-up 64 byte one. */
const [PAYER, VAULT, CURVE, MINT, PROGRAM, TABLE, HASH] = ["A", "B", "C", "D", "E", "F", "G"].map((letter) => letter.repeat(43)) as
  [string, string, string, string, string, string, string];
const sig = (letter: string) => letter.repeat(87);
/** Stands for whatever a host keeps private in its URL. It must never show up in an error. */
const MARK = "synthetic-mark";
const MARKED_URL = `https://${MARK}:${MARK}@rpc.example.invalid/${MARK}?api-key=${MARK}#${MARK}`;

type Init = Parameters<FetchLike>[1];
type Reply = Awaited<ReturnType<FetchLike>>;
interface Sent { readonly url: string; readonly init: Init; readonly id: number; readonly method: string; readonly params: readonly unknown[] }
type Answer = (sent: Sent) => Reply | Promise<Reply>;

const http = (status: number, text: string): Reply => ({ ok: status >= 200 && status < 300, status, text: async () => text });
const envelope = (body: object): Reply => http(200, JSON.stringify(body));
const ok = (result: unknown): Answer => ({ id }) => envelope({ jsonrpc: "2.0", id, result });
const rpcError = (code: number, message = "synthetic"): Answer => ({ id }) => envelope({ jsonrpc: "2.0", id, error: { code, message } });

const row = (letter: string, slot: number, given: object = {}) => ({ signature: sig(letter), slot, err: null, blockTime: 1_700_000_000, ...given });
const balance = (accountIndex: number, amount: string) =>
  ({ accountIndex, mint: MINT, owner: PAYER, programId: PROGRAM, uiTokenAmount: { amount, decimals: 6, uiAmount: null, uiAmountString: amount } });

/** A `getTransaction` result that loads its curve and its mint from a lookup table. `change` edits a fresh copy. */
function transactionResult(change: (result: any) => void = () => {}): unknown {
  const result = {
    slot: 120, blockTime: 1_700_000_048, version: 0,
    transaction: {
      signatures: [sig("T")],
      message: {
        accountKeys: [PAYER, PROGRAM], recentBlockhash: HASH,
        header: { numRequiredSignatures: 1, numReadonlySignedAccounts: 0, numReadonlyUnsignedAccounts: 1 },
        instructions: [{ programIdIndex: 1, accounts: [0, 2, 3, 4], data: "3Bxs4h24hBtQy9rw", stackHeight: 1 }],
        addressTableLookups: [{ accountKey: TABLE, writableIndexes: [7, 9], readonlyIndexes: [3] }],
      },
    },
    meta: {
      err: null, fee: 5_000, preBalances: [10, 1, 1, 1, 1], postBalances: [5, 1, 1, 1, 1],
      logMessages: ["Program log: synthetic"], innerInstructions: [{ index: 0, instructions: [] }],
      loadedAddresses: { readonly: [MINT], writable: [CURVE, VAULT] },
      preTokenBalances: [balance(3, "18446744073709551615")], postTokenBalances: [balance(3, "18446744073709551614")],
    },
  };
  change(result);
  return result;
}

/** One good result per RPC method. */
const GOOD: Readonly<Record<string, unknown>> = {
  getGenesisHash: DEVNET, isBlockhashValid: { context: { slot: 130 }, value: true }, getSlot: 130, getBlockTime: 1_700_000_052,
  getSignaturesForAddress: [row("T", 120)], getTransaction: transactionResult(),
};

/** Every read that needs the proof. */
const READS: readonly (readonly [method: string, call: (reads: LiveReads, commitment?: LiveCommitment, signal?: AbortSignal) => Promise<unknown>])[] = [
  ["isBlockhashValid", (reads, commitment = "confirmed", signal) => reads.isRecentBlockhash(HASH, commitment, signal)],
  ["getSlot", (reads, commitment = "confirmed", signal) => reads.getSlot(commitment, signal)],
  ["getBlockTime", (reads, _, signal) => reads.getBlockTime(120, signal)],
  ["getSignaturesForAddress", (reads, commitment = "confirmed", signal) => reads.getSignaturesForAddress({ address: CURVE, limit: 25 }, commitment, signal)],
  ["getTransaction", (reads, commitment = "confirmed", signal) => reads.getTransaction(sig("T"), commitment, signal)],
];

/** Live reads on a fake node on devnet. A test can replace any answer, also while it runs. */
function setup(given: Record<string, Answer> = {}, options: Partial<LiveReadsOptions> = {}) {
  const answers: Record<string, Answer> = { ...Object.fromEntries(Object.entries(GOOD).map(([method, result]) => [method, ok(result)])), ...given };
  const sent: Sent[] = [];
  const fetchImpl: FetchLike = async (url, init) => {
    const { id, method, params } = JSON.parse(init.body) as Pick<Sent, "id" | "method" | "params">;
    const request = { url, init, id, method, params };
    sent.push(request);
    return answers[method]!(request);
  };
  const reads = createLiveReads({ url: MARKED_URL, fetchImpl, genesisHash: DEVNET, ...options });
  return { reads, answers, sent, methods: () => sent.map(({ method }) => method) };
}

/** An answer that waits until the test lets it go. */
function held(answer: Answer) {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  return { release, answer: (async (sent) => { await gate; return answer(sent); }) as Answer };
}

const isRefused = (kind: string, code = 0) => (error: unknown) => {
  assert.ok(error instanceof RpcError, String(error));
  assert.deepEqual([error.message.split(" (")[0], error.code], [kind, code]);
  return true;
};
const settle = () => new Promise<void>((resolve) => void setImmediate(resolve));

describe("nothing but getGenesisHash is sent until the cluster matches", () => {
  for (const [method, call] of READS) {
    test("mainnet: " + method + " rejects", async () => {
      const { reads, methods } = setup({ getGenesisHash: ok(MAINNET) });
      await assert.rejects(call(reads), WrongClusterError);
      assert.deepEqual(methods(), ["getGenesisHash"]);
      // A refusal is not remembered as a proof, and not as an answer either.
      await assert.rejects(call(reads), WrongClusterError);
      assert.deepEqual(methods(), ["getGenesisHash", "getGenesisHash"]);
    });

    test("no usable genesis hash: " + method + " rejects, and a skipped slot is not reported", async () => {
      const bad: readonly Answer[] = [
        ok(null), ok(""), ok("0".repeat(43)), ok([DEVNET]), ok({ genesis: DEVNET }), ok(DEVNET + "\n"),
        rpcError(-32_007), rpcError(-32_009), () => http(503, "down"), () => http(200, "<html>"),
        () => { throw new Error("offline"); }, ({ id }) => envelope({ jsonrpc: "2.0", id: id + 1, result: DEVNET }),
      ];
      for (const answer of bad) {
        const { reads, methods } = setup({ getGenesisHash: answer });
        await assert.rejects(call(reads), RpcError);
        assert.deepEqual(methods(), ["getGenesisHash"]);
      }
    });
  }

  test("one proof serves all later reads, whoever asked for it", async () => {
    const { reads, methods } = setup();
    for (const [, call] of READS) await call(reads);
    assert.deepEqual(methods(), ["getGenesisHash", ...READS.map(([method]) => method)]);

    for (const prove of [(other: LiveReads) => other.proveCluster(), (other: LiveReads) => other.getGenesisHash()]) {
      const other = setup();
      await prove(other.reads);
      await other.reads.getSlot("finalized");
      assert.deepEqual(other.methods(), ["getGenesisHash", "getSlot"]);
    }
  });

  test("getGenesisHash tells which cluster it is, and proveCluster refuses another one", async () => {
    const { reads, answers } = setup();
    assert.equal(await reads.getGenesisHash(), DEVNET);
    assert.equal(await reads.proveCluster(), undefined);
    answers.getGenesisHash = ok(MAINNET);
    assert.equal(await reads.getGenesisHash(), MAINNET);
    await assert.rejects(reads.proveCluster(), (error: unknown) => {
      assert.ok(error instanceof WrongClusterError);
      assert.deepEqual([error.name, error.message], ["WrongClusterError", "the endpoint is not on the expected cluster (host=rpc.example.invalid)"]);
      return true;
    });
  });

  test("a later answer from another cluster withdraws the proof until a new match", async () => {
    const { reads, answers, methods } = setup();
    await reads.getSlot("finalized");
    answers.getGenesisHash = ok(MAINNET);
    await reads.getGenesisHash();
    await assert.rejects(reads.getSlot("finalized"), WrongClusterError);
    answers.getGenesisHash = ok(DEVNET);
    assert.equal(await reads.getSlot("finalized"), 130);
    assert.deepEqual(methods(), ["getGenesisHash", "getSlot", "getGenesisHash", "getGenesisHash", "getGenesisHash", "getSlot"]);
  });

  test("a read under way is refused when another cluster shows up", async () => {
    for (const [method, call] of READS) {
      const { reads, answers } = setup();
      await reads.proveCluster();
      const slow = held(method === "getBlockTime" ? rpcError(-32_007) : ok(GOOD[method]));
      answers[method] = slow.answer;
      const reading = call(reads);
      answers.getGenesisHash = ok(MAINNET);
      await reads.getGenesisHash();
      slow.release();
      await assert.rejects(reading, WrongClusterError, method);
    }
  });

  test("a match that was asked for before another cluster showed up proves nothing", async () => {
    const { reads, answers, methods } = setup();
    const slow = held(ok(DEVNET));
    answers.getGenesisHash = slow.answer;
    const reading = reads.getSlot("finalized");
    answers.getGenesisHash = ok(MAINNET);
    await reads.getGenesisHash();
    slow.release();
    await assert.rejects(reading, WrongClusterError);
    assert.deepEqual(methods(), ["getGenesisHash", "getGenesisHash"]);
  });

  test("a failed question about the cluster does not withdraw the proof", async () => {
    const { reads, answers, methods } = setup();
    await reads.proveCluster();
    answers.getGenesisHash = () => http(503, "down");
    await assert.rejects(reads.getGenesisHash(), isRefused("HTTP failure", 503));
    assert.equal(await reads.getSlot("confirmed"), 130);
    assert.deepEqual(methods(), ["getGenesisHash", "getGenesisHash", "getSlot"]);
  });
});

describe("the request", () => {
  for (const commitment of ["confirmed", "finalized"] as const) {
    test(commitment + " is sent as " + commitment, async () => {
      const { reads, sent } = setup();
      for (const [, call] of READS) await call(reads, commitment);
      await reads.getSignaturesForAddress({ address: CURVE, limit: 1_000, before: sig("T") }, commitment);
      assert.deepEqual(sent.map(({ method, params }) => [method, params]), [
        ["getGenesisHash", []],
        ["isBlockhashValid", [HASH, { commitment }]],
        ["getSlot", [{ commitment }]],
        // This method has one parameter. A node refuses a second one.
        ["getBlockTime", [120]],
        ["getSignaturesForAddress", [CURVE, { limit: 25, commitment }]],
        ["getTransaction", [sig("T"), { encoding: "json", maxSupportedTransactionVersion: 1, commitment }]],
        ["getSignaturesForAddress", [CURVE, { limit: 1_000, commitment, before: sig("T") }]],
      ]);
    });
  }

  test("each request is a POST with its own id, and a redirect is refused", async () => {
    const { reads, sent } = setup();
    const { signal } = new AbortController();
    for (const [, call] of READS) await call(reads, "confirmed", signal);
    for (const { url, init } of sent) {
      const { body, ...rest } = init;
      assert.equal((JSON.parse(body) as { jsonrpc: unknown }).jsonrpc, "2.0");
      assert.deepEqual([url, rest], [MARKED_URL, { method: "POST", headers: { "content-type": "application/json" }, signal, redirect: "error" }]);
      assert.equal(init.signal, signal);
    }
    assert.equal(new Set(sent.map(({ id }) => id)).size, sent.length);
  });

  test("a commitment that is not stated, or is too weak, is refused before anything is sent", async () => {
    const { reads, sent } = setup();
    for (const commitment of ["processed", "Confirmed", "", null, 1, ["confirmed"], new AbortController().signal]) {
      for (const [method, call] of READS) {
        if (method !== "getBlockTime") await assert.rejects(call(reads, commitment as LiveCommitment), RangeError);
      }
    }
    await assert.rejects((reads.getSlot as () => Promise<number>)(), RangeError);
    assert.deepEqual(sent, []);
  });

  test("a malformed argument is refused before anything is sent, and is not repeated in the error", async () => {
    const { reads, sent } = setup();
    const list = (request: object) => reads.getSignaturesForAddress(request as { address: string; limit: number }, "confirmed");
    const calls: readonly (() => Promise<unknown>)[] = [
      ...["", MARK, sig("T"), 5 as unknown as string].flatMap((text) =>
        [() => reads.isRecentBlockhash(text, "confirmed"), () => list({ address: text, limit: 5 })]),
      ...["", MARK, HASH, 5 as unknown as string].flatMap((text) =>
        [() => reads.getTransaction(text, "confirmed"), () => list({ address: CURVE, limit: 5, before: text })]),
      ...[0, -1, 1.5, 1_001, Number.NaN, "5", undefined].map((limit) => () => list({ address: CURVE, limit })),
      ...[-1, 1.5, 2 ** 53, Number.NaN, "5" as unknown as number].map((slot) => () => reads.getBlockTime(slot)),
    ];
    for (const call of calls) {
      await assert.rejects(call, (error: unknown) => (error instanceof TypeError || error instanceof RangeError) && !String(error).includes(MARK));
    }
    assert.deepEqual(sent, []);
  });

  test("onRequest hears each method before it is sent, and cannot break a read", async () => {
    const heard: unknown[] = [];
    /** How many requests had left each time. */
    const before: number[] = [];
    const { reads, answers, sent } = setup({}, { onRequest: (...given) => { heard.push(...given); before.push(sent.length); } });
    for (const [, call] of READS) await call(reads);
    answers.getSlot = () => http(503, "down");
    await assert.rejects(reads.getSlot("confirmed"));
    assert.deepEqual(heard, ["getGenesisHash", ...READS.map(([method]) => method), "getSlot"]);
    assert.deepEqual(before, heard.map((_, at) => at));
    for (const onRequest of [() => { throw new Error("log full"); }, () => Promise.reject(new Error("log full")) as unknown as void]) {
      assert.equal(await setup({}, { onRequest }).reads.getSlot("confirmed"), 130);
    }
  });
});

describe("a transaction", () => {
  test("keeps its token balances and instructions, and lists the loaded accounts writable first", async () => {
    const { reads } = setup();
    assert.deepEqual(await reads.getTransaction(sig("T"), "confirmed"), {
      signature: sig("T"), slot: 120, blockTime: 1_700_000_048,
      transaction: { message: {
        accountKeys: [PAYER, PROGRAM, CURVE, VAULT, MINT],
        instructions: [{ programIdIndex: 1, accounts: [0, 2, 3, 4], data: "3Bxs4h24hBtQy9rw", stackHeight: 1 }],
      } },
      meta: {
        err: null, logMessages: ["Program log: synthetic"], innerInstructions: [{ index: 0, instructions: [] }],
        preTokenBalances: [balance(3, "18446744073709551615")], postTokenBalances: [balance(3, "18446744073709551614")],
      },
    });
  });

  test("that the node does not have is null", async () => {
    assert.equal(await setup({ getTransaction: ok(null) }).reads.getTransaction(sig("T"), "finalized"), null);
  });

  const read = (change: (result: any) => void) => setup({ getTransaction: ok(transactionResult(change)) }).reads.getTransaction(sig("T"), "confirmed");

  test("without a block time, lists or metadata has null there, never zero and never an empty list", async () => {
    for (const change of [(result: any) => { result.blockTime = null; }, (result: any) => { delete result.blockTime; }]) {
      assert.equal((await read(change))?.blockTime, null);
    }
    const names = ["logMessages", "innerInstructions", "preTokenBalances", "postTokenBalances"];
    for (const value of [null, undefined]) {
      const found = await read(({ meta }) => { for (const name of names) meta[name] = value; });
      assert.deepEqual(found?.meta, { err: null, logMessages: null, innerInstructions: null, preTokenBalances: null, postTokenBalances: null });
    }
    const empty = await read(({ meta }) => { for (const name of names) meta[name] = []; });
    assert.deepEqual(empty?.meta, { err: null, logMessages: [], innerInstructions: [], preTokenBalances: [], postTokenBalances: [] });
    const bare = await read((result) => { result.meta = null; delete result.transaction.message.addressTableLookups; });
    assert.deepEqual([bare?.meta, bare?.transaction.message.accountKeys], [null, [PAYER, PROGRAM]]);
  });

  test("of the legacy format needs no lookup tables", async () => {
    for (const loaded of [undefined, null, { writable: [], readonly: [] }]) {
      const found = await read((result) => { delete result.transaction.message.addressTableLookups; result.meta.loadedAddresses = loaded; });
      assert.deepEqual(found?.transaction.message.accountKeys, [PAYER, PROGRAM]);
    }
  });

  test("that failed keeps its error", async () => {
    const err = { InstructionError: [0, { Custom: 6_003 }] };
    assert.deepEqual((await read(({ meta }) => { meta.err = err; }))?.meta?.err, err);
  });

  test("has its place in the block only when the provider gives a usable one", async () => {
    assert.equal((await read((result) => { result.transactionIndex = 0; }))?.transactionIndex, 0);
    for (const transactionIndex of [undefined, null, -1, 1.5, "0"]) {
      const found = await read((result) => { result.transactionIndex = transactionIndex; });
      assert.ok(found !== null && !Object.hasOwn(found, "transactionIndex"));
    }
  });

  const refused: readonly (readonly [what: string, change: (result: any) => void])[] = [
    ["a lookup table without loaded addresses", ({ meta }) => { delete meta.loadedAddresses; }],
    ["a lookup table with null for the loaded addresses", ({ meta }) => { meta.loadedAddresses = null; }],
    ["a lookup table without metadata", (result) => { result.meta = null; }],
    ["a failed transaction with a lookup table and no loaded addresses", ({ meta }) => { meta.err = "AccountInUse"; delete meta.loadedAddresses; }],
    ["a loaded writable account too few", ({ meta }) => { meta.loadedAddresses.writable.pop(); }],
    ["no loaded readonly list", ({ meta }) => { delete meta.loadedAddresses.readonly; }],
    ["a loaded account too many", ({ meta }) => { meta.loadedAddresses.readonly.push(TABLE); }],
    ["loaded accounts in the wrong list", ({ meta: { loadedAddresses: loaded } }) => { loaded.readonly.push(loaded.writable.pop()); }],
    ["loaded accounts without a lookup table", (result) => { delete result.transaction.message.addressTableLookups; }],
    ["a loaded account that is no address", ({ meta }) => { meta.loadedAddresses.writable[0] = ""; }],
    ["loaded addresses that are a list", ({ meta }) => { meta.loadedAddresses = [CURVE, VAULT, MINT]; }],
    ["lookup tables that are no list", (result) => { result.transaction.message.addressTableLookups = {}; }],
    ["a lookup table without its indexes", (result) => { delete result.transaction.message.addressTableLookups[0].readonlyIndexes; }],
    ["another transaction", (result) => { result.transaction.signatures = [sig("U"), sig("T")]; }],
    ["no signatures", (result) => { delete result.transaction.signatures; }],
    ["slot -1", (result) => { result.slot = -1; }],
    ["no slot", (result) => { delete result.slot; }],
    ["a zero block time", (result) => { result.blockTime = 0; }],
    ["a block time that is text", (result) => { result.blockTime = "1700000048"; }],
    ["no metadata field", (result) => { delete result.meta; }],
    ["metadata without err", ({ meta }) => { delete meta.err; }],
    ["no instructions", (result) => { delete result.transaction.message.instructions; }],
    ["an account key that is an object", (result) => { result.transaction.message.accountKeys[0] = { pubkey: PAYER }; }],
    ["no account keys", (result) => { delete result.transaction.message.accountKeys; }],
    ["no message", (result) => { delete result.transaction.message; }],
    ["a transaction in base64", (result) => { result.transaction = ["AAAA", "base64"]; }],
    ["logs that are no text", ({ meta }) => { meta.logMessages = [5]; }],
    ["token balances that are no list", ({ meta }) => { meta.preTokenBalances = {}; }],
    ["later token balances that are no list", ({ meta }) => { meta.postTokenBalances = "none"; }],
    ["inner instructions that are no list", ({ meta }) => { meta.innerInstructions = {}; }],
  ];
  for (const [what, change] of refused) {
    test("is refused with " + what, async () => {
      await assert.rejects(read(change), isRefused("invalid response"));
    });
  }

  test("is refused when the result is no object", async () => {
    for (const result of [false, 0, "", [], "T"]) {
      await assert.rejects(setup({ getTransaction: ok(result) }).reads.getTransaction(sig("T"), "confirmed"), isRefused("invalid response"));
    }
  });
});

describe("the other answers", () => {
  const list = (result: unknown, limit = 3) =>
    setup({ getSignaturesForAddress: ok(result) }).reads.getSignaturesForAddress({ address: CURVE, limit }, "confirmed");

  test("a listing keeps its order and its errors, and an unknown block time is null there", async () => {
    const err = { InstructionError: [0, "Custom"] };
    const { blockTime: _, ...timeless } = row("X", 118);
    assert.deepEqual(await list([row("V", 120, { memo: null, confirmationStatus: "confirmed" }), row("W", 119, { err, blockTime: null }), timeless]), [
      { signature: sig("V"), slot: 120, blockTime: 1_700_000_000, err: null },
      { signature: sig("W"), slot: 119, blockTime: null, err },
      { signature: sig("X"), slot: 118, blockTime: null, err: null },
    ]);
    assert.deepEqual(await list([]), []);
  });

  test("a listing with one bad row is refused as a whole", async () => {
    const { err: _, ...withoutErr } = row("W", 119);
    const bad: readonly unknown[] = [
      withoutErr, row("W", -1), row("W", 1.5), row("W", 119, { slot: "119" }), row("W", 119, { blockTime: 0 }), row("W", 119, { blockTime: "5" }),
      row("W", 119, { signature: "short" }), row("W", 119, { signature: null }), null, [], sig("W"),
    ];
    for (const last of bad) await assert.rejects(list([row("V", 120), last]), isRefused("invalid response"), inspect(last));
    for (const result of [null, {}, "rows", [row("V", 3), row("W", 2), row("X", 1), row("Y", 0)]]) {
      await assert.rejects(list(result), isRefused("invalid response"), "no list, or more rows than asked for");
    }
  });

  test("a slot is a whole number from zero on", async () => {
    assert.equal(await setup({ getSlot: ok(0) }).reads.getSlot("finalized"), 0);
    for (const slot of [-1, 1.5, 2 ** 53, "130", null, [130], { slot: 130 }]) {
      await assert.rejects(setup({ getSlot: ok(slot) }).reads.getSlot("finalized"), isRefused("invalid response"), inspect(slot));
    }
  });

  test("a skipped slot and an unknown time give null, a time that cannot be is refused", async () => {
    const time = (answer: Answer) => setup({ getBlockTime: answer }).reads.getBlockTime(120);
    assert.equal(await time(ok(1_700_000_052)), 1_700_000_052);
    assert.equal(await time(ok(null)), null);
    for (const code of [-32_007, -32_009]) assert.equal(await time(rpcError(code)), null);
    for (const seconds of [0, -1, 1.5, "1700000052", false, [], {}]) await assert.rejects(time(ok(seconds)), isRefused("invalid response"), inspect(seconds));
  });

  test("any other error about a block time rejects, and for other methods a skipped slot does too", async () => {
    for (const code of [-32_001, -32_004, -32_005, -32_008, -32_014, -32_601, -32_602, 32_007, 0]) {
      await assert.rejects(setup({ getBlockTime: rpcError(code) }).reads.getBlockTime(120), isRefused("RPC error", code));
    }
    for (const [method, call] of READS) {
      if (method !== "getBlockTime") await assert.rejects(call(setup({ [method]: rpcError(-32_007) }).reads), isRefused("RPC error", -32_007));
    }
  });

  test("a blockhash is recent only when the node says so", async () => {
    const recent = (result: unknown) => setup({ isBlockhashValid: ok(result) }).reads.isRecentBlockhash(HASH, "finalized");
    for (const value of [true, false]) assert.equal(await recent({ context: { slot: 130 }, value }), value);
    for (const result of [true, null, {}, { value: null }, { value: 1 }, { value: "true" }, [true]]) {
      await assert.rejects(recent(result), isRefused("invalid response"), inspect(result));
    }
  });

  for (const [method, call] of READS) {
    test("the reply to another request is refused: " + method, async () => {
      const result = GOOD[method];
      const replies: readonly ((id: number) => unknown)[] = [
        (id) => ({ jsonrpc: "2.0", id: id + 1, result }), (id) => ({ jsonrpc: "2.0", id: id - 1, result }),
        (id) => ({ jsonrpc: "2.0", id: String(id), result }), () => ({ jsonrpc: "2.0", id: null, result }), () => ({ jsonrpc: "2.0", result }),
        (id) => ({ jsonrpc: "1.0", id, result }), (id) => ({ id, result }), (id) => ({ jsonrpc: "2.0", id }),
        (id) => ({ jsonrpc: "2.0", id, result, error: { code: -32_007, message: "both" } }), (id) => ({ jsonrpc: "2.0", id, error: null }),
        (id) => [{ jsonrpc: "2.0", id, result }], () => null, () => result,
      ];
      for (const reply of replies) {
        const { reads } = setup({ [method]: ({ id }) => http(200, JSON.stringify(reply(id))) });
        await assert.rejects(call(reads), isRefused("invalid response"), inspect(reply(7)));
      }
    });
  }

  test("two answers that come back swapped are both refused", async () => {
    const { reads, answers } = setup();
    await reads.proveCluster();
    const waiting: ((reply: Reply) => void)[] = [];
    const ids: number[] = [];
    answers.getSlot = ({ id }) => new Promise<Reply>((resolve) => { ids.push(id); waiting.push(resolve); });
    const both = [reads.getSlot("confirmed"), reads.getSlot("finalized")];
    const ends = Promise.allSettled(both);
    await settle();
    waiting.forEach((resolve, at) => resolve(envelope({ jsonrpc: "2.0", id: ids[1 - at], result: 130 - at })));
    assert.deepEqual((await ends).map(({ status }) => status), ["rejected", "rejected"]);
  });
});

describe("an error names at most the host", () => {
  const failures: readonly (readonly [what: string, answer: Answer])[] = [
    ["HTTP 503", () => http(503, "upstream " + MARKED_URL)],
    ["HTTP 429", () => http(429, JSON.stringify({ message: MARK }))],
    ["a redirect that was not followed", () => http(307, "moved to " + MARKED_URL)],
    ["a page that is no JSON", () => http(200, "<html>" + MARKED_URL)],
    ["an RPC error", ({ id }) => envelope({ jsonrpc: "2.0", id, error: { code: -32_603, message: MARKED_URL, data: { key: MARK } } })],
    ["a malformed result", ok({ key: MARKED_URL })],
    ["a fetch that throws", () => { throw new TypeError("Failed to parse URL from " + MARKED_URL, { cause: new Error(MARK) }); }],
    ["a body that breaks off", () => ({ ok: true, status: 200, text: async () => { throw new Error("terminated " + MARKED_URL); } })],
  ];

  /** Everything that a log could show of an error. */
  async function shown(reading: Promise<unknown>): Promise<string> {
    const error: unknown = await reading.then(() => assert.fail("the read must fail"), (reason: unknown) => reason);
    assert.ok(error instanceof Error);
    assert.equal(error.cause, undefined);
    return [String(error), error.stack, JSON.stringify(error), inspect(error, { showHidden: true, depth: 9 })].join("\n");
  }

  for (const [what, answer] of failures) {
    test(what, async () => {
      for (const [method, call] of [...READS, ["getGenesisHash", (reads: LiveReads) => reads.getGenesisHash()] as const]) {
        const text = await shown(call(setup({ [method]: answer }).reads));
        assert.ok(text.includes("host=rpc.example.invalid") && !text.includes(MARK), text);
      }
    });
  }

  test("another cluster, a private abort reason and bad options", async () => {
    const other = await shown(setup({ getGenesisHash: ok(MAINNET) }).reads.proveCluster());
    const aborted = await shown(setup().reads.getSlot("confirmed", AbortSignal.abort(new Error(MARKED_URL))));
    for (const text of [other, aborted]) assert.ok(text.includes("host=rpc.example.invalid") && !text.includes(MARK), text);
    for (const url of ["wss://rpc.example.invalid/" + MARK, "not a url " + MARK]) {
      assert.throws(() => setup({}, { url }), (error: unknown) => error instanceof TypeError && !String(error.stack).includes(MARK));
    }
  });

  test("an HTTP failure keeps its status, which tells a limit from an outage", async () => {
    for (const status of [429, 503]) {
      await assert.rejects(setup({ getSlot: () => http(status, "") }).reads.getSlot("confirmed"), (error: unknown) => {
        assert.ok(error instanceof RpcError);
        assert.deepEqual(error.toJSON(), { code: status, status, host: "rpc.example.invalid" });
        return true;
      });
    }
  });
});

describe("stopping and setting up", () => {
  test("an aborted signal sends nothing, not even between the proof and the read", async () => {
    for (const [, call] of READS) {
      const before = setup();
      await assert.rejects(call(before.reads, "confirmed", AbortSignal.abort()), isRefused("transport failure"));
      assert.deepEqual(before.methods(), []);

      const stop = new AbortController();
      const between = setup({ getGenesisHash: (sent) => { stop.abort(); return ok(DEVNET)(sent); } });
      await assert.rejects(call(between.reads, "confirmed", stop.signal), isRefused("transport failure"));
      assert.deepEqual(between.methods(), ["getGenesisHash"]);
    }
  });

  /** A reply whose body is a stream. Its `text()` never settles, like that of a fetch that has lost its signal. */
  function streamed(chunks: readonly Uint8Array[], isComplete: boolean) {
    const seen = { cancelled: 0 };
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(chunk);
        if (isComplete) controller.close();
      },
      cancel() { seen.cancelled += 1; },
    });
    return { seen, reply: { ok: true, status: 200, body, text: () => new Promise<string>(() => {}) } satisfies Reply };
  }
  const bytes = (text: string) => new TextEncoder().encode(text);
  /** Fails a read that hangs, instead of the whole file. */
  const soon = <T>(reading: Promise<T>) => {
    let timer: NodeJS.Timeout;
    const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("the read did not end")), 2_000); });
    return Promise.race([reading, late]).finally(() => clearTimeout(timer));
  };

  for (const [method, call] of [...READS, ["getGenesisHash", (reads: LiveReads, _?: LiveCommitment, signal?: AbortSignal) => reads.getGenesisHash(signal)] as const]) {
    test("an abort ends a read with a stalled body and cancels the stream: " + method, async () => {
      const whole = JSON.stringify({ jsonrpc: "2.0", id: 2, result: GOOD[method] });
      // The last one has the whole answer, but its stream is still open. So nobody knows that it is whole.
      for (const chunks of [[], [bytes(whole.slice(0, 20))], [bytes(whole)]]) {
        const { seen, reply } = streamed(chunks, false);
        const { reads, answers } = setup();
        await reads.proveCluster();
        answers[method] = () => reply;
        const stop = new AbortController();
        const reading = call(reads, "confirmed", stop.signal);
        await settle();
        assert.equal(seen.cancelled, 0);
        stop.abort(new Error(MARKED_URL));
        await assert.rejects(soon(reading), (error: unknown) => isRefused("transport failure")(error) && !inspect(error).includes(MARK));
        assert.equal(seen.cancelled, 1);
        assert.deepEqual(getEventListeners(stop.signal, "abort"), []);
      }
    });
  }

  test("an abort while the headers come in closes the stream too", async () => {
    const stop = new AbortController();
    const { seen, reply } = streamed([bytes("{")], false);
    const { reads } = setup({ getSlot: () => { stop.abort(); return reply; } });
    await assert.rejects(soon(reads.getSlot("confirmed", stop.signal)), isRefused("transport failure"));
    assert.equal(seen.cancelled, 1);
  });

  test("a body that comes in pieces is read whole, and leaves no listener on the signal", async () => {
    const { signal } = new AbortController();
    const err = { InstructionError: [0, "Größe €"] };
    const { reads, answers } = setup();
    await reads.proveCluster(signal);
    answers.getSignaturesForAddress = ({ id }) => {
      // One byte at a time, so each longer character is cut.
      const whole = bytes(JSON.stringify({ jsonrpc: "2.0", id, result: [row("T", 120, { err })] }));
      return streamed(Array.from(whole, (byte) => Uint8Array.of(byte)), true).reply;
    };
    const found = await soon(reads.getSignaturesForAddress({ address: CURVE, limit: 1 }, "confirmed", signal));
    assert.deepEqual(found.map((one) => one.err), [err]);
    assert.deepEqual(getEventListeners(signal, "abort"), []);
  });

  test("an abort ends a stalled read of Node's own fetch after a major GC", () => {
    // Node 22 loses the signal to such a GC. Each case prints how the read ended once the server saw the connection close.
    const program = `
      import { createServer } from "node:http";
      import { setTimeout as sleep } from "node:timers/promises";
      const { createLiveReads } = await import(process.argv[1]);
      const genesisHash = process.argv[2];
      const cases = await Promise.all(["headers", "half"].map(async (kind) => {
        const [stalled, closed] = [Promise.withResolvers(), Promise.withResolvers()];
        const server = createServer(async (request, response) => {
          const { id, method } = JSON.parse(Buffer.concat(await request.toArray()).toString());
          if (method === "getGenesisHash") { response.end(JSON.stringify({ jsonrpc: "2.0", id, result: genesisHash })); return; }
          response.on("close", closed.resolve);
          response.flushHeaders();
          if (kind === "half") response.write('{"jsonrpc":');
        });
        await new Promise((resolve) => { server.listen(0, "127.0.0.1", resolve); });
        const fetchImpl = async (url, init) => {
          const response = await fetch(url, init);
          if (init.body.includes("getSlot")) stalled.resolve();
          return response;
        };
        const reads = createLiveReads({ url: "http://127.0.0.1:" + server.address().port, genesisHash, fetchImpl });
        const stop = new AbortController();
        const ended = reads.getSlot("confirmed", stop.signal).then(() => "an answer", (error) => error.message.split(" (")[0]);
        await stalled.promise;
        return { kind, stop, ended: Promise.all([ended, closed.promise]).then(([outcome]) => outcome) };
      }));
      for (let i = 0; i < 4; i += 1) { await sleep(50); globalThis.gc(); }
      for (const { stop } of cases) stop.abort(new Error("synthetic shutdown"));
      const late = sleep(5000, "open");
      for (const { kind, ended } of cases) console.log(kind, await Promise.race([ended, late]));
      process.exit(0);
    `;
    const liveReads = new URL("../src/live-reads.js", import.meta.url).href;
    const result = spawnSync(process.execPath, ["--expose-gc", "--input-type=module", "--eval", program, liveReads, DEVNET],
      { encoding: "utf8", timeout: 60_000 });
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(result.stdout.trim().split("\n"), ["headers transport failure", "half transport failure"]);
  });

  test("a caller who gives up does not end another caller's read", async () => {
    const stop = new AbortController();
    const { reads } = setup({
      getGenesisHash: (sent) => new Promise<Reply>((resolve, reject) => {
        if (sent.init.signal === undefined) return void setImmediate(() => resolve(ok(DEVNET)(sent) as Reply));
        sent.init.signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
      }),
    });
    const given = assert.rejects(reads.getSlot("confirmed", stop.signal), isRefused("transport failure"));
    const other = reads.getSlot("confirmed");
    stop.abort();
    await given;
    assert.equal(await other, 130);
  });

  test("bad options throw at once, and so does mainnet as the expected cluster", () => {
    const bad: readonly (readonly [object, RegExp])[] = [
      ...["", "rpc.example.invalid", "ftp://rpc.example.invalid", undefined, new URL("https://rpc.example.invalid")].map((url) => [{ url }, /^url must be/u] as const),
      ...[undefined, {}].map((fetchImpl) => [{ fetchImpl }, /^fetchImpl must be/u] as const),
      ...["", "devnet", DEVNET + DEVNET, undefined, [DEVNET]].map((genesisHash) => [{ genesisHash }, /^genesisHash must be/u] as const),
      [{ genesisHash: MAINNET }, /^live reads are not for mainnet$/u], [{ onRequest: "log" }, /^onRequest must be/u],
    ];
    for (const [change, message] of bad) assert.throws(() => setup({}, change), { name: "TypeError", message }, inspect(change));
  });

  test("the options are read once, so a later change brings in no other node or cluster", async () => {
    const { sent, reads: _, answers } = setup();
    const options = {
      url: "https://rpc.example.invalid", genesisHash: DEVNET,
      fetchImpl: (async (url, init) => {
        const request = { url, init, ...JSON.parse(init.body) as Pick<Sent, "id" | "method" | "params"> };
        sent.push(request);
        return answers[request.method]!(request);
      }) as FetchLike,
    };
    const reads = createLiveReads(options);
    options.url = "https://other.example.invalid";
    options.genesisHash = MAINNET;
    options.fetchImpl = async () => assert.fail("the new fetch must not be used");
    assert.equal(await reads.getSlot("finalized"), 130);
    assert.deepEqual(sent.map(({ url, method }) => [url, method]), [["https://rpc.example.invalid", "getGenesisHash"], ["https://rpc.example.invalid", "getSlot"]]);
  });
});
