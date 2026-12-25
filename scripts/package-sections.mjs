/** Source-only package README rendering for scripts/index.mjs. Never import package code. */
import { readFileSync } from "node:fs";
import { join, posix } from "node:path";
import ts from "typescript";

// The registry is itself generated and checked against the source tree by frontier-todos.mjs.
// Preserve its grouping, titles and design links rather than maintaining a second list of F-items.
// Rows are keyed by file and symbol: `| [file](../file) | symbol | [Fn: title](design) | questions |`.
const ROW = /^\| \[([^\]]+)\]\(\.\.\/([^)]+)\) \| [^|]+ \| \[(F\d+): ([^\]]+)\]\(([^)]+)\) \| [^|]+ \|$/;
// The older line-keyed form, `| [file:N](../file#LN) | [Fn: title](design) | questions |` under a
// `**N markers**` total, is still read so older fixtures parse; frontier-todos.mjs no longer writes it.
const LEGACY_ROW = /^\| \[(.+):(\d+)\]\(\.\.\/(.+)#L(\d+)\) \| \[(F\d+): ([^\]]+)\]\(([^)]+)\) \| [^|]+ \|$/;

function registryRow(line) {
  const current = ROW.exec(line);
  if (current && current[1] === current[2]) {
    const [, file, , item, title, design] = current;
    return { file, item, title, design, legacy: false };
  }
  const legacy = LEGACY_ROW.exec(line);
  if (legacy && legacy[1] === legacy[3] && legacy[2] === legacy[4]) {
    const [, file, , , , item, title, design] = legacy;
    return { file, item, title, design, legacy: true };
  }
  throw new Error("malformed frontier registry row");
}

export function packageFrontiers(registry) {
  const declared = registry.match(/^\*\*(\d+) markers\*\*/m);
  const packages = new Map();
  let count = 0;
  let legacy = false;
  for (const line of registry.split(/\r?\n/).filter(line => line.startsWith("| ["))) {
    const row = registryRow(line);
    legacy ||= row.legacy;
    count += 1;
    const { file, item, title, design } = row;
    const dir = /^packages\/([^/]+)\//.exec(file)?.[1];
    if (!dir) continue; // script markers have no owning workspace
    const items = packages.get(dir) ?? new Map();
    const existing = items.get(item);
    if (existing && (existing.title !== title || existing.design !== design)) {
      throw new Error(`inconsistent ${item} registry metadata`);
    }
    items.set(item, { title, design, count: (existing?.count ?? 0) + 1 });
    packages.set(dir, items);
  }
  if (legacy && !declared) throw new Error("frontier registry marker count missing");
  if (declared && count !== Number(declared[1])) throw new Error("frontier registry marker count does not match rows");
  return packages;
}

function sourcePath(target, subpath) {
  // Development-only contract kits deliberately live outside src/. Permit only
  // their explicit subpath and canonical entry; other entrypoints retain the
  // existing source-tree restriction.
  if (subpath === "./test-kit" && /^\.\/dist\/test-kit\/index\.(?:js|d\.ts)$/.test(target)) {
    return "test-kit/index.ts";
  }
  if (!/^\.\/dist\/src\/.+\.(?:js|d\.ts)$/.test(target) || posix.normalize(target.slice(2)) !== target.slice(2)) {
    throw new Error(`unsupported public entrypoint: ${target}`);
  }
  return target.slice("./dist/".length).replace(/\.(?:js|d\.ts)$/, ".ts");
}

function bindingNames(binding) {
  if (ts.isIdentifier(binding)) return [binding.text];
  return binding.elements.flatMap(element => ts.isBindingElement(element) ? bindingNames(element.name) : []);
}

function localModule(file, specifier) {
  if (!specifier.startsWith(".")) return undefined;
  const target = posix.normalize(posix.join(posix.dirname(file), specifier.replace(/\.js$/, ".ts")));
  if (!target.startsWith("src/") || !target.endsWith(".ts")) throw new Error(`unsupported re-export: ${file} -> ${specifier}`);
  return target;
}

// Parsed export lists keyed by package dir, file and its exact text. The result depends only on
// those three, so a file whose bytes are unchanged is parsed once per process instead of once per
// entrypoint and wildcard hop (tcw-unit-tests: one index run re-parsed the same sources many times).
// The file is still read on every call, failures are never memoised, and callers get fresh copies.
const exportsMemo = new Map();

function copyExports({ names, reexports }) {
  return { names: [...names], reexports: reexports.map(entry => ({ ...entry, selected: entry.selected && [...entry.selected] })) };
}

// Extract syntax rather than loading runtime code or relying on stale compiled declarations.
// Named re-exports preserve the exported alias; wildcard re-exports link to their source.
function readExports(root, dir, file) {
  const text = readFileSync(join(root, dir, file), "utf8");
  const key = dir + "\0" + file + "\0" + text;
  const known = exportsMemo.get(key);
  if (known !== undefined) return copyExports(known);
  const result = parseExports(dir, file, text);
  exportsMemo.set(key, copyExports(result));
  return result;
}

function parseExports(dir, file, text) {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  if (source.parseDiagnostics.length) throw new Error(`cannot parse ${dir}/${file}`);
  const names = new Set();
  const reexports = [];
  for (const statement of source.statements) {
    if (ts.isExportDeclaration(statement)) {
      const clause = statement.exportClause;
      const selected = clause === undefined ? undefined : ts.isNamedExports(clause) ? clause.elements.map(element => element.name.text) : [clause.name.text];
      if (statement.moduleSpecifier) {
        if (!ts.isStringLiteralLike(statement.moduleSpecifier)) throw new Error(`unsupported re-export in ${dir}/${file}`);
        const specifier = statement.moduleSpecifier.text;
        reexports.push({ specifier, file: localModule(file, specifier), selected, typeOnly: statement.isTypeOnly });
      } else {
        for (const name of selected ?? []) names.add(name);
      }
      continue;
    }
    if (ts.isExportAssignment(statement)) {
      names.add("default");
      continue;
    }
    const mods = statement.modifiers;
    if (!mods?.some(modifier => modifier.kind === ts.SyntaxKind.ExportKeyword)) continue;
    if (mods.some(modifier => modifier.kind === ts.SyntaxKind.DefaultKeyword)) names.add("default");
    else if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) for (const name of bindingNames(declaration.name)) names.add(name);
    } else if (statement.name && ts.isIdentifier(statement.name)) names.add(statement.name.text);
    else throw new Error(`unsupported exported declaration in ${dir}/${file}`);
  }
  return { names: [...names].sort(), reexports };
}

function collectNames(root, dir, file, seen = new Set()) {
  if (seen.has(file)) return [];
  seen.add(file);
  const { names, reexports } = readExports(root, dir, file);
  const exported = new Set(names);
  for (const reexport of reexports) {
    if (reexport.selected !== undefined) for (const name of reexport.selected) exported.add(name);
    else if (reexport.file) {
      for (const name of collectNames(root, dir, reexport.file, seen)) if (name !== "default") exported.add(name);
    } else {
      // An external wildcard cannot be resolved from this package's source.
      // Do not silently publish a partial set of names as exhaustive.
      throw new Error(`unsupported external wildcard re-export in ${dir}/${file}`);
    }
  }
  return [...exported].sort();
}

const symbols = names => names.map(name => `\`${name}\``).join(", ");
const sourceLink = (dir, file) => `[${file}](../${dir}/${file})`;

function renderEntrypoint(root, dir, name, file) {
  const { names, reexports } = readExports(root, dir, file);
  const lines = [`- \`${name}\` (${sourceLink(dir, file)})`];
  if (names.length) lines.push(`  - Declared: ${symbols(names)}.`);
  for (const reexport of reexports) {
    const label = reexport.file ? sourceLink(dir, reexport.file) : `\`${reexport.specifier}\``;
    if (reexport.file) readFileSync(join(root, dir, reexport.file), "utf8"); // all source links must exist, even for named re-exports
    const names = reexport.selected ?? (reexport.file ? collectNames(root, dir, reexport.file).filter(name => name !== "default") : undefined);
    lines.push(`  - ${reexport.typeOnly ? "Types only from " : "From "}${label}: ${names === undefined ? "all exports" : symbols([...names].sort()) || "no named exports"}.`);
  }
  return lines;
}

export function renderPackageSections(root, rows, registry) {
  const frontiers = packageFrontiers(registry);
  const lines = [
    "## Package READMEs",
    "",
    "The sections below cover every workspace, including the wave-1 and wave-2 additions and",
    "existing packages extended by either wave. Public API names (including types) come from the",
    "manifest entrypoints and their source exports; they describe the interface, not permission to",
    "call a financial-effect path. The status fields describe the verified local checkout: tests",
    "passing excludes TODO tests and requires the test gates to pass. The index generator itself",
    "does not run tests or establish independent review or production readiness. Frontier items are",
    "grouped from the [frontier TODO registry](frontier-todos.md), including its test markers; no",
    "direct markers is not clearance, including for packages with frontier-bearing dependencies.",
    "",
  ];
  for (const row of rows) {
    const manifest = row.manifest;
    const path = row.path ?? "packages/" + row.dir;
    lines.push(`### ${row.name}`, "", `**Purpose:** ${row.description}`, "",
      `**Status:** code written${row.tests > 0 ? "; tests passing" : ""}`, "", "**Public API:**", "");
    if (manifest.exports) {
      for (const [subpath, entry] of Object.entries(manifest.exports).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)) {
        if (subpath !== "." && !/^\.\/[a-zA-Z0-9/-]+$/.test(subpath)) throw new Error(`unsupported export subpath: ${row.name} ${subpath}`);
        const file = sourcePath(entry.types, subpath);
        if (file !== sourcePath(entry.default, subpath)) throw new Error(`type and runtime entrypoints diverge for ${row.name} ${subpath}`);
        lines.push(...renderEntrypoint(root, path, subpath === "." ? row.name : row.name + subpath.slice(1), file));
      }
    } else if (manifest.bin) {
      for (const [command, target] of Object.entries(manifest.bin)) {
        const file = sourcePath(target);
        readFileSync(join(root, path, file), "utf8");
        lines.push(`- Executable \`${command}\` (${sourceLink(path, file)}); see the [command reference](commands.md).`);
      }
    } else {
      lines.push(...renderEntrypoint(root, path, row.name, sourcePath(manifest.main)));
    }
    const items = [...(frontiers.get(row.dir) ?? [])].sort(([a], [b]) => Number(a.slice(1)) - Number(b.slice(1)));
    lines.push("", "**Frontier stubs / TODOs:** " + (items.length ? items.map(([id, item]) => `[${id}: ${item.title}](${item.design}) (${item.count} ${item.count === 1 ? "marker" : "markers"})`).join("; ") + "." : "No direct registered markers."), "");
  }
  return lines;
}
