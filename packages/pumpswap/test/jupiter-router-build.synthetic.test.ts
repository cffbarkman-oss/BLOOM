import assert from "node:assert/strict";
import { test } from "node:test";
import { encodeBase58 } from "@bark/solana";
import {
  buildJupiterRouter,
  type JupiterRouterBuildRequest,
  type JupiterRouterTransport,
} from "../src/jupiter-router-build.js";

// Synthetic keys and instruction bytes. No RPC, wallet or live router.
function key(byte: number): string {
  return encodeBase58(new Uint8Array(32).fill(byte));
}

const request = {
  inputMint: key(1),
  outputMint: key(2),
  amount: "9007199254740993",
  taker: key(3),
};

function fixture() {
  const instruction = { programId: key(4), accounts: [], data: "AQI=" };
  return {
    inputMint: request.inputMint,
    outputMint: request.outputMint,
    inAmount: request.amount,
    outAmount: "10001",
    otherAmountThreshold: "9951",
    swapMode: "ExactIn",
    slippageBps: 50,
    transactionVersion: 0,
    computeBudgetInstructions: [instruction],
    setupInstructions: [],
    swapInstruction: {
      programId: key(5),
      accounts: [
        { pubkey: request.taker, isSigner: true, isWritable: false },
        { pubkey: key(6), isSigner: false, isWritable: true },
      ],
      data: "AwQ=",
    },
    cleanupInstruction: null,
    otherInstructions: [],
    tipInstruction: null,
    addressesByLookupTableAddress: { [key(7)]: [key(6)] },
    blockhashWithMetadata: {
      blockhash: Array.from({ length: 32 }, (_, i) => i),
      lastValidBlockHeight: 123,
    },
  };
}

function transport(body: unknown): JupiterRouterTransport {
  return { cluster: "localnet", request: async () => ({ status: 200, body }) };
}

test("synthetic GET returns only bound unsigned v0 build data", async () => {
  const body = fixture();
  const calls: unknown[] = [];
  const result = await buildJupiterRouter(request, {
    cluster: "devnet",
    async request({ signal, ...call }) {
      calls.push(call);
      assert.equal(signal.aborted, false);
      return { status: 200, body };
    },
  });
  assert.deepEqual(calls, [
    { method: "GET", path: "/swap/v2/build", query: { ...request, transactionVersion: "0" }, redirect: "error" },
  ]);
  assert.deepEqual(result, {
    ok: true,
    build: { ...body, taker: request.taker, barkFeeBps: 0 },
  });
  assert.ok(result.ok);
  body.swapInstruction.accounts[0]!.pubkey = key(8);
  body.addressesByLookupTableAddress[key(7)]![0] = key(9);
  body.blockhashWithMetadata.blockhash[0] = 99;
  assert.equal(result.build.swapInstruction.accounts[0]!.pubkey, request.taker);
  assert.deepEqual(result.build.addressesByLookupTableAddress?.[key(7)], [key(6)]);
  assert.equal(result.build.blockhashWithMetadata.blockhash[0], 0);
});

async function refused(input: unknown, cluster = "localnet"): Promise<void> {
  let attempts = 0;
  const result = await buildJupiterRouter(input as JupiterRouterBuildRequest, {
    cluster: cluster as JupiterRouterTransport["cluster"],
    async request() {
      attempts++;
      return { status: 200, body: fixture() };
    },
  });
  assert.deepEqual(result, { ok: false, reason: "invalid-request" });
  assert.equal(attempts, 0);
}

async function invalid(body: unknown, input: JupiterRouterBuildRequest = request): Promise<void> {
  const calls: string[] = [];
  const result = await buildJupiterRouter(input, {
    cluster: "localnet",
    async request(call) {
      calls.push(call.path);
      return { status: 200, body };
    },
  });
  assert.deepEqual(result, { ok: false, reason: "invalid-response" });
  assert.deepEqual(calls, ["/swap/v2/build"]);
}

test("forbidden fields always fail before transport, even when undefined", async () => {
  for (const field of ["platformFeeBps", "feeAccount", "referralAccount", "referralFee", "tipAmount", "payer"]) {
    for (const value of [0, "0", null, undefined, request.taker]) {
      await refused({ ...request, [field]: value });
    }
    await refused(Object.defineProperty({ ...request }, field, { value: 0 }));
    await refused(Object.assign(Object.create({ [field]: 0 }), request));
  }
  await refused({ ...request, destinationTokenAccount: key(10) });
  await refused({ ...request, [Symbol("extra")]: 1 });
  let reads = 0;
  await refused({ ...request, get amount() { reads++; return "1"; } });
  assert.equal(reads, 0);
});

test("caller-supplied transaction versions fail before transport", async () => {
  for (const transactionVersion of ["0", "1", 0, 1, undefined]) {
    await refused({ ...request, transactionVersion });
  }
});

test("rejects malformed keys, self swaps and unsupported clusters", async () => {
  for (const field of ["inputMint", "outputMint", "taker"]) {
    for (const value of [null, undefined, 1, [key(1)], "1".repeat(31), "1".repeat(33), "0".repeat(32),
      "z".repeat(44), key(1) + "\n", key(2) + "&payer=1"]) {
      await refused({ ...request, [field]: value });
    }
  }
  for (const input of [null, undefined, [], "bad", { ...request, outputMint: request.inputMint }]) {
    await refused(input);
  }
  await refused(request, "mainnet-beta");
  await refused(request, "unknown");
});

test("amounts require canonical positive decimal u64 strings", async () => {
  for (const amount of [null, undefined, 1, 1n, ["1"], "", "0", "-1", "+1", "01", " 1", "1\n",
    "1.0", "1e2", "0xff", "１", "18446744073709551616", "1".repeat(1000)]) {
    await refused({ ...request, amount });
  }
});

test("slippage accepts whole bps only and preserves both endpoints", async () => {
  for (const slippageBps of [-1, 10_001, 1.5, NaN, Infinity, "50", null, false, 1n]) {
    await refused({ ...request, slippageBps });
  }
  for (const slippageBps of [0, 10_000]) {
    const input = { ...request, slippageBps, amount: "1" };
    const body = {
      ...fixture(), inAmount: input.amount, slippageBps, otherAmountThreshold: slippageBps === 0 ? "10001" : "0",
    };
    let sent;
    const result = await buildJupiterRouter(input, {
      cluster: "devnet",
      async request({ query }) {
        sent = query;
        return { status: 200, body };
      },
    });
    assert.deepEqual(sent, { ...input, slippageBps: String(slippageBps), transactionVersion: "0" });
    assert.ok(result.ok);
    assert.equal(result.build.otherAmountThreshold, body.otherAmountThreshold);
  }
});

test("minimum output rounds down exactly at u64 max", async () => {
  const amount = "18446744073709551615";
  const input = { ...request, slippageBps: 1, amount };
  // 99.99% of u64 max, truncated independently to whole units.
  const body = {
    ...fixture(), inAmount: amount, outAmount: amount, otherAmountThreshold: "18444899399302180659", slippageBps: 1,
  };
  const result = await buildJupiterRouter(input, transport(body));
  assert.ok(result.ok);
  assert.equal(result.build.outAmount, amount);
  assert.equal(result.build.otherAmountThreshold, body.otherAmountThreshold);
  await invalid({ ...body, otherAmountThreshold: "18444899399302180658" }, input);
});

test("zero fee evidence cannot mask a conflicting rate or amount", async () => {
  const zero = { feeBps: 0, amount: "0" };
  const clean = { ...fixture(), platformFeeBps: 0, feeBps: 0, platformFee: zero };
  const result = await buildJupiterRouter(request, transport(clean));
  assert.ok(result.ok);
  assert.equal(result.build.barkFeeBps, 0);
  for (const change of [
    { platformFeeBps: 1 }, { feeBps: "1" }, { platformFeeAmount: "1" }, { platformFee: 1 },
    { platformFee: { ...zero, amount: "1" } }, { platformFee: { ...zero, feeBps: 1 } },
    { platformFee: { ...zero, extra: "1" } }, { platformFee: {} }, { platformFee: [] },
    { feeAccount: key(8) }, { referralAccount: key(8) }, { referralFee: 1 }, { payer: request.taker },
    { tipAmount: "1" }, { tipInstruction: fixture().swapInstruction },
  ]) await invalid({ ...clean, ...change });
  for (const bad of [false, undefined, NaN, -1, "0.0", " 0", "00", ["0"]]) {
    await invalid({ ...clean, platformFeeBps: bad });
    await invalid({ ...clean, platformFee: { ...zero, amount: bad } });
  }
});

test("route metadata cannot conceal platform fees", async () => {
  const swapInfo = {
    ammKey: key(6), label: "synthetic pool", inputMint: request.inputMint, outputMint: request.outputMint,
    inAmount: request.amount, outAmount: "10001", feeAmount: "7", feeMint: request.inputMint,
  };
  const step = { bps: 10_000, swapInfo };
  const body = { ...fixture(), routePlan: [step], priceImpactPct: "0.001" };
  const result = await buildJupiterRouter(request, transport(body));
  assert.ok(result.ok);
  assert.equal(result.build.barkFeeBps, 0);
  assert.equal("routePlan" in result.build, false);
  for (const hop of [
    { ...step, platformFeeBps: 1 },
    { ...step, swapInfo: { ...swapInfo, platformFee: { amount: "1" } } },
    { ...step, candidateSwaps: [{ platformFeeAmount: "1" }] },
  ]) await invalid({ ...body, routePlan: [step, hop] });
});

test("responses must match both mints, input units, taker and slippage", async () => {
  for (const change of [
    { inputMint: key(8) }, { outputMint: key(8) }, { taker: key(8) }, { inAmount: "9007199254740992" },
    { inAmount: undefined }, { swapMode: "ExactOut" }, { slippageBps: 51 }, { slippageBps: "50" },
  ]) await invalid({ ...fixture(), ...change });
  await invalid(fixture(), { ...request, slippageBps: 0 });

  const input = { ...request };
  const result = await buildJupiterRouter(input, {
    cluster: "devnet",
    async request({ query }) {
      assert.ok(Object.isFrozen(query));
      input.outputMint = key(8);
      return { status: 200, body: { ...fixture(), outputMint: input.outputMint } };
    },
  });
  assert.deepEqual(result, { ok: false, reason: "invalid-response" });
});

test("requires both output amounts and a coherent minimum", async () => {
  for (const field of ["outAmount", "otherAmountThreshold"]) {
    const missing: Record<string, unknown> = fixture();
    delete missing[field];
    await invalid(missing);
    for (const value of [undefined, null, 10001, "", "0", "-1", "010001", "1.5", "18446744073709551616"]) {
      await invalid({ ...fixture(), [field]: value });
    }
  }
  await invalid({ ...fixture(), otherAmountThreshold: "10002" });
  await invalid({ ...fixture(), outAmount: "10002", otherAmountThreshold: "9950" });
  await invalid({ ...fixture(), otherAmountThreshold: "9949" });
  const floor = await buildJupiterRouter(request, transport({ ...fixture(), otherAmountThreshold: "9950" }));
  assert.ok(floor.ok);
  assert.equal(floor.build.otherAmountThreshold, "9950");
});

test("refuses version drift, order payloads and signed data", async () => {
  for (const transactionVersion of [undefined, null, "0", "legacy", 1, -1, false]) {
    await invalid({ ...fixture(), transactionVersion });
  }
  for (const extra of [{ transaction: "synthetic" }, { signatures: [] }, { requestId: "synthetic" }, { error: "bad" }]) {
    await invalid({ ...fixture(), ...extra });
  }
  for (const body of [null, [], {}, "bad", { ...fixture(), get outAmount() { throw new Error("synthetic"); } }]) {
    await invalid(body);
  }
});

test("only the requested taker can sign the unsigned instruction set", async () => {
  const swap = fixture().swapInstruction;
  const other = { ...swap, accounts: [{ pubkey: key(8), isSigner: true, isWritable: true }] };
  for (const swapInstruction of [undefined, null, other, { ...swap, accounts: [] },
    { ...swap, accounts: [swap.accounts[1]] }, { ...swap, programId: "bad" },
    { ...swap, data: "" }, { ...swap, data: "%%%" }, { ...swap, data: "AwR=" }, { ...swap, data: "A".repeat(1644) },
    { ...swap, accounts: [{ ...swap.accounts[0], isSigner: 1 }] }]) {
    await invalid({ ...fixture(), swapInstruction });
  }
  for (const field of ["computeBudgetInstructions", "setupInstructions", "otherInstructions"]) {
    await invalid({ ...fixture(), [field]: [other] });
    await invalid({ ...fixture(), [field]: null });
  }
  await invalid({ ...fixture(), cleanupInstruction: other });
});

test("refuses malformed lookup tables, blockhash bytes and expiry", async () => {
  const metadata = fixture().blockhashWithMetadata;
  for (const blockhashWithMetadata of [null, undefined, { ...metadata, blockhash: [1] },
    { ...metadata, blockhash: Array(32).fill(256) }, { ...metadata, blockhash: Array(32) },
    { ...metadata, lastValidBlockHeight: 0 }, { ...metadata, lastValidBlockHeight: 2 ** 53 }]) {
    await invalid({ ...fixture(), blockhashWithMetadata });
  }
  for (const addressesByLookupTableAddress of [{ bad: [key(8)] }, { [key(7)]: ["bad"] }, []]) {
    await invalid({ ...fixture(), addressesByLookupTableAddress });
  }
  const body = { ...fixture(), addressesByLookupTableAddress: null, cleanupInstruction: fixture().swapInstruction };
  const result = await buildJupiterRouter(request, transport(body));
  assert.ok(result.ok);
  assert.deepEqual(result.build.cleanupInstruction, body.cleanupInstruction);
  assert.equal(result.build.addressesByLookupTableAddress, null);
});

test("one build attempt, no order fallback or error details", async () => {
  for (const status of [204, 302, 400, 429, 503, "throw", "reject"]) {
    const calls: string[] = [];
    const result = await buildJupiterRouter(request, {
      cluster: "devnet",
      request(call) {
        calls.push(call.path);
        if (status === "throw") throw new Error(request.taker);
        if (status === "reject") return Promise.reject(new Error(request.taker));
        return Promise.resolve({ status: Number(status), body: fixture() });
      },
    });
    assert.deepEqual(result, { ok: false, reason: typeof status === "number" ? "http-error" : "transport-error" });
    assert.deepEqual(calls, ["/swap/v2/build"]);
  }
});

test("deadline aborts once even when transport ignores cancellation", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const calls: string[] = [];
  let aborts = 0;
  const pending = buildJupiterRouter(request, {
    cluster: "localnet",
    request({ path, signal }) {
      calls.push(path);
      signal.addEventListener("abort", () => { aborts++; });
      return new Promise(() => {});
    },
  });
  t.mock.timers.tick(1499);
  assert.equal(aborts, 0);
  t.mock.timers.tick(1);
  assert.deepEqual(await pending, { ok: false, reason: "timeout" });
  assert.equal(aborts, 1);
  assert.deepEqual(calls, ["/swap/v2/build"]);
});

test("an abort handler cannot turn expiry into a successful build", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let replies = 0;
  const pending = buildJupiterRouter(request, {
    cluster: "localnet",
    request({ signal }) {
      return new Promise(resolve => {
        signal.addEventListener("abort", () => {
          replies++;
          resolve({ status: 200, body: fixture() });
        });
      });
    },
  });
  t.mock.timers.tick(1500);
  assert.deepEqual(await pending, { ok: false, reason: "timeout" });
  assert.equal(replies, 1);
});

test("completion cancels the deadline timer", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let aborts = 0;
  const result = await buildJupiterRouter(request, {
    cluster: "localnet",
    async request({ signal }) {
      signal.addEventListener("abort", () => { aborts++; });
      return { status: 200, body: fixture() };
    },
  });
  assert.ok(result.ok);
  t.mock.timers.tick(3000);
  assert.equal(aborts, 0);
});
