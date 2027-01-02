import assert from "node:assert/strict";
import { test } from "node:test";
import { loadLedgerConfig, parseLedgerConfig } from "../src/config.js";
import { decodeRecord, encodeRecord, parseRecord } from "../src/codec.js";
import { syntheticJournal } from "./fixtures/records.synthetic.js";

// Bounded, local, synthetic validation inputs only.
const synthetic = { synthetic: true, huge: "x".repeat(32_768), unsafe: Number.MAX_SAFE_INTEGER + 1, reserved: JSON.parse('{"__proto__":null}') as Record<string, unknown> };

test("synthetic ledger config rejects malformed planning fields", () => {
  const config = loadLedgerConfig();
  for (const input of [null, [], synthetic.huge, synthetic.unsafe, "-1",
    { ...config, ...synthetic.reserved },
    { ...config, status: synthetic.huge },
    { ...config, holderPeriodHours: synthetic.unsafe },
    { ...config, holderPeriodHours: "-1" },
    { ...config, boostCap: { ...config.boostCap, ...synthetic.reserved } },
  ]) assert.throws(() => parseLedgerConfig(input));
  assert.deepEqual(parseLedgerConfig(config), config);
});

test("synthetic ledger record parser distinguishes wire strings from typed values", () => {
  const record = syntheticJournal();
  const wire = JSON.parse(encodeRecord(record));
  for (const input of [null, [], synthetic.huge, synthetic.unsafe, "-1",
    { ...wire, ...synthetic.reserved }, { ...wire, kind: synthetic.huge },
    { ...wire, amount: synthetic.unsafe }, { ...wire, amount: "-01" },
    { ...wire, amount: "-0" }, { ...wire, amount: "-1\n" }, { ...wire, amount: "-1" },
    { ...wire, asset: { ...wire.asset, decimals: synthetic.unsafe } },
    { ...wire, asset: { ...wire.asset, ...synthetic.reserved } },
  ]) assert.throws(() => parseRecord(input, true));
  assert.throws(() => parseRecord({ ...record, amount: "-1" }, false));
  // The sign alone decides here: the same wide magnitude is kept to the last unit.
  const wide = syntheticJournal({ amount: 9007199254740993n });
  assert.deepEqual(decodeRecord(encodeRecord(wide)), wide);
  assert.throws(() => parseRecord({ ...wide, amount: -wide.amount }, false), /nonnegative ledger quantity: amount/);
  assert.deepEqual(parseRecord(wire, true), record);
});

test("ledger record decoder rejects integer metadata rounded by raw JSON parsing", () => {
  const record = syntheticJournal();
  const wire = encodeRecord(record);
  const decimals = '"decimals":' + record.asset.decimals;
  assert.ok(wire.includes(decimals));
  assert.deepEqual(decodeRecord(wire.replace(decimals, decimals + ".0")), record);
  assert.throws(() => decodeRecord(wire.replace(decimals, decimals + ".00000000000000001")), /exact ledger integer/);
});
