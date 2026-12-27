import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DISCRIMINATORS, hexToDiscriminator, matchesDiscriminator } from "../src/programs.js";

// Synthetic, offline inputs only. No capture, network or environment is read.

const TRADE = DISCRIMINATORS.tradeEvent;
const TRADE_BYTES = [0xbd, 0xdb, 0x7f, 0xd3, 0x4e, 0xe6, 0x61, 0xee];

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
}

// Each entry either corrupted bytes (NaN stored as 0, -1 stored as 255) or was
// partly ignored by the old Number.parseInt loop.
const MALFORMED_HEX: readonly (readonly [label: string, hex: string])[] = [
  ["empty", ""],
  ["short", "1234"],
  ["one digit short", TRADE.slice(0, 15)],
  ["one digit long", TRADE + "0"],
  ["one byte long", TRADE + "00"],
  ["non-hex letters", "zzzzzzzzzzzzzzzz"],
  ["non-hex last digit", TRADE.slice(0, 15) + "g"],
  ["0x prefix", "0x" + TRADE.slice(0, 14)],
  ["0x prefix, 18 chars", "0x" + TRADE],
  ["leading space", " " + TRADE.slice(0, 15)],
  ["trailing newline", TRADE + "\n"],
  ["minus sign", "-1" + TRADE.slice(2)],
  ["plus sign", "+1" + TRADE.slice(2)],
  ["byte separators", "bd:db:7f:d3:4e:e6"],
  ["fullwidth digits", "\uff11".repeat(16)],
];

const NON_STRING_HEX: readonly (readonly [label: string, value: unknown])[] = [
  ["undefined", undefined],
  ["null", null],
  ["number", 0xbddb7fd3],
  ["bigint", 8n],
  ["String object", new String(TRADE)],
  ["byte array", TRADE_BYTES],
  ["Uint8Array", Uint8Array.from(TRADE_BYTES)],
];

describe("pump.fun discriminator hex validation", () => {
  it("decodes every DISCRIMINATORS value to 8 bytes that re-encode exactly", () => {
    const names = Object.keys(DISCRIMINATORS) as (keyof typeof DISCRIMINATORS)[];
    // Four accounts, ten instructions, five events and the event-CPI frame.
    assert.equal(names.length, 20);
    for (const name of names) {
      const hex = DISCRIMINATORS[name];
      const bytes = hexToDiscriminator(hex);
      assert.ok(bytes instanceof Uint8Array, name);
      assert.equal(bytes.length, 8, name);
      assert.equal(toHex(bytes), hex, name);
      assert.equal(matchesDiscriminator(bytes, hex), true, name);
    }
  });

  it("keeps every DISCRIMINATORS value distinct", () => {
    const values = Object.values(DISCRIMINATORS);
    assert.equal(new Set(values).size, values.length);
  });

  it("decodes a known value byte by byte", () => {
    assert.deepEqual(Array.from(hexToDiscriminator(TRADE)), TRADE_BYTES);
  });

  it("decodes upper, lower and mixed case alike", () => {
    const lower = hexToDiscriminator(TRADE);
    assert.deepEqual(hexToDiscriminator(TRADE.toUpperCase()), lower);
    assert.deepEqual(hexToDiscriminator("BDdb7FD34eE661eE"), lower);
    assert.equal(matchesDiscriminator(lower, TRADE.toUpperCase()), true);
  });

  it("decodes the all-zero and all-0xff extremes", () => {
    assert.deepEqual(Array.from(hexToDiscriminator("0".repeat(16))), new Array(8).fill(0));
    assert.deepEqual(Array.from(hexToDiscriminator("f".repeat(16))), new Array(8).fill(255));
    assert.deepEqual(Array.from(hexToDiscriminator("F".repeat(16))), new Array(8).fill(255));
  });

  it("returns a fresh array on each call", () => {
    const first = hexToDiscriminator(TRADE);
    first[0] = 0;
    assert.equal(hexToDiscriminator(TRADE)[0], 0xbd);
  });

  for (const [label, hex] of MALFORMED_HEX) {
    it(`hexToDiscriminator refuses ${label} input`, () => {
      assert.throws(() => hexToDiscriminator(hex), TypeError);
    });
  }

  for (const [label, value] of NON_STRING_HEX) {
    it(`hexToDiscriminator refuses a ${label} with a TypeError`, () => {
      assert.throws(() => hexToDiscriminator(value as string), TypeError);
    });
  }

  it("states the length in the error without echoing the input", () => {
    assert.throws(() => hexToDiscriminator("1234"), (error: unknown) => {
      assert.ok(error instanceof TypeError);
      assert.match(error.message, /exactly 16 hex digits/);
      assert.match(error.message, /got 4 characters/);
      assert.doesNotMatch(error.message, /1234/);
      return true;
    });
    assert.throws(() => hexToDiscriminator("zzzzzzzzzzzzzzzz"), (error: unknown) => {
      assert.ok(error instanceof TypeError);
      assert.match(error.message, /got a non-hex character$/);
      assert.doesNotMatch(error.message, /zz/);
      return true;
    });
    assert.throws(() => hexToDiscriminator(null as unknown as string), /got Null$/);
  });
});

describe("pump.fun discriminator matching", () => {
  it("matches an exact 8-byte payload", () => {
    assert.equal(matchesDiscriminator(Uint8Array.from(TRADE_BYTES), TRADE), true);
  });

  it("matches on the first 8 bytes of a longer payload", () => {
    const data = Uint8Array.from([...TRADE_BYTES, 1, 2, 3, 4]);
    assert.equal(matchesDiscriminator(data, TRADE), true);
  });

  it("accepts a Buffer, which is a Uint8Array", () => {
    assert.equal(matchesDiscriminator(Buffer.from(TRADE, "hex"), TRADE), true);
  });

  it("reads a view from its own offset, not the buffer start", () => {
    const backing = Uint8Array.from([0, 0, 0, ...TRADE_BYTES, 9]);
    const view = backing.subarray(3);
    assert.equal(view.byteOffset, 3);
    assert.equal(matchesDiscriminator(view, TRADE), true);
    assert.equal(matchesDiscriminator(backing, TRADE), false);
  });

  it("refuses a single changed byte at either end", () => {
    for (const index of [0, 7]) {
      const data = Uint8Array.from(TRADE_BYTES);
      data[index] = (data[index] as number) ^ 0x01;
      assert.equal(matchesDiscriminator(data, TRADE), false, "byte " + index);
    }
  });

  it("does not match another known discriminator", () => {
    assert.equal(matchesDiscriminator(hexToDiscriminator(DISCRIMINATORS.createEvent), TRADE), false);
  });

  it("returns false for data shorter than 8 bytes", () => {
    assert.equal(matchesDiscriminator(new Uint8Array(0), TRADE), false);
    assert.equal(matchesDiscriminator(Uint8Array.from(TRADE_BYTES.slice(0, 7)), TRADE), false);
  });

  // The old loop accepted these bytes: "6g" parsed as 6, " 1" as 1.
  it("never matches through a partly parsed pair", () => {
    const sixLast = Uint8Array.from([...TRADE_BYTES.slice(0, 7), 0x06]);
    assert.throws(() => matchesDiscriminator(sixLast, TRADE.slice(0, 14) + "6g"), TypeError);
    const oneFirst = Uint8Array.from([0x01, ...TRADE_BYTES.slice(1)]);
    assert.throws(() => matchesDiscriminator(oneFirst, " 1" + TRADE.slice(2)), TypeError);
  });

  // The old loop compared a short hex against NaN and quietly returned false.
  it("throws for malformed hex instead of answering false", () => {
    const data = Uint8Array.from(TRADE_BYTES);
    for (const [label, hex] of MALFORMED_HEX) {
      assert.throws(() => matchesDiscriminator(data, hex), TypeError, label);
    }
    for (const [label, value] of NON_STRING_HEX) {
      assert.throws(() => matchesDiscriminator(data, value as string), TypeError, label);
    }
  });

  it("checks the hex before the length short-circuit", () => {
    assert.throws(() => matchesDiscriminator(new Uint8Array(0), "1234"), TypeError);
    assert.throws(() => matchesDiscriminator(new Uint8Array(3), "zzzzzzzzzzzzzzzz"), TypeError);
  });

  const notUint8Array: readonly (readonly [label: string, value: unknown])[] = [
    ["undefined", undefined],
    ["null", null],
    ["plain number array", [...TRADE_BYTES]],
    ["array-like object", { ...TRADE_BYTES, length: 8 }],
    ["hex string", TRADE],
    ["ArrayBuffer", Uint8Array.from(TRADE_BYTES).buffer],
    ["DataView", new DataView(Uint8Array.from(TRADE_BYTES).buffer)],
    ["Uint8ClampedArray", Uint8ClampedArray.from(TRADE_BYTES)],
    ["Int8Array", Int8Array.from(TRADE_BYTES)],
    ["Uint16Array", Uint16Array.from(TRADE_BYTES)],
  ];

  for (const [label, value] of notUint8Array) {
    it(`refuses ${label} data with a TypeError`, () => {
      assert.throws(() => matchesDiscriminator(value as Uint8Array, TRADE), (error: unknown) => {
        assert.ok(error instanceof TypeError);
        assert.match(error.message, /must be a Uint8Array/);
        return true;
      });
    });
  }

  it("names the received kind in the data error", () => {
    assert.throws(() => matchesDiscriminator([...TRADE_BYTES] as unknown as Uint8Array, TRADE), /got Array$/);
    assert.throws(() => matchesDiscriminator(Int8Array.from(TRADE_BYTES) as unknown as Uint8Array, TRADE), /got Int8Array$/);
  });
});
