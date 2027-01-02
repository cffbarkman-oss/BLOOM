import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { inspect } from "node:util";
import { encodeBase58 } from "@bark/solana";
import { readBlockEvidence, type BlockEvidence, type BlockEvidenceRequest } from "../src/block-evidence.js";
import { readBlock } from "../src/block-read.js";
import { createHedgedLanes, type LaneRead } from "../src/hedged-lanes.js";
import * as rpc from "../src/index.js";
import { createRpcFetcher, readRpc, type FetchLike } from "../src/index.js";

// Synthetic and offline: lanes are local functions and every block is made up.
const SLOT = 1_000;
const KEYED_URL = "https://rpc.test/v1/SYNTH-PATH-TOKEN";
const LEAK = /SYNTH|https?:/u;
const CANCELLED = { name: "Error", message: "block read cancelled by the caller" };
const hash = (byte: number): string => encodeBase58(new Uint8Array(32).fill(byte));

/** The `getBlock` result for a header read, with any field replaced. */
const block = (fields: Record<string, unknown> = {}): Record<string, unknown> => ({
  blockHeight: 900, blockTime: 1_700_000_000, blockhash: hash(2), parentSlot: 999, previousBlockhash: hash(1), ...fields,
});
const without = (field: string): Record<string, unknown> => {
  const rest = block();
  delete rest[field];
  return rest;
};

/** The evidence for `block()` read as a header. */
const HEADER: BlockEvidence = {
  status: "observed", slot: SLOT, commitment: "confirmed", parentSlot: 999, blockhash: hash(2),
  previousBlockhash: hash(1), blockTime: 1_700_000_000, positions: null,
};
const unavailable = (reason: string) => ({ status: "unavailable", slot: SLOT, reason });

const ask = (fields: Partial<BlockEvidenceRequest> = {}): BlockEvidenceRequest => ({
  slot: SLOT, commitment: "confirmed", detail: "header", signal: new AbortController().signal, ...fields,
});
const replies = (value: unknown): LaneRead => async () => value;
const throws = (error: unknown): LaneRead => async () => { throw error; };
const read = (value: unknown, fields?: Partial<BlockEvidenceRequest>) => readBlockEvidence(replies(value), ask(fields));

/** Positions as plain entries. The record must have no prototype. */
function entries(evidence: BlockEvidence): Array<[string, number]> {
  assert.ok(evidence.status === "observed" && evidence.positions !== null);
  assert.equal(Object.getPrototypeOf(evidence.positions), null);
  return Object.entries(evidence.positions);
}

describe("block evidence request", () => {
  test("sends one getBlock of the exact shape per detail and commitment", async () => {
    for (const commitment of ["confirmed", "finalized"] as const) {
      for (const [detail, transactionDetails] of [["header", "none"], ["positions", "signatures"]] as const) {
        const calls: unknown[][] = [];
        const request = ask({ commitment, detail });
        const evidence = await readBlockEvidence(async (...call) => {
          calls.push(call);
          return block({ signatures: ["sig-a"] });
        }, request);
        assert.equal(calls.length, 1);
        const [method, params, signal] = calls[0]!;
        assert.equal(method, "getBlock");
        assert.deepEqual(params, [SLOT, { commitment, transactionDetails, rewards: false }]);
        assert.equal(signal, request.signal);
        assert.equal(evidence.status === "observed" && evidence.commitment, commitment);
      }
    }
  });

  test("refuses a request that could never give evidence before sending it", async () => {
    let calls = 0;
    const lane: LaneRead = async () => { calls += 1; return block(); };
    const bad: Array<[Record<string, unknown>, string]> = [
      ...[0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 53, "1000", null, undefined]
        .map((slot): [Record<string, unknown>, string] => [{ slot }, "RangeError"]),
      ...["processed", "recent", "", undefined].map((commitment): [Record<string, unknown>, string] => [{ commitment }, "RangeError"]),
      ...["full", "none", "", undefined].map((detail): [Record<string, unknown>, string] => [{ detail }, "RangeError"]),
      ...[undefined, null, { aborted: false }].map((signal): [Record<string, unknown>, string] => [{ signal }, "TypeError"]),
    ];
    for (const [fields, name] of bad) {
      const message = new RegExp("^" + Object.keys(fields)[0] + " must be ", "u");
      await assert.rejects(readBlockEvidence(lane, { ...ask(), ...fields } as BlockEvidenceRequest), { name, message }, inspect(fields));
    }
    assert.equal(calls, 0);
    await assert.rejects(readBlockEvidence(undefined as unknown as LaneRead, ask()), { name: "TypeError", message: "read must be a function" });
  });

  test("describes the block that was asked for when the caller reuses its request", async () => {
    const request = ask();
    const pending = readBlockEvidence(replies(block()), request);
    Object.assign(request, { slot: 7, commitment: "finalized", detail: "positions" });
    assert.deepEqual(await pending, HEADER);
  });
});

describe("block evidence observed", () => {
  test("a header keeps every field and leaves membership unknown", async () => {
    assert.deepEqual(await read(block()), HEADER);
    // A provider that sends the list anyway does not turn a header read into a membership claim.
    assert.deepEqual(await read(block({ signatures: ["sig-a", ""] })), HEADER);
  });

  test("accepts the edges of each field", async () => {
    const edges: Array<Record<string, unknown>> = [
      { blockTime: null }, { blockTime: 1 }, { parentSlot: 0 }, { parentSlot: 900 },
      { previousBlockhash: hash(0) }, { blockhash: hash(255) },
    ];
    for (const edge of edges) assert.deepEqual(await read(block(edge)), { ...HEADER, ...edge });
    const top = Number.MAX_SAFE_INTEGER;
    assert.deepEqual(await read(block({ parentSlot: top - 1 }), { slot: top }), { ...HEADER, slot: top, parentSlot: top - 1 });
    assert.deepEqual(await read(block({ parentSlot: 0 }), { slot: 1 }), { ...HEADER, slot: 1, parentSlot: 0 });
  });

  test("positions follow block order and an empty block is known to be empty", async () => {
    const listed = await read(block({ signatures: ["sig-c", "sig-a", "sig-b"] }), { detail: "positions" });
    assert.deepEqual(entries(listed), [["sig-c", 0], ["sig-a", 1], ["sig-b", 2]]);
    assert.deepEqual({ ...listed, positions: null }, HEADER);
    assert.deepEqual(entries(await read(block({ signatures: [] }), { detail: "positions" })), []);
  });

  test("a signature named __proto__ is an ordinary key", async () => {
    const names = ["constructor", "__proto__", "toString", "hasOwnProperty"];
    const evidence = await read(block({ signatures: names }), { detail: "positions" });
    assert.deepEqual(entries(evidence), names.map((name, at) => [name, at]));
    const plain = await read(block({ signatures: ["sig-a"] }), { detail: "positions" });
    assert.ok(plain.status === "observed" && plain.positions !== null);
    for (const name of names) assert.equal(plain.positions[name], undefined, name);
    const twice = await read(block({ signatures: ["__proto__", "__proto__"] }), { detail: "positions" });
    assert.deepEqual(twice, unavailable("malformed"));
  });
});

describe("block evidence malformed", () => {
  test("refuses every malformed field in header and positions reads", async () => {
    const notHashes = [
      "", undefined, null, 7, [hash(1)], KEYED_URL, "0" + hash(1).slice(1), hash(1) + " ",
      encodeBase58(new Uint8Array(31).fill(1)), encodeBase58(new Uint8Array(33).fill(1)), "z".repeat(44), "1".repeat(5_000),
    ];
    const bad: Record<string, unknown[]> = {
      parentSlot: [SLOT, SLOT + 1, -1, 998.5, Number.NaN, Number.NEGATIVE_INFINITY, "999", null, undefined, 999n],
      blockhash: notHashes,
      previousBlockhash: notHashes,
      blockTime: [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 53, "1700000000", undefined, true],
    };
    for (const detail of ["header", "positions"] as const) {
      for (const [field, values] of Object.entries(bad)) {
        for (const value of values) {
          const evidence = await read(block({ signatures: ["sig-a"], [field]: value }), { detail });
          assert.deepEqual(evidence, unavailable("malformed"), detail + " " + field + " " + inspect(value));
        }
        assert.deepEqual(await read({ ...without(field), signatures: ["sig-a"] }, { detail }), unavailable("malformed"), field);
      }
    }
  });

  test("refuses the whole positions read for one bad signature", async () => {
    const lists: unknown[] = [
      undefined, null, "sig-a", {}, { length: 1, 0: "sig-a" }, [""], ["sig-a", ""], ["sig-a", "sig-b", "sig-a"],
      ["sig-a", null], [7], [["sig-a"]], new Array(2),
    ];
    for (const signatures of lists) {
      assert.deepEqual(await read(block({ signatures }), { detail: "positions" }), unavailable("malformed"), inspect(signatures));
    }
  });

  test("refuses a reply that is not a block", async () => {
    for (const value of [undefined, false, 0, "", KEYED_URL, [], [block()], {}]) {
      assert.deepEqual(await read(value), unavailable("malformed"), inspect(value));
    }
  });

  test("refuses the outcome of a hedged reader", async () => {
    const lanes = createHedgedLanes({ lanes: [replies(block())], hedgeDelayMs: 10_000, attemptMs: 20_000, totalMs: 30_000 });
    const outcome: LaneRead = (_method, params) => lanes.read("getBlock", params);
    assert.deepEqual(await readBlockEvidence(outcome, ask()), unavailable("malformed"));
  });
});

describe("block evidence without a block", () => {
  const skipped = { status: "reported-skipped", slot: SLOT };

  test("a null result is not there yet", async () => {
    for (const detail of ["header", "positions"] as const) {
      assert.deepEqual(await read(null, { detail }), unavailable("not-yet"));
    }
  });

  test("maps every published code and fails on any other", async () => {
    const published = Array.from({ length: 22 }, (_, at) => -32_001 - at);
    const others = [429.5, 0, 1, 200, 403, 500, 503, -429, -32_429, 32_007, -32_000, -32_023, -32_600, -32_601, -32_602, -32_603, -32_700];
    const expected: Record<number, unknown> = {
      [-32_004]: unavailable("not-yet"), [-32_014]: unavailable("not-yet"),
      [-32_007]: skipped, [-32_009]: skipped, 429: unavailable("rate-limited"),
    };
    for (const code of [...published, ...others, 429]) {
      const evidence = await readBlockEvidence(throws(Object.assign(new Error("refused"), { code })), ask());
      assert.deepEqual(evidence, expected[code] ?? unavailable("failed"), String(code));
    }
  });

  test("an error without its own numeric code is a failure", async () => {
    const errors: unknown[] = [
      undefined, null, "429", 429, -32_007, new Error("429"), { code: "429" }, { code: "-32007" }, { code: [-32_007] },
      { code: null }, { error: { code: -32_007 } }, [-32_007], { status: 429 },
      { get code() { throw new Error(KEYED_URL); } },
    ];
    for (const error of errors) {
      assert.deepEqual(await readBlockEvidence(throws(error), ask()), unavailable("failed"));
    }
  });

  test("a lane that throws at once fails like one that rejects", async () => {
    const lane: LaneRead = () => { throw Object.assign(new Error(KEYED_URL), { code: -32_009 }); };
    assert.deepEqual(await readBlockEvidence(lane, ask()), skipped);
  });

  test("reads the codes that readRpc reports", async () => {
    const served = (status: number, body: unknown): LaneRead => {
      const fetchImpl: FetchLike = async () => ({ ok: status === 200, status, text: async () => JSON.stringify(body) });
      return (method, params, signal) => readRpc({ url: KEYED_URL, fetchImpl, signal }, method, [...params]);
    };
    const envelope = { jsonrpc: "2.0", id: 1 };
    const error = (code: number) => ({ ...envelope, error: { code, message: "see " + KEYED_URL } });
    const cases: Array<[LaneRead, unknown]> = [
      [served(200, { ...envelope, result: block() }), HEADER],
      [served(200, { ...envelope, result: null }), unavailable("not-yet")],
      [served(200, error(-32_007)), skipped],
      [served(200, error(-32_004)), unavailable("not-yet")],
      [served(200, error(429)), unavailable("rate-limited")],
      [served(429, error(-32_007)), unavailable("rate-limited")],
      [served(503, error(-32_007)), unavailable("failed")],
      [served(200, envelope), unavailable("failed")],
    ];
    for (const [lane, expected] of cases) assert.deepEqual(await readBlockEvidence(lane, ask()), expected);
  });
});

describe("block evidence cancellation", () => {
  /** Expects the fixed message and no trace of the abort reason. */
  async function cancelled(pending: Promise<unknown>): Promise<void> {
    const error: unknown = await pending.then(() => assert.fail("the read must reject"), (thrown: unknown) => thrown);
    assert.ok(error instanceof Error);
    assert.deepEqual({ name: error.name, message: error.message }, CANCELLED);
    assert.equal(error.cause, undefined);
    assert.doesNotMatch(inspect(error, { showHidden: true }), LEAK);
  }
  const reason = new Error("stop " + KEYED_URL);

  test("an abort before the read sends nothing", async () => {
    let calls = 0;
    const lane: LaneRead = async () => { calls += 1; return block(); };
    await cancelled(readBlockEvidence(lane, ask({ signal: AbortSignal.abort(reason) })));
    assert.equal(calls, 0);
  });

  test("an abort during the read rejects although the lane ignores it", async () => {
    const late: Array<(settle: { value: unknown } | { error: unknown }) => void> = [];
    const lane: LaneRead = () => new Promise((resolve, reject) => {
      late.push((settle) => "value" in settle ? resolve(settle.value) : reject(settle.error as Error));
    });
    for (const settle of [{ value: block() }, { error: reason }]) {
      const controller = new AbortController();
      const pending = readBlockEvidence(lane, ask({ signal: controller.signal }));
      controller.abort(reason);
      await cancelled(pending);
      // A late answer or error is dropped. An unhandled one would fail this test file.
      late.pop()!(settle);
      await new Promise<void>((resolve) => setImmediate(resolve));
    }
  });

  test("a lane that rejects with the abort reason does not pass it on", async () => {
    const lane: LaneRead = (_method, _params, signal) => new Promise((_resolve, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason as Error), { once: true });
    });
    const controller = new AbortController();
    const pending = readBlockEvidence(lane, ask({ signal: controller.signal }));
    controller.abort(reason);
    await cancelled(pending);
    const own = new AbortController();
    await cancelled(readBlockEvidence(() => { own.abort(reason); throw reason; }, ask({ signal: own.signal })));
  });

  test("a finished read stops listening to the caller", async () => {
    for (const lane of [replies(block()), replies(null), throws(reason)]) {
      const { signal } = new AbortController();
      let listeners = 0;
      const add = signal.addEventListener.bind(signal) as (...args: unknown[]) => void;
      const remove = signal.removeEventListener.bind(signal) as (...args: unknown[]) => void;
      signal.addEventListener = ((...args: unknown[]) => { listeners += 1; add(...args); }) as typeof signal.addEventListener;
      signal.removeEventListener = ((...args: unknown[]) => { listeners -= 1; remove(...args); }) as typeof signal.removeEventListener;
      const pending = readBlockEvidence(lane, ask({ signal }));
      assert.equal(listeners, 1);
      await pending;
      assert.equal(listeners, 0);
    }
  });
});

describe("block evidence privacy", () => {
  test("a keyed URL in an error or a header reply never reaches the result", async () => {
    const leaky = (code: unknown) =>
      Object.assign(new Error("fetch failed for " + KEYED_URL, { cause: new Error(KEYED_URL) }), { code, url: KEYED_URL });
    const lanes: LaneRead[] = [
      ...[-32_007, -32_004, 429, -32_005, KEYED_URL, undefined].map((code) => throws(leaky(code))),
      throws(KEYED_URL),
      replies(KEYED_URL),
      replies(block({ blockhash: KEYED_URL })),
      replies(block({ previousBlockhash: KEYED_URL })),
      replies(block({ blockTime: KEYED_URL })),
      replies(block({ parentSlot: KEYED_URL })),
      replies(block({ message: KEYED_URL, signatures: [KEYED_URL] })),
      replies({ get parentSlot() { throw leaky(429); } }),
    ];
    for (const lane of lanes) {
      const evidence = await readBlockEvidence(lane, ask());
      assert.equal(evidence.slot, SLOT);
      assert.doesNotMatch(inspect(evidence, { depth: null, showHidden: true }), LEAK);
    }
  });
});

describe("block evidence beside the history fetcher", () => {
  const listed = ["sig-a", "__proto__", "sig-b", "constructor"];

  /** One provider with one block. Returns every `getBlock` parameter list it was sent. */
  function provider(signatures: unknown[]): { fetchImpl: FetchLike; asked: unknown[] } {
    const asked: unknown[] = [];
    const fetchImpl: FetchLike = async (_url, init) => {
      const { method, params } = JSON.parse(init.body) as { method: string; params: unknown[] };
      if (method === "getBlock") asked.push(params);
      const result = method === "getSignaturesForAddress"
        ? listed.map((signature) => ({ signature, slot: SLOT, blockTime: null, err: null }))
        : method === "getBlock"
          ? block({ signatures })
          : { slot: SLOT, blockTime: null, transaction: { message: { accountKeys: ["Acct1"] } }, meta: { err: null } };
      return { ok: true, status: 200, text: async () => JSON.stringify({ jsonrpc: "2.0", id: 1, result }) };
    };
    return { fetchImpl, asked };
  }

  test("positions equal those that createRpcFetcher assigns for the same block, if it has every listed row", async () => {
    const blocks: Array<[unknown[], boolean, boolean]> = [
      [["other-1", ...listed, "other-2"], true, true],
      [[...listed].reverse(), true, true],
      // The rows it lacks are in the block, so it counts "sig-b" wrong. Only the fetcher can know that.
      [["other-1", "sig-b"], true, false],
      [[], true, false],
      [[...listed, "sig-a"], false, false],
      [["", ...listed], false, false],
      [[...listed, 7], false, false],
    ];
    for (const [signatures, usable, whole] of blocks) {
      const { fetchImpl, asked } = provider(signatures);
      const batch = await createRpcFetcher({ url: "https://rpc.test", address: "Acct1", fetchImpl }).fetchBatch();
      const evidence = await readBlockEvidence(
        (method, params, signal) => readRpc({ url: "https://rpc.test", fetchImpl, signal }, method, [...params]),
        ask({ commitment: "finalized", detail: "positions" }),
      );
      assert.equal(evidence.status, usable ? "observed" : "unavailable");
      const positions = evidence.status === "observed" ? evidence.positions : null;
      assert.equal(batch.length, listed.length);
      for (const { signature, transactionIndex } of batch) {
        assert.equal(transactionIndex, whole ? positions?.[signature] : undefined, signature);
      }
      // Both ask the same question. The fetcher still reads finalized blocks only.
      const question = [SLOT, { commitment: "finalized", transactionDetails: "signatures", rewards: false }];
      assert.deepEqual(asked, [question, question]);
    }
  });

  test("the package does not export the module yet", () => {
    assert.ok(Object.hasOwn(rpc, "readRpc"));
    assert.equal(Object.hasOwn(rpc, "readBlockEvidence"), false);
  });
});

describe("transactions taken out of a whole block", () => {
  const ADDRESS = hash(7);
  const other = hash(8);
  const escape = (text: string) => "\\u" + text.charCodeAt(0).toString(16).padStart(4, "0") + text.slice(1);
  const row = (signature: string, accounts: string[], loaded: { writable: string[]; readonly: string[] } = { writable: [], readonly: [] }) => ({
    transaction: { signatures: [signature], message: { accountKeys: accounts } }, meta: { err: null, loadedAddresses: loaded, logMessages: ["log of " + signature] }, version: 0,
  });
  const taken = async (rows: unknown[], wanted?: (signature: string) => boolean, change = (text: string) => text) => {
    const text = change(JSON.stringify({ jsonrpc: "2.0", id: 1, result: { blockTime: 5, transactions: rows } }));
    return readBlock({
      url: "https://rpc.test", address: ADDRESS, slot: SLOT, signal: new AbortController().signal, ...wanted === undefined ? {} : { wanted },
      fetchImpl: async () => ({ ok: true, status: 200, text: async () => text, body: new Response(text).body }),
    });
  };
  const rows = [
    row("vote", [other]), row("static", [other, ADDRESS]), row("writable", [other], { writable: [ADDRESS], readonly: [] }),
    row("readonly", [other], { writable: [], readonly: [other, ADDRESS] }), row("listed", [other]), row("remembered", [other]),
  ];
  const kept = ({ transactions }: Awaited<ReturnType<typeof taken>>) => [...transactions].map(([signature, { index, record }]) => {
    assert.deepEqual(record, rows[index], "as the provider sent it");
    return [signature, index];
  });
  const all = [["vote", 0], ["static", 1], ["writable", 2], ["readonly", 3], ["listed", 4], ["remembered", 5]];

  test("listed and remembered signatures come whatever the bytes of their accounts are, and the others only for the address", async () => {
    const wanted = (signature: string) => signature === "listed" || signature === "remembered";
    for (const change of [
      (text: string) => text,
      (text: string) => text.replaceAll(ADDRESS, escape(ADDRESS)),
      (text: string) => text.replaceAll('"listed"', '"' + escape("listed") + '"').replaceAll('"remembered"', '"' + escape("remembered") + '"').replaceAll(ADDRESS, escape(ADDRESS)),
    ]) {
      const block = await taken(rows, wanted, change);
      assert.deepEqual(kept(block), all.slice(1));
      assert.deepEqual([...block.positions], all, "and the position of every transaction");
      assert.deepEqual(kept(await taken(rows, undefined, change)), all.slice(1, 4));
    }
  });

  test("an address in a log or in the data of another program is none of the accounts", async () => {
    const memo = { ...row("memo", [other]), meta: { err: null, loadedAddresses: { writable: [], readonly: [] }, logMessages: ["Program log: " + ADDRESS] } };
    const block = await taken([memo]);
    assert.deepEqual([[...block.transactions], [...block.positions]], [[], [["memo", 0]]]);
  });

  test("a block is refused if a transaction has no name, or comes twice, whoever it is for", async () => {
    const wanted = (signature: string) => signature === "listed";
    const nameless = [{ ...row("a", [other]), transaction: { message: { accountKeys: [other] } } }, row("", [other]), { meta: null }, {}];
    const refused = (list: unknown[], message: string) => assert.rejects(taken(list, wanted), { message }, JSON.stringify(list));
    for (const entry of nameless) await refused([rows[1], entry], "block has an unnamed transaction");
    for (const list of [
      [rows[1], rows[1]], [rows[4], rows[4]], [row("static", [other]), rows[1]], [rows[1], row("static", [other])],
      // A stranger counts as well. Twice before the others, it moves each of them by one.
      [rows[0], rows[0], rows[1]], [rows[0], rows[1], rows[0]], [rows[0], rows[1], row("vote", [other, other])],
    ]) await refused(list, "block has a transaction twice");
  });
});
