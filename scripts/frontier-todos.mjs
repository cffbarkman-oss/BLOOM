#!/usr/bin/env node
/**
 * Inventory frontier markers in packages/ and scripts/ (including tests and
 * fixtures). Do not consult the working tree's git index or a sibling repo.
 * Usage: node scripts/frontier-todos.mjs [--write | --check]
 */

import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { createRequire } from "node:module";
// Loaded with require: an ESM import first scans all of typescript.js for its exports (tcw-script-gates).
const ts = createRequire(import.meta.url)("typescript");

// Item identities from wave-2 FRONTIER-WORK.md (2026-12-04). Questions are
// from both BLOCKING-QUESTIONS registers and the merged frontier design index.
// F4 inherits Q01 via F2; F11 also has a Q01-dependent Block 0 quote site.
// F13, F16 and F17 have no numbered blocking question assigned. F15 has
// site-specific questions for paper/evidence and support payment roles.
export const ITEMS = new Map([
  ["F1", ["Configuration A curve engine", "Q01, Q03", "frontier/curve-engine-and-final-fill.md"]],
  ["F2", ["Final fill against real provider integers", "Q01", "frontier/curve-engine-and-final-fill.md"]],
  ["F3", ["Fee waterfall and consent enforcement", "Q03", "frontier/fees-and-consent.md"]],
  ["F4", ["Reconciliation and lifecycle guards", "Q01", "frontier/reconciliation.md"]],
  ["F5", ["Authoritative claims ledger", "Q03", "frontier/claims-ledger.md"]],
  ["F6", ["On-chain integration and transaction building", "Q01", "frontier/meteora-raydium-transactions.md"]],
  ["F7", ["Liquidity controller and LP locks", "Q01", "frontier/liquidity-controller-and-lp-locks.md"]],
  ["F8", ["Migration and graduation execution", "Q01", "frontier/migration.md"]],
  ["F9", ["Wallet and embedded-wallet signing", "Q02", "frontier/wallet-signing.md"]],
  ["F10", ["Settlement Option 3, on-chain parts", "Q01, Q03", "frontier/onchain-settlement.md"]],
  ["F11", ["Anti-snipe and MEV", "Q04", "frontier/anti-snipe-mev.md"]],
  ["F12", ["All UI", "Q13", "frontier/ui.md"]],
  ["F13", ["Independent security review", "unassigned", "frontier/README.md#f13-independent-security-review"]],
  ["F14", ["Compliance-sensitive features", "Q05", "frontier/compliance.md"]],
  ["F15", ["Small boundary items", "Q06, Q09", "frontier/README.md#f15-small-boundary-items"]],
  ["F16", ["Money-moving audit remediation", "unassigned", "audit/FIX-STATUS.md"]],
  ["F17", ["Disposition of AUD-016 scope violation", "unassigned", "handoff/wave2-14-integrate-wave1-and-audit.md#f17-kept-for-frontier-review"]],
]);

function questions(item, file) {
  if (item === "F11" && file.startsWith("packages/pumpfun/")) return "Q01, Q04";
  if (item === "F15") {
    if (file.startsWith("packages/support/")) return "Q06";
    if (file.startsWith("packages/paper/")) return "Q09";
    if (/^packages\/(bags|projection)\//.test(file)) return "Q01, Q09";
  }
  return ITEMS.get(item)[1];
}

const GENERATED_DIRS = new Set(["dist", "node_modules", "coverage", ".git"]);

function filesUnder(dir) {
  const files = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory() && !GENERATED_DIRS.has(entry.name)) files.push(...filesUnder(path));
    else if (entry.isFile()) files.push(path);
  }
  return files;
}

// Rows are keyed by file and enclosing symbol, never by line (owner pick G3,
// design B). JavaScript and TypeScript sources use the names of the enclosing
// functions, classes, class members, function-valued variables or properties
// and node:test titles as test(<title>), outermost first; a comment just above
// a declaration belongs to that declaration and an end-of-line comment to the
// code it ends. JSON uses the property path to the
// string that holds the marker. Anything else, and code outside every symbol,
// falls back to "(module)" or "(document)". Position only orders entries within
// a symbol.
const CODE = /\.(?:[cm]?[jt]sx?)$/;

function symbolsAt(file, text, offsets) {
  if (CODE.test(file)) {
    const kind = /x$/.test(file) ? (file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.JSX)
      : /\.[cm]?ts$/.test(file) ? ts.ScriptKind.TS : ts.ScriptKind.JS;
    const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind);
    return offsets.map(offset => chain(sf, offset).map(codeName).filter(Boolean).join(" > ") || "(module)");
  }
  if (file.endsWith(".json")) {
    const sf = ts.parseJsonText(file, text);
    return offsets.map(offset => jsonPath(chain(sf, offset)) || "(document)");
  }
  return offsets.map(() => "(document)");
}

// Nodes that hold the offset, outermost first. A child's full range includes its
// leading trivia, but a comment that starts on the line where the previous
// sibling ends is that sibling's trailing comment (TypeScript's own rule), so
// `a: f, // marker` belongs to `a`, not to the property after it.
function chain(sf, offset) {
  const nodes = [];
  let node = sf;
  while (node) {
    nodes.push(node);
    let prev;
    let next;
    ts.forEachChild(node, child => {
      if (child.end <= offset) { prev = child; return undefined; }
      if (child.pos <= offset) next = child;
      return true;
    });
    const trailing = prev && !sf.text.slice(prev.end, offset).includes("\n") &&
      (!next || offset < next.getStart(sf));
    node = trailing ? prev : next;
  }
  return nodes;
}

function codeName(node) {
  if (ts.isConstructorDeclaration(node)) return "constructor";
  if (ts.isGetAccessorDeclaration(node) || ts.isSetAccessorDeclaration(node)) {
    return (ts.isGetAccessorDeclaration(node) ? "get " : "set ") + node.name.getText();
  }
  if (ts.isFunctionDeclaration(node) || ts.isClassLike(node) || ts.isMethodDeclaration(node) ||
      ts.isPropertyDeclaration(node)) return node.name?.getText();
  if ((ts.isVariableDeclaration(node) || ts.isPropertyAssignment(node)) && node.initializer &&
      (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer) ||
       ts.isClassExpression(node.initializer))) return node.name.getText();
  // Titles are not quoted: a quoted run of plain words can match the secret scan's seed-phrase shape.
  if (ts.isCallExpression(node) && testCall(node.expression)) {
    const title = node.arguments[0];
    return "test(" + (title && ts.isStringLiteralLike(title) ? title.text.replace(/\s+/g, " ") : "<computed title>") + ")";
  }
  return undefined;
}

// test(...), t.test(...), describe(...), it.skip(...), test.todo(...), but not /re/.test(...).
function testCall(callee) {
  if (ts.isIdentifier(callee)) return ["test", "it", "describe", "suite"].includes(callee.text);
  if (!ts.isPropertyAccessExpression(callee)) return false;
  const name = callee.name.text;
  if (["todo", "skip", "only"].includes(name)) return testCall(callee.expression);
  return ["test", "it", "describe", "suite"].includes(name) && ts.isIdentifier(callee.expression);
}

function jsonPath(nodes) {
  const parts = [];
  for (const [index, node] of nodes.entries()) {
    if (ts.isPropertyAssignment(node)) parts.push(ts.isStringLiteralLike(node.name) ? node.name.text : node.name.getText());
    else if (ts.isArrayLiteralExpression(node) && nodes[index + 1]) {
      const element = node.elements.indexOf(nodes[index + 1]);
      if (parts.length === 0) parts.push("");
      parts[parts.length - 1] += `[${element}]`;
    }
  }
  return parts.join(" > ");
}

function collect(root) {
  const files = ["packages", "scripts"].flatMap(dir => filesUnder(join(root, dir)))
    .map(file => relative(root, file).split(sep).join("/")).sort();
  const markers = [];
  const problems = [];
  for (const file of files) {
    const lines = readFileSync(join(root, file), "utf8").split(/\r?\n/);
    const found = [];
    let start = 0; // offset of the line in the "\n"-joined text parsed below
    for (const [index, line] of lines.entries()) {
      for (const prefix of line.matchAll(/TODO\(frontier/g)) {
        const rest = line.slice(prefix.index + prefix[0].length);
        const match = /^: (F\d+)\)/.exec(rest);
        // Diagnostics name the line so the author can find the marker; the registry never does.
        const site = `${file}:${index + 1}`;
        if (!match) {
          problems.push(`${site}: missing or malformed F-item; expected a single canonical frontier item`);
          continue;
        }
        const item = match[1];
        if (!ITEMS.has(item)) {
          problems.push(`${site}: unknown F-item ${item}; allowed F1–F17`);
          continue;
        }
        found.push({ file, offset: start + prefix.index, item, question: questions(item, file) });
      }
      start += line.length + 1;
    }
    if (found.length === 0) continue;
    const symbols = symbolsAt(file, lines.join("\n"), found.map(marker => marker.offset));
    markers.push(...found.map((marker, index) => ({ ...marker, symbol: symbols[index] })));
  }
  return { markers: keyed(markers), problems };
}

const order = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

// Sorted by file, symbol and source position; one symbol holding several
// markers numbers them in source order (#1, #2, ...).
function keyed(markers) {
  const ordered = [...markers].sort((a, b) => order(a.file, b.file) || order(a.symbol, b.symbol) || a.offset - b.offset);
  const same = (a, b) => a && b && a.file === b.file && a.symbol === b.symbol;
  let ordinal = 0;
  return ordered.map((marker, index) => {
    ordinal = same(ordered[index - 1], marker) ? ordinal + 1 : 1;
    const shared = ordinal > 1 || same(marker, ordered[index + 1]);
    const { offset, ...row } = marker;
    return { ...row, symbol: marker.symbol + (shared ? ` #${ordinal}` : "") };
  });
}

// Escape Markdown table punctuation; readers of the registry reverse exactly this.
function escaped(text) {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll("|", "&#124;").replaceAll("`", "&#96;");
}

function render(markers) {
  return [
    "# Frontier TODO registry",
    "",
    "Generated by `node scripts/frontier-todos.mjs --write`; check-only mode rejects invalid",
    "markers and stale content. Includes literal markers in packages and scripts, including tests",
    "and synthetic fixtures, excluding generated build/coverage output and dependencies.",
    "Each marker names one FRONTIER-WORK item (F1–F17, wave-2 register, 2026-12-04).",
    "Questions come from the wave-1/wave-2 BLOCKING-QUESTIONS registers and merged frontier",
    "design index; unassigned means no numbered question is assigned, not approved or safe.",
    "Only direct/relevant blockers are listed; cross-item dependencies remain in the designs.",
    "This inventory of open limitations is not implementation, review or release approval.",
    "",
    "One row per occurrence, keyed by file and enclosing symbol and sorted by them. In code the",
    "symbol is the enclosing functions, classes, class members, function-valued variables or",
    "properties and node:test titles as `test(<title>)`, outermost first, joined by `>`; a",
    "comment just above a declaration belongs to it, an end-of-line comment belongs to the code",
    "it ends, and code outside all of them is `(module)`.",
    "In JSON it is the property path to the string holding the marker; other files are",
    "`(document)`. When one symbol holds several markers, `#1`, `#2` and so on number them in",
    "source order. There are no line numbers or totals, so unrelated line shifts leave this",
    "register unchanged; search the file for the symbol.",
    "",
    "| Source | Symbol | FRONTIER-WORK item | Question(s) |",
    "| --- | --- | --- | --- |",
    ...markers.map(({ file, symbol, item, question }) => {
      const [title, , design] = ITEMS.get(item);
      return `| [${file}](../${file}) | ${escaped(symbol)} | [${item}: ${title}](${design}) | ${question} |`;
    }),
    "",
  ].join("\n");
}

function main() {
  const args = process.argv.slice(2);
  if (args.length > 1 || (args.length === 1 && !["--write", "--check"].includes(args[0]))) {
    console.error("usage: node scripts/frontier-todos.mjs [--write | --check]");
    return 2;
  }
  const root = process.cwd();
  const target = join(root, "docs/frontier-todos.md");
  const { markers, problems } = collect(root);
  if (problems.length > 0) {
    console.error("frontier registry failed:\n  - " + problems.join("\n  - "));
    return 1;
  }
  const rendered = render(markers);
  if (args[0] === "--check") {
    if (!existsSync(target) || readFileSync(target, "utf8") !== rendered) {
      console.error("docs/frontier-todos.md is missing or stale; run node scripts/frontier-todos.mjs --write");
      return 1;
    }
    console.log(`frontier registry ok: ${markers.length} markers`);
  } else {
    writeFileSync(target, rendered, "utf8");
    console.log(`docs/frontier-todos.md written: ${markers.length} markers`);
  }
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main();
