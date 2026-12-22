import assert from "node:assert/strict";
import test from "node:test";
import { OwnerDecisionPending } from "@bark/frontier-gates/decisions";
import {
  checkPlannerOptions, previewConductAction, type ConductEvidence, type ConductVerification, type PlannerOptions,
} from "../src/conduct.js";
import {
  cpmm, decodeRaydiumArguments, decodeRaydiumInstruction, inspectLaunchSwap, launchLab,
  planCpmmBaseInputSwap, planLaunchLabTrade,
} from "../src/instruction-data.js";
import { inspectLaunchAccount } from "../src/launchlab-layout.js";

// Synthetic message indices in documented role order. Both token programs alias.
const launch = {
  payer: 255, authority: 0, global_config: 12, platform_config: 7, pool_state: 21,
  user_base_token: 3, user_quote_token: 19, base_vault: 4, quote_vault: 15,
  base_token_mint: 20, quote_token_mint: 9, base_token_program: 6, quote_token_program: 6,
  event_authority: 11, program: 8,
};
const pool = {
  payer: 0, authority: 255, amm_config: 17, pool_state: 2, input_token_account: 18,
  output_token_account: 5, input_vault: 14, output_vault: 1, input_token_program: 10,
  output_token_program: 10, input_token_mint: 4, output_token_mint: 3, observation_state: 23,
};
const buy = "faea0d7bd59c13ec";
const sell = "9527de9bd37c981a";
const swap = "8fbe5adac41e33de";
const max = (1n << 64n) - 1n;
const amountIn = (1n << 53n) + 1n;
const minimumAmountOut = 0x8123_4567_89ab_cdefn;
const amounts = { amountIn, minimumAmountOut };
const unsupported = { status: "unsupported" };

// Poison both sides of an unaligned view to expose reads outside it.
function tradeBytes(tag: string, ...words: bigint[]) {
  const data = Buffer.alloc(8 + 8 * words.length + 5, 0xa5).subarray(3, -2);
  data.write(tag, "hex");
  words.forEach((word, i) => data.writeBigUInt64LE(word, 8 + 8 * i));
  return data;
}

function fixedRoles(indices: Record<string, number>, writable: number[]) {
  return Object.entries(indices).map(([role, accountIndex], position) => ({
    role, position, accountIndex, signer: position === 0, writable: writable.includes(position),
  }));
}

test("LaunchLab plans round-trip both exact-input layouts and their privileges", () => {
  const fixedAccounts = fixedRoles(launch, [0, 4, 5, 6, 7, 8]);
  for (const [action, tag] of [["buy_exact_in", buy], ["sell_exact_in", sell]] as const) {
    const data = tradeBytes(tag, amountIn, minimumAmountOut, max);
    const args = { ...amounts, shareFeeRate: max };
    const expected = { status: "decoded", qualification: "unqualified", action, ...args };
    assert.deepEqual(decodeRaydiumArguments(launchLab, data), expected);
    const decoded = decodeRaydiumInstruction(launchLab, data, [...Object.values(launch), 255, 0]);
    assert.deepEqual(decoded, { ...expected, fixedAccounts, remainingAccounts: [
      { position: 15, accountIndex: 255 }, { position: 16, accountIndex: 0 },
    ] });
    assert.equal(decoded.status, "decoded");
    assert.equal(decoded.action, action);
    const plan = planLaunchLabTrade(decoded.action, launch, decoded);
    assert.deepEqual(plan, { state: "unqualified-partial", action, args, fixedAccounts,
      missing: ["incomplete-account-list", "g7-binding"] });
    assert.ok("shareFeeRate" in plan.args);
    assert.deepEqual(tradeBytes(tag, plan.args.amountIn, plan.args.minimumAmountOut, plan.args.shareFeeRate), data);
  }
});

test("CPMM preserves unsigned limits and repeated trailing indices", () => {
  const data = tradeBytes(swap, max, amountIn);
  const args = { amountIn: max, minimumAmountOut: amountIn };
  const expected = { status: "decoded", qualification: "unqualified", action: "swap_base_input", ...args };
  const fixedAccounts = fixedRoles(pool, [3, 4, 5, 6, 7, 12]);
  assert.deepEqual(decodeRaydiumArguments(cpmm, data), expected);
  const decoded = decodeRaydiumInstruction(cpmm, data, [...Object.values(pool), 10, 10]);
  assert.deepEqual(decoded, { ...expected, fixedAccounts, remainingAccounts: [
    { position: 13, accountIndex: 10 }, { position: 14, accountIndex: 10 },
  ] });
  assert.equal(decoded.status, "decoded");
  const plan = planCpmmBaseInputSwap(pool, decoded);
  assert.deepEqual(plan, { state: "unqualified-partial", action: "swap_base_input", args, fixedAccounts,
    missing: ["g7-binding"] });
  assert.deepEqual(tradeBytes(swap, plan.args.amountIn, plan.args.minimumAmountOut), data);
});

const launchIndices = [...Object.values(launch), 24, 25, 26];
const exactInputs = [
  [launchLab, tradeBytes(buy, amountIn, minimumAmountOut, 0n), launchIndices],
  [launchLab, tradeBytes(sell, max, 1n, 0n), launchIndices],
  [cpmm, tradeBytes(swap, amountIn, minimumAmountOut), Object.values(pool)],
] as const;

test("truncated views and padded instructions expose no partial amounts", () => {
  for (const [program, data, indices] of exactInputs) {
    for (const length of [0, 7, 8, 15, 16, data.length - 1, data.length + 1, data.length + 8]) {
      const bad = length < data.length ? data.subarray(0, length) : Buffer.concat([data, Buffer.alloc(length - data.length)]);
      assert.deepEqual(decodeRaydiumArguments(program, bad), unsupported);
      assert.deepEqual(decodeRaydiumInstruction(program, bad, indices), unsupported);
      if (program === launchLab) assert.deepEqual(inspectLaunchSwap(program, bad, indices), unsupported);
    }
  }
});

test("each discriminator byte and program identity bind the instruction", () => {
  for (const [program, data, indices] of exactInputs) {
    const other = program === cpmm ? launchLab : cpmm;
    assert.deepEqual(decodeRaydiumArguments(other, data), unsupported);
    assert.deepEqual(decodeRaydiumInstruction(other, data, launchIndices), unsupported);
    assert.deepEqual(inspectLaunchSwap(other, data, launchIndices), unsupported);
    for (let i = 0; i < 8; ++i) {
      const bad = Buffer.from(data);
      bad[i] ^= 0x80;
      assert.deepEqual(decodeRaydiumArguments(program, bad), unsupported);
      assert.deepEqual(decodeRaydiumInstruction(program, bad, indices), unsupported);
      if (program === launchLab) assert.deepEqual(inspectLaunchSwap(program, bad, indices), unsupported);
    }
  }
});

test("account holes and invalid indices invalidate the entire instruction", () => {
  for (const [program, data, indices] of exactInputs) {
    const fixed = program === cpmm ? 13 : 15;
    assert.deepEqual(decodeRaydiumInstruction(program, data, indices.slice(0, fixed - 1)), unsupported);
    assert.equal(decodeRaydiumInstruction(program, data, indices.slice(0, fixed)).status, "decoded");
    for (const position of [0, fixed - 1, indices.length - 1]) {
      for (const value of [-1, 256, 0.5, NaN, undefined]) {
        const bad = [...indices];
        if (value === undefined) delete bad[position];
        else bad[position] = value;
        assert.deepEqual(decodeRaydiumInstruction(program, data, bad), unsupported);
        if (program === launchLab) assert.deepEqual(inspectLaunchSwap(program, data, bad), unsupported);
      }
    }
    const sparseTail = [...indices];
    sparseTail.length++;
    assert.deepEqual(decodeRaydiumInstruction(program, data, sparseTail), unsupported);
  }
});

test("zero amounts survive both partial planners and LaunchLab inspection", () => {
  // These APIs describe unsigned fields. Zero is representable without authorizing execution.
  const zero = { amountIn: 0n, minimumAmountOut: 0n };
  const args = { ...zero, shareFeeRate: 0n };
  assert.deepEqual(planLaunchLabTrade("sell_exact_in", launch, args).args, args);
  assert.deepEqual(planCpmmBaseInputSwap(pool, zero).args, zero);
  const data = tradeBytes(sell, 0n, 0n, 0n);
  const result = inspectLaunchSwap(launchLab, data, launchIndices);
  assert.equal(result.status, "documented");
  assert.deepEqual(result.amounts, zero);
  assert.equal(result.shareFeeRate, 0n);
  assert.deepEqual(inspectLaunchSwap(launchLab, data, [...launchIndices, 27]), unsupported);
});

test("planners check every argument independently as a bigint u64", () => {
  const args = { ...amounts, shareFeeRate: 1n };
  const error = { name: "RangeError", message: "Expected u64 argument" };
  for (const field of ["amountIn", "minimumAmountOut", "shareFeeRate"]) {
    for (const value of [-1n, max + 1n, 0, 1.5, "1", null, undefined]) {
      const bad = { ...args, [field]: value };
      assert.throws(() => planLaunchLabTrade("buy_exact_in", launch, bad), error, field);
      if (field !== "shareFeeRate") assert.throws(() => planCpmmBaseInputSwap(pool, bad), error, field);
    }
  }
});

test("wrong actions and malformed fixed roles cannot produce plans", () => {
  const args = { ...amounts, shareFeeRate: 0n };
  // @ts-expect-error Exact-output actions are inspection only.
  assert.throws(() => planLaunchLabTrade("buy_exact_out", launch, args), /Unsupported LaunchLab action/);
  for (const value of [undefined, -1, 256, 2.5, NaN, "7"]) {
    const badLaunch = { ...launch, pool_state: value } as typeof launch;
    const badPool = { ...pool, observation_state: value } as typeof pool;
    assert.throws(() => planLaunchLabTrade("sell_exact_in", badLaunch, args), /Expected fixed account index for pool_state/);
    assert.throws(() => planCpmmBaseInputSwap(badPool, amounts), /Expected fixed account index for observation_state/);
  }
});

test("exact-output swaps stay outside both exact-input decoders", () => {
  for (const [tag, action] of [["18d3742869039938", "buy_exact_out"], ["5fc8472208090ba6", "sell_exact_out"]]) {
    const data = tradeBytes(tag, amountIn, max, 0n);
    assert.deepEqual(decodeRaydiumArguments(launchLab, data), unsupported);
    assert.deepEqual(decodeRaydiumInstruction(launchLab, data, launchIndices), unsupported);
    const result = inspectLaunchSwap(launchLab, data, launchIndices);
    assert.equal(result.status, "documented");
    assert.equal(result.verification, "unverified");
    assert.equal(result.action, action);
    assert.deepEqual(result.amounts, { amountOut: amountIn, maximumAmountIn: max });
  }
});

test("high share bits require the receiver before both fee vaults", () => {
  for (const shareFeeRate of [1n << 63n, max]) {
    const data = tradeBytes(buy, max, minimumAmountOut, shareFeeRate);
    const roles = { ...launch, share_fee_receiver: 255, system_program: 24, platform_fee_vault: 25, creator_fee_vault: 26 };
    const indices = Object.values(roles);
    assert.deepEqual(inspectLaunchSwap(launchLab, data, indices), {
      status: "documented", verification: "unverified", action: "buy_exact_in", shareFeeRate,
      amounts: { amountIn: max, minimumAmountOut },
      accounts: Object.entries(roles).map(([role, accountIndex], position) => ({ role, accountIndex, position })),
    });
    assert.deepEqual(inspectLaunchSwap(launchLab, data, launchIndices), unsupported);
    assert.deepEqual(inspectLaunchSwap(launchLab, data, [...indices, 0]), unsupported);
    indices[15] = -1;
    assert.deepEqual(inspectLaunchSwap(launchLab, data, indices), unsupported);
  }
});

const layouts = [
  ["pool_state", "f7ede3f5d7c3de46", 429, 375],
  ["global_config", "95089ccaa0fcb0d9", 371, 251],
  ["platform_config", "a04e8000f853e6a0", 944, 866],
] as const;

function accountBytes(tag: string, size: number) {
  const data = Buffer.alloc(size + 2, 0xee).subarray(1, -1);
  data.write(tag, "hex");
  data.writeBigUInt64LE(amountIn, 8);
  return data;
}

test("account layouts require matching owner, discriminator and exact view length", () => {
  for (const [, tag, size] of layouts) {
    const data = accountBytes(tag, size);
    assert.deepEqual(inspectLaunchAccount(cpmm, data), unsupported);
    for (const length of [0, 7, 8, size - 1]) {
      assert.deepEqual(inspectLaunchAccount(launchLab, data.subarray(0, length)), unsupported);
    }
    assert.deepEqual(inspectLaunchAccount(launchLab, accountBytes(tag, size + 1)), unsupported);
    for (const [, other] of layouts) {
      if (tag !== other) assert.deepEqual(inspectLaunchAccount(launchLab, accountBytes(other, size)), unsupported);
    }
    data[7] ^= 1;
    assert.deepEqual(inspectLaunchAccount(launchLab, data), unsupported);
  }
});

test("repeated account snapshots retain independent padding after input reuse", () => {
  for (const [kind, tag, size, padding] of layouts) {
    const data = accountBytes(tag, size);
    data[padding] = 0x11;
    data[size - 1] = 0x22;
    const expected = Buffer.from(data.subarray(padding));
    const first = inspectLaunchAccount(launchLab, data);
    const second = inspectLaunchAccount(launchLab, data);
    assert.equal(first.status, "documented");
    assert.equal(first.kind, kind);
    assert.equal(first.verification, "unverified");
    assert.equal(first.fields.epoch, amountIn);
    assert.deepEqual(second, first);
    data.fill(0);
    assert.deepEqual(first.fields.padding, expected);
    assert.ok(first.fields.padding instanceof Uint8Array);
    first.fields.padding.fill(0);
    assert.equal(second.status, "documented");
    assert.deepEqual(second.fields.padding, expected);
  }
});

test("packed flags and unaligned integers keep distinct boundary bytes", () => {
  const poolData = accountBytes("f7ede3f5d7c3de46", 429);
  poolData.set([0x80, 0x01], 365);
  poolData.writeBigUInt64LE(minimumAmountOut, 367);
  const state = inspectLaunchAccount(launchLab, poolData);
  assert.equal(state.status, "documented");
  assert.equal(state.fields.token_program_flag, 128);
  assert.equal(state.fields.amm_creator_fee_on, 1);
  assert.equal(state.fields.platform_vesting_share, minimumAmountOut);

  const globalData = accountBytes("95089ccaa0fcb0d9", 371);
  globalData.set([0x7f, 0x34, 0x92], 16);
  globalData.writeBigUInt64LE(max - 1n, 19);
  const global = inspectLaunchAccount(launchLab, globalData);
  assert.equal(global.status, "documented");
  assert.equal(global.fields.curve_type, 127);
  assert.equal(global.fields.index, 0x9234);
  assert.equal(global.fields.migrate_fee, max - 1n);

  const platformData = accountBytes("a04e8000f853e6a0", 944);
  platformData.set([0x01, 0x00, 0xff], 832);
  const platform = inspectLaunchAccount(launchLab, platformData);
  assert.equal(platform.status, "documented");
  assert.equal(platform.fields.restrict_global_config, 1);
  assert.equal(platform.fields.restrict_curve_param, 0);
  assert.deepEqual(platform.fields.curve_rule_manager, platformData.subarray(834, 866));
});

const disabled = Object.freeze({
  "scheduled-opening": false, "native-fee-decay": false, "restricted-admission": false, "exclusive-relay": false,
});
const pending = (error: unknown) => error instanceof OwnerDecisionPending && error.message.endsWith("Q04");

test("disabled controls preserve decoding while mixed options stop before inspection", () => {
  const data = tradeBytes(buy, amountIn, minimumAmountOut, 1n);
  for (const options of [undefined, {}, disabled]) {
    assert.equal(checkPlannerOptions(options), undefined);
    assert.deepEqual(decodeRaydiumArguments(launchLab, data, options), {
      status: "decoded", qualification: "unqualified", action: "buy_exact_in", ...amounts, shareFeeRate: 1n,
    });
  }
  for (const control of Object.keys(disabled)) {
    for (const value of [true, 0, "false", null, undefined]) {
      const options = Object.freeze({ ...disabled, [control]: value });
      assert.throws(() => checkPlannerOptions(options), pending, control);
      assert.throws(() => decodeRaydiumArguments(launchLab, data, options), pending, control);
      assert.throws(() => decodeRaydiumArguments(cpmm, new Uint8Array(), options), pending, control);
    }
  }
});

test("unknown own options fail even when false and last", () => {
  const data = tradeBytes(swap, 1n, 0n);
  for (const name of ["exclusive-relay ", "constructor", "__proto__", "other"]) {
    for (const options of [{ ...disabled, [name]: false }, { [name]: false, ...disabled }]) {
      assert.throws(() => checkPlannerOptions(options), pending, name);
      assert.throws(() => decodeRaydiumArguments(cpmm, data, options), pending, name);
    }
  }
});

test("the option check only sees enumerable own controls", () => {
  // Object.entries ignores inherited and non-enumerable activation flags.
  const inherited: PlannerOptions = Object.create({ "scheduled-opening": true });
  const hidden = Object.defineProperty({}, "exclusive-relay", { value: true });
  for (const options of [inherited, hidden]) assert.equal(checkPlannerOptions(options), undefined);
  assert.throws(() => checkPlannerOptions({ "exclusive-relay": true }), pending);
});

const proposal = { decisionRef: "synthetic-case", category: "impersonation", action: "review" } as const;
const first: ConductEvidence = { ...proposal, synthetic: true, kind: "direct-conduct-observation",
  itemRef: "item-a", sourceRef: "source-a" };
const second = { ...first, itemRef: "item-b", sourceRef: "source-b" };
const review: ConductVerification = { ...proposal, synthetic: true, itemRef: first.itemRef, reviewerRef: "reviewer" };
const preview = { ...proposal, synthetic: true, profile: "test",
  appeal: { procedure: "ListingAppealModel", decisionRef: proposal.decisionRef } };

test("malformed proposals fail even with matching evidence and review", () => {
  for (const change of [{ decisionRef: " case" }, { decisionRef: "" }, { category: "constructor" },
    { category: "unknown" }, { action: "ban" }]) {
    const bad = { ...proposal, ...change } as typeof proposal;
    assert.equal(previewConductAction(bad, [{ ...first, ...bad }, { ...second, ...bad }], [{ ...review, ...bad }]), null);
  }
});

test("malformed observations cannot corroborate or receive independent verification", () => {
  for (const change of [{ synthetic: false }, { itemRef: "" }, { itemRef: "item-b " }, { sourceRef: " source-b" },
    { sourceRef: "" }, { kind: "reported" }]) {
    const bad = { ...second, ...change } as ConductEvidence;
    assert.equal(previewConductAction(proposal, [first, bad]), null);
    assert.equal(previewConductAction(proposal, [bad], [{ ...review, itemRef: bad.itemRef }]), null);
  }
});

test("only independent synthetic reviews can support a single origin", () => {
  const copy = { ...second, sourceRef: first.sourceRef };
  for (const change of [{ synthetic: false }, { reviewerRef: "reviewer " }, { reviewerRef: first.sourceRef },
    { category: "promotion" }, { itemRef: "missing" }]) {
    const bad = { ...review, ...change } as ConductVerification;
    assert.equal(previewConductAction(proposal, [first, copy], [bad]), null);
    assert.deepEqual(previewConductAction(proposal, [first, copy], [bad, review]), preview);
  }
});

test("conflicting provenance overrides corroboration and independent review in either order", () => {
  const conflict = { ...first, sourceRef: "source-c" };
  const unrelated = { ...conflict, decisionRef: "another-case" };
  for (const rows of [[first, first, second], [second, first, first]]) {
    assert.deepEqual(previewConductAction(proposal, [...rows, unrelated]), preview);
    assert.equal(previewConductAction(proposal, [...rows, conflict], [review]), null);
    assert.equal(previewConductAction(proposal, [conflict, ...rows], [review]), null);
    assert.deepEqual(previewConductAction(proposal, rows), preview);
  }
});
