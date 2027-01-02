import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ByteReader } from "@bark/solana";
import { decodePumpEvent, decodeTradeEvent } from "../src/events.js";
import { DISCRIMINATORS, hexToDiscriminator, matchesDiscriminator } from "../src/programs.js";
import { LAUNCH_CAPTURE, TRADE_CAPTURE } from "./fixtures.js";

// Offline inputs only: no network or environment is read. All bytes are synthetic, except in the last
// group, which decodes the recorded captures in fixtures.ts.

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

/** The comparison before the bytes were parsed ahead of time: each pair is read from the hex again. */
function oldMatches(data: Uint8Array, hex: string): boolean {
  if (data.length < 8) return false;
  for (let i = 0; i < 8; i += 1) {
    if (data[i] !== Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16)) return false;
  }
  return true;
}

/** Counts Number.parseInt calls, which a listed discriminator no longer needs. */
function hexPairsParsed(run: () => unknown): number {
  const original = Number.parseInt;
  let calls = 0;
  Number.parseInt = (text: string, radix?: number) => {
    calls += 1;
    return original(text, radix);
  };
  try {
    run();
  } finally {
    Number.parseInt = original;
  }
  return calls;
}

describe("pump.fun discriminators parsed ahead of time", () => {
  const values = Object.values(DISCRIMINATORS);

  it("compares every listed value without reading its hex again", () => {
    for (const hex of values) {
      const data = Buffer.from(hex, "hex");
      assert.equal(hexPairsParsed(() => assert.equal(matchesDiscriminator(data, hex), true)), 0, hex);
    }
    // An unlisted value is still parsed, so the zeros above do not come from a broken counter.
    assert.equal(hexPairsParsed(() => matchesDiscriminator(new Uint8Array(8), "0".repeat(16))), 8);
  });

  it("answers as the old loop did for every pair of value and payload", () => {
    const payloads = values.flatMap((hex) => {
      const bytes = [...Buffer.from(hex, "hex")];
      const flipped = bytes.map((_, at) => Uint8Array.from(bytes, (byte, i) => i === at ? byte ^ 0x80 : byte));
      return [Uint8Array.from(bytes), Buffer.from([...bytes, 7]), Uint8Array.from(bytes.slice(0, 7)), ...flipped];
    });
    let matches = 0;
    for (const hex of [...values, ...values.map((value) => value.toUpperCase()), "0".repeat(16), "F".repeat(16)]) {
      for (const data of payloads) {
        const expected = oldMatches(data, hex);
        assert.equal(matchesDiscriminator(data, hex), expected, hex + " against " + toHex(data));
        if (expected) matches += 1;
      }
    }
    // 20 values in two cases: each matches only its own 8-byte and 9-byte payload.
    assert.equal(matches, 20 * 2 * 2);
  });

  it("refuses names that every object inherits", () => {
    const data = Uint8Array.from(TRADE_BYTES);
    // "__defineGetter__" has the right length of 16, so only the hex check refuses it.
    const names = ["constructor", "toString", "valueOf", "hasOwnProperty", "__proto__", "__defineGetter__"];
    for (const name of names) {
      const message = "pump.fun discriminator must be exactly 16 hex digits (8 bytes), got "
        + (name.length === 16 ? "a non-hex character" : name.length + " characters");
      assert.throws(() => matchesDiscriminator(data, name), { name: "TypeError", message }, name);
      assert.throws(() => matchesDiscriminator(new Uint8Array(0), name), { name: "TypeError", message }, name);
      assert.throws(() => hexToDiscriminator(name), { name: "TypeError", message }, name);
    }
  });

  it("refuses an array or object that turns into a listed value", () => {
    const data = Uint8Array.from(TRADE_BYTES);
    for (const value of [[TRADE], { toString: () => TRADE }, new String(TRADE)]) {
      assert.throws(() => matchesDiscriminator(data, value as unknown as string), /must be a string of 16 hex digits/);
    }
  });

  it("keeps its own bytes when a caller changes a decoded copy", () => {
    hexToDiscriminator(TRADE).fill(0);
    assert.equal(matchesDiscriminator(Uint8Array.from(TRADE_BYTES), TRADE), true);
    assert.equal(matchesDiscriminator(new Uint8Array(8), TRADE), false);
  });
});

describe("recorded pump.fun captures", () => {
  const captures = {
    sell: TRADE_CAPTURE.tradeEventHex,
    buy: LAUNCH_CAPTURE.buyEventHex,
    create: LAUNCH_CAPTURE.createEventHex,
  };

  /** Decodes with the 64-bit reads that ByteReader had before this change, and counts them. */
  function withOldReads<T>(run: () => T): { result: T; reads: number } {
    const { u64, i64 } = ByteReader.prototype;
    let reads = 0;
    function oldU64(this: ByteReader): bigint {
      reads += 1;
      return this.bytes(8).reduceRight((value, byte) => (value << 8n) | BigInt(byte), 0n);
    }
    ByteReader.prototype.u64 = oldU64;
    ByteReader.prototype.i64 = function (this: ByteReader): bigint {
      const value = oldU64.call(this);
      return value >= 1n << 63n ? value - (1n << 64n) : value;
    };
    try {
      const result = run();
      return { result, reads };
    } finally {
      Object.assign(ByteReader.prototype, { u64, i64 });
    }
  }

  it("decode to the same events as with the old reads", () => {
    for (const [name, hex] of Object.entries(captures)) {
      const data = Uint8Array.from(Buffer.from(hex, "hex"));
      const old = withOldReads(() => decodePumpEvent(data));
      assert.ok(old.reads >= 7, name + " used the old reads " + old.reads + " times");
      assert.notEqual(old.result.kind, "unknown", name);
      assert.deepEqual(decodePumpEvent(data), old.result, name);
    }
  });

  it("decode 20,000 times with a p99 under 200 microseconds", () => {
    const payloads = [captures.sell, captures.buy].map((hex) => Uint8Array.from(Buffer.from(hex, "hex")));
    const decode = (i: number) => decodeTradeEvent(payloads[i % 2]!);
    for (let i = 0; i < 2_000; i += 1) decode(i);
    /** The 99th percentile of 20,000 single decodes, in nanoseconds. */
    const p99 = (): number => {
      const spent = new Float64Array(20_000);
      for (let i = 0; i < spent.length; i += 1) {
        const start = process.hrtime.bigint();
        decode(i);
        spent[i] = Number(process.hrtime.bigint() - start);
      }
      return spent.sort()[19_799]!;
    };
    // Another process can only add time. A slow decoder misses the budget in every round.
    let best = p99();
    for (let round = 1; round < 3 && best >= 200_000; round += 1) best = p99();
    assert.ok(best < 200_000, "p99 " + best + " ns");
  });
});
