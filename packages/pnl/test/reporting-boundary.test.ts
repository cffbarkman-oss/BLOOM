import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import ts from "typescript";

const packages = fileURLToPath(new URL("../../../", import.meta.url));
const reportingPackages = ["pnl", "paper"];
const authorityPackages = ["ledger", "quote", "execution"];

function reportingImport(specifier: string, sourceFile: string): boolean {
  if (reportingPackages.some((pkg) => specifier === `@bark/${pkg}` || specifier.startsWith(`@bark/${pkg}/`))) {
    return true;
  }
  // Also prohibit filesystem imports which bypass the package entry point.
  if (specifier.startsWith(".") || specifier.startsWith("/")) {
    const target = resolve(dirname(sourceFile), specifier);
    return reportingPackages.some((pkg) => {
      const directory = join(packages, pkg);
      return target === directory || target.startsWith(directory + sep);
    });
  }
  return false;
}

function reportingImports(source: string, file: string): string[] {
  // TypeScript's module scanner covers imports, re-exports, import types,
  // literal dynamic imports, and require calls without executing source files.
  return ts.preProcessFile(source, true, true).importedFiles
    .map((entry) => entry.fileName)
    .filter((specifier) => reportingImport(specifier, file));
}

function sourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    return entry.isDirectory() ? sourceFiles(path) :
      entry.isFile() && /\.(?:[cm]?ts|[cm]?js)$/.test(entry.name) ? [path] : [];
  });
}

test("reporting import guard detects direct, re-exported, type and literal dynamic imports", () => {
  const source = [
    'import * as pnl from "@bark/pnl";',
    'export { weightedAverageCost } from "../../pnl/src/reporting-cost.js";',
    'type Reader = typeof import("@bark/paper");',
    'const loader = import("@bark/pnl");',
    'const reader = require("@bark/paper");',
    'import { example } from "./local.js";',
  ].join("\n");
  assert.deepEqual(reportingImports(source, join(packages, "ledger/src/example.ts")), [
    "@bark/pnl", "../../pnl/src/reporting-cost.js", "@bark/paper", "@bark/pnl", "@bark/paper",
  ]);
});

test("ledger, quote and execution keep reporting-only analytics outside implementation imports", () => {
  const violations: string[] = [];
  for (const name of authorityPackages) {
    const directory = join(packages, name);
    const manifest = JSON.parse(readFileSync(join(directory, "package.json"), "utf8"));
    for (const field of ["dependencies", "optionalDependencies", "peerDependencies", "devDependencies"]) {
      for (const dependency of Object.keys(manifest[field] ?? {})) {
        if (reportingImport(dependency, join(directory, "package.json"))) {
          violations.push(`${name}/package.json ${field}: ${dependency}`);
        }
      }
    }
    for (const file of sourceFiles(join(directory, "src"))) {
      for (const specifier of reportingImports(readFileSync(file, "utf8"), file)) {
        violations.push(`${relative(packages, file)}: ${specifier}`);
      }
    }
  }
  assert.deepEqual(violations, []);
});
