// Synthetic, offline inputs only. Every read count and credit price below is made up. None comes from a provider.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createContext, runInContext } from "node:vm";
import ts from "typescript";
import { bridgeQuoteBudget, type BridgeQuoteProvider, type BridgeQuoteTerms } from "../src/bridge-quote-budget.js";

const PROVIDERS = ["mayan-swift", "debridge-dln"] as const;
const TERMS = ["quoteReads", "creditsPerRead"] as const;
const MAX = Number.MAX_SAFE_INTEGER;

/** Known terms for both bridges. All four differ, so a mixed-up term changes the result. */
const known = () => ({
  "mayan-swift": { quoteReads: 1_200, creditsPerRead: 3 },
  "debridge-dln": { quoteReads: 900, creditsPerRead: 7 },
});
const KNOWN_ESTIMATES = {
  "mayan-swift": { state: "estimated", quoteReads: 1_200, creditsPerRead: 3, credits: 3_600 },
  "debridge-dln": { state: "estimated", quoteReads: 900, creditsPerRead: 7, credits: 6_300 },
};

const other = (provider: BridgeQuoteProvider): BridgeQuoteProvider =>
  provider === "mayan-swift" ? "debridge-dln" : "mayan-swift";

/** Passes values the types forbid, as parsed JSON could. */
const budget = (value: unknown) => bridgeQuoteBudget(value as BridgeQuoteTerms);

/** The known terms with one bridge's entry replaced. */
const withEntry = (provider: BridgeQuoteProvider, entry: unknown) => budget({ ...known(), [provider]: entry });

test("known terms give separate Mayan and deBridge estimates", () => {
  // The whole result: two estimates and nothing else, so no total across the two kinds of credits.
  assert.deepEqual(budget(known()), KNOWN_ESTIMATES);

  const { "mayan-swift": mayan, "debridge-dln": debridge } = known();
  const swapped = budget({ "mayan-swift": debridge, "debridge-dln": mayan });
  assert.equal(swapped["mayan-swift"].credits, 6_300);
  assert.equal(swapped["debridge-dln"].credits, 3_600);
});

test("a missing term makes only its own bridge unknown", () => {
  for (const provider of PROVIDERS) {
    for (const term of TERMS) {
      const { [term]: _removed, ...rest } = known()[provider];
      for (const entry of [rest, { ...rest, [term]: undefined }, { ...rest, [term]: null }]) {
        const result = withEntry(provider, entry);
        // The term that is known stays visible. The missing one is null, never 0.
        assert.deepEqual(result[provider], { state: "unknown", quoteReads: null, creditsPerRead: null, ...rest, credits: null });
        assert.deepEqual(result[other(provider)], KNOWN_ESTIMATES[other(provider)]);
      }
    }
  }
});

test("a bridge without any terms is unknown", () => {
  const unknown = { state: "unknown", quoteReads: null, creditsPerRead: null, credits: null };
  for (const provider of PROVIDERS) {
    for (const entry of [undefined, null, {}]) {
      const result = withEntry(provider, entry);
      assert.deepEqual(result[provider], unknown);
      assert.deepEqual(result[other(provider)], KNOWN_ESTIMATES[other(provider)]);
    }
  }
  assert.deepEqual(budget({}), { "mayan-swift": unknown, "debridge-dln": unknown });
});

test("a supplied zero is known, but never stands in for a missing term", () => {
  assert.deepEqual(budget({
    "mayan-swift": { quoteReads: 0, creditsPerRead: 3 },
    "debridge-dln": { quoteReads: 900, creditsPerRead: 0 },
  }), {
    "mayan-swift": { state: "estimated", quoteReads: 0, creditsPerRead: 3, credits: 0 },
    "debridge-dln": { state: "estimated", quoteReads: 900, creditsPerRead: 0, credits: 0 },
  });
  assert.deepEqual(budget({ "mayan-swift": { quoteReads: 0 }, "debridge-dln": { creditsPerRead: 0 } }), {
    "mayan-swift": { state: "unknown", quoteReads: 0, creditsPerRead: null, credits: null },
    "debridge-dln": { state: "unknown", quoteReads: null, creditsPerRead: 0, credits: null },
  });
});

test("negative zero is given back as plain zero", () => {
  // Strict deepEqual tells -0 from 0. Number formatters do too, and print "-0".
  assert.deepEqual(withEntry("mayan-swift", { quoteReads: -0, creditsPerRead: 3 })["mayan-swift"],
    { state: "estimated", quoteReads: 0, creditsPerRead: 3, credits: 0 });
});

test("an estimate is exact up to the safe integer limit and refused above it", () => {
  // 2^53 - 1 = 6,361 * 1,416,003,655,831. One more read no longer fits.
  for (const provider of PROVIDERS) {
    assert.equal(withEntry(provider, { quoteReads: 1_416_003_655_831, creditsPerRead: 6_361 })[provider].credits, MAX);
    assert.equal(withEntry(provider, { quoteReads: MAX, creditsPerRead: 1 })[provider].credits, MAX);
    const tooLarge = { name: "RangeError", message: provider + " credits exceed the safe integer range" };
    assert.throws(() => withEntry(provider, { quoteReads: 1_416_003_655_832, creditsPerRead: 6_361 }), tooLarge);
    // 2^53 itself is the first product that is out of range.
    assert.throws(() => withEntry(provider, { quoteReads: 2 ** 27, creditsPerRead: 2 ** 26 }), tooLarge);
    assert.throws(() => withEntry(provider, { quoteReads: MAX, creditsPerRead: MAX }), tooLarge);
  }
});

test("a malformed term is refused by name, also when the other term is missing", () => {
  const malformed = [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, MAX + 1, "3", "", 3n, true, false, [3], { valueOf: () => 3 }];
  for (const provider of PROVIDERS) {
    for (const term of TERMS) {
      const refusal = {
        name: "RangeError",
        message: provider + " " + term + " must be a non-negative safe integer, or null when it is not known",
      };
      for (const value of malformed) {
        assert.throws(() => withEntry(provider, { ...known()[provider], [term]: value }), refusal);
        assert.throws(() => withEntry(provider, { [term]: value }), refusal);
      }
    }
  }
});

test("terms that are not plain objects are refused, never read as missing ones", () => {
  class Entry { quoteReads = 1; creditsPerRead = 1; }
  const wrong = [0, 3, "", "terms", true, false, [], [1, 1], new Entry(), () => known()];
  for (const value of [undefined, null, ...wrong]) {
    assert.throws(() => budget(value), { name: "TypeError", message: "bridge quote terms must be a plain object" });
  }
  for (const provider of PROVIDERS) {
    for (const value of wrong) {
      assert.throws(() => withEntry(provider, value), { name: "TypeError", message: provider + " terms must be a plain object" });
    }
  }
});

test("a misspelt name fills nothing in, so its term stays missing", () => {
  const result = budget({ mayan: known()["mayan-swift"], "debridge-dln": { quoteReads: 900, creditPerRead: 7 } });
  // Exactly the two bridges: the unknown name gets no estimate of its own either.
  assert.deepEqual(result, {
    "mayan-swift": { state: "unknown", quoteReads: null, creditsPerRead: null, credits: null },
    "debridge-dln": { state: "unknown", quoteReads: 900, creditsPerRead: null, credits: null },
  });
});

test("parsed JSON and records without a prototype are read like literals", () => {
  assert.deepEqual(budget(JSON.parse(JSON.stringify(known()))), KNOWN_ESTIMATES);
  const bare = (fields: object): object => Object.assign(Object.create(null), fields);
  const { "mayan-swift": mayan, "debridge-dln": debridge } = known();
  assert.deepEqual(budget(bare({ "mayan-swift": bare(mayan), "debridge-dln": bare(debridge) })), KNOWN_ESTIMATES);
});

test("an inherited value never fills in a missing term", () => {
  const polluted = Object.prototype as unknown as Record<string, unknown>;
  try {
    polluted.creditsPerRead = 5;
    polluted["debridge-dln"] = { quoteReads: 2, creditsPerRead: 2 };
    const result = budget({ "mayan-swift": { quoteReads: 1_200 } });
    assert.equal(result["mayan-swift"].state, "unknown");
    assert.equal(result["mayan-swift"].creditsPerRead, null);
    assert.equal(result["debridge-dln"].state, "unknown");
    assert.equal(result["debridge-dln"].quoteReads, null);
  } finally {
    delete polluted.creditsPerRead;
    delete polluted["debridge-dln"];
  }
});

test("each supplied field is read once, so a getter cannot change a checked term", () => {
  const reads: string[] = [];
  /** Gives the value on the first read and NaN on every later one. */
  const once = (name: string, value: unknown) => ({
    enumerable: true,
    get: () => {
      const first = !reads.includes(name);
      reads.push(name);
      return first ? value : Number.NaN;
    },
  });
  const entry = (provider: BridgeQuoteProvider) => Object.defineProperties({}, {
    quoteReads: once(provider + ".quoteReads", known()[provider].quoteReads),
    creditsPerRead: once(provider + ".creditsPerRead", known()[provider].creditsPerRead),
  });
  const terms = Object.defineProperties({}, {
    "mayan-swift": once("mayan-swift", entry("mayan-swift")),
    "debridge-dln": once("debridge-dln", entry("debridge-dln")),
  });
  assert.deepEqual(budget(terms), KNOWN_ESTIMATES);
  assert.deepEqual(reads, [
    "mayan-swift", "mayan-swift.quoteReads", "mayan-swift.creditsPerRead",
    "debridge-dln", "debridge-dln.quoteReads", "debridge-dln.creditsPerRead",
  ]);
});

test("the result is a frozen copy that later edits cannot change", () => {
  const terms = known();
  const result = budget(terms);
  assert.deepEqual(terms, known());
  terms["mayan-swift"].creditsPerRead = 99;
  terms["debridge-dln"].quoteReads = 0;
  assert.deepEqual(result, KNOWN_ESTIMATES);

  const unknown = budget({});
  for (const value of [result, ...Object.values(result), unknown, ...Object.values(unknown)]) assert.ok(Object.isFrozen(value));
});

test("the preview works without any host access, so it cannot sign, send or pay", () => {
  const compiled = readFileSync(new URL("../src/bridge-quote-budget.js", import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(compiled, { compilerOptions: { module: ts.ModuleKind.CommonJS } });
  // A bare context has no network, files, keys, timers or modules. Code that reached for one would throw.
  const bare = createContext({ exports: {}, given: JSON.stringify(known()) });
  for (const name of ["require", "process", "fetch", "crypto", "setTimeout"]) {
    assert.equal(runInContext("typeof " + name, bare), "undefined", name);
  }
  runInContext(outputText, bare);
  const result: unknown = runInContext("JSON.stringify(exports.bridgeQuoteBudget(JSON.parse(given)))", bare);
  assert.deepEqual(JSON.parse(String(result)), KNOWN_ESTIMATES);
});
