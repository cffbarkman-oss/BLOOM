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
 * Whatever it cannot read exactly is refused, never skipped. That covers unknown
 * statements, tokens and routine languages, dynamic SQL, links and unreadable files.
 */

import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { createRequire } from "node:module";
// Loaded with require: an ESM import first scans all of typescript.js for its exports (tcw-script-gates).
const ts = createRequire(import.meta.url)("typescript");

const REFERENCE_NAME = /^(\d{4})_([a-z][a-z0-9]*(?:_[a-z0-9]+)*)\.sql$/;
const NAME = /^(\d{3})_([a-z][a-z0-9]*(?:_[a-z0-9]+)*)\.sql$/;
const MUTATION = new Set(["drop", "update", "delete", "truncate"]);
// Every statement kind the convention uses. Row changes, session settings, DO
// blocks and grants are not DDL that this checker can judge.
const STATEMENTS = ["alter", "begin", "comment", "commit", "create", "revoke"];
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

const SPACE = /^[ \t\n\r\f\v]/;
const TOKEN = /[ \t\n\r\f\v]+|--[^\r\n]*|\/\*|[eE]'|[uU]&['"]|['"]|\$(?:[a-zA-Z_][a-zA-Z_0-9]*)?\$|[a-zA-Z_][a-zA-Z_0-9$]*|\d+|[^]/y;

// Offset after the closing delimiter, or -1. A doubled quote is always data; a
// backslash protects the next character only where escapes are on.
function quoteEnd(sql, start, quote, escapes) {
  for (let i = start; i < sql.length; i += 1) {
    if (escapes && sql[i] === "\\") i += 1;
    else if (sql[i] === quote) {
      if (sql[i + 1] !== quote) return i + 1;
      i += 1;
    }
  }
  return -1;
}
function commentEnd(sql, start) {
  const mark = /\/\*|\*\//g;
  mark.lastIndex = start;
  let depth = 1; // PostgreSQL block comments nest.
  for (let match = mark.exec(sql); match !== null; match = mark.exec(sql)) {
    depth += match[0] === "/*" ? 1 : -1;
    if (depth === 0) return mark.lastIndex;
  }
  return -1;
}

// Token boundaries follow PostgreSQL's scanner, so text that a database would
// execute cannot pass here as a comment or a string, and the reverse holds too.
// Comments are returned apart from tokens. Dollar-quoted text is inspected as
// SQL (the deny-mutation triggers are plpgsql) and its tokens carry body: true.
// fault(line, reason) decides whether an unreadable part is fatal. If it returns,
// text after an unclosed delimiter is still inspected.
function lex(sql, fault, line = 1) {
  const tokens = [];
  const comments = [];
  let escaped = -1; // End of the last E'...' string while a new line can continue it.
  for (let pos = 0, end = 0; pos < sql.length; pos = end) {
    TOKEN.lastIndex = pos;
    const raw = TOKEN.exec(sql)[0];
    const opened = pos + raw.length;
    const quote = raw.at(-1);
    const push = (kind, value) => tokens.push({ kind, value: value.toLowerCase(), line });
    const closed = (offset, what) => {
      if (offset < 0) fault(line, "unterminated SQL " + what);
      return offset < 0 ? opened : offset;
    };
    end = opened;
    if (raw.startsWith("--")) comments.push({ text: raw, leading: pos === 0 || /[\r\n]/.test(sql[pos - 1]) });
    else if (!SPACE.test(raw)) {
      const escapes = /^e'/i.test(raw) || (raw === "'" && escaped >= 0 && /[\r\n]/.test(sql.slice(escaped, pos)));
      escaped = -1;
      if (raw === "/*") end = closed(commentEnd(sql, opened), "comment");
      else if (quote === "'") {
        end = closed(quoteEnd(sql, opened, quote, escapes), "literal");
        // With standard_conforming_strings off, this string would end elsewhere.
        if (!escapes && quoteEnd(sql, opened, quote, true) !== end) fault(line, "backslash before a quote needs an E'...' literal");
        if (escapes) escaped = end;
        push("literal", sql.slice(pos, end));
      } else if (quote === '"') {
        if (raw !== quote) fault(line, "Unicode-escaped identifiers are not supported");
        end = closed(quoteEnd(sql, opened, quote, false), "quoted name");
        push("identifier", sql.slice(opened, end - 1).replaceAll('""', '"'));
      } else if (raw.length > 1 && raw.startsWith("$")) {
        const stop = sql.indexOf(raw, opened);
        end = closed(stop < 0 ? stop : stop + raw.length, "dollar quote");
        const body = stop < 0 ? "" : sql.slice(opened, stop);
        for (const token of lex(body, fault, line).tokens) tokens.push({ ...token, body: true });
      } else {
        // PostgreSQL reads non-ASCII characters as identifier letters, and a
        // bare backslash starts a psql command such as \i or \!.
        if (raw === "\\" || !/^[!-~]+$/.test(raw)) {
          fault(line, "unsupported character U+" + sql.codePointAt(pos).toString(16).toUpperCase().padStart(4, "0"));
        }
        push(/^[a-zA-Z_]/.test(raw) ? "word" : "symbol", raw);
      }
    }
    line += (sql.slice(pos, end).match(/\n/g) ?? []).length;
  }
  return { tokens, comments };
}

function refuse(line, reason) {
  throw Object.assign(new Error(reason), { line });
}

/**
 * Read SQL into { kind, value, line, body? } tokens, or throw an Error with the
 * line of the first part that cannot be read. value is lowercase. kind is one of:
 * "word", "identifier" (a quoted name without its quotes), "literal" (a string with
 * its quotes) and "symbol" (a number or one punctuation character).
 * Comments give no token.
 */
export function tokenize(sql) {
  return lex(sql, refuse).tokens;
}

// Quoted names and strings are never keywords or punctuation.
function keywords(tokens) {
  return tokens.map(({ kind, value }) => kind === "word" || kind === "symbol" ? value : undefined);
}

// A semicolon inside a routine body does not end the statement around it.
function statements(tokens) {
  const output = [[]];
  for (const token of tokens) {
    if (token.kind === "symbol" && token.value === ";" && !token.body) output.push([]);
    else output.at(-1).push(token);
  }
  return output.filter(statement => statement.length > 0);
}

// The last part of a possibly qualified name, after words that may precede it.
function nameAt(tokens, words, start) {
  let i = start;
  while (["table", "if", "not", "exists", "only"].includes(words[i])) i += 1;
  while (words[i + 1] === ".") i += 2;
  return tokens[i]?.value;
}

/** Report every rule that one statement (tokens without its semicolon) breaks. */
export function statementProblems(statement, report, reference = false) {
  if (statement.length === 0) return;
  const words = keywords(statement);
  const on = words.indexOf("on");
  const trigger = words[0] === "create" && words[1] === "trigger";
  const routine = words[0] === "create" && ["function", "procedure"].includes(words[1]);
  const revoke = words[0] === "revoke";
  if (!STATEMENTS.includes(words[0]) && !MUTATION.has(words[0])) {
    report(statement[0], "append-only migration must contain only these statements: " + STATEMENTS.join(", ").toUpperCase());
  }
  // ALTER SYSTEM, ROLE or DATABASE could switch every deny trigger off.
  if (words[0] === "alter" && words[1] !== "table") report(statement[0], "ALTER TABLE is the only ALTER statement that can be checked");
  if (words[0] === "create" && words[1] === "or") report(statement[1], "append-only migration must not contain CREATE OR REPLACE");
  for (const [index, token] of statement.entries()) {
    const word = words[index];
    if (MUTATION.has(word)) {
      // BEFORE UPDATE OR DELETE ON table and REVOKE UPDATE, DELETE ... ON
      // are protections, not changes to record history.
      const protection = word !== "drop" && index < on &&
        (revoke || (trigger && ["before", "after", "or"].includes(words[index - 1])));
      if (!protection) report(token, "append-only migration must not contain " + word.toUpperCase());
    }
    // These undo a deny trigger or detach a record table from its known name.
    if (words[0] === "alter" && ["disable", "replica", "rename"].includes(word)) {
      report(token, "append-only migration must not contain ALTER ... " + word.toUpperCase());
    }
    // Quoting a type name, or its _name array form, still selects that type.
    if (token.kind !== "literal" && FLOAT.has(token.value.replace(/^_(?=float[48]$)/, ""))) {
      report(token, "floating-point SQL types are not permitted");
    }
    if (token.kind === "literal" && words[index - 1] === "as") report(token, "routine body must be dollar-quoted so it can be checked");
    if (routine && !token.body && words[index - 1] === "language" && word !== "plpgsql" && word !== "sql") {
      report(token, "routine language must be plpgsql or sql so its body can be checked");
    }
    if (token.body && word === "execute") report(token, "dynamic SQL in a routine body cannot be checked");
    if (token.body && ((word === "create" && words.slice(index + 1, index + 4).includes("table")) ||
      (word === "alter" && words[index + 1] === "table"))) report(token, "table DDL must not be inside a routine body");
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
  if (words[0] === "create" && words.includes("table") && !trigger) {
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
      if (depth > 0) report(statement[open], "unterminated table definition");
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

/** Refuse links, folders and devices in one migration directory listing (pure; takes Dirents). */
export function directoryProblems(entries) {
  return entries.filter(entry => !entry.isFile()).map(entry => entry.name + ": migration must be a regular file");
}

/** Validate one package's ordered migration manifest (pure; no database access). */
export function migrationProblems(files, { reference = false } = {}) {
  const problems = [];
  const slugs = new Set();
  const sorted = [...files].sort((a, b) => a.name.localeCompare(b.name, "en"));
  if (sorted.length === 0) problems.push("migration directory has no SQL files");
  let previous;
  for (const [index, { name, sql }] of sorted.entries()) {
    const width = reference ? 4 : 3;
    const match = (reference ? REFERENCE_NAME : NAME).exec(name);
    if (!match) problems.push(name + ": expected " + "N".repeat(width) + "_lowercase_slug.sql");
    else {
      if (Number(match[1]) !== index + 1) problems.push(name + ": expected migration number " + String(index + 1).padStart(width, "0"));
      if (match[1] === previous) problems.push(name + ": repeated migration number " + match[1]);
      previous = match[1];
      if (slugs.has(match[2])) problems.push(name + ": repeated migration slug");
      slugs.add(match[2]);
    }
    try {
      // Decoding replaces invalid bytes, so the text would not be what a database reads.
      if (sql.includes("\uFFFD")) problems.push(name + ": migration is not valid UTF-8");
      const report = (token, reason) => problems.push(name + ":" + token.line + ": " + reason);
      const parsed = statements(tokenize(sql));
      if (parsed.length === 0) problems.push(name + ": migration has no statement");
      for (const statement of parsed) statementProblems(statement, report, reference);
    } catch (error) {
      problems.push(name + (error.line === undefined ? "" : ":" + error.line) + ": " + error.message);
    }
  }
  return problems;
}

function tableName(statement) {
  const words = keywords(statement);
  // CREATE TABLE, or up to two words such as GLOBAL TEMPORARY or UNLOGGED between.
  const at = words.slice(0, 4).indexOf("table");
  return words[0] === "create" && at > 0 ? nameAt(statement, words, at) : undefined;
}

// The one accepted deny function: an unconditional RAISE EXCEPTION with a fixed
// message. Anything more, such as an exception handler, could let a change through
// unseen.
function denies(statement) {
  const body = statement.filter(token => token.body)
    .map(({ kind, value }) => kind === "literal" ? "'message'" : kind === "identifier" ? '"name"' : value);
  return /^begin raise exception 'message' ; end(?: ;)?$/.test(body.join(" "));
}

/** Each parity SQL table declares its own mutation policy. The trigger and
 * grant checks inspect text only; actual role enforcement requires a DB. */
export function referenceSchemaProblems(files) {
  const problems = migrationProblems(files, { reference: true });
  const appendOnly = new Set();
  const names = new Set();
  for (const { name, sql } of files) {
    let source;
    try { source = lex(sql, refuse); } catch { continue; } // already diagnosed
    const declarations = new Map();
    // Only a real comment on its own line is a policy, never text inside a string.
    for (const { text, leading } of source.comments) {
      const match = leading ? /^-- (append-only|mutable): ([a-z][a-z0-9_]*)[ \t]*$/.exec(text) : null;
      if (match === null) continue;
      if (declarations.has(match[2])) problems.push(name + ": repeated table policy " + match[2]);
      declarations.set(match[2], match[1]);
    }
    const ddl = statements(source.tokens);
    const tables = new Set(ddl.map(tableName).filter(Boolean));
    if (!tables.size) problems.push(name + ": no table definition");
    for (const table of tables) {
      if (names.has(table)) problems.push(name + ": duplicate table " + table);
      names.add(table);
      const policy = declarations.get(table);
      if (!policy) problems.push(name + ": missing table policy for " + table);
      if (policy !== "append-only") continue;
      appendOnly.add(table);
      const protection = (eventWords, suffix) => ddl.some(statement => {
        const words = keywords(statement);
        if (words[0] !== "create" || words[1] !== "trigger") return false;
        const before = words.indexOf("before");
        const on = words.indexOf("on");
        const fn = statement[on + 2 + suffix.length]?.value;
        // A trigger attached to a pass-through function is not enough.
        return before >= 0 && words.slice(before + 1, on).join(" ") === eventWords &&
          statement[on + 1]?.value === table && words.slice(on + 2, on + 2 + suffix.length).join(" ") === suffix.join(" ") &&
          ddl.some(body => keywords(body).slice(0, 2).join(" ") === "create function" && body[2]?.value === fn && denies(body));
      });
      if (!protection("update or delete", ["for", "each", "row", "execute", "function"]) ||
          !protection("truncate", ["for", "each", "statement", "execute", "function"])) {
        problems.push(name + ": missing append-only mutation triggers for " + table);
      }
      const revoked = ddl.some(statement => {
        const words = keywords(statement);
        const on = words.indexOf("on"), from = words.indexOf("from");
        const privileges = words.slice(1, on);
        // GRANT OPTION FOR and column lists revoke less than the privilege.
        return words[0] === "revoke" && on > 0 && from > on && words[from + 1] === "public" &&
          ["update", "delete", "truncate"].every(word => privileges.includes(word)) &&
          !privileges.includes("option") && !privileges.includes("(") &&
          statement.slice(on + 1, from).some(token => token.value === table);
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
  // A code string may be only part of a statement. Faults are tolerated, since
  // skipping such a string would hide the mutation in it.
  const tokens = lex(sql, () => {}).tokens.filter(token => token.kind !== "literal");
  const words = keywords(tokens);
  const targets = new Set();
  const target = start => nameAt(tokens, words, start);
  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    if (word === "update" && words[i - 1] !== "do") targets.add(target(i + 1));
    if (word === "delete" && words[i + 1] === "from") targets.add(target(i + 2));
    if (word === "merge" && words[i + 1] === "into") targets.add(target(i + 2));
    if (word === "truncate" || (word === "drop" && words[i + 1] === "table")) {
      targets.add(target(i + 1));
      // Both accept more than one table.
      for (let j = i + 1; j < words.length && words[j] !== ";"; j++) {
        if (words[j] === ",") targets.add(target(j + 1));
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

// The entries of a real directory; undefined when it is absent. A link, a file or
// an unreadable directory in its place is a problem.
function list(dir, problems) {
  try {
    const stats = lstatSync(dir, { throwIfNoEntry: false });
    if (stats === undefined) return undefined;
    if (stats.isDirectory()) return readdirSync(dir, { withFileTypes: true });
    problems.push(dir + ": must be a real directory");
  } catch (error) {
    problems.push(dir + ": cannot be read (" + error.code + ")");
  }
  return undefined;
}

function sourceFiles(dir, problems) {
  return (list(dir, problems) ?? []).flatMap(entry => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path, problems);
    if (entry.isFile()) return /\.(?:[cm]?[jt]s|sql)$/.test(path) ? [path] : [];
    problems.push(path + ": source must be a regular file or directory");
    return [];
  });
}

function main() {
  let count = 0;
  const problems = [];
  const appendOnly = new Set();
  const packages = (list("packages", problems) ?? []).filter(pkg => {
    if (!pkg.isDirectory() && !pkg.isFile()) problems.push(join("packages", pkg.name) + ": must be a real directory");
    return pkg.isDirectory();
  });
  for (const path of REQUIRED_REFERENCES) {
    if (!existsSync(path)) problems.push(path + ": required parity reference missing");
  }
  for (const pkg of packages) {
    for (const subdir of ["migrations", "sql"]) {
      const dir = join("packages", pkg.name, subdir);
      const entries = list(dir, problems);
      if (entries === undefined) continue;
      problems.push(...directoryProblems(entries).map(problem => dir + "/" + problem));
      const files = [];
      for (const entry of entries) {
        if (!entry.isFile() || !entry.name.toLowerCase().endsWith(".sql")) continue;
        try {
          files.push({ name: entry.name, sql: readFileSync(join(dir, entry.name), "utf8") });
        } catch (error) {
          problems.push(join(dir, entry.name) + ": cannot be read (" + error.code + ")");
        }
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
            for (const statement of statements(tokenize(sql))) {
              const table = tableName(statement);
              if (table) appendOnly.add(table);
            }
          } catch { /* syntax diagnostic already recorded */ }
        }
      }
    }
  }
  for (const pkg of packages) {
    for (const path of sourceFiles(join("packages", pkg.name, "src"), problems)) {
      try {
        problems.push(...repositoryProblems(path, readFileSync(path, "utf8"), appendOnly));
      } catch (error) {
        problems.push(path + ": cannot be inspected (" + (error.code ?? error.message) + ")");
      }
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
