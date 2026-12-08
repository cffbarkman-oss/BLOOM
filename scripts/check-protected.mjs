#!/usr/bin/env node
/**
 * Offline integrity gate for the reviewed source boundaries in protected-regions.json.
 * A region hash normalizes CRLF to LF only; no token/comment/whitespace rewriting.
 * Selectors must resolve uniquely. Package protections include every nonignored path
 * reported by read-only Git (including prospective untracked files).
 *
 * Do not regenerate the baseline to accept a change. Record its exact new digest,
 * commit and reason in protected-changes.md; it remains pending frontier review.
 */
import { createHash } from "node:crypto";
import { lstatSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import ts from "typescript";
import { readGitFile, registerGit, resolveSelfRow } from "./register-self-row.mjs";
import { historyBlobs, nulFields } from "./security-scan-io.mjs";

const HASH = /^[a-f0-9]{64}$/;
const ID = /^AUD-\d{3}$/;
const BARK_BASELINE = "245cc8818c17c0881a7cc3d241846ad9c2319b7b";
const BARK_ROUND2_TIP = "d7704ce676d9fd72c921025260ffd8d06cc6ff7c";
const REGISTRY = "docs/audit/protected-regions.json";
const CHANGES = "docs/audit/protected-changes.md";
const RECON_WHOLE_PATHS = [
  "packages/execution/", "packages/txbuilder/", "packages/wallet/", "packages/launch/",
  "packages/rewards/", "packages/simulate/", "packages/embedded/", "packages/auth/",
  "packages/orders/src/keeper.ts", "packages/runner/src/market.ts",
];
// The historical wave3 gate still applies the original coarse boundaries.
export const WHOLE_PATHS = [...RECON_WHOLE_PATHS, "packages/frontier-*/", "apps/"];
const ROUND3_WHOLE_PATHS = [
  ...RECON_WHOLE_PATHS,
  ...["compliance", "curve", "e2e", "fees", "gates", "ledger", "liquidity", "migration",
    "reconcile", "solana", "wallet"].map(name => "packages/frontier-" + name + "/"),
  "apps/web/", "programs/bark-liquidity-controller/",
];
// Require known round3 scopes even if their last path disappears. New roots
// must receive their own region; files directly under apps/programs are also
// covered rather than silently falling between the per-package boundaries.
export function requiredWholePaths(paths) {
  const scopes = new Set(ROUND3_WHOLE_PATHS);
  for (const path of paths) {
    if (path === "apps" || path === "programs") scopes.add(path);
    const match = /^(packages\/frontier-[^/]+|apps\/[^/]+|programs\/[^/]+)(\/|$)/.exec(path);
    if (match) scopes.add(match[1] + match[2]);
  }
  return [...scopes].sort();
}
const digest = source => createHash("sha256").update(source).digest("hex");
const normalize = source => source.replace(/\r\n/g, "\n");
const unique = (matches, label) => {
  if (matches.length !== 1) throw new Error(label + ": expected one region, found " + matches.length);
  return matches[0];
};
function read(root, path) {
  const parts = path.split("/");
  if (parts.some(part => !part || part === "." || part === ".." || part.includes("\\"))) {
    throw new Error("invalid protected path: " + path);
  }
  let absolute = root;
  for (const [i, part] of parts.entries()) {
    absolute = resolve(absolute, part);
    const info = lstatSync(absolute);
    if (i === parts.length - 1 ? !info.isFile() : !info.isDirectory()) {
      throw new Error("invalid protected entry: " + path);
    }
  }
  return readFileSync(absolute);
}
function sourceFile(source, file) {
  const parsed = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  if (parsed.parseDiagnostics.length) throw new Error("cannot parse protected source: " + file);
  return parsed;
}
function named(node) {
  if (ts.isConstructorDeclaration(node)) return "constructor";
  if (node.name && (ts.isIdentifier(node.name) || ts.isStringLiteral(node.name))) return node.name.text;
  return undefined;
}
function symbolRegion(source, file, symbol) {
  const parsed = sourceFile(source, file);
  const parts = symbol.split(".");
  let members = [...parsed.statements.flatMap(statement =>
    ts.isVariableStatement(statement) ? [...statement.declarationList.declarations] : [statement])];
  let node;
  for (const part of parts) {
    node = unique(members.filter(member => named(member) === part), file + ":" + symbol);
    members = node.members ? [...node.members] : [];
  }
  if (ts.isVariableDeclaration(node) && node.parent.declarations.length === 1) node = node.parent.parent;
  return source.slice(node.getStart(parsed, true), node.end);
}
function testRegion(source, file, title) {
  const parsed = sourceFile(source, file);
  const matches = [];
  function visit(node) {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "test" &&
        node.arguments.length >= 2 && ts.isStringLiteral(node.arguments[0]) && node.arguments[0].text === title) {
      matches.push(node);
    }
    ts.forEachChild(node, visit);
  }
  visit(parsed);
  const node = unique(matches, file + ":" + title);
  return source.slice(node.getStart(parsed), node.end);
}
function branchRegion(source, file, symbol, condition) {
  const parsed = sourceFile(source, file);
  const fn = unique(parsed.statements.filter(node => ts.isFunctionDeclaration(node) && named(node) === symbol), file + ":" + symbol);
  const matches = [];
  function visit(node) {
    if (ts.isIfStatement(node) && node.expression.getText(parsed) === condition) matches.push(node);
    ts.forEachChild(node, visit);
  }
  visit(fn);
  const node = unique(matches, file + ":" + condition);
  return source.slice(node.getStart(parsed), node.end);
}
function rangeRegion(source, file, start, end) {
  const lines = source.split("\n");
  // Exact, unique anchors identify a named line range without fixing its offsets
  // in the file; additions before/after a region are not changes to that region.
  const hits = anchor => lines.flatMap((line, i) => line === anchor ? [i] : []);
  const first = unique(hits(start), file + ": start anchor");
  const last = unique(hits(end), file + ": end anchor");
  if (last < first) throw new Error(file + ": reversed range");
  return lines.slice(first, last + 1).join("\n");
}
export function regionHash(root, region) {
  return regionHashSource(read(root, region.file).toString("utf8"), region);
}
// Shared with the commit-scope check: inspect historical source blobs without a
// checkout or a temporary copy of the working tree.
export function regionHashSource(textSource, region) {
  const source = normalize(textSource);
  const selector = region.selector;
  let text;
  if (selector.kind === "symbol") text = symbolRegion(source, region.file, selector.name);
  else if (selector.kind === "test") text = testRegion(source, region.file, selector.name);
  else if (selector.kind === "branch") text = branchRegion(source, region.file, selector.symbol, selector.condition);
  else if (selector.kind === "range") text = rangeRegion(source, region.file, selector.start, selector.end);
  else throw new Error("unknown region selector: " + region.id);
  return digest(text);
}
export function includesPath(scope, path) {
  if (scope === "packages/frontier-*/") return /^packages\/frontier-[^/]+\//.test(path);
  return scope.endsWith("/") ? path.startsWith(scope) : path === scope;
}
export function wholeHash(root, scope, paths) {
  const members = [...new Set(paths.filter(path => includesPath(scope, path)))].sort();
  // File names, lengths (through per-file digests), and bytes are all bound.
  // Empty protected roots also get a digest, so later additions change it.
  return digest(JSON.stringify(members.map(path => [path, digest(read(root, path))])));
}

// Historical whole-path hashes use the same ordering and per-file digest as
// the worktree hash. Read the committed blobs directly, without a checkout;
// additions/deletions change the member set and nonregular blobs fail closed.
export function historicalWholeHash(root, scope, revision) {
  const members = nulFields(registerGit(root, ["--literal-pathspecs", "ls-tree", "-rz", revision,
    ...(scope === "packages/frontier-*/" ? [] : ["--", scope])])).flatMap(record => {
    const tab = record.indexOf("\t");
    if (tab < 0) throw new Error("invalid historical tree entry");
    const path = record.slice(tab + 1);
    if (!includesPath(scope, path)) return [];
    const match = /^(?:100644|100755) blob ([0-9a-f]{40,64})$/.exec(record.slice(0, tab));
    if (!match) throw new Error("invalid historical protected entry: " + path);
    return [{ path, oid: match[1] }];
  });
  const blobs = historyBlobs(members, (args, input) => registerGit(root, args, input));
  const paths = new Map(members.map(({ path, oid }) => [path, digest(blobs.get(oid))]));
  return digest(JSON.stringify([...paths.keys()].sort().map(path => [path, paths.get(path)])));
}

function historicalRegionHash(root, entry, revision) {
  const blob = readGitFile(root, revision, entry.file);
  if (blob === null) throw new Error("missing historical protected source");
  return regionHashSource(blob.toString("utf8"), entry);
}

const HEADER = "| Region | New SHA-256 | Commit | Reason | Frontier review |";
export function parseApprovals(markdown) {
  const lines = normalize(markdown).split("\n");
  const start = unique(lines.flatMap((line, i) => line === HEADER ? [i] : []), "protected changes table");
  if (lines[start + 1] !== "| --- | --- | --- | --- | --- |") throw new Error("malformed protected changes table");
  const approvals = new Map();
  for (const line of lines.slice(start + 2)) {
    if (!line.startsWith("|")) continue;
    const cells = line.slice(1, -1).split("|").map(cell => cell.trim());
    const [id, hash, commit, reason, review] = cells;
    if (cells.length !== 5 || !line.endsWith("|") || !id || !HASH.test(hash) ||
        !(commit === "self" || /^[a-f0-9]{7,40}$/.test(commit)) || !reason || review !== "frontier review: pending") {
      throw new Error("malformed protected change row");
    }
    const key = id + ":" + hash;
    if (approvals.has(key)) throw new Error("duplicate protected change approval: " + id);
    approvals.set(key, { id, hash, commit, reason });
  }
  return approvals;
}

function approvalIn(markdown, approval) {
  const lines = normalize(markdown).split("\n");
  const start = lines.indexOf(HEADER);
  if (start < 0 || lines[start + 1] !== "| --- | --- | --- | --- | --- |") return false;
  return lines.slice(start + 2).some(line => {
    if (!line.startsWith("|") || !line.endsWith("|")) return false;
    const cells = line.slice(1, -1).split("|").map(cell => cell.trim());
    return cells.length === 5 && cells[0] === approval.id && cells[1] === approval.hash &&
      cells[2] === approval.commit && cells[3] === approval.reason && cells[4] === "frontier review: pending";
  });
}

// Validate both forms of approval against the introducing parent edges, not
// merely against the presence of a commit object.
export function approvalIntroducesDigest({ root, approval, entry, paths, commit, parents, mergedOnto = [] }) {
  if (commit === undefined) {
    if (approval.commit === "self") {
      // Merge-aware: a row that a merge carried in resolves to the commit
      // inside the merged side that added it (see register-self-row.mjs).
      ({ commit, parents, mergedOnto } = resolveSelfRow(root, CHANGES, markdown => approvalIn(markdown, approval)));
    } else {
      const record = registerGit(root, ["show", "-s", "--format=%H%x00%P", approval.commit]).toString("ascii").trim().split("\0");
      if (record.length !== 2) throw new Error("invalid approval commit record");
      [commit] = record;
      parents = record[1].split(" ").filter(Boolean);
    }
  }
  if (!Array.isArray(parents) || !parents.length) throw new Error("approval commit has no parent");
  const at = revision => {
    if (revision === null) return entry.selector ? regionHash(root, entry) : wholeHash(root, entry.path, paths);
    if (!entry.selector) return historicalWholeHash(root, entry.path, revision);
    return historicalRegionHash(root, entry, revision);
  };
  // The recorded digest must also be new to every branch the row was merged
  // onto. Otherwise a merge could deliver a late row for an edit which that
  // branch already had. A region whose file does not exist there (history
  // imported under a merge) cannot have the digest; anything else unreadable
  // still throws and fails closed.
  const lacksDigest = revision =>
    (Boolean(entry.selector) && readGitFile(root, revision, entry.file) === null) || at(revision) !== approval.hash;
  return at(commit) === approval.hash && parents.every(parent => at(parent) !== approval.hash) &&
    mergedOnto.every(lacksDigest);
}

export function checkProtected({ root, registry, findings, paths, approvals, commitExists,
  requiredPaths = requiredWholePaths(paths), baselineRevision, legacyApprovalAllowed = () => true }) {
  const errors = [];
  const ids = new Set();
  const entries = new Map();
  const coverage = new Map();
  function check(entry, compute, computeBaseline) {
    if (!entry.id || ids.has(entry.id) || !HASH.test(entry.sha256)) {
      errors.push("invalid or duplicate protection entry: " + entry.id);
      return;
    }
    ids.add(entry.id);
    entries.set(entry.id, entry);
    try {
      // A new scope must be based on the historical tree (empty if the path
      // did not exist then), not a hash of newly changed content.
      if (baselineRevision && computeBaseline() !== entry.sha256) {
        errors.push(entry.id + ": registered baseline digest disagrees with baseline commit");
      }
      const actual = compute();
      if (actual !== entry.sha256) {
        const approval = approvals.get(entry.id + ":" + actual);
        // Both approval forms are validated against the actual introducing
        // commit below, even if their digest is not the current digest.
        if (!approval || (approval.commit !== "self" && !commitExists(approval.commit))) {
          errors.push(entry.id + ": protected digest changed (expected " + entry.sha256 + ", got " + actual + ")");
        }
      }
    } catch (error) {
      errors.push(entry.id + ": " + error.message);
    }
  }
  if (registry.version !== 1 || registry.normalization !== "CRLF-to-LF only" ||
      !Array.isArray(registry.regions) || !Array.isArray(registry.wholePaths)) {
    return ["invalid protected registry"];
  }
  const money = new Map(findings.filter(f => f.moneyMoving === true).map(f => [
    f.id, new Set(f.files.map(file => file.replace(/:\d+$/, ""))),
  ]));
  for (const region of registry.regions) {
    if (!Array.isArray(region.auditIds) || !region.auditIds.length) errors.push("missing audit IDs: " + region.id);
    for (const id of region.auditIds ?? []) {
      if (!ID.test(id) || !money.get(id)?.has(region.file)) errors.push("invalid finding/file mapping: " + id + " " + region.file);
      if (!coverage.has(id)) coverage.set(id, new Set());
      coverage.get(id).add(region.file);
    }
    check(region, () => regionHash(root, region),
      () => historicalRegionHash(root, region, baselineRevision));
  }
  for (const [id, files] of money) for (const file of files) {
    if (!coverage.get(id)?.has(file)) errors.push("unprotected money-moving citation: " + id + " " + file);
  }
  const actualScopes = registry.wholePaths.map(entry => entry.path);
  if (JSON.stringify([...actualScopes].sort()) !== JSON.stringify([...requiredPaths].sort())) {
    errors.push("package-level protection scope does not match the required paths");
  }
  for (const entry of registry.wholePaths) {
    if (entry.id !== "whole:" + entry.path) errors.push("invalid whole-path identifier: " + entry.id);
    check(entry, () => wholeHash(root, entry.path, paths),
      () => historicalWholeHash(root, entry.path, baselineRevision));
  }
  for (const approval of approvals.values()) {
    const entry = entries.get(approval.id);
    if (!entry) errors.push("approval names unknown region: " + approval.id);
    if (approval.commit !== "self" && !commitExists(approval.commit)) {
      errors.push("approval commit does not exist or is not reachable: " + approval.commit);
      continue;
    }
    if (approval.commit !== "self" && !legacyApprovalAllowed(approval)) {
      errors.push(approval.id + ": new protected approval row must use self");
      continue;
    }
    if (!entry) continue;
    const label = approval.commit === "self" ? "self approval" : "explicit approval";
    try {
      if (!approvalIntroducesDigest({ root, approval, entry, paths })) {
        errors.push(approval.id + ": " + label + " did not introduce the recorded protected digest");
      }
    } catch (error) {
      errors.push(approval.id + ": cannot validate " + label + " protected digest: " + error.message);
    }
  }
  return errors;
}

export function repoPaths(root) {
  const git = spawnSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], {
    cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024,
  });
  if (git.status !== 0 || git.error) throw new Error("cannot read repository paths");
  return git.stdout.split("\0").filter(Boolean);
}

function isAncestor(root, commit, head) {
  return spawnSync("git", ["merge-base", "--is-ancestor", commit, head],
    { cwd: root, stdio: "ignore" }).status === 0;
}

// S85 maps the existing coarse approvals to exact historical digests. After
// that migration lands, the explicit rows are a frozen historical snapshot;
// every additional approval must use the self-reference convention.
export function legacyApprovalPolicy(root, round2Tip = BARK_ROUND2_TIP) {
  if (!isAncestor(root, round2Tip, "HEAD")) return () => true; // isolated synthetic Git history
  // The migration is the oldest registry change after round 2 on the
  // first-parent history. If that change is a merge whose first parent has no
  // registry at all (history imported under a merge commit), the registry came
  // in through the one other parent that has it: continue the same lookup
  // there. Any other merge is not followed and fails the trailer check below.
  let migration;
  for (let tip = "HEAD"; ;) {
    const [oldest] = registerGit(root, ["log", "--first-parent", "--reverse", "--format=%H",
      round2Tip + ".." + tip, "--", REGISTRY]).toString("ascii").trim().split("\n").filter(Boolean);
    if (!oldest) return approval => isAncestor(root, approval.commit, round2Tip);
    migration = oldest;
    const parents = registerGit(root, ["show", "-s", "--format=%P", oldest]).toString("ascii").trim().split(" ").filter(Boolean);
    if (parents.length < 2 || readGitFile(root, parents[0], REGISTRY) !== null) break;
    const carriers = parents.slice(1).filter(parent => readGitFile(root, parent, REGISTRY) !== null);
    if (carriers.length !== 1 || !isAncestor(root, round2Tip, carriers[0])) {
      throw new Error("cannot identify S85 protected-region migration");
    }
    [tip] = carriers;
  }
  const prompt = registerGit(root, ["show", "-s", "--format=%(trailers:key=Prompt,valueonly,unfold=true)",
    migration]).toString("ascii").trim();
  if (prompt !== "wave4-85") throw new Error("cannot identify S85 protected-region migration");
  const legacy = readGitFile(root, migration, CHANGES);
  if (legacy === null) throw new Error("missing S85 approval snapshot");
  const markdown = legacy.toString("utf8");
  return approval => isAncestor(root, approval.commit, round2Tip) && approvalIn(markdown, approval);
}

function main() {
  try {
    const root = process.cwd();
    const json = path => JSON.parse(read(root, path).toString("utf8"));
    const registry = json(REGISTRY);
    const commitExists = commit => isAncestor(root, commit, "HEAD");
    if (typeof registry.baselineCommit !== "string" || !/^[a-f0-9]{7,64}$/.test(registry.baselineCommit) ||
        !commitExists(registry.baselineCommit)) {
      throw new Error("protected baseline commit is missing or unreachable");
    }
    const baselineRevision = registerGit(root, ["rev-parse", "--verify", registry.baselineCommit + "^{commit}"])
      .toString("ascii").trim();
    // Keep Bark's established baseline fixed when checking Bark history.
    // Isolated synthetic Git test repositories have their own baseline commit.
    if (commitExists(BARK_BASELINE) && baselineRevision !== BARK_BASELINE) {
      throw new Error("Bark protected baseline commit cannot change");
    }
    const errors = checkProtected({
      root, registry, findings: json("docs/audit/findings.json"), paths: repoPaths(root),
      approvals: parseApprovals(read(root, CHANGES).toString("utf8")),
      commitExists, baselineRevision, legacyApprovalAllowed: legacyApprovalPolicy(root),
    });
    if (errors.length) throw new Error(errors.join("\n"));
    console.log("protected regions ok: " + registry.regions.length + " regions, " + registry.wholePaths.length + " whole-path protections");
  } catch (error) {
    console.error("protected regions check failed: " + error.message);
    process.exitCode = 1;
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
