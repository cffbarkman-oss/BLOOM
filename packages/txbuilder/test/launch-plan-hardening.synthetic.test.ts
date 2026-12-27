import assert from "node:assert/strict";
import { test } from "node:test";
import { encodeBase58 } from "@bark/solana";
import {
  ATA_PROGRAM,
  SYSTEM_PROGRAM,
  TOKEN_PROGRAM,
  assertPlanOrder,
  buildLaunchPlan,
  type LaunchPlanParams,
  type PlanStep,
} from "../src/index.js";

// Synthetic only: every address is one repeated byte. Nothing is signed or sent.
const address = (byte: number, length = 32) => encodeBase58(new Uint8Array(length).fill(byte));
const PARAMS: LaunchPlanParams = {
  payer: address(1),
  mint: address(2),
  poolOwner: address(3),
  poolAta: address(4),
  totalSupply: 1_000_000_000_000_000n,
  decimals: 6,
  mintRentLamports: 1_461_600n,
};
const ACCOUNTS = ["payer", "mint", "poolOwner", "poolAta"] as const;
// Written out, not read from the builder, so a change to the generated order fails here.
const ORDER = ["create-account", "initialize-mint", "create-ata", "mint-supply", "revoke-mint-authority"] as const;
const U64_MAX = 18_446_744_073_709_551_615n;

/** Params as an untyped caller could pass them. */
const withField = (field: keyof LaunchPlanParams, value: unknown) => ({ ...PARAMS, [field]: value }) as LaunchPlanParams;

/** Asserts a deliberate refusal: the exact message on a plain Error, not a TypeError. */
function refuses(run: () => unknown, message: string, context?: string): void {
  assert.throws(run, (error: unknown) => {
    assert.ok(error instanceof Error, context);
    assert.equal(error.message, message, context);
    assert.equal(error.constructor, Error, context);
    return true;
  });
}

const refusesBuild = (params: LaunchPlanParams, message: string, context?: string) => {
  refuses(() => buildLaunchPlan(params), message, context);
  // The same params must never serve as the reviewed reference either.
  refuses(() => assertPlanOrder(buildLaunchPlan(PARAMS), params), "the plan cannot be regenerated: " + message, context);
};
const refusesPlan = (plan: unknown, message: string, context?: string) =>
  refuses(() => assertPlanOrder(plan as PlanStep[], PARAMS), message, context);

const stepCount = (found: number, faults: string) =>
  "the plan has " + found + " steps; a regenerated plan has 5, each once: " + faults;

/** Copies of a list with one entry replaced or one inserted. */
const replaced = (list: readonly unknown[], at: number, value: unknown) => list.map((item, index) => (index === at ? value : item));
const inserted = (list: readonly unknown[], at: number, value: unknown) => [...list.slice(0, at), value, ...list.slice(at)];

function permutations<T>(items: readonly T[]): T[][] {
  if (items.length === 0) return [[]];
  return items.flatMap((item, at) =>
    permutations(items.filter((_, index) => index !== at)).map((rest) => [item, ...rest]));
}

test("decimals at both ends of the range reach the mint instruction", () => {
  for (const decimals of [0, 1, 8, 9]) {
    const params = { ...PARAMS, decimals };
    const plan = buildLaunchPlan(params);
    assert.equal(plan[1]!.instruction.data[1], decimals);
    assertPlanOrder(plan, params);
  }
});

test("decimals outside the range or of another type are refused", () => {
  for (const decimals of [-1, -0.5, 1.5, 8.999, NaN, Infinity, -Infinity, 10, 255, 256, 262, "6", 6n, null, undefined, [6]]) {
    const context = typeof decimals + " " + String(decimals);
    refusesBuild(withField("decimals", decimals), "decimals must be an integer within 0..9", context);
    // The mint encoder repeats this refusal. Reporting it ahead of a bad account proves the params check.
    refusesBuild({ ...withField("decimals", decimals), poolAta: "" }, "decimals must be an integer within 0..9", context);
  }
});

test("supply at both ends of the u64 range is encoded exactly", () => {
  for (const [totalSupply, bytes] of [
    [1n, [1, 0, 0, 0, 0, 0, 0, 0]],
    [9_007_199_254_740_993n, [1, 0, 0, 0, 0, 0, 32, 0]], // 2^53 + 1, which a double cannot hold
    [U64_MAX - 1n, [254, 255, 255, 255, 255, 255, 255, 255]],
    [U64_MAX, [255, 255, 255, 255, 255, 255, 255, 255]],
  ] as const) {
    const params = { ...PARAMS, totalSupply };
    const plan = buildLaunchPlan(params);
    assert.deepEqual([...plan[3]!.instruction.data], [7, ...bytes]);
    assertPlanOrder(plan, params);
  }
});

test("supply that is zero, negative or above u64 is refused", () => {
  for (const totalSupply of [0n, -1n, -U64_MAX]) {
    refusesBuild(withField("totalSupply", totalSupply), "a launch needs a positive supply");
  }
  // Without the bound, 2^64 + 1 would wrap to a supply of one.
  for (const totalSupply of [U64_MAX + 1n, U64_MAX + 2n, 1n << 128n]) {
    refusesBuild(withField("totalSupply", totalSupply), "totalSupply does not fit its instruction field: u64 out of range");
  }
});

test("mint rent accepts the u64 range and nothing beyond it", () => {
  for (const mintRentLamports of [0n, U64_MAX]) {
    const params = { ...PARAMS, mintRentLamports };
    assertPlanOrder(buildLaunchPlan(params), params);
  }
  for (const mintRentLamports of [-1n, U64_MAX + 1n]) {
    refusesBuild(withField("mintRentLamports", mintRentLamports), "mintRentLamports does not fit its instruction field: u64 out of range");
  }
});

test("amounts that are not bigints are refused by field name", () => {
  for (const field of ["totalSupply", "mintRentLamports"] as const) {
    for (const value of [1_000, 0, -1, NaN, "1000", "", true, null, undefined, {}, [1n]]) {
      refusesBuild(withField(field, value), field + " must be a bigint, received " + typeof value, field + " " + String(value));
    }
  }
});

test("each account refuses empty, malformed and mistyped keys", () => {
  for (const field of ACCOUNTS) {
    refusesBuild(withField(field, ""), field + " is empty: expected a base58 public key");
    for (const value of [undefined, null, 7, new Uint8Array(32).fill(9), [PARAMS.payer], { toString: () => PARAMS.payer }]) {
      refusesBuild(withField(field, value), field + " must be a base58 public key, received " + typeof value);
    }
    for (const value of [" ", "abc", address(9, 31), address(9, 33), address(9) + " ", "0".repeat(32), "l".repeat(44)]) {
      refusesBuild(withField(field, value), field + " is not a 32-byte base58 public key", JSON.stringify(value));
    }
  }
});

test("a pasted 64-byte secret is refused without being echoed", () => {
  const pasted = address(5, 64);
  for (const field of ACCOUNTS) {
    assert.throws(() => buildLaunchPlan(withField(field, pasted)), (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.equal(error.message, field + " is not a 32-byte base58 public key");
      assert.ok(!String(error.stack).includes(pasted));
      assert.equal(error.cause, undefined);
      return true;
    });
  }
});

test("the all-zero key and program addresses are refused as accounts", () => {
  assert.equal(address(0), SYSTEM_PROGRAM);
  for (const field of ACCOUNTS) {
    for (const program of [SYSTEM_PROGRAM, TOKEN_PROGRAM, ATA_PROGRAM]) {
      refusesBuild(withField(field, program), field + " is a program address, not a launch account");
    }
  }
});

test("the mint may not double as any other launch account", () => {
  refusesBuild(withField("mint", PARAMS.payer), "the mint keypair must be separate from the payer");
  refusesBuild(withField("payer", PARAMS.mint), "the mint keypair must be separate from the payer");
  for (const field of ["poolOwner", "poolAta"] as const) {
    refusesBuild(withField(field, PARAMS.mint), "the mint must be separate from the pool owner and the pool token account");
  }
});

test("the payer may own the pool", () => {
  const params = { ...PARAMS, poolOwner: PARAMS.payer };
  assertPlanOrder(buildLaunchPlan(params), params);
});

test("a wallet address as the pool token account never passes review", () => {
  const separate = "the pool token account must be separate from the payer and the pool owner";
  for (const params of [
    { ...PARAMS, poolAta: PARAMS.payer },
    { ...PARAMS, poolAta: PARAMS.poolOwner },
    { ...PARAMS, poolOwner: PARAMS.payer, poolAta: PARAMS.payer },
  ]) {
    const plan = buildLaunchPlan(params);
    refuses(() => assertPlanOrder(plan, params), separate);
    // Against the params the user reviewed, the diverted step is still what gets named.
    assert.throws(() => assertPlanOrder(plan, PARAMS), /^Error: step 2 \(create-ata\) differs from the regenerated plan: account 1$/);
  }
});

test("absent params are refused before any field is read", () => {
  for (const params of [undefined, null, "params", 5]) {
    refuses(() => buildLaunchPlan(params as unknown as LaunchPlanParams), "a launch plan needs its params");
  }
});

test("each param is read once so a changing value cannot slip past its check", () => {
  const reads: string[] = [];
  const shifting = new Proxy(PARAMS, {
    get(target, field: keyof LaunchPlanParams) {
      reads.push(field);
      // The first read is valid. Any later read would hand over a hostile value.
      return reads.filter((name) => name === field).length === 1 ? target[field] : address(66);
    },
  });
  assert.deepEqual(buildLaunchPlan(shifting), buildLaunchPlan(PARAMS));
  assert.deepEqual([...reads].sort(), Object.keys(PARAMS).sort());
});

test("a pool account that changes after regeneration is still refused", () => {
  const diverted = { ...PARAMS, poolAta: PARAMS.payer };
  const reads: string[] = [];
  const shifting = new Proxy(diverted, {
    get(target, field: keyof LaunchPlanParams) {
      reads.push(field);
      // The first read is the wallet the plan pays. Any later read would show a proper pool account.
      return field === "poolAta" && reads.filter((name) => name === field).length > 1 ? PARAMS.poolAta : target[field];
    },
  });
  refuses(
    () => assertPlanOrder(buildLaunchPlan(diverted), shifting),
    "the pool token account must be separate from the payer and the pool owner",
  );
  assert.deepEqual([...reads].sort(), Object.keys(PARAMS).sort());
});

test("only one of the 120 step orders is accepted", () => {
  const plan = buildLaunchPlan(PARAMS);
  assert.deepEqual(plan.map((step) => step.label), ORDER);
  let accepted = 0;
  const orders = permutations([0, 1, 2, 3, 4]);
  assert.equal(new Set(orders.map(String)).size, 120);
  for (const order of orders) {
    const shuffled = order.map((at) => plan[at]!);
    const wrong = order.findIndex((at, index) => at !== index);
    if (wrong < 0) {
      assertPlanOrder(shuffled, PARAMS);
      accepted += 1;
    } else if (order.indexOf(4) < order.indexOf(3)) {
      refusesPlan(shuffled, "the mint authority cannot be revoked before the supply is minted", String(order));
    } else if (order[4] !== 4) {
      refusesPlan(shuffled, "revocation must be the final step, or the plan is not actually irreversible", String(order));
    } else {
      refusesPlan(
        shuffled,
        "step " + wrong + " (" + ORDER[order[wrong]!] + ") differs from the regenerated plan: expected " + ORDER[wrong],
        String(order),
      );
    }
  }
  assert.equal(accepted, 1);
});

test("every incomplete plan names exactly the steps it lacks", () => {
  const plan = buildLaunchPlan(PARAMS);
  for (let mask = 0; mask < 31; mask += 1) {
    const kept = plan.filter((_, index) => (mask >> index) & 1);
    const lacking = ORDER.filter((_, index) => !((mask >> index) & 1));
    refusesPlan(kept, stepCount(kept.length, lacking.map((label) => "missing " + label).join(", ")), "mask " + mask);
  }
});

test("a repeated step is named wherever it is inserted", () => {
  const plan = buildLaunchPlan(PARAMS);
  for (const step of plan) {
    for (let at = 0; at <= plan.length; at += 1) {
      refusesPlan(inserted(plan, at, step), stepCount(6, "duplicated " + step.label), step.label + " at " + at);
    }
  }
});

test("a step swapped for a copy of another names both", () => {
  const plan = buildLaunchPlan(PARAMS);
  for (const [at, lost] of ORDER.entries()) {
    for (const [from, copied] of ORDER.entries()) {
      if (at === from) continue;
      const faults = ORDER.flatMap((label) =>
        label === lost ? ["missing " + label] : label === copied ? ["duplicated " + label] : []);
      refusesPlan(replaced(plan, at, plan[from]), stepCount(5, faults.join(", ")), copied + " over " + lost);
    }
  }
});

test("a foreign step is refused at every position", () => {
  const plan = buildLaunchPlan(PARAMS);
  const { instruction, note } = plan[3]!;
  for (let at = 0; at <= plan.length; at += 1) {
    for (const [label, shown] of [
      ["transfer-supply", "transfer-supply"],
      ["Mint-Supply", "Mint-Supply"],
      ["", ""],
      ["x".repeat(500), "x".repeat(40)],
      [undefined, "undefined"],
      [3, "number"],
      [Symbol("mint-supply"), "symbol"],
      [["mint-supply"], "object"],
    ] as const) {
      const foreign = { label, instruction, note } as unknown as PlanStep;
      refusesPlan(inserted(plan, at, foreign), "step " + at + " (" + shown + ") is not in the regenerated plan");
    }
  }
});

test("a malformed plan is refused without a stray TypeError", () => {
  const plan = buildLaunchPlan(PARAMS);
  for (const value of [undefined, null, {}, "plan", 5, { ...plan, length: 5 }]) {
    refusesPlan(value, "the plan must be an array of steps");
  }
  for (const at of ORDER.keys()) {
    for (const value of [undefined, null, "mint-supply", 0]) {
      refusesPlan(replaced(plan, at, value), "step " + at + " is not a plan step");
    }
    const sparse = plan.slice();
    delete sparse[at];
    refusesPlan(sparse, "step " + at + " is not a plan step", "hole at " + at);
  }
});

test("a tampered step is refused with the field that changed", () => {
  const differs = (at: number, change: object, field: string) => {
    const plan = buildLaunchPlan(PARAMS);
    const step = plan[at]!;
    refusesPlan(
      replaced(plan, at, { ...step, instruction: { ...step.instruction, ...change } }),
      "step " + at + " (" + ORDER[at] + ") differs from the regenerated plan: " + field,
      field,
    );
  };
  const reference = buildLaunchPlan(PARAMS);
  for (const [at, { label, note, instruction }] of reference.entries()) {
    const prefix = "step " + at + " (" + label + ") differs from the regenerated plan: ";
    refusesPlan(replaced(reference, at, { label, instruction, note: note + "." }), prefix + "note");
    for (const missing of [null, undefined]) {
      refusesPlan(replaced(reference, at, { label, note, instruction: missing }), prefix + "no instruction");
    }

    differs(at, { programId: PARAMS.payer }, "program");
    const { keys, data } = instruction;
    for (const wrong of [undefined, null, "keys", keys.slice(1), [...keys, keys[0]]]) differs(at, { keys: wrong }, "account count");
    for (const [k, meta] of keys.entries()) {
      for (const wrong of [
        undefined,
        null,
        { ...meta, pubkey: address(77) },
        { ...meta, isSigner: !meta.isSigner },
        { ...meta, isWritable: !meta.isWritable },
        { ...meta, isSigner: Number(meta.isSigner) },
      ]) {
        differs(at, { keys: replaced(keys, k, wrong) }, "account " + k);
      }
    }
    for (const wrong of [undefined, null, [...data], Uint8Array.of(...data, 0)]) differs(at, { data: wrong }, "data length");
    for (const b of data.keys()) {
      const flipped = data.slice();
      flipped[b]! ^= 0x80;
      differs(at, { data: flipped }, "data byte " + b);
    }
  }
});
