#!/usr/bin/env node
/** Offline source call-site inventory for the recon owner-decision fence. */
import { readFileSync, writeFileSync } from "node:fs";
import { posix } from "node:path";
import { pathToFileURL } from "node:url";
import { createRequire } from "node:module";
// Loaded with require: an ESM import first scans all of typescript.js for its exports (tcw-script-gates).
const ts = createRequire(import.meta.url)("typescript");
import { trackedPaths, readTreePath } from "./security-scan-io.mjs";

const ROOT = "/synthetic-workspace";
const API = ROOT + "/packages/frontier/src/decision.ts";
const ENTRY = ROOT + "/packages/frontier/src/index.ts";
const CALL = "requireOwnerDecision";
const TARGET = "docs/frontier/recon-fences.md";
const SOURCE = /^(?:packages|apps|scripts)\/.*\.(?:[cm]?[jt]s|[jt]sx)$/u;
const TEST = /(?:\/(?:test|tests|test-kit|fixtures)\/|\.(?:test|spec|synthetic)\.)/u;

function visit(node, action) {
  action(node);
  ts.forEachChild(node, child => visit(child, action));
}

function argument(node) {
  if (!node) return null;
  // Computed values are unknown, not evidence of an explicit reviewed ID.
  return ts.isStringLiteralLike(node) ? node.text : undefined;
}

export function scanFenceSites(sources) {
  // A virtual read-only compilation host resolves ordinary ESM import paths,
  // public workspace aliases and reexports against source, never compiled dist
  // or the network. Signature declaration identity excludes comments, strings,
  // and unrelated or shadowed functions with the same name.
  const files = new Map();
  const directories = new Set([ROOT]);
  const paths = {};
  for (const [path, source] of sources) {
    if (!SOURCE.test(path) || /\/(?:node_modules|dist)\//u.test(path)) continue;
    const absolute = posix.join(ROOT, path);
    files.set(absolute, source);
    for (let dir = posix.dirname(absolute); !directories.has(dir); dir = posix.dirname(dir)) directories.add(dir);
    const workspace = /^packages\/([^/]+)\/src\/index\.ts$/u.exec(path);
    if (workspace) paths["@bark/" + workspace[1]] = [absolute];
  }
  paths["@bark/frontier"] = [ENTRY];
  const options = {
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    target: ts.ScriptTarget.ES2022,
    baseUrl: ROOT, paths, allowJs: true, noLib: true, types: [],
    skipLibCheck: true,
  };
  const importers = new Map();
  const resolutions = ts.createModuleResolutionCache(ROOT, name => name, options);
  const host = {
    getSourceFile: (file, languageVersion) => files.has(file)
      ? ts.createSourceFile(file, files.get(file), languageVersion, true) : undefined,
    getDefaultLibFileName: () => ROOT + "/lib.d.ts",
    getCurrentDirectory: () => ROOT,
    getCanonicalFileName: name => name,
    useCaseSensitiveFileNames: () => true,
    getNewLine: () => "\n",
    fileExists: file => files.has(file),
    readFile: file => files.get(file),
    directoryExists: path => directories.has(path),
    writeFile: () => { throw new Error("Read-only fence inventory"); },
    // Records every edge the compiler resolves, including import(), import types and require.
    resolveModuleNameLiterals: (literals, file, redirected) => literals.map(literal => {
      const found = ts.resolveModuleName(literal.text, file, options, host, resolutions, redirected);
      const target = found.resolvedModule?.resolvedFileName;
      if (target !== undefined) importers.set(target, (importers.get(target) ?? new Set()).add(file));
      return found;
    }),
  };
  const program = ts.createProgram([...files.keys()], options, host);
  const checker = program.getTypeChecker();
  const result = [];
  const candidates = reachesApi(program.getSourceFiles(), importers);
  for (const sf of program.getSourceFiles()) {
    if (candidates !== undefined && !candidates.has(sf.fileName)) continue;
    const path = sf.fileName.slice(ROOT.length + 1);
    visit(sf, node => {
      if (!ts.isCallExpression(node)) return;
      const signatures = checker.getTypeAtLocation(node.expression).getCallSignatures();
      if (!signatures.some(signature => {
        const declaration = signature.getDeclaration();
        return declaration && declaration.getSourceFile().fileName === API && declaration.name?.getText() === CALL;
      })) return;
      const { line, character } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
      result.push({
        path, symbol: symbolOf(node), line: line + 1, column: character + 1, scope: TEST.test(path) ? "test" : "runtime",
        question: argument(node.arguments[0]), site: argument(node.arguments[1]),
        expectedDecisionId: argument(node.arguments[2]),
      });
    });
  }
  return sorted(result);
}

/** The files whose import graph reaches the fence declaration. Types travel between modules only along
 * imports, so no expression in any other module can have the fence's signature, and type-checking it
 * finds nothing. Returns undefined (check every file) if any file could pass types without an import:
 * a script (CommonJS included), a global or module augmentation, a UMD global, a triple-slash reference,
 * or a JavaScript module in the reachable set (whose globalThis/window assignments augment global types). */
function reachesApi(files, importers) {
  const reached = new Set([API]);
  for (const file of reached) for (const importer of importers.get(file) ?? []) reached.add(importer);
  if (files.some(sf => !ts.isExternalModule(sf) || sf.referencedFiles.length > 0 ||
      sf.typeReferenceDirectives.length > 0 ||
      (reached.has(sf.fileName) && (sf.jsGlobalAugmentations?.size ?? 0) > 0) ||
      sf.statements.some(node => ts.isNamespaceExportDeclaration(node) ||
        ts.isModuleDeclaration(node) &&
        (ts.isStringLiteral(node.name) || (node.flags & ts.NodeFlags.GlobalAugmentation) !== 0)))) return undefined;
  return reached;
}

// Rows are keyed by file and enclosing symbol, never by line: names of the
// enclosing functions, classes, class members, function-valued variables or
// properties, and node:test titles, outermost first. A call outside all of
// them falls back to "(module)". Position only orders entries within a symbol.
function symbolOf(node) {
  const names = [];
  for (let parent = node.parent; parent; parent = parent.parent) {
    const name = symbolName(parent);
    if (name) names.unshift(name);
  }
  return names.join(" > ") || "(module)";
}

function symbolName(node) {
  if (ts.isConstructorDeclaration(node)) return "constructor";
  if (ts.isGetAccessorDeclaration(node) || ts.isSetAccessorDeclaration(node)) {
    return (ts.isGetAccessorDeclaration(node) ? "get " : "set ") + node.name.getText();
  }
  if (ts.isFunctionDeclaration(node) || ts.isClassLike(node) || ts.isMethodDeclaration(node) ||
      ts.isPropertyDeclaration(node)) return node.name?.getText();
  if ((ts.isVariableDeclaration(node) || ts.isPropertyAssignment(node)) && node.initializer &&
      (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer) ||
       ts.isClassExpression(node.initializer))) return node.name.getText();
  if (ts.isCallExpression(node) && testCall(node.expression)) {
    const title = node.arguments[0];
    return "test " + (title && ts.isStringLiteralLike(title) ? JSON.stringify(title.text) : "(computed title)");
  }
  return undefined;
}

function testCall(callee) {
  const name = ts.isIdentifier(callee) ? callee.text : ts.isPropertyAccessExpression(callee) ? callee.name.text : "";
  if (["todo", "skip", "only"].includes(name)) return testCall(callee.expression);
  return ["test", "it", "describe", "suite"].includes(name);
}

const order = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

function sorted(rows) {
  return [...rows].sort((a, b) => order(a.path, b.path) || order(a.symbol, b.symbol) || a.line - b.line || a.column - b.column);
}

// One symbol holding several calls numbers them in source order (#1, #2, ...).
function keyed(rows) {
  const ordered = sorted(rows);
  const same = (a, b) => a && b && a.path === b.path && a.symbol === b.symbol;
  let ordinal = 0;
  return ordered.map((row, index) => {
    ordinal = same(ordered[index - 1], row) ? ordinal + 1 : 1;
    const shared = ordinal > 1 || same(row, ordered[index + 1]);
    return { ...row, ordinal: shared ? ordinal : undefined };
  });
}

function cell(value) {
  if (value === undefined) return "(computed / unknown)";
  if (value === null) return "—";
  // Preserve a literal's control characters.
  return escaped(JSON.stringify(value));
}

function escaped(text) {
  // Escape Markdown punctuation.
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;").replaceAll("|", "&#124;").replaceAll("`", "&#96;");
}

export function renderFenceSites(rows) {
  return [
    "# Recon owner-decision fence call sites", "",
    "Generated by `node scripts/recon-fence-sites.mjs --write`; `--check` rejects stale content.", "",
    "Static inventory of calls resolving to `@bark/frontier.requireOwnerDecision` in tracked",
    "and prospective nonignored package, app and script TS/JS source. It resolves ordinary",
    "ESM imports, named or namespace aliases, reexports and typed local aliases without",
    "executing code. Dynamically resolved or erased function identities are outside this",
    "static analysis; keep fences explicit and review indirect calls separately.",
    "Computed arguments are unknown, not owner answers. Test calls are separately labelled;",
    "neither a listed call nor a green gate establishes authorization or audit closure.", "",
    "Each row is keyed by file and enclosing symbol: the enclosing functions, classes, class",
    "members, function-valued variables or properties and node:test titles, outermost first,",
    "joined by `>`. A call outside all of them is keyed `(module)`. When one symbol holds several",
    "calls, `#1`, `#2` and so on number them in source order. There are no line numbers or totals,",
    "so unrelated line shifts leave this register unchanged; search the file for the symbol.", "",
    "| Source | Symbol | Scope | Question | Site | Expected decision ID |",
    "| --- | --- | --- | --- | --- | --- |",
    ...keyed(rows).map(row => "| `" + row.path + "` | " + escaped(row.symbol) + (row.ordinal ? " #" + row.ordinal : "") + " | " +
      row.scope + " | " + cell(row.question) + " | " + cell(row.site) + " | " + cell(row.expectedDecisionId) + " |"),
    "",
  ].join("\n");
}

export function checkFenceSites(existing, rows) {
  if (existing !== renderFenceSites(rows)) throw new Error(TARGET + " is stale; run node scripts/recon-fence-sites.mjs --write");
}

function main() {
  if (process.argv.length !== 3 || !["--check", "--write"].includes(process.argv[2])) {
    throw new Error("Usage: node scripts/recon-fence-sites.mjs --check | --write");
  }
  const sources = new Map(trackedPaths().filter(path => SOURCE.test(path))
    .map(path => [path, readTreePath(path).toString("utf8")]));
  const rows = scanFenceSites(sources);
  if (process.argv[2] === "--write") writeFileSync(TARGET, renderFenceSites(rows));
  else checkFenceSites(readFileSync(TARGET, "utf8"), rows);
  console.log("recon fence sites: " + rows.length + " calls");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
