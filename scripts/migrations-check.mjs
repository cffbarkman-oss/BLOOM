#!/usr/bin/env node
/**
 * Static checks for the append-only reference SQL (not a database migrator).
 *
 * Each package has its own immutable naming sequence: 001_<slug>.sql,
 * 002_<slug>.sql, ... with no reused sequence or slug. Names provide a stable
 * apply-once identity; this does not prove SQL statements can be rerun.
 * All present migrations are append-only. Until a reviewed mutable schema is
 * introduced, reject destructive statements throughout this reference SQL.
 *
 * Only the small PostgreSQL DDL convention used here is understood. This does
 * not execute SQL, establish grants/trigger behavior, or prove SQL/JS parity.
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const NAME = /^(\d{3})_([a-z][a-z0-9]*(?:_[a-z0-9]+)*)\.sql$/;
const MUTATION = new Set(["drop", "update", "delete", "truncate"]);
const FLOAT = new Set(["float", "float4", "float8", "real", "double"]);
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

function statementProblems(statement, report) {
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

  const checkColumn = (column, type) => {
    if (column && BASE_UNITS.test(column.value) && !["numeric", "text"].includes(type?.value)) {
      report(column, "base-unit column " + column.value + " must use NUMERIC or TEXT");
    }
  };

  // Inspect each top-level column definition; commas in a constraint or
  // NUMERIC(precision, scale) are not column separators.
  if (words[0] === "create" && words.includes("table") && words[1] !== "trigger") {
    const open = words.indexOf("(", words.indexOf("table") + 1);
    if (open >= 0) {
      let depth = 1;
      let start = open + 1;
      for (let index = start; index < statement.length && depth > 0; index += 1) {
        if (words[index] === "(") depth += 1;
        if (words[index] === ")") depth -= 1;
        if ((depth === 1 && words[index] === ",") || depth === 0) {
          checkColumn(statement[start], statement[start + 1]);
          start = index + 1;
        }
      }
    }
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
      checkColumn(statement[column], statement[type]);
    }
  }
}

/** Validate one package's ordered migration manifest (pure; no database access). */
export function migrationProblems(files) {
  const problems = [];
  const slugs = new Set();
  const sorted = [...files].sort((a, b) => a.name.localeCompare(b.name, "en"));
  if (sorted.length === 0) problems.push("migration directory has no SQL files");
  for (const [index, { name, sql }] of sorted.entries()) {
    const match = NAME.exec(name);
    if (!match) problems.push(name + ": expected NNN_lowercase_slug.sql");
    else {
      if (Number(match[1]) !== index + 1) problems.push(name + ": expected migration number " + String(index + 1).padStart(3, "0"));
      if (slugs.has(match[2])) problems.push(name + ": repeated migration slug");
      slugs.add(match[2]);
    }
    try {
      let statement = [];
      const report = (token, reason) => problems.push(name + ":" + token.line + ": " + reason);
      for (const token of tokenize(sql)) {
        if (token.value === ";") {
          statementProblems(statement, report);
          statement = [];
        } else {
          statement.push(token);
        }
      }
      statementProblems(statement, report);
    } catch (error) {
      problems.push(name + ": " + error.message);
    }
  }
  return problems;
}

function main() {
  let count = 0;
  const problems = [];
  for (const pkg of readdirSync("packages", { withFileTypes: true })) {
    if (!pkg.isDirectory()) continue;
    const dir = join("packages", pkg.name, "migrations");
    if (!existsSync(dir)) continue;
    const files = [];
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (!entry.name.toLowerCase().endsWith(".sql")) continue;
      if (!entry.isFile()) problems.push(join(dir, entry.name) + ": migration must be a regular file");
      else files.push({ name: entry.name, sql: readFileSync(join(dir, entry.name), "utf8") });
    }
    count += files.length;
    problems.push(...migrationProblems(files).map(problem => dir + "/" + problem));
  }
  if (count === 0) problems.push("no reference SQL migrations found");
  if (problems.length > 0) {
    console.error("migration check failed:\n  - " + problems.join("\n  - "));
    process.exitCode = 1;
  } else {
    console.log("migration check ok: " + count + " ordered reference SQL files");
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
