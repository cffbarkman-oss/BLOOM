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

const fail = (line, message) => { throw Object.assign(new Error(message), { line }); };
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;

// Return the offset after the closing quote. A doubled quote is always data;
// a backslash only protects the next character in an E'...' string.
function quoteEnd(sql, start, quote, escapes) {
  for (let i = start; i < sql.length; i++) {
    if (escapes && sql[i] === "\\") i++;
    else if (sql[i] === quote) {
      if (sql[i + 1] !== quote) return i + 1;
      i++;
    }
  }
  return -1;
}

// Keep token kinds so a literal, quoted name or comment cannot masquerade as
// a SQL keyword, or hide one. Token boundaries follow PostgreSQL's scanner:
// nested comments, dollar quotes, E'...' escapes (which a string continued on
// a new line inherits) and its six ASCII whitespace characters. Input whose
// boundaries this scanner cannot reproduce is refused, never skipped.
function lex(sql, firstLine = 1) {
  const pattern = /[ \t\n\r\f\v]+|--[^\r\n]*|\/\*|[eE]'|[uU]&['"]|['"]|\$(?:[a-zA-Z_][a-zA-Z_0-9]*)?\$|[a-zA-Z_][a-zA-Z_0-9$]*|\d+|<>|[^]/gy;
  const tokens = [];
  const markers = [];
  let pos = 0, line = firstLine;
  let escapedEnd = -1; // End of the last E'...' string while it can continue.
  while (pos < sql.length) {
    pattern.lastIndex = pos;
    const start = pos, tokenLine = line;
    const raw = pattern.exec(sql)[0];
    pos = pattern.lastIndex;
    line += (raw.match(/\n/g) ?? []).length;
    if (/^[ \t\n\r\f\v]/.test(raw)) continue;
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
      if (depth !== 0) fail(tokenLine, "unterminated SQL comment");
      escapedEnd = -1;
      continue;
    }
    let kind = "symbol", value = raw;
    const quote = raw.at(-1);
    if (quote === "'" || quote === '"') {
      if (quote === '"' && raw.length > 1) fail(tokenLine, "Unicode-escaped identifiers are not supported");
      const escapes = /^e/i.test(raw) ||
        (raw === "'" && escapedEnd >= 0 && /[\r\n]/.test(sql.slice(escapedEnd, start)));
      const end = quoteEnd(sql, pos, quote, escapes);
      if (end < 0) fail(tokenLine, "unterminated SQL quote");
      const content = sql.slice(pos, end - 1);
      pos = end;
      line += (content.match(/\n/g) ?? []).length;
      kind = quote === "'" ? "literal" : "identifier";
      value = quote === "'" ? sql.slice(start, end) : content.replaceAll('""', '"');
      escapedEnd = escapes ? end : -1;
      tokens.push({ kind, value, start, line: tokenLine });
      continue;
    }
    escapedEnd = -1;
    if (/^\$(?:[a-zA-Z_][a-zA-Z_0-9]*)?\$$/.test(raw)) {
      kind = "body";
      const end = sql.indexOf(raw, pos);
      if (end < 0) fail(tokenLine, "unterminated SQL dollar quote");
      value = sql.slice(pos, end);
      pos = end + raw.length;
      line += (value.match(/\n/g) ?? []).length;
    } else if (/^[a-zA-Z_]/.test(raw)) { kind = "word"; value = raw.toLowerCase(); }
    else if (raw === "\\" || !/^[!-~]+$/.test(raw)) {
      // PostgreSQL reads non-ASCII characters as identifier letters, and a
      // bare backslash starts a psql client command such as \i or \!.
      const code = sql.codePointAt(start).toString(16).toUpperCase().padStart(4, "0");
      fail(tokenLine, "unsupported character U+" + code + " outside a literal, quoted name or comment");
    }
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
// CREATE [modifiers] TABLE or ALTER TABLE beginning at one token.
function tableCommand(tokens, i) {
  if (keyword(tokens[i], "alter")) return keyword(tokens[i + 1], "table");
  return keyword(tokens[i], "create") && [1, 2, 3].some(offset => keyword(tokens[i + offset], "table"));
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
  }).concat(tokens.filter((token, i) => wordsAt(tokens, 0, "alter", "table") && keyword(token, "disable") &&
    ["trigger", "rule", "row"].some(word => keyword(tokens[i + 1], word))));
}

// The text of a function or procedure follows AS; DO takes it directly or
// after its LANGUAGE clause. No other string in a statement is SQL source.
function proceduralBodies(tokens) {
  return tokens.flatMap((token, i) => {
    let at = i + 1;
    if (keyword(token, "do")) { if (keyword(tokens[at], "language")) at += 2; }
    else if (!keyword(token, "as")) return [];
    return ["body", "literal"].includes(tokens[at]?.kind) ? [tokens[at]] : [];
  });
}
function proceduralCommands(tokens, report) {
  return proceduralBodies(tokens).flatMap(body => {
    if (body.kind === "literal") {
      report(body, "procedural body must be dollar-quoted so its commands can be checked");
      return [];
    }
    const inner = lex(body.value, body.line).tokens;
    inner.forEach((token, i) => {
      if (tableCommand(inner, i)) report(token, "table DDL is not permitted inside a procedural body");
    });
    // Dynamic SQL cannot be read offline, so it needs the same reviewed
    // marker. Trigger actions and EXECUTE privileges are not dynamic SQL.
    const dynamic = inner.filter((token, i) => keyword(token, "execute") &&
      !["function", "procedure", "on"].some(word => keyword(inner[i + 1], word)));
    return [...statements(inner).flatMap(destructiveTokens), ...dynamic, ...proceduralCommands(inner, report)];
  });
}

// A table that a later statement drops or renames no longer satisfies the
// required inventory, even when a marker permits the statement.
function forgetTables(statement, tables) {
  if (wordsAt(statement, 0, "drop", "table")) {
    statement.forEach((token, i) => {
      const next = statement[i + 1];
      if (i > 1 && (!next || symbol(next, ",") || keyword(next, "cascade") || keyword(next, "restrict"))) {
        tables.delete(nameOf(token));
      }
    });
  } else if (wordsAt(statement, 0, "alter", "table")) {
    statement.forEach((_, i) => {
      if (!wordsAt(statement, i, "rename", "to")) return;
      // An optional inheritance marker (*) may follow the old name.
      tables.delete(nameOf(statement[symbol(statement[i - 1], "*") ? i - 2 : i - 1]));
      if (nameOf(statement[i + 2])) tables.add(nameOf(statement[i + 2]));
    });
  }
}

function inspectStatement(statement, { sql, markers, tables, identifiers, report: reportAt }) {
  // An incomplete statement has no offending token; use its first line.
  const report = (token, reason) => reportAt(token ?? statement[0], reason);
  const marked = markers.some(marker => marker.end <= statement[0].start &&
    sql.slice(marker.end, statement[0].start).trim() === "");
  const destructive = destructiveTokens(statement);
  if (wordsAt(statement, 0, "create", "or", "replace")) destructive.push(statement[2]);
  // The only procedural blocks in these references are simple deny
  // triggers. Inspect command tokens in every procedural body as well;
  // engine semantics are outside this lint.
  destructive.push(...proceduralCommands(statement, report));
  if (!marked && destructive.length > 0) {
    // Report the outer statement location for procedural bodies.
    report(statement[0], "destructive statement requires preceding -- destructive: <reason> marker");
  }
  for (const token of statement) {
    // Quoting a catalog type name, or its _name array form, still selects it.
    if ((token.kind === "word" && FLOAT.has(token.value)) || /^_?float[48]$/.test(nameOf(token) ?? "")) {
      report(token, "floating-point SQL types are not permitted");
    }
    // Turning this setting off changes where every later string ends.
    if (/^'?standard_conforming_strings'?$/i.test(token.value)) {
      report(token, "standard_conforming_strings must not be changed");
    }
  }
  forgetTables(statement, tables);
  const register = (token, kind) => {
    const name = nameOf(token);
    if (!name || !IDENTIFIER.test(name)) report(token, kind + " name must be lower snake case");
    else if (identifiers.has(name)) report(token, "duplicate schema identifier " + name);
    else identifiers.add(name);
    return name;
  };
  const start = tableStart(statement);
  if (statement.some((token, i) => keyword(token, "create") && tableCommand(statement, i) && (i > 0 || start === undefined))) {
    report(statement[0], "unsupported table declaration; use CREATE TABLE");
  }
  if (start !== undefined) {
    const table = register(statement[start], "table");
    if (table) tables.add(table);
    const defs = definitions(statement, start + 1);
    if (!defs.some(def => hasPair(topLevel(def), "primary", "key"))) {
      report(statement[0], "every table must declare a PRIMARY KEY");
    }
    for (const def of defs) if (!isTableConstraint(def)) checkColumn(table, def, defs, report);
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

/** Pure check over file content and a required repository table inventory.
 * The result depends only on the set of inputs, not on their order: problems
 * are sorted by filename, line number and reason, then inventory problems. */
export function sqlLintProblems(files, { requiredTables: required = [] } = {}) {
  const problems = [], inventory = [];
  const slugs = new Set(), identifiers = new Set(), tables = new Set();
  const add = (name, line, reason) => problems.push({
    // Escape names that could forge or split a diagnostic line.
    name: /^[!-~]+$/.test(name) ? name : JSON.stringify(name), line, reason,
  });
  if (!Array.isArray(files)) inventory.push("migration files must be an array");
  else if (files.length === 0) inventory.push("no migration files");
  const named = (Array.isArray(files) ? [...files] : []).filter(file => {
    if (typeof file?.name === "string" && file.name !== "") return true;
    add("<unnamed>", 1, "malformed migration file descriptor; name must be a nonempty string");
    return false;
  });
  // Contents break ties so that duplicate names also have one fixed order.
  const contentOf = file => typeof file.sql === "string" ? file.sql : "";
  const sorted = named.sort((a, b) => compare(a.name, b.name) || compare(contentOf(a), contentOf(b)));
  for (const [i, { name, sql }] of sorted.entries()) {
    const report = (token, reason) => add(name, token?.line ?? 1, reason);
    const match = NAME.exec(name);
    const repeated = i > 0 && sorted[i - 1].name === name;
    if (repeated) report(null, "duplicate migration filename");
    if (!match) report(null, "migration filename must be NNNN_lowercase_slug.sql");
    else {
      const expected = String(i + 1).padStart(4, "0");
      if (match[1] !== expected) report(null, "expected migration number " + expected);
      if (!repeated && i > 0 && NAME.exec(sorted[i - 1].name)?.[1] === match[1]) {
        report(null, "duplicate migration number " + match[1]);
      }
      if (!repeated && slugs.has(match[2])) report(null, "duplicate migration slug");
      slugs.add(match[2]);
    }
    if (typeof sql !== "string") {
      report(null, "unreadable migration SQL; content must be a string");
      continue;
    }
    const lines = sql.split(/\r?\n/);
    if (!/^-- Purpose: \S.*$/.test(lines[0] ?? "") ||
        !/^-- Reversible: (?:yes|no)$/.test(lines[1] ?? "") ||
        !/^-- Down: \S.*$/.test(lines[2] ?? "") ||
        !SOURCE.test((lines[3] ?? "").replace(/^-- Source: /, "")) ||
        !(lines[3] ?? "").startsWith("-- Source: ")) {
      report(null, "missing or invalid Purpose, Reversible, Down, Source header");
    }
    // One malformed statement must not hide the problems after it.
    const attempt = (action, line) => {
      try { action(); } catch (error) { report({ line: error.line ?? line }, error.message); }
    };
    attempt(() => {
      const { tokens, markers } = lex(sql);
      const parsed = statements(tokens);
      if (!parsed.length) report(null, "empty migration SQL");
      for (const statement of parsed) {
        attempt(() => inspectStatement(statement, { sql, markers, tables, identifiers, report }), statement[0].line);
      }
    }, 1);
  }
  const validTable = table => typeof table === "string" && IDENTIFIER.test(table);
  if (!Array.isArray(required) || ![...required].every(validTable)) {
    inventory.push("required tables must be an array of lower snake case names");
  }
  const requiredTables = Array.isArray(required) ? required.filter(validTable) : [];
  for (const table of [...new Set(requiredTables)].sort()) {
    if (!tables.has(table)) inventory.push("missing repository contract table " + table);
  }
  return problems
    .sort((a, b) => compare(a.name, b.name) || a.line - b.line || compare(a.reason, b.reason))
    .map(({ name, line, reason }) => name + ":" + line + ": " + reason)
    .concat(inventory);
}

function sqlFiles(dir) {
  return readdirSync(dir, { withFileTypes: true })
    .filter(entry => /\.sql$/i.test(entry.name))
    .sort((a, b) => compare(a.name, b.name))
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
