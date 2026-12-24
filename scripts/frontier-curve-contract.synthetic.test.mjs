import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runCurveProperties } from "@bark/curve/harness";
import { preferred } from "../packages/frontier-curve/dist/test/fixtures/f1.synthetic.js";
import { ConservativeIntegerPolicy, ExactRationalPolicy, idealOpening } from "../packages/frontier-curve/dist/src/policy.js";
import { ceil, floor, rational } from "../packages/frontier-curve/dist/src/rational.js";
import { conformanceEngine, runKit, runProperties, selectRun } from "./frontier-curve-contract.synthetic.mjs";

// Synthetic parameters only. Expected amounts are literals or are derived here in plain bigint.
const script = fileURLToPath(new URL("frontier-curve-contract.synthetic.mjs", import.meta.url));
const policies = [ExactRationalPolicy, ConservativeIntegerPolicy];
const configurationA = preferred.params;
const toy = { ...configurationA, maxSupply: 15n, saleInventory: 12n, netPoolTokens: 3n, grossPoolTokens: 3n,
  netQuoteTarget: 9n, openingPrice: rational(3n, 16n), terminalPrice: rational(3n) };

const infeasible = { name: "RangeError", message: "infeasible allocation" };
const fractional = { name: "RangeError", message: "v1 cannot encode fractional seeds" };
const usage = "usage: node scripts/frontier-curve-contract.synthetic.mjs <exact-rational|conservative-integer> <kit|properties>\n";

/** Runs the script as a separate process. A killed child has a null status, which no case expects. */
const cli = (args, { path = script, nodeOptions = [], env } = {}) => new Promise(resolve => {
  execFile(process.execPath, [...nodeOptions, path, ...args], { env }, (error, stdout, stderr) =>
    resolve({ status: error ? error.code : 0, stdout, stderr }));
});

const refusedArguments = [
  ["no arguments", [], "missing argument"],
  ["a policy without a suite", ["exact-rational"], "missing argument"],
  ["a suite without a policy", ["kit"], "missing argument"],
  ["a third argument after a valid pair", ["exact-rational", "kit", "properties"], "unexpected extra argument"],
  ["an empty third argument", ["conservative-integer", "properties", ""], "unexpected extra argument"],
  ["an unknown option", ["--long", "exact-rational", "kit"], "unexpected extra argument"],
  ["an unknown policy", ["floating-point", "kit"], "unknown reserve policy"],
  ["an empty policy", ["", "kit"], "unknown reserve policy"],
  ["a policy in the wrong case", ["Exact-Rational", "kit"], "unknown reserve policy"],
  ["a policy with a trailing space", ["exact-rational ", "kit"], "unknown reserve policy"],
  ["an inherited property as policy", ["constructor", "kit"], "unknown reserve policy"],
  ["swapped arguments", ["kit", "exact-rational"], "unknown reserve policy"],
  ["an unknown suite", ["exact-rational", "everything"], "unknown conformance suite"],
  ["an empty suite", ["conservative-integer", ""], "unknown conformance suite"],
  ["a suite prefix", ["exact-rational", "prop"], "unknown conformance suite"],
  ["an inherited property as suite", ["exact-rational", "__proto__"], "unknown conformance suite"],
];

test("each known policy and suite pair is selected by exact name", () => {
  for (const policy of policies) {
    for (const [name, run] of [["kit", runKit], ["properties", runProperties]]) {
      const selected = selectRun([policy.name, name]);
      assert.equal(selected.policy, policy);
      assert.equal(selected.suite.name, name);
      assert.equal(selected.suite.run, run);
    }
  }
});

test("missing, extra and unknown arguments never select a suite", () => {
  for (const [label, args, message] of refusedArguments) {
    assert.throws(() => selectRun(args), { name: "Error", message }, label);
  }
});

test("the command refuses bad arguments with status 2 and a single usage line", async () => {
  const hostile = "\u001b[2Jinjected\nline";
  const cases = [refusedArguments[0], refusedArguments[1], refusedArguments[3],
    ["a control sequence as policy", [hostile, "kit"], "unknown reserve policy"],
    ["a control sequence as suite", ["exact-rational", hostile], "unknown conformance suite"]];
  const results = await Promise.all(cases.map(([, args]) => cli(args)));
  for (const [index, [label, , message]] of cases.entries()) {
    // The exact text also proves that no stack trace is printed and that no argument is echoed.
    assert.deepEqual(results[index],
      { status: 2, stdout: "", stderr: "frontier curve contract refused: " + message + "\n" + usage }, label);
  }
});

test("both conformance suites still pass for both reserve policies", async () => {
  // The kit has 32 cases. Ten seeded batches run by default, or 100 with BARK_LONG_PROPERTIES=1.
  const cases = [
    ["exact-rational", "kit", /^exact-rational kit: 15 pass, 2 pinned v1 refusals, 15 vector-needed\n$/],
    ["conservative-integer", "kit", /^conservative-integer kit: 17 pass, 0 pinned v1 refusals, 15 vector-needed\n$/],
    ["exact-rational", "properties", /^exact-rational properties: 100? seeded batches hold\n$/],
    ["conservative-integer", "properties", /^conservative-integer properties: 100? seeded batches hold\n$/],
  ];
  const results = await Promise.all(cases.map(([policy, suite]) => cli([policy, suite])));
  for (const [index, [, , line]] of cases.entries()) {
    const { status, stdout, stderr } = results[index];
    assert.deepEqual({ status, stderr }, { status: 0, stderr: "" });
    assert.match(stdout, line);
  }
});

test("a conformance failure exits with status 1 and reports no result", async () => {
  // Loads the real policy module with one rounding direction flipped, in the child process only.
  const flipped = "data:text/javascript," + encodeURIComponent(`
    import { registerHooks } from "node:module";
    registerHooks({ load(url, context, next) {
      const loaded = next(url, context);
      return url.endsWith("/frontier-curve/dist/src/policy.js")
        ? { ...loaded, source: String(loaded.source).replace("rational(floor(x))", "rational(ceil(x))") } : loaded;
    } });`);
  const { status, stdout, stderr } = await cli(["conservative-integer", "kit"], { nodeOptions: ["--import", flipped] });
  assert.deepEqual({ status, stdout }, { status: 1, stdout: "" });
  assert.match(stderr, /AssertionError/);
  assert.match(stderr, /calibration_a/);
});

test("without a frontier profile the command fails closed for good and bad arguments", async () => {
  // The other cases inherit this node:test worker, which stands in for the test profile. An empty
  // environment does not, so the frontier modules refuse to load (docs/env.md) and nothing runs.
  for (const { status, stdout, stderr } of await Promise.all([["exact-rational", "kit"], []].map(args => cli(args, { env: {} })))) {
    assert.deepEqual({ status, stdout }, { status: 1, stdout: "" });
    assert.match(stderr, /OwnerDecisionPending: Frontier profile unset/);
  }
});

test("a symlinked path still checks its arguments and runs the suite", async t => {
  const directory = mkdtempSync(join(tmpdir(), "bark-curve-contract-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const link = join(directory, "linked.mjs");
  symlinkSync(script, link);
  const [refused, passed] = await Promise.all([cli([], { path: link }), cli(["exact-rational", "kit"], { path: link })]);
  assert.deepEqual(refused, { status: 2, stdout: "", stderr: "frontier curve contract refused: missing argument\n" + usage });
  assert.deepEqual(passed, { status: 0, stdout: "exact-rational kit: 15 pass, 2 pinned v1 refusals, 15 vector-needed\n", stderr: "" });
});

test("the suites reject wrong-way rounding and a borrowed pinned refusal", () => {
  // Rounding in the buyer's favour: more virtual tokens and less virtual quote than the ideal curve.
  const generous = { name: "conservative-integer",
    opening: ({ x, y }) => ({ x: rational(ceil(x)), y: rational(floor(y)) }) };
  assert.throws(() => runKit(generous), { name: "AssertionError" });
  // Only the exact-rational policy object may show the two fractional-seed refusals.
  assert.throws(() => runKit({ ...ExactRationalPolicy }), { name: "AssertionError" });
  const halfUnit = { name: "conservative-integer",
    opening: ({ x, y }) => ({ x, y: rational(2n * y.numerator + y.denominator, 2n * y.denominator) }) };
  assert.throws(() => runProperties(halfUnit), fractional);
});

for (const policy of policies) {
  const engine = conformanceEngine(policy);

  test(policy.name + " admits every deduction up to maxDeduction and refuses the rest of the sale", () => {
    const allocations = [
      ["toy", toy, 8n],
      ["locked pool surplus and team tokens", { ...toy, maxSupply: 47n, saleInventory: 30n, netPoolTokens: 7n,
        grossPoolTokens: 12n, teamTokens: 5n }, 22n],
      ["room for one unit", { ...toy, maxSupply: 8n, saleInventory: 5n }, 1n],
      ["no room at all", { ...toy, maxSupply: 7n, saleInventory: 4n }, 0n],
    ];
    for (const [label, params, bound] of allocations) {
      assert.equal(engine.maxDeduction(params), bound, label);
      for (let poolTokens = 0n; poolTokens <= params.saleInventory; poolTokens++) {
        const at = label + ", deduction " + poolTokens;
        if (poolTokens > bound) {
          assert.throws(() => engine.recalibrateForDeductions(params, { poolTokens }), infeasible, at);
          continue;
        }
        const { openingPrice, terminalPrice, ...rest } = engine.recalibrateForDeductions(params, { poolTokens });
        const sale = params.saleInventory - poolTokens;
        const { openingPrice: _opening, terminalPrice: _terminal, ...before } = params;
        assert.deepEqual(rest, { ...before, saleInventory: sale, grossPoolTokens: params.grossPoolTokens + poolTokens }, at);
        // Opening price is target * pool / sale^2 and terminal price is target / pool, both exact.
        assert.equal(openingPrice.numerator * sale * sale,
          params.netQuoteTarget * params.netPoolTokens * openingPrice.denominator, at);
        assert.equal(terminalPrice.numerator * params.netPoolTokens, params.netQuoteTarget * terminalPrice.denominator, at);
      }
    }
  });

  test(policy.name + " holds the same deduction edge at Configuration A size", () => {
    const bound = 599999999999999n;
    assert.equal(engine.maxDeduction(configurationA), bound);
    for (const poolTokens of [0n, 1n, bound - 1n, bound]) {
      const revised = engine.recalibrateForDeductions(configurationA, { poolTokens });
      assert.equal(revised.saleInventory, 800000000000000n - poolTokens);
      assert.equal(revised.grossPoolTokens, 200000000000000n + poolTokens);
    }
    for (const poolTokens of [bound + 1n, bound + 2n, 799999999999999n, 800000000000000n]) {
      assert.throws(() => engine.recalibrateForDeductions(configurationA, { poolTokens }), infeasible);
    }
    // More than the whole sale, and a negative deduction, fail an earlier range check instead.
    for (const poolTokens of [800000000000001n, 1n << 64n, -1n]) {
      assert.throws(() => engine.recalibrateForDeductions(configurationA, { poolTokens }), { name: "RangeError" });
    }
  });

  test(policy.name + " refuses to open or price an allocation past the bound", () => {
    // The toy sale after one deduction too many: three sale tokens against a net pool of three.
    const past = { ...toy, saleInventory: 3n, grossPoolTokens: 12n };
    assert.throws(() => engine.solve(past), infeasible);
    assert.throws(() => engine.priceAt(past, 0n), infeasible);
    // Allocations that do not add up to the fixed supply are refused too.
    assert.throws(() => engine.solve({ ...toy, maxSupply: 16n }), infeasible);
    assert.throws(() => engine.solve({ ...toy, maxSupply: 14n, teamTokens: -1n }), infeasible);
  });
}

test("the exact policy never encodes fractional Configuration A seeds in a v1 state", () => {
  // 800^2 / 600 and 25 * 200 / 600 in base units: neither seed is a whole number.
  assert.deepEqual(ExactRationalPolicy.opening(idealOpening(configurationA)), {
    x: { numerator: 3200000000000000n, denominator: 3n }, y: { numerator: 25000000000n, denominator: 3n } });
  const exact = conformanceEngine(ExactRationalPolicy);
  assert.throws(() => exact.solve(configurationA), fractional);
  assert.throws(() => runCurveProperties(exact, configurationA, 0), fractional);

  // The integer policy rounds tokens down and quote up. Each exact-policy method that takes a
  // state must also refuse that rounded one.
  const rounded = conformanceEngine(ConservativeIntegerPolicy).solve(configurationA);
  assert.deepEqual(rounded, { tokensSold: 0n, actualQuoteReserve: 0n,
    virtualTokenReserve: 1066666666666666n, virtualQuoteReserve: 8333333334n });
  assert.throws(() => exact.graduationThreshold(configurationA, rounded), fractional);
  assert.throws(() => exact.quoteBuy(configurationA, rounded, { side: "buy", amountIn: 1n, rounding: "floor" }), fractional);
  assert.throws(() => exact.quoteSell(configurationA, rounded, { side: "sell", amountIn: 1n, rounding: "floor" }), fractional);
});

test("one fractional seed alone is refused by the exact policy and rounded by the integer policy", () => {
  const exact = conformanceEngine(ExactRationalPolicy), integer = conformanceEngine(ConservativeIntegerPolicy);
  const cases = [
    // 8^2 / 5 tokens is fractional while 10 * 3 / 5 quote is whole.
    ["token seed", { ...toy, maxSupply: 11n, saleInventory: 8n, netQuoteTarget: 10n }, 12n, 6n],
    // 12^2 / 9 tokens is whole while 10 * 3 / 9 quote is fractional.
    ["quote seed", { ...toy, netQuoteTarget: 10n }, 16n, 4n],
  ];
  for (const [label, allocation, virtualTokenReserve, virtualQuoteReserve] of cases) {
    const params = exact.recalibrateForDeductions(allocation, { poolTokens: 0n });
    assert.throws(() => exact.solve(params), fractional, label);
    assert.deepEqual(integer.solve(params), { tokensSold: 0n, actualQuoteReserve: 0n, virtualTokenReserve, virtualQuoteReserve }, label);
  }
});

test("both policies open the same v1 state when the seeds are whole numbers", () => {
  for (const policy of policies) {
    assert.deepEqual(conformanceEngine(policy).solve(toy),
      { tokensSold: 0n, actualQuoteReserve: 0n, virtualTokenReserve: 16n, virtualQuoteReserve: 3n }, policy.name);
  }
});
