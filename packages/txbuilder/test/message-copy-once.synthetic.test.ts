/**
 * compileMessage reads every input once and encodes its own copies.
 *
 * All data is synthetic. Expected bytes come from the honest plan or from the small reader below,
 * which is written from the wire format and shares no code with the encoder.
 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { decodeBase58, detectTransactionVersion, encodeBase58 } from "@bark/solana";
import {
  MessageError,
  assembleTransaction,
  compileMessage,
  keypairFromSeed,
  shortVec,
  type AccountMeta,
  type Instruction,
} from "../src/index.js";

const address = (tag: number): string => encodeBase58(Uint8Array.from({ length: 32 }, (_, i) => (tag + i * 3) & 0xff));
const payerKey = keypairFromSeed(new Uint8Array(32).fill(61));
const payer = encodeBase58(payerKey.publicKey);
const [programA, programB, writer, reader, other] = [11, 47, 83, 119, 155].map(address) as [string, string, string, string, string];
const hashBytes = (): Uint8Array => Uint8Array.from({ length: 32 }, (_, i) => 224 + i);

const meta = (pubkey: string, isSigner: boolean, isWritable: boolean): AccountMeta => ({ pubkey, isSigner, isWritable });

/** A fresh copy each time, because the tests below edit it. */
function honestPlan(): [Instruction, Instruction] {
  return [
    { programId: programA, keys: [meta(writer, false, true), meta(reader, false, false)], data: Uint8Array.of(1, 2, 3) },
    { programId: programB, keys: [meta(reader, false, false), meta(payer, true, true)], data: Uint8Array.of(9, 8) },
  ];
}

/** Makes a property answer `first` once and `later` from then on. Returns its read count. */
function changing(target: object, field: PropertyKey, first: unknown, later: unknown): () => number {
  let reads = 0;
  Object.defineProperty(target, field, {
    configurable: true,
    enumerable: true,
    get() {
      reads += 1;
      return reads === 1 ? first : later;
    },
  });
  return () => reads;
}

interface ReadMessage {
  header: number[];
  keys: string[];
  blockhash: number[];
  instructions: Array<{ program: number; accounts: number[]; data: number[] }>;
}

/** Reads a legacy message strictly: shortest lengths only, every index in range, no bytes left over. */
function readLegacy(bytes: Uint8Array): ReadMessage {
  let at = 0;
  const take = (count: number): number[] => {
    assert.ok(at + count <= bytes.length, "the message ends early");
    at += count;
    return [...bytes.subarray(at - count, at)];
  };
  const length = (): number => {
    let value = 0;
    for (let place = 1; ; place *= 128) {
      const byte = take(1)[0]!;
      assert.ok(place === 1 || byte !== 0, "a length has a spare zero byte");
      value += (byte % 128) * place;
      if (byte < 128) return value;
      assert.ok(place < 128 * 128, "a length runs past three bytes");
    }
  };
  const header = take(3);
  assert.ok(header[0]! < 128, "the first byte reads as a message version");
  const keys = Array.from({ length: length() }, () => encodeBase58(Uint8Array.from(take(32))));
  const blockhash = take(32);
  const instructions = Array.from({ length: length() }, () => {
    const program = take(1)[0]!;
    const accounts = take(length());
    for (const index of [program, ...accounts]) assert.ok(index < keys.length, "an index points past the accounts");
    return { program, accounts, data: take(length()) };
  });
  assert.equal(at, bytes.length, "bytes follow the message");
  return { header, keys, blockhash, instructions };
}

const honest = compileMessage(honestPlan(), payer, hashBytes());

describe("each compile input is read once", () => {
  test("the honest plan reads back exactly", () => {
    assert.deepEqual(readLegacy(honest.bytes), {
      header: [1, 0, 3],
      keys: [payer, writer, programA, reader, programB],
      blockhash: [...hashBytes()],
      instructions: [
        { program: 2, accounts: [1, 3], data: [1, 2, 3] },
        { program: 4, accounts: [3, 0], data: [9, 8] },
      ],
    });
  });

  test("a field that changes after its first read still gives the honest message", () => {
    // Every later answer is valid too, so only a second read could reveal it.
    const laterInstruction = { programId: other, keys: [meta(other, true, true)], data: Uint8Array.of(7, 7, 7, 7, 7) };
    const laterMeta = { pubkey: other, isSigner: true, isWritable: true };
    let cases = 0;
    for (const position of [0, 1] as const) {
      for (const field of ["programId", "keys", "data"] as const) {
        const plan = honestPlan();
        const reads = changing(plan[position], field, plan[position][field], laterInstruction[field]);
        assert.deepEqual(compileMessage(plan, payer, hashBytes()), honest, `${field} of instruction ${position}`);
        assert.equal(reads(), 1, `reads of ${field} of instruction ${position}`);
        cases += 1;
      }
      for (const slot of [0, 1] as const) {
        for (const field of ["pubkey", "isSigner", "isWritable"] as const) {
          const plan = honestPlan();
          const entry = plan[position].keys[slot]!;
          const later = field === "pubkey" ? laterMeta.pubkey : !entry[field];
          const reads = changing(entry, field, entry[field], later);
          const label = `${field} of account ${slot} in instruction ${position}`;
          assert.deepEqual(compileMessage(plan, payer, hashBytes()), honest, label);
          assert.equal(reads(), 1, `reads of ${label}`);
          cases += 1;
        }
      }
    }
    assert.equal(cases, 2 * (3 + 2 * 3));
  });

  test("a list slot that changes after its first read still gives the honest message", () => {
    const swapped = { programId: other, keys: [], data: new Uint8Array() };
    for (const position of [0, 1] as const) {
      const plan = honestPlan();
      const planReads = changing(plan, position, plan[position], swapped);
      assert.deepEqual(compileMessage(plan, payer, hashBytes()), honest);
      assert.equal(planReads(), 1);
      for (const slot of [0, 1] as const) {
        const inner = honestPlan();
        const slotReads = changing(inner[position].keys, slot, inner[position].keys[slot], meta(other, true, true));
        assert.deepEqual(compileMessage(inner, payer, hashBytes()), honest);
        assert.equal(slotReads(), 1);
      }
    }
  });

  test("no field is read twice and no unknown field is read", () => {
    const log: string[] = [];
    const watch = <T extends object>(target: T, name: string): T =>
      new Proxy(target, {
        get(object, field) {
          log.push(`${name}.${String(field)}`);
          return Reflect.get(object, field) as unknown;
        },
      });
    const plan = honestPlan().map((instruction, i) =>
      watch({ ...instruction, keys: instruction.keys.map((entry, k) => watch(entry, `${i}.${k}`)) }, `${i}`));
    assert.deepEqual(compileMessage(plan, payer, hashBytes()), honest);
    const accounts = (i: number): string[] =>
      [0, 1].flatMap((k) => ["pubkey", "isSigner", "isWritable"].map((field) => `${i}.${k}.${field}`));
    assert.deepEqual(log, [0, 1].flatMap((i) => [`${i}.programId`, `${i}.keys`, ...accounts(i), `${i}.data`]));
  });

  test("inputs edited while the plan is being read cannot reach what was already read", () => {
    // The last field read is the second instruction's data. Its getter rewrites everything before it.
    const [first, second] = honestPlan();
    const plan: Instruction[] = [first, second];
    const hash = hashBytes();
    const data = second.data;
    let reads = 0;
    Object.defineProperty(second, "data", {
      get() {
        reads += 1;
        hash.fill(0);
        first.data.fill(0xff);
        first.programId = other;
        for (const entry of [...first.keys, ...second.keys]) Object.assign(entry, meta(other, true, true));
        first.keys.push(meta(other, true, true));
        second.keys.length = 0;
        second.programId = other;
        plan[0] = second;
        plan.length = 1;
        return data;
      },
    });
    assert.deepEqual(compileMessage(plan, payer, hash), honest);
    assert.equal(reads, 1);
    assert.equal(hash[31], 0, "the edit did happen");
  });

  test("a list that shrinks while it is being read is refused, never cut short", () => {
    // Each getter still returns the honest value. It only removes the last entry of a list.
    const shrinking = (target: object, field: PropertyKey, list: unknown[]): void => {
      const value = Reflect.get(target, field) as unknown;
      Object.defineProperty(target, field, {
        get() {
          list.length = 1;
          return value;
        },
      });
    };
    for (const field of ["programId", "keys", "data"] as const) {
      const plan: Instruction[] = honestPlan();
      shrinking(plan[0]!, field, plan);
      assert.throws(() => compileMessage(plan, payer, hashBytes()), TypeError, field);
      assert.equal(plan.length, 1, "the edit did happen");
    }
    for (const position of [0, 1] as const) {
      for (const field of ["pubkey", "isSigner", "isWritable"] as const) {
        const plan = honestPlan();
        const { keys } = plan[position];
        shrinking(keys[0]!, field, keys);
        assert.throws(() => compileMessage(plan, payer, hashBytes()), TypeError, `${field} in instruction ${position}`);
        assert.equal(keys.length, 1, "the edit did happen");
      }
    }
  });

  test("a list that grows while it is being read still gives the honest message", () => {
    const plan: Instruction[] = honestPlan();
    const [first, second] = plan as [Instruction, Instruction];
    const { data } = first;
    Object.defineProperty(first, "data", {
      get() {
        plan.push({ programId: other, keys: [], data: new Uint8Array() });
        return data;
      },
    });
    Object.defineProperty(second.keys[0]!, "isSigner", {
      get() {
        second.keys.push(meta(other, true, true));
        return false;
      },
    });
    assert.deepEqual(compileMessage(plan, payer, hashBytes()), honest);
    assert.deepEqual([plan.length, second.keys.length], [3, 3], "the edits did happen");
  });

  test("a list length is read once and must be a whole number in range", () => {
    /** The list with a false length: `first` on the first read, then `later`. */
    const reporting = <T>(list: T[], first: unknown, later: unknown): { list: T[]; reads: () => number } => {
      let reads = 0;
      const proxy = new Proxy(list, {
        get(target, field) {
          if (field !== "length") return Reflect.get(target, field) as unknown;
          reads += 1;
          return reads === 1 ? first : later;
        },
      });
      return { list: proxy, reads: () => reads };
    };
    for (const later of [0, 1, 3]) {
      const outer = reporting<Instruction>(honestPlan(), 2, later);
      assert.deepEqual(compileMessage(outer.list, payer, hashBytes()), honest);
      assert.equal(outer.reads(), 1);
      for (const position of [0, 1] as const) {
        const plan = honestPlan();
        const inner = reporting(plan[position].keys, 2, later);
        plan[position].keys = inner.list;
        assert.deepEqual(compileMessage(plan, payer, hashBytes()), honest);
        assert.equal(inner.reads(), 1);
      }
    }
    // A loop up to one of these would copy nothing, or stop at the wrong entry.
    for (const length of [NaN, -1, 1.5, "2", undefined, 65_536, Infinity]) {
      const plan = honestPlan();
      plan[1].keys = reporting(plan[1].keys, length, length).list;
      for (const refused of [reporting<Instruction>(honestPlan(), length, length).list, plan]) {
        assert.throws(() => compileMessage(refused, payer, hashBytes()), /^Error: shortvec /, String(length));
      }
    }
  });
});

describe("byte inputs are copied from the bytes they really hold", () => {
  test("a view with a false length or iterator is encoded as its real bytes", () => {
    class ShortLength extends Uint8Array {
      override get length(): number {
        return 1;
      }
    }
    class OtherBytes extends Uint8Array {
      override *[Symbol.iterator](): ArrayIterator<number> {
        yield* [7, 7, 7];
      }
    }
    for (const Lying of [ShortLength, OtherBytes]) {
      const plan = honestPlan();
      plan[0].data = new Lying([1, 2, 3]);
      const hash = new Lying(hashBytes().buffer as ArrayBuffer);
      assert.deepEqual(compileMessage(plan, payer, hash), honest, Lying.name);
    }
    const short = new ShortLength(31);
    Object.defineProperty(short, "length", { value: 32 });
    assert.throws(() => compileMessage(honestPlan(), payer, short), {
      name: "MessageError", message: "recent blockhash must be 32 bytes, got 31",
    });
  });

  test("buffers and offset views give the same message as plain bytes", () => {
    const wide = Uint8Array.from([0xaa, 1, 2, 3, 0xbb]);
    for (const data of [Buffer.from([1, 2, 3]), wide.subarray(1, 4)]) {
      const plan = honestPlan();
      plan[0].data = data;
      const hash = Buffer.concat([Uint8Array.of(0xcc), hashBytes(), Uint8Array.of(0xdd)]).subarray(1, 33);
      assert.deepEqual(compileMessage(plan, payer, hash), honest);
    }
  });

  test("missing or untyped data and blockhash raise MessageError", () => {
    const untyped = (length: number): Array<[string, unknown]> => {
      const bytes = new Uint8Array(length).fill(1);
      return [
        ["undefined", undefined],
        ["null", null],
        ["plain array", [...bytes]],
        ["empty array", []],
        ["string", "1".repeat(length)],
        ["number", length],
        ["array-like", { ...bytes, length }],
        ["ArrayBuffer", bytes.buffer],
        ["DataView", new DataView(bytes.buffer)],
        ["Uint8ClampedArray", new Uint8ClampedArray(length)],
        ["Uint16Array", new Uint16Array(length)],
        ["borrowed prototype", Object.create(Uint8Array.prototype)],
        ["retyped array", Object.setPrototypeOf([...bytes], Uint8Array.prototype)],
        ["retyped Uint16Array", Object.setPrototypeOf(new Uint16Array(length).fill(256), Uint8Array.prototype)],
        ["retyped DataView", Object.setPrototypeOf(new DataView(bytes.buffer), Uint8Array.prototype)],
        ["bytes under another prototype", Object.setPrototypeOf(bytes.slice(), Uint16Array.prototype)],
        ["proxy", new Proxy(bytes, {})],
      ];
    };
    for (const [label, value] of untyped(32)) {
      assert.throws(() => compileMessage(honestPlan(), payer, value as Uint8Array), (error: unknown) =>
        error instanceof MessageError && error.message === "recent blockhash must be a Uint8Array", label);
    }
    for (const [label, value] of untyped(3)) {
      for (const position of [0, 1] as const) {
        const plan = honestPlan();
        plan[position].data = value as Uint8Array;
        assert.throws(() => compileMessage(plan, payer, hashBytes()), (error: unknown) =>
          error instanceof MessageError && error.message === "instruction data must be a Uint8Array", label);
      }
    }
  });

  test("missing lists and entries raise TypeError", () => {
    // Array.from would turn several of these into an empty list and drop accounts silently.
    const missing: Array<[string, unknown]> = [
      ["undefined", undefined], ["null", null], ["object", {}], ["array-like", { length: 0 }],
      ["empty string", ""], ["set", new Set()], ["typed array", new Uint8Array()],
    ];
    for (const [label, value] of missing) {
      assert.throws(() => compileMessage(value as Instruction[], payer, hashBytes()), {
        name: "TypeError", message: "instructions must be an array",
      }, label);
      const plan = honestPlan();
      plan[1].keys = value as AccountMeta[];
      assert.throws(() => compileMessage(plan, payer, hashBytes()), {
        name: "TypeError", message: "instruction keys must be an array",
      }, label);
    }
    const gap = honestPlan();
    delete gap[1].keys[0];
    assert.throws(() => compileMessage(gap, payer, hashBytes()), TypeError);
    const hole: Instruction[] = honestPlan();
    delete hole[0];
    assert.throws(() => compileMessage(hole, payer, hashBytes()), TypeError);
  });
});

describe("compact lengths and the account limit", () => {
  test("every u16 has its shortest encoding and nothing else is accepted", () => {
    // The first mismatch is kept instead of 65,536 separate assertions.
    let wrong: string | undefined;
    for (let value = 0; value <= 0xffff && wrong === undefined; value += 1) {
      const digits: number[] = [];
      for (let rest = value; digits.length === 0 || rest > 0; rest = Math.floor(rest / 128)) digits.push(rest % 128);
      const expected = digits.map((digit, i) => (i < digits.length - 1 ? digit + 128 : digit));
      const actual = shortVec(value);
      if (actual.length !== expected.length || expected.some((byte, i) => actual[i] !== byte)) {
        wrong = `${value} gave ${[...actual].join(" ")}, expected ${expected.join(" ")}`;
      }
    }
    assert.equal(wrong, undefined);
    for (const value of [65_536, 65_537, 2 ** 31, 2 ** 32 + 1, Number.MAX_SAFE_INTEGER, Number.MAX_VALUE]) {
      assert.throws(() => shortVec(value), /shortvec values above 65535/, String(value));
    }
    const invalid: unknown[] = [-1, -128, -65_536, 0.5, 127.5, 16_383.5, NaN, Infinity, -Infinity, "128", 128n, [128], null, undefined];
    for (const value of invalid) {
      assert.throws(() => shortVec(value as number), /shortvec needs a non-negative integer/, String(value));
    }
  });

  test("data lengths and operand counts read back at every width", () => {
    for (const count of [0, 1, 127, 128, 129, 255, 256, 16_383, 16_384, 65_535]) {
      const data = Uint8Array.from({ length: count }, (_, i) => (i * 7 + 5) & 0xff);
      const keys = Array.from({ length: count }, (_, i) => meta(i % 3 === 0 ? writer : reader, false, i % 3 === 0));
      const [, trailing] = honestPlan();
      const read = readLegacy(compileMessage([{ programId: programA, keys, data }, trailing], payer, hashBytes()).bytes);
      const names = (indexes: number[]): Array<string | undefined> => indexes.map((index) => read.keys[index]);
      assert.equal(read.instructions.length, 2);
      assert.deepEqual(read.instructions[0]!.data, [...data], `data of ${count}`);
      assert.deepEqual(names(read.instructions[0]!.accounts), keys.map((entry) => entry.pubkey), `operands of ${count}`);
      // A wrong length would shift this instruction.
      assert.deepEqual(read.instructions[1]!.data, [9, 8]);
      assert.deepEqual(names(read.instructions[1]!.accounts), [reader, payer]);
    }
  });

  test("a table of more than 127 accounts is refused before an index can wrap", () => {
    const plan = (count: number, isSigner: boolean): Instruction[] => {
      // The payer and the program are two of the accounts.
      const keys = Array.from({ length: count - 2 }, (_, i) => {
        const bytes = new Uint8Array(32).fill(0xe1);
        bytes[0] = i & 0xff;
        bytes[1] = i >> 8;
        return meta(encodeBase58(bytes), isSigner, true);
      });
      return [{ programId: programA, keys, data: new Uint8Array() }];
    };
    for (const isSigner of [false, true]) {
      const full = compileMessage(plan(127, isSigner), payer, hashBytes());
      const read = readLegacy(full.bytes);
      assert.equal(read.keys.length, 127);
      assert.deepEqual(read.header, isSigner ? [126, 0, 1] : [1, 0, 1]);
      // 128 is the first two-byte key count. At 129 the signers alone would set the version bit.
      // From 257 the last index would wrap to zero, the payer.
      for (const count of [128, 129, 130, 256, 257, 300]) {
        assert.throws(() => compileMessage(plan(count, isSigner), payer, hashBytes()), (error: unknown) =>
          error instanceof MessageError && error.message === `a message lists at most 127 accounts, got ${count}`);
      }
    }
  });

  test("token metadata with an ordinary URI compiles, signs and fits the wire limit", () => {
    // Laid out like the LaunchLab launch data: eight tag bytes, decimals, then three length-prefixed texts.
    const text = (value: string): number[] => {
      const bytes = new TextEncoder().encode(value);
      return [bytes.length, 0, 0, 0, ...bytes];
    };
    const uri = "https://metadata.example.invalid/tokens/2026/12/synthetic-orchard-token/metadata.json";
    const data = Uint8Array.from([
      ...[81, 82, 83, 84, 85, 86, 87, 88], 6, ...text("Synthetic Orchard"), ...text("SYNTH"), ...text(uri), ...new Uint8Array(51).fill(3),
    ]);
    assert.ok(data.length > 127 && data.length < 256, `data is ${data.length} bytes`);
    const mintKey = keypairFromSeed(new Uint8Array(32).fill(62));
    const mint = encodeBase58(mintKey.publicKey);
    const keys = [meta(payer, true, true), meta(mint, true, true), meta(writer, false, true), meta(reader, false, false)];
    const message = compileMessage([{ programId: programA, keys, data }], payer, hashBytes());
    assert.equal(message.numRequiredSignatures, 2);
    const wire = assembleTransaction(message.bytes, [payerKey.sign(message.bytes), mintKey.sign(message.bytes)], 2);
    assert.ok(wire.length <= 1232);
    assert.deepEqual(detectTransactionVersion(wire), { version: "legacy", messageOffset: 129 });
    const read = readLegacy(wire.subarray(129));
    assert.deepEqual(read.keys.slice(0, 2), [payer, mint]);
    assert.deepEqual(decodeBase58(read.keys[0]!), payerKey.publicKey);
    assert.deepEqual(read.instructions, [{ program: 3, accounts: [0, 1, 2, 4], data: [...data] }]);
  });
});
