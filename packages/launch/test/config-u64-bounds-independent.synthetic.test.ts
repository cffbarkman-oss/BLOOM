// Synthetic and offline: nothing is launched or charged by this file.
// Written separately from the implementation, and only from the written contract.
import assert from "node:assert/strict";
import { test } from "node:test";
import { LAMPORTS_PER_SOL, assertLaunchConfig, validateLaunchConfig, type LaunchConfig } from "../src/config.js";

const MIN_TARGET = 24n * LAMPORTS_PER_SOL;
const GOOD_SUPPLY = 1_000_000_000n;
const ALL_FF = [0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff];

function configWith(totalSupply: bigint, targetLamports: bigint): LaunchConfig {
  const noFees = { protocolFeeBps: 0, creatorFeeBps: 0, referralFeeBps: 0 };
  const feeSchedule = { mode: "fixed", cliffBps: 0, floorBps: 0, periods: 0 } as const;
  return { totalSupply, onCurveBps: 8000, targetLamports, ...noFees, feeSchedule, migration: "cpmm" };
}

// The oracle: DataView writes eight bytes, then plain arithmetic adds them up again.
function toEightBytes(value: bigint): Uint8Array {
  const bytes = new Uint8Array(8);
  new DataView(bytes.buffer).setBigUint64(0, value, true);
  return bytes;
}
function fromEightBytes(bytes: Uint8Array): bigint {
  return bytes.reduceRight<bigint>((total, byte) => total * 256n + BigInt(byte), 0n);
}
const fits = (value: bigint): boolean => fromEightBytes(toEightBytes(value)) === value;
const EDGE = fromEightBytes(Uint8Array.from(ALL_FF));

// Seeded, so every run draws the same values of at most `width` bits.
type Draw = (width: bigint) => bigint;
function seeded(start: bigint): Draw {
  let current = start;
  return (width) => {
    let out = 0n;
    for (let have = 0n; have < width; have += 32n) {
      current = BigInt.asUintN(64, current * 6364136223846793005n + 1442695040888963407n);
      out = (out << 32n) | (current >> 32n);
    }
    return out & ((1n << width) - 1n);
  };
}
const ofBitLength = (draw: Draw, length: bigint): bigint => (1n << (length - 1n)) | draw(length - 1n);

// One amount from `floor` upward: any bit length, just inside, just outside, or wrapped.
function drawAmount(draw: Draw, floor: bigint): bigint {
  const kind = draw(2n);
  if (kind === 0n) return floor - 1n + ofBitLength(draw, 1n + (draw(16n) % 130n));
  if (kind === 1n) return EDGE - draw(6n);
  if (kind === 2n) return EDGE + 1n + draw(6n);
  // Cut to eight bytes, this looks ordinary: about half the time it even clears the minimum.
  return (1n + draw(8n)) * (EDGE + 1n) + floor * draw(1n) + draw(34n);
}

// Fixed values around the edge, every bit length up to 130, then mixed draws.
function sweep(draw: Draw, floor: bigint): bigint[] {
  const amounts = [floor, floor + 1n, EDGE - 1n, EDGE, EDGE + 1n, EDGE + 2n, 2n * (EDGE + 1n), EDGE + 1n + floor];
  for (let length = 1n; length <= 130n; length += 1n) {
    amounts.push(floor - 1n + ofBitLength(draw, length), floor - 1n + ofBitLength(draw, length));
  }
  for (let count = 0; count < 300; count += 1) amounts.push(drawAmount(draw, floor));
  return amounts;
}

// Compares both entry points with the oracle, and returns the expected codes as a label for counting.
function check(supply: bigint, target: bigint): string {
  const config = configWith(supply, target);
  const expected = [...(fits(supply) ? [] : ["supply-invalid"]), ...(fits(target) ? [] : ["target-invalid"])];
  const errors = validateLaunchConfig(config);
  const codes = errors.map((error) => error.code);
  const where = `supply ${supply}, target ${target}: expected [${expected.join()}], got [${codes.join()}]`;
  assert.deepEqual(codes, expected, where);
  const message = `invalid launch config - ${errors.map((error) => `${error.code}: ${error.message}`).join("; ")}`;
  if (expected.length === 0) assert.doesNotThrow(() => assertLaunchConfig(config), where);
  else assert.throws(() => assertLaunchConfig(config), { message }, where);
  return expected.join("+") || "accepted";
}
const tally = (labels: string[], label: string): number => labels.filter((each) => each === label).length;

test("the byte oracle reproduces patterns written out by hand", () => {
  const patterns: [number[], bigint][] = [
    [[0x01, 0, 0, 0, 0, 0, 0, 0], 1n],
    [[0, 0x01, 0, 0, 0, 0, 0, 0], 256n],
    [[0x00, 0xca, 0x9a, 0x3b, 0, 0, 0, 0], 1_000_000_000n],
    [[0, 0, 0, 0, 0, 0, 0, 0x80], 0x8000_0000_0000_0000n],
    [ALL_FF, 0xffff_ffff_ffff_ffffn],
  ];
  for (const [bytes, value] of patterns) {
    assert.deepEqual([...toEightBytes(value)], bytes, `bytes of ${value}`);
    assert.equal(fromEightBytes(Uint8Array.from(bytes)), value, `value of ${bytes.join()}`);
    assert.equal(fits(value), true, `${value} fits`);
    // With a ninth byte on top, the write drops it and the value must not fit.
    const ninth = 0x01_0000_0000_0000_0000n + value;
    assert.deepEqual([...toEightBytes(ninth)], bytes, `low bytes of ${ninth}`);
    assert.equal(fits(ninth), false, `${ninth} needs a ninth byte`);
  }
});

test("a supply is accepted exactly when eight bytes hold it", () => {
  const labels = sweep(seeded(5305n), 1n).map((supply) => check(supply, MIN_TARGET));
  assert.ok(tally(labels, "accepted") >= 200, "too few supplies that fit");
  assert.ok(tally(labels, "supply-invalid") >= 200, "too few supplies that do not fit");
});

test("a target from the minimum upward is accepted exactly when eight bytes hold it", () => {
  const labels = sweep(seeded(2024n), MIN_TARGET).map((target) => check(GOOD_SUPPLY, target));
  assert.ok(tally(labels, "accepted") >= 200, "too few targets that fit");
  assert.ok(tally(labels, "target-invalid") >= 200, "too few targets that do not fit");
});

test("independent pairs report each field on its own, supply first", () => {
  const draw = seeded(777n);
  const labels: string[] = [];
  for (let count = 0; count < 500; count += 1) {
    labels.push(check(drawAmount(draw, 1n), drawAmount(draw, MIN_TARGET)));
  }
  for (const label of ["accepted", "supply-invalid", "target-invalid", "supply-invalid+target-invalid"]) {
    assert.ok(tally(labels, label) >= 60, `too few pairs labelled ${label}`);
  }
});

test("the older lower limits keep their own codes", () => {
  const codes = (supply: bigint, target: bigint): string[] =>
    validateLaunchConfig(configWith(supply, target)).map((error) => error.code);
  assert.deepEqual(codes(0n, MIN_TARGET), ["supply-zero"], "supply 0");
  assert.deepEqual(codes(GOOD_SUPPLY, MIN_TARGET - 1n), ["target-too-small"], `target ${MIN_TARGET - 1n}`);
  // The contract gives no order for an old reason beside a new one, so only the set is pinned.
  assert.deepEqual(codes(0n, EDGE + 1n).sort(), ["supply-zero", "target-invalid"], `supply 0, target ${EDGE + 1n}`);
  assert.deepEqual(codes(EDGE + 1n, 0n).sort(), ["supply-invalid", "target-too-small"], `supply ${EDGE + 1n}, target 0`);
});

test("bisecting the validator finds eight 0xff bytes as the largest value of each field", () => {
  const fields: [string, bigint, (value: bigint) => LaunchConfig][] = [
    ["supply", 1n, (value) => configWith(value, MIN_TARGET)],
    ["target", MIN_TARGET, (value) => configWith(GOOD_SUPPLY, value)],
  ];
  for (const [name, floor, build] of fields) {
    const accepted = (value: bigint): boolean => validateLaunchConfig(build(value)).length === 0;
    let low = floor;
    let high = 1n << 130n;
    assert.equal(accepted(low), true, `${name} ${low} should be accepted`);
    assert.equal(accepted(high), false, `${name} ${high} should be refused`);
    while (high - low > 1n) {
      const middle = (low + high) / 2n;
      if (accepted(middle)) low = middle;
      else high = middle;
    }
    assert.equal(fits(low), true, `largest accepted ${name} ${low} needs more than eight bytes`);
    assert.deepEqual([...toEightBytes(low)], ALL_FF, `largest accepted ${name} is ${low}`);
  }
});
