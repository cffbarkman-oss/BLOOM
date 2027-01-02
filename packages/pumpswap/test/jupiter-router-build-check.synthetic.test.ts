import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ASSOCIATED_TOKEN_PROGRAM, COMPUTE_BUDGET_PROGRAM_ID, encodeBase58, findAssociatedTokenAddress,
  NATIVE_SOL_MINT, PublicKey, SPL_TOKEN_PROGRAM, SYSTEM_PROGRAM,
} from "@bark/solana";
import {
  buildJupiterRouter,
  type JupiterRouterBuildRequest, type JupiterRouterInstruction,
} from "../src/jupiter-router-build.js";
import { checkJupiterRouterBuild, type JupiterRouterBuildPolicy } from "../src/jupiter-router-build-check.js";

// Synthetic RouteV2 fixture. No wallet, RPC or router connection.
const key = (n: number) => encodeBase58(new Uint8Array(32).fill(n));
const router = "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4";
const token = SPL_TOKEN_PROGRAM.toBase58();
const user = key(3);
const fee = key(4);
const policy = { cluster: "devnet", payer: user, barkFeeAccounts: [key(8), fee] } as const;
const request = {
  inputMint: key(1), outputMint: key(2), taker: user, amount: "9007199254740993",
};
const ata = (mint: string) => findAssociatedTokenAddress(new PublicKey(user), new PublicKey(mint)).address.toBase58();
const meta = (pubkey: string, isWritable = false, isSigner = false) => ({ pubkey, isSigner, isWritable });

function fixture(input: JupiterRouterBuildRequest = request) {
  // Amounts, slippage, two zero fee rates and one 100% route step.
  const data = Buffer.alloc(39);
  data.write("bb64facc31c4af14", 0, "hex");
  data.writeBigUInt64LE(BigInt(input.amount), 8);
  data.writeBigUInt64LE(10001n, 16);
  data.writeUInt16LE(input.slippageBps ?? 50, 24);
  data.writeUInt32LE(1, 30);
  data.writeUInt8(3, 34);
  data.writeUInt16LE(10_000, 35);
  data.writeUInt8(1, 38);
  return {
    inputMint: input.inputMint, outputMint: input.outputMint, inAmount: input.amount,
    outAmount: "10001", otherAmountThreshold: "9950", swapMode: "ExactIn",
    slippageBps: input.slippageBps ?? 50, transactionVersion: 0,
    computeBudgetInstructions: [{ programId: COMPUTE_BUDGET_PROGRAM_ID, accounts: [], data: "AgANAwA=" }],
    setupInstructions: [],
    swapInstruction: {
      programId: router,
      accounts: [
        meta(user, false, true), meta(ata(input.inputMint), true), meta(ata(input.outputMint), true),
        meta(input.inputMint), meta(input.outputMint), meta(token), meta(token), meta(router),
        meta("D8cy77BBepLMngZx6ZukaTff5hCt1HrWyKk3Hnd9oitf"), meta(router), meta(key(5)), meta(key(6), true),
      ],
      data: data.toString("base64"),
    },
    cleanupInstruction: null, otherInstructions: [], tipInstruction: null,
    addressesByLookupTableAddress: { [key(7)]: [key(6)] },
    blockhashWithMetadata: { blockhash: Array.from({ length: 32 }, (_, i) => i), lastValidBlockHeight: 123 },
  };
}

function fetchFixture(body: unknown, input: JupiterRouterBuildRequest = request) {
  return buildJupiterRouter(input, { cluster: policy.cluster, request: async () => ({ status: 200, body }) });
}

test("adapter refuses hidden signatures before copying instruction lists", async () => {
  const body = fixture();
  Object.defineProperty(body.setupInstructions, "signatures", { value: ["synthetic"] });
  assert.deepEqual(await fetchFixture(body), { ok: false, reason: "invalid-response" });
});

async function buildFrom(body: unknown = fixture(), input: JupiterRouterBuildRequest = request) {
  const result = await fetchFixture(body, input);
  assert.ok(result.ok);
  return result.build;
}

function refused(value: unknown, reason = "invalid-build", input: JupiterRouterBuildRequest = request) {
  assert.deepEqual(checkJupiterRouterBuild(input, value, policy), { ok: false, reason });
}

test("clean unsigned build returns a frozen snapshot bound to the payer", async () => {
  const body = fixture();
  const build = await buildFrom({
    ...body, platformFee: { feeBps: 0, amount: "0" }, platformFeeBps: "0",
    blockhashWithMetadata: {
      ...body.blockhashWithMetadata, fetchedAt: { secs_since_epoch: 123, nanos_since_epoch: 456 },
    },
    routePlan: [{ swapInfo: { label: "synthetic", feeAmount: "7", feeMint: request.inputMint } }],
  });
  const result = checkJupiterRouterBuild(request, build, policy);
  assert.deepEqual(result, { ok: true, payer: user, enforcedMinimum: "9950", build });
  assert.ok(result.ok);
  assert.ok(Object.isFrozen(result));
  assert.equal(result.build.barkFeeBps, 0);
  assert.equal(result.build.inAmount, "9007199254740993");
  assert.ok(Object.isFrozen(result.build.swapInstruction.accounts[0]));
  assert.ok(Object.isFrozen(result.build.blockhashWithMetadata.blockhash));
  assert.ok(Object.isFrozen(result.build.addressesByLookupTableAddress![key(7)]));
  assert.ok(!Object.isFrozen(build.swapInstruction.accounts));
  Object.assign(build.swapInstruction.accounts[0]!, { pubkey: fee });
  assert.equal(result.build.swapInstruction.accounts[0]!.pubkey, user);
  refused(build);
});

test("signed, serialized or decorated builds cannot cross either boundary", async () => {
  const build = await buildFrom();
  for (const extra of [
    { signature: "synthetic" }, { signatures: [null, "synthetic"] }, { signatures: [] },
    { signedTransaction: "synthetic" }, { transaction: "synthetic" }, { swapTransaction: "synthetic" },
    { swapInstruction: { ...build.swapInstruction, signatures: ["synthetic"] } },
    { blockhashWithMetadata: { ...build.blockhashWithMetadata, fetchedAt: { signature: "synthetic" } } },
    { routePlan: [{ swapInfo: { signature: "synthetic" } }] },
  ]) {
    refused({ ...build, ...extra });
    assert.deepEqual(await fetchFixture({ ...fixture(), ...extra }), { ok: false, reason: "invalid-response" });
  }
  refused(Object.assign(Object.create({ signatures: ["synthetic"] }), build));
  refused(Object.defineProperty({ ...build }, "signature", { value: "synthetic" }));
  refused({ ...build, [Symbol("signature")]: "synthetic" });
  let reads = 0;
  refused({ ...build, get swapInstruction() { reads++; return build.swapInstruction; } });
  assert.equal(reads, 0);
});

test("payer, cluster and Bark accounts require independent host evidence", async () => {
  const build = await buildFrom();
  for (const change of [
    { payer: key(10) }, { payer: undefined }, { cluster: "mainnet-beta" }, { cluster: undefined },
    { barkFeeAccounts: [] }, { barkFeeAccounts: [fee, "bad"] }, { barkFeeAccounts: undefined },
    { barkFeeAccounts: Array(1) }, { barkFeeAccounts: [fee + "\n"] }, { signatures: ["synthetic"] },
  ]) {
    const bad = { ...policy, ...change } as JupiterRouterBuildPolicy;
    assert.deepEqual(checkJupiterRouterBuild(request, build, bad), { ok: false, reason: "invalid-build" });
  }
  for (const change of [
    { taker: key(10) }, { taker: undefined }, { payer: key(10) }, { feePayer: key(10) },
    { signatureFeePayer: key(10) }, { transactionVersion: 1 }, { swapMode: "ExactOut" },
  ]) refused({ ...build, ...change });
  const other = { programId: token, accounts: [meta(key(10), true, true)], data: "AQ==" };
  for (const field of ["computeBudgetInstructions", "setupInstructions", "otherInstructions"] as const) {
    refused({ ...build, [field]: [other] });
  }
  refused({ ...build, cleanupInstruction: other });
  refused({ ...build, swapInstruction: other });
});

test("request replay, changed quote and weaker minimum fail closed", async () => {
  const build = await buildFrom();
  for (const change of [
    { taker: key(10) }, { inputMint: key(10) }, { outputMint: key(10) },
    { amount: "9007199254740992" }, { slippageBps: 51 }, { payer: user }, { platformFeeBps: 0 },
  ]) refused(build, "invalid-build", { ...request, ...change });
  for (const change of [
    { otherAmountThreshold: "9949" }, { inAmount: "09007199254740993" }, { outAmount: "18446744073709551616" },
    { slippageBps: "50" }, { tipInstruction: undefined }, { tipInstruction: build.swapInstruction },
  ]) refused({ ...build, ...change });
  for (const bad of [null, undefined, {}, [], "synthetic", { ok: true, build }]) refused(bad);
});

test("zero rates never override contradictory fee evidence", async () => {
  const build = await buildFrom();
  const zero = { feeBps: 0, amount: "0" };
  const clean = { ...build, platformFee: zero, platformFeeAmount: "0", platformFeeBps: 0 };
  assert.ok(checkJupiterRouterBuild(request, clean, policy).ok);
  for (const change of [
    { barkFeeBps: 1 }, { barkFeeBps: "0" }, { barkFeeBps: undefined }, { feeAccount: fee },
    { feeBps: 1 }, { platformFee: 1 }, { platformFeeBps: "1" }, { platformFeeAmount: "1" },
    { platformFee: { ...zero, amount: "1" } }, { platformFee: { ...zero, feeBps: "1" } },
    { platformFeeBps: false }, { platformFeeAmount: "00" }, { platformFee: {} },
    { routePlan: [{ swapInfo: {}, candidateSwaps: [{ platformFeeBps: "1" }] }] },
    { routePlan: [{ swapInfo: { feeAccount: fee } }] },
  ]) refused({ ...clean, ...change });
});

function solTransfer(destination: string, units = 1n): JupiterRouterInstruction {
  const bytes = Buffer.alloc(12);
  bytes.writeUInt32LE(2);
  bytes.writeBigUInt64LE(units, 4);
  return {
    programId: SYSTEM_PROGRAM.toBase58(), data: bytes.toString("base64"),
    accounts: [meta(user, true, true), meta(destination, true)],
  };
}

test("one lamport or token to Bark fails in every instruction group", async () => {
  const build = await buildFrom();
  const tokenTransfer = {
    programId: token, data: "AwEAAAAAAAAA",
    accounts: [meta(ata(request.inputMint), true), meta(fee, true), meta(user, false, true)],
  };
  for (const transfer of [solTransfer(fee), tokenTransfer]) {
    for (const field of ["computeBudgetInstructions", "setupInstructions", "otherInstructions"] as const) {
      refused({ ...build, [field]: [...build[field], transfer] }, "bark-fee-account");
    }
    refused({ ...build, cleanupInstruction: transfer }, "bark-fee-account");
    refused({ ...build, swapInstruction: transfer }, "bark-fee-account");
  }
  const swap = build.swapInstruction;
  for (const writable of [true, false]) {
    const accounts = [...swap.accounts, meta(fee, writable)];
    refused({ ...build, swapInstruction: { ...swap, accounts } }, "bark-fee-account");
  }
  for (const tables of [{ [fee]: [key(6)] }, { [key(7)]: [key(6), fee] }]) {
    refused({ ...build, addressesByLookupTableAddress: tables }, "bark-fee-account");
  }
});

test("encoded fee, input, quote and slippage must match independently", async () => {
  const build = await buildFrom();
  const swap = build.swapInstruction;
  for (const offset of [0, 8, 16, 24, 26, 27, 28, 29, 30]) {
    const data = Buffer.from(swap.data, "base64");
    data[offset]! ^= 1;
    refused({ ...build, swapInstruction: { ...swap, data: data.toString("base64") } }, "invalid-swap");
  }
  const short = Buffer.from(swap.data, "base64").subarray(0, -1);
  refused({ ...build, swapInstruction: { ...swap, data: short.toString("base64") } }, "invalid-swap");
  refused({ ...build, swapInstruction: { ...swap, data: "AQ==" } });
  refused({ ...build, swapInstruction: { ...swap, programId: key(10) } }, "invalid-swap");
  for (const index of [1, 2, 3, 4, 5, 6, 7, 8, 9]) {
    const accounts = swap.accounts.map((account, i) => i === index ? { ...account, pubkey: key(10) } : account);
    refused({ ...build, swapInstruction: { ...swap, accounts } }, "invalid-swap");
  }
  const accounts = [meta(key(10)), ...swap.accounts.slice(1), meta(user, false, true)];
  refused({ ...build, swapInstruction: { ...swap, accounts } }, "invalid-swap");
});

test("route steps reject unknown variants, hidden tails and incomplete splits", async () => {
  const build = await buildFrom();
  const swap = build.swapInstruction;
  const header = Buffer.from(swap.data, "base64").subarray(0, 34);
  header.writeUInt32LE(2, 30);
  const route = (steps: number[]) => ({
    ...build,
    swapInstruction: { ...swap, data: Buffer.concat([header, Buffer.from(steps)]).toString("base64") },
  });
  const first = [99, 0x88, 0x13, 0, 1]; // PumpSwap buy V3, 5,000 bps
  const second = [46, 0x88, 0x13, 0, 1]; // Raydium CP, 5,000 bps
  assert.ok(checkJupiterRouterBuild(request, route([...first, ...second]), policy).ok);
  for (const tail of [
    [...second, 0], [255, ...second.slice(1)], [46, 0x87, 0x13, 0, 1],
    [46, 0x89, 0x13, 0, 1], [46, 0, 0, 0, 1], [46, 0x88, 0x13, 0, 0],
  ]) refused(route([...first, ...tail]), "invalid-swap");
});

test("shared routes use the shifted fee fields and exact u64 maximum", async () => {
  const input = { ...request, amount: "18446744073709551615", slippageBps: 0 };
  const body = fixture(input);
  body.otherAmountThreshold = body.outAmount;
  const swap = body.swapInstruction;
  const a = swap.accounts;
  swap.accounts = [meta(key(9)), a[0]!, a[1]!, meta(key(10), true), meta(key(11), true), a[2]!,
    ...a.slice(3, 7), ...a.slice(8)];
  const data = Buffer.concat([Buffer.from("d19853937cfed8e901", "hex"), Buffer.from(swap.data, "base64").subarray(8)]);
  swap.data = data.toString("base64");
  const build = await buildFrom(body, input);
  const local = { ...policy, cluster: "localnet" } as const;
  const result = checkJupiterRouterBuild(input, build, local);
  assert.ok(result.ok);
  assert.equal(result.build.inAmount, input.amount);
  data.writeUInt16LE(1, 27);
  refused({ ...build, swapInstruction: { ...swap, data: data.toString("base64") } }, "invalid-swap", input);
});

test("an unrecognized side instruction cannot charge a different recipient", async () => {
  const build = await buildFrom();
  const transfer = solTransfer(key(12));
  for (const change of [
    { setupInstructions: [transfer] }, { cleanupInstruction: transfer }, { otherInstructions: [transfer] },
    { computeBudgetInstructions: [transfer] },
    { computeBudgetInstructions: [...build.computeBudgetInstructions, ...build.computeBudgetInstructions] },
    { computeBudgetInstructions: [{ ...build.computeBudgetInstructions[0], data: "AQ==" }] },
  ]) refused({ ...build, ...change }, "unexpected-instruction");
});

test("only the user can fund, sync and reclaim wrapped SOL", async () => {
  const input = { ...request, inputMint: NATIVE_SOL_MINT };
  const source = ata(input.inputMint);
  const create = {
    programId: ASSOCIATED_TOKEN_PROGRAM.toBase58(), data: "AQ==",
    accounts: [meta(user, true, true), meta(source, true), meta(user), meta(input.inputMint),
      meta(SYSTEM_PROGRAM.toBase58()), meta(token)],
  };
  const transfer = solTransfer(source, BigInt(input.amount));
  const sync = { programId: token, data: "EQ==", accounts: [meta(source, true)] };
  const close = {
    programId: token, data: "CQ==",
    accounts: [meta(source, true), meta(user, true), meta(user, false, true)],
  };
  const body = { ...fixture(input), setupInstructions: [create, transfer, sync], cleanupInstruction: close };
  const build = await buildFrom(body, input);
  assert.ok(checkJupiterRouterBuild(input, build, policy).ok);
  for (const setupInstructions of [
    [solTransfer(source, BigInt(input.amount) + 1n), sync], [transfer], [transfer, sync, transfer, sync],
    [transfer, { ...sync, accounts: [meta(key(10), true)] }], [{ ...create, data: "Ag==" }],
  ]) refused({ ...build, setupInstructions }, "unexpected-instruction", input);
  const cleanupInstruction = { ...close, accounts: [meta(source, true), meta(key(10), true), meta(user, false, true)] };
  refused({ ...build, cleanupInstruction }, "unexpected-instruction", input);
});
