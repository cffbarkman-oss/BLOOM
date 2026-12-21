import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { decodeSwapEvent, EventDecodeError } from "../src/events.js";
import { decodePool, PoolDecodeError } from "../src/pool.js";
import { DISCRIMINATORS, matchesDiscriminator } from "../src/programs.js";

// Synthetic, offline inputs only. No capture, network or environment is read.

const POOL = DISCRIMINATORS.pool;
const POOL_BYTES = [0xf1, 0x9a, 0x6d, 0x04, 0x11, 0xb1, 0x6d, 0xbc];

type Name = keyof typeof DISCRIMINATORS;
const NAMES = Object.keys(DISCRIMINATORS) as Name[];

/** Decodes hex with Buffer, independently of the Number.parseInt loop under test. */
function bytesOf(hex: string): Uint8Array {
  return Uint8Array.from(Buffer.from(hex, "hex"));
}

// Each entry was misread by the old Number.parseInt loop: NaN for a missing or
// non-hex pair, a partial parse of "6g", " 1" or "+1", or a silently ignored tail.
const MALFORMED_HEX: readonly (readonly [label: string, hex: string])[] = [
  ["empty", ""],
  ["short", "1234"],
  ["one digit short (15)", POOL.slice(0, 15)],
  ["one digit long (17)", POOL + "0"],
  ["one byte long (18)", POOL + "00"],
  ["18 chars with trailing junk", POOL + "zz"],
  ["word suffix", POOL + "extra"],
  ["non-hex letters", "zzzzzzzzzzzzzzzz"],
  ["non-hex last digit", POOL.slice(0, 15) + "g"],
  ["0x prefix", "0x" + POOL.slice(0, 14)],
  ["0x prefix, 18 chars", "0x" + POOL],
  ["leading space", " " + POOL.slice(0, 15)],
  ["space-padded first pair", " 1" + POOL.slice(2)],
  ["trailing space", POOL.slice(0, 15) + " "],
  ["trailing newline", POOL + "\n"],
  ["tab inside", POOL.slice(0, 8) + "\t" + POOL.slice(9)],
  ["plus sign", "+1" + POOL.slice(2)],
  ["minus sign", "-1" + POOL.slice(2)],
  ["byte separators", "f1:9a:6d:04:11:b1"],
  ["fullwidth digits", "\uff11".repeat(16)],
  ["Arabic-Indic digits", "\u0661".repeat(16)],
];

const NON_STRING_HEX: readonly (readonly [label: string, value: unknown])[] = [
  ["undefined", undefined],
  ["null", null],
  ["number", 0xf19a6d04],
  ["bigint", 8n],
  ["symbol", Symbol("pool")],
  ["String object", new String(POOL)],
  ["byte array", POOL_BYTES],
  ["Uint8Array", Uint8Array.from(POOL_BYTES)],
];

const NOT_UINT8ARRAY: readonly (readonly [label: string, value: unknown])[] = [
  ["undefined", undefined],
  ["null", null],
  ["plain number array", [...POOL_BYTES]],
  ["array-like object", { ...POOL_BYTES, length: 8 }],
  ["hex string", POOL],
  ["ArrayBuffer", Uint8Array.from(POOL_BYTES).buffer],
  ["DataView", new DataView(Uint8Array.from(POOL_BYTES).buffer)],
  ["Uint8ClampedArray", Uint8ClampedArray.from(POOL_BYTES)],
  ["Int8Array", Int8Array.from(POOL_BYTES)],
  ["Uint16Array", Uint16Array.from(POOL_BYTES)],
];

describe("PumpSwap discriminator constants", () => {
  it("lists four accounts, eight instructions, five events and the event-CPI frame", () => {
    assert.equal(NAMES.length, 18);
  });

  it("keeps every value in the 16-hex-digit form, so decoders never hit the RangeError", () => {
    for (const name of NAMES) {
      assert.match(DISCRIMINATORS[name], /^[0-9a-f]{16}$/, name);
    }
  });

  it("matches every value against its own bytes", () => {
    for (const name of NAMES) {
      assert.equal(matchesDiscriminator(bytesOf(DISCRIMINATORS[name]), DISCRIMINATORS[name]), true, name);
    }
  });

  it("never matches one value against the bytes of another", () => {
    for (const data of NAMES) {
      for (const hex of NAMES) {
        if (data === hex) continue;
        assert.equal(matchesDiscriminator(bytesOf(DISCRIMINATORS[data]), DISCRIMINATORS[hex]), false, data + " vs " + hex);
      }
    }
  });
});

describe("PumpSwap discriminator matching on valid input", () => {
  it("matches an exact 8-byte payload", () => {
    assert.equal(matchesDiscriminator(Uint8Array.from(POOL_BYTES), POOL), true);
  });

  it("matches on the first 8 bytes of a longer payload", () => {
    const data = Uint8Array.from([...POOL_BYTES, 1, 2, 3, 4]);
    assert.equal(matchesDiscriminator(data, POOL), true);
  });

  it("matches upper, lower and mixed case alike", () => {
    const data = Uint8Array.from(POOL_BYTES);
    assert.equal(matchesDiscriminator(data, POOL.toUpperCase()), true);
    assert.equal(matchesDiscriminator(data, "F19a6D0411B16dBC"), true);
    assert.equal(matchesDiscriminator(Uint8Array.from([0, ...POOL_BYTES.slice(1)]), POOL.toUpperCase()), false);
  });

  it("matches the all-zero and all-0xff extremes", () => {
    assert.equal(matchesDiscriminator(new Uint8Array(8), "0".repeat(16)), true);
    assert.equal(matchesDiscriminator(new Uint8Array(8).fill(255), "f".repeat(16)), true);
    assert.equal(matchesDiscriminator(new Uint8Array(8).fill(255), "F".repeat(16)), true);
    assert.equal(matchesDiscriminator(new Uint8Array(8), "f".repeat(16)), false);
  });

  it("accepts a Buffer, which is a Uint8Array", () => {
    assert.equal(matchesDiscriminator(Buffer.from(POOL, "hex"), POOL), true);
  });

  it("reads a view from its own offset, not the buffer start", () => {
    const backing = Uint8Array.from([0, 0, 0, ...POOL_BYTES, 9]);
    const view = backing.subarray(3);
    assert.equal(view.byteOffset, 3);
    assert.equal(matchesDiscriminator(view, POOL), true);
    assert.equal(matchesDiscriminator(backing, POOL), false);
  });

  it("refuses a single flipped bit in each of the 8 bytes", () => {
    for (let index = 0; index < 8; index += 1) {
      for (const bit of [0x01, 0x80]) {
        const data = Uint8Array.from(POOL_BYTES);
        data[index] = (data[index] as number) ^ bit;
        assert.equal(matchesDiscriminator(data, POOL), false, "byte " + index + " bit " + bit);
      }
    }
  });

  it("returns false for data shorter than 8 bytes", () => {
    assert.equal(matchesDiscriminator(new Uint8Array(0), POOL), false);
    assert.equal(matchesDiscriminator(Uint8Array.from(POOL_BYTES.slice(0, 7)), POOL), false);
  });
});

describe("PumpSwap discriminator hex validation", () => {
  // The old loop ignored the tail and answered true for these.
  it("throws instead of matching a valid discriminator with a suffix", () => {
    const data = Uint8Array.from(POOL_BYTES);
    assert.throws(() => matchesDiscriminator(data, POOL + "extra"), RangeError);
    assert.throws(() => matchesDiscriminator(data, POOL + "zz"), RangeError);
    assert.throws(() => matchesDiscriminator(data, POOL + "\n"), RangeError);
  });

  // The old loop read "6g" as 6, " 1" and "+1" as 1, and answered true.
  it("never matches through a partly parsed pair", () => {
    const sixLast = Uint8Array.from([...POOL_BYTES.slice(0, 7), 0x06]);
    assert.throws(() => matchesDiscriminator(sixLast, POOL.slice(0, 14) + "6g"), RangeError);
    const oneFirst = Uint8Array.from([0x01, ...POOL_BYTES.slice(1)]);
    assert.throws(() => matchesDiscriminator(oneFirst, " 1" + POOL.slice(2)), RangeError);
    assert.throws(() => matchesDiscriminator(oneFirst, "+1" + POOL.slice(2)), RangeError);
  });

  // The old loop compared a short or non-hex pair against NaN and answered false.
  it("throws for every malformed hex instead of answering", () => {
    const data = Uint8Array.from(POOL_BYTES);
    for (const [label, hex] of MALFORMED_HEX) {
      assert.throws(() => matchesDiscriminator(data, hex), (error: unknown) => {
        assert.ok(error instanceof RangeError, label);
        assert.match(error.message, /exactly 16 hex digits/, label);
        return true;
      }, label);
    }
  });

  it("checks the hex before the length short-circuit", () => {
    assert.throws(() => matchesDiscriminator(new Uint8Array(0), "1234"), RangeError);
    assert.throws(() => matchesDiscriminator(new Uint8Array(3), "zzzzzzzzzzzzzzzz"), RangeError);
    assert.throws(() => matchesDiscriminator(new Uint8Array(7), POOL + "extra"), RangeError);
  });

  it("states the length or the bad character without echoing the input", () => {
    const data = Uint8Array.from(POOL_BYTES);
    assert.throws(() => matchesDiscriminator(data, POOL + "extra"), (error: unknown) => {
      assert.ok(error instanceof RangeError);
      assert.match(error.message, /got 21 characters$/);
      assert.doesNotMatch(error.message, /extra|f19a/);
      return true;
    });
    assert.throws(() => matchesDiscriminator(data, "zzzzzzzzzzzzzzzz"), (error: unknown) => {
      assert.ok(error instanceof RangeError);
      assert.match(error.message, /got a non-hex character$/);
      assert.doesNotMatch(error.message, /zz/);
      return true;
    });
  });

  for (const [label, value] of NON_STRING_HEX) {
    it(`refuses ${label} as the discriminator with a TypeError`, () => {
      assert.throws(() => matchesDiscriminator(Uint8Array.from(POOL_BYTES), value as string), (error: unknown) => {
        assert.ok(error instanceof TypeError);
        assert.match(error.message, /must be a string of 16 hex digits/);
        return true;
      });
    });
  }

  it("names the received kind in the hex type error", () => {
    const data = Uint8Array.from(POOL_BYTES);
    assert.throws(() => matchesDiscriminator(data, null as unknown as string), /got Null$/);
    assert.throws(() => matchesDiscriminator(data, new String(POOL) as unknown as string), /got String$/);
  });
});

describe("PumpSwap discriminator data validation", () => {
  for (const [label, value] of NOT_UINT8ARRAY) {
    it(`refuses ${label} data with a TypeError`, () => {
      assert.throws(() => matchesDiscriminator(value as Uint8Array, POOL), (error: unknown) => {
        assert.ok(error instanceof TypeError);
        assert.match(error.message, /must be a Uint8Array/);
        return true;
      });
    });
  }

  it("names the received kind in the data error", () => {
    assert.throws(() => matchesDiscriminator([...POOL_BYTES] as unknown as Uint8Array, POOL), /got Array$/);
    assert.throws(() => matchesDiscriminator(Int8Array.from(POOL_BYTES) as unknown as Uint8Array, POOL), /got Int8Array$/);
  });

  it("checks the data type before the hex", () => {
    assert.throws(() => matchesDiscriminator(null as unknown as Uint8Array, "zz"), /must be a Uint8Array/);
  });

  // A wrong argument type is a programming error, never bad data.
  it("lets the data TypeError pass through the decoders unmapped", () => {
    const sell = [...bytesOf(DISCRIMINATORS.sellEvent)];
    assert.throws(() => decodeSwapEvent(sell as unknown as Uint8Array), (error: unknown) => {
      assert.ok(error instanceof TypeError);
      assert.ok(!(error instanceof EventDecodeError));
      return true;
    });
    assert.throws(() => decodePool("11111111111111111111111111111111", [...POOL_BYTES] as unknown as Uint8Array), (error: unknown) => {
      assert.ok(error instanceof TypeError);
      assert.ok(!(error instanceof PoolDecodeError));
      return true;
    });
  });
});
