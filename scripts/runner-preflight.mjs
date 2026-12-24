#!/usr/bin/env node
/** Read-only worktree preflight. Run from the target checkout (even when this
 * script lives in another checkout). Categories are path hints, NOT permission
 * to discard, regenerate, or build on any outstanding change.
 * Exit 0: clean. Exit 1: dirty. Exit 2: cleanliness is unknown, never clean.
 * Inventory and runner procedure: docs/tree-hygiene.md, docs/runbooks/runner-preflight.md.
 */
import { spawnSync } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

// Exact paths only. For documents with generated blocks this classifies the
// *candidate* register, not the contents of any particular diff.
const registers = new Map(Object.entries({
  "README.md": "scripts/index.mjs; scripts/counts.mjs",
  "docs/package-index.md": "scripts/index.mjs",
  "docs/state-of-the-project.md": "scripts/counts.mjs; scripts/project-docs.mjs",
  "docs/research/bark-map.md": "scripts/counts.mjs; scripts/sources-check.mjs",
  "docs/architecture.md": "scripts/counts.mjs; scripts/arch-graph.mjs",
  "docs/frontier-todos.md": "scripts/frontier-todos.mjs",
  "docs/handoff/INDEX.md": "scripts/handoff-index.mjs",
  "docs/frontier/STATUS.md": "scripts/frontier-status.mjs",
  "docs/frontier/ASSUMPTIONS.md": "scripts/frontier-gates.mjs",
  "docs/frontier/GATES.md": "scripts/frontier-gates.mjs",
  "docs/audit/OPEN.md": "scripts/audit-status.mjs",
  "docs/audit/findings.json": "scripts/audit-status.mjs",
  "docs/audit/R3-OPEN.md": "scripts/r3-audit-status.mjs",
  "docs/claims.md": "scripts/claims.mjs",
  "docs/licences.md": "scripts/licence-check.mjs",
  "docs/dev-dependencies.md": "scripts/dependency-check.mjs",
  "docs/review/attack-surface.md": "scripts/review-surface.mjs",
  "docs/verification.md": "scripts/verify-index.mjs",
  "docs/compliance-hook-sites.md": "scripts/compliance-sites.mjs",
  "docs/frontier/recon-fences.md": "scripts/recon-fence-sites.mjs",
  "docs/serve-flags.md": "scripts/serve-doc.mjs",
  "docs/lifecycle.md": "scripts/lifecycle-doc.mjs",
  "docs/commands.md": "scripts/commands-doc.mjs",
  "docs/routes.md": "scripts/routes-doc.mjs",
  "docs/openapi.json": "scripts/openapi.mjs",
  "packages/api-client/src/generated.ts": "scripts/gen-api-client.mjs",
}));

// Known exact checkout-relative destinations; caller-chosen --out files are
// unknown unless their path is specifically inventoried. Never match whole
// directories such as docs/evidence/, fixtures/, or packages/.
const toolOutputs = new Map(Object.entries({
  ".bark-basis.jsonl": "packages/cli/src/commands/basis.ts",
  ".bark-lag.jsonl": "packages/cli/src/commands/lag.ts",
  ".bark-demo.html": "packages/cli/src/commands/demo.ts",
  ".bark-watch.json": "packages/cli/src/commands/liqalert.ts",
  ".bark-data/events.jsonl": "scripts/serve.mjs",
  ".bark-data/events.jsonl.decode-failures.jsonl": "scripts/serve.mjs",
  ".bark-data/events.jsonl.history-gaps.jsonl": "scripts/serve.mjs",
  ".bark-data/events.jsonl.pending.json": "scripts/serve.mjs",
  "labels.jsonl": "scripts/label-capture.mjs; scripts/label-decay.mjs",
  "docs/evidence/write-path-latest.json": "scripts/verify-chain.mjs",
  "docs/page-golden.txt": "packages/cli/test/page-contract.test.ts",
  "docs/page-golden.html": "packages/cli/test/page-html-golden.test.ts",
  "docs/calibration-golden.json": "scripts/calibration.mjs",
  "docs/calibration-synthetic.md": "scripts/calibration.mjs",
  "docs/e2e-golden.json": "scripts/e2e.mjs",
  "data/eval/split-ids.json": "scripts/eval-holdout.mjs",
  "docs/eval/holdout-latest.json": "scripts/eval-holdout.mjs",
  "docs/audit/labels-audit-sheet.jsonl": "scripts/audit-sample.mjs",
  "docs/audit/labels-audit-key.jsonl": "scripts/audit-sample.mjs",
  "dist/sbom.cdx.json": "scripts/sbom.mjs",
  "dist/perf-budgets-report.synthetic.json": "scripts/perf-budgets.mjs",
  "packages/frontier-migration/test/fixtures/localnet/f7-f8.localnet.json": "packages/frontier-migration/test/handoff.localnet.mjs",
}));

// Restricted filename layouts from the inventory, not a blanket fixture or
// evidence directory allowlist. This does not validate corpus contents.
const patternedOutputs = [
  [/^docs\/eval\/holdout-\d{4}-\d{2}-\d{2}\.md$/, "scripts/eval-holdout.mjs"],
  [/^fixtures\/recorded\/(?:devnet|mainnet-beta)\/(?:\.bark-capture-[A-Za-z0-9]{6}\/)?[1-9A-HJ-NP-Za-km-z]{32,44}-[1-9A-HJ-NP-Za-km-z]{12}\.recorded\.json$/, "scripts/capture-tx.mjs"],
  [/^fixtures\/recorded\/devnet\/[1-9A-HJ-NP-Za-km-z]{32,44}\/(?:\.bark-discover-[A-Za-z0-9]{6}\/)?(?:manifest|[0-9a-f]{32})\.recorded\.json$/, "scripts/discover-tx.mjs"],
  [/^packages\/frontier-solana\/test\/fixtures\/recorded\/devnet\/(?:meteora-probe\.\d{4}-\d{2}-\d{2}\.json|\.meteora-[A-Za-z0-9]{6}\/report)$/, "scripts/frontier/meteora-probe.mjs"],
];

// Every XY pair Git prints for the command in inspectTree(). Merge conflicts
// are DD, AU, UD, UA, DU, AA and UU. DA, DR, DC and DD also occur without a
// conflict, for a path removed from the index and re-added with `git add -N`.
// Git pairs no other letters, and prints "!!" only with --ignored, so any other
// value means that these bytes are not the listing we asked for.
const gitStatus = /^(?: [MTADRC]|[MTARC][ MTD]|D[ ADRCU]|A[AU]|U[ADU]|\?\?)$/;

// A hint from the path alone. An unmerged register is still a register here;
// the entry's status says that it has a conflict.
function classify(bytes) {
  const path = bytes.toString("utf8");
  // Non-UTF-8 filenames must not alias a known path after lossy decoding.
  // Preserve exact bytes for the runner as well as the readable approximation.
  if (!Buffer.from(path, "utf8").equals(bytes)) {
    return { path, pathBytesHex: bytes.toString("hex"), classification: "unknown" };
  }
  if (registers.has(path)) return { path, classification: "generated register", source: registers.get(path) };
  if (toolOutputs.has(path)) return { path, classification: "known tool output", source: toolOutputs.get(path) };
  for (const [pattern, source] of patternedOutputs) {
    if (pattern.test(path)) return { path, classification: "known tool output", source };
  }
  return { path, classification: "unknown" };
}

/** Parses porcelain v1 -z without line splitting, unquoting, or arrow parsing.
 * In -z mode rename/copy records put the destination first and original second.
 * Throws on anything but a complete listing: only an empty Buffer has no entries.
 */
export function parseStatus(buffer) {
  // Strings, arrays and plain objects would read as zero records, a false clean.
  if (!Buffer.isBuffer(buffer)) throw new Error("Git porcelain status must be a Buffer");
  const entries = [];
  let offset = 0;
  function next() {
    const end = buffer.indexOf(0, offset);
    if (end < 0 || end === offset) throw new Error("invalid or truncated Git porcelain record at byte " + offset);
    const record = buffer.subarray(offset, end);
    offset = end + 1;
    return record;
  }
  while (offset < buffer.length) {
    const start = offset;
    const record = next();
    // Not "ascii", which drops the top bit and would read byte 0xBF as "?".
    const status = record.toString("latin1", 0, 2);
    if (record.length < 4 || record[2] !== 32 || !gitStatus.test(status)) {
      throw new Error("invalid Git porcelain status at byte " + start);
    }
    const entry = { status, ...classify(record.subarray(3)) };
    if (/[RC]/.test(status)) {
      const original = classify(next());
      entry.originalPath = original.path;
      entry.originalClassification = original.classification;
      if (original.pathBytesHex !== undefined) entry.originalPathBytesHex = original.pathBytesHex;
      if (original.source !== undefined) entry.originalSource = original.source;
      // A move or copy across categories is not just ordinary output drift.
      if (original.classification !== entry.classification) {
        entry.classification = "unknown";
        delete entry.source;
      }
    }
    entries.push(entry);
  }
  return entries;
}

export function inspectTree(cwd = process.cwd()) {
  // Git status normally refreshes cached index stat information; the global
  // option prevents optional writes, including in a read-only runner .git.
  // Enumerate individual untracked files even if Git config says otherwise.
  const result = spawnSync("git", ["--no-optional-locks", "status", "--porcelain=v1", "-z", "--untracked-files=all", "--ignore-submodules=none"], {
    cwd, maxBuffer: 32 * 1024 * 1024,
  });
  if (result.error || result.status !== 0) throw new Error("Git status failed; worktree cleanliness is unknown");
  const entries = parseStatus(result.stdout);
  // Git warns about a directory it cannot read, skips it and still exits 0. An
  // empty listing with a warning is therefore not proof of a clean tree. A
  // listing with entries blocks the runner anyway and is reported as it is.
  if (entries.length === 0 && result.stderr.length > 0) {
    throw new Error("Git status printed a warning and no entries; worktree cleanliness is unknown (run git status for details)");
  }
  return { clean: entries.length === 0, entries };
}

function main() {
  const args = process.argv.slice(2);
  const json = args.includes("--json");
  try {
    if (args.length > 1 || args.length === 1 && !["--json", "--check"].includes(args[0])) {
      throw new Error("usage: node scripts/runner-preflight.mjs [--json|--check]");
    }
    const report = inspectTree();
    if (json) console.log(JSON.stringify(report));
    else if (report.clean) console.log("clean worktree");
    else {
      for (const entry of report.entries) {
        const original = entry.originalPath === undefined ? "" : " (from " + JSON.stringify(entry.originalPath) + ")";
        console.log(entry.status + " " + JSON.stringify(entry.path) + original + " — " + entry.classification);
      }
      console.log("dirty worktree; no changes made");
    }
    process.exitCode = report.clean ? 0 : 1;
  } catch (error) {
    if (json) console.log(JSON.stringify({ clean: false, entries: [], error: error.message }));
    else console.error(error.message);
    process.exitCode = 2;
  }
}

// Compare real paths. Node resolves symlinks in import.meta.url but not in
// argv, so a plain comparison made a run through a symlink skip main() and
// exit 0 without inspecting anything. The entry is not a file for `node -`.
function invokedDirectly() {
  const entry = process.argv[1];
  return Boolean(entry) && existsSync(entry) && realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url));
}

if (invokedDirectly()) main();
