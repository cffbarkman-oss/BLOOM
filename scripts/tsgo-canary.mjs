#!/usr/bin/env node
/**
 * Opt-in shadow canary for the TypeScript 7 native compiler ("tsgo").
 *
 *   npm ci --prefix scripts/tsgo-canary --ignore-scripts    (once; installs the pinned compiler)
 *   npm run build:tsgo -- [--runs <1-5>] [--json]
 *
 * It copies the working tree into one temporary directory, builds it cold with the repository's own
 * `tsc -b` and with the native compiler, and compares exit codes, diagnostics and every emitted file.
 * Nothing in the working tree is written, `npm run build` and `npm run typecheck` keep the existing
 * compiler, and no gate or CI job runs this. scripts/tsgo-canary/README.md records the measured results.
 *
 * The native compiler is pinned in its own nested npm root because the root lockfile cannot carry it:
 * see "Why a nested npm root" in that README. This script never installs or downloads anything.
 *
 * Exit codes: 0 parity (reordered but equivalent output is listed, not failed), 1 drift, 2 not measured.
 */
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createRequire } from "node:module";
// Loaded with require: an ESM import first scans all of typescript.js for its exports (tcw-script-gates).
const ts = createRequire(import.meta.url)("typescript");
import { GATES } from "./check-all.mjs";
import { installedName, isRecord, packageIdentity, readJson } from "./supply-chain-inventory.mjs";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
export const CANARY_ROOT = "scripts/tsgo-canary";
const INSTALL = "npm ci --prefix " + CANARY_ROOT + " --ignore-scripts";
const CONTROL_PROJECT = "packages/i18n";
const CONTROL_FILE = CONTROL_PROJECT + "/src/tsgo-canary-control.ts";
/** Seeded errors. Two clean builds agree trivially; this shows the compilers also agree on what is wrong. */
const CONTROL_SOURCE = [
  "import { NotExported } from \"./index.js\";",
  "export const wrongAssignment: number = \"text\";",
  "export function implicit(value) { return value; }",
  "class Base { run(): void {} }",
  "export class Derived extends Base { run(): void {} }",
  "export function nullable(value: string | undefined): number { return value.length; }",
  "export function caught(): string { try { return \"\"; } catch (error) { return error.message; } }",
  "export function fall(value: number): number { switch (value) { case 1: value++; case 2: return value; default: return 0; } }",
  "export const missing = notDeclared;",
  "",
].join("\n");

const compareText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * The nested lock is outside scripts/lockfile-check.mjs, which reads only the root workspace. Hold it to the
 * same rules: exact pin, no alias, canonical npm registry tarball and SHA-512 integrity. Returns the version.
 */
export function checkCanaryLock(manifest, lock) {
  const spec = manifest.devDependencies?.typescript;
  const fields = ["dependencies", "optionalDependencies", "peerDependencies", "overrides"];
  if (Object.keys(manifest.devDependencies ?? {}).join() !== "typescript" || fields.some(field => manifest[field] !== undefined)) {
    throw new Error(CANARY_ROOT + ": expected exactly one development dependency, typescript");
  }
  if (!/^7\.[0-9]+\.[0-9]+$/u.test(spec)) throw new Error(CANARY_ROOT + ": typescript must be pinned to an exact 7.x release");
  if (lock.lockfileVersion !== 3 || !isRecord(lock.packages) || lock.packages[""]?.devDependencies?.typescript !== spec) {
    throw new Error(CANARY_ROOT + ": manifest and lockfile disagree");
  }
  for (const [path, entry] of Object.entries(lock.packages)) {
    if (path === "") continue;
    const name = installedName(path, new Map());
    if (name !== "typescript" && !/^@typescript\/typescript-[a-z0-9]+-[a-z0-9]+$/u.test(name ?? "")) throw new Error(path + ": unexpected package");
    packageIdentity({ name, version: entry.version }, path);
    const tarball = "https://registry.npmjs.org/" + name + "/-/" + name.split("/").at(-1) + "-" + spec + ".tgz";
    if (entry.name !== undefined || entry.version !== spec || entry.resolved !== tarball) throw new Error(path + ": not the canonical registry tarball");
    if (!/^sha512-[A-Za-z0-9+/]{86}==$/u.test(entry.integrity ?? "")) throw new Error(path + ": missing or invalid SHA-512 integrity");
    for (const field of ["dependencies", "optionalDependencies", "peerDependencies"]) {
      for (const range of Object.values(entry[field] ?? {})) if (range !== spec) throw new Error(path + ": dependency outside the pin");
    }
  }
  if (lock.packages["node_modules/typescript"] === undefined) throw new Error(CANARY_ROOT + ": typescript is not locked");
  return spec;
}

/** The `tsc -b` arguments of `npm run typecheck`, the one script that names every project. */
export function buildArguments(manifest) {
  const script = manifest.scripts?.typecheck ?? "";
  if (!/^tsc -b (?:[\w./-]+ )+--pretty false$/u.test(script)) throw new Error("package.json: unsupported typecheck script: " + script);
  return script.split(" ").slice(1);
}

/** Compiler output as located diagnostics plus any line that is not one. */
export function parseDiagnostics(output) {
  const located = [];
  const other = [];
  for (const line of output.split(/\r?\n/u)) {
    const match = /^(\S.*?)\((\d+),(\d+)\): (error|warning) (TS\d+): (.*)$/u.exec(line);
    if (match) located.push({ key: match[1] + "(" + match[2] + "," + match[3] + ") " + match[5], message: match[6] });
    else if (line.trim() !== "") other.push(line);
  }
  return { located, other };
}

/** Diagnostics only one compiler reports, by file, position and code; wording changes are counted apart. */
export function compareDiagnostics(baseline, candidate) {
  const left = parseDiagnostics(baseline);
  const right = parseDiagnostics(candidate);
  const entries = side => [...side.located.map(item => item.key), ...side.other];
  const subtract = (from, remove) => {
    const rest = [...remove];
    return from.filter(item => {
      const at = rest.indexOf(item);
      if (at >= 0) rest.splice(at, 1);
      return at < 0;
    });
  };
  const messages = side => side.located.map(item => item.key + " " + item.message);
  const onlyBaseline = subtract(entries(left), entries(right));
  const onlyCandidate = subtract(entries(right), entries(left));
  return {
    baseline: entries(left).length, candidate: entries(right).length, onlyBaseline, onlyCandidate,
    reworded: subtract(messages(left), messages(right)).length - subtract(left.located.map(item => item.key), right.located.map(item => item.key)).length,
  };
}

/**
 * A rendering that is equal for outputs that differ only in an order the language ignores: import specifiers,
 * an empty `{}` import clause and, in declaration files, union members, properties and the place of
 * import/export declarations. Signatures keep their order, because overload order is meaningful. In JavaScript
 * only import declarations are normalised, so every other byte, comments included, still has to match.
 */
export function canonicalText(file, text) {
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const members = nodes => {
    const parts = nodes.map(node => render(node).replace(/ ?[;,]$/u, ""));
    return nodes.every(node => ts.isPropertySignature(node) || ts.isIndexSignatureDeclaration(node)) ? parts.sort() : parts;
  };
  const render = node => {
    if (ts.isUnionTypeNode(node)) return node.types.map(render).sort().join(" | ");
    if (ts.isTypeLiteralNode(node)) return "{ " + members([...node.members]).join("; ") + " }";
    if (ts.isNamedImports(node) || ts.isNamedExports(node)) return "{ " + node.elements.map(render).sort().join(", ") + " }";
    if (ts.isImportClause(node) && node.name && node.namedBindings && ts.isNamedImports(node.namedBindings) && node.namedBindings.elements.length === 0) {
      return render(node.name);
    }
    const children = node.getChildren(sf);
    return children.length === 0 ? node.getText(sf) : children.map(render).join(" ");
  };
  if (!/\.d\.[cm]?ts$/u.test(file)) {
    let result = "";
    let from = 0;
    for (const node of sf.statements.filter(ts.isImportDeclaration)) {
      result += text.slice(from, node.getStart(sf)) + render(node);
      from = node.end;
    }
    return result + text.slice(from);
  }
  const module = node => ts.isImportDeclaration(node) || ts.isExportDeclaration(node);
  const statements = [...sf.statements];
  return [...statements.filter(module).map(render).sort(), ...statements.filter(node => !module(node)).map(render)].join("\n");
}

function mapWithoutEmptyRoot(bytes) {
  const { sourceRoot, ...map } = JSON.parse(bytes.toString("utf8"));
  return JSON.stringify(sourceRoot === "" || sourceRoot === undefined ? map : { ...map, sourceRoot });
}

export function emitKind(path) {
  if (/\.tsbuildinfo$/iu.test(path)) return "tsbuildinfo";
  if (/\.d\.[cm]?ts\.map$/u.test(path)) return ".d.ts.map";
  if (/\.[cm]?js\.map$/u.test(path)) return ".js.map";
  if (/\.d\.[cm]?ts$/u.test(path)) return ".d.ts";
  return /\.[cm]?js$/u.test(path) ? ".js" : "other";
}

/** Compare two path-to-bytes maps of emitted files. Build info is each compiler's private cache format: counted, not compared. */
export function compareEmit(baseline, candidate) {
  const kinds = {};
  const equivalent = [];
  const different = [];
  for (const [path, bytes] of [...baseline].sort(([a], [b]) => compareText(a, b))) {
    const other = candidate.get(path);
    if (other === undefined) continue;
    const kind = emitKind(path);
    const row = (kinds[kind] ??= { files: 0, identical: 0, equivalent: 0, different: 0 });
    row.files++;
    if (kind === "tsbuildinfo") continue;
    if (bytes.equals(other)) { row.identical++; continue; }
    const normalise = kind.endsWith(".map") ? mapWithoutEmptyRoot
      : kind === "other" ? value => value.toString("latin1") : value => canonicalText(path, value.toString("utf8"));
    const same = normalise(bytes) === normalise(other);
    row[same ? "equivalent" : "different"]++;
    // Source maps have no effect on execution or types, so they are counted but never decide the verdict.
    if (!kind.endsWith(".map")) (same ? equivalent : different).push(path);
  }
  return {
    kinds, equivalent, different,
    onlyBaseline: [...baseline.keys()].filter(path => !candidate.has(path)).sort(),
    onlyCandidate: [...candidate.keys()].filter(path => !baseline.has(path)).sort(),
  };
}

/** The runtime `ts.<member>` names one source file reads from its default `typescript` import, or undefined. */
export function compilerApiMembers(file, text) {
  if (!text.includes("typescript")) return undefined;
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  let local;
  const imported = sf.statements.find(node => ts.isImportDeclaration(node) && node.moduleSpecifier.text === "typescript");
  if (imported !== undefined) {
    local = imported.importClause?.name?.text;
    if (local === undefined || imported.importClause.namedBindings) throw new Error(file + ": unsupported typescript import form");
  } else {
    const isCreateRequire = expr => ts.isCallExpression(expr) && ((ts.isIdentifier(expr.expression) && expr.expression.text === "createRequire") || (ts.isPropertyAccessExpression(expr.expression) && expr.expression.name.text === "createRequire"));
    const reqAliases = new Set();
    for (const stmt of sf.statements) {
      if (!ts.isVariableStatement(stmt)) continue;
      for (const decl of stmt.declarationList.declarations) {
        if (ts.isIdentifier(decl.name) && decl.initializer && isCreateRequire(decl.initializer)) reqAliases.add(decl.name.text);
        if (!decl.initializer || !ts.isCallExpression(decl.initializer)) continue;
        const call = decl.initializer;
        if (call.arguments.length !== 1 || !ts.isStringLiteral(call.arguments[0]) || call.arguments[0].text !== "typescript") continue;
        const validCallee = isCreateRequire(call.expression) || (ts.isIdentifier(call.expression) && reqAliases.has(call.expression.text));
        if (!validCallee) continue;
        if (!ts.isIdentifier(decl.name)) throw new Error(file + ": unsupported typescript import form");
        local = decl.name.text;
        break;
      }
      if (local !== undefined) break;
    }
    if (local === undefined) return undefined;
  }
  const members = new Set();
  const visit = node => {
    if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === local) members.add(node.name.text);
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return [...members].sort();
}

/** The gates whose command names a script that imports the compiler API, or that script's own test file. */
export function consumerGates(consumers, gates = GATES) {
  const names = new Set(consumers.flatMap(path => [path, path.replace(/\.mjs$/u, ".test.mjs"), path.replace(/\.mjs$/u, ".synthetic.test.mjs")]));
  return gates.filter(([, command]) => command.some(part => names.has(part)));
}

function walkFiles(root, base = "") {
  return readdirSync(join(root, base), { withFileTypes: true }).flatMap(entry => {
    const path = base === "" ? entry.name : base + "/" + entry.name;
    if (entry.isDirectory()) return entry.name === "node_modules" ? [] : walkFiles(root, path);
    return [path];
  });
}

// User plus system time of every reaped descendant, from /proc/self/stat (cutime, cstime, in 1/100 s).
// Node reports CPU time only for itself, so other systems get undefined: unavailable, never zero.
function childCpuSeconds() {
  if (process.platform !== "linux") return undefined;
  const fields = readFileSync("/proc/self/stat", "utf8").split(") ").at(-1).split(" ");
  return (Number(fields[13]) + Number(fields[14])) / 100;
}

/** One cold build: removes earlier output first, then returns the exit code, output, times and emitted files. */
export function coldBuild(sandbox, sources, compiler, args) {
  for (const path of walkFiles(sandbox)) if (!sources.has(path)) rmSync(join(sandbox, path));
  const cpu = childCpuSeconds();
  const started = performance.now();
  const run = spawnSync(process.execPath, [compiler, ...args], { cwd: sandbox, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  const wallSeconds = (performance.now() - started) / 1000;
  const cpuSeconds = cpu === undefined ? undefined : childCpuSeconds() - cpu;
  if (run.error) throw run.error;
  const emitted = new Map(walkFiles(sandbox).filter(path => !sources.has(path)).map(path => [path, readFileSync(join(sandbox, path))]));
  return { status: run.status, output: run.stdout + run.stderr, wallSeconds, cpuSeconds, emitted };
}

const median = values => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length % 2 ? sorted[(sorted.length - 1) / 2] : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2;
};

function timing(builds) {
  const cpu = builds.map(build => build.cpuSeconds);
  return {
    wallSeconds: median(builds.map(build => build.wallSeconds)),
    cpuSeconds: cpu.includes(undefined) ? null : median(cpu),
    runs: builds.map(build => ({ wallSeconds: build.wallSeconds, cpuSeconds: build.cpuSeconds ?? null })),
  };
}

function workingTreeFiles(root) {
  const run = spawnSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (run.status !== 0) throw new Error("git ls-files failed");
  return [...new Set(run.stdout.split("\0"))].filter(path => path !== "" && existsSync(join(root, path)));
}

async function checkConsumers(root, files, candidateModule) {
  const members = new Set();
  const consumers = [];
  for (const path of files.filter(file => /\.[cm]?[jt]sx?$/u.test(file) && /^(?:apps|packages|scripts|docs\/oracles)\//u.test(file))) {
    const used = compilerApiMembers(path, readFileSync(join(root, path), "utf8"));
    if (used === undefined) continue;
    consumers.push(path);
    for (const member of used) members.add(member);
  }
  const absent = api => [...members].filter(member => api[member] === undefined).sort();
  const native = await import(pathToFileURL(candidateModule).href);
  const gates = consumerGates(consumers).map(([name, [command, ...args]]) => {
    const run = spawnSync(command, args, { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
    return { name, ok: run.status === 0 && !run.error };
  });
  return { consumers, members: members.size, missing: absent(ts), missingFromNative: absent(native.default ?? native).length, gates };
}

async function runCanary(root, { runs, note }) {
  const manifest = readJson(root, "package.json");
  const args = buildArguments(manifest);
  const pinned = checkCanaryLock(readJson(root, CANARY_ROOT + "/package.json"), readJson(root, CANARY_ROOT + "/package-lock.json"));
  const nativePackage = CANARY_ROOT + "/node_modules/typescript";
  if (!existsSync(join(root, nativePackage, "package.json"))) throw new Error("native compiler not installed; run: " + INSTALL);
  const installed = readJson(root, nativePackage + "/package.json").version;
  if (installed !== pinned) throw new Error("installed native compiler is " + installed + ", expected " + pinned + "; run: " + INSTALL);
  const compilers = { baseline: join(root, "node_modules/typescript/bin/tsc"), candidate: join(root, nativePackage, "bin/tsc") };

  const files = workingTreeFiles(root);
  const sandbox = realpathSync(mkdtempSync(join(tmpdir(), "bark-tsgo-canary-")));
  try {
    note("copying " + files.length + " files");
    for (const path of files) {
      mkdirSync(join(sandbox, dirname(path)), { recursive: true });
      cpSync(join(root, path), join(sandbox, path), { verbatimSymlinks: true });
    }
    // Copied, not linked: workspace links must resolve to the packages inside the sandbox.
    cpSync(join(root, "node_modules"), join(sandbox, "node_modules"), { recursive: true, verbatimSymlinks: true });
    const sources = new Set(walkFiles(sandbox));

    const builds = { baseline: [], candidate: [] };
    for (let run = 0; run < runs; run++) {
      // Alternate the order so neither compiler always gets the warmer file cache.
      for (const side of run % 2 ? ["candidate", "baseline"] : ["baseline", "candidate"]) {
        const build = coldBuild(sandbox, sources, compilers[side], args);
        note("run " + (run + 1) + " " + side + ": exit " + build.status + ", " + build.wallSeconds.toFixed(1) + " s");
        builds[side].push(build);
      }
    }
    const [baseline, candidate] = [builds.baseline.at(-1), builds.candidate.at(-1)];

    writeFileSync(join(sandbox, CONTROL_FILE), CONTROL_SOURCE);
    sources.add(CONTROL_FILE);
    const controlArgs = ["-b", CONTROL_PROJECT, "--pretty", "false"];
    const controls = [compilers.baseline, compilers.candidate].map(compiler => coldBuild(sandbox, sources, compiler, controlArgs));

    note("checking the compiler API consumers");
    const report = {
      baselineVersion: ts.version, candidateVersion: installed, node: process.version, cpus: availableParallelism(), runs,
      projects: [...baseline.emitted.keys()].filter(path => emitKind(path) === "tsbuildinfo").length,
      exit: { baseline: baseline.status, candidate: candidate.status },
      diagnostics: compareDiagnostics(baseline.output, candidate.output),
      control: { exit: controls.map(build => build.status), diagnostics: compareDiagnostics(controls[0].output, controls[1].output) },
      timing: { baseline: timing(builds.baseline), candidate: timing(builds.candidate) },
      emit: compareEmit(baseline.emitted, candidate.emitted),
      api: await checkConsumers(root, files, join(root, nativePackage, "lib/version.cjs")),
    };
    return { ...report, problems: problems(report) };
  } finally {
    rmSync(sandbox, { recursive: true, force: true });
  }
}

/** Every reason the canary is not at parity; an empty list is the only pass. */
export function problems({ exit, diagnostics, control, emit, api }) {
  const list = [];
  const drift = result => result.onlyBaseline.length + result.onlyCandidate.length;
  if (exit.baseline !== 0) list.push("the baseline build failed, so nothing was compared");
  if (exit.candidate !== exit.baseline) list.push("exit codes differ: " + exit.baseline + " and " + exit.candidate);
  if (drift(diagnostics) > 0) list.push(drift(diagnostics) + " diagnostics reported by one compiler only");
  // TypeScript 5 exits 1 and TypeScript 7 exits 2 for the same failed build, so only "failed" is compared.
  if (control.exit.some(status => status === 0) || control.diagnostics.baseline === 0) list.push("the seeded errors were not reported");
  if (drift(control.diagnostics) > 0) list.push(drift(control.diagnostics) + " seeded diagnostics reported by one compiler only");
  if (emit.kinds[".js"] === undefined || emit.kinds[".d.ts"] === undefined) list.push("no emitted .js or .d.ts files to compare");
  if (emit.onlyBaseline.length + emit.onlyCandidate.length > 0) list.push((emit.onlyBaseline.length + emit.onlyCandidate.length) + " files emitted by one compiler only");
  if (emit.different.length > 0) list.push(emit.different.length + " emitted files differ in more than order");
  if (api.missing.length > 0) list.push("compiler API members missing: " + api.missing.join(", "));
  if (api.gates.length === 0) list.push("no compiler API consumer gates discovered");
  for (const gate of api.gates) if (!gate.ok) list.push("compiler API gate failed: " + gate.name);
  return list;
}

export function renderReport(report) {
  const { exit, diagnostics, control, emit, api } = report;
  const time = side => side.wallSeconds.toFixed(2) + " s wall, " + (side.cpuSeconds === null ? "CPU unavailable" : side.cpuSeconds.toFixed(2) + " CPU-s");
  const diff = result => result.baseline + " and " + result.candidate + " (one compiler only: " + (result.onlyBaseline.length + result.onlyCandidate.length) + ", reworded: " + result.reworded + ")";
  return [
    "tsgo canary: typescript " + report.baselineVersion + " and " + report.candidateVersion + ", " + report.projects + " projects, "
      + report.runs + " cold run(s) each, Node " + report.node + ", " + report.cpus + " CPUs",
    "  tsc  " + time(report.timing.baseline),
    "  tsgo " + time(report.timing.candidate),
    "exit codes: " + exit.baseline + " and " + exit.candidate,
    "diagnostics: " + diff(diagnostics),
    "seeded control: " + diff(control.diagnostics) + ", exit codes " + control.exit.join(" and "),
    "emitted files:",
    ...Object.entries(emit.kinds).sort(([a], [b]) => compareText(a, b)).map(([kind, row]) => "  " + kind + ": " + row.files + (kind === "tsbuildinfo"
      ? " (compiler-private, not compared)" : ", identical " + row.identical + ", equivalent " + row.equivalent + ", different " + row.different)),
    ...emit.onlyBaseline.map(path => "  only tsc: " + path),
    ...emit.onlyCandidate.map(path => "  only tsgo: " + path),
    ...emit.equivalent.map(path => "  equivalent, not identical: " + path),
    ...emit.different.map(path => "  different: " + path),
    "compiler API: " + api.consumers.length + " importing files use " + api.members + " members; missing from " + report.baselineVersion + ": " + api.missing.length
      + ", missing from " + report.candidateVersion + ": " + api.missingFromNative,
    ...api.gates.map(gate => "  " + (gate.ok ? "ok   " : "FAIL ") + gate.name),
    ...report.problems.map(problem => "DRIFT: " + problem),
    report.problems.length === 0 ? "parity: ok" : "parity: failed",
  ].join("\n");
}

export function parseArguments(args) {
  const options = { runs: 1, json: false };
  for (let at = 0; at < args.length; at++) {
    if (args[at] === "--json") options.json = true;
    else if (args[at] === "--runs" && /^[1-5]$/u.test(args[at + 1] ?? "")) options.runs = Number(args[++at]);
    else throw new Error("usage: node scripts/" + basename(fileURLToPath(import.meta.url)) + " [--runs <1-5>] [--json]");
  }
  return options;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const options = parseArguments(process.argv.slice(2));
    const report = await runCanary(ROOT, { ...options, note: text => console.error("tsgo canary: " + text) });
    console.log(options.json ? JSON.stringify(report, null, 2) : renderReport(report));
    process.exitCode = report.problems.length === 0 ? 0 : 1;
  } catch (error) {
    console.error("tsgo canary not measured: " + error.message);
    process.exitCode = 2;
  }
}
