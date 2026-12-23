import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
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

// The body starts on line 5, after the four header lines.
const at = (line, reason, name = "0001_records.sql") => name + ":" + line + ": " + reason;
const DESTRUCTIVE = "destructive statement requires preceding -- destructive: <reason> marker";
const PROCEDURAL = "procedural body must be dollar-quoted so its commands can be checked";

test("synthetic comments, casing and line breaks cannot hide a destructive statement", () => {
  for (const statement of [
    "dRoP tAbLe records;",
    "DROP\n\t/* reason /* nested */ DROP */\n  TABLE -- trailing\n records;",
    "/**/DELETE/**/FROM/**/records;",
    "-- prose\rDROP TABLE records;",
    "/* -- */ TRUNCATE records;",
    "SELECT 1 /* ' */; DROP TABLE records; -- '",
    'SELECT 1 AS "/*"; DROP TABLE records; -- */',
  ]) assert.ok(problems(table + "\n" + statement).some(line => line.endsWith(DESTRUCTIVE)), JSON.stringify(statement));
  for (const statement of ["DISABLE TRIGGER ALL", "disable /* x */ row LEVEL SECURITY", "DISABLE RULE guard"]) {
    reports(table + "ALTER TABLE records " + statement + ";", /destructive statement/);
  }
});

test("synthetic escape strings end where PostgreSQL ends them", () => {
  // A scanner that ignores the backslash reads each DROP as string data.
  for (const literal of ["E'\\''", "e'\\\\\\''", "E'a'\n'\\''", "E'a' -- note\n '\\''", "E'''\\''",
    // Only a line break continues an escape string, not a space or a comment block.
    "E'a' '\\'", "E'a' /*\n*/ '\\'"]) {
    assert.deepEqual(problems(table + "\nSELECT " + literal + "; DROP TABLE records; --'")
      .map(line => line.replace(/^[^ ]+ /, "")), [DESTRUCTIVE], JSON.stringify(literal));
  }
  // The same characters are data here, and the DROP is inside the string.
  for (const literal of ["E'\\'; DROP TABLE records; --'", "'\\'';DROP TABLE records;'", "U&'\\0027;DROP TABLE records;'",
    "'a'\n'\\''; DROP TABLE records;'", "$x$'; DROP TABLE records; $$ $x$", "E'a' || '\\' || '; DROP TABLE records;'"]) {
    assert.deepEqual(problems(table + "\nSELECT " + literal + ";"), [], JSON.stringify(literal));
  }
  reports(table + "SELECT E'\\';", /unterminated SQL quote/);
});

test("synthetic benign text mentioning commands causes no false positive", () => {
  assert.deepEqual(problems(table + `
    /* DROP TABLE records; ALTER TABLE records DISABLE TRIGGER ALL; */
    COMMENT ON TABLE records IS 'it''s safe: DROP, DELETE; -- /* float8 "real"';
    CREATE TABLE "drop" ("update" TEXT PRIMARY KEY, note TEXT DEFAULT 'naïve – TRUNCATE');
    INSERT INTO records VALUES ('execute; merge', '1') ON CONFLICT DO NOTHING;
    REVOKE EXECUTE ON FUNCTION deny() FROM PUBLIC;
  `), []);
});

test("synthetic ambiguous token boundaries are refused with their line", () => {
  // PostgreSQL reads the accented name through $$, which exposes the DROP.
  assert.deepEqual(problems(table + "\nSELECT 1 AS \u00e9$$; DROP TABLE records; --$$"),
    [at(6, "unsupported character U+00E9 outside a literal, quoted name or comment")]);
  assert.deepEqual(problems(table + "\n\nDROP\u00a0TABLE records;"),
    [at(7, "unsupported character U+00A0 outside a literal, quoted name or comment")]);
  reports(table + "\n\\i other.sql", /:6: unsupported character U\+005C/);
  reports(table + "\nSELECT \u{1f415};", /U\+1F415/);
  reports(table + "\nSELECT \0;", /U\+0000/);
  assert.deepEqual(problems('CREATE TABLE records (id TEXT PRIMARY KEY,\n U&"\\0061mount" BIGINT);'),
    [at(6, "Unicode-escaped identifiers are not supported")]);
  assert.deepEqual(problems(table + "\n/* open\n\n"), [at(6, "unterminated SQL comment")]);
  for (const statement of ["SET standard_conforming_strings = off;", "SELECT set_config('Standard_Conforming_Strings', 'off', false);"]) {
    reports(table + statement, /standard_conforming_strings must not be changed/);
  }
});

test("synthetic procedural bodies cannot hide commands", () => {
  for (const statement of [
    "DO $$ BEGIN DrOp /**/ TABLE records; END $$;",
    "DO LANGUAGE plpgsql $x$ BEGIN DELETE FROM records; END $x$;",
    "CREATE PROCEDURE purge() LANGUAGE sql AS $$ TRUNCATE records $$;",
    "CREATE FUNCTION purge() RETURNS void LANGUAGE plpgsql AS $$ BEGIN EXECUTE 'DR' || 'OP TABLE records'; END $$;",
    "DO $a$ BEGIN CREATE FUNCTION f() RETURNS void LANGUAGE sql AS $b$ DROP TABLE records $b$; END $a$;",
  ]) {
    assert.deepEqual(problems(table + "\n" + statement), [at(6, DESTRUCTIVE)], statement);
    assert.deepEqual(problems(table + "\n-- destructive: reviewed synthetic operation\n" + statement), [], statement);
  }
  // Even a marker cannot make an unreadable body reviewable.
  for (const body of ["'BEGIN DROP TABLE records; END'", "E'\\x44ROP TABLE records'", "U&'\\0044ROP TABLE records'"]) {
    const marked = "\n-- destructive: reviewed synthetic operation\n";
    assert.deepEqual(problems(table + marked + "DO " + body + ";"), [at(7, PROCEDURAL)]);
    assert.deepEqual(problems(table + marked + "CREATE FUNCTION f() RETURNS void AS " + body + " LANGUAGE 'sql';"), [at(7, PROCEDURAL)]);
  }
  assert.deepEqual(problems(table + "\nDO $$\nBEGIN\n  CREATE TEMP TABLE hidden (ratio TEXT);\nEND $$;"),
    [at(8, "table DDL is not permitted inside a procedural body")]);
  assert.deepEqual(problems(table + "\nDO $$\nBEGIN\n  RAISE 'open;\nEND $$;"), [at(8, "unterminated SQL quote")]);
  assert.deepEqual(problems(table + "\nDO $$ BEGIN CREATE TRIGGER t BEFORE INSERT ON records EXECUTE FUNCTION deny(); END $$;"), []);
});

test("synthetic table declarations and float types resist alternate spellings", () => {
  for (const modifier of ["TEMP", "LOCAL TEMPORARY", "global /**/ temp", "UNLOGGED", "FOREIGN"]) {
    reports("CREATE " + modifier + " TABLE records (id TEXT);", /unsupported table declaration/);
  }
  reports("CREATE SCHEMA extra CREATE TABLE records (id TEXT);", /unsupported table declaration/);
  reports(table.slice(0, -1) + "\nCREATE TABLE receipts (id TEXT);", /unsupported table declaration/);
  for (const type of ['"float8"', '"pg_catalog"."float4"', "_float8", "dOuBlE\n/**/precision"]) {
    reports("CREATE TABLE records (id TEXT PRIMARY KEY, ratio " + type + ");", /floating-point/);
  }
});

test("synthetic malformed statements keep the later diagnostics", () => {
  assert.deepEqual(problems("CREATE TABLE copied AS SELECT 1;\nCREATE TABLE;\nCREATE INDEX;\n" + table + "\nDROP TABLE records;"), [
    at(5, "table definition requires a column list"),
    at(6, "table definition requires a column list"),
    at(6, "table name must be lower snake case"),
    at(7, "index name must be <table>_<description>_idx"),
    at(7, "index name must be lower snake case"),
    at(9, DESTRUCTIVE),
  ]);
});

test("synthetic dropped or renamed tables no longer satisfy the inventory", () => {
  const second = table.replace("records", "receipts");
  const marker = "\n-- destructive: reviewed synthetic operation\n";
  const missing = (statement, requiredTables) =>
    sqlLintProblems([file(table + second + marker + statement)], { requiredTables });
  const absent = name => "missing repository contract table " + name;
  const both = ["records", "receipts"];
  assert.deepEqual(missing("SELECT 1;", both), []);
  assert.deepEqual(missing("DROP TABLE IF EXISTS records, public.receipts CASCADE;", both), [absent("receipts"), absent("records")]);
  assert.deepEqual(missing("DROP TABLE records;", both), [absent("records")]);
  assert.deepEqual(missing("ALTER TABLE ONLY records RENAME TO archived;", [...both, "archived"]), [absent("records")]);
  assert.deepEqual(missing("ALTER TABLE records * RENAME TO archived;", both), [absent("records")]);
  assert.deepEqual(missing("ALTER TABLE records RENAME COLUMN id TO key;", both), []);
});

test("synthetic malformed inputs produce exact diagnostics instead of a crash", () => {
  const unnamed = "<unnamed>:1: malformed migration file descriptor; name must be a nonempty string";
  for (const files of [undefined, null, "0001_records.sql", { length: 1 }]) {
    assert.deepEqual(sqlLintProblems(files), ["migration files must be an array"]);
  }
  for (const entry of [undefined, null, 7, "x", {}, { sql: table }, { name: "", sql: table }, { name: 1, sql: table }]) {
    assert.deepEqual(sqlLintProblems([entry]), [unnamed]);
  }
  assert.deepEqual(sqlLintProblems(new Array(1)), [unnamed]);
  for (const sql of [undefined, null, 7, Buffer.from(table), Object.create(null)]) {
    assert.deepEqual(sqlLintProblems([{ name: "0001_records.sql", sql }, file(table, "0002_next.sql")]),
      [at(1, "unreadable migration SQL; content must be a string")]);
  }
  for (const body of ["", "-- comment only", "/* DROP */ ;;"]) {
    assert.deepEqual(problems(body), [at(1, "empty migration SQL")]);
  }
  assert.deepEqual(sqlLintProblems([file(table, "bad\n0001_ok.sql")]),
    ['"bad\\n0001_ok.sql":1: migration filename must be NNNN_lowercase_slug.sql']);
  for (const requiredTables of ["records", null, [undefined], ["Records"], new Array(1), [Symbol("records")]]) {
    assert.deepEqual(sqlLintProblems([file(table)], { requiredTables }), ["required tables must be an array of lower snake case names"]);
  }
});

test("synthetic duplicate filenames and numbers are named explicitly", () => {
  assert.deepEqual(sqlLintProblems([file(table), file("SELECT 1;")]), [
    at(1, "duplicate migration filename"),
    at(1, "expected migration number 0002"),
  ]);
  assert.deepEqual(sqlLintProblems([file(table), file("SELECT 1;", "0001_zebra.sql")]), [
    at(1, "duplicate migration number 0001", "0001_zebra.sql"),
    at(1, "expected migration number 0002", "0001_zebra.sql"),
  ]);
});

test("synthetic problems have one order for every input order", () => {
  const files = [
    file("SELECT 1;\n".repeat(6) + "DROP TABLE a;\nCREATE TABLE b (id TEXT, fee FLOAT);", "0002_b.sql"),
    file(table), file("SELECT 1;\n" + table + "\nDROP TABLE records;"), file("DROP TABLE a;", "0002_b.sql"),
    { name: "0003_c.sql" }, null,
  ];
  const requiredTables = ["zeta", "alpha", "mid", "alpha"];
  const permutations = list => list.length < 2 ? [list] :
    list.flatMap((item, i) => permutations(list.toSpliced(i, 1)).map(rest => [item, ...rest]));
  const expected = sqlLintProblems(files, { requiredTables });
  const frozen = Object.freeze([...files]);
  assert.deepEqual(expected.slice(-3), ["alpha", "mid", "zeta"].map(name => "missing repository contract table " + name));
  const location = expected.slice(0, -3).map(line => /^(.+?):(\d+): (.+)$/.exec(line).slice(1));
  assert.deepEqual(location, location.toSorted(([a, m, r], [b, n, s]) =>
    a < b ? -1 : a > b ? 1 : m - n || (r < s ? -1 : r > s ? 1 : 0)));
  // Lines compare as numbers: 5 comes before 11.
  assert.deepEqual(location.filter(([name, , reason]) => name === "0002_b.sql" && reason === DESTRUCTIVE).map(([, line]) => line), ["5", "11"]);
  const all = permutations(files);
  assert.equal(all.length, 720);
  for (const order of all) assert.deepEqual(sqlLintProblems(order, { requiredTables: requiredTables.toReversed() }), expected);
  assert.deepEqual(sqlLintProblems(frozen, { requiredTables: Object.freeze(requiredTables) }), expected);
});

const root = fileURLToPath(new URL("../", import.meta.url));

test("synthetic candidate built from every package reference is clean", () => {
  const paths = readdirSync(root + "packages").filter(name => !name.startsWith("frontier-")).sort().flatMap(name => {
    try { return readdirSync(root + "packages/" + name + "/sql").sort().map(sql => "packages/" + name + "/sql/" + sql); }
    catch (error) { if (error.code === "ENOENT" || error.code === "ENOTDIR") return []; throw error; }
  });
  assert.ok(paths.length >= 22);
  const files = paths.map((path, i) => {
    const [, name, , sql] = path.split("/");
    return file(readFileSync(root + path, "utf8"),
      String(i + 1).padStart(4, "0") + "_" + name.replaceAll("-", "_") + sql.slice(4),
      header.replace("packages/project/sql/0001_project.sql", path));
  });
  assert.deepEqual(sqlLintProblems(files, { requiredTables: ["ledger_records", "paper_receipts"] }), []);
});

test("synthetic linter process is read-only and fails closed", () => {
  const source = readFileSync(root + "scripts/sql-lint.mjs", "utf8");
  assert.deepEqual([...source.matchAll(/^import (.+);$/gm)].map(match => match[1]), [
    '{ existsSync, readFileSync, readdirSync } from "node:fs"', '{ join } from "node:path"', '{ pathToFileURL } from "node:url"',
  ]);
  assert.doesNotMatch(source, /\bimport\(|\brequire\(|\bfetch\(|getBuiltinModule/);
  const run = (...args) => spawnSync(process.execPath, ["scripts/sql-lint.mjs", ...args], { cwd: root, encoding: "utf8" });
  const empty = run("--check", "scripts");
  assert.equal(empty.status, 1);
  assert.match(empty.stderr, /lint failed:\n  - no migration files\n  - missing repository contract table alert_delivery_rows\n/);
  assert.equal(run("--check", "scripts/absent-candidate").status, 1);
  assert.equal(run().status, 2);
});
