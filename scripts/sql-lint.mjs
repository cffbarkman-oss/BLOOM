#!/usr/bin/env node
/**
 * Offline lint for an explicitly supplied migration candidate. This is a small
 * DDL convention checker, not a SQL interpreter, migration executor or proof
 * of database grants/constraints. The previous package SQL gate still runs.
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const NAME = /^(\d{4})_([a-z][a-z0-9]*(?:_[a-z0-9]+)*)\.sql$/;
const IDENTIFIER = /^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/;
const SOURCE = /^packages\/(?!frontier-)[a-z][a-z0-9-]*\/sql\/\d{4}_[a-z][a-z0-9_]*\.sql$/;
const MONEY = /(?:^|_)(?:amounts?|units?|lamports?|atoms?|millionths|fees?|costs?|balances?|supply|supplies|prices?|payouts?|revenues?|volumes?|quantities|quantity|qty|usd|proceeds?|commissions?)(?:_|$)/;
const FLOAT = new Set(["float", "float4", "float8", "real", "double"]);
const DESTRUCTIVE = new Set(["drop", "truncate", "delete", "update", "merge", "rename"]);

// Keep token kinds so a literal, quoted name or comment cannot masquerade as
// a SQL keyword. Nested comments and dollar-quoted PL/pgSQL are distinguished
// from ordinary code; the existing unconditional denial functions are read,
// not executed.
function lex(sql) {
  const pattern = /\s+|--[^\r\n]*|\/\*|'(?:''|[^'])*'|"(?:""|[^"])*"|\$(?:[a-zA-Z_][a-zA-Z_0-9]*)?\$|[a-zA-Z_][a-zA-Z_0-9$]*|\d+|<>|[^\s]/gy;
  const tokens = [];
  const markers = [];
  let pos = 0, line = 1;
  while (pos < sql.length) {
    pattern.lastIndex = pos;
    const match = pattern.exec(sql);
    if (!match) throw new Error("unrecognized SQL token");
    const start = pos, tokenLine = line;
    const raw = match[0];
    pos = pattern.lastIndex;
    line += (raw.match(/\n/g) ?? []).length;
    if (/^\s/.test(raw)) continue;
    if (raw.startsWith("--")) {
      const reason = /^-- destructive:[ \t]+(\S.*)$/.exec(raw)?.[1];
      if (reason && sql.slice(sql.lastIndexOf("\n", start - 1) + 1, start).trim() === "") {
        markers.push({ end: pos, line: tokenLine });
      }
      continue;
    }
    if (raw === "/*") {
      let depth = 1;
      while (depth > 0 && pos < sql.length) {
        if (sql.startsWith("/*", pos)) { depth++; pos += 2; }
        else if (sql.startsWith("*/", pos)) { depth--; pos += 2; }
        else { if (sql[pos] === "\n") line++; pos++; }
      }
      if (depth !== 0) throw new Error("unterminated SQL comment");
      continue;
    }
    if (raw === "'" || raw === '"') throw new Error("unterminated SQL quote");
    let kind = "symbol", value = raw;
    if (raw.startsWith("'")) kind = "literal";
    else if (raw.startsWith('"')) { kind = "identifier"; value = raw.slice(1, -1).replaceAll('""', '"'); }
    else if (/^\$(?:[a-zA-Z_][a-zA-Z_0-9]*)?\$$/.test(raw)) {
      kind = "body";
      const end = sql.indexOf(raw, pos);
      if (end < 0) throw new Error("unterminated SQL dollar quote");
      value = sql.slice(pos, end);
      pos = end + raw.length;
      line += (value.match(/\n/g) ?? []).length;
    } else if (/^[a-zA-Z_]/.test(raw)) { kind = "word"; value = raw.toLowerCase(); }
    tokens.push({ kind, value, start, line: tokenLine });
  }
  return { tokens, markers };
}

const keyword = (token, value) => token?.kind === "word" && token.value === value;
const symbol = (token, value) => token?.kind === "symbol" && token.value === value;
const nameOf = token => token && ["word", "identifier"].includes(token.kind) ? token.value : undefined;
const wordsAt = (tokens, offset, ...words) => words.every((word, i) => keyword(tokens[offset + i], word));

function statements(tokens) {
  const result = [];
  let current = [];
  for (const token of tokens) {
    if (symbol(token, ";")) {
      if (current.length > 0) result.push(current);
      current = [];
    } else current.push(token);
  }
  if (current.length > 0) result.push(current);
  return result;
}

// Split a parenthesized table body on depth-one commas. Column constraints
// and expressions nested in CHECK/DEFAULT or a NUMERIC type are not mistaken
// for columns. Retain only depth-zero tokens of a single definition for
// inline PRIMARY KEY / NOT NULL detection.
function definitions(tokens, open) {
  if (!symbol(tokens[open], "(")) throw new Error("table definition requires a column list");
  const result = [];
  let depth = 1, start = open + 1;
  for (let i = start; i < tokens.length; i++) {
    if (symbol(tokens[i], "(")) depth++;
    if (symbol(tokens[i], ")")) depth--;
    if ((depth === 1 && symbol(tokens[i], ",")) || depth === 0) {
      if (i === start) throw new Error("empty table definition");
      result.push(tokens.slice(start, i));
      start = i + 1;
    }
    if (depth === 0) return result;
  }
  throw new Error("unterminated SQL table definition");
}
function topLevel(tokens) {
  let depth = 0;
  return tokens.filter(token => {
    if (symbol(token, "(")) { depth++; return false; }
    if (symbol(token, ")")) { depth--; return false; }
    return depth === 0;
  });
}
function hasPair(tokens, first, second) {
  return tokens.some((token, i) => keyword(token, first) && keyword(tokens[i + 1], second));
}
function tableStart(tokens) {
  if (!wordsAt(tokens, 0, "create", "table")) return undefined;
  return wordsAt(tokens, 2, "if", "not", "exists") ? 5 : 2;
}
function isTableConstraint(tokens) {
  return ["constraint", "check", "primary", "unique", "foreign", "exclude"].some(word => keyword(tokens[0], word));
}

// These four exceptions preserve the *existing* tagged record families.
// Absence is required for the variants without a corresponding quantity;
// zero would invent a quantity. Nothing else gets an opt-out from NOT NULL.
// Compare the complete existing table CHECK predicates, including literal
// discriminator values, and require the discriminator itself to be NOT NULL.
const CONDITIONAL = new Map([
  ["ledger_records.amount", ["record_kind", `CHECK ((record_kind = 'accrualPeriod' AND amount IS NULL AND asset IS NULL) OR
      (record_kind <> 'accrualPeriod' AND amount IS NOT NULL AND asset IS NOT NULL))`]],
  ["ledger_records.carried_fraction_millionths", ["record_kind", `CHECK ((record_kind = 'entitlement' AND carried_fraction_millionths IS NOT NULL) OR
      (record_kind <> 'entitlement' AND carried_fraction_millionths IS NULL))`]],
  ["paper_receipts.base_units", ["kind", `CHECK ((kind IN ('order-recorded', 'fill-recorded') AND
      base_asset_id IS NOT NULL AND side IS NOT NULL AND base_units IS NOT NULL AND quote_request_id IS NOT NULL)
      OR (kind NOT IN ('order-recorded', 'fill-recorded') AND
      base_asset_id IS NULL AND side IS NULL AND base_units IS NULL AND quote_request_id IS NULL))`]],
  ["paper_receipts.quote_units", ["kind", `CHECK ((kind IN ('founding-allocation', 'fill-recorded') AND quote_units IS NOT NULL)
      OR (kind NOT IN ('founding-allocation', 'fill-recorded') AND quote_units IS NULL))`]],
]);
const shape = tokens => JSON.stringify(tokens.map(({ kind, value }) => [kind, value]));
function preservesConditionalNull(table, column, def, defs) {
  // AlertRule's optional minimum threshold is not an amount observed as
  // zero. Keep the exact existing nullable text projection and require the
  // complete immutable configuration payload. The independent source-body
  // parity check, once authorized, must guard this exception; adapter parity remains Q08.
  if (table === "alert_rule_state" && column === "min_quote_units") {
    return shape(def) === shape(lex("min_quote_units text").tokens) &&
      defs.some(other => shape(other) === shape(lex("rule_json text NOT NULL").tokens));
  }
  const guard = CONDITIONAL.get(table + "." + column);
  if (!guard) return false;
  const [discriminator, predicate] = guard;
  return defs.some(def => nameOf(def[0]) === discriminator && hasPair(topLevel(def), "not", "null"))
    && defs.some(def => shape(def) === shape(lex(predicate).tokens));
}

function checkColumn(table, def, defs, report, { requireNonNull = true } = {}) {
  const column = nameOf(def[0]);
  if (!column || !IDENTIFIER.test(column)) { report(def[0], "column name must be lower snake case"); return; }
  if (!MONEY.test(column)) return;
  if (!keyword(def[1], "numeric") && !keyword(def[1], "text")) {
    report(def[0], "money-like column " + column + " must use NUMERIC or TEXT");
    return;
  }
  // Only the two explicitly indicative observations are not base units.
  const display = table === "alert_liquidity_baselines" && ["usd", "peak_usd"].includes(column);
  if (keyword(def[1], "numeric") && !display) {
    const validPrecision = symbol(def[2], "(") && /^[1-9]\d*$/.test(def[3]?.value ?? "") &&
      symbol(def[4], ",") && symbol(def[5], "0") && symbol(def[6], ")");
    if (!validPrecision) report(def[0], "money-like NUMERIC must declare integer precision and scale");
    if (symbol(def[7], "[")) report(def[0], "money-like NUMERIC must be scalar");
  } else if (def.some(token => symbol(token, "["))) {
    report(def[0], "money-like column must be scalar");
  }
  const flat = topLevel(def);
  if (requireNonNull && !hasPair(flat, "not", "null") && !hasPair(flat, "primary", "key") &&
      !preservesConditionalNull(table, column, def, defs)) {
    report(def[0], "money-like column " + column + " requires NOT NULL or its exact existing variant guard");
  }
}

function destructiveTokens(tokens) {
  const revoke = keyword(tokens[0], "revoke");
  const trigger = wordsAt(tokens, 0, "create", "trigger");
  const on = tokens.findIndex(token => keyword(token, "on"));
  return tokens.filter((token, i) => {
    if (token.kind !== "word" || !DESTRUCTIVE.has(token.value)) return false;
    // Only known permission revocation and trigger event lists are safe
    // mentions. The same keyword elsewhere is still inspected.
    if (i < on && ["update", "delete", "truncate"].includes(token.value)) {
      if (revoke) return false;
      if (trigger && ["before", "after", "or"].some(word => keyword(tokens[i - 1], word))) return false;
    }
    return true;
  });
}

function inspectStatement(statement, { sql, markers, tables, identifiers, report }) {
  const marked = markers.some(marker => marker.end <= statement[0].start &&
    sql.slice(marker.end, statement[0].start).trim() === "");
  let destructive = destructiveTokens(statement);
  if (wordsAt(statement, 0, "create", "or", "replace")) destructive.push(statement[2]);
  // The only procedural blocks in these references are simple deny
  // triggers. Inspect literal command tokens in procedures as well, while
  // acknowledging dynamic SQL and engine semantics are outside this lint.
  if (wordsAt(statement, 0, "create", "function") || wordsAt(statement, 0, "create", "or", "replace", "function") ||
      keyword(statement[0], "do")) {
    for (const token of statement) {
      if (token.kind === "body") {
        destructive = destructive.concat(statements(lex(token.value).tokens).flatMap(destructiveTokens));
      }
    }
  }
  if (!marked && destructive.length > 0) {
    // Report the outer statement location for procedural bodies.
    report(statement[0], "destructive statement requires preceding -- destructive: <reason> marker");
  }
  for (const token of statement) {
    if (token.kind === "word" && FLOAT.has(token.value)) report(token, "floating-point SQL types are not permitted");
  }
  const register = (token, kind) => {
    const name = nameOf(token);
    if (!name || !IDENTIFIER.test(name)) report(token, kind + " name must be lower snake case");
    else if (identifiers.has(name)) report(token, "duplicate schema identifier " + name);
    else identifiers.add(name);
    return name;
  };
  const start = tableStart(statement);
  if (start !== undefined) {
    const table = register(statement[start], "table");
    if (table) tables.add(table);
    const defs = definitions(statement, start + 1);
    if (!defs.some(def => hasPair(topLevel(def), "primary", "key"))) {
      report(statement[0], "every table must declare a PRIMARY KEY");
    }
    for (const def of defs) if (!isTableConstraint(def)) checkColumn(table, def, defs, report);
  } else if (keyword(statement[0], "create") &&
      ["temp", "temporary", "unlogged", "foreign"].some(word => keyword(statement[1], word)) &&
      keyword(statement[2], "table")) {
    report(statement[0], "unsupported table declaration; use CREATE TABLE");
  } else if (wordsAt(statement, 0, "create", "index") || wordsAt(statement, 0, "create", "unique", "index")) {
    let i = keyword(statement[1], "unique") ? 3 : 2;
    if (keyword(statement[i], "concurrently")) i++;
    if (wordsAt(statement, i, "if", "not", "exists")) i += 3;
    const index = register(statement[i], "index");
    const table = keyword(statement[i + 1], "on") ? nameOf(statement[i + 2]) : undefined;
    if (!table || !index || !index.startsWith(table + "_") || !index.endsWith("_idx") || index.length <= table.length + 4) {
      report(statement[i], "index name must be <table>_<description>_idx");
    }
  } else if (wordsAt(statement, 0, "alter", "table")) {
    // Additions and type changes must preserve exact encodings. Reject
    // dropping money nullability even when marked destructive.
    let i = wordsAt(statement, 2, "if", "exists") ? 4 : 2;
    if (keyword(statement[i], "only")) i++;
    const table = nameOf(statement[i++]);
    for (; i < statement.length; i++) {
      if (keyword(statement[i], "add")) {
        let col = i + 1;
        if (keyword(statement[col], "column")) col++;
        if (wordsAt(statement, col, "if", "not", "exists")) col += 3;
        const def = alterClause(statement, col);
        if (!isTableConstraint(def)) checkColumn(table, def, [], report);
      } else if (keyword(statement[i], "alter")) {
        let col = i + 1;
        if (keyword(statement[col], "column")) col++;
        const column = nameOf(statement[col]);
        if (!column || !MONEY.test(column)) continue;
        let type = col + 1;
        if (wordsAt(statement, type, "drop", "not", "null")) report(statement[col], "money-like column requires NOT NULL");
        if (wordsAt(statement, type, "set", "data")) type += 2;
        if (keyword(statement[type], "type")) {
          checkColumn(table, [statement[col], ...alterClause(statement, type + 1)], [], report, { requireNonNull: false });
        }
      }
    }
  }
}

function alterClause(tokens, start) {
  let depth = 0;
  for (let i = start; i < tokens.length; i++) {
    if (symbol(tokens[i], "(")) depth++;
    if (symbol(tokens[i], ")")) depth--;
    if (depth === 0 && symbol(tokens[i], ",")) return tokens.slice(start, i);
  }
  return tokens.slice(start);
}

/** Pure check over file content and a required repository table inventory. */
export function sqlLintProblems(files, { requiredTables = [] } = {}) {
  const problems = [];
  const slugs = new Set(), identifiers = new Set(), tables = new Set();
  if (files.length === 0) problems.push("no migration files");
  const sorted = [...files].sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
  for (const [i, { name, sql }] of sorted.entries()) {
    const report = (token, reason) => problems.push(name + ":" + (token?.line ?? 1) + ": " + reason);
    const match = NAME.exec(name);
    if (!match) report(null, "migration filename must be NNNN_lowercase_slug.sql");
    else {
      const expected = String(i + 1).padStart(4, "0");
      if (match[1] !== expected) report(null, "expected migration number " + expected);
      if (slugs.has(match[2])) report(null, "duplicate migration slug");
      slugs.add(match[2]);
    }
    const lines = sql.split(/\r?\n/);
    if (!/^-- Purpose: \S.*$/.test(lines[0] ?? "") ||
        !/^-- Reversible: (?:yes|no)$/.test(lines[1] ?? "") ||
        !/^-- Down: \S.*$/.test(lines[2] ?? "") ||
        !SOURCE.test((lines[3] ?? "").replace(/^-- Source: /, "")) ||
        !(lines[3] ?? "").startsWith("-- Source: ")) {
      report(null, "missing or invalid Purpose, Reversible, Down, Source header");
    }
    try {
      const { tokens, markers } = lex(sql);
      if (!tokens.length) report(null, "empty migration SQL");
      for (const statement of statements(tokens)) {
        inspectStatement(statement, { sql, markers, tables, identifiers, report });
      }
    } catch (error) { report(null, error.message); }
  }
  for (const table of new Set(requiredTables)) {
    if (!tables.has(table)) problems.push("missing repository contract table " + table);
  }
  return problems;
}

function sqlFiles(dir) {
  return readdirSync(dir, { withFileTypes: true })
    .filter(entry => /\.sql$/i.test(entry.name))
    .map(entry => {
      if (!entry.isFile()) throw new Error(join(dir, entry.name) + ": migration must be a regular file");
      return { name: entry.name, sql: readFileSync(join(dir, entry.name), "utf8") };
    });
}

/** Derive required table names from package references, not comments or the
 * candidate set itself. The existing package gate and independent inventory
 * selftests pin the required package references. Candidate body parity is
 * deferred until an ordered migration baseline is authorized.
 * Historical package migrations and frontier implementations are excluded. */
function requiredRepositoryTables() {
  const tables = new Set();
  for (const pkg of readdirSync("packages", { withFileTypes: true })) {
    if (!pkg.isDirectory() || pkg.name.startsWith("frontier-")) continue;
    const dir = join("packages", pkg.name, "sql");
    if (!existsSync(dir)) continue;
    for (const { sql } of sqlFiles(dir)) {
      for (const statement of statements(lex(sql).tokens)) {
        const start = tableStart(statement);
        if (start !== undefined) tables.add(nameOf(statement[start]));
      }
    }
  }
  if (!tables.size || tables.has(undefined)) throw new Error("missing or invalid repository reference inventory");
  return [...tables].sort();
}

function main() {
  if (process.argv.length !== 4 || process.argv[2] !== "--check" || !process.argv[3]) {
    console.error("usage: node scripts/sql-lint.mjs --check <candidate-directory>");
    process.exitCode = 2;
    return;
  }
  try {
    const requiredTables = requiredRepositoryTables();
    const files = sqlFiles(process.argv[3]);
    const problems = sqlLintProblems(files, { requiredTables });
    if (problems.length) {
      console.error("sql-migrations lint failed:\n  - " + problems.join("\n  - "));
      process.exitCode = 1;
    } else console.log("sql-migrations lint ok: " + files.length + " candidate migrations; " + requiredTables.length + " repository tables");
  } catch (error) {
    console.error("sql-migrations lint failed: " + error.message);
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
