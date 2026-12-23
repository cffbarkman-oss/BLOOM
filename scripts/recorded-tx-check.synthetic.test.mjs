import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { check, main, unique, validate } from "./recorded-tx-check.mjs";

// Every value here is invented. Nothing is a capture, a real address or a provider result.
const script = fileURLToPath(new URL("recorded-tx-check.mjs", import.meta.url));
const example = fileURLToPath(new URL("../docs/fixtures/recorded-tx.synthetic.json", import.meta.url));
const schemaFile = fileURLToPath(new URL("../docs/fixtures/recorded-tx.schema.json", import.meta.url));
const committedSchema = JSON.parse(readFileSync(schemaFile, "utf8"));
const accepted = file => basename(file) + ": valid synthetic fixture shape (not parity)";

const balance = (tokenAccount, amount) => ({
  tokenAccount, mint: "invented-mint", tokenProgramId: "invented-token-program", decimals: 9, amount,
});
const fixture = () => ({
  schemaVersion: 1,
  synthetic: true,
  programId: "invented-program",
  slot: "0",
  preTokenBalances: [balance("invented-a", "18446744073709551616"), balance("invented-b", "0")],
  postTokenBalances: [balance("invented-a", "18446744073709551615"), balance("invented-b", "1")],
  providerIntegers: [{ name: "invented.before", value: "0" }, { name: "invented.delta", value: "-1" }],
  source: "Invented for this test.",
  licenceNote: "Invented for this test.",
});

function folder(t) {
  const directory = mkdtempSync(join(tmpdir(), "bark-recorded-tx-check-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}

/** Writes one fixture (an object, raw text or bytes) and returns its path. */
function save(directory, content, name = "case.synthetic.json") {
  const file = join(directory, name);
  writeFileSync(file, typeof content === "string" || Buffer.isBuffer(content) ? content : JSON.stringify(content));
  return file;
}

const run = (...args) => spawnSync(process.execPath, args, { encoding: "utf8" });
const refuses = (action, message, label) => assert.throws(action, { name: "Error", message }, label);

const text = { type: "string", pattern: "\\S" };
const closed = (properties, required = Object.keys(properties)) =>
  ({ type: "object", additionalProperties: false, required, properties });

test("the committed example and an independent fixture are accepted", t => {
  assert.equal(validate(example), undefined);
  assert.equal(validate(save(folder(t), fixture())), undefined);

  const cli = run(script);
  assert.equal(cli.status, 0, cli.stderr);
  assert.equal(cli.stdout, accepted(example) + "\n");
  assert.equal(cli.stderr, "");
});

test("every required field is reported by its exact path when it is missing", t => {
  const directory = folder(t);
  const { required, $defs } = committedSchema;
  assert.deepEqual([required.length, $defs.tokenBalance.required.length, $defs.providerInteger.required.length], [9, 5, 2]);
  const cases = [
    ...required.map(name => ["$." + name, value => { delete value[name]; }]),
    ...["preTokenBalances", "postTokenBalances"].flatMap(list => $defs.tokenBalance.required.map(name =>
      ["$." + list + "[1]." + name, value => { delete value[list][1][name]; }])),
    ...$defs.providerInteger.required.map(name =>
      ["$.providerIntegers[1]." + name, value => { delete value.providerIntegers[1][name]; }]),
  ];
  for (const [path, change] of cases) {
    const value = fixture();
    change(value);
    refuses(() => validate(save(directory, value)), path + ": required field");
  }
});

test("a repeated row label is refused inside one list only", t => {
  const directory = folder(t);
  for (const [list, key] of [["preTokenBalances", "tokenAccount"], ["postTokenBalances", "tokenAccount"], ["providerIntegers", "name"]]) {
    const value = fixture();
    // The repeat is far from the original and differs in every other field.
    const middle = Array.from({ length: 40 }, (_, index) => ({ ...value[list][0], [key]: "invented-extra-" + index }));
    value[list] = [...value[list], ...middle];
    assert.equal(validate(save(directory, value)), undefined, list + " with distinct labels");
    value[list].push({ ...value[list][1], [key]: value[list][0][key] });
    refuses(() => validate(save(directory, value)), "$." + list + ": duplicate " + key);
  }
  // Labels are compared exactly, because real addresses are case sensitive.
  const value = fixture();
  value.preTokenBalances[1].tokenAccount = "Invented-A";
  assert.equal(validate(save(directory, value)), undefined);
});

test("wrong types, constants and bounds are refused at the field that holds them", t => {
  const directory = folder(t);
  const cases = [
    ["$.schemaVersion: wrong constant", value => { value.schemaVersion = 2; }],
    ["$.schemaVersion: wrong constant", value => { value.schemaVersion = "1"; }],
    ["$.synthetic: wrong constant", value => { value.synthetic = false; }],
    ["$.synthetic: wrong constant", value => { value.synthetic = "true"; }],
    ["$.programId: invalid string", value => { value.programId = ["invented-program"]; }],
    ["$.source: invalid string", value => { value.source = null; }],
    ["$.licenceNote: invalid string", value => { value.licenceNote = " \t"; }],
    ["$.slot: invalid string", value => { value.slot = 1; }],
    ["$.slot: invalid string", value => { value.slot = "-1"; }],
    ["$.preTokenBalances: expected array", value => { value.preTokenBalances = { 0: balance("invented-a", "1"), length: 1 }; }],
    ["$.postTokenBalances: expected array", value => { value.postTokenBalances = null; }],
    ["$.postTokenBalances: empty list", value => { value.postTokenBalances = []; }],
    ["$.preTokenBalances[1]: expected object", value => { value.preTokenBalances[1] = null; }],
    ["$.preTokenBalances[1]: expected object", value => { value.preTokenBalances[1] = [balance("invented-b", "0")]; }],
    ["$.preTokenBalances[0].decimals: invalid integer", value => { value.preTokenBalances[0].decimals = "9"; }],
    ["$.preTokenBalances[0].decimals: invalid integer", value => { value.preTokenBalances[0].decimals = -1; }],
    ["$.preTokenBalances[0].decimals: invalid integer", value => { value.preTokenBalances[0].decimals = 256; }],
    ["$.preTokenBalances[0].amount: invalid string", value => { value.preTokenBalances[0].amount = 1; }],
    ["$.providerIntegers[0].value: invalid string", value => { value.providerIntegers[0].value = "-0"; }],
    ["$.providerIntegers[0]: unexpected field", value => { value.providerIntegers[0].unit = "lamports"; }],
  ];
  for (const [message, change] of cases) {
    const value = fixture();
    change(value);
    refuses(() => validate(save(directory, value)), message);
  }
  for (const root of ["null", "[]", "1", "\"text\"", "true"]) {
    refuses(() => validate(save(directory, root)), "$: expected object", root);
  }
});

test("missing files and malformed JSON are refused with separate reasons", t => {
  const directory = folder(t);
  const whole = JSON.stringify(fixture());
  const unreadable = "missing or unreadable fixture file";
  refuses(() => validate(join(directory, "absent.synthetic.json")), unreadable);
  mkdirSync(join(directory, "folder.synthetic.json"));
  refuses(() => validate(join(directory, "folder.synthetic.json")), unreadable);

  for (const [name, raw] of Object.entries({
    empty: "", blank: " \n", truncated: whole.slice(0, -1), trailing: whole + "{}", comma: whole.slice(0, -1) + ",}",
    comment: "// note\n" + whole, single: "{'slot': '1'}", number: whole.replace("\"slot\":\"0\"", "\"slot\":NaN"),
    mark: "\ufeff" + whole,
  })) {
    assert.notEqual(raw, whole, name);
    refuses(() => validate(save(directory, raw)), "invalid JSON fixture", name);
  }

  // Two different damaged labels would decode to the same text, so invalid bytes are refused first.
  const damaged = Buffer.from(whole);
  damaged[damaged.indexOf("invented-a")] = 0xff;
  refuses(() => validate(save(directory, damaged)), "fixture is not valid UTF-8 text");
});

test("only a synthetic JSON filename is ever opened", t => {
  const directory = folder(t);
  const message = "fixture filename must contain .synthetic. and end in .json";
  for (const name of ["case.json", "case.recorded.json", "synthetic.json", "case.synthetic.json5", "case.synthetic.txt"]) {
    refuses(() => validate(save(directory, fixture(), name)), message, name);
  }
  const parent = join(directory, "parent.synthetic.");
  mkdirSync(parent);
  refuses(() => validate(save(parent, fixture(), "case.json")), message);
  for (const path of [undefined, null, 1, [example], Buffer.from(example), new URL("file:///case.synthetic.json")]) {
    refuses(() => validate(path), message);
  }
});

test("reserved prototype names in a fixture are refused and pollute nothing", t => {
  const directory = folder(t);
  for (const name of ["__proto__", "constructor", "prototype"]) {
    const injected = JSON.stringify(name) + ":{\"polluted\":true},";
    const whole = JSON.stringify(fixture());
    const at = {
      "$": whole.replace("{", "{" + injected),
      "$.preTokenBalances[0]": whole.replace("\"preTokenBalances\":[{", "$&" + injected),
      "$.postTokenBalances[0]": whole.replace("\"postTokenBalances\":[{", "$&" + injected),
      "$.providerIntegers[0]": whole.replace("\"providerIntegers\":[{", "$&" + injected),
    };
    for (const [path, raw] of Object.entries(at)) {
      assert.equal(raw.length, whole.length + injected.length);
      refuses(() => validate(save(directory, raw)), path + ": reserved field name " + name);
    }
    // The name alone cannot stand in for the record it carries.
    refuses(() => validate(save(directory, "{" + JSON.stringify(name) + ":" + whole + "}")), "$: reserved field name " + name);
  }
  assert.equal({}.polluted, undefined);
  assert.equal(Object.hasOwn(Object.prototype, "polluted"), false);
});

test("check counts only a record's own visible fields", () => {
  const rule = closed({ name: text });
  check({ name: "a" }, rule, "$");
  check(Object.assign(Object.create(null), { name: "a" }), rule, "$");

  refuses(() => check(Object.create({ name: "a" }), rule, "$"), "$: expected object");
  refuses(() => check({ __proto__: { extra: 1 }, name: "a" }, rule, "$"), "$: expected object");
  refuses(() => check(Object.assign(new Map(), { name: "a" }), rule, "$"), "$: expected object");
  // A list stays a list after it loses its prototype.
  refuses(() => check(Object.setPrototypeOf(["a"], null), rule, "$"), "$: expected object");
  refuses(() => check({ name: "a", [Symbol("hidden")]: 1 }, rule, "$"), "$: unexpected field");
  refuses(() => check(Object.defineProperty({ name: "a" }, "hidden", { value: 1 }), rule, "$"), "$: unexpected field");
  refuses(() => check({ name: "a", toString: 1 }, rule, "$"), "$: unexpected field");
  refuses(() => check({}, closed({ valueOf: text }), "$"), "$.valueOf: required field");
});

test("check keeps null, lists, records and boxed values apart", () => {
  const list = { type: "array", minItems: 0, items: text };
  const rules = {
    "expected object": closed({}), "expected array": list, "invalid string": { type: "string" },
    "invalid integer": { type: "integer" }, "expected boolean": { type: "boolean" },
  };
  const values = {
    "expected object": [{}], "expected array": [[], ["a"]], "invalid string": ["", "1"],
    "invalid integer": [0, -1, Number.MAX_SAFE_INTEGER], "expected boolean": [true, false],
  };
  const never = [null, undefined, NaN, Infinity, 1.5, 2 ** 53, 1n, Symbol("a"), () => {}, new String("a"), new Number(1), new Boolean(true)];
  for (const [message, rule] of Object.entries(rules)) {
    for (const [kind, samples] of Object.entries(values)) {
      for (const sample of samples) {
        if (kind === message) check(sample, rule, "$");
        else refuses(() => check(sample, rule, "$"), "$: " + message);
      }
    }
    for (const sample of never) refuses(() => check(sample, rule, "$.field"), "$.field: " + message);
  }
  refuses(() => check(["a", , "b"], list, "$"), "$[1]: invalid string");
  refuses(() => check(new Array(1), { ...list, minItems: 1 }, "$"), "$[0]: invalid string");
  refuses(() => check(null, closed({})), "$: expected object");
});

test("a schema keyword the checker cannot enforce is refused even for a matching value", () => {
  const keyword = name => "unsupported recorded-tx schema keyword: " + name;
  for (const [name, setting] of Object.entries({
    enum: ["a"], minLength: 1, maxLength: 1, format: "date", oneOf: [text], not: { type: "integer" }, nullable: true,
  })) {
    refuses(() => check("a", { ...text, [name]: setting }, "$"), keyword(name));
  }
  refuses(() => check("a", JSON.parse("{\"type\":\"string\",\"__proto__\":{\"pattern\":\"b\"}}"), "$"), keyword("__proto__"));
  refuses(() => check("a", { ...text, constructor: 1 }, "$"), keyword("constructor"));

  // The value gives no reason to visit these rules, so only an audit of the whole rule finds them.
  const unknown = { ...text, enum: ["a"] };
  refuses(() => check({}, closed({ note: unknown }, []), "$"), keyword("enum"));
  refuses(() => check([], { type: "array", minItems: 0, items: unknown }, "$"), keyword("enum"));
  refuses(() => check([], { type: "array", items: closed({ note: unknown }) }, "$"), keyword("enum"));
  for (const type of [undefined, ["string"], "constructor", "number"]) {
    refuses(() => check({}, closed({ note: { type } }, []), "$"), "unsupported recorded-tx schema type");
  }
  // A broken rule is named before a broken value.
  refuses(() => check(1, unknown, "$"), keyword("enum"));
});

test("a known keyword is refused on the wrong type or with an unusable setting", () => {
  const prefix = "unsupported recorded-tx schema ";
  for (const [value, rule, message] of [
    ["a", { type: "string", minimum: 5 }, "keyword for type string: minimum"],
    ["a", { type: "string", minItems: 5 }, "keyword for type string: minItems"],
    [1, { type: "integer", pattern: "^2$" }, "keyword for type integer: pattern"],
    [true, { type: "boolean", required: ["a"] }, "keyword for type boolean: required"],
    [["a"], { type: "array", items: text, maximum: 0 }, "keyword for type array: maximum"],
    [{}, { ...closed({}), items: text }, "keyword for type object: items"],
    ["a", { type: "string", pattern: undefined }, "value for pattern"],
    ["a", { type: "string", pattern: /a/ }, "value for pattern"],
    ["a", { type: "string", pattern: "(" }, "value for pattern"],
    [1, { type: "integer", minimum: "2" }, "value for minimum"],
    [1, { type: "integer", minimum: NaN }, "value for minimum"],
    [1, { type: "integer", maximum: null }, "value for maximum"],
    [[], { type: "array", items: text, minItems: NaN }, "value for minItems"],
    [[], { type: "array", items: text, minItems: -1 }, "value for minItems"],
    [[], { type: "array" }, "rule"],
    [[], { type: "array", items: [text] }, "rule"],
    [{}, { ...closed({}), properties: [] }, "value for properties"],
    [{}, closed(JSON.parse("{\"__proto__\":{\"type\":\"string\"}}"), []), "value for properties"],
    [{}, closed({ constructor: text }, []), "value for properties"],
    [{}, { ...closed({}), required: undefined }, "value for required"],
    [{}, { ...closed({}), required: "" }, "value for required"],
    [{ a: "a" }, closed({ a: text }, ["a", "b"]), "value for required"],
    [{}, closed({}, ["toString"]), "value for required"],
    ["a", { pattern: "a" }, "type"],
    ["a", { type: ["string"] }, "type"],
    ["a", { type: "constructor" }, "type"],
    [null, { type: "null" }, "type"],
    ["a", { ...text, $defs: {} }, "nested keyword: $defs"],
    ["a", { ...text, $id: "other" }, "nested keyword: $id"],
    ["a", null, "rule"],
    ["a", undefined, "rule"],
    ["a", [], "rule"],
  ]) {
    refuses(() => check(value, rule, "$"), prefix + message);
  }
  for (const additionalProperties of [true, undefined, {}, 0]) {
    refuses(() => check({}, { ...closed({}), additionalProperties }, "$"), "recorded-tx records must be closed");
  }
});

test("a reference resolves only to a definition the committed schema owns", () => {
  check("a", { $ref: "#/$defs/text" }, "$");
  refuses(() => check(" ", { $ref: "#/$defs/text" }, "$"), "$: invalid string");
  refuses(() => check({ ...balance("a", "1"), amount: "01" }, { $ref: "#/$defs/tokenBalance" }, "$"), "$.amount: invalid string");
  for (const rule of [
    { $ref: "#/$defs/missing" }, { $ref: "#/$defs/constructor" }, { $ref: "#/$defs/__proto__" },
    { $ref: "#/$defs/text/pattern" }, { $ref: "#" }, { $ref: "other.schema.json#/$defs/text" },
    { $ref: "#/$defs/text\n" }, { $ref: ["#/$defs/text"] }, { $ref: undefined }, { $ref: "#/$defs/text", type: "string" },
  ]) {
    refuses(() => check("a", rule, "$"), "unsupported recorded-tx schema reference");
  }
});

test("the command fails when its schema drifts beyond what it enforces", t => {
  const root = folder(t);
  mkdirSync(join(root, "scripts"));
  mkdirSync(join(root, "docs", "fixtures"), { recursive: true });
  const copy = join(root, "scripts", "recorded-tx-check.mjs");
  copyFileSync(script, copy);
  const file = save(root, fixture());
  const withSchema = change => {
    const schema = structuredClone(committedSchema);
    change(schema);
    writeFileSync(join(root, "docs", "fixtures", "recorded-tx.schema.json"), JSON.stringify(schema));
    return run(copy, file);
  };

  const control = withSchema(() => {});
  assert.equal(control.status, 0, control.stderr);
  assert.equal(control.stdout, accepted(file) + "\n");
  for (const [message, change] of [
    // The fixture leaves out the optional field, and nothing refers to the spare definition.
    ["keyword: format", schema => { schema.properties.note = { type: "string", format: "date" }; }],
    ["keyword: enum", schema => { schema.$defs.spare = { type: "string", enum: ["a"] }; }],
    ["reference", schema => { schema.$defs.loop = { $ref: "#/$defs/loop" }; }],
    ["reference", schema => { schema.$defs.tree = { type: "array", items: { $ref: "#/$defs/tree" } }; }],
    ["reference", schema => { schema.$defs.ping = { $ref: "#/$defs/pong" }; schema.$defs.pong = { $ref: "#/$defs/ping" }; }],
    ["value for $defs", schema => { delete schema.$defs; }],
  ]) {
    const result = withSchema(change);
    assert.equal(result.status, 1, message);
    assert.equal(result.stdout, "", message);
    assert.equal(result.stderr, "case.synthetic.json: unsupported recorded-tx schema " + message + "\n");
  }
});

test("unique never counts a missing or incomparable label as distinct", () => {
  unique([], "name", "$");
  unique([{ name: "a" }, { name: "A" }, { name: "" }], "name", "$");
  refuses(() => unique([{ name: "a" }, { name: "b" }, { name: "a" }], "name", "$.list"), "$.list: duplicate name");

  refuses(() => unique([{ other: "a" }], "name", "$"), "$[0].name: required field");
  refuses(() => unique([{ name: "a" }, Object.create({ name: "a" })], "name", "$"), "$[1]: expected object");
  refuses(() => unique([{}], "toString", "$"), "$[0].toString: required field");
  for (const label of [undefined, null, 1, NaN, 1n, ["a"], { text: "a" }]) {
    refuses(() => unique([{ name: label }], "name", "$"), "$[0].name: invalid string");
  }
  for (const row of [null, undefined, "a", 1, ["a"], new Map([["name", "a"]])]) {
    refuses(() => unique([{ name: "a" }, row], "name", "$"), "$[1]: expected object");
  }
  refuses(() => unique([, { name: "a" }], "name", "$"), "$[0]: expected object");
  for (const rows of [null, undefined, {}, "ab", new Set([{ name: "a" }]), { length: 0 }]) {
    refuses(() => unique(rows, "name", "$"), "$: expected array");
  }
  for (const key of ["__proto__", "constructor", "prototype", "", undefined, 0, ["name"]]) {
    refuses(() => unique([{ name: "a" }], key, "$"), "unsupported recorded-tx row key");
  }
});

test("main reports every file and sets a failing exit code only on failure", t => {
  const directory = folder(t);
  const good = save(directory, fixture(), "good.synthetic.json");
  const broken = save(directory, "{", "broken.synthetic.json");
  const absent = join(directory, "absent.synthetic.json");
  const printed = [];
  t.mock.method(console, "log", line => { printed.push("out " + line); });
  t.mock.method(console, "error", line => { printed.push("err " + line); });
  const before = process.exitCode;
  const outcome = files => {
    process.exitCode = undefined;
    printed.length = 0;
    try {
      main(files);
      return [process.exitCode, ...printed];
    } finally {
      process.exitCode = before;
    }
  };
  assert.deepEqual(outcome([]), [undefined, "out " + accepted(example)]);
  assert.deepEqual(outcome([good]), [undefined, "out " + accepted(good)]);
  // A later valid file does not clear an earlier failure.
  assert.deepEqual(outcome([broken, absent, good]), [
    1,
    "err broken.synthetic.json: invalid JSON fixture",
    "err absent.synthetic.json: missing or unreadable fixture file",
    "out " + accepted(good),
  ]);
});

test("the command exits with the same verdict and an import prints nothing at all", t => {
  const directory = folder(t);
  const good = save(directory, fixture(), "good.synthetic.json");
  const broken = save(directory, "{", "broken.synthetic.json");
  const passed = run(script, good, example);
  assert.deepEqual([passed.status, passed.stdout, passed.stderr], [0, accepted(good) + "\n" + accepted(example) + "\n", ""]);
  const failed = run(script, broken, good);
  assert.deepEqual([failed.status, failed.stdout, failed.stderr],
    [1, accepted(good) + "\n", "broken.synthetic.json: invalid JSON fixture\n"]);

  const importer = join(directory, "importer.mjs");
  writeFileSync(importer, "await import(" + JSON.stringify(new URL("recorded-tx-check.mjs", import.meta.url).href) + ");\n");
  const imported = run(importer, broken);
  assert.deepEqual([imported.status, imported.stdout, imported.stderr], [0, "", ""]);
});
