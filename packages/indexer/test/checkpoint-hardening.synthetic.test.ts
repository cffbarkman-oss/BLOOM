/**
 * Boundary tests for the checkpoint codec. Synthetic fixtures only: every signature is a short
 * made-up label such as "s-a", never chain data, and nothing here reads the network or the environment.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { describe, test } from "node:test";
import {
  CHECKPOINT_VERSION,
  CheckpointError,
  decodeCheckpoint,
  encodeCheckpoint,
  pendingAfter,
  type CheckpointErrorCode,
  type IndexerCheckpoint,
} from "../src/checkpoint.js";

const asCheckpoint = (value: unknown) => value as IndexerCheckpoint;

function refusedWith(code: CheckpointErrorCode, message?: RegExp) {
  return (error: unknown) => {
    assert.ok(error instanceof CheckpointError, "expected a CheckpointError, got " + String(error));
    assert.equal(error.code, code, error.message);
    if (message !== undefined) assert.match(error.message, message);
    return true;
  };
}

const sha256 = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");

/** Appends a sha256 field computed over `hashed` (by default the body itself), as the codec lays it out. */
function seal(body: string, hashed = body): string {
  return body.slice(0, -1) + ",\"sha256\":\"" + sha256(hashed) + "\"}";
}

const base: IndexerCheckpoint = { version: 1, slot: 7, signature: "s-b", slotSignatures: ["s-a", "s-b", "s-c"] };
const baseBody = "{\"version\":1,\"slot\":7,\"signature\":\"s-b\",\"slotSignatures\":[\"s-a\",\"s-b\",\"s-c\"]}";
const good = encodeCheckpoint(base);

/** An array that holds `values` at the given indices and nothing at the others. */
function holey(length: number, values: Record<number, string>): string[] {
  const out: string[] = [];
  out.length = length;
  for (const [index, value] of Object.entries(values)) out[Number(index)] = value;
  return out;
}

describe("encodeCheckpoint refuses values that are not checkpoint objects", () => {
  test("null and undefined are corrupt, not a raw TypeError", () => {
    assert.throws(() => encodeCheckpoint(asCheckpoint(null)), refusedWith("corrupt", /not an object/u));
    assert.throws(() => encodeCheckpoint(asCheckpoint(undefined)), refusedWith("corrupt", /not an object/u));
  });

  test("primitives, arrays and functions are corrupt", () => {
    const values: unknown[] = [0, 1, 42, Number.NaN, "s-a", good, true, 7n, Symbol("s-a"), [], [base], () => base];
    for (const value of values) {
      assert.throws(() => encodeCheckpoint(asCheckpoint(value)), refusedWith("corrupt", /not an object/u), typeof value);
    }
  });

  test("a missing or malformed version is corrupt", () => {
    const { version: _dropped, ...unversioned } = base;
    const versions: unknown[] = ["1", 1.5, Number.NaN, null, true, Number.MAX_SAFE_INTEGER + 1, Infinity];
    assert.throws(() => encodeCheckpoint(asCheckpoint(unversioned)), refusedWith("corrupt", /missing or invalid version/u));
    for (const version of versions) {
      assert.throws(() => encodeCheckpoint(asCheckpoint({ ...base, version })), refusedWith("corrupt", /missing or invalid version/u), String(version));
    }
  });

  test("another safe-integer version stays unsupported-version", () => {
    for (const version of [0, 2, -1, Number.MAX_SAFE_INTEGER]) {
      assert.throws(() => encodeCheckpoint(asCheckpoint({ ...base, version })), refusedWith("unsupported-version"), String(version));
    }
  });

  test("a checkpoint with a null prototype still encodes", () => {
    const bare = Object.assign(Object.create(null) as object, base);
    assert.equal(encodeCheckpoint(asCheckpoint(bare)), good);
  });
});

describe("sparse slotSignatures are refused", () => {
  test("a hole at the start, middle or end is named", () => {
    const cases: Array<[string[], number]> = [
      [holey(2, { 1: "s-b" }), 0],
      [holey(3, { 0: "s-a", 2: "s-b" }), 1],
      [holey(2, { 0: "s-b" }), 1],
    ];
    for (const [slotSignatures, hole] of cases) {
      assert.throws(
        () => encodeCheckpoint({ ...base, signature: "s-b", slotSignatures }),
        refusedWith("corrupt", new RegExp("sparse: index " + hole + " is a hole", "u")),
      );
    }
  });

  test("a hole is refused even when the prototype fills it", () => {
    const filler = Object.create(Array.prototype, { 0: { value: "s-a", enumerable: true } }) as string[];
    const slotSignatures = holey(2, { 1: "s-b" });
    Object.setPrototypeOf(slotSignatures, filler);
    assert.equal(slotSignatures[0], "s-a");
    assert.ok(0 in slotSignatures);
    assert.throws(() => encodeCheckpoint({ ...base, signature: "s-b", slotSignatures }), refusedWith("corrupt", /sparse/u));
  });

  test("a huge sparse length is refused at the first hole", () => {
    const slotSignatures = holey(2 ** 32 - 1, {});
    assert.throws(() => encodeCheckpoint({ ...base, slotSignatures }), refusedWith("corrupt", /index 0 is a hole/u));
  });

  test("a dense undefined element is an invalid signature, not a hole", () => {
    const slotSignatures = ["s-b", undefined] as unknown as string[];
    assert.throws(() => encodeCheckpoint({ ...base, slotSignatures }), refusedWith("corrupt", /invalid signature/u));
  });
});

describe("encoding writes exactly the values it checked", () => {
  test("an array toJSON cannot add an unprocessed signature", () => {
    const slotSignatures = Object.assign(["s-b"], { toJSON: () => ["s-b", "s-z"] });
    const text = encodeCheckpoint({ ...base, slotSignatures });
    const decoded = decodeCheckpoint(text);
    assert.deepEqual(decoded.slotSignatures, ["s-b"]);
    // A transaction the stored text would wrongly mark as processed must still be pending on resume.
    const later = pendingAfter({ kind: "after", checkpoint: decoded }, [{ slot: 7, signature: "s-z" }]);
    assert.deepEqual(later.map((tx) => tx.signature), ["s-z"]);
  });

  test("each field getter is read once, so a changing getter cannot slip through", () => {
    const reads = { version: 0, slot: 0, signature: 0, slotSignatures: 0 };
    const shifting = {
      get version() { reads.version += 1; return reads.version === 1 ? 1 : 2; },
      get slot() { reads.slot += 1; return reads.slot === 1 ? 7 : -1; },
      get signature() { reads.signature += 1; return reads.signature === 1 ? "s-b" : "s-z"; },
      get slotSignatures() { reads.slotSignatures += 1; return reads.slotSignatures === 1 ? ["s-a", "s-b", "s-c"] : ["s-z"]; },
    };
    assert.equal(encodeCheckpoint(asCheckpoint(shifting)), good);
    assert.deepEqual(reads, { version: 1, slot: 1, signature: 1, slotSignatures: 1 });
  });

  test("each slotSignatures element getter is read once", () => {
    let reads = 0;
    const slotSignatures = ["s-a", "s-b"];
    Object.defineProperty(slotSignatures, 1, {
      enumerable: true,
      get: () => { reads += 1; return reads === 1 ? "s-b" : "s-z"; },
    });
    const decoded = decodeCheckpoint(encodeCheckpoint({ ...base, signature: "s-a", slotSignatures }));
    assert.deepEqual(decoded.slotSignatures, ["s-a", "s-b"]);
    assert.equal(reads, 1);
  });

  test("extra fields are ignored and the input is left untouched", () => {
    const slotSignatures = ["s-a", "s-b", "s-c"];
    const input = { ...base, slotSignatures, extra: "ignored", sha256: "0".repeat(64) };
    assert.equal(encodeCheckpoint(input), good);
    assert.equal(Object.isFrozen(slotSignatures), false);
    assert.deepEqual(slotSignatures, ["s-a", "s-b", "s-c"]);
  });

  test("decoded signatures are a frozen copy", () => {
    const decoded = decodeCheckpoint(good);
    assert.ok(Object.isFrozen(decoded.slotSignatures));
    assert.throws(() => { (decoded.slotSignatures as string[]).push("s-z"); }, TypeError);
    assert.deepEqual(decodeCheckpoint(good).slotSignatures, ["s-a", "s-b", "s-c"]);
  });
});

describe("signature boundaries round trip exactly", () => {
  test("JSON-special and edge printable characters survive the codec", () => {
    const special = ["!", "a\"b", "a/b", "a\\b", "~", "x".repeat(128)].sort();
    const checkpoint: IndexerCheckpoint = { version: 1, slot: 0, signature: "a\\b", slotSignatures: special };
    assert.deepEqual(decodeCheckpoint(encodeCheckpoint(checkpoint)), checkpoint);
  });

  test("an out-of-range slotSignatures element is refused", () => {
    for (const bad of [" ", "\x7f", "s a", "x".repeat(129), "s-\u00e9", 1, null]) {
      const slotSignatures = ["s-b", bad].sort() as unknown as string[];
      assert.throws(() => encodeCheckpoint({ ...base, slotSignatures }), refusedWith("corrupt"), String(bad));
    }
  });
});

describe("decodeCheckpoint refuses damaged or tampered text", () => {
  test("values that are not text are corrupt", () => {
    const values: unknown[] = [null, undefined, 0, 7n, true, {}, [], base, new String(good), new TextEncoder().encode(good)];
    for (const value of values) {
      assert.throws(() => decodeCheckpoint(value), refusedWith("corrupt", /not text/u), String(value));
    }
  });

  test("malformed JSON is corrupt", () => {
    const texts = ["", "{", "NaN", "undefined", "'s-a'", "\uFEFF" + good, good.replace("}", ",}"), good + "x"];
    for (const text of texts) assert.throws(() => decodeCheckpoint(text), refusedWith("corrupt", /not valid JSON/u), text);
  });

  test("valid JSON that is not a record is corrupt", () => {
    for (const text of ["null", "1", "\"s-a\"", "true", "[]", "[" + good + "]"]) {
      assert.throws(() => decodeCheckpoint(text), refusedWith("corrupt", /not an object/u), text);
    }
  });

  test("a missing, extra or renamed key is corrupt", () => {
    const record = JSON.parse(good) as Record<string, unknown>;
    for (const key of Object.keys(record)) {
      const { [key]: _dropped, ...rest } = record;
      const why = key === "version" ? /missing or invalid version/u : /unexpected fields/u;
      assert.throws(() => decodeCheckpoint(JSON.stringify(rest)), refusedWith("corrupt", why), key);
    }
    for (const text of [good.replace("\"slot\"", "\"Slot\""), good.replace("{", "{\"extra\":null,")]) {
      assert.throws(() => decodeCheckpoint(text), refusedWith("corrupt", /unexpected fields/u), text);
    }
  });

  test("a wrong digest of any shape is a checksum mismatch", () => {
    const digest = sha256(baseBody);
    const other = encodeCheckpoint({ ...base, slot: 8 });
    const wrong = [
      digest.toUpperCase(),
      digest.slice(1),
      digest + "0",
      "",
      sha256(""),
      sha256(baseBody + "\n"),
      sha256(good),
      JSON.parse(other).sha256 as string,
    ];
    assert.equal(good, seal(baseBody));
    for (const sha of wrong) {
      const text = baseBody.slice(0, -1) + ",\"sha256\":\"" + sha + "\"}";
      assert.throws(() => decodeCheckpoint(text), refusedWith("corrupt", /checksum mismatch/u), sha);
    }
    for (const sha of ["0", "null", "[]", "{}"]) {
      const text = baseBody.slice(0, -1) + ",\"sha256\":" + sha + "}";
      assert.throws(() => decodeCheckpoint(text), refusedWith("corrupt", /checksum mismatch/u), sha);
    }
  });

  test("flipping any one digest character is a checksum mismatch", () => {
    const at = good.length - 66;
    assert.equal(good.slice(at, at + 64), sha256(baseBody));
    for (let i = at; i < at + 64; i += 1) {
      const flipped = good.slice(0, i) + (good[i] === "0" ? "1" : "0") + good.slice(i + 1);
      assert.throws(() => decodeCheckpoint(flipped), refusedWith("corrupt", /checksum mismatch/u), String(i));
    }
  });
});

describe("a rehashed record is still checked field by field", () => {
  const rehashed = (fields: Record<string, unknown>) =>
    seal(JSON.stringify({ version: 1, slot: 7, signature: "s-b", slotSignatures: ["s-a", "s-b", "s-c"], ...fields }));

  test("the rehash helper reproduces a valid record", () => {
    assert.equal(rehashed({}), good);
    assert.deepEqual(decodeCheckpoint(rehashed({})), base);
  });

  test("unsorted, duplicate or foreign signatures are refused despite a matching digest", () => {
    const cases: Array<[Record<string, unknown>, RegExp]> = [
      [{ slotSignatures: ["s-b", "s-a", "s-c"] }, /not sorted and unique/u],
      [{ slotSignatures: ["s-a", "s-b", "s-b"] }, /not sorted and unique/u],
      [{ slotSignatures: ["s-a", "s-c"] }, /does not contain signature/u],
      [{ slotSignatures: [] }, /not a nonempty array/u],
      [{ slotSignatures: "s-b" }, /not a nonempty array/u],
      [{ slotSignatures: { 0: "s-b", length: 1 } }, /not a nonempty array/u],
      [{ slotSignatures: ["s-a", null, "s-c"] }, /invalid signature/u],
      [{ slotSignatures: ["s-a", "s b"] }, /invalid signature/u],
      [{ signature: "x".repeat(129) }, /signature is not/u],
      [{ slot: -1 }, /slot is not/u],
      [{ slot: 7.5 }, /slot is not/u],
      [{ slot: "7" }, /slot is not/u],
      [{ slot: Number.MAX_SAFE_INTEGER + 1 }, /slot is not/u],
    ];
    for (const [fields, why] of cases) {
      assert.throws(() => decodeCheckpoint(rehashed(fields)), refusedWith("corrupt", why), JSON.stringify(fields));
    }
  });

  test("a correctly hashed but non-canonical layout is refused", () => {
    const texts = [
      seal(baseBody.replace("\"slot\":7", "\"slot\":7.0"), baseBody),
      seal(baseBody.replace("\"slot\":7", "\"slot\":0.7e1"), baseBody),
      seal(baseBody.replace("\"version\":1", "\"version\":1.0"), baseBody),
      seal(baseBody.replace("\"signature\":\"s-b\"", "\"signature\":\"s-\\u0062\""), baseBody),
      seal(baseBody.replace("\"slot\":7", "\"slot\":7,\"slot\":7"), baseBody),
      seal(baseBody.replace("\"slot\":7", "\"slot\": 7"), baseBody),
      seal("{\"version\":1,\"slot\":-0,\"signature\":\"s-b\",\"slotSignatures\":[\"s-a\",\"s-b\",\"s-c\"]}",
        baseBody.replace("\"slot\":7", "\"slot\":0")),
    ];
    for (const text of texts) {
      assert.notEqual(text, good);
      assert.throws(() => decodeCheckpoint(text), refusedWith("corrupt", /not in canonical form/u), text);
    }
  });
});

describe("versions are classified before anything else is trusted", () => {
  test("another safe-integer version is unsupported, whatever the rest holds", () => {
    for (const version of [0, 2, -1, Number.MAX_SAFE_INTEGER]) {
      const sealed = seal(baseBody.replace("\"version\":1", "\"version\":" + version));
      assert.throws(() => decodeCheckpoint(sealed), refusedWith("unsupported-version", new RegExp("version " + version + " ", "u")));
      assert.throws(() => decodeCheckpoint("{\"version\":" + version + "}"), refusedWith("unsupported-version"));
    }
  });

  test("a malformed version is corrupt", () => {
    for (const version of ["\"1\"", "1.5", "null", "true", "9007199254740992", "1e400", "[1]"]) {
      const text = seal(baseBody.replace("\"version\":1", "\"version\":" + version));
      assert.throws(() => decodeCheckpoint(text), refusedWith("corrupt", /missing or invalid version/u), version);
    }
  });

  test("the current version constant is the one written", () => {
    assert.equal(CHECKPOINT_VERSION, 1);
    assert.ok(good.startsWith("{\"version\":" + CHECKPOINT_VERSION + ","));
  });
});

describe("no single-character change to a stored record is accepted", () => {
  test("every substitution, deletion and insertion is refused with a CheckpointError", () => {
    const replacements = ["0", "1", "2", "9", "a", "f", "\"", ",", ":", "}", "]", " ", "\\", "-"];
    const variants = new Set<string>();
    for (let i = 0; i <= good.length; i += 1) {
      if (i < good.length) variants.add(good.slice(0, i) + good.slice(i + 1));
      for (const c of replacements) {
        variants.add(good.slice(0, i) + c + good.slice(i));
        if (i < good.length) variants.add(good.slice(0, i) + c + good.slice(i + 1));
      }
    }
    variants.delete(good);
    assert.ok(variants.size > 4000, String(variants.size));
    const codes = { corrupt: 0, "unsupported-version": 0 } as Record<string, number>;
    for (const text of variants) {
      assert.throws(() => decodeCheckpoint(text), (error: unknown) => {
        assert.ok(error instanceof CheckpointError, text + " threw " + String(error));
        assert.ok(error.code === "corrupt" || error.code === "unsupported-version", text + " " + error.code);
        codes[error.code]! += 1;
        return true;
      });
    }
    // Only edits of the version digit can name another version; everything else is corrupt.
    assert.ok(codes["unsupported-version"]! > 0 && codes["unsupported-version"]! < 40, JSON.stringify(codes));
  });
});
