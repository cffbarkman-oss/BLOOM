import assert from "node:assert/strict";
import { test } from "node:test";
import { parseBaseUnits, type BaseUnitDomain } from "../src/index.js";

// All inputs are synthetic strings, not observed amounts.
const domains = ["signed", "unsigned", "positive"] as const;
const refusal = { name: "TypeError", message: "invalid decimal base units" } as const;
type Expected = bigint | "refused";

function check(units: unknown, domain: unknown, expected: Expected, label: string): void {
  const parse = () => parseBaseUnits(units as string, domain as BaseUnitDomain);
  if (expected === "refused") assert.throws(parse, refusal, label);
  else assert.equal(parse(), expected, label);
}

test("base-unit table: each domain accepts only canonical integer strings", () => {
  const long = "1" + "0".repeat(398) + "7";
  assert.equal(long.length, 400);
  const longValue = 10n ** 399n + 7n;
  // Columns: input, signed, unsigned, positive.
  const rows: readonly (readonly [unknown, Expected, Expected, Expected])[] = [
    ["0", 0n, 0n, "refused"],
    ["-0", "refused", "refused", "refused"],
    ["00", "refused", "refused", "refused"],
    ["-00", "refused", "refused", "refused"],
    ["-01", "refused", "refused", "refused"],
    ["+1", "refused", "refused", "refused"],
    [" 1", "refused", "refused", "refused"],
    ["1\n", "refused", "refused", "refused"],
    ["-0\n", "refused", "refused", "refused"],
    ["\uff11", "refused", "refused", "refused"], // fullwidth digit one
    ["1e3", "refused", "refused", "refused"],
    ["1", 1n, 1n, 1n],
    ["-1", -1n, "refused", "refused"],
    ["-10", -10n, "refused", "refused"],
    [long, longValue, longValue, longValue],
    ["-" + long, -longValue, "refused", "refused"],
    ["0" + long, "refused", "refused", "refused"],
    ["-" + "0".repeat(400), "refused", "refused", "refused"],
    [1, "refused", "refused", "refused"],
    [-0, "refused", "refused", "refused"],
    [0n, "refused", "refused", "refused"],
    [null, "refused", "refused", "refused"],
    [["1"], "refused", "refused", "refused"],
  ];
  for (const [units, ...expected] of rows) {
    const label = typeof units === "string" ? JSON.stringify(units) : typeof units + " " + String(units);
    domains.forEach((domain, index) => check(units, domain, expected[index]!, label + " " + domain));
    check(units, undefined, expected[0], label + " default domain");
  }
});

test("an unknown domain is refused even for a canonical string", () => {
  for (const domain of ["", "SIGNED", "negative", "toString", "__proto__", null, 1]) {
    for (const units of ["0", "1", "-0"]) check(units, domain, "refused", units + " " + String(domain));
  }
});

test("every short string is accepted exactly when printing its value gives it back", () => {
  /** Uses no pattern: a string is canonical when BigInt prints the same text. */
  const canonical = (units: string): bigint | undefined => {
    try {
      const value = BigInt(units);
      return value.toString() === units ? value : undefined;
    } catch {
      return undefined;
    }
  };
  const inDomain: Readonly<Record<BaseUnitDomain, (value: bigint) => boolean>> = {
    signed: () => true,
    unsigned: value => value >= 0n,
    positive: value => value > 0n,
  };
  const accepted: Record<BaseUnitDomain, number> = { signed: 0, unsigned: 0, positive: 0 };
  let layer = [""];
  for (let length = 0; length <= 4; length++) {
    for (const units of layer) {
      const value = canonical(units);
      for (const domain of domains) {
        const expected = value !== undefined && inDomain[domain](value) ? value : "refused";
        if (expected !== "refused") accepted[domain]++;
        check(units, domain, expected, JSON.stringify(units) + " " + domain);
      }
    }
    layer = layer.flatMap(prefix => ["-", "+", "0", "1", "9", " ", "\n", ".", "e", "x"].map(next => prefix + next));
  }
  // Positive: 2 + 6 + 18 + 54 = 80. Zero: 1. Negative, after the sign: 2 + 6 + 18 = 26.
  assert.deepEqual(accepted, { signed: 107, unsigned: 81, positive: 80 });
});
