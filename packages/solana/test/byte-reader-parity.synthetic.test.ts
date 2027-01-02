import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import { ByteReader } from "../src/bytes.js";
import { programDataLines, type ProgramDataLine } from "../src/program-data.js";

// Differential tests of the two-word reads and of the control-line check. `OldReader` and
// `oldProgramDataLines` are test-local copies of the first versions. Every result, error and cursor is
// compared with theirs. All input is synthetic and seeded: no capture, network or environment is read.

/** The reads before this change: one shifted byte at a time. */
class OldReader {
  offset = 0;
  constructor(private readonly data: Uint8Array) {}

  private require(length: number): void {
    if (this.offset + length > this.data.length) {
      throw new RangeError(
        "Buffer underflow: need " + length + " byte(s) at offset " + this.offset +
          ", have " + (this.data.length - this.offset),
      );
    }
  }

  private unsigned(width: number): bigint {
    this.require(width);
    let value = 0n;
    for (let i = width - 1; i >= 0; i -= 1) value = (value << 8n) | BigInt(this.data[this.offset + i] as number);
    this.offset += width;
    return value;
  }

  u64(): bigint {
    return this.unsigned(8);
  }

  i64(): bigint {
    const value = this.unsigned(8);
    return value >= 1n << 63n ? value - (1n << 64n) : value;
  }

  i128(): bigint {
    const value = this.unsigned(16);
    return value >= 1n << 127n ? value - (1n << 128n) : value;
  }

  skip(length: number): void {
    this.require(length);
    this.offset += length;
  }
}

const WIDE_READS = ["u64", "i64", "i128"] as const;
type WideRead = (typeof WIDE_READS)[number];
const WIDTH = { u64: 8, i64: 8, i128: 16 } as const;

/** Little-endian two's complement, written without ByteReader. */
function le(value: bigint, width: number): number[] {
  return Array.from({ length: width }, (_, i) => Number(BigInt.asUintN(8, value >> BigInt(8 * i))));
}

/** The same bytes as a Uint8Array, as a Buffer, and as a view that starts inside a larger buffer. */
function inputs(bytes: readonly number[]): Uint8Array[] {
  return [Uint8Array.from(bytes), Buffer.from(bytes), Uint8Array.from([170, 187, 204, ...bytes, 221]).subarray(3, 3 + bytes.length)];
}

/** The value, or the name and message of the error. */
function outcome(run: () => unknown): unknown {
  try {
    return run();
  } catch (error) {
    assert.ok(error instanceof Error);
    return error.name + ": " + error.message;
  }
}

test("named limits read exactly at every width and sign", () => {
  const limits = [0n, 2n ** 21n, 2n ** 31n, 2n ** 32n, 2n ** 53n - 1n, 2n ** 53n, 2n ** 63n, 2n ** 64n - 1n, 2n ** 64n, 2n ** 96n, 2n ** 127n - 1n];
  let checked = 0;
  for (const limit of limits) {
    for (const near of [limit - 1n, limit, limit + 1n]) {
      for (const value of [near, -near]) {
        const fits = {
          u64: value >= 0n && value < 2n ** 64n,
          i64: value >= -(2n ** 63n) && value < 2n ** 63n,
          i128: value >= -(2n ** 127n) && value < 2n ** 127n,
        };
        for (const read of WIDE_READS) {
          if (!fits[read]) continue;
          for (const data of inputs(le(value, WIDTH[read]))) {
            const reader = new ByteReader(data);
            assert.equal(reader[read](), value, read + " " + value);
            assert.equal(reader.position, WIDTH[read]);
            assert.equal(reader.remaining, 0);
            checked += 1;
          }
        }
      }
    }
  }
  assert.ok(checked > 300, "checked " + checked);
  assert.equal(new ByteReader(Uint8Array.from(le(-(2n ** 127n), 16))).i128(), -(2n ** 127n));
  assert.equal(new ByteReader(Uint8Array.from(le(-(2n ** 63n), 8))).i64(), -(2n ** 63n));
});

test("each byte keeps its own place and the sign stays in the top bit", () => {
  for (const read of WIDE_READS) {
    for (let at = 0; at < WIDTH[read]; at += 1) {
      for (const byte of [0x01, 0x7f, 0x80, 0xff]) {
        // One byte alone, and the same byte among 0xff neighbours, which would show a lost borrow.
        for (const fill of [0x00, 0xff]) {
          const bytes = new Array<number>(WIDTH[read]).fill(fill);
          bytes[at] = byte;
          const data = Uint8Array.from(bytes);
          assert.equal(new ByteReader(data)[read](), new OldReader(data)[read](), [read, at, byte, fill].join(" "));
        }
      }
    }
  }
});

test("random read sequences give the old values, errors and cursors", () => {
  const byte = fc.oneof(fc.integer({ min: 0, max: 255 }), fc.constantFrom(0, 1, 0x7f, 0x80, 0xff));
  const step = fc.oneof(fc.constantFrom(...WIDE_READS), fc.integer({ min: 0, max: 5 }));
  let values = 0;
  let errors = 0;
  fc.assert(fc.property(
    fc.array(byte, { maxLength: 72, size: "max" }),
    fc.array(step, { minLength: 1, maxLength: 12, size: "max" }),
    (bytes, steps) => {
      for (const data of inputs(bytes)) {
        const reader = new ByteReader(data);
        const old = new OldReader(data);
        // The sequence goes on after an error, which shows a cursor that a failed read has moved.
        for (const next of steps) {
          const run = (target: ByteReader | OldReader) => () => typeof next === "number" ? target.skip(next) : target[next]();
          const got = outcome(run(reader));
          assert.equal(got, outcome(run(old)), String(next));
          assert.equal(reader.position, old.offset);
          assert.equal(reader.remaining, data.length - old.offset);
          if (typeof got === "bigint") values += 1;
          if (typeof got === "string") errors += 1;
        }
      }
    },
  ), { seed: 7205, numRuns: 1_500 });
  assert.ok(values > 1_000 && errors > 1_000, values + " values and " + errors + " errors");
});

test("every short buffer is refused with the old message and leaves the cursor", () => {
  for (const read of WIDE_READS) {
    for (let have = 0; have < WIDTH[read]; have += 1) {
      for (const data of inputs(new Array<number>(have + 1).fill(0xff))) {
        const reader = new ByteReader(data);
        reader.skip(1);
        assert.throws(() => reader[read](), {
          name: "RangeError",
          message: "Buffer underflow: need " + WIDTH[read] + " byte(s) at offset 1, have " + have,
        });
        assert.equal(reader.position, 1);
        assert.equal(reader.rest().length, have, "what is there can still be read");
      }
    }
  }
});

test("a forged length is still a TypeError, never a value or a short payload", () => {
  for (const read of WIDE_READS) {
    for (let real = 0; real < WIDTH[read]; real += 1) {
      const data = new Uint8Array(real).fill(1);
      Object.defineProperty(data, "length", { value: 64 });
      const reader = new ByteReader(data);
      assert.throws(() => reader[read](), TypeError, read + " with " + real + " real bytes");
      assert.throws(() => new OldReader(data)[read](), TypeError);
      assert.equal(reader.position, 0);
    }
  }
});

/** Counts BigInt(...) calls. A busy machine changes a time, but not this count. */
function bigIntCalls(run: () => unknown): number {
  const original = globalThis.BigInt;
  let calls = 0;
  globalThis.BigInt = new Proxy(original, {
    apply(target, self, args) {
      calls += 1;
      return Reflect.apply(target, self, args);
    },
  });
  try {
    run();
  } finally {
    globalThis.BigInt = original;
  }
  return calls;
}

test("a wide read converts one number per 32-bit word, not one per byte", () => {
  const data = new Uint8Array(16).fill(0xfe);
  for (const read of WIDE_READS) {
    assert.equal(bigIntCalls(() => new ByteReader(data)[read]()), WIDTH[read] / 4, read);
    assert.equal(bigIntCalls(() => new OldReader(data)[read]()), WIDTH[read], "old " + read);
  }
});

const OLD_INVOKE = /^Program ([1-9A-HJ-NP-Za-km-z]{32,44}) invoke \[([1-9]\d*)\]$/;
const OLD_EXIT = /^Program ([1-9A-HJ-NP-Za-km-z]{32,44}) (?:success|failed: .*)$/;
const OLD_CONTROL = /^Program (?!log: |data: |return: )\S+ (?:invoke|success|failed)\b/;

/** The attribution before this change: all three patterns run for every line that is not a data line. */
function* oldProgramDataLines(logs: readonly string[]): IterableIterator<ProgramDataLine> {
  const stack: string[] = [];
  for (const line of logs) {
    if (line.startsWith("Program data: ")) {
      yield { encoded: line.slice("Program data: ".length), programId: stack.at(-1) ?? null };
      continue;
    }
    const enter = OLD_INVOKE.exec(line);
    if (enter !== null) {
      const depth = Number(enter[2]);
      if (depth === 1) stack.length = 0;
      if (depth === stack.length + 1) stack.push(enter[1]!);
      else stack.length = 0;
      continue;
    }
    const exit = OLD_EXIT.exec(line);
    if (exit !== null) {
      if (stack.at(-1) === exit[1]) stack.pop();
      else stack.length = 0;
      continue;
    }
    if (OLD_CONTROL.test(line) || line === "Log truncated") stack.length = 0;
  }
}

const A = "ComputeBudget111111111111111111111111111111";
const B = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const DATA = "Program data: AAAA";

/** In the active frame of A: a line, and the program that owns a data line right after it. */
const AFTER_LINE: readonly (readonly [line: string, programId: string | null])[] = [
  // Not control lines: the frame of A stays active.
  ["Program log: Program " + B + " invoke [1]", A],
  ["Program log: Program " + A + " success", A],
  ["Program log: success", A],
  ["Program log: invoke [2]", A],
  ["Program log: failed: custom program error", A],
  ["Program return: " + A + " success", A],
  ["Program return: invoke", A],
  ["Program log: Log truncated", A],
  ["Program " + A + " consumed 2000 of 200000 compute units", A],
  ["Program consumption: 1000 units remaining", A],
  ["Program  invoke [1]", A], // an empty program name
  ["Program  success", A],
  ["Program \tinvoke [1]", A],
  ["Program " + B + "\tinvoke [2]", A], // a tab is not the one space the runtime writes
  ["Program\t" + B + " invoke [2]", A],
  ["Program " + B + "\u00a0invoke [2]", A],
  ["Program x\ty invoke [2]", A],
  ["Program " + B + " invoked [2]", A],
  ["Program " + B + " successful", A],
  ["Program " + B + " Invoke [2]", A],
  [" Program " + B + " invoke [2]", A],
  ["program " + B + " invoke [2]", A],
  ["Program", A],
  ["Program ", A],
  ["Program invoke", A],
  ["Program invoke ", A],
  ["invoke", A],
  ["success", A],
  ["", A],
  ["Log truncated ", A],
  ["log truncated", A],
  // Well-formed control lines.
  ["Program " + B + " invoke [2]", B],
  ["Program " + B + " invoke [1]", B],
  ["Program " + A + " success", null],
  ["Program " + A + " failed: custom program error: 0x1", null],
  // A lost or broken trace: no program is known to be active.
  ["Log truncated", null],
  ["Program " + B + " invoke [3]", null],
  ["Program " + B + " invoke [0]", null],
  ["Program " + B + " invoke [02]", null],
  ["Program " + B + " invoke", null],
  ["Program " + B + " invoke [2] ", null],
  ["Program " + B + " success", null],
  ["Program " + A + " success ", null],
  ["Program " + A + " failed", null],
  ["Program " + A + " failed: line one\nline two", null],
  ["Program short invoke [2]", null],
  ["Program invoke invoke [2]", null],
  ["Program log:x invoke [2]", null], // only "log: " with its space is a program log
  ["Program data:x success", null],
  ["Program return:x failed", null],
];

test("one line after an active frame gives the stated program", () => {
  for (const [line, programId] of AFTER_LINE) {
    const logs = ["Program " + A + " invoke [1]", line, DATA];
    const label = JSON.stringify(line);
    assert.deepEqual([...programDataLines(logs)], [{ encoded: "AAAA", programId }], label);
    assert.deepEqual([...oldProgramDataLines(logs)], [{ encoded: "AAAA", programId }], "old " + label);
  }
});

test("random broken, nested and truncated traces keep the old attribution", () => {
  const name = fc.constantFrom(A, B, "11111111111111111111111111111111", "short", "", "log:", "data:", "return:", "log:x", "invoke", "a\tb", "a\u2003b");
  const gap = fc.constantFrom(" ", " ", " ", " ", "  ", "\t", "");
  const tail = fc.oneof(
    fc.integer({ min: 0, max: 4 }).map(depth => "invoke [" + depth + "]"),
    fc.constantFrom("success", "failed: x", "failed", "invoke", "invoked", "successful", "consumed 1 of 2 compute units", "Instruction: Buy", ""),
  );
  const line = fc.oneof(
    { weight: 3, arbitrary: fc.constant(DATA) },
    { weight: 5, arbitrary: fc.tuple(fc.constantFrom(A, B), fc.integer({ min: 1, max: 3 })).map(([id, depth]) => "Program " + id + " invoke [" + depth + "]") },
    { weight: 3, arbitrary: fc.constantFrom(A, B).map(id => "Program " + id + " success") },
    { weight: 5, arbitrary: fc.tuple(name, gap, tail).map(([id, space, end]) => "Program " + id + space + end) },
    { weight: 1, arbitrary: fc.constantFrom("Log truncated", "Program log: Program " + B + " invoke [1]", "Program log: success", "") },
    { weight: 1, arbitrary: fc.string() },
  );
  let attributed = 0;
  let unattributed = 0;
  fc.assert(fc.property(fc.array(line, { maxLength: 40, size: "max" }), logs => {
    const got = [...programDataLines(logs)];
    assert.deepEqual(got, [...oldProgramDataLines(logs)]);
    for (const { programId } of got) {
      if (programId === null) unattributed += 1;
      else attributed += 1;
    }
  }), { seed: 7206, numRuns: 3_000 });
  assert.ok(attributed > 1_000 && unattributed > 1_000, attributed + " attributed and " + unattributed + " not");
});

/** Counts pattern runs while the trace is read to its end. */
function patternRuns(logs: readonly string[]): number {
  const original = RegExp.prototype.exec;
  let runs = 0;
  RegExp.prototype.exec = function (this: RegExp, text: string) {
    runs += 1;
    return original.call(this, text);
  };
  try {
    for (const data of programDataLines(logs)) void data;
  } finally {
    RegExp.prototype.exec = original;
  }
  return runs;
}

test("only lines that can be control lines run a pattern", () => {
  const plain = ["Program log: Instruction: Buy", "Program log: Program " + B + " invoke [1]", "Program " + A + " consumed 9 of 10 compute units",
    "Program return: " + A + " AAAA", DATA, "Transfer: insufficient lamports 1, need 2", ""];
  assert.equal(patternRuns(plain), 0);
  // Real control lines do run them, so the counter works.
  assert.equal(patternRuns(["Program " + A + " invoke [1]", ...plain, "Program " + A + " success"]), 3);
});
