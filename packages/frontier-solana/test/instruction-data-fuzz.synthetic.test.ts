import assert from "node:assert/strict";
import test from "node:test";
import {
  cpmm, decodeRaydiumArguments, decodeRaydiumInstruction, launchLab, planCpmmBaseInputSwap, planLaunchLabTrade,
} from "../src/instruction-data.js";

const SEED = 0x5eed0022;
const CASES = 20_000;
const BUDGET_US = 1_000_000;
const MAX = (1n << 64n) - 1n;
const refusal = { status: "unsupported" };

// Tags, sizes and account counts are restated here, so a wrong value in the source cannot vouch for itself.
// Captures and amounts repeat the finalized devnet records in test/fixtures/recorded/devnet.
const layouts = [
  { action: "buy_exact_in", program: launchLab, tag: "faea0d7bd59c13ec", words: 3, accounts: 15,
    capture: ["faea0d7bd59c13ec", "404b4c0000000000", "dfe2d4c50e000000", "0000000000000000"],
    amounts: [5000000n, 63448605407n, 0n] },
  { action: "sell_exact_in", program: launchLab, tag: "9527de9bd37c981a", words: 3, accounts: 15,
    capture: ["9527de9bd37c981a", "51b923211f000000", "ffe98b0000000000", "0000000000000000"],
    amounts: [133699975505n, 9169407n, 0n] },
  { action: "swap_base_input", program: cpmm, tag: "8fbe5adac41e33de", words: 2, accounts: 13,
    capture: ["8fbe5adac41e33de", "a3f740f301000000", "04179f2300000000"],
    amounts: [8376088483n, 597628676n] },
] as const;
type Layout = typeof layouts[number];

const launch = {
  payer: 0, authority: 0, global_config: 0, platform_config: 0, pool_state: 0, user_base_token: 0,
  user_quote_token: 0, base_vault: 0, quote_vault: 0, base_token_mint: 0, quote_token_mint: 0,
  base_token_program: 0, quote_token_program: 0, event_authority: 0, program: 0,
};
const pool = {
  payer: 0, authority: 0, amm_config: 0, pool_state: 0, input_token_account: 0, output_token_account: 0,
  input_vault: 0, output_vault: 0, input_token_program: 0, output_token_program: 0, input_token_mint: 0,
  output_token_mint: 0, observation_state: 0,
};

const size = (layout: Layout) => 8 + 8 * layout.words;
const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString("hex");

/** mulberry32: whole numbers from 0 to one below the limit. */
function seeded(seed: number) {
  let state = seed;
  return (limit: number) => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return Math.floor(((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32 * limit);
  };
}
type Next = ReturnType<typeof seeded>;
const randomBytes = (next: Next, length: number) => Uint8Array.from({ length }, () => next(256));
const randomU64 = (next: Next) => Buffer.from(randomBytes(next, 8)).readBigUInt64LE();

/** The tag, then every word as a little-endian u64. */
function wire(tag: string, words: readonly bigint[]) {
  const bytes = Buffer.alloc(8 + 8 * words.length);
  bytes.write(tag, "hex");
  words.forEach((word, i) => bytes.writeBigUInt64LE(word, 8 + 8 * i));
  return bytes;
}

function encode(trade: { action: string; amountIn: bigint; minimumAmountOut: bigint; shareFeeRate?: bigint }) {
  const layout = layouts.find(row => row.action === trade.action);
  assert.ok(layout, "unknown action " + trade.action);
  const fee = trade.shareFeeRate === undefined ? [] : [trade.shareFeeRate];
  return wire(layout.tag, [trade.amountIn, trade.minimumAmountOut, ...fee]);
}

/** One hostile input. The generator, not the decoder, decides which layout must accept it. */
interface Case {
  readonly name: string;
  readonly program: string;
  readonly slab: Uint8Array;
  readonly data: Uint8Array;
  readonly indices: readonly number[];
  readonly accepted: Layout | undefined;
}

/** Puts the bytes at an odd offset between random neighbours, so a read outside the view changes the result. */
function hostile(next: Next, name: string, program: string, bytes: Uint8Array, accounts: number, accepted?: Layout): Case {
  const offset = 1 + 2 * next(4);
  const slab = randomBytes(next, offset + bytes.length + 40);
  slab.set(bytes, offset);
  return { name, program, slab, data: slab.subarray(offset, offset + bytes.length),
    indices: Array.from(randomBytes(next, accounts)), accepted };
}

/** Half random bytes of length 0 to 512, half a valid tag with a short, exact or long tail. */
function seededCases(seed: number, count: number): Case[] {
  const next = seeded(seed);
  return Array.from({ length: count }, (_, i) => {
    const layout = layouts[next(layouts.length)];
    if (i % 2 === 0) return hostile(next, "random " + i, layout.program, randomBytes(next, next(513)), next(24));
    const bytes = randomBytes(next, 8 + next(next(2) ? 49 : 505));
    bytes.set(Buffer.from(layout.tag, "hex"));
    const foreign = next(8) === 0;
    const program = foreign === (layout.program === launchLab) ? cpmm : launchLab;
    return hostile(next, "tail " + i, program, bytes, next(24),
      !foreign && bytes.length === size(layout) ? layout : undefined);
  });
}

/** Every other value of every byte of each captured instruction. */
function flippedCases(seed: number): Case[] {
  const next = seeded(seed);
  return layouts.flatMap(layout => Array.from({ length: size(layout) * 255 }, (_, i) => {
    const position = Math.floor(i / 255);
    const bytes = Buffer.from(layout.capture.join(""), "hex");
    bytes[position] ^= 1 + i % 255;
    return hostile(next, "flip " + layout.action + " " + i, layout.program, bytes, layout.accounts + next(4),
      position < 8 ? undefined : layout);
  }));
}

const real = { args: decodeRaydiumArguments, instruction: decodeRaydiumInstruction };
type Decoders = typeof real;

function check({ program, slab, data, indices, accepted }: Case, decoders: Decoders) {
  const before = slab.slice();
  const args = decoders.args(program, data);
  const instruction = decoders.instruction(program, data, indices);
  assert.equal(Buffer.compare(slab, before), 0, "the decoder changed its input");
  if (!accepted) {
    assert.deepEqual(args, refusal);
    assert.deepEqual(instruction, refusal);
    return;
  }
  assert.equal(args.status, "decoded");
  assert.equal(args.qualification, "unqualified");
  assert.equal(args.action, accepted.action);
  assert.equal(hex(encode(args)), hex(data), "re-encoded bytes");
  if (indices.length < accepted.accounts) {
    assert.deepEqual(instruction, refusal);
    return;
  }
  assert.equal(instruction.status, "decoded");
  const { fixedAccounts, remainingAccounts, ...rest } = instruction;
  assert.deepEqual(rest, args);
  assert.equal(fixedAccounts.length, accepted.accounts);
  assert.deepEqual([...fixedAccounts, ...remainingAccounts].map(row => [row.position, row.accountIndex]),
    indices.map((accountIndex, position) => [position, accountIndex]));
}

/** Checks every case, then decodes them all again and returns the CPU microseconds of that second pass. */
function sweep(seed: number, cases: readonly Case[], decoders: Decoders = real) {
  for (const item of cases) {
    try {
      check(item, decoders);
    } catch (cause) {
      throw new Error("seed 0x" + seed.toString(16) + " case " + item.name + " program " + item.program
        + " accounts [" + item.indices.join() + "] data " + hex(item.data), { cause });
    }
  }
  const start = process.cpuUsage();
  for (const { program, data, indices } of cases) {
    decoders.args(program, data);
    decoders.instruction(program, data, indices);
  }
  const { user, system } = process.cpuUsage(start);
  return user + system;
}

// CPU time, not wall time: other processes on a busy machine must not fail this test.
function assertBudget(spent: number) {
  assert.ok(spent < BUDGET_US, "seed 0x" + SEED.toString(16) + " used " + spent + " us of CPU");
}

test("20,000 seeded hostile inputs are refused or re-encode byte for byte within one second", () => {
  const cases = seededCases(SEED, CASES);
  assert.equal(cases.length, CASES);
  assertBudget(sweep(SEED, cases));

  // The sweep means little unless the seed reaches every length and both answers of every layout.
  const random = cases.filter(item => item.name.startsWith("random"));
  for (let length = 0; length <= 512; length++) {
    assert.ok(random.some(item => item.data.length === length), "no random input of length " + length);
  }
  for (const layout of layouts) {
    const tagged = cases.filter(item => item.name.startsWith("tail") && hex(item.data).startsWith(layout.tag));
    const own = tagged.filter(item => item.program === layout.program);
    assert.ok(own.some(item => item.accepted && item.indices.length >= layout.accounts), layout.action + " decoded");
    assert.ok(own.some(item => item.accepted && item.indices.length < layout.accounts), layout.action + " lacks accounts");
    assert.ok(own.some(item => item.data.length < size(layout)), layout.action + " truncated");
    assert.ok(own.some(item => item.data.length > size(layout)), layout.action + " extended");
    assert.ok(tagged.some(item => item.program !== layout.program && item.data.length === size(layout)),
      layout.action + " sent to the other program");
  }
});

test("every single-byte change of a captured instruction is refused in the tag and exact in the arguments", () => {
  for (const { capture, amounts, program, action, tag } of layouts) {
    const data = Buffer.from(capture.join(""), "hex");
    const decoded = decodeRaydiumArguments(program, data);
    assert.equal(decoded.status, "decoded", action);
    assert.equal(hex(wire(tag, amounts)), hex(data), action);
    assert.equal(hex(encode(decoded)), hex(data), action);
  }
  const cases = flippedCases(SEED);
  assert.equal(cases.length, (32 + 32 + 24) * 255);
  assert.equal(cases.filter(item => item.accepted).length, (24 + 24 + 16) * 255);
  assertBudget(sweep(SEED, cases));
});

test("a failure names its seed, case and bytes, and the seed rebuilds them", () => {
  const count = 2_000;
  const cases = seededCases(SEED, count);
  assert.deepEqual(seededCases(SEED, count), cases);
  assert.notDeepEqual(seededCases(SEED + 1, count), cases);

  const broken: Record<string, Decoders["args"]> = {
    crashes: () => { throw new RangeError("Offset is outside the bounds of the DataView"); },
    "refuses everything": () => ({ status: "unsupported" }),
    "ignores a long tail": (program, data) => decodeRaydiumArguments(program, data.subarray(0, program === cpmm ? 24 : 32)),
    "swaps the amounts": (program, data) => {
      const result = decodeRaydiumArguments(program, data);
      return result.status === "unsupported" ? result
        : { ...result, amountIn: result.minimumAmountOut, minimumAmountOut: result.amountIn };
    },
  };
  for (const [fault, args] of Object.entries(broken)) {
    assert.throws(() => sweep(SEED, cases, { ...real, args }), (error: Error) => {
      const match = /^seed 0x5eed0022 case (?:random|tail) (\d+) program \w+ accounts \[[\d,]*\] data ([0-9a-f]*)$/.exec(error.message);
      assert.ok(match, fault + ": " + error.message);
      assert.equal(match[2], hex(cases[Number(match[1])].data), fault);
      assert.ok(error.cause instanceof Error, fault);
      return true;
    }, fault);
  }
});

const pick = <T extends Record<string, number>>(next: Next, roles: T) =>
  Object.fromEntries(Object.keys(roles).map(role => [role, next(256)])) as T;

/** Plan, encode, decode, then plan the decoded trade again. */
function roundTrip(next: Next, layout: Layout, amountIn: bigint, minimumAmountOut: bigint, shareFeeRate: bigint) {
  const amounts = { amountIn, minimumAmountOut };
  const args = layout.action === "swap_base_input" ? amounts : { ...amounts, shareFeeRate };
  const indices = layout.action === "swap_base_input" ? pick(next, pool) : pick(next, launch);
  const replan = (trade: typeof amounts & { shareFeeRate?: bigint }) => layout.action === "swap_base_input"
    ? planCpmmBaseInputSwap(indices as typeof pool, trade)
    : planLaunchLabTrade(layout.action, indices as typeof launch, trade as Required<typeof trade>);

  const label = "seed 0x" + SEED.toString(16) + " " + layout.action + " " + [amountIn, minimumAmountOut, shareFeeRate].join();
  const plan = replan(args);
  assert.deepEqual(plan.args, args, label);
  assert.deepEqual(plan.fixedAccounts.map(row => [row.role, row.accountIndex]), Object.entries(indices), label);
  const data = encode({ action: plan.action, ...plan.args });
  assert.equal(hex(data), hex(wire(layout.tag, Object.values(args))), label);

  const decoded = decodeRaydiumInstruction(layout.program, data, plan.fixedAccounts.map(row => row.accountIndex));
  assert.deepEqual(decoded, { status: "decoded", qualification: "unqualified", action: layout.action, ...args,
    fixedAccounts: plan.fixedAccounts, remainingAccounts: [] }, label);
  assert.equal(decoded.status, "decoded", label);
  assert.deepEqual(replan(decoded), plan, label);
}

test("planned trades survive encoding and decoding at the u64 edges and at seeded amounts", () => {
  const next = seeded(SEED);
  const edges = [0n, 1n, MAX];
  for (const layout of layouts) {
    for (const amountIn of edges) {
      for (const minimumAmountOut of edges) {
        for (const shareFeeRate of edges) roundTrip(next, layout, amountIn, minimumAmountOut, shareFeeRate);
      }
    }
    for (let i = 0; i < 1_000; i++) roundTrip(next, layout, randomU64(next), randomU64(next), randomU64(next));
  }
});

test("both planners refuse 2^64 and negative amounts in every field", () => {
  const error = { name: "RangeError", message: "Expected u64 argument" };
  const args = { amountIn: MAX, minimumAmountOut: MAX, shareFeeRate: MAX };
  for (const value of [MAX + 1n, -1n]) {
    for (const field of ["amountIn", "minimumAmountOut", "shareFeeRate"] as const) {
      const bad = { ...args, [field]: value };
      for (const action of ["buy_exact_in", "sell_exact_in"] as const) {
        assert.throws(() => planLaunchLabTrade(action, launch, bad), error, action + " " + field);
      }
      if (field !== "shareFeeRate") assert.throws(() => planCpmmBaseInputSwap(pool, bad), error, "swap " + field);
    }
  }
});
