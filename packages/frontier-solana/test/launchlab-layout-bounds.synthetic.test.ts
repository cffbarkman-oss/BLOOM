// Synthetic bounds and refusal tests for the three documented LaunchLab accounts.
// An exact match is still only "documented" and "unverified": nothing here qualifies a layout.
import assert from "node:assert/strict";
import test from "node:test";
import { cpmm, launchLab } from "../src/instruction-data.js";
import { inspectLaunchAccount } from "../src/launchlab-layout.js";

const unsupported = { status: "unsupported" };

// Absolute field offsets, written out by hand. They are not derived from the
// decoder's grouped table. A number is the width of a raw byte field.
type Encoding = "u8" | "u16" | "u64" | number;
interface Documented {
  readonly kind: string;
  readonly tag: string;
  readonly size: number;
  readonly fields: readonly (readonly [name: string, offset: number, encoding: Encoding])[];
}
const documented: readonly Documented[] = [
  { kind: "pool_state", tag: "f7ede3f5d7c3de46", size: 429, fields: [
    ["epoch", 8, "u64"], ["auth_bump", 16, "u8"], ["status", 17, "u8"], ["base_decimals", 18, "u8"],
    ["quote_decimals", 19, "u8"], ["migrate_type", 20, "u8"], ["supply", 21, "u64"], ["total_base_sell", 29, "u64"],
    ["virtual_base", 37, "u64"], ["virtual_quote", 45, "u64"], ["real_base", 53, "u64"], ["real_quote", 61, "u64"],
    ["total_quote_fund_raising", 69, "u64"], ["quote_protocol_fee", 77, "u64"], ["platform_fee", 85, "u64"],
    ["migrate_fee", 93, "u64"], ["vesting_schedule.total_locked_amount", 101, "u64"],
    ["vesting_schedule.cliff_period", 109, "u64"], ["vesting_schedule.unlock_period", 117, "u64"],
    ["vesting_schedule.start_time", 125, "u64"], ["vesting_schedule.allocated_share_amount", 133, "u64"],
    ["global_config", 141, 32], ["platform_config", 173, 32], ["base_mint", 205, 32], ["quote_mint", 237, 32],
    ["base_vault", 269, 32], ["quote_vault", 301, 32], ["creator", 333, 32], ["token_program_flag", 365, "u8"],
    ["amm_creator_fee_on", 366, "u8"], ["platform_vesting_share", 367, "u64"], ["padding", 375, 54],
  ] },
  { kind: "global_config", tag: "95089ccaa0fcb0d9", size: 371, fields: [
    ["epoch", 8, "u64"], ["curve_type", 16, "u8"], ["index", 17, "u16"], ["migrate_fee", 19, "u64"],
    ["trade_fee_rate", 27, "u64"], ["max_share_fee_rate", 35, "u64"], ["min_base_supply", 43, "u64"],
    ["max_lock_rate", 51, "u64"], ["min_base_sell_rate", 59, "u64"], ["min_base_migrate_rate", 67, "u64"],
    ["min_quote_fund_raising", 75, "u64"], ["quote_mint", 83, 32], ["protocol_fee_owner", 115, 32],
    ["migrate_fee_owner", 147, 32], ["migrate_to_amm_wallet", 179, 32], ["migrate_to_cpswap_wallet", 211, 32],
    ["padding_alignment", 243, 8], ["padding", 251, 120],
  ] },
  { kind: "platform_config", tag: "a04e8000f853e6a0", size: 944, fields: [
    ["epoch", 8, "u64"], ["platform_fee_wallet", 16, 32], ["platform_nft_wallet", 48, 32],
    ["platform_scale", 80, "u64"], ["creator_scale", 88, "u64"], ["burn_scale", 96, "u64"], ["fee_rate", 104, "u64"],
    ["name", 112, 64], ["web", 176, 256], ["img", 432, 256], ["cpswap_config", 688, 32],
    ["creator_fee_rate", 720, "u64"], ["transfer_fee_extension_auth", 728, 32], ["platform_vesting_wallet", 760, 32],
    ["platform_vesting_scale", 792, "u64"], ["platform_cp_creator", 800, 32], ["restrict_global_config", 832, "u8"],
    ["restrict_curve_param", 833, "u8"], ["curve_rule_manager", 834, 32], ["padding", 866, 78],
  ] },
];
const widths = { u8: 1, u16: 2, u64: 8 };
const widthOf = (encoding: Encoding) => typeof encoding === "number" ? encoding : widths[encoding];

// Little-endian by hand, so the expectation shares no read call with the decoder.
function valueAt(bytes: Uint8Array, offset: number, encoding: Encoding) {
  const slice = bytes.slice(offset, offset + widthOf(encoding));
  if (typeof encoding === "number") return Buffer.from(slice);
  const value = slice.reduceRight((sum, byte) => sum * 256n + BigInt(byte), 0n);
  return encoding === "u64" ? value : Number(value);
}

function accountBytes(tag: string, size: number, fill: (offset: number) => number = () => 0) {
  const bytes = Uint8Array.from({ length: size }, (_, offset) => fill(offset));
  bytes.set(Buffer.from(tag, "hex"));
  return bytes;
}

test("the handwritten offsets tile each account from byte 8 to its documented size", () => {
  for (const { kind, size, fields } of documented) {
    let next = 8;
    for (const [name, offset, encoding] of fields) {
      assert.equal(offset, next, kind + "." + name);
      next += widthOf(encoding);
    }
    assert.equal(next, size, kind);
    assert.equal(new Set(fields.map(([name]) => name)).size, fields.length, kind);
  }
});

test("an exact-size account is documented and unverified with every field at its offset", () => {
  // A byte's low and high offset halves together name the one place it can come from.
  const probes = [(offset: number) => offset & 255, (offset: number) => offset >> 8, () => 0, () => 255];
  for (const { kind, tag, size, fields } of documented) {
    for (const probe of probes) {
      const bytes = accountBytes(tag, size, probe);
      const expected = Object.fromEntries(fields.map(([name, offset, encoding]) => [name, valueAt(bytes, offset, encoding)]));
      // Whole-result equality: no missing or extra field, and no stronger claim.
      assert.deepEqual(inspectLaunchAccount(launchLab, bytes),
        { status: "documented", verification: "unverified", kind, fields: expected });
    }
  }
});

test("a wrong owner is unsupported even when tag and size are documented ones", () => {
  const owners: unknown[] = [
    cpmm,
    "LanMV9sAd7wArD4vJFi2qDdfnVhFxYSUg6eADduJ3uj", // LaunchLab on mainnet: only the devnet program is inspected
    "11111111111111111111111111111111",
    "", launchLab.toLowerCase(), " " + launchLab, launchLab + "\0", launchLab.slice(0, -1), launchLab + launchLab,
    [launchLab], undefined, null,
  ];
  for (const { kind, tag, size } of documented) {
    const bytes = accountBytes(tag, size);
    assert.equal(inspectLaunchAccount(launchLab, bytes).status, "documented", kind);
    for (const owner of owners) {
      assert.deepEqual(inspectLaunchAccount(owner as string, bytes), unsupported, kind + " owned by " + String(owner));
    }
  }
});

test("only the exact length is documented across every length up to 1024 bytes", () => {
  for (const { kind, tag, size } of documented) {
    // One tagged slab, so each length differs from the valid account in length alone.
    // The range holds size - 1, size + 1 and both other documented sizes, so near misses are covered.
    const slab = accountBytes(tag, 1024, offset => offset & 255);
    const accepted: number[] = [];
    for (let length = 0; length <= slab.length; length++) {
      const result = inspectLaunchAccount(launchLab, slab.subarray(0, length));
      if (result.status === "documented") accepted.push(length);
      else assert.deepEqual(result, unsupported, kind + " at " + length);
    }
    assert.deepEqual(accepted, [size], kind);
  }
});

test("empty, short and unknown discriminators are unsupported without a range error", () => {
  const detached = new Uint8Array(429);
  structuredClone(detached.buffer, { transfer: [detached.buffer] });
  for (const empty of [new Uint8Array(), Buffer.alloc(0), detached]) {
    assert.equal(empty.length, 0);
    assert.deepEqual(inspectLaunchAccount(launchLab, empty), unsupported);
  }
  const known = new Set(documented.map(({ tag }) => tag));
  const unknown = new Set(["0000000000000000", "ffffffffffffffff", "faea0d7bd59c13ec"]); // the last is buy_exact_in
  for (const { tag } of documented) {
    const bytes = Buffer.from(tag, "hex");
    unknown.add(Buffer.from(bytes).reverse().toString("hex"));
    for (let bit = 0; bit < 64; bit++) {
      const flipped = Buffer.from(bytes);
      flipped[bit >> 3] ^= 1 << (bit % 8);
      unknown.add(flipped.toString("hex"));
    }
  }
  assert.equal(unknown.size, 3 + 3 * 65);
  for (const tag of unknown) {
    assert(!known.has(tag));
    for (const size of [1, 7, 8, 9, ...documented.map(layout => layout.size)]) {
      const bytes = accountBytes(tag, Math.max(size, 8)).subarray(0, size);
      assert.deepEqual(inspectLaunchAccount(launchLab, bytes), unsupported, tag + " at " + size);
    }
  }
});

test("values that are not a Uint8Array are unsupported, never coerced into account bytes", () => {
  for (const { kind, tag, size } of documented) {
    const bytes = accountBytes(tag, size);
    assert.equal(inspectLaunchAccount(launchLab, bytes).status, "documented", kind);
    // Buffer.from keeps each element's low byte, so most of these would pass the tag and size checks.
    const wide = Array.from(bytes, byte => byte + 256);
    for (const [label, value] of Object.entries({
      array: [...bytes], wide, uint16: Uint16Array.from(wide), float64: Float64Array.from(bytes, byte => byte + 0.5),
      clamped: Uint8ClampedArray.from(bytes), arrayBuffer: bytes.buffer, jsonBuffer: Buffer.from(bytes).toJSON(),
      dataView: new DataView(bytes.buffer), hex: Buffer.from(bytes).toString("hex"),
      number: size, object: {}, null: null, undefined,
    })) {
      assert.deepEqual(inspectLaunchAccount(launchLab, value as Uint8Array), unsupported, kind + " as " + label);
    }
  }
});

test("a caller cannot rewrite one refusal into a later documented result", () => {
  const refusal: { status: string } = inspectLaunchAccount(launchLab, new Uint8Array());
  assert.throws(() => { refusal.status = "documented"; }, TypeError);
  assert.throws(() => Object.assign(refusal, { verification: "verified" }), TypeError);
  assert.deepEqual(inspectLaunchAccount(cpmm, new Uint8Array(429)), unsupported);
});
