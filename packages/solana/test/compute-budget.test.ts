import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  COMPUTE_BUDGET_PROGRAM_ID,
  DEFAULT_INSTRUCTION_COMPUTE_UNIT_LIMIT,
  MAX_BUILTIN_ALLOCATION_COMPUTE_UNIT_LIMIT,
  MAX_COMPUTE_UNIT_LIMIT,
  MAX_HEAP_FRAME_BYTES,
  MAX_LOADED_ACCOUNTS_DATA_SIZE_BYTES,
  MIN_HEAP_FRAME_BYTES,
  priorityFeeLamports,
  readComputeBudgetInstruction,
  summarizeComputeBudget,
  type ComputeBudgetSummary,
  type TopLevelInstruction,
} from "../src/compute-budget.js";

// Synthetic, offline fixtures. Expected values come from the Agave v3.0.0 and solana-sdk
// compute-budget-interface unit tests, cited per case; nothing here reads a network.

const U32_MAX = 0xffff_ffff;
const U64_MAX = 0xffff_ffff_ffff_ffffn;
const SYSTEM = "11111111111111111111111111111111";
const STAKE = "Stake11111111111111111111111111111111111111";
const OTHER = "Synthetic1Program11111111111111111111111111";

function u32Ix(discriminator: number, value: number, extra: number[] = []): Uint8Array {
  const bytes = new Uint8Array(5 + extra.length);
  bytes[0] = discriminator;
  new DataView(bytes.buffer).setUint32(1, value, true);
  bytes.set(extra, 5);
  return bytes;
}

function heap(bytes: number): TopLevelInstruction {
  return { programId: COMPUTE_BUDGET_PROGRAM_ID, data: u32Ix(1, bytes) };
}

function limit(units: number): TopLevelInstruction {
  return { programId: COMPUTE_BUDGET_PROGRAM_ID, data: u32Ix(2, units) };
}

function price(microLamports: bigint): TopLevelInstruction {
  const data = new Uint8Array(9);
  data[0] = 3;
  new DataView(data.buffer).setBigUint64(1, microLamports, true);
  return { programId: COMPUTE_BUDGET_PROGRAM_ID, data };
}

function loaded(bytes: number): TopLevelInstruction {
  return { programId: COMPUTE_BUDGET_PROGRAM_ID, data: u32Ix(4, bytes) };
}

function raw(...bytes: number[]): TopLevelInstruction {
  return { programId: COMPUTE_BUDGET_PROGRAM_ID, data: Uint8Array.from(bytes) };
}

function call(programId: string = OTHER): TopLevelInstruction {
  return { programId, data: Uint8Array.from([0]) };
}

function ok(summary: ComputeBudgetSummary): Extract<ComputeBudgetSummary, { status: "ok" }> {
  assert.equal(summary.status, "ok", JSON.stringify(summary, (_k, v) => (typeof v === "bigint" ? v + "n" : v)));
  return summary as Extract<ComputeBudgetSummary, { status: "ok" }>;
}

function fee(summary: ComputeBudgetSummary): bigint {
  const priorityFee = ok(summary).priorityFee;
  assert.equal(priorityFee.status, "known");
  return (priorityFee as { lamports: bigint }).lamports;
}

describe("compute budget instructions and priority fee", () => {
  test("reads the solana-sdk wire vectors for each variant", () => {
    // compute-budget-interface test_to_instruction: set_compute_unit_limit(257) and price(u64::MAX)
    assert.deepEqual(readComputeBudgetInstruction(Uint8Array.from([2, 1, 1, 0, 0])), {
      kind: "setComputeUnitLimit",
      units: 257,
      trailingBytes: 0,
    });
    assert.deepEqual(readComputeBudgetInstruction(Uint8Array.from([3, 255, 255, 255, 255, 255, 255, 255, 255])), {
      kind: "setComputeUnitPrice",
      microLamports: U64_MAX,
      trailingBytes: 0,
    });
    assert.deepEqual(readComputeBudgetInstruction(u32Ix(1, 40 * 1024)), {
      kind: "requestHeapFrame",
      bytes: 40 * 1024,
      trailingBytes: 0,
    });
    assert.deepEqual(readComputeBudgetInstruction(u32Ix(4, 123_456)), {
      kind: "setLoadedAccountsDataSizeLimit",
      bytes: 123_456,
      trailingBytes: 0,
    });
    assert.deepEqual(readComputeBudgetInstruction(u32Ix(2, U32_MAX)), {
      kind: "setComputeUnitLimit",
      units: U32_MAX,
      trailingBytes: 0,
    });
    // little-endian u64 above 2^53 stays exact
    assert.deepEqual(readComputeBudgetInstruction(Uint8Array.from([3, 1, 0, 0, 0, 0, 0, 0, 0x80])), {
      kind: "setComputeUnitPrice",
      microLamports: (1n << 63n) + 1n,
      trailingBytes: 0,
    });
  });

  test("extra bytes after the payload are accepted and counted", () => {
    // The runtime reads with try_from_slice_unchecked, which ignores what follows the payload.
    assert.deepEqual(readComputeBudgetInstruction(u32Ix(2, 300_000, [9, 9, 9])), {
      kind: "setComputeUnitLimit",
      units: 300_000,
      trailingBytes: 3,
    });
    const summary = ok(summarizeComputeBudget([{ ...limit(10), data: u32Ix(2, 10, [7]) }, price(1_000_000n)]));
    assert.equal(summary.computeUnitLimit.units, 10);
    assert.equal(fee(summary), 10n);
  });

  test("empty, truncated and retired data is invalid", () => {
    assert.deepEqual(readComputeBudgetInstruction(new Uint8Array(0)), {
      kind: "invalid",
      discriminator: null,
      reason: "instruction data is empty",
    });
    for (const [bytes, discriminator, need, have] of [
      [[1, 0, 0, 0], 1, 4, 3],
      [[2], 2, 4, 0],
      [[4, 1, 2], 4, 4, 2],
      [[3, 1, 2, 3, 4, 5, 6, 7], 3, 8, 7],
    ] as const) {
      const result = readComputeBudgetInstruction(Uint8Array.from(bytes));
      assert.equal(result.kind, "invalid");
      assert.equal((result as { discriminator: number }).discriminator, discriminator);
      assert.equal(
        (result as { reason: string }).reason,
        "discriminator " + discriminator + " needs " + need + " payload bytes, has " + have,
      );
    }
    // Discriminator 0 was RequestUnits (units + additional fee); today's runtime refuses it.
    const retired = readComputeBudgetInstruction(Uint8Array.from([0, 1, 0, 0, 0, 1, 0, 0, 0]));
    assert.equal(retired.kind, "invalid");
    assert.equal((retired as { discriminator: number }).discriminator, 0);
    assert.match((retired as { reason: string }).reason, /retired RequestUnits/);
  });

  test("an unrecognised discriminator is unknown, not guessed", () => {
    for (const discriminator of [5, 6, 0x80, 255]) {
      const result = readComputeBudgetInstruction(Uint8Array.from([discriminator, 0, 0, 0, 0, 0, 0, 0, 0]));
      assert.deepEqual(result, {
        kind: "unknown",
        discriminator,
        reason: "discriminator " + discriminator + " is not a Compute Budget instruction this reader knows",
      });
    }
  });

  test("priority fee rounds up and matches the Agave fee vectors", () => {
    // compute_budget_limits.rs test_new_with_no_fee and test_new_with_compute_unit_price
    for (const units of [0, 1, 1_000_000, U32_MAX]) assert.equal(priorityFeeLamports(units, 0n), 0n);
    assert.equal(priorityFeeLamports(1, 999_999n), 1n);
    assert.equal(priorityFeeLamports(1, 1_000_000n), 1n);
    assert.equal(priorityFeeLamports(1, 1_000_001n), 2n);
    assert.equal(priorityFeeLamports(100_000, 200n), 20n);
    assert.equal(priorityFeeLamports(0, U64_MAX), 0n);
    assert.equal(priorityFeeLamports(1, 1n), 1n);
    assert.equal(priorityFeeLamports(999_999, 1n), 1n);
    assert.equal(priorityFeeLamports(1_000_001, 1n), 2n);
  });

  test("priority fee is exact above 2^53 and saturates at u64::MAX", () => {
    const priceAbove53 = (1n << 60n) + 7n;
    const exact = (1_400_000n * priceAbove53 + 999_999n) / 1_000_000n;
    assert.equal(priorityFeeLamports(MAX_COMPUTE_UNIT_LIMIT, priceAbove53), exact);
    assert.ok(exact > BigInt(Number.MAX_SAFE_INTEGER));
    // 1,400,000 * u64::MAX / 10^6 exceeds u64, so the runtime charges u64::MAX
    assert.equal(priorityFeeLamports(MAX_COMPUTE_UNIT_LIMIT, U64_MAX), U64_MAX);
    assert.equal(priorityFeeLamports(U32_MAX, U64_MAX), U64_MAX);
    // at the boundary: the largest price whose fee fits in u64 is charged exactly, one more saturates
    const fits = (U64_MAX * 1_000_000n) / 1_400_000n;
    const fitsFee = (1_400_000n * fits + 999_999n) / 1_000_000n;
    assert.ok(fitsFee <= U64_MAX);
    assert.equal(priorityFeeLamports(MAX_COMPUTE_UNIT_LIMIT, fits), fitsFee);
    assert.ok((1_400_000n * (fits + 1n) + 999_999n) / 1_000_000n > U64_MAX);
    assert.equal(priorityFeeLamports(MAX_COMPUTE_UNIT_LIMIT, fits + 1n), U64_MAX);
  });

  test("priority fee agrees with plain bigint ceil over sampled inputs", () => {
    // limits with the top bit set exercise the whole u32 range, not only realistic limits
    assert.equal(priorityFeeLamports(U32_MAX, 1_000_000n), 4_294_967_295n);
    assert.equal(priorityFeeLamports(0x8000_0000, 1n), 2_148n);
    let seed = 0x2545_f491n;
    const next = (): bigint => {
      seed = (seed * 6_364_136_223_846_793_005n + 1_442_695_040_888_963_407n) & U64_MAX;
      return seed;
    };
    for (let i = 0; i < 2_000; i += 1) {
      const units = Number(next() >> 32n);
      const microLamports = next() >> (next() % 64n);
      const product = BigInt(units) * microLamports;
      const expected = (product + 999_999n) / 1_000_000n;
      assert.equal(priorityFeeLamports(units, microLamports), expected > U64_MAX ? U64_MAX : expected);
    }
  });

  test("priority fee refuses limits and prices outside u32 and u64", () => {
    for (const units of [-1, 1.5, U32_MAX + 1, Number.NaN, Number.POSITIVE_INFINITY]) {
      assert.throws(() => priorityFeeLamports(units, 1n), RangeError);
    }
    for (const microLamports of [-1n, U64_MAX + 1n]) {
      assert.throws(() => priorityFeeLamports(1, microLamports), RangeError);
    }
  });

  test("requested limit and price set the fee; the limit is capped", () => {
    // instructions_processor.rs: [limit(1), price(42)] -> limit 1, price 42
    const small = ok(summarizeComputeBudget([limit(1), price(42n)]));
    assert.deepEqual(small.computeUnitLimit, { source: "requested", requested: 1, units: 1 });
    assert.equal(small.computeUnitPrice, 42n);
    assert.equal(fee(small), 1n);

    const typical = ok(summarizeComputeBudget([price(250_000n), limit(120_000), call()]));
    assert.equal(fee(typical), 30_000n);
    assert.deepEqual(
      typical.instructions.map(({ index, instruction }) => [index, instruction.kind]),
      [[0, "setComputeUnitPrice"], [1, "setComputeUnitLimit"]],
    );

    const capped = ok(summarizeComputeBudget([call(), limit(U32_MAX), price(1_000_000n)]));
    assert.deepEqual(capped.computeUnitLimit, { source: "requested", requested: U32_MAX, units: MAX_COMPUTE_UNIT_LIMIT });
    assert.equal(fee(capped), 1_400_000n);

    const zeroLimit = ok(summarizeComputeBudget([limit(0), price(U64_MAX), call()]));
    assert.equal(fee(zeroLimit), 0n);

    const saturated = ok(summarizeComputeBudget([limit(MAX_COMPUTE_UNIT_LIMIT), price(U64_MAX)]));
    assert.equal(fee(saturated), U64_MAX);
  });

  test("no price means a zero fee and runtime defaults", () => {
    const empty = ok(summarizeComputeBudget([]));
    assert.deepEqual(empty.computeUnitLimit, { source: "default", units: 0 });
    assert.equal(empty.computeUnitPrice, 0n);
    assert.equal(empty.heapFrameBytes, MIN_HEAP_FRAME_BYTES);
    assert.equal(empty.loadedAccountsDataSizeLimit, MAX_LOADED_ACCOUNTS_DATA_SIZE_BYTES);
    assert.equal(fee(empty), 0n);
    assert.deepEqual(empty.instructions, []);

    const transfer = ok(summarizeComputeBudget([call(SYSTEM)]));
    assert.deepEqual(transfer.computeUnitLimit, { source: "default", units: 3_000 });
    assert.equal(fee(transfer), 0n);

    const explicitZero = ok(summarizeComputeBudget([price(0n), call()]));
    assert.equal(fee(explicitZero), 0n);
  });

  test("default limit counts builtins at 3,000 and others at 200,000", () => {
    // instructions_processor.rs: [heap frame, other program] -> 200,000 + 3,000
    const withHeap = ok(summarizeComputeBudget([heap(40 * 1024), call()]));
    assert.deepEqual(withHeap.computeUnitLimit, {
      source: "default",
      units: DEFAULT_INSTRUCTION_COMPUTE_UNIT_LIMIT + MAX_BUILTIN_ALLOCATION_COMPUTE_UNIT_LIMIT,
    });
    assert.equal(withHeap.heapFrameBytes, 40 * 1024);

    // a priced swap with no limit: 2 compute budget + 1 system + 1 other program
    const swap = ok(summarizeComputeBudget([price(1_000_000n), heap(64 * 1024), call(SYSTEM), call()]));
    assert.deepEqual(swap.computeUnitLimit, { source: "default", units: 3 * 3_000 + 200_000 });
    assert.equal(fee(swap), 209_000n);

    const transferWithPrice = ok(summarizeComputeBudget([price(10_000n), call(SYSTEM)]));
    assert.deepEqual(transferWithPrice.computeUnitLimit, { source: "default", units: 6_000 });
    assert.equal(fee(transferWithPrice), 60n);

    // instructions_processor.rs: seven other-program instructions -> 7 * 200,000 = the cap
    const seven = ok(summarizeComputeBudget(Array.from({ length: 7 }, () => call())));
    assert.deepEqual(seven.computeUnitLimit, { source: "default", units: 1_400_000 });
    const eight = ok(summarizeComputeBudget([price(1n), ...Array.from({ length: 8 }, () => call())]));
    assert.deepEqual(eight.computeUnitLimit, { source: "default", units: MAX_COMPUTE_UNIT_LIMIT });
    assert.equal(fee(eight), 2n);
  });

  test("Compute Budget-looking data under another program is ignored", () => {
    const disguised: TopLevelInstruction = { programId: OTHER, data: u32Ix(2, 1) };
    const summary = ok(summarizeComputeBudget([disguised, price(1_000_000n)]));
    assert.deepEqual(summary.computeUnitLimit, { source: "default", units: 203_000 });
    assert.equal(summary.instructions.length, 1);
  });

  test("stake instructions need the migration flag for a default limit", () => {
    const unknown = ok(summarizeComputeBudget([price(1_000_000n), call(STAKE)]));
    assert.equal(unknown.computeUnitLimit.source, "default");
    assert.equal(unknown.computeUnitLimit.units, null);
    assert.equal(unknown.priorityFee.status, "unknown");
    assert.match((unknown.priorityFee as { reason: string }).reason, /stakeMigratedToCoreBpf was not given/);

    const before = ok(summarizeComputeBudget([price(1_000_000n), call(STAKE)], { stakeMigratedToCoreBpf: false }));
    assert.deepEqual(before.computeUnitLimit, { source: "default", units: 6_000 });
    assert.equal(fee(before), 6_000n);

    const after = ok(summarizeComputeBudget([price(1_000_000n), call(STAKE)], { stakeMigratedToCoreBpf: true }));
    assert.deepEqual(after.computeUnitLimit, { source: "default", units: 203_000 });
    assert.equal(fee(after), 203_000n);

    // a zero price makes the fee known even when the limit is not
    const unpriced = ok(summarizeComputeBudget([call(STAKE)]));
    assert.equal(unpriced.computeUnitLimit.units, null);
    assert.equal(fee(unpriced), 0n);

    // an explicit limit makes the flag irrelevant
    const limited = ok(summarizeComputeBudget([limit(50_000), price(1_000_000n), call(STAKE)]));
    assert.equal(fee(limited), 50_000n);
  });

  test("each variant set twice is refused as a duplicate, even with equal values", () => {
    // instructions_processor.rs and compute_budget_instruction_details.rs: DuplicateInstruction(2)
    for (const [first, second, kind] of [
      [heap(40 * 1024), heap(41 * 1024), "requestHeapFrame"],
      [limit(0), limit(U32_MAX), "setComputeUnitLimit"],
      [price(0n), price(U64_MAX), "setComputeUnitPrice"],
      [loaded(MAX_LOADED_ACCOUNTS_DATA_SIZE_BYTES), loaded(MAX_LOADED_ACCOUNTS_DATA_SIZE_BYTES), "setLoadedAccountsDataSizeLimit"],
      [limit(200_000), limit(200_000), "setComputeUnitLimit"],
    ] as const) {
      assert.deepEqual(summarizeComputeBudget([call(), first, second]), {
        status: "refused",
        error: "duplicate-instruction",
        index: 2,
        firstIndex: 1,
        reason: kind + " appears at instructions 1 and 2",
      });
    }
    // the first repeat is reported, not a later one
    const twice = summarizeComputeBudget([price(1n), limit(1), call(), price(2n), limit(2)]);
    assert.equal(twice.status, "refused");
    assert.equal((twice as { index: number }).index, 3);
    assert.equal((twice as { firstIndex: number }).firstIndex, 0);
  });

  test("a heap frame must be 1 KiB aligned within 32-256 KiB", () => {
    for (const [bytes, at] of [[40 * 1024 + 1, 0], [31 * 1024, 0], [MAX_HEAP_FRAME_BYTES + 1024, 0], [1, 3], [0, 0]] as const) {
      const instructions = at === 0 ? [heap(bytes), call()] : [call(), call(), call(), heap(bytes)];
      const summary = summarizeComputeBudget(instructions);
      assert.equal(summary.status, "refused");
      assert.equal((summary as { error: string }).error, "invalid-instruction-data");
      assert.equal((summary as { index: number }).index, at);
      assert.match((summary as { reason: string }).reason, new RegExp("heap frame of " + bytes + " bytes"));
    }
    assert.equal(ok(summarizeComputeBudget([call(), heap(MAX_HEAP_FRAME_BYTES)])).heapFrameBytes, MAX_HEAP_FRAME_BYTES);
    assert.equal(ok(summarizeComputeBudget([heap(MIN_HEAP_FRAME_BYTES)])).heapFrameBytes, MIN_HEAP_FRAME_BYTES);
  });

  test("a zero loaded accounts limit is refused, a huge one capped", () => {
    assert.deepEqual(summarizeComputeBudget([call(), loaded(0)]), {
      status: "refused",
      error: "invalid-loaded-accounts-data-size-limit",
      index: 1,
      reason: "the loaded accounts data size limit must not be 0",
    });
    // instructions_processor.rs: data size 1 and max + 1
    assert.equal(ok(summarizeComputeBudget([loaded(1), call()])).loadedAccountsDataSizeLimit, 1);
    assert.equal(
      ok(summarizeComputeBudget([loaded(MAX_LOADED_ACCOUNTS_DATA_SIZE_BYTES + 1), call()])).loadedAccountsDataSizeLimit,
      MAX_LOADED_ACCOUNTS_DATA_SIZE_BYTES,
    );
    assert.equal(ok(summarizeComputeBudget([loaded(U32_MAX)])).loadedAccountsDataSizeLimit, MAX_LOADED_ACCOUNTS_DATA_SIZE_BYTES);
  });

  test("refusals follow the runtime order", () => {
    // first pass errors (unreadable data, duplicates) in instruction order beat later checks
    const duplicateBeatsBadHeap = summarizeComputeBudget([heap(1), limit(1), limit(1)]);
    assert.equal((duplicateBeatsBadHeap as { error: string }).error, "duplicate-instruction");
    assert.equal((duplicateBeatsBadHeap as { index: number }).index, 2);

    const malformedFirst = summarizeComputeBudget([raw(2, 1), limit(1), limit(1)]);
    assert.equal((malformedFirst as { error: string }).error, "invalid-instruction-data");
    assert.equal((malformedFirst as { index: number }).index, 0);

    const retiredLater = summarizeComputeBudget([price(1n), call(), raw(0)]);
    assert.equal((retiredLater as { error: string }).error, "invalid-instruction-data");
    assert.equal((retiredLater as { index: number }).index, 2);

    // a bad heap frame is reported before a zero loaded-accounts limit, whatever their order
    const heapBeatsLoaded = summarizeComputeBudget([loaded(0), heap(1)]);
    assert.equal((heapBeatsLoaded as { error: string }).error, "invalid-instruction-data");
    assert.equal((heapBeatsLoaded as { index: number }).index, 1);
  });

  test("an unknown variant makes the budget unknown at its position", () => {
    assert.deepEqual(summarizeComputeBudget([call(), price(1n), raw(5, 1, 0, 0, 0)]), {
      status: "unknown",
      index: 2,
      discriminator: 5,
      reason: "discriminator 5 is not a Compute Budget instruction this reader knows",
    });
    // whichever comes first in the transaction wins
    assert.equal(summarizeComputeBudget([raw(9), limit(1), limit(1)]).status, "unknown");
    assert.equal(summarizeComputeBudget([limit(1), limit(1), raw(9)]).status, "refused");
  });
});
