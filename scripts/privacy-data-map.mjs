#!/usr/bin/env node
/** Offline store-inventory drift gate. This is a review tripwire, not a proof of legal coverage. */
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createRequire } from "node:module";
// Loaded with require: an ESM import first scans all of typescript.js for its exports (tcw-script-gates).
const ts = createRequire(import.meta.url)("typescript");
import { isFragment } from "./register-self-row.mjs";

const collectionNames = new Set(["Map", "Set", "WeakMap", "WeakSet", "Array"]);
const storageName = /(?:Store|Storage|Repository|Repo|Persister|Journal|Cache|Ledger|(?:Event|Audit)Log|Index|Outbox|Inbox|Registry|Projection|Checkpoint|Database|StateFile|State|Progress)$/u;
const fileName = /^(?:read|write|append|copy|truncate|rename|rm|unlink|open|createReadStream|createWriteStream)(?:File)?(?:Sync)?$/u;
const distinctFileCall = /^(?:readFile|writeFile|appendFile|copyFile|truncateFile|createReadStream|createWriteStream)(?:Sync)?$/u;
const knownFs = /^node:fs(?:\/promises)?$/u;
const stateArrayName = /(?:records|entries|events|history|rows|cache|queue|pending|archive|items|users|receipts|messages|snapshots|revisions|journal|logs|buckets|samples|decisions|orders|store|storage|state|database)$/iu;
// One format for the base map and for every fragment.
const evidenceRow = /^\| `([a-z0-9, -]+)` \| `([^\x60]+)` \| `([a-f0-9]{16}(?:-[a-f0-9]{16}){3})` \|$/u;
// Per-item fragments record a changed digest of a source the base map registers. See the README.md there.
const fragmentDir = "docs/privacy-data-map.d/";
const fragmentNotes = /^README\.md$/u;
const fragmentTable = ["| Store group(s) | Reviewed source | Storage-surface fingerprint |", "| --- | --- | --- |"];

function sourceFile(path, source) {
  return ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
}
function nameOf(node, sf) {
  return node.name?.getText(sf) ?? "";
}
function scopeOf(node, sf) {
  const names = [];
  for (let current = node.parent; current && current !== sf; current = current.parent) {
    if (ts.isVariableDeclaration(current) || ts.isPropertyDeclaration(current) ||
      ts.isPropertyAssignment(current) || ts.isMethodDeclaration(current) ||
      ts.isClassDeclaration(current) || ts.isFunctionDeclaration(current)) {
      const name = nameOf(current, sf);
      if (name) names.unshift(name);
    }
  }
  return names.join(".") || "<module>";
}
function tail(expression, sf) {
  return ts.isPropertyAccessExpression(expression) ? expression.name.text : expression.getText(sf);
}
function shape(expression, sf) {
  // Formatting/comment changes alone do not change a signature. Include field
  // names, constructor arguments/types and storage call sites, never source data in diagnostics.
  const scanner = ts.createScanner(ts.ScriptTarget.Latest, true, ts.LanguageVariant.Standard, expression.getText(sf));
  const tokens = [];
  for (let token = scanner.scan(); token !== ts.SyntaxKind.EndOfFileToken; token = scanner.scan()) {
    tokens.push(scanner.getTokenText());
  }
  return tokens.join(" ");
}

export function storageSignals(path, source) {
  if (path.endsWith(".sql")) {
    // All schema tables (including alternate migration tracks), even if unbound at runtime.
    const sql = source.replace(/\/\*[\s\S]*?\*\//gu, "").replace(/--[^\r\n]*/gu, "");
    return Array.from(sql.matchAll(/\bcreate\s+(?:temporary\s+|temp\s+|unlogged\s+)?table\s+(?:if\s+not\s+exists\s+)?((?:"[^"]+"|[\w]+)(?:\.(?:"[^"]+"|[\w]+))?)/giu),
      match => "table:" + match[1].toLowerCase()).sort();
  }
  const sf = sourceFile(path, source);
  const fsAliases = new Set();
  const fsNamespaces = new Set();
  for (const statement of sf.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier) ||
      !knownFs.test(statement.moduleSpecifier.text)) continue;
    const clause = statement.importClause;
    if (clause?.name) fsNamespaces.add(clause.name.text);
    const bindings = clause?.namedBindings;
    if (bindings && ts.isNamespaceImport(bindings)) fsNamespaces.add(bindings.name.text);
    if (bindings && ts.isNamedImports(bindings)) {
      for (const binding of bindings.elements) {
        if (fileName.test(binding.propertyName?.text ?? binding.name.text)) fsAliases.add(binding.name.text);
      }
    }
  }
  const signals = [];
  if (/(?:^|[-/])(?:store|storage|repo|repository|journal|cache|ledger|database|checkpoint)(?:[-.]|$)/iu.test(path)) {
    signals.push("named-storage-module");
  }
  const add = (kind, node, detail) => signals.push(kind + ":" + scopeOf(node, sf) + ":" + detail);
  function visit(node) {
    if (ts.isClassDeclaration(node) || ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node)
      || ts.isFunctionDeclaration(node)) {
      const name = nameOf(node, sf);
      if (storageName.test(name)) add("declaration", node, name);
    }
    if (ts.isPropertyDeclaration(node) && !node.modifiers?.some(m => m.kind === ts.SyntaxKind.StaticKeyword)) {
      // Instance state may contain identifying scalars as well as containers.
      const name = nameOf(node, sf);
      add("field", node, name + ":" + (node.type ? shape(node.type, sf) : node.initializer ? shape(node.initializer, sf) : ""));
    }
    if (ts.isVariableDeclaration(node) && node.initializer && (ts.isArrayLiteralExpression(node.initializer) || ts.isObjectLiteralExpression(node.initializer)) &&
      stateArrayName.test(nameOf(node, sf))) add("array", node, nameOf(node, sf));
    if (ts.isNewExpression(node)) {
      const name = tail(node.expression, sf);
      if (collectionNames.has(name) || storageName.test(name)) add("allocation", node, shape(node, sf));
    }
    if (ts.isCallExpression(node)) {
      const name = tail(node.expression, sf);
      if (fsAliases.has(name) || fileName.test(name) && ts.isPropertyAccessExpression(node.expression) &&
        (distinctFileCall.test(name) || fsNamespaces.has(node.expression.expression.getText(sf)) || node.expression.expression.getText(sf).endsWith(".promises"))) {
        add("file-operation", node, shape(node, sf));
      }
      if (storageName.test(name)) add("store-call", node, shape(node, sf));
      if (ts.isPropertyAccessExpression(node.expression) &&
        /(?:^|\.)(?:localStorage|sessionStorage|indexedDB)$/u.test(node.expression.expression.getText(sf))) {
        add("browser-storage", node, shape(node, sf));
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(sf);
  return signals.sort();
}

function footprint(signals) {
  return createHash("sha256").update(JSON.stringify(signals)).digest("hex").match(/.{16}/gu).join("-");
}
function walk(root, dir, accept) {
  const result = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith(".") || ["node_modules", "dist", "vendor", "coverage", "test", "tests", "fixtures"].includes(entry.name)) continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) result.push(...walk(root, path, accept));
    else if (entry.isFile() && accept(relative(root, path).replaceAll("\\", "/"))) result.push(path);
  }
  return result;
}
function readCandidates(root) {
  const result = new Map();
  const accept = path => (path.endsWith(".sql") || /\.(?:[cm]?ts|[cm]?js|tsx|jsx)$/u.test(path)) &&
    !/\.(?:test|spec)\./u.test(path) && !/\/generated\.ts$/u.test(path);
  const dirs = readdirSync(root, { withFileTypes: true })
    .filter(entry => entry.isDirectory() && ["packages", "apps", "scripts"].includes(entry.name));
  for (const entry of dirs) {
    for (const file of walk(root, join(root, entry.name), accept)) {
      const path = relative(root, file).replaceAll("\\", "/");
      // This review script and its selftests are inventory machinery, not runtime state.
      if (path === "scripts/privacy-data-map.mjs") continue;
      const signals = storageSignals(path, readFileSync(file, "utf8"));
      if (signals.length > 0) result.set(path, footprint(signals));
    }
  }
  return new Map([...result].sort(([a], [b]) => a.localeCompare(b, "en")));
}

export function parseInventory(markdown) {
  const groups = new Map();
  const reviewed = new Map();
  for (const line of markdown.split(/\r?\n/u)) {
    const group = /^\| `([a-z][a-z0-9-]+)` \| `(retention\.[a-z0-9-]+\.seconds)` \| (purge|retain-history|review-required) \| (.*?) \| (.*?) \| TODO\(Q05\) \|$/u.exec(line);
    if (group) {
      const [, id, key, disposition, stores, fields] = group;
      if (groups.has(id) || key !== "retention." + id + ".seconds" || !stores.trim() || !fields.trim()) throw new Error("Invalid or duplicate store group " + id);
      groups.set(id, { key, disposition });
    }
    const evidence = evidenceRow.exec(line);
    if (evidence) {
      const [, ids, path, digest] = evidence;
      if (reviewed.has(path)) throw new Error("Duplicate store evidence " + path);
      reviewed.set(path, { ids: ids.split(", "), digest });
    }
  }
  if (!groups.size || !reviewed.size) throw new Error("Missing data-map group/evidence rows");
  for (const { ids } of reviewed.values()) {
    if (new Set(ids).size !== ids.length || ids.some(id => id !== "nonstore" && !groups.has(id))) throw new Error("Unknown or duplicate group in store evidence");
  }
  for (const id of groups.keys()) {
    if (![...reviewed.values()].some(row => row.ids.includes(id))) throw new Error("Unmapped store group " + id);
  }
  return { groups, reviewed };
}

/** The evidence rows of one fragment. Every line with a pipe must belong to its single table. So a row
 * that the gate cannot read fails and never passes as prose. Diagnostics give the line number, not the text. */
export function fragmentEvidence(file, markdown, groups) {
  const rows = [];
  let tableLines = 0;
  for (const [index, line] of markdown.split(/\r?\n/u).entries()) {
    if (!line.includes("|")) continue;
    const heading = fragmentTable[tableLines++];
    if (line === heading) continue;
    const evidence = heading === undefined ? evidenceRow.exec(line) : null;
    if (!evidence) throw new Error("Malformed fragment row " + file + ":" + (index + 1));
    const [, cell, path, digest] = evidence;
    const ids = cell.split(", ");
    if (ids.some(id => id !== "nonstore" && !groups.has(id))) throw new Error("Unknown group in fragment row " + file + ":" + (index + 1));
    if (rows.some(row => row.path === path)) throw new Error("Duplicate fragment evidence " + path + " (" + file + ")");
    rows.push({ file, path, ids, digest });
  }
  if (!rows.length) throw new Error("Missing evidence rows in fragment " + file);
  return rows;
}

/** Every fragment row, in sorted file-name order. A missing directory means no fragments; any entry the
 * gate would not read (a subdirectory, a link, another file type or name) fails. */
export function readFragments(root, groups) {
  let entries;
  try {
    entries = readdirSync(join(root, fragmentDir), { withFileTypes: true });
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
  const fragment = entry => entry.isFile() && isFragment(fragmentDir, fragmentDir + entry.name);
  const stray = entries.filter(entry => !fragment(entry) && !(entry.isFile() && fragmentNotes.test(entry.name)));
  if (stray.length) {
    throw new Error("Unexpected entry in " + fragmentDir + " (only <item-id>.md fragments and README.md): " + stray.map(entry => entry.name).sort().join(", "));
  }
  return entries.filter(fragment).map(entry => fragmentDir + entry.name).sort()
    .flatMap(file => fragmentEvidence(file, readFileSync(join(root, file), "utf8"), groups));
}

export function parseRuntimeInventory(source) {
  const sf = sourceFile("privacy-inventory.ts", source);
  const entries = new Map();
  // Read the literal declaration, not emitted code or an arbitrary eval of TS.
  const candidates = [];
  function visit(node) {
    if (ts.isVariableDeclaration(node) && nameOf(node, sf) === "PRIVACY_STORES") candidates.push(node.initializer);
    ts.forEachChild(node, visit);
  }
  visit(sf);
  if (candidates.length !== 1) throw new Error("Missing or duplicate runtime inventory");
  let array = candidates[0];
  // Allow a const assertion, satisfies clause or Object.freeze([...] as const).
  while (array && (ts.isAsExpression(array) || ts.isSatisfiesExpression(array) || ts.isParenthesizedExpression(array) ||
    ts.isCallExpression(array) && array.expression.getText(sf) === "Object.freeze" && array.arguments.length === 1)) {
    array = ts.isCallExpression(array) ? array.arguments[0] : array.expression;
  }
  if (!array || !ts.isArrayLiteralExpression(array)) throw new Error("Runtime inventory must have literal entries");
  for (const entry of array.elements) {
    if (!ts.isObjectLiteralExpression(entry) || entry.properties.length !== 3) throw new Error("Runtime inventory entry must be explicit");
    const fields = new Map();
    for (const property of entry.properties) {
      if (!ts.isPropertyAssignment(property) || !ts.isStringLiteral(property.initializer)) throw new Error("Invalid runtime inventory field");
      fields.set(nameOf(property, sf), property.initializer.text);
    }
    const id = fields.get("id");
    const key = fields.get("retentionKey");
    const disposition = fields.get("disposition");
    if (!id || entries.has(id) || key !== "retention." + id + ".seconds" ||
      !["purge", "retain-history", "review-required"].includes(disposition)) throw new Error("Invalid runtime inventory group");
    entries.set(id, { key, disposition });
  }
  return entries;
}

/** `fragments` (rows from readFragments) can only accept the current digest of a source that the base map
 * registers under the same groups. A new source, a new group or a reclassification needs the base map. */
export function checkInventory(candidates, { groups, reviewed }, runtime, fragments = []) {
  const issues = [];
  const sameGroups = row => row.ids.join() === reviewed.get(row.path)?.ids.join();
  const accepts = (path, digest) => fragments.some(row => row.path === path && row.digest === digest && sameGroups(row));
  for (const [path, digest] of candidates) {
    if (!reviewed.has(path)) issues.push("unregistered storage evidence: " + path);
    else if (reviewed.get(path).digest !== digest && !accepts(path, digest)) issues.push("changed storage evidence: " + path);
  }
  for (const path of reviewed.keys()) if (!candidates.has(path)) issues.push("stale storage evidence: " + path);
  for (const row of fragments) {
    const at = row.path + " (" + row.file + ")";
    if (!candidates.has(row.path)) issues.push("stale fragment evidence: " + at);
    else if (!reviewed.has(row.path)) issues.push("fragment evidence without a base row: " + at);
    else if (!sameGroups(row)) issues.push("fragment groups differ from the base row: " + at);
    // An older row may stay only once another fragment row records the current digest of its source.
    else if (!accepts(row.path, candidates.get(row.path))) issues.push("unmatched fragment evidence: " + at);
  }
  for (const [id, entry] of runtime) {
    const doc = groups.get(id);
    if (!doc || entry.key !== doc.key || entry.disposition !== doc.disposition) issues.push("runtime/document store mismatch: " + id);
  }
  for (const id of groups.keys()) if (!runtime.has(id)) issues.push("unregistered runtime group: " + id);
  return issues;
}

/** Compare the independently reviewed store groups with a schema-validated config. */
export function checkRetentionCoverage(groups, config) {
  const issues = [];
  const seen = new Set();
  for (const policy of config.policies) {
    if (seen.has(policy.store)) {
      issues.push("duplicate retention policy: " + policy.store);
      continue;
    }
    seen.add(policy.store);
    const group = groups.get(policy.store);
    if (!group) {
      issues.push("unknown retention store: " + policy.store);
    } else if (group.disposition !== "purge" && policy.retain !== "decision-needed") {
      issues.push("retention placeholder forbidden: " + policy.store);
    }
  }
  for (const id of groups.keys()) {
    if (!seen.has(id)) issues.push("missing retention policy: " + id);
  }
  return issues;
}

async function main() {
  const root = resolve(process.cwd());
  const candidates = readCandidates(root);
  if (process.argv[2] === "--candidates") {
    for (const [path, digest] of candidates) console.log(path + " " + digest);
    return;
  }
  if (process.argv.length !== 2) throw new Error("Usage: node scripts/privacy-data-map.mjs [--candidates]");
  const docs = parseInventory(readFileSync(join(root, "docs/privacy-data-map.md"), "utf8"));
  const fragments = readFragments(root, docs.groups);
  const runtime = parseRuntimeInventory(readFileSync(join(root, "packages/compliance/src/privacy-inventory.ts"), "utf8"));
  // Use the same strict parser as the offline job; a separate schema here
  // could approve a config the job refuses. The --candidates maintenance mode
  // remains usable before compilation and never loads the fixture. This
  // checks synthetic coverage only, not an operational retention config.
  const { loadRetentionPolicies } = await import("../packages/support/dist/src/retention-policy.js");
  const retention = loadRetentionPolicies(join(root, "packages/support/test/fixtures/retention-policy.synthetic.json"));
  const issues = [
    ...checkInventory(candidates, docs, runtime, fragments),
    ...checkRetentionCoverage(docs.groups, retention),
  ];
  for (const issue of issues) console.error(issue);
  if (issues.length) process.exitCode = 1;
  else {
    const superseded = fragments.filter(row => row.digest !== candidates.get(row.path)).length;
    console.log("privacy data map: " + docs.groups.size + " groups, " + candidates.size + " reviewed storage evidence files, " + retention.policies.length + " synthetic fixture policies or explicit Q05 deferrals" +
      (fragments.length ? ", " + fragments.length + " fragment rows (" + superseded + " superseded)" : ""));
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { await main(); } catch (error) { console.error("privacy data map: " + error.message); process.exitCode = 1; }
}
