#!/usr/bin/env node
/** Offline source-to-catalogue gate. Use literal message IDs at render sites. */
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createRequire } from "node:module";
// Loaded with require: an ESM import first scans all of typescript.js for its exports (tcw-script-gates).
const ts = createRequire(import.meta.url)("typescript");
import { validateCatalogues } from "../packages/i18n/dist/src/index.js";

export function collectMessageIds(path, source) {
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
  const translators = new Set();
  const importNames = new Set();
  const ids = new Set();
  const problems = [];
  const report = (node, message) => {
    const { line } = file.getLineAndCharacterOfPosition(node.getStart(file));
    problems.push(path + ":" + (line + 1) + ": " + message);
  };
  for (const statement of file.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier) ||
        statement.moduleSpecifier.text !== "@bark/i18n" || statement.importClause?.isTypeOnly) continue;
    const bindings = statement.importClause?.namedBindings;
    if (!bindings) continue;
    if (ts.isNamespaceImport(bindings)) {
      report(bindings, "use named i18n imports for the catalogue inventory");
      continue;
    }
    for (const specifier of bindings.elements) {
      if (!specifier.isTypeOnly && (specifier.propertyName ?? specifier.name).text === "translate") {
        translators.add(specifier.name.text);
        importNames.add(specifier.name);
      }
    }
  }
  function walk(node) {
    if (ts.isIdentifier(node) && translators.has(node.text) && !importNames.has(node)) {
      // For an aliased import the original specifier identifier is not a use.
      if (!(ts.isImportSpecifier(node.parent) && node.parent.propertyName === node)) {
        if (ts.isCallExpression(node.parent) && node.parent.expression === node) {
          const argument = node.parent.arguments[0];
          if (argument && (ts.isStringLiteral(argument) || ts.isNoSubstitutionTemplateLiteral(argument))) ids.add(argument.text);
          else report(node, "message ID must be a literal");
        } else report(node, "translate must be called directly with a literal ID");
      }
    }
    ts.forEachChild(node, walk);
  }
  walk(file);
  return { ids, problems };
}

function sourceFiles(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      return ["node_modules", "dist", "test", "test-kit", "tests", "fixtures"].includes(entry.name) ? [] : sourceFiles(path);
    }
    return entry.isFile() && /\.(?:[cm]?tsx?|[cm]?jsx?)$/.test(entry.name) &&
      !/\.(?:d\.ts|test\.[cm]?[jt]sx?)$/.test(entry.name) ? [path] : [];
  }).sort();
}

export function checkCatalogues(root = process.cwd()) {
  const ids = new Set();
  const problems = [];
  const roots = ["packages", "apps"].flatMap(base => {
    const dir = join(root, base);
    return existsSync(dir) ? readdirSync(dir, { withFileTypes: true })
      .filter(entry => entry.isDirectory()).map(entry => join(dir, entry.name, "src")) : [];
  });
  for (const path of [...roots, join(root, "scripts")].flatMap(sourceFiles)) {
    const result = collectMessageIds(relative(root, path), readFileSync(path, "utf8"));
    for (const id of result.ids) ids.add(id);
    problems.push(...result.problems);
  }
  const en = JSON.parse(readFileSync(join(root, "packages/i18n/locales/en.json"), "utf8"));
  const sv = JSON.parse(readFileSync(join(root, "packages/i18n/locales/sv.json"), "utf8"));
  problems.push(...validateCatalogues(en, sv, ids));
  return problems;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    if (process.argv.length !== 3 || process.argv[2] !== "--check") throw new Error("usage: node scripts/i18n-check.mjs --check");
    const problems = checkCatalogues();
    if (problems.length) throw new Error(problems.join("\n"));
    console.log("i18n catalogues: all runtime IDs, placeholders and Swedish draft markers agree");
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
