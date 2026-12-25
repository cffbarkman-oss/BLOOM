// Unit tests for the launcher's pure startup parser.
//
// Nothing here opens a store, listens on a port or issues a key.
// serve.synthetic.test.mjs covers the launcher itself.
// Refusals are matched on the exact message, and `name` rules out an accidental TypeError.
import assert from "node:assert/strict";
import { test } from "node:test";
import { parseServeArgs } from "./serve-args.mjs";

const DEFAULTS = { selfTest: false, port: 8080, dataDir: ".bark-data", intervalMs: 3000, fetcherPath: null };
const VALUE_FLAGS = ["--port", "--data", "--interval", "--fetcher"];
const UNKNOWN = "unknown startup flag or unexpected positional argument";
const NOT_AN_ARRAY = "startup arguments must be an array of strings";
const VENUES = "venue snapshots unsupported without page registrations; this launcher does not accept --venues or --venues-max-age";
const PORT_RANGE = "--port must be an integer in 0..65535";
const INTERVAL_RANGE = "--interval must be an integer in 1..2147483647";

function refuses(argv, message, label) {
  assert.throws(() => parseServeArgs(argv), { name: "Error", message }, label ?? JSON.stringify(argv));
}

function permutations(items) {
  if (items.length < 2) return [items];
  return items.flatMap((item, i) => permutations(items.toSpliced(i, 1)).map((rest) => [item, ...rest]));
}

test("no flags gives the documented defaults", () => {
  assert.deepEqual(parseServeArgs([]), DEFAULTS);
});

test("each flag sets its own option and leaves the others at their defaults", () => {
  for (const [argv, changed] of [
    [["--port", "9000"], { port: 9000 }],
    [["--data", "other-dir"], { dataDir: "other-dir" }],
    [["--interval", "250"], { intervalMs: 250 }],
    [["--fetcher", "./f.mjs"], { fetcherPath: "./f.mjs" }],
    [["--self-test"], { selfTest: true }],
  ]) {
    assert.deepEqual(parseServeArgs(argv), { ...DEFAULTS, ...changed }, argv.join(" "));
  }
});

test("all flags combine, and their order never matters", () => {
  const groups = [["--port", "0"], ["--data", "d"], ["--interval", "1"], ["--fetcher", "f.mjs"], ["--self-test"]];
  const orders = permutations(groups);
  assert.equal(orders.length, 120);
  for (const order of orders) {
    const argv = order.flat();
    assert.deepEqual(
      parseServeArgs(argv),
      { selfTest: true, port: 0, dataDir: "d", intervalMs: 1, fetcherPath: "f.mjs" },
      argv.join(" "),
    );
  }
});

test("the unsupported --flag=value form is refused for every flag", () => {
  for (const arg of ["--port=80", "--data=dir", "--interval=100", "--fetcher=./f.mjs", "--self-test=true", "--port="]) {
    refuses([arg], UNKNOWN);
  }
});

test("unknown flags and positional arguments are refused wherever they stand", () => {
  for (const arg of [
    "--bogus", "--patrol", "--store", "--help", "-h", "-p", "-port", "--", "-", "",
    // Near misses: prefixes, other cases, padding and a long dash.
    "--por", "--ports", "--PORT", "--Port", " --port", "--port ", "\u2014port", "--self_test", "--selftest",
    "port", "8080", "serve",
  ]) {
    for (const argv of [[arg], ["--port", "80", arg], [arg, "--port", "80"], ["--self-test", arg]]) refuses(argv, UNKNOWN);
  }
  // A flag that takes nothing does not swallow the next argument.
  refuses(["--self-test", "true"], UNKNOWN);
});

test("names inherited from Object.prototype are neither flags nor special values", () => {
  const before = Reflect.ownKeys(Object.prototype);
  for (const key of [...Object.getOwnPropertyNames(Object.prototype), "prototype"]) {
    refuses([key], UNKNOWN);
    refuses(["--" + key], UNKNOWN);
    refuses(["--" + key, "1"], UNKNOWN);
    refuses(["--port", key], PORT_RANGE);
    // As a path it is only text.
    assert.deepEqual(parseServeArgs(["--data", key, "--fetcher", key]), { ...DEFAULTS, dataDir: key, fetcherPath: key });
  }
  assert.deepEqual(Reflect.ownKeys(Object.prototype), before);
});

test("a value flag without a usable value is refused", () => {
  for (const flag of VALUE_FLAGS) {
    const message = flag + " requires a value";
    refuses([flag], message);
    refuses(["--self-test", flag], message);
    for (const blank of ["", " ", "\t", "\n", " \r\n ", "\u00a0", "\ufeff"]) refuses([flag, blank], message);
    // The next flag is never taken as the value, even an unknown one.
    for (const next of [...VALUE_FLAGS, "--self-test", "--venues", "--bogus", "--"]) refuses([flag, next, "80"], message);
  }
});

test("the port accepts exactly the integers 0 to 65535", () => {
  for (const port of [0, 1, 65535]) {
    assert.deepEqual(parseServeArgs(["--port", String(port)]), { ...DEFAULTS, port });
  }
  for (let port = 0; port <= 65535; port += 1) assert.equal(parseServeArgs(["--port", String(port)]).port, port);
  // Leading zeros stay decimal; they were always accepted.
  assert.equal(parseServeArgs(["--port", "0080"]).port, 80);
  for (const value of [
    "-1", "-0", "65536", "65535.5", "99999999999999999999", "9".repeat(400),
    "NaN", "Infinity", "null", "undefined", "true",
    "80abc", "3000ms", "abc", "80 81", "80,81", "8_080",
    // Number() accepts every one of these, so only the digit check refuses them.
    "80.0", "+80", "8e1", "0x50", "0b11", "0o17", " 80", "80 ", "80\n",
    // Digits from other scripts.
    "\u0668\u0660", "\uff18\uff10",
  ]) {
    refuses(["--port", value], PORT_RANGE);
  }
});

test("the interval accepts exactly the integers a timer can hold", () => {
  for (const intervalMs of [1, 2, 3000, 2147483646, 2147483647]) {
    assert.deepEqual(parseServeArgs(["--interval", String(intervalMs)]), { ...DEFAULTS, intervalMs });
  }
  for (const value of ["0", "000", "-1", "2147483648", "9007199254740993", "1.5", "NaN", "Infinity", "3000ms", "3s", "1e3", "0x10"]) {
    refuses(["--interval", value], INTERVAL_RANGE);
  }
});

test("a repeated flag is refused, whether or not its values agree", () => {
  const sample = { "--port": ["80", "81"], "--data": ["a", "b"], "--interval": ["1", "2"], "--fetcher": ["a.mjs", "b.mjs"] };
  assert.deepEqual(Object.keys(sample), VALUE_FLAGS);
  for (const [flag, [first, second]] of Object.entries(sample)) {
    refuses([flag, first, flag, second], "duplicate " + flag);
    refuses([flag, first, flag, first], "duplicate " + flag);
    refuses([flag, first, "--self-test", flag, second], "duplicate " + flag);
    refuses([flag, first, flag], "duplicate " + flag);
  }
  refuses(["--self-test", "--self-test"], "duplicate --self-test");
  refuses(["--self-test", "--port", "80", "--self-test"], "duplicate --self-test");
});

test("the unsupported venue flags are refused with their own reason", () => {
  for (const flag of ["--venues", "--venues-max-age"]) {
    for (const argv of [[flag], [flag, "60"], ["--port", "80", flag, "60"], ["--self-test", flag]]) refuses(argv, VENUES);
  }
});

test("path values are returned exactly as given", () => {
  // One leading dash is a legal path, because the launcher has no short flags.
  for (const path of ["-", "-x", " padded ", "a=b", "-data", "./a b/c", "C:\\data", "/tmp/\u00e5\u00e4\u00f6", "0"]) {
    assert.deepEqual(parseServeArgs(["--data", path, "--fetcher", path]), { ...DEFAULTS, dataDir: path, fetcherPath: path });
  }
});

test("anything that is not an array is refused instead of read as no flags", () => {
  for (const [label, argv] of [
    ["undefined", undefined], ["null", null], ["number", 7], ["boolean", true], ["empty string", ""], ["string", "--self-test"],
    ["object", {}], ["array-like", { 0: "--port", 1: "99", length: 2 }], ["Set", new Set(["--bogus"])],
    ["iterator", ["--port", "80"].values()], ["function", () => []], ["typed array", new Uint8Array(0)],
  ]) {
    refuses(argv, NOT_AN_ARRAY, label);
  }
});

test("array entries that are not primitive strings are refused", () => {
  const lookalike = { trim: () => "80", startsWith: () => false, toString: () => "80" };
  for (const [label, entry] of [
    ["undefined", undefined], ["null", null], ["number", 80], ["bigint", 80n], ["boolean", true], ["symbol", Symbol("80")],
    ["array", ["80"]], ["boxed string", new String("80")], ["look-alike", lookalike],
  ]) {
    for (const flag of VALUE_FLAGS) refuses([flag, entry], flag + " requires a value", flag + " " + label);
    refuses([entry], UNKNOWN, label);
  }
  refuses([new String("--self-test")], UNKNOWN, "boxed flag");
  refuses(new Array(1), UNKNOWN, "hole");
  refuses(Object.assign(new Array(2), { 0: "--port" }), "--port requires a value", "hole as a value");
});

test("parsing never changes its input and keeps nothing between calls", () => {
  const good = Object.freeze(["--port", "81", "--data", "d", "--self-test"]);
  const bad = Object.freeze(["--port", "82", "--data", "e", "--bogus"]);
  const expected = { ...DEFAULTS, selfTest: true, port: 81, dataDir: "d" };

  const first = parseServeArgs(good);
  assert.deepEqual(first, expected);
  refuses(bad, UNKNOWN);
  // The defaults come back in full: neither call above leaks into this one.
  assert.deepEqual(parseServeArgs([]), DEFAULTS);

  // Results are separate objects, so editing one cannot reach the next.
  first.port = 1;
  first.dataDir = "edited";
  assert.deepEqual(parseServeArgs(good), expected);
  assert.deepEqual(good, ["--port", "81", "--data", "d", "--self-test"]);
  assert.deepEqual(bad, ["--port", "82", "--data", "e", "--bogus"]);
});
