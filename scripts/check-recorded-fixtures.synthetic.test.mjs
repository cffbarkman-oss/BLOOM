/**
 * Tests the guards that check-recorded-fixtures.mjs exports. Every record here is invented,
 * and nothing opens a socket. The "recorded fixture selftests" gate runs this file through
 * its import in recorded-corpus.synthetic.test.mjs.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { encodeBase58 } from "../packages/solana/dist/src/base58.js";
import {
  canonicalJson, captureProfileFor, captureSourceHost, fixtureDigest, isAddress, isSignature, isSourceHost,
  maxFileBytes, readFixtureJson, recordedManifestFilename, sha256, validateClosedSchema, validateRecordedFixture,
} from "./check-recorded-fixtures.mjs";

const v2Schema = JSON.parse(readFileSync(new URL("../docs/fixtures/recorded-tx.v2.schema.json", import.meta.url), "utf8"));
const nodeDigest = bytes => "sha256:" + createHash("sha256").update(bytes).digest("hex");
const address = fill => encodeBase58(Buffer.alloc(32, fill));
const refuses = (run, message) => assert.throws(run, error => {
  // The whole message is compared, so a refusal cannot echo the refused value.
  assert.equal(error.message, message);
  return true;
});

/** An invented v2 record with every optional part present, so sweeps reach all of the schema. */
function record() {
  const instruction = (fill, parsed) => ({
    programId: address(fill), accounts: parsed ? null : [address(31), address(32)],
    dataSha256: parsed ? null : sha256("invented instruction data"), parsedType: parsed ? "transfer" : null,
    stackHeight: parsed ? null : 1,
  });
  const balance = amount => ({
    tokenAccount: address(41), mint: address(42), tokenProgramId: address(43), decimals: 6, amount,
  });
  const value = {
    schemaVersion: 2,
    recorded: true,
    synthetic: false,
    cluster: "devnet",
    captureProfile: "devnet-read-only",
    signature: encodeBase58(Buffer.alloc(64, 7)),
    slot: "340282366920938463463374607431768211455",
    blockTime: "1764896523",
    programId: address(21),
    programIds: [address(21), address(22)],
    preTokenBalances: [balance("1000")],
    postTokenBalances: [balance("999")],
    providerIntegers: null,
    outerInstructions: [instruction(21, false), instruction(22, true)],
    innerInstructions: [{ index: 0, instructions: [instruction(22, false)] }],
    logMessages: ["Program log: first", "Program log: second"],
    rawAccountDataHashes: null,
    source: "Solana JSON-RPC getTransaction",
    licenceNote: "Public chain data; no program source or signed transaction bytes retained.",
    capturedAt: "2026-12-05T01:02:03.000Z",
    sourceHost: "api.devnet.solana.com",
    provenance: {
      method: "getTransaction",
      encodings: ["jsonParsed", "base64"],
      commitment: "finalized",
      transactionSha256: sha256("invented transaction bytes"),
      fixtureSha256: "",
    },
  };
  value.provenance.fixtureSha256 = fixtureDigest(value);
  return value;
}

/** Every node of a JSON value as a key path, the root (an empty path) first. */
function nodePaths(value, path = []) {
  const children = value !== null && typeof value === "object" ? Object.keys(value) : [];
  return [path, ...children.flatMap(key => nodePaths(value[key], [...path, key]))];
}
const at = (value, path) => path.reduce((node, key) => node[key], value);
const label = (value, path) => path.reduce(({ node, text }, key) => ({
  node: node[key], text: text + (Array.isArray(node) ? "[" + key + "]" : "." + key),
}), { node: value, text: "$" }).text;
/** Applies `change` to the parent of one node in a fresh record, then returns that record. */
function changed(path, change) {
  const value = record();
  change(at(value, path.slice(0, -1)), path.at(-1));
  return value;
}
const reversedKeys = value => Array.isArray(value) ? value.map(reversedKeys)
  : value !== null && typeof value === "object"
    ? Object.fromEntries(Object.entries(value).reverse().map(([key, entry]) => [key, reversedKeys(entry)])) : value;

test("canonical JSON ignores key insertion order at every depth", () => {
  const expected = '{"10":"x","9":"y","Z":null,"a":{"b":[{"c":1,"d":2}],"e":true},"é":-3}';
  const first = { a: { b: [{ c: 1, d: 2 }], e: true }, "é": -3, 9: "y", Z: null, 10: "x" };
  const second = { "é": -3, Z: null, a: { e: true, b: [{ d: 2, c: 1 }] }, 10: "x", 9: "y" };
  // Keys sort by UTF-16 code unit, so "10" is before "9" and "Z" is before "a".
  assert.equal(canonicalJson(first), expected);
  assert.equal(canonicalJson(second), expected);
  const full = record();
  assert.notEqual(JSON.stringify(reversedKeys(full)), JSON.stringify(full));
  assert.equal(canonicalJson(reversedKeys(full)), canonicalJson(full));
  assert.deepEqual(JSON.parse(canonicalJson(full)), full);
});

test("canonical JSON keeps array order and exact scalars", () => {
  assert.equal(canonicalJson([3, 1, 2]), "[3,1,2]");
  assert.equal(canonicalJson([1, 2, 3]), "[1,2,3]");
  assert.equal(canonicalJson([["b"], ["a"], [], {}]), '[["b"],["a"],[],{}]');
  assert.equal(canonicalJson({ list: ["b", "a", null] }), '{"list":["b","a",null]}');
  for (const [value, text] of [
    [null, "null"], [true, "true"], [false, "false"], [0, "0"], [1.5, "1.5"], ["", '""'],
    ['q"\\\n', '"q\\"\\\\\\n"'], [Number.MAX_SAFE_INTEGER, "9007199254740991"],
  ]) assert.equal(canonicalJson(value), text);
  // A key and a value that need escaping, and a key that would set a prototype if it were assigned.
  assert.equal(canonicalJson({ 'a"': "\u0000" }), '{"a\\"":"\\u0000"}');
  assert.equal(canonicalJson(JSON.parse('{"__proto__":1,"a":2}')), '{"__proto__":1,"a":2}');
});

test("canonical JSON refuses values that JSON would drop or rewrite", () => {
  class Row { a = 1; }
  const refused = [
    undefined, NaN, Infinity, -Infinity, -0, 1n, Symbol("x"), () => 1, new Date(0), new Map([["a", 1]]),
    new Row(), Object.create(null), new String("x"), Buffer.from("x"),
  ];
  for (const value of refused) {
    for (const wrapped of [value, [value], { key: value }, { key: [1, { deep: value }] }]) {
      refuses(() => canonicalJson(wrapped), "$: unsupported canonical JSON value");
    }
  }
});

test("sha256 gives the published vectors and agrees with node:crypto", () => {
  // FIPS 180-4 example vectors for the empty message and for "abc".
  assert.equal(sha256(""), "sha256:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
  assert.equal(sha256("abc"), "sha256:ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  const seen = new Set();
  for (const text of ["", "a", "A", "a\n", "é", "e\u0301", "\u{1F415}", "x".repeat(100_000)]) {
    const digest = sha256(text);
    assert.match(digest, /^sha256:[0-9a-f]{64}$/u);
    assert.equal(digest, nodeDigest(text));
    assert.equal(sha256(text), digest);
    assert.equal(sha256(Buffer.from(text, "utf8")), digest);
    assert.equal(sha256(new Uint8Array(Buffer.from(text, "utf8"))), digest);
    seen.add(digest);
  }
  assert.equal(seen.size, 8);
});

test("fixture digest covers the canonical record without its own field", () => {
  const small = { b: [2, 1], a: "x", provenance: { method: "m", fixtureSha256: "ignored", encodings: [] } };
  const expected = nodeDigest('{"a":"x","b":[2,1],"provenance":{"encodings":[],"method":"m"}}');
  assert.equal(fixtureDigest(small), expected);
  assert.equal(small.provenance.fixtureSha256, "ignored");

  const { fixtureSha256: _omitted, ...provenance } = small.provenance;
  assert.equal(fixtureDigest({ ...small, provenance }), expected);
  // Only that one field is exempt: the same name anywhere else is part of the digest.
  assert.notEqual(fixtureDigest({ ...small, fixtureSha256: "ignored" }), expected);

  const full = record();
  assert.match(fixtureDigest(full), /^sha256:[0-9a-f]{64}$/u);
  assert.equal(fixtureDigest(reversedKeys(full)), fixtureDigest(full));
  assert.equal(full.provenance.fixtureSha256, fixtureDigest(full));
});

test("fixture digest changes on every single-field mutation", () => {
  const original = record();
  const base = fixtureDigest(original);
  const digests = new Set([base]);
  let mutations = 0;
  const differs = (value, what) => {
    mutations++;
    digests.add(fixtureDigest(value));
    assert.equal(digests.size, mutations + 1, what + " did not give a new digest");
  };
  for (const path of nodePaths(original).slice(1)) {
    const name = label(original, path);
    const node = at(original, path);
    if (name === "$.provenance.fixtureSha256") {
      assert.equal(fixtureDigest(changed(path, (parent, key) => { parent[key] = "other"; })), base);
      continue;
    }
    // fixtureDigest destructures provenance, so that object is only changed from inside.
    if (name !== "$.provenance") differs(changed(path, (parent, key) => { parent[key] = "mutated"; }), name);
    if (node !== null && typeof node === "object") {
      if (!Array.isArray(node)) differs(changed([...path, "extra"], (parent, key) => { parent[key] = 1; }), name + " extra");
      else if (node.length > 1) differs(changed([...path, 0], parent => { parent.reverse(); }), name + " order");
    }
  }
  // 70 nodes under the root, less the digest field and provenance itself, then 7 added keys and 6 reversed arrays.
  assert.equal(mutations, 70 - 2 + 7 + 6);
});

test("addresses are accepted only at exactly 32 decoded bytes", () => {
  // "1" is a zero byte and "z" is the top digit. The lengths below need no encoder:
  // 58^43 - 1 fits in 32 bytes and 58^44 - 1 does not.
  assert.equal(isAddress("1".repeat(32)), true);
  assert.equal(isAddress("z".repeat(43)), true);
  assert.equal(isAddress("z".repeat(44)), false);
  assert.equal(isAddress("1".repeat(31)), false);
  assert.equal(isAddress("1".repeat(33)), false);
  // 32 characters are inside the text limits but hold 24 bytes.
  assert.equal(isAddress("z".repeat(32)), false);

  const top = encodeBase58(Buffer.alloc(32, 255));
  const next = encodeBase58(Buffer.concat([Buffer.of(1), Buffer.alloc(32)]));
  assert.deepEqual([top.length, next.length], [44, 44]);
  assert.equal(isAddress(top), true);
  assert.equal(isAddress(next), false);
  for (const bytes of [0, 1, 31, 33, 64]) assert.equal(isAddress(encodeBase58(Buffer.alloc(bytes, 9))), false, bytes + " bytes");
});

test("signatures are accepted only at exactly 64 decoded bytes", () => {
  assert.equal(isSignature("1".repeat(64)), true);
  assert.equal(isSignature("z".repeat(87)), true);
  assert.equal(isSignature("z".repeat(88)), false);
  assert.equal(isSignature("1".repeat(63)), false);
  assert.equal(isSignature("1".repeat(65)), false);
  assert.equal(isSignature("z".repeat(64)), false);

  const top = encodeBase58(Buffer.alloc(64, 255));
  const next = encodeBase58(Buffer.concat([Buffer.of(1), Buffer.alloc(64)]));
  assert.deepEqual([top.length, next.length], [88, 88]);
  assert.equal(isSignature(top), true);
  assert.equal(isSignature(next), false);
  for (const bytes of [0, 1, 32, 63, 65]) assert.equal(isSignature(encodeBase58(Buffer.alloc(bytes, 9))), false, bytes + " bytes");
});

for (const [name, accepts, valid] of [
  ["address", isAddress, "z".repeat(43)],
  ["signature", isSignature, "z".repeat(87)],
]) {
  test(name + " check refuses text outside the base58 alphabet and non-strings", () => {
    assert.equal(accepts(valid), true);
    const refused = ["0", "O", "I", "l", " ", "\n", "+", "/", "-", "_", "\u0000", "\u0437", "\uFF11"];
    for (const character of refused) {
      const code = "character " + character.codePointAt(0);
      assert.equal(accepts(character + valid.slice(1)), false, code + " first");
      assert.equal(accepts(valid.slice(0, 20) + character + valid.slice(21)), false, code + " inside");
      assert.equal(accepts(valid.slice(1) + character), false, code + " last");
      // One more character than the valid text is still within the length limit.
      assert.equal(accepts(valid + character), false, code + " appended");
    }
    for (const value of [
      "", undefined, null, 0, 1n, true, {}, [], [valid], new String(valid), Buffer.alloc(32, 1),
      { length: valid.length, toString: () => valid }, valid + valid,
    ]) assert.equal(accepts(value), false);
  });
}

test("closed schema accepts a full v2 record under the published schema", () => {
  assert.equal(validateClosedSchema(record(), v2Schema), undefined);
  assert.equal(validateRecordedFixture(record()), undefined);
});

test("closed schema refuses unknown and missing fields in every v2 object", () => {
  const original = record();
  let objects = 0;
  let fields = 0;
  for (const path of nodePaths(original)) {
    const node = at(original, path);
    if (node === null || typeof node !== "object" || Array.isArray(node)) continue;
    objects++;
    const name = label(original, path);
    // An own "__proto__" or "toString" is an ordinary unknown field, not an inherited one.
    for (const extra of ["extra", "toString", "__proto__"]) {
      const value = record();
      Object.defineProperty(at(value, path), extra, { value: null, enumerable: true });
      refuses(() => validateClosedSchema(value, v2Schema), name + ": unexpected field");
    }
    for (const key of Object.keys(node)) {
      fields++;
      const value = changed([...path, key], (parent, last) => { delete parent[last]; });
      refuses(() => validateClosedSchema(value, v2Schema), name + "." + key + ": required field");
    }
  }
  // The root, provenance, two balances, two outer instructions, one group and its instruction.
  assert.equal(objects, 8);
  assert.equal(fields, 22 + 5 + 2 * 5 + 3 * 5 + 2);
});

test("closed schema refuses the wrong type at every v2 field", () => {
  const original = record();
  const samples = { null: null, boolean: true, integer: 1, string: "x", array: [], object: {} };
  // Types each nullable field also takes; every other field takes only the type it has here.
  const nullable = /\.(?:blockTime|preTokenBalances|postTokenBalances|innerInstructions|logMessages|accounts|dataSha256|parsedType|stackHeight)$/u;
  const present = { accounts: "array", dataSha256: "string", parsedType: "string", stackHeight: "integer" };
  // These rules carry a const or an enum, which is compared before the type.
  const fixed = /^\$\.(?:schemaVersion|recorded|synthetic|source|licenceNote|provenance\.(?:method|encodings|commitment))$/u;
  const listed = /^\$\.(?:cluster|captureProfile|provenance\.encodings\[\d\])$/u;
  const typeOf = node => node === null ? "null" : Array.isArray(node) ? "array" : typeof node === "number" ? "integer" : typeof node;
  let refusals = 0;
  for (const path of nodePaths(original)) {
    const name = label(original, path);
    const allowed = new Set([typeOf(at(original, path))]);
    if (nullable.test(name)) allowed.add("null").add(present[path.at(-1)] ?? typeOf(at(original, path)));
    for (const [type, sample] of Object.entries(samples)) {
      if (allowed.has(type)) continue;
      refusals++;
      const value = path.length === 0 ? sample : changed(path, (parent, key) => { parent[key] = sample; });
      const inConst = name.startsWith("$.provenance.encodings");
      const where = inConst ? "$.provenance.encodings" : name;
      const reason = inConst || fixed.test(name) ? "wrong constant" : listed.test(name) ? "undeclared value" : "wrong type";
      refuses(() => validateClosedSchema(value, v2Schema), where + ": " + reason);
    }
  }
  // 71 nodes with the root, 5 other types each, less the 17 nullable fields that also take one of them.
  assert.equal(refusals, 71 * 5 - 17);
});

const closed = (properties, required = Object.keys(properties)) =>
  ({ type: "object", additionalProperties: false, required, properties });

test("closed schema tells primitives, arrays and objects apart", () => {
  const samples = { null: null, boolean: false, integer: 0, string: "", array: [], object: {} };
  const rules = {
    null: { type: "null" }, boolean: { type: "boolean" }, integer: { type: "integer" }, string: { type: "string" },
    array: { type: "array", items: { type: "null" } }, object: closed({}),
  };
  for (const [declared, rule] of Object.entries(rules)) {
    for (const [actual, sample] of Object.entries(samples)) {
      const check = () => validateClosedSchema({ field: sample }, closed({ field: rule }));
      if (declared === actual) assert.equal(check(), undefined);
      else refuses(check, "$.field: wrong type");
    }
    // Values that JSON cannot hold match no declared type.
    for (const value of [undefined, 1n, Symbol("x"), () => 1]) {
      refuses(() => validateClosedSchema(value, rule), "$: wrong type");
    }
  }
  const either = { type: ["integer", "null"] };
  assert.equal(validateClosedSchema(null, either), undefined);
  assert.equal(validateClosedSchema(7, either), undefined);
  refuses(() => validateClosedSchema("7", either), "$: wrong type");
});

test("closed schema holds integers, strings and arrays to their exact limits", () => {
  const integer = { type: "integer", minimum: -1, maximum: 3 };
  for (const value of [-1, 0, 3]) assert.equal(validateClosedSchema(value, integer), undefined);
  for (const value of [-2, 4, 1.5, -0, NaN, Infinity]) refuses(() => validateClosedSchema(value, integer), "$: invalid integer");
  assert.equal(validateClosedSchema(Number.MAX_SAFE_INTEGER, { type: "integer" }), undefined);
  refuses(() => validateClosedSchema(2 ** 53, { type: "integer" }), "$: invalid integer");

  const string = { type: "string", minLength: 2, maxLength: 3, pattern: "^[a-c]*(?![\\s\\S])" };
  for (const value of ["ab", "abc"]) assert.equal(validateClosedSchema(value, string), undefined);
  for (const value of ["a", "abca", "abd", "ab\n"]) refuses(() => validateClosedSchema(value, string), "$: invalid string");

  const array = { type: "array", minItems: 1, maxItems: 2, items: { type: "integer" } };
  for (const value of [[1], [1, 2]]) assert.equal(validateClosedSchema(value, array), undefined);
  for (const value of [[], [1, 2, 3]]) refuses(() => validateClosedSchema(value, array), "$: invalid array length");
  refuses(() => validateClosedSchema([1, "2"], array), "$[1]: wrong type");
  refuses(() => validateClosedSchema([, 1], array), "$: sparse array");

  const constant = { type: "array", const: [1, { a: 1, b: 2 }], items: { type: "integer" } };
  refuses(() => validateClosedSchema([{ a: 1, b: 2 }, 1], constant), "$: wrong constant");
  assert.equal(validateClosedSchema(1, { type: "integer", const: 1, enum: [1, 2] }), undefined);
  refuses(() => validateClosedSchema(2, { type: "integer", const: 1 }), "$: wrong constant");
  refuses(() => validateClosedSchema(3, { type: "integer", enum: [1, 2] }), "$: undeclared value");
  refuses(() => validateClosedSchema("1", { type: "integer", enum: [1, 2] }), "$: undeclared value");
});

test("closed schema takes plain objects only and requires a closed rule", () => {
  const rule = closed({ a: { type: "integer" }, b: { type: "integer" } }, ["a"]);
  assert.equal(validateClosedSchema({ a: 1 }, rule), undefined);
  assert.equal(validateClosedSchema({ b: 2, a: 1 }, rule), undefined);
  refuses(() => validateClosedSchema({ b: 2 }, rule), "$.a: required field");
  // Every object inherits toString; only an own field meets the requirement.
  refuses(() => validateClosedSchema({}, closed({ toString: { type: "null" } })), "$.toString: required field");
  // An optional field is still checked when it is there.
  refuses(() => validateClosedSchema({ a: 1, b: undefined }, rule), "$.b: wrong type");

  class Row { a = 1; }
  for (const value of [new Row(), Object.assign(Object.create(null), { a: 1 }), Object.create({ a: 1 }), new Date(0)]) {
    refuses(() => validateClosedSchema(value, rule), "$: expected closed plain object");
  }
  for (const additionalProperties of [undefined, true, {}, null]) {
    refuses(() => validateClosedSchema({ a: 1 }, { ...rule, additionalProperties }), "$: expected closed plain object");
  }
});

test("closed schema fails closed on constructs it does not know", () => {
  for (const keyword of ["oneOf", "format", "patternProperties", "not", "$dynamicRef"]) {
    refuses(() => validateClosedSchema(1, { type: "integer", [keyword]: [] }), "$: unsupported v2 schema keyword");
    // The keyword is refused where it stands, also below the root.
    refuses(() => validateClosedSchema({ a: 1 }, closed({ a: { type: "integer", [keyword]: [] } })), "$: unsupported v2 schema keyword");
  }
  refuses(() => validateClosedSchema(1, {}), "$: wrong type");
  refuses(() => validateClosedSchema(1, { type: "number" }), "$: wrong type");

  const $defs = { count: { type: "integer", minimum: 1 } };
  const using = rule => ({ ...closed({ a: rule }), $defs });
  assert.equal(validateClosedSchema({ a: 1 }, using({ $ref: "#/$defs/count" })), undefined);
  refuses(() => validateClosedSchema({ a: 0 }, using({ $ref: "#/$defs/count" })), "$.a: invalid integer");
  // A reference inside a definition still resolves in the declared schema, not in v2.
  const nested = { ...closed({ a: { $ref: "#/$defs/list" } }), $defs: { ...$defs, list: { type: "array", items: { $ref: "#/$defs/count" } } } };
  assert.equal(validateClosedSchema({ a: [1, 2] }, nested), undefined);
  refuses(() => validateClosedSchema({ a: [1, 0] }, nested), "$.a[1]: invalid integer");
  for (const rule of [
    { $ref: "#/$defs/missing" }, { $ref: "#/$defs/constructor" }, { $ref: "#/$defs/count/minimum" }, { $ref: "#/$defs/count\n" },
    { $ref: "count" }, { $ref: "" }, { $ref: "recorded-tx.v1.schema.json" }, { $ref: "file:///recorded-tx.v2.schema.json" },
    { $ref: "#/$defs/count", description: "a sibling keyword" },
    { $ref: "recorded-tx.v2.schema.json", description: "a sibling keyword" },
  ]) refuses(() => validateClosedSchema({ a: 1 }, using(rule)), "$: unsupported v2 schema reference");
  refuses(() => validateClosedSchema({ a: 1 }, closed({ a: { $ref: "#/$defs/count" } })), "$: unsupported v2 schema reference");
});

test("closed schema resolves the one allowed envelope reference against v2", () => {
  // The definition named "address" here must not replace the one inside the v2 document.
  const wrapper = { ...closed({ fixture: { $ref: "recorded-tx.v2.schema.json" } }), $defs: { address: { type: "null" } } };
  assert.equal(validateClosedSchema({ fixture: record() }, wrapper), undefined);
  const extra = { fixture: { ...record(), extra: 1 } };
  refuses(() => validateClosedSchema(extra, wrapper), "$.fixture: unexpected field");
  const open = changed(["provenance", "commitment"], (parent, key) => { parent[key] = "processed"; });
  refuses(() => validateClosedSchema({ fixture: open }, wrapper), "$.fixture.provenance.commitment: wrong constant");
});

const lanes = [
  ["devnet", "api.devnet.solana.com", "devnet-read-only"],
  ["mainnet-beta", "api.mainnet-beta.solana.com", "mainnet-read-only"],
];
const unknownClusters = [
  "", "mainnet", "testnet", "localnet", "localhost", "Devnet", "DEVNET", "devnet ", " devnet", "devnet\n", "devnet\u0000",
  "mainnet-beta.", "devnet,mainnet-beta", "constructor", "__proto__", "toString", undefined, null, 0, 1n, true, {},
  ["devnet"], new String("devnet"), { toString: () => "devnet" },
];

test("capture host and profile are fixed for exactly the clusters in the v2 schema", () => {
  assert.deepEqual(v2Schema.properties.cluster.enum, lanes.map(([cluster]) => cluster));
  assert.deepEqual(v2Schema.properties.captureProfile.enum, lanes.map(([, , profile]) => profile));
  for (const [cluster, host, profile] of lanes) {
    for (let call = 0; call < 2; call++) {
      assert.equal(captureSourceHost(cluster), host);
      assert.equal(captureProfileFor(cluster), profile);
    }
  }
  for (const cluster of unknownClusters) {
    assert.equal(captureSourceHost(cluster), null);
    assert.equal(captureProfileFor(cluster), null);
  }
  assert.equal(captureSourceHost(), null);
  assert.equal(captureProfileFor(), null);
});

test("a source host matches only its own cluster, and an unknown cluster matches none", () => {
  for (const [cluster, host] of lanes) {
    for (const [other, otherHost] of lanes) assert.equal(isSourceHost(otherHost, cluster), other === cluster);
    for (const value of [host.toUpperCase(), host + ".", "https://" + host, host + ":443", "x." + host, "", null, undefined, [host]]) {
      assert.equal(isSourceHost(value, cluster), false);
    }
  }
  // The unknown-cluster host is null, so a null host must not count as equal to it.
  for (const cluster of unknownClusters) {
    for (const value of [null, undefined, "", "null", ...lanes.map(([, host]) => host)]) assert.equal(isSourceHost(value, cluster), false);
  }
});

test("a record passes only when cluster, host and profile agree", () => {
  let accepted = 0;
  for (const [cluster] of lanes) {
    for (const [hostLane, sourceHost] of lanes) {
      for (const [profileLane, , captureProfile] of lanes) {
        const value = { ...record(), cluster, sourceHost, captureProfile };
        // The digest is correct, so only the lane check can refuse this record.
        value.provenance.fixtureSha256 = fixtureDigest(value);
        const check = () => validateRecordedFixture(value);
        if (hostLane !== cluster) refuses(check, "$.sourceHost: invalid pinned public host or cluster");
        else if (profileLane !== cluster) refuses(check, "$.captureProfile: capture profile does not match cluster");
        else {
          assert.equal(check(), undefined);
          accepted++;
        }
      }
    }
  }
  assert.equal(accepted, 2);
  const stale = { ...record(), slot: "1" };
  refuses(() => validateRecordedFixture(stale), "$.provenance.fixtureSha256: integrity mismatch");
});

test("fixture files are read up to exactly 8 MiB", t => {
  assert.equal(maxFileBytes, 8_388_608);
  assert.equal(recordedManifestFilename, "manifest.recorded.json");
  const directory = mkdtempSync(join(tmpdir(), "bark-recorded-fixture-size-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const path = join(directory, "size.recorded.json");
  writeFileSync(path, '{"a":1}'.padEnd(maxFileBytes));
  assert.deepEqual(readFixtureJson(path), { a: 1 });
  writeFileSync(path, '{"a":1}'.padEnd(maxFileBytes + 1));
  refuses(() => readFixtureJson(path), "$: unreadable or nonregular fixture file");
});
