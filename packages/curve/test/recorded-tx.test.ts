import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("../../../../scripts/recorded-tx-check.mjs", import.meta.url));
const example = fileURLToPath(new URL("../../../../docs/fixtures/recorded-tx.synthetic.json", import.meta.url));

type Row = Record<string, unknown>;
type Fixture = {
  [field: string]: unknown;
  preTokenBalances: Row[];
  postTokenBalances: Row[];
  providerIntegers: Row[];
};

function fixture(): Fixture {
  return JSON.parse(readFileSync(example, "utf8")) as Fixture;
}

type Fault = {
  name: string;
  change: (value: Fixture) => void;
  expected: string;
  suffix?: string;
};

function assertRejected(faults: readonly Fault[]): void {
  const directory = mkdtempSync(join(tmpdir(), "bark-recorded-tx-"));
  try {
    const files = faults.map(fault => {
      const file = join(directory, fault.name + (fault.suffix ?? ".synthetic.json"));
      const value = fixture();
      fault.change(value);
      writeFileSync(file, JSON.stringify(value));
      return file;
    });
    // Check that a later valid file does not hide a prior failure.
    const run = spawnSync(process.execPath, [script, ...files, example], { encoding: "utf8" });
    assert.equal(run.error, undefined);
    assert.equal(run.status, 1, run.stderr);
    assert.match(run.stdout, /recorded-tx\.synthetic\.json: valid synthetic fixture shape/);
    const lines = run.stderr.trimEnd().split("\n");
    assert.equal(lines.length, faults.length, run.stderr);
    for (const [index, fault] of faults.entries()) {
      const line = lines[index];
      assert.ok(line.startsWith(fault.name + (fault.suffix ?? ".synthetic.json") + ": "), line);
      assert.ok(line.includes(fault.expected), line);
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

test("recorded-tx synthetic fixture and default validator invocation preserve exact large integer strings", () => {
  const value = fixture();
  assert.equal(value.synthetic, true);
  assert.equal(value.slot, "9007199254740993");
  assert.equal(value.preTokenBalances[0].amount, "9007199254740993");
  assert.equal(value.postTokenBalances[0].amount, "9007199254740992");
  assert.equal(value.providerIntegers[0].value, "340282366920938463463374607431768211455");
  assert.equal(value.providerIntegers[1].value, "-1");
  const run = spawnSync(process.execPath, [script], { encoding: "utf8" });
  assert.equal(run.error, undefined);
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /valid synthetic fixture shape \(not parity\)/);
});

test("recorded-tx validator checks required observations, provenance, marker and filename", () => {
  const required = ["schemaVersion", "synthetic", "programId", "slot", "preTokenBalances",
    "postTokenBalances", "providerIntegers", "source", "licenceNote"];
  assertRejected([
    ...required.map(field => ({
      name: "missing-" + field,
      change: (value: Fixture) => { delete value[field]; },
      expected: "$." + field + ": required field",
    })),
    { name: "not-synthetic", change: value => { value.synthetic = false; }, expected: "$.synthetic: wrong constant" },
    { name: "version", change: value => { value.schemaVersion = 2; }, expected: "$.schemaVersion: wrong constant" },
    { name: "filename", change: () => {}, expected: "fixture filename", suffix: ".json" },
    { name: "blank-source", change: value => { value.source = " \n"; }, expected: "$.source: invalid string" },
    { name: "blank-licence", change: value => { value.licenceNote = ""; }, expected: "$.licenceNote: invalid string" },
  ]);
});

test("recorded-tx validator rejects noncanonical or non-string slot and amount representations", () => {
  const invalid = [0, 1.5, null, true, "", "-1", "+1", "00", "-0", "01", "1.0",
    "1e3", "0x1", "1 ", " 1", "1\n", "1\r", "1\u2028", "unknown"];
  assertRejected(invalid.flatMap((input, index) => [
    { name: "slot-" + index, change: value => { value.slot = input; }, expected: "$.slot: invalid string" },
    {
      name: "pre-" + index, change: value => { value.preTokenBalances[0].amount = input; },
      expected: "$.preTokenBalances[0].amount: invalid string",
    },
    {
      name: "post-" + index, change: value => { value.postTokenBalances[0].amount = input; },
      expected: "$.postTokenBalances[0].amount: invalid string",
    },
  ] satisfies Fault[]));
});

test("recorded-tx validator rejects lossy or noncanonical provider integer representations", () => {
  const invalid = [9007199254740992, null, "-0", "-01", "+1", "01", "1e3", "1.5",
    "0x1", " -2", "-2\n", "unknown"];
  assertRejected(invalid.map((input, index) => ({
    name: "integer-" + index,
    change: value => { value.providerIntegers[0].value = input; },
    expected: "$.providerIntegers[0].value: invalid string",
  })));
});

test("recorded-tx validator requires identified rows with explicit decimal scales and closed shapes", () => {
  assertRejected([
    { name: "unknown-root", change: value => { value.extra = "unexpected"; }, expected: "$: unexpected field" },
    { name: "unknown-row", change: value => { value.preTokenBalances[0].extra = 1; }, expected: "$.preTokenBalances[0]: unexpected field" },
    { name: "bad-rows", change: value => { value.postTokenBalances = [] as Row[]; }, expected: "$.postTokenBalances: empty list" },
    {
      name: "empty-provider", change: value => { value.providerIntegers = []; },
      expected: "$.providerIntegers: empty list",
    },
    ...["tokenAccount", "mint", "tokenProgramId", "decimals", "amount"].map(field => ({
      name: "missing-balance-" + field,
      change: (value: Fixture) => { delete value.preTokenBalances[0][field]; },
      expected: "$.preTokenBalances[0]." + field + ": required field",
    })),
    ...[-1, 1.5, 256, "6", null].map((input, index) => ({
      name: "decimals-" + index,
      change: (value: Fixture) => { value.preTokenBalances[0].decimals = input; },
      expected: "$.preTokenBalances[0].decimals: invalid integer",
    })),
    {
      name: "missing-provider", change: value => { delete value.providerIntegers[0].value; },
      expected: "$.providerIntegers[0].value: required field",
    },
    {
      name: "extra-provider", change: value => { value.providerIntegers[0].extra = 0; },
      expected: "$.providerIntegers[0]: unexpected field",
    },
  ]);
});

test("recorded-tx validator rejects ambiguous repeated account or provider observations", () => {
  assertRejected([
    {
      name: "duplicate-pre", change: value => { value.preTokenBalances[1].tokenAccount = value.preTokenBalances[0].tokenAccount; },
      expected: "$.preTokenBalances: duplicate tokenAccount",
    },
    {
      name: "duplicate-post", change: value => { value.postTokenBalances[1].tokenAccount = value.postTokenBalances[0].tokenAccount; },
      expected: "$.postTokenBalances: duplicate tokenAccount",
    },
    {
      name: "duplicate-provider", change: value => { value.providerIntegers[1].name = value.providerIntegers[0].name; },
      expected: "$.providerIntegers: duplicate name",
    },
  ]);
});

test.todo("TODO(frontier: F2) FRONTIER-WORK final fill: exact field-wise provider parity against qualified recorded transaction evidence (Q01)");
