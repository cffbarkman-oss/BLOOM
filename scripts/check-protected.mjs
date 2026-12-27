#!/usr/bin/env node
/**
 * Offline integrity gate for the reviewed source boundaries in protected-regions.json.
 * A region hash normalizes CRLF to LF only; no token/comment/whitespace rewriting.
 * Selectors must resolve uniquely. Package protections include every nonignored path
 * reported by read-only Git (including prospective untracked files).
 *
 * Do not regenerate the baseline to accept a change. Record its exact new digest,
 * commit and reason in the item's fragment, protected-changes.d/<item-id>.md
 * (protected-changes.md is frozen history); it remains pending frontier review.
 */
import { createHash } from "node:crypto";
import { lstatSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { createRequire } from "node:module";
// Loaded with require: an ESM import first scans all of typescript.js for its exports (tcw-script-gates).
const ts = createRequire(import.meta.url)("typescript");
import { readGitFile, registerGit, resolveSelfRow, registerFilesAt, isFragment, PROTECTED_CHANGES,
  PROTECTED_FRAGMENTS, PROTECTED_FRAGMENTS_README, PROTECTED_REGISTER } from "./register-self-row.mjs";
import { historyBlobs, nulFields } from "./security-scan-io.mjs";

const HASH = /^[a-f0-9]{64}$/;
const ID = /^AUD-\d{3}$/;
const BARK_BASELINE = "245cc8818c17c0881a7cc3d241846ad9c2319b7b";
const BARK_ROUND2_TIP = "d7704ce676d9fd72c921025260ffd8d06cc6ff7c";
const REGISTRY = "docs/audit/protected-regions.json";
const CHANGES = PROTECTED_CHANGES;
// The register is the shared file plus every fragment file in the directory.
const REGISTER = PROTECTED_REGISTER;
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

// The approvals of a whole register: `files` lists { path, source } in the
// order registerFilesAt gives (the shared file, then the fragments in sorted
// path order). Every file is one table read by parseApprovals, and a row is
// valid or invalid whichever file holds it; the same row in two files is a
// duplicate, as it is inside one file.
export function parseRegister(files) {
  let approvals;
  for (const { path, source } of files) {
    let rows;
    try {
      rows = parseApprovals(typeof source === "string" ? source : source.toString("utf8"));
    } catch (error) {
      throw new Error(path + ": " + error.message);
    }
    if (approvals === undefined) {
      approvals = rows;
      continue;
    }
    for (const [key, approval] of rows) {
      if (approvals.has(key)) throw new Error("duplicate protected change approval: " + approval.id + " (" + path + ")");
      approvals.set(key, approval);
    }
  }
  return approvals ?? parseApprovals(HEADER + "\n| --- | --- | --- | --- | --- |\n");
}

// The fragment files among the repository paths, in sorted order. Anything
// else in the fragment directory except its README.md fails closed, so a
// row cannot sit in a file that the gate does not read.
export function fragmentPaths(paths) {
  const inside = paths.filter(path => path.startsWith(PROTECTED_FRAGMENTS));
  const stray = inside.filter(path => path !== PROTECTED_FRAGMENTS_README && !isFragment(PROTECTED_FRAGMENTS, path));
  if (stray.length) throw new Error("unexpected entry in " + PROTECTED_FRAGMENTS + " (only <item-id>.md fragments and README.md): " + stray.join(", "));
  return inside.filter(path => isFragment(PROTECTED_FRAGMENTS, path)).sort();
}

// The worktree register (prospective fragments included, from the
// repository paths): the shared file, then every fragment in sorted order. A
// tracked fragment deleted from the worktree is absent; the append-only rule
// reports the rows it held.
export function readRegister(root, paths) {
  return [CHANGES, ...fragmentPaths(paths)].flatMap(path => {
    try {
      return [{ path, source: read(root, path).toString("utf8") }];
    } catch (error) {
      if (path !== CHANGES && error.code === "ENOENT") return [];
      throw error;
    }
  });
}

// The well-formed pending rows of a historical register, as cell arrays.
function pendingRows(markdown) {
  const lines = normalize(markdown).split("\n");
  const start = lines.indexOf(HEADER);
  if (start < 0 || lines[start + 1] !== "| --- | --- | --- | --- | --- |") return [];
  return lines.slice(start + 2).flatMap(line => {
    if (!line.startsWith("|") || !line.endsWith("|")) return [];
    const cells = line.slice(1, -1).split("|").map(cell => cell.trim());
    return cells.length === 5 && cells[4] === "frontier review: pending" ? [cells] : [];
  });
}

function approvalIn(markdown, approval) {
  return pendingRows(markdown).some(cells => cells[0] === approval.id && cells[1] === approval.hash &&
    cells[2] === approval.commit && cells[3] === approval.reason);
}

// Validate both forms of approval against the introducing parent edges, not
// merely against the presence of a commit object.
export function approvalIntroducesDigest({ root, approval, entry, paths, commit, parents, mergedOnto = [], history }) {
  if (commit === undefined) {
    if (approval.commit === "self") {
      // Merge-aware: a row that a merge carried in resolves to the commit
      // inside the merged side that added it (see register-self-row.mjs).
      ({ commit, parents, mergedOnto } = history ? history.selfRow(approval) : resolveSelfRow(root, REGISTER, markdown => approvalIn(markdown, approval)));
    } else {
      const record = (history ? history.show(approval.commit) : registerGit(root, ["show", "-s", "--format=%H%x00%P", approval.commit])).toString("ascii").trim().split("\0");
      if (record.length !== 2) throw new Error("invalid approval commit record");
      [commit] = record;
      parents = record[1].split(" ").filter(Boolean);
    }
  }
  if (!Array.isArray(parents) || !parents.length) throw new Error("approval commit has no parent");
  const at = revision => {
    if (revision === null) return entry.selector ? regionHash(root, entry) : wholeHash(root, entry.path, paths);
    if (!entry.selector) return history ? history.wholeHash(entry.path, revision) : historicalWholeHash(root, entry.path, revision);
    return history ? history.regionHash(entry, revision) : historicalRegionHash(root, entry, revision);
  };
  // The recorded digest must also be new to every branch the row was merged
  // onto. Otherwise a merge could deliver a late row for an edit which that
  // branch already had. A region whose file does not exist there (history
  // imported under a merge) cannot have the digest; anything else unreadable
  // still throws and fails closed.
  const lacksDigest = revision =>
    (Boolean(entry.selector) && (history ? history.fileMissing(revision, entry.file) : readGitFile(root, revision, entry.file) === null)) || at(revision) !== approval.hash;
  return at(commit) === approval.hash && parents.every(parent => at(parent) !== approval.hash) &&
    mergedOnto.every(lacksDigest);
}

const ABSENT = "absent";
const UNREADABLE = "unreadable";
const EMPTY_WHOLE = digest(JSON.stringify([]));
// One `git cat-file --batch-check` for many `<revision>:<path>` lookups. A
// missing path is null; any other unexpected answer fails closed.
function objectIds(root, specs) {
  if (!specs.length) return [];
  const lines = registerGit(root, ["cat-file", "--batch-check"], specs.join("\n") + "\n").toString("utf8").split("\n");
  return specs.map((spec, i) => {
    if (lines[i] === spec + " missing") return null;
    const match = /^([0-9a-f]{40,64}) (?:blob|tree|commit) \d+$/.exec(lines[i]);
    if (!match) throw new Error("invalid historical object lookup");
    return match[1];
  });
}

// True when `merge` adds a self row for this digest that no parent has, and
// HEAD's register still holds that row (`recorded`), where every row is
// validated against its introducing commit: the merge commit recorded its own
// resolution, and a row deleted later or never valid is no record.
function addsOwnRow(root, merge, parents, id, hash, recorded) {
  const has = revision => registerFilesAt(root, revision, REGISTER).some(({ source }) =>
    pendingRows(source.toString("utf8")).some(cells => cells[0] === id && cells[1] === hash && cells[2] === "self"));
  return recorded(id, hash) && has(merge) && !parents.some(has);
}

// Git's own merge of two parents, built on its recursive virtual base when
// they have several merge bases: the result tree and the paths it left
// conflicted. `git merge-tree` exits 1 when any path conflicts. Git's merge
// follows merge rules in `.gitattributes` (for example `merge=union`), and the
// checked-out copy belongs to the change under review, so the attributes are
// read from the empty tree instead: the plain text merge is the only judge.
function gitMerge(root, parents) {
  const emptyTree = registerGit(root, ["hash-object", "-t", "tree", "--stdin"], "").toString("ascii").trim();
  const fields = registerGit(root, ["--attr-source=" + emptyTree, "merge-tree", "--write-tree", "--name-only", "-z",
    ...parents], undefined, [0, 1]).toString("utf8").split("\0");
  if (!/^[0-9a-f]{40,64}$/.test(fields[0])) throw new Error("invalid merge tree");
  const end = fields.indexOf("", 1);
  return { tree: fields[0], conflicts: fields.slice(1, end < 0 ? fields.length : end) };
}

// The entry's digest in Git's own merge, or null when Git left it conflicted
// or it cannot be read: only a clean automatic result can vouch for a merge.
function cleanMergeDigest(root, merged, entry) {
  if (merged.conflicts.some(path => entry.selector ? path === entry.file : includesPath(entry.path, path))) return null;
  try {
    if (!entry.selector) return historicalWholeHash(root, entry.path, merged.tree);
    const blob = readGitFile(root, merged.tree, entry.file);
    return blob === null ? ABSENT : regionHashSource(blob.toString("utf8"), entry);
  } catch {
    return null;
  }
}

// A merge commit must be a faithful combination of its parents for every
// protected entry: every parent whose digest differs from the merge base must
// end at the merge's digest (and with no such parent, the merge keeps a
// parent's digest). Two shapes break this:
// - The merge keeps one parent's digest while another parent changed away
//   from the merge base: its conflict resolution dropped that recorded
//   change. This is checked at every merge after the baseline, also when a
//   later recorded change replaced the merge's content, because that later
//   change was made on top of the dropped state. No row can record it: a self
//   row for a digest a parent already has never introduces it.
// - The merge ends with a digest that no parent has. Only a self row that the
//   merge commit itself adds, and that HEAD still holds, records it. Like the
//   digest check, this binds the state the gate accepts now; a merge whose
//   content a later recorded change replaced is history, as an unrecorded
//   linear intermediate state is (a clean merge of disjoint recorded changes
//   is cleared by the next recorded change).
// A carried row of the dropped side is no record: its content is gone.
// `checked` lists { entry, hash, accepted } for every entry whose current
// digest could be computed; `accepted` is false when the current digest is
// unrecorded (already reported once, so the second shape adds no line).
// `recorded(id, hash)` tells whether HEAD's register holds that self row.
export function mergeResolutionErrors(root, since, checked, recorded = () => false, history = gitHistory(root)) {
  if (!checked.length) return [];
  const merges = registerGit(root, ["rev-list", "--merges", "--parents", "HEAD", "--not", since])
    .toString("ascii").trim().split("\n").filter(Boolean).map(line => {
      const [merge, ...parents] = line.split(" ");
      return { merge, parents };
    });
  if (!merges.length) return [];
  // Equal Git objects have equal digests, so the object of the entry's file
  // or directory keys the digest memo and skips merges that changed nothing.
  // A wildcard scope has no single object and is computed at every revision.
  // keys[i][j] is the object key of checked entry i at revisions[j].
  const lookup = entry => (entry.selector ? entry.file : entry.path).replace(/\/$/, "");
  const wildcard = entry => lookup(entry).includes("*");
  const objectKeys = revisions => {
    const oids = history.objectIds(checked.filter(({ entry }) => !wildcard(entry))
      .flatMap(({ entry }) => revisions.map(revision => revision + ":" + lookup(entry))));
    let next = 0;
    return checked.map(({ entry }) => revisions.map(revision =>
      wildcard(entry) ? "revision " + revision : oids[next++] ?? "missing"));
  };
  const memo = checked.map(() => []);
  const digestAt = (index, revision, key) => {
    const known = memo[index].find(([seen]) => seen === key);
    if (known) return known[1];
    const { entry } = checked[index];
    let value;
    try {
      if (!entry.selector) value = history.wholeHash(entry.path, revision);
      else if (key === "missing") value = ABSENT;
      else value = history.regionOfBlob(entry, key);
    } catch {
      // A state that cannot be read (a selector that does not resolve yet)
      // is a distinct state: it never equals an accepted digest, and as a
      // parent that differs from the base it counts as a change.
      value = UNREADABLE;
    }
    memo[index].push([key, value]);
    return value;
  };

  const keys = objectKeys(merges.flatMap(({ merge, parents }) => [merge, ...parents]));
  history.prefetchMerges(merges, checked, keys);
  const held = [];
  let offset = 0;
  for (const record of merges) {
    const at = offset;
    offset += 1 + record.parents.length;
    checked.forEach(({ hash, accepted }, index) => {
      const parentKeys = record.parents.map((parent, p) => keys[index][at + 1 + p]);
      if (parentKeys.every(key => key === keys[index][at])) return;
      const mergeDigest = digestAt(index, record.merge, keys[index][at]);
      const parentDigests = parentKeys.map((key, p) => digestAt(index, record.parents[p], key));
      const keeps = parentDigests.includes(mergeDigest);
      // Only these two shapes can fail; the merge base decides which parents
      // changed, so it is read only for them.
      if (keeps ? parentDigests.some(value => value !== mergeDigest) : accepted && mergeDigest === hash) {
        held.push({ record, index, mergeDigest, parentDigests, keeps });
      }
    });
  }
  for (const { record } of held) {
    // No merge base (Git's exit 1): the parents share no history (an import), so every parent's content is its own change.
    record.bases ??= history.mergeBases(record.parents);
  }
  const baseRevisions = held.flatMap(({ record }) => record.bases)
    .filter((revision, i, list) => list.indexOf(revision) === i);
  const baseKeys = objectKeys(baseRevisions);
  history.prefetch(held.flatMap(({ record, index }) => record.bases.map(revision => ({ entry: checked[index].entry, revision }))));
  const errors = [];
  for (const { record, index, mergeDigest, parentDigests, keeps } of held) {
    const { merge, parents, bases } = record;
    const { entry } = checked[index];
    const baseDigests = bases.length
      ? bases.map(base => digestAt(index, base, baseKeys[index][baseRevisions.indexOf(base)]))
      : [entry.selector ? ABSENT : EMPTY_WHOLE];
    const changed = parentDigests.filter(value => !baseDigests.includes(value));
    if (changed.length ? changed.every(value => value === mergeDigest) : keeps) continue;
    // Both parents can differ from the merge base although the merge dropped
    // nothing: after a rebase-merge (N4) the trunk holds a copy of a branch's
    // commit, and a branch stacked on the original (or the original after a
    // later trunk change) changed the same entry at other lines. With several
    // merge bases (a criss-cross history) a parent can also hold a
    // combination of the bases that equals none of them taken alone. Git's
    // own merge decides for every two-parent merge with a merge base: a merge
    // that keeps exactly what Git merged cleanly for this entry dropped
    // nothing. A conflict or a read error vouches for nothing (fails closed).
    // Unrelated histories (no merge base) and octopus merges stay excluded.
    if (keeps && bases.length > 0 && parents.length === 2 &&
        cleanMergeDigest(root, record.merged ??= gitMerge(root, parents), entry) === mergeDigest) continue;
    // A merge that keeps one parent's digest cannot record it (that parent
    // already has the digest); the dropped change must instead be undone by a
    // recorded commit on its own branch, or both changes kept and the
    // combined digest recorded in the merge.
    if (!keeps && addsOwnRow(root, merge, parents, entry.id, mergeDigest, recorded)) continue;
    errors.push(entry.id + ": merge " + merge + " " + (keeps
      ? "drops a protected change of one parent" : "ends with a protected digest that no parent has") +
      " and adds no self row for its digest (merge digest " + mergeDigest + "; " +
      parents.map((parent, i) => "parent " + parent + " digest " + parentDigests[i]).join("; ") + ")");
  }
  return errors;
}

// The raw table rows of a register: every line after the table header and
// separator that starts with "|", as parseApprovals reads them, compared byte
// for byte (no CRLF normalization of a row). null when the table is missing.
function tableRows(markdown) {
  const lines = markdown.split("\n");
  const plain = line => line.replace(/\r$/, "");
  const starts = lines.flatMap((line, i) => plain(line) === HEADER ? [i] : []);
  if (starts.length !== 1 || plain(lines[starts[0] + 1] ?? "") !== "| --- | --- | --- | --- | --- |") return null;
  return lines.slice(starts[0] + 2).filter(line => line.startsWith("|"));
}

// Each register file is append-only against the base the change is checked
// against (the pull request's base in CI, BARK_COMMIT_SCOPE_BASE): at every
// merge base of HEAD and `base`, each table row must still be in `markdown`
// (the register under review) byte for byte, in the same order. A deleted or
// rewritten row would erase the provenance of a reviewed protected change,
// and no row, exemption or later commit can restore it.
// A row that is new since the merge base must follow the merge base's last
// row. Merge-aware: a merge combines two registers, so rows that a merged
// side carries (a parent of a merge between the merge base and HEAD that is
// not itself a descendant of the merge base: the branch's own side when it
// merges the trunk, or the pull-request head in GitHub's merge checkout) may
// stand between the merge base's rows; they never displace or change one.
// Each merged side is judged in turn against its own merge bases with `base`,
// so a row that side inserted instead of appending is still reported. With no
// merge base (unrelated histories, the shape of an import) no row predates
// the history under review, and history imported under a merge is not judged
// again. Unreadable history throws and fails closed. `path` names the file
// (the shared file, or a fragment: a row never moves between files).
export function appendOnlyRowErrors(root, base, markdown, path = CHANGES, history) {
  const head = tableRows(markdown);
  if (head === null) return ["protected changes table is missing or malformed"];
  const rowsAt = revision => {
    const blob = history ? history.fileBlob(revision, path) : readGitFile(root, revision, path);
    if (blob === null) return [];
    const rows = tableRows(blob.toString("utf8"));
    if (rows === null) throw new Error("cannot read the protected changes table at " + revision);
    return rows;
  };
  const errors = [];
  // Plain arrays, not new collections: the privacy data map pins this
  // script's allocations, and a register has a few hundred rows at most.
  const judged = [];
  // `side` is null for the register under review, else a merged side's commit.
  const judge = (tip, rows, side) => {
    const bases = history ? history.mergeBases([tip, base]) : registerGit(root, ["merge-base", "--all", tip, base], undefined, [0, 1])
      .toString("ascii").trim().split("\n").filter(Boolean);
    let carried;
    // Read only when a row stands before a base row: the rows of every merged
    // side between the merge bases and `tip`, each judged once on its own.
    const carriedRows = () => {
      if (carried) return carried;
      carried = [];
      const ancestry = registerGit(root, ["rev-list", "--ancestry-path", "--parents", tip, "--not", ...bases])
        .toString("ascii").trim().split("\n").filter(Boolean).map(line => line.split(" "));
      const inside = [...bases, ...ancestry.map(([commit]) => commit)];
      for (const [, ...parents] of ancestry) {
        if (parents.length < 2) continue;
        for (const parent of parents.filter(parent => !inside.includes(parent))) {
          const sideRows = rowsAt(parent);
          if (!judged.includes(parent)) {
            judged.push(parent);
            judge(parent, sideRows, parent);
          }
          carried.push(...sideRows);
        }
      }
      return carried;
    };
    for (const mergeBase of bases) {
      const baseRows = rowsAt(mergeBase);
      if (!baseRows.length) continue;
      const label = "protected change row of merge base " + mergeBase;
      const missing = baseRows.filter(row => !rows.includes(row));
      let last = -1;
      const moved = missing.length ? undefined : baseRows.find(row => (last = rows.indexOf(row, last + 1)) < 0);
      // A merged side's deleted or moved rows count only where they are
      // still missing or moved in the register under review (judged there).
      if (side === null) {
        for (const row of missing) errors.push(label + " was deleted or rewritten: " + row);
        if (moved !== undefined) errors.push(label + " was moved out of its order: " + moved);
      }
      if (missing.length || moved !== undefined) continue;
      const early = rows.slice(0, last).filter(row => !baseRows.includes(row));
      for (const row of early.length ? early.filter(row => !carriedRows().includes(row)) : []) {
        errors.push("protected change row was inserted before the last row of merge base " + mergeBase +
          " instead of appended" + (side === null ? "" : " (in merged side " + side + ")") + ": " + row);
      }
    }
  };
  judge("HEAD", head, null);
  return errors;
}

export function checkProtected({ root, registry, findings, paths, approvals, commitExists,
  requiredPaths = requiredWholePaths(paths), baselineRevision, legacyApprovalAllowed = () => true, history = gitHistory(root) }) {
  const errors = [];
  const ids = new Set();
  const entries = new Map();
  const coverage = new Map();
  // Entries whose current digest could be computed, for the merge rule, and
  // whether this check accepts that digest.
  const checked = [];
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
          // An unrecorded current digest is already reported; the merge rule
          // adds no second line for the same state, but still checks every
          // merge for a dropped parent change.
          checked.push({ entry, hash: actual, accepted: false });
          return;
        }
      }
      checked.push({ entry, hash: actual, accepted: true });
    } catch (error) {
      errors.push(entry.id + ": " + error.message);
    }
  }
  if (registry.version !== 1 || registry.normalization !== "CRLF-to-LF only" || !Array.isArray(registry.regions) || !Array.isArray(registry.wholePaths)) {
    return ["invalid protected registry"];
  }
  if (baselineRevision) history.prefetch([...registry.regions, ...registry.wholePaths].map(entry => ({ entry, revision: baselineRevision })));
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
      () => history.regionHash(region, baselineRevision));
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
      () => history.wholeHash(entry.path, baselineRevision));
  }
  history.prefetchApprovals(approvals, entries);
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
      if (!approvalIntroducesDigest({ root, approval, entry, paths, history })) {
        errors.push(approval.id + ": " + label + " did not introduce the recorded protected digest");
      }
    } catch (error) {
      errors.push(approval.id + ": cannot validate " + label + " protected digest: " + error.message);
    }
  }
  // The merge rule reads the Git history after the baseline revision, which
  // the command line always supplies.
  if (baselineRevision) {
    try {
      errors.push(...mergeResolutionErrors(root, baselineRevision, checked,
        (id, hash) => approvals.get(id + ":" + hash)?.commit === "self", history));
    } catch (error) {
      errors.push("cannot check protected merge resolutions: " + error.message);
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
export function legacyApprovalPolicy(root, round2Tip = BARK_ROUND2_TIP, ancestor = (commit, head) => isAncestor(root, commit, head)) {
  if (!ancestor(round2Tip, "HEAD")) return () => true; // isolated synthetic Git history
  // The migration is the oldest registry change after round 2 on the
  // first-parent history. If that change is a merge whose first parent has no
  // registry at all (history imported under a merge commit), the registry came
  // in through the one other parent that has it: continue the same lookup
  // there. Any other merge is not followed and fails the trailer check below.
  let migration;
  for (let tip = "HEAD"; ;) {
    const [oldest] = registerGit(root, ["log", "--first-parent", "--reverse", "--format=%H",
      round2Tip + ".." + tip, "--", REGISTRY]).toString("ascii").trim().split("\n").filter(Boolean);
    if (!oldest) return approval => ancestor(approval.commit, round2Tip);
    migration = oldest;
    const parents = registerGit(root, ["show", "-s", "--format=%P", oldest]).toString("ascii").trim().split(" ").filter(Boolean);
    if (parents.length < 2 || readGitFile(root, parents[0], REGISTRY) !== null) break;
    const carriers = parents.slice(1).filter(parent => readGitFile(root, parent, REGISTRY) !== null);
    if (carriers.length !== 1 || !ancestor(round2Tip, carriers[0])) {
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
  return approval => ancestor(approval.commit, round2Tip) && approvalIn(markdown, approval);
}

// The gate as its command runs it, callable in-process. `argv` is the command
// line after the script name and `cwd` the directory it runs in; without
// `--base` the base comes from the environment, as for the command. `log` and
// `error` each print one line to standard output or standard error
// (console.log and console.error for the command). Returns the exit status:
// 0, or 1 for any failure, a usage error included. It never sets
// process.exitCode; the command line at the end of this file does.
export function main(argv, { cwd = process.cwd(), log = console.log, error: printError = console.error } = {}) {
  try {
    // `--base <ref>` names the rows base directly (as the commit-scope gate's
    // flag does); otherwise the environment decides, as below.
    if (!Array.isArray(argv) || !(argv.length === 0 || argv.length === 2 && argv[0] === "--base" &&
        typeof argv[1] === "string" && argv[1] && !argv[1].startsWith("-"))) {
      throw new Error("usage: check-protected.mjs [--base <ref>]");
    }
    const root = cwd, history = gitHistory(root);
    const json = path => JSON.parse(read(root, path).toString("utf8"));
    const registry = json(REGISTRY);
    const commitExists = (known => commit => known[commit] ??= history.isAncestor(commit, "HEAD"))(Object.create(null));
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
    const paths = repoPaths(root);
    const register = readRegister(root, paths);
    const errors = checkProtected({
      root, registry, findings: json("docs/audit/findings.json"), paths,
      approvals: parseRegister(register),
      commitExists, baselineRevision, legacyApprovalAllowed: legacyApprovalPolicy(root, undefined, history.isAncestor), history,
    });
    // The same base precedence as the commit-scope gate (CI sets
    // BARK_COMMIT_SCOPE_BASE to the pull request's base); a base that does not
    // resolve fails closed.
    const baseName = argv[1] ?? process.env.BARK_COMMIT_SCOPE_BASE ?? process.env.BARK_BASE_REF ?? "origin/main";
    try {
      const base = registerGit(root, ["rev-parse", "--verify", "--quiet", "--end-of-options", baseName + "^{commit}"])
        .toString("ascii").trim();
      if (!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(base)) throw new Error("invalid base commit");
      errors.push(...appendOnlyRowErrors(root, base, register[0].source, CHANGES, history));
      // Every fragment that a merge base holds stays append-only in the same
      // file; a fragment deleted since then is judged as an empty table.
      const bases = history.mergeBases(["HEAD", base]);
      const judged = bases.flatMap(revision => registerFilesAt(root, revision, [PROTECTED_FRAGMENTS]).map(file => file.path))
        .filter((path, i, list) => list.indexOf(path) === i).sort();
      // Each file's rows at the merge bases, read in one batch.
      history.prefetchFiles(bases, judged);
      for (const path of judged) {
        const current = register.find(file => file.path === path);
        errors.push(...appendOnlyRowErrors(root, base, current ? current.source : HEADER + "\n| --- | --- | --- | --- | --- |\n", path, history)
          .map(error => path + ": " + error));
      }
    } catch (error) {
      errors.push("cannot check that protected change rows are append-only against " + baseName + ": " + error.message);
    }
    if (errors.length) throw new Error(errors.join("\n"));
    log("protected regions ok: " + registry.regions.length + " regions, " + registry.wholePaths.length + " whole-path protections");
    return 0;
  } catch (error) {
    printError("protected regions check failed: " + error.message);
    return 1;
  }
}

// One run's read-only view of the Git history. Commits, trees and blobs are
// immutable, so a run reads each of them at most once, in batches (one
// `git cat-file --batch-check` or `--batch` per phase), and reads the commit
// graph once (`git rev-list --topo-order --parents HEAD`) for parents,
// ancestry, the first-parent history of the register and merge bases, where
// the gate used to start one `ls-tree`, `log`, `show`, `rev-list` or
// `merge-base` per row, merge and revision. Nothing is kept on disk, so no
// earlier run and no other branch on a shared runner can supply an answer.
// Every answer is the one the Git command it replaces gives. A shape the
// reader does not model (a path that is not plain ASCII, a symlink or a
// submodule where a file or folder is expected, an unknown revision, an
// octopus merge, a failed read) falls back to that very command, so even its
// errors stay the same.
const TREE = "040000";
const regular = mode => mode === "100644" || mode === "100755";
const plainRevision = revision => typeof revision === "string" && /^(?:[0-9a-f]{40}|[0-9a-f]{64}|HEAD)$/.test(revision);
const plainPath = path => typeof path === "string" && /^[\x21-\x7e]+$/.test(path) && !path.includes(":") &&
  path.split("/").every(part => part !== "" && part !== "." && part !== "..");
const rowKey = cells => JSON.stringify(cells.slice(0, 4));
function rowKeysOf(markdown) {
  const keys = Object.create(null);
  for (const cells of pendingRows(markdown)) keys[rowKey(cells)] = true;
  return keys;
}
function distinct(list) {
  const seen = Object.create(null);
  return list.filter(item => !(item in seen) && (seen[item] = true));
}

export function gitHistory(root) {
  const git = (args, input, statuses) => registerGit(root, args, input, statuses);
  const named = Object.create(null); // object name -> { oid, type } | null (missing)
  const trees = Object.create(null); // tree oid -> entry name -> { mode, oid, ascii }
  const flat = Object.create(null); // tree oid -> [[path below it, blob oid]] | null (not modelled)
  const blobDigests = Object.create(null);
  const regions = Object.create(null); // region and blob -> { value } | { error }
  const wholes = Object.create(null); // scope and tree oid -> digest
  const registers = Object.create(null); // revision -> { key, oids } | null (not modelled)
  const rowKeys = Object.create(null); // register blob oid -> row key -> true
  const chains = Object.create(null); // start -> first-parent register history
  const parentLists = Object.create(null);
  const shown = Object.create(null);
  const provenance = Object.create(null); // self row -> { value } | { error }
  const fileBlobs = Object.create(null); // blob oid -> bytes of a register file
  let graph;
  let registersRead = false;

  // `git cat-file --batch-check` for many object names; a missing one is null.
  function lookup(list) {
    const todo = distinct(list.filter(name => !(name in named)));
    if (todo.length) {
      const lines = git(["cat-file", "--batch-check"], todo.join("\n") + "\n").toString("utf8").split("\n");
      todo.forEach((name, i) => {
        const match = /^([0-9a-f]{40,64}) (blob|tree|commit|tag) \d+$/.exec(lines[i]);
        if (!match && lines[i] !== name + " missing") throw new Error("invalid historical object lookup");
        named[name] = match ? { oid: match[1], type: match[2] } : null;
      });
    }
    return list.map(name => named[name]);
  }
  // `git cat-file --batch` for objects of one type; `each(oid, bytes)`.
  function objects(oids, type, each) {
    for (let start = 0; start < oids.length; start += 512) {
      const batch = oids.slice(start, start + 512);
      const bytes = git(["cat-file", "--batch"], batch.join("\n") + "\n");
      let cursor = 0;
      for (const oid of batch) {
        const newline = bytes.indexOf(10, cursor);
        const header = newline < 0 ? null : /^([0-9a-f]{40,64}) ([a-z]+) (\d+)$/.exec(bytes.toString("latin1", cursor, newline));
        const end = header ? newline + 1 + Number(header[3]) : -1;
        if (!header || header[1] !== oid || header[2] !== type || end >= bytes.length || bytes[end] !== 10) {
          throw new Error("invalid historical object");
        }
        each(oid, bytes.subarray(newline + 1, end));
        cursor = end + 1;
      }
    }
  }
  // Tree entries with Git's canonical modes, as `ls-tree` prints them.
  function readTrees(oids) {
    objects(distinct(oids.filter(oid => !(oid in trees))), "tree", (oid, bytes) => {
      const names = Object.create(null);
      const size = oid.length / 2;
      for (let at = 0; at < bytes.length;) {
        const space = bytes.indexOf(32, at);
        const end = space < 0 ? -1 : bytes.indexOf(0, space);
        if (end < 0 || end + 1 + size > bytes.length) throw new Error("invalid historical tree");
        let mode = 0;
        for (let i = at; i < space; i++) {
          if (bytes[i] < 48 || bytes[i] > 55) throw new Error("invalid historical tree");
          mode = mode * 8 + bytes[i] - 48;
        }
        const kind = mode & 0o170000;
        names[bytes.toString("latin1", space + 1, end)] = {
          mode: kind === 0o100000 ? (mode & 0o100 ? "100755" : "100644") : kind === 0o120000 ? "120000" : kind === 0o040000 ? TREE : "160000",
          oid: bytes.toString("hex", end + 1, end + 1 + size),
          ascii: bytes.subarray(space + 1, end).every(byte => byte < 128),
        };
        at = end + 1 + size;
      }
      trees[oid] = names;
    });
  }
  // The tree entry `ls-tree <revision> -- <path>` lists for each pair: an
  // entry, null when there is none, or undefined when not modelled here.
  function entriesAt(pairs) {
    const parentOf = ([revision, path]) => path.includes("/")
      ? revision + ":" + path.slice(0, path.lastIndexOf("/")) : revision + "^{tree}";
    const asked = pairs.filter(([revision, path]) => plainRevision(revision) && plainPath(path));
    lookup(asked.flatMap(pair => [pair[0] + "^{tree}", parentOf(pair)]));
    readTrees(asked.map(pair => named[parentOf(pair)]).filter(found => found?.type === "tree").map(found => found.oid));
    return pairs.map(pair => {
      if (!plainRevision(pair[0]) || !plainPath(pair[1]) || named[pair[0] + "^{tree}"]?.type !== "tree") return undefined;
      const parent = named[parentOf(pair)];
      return parent?.type === "tree" ? trees[parent.oid][pair[1].slice(pair[1].lastIndexOf("/") + 1)] ?? null : null;
    });
  }
  // A regular file's blob, null when absent, undefined when not modelled.
  function fileAt(revision, path) {
    try {
      const [found] = entriesAt([[revision, path]]);
      return found && (regular(found.mode) ? found.oid : undefined);
    } catch {
      return undefined;
    }
  }
  // Every tree below the given trees, read one level per batch.
  function readDeep(oids) {
    const seen = Object.create(null);
    for (let level = distinct(oids); level.length;) {
      readTrees(level);
      const next = [];
      for (const oid of level) {
        for (const name in trees[oid]) {
          const found = trees[oid][name];
          if (found.mode === TREE && !(found.oid in seen)) next.push(seen[found.oid] = found.oid);
        }
      }
      level = next;
    }
  }
  // The regular files below a tree, as `ls-tree -r` lists them; null when a
  // name is not ASCII or an entry is a symlink or submodule.
  function filesBelow(oid) {
    if (oid in flat) return flat[oid];
    let list = [];
    for (const name in trees[oid]) {
      const found = trees[oid][name];
      const below = found.mode === TREE ? filesBelow(found.oid) : null;
      if (!found.ascii || (found.mode === TREE ? !below : !regular(found.mode))) {
        list = null;
        break;
      }
      if (below) for (const [path, blob] of below) list.push([name + "/" + path, blob]);
      else list.push([name, found.oid]);
    }
    flat[oid] = list;
    return list;
  }
  function digestBlobs(oids) {
    objects(distinct(oids.filter(oid => !(oid in blobDigests))), "blob", (oid, bytes) => {
      blobDigests[oid] = digest(bytes);
    });
  }
  // historicalWholeHash for [scope, revision] pairs: a digest, or undefined
  // when not modelled here.
  function wholeHashes(pairs) {
    const scopeOf = ([scope]) => scope.endsWith("/") ? scope.slice(0, -1) : scope;
    const asked = pairs.map(pair => pair[0].includes("*") ? [pair[1], ""] : [pair[1], scopeOf(pair)]);
    const found = entriesAt(asked);
    const roots = distinct(found.flatMap((at, i) => pairs[i][0].endsWith("/") && at?.mode === TREE &&
      !(pairs[i][0] + "\0" + at.oid in wholes) ? [at.oid] : []));
    readDeep(roots);
    const lists = roots.map(filesBelow);
    digestBlobs([...lists.flatMap(list => list ? list.map(([, blob]) => blob) : []),
      ...found.flatMap((at, i) => !pairs[i][0].endsWith("/") && at && regular(at.mode) ? [at.oid] : [])]);
    found.forEach((at, i) => {
      const [scope] = pairs[i];
      const index = roots.indexOf(at?.oid);
      if (!scope.endsWith("/") || index < 0 || !lists[index] || scope + "\0" + at.oid in wholes) return;
      wholes[scope + "\0" + at.oid] = digest(JSON.stringify(lists[index].map(([path, blob]) => [scopeOf(pairs[i]) + "/" + path, blobDigests[blob]])
        .sort((a, b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)));
    });
    return found.map((at, i) => {
      const [scope] = pairs[i];
      if (at === undefined) return undefined;
      if (at === null) return EMPTY_WHOLE;
      if (scope.endsWith("/")) return at.mode === TREE ? wholes[scope + "\0" + at.oid] : EMPTY_WHOLE;
      return regular(at.mode) ? digest(JSON.stringify([[scope, blobDigests[at.oid]]])) : undefined;
    });
  }
  // The region digest of one blob, as regionHashSource gives it for the
  // blob `git cat-file blob` reads (`bytes` when a batch already read it).
  function regionOf(entry, oid, bytes) {
    const key = JSON.stringify([entry.id, entry.file, entry.selector, oid]);
    if (!(key in regions)) {
      const text = (bytes ?? git(["cat-file", "blob", oid])).toString("utf8");
      try {
        regions[key] = { value: regionHashSource(text, entry) };
      } catch (error) {
        regions[key] = { error };
      }
    }
    if (regions[key].error) throw regions[key].error;
    return regions[key].value;
  }
  // Digests for { entry, revision } pairs ahead of their use. A failure here
  // only leaves the pair to be read again, and reported, where it is used.
  function prefetch(pairs) {
    try {
      const asked = pairs.filter(({ entry }) => entry.selector);
      const found = entriesAt(asked.map(({ entry, revision }) => [revision, entry.file]));
      const wanted = Object.create(null);
      asked.forEach(({ entry }, i) => {
        if (found[i] && regular(found[i].mode)) (wanted[found[i].oid] ??= []).push(entry);
      });
      objects(Object.keys(wanted), "blob", (oid, bytes) => wanted[oid].forEach(entry => {
        try { regionOf(entry, oid, bytes); } catch { /* the memo holds the error */ }
      }));
    } catch { /* read again where used */ }
    try {
      wholeHashes(pairs.filter(({ entry }) => !entry.selector).map(({ entry, revision }) => [entry.path, revision]));
    } catch { /* read again where used */ }
  }

  function commitGraph() {
    if (graph !== undefined) return graph;
    graph = null;
    try {
      const parents = Object.create(null);
      const order = git(["rev-list", "--topo-order", "--parents", "HEAD"]).toString("ascii").trim().split("\n")
        .filter(Boolean).map(line => {
          const [commit, ...rest] = line.split(" ");
          parents[commit] = rest;
          return commit;
        });
      if (order.length) graph = { head: order[0], order, parents, slot: Object.create(null) };
    } catch { /* every question goes to Git itself */ }
    return graph;
  }
  // Inclusive ancestor bit sets, filled parents first (topological order
  // lists every commit before its parents).
  function ancestry() {
    const known = commitGraph();
    if (!known || known.bits) return known;
    if (known.unordered) return null;
    const count = known.order.length;
    const words = (count + 31) >>> 5;
    known.order.forEach((commit, i) => { known.slot[commit] = i; });
    const bits = new Uint32Array(count * words);
    for (let i = count - 1; i >= 0; i--) {
      bits[i * words + (i >>> 5)] |= 1 << (i & 31);
      for (const parent of known.parents[known.order[i]]) {
        const p = known.slot[parent];
        if (p === undefined || p <= i) {
          known.unordered = true;
          return null;
        }
        for (let w = 0; w < words; w++) bits[i * words + w] |= bits[p * words + w];
      }
    }
    known.words = words;
    known.bits = bits;
    return known;
  }
  const has = (known, i, j) => (known.bits[i * known.words + (j >>> 5)] & (1 << (j & 31))) !== 0;

  // The register files at each revision: the blob of the shared file and of
  // every fragment, and a key that changes exactly when Git's diff of the
  // register paths is not empty (null when not modelled here).
  function readRegisters(revisions) {
    const todo = distinct(revisions.filter(revision => !(revision in registers)));
    const dir = PROTECTED_FRAGMENTS.slice(0, -1);
    const found = entriesAt(todo.flatMap(revision => [[revision, CHANGES], [revision, dir]]));
    readTrees(found.filter((at, i) => i % 2 === 1 && at?.mode === TREE).map(at => at.oid));
    const blobs = [];
    todo.forEach((revision, i) => {
      const shared = found[2 * i];
      const fragments = found[2 * i + 1];
      registers[revision] = null;
      if (shared === undefined || fragments === undefined || (shared && !regular(shared.mode)) ||
          (fragments && fragments.mode !== TREE)) return;
      const oids = shared ? [shared.oid] : [];
      for (const name in fragments ? trees[fragments.oid] : {}) {
        const child = trees[fragments.oid][name];
        if (!child.ascii || child.mode === "160000") return;
        if (regular(child.mode) && isFragment(PROTECTED_FRAGMENTS, PROTECTED_FRAGMENTS + name)) oids.push(child.oid);
      }
      registers[revision] = { key: (shared ? shared.mode + " " + shared.oid : "-") + " " + (fragments ? fragments.oid : "-"), oids };
      blobs.push(...oids);
    });
    objects(distinct(blobs.filter(oid => !(oid in rowKeys))), "blob", (oid, bytes) => {
      rowKeys[oid] = rowKeysOf(bytes.toString("utf8"));
    });
  }
  function readAllRegisters() {
    if (registersRead) return;
    registersRead = true;
    try { readRegisters(["HEAD", ...(commitGraph()?.order ?? [])]); } catch { /* read per revision */ }
  }
  // Whether the register at `revision` holds the row, as registerFilesAt
  // and approvalIn decide it.
  function hasRow(revision, key) {
    if (!(revision in registers)) {
      try { readRegisters([revision]); } catch { /* asked below */ }
    }
    const known = registers[revision];
    if (known && known.oids.every(oid => oid in rowKeys)) return known.oids.some(oid => rowKeys[oid][key] === true);
    return registerFilesAt(root, revision, REGISTER).some(({ source }) => rowKeysOf(source.toString("utf8"))[key] === true);
  }
  // `git log --first-parent --full-history --format=%H <start> -- <register>`:
  // the first-parent commits whose register differs from their first parent's
  // (a root commit's from no register at all).
  function firstParentLog(start) {
    if (start in chains) return chains[start];
    readAllRegisters();
    const known = commitGraph();
    const tip = start === "HEAD" ? known?.head : start;
    if (known && tip in known.parents) {
      try {
        const list = [];
        for (let commit = tip; commit !== undefined; commit = known.parents[commit][0]) {
          const parent = known.parents[commit][0];
          if (!registers[commit] || (parent !== undefined && !registers[parent])) throw new Error("not modelled");
          if (registers[commit].key !== (parent === undefined ? "- -" : registers[parent].key)) list.push(commit);
        }
        chains[start] = list;
        return list;
      } catch { /* asked below */ }
    }
    return chains[start] = git(["--literal-pathspecs", "log", "--first-parent", "--full-history", "--format=%H", start, "--", ...REGISTER])
      .toString("ascii").trim().split("\n").filter(Boolean);
  }
  function parentsOf(commit) {
    const known = commitGraph();
    if (known && commit in known.parents) return known.parents[commit];
    return parentLists[commit] ??= git(["show", "-s", "--format=%P", commit]).toString("ascii").trim().split(" ").filter(Boolean);
  }
  // True when `commit` is `descendant` or one of its ancestors.
  function reaches(commit, descendant) {
    const known = ancestry();
    if (known && commit in known.slot && descendant in known.slot) return has(known, known.slot[descendant], known.slot[commit]);
    return git(["rev-list", "--max-count=1", commit, "--not", descendant]).length === 0;
  }
  // resolveSelfRow(root, REGISTER, ...) for one approval, step for step.
  function selfRow(approval) {
    const key = rowKey([approval.id, approval.hash, approval.commit, approval.reason]);
    readAllRegisters();
    if (!(key in provenance)) {
      try {
        provenance[key] = { value: resolveRow(key) };
      } catch (error) {
        provenance[key] = { error };
      }
    }
    if (provenance[key].error) throw provenance[key].error;
    return provenance[key].value;
  }
  function resolveRow(key) {
    if (!hasRow("HEAD", key)) return { commit: null, parents: ["HEAD"], mergedOnto: [] };
    const ambiguous = () => new Error("self row has no unambiguous introducing change");
    const mergedOnto = [];
    const introduction = start => {
      let commit;
      for (const revision of firstParentLog(start)) {
        if (!hasRow(revision, key)) break;
        commit = revision;
      }
      if (!commit) throw new Error("cannot resolve self row introduction");
      const parents = parentsOf(commit);
      if (!parents.length || hasRow(parents[0], key)) throw ambiguous();
      const carriers = parents.slice(1).filter(parent => hasRow(parent, key));
      if (!carriers.length) return { commit, parents };
      if (carriers.length !== 1) throw ambiguous();
      const found = introduction(carriers[0]);
      if (reaches(found.commit, parents[0])) throw ambiguous();
      mergedOnto.push(parents[0]);
      return found;
    };
    return { ...introduction("HEAD"), mergedOnto };
  }
  // objectIds for `<revision>:<path>` names, walking the trees read here; a
  // submodule or anything else not modelled is asked of Git in one batch.
  function objectIdsAt(list) {
    const walks = list.map(name => {
      const colon = name.indexOf(":");
      const revision = name.slice(0, colon);
      const path = name.slice(colon + 1);
      return colon > 0 && plainRevision(revision) && plainPath(path) ? { revision, parts: path.split("/"), depth: 0 } : null;
    });
    const asked = walks.filter(Boolean);
    lookup(asked.map(walk => walk.revision + "^{tree}"));
    for (const walk of asked) {
      const top = named[walk.revision + "^{tree}"];
      if (top?.type === "tree") walk.tree = top.oid;
    }
    for (let level = asked.filter(walk => walk.tree); level.length;) {
      readTrees(level.map(walk => walk.tree));
      const deeper = [];
      for (const walk of level) {
        const found = trees[walk.tree][walk.parts[walk.depth]];
        if (!found) walk.result = null;
        else if (walk.depth === walk.parts.length - 1) walk.result = found.mode === "160000" ? undefined : found.oid;
        else if (found.mode === TREE) {
          walk.tree = found.oid;
          walk.depth += 1;
          deeper.push(walk);
        } else walk.result = null;
      }
      level = deeper;
    }
    const rest = list.filter((name, i) => walks[i]?.result === undefined);
    const answers = objectIds(root, rest);
    let answer = 0;
    return walks.map(walk => walk?.result === undefined ? answers[answer++] : walk.result);
  }
  // The commit a name resolves to, as `cat-file --batch-check` resolves it:
  // with the same lookup (and no type hint) as `merge-base` and `show` use
  // for a name. Undefined when not modelled (a tag, an ambiguous name).
  function commitNamed(name) {
    try {
      const [found] = /^[0-9a-f]{4,64}$/.test(name) ? lookup([name]) : [undefined];
      return found === null || found?.type === "blob" || found?.type === "tree" ? null : found?.type === "commit" ? found.oid : undefined;
    } catch {
      return undefined;
    }
  }
  // `git show -s --format=%H%x00%P <commit>`, from the graph when the name
  // resolves to a commit in it.
  function show(commit) {
    if (!(commit in shown)) {
      const known = commitGraph();
      const oid = commitNamed(commit);
      shown[commit] = oid && known && oid in known.parents ? oid + "\0" + known.parents[oid].join(" ") + "\n"
        : git(["show", "-s", "--format=%H%x00%P", commit]);
    }
    return shown[commit];
  }
  // `git merge-base --is-ancestor <name> <target>` (true when it exits 0):
  // a name that resolves to no object, or to a blob or tree, is no ancestor.
  function isAncestorOf(name, target) {
    const known = ancestry();
    const tip = target === "HEAD" ? known?.head : target;
    if (known && tip in known.slot) {
      const oid = commitNamed(name);
      if (oid === null) return false;
      if (oid !== undefined) return oid in known.slot && has(known, known.slot[tip], known.slot[oid]);
    }
    return isAncestor(root, name, target);
  }

  return {
    prefetch,
    selfRow,
    show,
    isAncestor: isAncestorOf,
    // The merge rule's merges and parents whose object differs for an entry.
    prefetchMerges(merges, checked, keys) {
      const pairs = [];
      let at = 0;
      for (const { merge, parents } of merges) {
        checked.forEach(({ entry }, index) => {
          if (parents.some((parent, p) => keys[index][at + 1 + p] !== keys[index][at])) {
            for (const revision of [merge, ...parents]) pairs.push({ entry, revision });
          }
        });
        at += 1 + parents.length;
      }
      prefetch(pairs);
    },
    // Validate every approval's introducing commit and parents in one pass,
    // so their digests are read in batches before the approvals are judged.
    prefetchApprovals(approvals, entries) {
      try {
        lookup(distinct([...approvals.values()].map(approval => approval.commit).filter(name => /^[0-9a-f]{4,64}$/.test(name))));
      } catch { /* resolved one at a time */ }
      const pairs = [];
      for (const approval of approvals.values()) {
        const entry = entries.get(approval.id);
        if (!entry) continue;
        try {
          let found;
          if (approval.commit === "self") found = selfRow(approval);
          else {
            const record = show(approval.commit).toString("ascii").trim().split("\0");
            found = { commit: record[0], parents: record.length === 2 ? record[1].split(" ").filter(Boolean) : [], mergedOnto: [] };
          }
          for (const revision of [found.commit, ...found.parents, ...found.mergedOnto]) {
            if (revision !== null) pairs.push({ entry, revision });
          }
        } catch { /* judged where used */ }
      }
      prefetch(pairs);
    },
    wholeHash(scope, revision) {
      let value;
      try { [value] = wholeHashes([[scope, revision]]); } catch { value = undefined; }
      return value ?? historicalWholeHash(root, scope, revision);
    },
    regionHash(entry, revision) {
      const oid = fileAt(revision, entry.file);
      if (oid === undefined) return historicalRegionHash(root, entry, revision);
      if (oid === null) throw new Error("missing historical protected source");
      return regionOf(entry, oid);
    },
    regionOfBlob: regionOf,
    // readGitFile, with the blobs of prefetchFiles.
    fileBlob(revision, path) {
      const oid = fileAt(revision, path);
      if (oid === undefined) return readGitFile(root, revision, path);
      return oid === null ? null : fileBlobs[oid] ??= git(["cat-file", "blob", oid]);
    },
    prefetchFiles(revisions, paths) {
      try {
        const found = entriesAt(revisions.flatMap(revision => paths.map(path => [revision, path])));
        objects(distinct(found.flatMap(at => at && regular(at.mode) && !(at.oid in fileBlobs) ? [at.oid] : [])), "blob", (oid, bytes) => {
          fileBlobs[oid] = Buffer.concat([bytes]);
        });
      } catch { /* read again where used */ }
    },
    objectIds(list) {
      try {
        return objectIdsAt(list);
      } catch {
        return objectIds(root, list);
      }
    },
    fileMissing(revision, path) {
      const oid = fileAt(revision, path);
      return oid === undefined ? readGitFile(root, revision, path) === null : oid === null;
    },
    mergeBases(parents) {
      const known = parents.length === 2 ? ancestry() : null;
      const [a, b] = parents.map(parent => known?.slot[parent === "HEAD" ? known.head : parent]);
      if (a === undefined || b === undefined) {
        return git(["merge-base", "--all", ...(parents.length > 2 ? ["--octopus"] : []), ...parents], undefined, [0, 1])
          .toString("ascii").trim().split("\n").filter(Boolean);
      }
      // The best common ancestors: common ancestors that are no proper
      // ancestor of another common ancestor.
      const { words, bits, order } = known;
      const common = new Uint32Array(words);
      const below = new Uint32Array(words);
      for (let w = 0; w < words; w++) common[w] = bits[a * words + w] & bits[b * words + w];
      for (let k = 0; k < order.length; k++) {
        if ((common[k >>> 5] & (1 << (k & 31))) === 0) continue;
        for (let w = 0; w < words; w++) below[w] |= w === k >>> 5 ? bits[k * words + w] & ~(1 << (k & 31)) : bits[k * words + w];
      }
      return order.filter((commit, k) => ((common[k >>> 5] & ~below[k >>> 5]) & (1 << (k & 31))) !== 0);
    },
    // For a test: the first-parent register history, as computed here.
    firstParentLog,
  };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main(process.argv.slice(2), { cwd: process.cwd() });
