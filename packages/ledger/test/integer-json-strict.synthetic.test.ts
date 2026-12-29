import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { isDeepStrictEqual } from "node:util";
import { decodeRecord, encodeRecord } from "../src/codec.js";
import { LedgerConfigError, loadLedgerConfig } from "../src/config.js";
import { parseIntegerJson } from "../src/integer-json.js";
import { FileLedgerStore } from "../src/store.js";
import { syntheticJournal } from "./fixtures/records.synthetic.js";

const repeatedName = "Repeated object name in ledger JSON";

test("decodeRecord refuses repeated amounts and escape-equivalent asset decimals", () => {
  const record = syntheticJournal();
  const wire = encodeRecord(record);
  assert.deepEqual(decodeRecord(wire), record);
  for (const line of [
    wire.replace("{", '{"amount":"1",'),
    wire.replace('"asset":{', '"asset":{"\\u0064ecimals":0,'),
  ]) {
    assert.deepEqual(JSON.parse(line), JSON.parse(wire));
    assert.throws(() => decodeRecord(line), { message: repeatedName });
  }
});

test("loadLedgerConfig refuses repeated planning and nested boost fields", t => {
  const dir = mkdtempSync(join(tmpdir(), "bark-ledger-config-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "planning.synthetic.json");
  const config = loadLedgerConfig();
  const wire = JSON.stringify(config);
  for (const text of [
    wire.replace("{", '{"holderPeriodHours":1,'),
    wire.replace('"boostCap":{', '"boostCap":{"window\\u0044ays":1,'),
  ]) {
    assert.deepEqual(JSON.parse(text), config);
    writeFileSync(path, text);
    assert.throws(() => loadLedgerConfig(path), (error: unknown) => {
      assert.ok(error instanceof LedgerConfigError);
      assert.equal(error.message, "Invalid ledger configuration JSON");
      assert.ok(error.cause instanceof Error);
      assert.equal(error.cause.message, repeatedName);
      return true;
    });
  }
});

test("repeated names fail with a fixed message at any depth", () => {
  const nest = (inner: string) => '{"x":['.repeat(20_000) + inner + "]}".repeat(20_000);
  assert.doesNotThrow(() => parseIntegerJson(nest('{"synthetic":true}')));
  for (const text of [
    '{"":1,"":1}',
    '{"amount":1, "other":[] ,\n"amount"\t:2}',
    '{"__proto__":{"hidden":1},"__proto__":null}',
    '[{"🚀":1,"\\ud83d\\ude80":2}]',
    '{"a":[{"\\"":0,"\\u0022":0}]}',
    nest('{"synthetic":true,"synthetic":false}'),
  ]) assert.throws(() => parseIntegerJson(text), { message: repeatedName });
});

test("object names stay local and strings cannot introduce tokens", () => {
  const text = '[{"a":{"a":1}},{"a":2},{"A":3,"a":4},{"é":5,"e\\u0301":6},{"__proto__":null}]';
  assert.deepEqual(parseIntegerJson(text), JSON.parse(text));
  const quoted = JSON.stringify({ '":1.5': 'synthetic \\"x":1e-4\\' });
  assert.deepEqual(parseIntegerJson("[" + quoted + ",-1.20e1,300E-2,0.00]"), [JSON.parse(quoted), -12, 3, 0]);
  for (const literal of ["1.00000000000000001", "301e-2", "1e-9999"]) {
    assert.throws(() => parseIntegerJson("[" + quoted + "," + literal + "]"),
      { message: "Expected exact ledger integer literal" });
  }
});

test("invalid syntax takes precedence over repeated names and fractional literals", () => {
  for (const text of ['{"a":1,"a":2,}', '[1.5,"unterminated', '"\\x41"']) {
    assert.throws(() => JSON.parse(text), (error: unknown) => {
      assert.ok(error instanceof SyntaxError);
      assert.throws(() => parseIntegerJson(text), error);
      return true;
    });
  }
});

// Exceeds the whole-string regular expression's stack limit.
const longValue = "x".repeat(9_000_000) + '"synthetic":0.1\n\\';

test("multi-megabyte strings survive JSON decoding intact", () => {
  assert.ok(parseIntegerJson(JSON.stringify(longValue)) === longValue);
});

test("FileLedgerStore reopens a journal with a multi-megabyte evidence reason", t => {
  const dir = mkdtempSync(join(tmpdir(), "bark-ledger-reopen-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "ledger.synthetic.jsonl");
  const record = syntheticJournal({ evidence: { status: "unavailable", reason: longValue } });
  assert.equal(new FileLedgerStore(path).append(record), "appended");
  assert.ok(isDeepStrictEqual(new FileLedgerStore(path).records(), [record]));
});
