import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import fc from "fast-check";
import { directoryProblems, migrationProblems, referenceSchemaProblems, repositoryProblems, statementProblems, tokenize } from "./migrations-check.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const script = join(root, "scripts/migrations-check.mjs");
const file = (name, sql) => ({ synthetic: true, name, sql });
const TABLE = "CREATE TABLE journal (id TEXT PRIMARY KEY, amount NUMERIC(78,0));";
const ONLY_DDL = "append-only migration must contain only these statements: ALTER, BEGIN, COMMENT, COMMIT, CREATE, REVOKE";
const FLOATS = "floating-point SQL types are not permitted";
const never = word => "append-only migration must not contain " + word;
const inexact = column => "base-unit column " + column + " must use NUMERIC or TEXT";

// The problems of one migration as "line: reason", with the file name removed.
// A problem with the whole file has no line.
const problemsOf = sql => migrationProblems([file("001_records.sql", sql)]).map(problem => problem.replace(/^001_records\.sql: ?/, ""));
const words = sql => tokenize(sql).map(token => token.value);
const expectAll = cases => {
  for (const [sql, ...expected] of cases) assert.deepEqual(problemsOf(sql), expected, sql);
};
function scratch(t) {
  const dir = mkdtempSync(join(tmpdir(), "bark-migrations-check-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("synthetic tokens carry a kind, a lowercase value and a line", () => {
  assert.deepEqual(tokenize("CREATE \"Odd\"\"Name\" -- note\n/* a\nb */ 'It''s' 78,$$\nEnd$$"), [
    { kind: "word", value: "create", line: 1 },
    { kind: "identifier", value: "odd\"name", line: 1 },
    { kind: "literal", value: "'it''s'", line: 3 },
    { kind: "symbol", value: "78", line: 3 },
    { kind: "symbol", value: ",", line: 3 },
    { kind: "word", value: "end", line: 4, body: true },
  ]);
  assert.deepEqual(tokenize(" \t\r\n\f\v-- only a comment"), []);
});

test("synthetic comments and strings end exactly where PostgreSQL ends them", () => {
  for (const [sql, ...expected] of [
    ["-- drop\nkeep", "keep"],
    ["-- drop\rkeep", "keep"],
    ["/* a /* drop */ drop */ keep", "keep"],
    ["/*/ drop */ keep", "keep"],
    ["/* '*/ keep /* ' */", "keep"],
    ["'-- a' keep", "'-- a'", "keep"],
    ["'/* a' keep", "'/* a'", "keep"],
    ["'a''; drop' keep", "'a''; drop'", "keep"],
    ["'a\\b' keep", "'a\\b'", "keep"],
    ["E'a\\'; drop' keep", "e'a\\'; drop'", "keep"],
    ["e'a\\\\' keep", "e'a\\\\'", "keep"],
    // A string continued on a new line keeps its escape rules.
    ["E'a' -- note\n'\\'; drop' keep", "e'a'", "'\\'; drop'", "keep"],
    ["namE'a' keep", "name", "'a'", "keep"],
    ["U&'a' keep", "u&'a'", "keep"],
    ["\"a'b\" keep", "a'b", "keep"],
    ["$$ -- $$ keep", "keep"],
    ["$a$ x $b$ y $b$ $a$ keep", "x", "y", "keep"],
    ["cost$$ keep", "cost$$", "keep"],
    ["$1$ keep", "$", "1", "$", "keep"],
  ]) assert.deepEqual(words(sql), expected, sql);
});

test("synthetic SQL with unreadable parts is refused with its line", () => {
  for (const [sql, line, message] of [
    ["\n'open", 2, "unterminated SQL literal"],
    ["E'open\\'", 1, "unterminated SQL literal"],
    ["\"open", 1, "unterminated SQL quoted name"],
    ["\n\n/* a /* b */", 3, "unterminated SQL comment"],
    ["$$ open $tag$", 1, "unterminated SQL dollar quote"],
    // Dollar-quoted text is read as SQL of its own, so it must close what it opens.
    ["$$'$$; DROP TABLE journal; --'", 1, "unterminated SQL literal"],
    ["$a$\n/* open $a$ */", 2, "unterminated SQL comment"],
    ["'a\\' keep", 1, "backslash before a quote needs an E'...' literal"],
    ["'a\\'' keep'", 1, "backslash before a quote needs an E'...' literal"],
    ["U&\"d\\0072op\"", 1, "Unicode-escaped identifiers are not supported"],
    ["a\n\\i other.sql", 2, "unsupported character U+005C"],
    ["drop\u00a0table", 1, "unsupported character U+00A0"],
    ["\ufeffBEGIN", 1, "unsupported character U+FEFF"],
    ["a \u{1f600}", 1, "unsupported character U+1F600"],
  ]) {
    assert.throws(() => tokenize(sql), { message, line }, sql);
    assert.deepEqual(problemsOf(sql), [line + ": " + message], sql);
  }
});

test("synthetic mixes of comments, strings and statements neither hide nor invent a mutation", () => {
  const verb = fc.constantFrom("DROP TABLE journal", "delete from journal", "Update journal SET id = 1", "TRUNCATE journal", "FLOAT8");
  const quiet = verb.chain(text => fc.constantFrom(
    `-- ${text};\n`, `-- it's ${text};\r`, `/* ' ${text}; /* " */ ${text}; */`,
    `COMMENT ON TABLE journal IS '${text}; -- ''/*';`, `COMMENT ON TABLE journal IS E'\\'${text};\\\\';`,
    `COMMENT ON TABLE journal IS E'a'\n'\\'${text};';`, `COMMENT ON TABLE "${text}; '" IS NULL;`,
  ));
  const parts = fc.array(fc.oneof(quiet.map(sql => ({ sql, loud: 0 })), verb.map(text => ({ sql: text + ";", loud: 1 }))), { maxLength: 12 });
  fc.assert(fc.property(parts, list => {
    const problems = problemsOf(TABLE + "\n" + list.map(part => part.sql).join(""));
    const found = problems.filter(problem => !problem.endsWith(ONLY_DDL));
    assert.equal(found.length, list.reduce((sum, part) => sum + part.loud, 0), problems.join("\n"));
  }), { seed: 1509, numRuns: 300 });
});

test("synthetic ordered append-only migrations pass in any listing order", () => {
  const files = [
    file("001_records.sql", `-- DROP, UPDATE and FLOAT in a comment
BEGIN;
CREATE TABLE IF NOT EXISTS journal (id TEXT PRIMARY KEY, amount NUMERIC(30, 0), "base_units" TEXT, note TEXT DEFAULT 'drop; float',
  "update" TEXT CHECK (note <> 'truncate'));
COMMENT ON TABLE journal IS 'Never DELETE FROM it';
COMMIT;`),
    file("002_append_only.sql", `CREATE FUNCTION deny() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'no update'; END; $$;
CREATE TRIGGER no_change BEFORE UPDATE OR DELETE ON journal FOR EACH ROW EXECUTE FUNCTION deny();
CREATE TRIGGER no_truncate BEFORE TRUNCATE ON journal FOR EACH STATEMENT EXECUTE FUNCTION deny();
REVOKE UPDATE, DELETE, TRUNCATE ON journal FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION deny() FROM PUBLIC;`),
    file("003_more.sql", "ALTER TABLE journal ADD COLUMN IF NOT EXISTS fee_lamports NUMERIC(20,0), ADD COLUMN tip_units TEXT;"),
  ];
  assert.deepEqual(migrationProblems(files), []);
  assert.deepEqual(migrationProblems([...files].reverse()), []);
});

test("synthetic DROP, DELETE, TRUNCATE and UPDATE are refused wherever they run", () => {
  expectAll([
    ["DROP TABLE journal;", "1: " + never("DROP")],
    ["dRoP TABLE journal;", "1: " + never("DROP")],
    ["\nDELETE FROM journal;", "2: " + never("DELETE")],
    ["Truncate journal;", "1: " + never("TRUNCATE")],
    ["update journal SET id = 1", "1: " + never("UPDATE")],
    ["ALTER TABLE journal\nDROP COLUMN amount;", "2: " + never("DROP")],
    ["COMMENT ON TABLE journal IS E'it\\'s'; DROP TABLE journal; --'", "1: " + never("DROP")],
    ["COMMENT ON TABLE journal IS $$ -- $$; DROP TABLE journal;", "1: " + never("DROP")],
    ["-- note\rDROP TABLE journal;", "1: " + never("DROP")],
    ["CREATE TRIGGER t AFTER INSERT ON journal FOR EACH ROW EXECUTE FUNCTION f(); DROP TRIGGER t ON journal;", "1: " + never("DROP")],
    // A trigger or REVOKE excuses only its own list of events or privileges.
    ["CREATE TRIGGER t BEFORE UPDATE ON journal EXECUTE FUNCTION f() DELETE;", "1: " + never("DELETE")],
    ["REVOKE ALL ON journal FROM PUBLIC DELETE FROM journal;", "1: " + never("DELETE")],
    ["REVOKE DROP ON journal FROM PUBLIC;", "1: " + never("DROP")],
    ["CREATE FUNCTION f() RETURNS void LANGUAGE sql AS $$\nDELETE FROM journal;\n$$;", "2: " + never("DELETE")],
    ["CREATE TABLE child (id TEXT PRIMARY KEY REFERENCES journal ON DELETE CASCADE);", "1: " + never("DELETE")],
  ]);
});

test("synthetic statements other than the known DDL are refused", () => {
  for (const sql of ["SELECT purge();", "INSERT INTO journal VALUES ('1');", "SET session_replication_role = replica;", "GRANT ALL ON journal TO app;",
    "CALL purge();", "DO $$ BEGIN PERFORM purge(); END $$;", "DO 'BEGIN NULL; END';", "COPY journal FROM '/tmp/a';", "\"create\" TABLE a;", "(SELECT 1);"]) {
    assert.deepEqual(problemsOf(TABLE + "\n" + sql), ["2: " + ONLY_DDL], sql);
  }
  expectAll([
    ...["SYSTEM SET session_replication_role = 'replica'", "ROLE app SET session_replication_role TO 'replica'", "FUNCTION deny() STABLE", "\"table\" x"]
      .map(rest => ["ALTER " + rest + ";", "1: ALTER TABLE is the only ALTER statement that can be checked"]),
    ["CREATE OR REPLACE VIEW v AS SELECT 1;", "1: " + never("CREATE OR REPLACE")],
    ["ALTER TABLE journal DISABLE TRIGGER ALL;", "1: " + never("ALTER ... DISABLE")],
    ["ALTER TABLE journal ENABLE REPLICA TRIGGER no_change;", "1: " + never("ALTER ... REPLICA")],
    ["ALTER TABLE journal RENAME TO old;", "1: " + never("ALTER ... RENAME")],
    ["", "migration has no statement"],
    ["/* CREATE TABLE journal (id TEXT PRIMARY KEY); */ ;", "migration has no statement"],
  ]);
});

test("synthetic routine bodies must be readable and static", () => {
  const routine = (body, language = "plpgsql") => `CREATE FUNCTION f() RETURNS void LANGUAGE ${language} AS ${body};`;
  const quoted = "1: routine body must be dollar-quoted so it can be checked";
  const language = "1: routine language must be plpgsql or sql so its body can be checked";
  expectAll([
    [routine("$$ BEGIN PERFORM g(); END; $$")],
    [routine("'DELETE FROM journal'"), quoted],
    [routine("E'DELETE FROM journal'"), quoted],
    [routine("$$ plpy.execute(\"DELETE FROM journal\") $$", "plpython3u"), language, "1: dynamic SQL in a routine body cannot be checked"],
    [routine("$$ x $$", "'plpgsql'"), language],
    [routine("$$\nBEGIN\nEXECUTE 'DROP ' || 'TABLE journal'; END; $$"), "3: dynamic SQL in a routine body cannot be checked"],
    [routine("$a$ BEGIN\nCREATE TEMP TABLE b (id TEXT); END; $a$").replace("CREATE FUNCTION", "CREATE PROCEDURE"),
      "2: table DDL must not be inside a routine body", "1: every table must declare a PRIMARY KEY"],
    [routine("$$ BEGIN ALTER TABLE journal ADD b TEXT; END; $$"),
      "1: table DDL must not be inside a routine body", "1: every table must declare a PRIMARY KEY"],
  ]);
});

test("synthetic floating-point types are refused in any spelling and case", () => {
  for (const type of ["FLOAT", "float(24)", "Float4", "FLOAT8", "real", "DOUBLE PRECISION", "\"float8\"", "_float8", "pg_catalog.float4"]) {
    const both = problemsOf(`CREATE TABLE journal (id TEXT PRIMARY KEY,\namount ${type});`);
    assert.deepEqual(both, ["2: " + FLOATS, "2: " + inexact("amount")], type);
    assert.deepEqual(problemsOf(`ALTER TABLE journal ADD COLUMN rate ${type};`), ["1: " + FLOATS], type);
  }
  expectAll([["ALTER TABLE journal ALTER amount TYPE TEXT USING amount::float8::TEXT;", "1: " + FLOATS]]);
});

test("synthetic base-unit columns must use exact types", () => {
  const scale = "1: base-unit NUMERIC must declare an integer precision and scale (78,0 for parity SQL)";
  const create = columns => `CREATE TABLE journal (id TEXT PRIMARY KEY, ${columns});`;
  expectAll([
    [create("amount BIGINT"), "1: " + inexact("amount")],
    [create("fee_lamports MONEY, note TEXT"), "1: " + inexact("fee_lamports")],
    [create("\"Quote_Units\" INTEGER"), "1: " + inexact("quote_units")],
    [create("\",\" TEXT, amount BIGINT"), "1: " + inexact("amount")],
    [create("\";\" TEXT, amount BIGINT"), "1: " + inexact("amount")],
    [create("amount NUMERIC"), scale],
    [create("amount NUMERIC(78,2)"), scale],
    [create("amount NUMERIC(78)"), scale],
    ["ALTER TABLE journal ADD amount BIGINT;", "1: " + inexact("amount")],
    ["ALTER TABLE journal ALTER COLUMN base_units SET DATA TYPE bigint;", "1: " + inexact("base_units")],
    ["CREATE TABLE journal (id TEXT PRIMARY KEY, amount BIGINT;", "1: unterminated table definition"],
    ["CREATE TABLE journal (id TEXT, \"primary\" KEY);", "1: every table must declare a PRIMARY KEY"],
  ]);
  const parity = sql => migrationProblems([file("0001_records.sql", sql)], { reference: true });
  assert.deepEqual(parity(create("amount NUMERIC(78,0)")), []);
  assert.deepEqual(parity(create("amount NUMERIC(38,0)")), ["0001_records.sql:" + scale]);
});

test("synthetic statementProblems reports each offending token of one statement", () => {
  const found = [];
  const report = (token, reason) => found.push(token.line + " " + token.value + ": " + reason);
  statementProblems(tokenize("ALTER TABLE journal\nDROP COLUMN note,\nADD amount REAL"), report);
  assert.deepEqual(found, ["2 drop: " + never("DROP"), "3 real: " + FLOATS, "3 amount: " + inexact("amount")]);
  found.length = 0;
  statementProblems([], report);
  statementProblems(tokenize(TABLE.slice(0, -1)), report, true);
  assert.deepEqual(found, []);
});

test("synthetic migration numbers must be sequential, unique and well formed", () => {
  const names = (list, options) => migrationProblems(list.map((name, i) => file(name, TABLE.replaceAll("journal", "journal" + i))), options);
  assert.deepEqual(names(["001_a.sql", "002_b.sql", "003_c_2.sql"]), []);
  assert.deepEqual(names(["0001_a.sql", "0002_b.sql"], { reference: true }), []);
  assert.deepEqual(names([]), ["migration directory has no SQL files"]);
  assert.deepEqual(names(["001_a.sql", "003_b.sql"]), ["003_b.sql: expected migration number 002"]);
  assert.deepEqual(names(["000_a.sql"]), ["000_a.sql: expected migration number 001"]);
  assert.deepEqual(names(["001_a.sql", "001_b.sql", "003_c.sql"]), [
    "001_b.sql: expected migration number 002", "001_b.sql: repeated migration number 001"]);
  assert.deepEqual(names(["001_a.sql", "002_a.sql"]), ["002_a.sql: repeated migration slug"]);
  for (const name of ["1_a.sql", "0001_a.sql", "001_A.sql", "001_a.SQL", "001-a.sql", "001_a__b.sql", "001_.sql", "001_a.sql\n", " 001_a.sql", "\u0660\u0660\u0661_a.sql"]) {
    assert.deepEqual(names([name]), [name + ": expected NNN_lowercase_slug.sql"], name);
  }
  assert.deepEqual(names(["001_a.sql"], { reference: true }), ["001_a.sql: expected NNNN_lowercase_slug.sql"]);
});

const PARITY = `-- append-only: journal
${TABLE}
CREATE FUNCTION deny() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'append-only';
END;
$$;
CREATE TRIGGER no_change BEFORE UPDATE OR DELETE ON journal FOR EACH ROW EXECUTE FUNCTION deny();
CREATE TRIGGER no_truncate BEFORE TRUNCATE ON journal FOR EACH STATEMENT EXECUTE FUNCTION deny();
REVOKE UPDATE, DELETE, TRUNCATE ON journal FROM PUBLIC;`;

test("synthetic append-only policy needs a real comment, deny function and revocation", () => {
  const check = (from, to) => {
    assert.equal(PARITY.split(from).length, 2, from);
    return referenceSchemaProblems([file("0001_parity.sql", PARITY.replace(from, () => to))]).problems;
  };
  const missing = part => ["0001_parity.sql: missing append-only " + part + " for journal"];
  const clean = referenceSchemaProblems([file("0001_parity.sql", PARITY)]);
  assert.deepEqual(clean, { problems: [], appendOnly: new Set(["journal"]) });
  assert.deepEqual(check("UPDATE, DELETE, TRUNCATE", "TRUNCATE, SELECT, DELETE, UPDATE"), []);

  const noPolicy = ["0001_parity.sql: missing table policy for journal"];
  assert.deepEqual(check("-- append-only: journal\n", "/*\n-- append-only: journal\n*/\n"), noPolicy);
  assert.deepEqual(check("-- append-only: journal\n", "COMMENT ON TABLE journal IS '\n-- append-only: journal\n';\n"), noPolicy);
  assert.deepEqual(check("-- append-only: journal\n", "BEGIN; -- append-only: journal\n"), noPolicy);

  // The handler would swallow the exception and let the change through.
  assert.deepEqual(check("END;", "EXCEPTION WHEN OTHERS THEN RETURN NEW; END;"), missing("mutation triggers"));
  assert.deepEqual(check("RAISE EXCEPTION 'append-only'", "RETURN NEW"), missing("mutation triggers"));
  assert.deepEqual(check("BEFORE TRUNCATE", "AFTER TRUNCATE"), missing("mutation triggers"));
  assert.deepEqual(check("REVOKE UPDATE", "REVOKE GRANT OPTION FOR UPDATE"), missing("REVOKE"));
  assert.deepEqual(check("REVOKE UPDATE", "REVOKE UPDATE (id)"), missing("REVOKE"));
  assert.deepEqual(check("FROM PUBLIC", "FROM app"), missing("REVOKE"));
});

test("synthetic table names are found behind modifiers and schema names", () => {
  for (const head of ["CREATE UNLOGGED TABLE extra", "CREATE GLOBAL TEMPORARY TABLE IF NOT EXISTS extra", "CREATE TABLE data.\"extra\""]) {
    const { problems } = referenceSchemaProblems([file("0001_parity.sql", PARITY + "\n" + head + " (id TEXT PRIMARY KEY);")]);
    assert.deepEqual(problems, ["0001_parity.sql: missing table policy for extra"], head);
  }
});

test("synthetic repository SQL cannot mutate an append-only table", () => {
  const mutates = sql => repositoryProblems("repo.ts", "const sql = " + JSON.stringify(sql) + ";", new Set(["journal"])).length;
  for (const sql of [
    "UPDATE ONLY journal SET id = $1", "DELETE FROM data.journal", "DROP TABLE IF EXISTS journal", "DROP TABLE other, journal",
    "TRUNCATE TABLE ONLY journal", "TRUNCATE other, journal", "-- note\rUPDATE journal SET id = 1", "SELECT E'it\\'s'; DELETE FROM journal; --'",
    // Pieces of a statement: the rest is added at run time.
    "UPDATE journal SET note = '", "', $1); DELETE FROM journal", "SELECT \u00e9; DELETE FROM journal", "/* open DELETE FROM journal",
  ]) assert.equal(mutates(sql), 1, sql);
  for (const sql of [
    "INSERT INTO journal (note) VALUES ('update journal')", "SELECT id FROM journal -- delete from journal", "UPDATE other SET note = 'delete from journal'",
    "SELECT E'\\'; DELETE FROM journal; --'", "SELECT \"update\" FROM journal",
  ]) assert.equal(mutates(sql), 0, sql);
  assert.deepEqual(repositoryProblems("schema.sql", "DELETE FROM journal;", new Set(["journal"])),
    ["schema.sql:1: repository SQL mutates append-only table journal"]);
});

test("synthetic directory listings may hold only regular files", t => {
  const dir = scratch(t);
  writeFileSync(join(dir, "001_a.sql"), TABLE);
  writeFileSync(join(dir, "notes.md"), "synthetic");
  assert.deepEqual(directoryProblems(readdirSync(dir, { withFileTypes: true })), []);
  symlinkSync("001_a.sql", join(dir, "002_link.sql"));
  symlinkSync("absent", join(dir, "003_dangling.sql"));
  mkdirSync(join(dir, "004_folder.sql"));
  mkdirSync(join(dir, "nested"));
  assert.deepEqual(directoryProblems(readdirSync(dir, { withFileTypes: true })).sort(),
    ["002_link.sql", "003_dangling.sql", "004_folder.sql", "nested"].map(name => name + ": migration must be a regular file"));
});

const cli = (cwd, ...flags) => new Promise(resolve => {
  execFile(process.execPath, [...flags, script], { cwd }, (error, stdout, stderr) => resolve({ code: error ? error.code : 0, stdout, stderr }));
});
// Copy every reference SQL directory, so only the planted faults differ.
function copyReferences(to) {
  let count = 0;
  for (const name of readdirSync(join(root, "packages"))) {
    for (const part of ["migrations", "sql"]) {
      const from = join(root, "packages", name, part);
      if (!existsSync(from)) continue;
      cpSync(from, join(to, "packages", name, part), { recursive: true });
      count += readdirSync(from).filter(entry => entry.endsWith(".sql")).length;
    }
  }
  return count;
}
const accepted = count => ({ code: 0, stdout: "migration check ok: " + count + " ordered reference SQL files; append-only repository paths checked\n", stderr: "" });

test("synthetic command line accepts the real repository and a clean copy, and refuses an empty folder", async t => {
  const clean = scratch(t), empty = scratch(t);
  const count = copyReferences(clean);
  assert.ok(count >= 22);
  const [real, copy, none] = await Promise.all([cli(root), cli(clean), cli(empty)]);
  assert.deepEqual(real, accepted(count));
  assert.deepEqual(copy, accepted(count));
  assert.equal(none.code, 1);
  assert.match(none.stderr, /\n {2}- packages\/ledger\/sql\/0001_ledger_records\.sql: required parity reference missing\n/);
  assert.match(none.stderr, /\n {2}- no reference SQL migrations found\n$/);
});

test("synthetic command line reports every link, unreadable file and broken migration", async t => {
  const dir = scratch(t);
  copyReferences(dir);
  const at = (...parts) => join(dir, "packages", ...parts);
  const put = (path, text) => writeFileSync(at(path), text);
  for (const path of ["bad/migrations/nested", "bad/src", "closed/sql", "linked"]) mkdirSync(at(path), { recursive: true });
  put("bad/migrations/001_bad.sql", TABLE.replace("NUMERIC(78,0)", "REAL"));
  put("bad/migrations/001_bytes.sql", Buffer.from([...Buffer.from("-- "), 0xe0, ...Buffer.from("\n" + TABLE.replace("journal", "other"))]));
  put("bad/migrations/004_denied.sql", TABLE);
  symlinkSync("001_bad.sql", at("bad/migrations/002_link.sql"));
  symlinkSync("../bad/migrations", at("linked/migrations"));
  symlinkSync("absent", at("linked/sql"));
  symlinkSync("bad", at("package-link"));
  put("bad/src/repo.ts", "export const sql = `DELETE FROM journal`;");
  put("bad/src/denied.ts", "export {};");
  symlinkSync("repo.ts", at("bad/src/link.ts"));
  // Permission bits do not stop root, so inject the refusals instead.
  const denied = join(dir, "denied.mjs");
  writeFileSync(denied, `import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
for (const name of ["readFileSync", "readdirSync"]) {
  const original = fs[name];
  fs[name] = (path, ...rest) => {
    if (/denied\\.(?:sql|ts)$|closed.sql$/.test(String(path))) throw Object.assign(new Error("synthetic"), { code: "EACCES" });
    return original(path, ...rest);
  };
}
syncBuiltinESMExports();
`);
  const { code, stdout, stderr } = await cli(dir, "--import", pathToFileURL(denied).href);
  assert.equal(code, 1);
  assert.equal(stdout, "");
  const [title, ...lines] = stderr.trimEnd().split("\n  - ");
  assert.equal(title, "migration check failed:");
  const migrations = "packages/bad/migrations/";
  assert.deepEqual(lines.sort(), [
    migrations + "001_bad.sql:1: " + FLOATS,
    migrations + "001_bad.sql:1: " + inexact("amount"),
    migrations + "001_bytes.sql: expected migration number 002",
    migrations + "001_bytes.sql: migration is not valid UTF-8",
    migrations + "001_bytes.sql: repeated migration number 001",
    migrations + "002_link.sql: migration must be a regular file",
    migrations + "004_denied.sql: cannot be read (EACCES)",
    migrations + "nested: migration must be a regular file",
    "packages/bad/src/denied.ts: cannot be inspected (EACCES)",
    "packages/bad/src/link.ts: source must be a regular file or directory",
    "packages/bad/src/repo.ts:1: repository SQL mutates append-only table journal",
    "packages/closed/sql: cannot be read (EACCES)",
    "packages/linked/migrations: must be a real directory",
    "packages/linked/sql: must be a real directory",
    "packages/package-link: must be a real directory",
  ].sort());
});
