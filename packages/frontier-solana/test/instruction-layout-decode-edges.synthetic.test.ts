import assert from "node:assert/strict";
import test from "node:test";
import {
  cpmm, decodeRaydiumArguments, decodeRaydiumInstruction, inspectLaunchSwap, launchLab,
  planCpmmBaseInputSwap, planLaunchLabTrade, type UnqualifiedPartialPlan,
} from "../src/instruction-data.js";
import { inspectLaunchAccount } from "../src/launchlab-layout.js";

const max = (1n << 64n) - 1n;
const bounds = [0n, 1n, max];
const unsupported = { status: "unsupported" };
const launch = {
  payer: 0, authority: 1, global_config: 2, platform_config: 3, pool_state: 4,
  user_base_token: 5, user_quote_token: 6, base_vault: 7, quote_vault: 8,
  base_token_mint: 9, quote_token_mint: 10, base_token_program: 11, quote_token_program: 12,
  event_authority: 13, program: 255,
};
const pool = {
  payer: 255, authority: 11, amm_config: 10, pool_state: 9, input_token_account: 8,
  output_token_account: 7, input_vault: 6, output_vault: 5, input_token_program: 4,
  output_token_program: 3, input_token_mint: 2, output_token_mint: 1, observation_state: 0,
};
const tags = {
  buy_exact_in: "faea0d7bd59c13ec", sell_exact_in: "9527de9bd37c981a",
  buy_exact_out: "18d3742869039938", sell_exact_out: "5fc8472208090ba6",
  swap_base_input: "8fbe5adac41e33de",
};
const exactIn = ["buy_exact_in", "sell_exact_in"] as const;
const swaps = [...exactIn, "buy_exact_out", "sell_exact_out"] as const;

// Partial plans have no wire bytes. Write each word independently in IDL order.
function payload(action: keyof typeof tags, ...words: bigint[]) {
  const bytes = Buffer.alloc(8 + 8 * words.length);
  bytes.write(tags[action], "hex");
  words.forEach((value, i) => bytes.writeBigUInt64LE(value, 8 + 8 * i));
  return new Uint8Array(bytes);
}

function roundTrip(program: string, plan: UnqualifiedPartialPlan, action: UnqualifiedPartialPlan["action"],
  args: UnqualifiedPartialPlan["args"]) {
  assert.equal(plan.state, "unqualified-partial");
  assert.equal(plan.action, action);
  assert.deepEqual(plan.args, args);
  const { amountIn, minimumAmountOut } = plan.args;
  const fee = "shareFeeRate" in plan.args ? [plan.args.shareFeeRate] : [];
  const data = payload(plan.action, amountIn, minimumAmountOut, ...fee);
  const expected = { status: "decoded", qualification: "unqualified", action, ...args };
  assert.deepEqual(decodeRaydiumArguments(program, data), expected);
  const fixed = plan.fixedAccounts.map(row => row.accountIndex);
  assert.deepEqual(fixed, Object.values(program === cpmm ? pool : launch));
  assert.deepEqual(decodeRaydiumInstruction(program, data, fixed), {
    ...expected, fixedAccounts: plan.fixedAccounts, remainingAccounts: [],
  });
}

test("both planners round-trip zero, one and u64 max in every field", () => {
  for (const amountIn of bounds) {
    for (const minimumAmountOut of bounds) {
      const amounts = Object.freeze({ amountIn, minimumAmountOut });
      roundTrip(cpmm, planCpmmBaseInputSwap(pool, amounts), "swap_base_input", amounts);
      for (const action of exactIn) {
        for (const shareFeeRate of bounds) {
          const args = Object.freeze({ ...amounts, shareFeeRate });
          roundTrip(launchLab, planLaunchLabTrade(action, launch, args), action, args);
        }
      }
    }
  }
});

test("planners reject each u64 underflow and overflow independently", () => {
  const error = { name: "RangeError", message: "Expected u64 argument" };
  const amounts = { amountIn: max, minimumAmountOut: 0n };
  for (const value of [-1n, max + 1n]) {
    for (const field of ["amountIn", "minimumAmountOut"] as const) {
      assert.throws(() => planCpmmBaseInputSwap(pool, { ...amounts, [field]: value }), error, field);
    }
    for (const action of exactIn) {
      for (const field of ["amountIn", "minimumAmountOut", "shareFeeRate"] as const) {
        const args = { ...amounts, shareFeeRate: max, [field]: value };
        assert.throws(() => planLaunchLabTrade(action, launch, args), error, action + " " + field);
      }
    }
  }
});

const instructions = [
  { program: cpmm, action: "swap_base_input", fee: undefined, data: payload("swap_base_input", max, 1n),
    indices: [...Object.values(pool), 0, 255], fixed: 13 },
  ...swaps.flatMap(action => [0n, max].map(fee => ({
    program: launchLab, action, fee, data: payload(action, max, 1n, fee),
    indices: [...Object.values(launch), ...(fee ? [255] : []), 20, 21, 0], fixed: 15,
  }))),
];

test("only the exact program, discriminator and byte window match", () => {
  for (const { program, action, fee, data, indices } of instructions) {
    const inspectionOnly = action.endsWith("_out");
    const slab = new Uint8Array(data.length + 11).fill(0xa5);
    slab.set(data, 3);
    const view = slab.subarray(3, 3 + data.length);
    if (inspectionOnly) {
      assert.deepEqual(decodeRaydiumArguments(program, view), unsupported);
      assert.deepEqual(decodeRaydiumInstruction(program, view, indices), unsupported);
    } else {
      const decoded = decodeRaydiumArguments(program, view);
      assert.equal(decoded.status, "decoded");
      assert.equal(decoded.action, action);
      assert.equal(decoded.amountIn, max);
      assert.equal(decoded.minimumAmountOut, 1n);
      assert.equal(decodeRaydiumInstruction(program, view, indices).status, "decoded");
    }
    if (program === launchLab) {
      const result = inspectLaunchSwap(program, view, indices);
      assert.equal(result.status, "documented");
      assert.equal(result.verification, "unverified");
      assert.equal(result.action, action);
      assert.equal(result.shareFeeRate, fee);
      assert.deepEqual(result.amounts, inspectionOnly
        ? { amountOut: max, maximumAmountIn: 1n } : { amountIn: max, minimumAmountOut: 1n });
    }

    function refuse(id: string, bytes: Uint8Array, reason: string) {
      const label = action + " " + reason;
      if (!inspectionOnly) {
        assert.deepEqual(decodeRaydiumArguments(id, bytes), unsupported, label);
        assert.deepEqual(decodeRaydiumInstruction(id, bytes, indices), unsupported, label);
      }
      if (program === launchLab) assert.deepEqual(inspectLaunchSwap(id, bytes, indices), unsupported, label);
    }
    const other = program === cpmm ? launchLab : cpmm;
    for (const id of ["unknown", program + "\0", program.slice(0, -1), program.slice(0, -1) + "1", other]) {
      refuse(id, view, "wrong program");
    }
    for (let length = 0; length <= data.length + 8; length++) {
      if (length !== data.length) refuse(program, slab.subarray(3, 3 + length), "length " + length);
    }
    for (let bit = 0; bit < 64; bit++) {
      const corrupt = view.slice();
      corrupt[bit >> 3] ^= 1 << (bit % 8);
      refuse(program, corrupt, "discriminator bit " + bit);
    }
    // Keep length and indices valid while substituting the other program's tag.
    const foreign = view.slice();
    foreign.set(Buffer.from(program === cpmm ? tags.buy_exact_in : tags.swap_base_input, "hex"));
    refuse(program, foreign, "foreign discriminator");
  }
});

test("missing or invalid indices fail at every account position", () => {
  for (const { program, action, data, indices, fixed } of instructions) {
    const inspectionOnly = action.endsWith("_out");
    // Exact-input decoding permits extras. Inspection requires the complete fee-dependent suffix.
    for (let count = 0; count <= indices.length + 1; count++) {
      const prefix = [...indices, 255].slice(0, count);
      const label = action + " count " + count;
      if (!inspectionOnly) {
        const result = decodeRaydiumInstruction(program, data, prefix);
        if (count < fixed) assert.deepEqual(result, unsupported, label);
        else {
          assert.equal(result.status, "decoded", label);
          assert.deepEqual(result.remainingAccounts, prefix.slice(fixed).map((accountIndex, i) =>
            ({ position: fixed + i, accountIndex })), label);
        }
      }
      if (program === launchLab) {
        const swap = inspectLaunchSwap(program, data, prefix);
        if (count !== indices.length) assert.deepEqual(swap, unsupported, label);
        else {
          assert.equal(swap.status, "documented", label);
          assert.deepEqual(swap.accounts.map(row => row.accountIndex), indices, label);
        }
      }
    }
    for (let position = 0; position < indices.length; position++) {
      for (const value of [undefined, -1, 0.5, 256, NaN, Infinity]) {
        const bad = [...indices];
        if (value === undefined) delete bad[position];
        else bad[position] = value;
        const label = action + " index " + position + " = " + value;
        if (!inspectionOnly) assert.deepEqual(decodeRaydiumInstruction(program, data, bad), unsupported, label);
        if (program === launchLab) assert.deepEqual(inspectLaunchSwap(program, data, bad), unsupported, label);
      }
    }
  }
});

test("account inspection preserves the entire caller buffer on success and refusal", () => {
  for (const [kind, tag, size] of [
    ["pool_state", "f7ede3f5d7c3de46", 429],
    ["global_config", "95089ccaa0fcb0d9", 371],
    ["platform_config", "a04e8000f853e6a0", 944],
  ] as const) {
    const slab = Uint8Array.from({ length: size + 8 }, (_, i) => i * 31 + 7);
    const data = slab.subarray(3, 3 + size);
    data.set(Buffer.from(tag, "hex"));
    const original = slab.slice();
    const result = inspectLaunchAccount(launchLab, data);
    assert.equal(result.status, "documented");
    assert.equal(result.kind, kind);
    assert.equal(result.verification, "unverified");
    assert.deepEqual(slab, original, kind);

    function refuse(owner: string, view: Uint8Array) {
      const before = slab.slice();
      assert.deepEqual(inspectLaunchAccount(owner, view), unsupported, kind);
      assert.deepEqual(slab, before, kind);
    }
    refuse(cpmm, data);
    refuse(launchLab + "\0", data);
    for (const length of [0, 7, 8, size - 1, size + 1]) {
      refuse(launchLab, slab.subarray(3, 3 + length));
    }
    for (let i = 0; i < 8; i++) {
      data[i] ^= 0x80;
      refuse(launchLab, data);
      data[i] ^= 0x80;
    }
  }
});
