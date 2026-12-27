#!/usr/bin/env node
/** Offline source inventory of node:test TODO declarations; does not execute tests. */
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { createRequire } from "node:module";
// Loaded with require: an ESM import first scans all of typescript.js for its exports (tcw-script-gates).
const ts = createRequire(import.meta.url)("typescript");
import { ITEMS } from "./frontier-todos.mjs";

const TARGET = "docs/test-todos.md";
const read = (root, path) => readFileSync(join(root, path), "utf8");
const json = (root, path) => JSON.parse(read(root, path));
const key = (file, name) => JSON.stringify([file, name]);
const testFile = /\.test\.(?:[cm]?[jt]s|tsx|jsx)$/;
const literal = node => node && ts.isStringLiteralLike(node) ? node.text : undefined;

// A few older titles did not carry an ID. These exact mappings are based on the
// corresponding domain and transport work, not guesses from matching keywords.
// Stale assignments fail the gate rather than silently attaching to a different test.
const LEGACY = [
  ["packages/paper/test/rank.test.ts", "public paper leaderboard and rewards rules", ["F14"], "F14-18: unassigned public competition policy", "frontier/compliance.md"],
  ["packages/server/test/help-content-http.synthetic.test.ts", "qualified help publication and editorial authority", ["F14", "Q05"], "wave4-122: help audience and editorial publication approval", "handoff/wave4-122-onboarding-help-content.md"],
  ["packages/server/test/notify-http.synthetic.test.ts", "qualified privacy, identity and retention approval for real-purpose notification inbox", ["F14", "Q05"], "wave3-63: notification privacy and processing approval", "handoff/wave3-63-notifications.md"],
  ["packages/server/test/search-http.synthetic.test.ts", "qualified real-purpose search discovery and query policy", ["F14", "Q04", "Q05"], "wave3-64: search discovery, identity and processing approval", "handoff/wave3-64-search.md"],
  ["packages/server/test/wallet-tracking-http.synthetic.test.ts", "approved real-data tracking scope and retention", ["F14", "Q05", "Q14"], "wave4-119: approved real-purpose tracking scope and processing authority", "handoff/wave4-119-portfolio-read-view.md"],
];

function filesUnder(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      return ["dist", "node_modules", "coverage", "target", ".git", ".cache"].includes(entry.name) ? [] : filesUnder(path);
    }
    return entry.isFile() && testFile.test(entry.name) ? [path] : [];
  });
}

// Derive the dynamic harness reason from the source fixture that the test uses;
// do not import/evaluate the test or the harness's implementation.
function harnessReason(root, file, option) {
  if (file !== "packages/harness/test/scenarios.test.ts" ||
      !ts.isCallExpression(option) || !ts.isIdentifier(option.expression) ||
      option.expression.text !== "frontier") return undefined;
  const id = literal(option.arguments[0]);
  if (option.arguments.length !== 1 || !id || !/^[a-z0-9-]+$/.test(id)) throw new Error("unresolved harness scenario ID");
  const fixture = "packages/harness/scenarios/" + id + ".synthetic.json";
  const scenario = json(root, fixture);
  const steps = scenario.steps?.filter(step => step.kind === "frontier");
  if (scenario.synthetic !== true || scenario.id !== id || !steps?.length ||
      steps.some(step => typeof step.action !== "string" || typeof step.reason !== "string" || !step.reason.trim())) {
    throw new Error("invalid or empty harness frontier scenario: " + fixture);
  }
  return { reason: steps.map(step => step.action + " (" + step.reason + ")").join("; "), fixture };
}

/** Scan declarations without strings/comments posing as tests. Explicit options
 * and runtime context TODOs are supported; unresolved TODO names/options fail. */
export function scanTodoDeclarations(file, source, dynamicReason = () => undefined) {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const testBindings = new Map();
  const namespaces = new Set();
  for (const stmt of sf.statements) {
    if (!ts.isImportDeclaration(stmt) || literal(stmt.moduleSpecifier) !== "node:test") continue;
    const clause = stmt.importClause;
    if (!clause || clause.isTypeOnly) continue;
    if (clause.name) testBindings.set(clause.name.text, "test");
    const bindings = clause.namedBindings;
    if (bindings && ts.isNamespaceImport(bindings)) namespaces.add(bindings.name.text);
    if (bindings && ts.isNamedImports(bindings)) for (const item of bindings.elements) {
      const imported = (item.propertyName ?? item.name).text;
      if (!item.isTypeOnly && ["test", "it", "describe", "suite"].includes(imported)) testBindings.set(item.name.text, imported);
    }
  }
  const rows = [];
  const fail = (node, why) => {
    const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
    throw new Error(file + ":" + (line + 1) + ": " + why);
  };
  const callKind = (expr, contexts) => {
    if (ts.isIdentifier(expr) && testBindings.has(expr.text)) return { kind: testBindings.get(expr.text) };
    if (!ts.isPropertyAccessExpression(expr)) return undefined;
    const receiver = expr.expression;
    if (ts.isIdentifier(receiver) && contexts.has(receiver.text) && expr.name.text === "test") return { kind: "test" };
    if (ts.isIdentifier(receiver) && namespaces.has(receiver.text) &&
        ["test", "it", "describe", "suite"].includes(expr.name.text)) return { kind: expr.name.text };
    if (["todo", "skip", "only"].includes(expr.name.text)) {
      const base = callKind(receiver, contexts);
      if (base && !base.mode) return { ...base, mode: expr.name.text };
    }
    return undefined;
  };
  const recordTodo = (rec, why, node, fixture) => {
    if (!rec.name?.trim()) fail(node, "TODO test requires a literal nonempty name");
    if (rec.kind === "describe" || rec.kind === "suite") fail(node, "suite TODO is ambiguous; register each affected test explicitly");
    if (why !== undefined && (typeof why !== "string" || !why.trim())) fail(node, "TODO requires a nonempty reason or registered reference in its title");
    if (rec.reason !== undefined && rec.reason !== why) fail(node, "multiple TODO reasons; use a single explicit declaration");
    if (rec.reason === undefined) {
      rec.reason = why ?? rec.name;
      rows.push({ file, line: rec.line, name: rec.name, reason: rec.reason, ...(fixture ? { fixture } : {}) });
    }
  };
  function visit(node, contexts = new Map()) {
    if (ts.isCallExpression(node)) {
      const expr = node.expression;
      if (ts.isPropertyAccessExpression(expr) && expr.name.text === "todo" &&
          ts.isIdentifier(expr.expression) && contexts.has(expr.expression.text)) {
        const parent = contexts.get(expr.expression.text);
        const reason = literal(node.arguments[0]);
        if (node.arguments.length && reason === undefined) fail(node, "unresolved runtime TODO reason");
        recordTodo(parent, reason, node);
      }
      const style = callKind(expr, contexts);
      if (style) {
        const name = literal(node.arguments[0]);
        const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
        const rec = { name, line: line + 1, kind: style.kind };
        if (style.mode === "todo") recordTodo(rec, undefined, node);
        const option = node.arguments[1];
        if (option && ts.isObjectLiteralExpression(option)) {
          for (const prop of option.properties) {
            if (ts.isSpreadAssignment(prop) || (prop.name && ts.isComputedPropertyName(prop.name))) {
              fail(prop, "unresolved test options; use explicit property names for TODO auditing");
            }
            if (prop.name && (ts.isIdentifier(prop.name) || ts.isStringLiteralLike(prop.name)) && prop.name.text === "todo") {
              if (!ts.isPropertyAssignment(prop)) fail(prop, "unresolved TODO option");
              const value = prop.initializer;
              if (value.kind === ts.SyntaxKind.FalseKeyword) continue;
              if (value.kind === ts.SyntaxKind.TrueKeyword) recordTodo(rec, undefined, prop);
              else {
                const reason = literal(value);
                if (reason === undefined) fail(prop, "unresolved TODO option");
                recordTodo(rec, reason, prop);
              }
            }
          }
        } else if (option && !ts.isArrowFunction(option) && !ts.isFunctionExpression(option)) {
          const dynamic = dynamicReason(option);
          if (dynamic) recordTodo(rec, dynamic.reason, option, dynamic.fixture);
          else if (node.arguments.length > 2) fail(option, "unresolved test options");
        }
        // Associate the callback's first parameter with this registration, so
        // t.todo and t.test inside an ordinary callback are not lost.
        for (const argument of node.arguments) {
          if (ts.isArrowFunction(argument) || ts.isFunctionExpression(argument)) {
            const child = new Map(contexts);
            const param = argument.parameters[0]?.name;
            if (param && ts.isIdentifier(param)) child.set(param.text, rec);
            visit(argument.body, child);
          } else visit(argument, contexts);
        }
        return;
      }
    }
    ts.forEachChild(node, child => visit(child, contexts));
  }
  visit(sf);
  return rows;
}

export function referenceIds(text) {
  // Match full IDs, not substrings; e.g. Q050 must not resolve to Q05.
  // Registered subdivisions like F14-18 refer to their parent frontier item.
  return [...new Set(text.match(/\b(?:AUD-\d+|F13-(?:RECON|ASTRA)-\d+|R3-G\d+[ab]?-\d+|Q\d+|N\d+|F\d+)\b/g) ?? [])];
}

function readRegistries(root) {
  const registry = new Map([...ITEMS.keys()].map(id => [id, { kind: "frontier", link: "frontier-todos.md" }]));
  for (const decision of json(root, "docs/frontier/decisions.json").decisions) {
    registry.set(decision.question, { kind: "decision", link: "frontier/decisions.json", status: decision.status });
  }
  for (const path of ["audit/findings.json", "audit/F13-FINDINGS.json", "audit/R3-FINDINGS.json"]) {
    for (const finding of json(root, "docs/" + path)) {
      registry.set(finding.id, { kind: "audit", link: path, status: finding.status, owner: finding.owner, moneyMoving: finding.moneyMoving });
    }
  }
  return registry;
}

export function assignReferences(rows, registry, legacy = LEGACY) {
  const assignments = new Map(legacy.map(entry => [key(entry[0], entry[1]), entry]));
  const used = new Set();
  const seen = new Set();
  const result = rows.map(row => {
    const subject = key(row.file, row.name);
    if (seen.has(subject)) throw new Error("duplicate TODO test name in file: " + subject);
    seen.add(subject);
    const ids = referenceIds(row.name + "\n" + row.reason);
    const assignment = assignments.get(subject);
    if (assignment) {
      if (ids.length) throw new Error("unnecessary legacy assignment: " + subject);
      used.add(subject);
      ids.push(...assignment[2]);
    }
    if (!ids.length) throw new Error(row.file + ":" + row.line + ": TODO lacks a registered reference: " + row.name);
    for (const id of ids) if (!registry.has(id)) throw new Error(row.file + ":" + row.line + ": unknown reference " + id);
    const records = ids.map(id => ({ id, ...registry.get(id) }));
    const frontier = records.some(ref => ref.kind === "frontier" || ref.moneyMoving || ref.owner === "astra");
    const protectedFile = /^(?:apps\/|programs\/|packages\/frontier(?:-|\/))/.test(row.file);
    const owner = frontier || protectedFile ? "Astra" : "Sol";
    // AUD-112 was fixed within the old terminology scope, not permission to
    // change the protected reward-unit representation/migration. Keep both
    // verdicts visible rather than turning a financial placeholder into a pass.
    const residual = ids.includes("AUD-112") && ids.includes("F16") && registry.get("AUD-112")?.status === "fixed"
      ? "AUD-112 fixed for terminology and denominator; protected reward-unit migration remains F16. Adjacent terminology review: [R3-G11-008](audit/R3-FINDINGS.json) (" + md(registry.get("R3-G11-008")?.status ?? "unknown") + ")."
      : undefined;
    return { ...row, refs: records, owner, ...(assignment ? { legacy: assignment[3], legacyLink: assignment[4] } : {}), ...(residual ? { residual } : {}) };
  });
  for (const subject of assignments.keys()) if (!used.has(subject)) throw new Error("stale legacy assignment: " + subject);
  return result;
}

// Classify source files against the literal root unit command rather than
// inferring that every script's own tests participate in npm test.
export function unitMembership(command, file) {
  const testPath = /^(packages|apps)\//.test(file) && /\.test\.ts$/.test(file)
    ? file.replace("/test/", "/dist/test/").replace(/\.ts$/, ".js") : file;
  return command.split(/\s+/).filter(arg => !arg.startsWith("-") && arg.includes(".test.")).some(pattern => {
    const regex = new RegExp("^" + pattern.split("*").map(seg => seg.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("[^/]*") + "$");
    return regex.test(testPath);
  });
}

export function collectTodos(root = process.cwd()) {
  const files = ["packages", "apps", "scripts", "programs"].flatMap(dir => filesUnder(join(root, dir)))
    .map(path => relative(root, path).split(sep).join("/")).sort();
  const rows = files.flatMap(file => scanTodoDeclarations(file, read(root, file), option => harnessReason(root, file, option)));
  const command = json(root, "package.json").scripts.test;
  return assignReferences(rows, readRegistries(root)).map(row => ({ ...row, unit: unitMembership(command, row.file) }));
}

const byTitle = (a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
const md = text => String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
export function renderTodos(rows) {
  const refCell = refs => refs.map(ref => "[" + ref.id + "](" + ref.link + ")" + (ref.status ? " (" + md(ref.status) + ")" : "")).join(", ");
  return [
    "# Test TODO register",
    "",
    "Generated by `node scripts/test-todos.mjs --write`; `--check` rejects missing/stale rows,",
    "unknown references and unassigned tests. Source declarations in workspace and script test files",
    "are scanned using TypeScript syntax (not comments or source strings); the harness's dynamic",
    "TODO options are read from their labelled scenario fixtures. This is an inventory, not",
    "runtime pass/fail evidence or gate qualification. Use `npm test` for runtime counts.",
    "",
    "The primary engineering owner below owns the next evidence/assertion work, not approval.",
    "Astra owns frontier and protected/money-critical qualification; Sol owns decision-only recon",
    "test work and authorized recon follow-up after frontier qualification. Charlie owns decisions;",
    "a reference to a question never implies an answer.",
    "A fixed audit reference alone does not qualify a separate frontier expectation.",
    "Each reason preserves the declared blocker; legacy references are exact per-test assignments",
    "in the generator. Future TODOs must carry a registered reference.",
    "",
    "Each row is keyed by file and test title (titles are unique per file) and sorted by them.",
    "There are no line numbers or totals, so unrelated line shifts leave this register unchanged;",
    "search the file for the title. Suite \"unit\" means the root unit suite (`npm test`).",
    "",
    "| Suite | Source | Test name | Reason / evidence required | Registered reference(s) | Engineering owner |",
    "| --- | --- | --- | --- | --- | --- |",
    ...[...rows].sort(byTitle).map(row => {
      const fixture = row.fixture ? " ([scenario](../" + row.fixture + "))" : "";
      const reason = md(row.reason) + (row.legacy ? " (legacy reference: [" + md(row.legacy) + "](" + row.legacyLink + "))" : "") +
        (row.residual ? " — " + row.residual : "");
      return "| " + (row.unit ? "unit" : "other") + " | [" + row.file + "](../" + row.file + ")" +
        fixture + " | " + md(row.name) + " | " + reason + " | " + refCell(row.refs) + " | " + row.owner + " |";
    }),
    "",
  ].join("\n");
}

function main() {
  const args = process.argv.slice(2);
  if (args.length !== 1 || !["--write", "--check"].includes(args[0])) {
    console.error("usage: node scripts/test-todos.mjs --write | --check");
    return 2;
  }
  try {
    const root = process.cwd();
    const rows = collectTodos(root);
    const rendered = renderTodos(rows);
    if (args[0] === "--write") writeFileSync(join(root, TARGET), rendered);
    else if (!existsSync(join(root, TARGET)) || read(root, TARGET) !== rendered) throw new Error(TARGET + " is missing or stale; run node scripts/test-todos.mjs --write");
    console.log("test TODO register ok: " + rows.length + " declarations (" + rows.filter(row => row.unit).length + " unit)");
    return 0;
  } catch (error) {
    console.error("test TODO register failed: " + error.message);
    return 1;
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main();
