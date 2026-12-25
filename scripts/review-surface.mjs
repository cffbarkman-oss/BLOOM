#!/usr/bin/env node
/** Offline source inventory for the F13 review; never imports providers or reads live configuration. */
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { createRequire } from "node:module";
// Loaded with require: an ESM import first scans all of typescript.js for its exports (tcw-script-gates).
const ts = createRequire(import.meta.url)("typescript");

const TEST = /(?:\/test\/|\.test\.[cm]?[jt]s$)/;
const SOURCE = /\.[cm]?[jt]s$/;
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
const UPPER_ENV = /^[A-Z][A-Z0-9_]*$/;
const fsOperations = new Set([
  "appendFile", "appendFileSync", "writeFile", "writeFileSync", "write", "writeSync",
  "writev", "writevSync", "createWriteStream", "mkdir", "mkdirSync", "mkdtemp", "mkdtempSync",
  "rename", "renameSync", "copyFile", "copyFileSync", "cp", "cpSync", "link", "linkSync",
  "symlink", "symlinkSync", "open", "openSync", "unlink", "unlinkSync", "rm", "rmSync",
  "rmdir", "rmdirSync", "truncate", "truncateSync", "ftruncate", "ftruncateSync",
  "chmod", "chmodSync", "fsync", "fsyncSync",
]);
const twoPaths = /^(?:rename|copyFile|cp|link|symlink)(?:Sync)?$/;
const networkOperation = /^(?:#?fetch(?:Impl|er)?|WebSocket|createHttpServer|createServer|listen)$/;
const parserName = /^(?:parse|decode|deserialize|validate|assertValid|readJson|readJSON|readBody|sanitize|normalize|matchRoute|encode|scan)[A-Z_]|^(?:parse|decode|deserialize|validate|sanitize|normalize|matchRoute|encode|scan)$/;
const parserPrimitive = /^(?:JSON\.parse|JSON\.stringify|Buffer\.from|Buffer\.alloc|Number\.parseInt|Number\.parseFloat|parseInt|parseFloat|BigInt|URL|URLSearchParams|TextDecoder|TextEncoder|deserialize|\.json|\.text|\.arrayBuffer|\.decode)$/;

function keyOf(node) {
  return node && (ts.isIdentifier(node) || ts.isStringLiteralLike(node) || ts.isPrivateIdentifier(node)) ? node.text : undefined;
}

function access(node) {
  if (ts.isPropertyAccessExpression(node)) return { object: node.expression, key: keyOf(node.name) };
  if (ts.isElementAccessExpression(node)) return {
    object: node.expression,
    key: ts.isStringLiteralLike(node.argumentExpression) ? node.argumentExpression.text : undefined,
    computed: node.argumentExpression,
  };
}

function processEnv(node) {
  const property = access(node);
  return property?.key === "env" && ts.isIdentifier(property.object) && property.object.text === "process";
}

function visit(node, action) {
  action(node);
  ts.forEachChild(node, child => visit(child, action));
}

function containsEnv(node, aliases) {
  if (!node) return false;
  if (processEnv(node) || (ts.isIdentifier(node) && aliases.has(node.text))) return true;
  if (ts.isBinaryExpression(node) && [ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken].includes(node.operatorToken.kind)) {
    return containsEnv(node.left, aliases) || containsEnv(node.right, aliases);
  }
  if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isNonNullExpression(node)) return containsEnv(node.expression, aliases);
  return false;
}

function compact(node, sf) {
  return node?.getText(sf).replace(/\s+/g, " ") ?? "(implicit)";
}

function sourceLabel(sf, node) {
  return sf.fileName + ":" + (sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1);
}

function record(map, key, value) {
  if (!map.has(key)) map.set(key, new Set());
  map.get(key).add(value);
}

/** Pure extraction, including prospective files in the working tree. Dynamic runtime
 * environment reads must be represented by finite literal keys (or rejected). The one
 * injected flag helper is resolved at local call sites, not silently ignored. */
export function inspectSource(file, source) {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const env = new Map(), writes = new Set(), paths = new Set(), network = new Set(), hosts = new Set(), parsers = new Set();
  const aliases = new Set();
  const constants = new Map();
  const fsNames = new Map(), fsNamespaces = new Set();
  const unresolved = [];
  const test = TEST.test(file);
  let grew;
  do {
    grew = false;
    visit(sf, node => {
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer && ts.isStringLiteralLike(node.initializer)
          && ts.isVariableDeclarationList(node.parent) && (node.parent.flags & ts.NodeFlags.Const)) {
        // Resolve an ordinary named constant; ambiguous same-file names remain unresolved.
        const key = node.name.text;
        if (!constants.has(key)) constants.set(key, node.initializer.text);
        else if (constants.get(key) !== node.initializer.text) constants.set(key, null);
      }
      if ((ts.isVariableDeclaration(node) || ts.isParameter(node)) && ts.isIdentifier(node.name)
          && (containsEnv(node.initializer, aliases) || node.type?.getText(sf) === "NodeJS.ProcessEnv") && !aliases.has(node.name.text)) {
        aliases.add(node.name.text);
        grew = true;
      }
      if ((ts.isVariableDeclaration(node) || ts.isParameter(node)) && ts.isObjectBindingPattern(node.name)
          && node.initializer && ts.isIdentifier(node.initializer) && node.initializer.text === "process") {
        for (const item of node.name.elements) {
          if (keyOf(item.propertyName ?? item.name) === "env" && ts.isIdentifier(item.name) && !aliases.has(item.name.text)) {
            aliases.add(item.name.text);
            grew = true;
          }
        }
      }
      if (ts.isImportDeclaration(node) && ts.isStringLiteralLike(node.moduleSpecifier)
          && /^(?:node:)?fs(?:\/promises)?$/.test(node.moduleSpecifier.text)) {
        const bindings = node.importClause?.namedBindings;
        if (bindings && ts.isNamespaceImport(bindings)) fsNamespaces.add(bindings.name.text);
        if (node.importClause?.name) fsNamespaces.add(node.importClause.name.text);
        if (bindings && ts.isNamedImports(bindings)) {
          for (const item of bindings.elements) {
            const name = (item.propertyName ?? item.name).text;
            if (fsOperations.has(name)) fsNames.set(item.name.text, name);
          }
        }
      }
    });
  } while (grew);
  const addEnv = (name, node) => {
    if (ENV_NAME.test(name)) record(env, name, sourceLabel(sf, node));
  };
  visit(sf, node => {
    const prop = access(node);
    const explicitEnv = prop && (processEnv(prop.object) || (ts.isIdentifier(prop.object) && aliases.has(prop.object.text)));
    const injectedEnv = prop && ts.isIdentifier(prop.object) && prop.object.text === "env" && (prop.key === undefined || UPPER_ENV.test(prop.key));
    if (explicitEnv || injectedEnv) {
      const name = prop.key ?? (ts.isIdentifier(prop.computed) ? constants.get(prop.computed.text) : undefined);
      if (name !== undefined && name !== null) addEnv(name, node);
      else if (file === "packages/projection/src/sources/rpc.ts" && compact(node, sf) === "env[name]") {
        // The local flag(env, name) helper below is checked at every call site.
      } else if (!test) unresolved.push(sourceLabel(sf, node));
      // Test harnesses also iterate over fixture override keys; no runtime reader is inferred.
    }
    if (ts.isObjectLiteralExpression(node) && node.properties.some(item => ts.isSpreadAssignment(item) && containsEnv(item.expression, aliases))) {
      for (const item of node.properties) {
        if (ts.isPropertyAssignment(item) && UPPER_ENV.test(keyOf(item.name) ?? "")) addEnv(keyOf(item.name), item);
      }
    }
    if ((ts.isVariableDeclaration(node) || ts.isParameter(node)) && ts.isObjectBindingPattern(node.name)
        && containsEnv(node.initializer, aliases)) {
      for (const binding of node.name.elements) {
        if (!binding.dotDotDotToken) {
          const name = keyOf(binding.propertyName ?? binding.name);
          if (name === undefined && !test) unresolved.push(sourceLabel(sf, binding));
          else if (name !== undefined) addEnv(name, binding);
        }
      }
    }
    if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
      const name = keyOf(node.expression) ?? access(node.expression)?.key;
      const args = node.arguments ?? [];
      if (file === "packages/projection/src/sources/rpc.ts" && name === "flag") {
        if (args[1] && ts.isStringLiteralLike(args[1])) addEnv(args[1].text, node);
        else unresolved.push(sourceLabel(sf, node));
      }
      const ns = access(node.expression);
      const fsName = ts.isIdentifier(node.expression) ? fsNames.get(node.expression.text)
        : ns && ts.isIdentifier(ns.object) && fsNamespaces.has(ns.object.text) && fsOperations.has(name) ? name : undefined;
      if (fsName) {
        // Keep path/descriptor expressions, never the bytes written. Both sides of rename/copy/link matter.
        const operands = args.slice(0, twoPaths.test(fsName) ? 2 : 1).map(arg => compact(arg, sf));
        if (fsName === "open" || fsName === "openSync") operands.push("flags: " + compact(args[1], sf));
        writes.add(fsName + "(" + operands.join(", ") + ")");
      }
      if (networkOperation.test(name ?? "")) {
        const target = args[0];
        // Never emit arbitrary callbacks, URL paths/query strings or configuration object values.
        const expression = target && (ts.isIdentifier(target) || ts.isPropertyAccessExpression(target) || ts.isNumericLiteral(target))
          ? compact(target, sf) : name === "createHttpServer" || name === "createServer" ? "(handler/options)" : "(constructed or configured)";
        const bind = name === "listen" && args[1] && ts.isStringLiteralLike(args[1]) ? ", bind: " + args[1].text : "";
        network.add(name + "(" + expression + bind + ")");
      }
      const qualified = compact(node.expression, sf);
      if (parserPrimitive.test(qualified) || parserPrimitive.test("." + name) || parserPrimitive.test(name ?? "")) parsers.add(qualified.includes(".") && !/^(?:JSON|Buffer|Number)\./.test(qualified) ? "." + name : qualified);
    }
    if (ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node) || ts.isVariableDeclaration(node)) {
      const name = keyOf(node.name);
      if (name && parserName.test(name) && (!ts.isVariableDeclaration(node) || (node.initializer && (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer))))) parsers.add(name);
    }
    if (ts.isStringLiteralLike(node)) {
      // Static path candidates include defaults/sidecars used by wrapper stores.
      // Restrict to path-shaped literals, never arbitrary record content.
      if (/^(?:[.\w-]+\/)*[.\w-]+\.(?:jsonl?|bin|csv|txt|html|svg|md|sql|ndjson|lock|xml|tgz)$/.test(node.text)
          || /^(?:\.bark-data|docs|data|config)$/.test(node.text)) paths.add(node.text);
      // A handful of endpoint policies declare bare domains instead of URL literals.
      // Keep them distinct from destinations: some are denied hosts or chain hints.
      if (["scripts/source-probe.mjs", "scripts/record-rpc.mjs", "packages/projection/src/sources/rpc.ts"].includes(file)
          && /^(?:(?:[a-z0-9-]+\.)+[a-z]{2,}|localhost|127\.0\.0\.1|\[::1\])$/.test(node.text)
          && !paths.has(node.text)) hosts.add("host policy · " + node.text);
      // Only literal authorities, never query strings, credentials or runtime URL values.
      for (const match of node.text.matchAll(/\b(https?|wss?):\/\/([A-Za-z0-9.-]+)(?::([0-9]+))?/g)) {
        if (match[2] !== ".") hosts.add(match[1] + " · " + match[2] + (match[3] ? ":" + match[3] : ""));
      }
    }
  });
  if (unresolved.length) throw new Error("unresolved environment key; declare finite source keys: " + unresolved.join(", "));
  return { env, writes, paths, network, hosts, parsers };
}

function walk(root, base) {
  const dirs = new Set(["node_modules", "dist", ".git"]);
  return readdirSync(join(root, base), { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)).flatMap(entry => {
    const file = base + "/" + entry.name;
    if (entry.isDirectory() && !dirs.has(entry.name)) return walk(root, file);
    return entry.isFile() ? [file] : [];
  });
}
const sort = values => [...values].sort();
const code = value => "`" + String(value).replaceAll("`", "&#96;").replaceAll("|", "&#124;").replace(/\r?\n/g, " ") + "`";
const cells = values => sort(values).map(code).join(", ");
const link = file => "[" + file + "](../../" + file + ")";

export function renderSurface({ routes, commands, manifests, files, workflow, optionalWorkflow = "" }) {
  const env = new Map(), writeRows = [], pathRows = [], networkRows = [], hostRows = [], parseRows = [];
  for (const [file, source] of files) {
    if (!SOURCE.test(file)) continue;
    const result = inspectSource(file, source);
    for (const [key, refs] of result.env) for (const ref of refs) record(env, key, ref);
    if (TEST.test(file)) continue;
    for (const [list, values] of [[writeRows, result.writes], [pathRows, result.paths], [networkRows, result.network], [hostRows, result.hosts], [parseRows, result.parsers]]) {
      if (values.size) list.push("| " + link(file) + " | " + cells(values) + " |");
    }
  }
  for (const [path, source] of [[".github/workflows/ci.yml", workflow], [".github/workflows/ci-optional.yml", optionalWorkflow]]) {
    for (const match of source.matchAll(/^\s{10}([A-Z][A-Z0-9_]*):/gm)) record(env, match[1], path + " (environment declaration)");
  }
  const out = [
    "# F13 attack-surface inventory", "",
    "Generated by `node scripts/review-surface.mjs` after build. The offline check compares the entire rendered",
    "inventory byte for byte, including every method/path in the compiled API registry and statically",
    "identified environment name, and requires environment purpose entries in docs/env.md. A new entry",
    "requires regeneration and review, not a new runtime capability.",
    "This is a defensive inventory of declared surfaces, not a list of reachable services on a deployment,",
    "a vulnerability verdict, or permission to exercise any effect. See [threat model](threat-model.md),",
    "[known gaps](known-gaps.md) and the [frontier seams](frontier-seams.md).", "",
    "Scope: checked-out package source and contract-kit code, root scripts, manifests and CI; compiled output,",
    "dependencies and unrelated working-directory data are not scanned. Test source contributes environment",
    "names; tests and test-only scripts are not enumerated as deployed I/O. No environment values, secret",
    "files, actual databases, provider data or user records are read. Dynamic inputs and injected ports",
    "remain unknown until a deployment is independently reviewed.", "",
    "## HTTP routes (" + routes.length + ")", "",
    "Source: [API registry](../../packages/api/src/routes.ts), dispatched through [server](../../packages/server/src/server.ts)",
    "and its scoped handlers. [Route reference](../routes.md), [OpenAPI](../openapi.json) and",
    "[surface metadata](../surfaces.json) cover grants, limits, media, configuration and explicit denials.",
    "Auth column is the declared mode; host-bound grants and configured services are additional requirements.",
    "Presence in the table does not mean a handler performs an effect. Unknown methods/paths are not new routes.", "",
    "| Method | Path | Declared auth | Declared scope (if any) |",
    "| --- | --- | --- | --- |",
  ];
  for (const route of routes) {
    const scopes = Object.entries(route).filter(([key]) => key.endsWith("Scope")).map(([key, value]) => key + ": " + value);
    out.push("| " + route.method + " | " + code(route.path) + " | " + route.auth + " | " + (scopes.length ? cells(scopes) : "—") + " |");
  }
  out.push("", "## CLI commands (" + commands.length + ")", "",
    "Source: [command registry](../commands.json), itself checked against the CLI usage/dispatch source",
    "by `scripts/commands-doc.mjs --check`. [Command reference](../commands.md) records flags, exit and",
    "JSON contracts. [Serve flags](../serve-flags.md) are separately gate-checked. Local operator authority",
    "and explicit provider/file arguments are separate from HTTP authorization.", "",
    "| Command | Declared description |", "| --- | --- |");
  for (const command of commands) out.push("| " + code(command.name) + " | " + command.summary.replaceAll("|", "&#124;") + " |");
  out.push("", "## Scripts and executable entry points", "",
    "Manifest script names and CLI binaries, plus every root script source file (including gate helpers and",
    "script selftests). Presence is not authorization to run manual/live/financial tooling. CI runs the",
    "[verification manifest](../verification.md); manual network and protected paths are not qualified here.", "",
    "| Manifest | Scripts | Binaries |", "| --- | --- | --- |");
  for (const [file, manifest] of manifests) {
    if (manifest.scripts || manifest.bin) out.push("| " + link(file) + " | " + cells(Object.keys(manifest.scripts ?? {})) + " | " + cells(typeof manifest.bin === "string" ? [manifest.name] : Object.keys(manifest.bin ?? {})) + " |");
  }
  out.push("", ...files.filter(([file]) => file.startsWith("scripts/")).map(([file]) => "- " + link(file)),
    "", "CI workflow: [ci.yml](../../.github/workflows/ci.yml).",
    "", "## Environment variable names (" + env.size + ")", "",
    "Static dot/bracket access, destructuring, local env aliases and the projection flag helper's finite",
    "literal calls are inventoried, as are explicit names in env overrides. Direct and injected env reads",
    "are included; forwarding an entire environment to a child does not establish its reads. Test-only dynamic fixture overrides",
    "are not a runtime configuration interface. Unresolved computed runtime env keys fail extraction.",
    "See [environment contract](../env.md) and [.env.example](../../.env.example) for defaults and blank placeholders.", "",
    "| Name | Source sites |", "| --- | --- |");
  for (const key of sort(env.keys())) out.push("| " + code(key) + " | " + cells(env.get(key)) + " |");
  out.push("", "## Filesystem effects", "",
    "Direct filesystem calls (including opens, temporary directories, copies, renames, removals and writes",
    "via descriptors). The expressions below are source-level path origins, not resolved runtime locations;",
    "a path parameter, file descriptor or host directory is deliberately left symbolic. Only path/descriptor",
    "arguments are shown, not record contents. Indirect writers are covered through their sink sites; SQL",
    "and injected repositories may persist to host-selected databases, not known local filenames.",
    "See [persistence](../persistence.md), [privacy inventory](../privacy-data-map.md), [replay](../runbooks/replay.md)",
    "and [store contracts](../store-index.md). Compiler, npm and Git have host-selected build/cache metadata",
    "outputs; the script inventory is not a trace of external process internals.", "",
    "| Source | Path, directory or descriptor expression |", "| --- | --- |", ...writeRows,
    "", "Static filenames/path components from source (including read-only inputs and defaults passed to",
    "wrapper stores, not all written; correlate with sink expressions above):", "",
    "| Source | Literal path candidates |", "| --- | --- |", ...pathRows,
    "", "SQL schema/migration files (logical persistence surfaces, not evidence of deployment):", "",
    ...files.filter(([file]) => file.endsWith(".sql")).map(([file]) => "- " + link(file)),
    "", "## Network destinations and transport boundaries", "",
    "Literal authorities and bare endpoint-policy host labels are recorded without URL paths, queries or",
    "credentials. A policy label can be an exclusion or a chain hint, not an admitted destination. Some are schema",
    "identifiers, preview links or fixtures rather than outbound requests. Transport sites independently",
    "identify dynamic destinations. RPC, websocket, provider and API-client URLs may come from constructor",
    "options, CLI flags or environment; notification/channel adapters and other injected ports receive",
    "host-selected endpoints. Legacy alert requests include Discord's discord.com and discordapp.com",
    "URL spelling checks and Telegram's preview authority; see [network channels](../../packages/alerts/src/network-channels.ts).",
    "The actual destinations, DNS, TLS and proxy policies of an installation",
    "are unknown. See [provider contracts](../providers.md), [RPC](../rpc-client.md), [alerts](../alerts-delivery.md),",
    "[read ingestion](../projection.md), [source probe policy](../../scripts/source-probe.mjs) for the manually",
    "reviewed bibliography host set, and [supply chain](../sbom.md) for npm archive sources.",
    "The aggregate tests do not qualify live providers, relays or transaction submission.", "",
    "| Source | Literal authority or host policy (may be inert) |", "| --- | --- |", ...hostRows,
    "", "| Source | Transport call / destination expression |", "| --- | --- |", ...networkRows,
    "", "## Parser and serialization review index", "",
    "Named parsing, decoding, validation, normalization, sanitization, matching, scanning and encoding",
    "functions, and common platform wire/number/text/JSON primitives, are extracted from the TypeScript/JS",
    "AST. Files under API wire schemas are also explicit parser contracts (schema combinators need not",
    "have a parse-like name). This is a lexical discovery index, not proof that every arbitrary function",
    "consuming untrusted data validates it. Review the referenced modules and the data-flow boundaries;", 
    "native Node parsers, injected host code, SQL engines and dependencies are outside this static index.", "",
    "| Source | Parser/serializer symbols and primitives |", "| --- | --- |", ...parseRows,
    "", "API wire and schema files:", "",
    ...files.filter(([file]) => /^packages\/api\/src\/(?:wire[^/]*\.ts|views\/.*\.ts)$/.test(file)).map(([file]) => "- " + link(file)),
    "");
  return out.join("\n");
}

export function checkSurface(actual, expected) {
  if (actual !== expected) throw new Error("docs/review/attack-surface.md is stale or missing; regenerate with node scripts/review-surface.mjs and review the diff");
}

async function main() {
  const root = process.cwd();
  const args = process.argv.slice(2);
  if (args.length > 1 || (args.length && args[0] !== "--check")) throw new Error("usage: node scripts/review-surface.mjs [--check]");
  const { ROUTES } = await import(pathToFileURL(join(root, "packages/api/dist/src/routes.js")).href);
  const files = [...walk(root, "packages"), ...walk(root, "scripts")]
    .filter(file => SOURCE.test(file) || file.endsWith(".sql") || file.endsWith("/package.json")).sort();
  const json = file => JSON.parse(readFileSync(join(root, file), "utf8"));
  const manifests = ["package.json", ...files.filter(file => /^packages\/[^/]+\/package.json$/.test(file))].map(file => [file, json(file)]);
  const rendered = renderSurface({
    routes: ROUTES, commands: json("docs/commands.json").commands, manifests,
    files: files.map(file => [file, readFileSync(join(root, file), "utf8")]),
    workflow: readFileSync(join(root, ".github/workflows/ci.yml"), "utf8"),
    optionalWorkflow: readFileSync(join(root, ".github/workflows/ci-optional.yml"), "utf8"),
  });
  const path = join(root, "docs/review/attack-surface.md");
  const environment = rendered.split("\n## Environment variable names (")[1].split("\n## Filesystem effects")[0];
  const documented = readFileSync(join(root, "docs/env.md"), "utf8");
  for (const [, name] of environment.matchAll(/^\| `([A-Za-z_][A-Za-z0-9_]*)` \|/gm)) {
    if (!documented.includes("| `" + name + "` |")) throw new Error("docs/env.md has no purpose/unset entry for " + name);
  }
  if (args.includes("--check")) checkSurface(readFileSync(path, "utf8"), rendered);
  else writeFileSync(path, rendered);
  console.log("review surface " + (args.includes("--check") ? "ok" : "written") + ": " + ROUTES.length + " registered routes");
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
