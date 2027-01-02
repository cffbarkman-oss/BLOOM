import assert from "node:assert/strict";
import { test } from "node:test";
import { encodeBase58, findAssociatedTokenAddress, PublicKey, SPL_TOKEN_PROGRAM } from "@bark/solana";
import { buildJupiterRouter } from "../src/jupiter-router-build.js";
import { checkJupiterRouterBuild } from "../src/jupiter-router-build-check.js";

// Synthetic RouteV2 with one TokenSwap step, entirely offline.
const key = (n: number) => encodeBase58(new Uint8Array(32).fill(n));
const router = "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4";
const eventAuthority = "D8cy77BBepLMngZx6ZukaTff5hCt1HrWyKk3Hnd9oitf";
const token = SPL_TOKEN_PROGRAM.toBase58();
const [inputMint, outputMint, taker] = [key(1), key(2), key(3)];
const policy = { cluster: "localnet", payer: taker, barkFeeAccounts: [key(4)] } as const;
const meta = (pubkey: string, isWritable = false, isSigner = false) => ({ pubkey, isWritable, isSigner });
const ata = (mint: string) => findAssociatedTokenAddress(new PublicKey(taker), new PublicKey(mint)).address.toBase58();
const accounts = [
  meta(taker, false, true), meta(ata(inputMint), true), meta(ata(outputMint), true),
  meta(inputMint), meta(outputMint), meta(token), meta(token), meta(router),
  meta(eventAuthority), meta(router), meta(key(5)),
];

async function route(outAmount: string, slippageBps: number, otherAmountThreshold: string) {
  const request = { inputMint, outputMint, taker, amount: "123", slippageBps };
  const data = Buffer.alloc(39);
  data.write("bb64facc31c4af14", 0, "hex");
  data.writeBigUInt64LE(BigInt(request.amount), 8);
  data.writeBigUInt64LE(BigInt(outAmount), 16);
  data.writeUInt16LE(slippageBps, 24);
  data.writeUInt32LE(1, 30);
  data.writeUInt8(3, 34);
  data.writeUInt16LE(10_000, 35);
  data.writeUInt8(1, 38);
  const body = {
    inputMint, outputMint, inAmount: request.amount, outAmount, otherAmountThreshold,
    slippageBps, swapMode: "ExactIn", transactionVersion: 0,
    computeBudgetInstructions: [], setupInstructions: [], otherInstructions: [],
    swapInstruction: { programId: router, accounts, data: data.toString("base64") },
    cleanupInstruction: null, addressesByLookupTableAddress: null,
    blockhashWithMetadata: { blockhash: Array(32).fill(1), lastValidBlockHeight: 123 },
  };
  const result = await buildJupiterRouter(request, {
    cluster: policy.cluster, request: async () => ({ status: 200, body }),
  });
  return { request, result };
}

async function expectMinimum(out: string, bps: number, threshold: string, floor: string) {
  const { request, result } = await route(out, bps, threshold);
  assert.ok(result.ok);
  const checked = checkJupiterRouterBuild(request, result.build, policy);
  assert.deepEqual(checked, {
    ok: true, payer: taker, enforcedMinimum: floor,
    build: { ...result.build, otherAmountThreshold: floor },
  });
  assert.equal(result.build.otherAmountThreshold, threshold);
  assert.ok(Object.isFrozen(checked.build));
}

async function expectInvalid(out: string, bps: number, threshold: string) {
  const { result } = await route(out, bps, threshold);
  assert.deepEqual(result, { ok: false, reason: "invalid-response" }, threshold);
}

test("exact division allows only the instruction floor", async () => {
  for (const threshold of ["1000000", "900001", "899999"]) {
    await expectInvalid("1000000", 1_000, threshold);
  }
  await expectMinimum("1000000", 1_000, "900000", "900000");
});

test("fractional thresholds accept either rounding but consent uses the floor", async () => {
  await expectMinimum("10001", 50, "9950", "9950");
  await expectMinimum("10001", 50, "9951", "9950");
  await expectInvalid("10001", 50, "9952");
  await expectInvalid("10001", 50, "9949");
});

test("only full slippage permits an explicit zero minimum", async () => {
  await expectInvalid("1", 50, "0");
  await expectMinimum("1", 10_000, "0", "0");
  await expectInvalid("1", 10_000, "1");
  await expectInvalid("0", 10_000, "0");
});

test("a rounded-up unit cannot conceal a zero instruction floor", async () => {
  const { request, result } = await route("1", 50, "1");
  assert.ok(result.ok);
  assert.deepEqual(checkJupiterRouterBuild(request, result.build, policy), { ok: false, reason: "invalid-swap" });
});

test("raising the threshold after adaptation invalidates the build", async () => {
  const { request, result } = await route("1000000", 1_000, "900000");
  assert.ok(result.ok);
  const raised = { ...result.build, otherAmountThreshold: "900001" };
  assert.deepEqual(checkJupiterRouterBuild(request, raised, policy), { ok: false, reason: "invalid-build" });
});

test("u64 maximum output preserves the last unit", async () => {
  const max = "18446744073709551615";
  await expectMinimum(max, 1, "18444899399302180660", "18444899399302180659");
  await expectInvalid(max, 1, "18444899399302180661");
  await expectMinimum(max, 0, max, max);
});
