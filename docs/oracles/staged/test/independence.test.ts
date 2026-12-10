import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, realpathSync } from "node:fs";
import { dirname, relative, resolve, sep } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const src = fileURLToPath(new URL("../../src/", import.meta.url));
const inside = (base: string, target: string): boolean => {
  const path = relative(base, target);
  return path !== ".." && !path.startsWith(".." + sep);
};

// Positive allowlist: local oracle source only. No bare, file URL, absolute,
// computed, or external imports, including type-only imports and re-exports.
function sourceViolations(file: string, source: string, root = src): string[] {
  const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const violations: string[] = [];
  const inspect = (specifier: ts.Node | undefined) => {
    if (!specifier || !ts.isStringLiteralLike(specifier)) {
      violations.push("nonliteral import");
      return;
    }
    const name = specifier.text;
    if (!name.startsWith("./") && !name.startsWith("../")) {
      violations.push(name);
      return;
    }
    const candidate = resolve(dirname(file), name.replace(/\.js$/, ".ts"));
    if (!inside(root, candidate) || !existsSync(candidate) || !inside(realpathSync(root), realpathSync(candidate))) {
      violations.push(name);
    }
  };
  function visit(node: ts.Node): void {
    if (ts.isImportDeclaration(node) || (ts.isExportDeclaration(node) && node.moduleSpecifier)) {
      inspect(node.moduleSpecifier);
    } else if (ts.isImportTypeNode(node)) {
      inspect(ts.isLiteralTypeNode(node.argument) ? node.argument.literal : undefined);
    } else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) {
      violations.push("require import");
    } else if (ts.isCallExpression(node) &&
        (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
          (ts.isIdentifier(node.expression) && node.expression.text === "require"))) {
      violations.push("dynamic import or require");
    }
    ts.forEachChild(node, visit);
  }
  visit(ast);
  for (const ref of [...ast.referencedFiles, ...ast.typeReferenceDirectives]) {
    violations.push(ref.fileName);
  }
  return violations;
}

function sourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const path = resolve(directory, entry.name);
    assert.equal(entry.isSymbolicLink(), false, "oracle source cannot be a symlink");
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.[cm]?[jt]sx?$/.test(path) ? [path] : [];
  });
}

test("oracle source is independent of other packages", () => {
  const files = sourceFiles(src);
  assert.ok(files.length >= 2, "missing oracle source");
  for (const file of files) {
    assert.deepEqual(sourceViolations(file, readFileSync(file, "utf8")), [], file);
  }
});

test("oracle independence rejects planted imports", () => {
  const file = resolve(src, "hypothetical.ts");
  for (const source of [
    'import { x } from "@bark/frontier-curve";',
    'export * from "../../frontier-fees/src/index.js";',
    'import type { Q } from "@bark/curve";',
    'type Row = import("@bark/ledger").Row;',
    'import "../../pnl/src/index.js";',
    'import("@bark/curve");',
    'require("@bark/ledger");',
    '/// <reference path="../../curve/src/types.ts" />',
    'export * from "../test/independence.test.js";',
  ]) {
    assert.notEqual(sourceViolations(file, source).length, 0, source);
  }
  assert.deepEqual(sourceViolations(file, 'import { rational } from "./rational.js";'), []);
});

test("oracle staged manifest is private and dependency free", () => {
  const manifest = JSON.parse(readFileSync(resolve(src, "../package.json"), "utf8"));
  assert.equal(manifest.name, "@bark/oracles");
  assert.equal(manifest.private, true);
  assert.equal(manifest.type, "module");
  assert.deepEqual(manifest.exports, {});
  for (const field of ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies", "bundleDependencies", "bundledDependencies"]) {
    assert.equal(Object.hasOwn(manifest, field), false, field);
  }
  assert.equal(Object.hasOwn(manifest, "main"), false);
});
