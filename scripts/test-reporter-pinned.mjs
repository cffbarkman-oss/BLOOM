#!/usr/bin/env node
/** Offline lint for literal Node test-runner invocations (not dynamic command analysis). */
import { pathToFileURL } from "node:url";
import { createRequire } from "node:module";
// Loaded with require: an ESM import first scans all of typescript.js for its exports (tcw-script-gates).
const ts = createRequire(import.meta.url)("typescript");
import { bloomOwnedTree } from "./forbidden-source-check.mjs";
import { readTreePath, trackedPaths } from "./security-scan-io.mjs";

const SOURCE = /\.(?:[cm]?[jt]s|[jt]sx)$/;
const TEST = "--test";
const REPORTER = "--test-reporter";

function unpinned(args) {
  const end = args.indexOf("--");
  const options = end < 0 ? args : args.slice(0, end);
  if (!options.includes(TEST)) return false;
  return !options.some((arg, index) =>
    typeof arg === "string" && (
      (arg.startsWith(REPORTER + "=") && arg.length > REPORTER.length + 1 && !arg.includes("<dynamic>")) ||
      (arg === REPORTER && typeof options[index + 1] === "string" &&
        options[index + 1].length > 0 && options[index + 1] !== "<dynamic>" && !options[index + 1].startsWith("-"))
    ));
}

// Shell commands in scripts and root npm entry points. Check each command
// independently: a reporter on a different command does not pin this one.
function shellUnpinned(source) {
  for (const command of source.replace(/\\\r?\n/g, " ").split(/[;&|\n]/)) {
    const args = command.match(/"[^"]*"|'[^']*'|[^\s]+/g)?.map(arg =>
      arg.replace(/^(["'])(.*)\1$/, "$2")) ?? [];
    const node = args.findIndex(arg => /(?:^|\/)node(?:\.exe)?$/.test(arg));
    if (node >= 0 && unpinned(args.slice(node + 1))) return true;
  }
  return false;
}

export function reporterProblems(path, source) {
  const problems = [];
  if (path === "package.json") {
    for (const [name, command] of Object.entries(JSON.parse(source).scripts ?? {})) {
      if (shellUnpinned(command)) problems.push(path + ": scripts." + name + " needs an explicit test reporter");
    }
  } else if (path.endsWith(".sh")) {
    source.replace(/\\\r?\n/g, " ").split(/\r?\n/).forEach((line, index) => {
      if (!line.trimStart().startsWith("#") && shellUnpinned(line)) {
        problems.push(path + ":" + (index + 1) + " needs an explicit test reporter");
      }
    });
  } else if (SOURCE.test(path)) {
    if (!source.includes(TEST)) return problems;
    const sf = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
    function commandText(node) {
      if (ts.isStringLiteralLike(node)) return node.text;
      if (ts.isTemplateExpression(node)) {
        return node.head.text + node.templateSpans.map(span =>
          (span.expression.getText(sf) === "process.execPath" ? "node" : "<dynamic>") + span.literal.text
        ).join("");
      }
      return undefined;
    }
    function visit(node) {
      // Inspect literal argv arrays, including reusable argument lists and gate
      // manifests, regardless of the local alias of the child_process method.
      const missing = ts.isArrayLiteralExpression(node)
        ? unpinned(node.elements.map(element => ts.isStringLiteralLike(element) ? element.text : undefined))
        : shellUnpinned(commandText(node) ?? "");
      if (missing) {
        const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
        problems.push(path + ":" + (line + 1) + " needs an explicit test reporter");
      }
      ts.forEachChild(node, visit);
    }
    visit(sf);
  }
  return problems;
}

// Rule CG-R1 (combined BLOOM + bark-recon tree, see combined-gate-scope.md):
// this lint keeps the output of bark-recon's own gate and CI entry points
// readable. A BLOOM-owned file (exact pinned path list, `owned`) is not one of
// those entry points and no bark-recon gate runs it, so it is out of scope.
// Anything else, including a new file beside a BLOOM one, is still checked.
export function reporterScope(paths, owned = new Map()) {
  return paths.filter(path => !owned.has(path) &&
    (path === "package.json" || SOURCE.test(path) || path.endsWith(".sh")));
}

function main() {
  const paths = trackedPaths();
  const scope = reporterScope(paths, bloomOwnedTree());
  const problems = scope.flatMap(path => reporterProblems(path, readTreePath(path).toString("utf8")));
  const outside = reporterScope(paths).length - scope.length;
  if (problems.length) {
    console.error("test-reporter-pinned failed:\n  - " + problems.join("\n  - "));
    process.exitCode = 1;
  } else console.log("test-reporter-pinned ok: literal Node test invocations pin a reporter" +
    (outside ? " (rule CG-R1: " + outside + " BLOOM-owned file(s) out of scope)" : ""));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length > 3 || (process.argv.length === 3 && process.argv[2] !== "--check")) {
    console.error("Usage: node scripts/test-reporter-pinned.mjs [--check]");
    process.exitCode = 2;
  } else main();
}
