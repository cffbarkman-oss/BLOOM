import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const records = readFileSync(new URL("../../migrations/001_records.sql", import.meta.url), "utf8");
const immutability = readFileSync(new URL("../../migrations/002_append_only.sql", import.meta.url), "utf8");

test("reference SQL defines all four record tables and mutation-denial triggers", () => {
  for (const table of ["journal_entries", "entitlements", "accrual_periods", "claim_receipts"]) {
    assert.match(records, new RegExp("CREATE TABLE ledger_" + table + " \\("));
    assert.match(immutability, new RegExp("BEFORE UPDATE OR DELETE ON ledger_" + table + "\\b"));
    assert.match(immutability, new RegExp("BEFORE TRUNCATE ON ledger_" + table + "\\b"));
  }
  assert.match(immutability, /RAISE EXCEPTION 'ledger record history is append-only'/);
});

test("reference SQL declares receipt and journal ids and idempotency keys unique", () => {
  for (const table of ["journal_entries", "claim_receipts"]) {
    const definition = records.split("CREATE TABLE ledger_" + table + " (")[1]!.split("\n);")[0]!;
    assert.match(definition, /id text PRIMARY KEY/);
    assert.match(definition, /idempotency_key text NOT NULL UNIQUE/);
    assert.match(definition, /amount text NOT NULL/);
  }
});

test("reference migration ordering is transactional and explicitly revokes append-history mutations", () => {
  // Static declarations only; there is no SQL adapter or deployed database.
  for (const migration of [records, immutability]) {
    const statements = migration.replace(/^--.*$/gm, "").trim();
    assert.ok(statements.startsWith("BEGIN;"));
    assert.ok(statements.endsWith("COMMIT;"));
    assert.doesNotMatch(statements, /\b(?:DROP|ALTER)\s+TABLE\b/i);
  }
  for (const table of ["journal_entries", "entitlements", "accrual_periods", "claim_receipts"]) {
    const definition = records.split("CREATE TABLE ledger_" + table + " (")[1]!.split("\n);")[0]!;
    assert.match(definition, /id text PRIMARY KEY/);
    assert.match(definition, /recorded_at timestamptz NOT NULL/);
    assert.match(definition, /synthetic boolean CHECK \(synthetic IS TRUE OR synthetic IS NULL\)/);
    const revoke = /REVOKE UPDATE, DELETE, TRUNCATE ON\s+([\s\S]+?)\s+FROM PUBLIC;/.exec(immutability);
    assert.ok(revoke);
    assert.ok(revoke[1].split(/,\s*/).includes("ledger_" + table));
  }
  assert.match(records, /carried_fraction_millionths text NOT NULL/);
});
