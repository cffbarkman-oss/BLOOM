#!/usr/bin/env node
/**
 * Static checks for the append-only reference SQL (not a database migrator).
 *
 * Legacy migrations/ use NNN_<slug>.sql. Independent parity references in
 * sql/ use NNNN_<slug>.sql, explicitly classifying every table. Both are
 * DDL-only; reference snapshots may be mutable at the repository boundary.
 * Names provide an apply-once identity, not runnable upgrade instructions.
 *
 * Only the small PostgreSQL DDL convention used here is understood. This does
 * not execute SQL, establish grants/trigger behavior, or prove SQL/JS parity.
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import ts from "typescript";

const REFERENCE_NAME = /^(\d{4})_([a-z][a-z0-9]*(?:_[a-z0-9]+)*)\.sql$/;
const NAME = /^(\d{3})_([a-z][a-z0-9]*(?:_[a-z0-9]+)*)\.sql$/;
const MUTATION = new Set(["drop", "update", "delete", "truncate"]);
const FLOAT = new Set(["float", "float4", "float8", "real", "double"]);
// The inventory is a minimum: additions are automatically linted, but losing
// a required reference must not turn a missing schema into a green gate.
const REQUIRED_REFERENCES = [
  "packages/alerts/sql/0001_liquidity_state.sql",
  "packages/alerts/sql/0002_engine_state.sql",
  "packages/alerts/sql/0003_delivery_log.sql",
  "packages/community/sql/0001_community_journal.sql",
  "packages/community/sql/0002_preferences.sql",
  "packages/community/sql/0003_social_domain.sql",
  "packages/community/sql/0004_social_moderation.sql",
  "packages/community/sql/0005_social_consent.sql",
  "packages/evidence/sql/0001_evidence_snapshot.sql",
  "packages/ledger/sql/0001_ledger_records.sql",
  "packages/lifecycle/sql/0001_lifecycle_log.sql",
  "packages/market/sql/0001_listing.sql",
  "packages/market/sql/0002_search.sql",
  "packages/market/sql/0003_private_watchlists.sql",
  "packages/market/sql/0004_legacy_watchlists.sql",
  "packages/messaging/sql/0001_messaging_domain.sql",
  "packages/messaging/sql/0002_messaging_moderation.sql",
  "packages/paper/sql/0001_paper_receipts.sql",
  "packages/project/sql/0001_project.sql",
  "packages/projection/sql/0001_projection_checkpoints.sql",
  "packages/server/sql/0001_launchpad_idempotency.sql",
  "packages/support/sql/0001_case_journal.sql",
];
const BASE_UNITS = /(?:^|_)(?:amounts?|units?|lamports?|atoms?|millionths)(?:$|_)/;

// Tokens are enough for this static reference convention. Ignore comments and
// SQL data strings, preserve identifiers and inspect dollar-quoted function
// bodies (the existing deny-mutation triggers are implemented in plpgsql).
function tokenize(sql) {
  const tokens = [];
  const lex = /\s+|--[^\n]*|\/\*|'(?:''|[^'])*'|"(?:""|[^"])*"|\$[a-zA-Z_0-9]*\$|[a-zA-Z_][a-zA-Z_0-9$]*|[^\s]/gy;
  const commentLex = /\/\*|\*\/|[^*/]+|[*/]/gy;
  let comments = 0;
  let line = 1;
  let pos = 0;
  while (pos < sql.length) {
    const lexer = comments === 0 ? lex : commentLex;
    lexer.lastIndex = pos;
    const match = lexer.exec(sql);
    if (match === null) throw new Error("unrecognized SQL token");
    const raw = match[0];
    pos = lexer.lastIndex;
    const tokenLine = line;
    line += (raw.match(/\n/g) ?? []).length;
    if (raw === "/*") { comments += 1; continue; }
    if (raw === "*/" && comments > 0) { comments -= 1; continue; }
    if (comments > 0 || /^\s|^--/.test(raw)) continue;
    if (raw === "'" || raw === '"') throw new Error("unterminated SQL literal");
    if (raw.startsWith("'") || /^\$[a-zA-Z_0-9]*\$$/.test(raw)) continue;
    const value = raw.startsWith('"') ? raw.slice(1, -1).replaceAll('""', '"') : raw;
    tokens.push({ value: value.toLowerCase(), line: tokenLine });
  }
  if (comments !== 0) throw new Error("unterminated SQL comment");
  return tokens;
}

function statementProblems(statement, report, reference = false) {
  const words = statement.map(token => token.value);
  const on = words.indexOf("on");
  const trigger = words[0] === "create" && words[1] === "trigger";
  const revoke = words[0] === "revoke";
  for (const [index, token] of statement.entries()) {
    if (MUTATION.has(token.value)) {
      // BEFORE UPDATE OR DELETE ON table and REVOKE UPDATE, DELETE ... ON
      // are protections, not changes to record history.
      const protection = token.value !== "drop" && index < on &&
        (revoke || (trigger && ["before", "after", "or"].includes(words[index - 1])));
      if (!protection) report(token, "append-only migration must not contain " + token.value.toUpperCase());
    }
    if (FLOAT.has(token.value)) report(token, "floating-point SQL types are not permitted");
  }

  const checkColumn = (column, type, typeIndex) => {
    if (column && BASE_UNITS.test(column.value) && !["numeric", "text"].includes(type?.value)) {
      report(column, "base-unit column " + column.value + " must use NUMERIC or TEXT");
    }
    if (column && BASE_UNITS.test(column.value) && type?.value === "numeric") {
      const end = words.indexOf(")", typeIndex + 1);
      const exact = end < 0 ? "" : words.slice(typeIndex + 1, end + 1).join("");
      if (reference ? exact !== "(78,0)" : !/^\(\d+,0\)$/.test(exact)) {
        report(column, "base-unit NUMERIC must declare an integer precision and scale (78,0 for parity SQL)");
      }
    }
  };

  // Inspect each top-level column definition; commas in a constraint or
  // NUMERIC(precision, scale) are not column separators.
  if (words[0] === "create" && words.includes("table") && words[1] !== "trigger") {
    const open = words.indexOf("(", words.indexOf("table") + 1);
    if (open >= 0) {
      let primary = false;
      let depth = 1;
      let start = open + 1;
      for (let index = start; index < statement.length && depth > 0; index += 1) {
        if (depth === 1 && words[index] === "primary" && words[index + 1] === "key") primary = true;
        if (words[index] === "(") depth += 1;
        if (words[index] === ")") depth -= 1;
        if ((depth === 1 && words[index] === ",") || depth === 0) {
          checkColumn(statement[start], statement[start + 1], start + 1);
          start = index + 1;
        }
      }
      if (!primary) report(statement[0], "every table must declare a PRIMARY KEY");
    } else report(statement[0], "every table must declare a PRIMARY KEY");
  }

  // ALTER TABLE column additions/type changes must retain the exact encoding.
  if (words[0] === "alter" && words[1] === "table") {
    for (let index = 2; index < words.length; index += 1) {
      if (words[index] !== "add" && words[index] !== "alter") continue;
      let column = index + 1;
      if (words[column] === "column") column += 1;
      if (words.slice(column, column + 3).join(" ") === "if not exists") column += 3;
      let type = column + 1;
      if (words[index] === "alter") {
        if (words.slice(type, type + 2).join(" ") === "set data") type += 2;
        if (words[type] !== "type") continue;
        type += 1;
      }
      checkColumn(statement[column], statement[type], type);
    }
  }
}

/** Validate one package's ordered migration manifest (pure; no database access). */
export function migrationProblems(files, { reference = false } = {}) {
  const problems = [];
  const slugs = new Set();
  const sorted = [...files].sort((a, b) => a.name.localeCompare(b.name, "en"));
  if (sorted.length === 0) problems.push("migration directory has no SQL files");
  for (const [index, { name, sql }] of sorted.entries()) {
    const width = reference ? 4 : 3;
    const match = (reference ? REFERENCE_NAME : NAME).exec(name);
    if (!match) problems.push(name + ": expected " + "N".repeat(width) + "_lowercase_slug.sql");
    else {
      if (Number(match[1]) !== index + 1) problems.push(name + ": expected migration number " + String(index + 1).padStart(width, "0"));
      if (slugs.has(match[2])) problems.push(name + ": repeated migration slug");
      slugs.add(match[2]);
    }
    try {
      let statement = [];
      const report = (token, reason) => problems.push(name + ":" + token.line + ": " + reason);
      for (const token of tokenize(sql)) {
        if (token.value === ";") {
          statementProblems(statement, report, reference);
          statement = [];
        } else {
          statement.push(token);
        }
      }
      statementProblems(statement, report, reference);
    } catch (error) {
      problems.push(name + ": " + error.message);
    }
  }
  return problems;
}

/** Inspect the deliberately small reference DDL convention. Never execute SQL. */
function statements(sql) {
  const output = [];
  let current = [];
  for (const { value } of tokenize(sql)) {
    if (value === ";") { output.push(current); current = []; }
    else current.push(value);
  }
  if (current.length) output.push(current);
  return output;
}

function tableName(words) {
  if (words[0] !== "create" || words[1] !== "table") return undefined;
  return words[2] === "if" ? words[5] : words[2];
}

/** Each parity SQL table declares its own mutation policy. The trigger and
 * grant checks inspect text only; actual role enforcement requires a DB. */
export function referenceSchemaProblems(files) {
  const problems = migrationProblems(files, { reference: true });
  const appendOnly = new Set();
  const names = new Set();
  for (const { name, sql } of files) {
    const declarations = new Map();
    for (const match of sql.matchAll(/^-- (append-only|mutable): ([a-z][a-z0-9_]*)[ \t]*$/gm)) {
      if (declarations.has(match[2])) problems.push(name + ": repeated table policy " + match[2]);
      declarations.set(match[2], match[1]);
    }
    let ddl;
    try { ddl = statements(sql); } catch { continue; } // already diagnosed
    const tables = new Set(ddl.map(tableName).filter(Boolean));
    if (!tables.size) problems.push(name + ": no table definition");
    for (const table of tables) {
      if (names.has(table)) problems.push(name + ": duplicate table " + table);
      names.add(table);
      const policy = declarations.get(table);
      if (!policy) problems.push(name + ": missing table policy for " + table);
      if (policy !== "append-only") continue;
      appendOnly.add(table);
      const protection = (eventWords, suffix) => ddl.some(words => {
        if (words[0] !== "create" || words[1] !== "trigger") return false;
        const before = words.indexOf("before");
        const on = words.indexOf("on");
        const fn = words[on + 2 + suffix.length];
        // The reference convention uses a simple unconditional RAISE EXCEPTION
        // function; a trigger attached to a pass-through function is not enough.
        const denies = ddl.some(body => body[0] === "create" && body[1] === "function" &&
          body[2] === fn && body.slice(-2).join(" ") === "raise exception" &&
          body.slice(-3, -2)[0] === "begin");
        return before >= 0 && words.slice(before + 1, on).join(" ") === eventWords &&
          words[on + 1] === table && words.slice(on + 2, on + 2 + suffix.length).join(" ") === suffix.join(" ") &&
          denies;
      });
      if (!protection("update or delete", ["for", "each", "row", "execute", "function"]) ||
          !protection("truncate", ["for", "each", "statement", "execute", "function"])) {
        problems.push(name + ": missing append-only mutation triggers for " + table);
      }
      const revoked = ddl.some(words => {
        if (words[0] !== "revoke") return false;
        const on = words.indexOf("on"), from = words.indexOf("from");
        return on > 0 && from > on && words[from + 1] === "public" &&
          ["update", "delete", "truncate"].every(word => words.slice(1, on).includes(word)) &&
          words.slice(on + 1, from).includes(table);
      });
      if (!revoked) problems.push(name + ": missing append-only REVOKE for " + table);
    }
    for (const table of declarations.keys()) {
      if (!tables.has(table)) problems.push(name + ": policy for nonexistent table " + table);
    }
  }
  return { problems, appendOnly };
}

// Find direct literal SQL mutation targets in repository code. Static
// strings, templates and concatenations of constants are covered. This
// is not an interpreter for dynamic SQL or an ORM policy checker.
function mutationTargets(sql) {
  let words;
  try { words = tokenize(sql).map(token => token.value); } catch { return []; }
  const targets = new Set();
  const target = start => {
    let i = start;
    if (words[i] === "only" || words[i] === "table") i++;
    let name = words[i++];
    while (words[i] === ".") { name = words[i + 1]; i += 2; }
    return name;
  };
  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    if (word === "update" && words[i - 1] !== "do") targets.add(target(i + 1));
    if (word === "delete" && words[i + 1] === "from") targets.add(target(i + 2));
    if (word === "merge" && words[i + 1] === "into") targets.add(target(i + 2));
    if (word === "drop" && words[i + 1] === "table") targets.add(target(i + 2));
    if (word === "truncate") {
      targets.add(target(i + 1));
      // TRUNCATE accepts more than one table.
      let j = i + 1;
      while (j < words.length && words[j] !== ";") {
        if (words[j] === ",") targets.add(target(j + 1));
        j++;
      }
    }
    if (word === "insert" && words[i + 1] === "into") {
      let j = i + 2;
      while (j < words.length && words[j] !== ";") {
        if (words.slice(j, j + 2).join(" ") === "do update") targets.add(target(i + 2));
        j++;
      }
    }
  }
  return [...targets];
}

export function repositoryProblems(path, source, appendOnly) {
  const problems = [];
  const inspect = (sql, line) => {
    for (const table of mutationTargets(sql)) {
      if (appendOnly.has(table)) problems.push(path + ":" + line + ": repository SQL mutates append-only table " + table);
    }
  };
  if (path.endsWith(".sql")) inspect(source, 1);
  else {
    const ast = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
    function sqlText(node) {
      if (ts.isStringLiteralLike(node)) return node.text;
      if (ts.isTemplateExpression(node)) {
        return node.head.text + node.templateSpans.map(span => (sqlText(span.expression) ?? "?") + span.literal.text).join("");
      }
      if (ts.isParenthesizedExpression(node)) return sqlText(node.expression);
      if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
        const left = sqlText(node.left), right = sqlText(node.right);
        if (left !== undefined || right !== undefined) return (left ?? "?") + (right ?? "?");
      }
      return undefined;
    }
    const visit = node => {
      const sql = sqlText(node);
      if (sql !== undefined && /\b(?:update|delete|truncate|merge|drop)\b/i.test(sql)) {
        inspect(sql, ast.getLineAndCharacterOfPosition(node.getStart(ast)).line + 1);
      }
      ts.forEachChild(node, visit);
    };
    visit(ast);
  }
  return [...new Set(problems)];
}

function sourceFiles(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const path = join(dir, entry.name);
    return entry.isDirectory() ? sourceFiles(path) : entry.isFile() && /\.(?:[cm]?[jt]s|sql)$/.test(path) ? [path] : [];
  });
}

function main() {
  let count = 0;
  const problems = [];
  const appendOnly = new Set();
  const packages = readdirSync("packages", { withFileTypes: true }).filter(pkg => pkg.isDirectory());
  for (const path of REQUIRED_REFERENCES) {
    if (!existsSync(path)) problems.push(path + ": required parity reference missing");
  }
  for (const pkg of packages) {
    for (const subdir of ["migrations", "sql"]) {
      const dir = join("packages", pkg.name, subdir);
      if (!existsSync(dir)) continue;
      const files = [];
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (!entry.name.toLowerCase().endsWith(".sql")) continue;
        if (!entry.isFile()) problems.push(join(dir, entry.name) + ": migration must be a regular file");
        else files.push({ name: entry.name, sql: readFileSync(join(dir, entry.name), "utf8") });
      }
      count += files.length;
      if (subdir === "sql") {
        const result = referenceSchemaProblems(files);
        problems.push(...result.problems.map(problem => dir + "/" + problem));
        for (const table of result.appendOnly) appendOnly.add(table);
      } else {
        problems.push(...migrationProblems(files).map(problem => dir + "/" + problem));
        for (const { sql } of files) {
          try {
            for (const words of statements(sql)) {
              const table = tableName(words);
              if (table) appendOnly.add(table);
            }
          } catch { /* syntax diagnostic already recorded */ }
        }
      }
    }
  }
  for (const pkg of packages) {
    for (const path of sourceFiles(join("packages", pkg.name, "src"))) {
      problems.push(...repositoryProblems(path, readFileSync(path, "utf8"), appendOnly));
    }
  }
  if (count === 0) problems.push("no reference SQL migrations found");
  if (problems.length > 0) {
    console.error("migration check failed:\n  - " + problems.join("\n  - "));
    process.exitCode = 1;
  } else {
    console.log("migration check ok: " + count + " ordered reference SQL files; append-only repository paths checked");
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
