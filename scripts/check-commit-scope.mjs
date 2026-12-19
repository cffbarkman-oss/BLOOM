#!/usr/bin/env node
/**
 * Inspect committed changes, not the staged index or working tree.
 * Usage: node scripts/check-commit-scope.mjs [--base <ref>] [--head <ref>]
 * Base precedence: --base, BARK_COMMIT_SCOPE_BASE, BARK_BASE_REF, origin/main.
 * The separate environment override lets CI supply the event's base commit
 * without changing the baseline of the other repository gates.
 */
import { pathToFileURL } from "node:url";
import { resolveBaseRef } from "./base-ref.mjs";
import { regionHashSource, WHOLE_PATHS, requiredWholePaths, parseRegister, approvalIntroducesDigest } from "./check-protected.mjs";
import { readGitFile, registerFilesAt, PROTECTED_REGISTER } from "./register-self-row.mjs";
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { createPublicKey, verify as verifySignature } from "node:crypto";
import { isAbsolute, relative, sep } from "node:path";
import { parseSkipRecord, skipFileForPrompt, validateSkipCommit } from "./skip-record.mjs";
import { git, nulFields } from "./security-scan-io.mjs";

const OID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const REGISTRY = "docs/audit/protected-regions.json";
const POLICY = "docs/audit/commit-scope.json";
// The approvals location: the shared file plus the fragment directory. A
// protected change may be approved by a row in either place. Both are docs
// paths outside every generated register, so changing a fragment falls under
// exactly the scope rules that changing the shared file does.
const APPROVALS = PROTECTED_REGISTER;
const ROUND2 = "d7704ce676d9fd72c921025260ffd8d06cc6ff7c";
// The runner supplied this already-accepted, pre-S99 history. It is a
// migration baseline, not permission to reuse a past Prompt trailer.
const ACCEPTED_SCOPE_SNAPSHOT = "54e95ed11e30a563a6ce60605e7137b3b504d014";
const ACCEPTED_SCOPE_COMMITS = new Map([
  ["wave4-84", "a7b56bd7d8917bedad4d462bfa6d8a2c3d3aab73"],
  ["astra-A06c", "8c9e3e765411e08bcbfdeac284f62ec57d8886f0"],
  ["astra-A07c", "1229fccc09308cfcc7b3b3f0662c5ff3575e6fb4"],
]);
// Owner pick A3 (8 Dec 2026 23:10): the nine round-4 Astra scope exceptions
// on frontier/round4-astra-2026-12 (lanes A65, A66 and A68, three commits),
// each accepted only on the full commit hash that introduced it. No pattern
// or range: a tenth row, or the same row on another commit, still needs
// independent runner authorization.
const A3_REASON = "owner pick A3, 8 Dec 2026 23:10: reviewed by rev-12a/b/c and fold-12; accepted by hash";
export const ACCEPTED_ROUND4_EXCEPTIONS = Object.freeze([
  { lane: "astra-A66", commit: "9ae671c234e5f8f347b5e241b92f4f48369ef8ed", path: "packages/launch/src/fees.ts", auditId: "AUD-050",
    subject: "astra-A66(fee-residual-within-bark): Implement Charlie's Q03 answer for AUD-050: rates are a basis of trade notional,", reason: A3_REASON },
  { lane: "astra-A66", commit: "9ae671c234e5f8f347b5e241b92f4f48369ef8ed", path: "packages/launch/src/config.ts", auditId: "AUD-105",
    subject: "astra-A66(fee-residual-within-bark): Implement Charlie's Q03 answer for AUD-050: rates are a basis of trade notional,", reason: A3_REASON },
  { lane: "astra-A66", commit: "9ae671c234e5f8f347b5e241b92f4f48369ef8ed", path: "packages/launch/test/launch.test.ts", auditId: "AUD-050",
    subject: "astra-A66(fee-residual-within-bark): Implement Charlie's Q03 answer for AUD-050: rates are a basis of trade notional,", reason: A3_REASON },
  { lane: "astra-A65", commit: "722db1f3251bb5ebddacc9fb380318ac8572efcb", path: "packages/execution/src/order-state.ts", auditId: "AUD-006",
    subject: "astra-A65(aud006-outcome-unknown): Implement Charlie's N1 answer for AUD-006 in protected recon execution code: the", reason: A3_REASON },
  { lane: "astra-A65", commit: "722db1f3251bb5ebddacc9fb380318ac8572efcb", path: "packages/execution/test/order-state.test.ts", auditId: "AUD-006",
    subject: "astra-A65(aud006-outcome-unknown): Implement Charlie's N1 answer for AUD-006 in protected recon execution code: the", reason: A3_REASON },
  { lane: "astra-A68", commit: "76141e2f48130a81baf1a9294490dc4544eb8875", path: "packages/execution/src/copy-trade.ts", auditId: "AUD-041",
    subject: "astra-A68(q14-alerts-copy-sniper): Apply Charlie's Q14 answer: keep copy-trade and sniper research code but keep ex", reason: A3_REASON },
  { lane: "astra-A68", commit: "76141e2f48130a81baf1a9294490dc4544eb8875", path: "packages/execution/test/copy-trade.test.ts", auditId: "AUD-041",
    subject: "astra-A68(q14-alerts-copy-sniper): Apply Charlie's Q14 answer: keep copy-trade and sniper research code but keep ex", reason: A3_REASON },
  { lane: "astra-A68", commit: "76141e2f48130a81baf1a9294490dc4544eb8875", path: "packages/execution/src/sniper.ts", auditId: "AUD-042",
    subject: "astra-A68(q14-alerts-copy-sniper): Apply Charlie's Q14 answer: keep copy-trade and sniper research code but keep ex", reason: A3_REASON },
  { lane: "astra-A68", commit: "76141e2f48130a81baf1a9294490dc4544eb8875", path: "packages/execution/test/sniper.test.ts", auditId: "AUD-042",
    subject: "astra-A68(q14-alerts-copy-sniper): Apply Charlie's Q14 answer: keep copy-trade and sniper research code but keep ex", reason: A3_REASON },
].map(Object.freeze));
// Dated exception (19 Dec 2026, T3 under Charlie's standing delegation;
// queue item sec-aud126-serve-dev-key-fix1, BLOOM #395). AUD-126 stopped
// `scripts/serve.mjs` printing its dev API key, so the old display anchor
// (the line that printed the key) no longer exists. Both AUD-126 ranges were
// re-anchored wider, never narrower. Each row pins one round-2 entry by its
// exact id and bytes, and its only accepted replacement by its exact bytes
// (anchors and stored digest included). Any other change to these two
// entries, and any change to every other round-2 entry, still fails.
const AUD126_REASON = "19 Dec 2026, sec-aud126-serve-dev-key-fix1: AUD-126 removed the key-printing anchor; both ranges re-anchored wider";
const aud126Entry = (name, start, end, sha256) => ({
  id: "scripts/serve.mjs#" + name, file: "scripts/serve.mjs",
  selector: { kind: "range", name, start, end }, auditIds: ["AUD-126"], sha256,
});
const deepFreeze = value => {
  if (value && typeof value === "object") for (const child of Object.values(value)) deepFreeze(child);
  return Object.freeze(value);
};
export const ACCEPTED_BASELINE_REANCHORS = deepFreeze([
  { date: "2026-12-19", auditId: "AUD-126", reason: AUD126_REASON,
    from: aud126Entry("development credential display",
      "console.log(\"  dev key   : \" + devKey.key);",
      "console.log(\"  not persisted; a restart issues a new key. Do not use this key outside localhost.\");",
      "e63f466797ba744fcd6a7f67e1310741bc6439fe8ead9d15869e87aa2a6cc61e"),
    to: aud126Entry("development credential display",
      "console.log(\"  url       : http://127.0.0.1:\" + bound);",
      "console.log(\"  GET /health  /metrics  /trades  /tokens/search  /launches\");",
      "b15849c3efefe939111def6df582056c127b2abaf104527938121817c2a6d0c5") },
  { date: "2026-12-19", auditId: "AUD-126", reason: AUD126_REASON,
    from: aud126Entry("development credential issuance",
      "// One dev key, printed once. It is not persisted, so a restart issues a new one - which is correct",
      "const keys = new KeyStore([devKey.record]);",
      "3f77ef654ed5f9ac0264531acb0677942efa9a9c57f22051e6d34b3f4193aea1"),
    to: aud126Entry("development credential issuance",
      "mkdirSync(dataDir, { recursive: true });",
      "const keys = new KeyStore([devKey.record]);",
      "9abf703983439e59504c6e33b13df9c458c10004fe9ad3a3e36e7d196c7be703") },
]);

/**
 * Every round-2 protected region must stay in the current registry byte for
 * byte (key order included). The only alternative is an accepted re-anchor
 * row: its `from` equals the round-2 entry exactly, and the registry then
 * holds exactly one entry with that id, equal to its `to` exactly. Returns
 * the error lines; an empty list means the baseline holds.
 */
export function checkRound2Baseline({ original, registry, reanchors = ACCEPTED_BASELINE_REANCHORS }) {
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const errors = [];
  for (const entry of original.regions) {
    if (registry.regions.some(current => same(current, entry))) continue;
    const reanchor = reanchors.find(row => same(row.from, entry));
    const withId = registry.regions.filter(current => current?.id === entry.id);
    if (reanchor && withId.length === 1 && same(withId[0], reanchor.to)) continue;
    errors.push("missing or altered baseline protected region: " + entry.id);
  }
  return errors;
}

const SOL = /^wave4-\d{2,3}$/;
const ASTRA = /^astra-[A-Z]\d{2}[a-z]?(?:-\d+)?$/;

// Exact generated outputs, not a blanket docs directory exemption.
const RUNNER_REGISTERS = new Set([
  "README.md", "docs/package-index.md", "docs/architecture.md", "docs/state-of-the-project.md",
  "docs/research/bark-map.md", "docs/audit/OPEN.md", "docs/handoff/INDEX.md",
  "docs/audit/findings.json", "docs/frontier/STATUS.md", "docs/frontier-todos.md",
  "docs/frontier/GATES.md", "docs/frontier/ASSUMPTIONS.md",
  "docs/verification.md", "docs/dev-dependencies.md", "docs/licences.md",
  "docs/review/attack-surface.md", "docs/claims.md", "docs/commands.md", "docs/routes.md",
  "docs/serve-flags.md", "docs/lifecycle.md", "docs/sbom.md",
]);

// The only scope exception in the two committed pre-policy prompts.
const INITIAL_POLICY = { version: 1, allow: [{
  prompt: "wave4-84", path: "scripts/frontier-reconcile-mutations.synthetic.mjs",
  reason: "S84 step 1 explicitly permits pinning the mutation child test reporter.",
}] };

// Git parses actual trailers, including folded values and multiple Prompt keys.
// Do not classify commits from subject text or arbitrary body lines.
export function parseCommitRecords(records, { subjects = false } = {}) {
  const fields = nulFields(records);
  const stride = subjects ? 5 : 3;
  if (fields.length % stride !== 0) throw new Error("invalid commit records");
  const commits = [];
  for (let i = 0; i < fields.length; i += stride) {
    const [id, parentField, prompts, subject, results] = fields.slice(i, i + stride);
    const parents = parentField ? parentField.split(" ") : [];
    if (!OID.test(id) || parents.some(parent => !OID.test(parent))) {
      throw new Error("invalid commit identity");
    }
    commits.push({ id, parents, prompts: prompts.split("\x1f").map(value => value.trim()), ...(subjects ? { subject, results: results.split("\x1f").map(value => value.trim()) } : {}) });
  }
  return commits;
}

export const COMMIT_FORMAT = "--format=%H%x00%P%x00%(trailers:key=Prompt,valueonly,separator=%x1f,unfold=true)%x00%s%x00%(trailers:key=Result,valueonly,separator=%x1f,unfold=true)";

function inScope(path, scope) {
  if (scope === "packages/frontier-*/") return /^packages\/frontier-[^/]+(?:\/|$)/.test(path);
  return scope.endsWith("/") ? path === scope.slice(0, -1) || path.startsWith(scope) : path === scope;
}

// Non-lane subjects used by review reports, review-fix PRs, and CI-only
// changes. These do not take a Prompt trailer and have no authority to
// rewrite Sol/Astra scope policy. `ci:` (no parentheses) is included so
// existing CI commits such as bark-recon #16 classify correctly.
const REVIEW_SUBJECT = /^review\([^()]+\): /;
const REVIEW_FIX_SUBJECT = /^fix\(review-[a-z0-9-]+\): /;
const CI_SUBJECT = /^ci(?:\([^()]+\))?: /;
// The queue item a non-lane commit names. A bare `ci: ` names none.
const SUBJECT_ITEM = [/^fix\(review-([a-z0-9-]+)\): /, /^review\(([^()]+)\): /, /^ci\(([^()]+)\): /];
// Owner pick A7 (8 Dec 2026 23:10): the queue runner writes each item's
// declared areas outside every worktree and checkout. Charlie t251u (15 Dec
// 2026): CI now runs on GitHub-hosted runners, which cannot read a file on the
// server, so the queue runner also publishes the same TSV to the queue-areas
// branch of this repository. A CI run reads it from the remote-tracking ref
// that its checkout fetched (never from the pull request's own tree), and a
// missing or unreadable ref fails the gate, as a missing file always did.
export const TRUSTED_AREAS_REF = "refs/remotes/origin/queue-areas";
export const TRUSTED_AREAS_PATH = "commit-scope-areas.tsv";
// Charlie t253u (16 Dec 2026): queue agents push with the same GitHub identity
// as the publisher, so write access to the branch is not trust. The publisher
// signs every TSV it publishes with an Ed25519 key that only the queue host's
// bark user can read (agents and the runner account cannot), and puts the
// signature beside it: base64 of the signature over AREAS_SIGNATURE_DOMAIN
// followed by the exact TSV bytes. CI verifies it against the public key
// pinned here, never one taken from the branch or the pull request's tree; a
// missing or invalid signature fails the gate. Changing this key is a change to
// this checker, which is a reviewed code change as before.
export const TRUSTED_AREAS_SIGNATURE_PATH = "commit-scope-areas.tsv.sig";
export const AREAS_SIGNATURE_DOMAIN = "bark-queue-areas/v1\n";
export const AREAS_VERIFY_KEY = "MCowBQYDK2VwAyEAAHPP3DlqEWQ3J6v+eJ8rYCRWIXtBoCQznrB3o71u5pA=";
const SIGNATURE_TEXT = /^[A-Za-z0-9+/]{86}==\n?$/;

// True only for a well-formed Ed25519 signature by publicKey (SPKI DER, base64)
// over the domain and the exact bytes of tsv.
export function verifyAreasSignature(tsv, signature, publicKey = AREAS_VERIFY_KEY) {
  try {
    if (!Buffer.isBuffer(tsv) || signature === null || signature === undefined || signature.length > 200) return false;
    const text = Buffer.isBuffer(signature) ? signature.toString("latin1") : String(signature);
    if (!SIGNATURE_TEXT.test(text)) return false;
    const key = createPublicKey({ key: Buffer.from(publicKey, "base64"), format: "der", type: "spki" });
    if (key.asymmetricKeyType !== "ed25519") return false;
    const raw = Buffer.from(text.trim(), "base64");
    if (raw.length !== 64) return false;
    return verifySignature(null, Buffer.concat([Buffer.from(AREAS_SIGNATURE_DOMAIN, "utf8"), tsv]), key, raw);
  } catch {
    return false;
  }
}
const ITEM_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

function classify({ subject, prompts, results }) {
  const text = subject ?? "";
  if (REVIEW_FIX_SUBJECT.test(text)) return "review-fix";
  if (REVIEW_SUBJECT.test(text)) return "review";
  if (CI_SUBJECT.test(text)) return "ci";
  const prompt = prompts[0];
  if (prompts.length !== 1) return null;
  const skip = /^r3-runner\(skip\): (astra-[A-Z]\d{2}[a-z]?(?:-\d+)?)(?:\s|$)/.exec(text);
  // The skip form has no authority to change a register or implementation; it
  // must be a distinct commit with exactly one matching Result and Prompt.
  if (text.startsWith("r3-runner(skip)")) {
    return skip?.[1] === prompt && results?.length === 1 && results[0] === "skipped" ? "runner-skip" : null;
  }
  if (results?.some(value => value.toLowerCase() === "skipped")) return null;
  const named = /^([^() ]+)\([^()]+\): /.exec(text)?.[1];
  if (named === prompt && SOL.test(prompt)) return "sol";
  if (named === prompt && ASTRA.test(prompt)) return "astra";
  if (named === "r2-rebase" && ["", "r2-rebase", "r2-status"].includes(prompt)) return "runner";
  if (named === "r3-runner" && ["", "r3-runner", "r3-status"].includes(prompt)) return "runner";
  return null;
}

function validFile(path) {
  return typeof path === "string" && path.split("/").every(
    part => part && part !== "." && part !== ".." && !/[\\*?\[\]\x00-\x1f]/.test(part));
}

function implementation(path) {
  return /^(?:packages\/frontier-[^/]+|programs|apps)(?:\/|$)/.test(path);
}

function recon(path) {
  return path.startsWith("packages/") && !implementation(path);
}

function policyEntries(policy, ids) {
  if (policy?.version !== 1 || !Array.isArray(policy.allow)) throw new Error("invalid commit scope policy");
  const result = new Map();
  for (const row of policy.allow) {
    if (row === null || typeof row !== "object" || Array.isArray(row)) throw new Error("invalid scope exception row");
    const { prompt, path, auditId, reason } = row;
    if (typeof prompt !== "string" || !validFile(path)) throw new Error("invalid scope exception prompt or path");
    let canonical;
    if (SOL.test(prompt)) {
      if (Object.keys(row).some(key => !["prompt", "path", "reason"].includes(key)) ||
          typeof reason !== "string" || !reason.trim()) throw new Error("wave4 exception needs exact reason");
      canonical = JSON.stringify({ prompt, path, reason });
    } else if (ASTRA.test(prompt)) {
      if (Object.keys(row).some(key => !["prompt", "path", "auditId"].includes(key)) ||
          !recon(path) || typeof auditId !== "string" || !/^AUD-\d{3}$/.test(auditId) || (ids !== undefined && !ids.has(auditId))) {
        throw new Error("Astra exception needs a registered audit ID and exact recon file");
      }
      canonical = JSON.stringify({ prompt, path, auditId });
    } else throw new Error("invalid scope exception prompt");
    const key = prompt + "\0" + path;
    if (result.has(key)) throw new Error("duplicate scope exception");
    result.set(key, canonical);
  }
  return result;
}

// Authorization is an input independent of the candidate policy and its
// digest approvals. Historical grants are bound to the accepted commit;
// new grants require an exact single parent and the same prompt/path/ID
// or reason. A grant does not waive the separate protected-digest check.
export function buildScopeAuthorization({ acceptedPolicy = { version: 1, allow: [] },
  acceptedCommits = new Map(), acceptedRows = [], external = { version: 1, allow: [] } } = {}) {
  const result = new Map();
  for (const [key, row] of policyEntries(acceptedPolicy)) {
    const commit = acceptedCommits.get(JSON.parse(row).prompt);
    if (typeof commit !== "string" || !OID.test(commit)) throw new Error("accepted scope exception has no independent commit binding");
    result.set(key, { row, commit });
  }
  // Rows accepted one by one, each bound to its own introducing commit.
  for (const { lane, commit, path, auditId } of acceptedRows) {
    if (typeof commit !== "string" || !OID.test(commit)) throw new Error("accepted scope exception has no independent commit binding");
    const [[key, row]] = policyEntries({ version: 1, allow: [{ prompt: lane, path, auditId }] });
    if (result.has(key)) throw new Error("duplicate accepted scope exception");
    result.set(key, { row, commit });
  }
  if (external?.version !== 1 || !Array.isArray(external.allow) ||
      Object.keys(external).some(key => !["version", "allow", "synthetic"].includes(key)) ||
      (Object.hasOwn(external, "synthetic") && external.synthetic !== true)) {
    throw new Error("invalid independent runner scope manifest");
  }
  for (const grant of external.allow) {
    if (grant === null || typeof grant !== "object" || Array.isArray(grant)) throw new Error("invalid runner scope grant");
    const { parent, ...policyRow } = grant;
    if (typeof parent !== "string" || !OID.test(parent)) throw new Error("runner scope grant needs exact parent commit");
    const [[key, row]] = policyEntries({ version: 1, allow: [policyRow] });
    if (result.has(key)) throw new Error("duplicate independent runner scope grant");
    result.set(key, { row, parent });
  }
  return result;
}

// No candidate-relative path, checkout file or symlink into the checkout may
// provide runner input. The runner controls the path and bytes.
function readOutsideWorktree(root, path) {
  if (!isAbsolute(path)) throw new Error();
  const actual = realpathSync(path);
  const fromRoot = relative(realpathSync(root), actual);
  if (fromRoot === "" || (fromRoot !== ".." && !fromRoot.startsWith(".." + sep) && !isAbsolute(fromRoot))) throw new Error();
  const stat = lstatSync(actual);
  if (!stat.isFile() || stat.size > 1024 * 1024) throw new Error();
  return readFileSync(actual, "utf8");
}

export function readExternalScopeAuthorization(root, manifestPath) {
  if (manifestPath === undefined) return { version: 1, allow: [] };
  try {
    return JSON.parse(readOutsideWorktree(root, manifestPath));
  } catch {
    throw new Error("independent runner scope manifest must be readable JSON outside the worktree");
  }
}

// The queue's TSV form: a `#`-prefixed header naming `id` and `areas`
// columns, comma-separated areas, a trailing `/` for a directory and `-` for
// none. Any malformed header, row or duplicate id fails the whole file; an
// item whose own areas are malformed maps to null, which every commit naming
// that item fails on.
export function parseCommitScopeAreas(text) {
  const lines = text.split("\n").map(line => line.replace(/\r$/, ""));
  const header = (lines[0] ?? "").replace(/^#/, "").split("\t").map(cell => cell.trim());
  const idColumn = header.indexOf("id");
  const areasColumn = header.indexOf("areas");
  if (idColumn < 0 || areasColumn < 0) throw new Error("commit scope areas file needs id and areas columns");
  const items = new Map();
  for (const line of lines.slice(1)) {
    if (!line.trim() || line.startsWith("#")) continue;
    const cells = line.split("\t");
    const id = cells[idColumn]?.trim();
    const raw = cells[areasColumn]?.trim();
    if (!id || !ITEM_ID.test(id) || raw === undefined) throw new Error("invalid commit scope areas row");
    if (items.has(id)) throw new Error("duplicate commit scope areas item: " + id);
    const areas = raw === "-" || raw === "" ? [] : raw.split(",").map(area => area.trim());
    items.set(id, areas.every(area => validFile(area.endsWith("/") ? area.slice(0, -1) : area)) ? areas : null);
  }
  return items;
}

// Outside CI the areas are checked only when a file is named. In CI a
// missing or unreadable source fails; it never means "not checked". The
// source is the file named by BARK_COMMIT_SCOPE_AREAS_FILE when it is set (a
// self-hosted runner service sets it), else the trusted ref above.
export function readCommitScopeAreas(root, { file, ci = false, trustedRef = TRUSTED_AREAS_REF, publicKey = AREAS_VERIFY_KEY } = {}) {
  if (file === undefined && !ci) {
    return { notice: "commit scope notice: item areas not checked (no BARK_COMMIT_SCOPE_AREAS_FILE outside CI)" };
  }
  let text;
  let signed = true;
  try {
    if (file !== undefined) text = readOutsideWorktree(root, file);
    else {
      const blob = readGitFile(root, trustedRef, TRUSTED_AREAS_PATH);
      if (blob === null || blob.length > 1024 * 1024) throw new Error();
      signed = verifyAreasSignature(blob, readGitFile(root, trustedRef, TRUSTED_AREAS_SIGNATURE_PATH), publicKey);
      text = blob.toString("utf8");
    }
  } catch {
    throw new Error(file === undefined
      ? "commit scope areas must be readable at " + trustedRef + ":" + TRUSTED_AREAS_PATH
      : "commit scope areas file must be a readable file outside the worktree: " + file);
  }
  if (!signed) {
    throw new Error("commit scope areas at " + trustedRef + " lack a valid publisher signature in " + TRUSTED_AREAS_SIGNATURE_PATH);
  }
  return { areas: parseCommitScopeAreas(text) };
}

function itemAreaErrors(commit, paths, itemAreas) {
  const item = SUBJECT_ITEM.map(pattern => pattern.exec(commit.subject ?? "")?.[1]).find(Boolean);
  if (item === undefined) return [commit.id + ": subject names no queue item for the areas check"];
  if (!itemAreas.has(item)) return [commit.id + ": queue item " + item + " is not in the areas file"];
  const areas = itemAreas.get(item);
  if (areas === null) return [commit.id + ": queue item " + item + " has malformed areas in the areas file"];
  return paths.filter(path => !areas.some(area => area.endsWith("/") ? path.startsWith(area) : path === area))
    .map(path => commit.id + ": " + path + " is outside the declared areas of queue item " + item);
}

function independentlyDeclared(entries, authorization) {
  return [...entries].every(([key, row]) => authorization.get(key)?.row === row);
}

function astraOutside(path) {
  return !(implementation(path) || path.startsWith("docs/") ||
    path.startsWith("scripts/frontier-") || path.startsWith("scripts/frontier/") ||
    path.startsWith(".github/workflows/") || !path.includes("/"));
}

function checkRound3Commit({ commit, byFile, changedPaths, readSource, readPolicy, auditIds, protectedApproval, validateRunnerSkip, scopeAuthorization, itemAreas }) {
  const { id, parents, prompts } = commit;
  // A merge commit (including GitHub's synthetic pull_request merge at
  // github.sha) has no runner subject or Prompt trailer. The first-parent
  // commits in the range are still classified; unique merge resolutions
  // are a known, accepted gap for this exemption.
  if (parents.length >= 2) return [];
  const kind = classify(commit);
  if (!kind) return [id + ": invalid round3 subject/Prompt classification"];
  if (!parents.length) return [id + ": round3 commit has no parent"];
  if (kind === "review" || kind === "review-fix" || kind === "ci") {
    // Unchecked without an areas file, or when marked (literal true) as reachable from the P3 trunk boundary.
    return itemAreas && commit.beforeAreasBoundary !== true ? itemAreaErrors(commit, [...new Set(changedPaths(parents[0], id))], itemAreas) : [];
  }
  if (kind === "runner-skip") {
    const expected = "docs/frontier/skips/" + skipFileForPrompt(prompts[0]);
    if (parents.length !== 1 || JSON.stringify(changedPaths(parents[0], id)) !== JSON.stringify([expected])) {
      return [id + ": runner skip must add only the matching skip record"];
    }
    try {
      // Verify the immutable blob and its exact introduction, not a later
      // edit or an inferred skip record. Missing validator fails closed.
      validateRunnerSkip(commit, expected);
    } catch {
      return [id + ": invalid runner skip record or provenance"];
    }
    return [];
  }
  const allowed = policyEntries(readPolicy(id), auditIds(id));
  if (!independentlyDeclared(allowed, scopeAuthorization)) {
    return [id + ": scope exception declaration lacks independent runner authorization"];
  }
  const errors = [];
  for (const parent of parents) {
    const paths = [...new Set(changedPaths(parent, id))];
    const scopes = requiredWholePaths(paths);
    const demanded = new Set();
    for (const path of paths) {
      const prefix = id + " (parent " + parent + "): " + path;
      const key = prompts[0] + "\0" + path;
      const grant = scopeAuthorization.get(key);
      const exception = allowed.has(key) && (grant?.commit === id ||
        (parents.length === 1 && grant?.parent === parent));
      if (allowed.has(key) && !exception) {
        errors.push(prefix + ": scope exception not bound to the independently authorized commit or parent");
        continue;
      }
      if (kind === "runner") {
        if (!RUNNER_REGISTERS.has(path)) errors.push(prefix + ": runner path is not a generated register");
        continue;
      }
      const scope = scopes.find(scope => inScope(path, scope));
      const whole = scope && { id: "whole:" + scope, path: scope };
      // Named regions may share a file with a broader package seal.
      const demand = entry => {
        if (kind === "sol" && !exception) {
          errors.push(prefix + ": " + (entry.selector ? "protected region changed: " + entry.id : "protected path changed"));
        } else if (!demanded.has(entry.id)) {
          demanded.add(entry.id);
          if (!protectedApproval(commit, entry)) errors.push(prefix + ": missing commit-bound approval for " + entry.id);
        }
      };
      if (kind === "astra" && astraOutside(path) && !exception) {
        errors.push(prefix + ": Astra path needs a prompt/audit exception");
        continue;
      }
      if (kind === "sol" && (implementation(path) || whole) && !exception) {
        errors.push(prefix + ": protected path changed");
        continue;
      }
      if (whole) demand(whole);
      for (const region of byFile.get(path) ?? []) {
        try {
          if (regionHashSource(readSource(parent, path), region) !== regionHashSource(readSource(id, path), region)) {
            demand(region);
          }
        } catch {
          errors.push(prefix + ": missing or ambiguous protected region: " + region.id);
        }
      }
    }
  }
  return errors;
}

export function checkCommitScope({ commits, registry, changedPaths, readSource, readPolicy,
  auditIds, protectedApproval, headPaths, validateRunnerSkip, scopeAuthorization = new Map(), itemAreas }) {
  const errors = [];
  const byFile = new Map();
  if (registry.version !== 1 || registry.normalization !== "CRLF-to-LF only" ||
      !Array.isArray(registry.regions) || !Array.isArray(registry.wholePaths)) {
    throw new Error("invalid protected registry");
  }
  const scopes = registry.wholePaths.map(entry => entry.path).sort();
  const legacyScopes = JSON.stringify([...WHOLE_PATHS].sort());
  const currentScopes = JSON.stringify(requiredWholePaths(headPaths ?? []).sort());
  if (JSON.stringify(scopes) !== legacyScopes && JSON.stringify(scopes) !== currentScopes) {
    throw new Error("invalid protected whole-path scope");
  }
  const ids = new Set();
  for (const region of registry.regions) {
    if (!region.id || ids.has(region.id) || typeof region.file !== "string" || !region.selector) {
      throw new Error("invalid protected region");
    }
    ids.add(region.id);
    if (!byFile.has(region.file)) byFile.set(region.file, []);
    byFile.get(region.file).push(region);
  }
  let checked = 0;
  for (const commit of commits) {
    const { id, parents, prompts } = commit;
    if (commit.round3) {
      checked++;
      errors.push(...checkRound3Commit({ commit, byFile, changedPaths, readSource, readPolicy, auditIds, protectedApproval, validateRunnerSkip, scopeAuthorization, itemAreas }));
      continue;
    }
    if (!prompts.some(prompt => prompt.startsWith("wave3-"))) continue;
    checked++;
    if (!parents.length) {
      errors.push(id + ": wave3 commit has no parent");
      continue;
    }
    // Every parent edge matters. An eventual revert in another commit, or an
    // unchanged merge result relative to one parent, is not an exemption.
    for (const parent of parents) {
      for (const path of new Set(changedPaths(parent, id))) {
        const prefix = id + " (parent " + parent + "): " + path;
        if (WHOLE_PATHS.some(scope => inScope(path, scope))) {
          errors.push(prefix + ": protected path changed");
          continue;
        }
        const regions = byFile.get(path);
        if (!regions) continue;
        let before, after;
        try {
          before = readSource(parent, path);
          after = readSource(id, path);
        } catch {
          errors.push(prefix + ": cannot read both protected source versions");
          continue;
        }
        for (const region of regions) {
          try {
            if (regionHashSource(before, region) !== regionHashSource(after, region)) {
              errors.push(prefix + ": protected region changed: " + region.id);
            }
          } catch {
            errors.push(prefix + ": missing or ambiguous protected region: " + region.id);
          }
        }
      }
    }
  }
  return { checked, errors };
}

function readSource(commit, path) {
  const entries = nulFields(git(["--literal-pathspecs", "ls-tree", "-z", commit, "--", path]));
  if (entries.length !== 1) throw new Error("missing source blob");
  const entry = /^(?:100644|100755) blob ([0-9a-f]{40,64})\t([\s\S]+)$/.exec(entries[0]);
  if (!entry || !OID.test(entry[1]) || entry[2] !== path) throw new Error("invalid source blob");
  return new TextDecoder("utf-8", { fatal: true }).decode(git(["cat-file", "blob", entry[1]]));
}

// A row in a later commit (even a valid historical row) is not an approval
// of an earlier round-3 edit; the changed region and self row must coincide.
export function commitBoundApproval({ commit, entry, registryAt, approvalsAt, introducesDigest }) {
  try {
    const registered = registryAt(commit.id);
    const catalog = entry.selector ? registered.regions : registered.wholePaths;
    if (!catalog.some(candidate => candidate.id === entry.id &&
      (entry.selector ? candidate.file === entry.file && JSON.stringify(candidate.selector) === JSON.stringify(entry.selector) : candidate.path === entry.path))) return false;
    const parentRows = commit.parents.map(approvalsAt);
    return [...approvalsAt(commit.id).values()].some(approval =>
      approval.id === entry.id && approval.commit === "self" &&
      parentRows.every(rows => !rows.has(approval.id + ":" + approval.hash)) &&
      introducesDigest({ approval, entry, commit: commit.id, parents: commit.parents }));
  } catch { return false; }
}

function main() {
  try {
    const args = process.argv.slice(2);
    const opts = new Map();
    for (let i = 0; i < args.length; i += 2) {
      const [key, value] = args.slice(i, i + 2);
      if (!["--base", "--head"].includes(key) || opts.has(key) || !value || value.startsWith("-")) {
        throw new Error("usage: check-commit-scope.mjs [--base <ref>] [--head <ref>]");
      }
      opts.set(key, value);
    }
    const baseRef = opts.get("--base") ?? process.env.BARK_COMMIT_SCOPE_BASE ?? process.env.BARK_BASE_REF ?? "origin/main";
    const base = resolveBaseRef({ BARK_BASE_REF: baseRef }).commit;
    const head = resolveBaseRef({ BARK_BASE_REF: opts.get("--head") ?? "HEAD" }).commit;
    const registry = JSON.parse(readSource(head, REGISTRY));
    const records = parseCommitRecords(git([
      "log", "-z", COMMIT_FORMAT,
      base + ".." + head, "--",
    ]), { subjects: true });
    // Do not retrospectively classify round-2 integration commits. The
    // event base may be newer, but cannot redefine the round-3 boundary.
    const round3 = new Set(nulFields(git(["log", "-z", "--format=%H", head, "--not", ROUND2, "--"])));
    const afterBoundary = commitsAfterAreasBoundary({ head }); // P3: always the code constant, never an input.
    const root = process.cwd();
    const jsonAt = (revision, path) => JSON.parse(readSource(revision, path));
    const external = readExternalScopeAuthorization(root, process.env.BARK_COMMIT_SCOPE_AUTHORIZATION_FILE);
    if (external?.synthetic === true) throw new Error("synthetic runner scope manifest is not authorization");
    const { areas: itemAreas, notice } = readCommitScopeAreas(root, {
      file: process.env.BARK_COMMIT_SCOPE_AREAS_FILE, ci: Boolean(process.env.GITHUB_ACTIONS),
    });
    if (notice) console.log(notice);
    const commits = records.map(commit => ({
      ...commit, round3: round3.has(commit.id), beforeAreasBoundary: !afterBoundary.includes(commit.id),
    }));
    const scopeAuthorization = buildScopeAuthorization({
      acceptedPolicy: jsonAt(ACCEPTED_SCOPE_SNAPSHOT, POLICY),
      acceptedCommits: ACCEPTED_SCOPE_COMMITS,
      acceptedRows: ACCEPTED_ROUND4_EXCEPTIONS,
      external,
    });
    const readPolicy = revision => {
      const blob = readGitFile(root, revision, POLICY);
      // The two earlier S83/S84 commits predate the policy. No future
      // commit can omit its own policy file or inherit a later exception.
      if (blob === null && ["51198775bde4dbce21e84b99766f6787d0dbab3c", "a7b56bd7d8917bedad4d462bfa6d8a2c3d3aab73"].includes(revision)) {
        return INITIAL_POLICY;
      }
      if (blob === null) throw new Error("missing commit scope policy");
      return JSON.parse(blob.toString("utf8"));
    };
    const approvalsAt = revision => parseRegister(registerFilesAt(root, revision, APPROVALS));
    // Validate prospective declarations and syntax as well. A candidate's
    // own policy cannot confer authority, even before its introducing commit.
    if (!opts.has("--head")) {
      const entries = policyEntries(JSON.parse(readFileSync(POLICY, "utf8")),
        new Set(JSON.parse(readFileSync("docs/audit/findings.json", "utf8")).map(finding => finding.id)));
      if (!independentlyDeclared(entries, scopeAuthorization)) {
        throw new Error("prospective scope exception lacks independent runner authorization");
      }
    }
    // The split does not retire any named selector. Check the exact
    // round-2 entries so silently deleting one cannot expand either role.
    // Only the dated, exact-byte re-anchors in ACCEPTED_BASELINE_REANCHORS
    // may stand in for a round-2 entry.
    const baselineErrors = checkRound2Baseline({ original: jsonAt(ROUND2, REGISTRY), registry });
    if (baselineErrors.length) throw new Error(baselineErrors.join("\n"));
    const protectedApproval = (commit, entry) => commitBoundApproval({
      commit, entry, approvalsAt, registryAt: revision => jsonAt(revision, REGISTRY),
      introducesDigest: args => approvalIntroducesDigest({ root, ...args }),
    });
    const { checked, errors } = checkCommitScope({
      commits, registry, readSource, readPolicy, protectedApproval, scopeAuthorization, itemAreas,
      auditIds: revision => new Set(jsonAt(revision, "docs/audit/findings.json").map(finding => finding.id)),
      validateRunnerSkip: (commit, path) => {
        const text = readSource(commit.id, path);
        const record = parseSkipRecord({ file: path.split("/").at(-1), text });
        validateSkipCommit(root, { hash: commit.id, prompt: commit.prompts[0] }, record);
      },
      headPaths: nulFields(git(["ls-tree", "-rz", "--name-only", head])),
      changedPaths: (parent, commit) => nulFields(git([
        "diff-tree", "--no-commit-id", "--name-only", "-z", "--no-renames", "-r", parent, commit, "--",
      ])),
    });
    if (errors.length) throw new Error(errors.join("\n"));
    console.log("commit scope ok: " + checked + " wave3/round3 commits");
  } catch (error) {
    console.error("commit scope check failed: " + error.message);
    process.exitCode = 1;
  }
}

// Owner pick P3 (9 Dec 2026): one fixed trunk boundary, the way ROUND2 works.
// Commits reachable from it (the trunk head of frontier/round3b-2026-12 when
// gate-11c was implemented) are not checked against item areas: they include
// waiver commits (N1, N2, A6) and bare `ci:` subjects. Every other check on
// them, and every check on later commits, is unchanged. No environment
// variable, flag or file moves it; only a reviewed code change does. It is
// declared after main() and before the call below, which reads it.
export const AREAS_TRUNK_BOUNDARY = "4965d034b4962757ecf31c0f18ccea4a72919fbf";

// The ids of commits reachable from `head` but not from the boundary (a
// plain list, not stored), which stay area-checked. A boundary object missing from the repository (for example in
// a shallow clone) fails closed instead of exempting or checking nothing.
export function commitsAfterAreasBoundary({ head, boundary = AREAS_TRUNK_BOUNDARY, runGit = git }) {
  if (!/^[0-9a-f]{40}$/.test(boundary)) throw new Error("invalid areas trunk boundary");
  let type;
  try {
    type = new TextDecoder().decode(runGit(["cat-file", "-t", boundary])).trim();
  } catch {
    type = "";
  }
  if (type !== "commit") throw new Error("areas trunk boundary commit is missing: " + boundary);
  return nulFields(runGit(["log", "-z", "--format=%H", head, "--not", boundary, "--"]));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
