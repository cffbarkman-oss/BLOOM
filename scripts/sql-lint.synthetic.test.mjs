import test from "node:test";
import assert from "node:assert/strict";
import { sqlLintProblems } from "./sql-lint.mjs";

const header = [
  "-- Purpose: synthetic schema lint witness",
  "-- Reversible: no",
  "-- Down: no automatic rollback",
  "-- Source: packages/project/sql/0001_project.sql",
].join("\n");
const file = (body, name = "0001_records.sql", metadata = header) => ({
  synthetic: true, name, sql: metadata + "\n" + body + "\n",
});
const table = "CREATE TABLE records (id TEXT PRIMARY KEY, amount NUMERIC(78,0) NOT NULL);";
const problems = (body) => sqlLintProblems([file(body)]);
const reports = (body, pattern) => assert.match(problems(body).join("\n"), pattern);

test("synthetic migration names and unique slugs form a continuous sequence", () => {
  assert.deepEqual(sqlLintProblems([file(table)]), []);
  assert.match(sqlLintProblems([file(table, "0002_records.sql")]).join("\n"), /expected migration number 0001/);
  assert.match(sqlLintProblems([file(table, "0001_Records.sql")]).join("\n"), /filename/);
  assert.match(sqlLintProblems([file(table), file(table, "0002_records.sql")]).join("\n"), /duplicate migration slug/);
  assert.match(sqlLintProblems([]).join("\n"), /no migration files/);
});

test("synthetic headers require substantive purpose, reversibility, down notes and source", () => {
  for (const key of ["Purpose", "Reversible", "Down", "Source"]) {
    const metadata = header.split("\n").filter(line => !line.startsWith("-- " + key + ":")).join("\n");
    assert.match(sqlLintProblems([file(table, undefined, metadata)]).join("\n"), /header/);
  }
  assert.match(sqlLintProblems([file(table, undefined, header.replace("Reversible: no", "Reversible: maybe"))]).join("\n"), /header/);
});

test("synthetic destructive statements require a scoped reason marker", () => {
  for (const statement of ["DROP TABLE records;", "TRUNCATE TABLE records;", "DELETE FROM records;", "UPDATE records SET amount = 1;", "ALTER TABLE records DROP COLUMN amount;"]) {
    reports(table + "\n" + statement, /destructive statement/);
    assert.deepEqual(problems(table + "\n-- destructive: reviewed synthetic operation\n" + statement), []);
  }
  reports(table + "\n-- destructive: one statement only\nSELECT 1;\nDROP TABLE records;", /destructive statement/);
  reports(table + "\n/* -- destructive: not a line marker */\nDROP TABLE records;", /destructive statement/);
  reports(table + "\n-- destructive: \nDROP TABLE records;", /destructive statement/);
});

test("synthetic protection clauses and literals are not destructive statements", () => {
  assert.deepEqual(problems(table + `
    -- DROP is prose, not a command.
    REVOKE UPDATE, DELETE, TRUNCATE ON records FROM PUBLIC;
    CREATE FUNCTION deny_records() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      RAISE EXCEPTION 'record update, delete, truncate and drop forbidden';
    END;
    $$;
    CREATE TRIGGER records_immutable BEFORE UPDATE OR DELETE ON records FOR EACH ROW EXECUTE FUNCTION deny_records();
    CREATE TRIGGER records_no_truncate BEFORE TRUNCATE ON records FOR EACH STATEMENT EXECUTE FUNCTION deny_records();
  `), []);
});

test("synthetic table definitions require a primary key outside literals and CHECK expressions", () => {
  reports("CREATE TABLE records (id TEXT NOT NULL, note TEXT CHECK (note <> 'PRIMARY KEY'));", /PRIMARY KEY/);
  reports("CREATE TABLE records (id TEXT /* PRIMARY KEY */);", /PRIMARY KEY/);
  assert.deepEqual(problems("CREATE TABLE records (id TEXT NOT NULL, PRIMARY KEY (id));"), []);
});

test("synthetic monetary fields require exact storage and non-null declarations", () => {
  reports("CREATE TABLE records (id TEXT PRIMARY KEY, fee_amount BIGINT NOT NULL);", /NUMERIC or TEXT/);
  reports("CREATE TABLE records (id TEXT PRIMARY KEY, amount NUMERIC(78,1) NOT NULL);", /integer precision and scale/);
  reports("CREATE TABLE records (id TEXT PRIMARY KEY, amount NUMERIC NOT NULL);", /integer precision and scale/);
  reports("CREATE TABLE records (id TEXT PRIMARY KEY, amount TEXT CHECK (amount IS NOT NULL));", /NOT NULL/);
  reports("CREATE TABLE records (id TEXT PRIMARY KEY, amount TEXT CHECK (amount <> 'NOT NULL'));", /NOT NULL/);
  reports("CREATE TABLE records (id TEXT PRIMARY KEY, displayed_price DOUBLE PRECISION NOT NULL);", /floating-point/);
  reports("ALTER TABLE records ADD COLUMN cost TEXT;", /NOT NULL/);
  reports("CREATE TABLE records (id TEXT PRIMARY KEY, amount NUMERIC(78,0)[] NOT NULL);", /scalar/);
  reports("CREATE UNLOGGED TABLE records (id TEXT);", /unsupported table declaration/);
  assert.deepEqual(problems("CREATE TABLE records (id TEXT PRIMARY KEY, amount TEXT NOT NULL, fee_amount NUMERIC(78,0) NOT NULL);"), []);
});

test("synthetic variant fields preserve absence only with exact existing guards", () => {
  const ledger = `CREATE TABLE ledger_records (
    id TEXT PRIMARY KEY,
    record_kind TEXT NOT NULL,
    asset TEXT,
    amount TEXT,
    carried_fraction_millionths TEXT,
    CHECK ((record_kind = 'accrualPeriod' AND amount IS NULL AND asset IS NULL) OR
           (record_kind <> 'accrualPeriod' AND amount IS NOT NULL AND asset IS NOT NULL)),
    CHECK ((record_kind = 'entitlement' AND carried_fraction_millionths IS NOT NULL) OR
           (record_kind <> 'entitlement' AND carried_fraction_millionths IS NULL))
  );`;
  assert.deepEqual(problems(ledger), []);
  reports(ledger.replace("record_kind TEXT NOT NULL", "record_kind TEXT"), /NOT NULL/);
  reports(ledger.replace("amount IS NOT NULL AND asset IS NOT NULL", "amount IS NULL AND asset IS NOT NULL"), /NOT NULL/);
  reports(ledger.replace("carried_fraction_millionths IS NULL", "carried_fraction_millionths IS NOT NULL"), /NOT NULL/);
  const paper = `CREATE TABLE paper_receipts (
    id TEXT PRIMARY KEY, kind TEXT NOT NULL, base_asset_id TEXT, side TEXT, quote_request_id TEXT,
    base_units TEXT, quote_units TEXT,
    CHECK ((kind IN ('order-recorded', 'fill-recorded') AND
            base_asset_id IS NOT NULL AND side IS NOT NULL AND base_units IS NOT NULL AND quote_request_id IS NOT NULL)
           OR (kind NOT IN ('order-recorded', 'fill-recorded') AND
               base_asset_id IS NULL AND side IS NULL AND base_units IS NULL AND quote_request_id IS NULL)),
    CHECK ((kind IN ('founding-allocation', 'fill-recorded') AND quote_units IS NOT NULL)
           OR (kind NOT IN ('founding-allocation', 'fill-recorded') AND quote_units IS NULL))
  );`;
  assert.deepEqual(problems(paper), []);
  reports(paper.replace("base_units IS NOT NULL AND", "base_units IS NULL AND"), /NOT NULL/);
  reports(paper.replace("quote_units IS NOT NULL", "quote_units IS NULL"), /NOT NULL/);
});

test("synthetic alert threshold: absence requires full rule configuration", () => {
  const rule = "CREATE TABLE alert_rule_state (id TEXT PRIMARY KEY, rule_json TEXT NOT NULL, min_quote_units TEXT);";
  assert.deepEqual(problems(rule), []);
  reports(rule.replace("rule_json TEXT NOT NULL", "rule_json TEXT"), /NOT NULL/);
  reports(rule.replace("alert_rule_state", "other_rule_state"), /NOT NULL/);
});

test("synthetic index names and globally unique schema identifiers are required", () => {
  assert.deepEqual(problems(table + "CREATE UNIQUE INDEX records_amount_idx ON records (amount);"), []);
  reports(table + "CREATE INDEX amount_index ON records (amount);", /index name/);
  reports(table + "CREATE INDEX records_amount_idx ON records (amount); CREATE INDEX records_amount_idx ON records (id);", /duplicate schema identifier/);
  assert.match(sqlLintProblems([file(table), file(table, "0002_another.sql")]).join("\n"), /duplicate schema identifier/);
});

test("synthetic repository table inventory relies on definitions, not mentions", () => {
  const files = [file(table + "-- CREATE TABLE absent (id TEXT PRIMARY KEY);")];
  assert.match(sqlLintProblems(files, { requiredTables: ["records", "absent"] }).join("\n"), /missing repository contract table absent/);
  assert.deepEqual(sqlLintProblems(files, { requiredTables: ["records"] }), []);
});

test("synthetic malformed SQL comments or quotes fail closed", () => {
  reports(table + "/* unclosed comment", /unterminated SQL/);
  reports(table + "SELECT 'unclosed", /unterminated SQL/);
  reports(table + "SELECT $$unclosed", /unterminated SQL/);
});
