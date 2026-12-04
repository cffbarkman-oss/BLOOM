#!/usr/bin/env node
/** Offline source/package dependency boundary for recon and frontier workspaces. */
import { lstatSync, readFileSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";
import { trackedPaths } from "./security-scan-io.mjs";
import { DEPENDENCY_FIELDS, dependencyMap, readJson } from "./supply-chain-inventory.mjs";

const SOURCE = /\.(?:[cm]?[jt]s|[jt]sx)$/;
const PACKAGE = /^(packages|apps)\/([^/]+)(?:\/(.*))?$/;
const PUBLIC_INDEX = /^(?:src\/index\.(?:ts|js)|dist\/src\/index(?:\.d\.ts|\.js))$/;

function owner(path) {
  const match = PACKAGE.exec(path);
  if (!match) return undefined;
  const [, group, name, rest = ""] = match;
  return {
    path: group + "/" + name,
    kind: group === "apps" ? "app" : name.startsWith("frontier-") ? "frontier" : "recon",
    rest,
  };
}

function inside(root, path) {
  const name = relative(root, path);
  if (name === ".." || name.startsWith(".." + sep) || isAbsolute(name)) return undefined;
  return name.split(sep).join("/");
}

function publicEntry(manifest) {
  if (!manifest) return false;
  // Every conditional root export must remain the public index, not a private
  // file that happens to be reachable through the package's bare name.
  const isIndex = (entry) => {
    if (typeof entry === "string") return entry.startsWith("./") && PUBLIC_INDEX.test(entry.slice(2));
    if (entry === null || typeof entry !== "object") return false;
    const children = Object.values(entry);
    return children.length > 0 && children.every(isIndex);
  };
  if (manifest.exports !== undefined) {
    return isIndex(manifest.exports?.["."] ?? (
      typeof manifest.exports === "string" || !Object.keys(manifest.exports ?? {}).some(key => key.startsWith("."))
        ? manifest.exports : undefined
    ));
  }
  return isIndex(manifest.main) && (manifest.types === undefined || isIndex(manifest.types));
}

function literal(node) {
  return node && ts.isStringLiteralLike(node) ? node.text : undefined;
}

// The supported URL form covers ESM source imports expressed as a literal URL
// anchored to the importing module. Arbitrary computed imports are not evaluated.
function referenceText(node) {
  const direct = literal(node);
  if (direct !== undefined) return direct;
  if (node && ts.isPropertyAccessExpression(node) && node.name.text === "href"
      && ts.isNewExpression(node.expression)) {
    const url = node.expression;
    if (url.expression.getText() === "URL" && url.arguments?.length === 2
        && url.arguments[1].getText() === "import.meta.url") {
      const value = literal(url.arguments[0]);
      return value !== undefined && !/^(?:[a-z][a-z0-9+.-]*:|\/|\.)/i.test(value) ? "./" + value : value;
    }
  }
  return undefined;
}

export function moduleReferences(file, source) {
  const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const references = [];
  const record = (specifier, position) => {
    if (specifier !== undefined) {
      const { line } = ast.getLineAndCharacterOfPosition(position);
      references.push({ specifier, line: line + 1 });
    }
  };
  const visit = node => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      record(literal(node.moduleSpecifier), node.getStart(ast));
    } else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) {
      record(literal(node.moduleReference.expression), node.getStart(ast));
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
      record(literal(node.argument.literal), node.getStart(ast));
    } else if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword
        || ts.isIdentifier(node.expression) && node.expression.text === "require")) {
      record(referenceText(node.arguments[0]), node.getStart(ast));
    }
    ts.forEachChild(node, visit);
  };
  visit(ast);
  for (const entry of ast.referencedFiles) {
    record(/^(?:\/|\.)/.test(entry.fileName) ? entry.fileName : "./" + entry.fileName, entry.pos);
  }
  for (const entry of ast.typeReferenceDirectives) record(entry.fileName, entry.pos);
  return references;
}

function nameAndSubpath(specifier) {
  const parts = specifier.split("/");
  const count = specifier.startsWith("@") ? 2 : 1;
  return { name: parts.slice(0, count).join("/"), rest: parts.slice(count).join("/") };
}

function packageTarget(specifier, names) {
  const { name, rest } = nameAndSubpath(specifier);
  if (name.startsWith("@bark/frontier-")) return { kind: "frontier", rest };
  const workspace = names.get(name);
  return workspace && { ...workspace, rest, bare: specifier === name };
}

function pathTarget(root, absolute, names) {
  const path = inside(root, absolute);
  if (path === undefined) return undefined;
  // Direct access to a workspace through npm's installed links still has
  // the same package ownership as an import through its declared identity.
  const modules = path.lastIndexOf("node_modules/");
  if (modules === 0 || modules > 0 && path[modules - 1] === "/") {
    const target = packageTarget(path.slice(modules + "node_modules/".length), names);
    if (target) return { ...target, bare: false };
  }
  return owner(path);
}

function directTarget(root, file, specifier, names) {
  if (specifier.startsWith("file:")) {
    return pathTarget(root, fileURLToPath(specifier), names);
  }
  if (/^(?:\.{1,2}(?:\/|$)|\/)/.test(specifier)) {
    // Query/fragment suffixes on ESM paths are not part of their file names.
    return pathTarget(root, resolve(dirname(resolve(root, file)), specifier.split(/[?#]/, 1)[0]), names);
  }
  return packageTarget(specifier, names) ?? (
    /^(?:packages|apps)\//.test(specifier) ? owner(specifier) : undefined
  );
}

function violation(from, target, publicReconIndexes) {
  if (!target) return undefined;
  if (from.kind === "recon" && target.kind !== "recon") {
    return "recon cannot import frontier implementations or apps";
  }
  if (from.kind === "frontier" && target.kind === "recon") {
    if (publicReconIndexes.has(target.path) && (target.bare || PUBLIC_INDEX.test(target.rest))) return undefined;
    return "frontier must import recon through its public index";
  }
  return undefined;
}

export function checkFrontierBoundary(root, paths) {
  const names = new Map();
  const manifests = new Map();
  for (const path of paths) {
    const location = owner(path);
    if (!location || location.rest !== "package.json") continue;
    const manifest = readJson(root, path);
    if (typeof manifest.name !== "string" || !manifest.name || names.has(manifest.name)) {
      throw new Error(path + ": missing or duplicate workspace package identity");
    }
    names.set(manifest.name, location);
    manifests.set(location.path, manifest);
  }

  const pathSet = new Set(paths);
  const publicReconIndexes = new Set(
    [...manifests].filter(([path, manifest]) => publicEntry(manifest) && pathSet.has(path + "/src/index.ts"))
      .map(([path]) => path),
  );

  // Honour normal TypeScript module resolution as well as explicit paths.
  // This covers configured path aliases and package-local imports without
  // loading or executing code from either side of the boundary.
  const optionsCache = new Map();
  const defaults = { module: ts.ModuleKind.NodeNext, moduleResolution: ts.ModuleResolutionKind.NodeNext };
  function optionsFor(directory) {
    const found = ts.findConfigFile(directory, ts.sys.fileExists);
    const config = found && inside(root, found) !== undefined ? found : undefined;
    if (optionsCache.has(config)) return optionsCache.get(config);
    let options = defaults;
    if (config) {
      const result = ts.readConfigFile(config, ts.sys.readFile);
      if (result.error) throw new Error(relative(root, config) + ": cannot read TypeScript configuration");
      options = ts.parseJsonConfigFileContent(result.config, ts.sys, dirname(config)).options;
    }
    const context = { options, cache: ts.createModuleResolutionCache(root, path => path, options) };
    optionsCache.set(config, context);
    return context;
  }

  const failures = [];
  for (const path of [...new Set(paths)].sort()) {
    const from = owner(path);
    if (!from || from.kind === "app") continue;
    if (from.rest === "package.json") {
      const manifest = manifests.get(from.path);
      for (const field of DEPENDENCY_FIELDS) {
        for (const dependency of Object.keys(dependencyMap(manifest, field, path)).sort()) {
          const target = packageTarget(dependency, names);
          // Dependency declarations are not import subpaths; check only the
          // forbidden recon-to-implementation direction here.
          if (from.kind === "recon" && target && target.kind !== "recon") {
            failures.push(path + " " + field + ": " + dependency + ": recon cannot depend on frontier implementations or apps");
          }
        }
      }
      continue;
    }
    if (!SOURCE.test(path)) continue;
    const absolute = resolve(root, path);
    if (!lstatSync(absolute).isFile()) throw new Error(path + ": expected regular source file");
    for (const { specifier, line } of moduleReferences(path, readFileSync(absolute, "utf8"))) {
      const target = directTarget(root, path, specifier, names);
      let reason = violation(from, target, publicReconIndexes);
      if (!reason && !specifier.startsWith("file:")) {
        const { options, cache } = optionsFor(dirname(absolute));
        const resolved = ts.resolveModuleName(specifier, absolute, options, ts.sys, cache, undefined, ts.ModuleKind.ESNext).resolvedModule;
        if (resolved) reason = violation(from, pathTarget(root, resolved.resolvedFileName, names), publicReconIndexes);
      }
      if (reason) failures.push(path + ":" + line + ": " + specifier + ": " + reason);
    }
  }
  return failures;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.argv.length !== 2 && !(process.argv.length === 3 && process.argv[2] === "--check")) {
      throw new Error("usage: node scripts/check-frontier-boundary.mjs [--check]");
    }
    const failures = checkFrontierBoundary(process.cwd(), trackedPaths());
    if (failures.length) throw new Error(failures.join("\n"));
    console.log("frontier package boundaries: ok");
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
