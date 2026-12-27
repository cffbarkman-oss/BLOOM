#!/usr/bin/env node
/** Derive local audit dispositions from the ordered status tables, not the review narrative. */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { lstatSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { memoizedRegisterGit, readGitFile, registerGit, resolveSelfRow } from "./register-self-row.mjs";
import { nulFields } from "./security-scan-io.mjs";

const FIX = "docs/audit/FIX-STATUS.md";
const WAVE = "docs/audit/WAVE2-STATUS.md";
const CATALOG = "docs/audit/findings.json";
const OPEN = "docs/audit/OPEN.md";
const idPattern = /^AUD-\d{3}$/;
const commitPattern = /^[0-9a-f]{7,64}$/;
// The runner cannot include its own commit hash in the status table. Its
// exact Prompt trailer is a stable reference both before and after commit.
const promptPattern = /^Prompt: wave3-(\d{2})$/;
const handoffPattern = /^wave3-(\d{2})-[\w-]+\.md$/;
const severities = ["critical", "high", "medium", "low", "info"];
// The one column order each status file is read in. A reordered, repeated,
// renamed or extra column would be misread, for example by skipping the note
// that says a finding is still open.
const tableColumns = Object.freeze({
  [FIX]: { header: /^ID\|Severity\|Title\|Status\|Note$/, expected: "ID | Severity | Title | Status | Note" },
  [WAVE]: {
    header: /^ID\|Status\|Commit\|(?:Note|Regression \/ remaining work(?: \([^)]*\))?)$/,
    expected: "ID | Status | Commit | Note (or Regression / remaining work)",
  },
});
// GitHub also renders quoted rows and rows without a leading pipe.
// The parser would skip them. One that opens with a finding ID fails.
const looseRow = /^\s*(?:>\s*)*\|?\s*[*_`\[]*AUD[-_]?\d+\b[^|]*(?<!\\)\|/i;

const tableCells = line => line.trim().replace(/^\|/, "").replace(/\|$/, "").split(/(?<!\\)\|/).map(cell => cell.trim());
const isSeparator = cells => cells.every(cell => /^:?-+:?$/.test(cell));

// Owner decision G8 (8 Dec 2026): first-parent commit provenance does not
// survive the BLOOM import merge. The first FIX-STATUS table holds the rows
// recorded before that decision; they stay exactly as they are. The sha256
// covers that table's lines (header, separator and rows) joined with "\n".
const frozenFix = { rows: 78, sha256: "92efbec6abc239d8527b79b0ecd79c4792fc9c03c9c800c0d647b617b235340e" };
// Rows in a later FIX-STATUS table may open their note with a merged pull
// request instead of a pushed commit. Any other mention of a pull request in
// a FIX-STATUS note is malformed, so a typo cannot read as missing provenance.
// Each reference names one repository, so it keeps its meaning after the
// import into BLOOM: a bare `PR #<n>` is a bark-recon pull request (where this
// table started), `PR bark-recon#<n>` says the same explicitly, and
// `PR BLOOM#<n>` is a BLOOM pull request. Any other qualifier is rejected.
const prRepositories = Object.freeze({
  "": "cffbarkman-oss/bark-recon",
  "bark-recon": "cffbarkman-oss/bark-recon",
  BLOOM: "cffbarkman-oss/BLOOM",
});
const prShape = /^PR ([A-Za-z][\w.-]*)?#([1-9][0-9]{0,6})$/;
const prNote = /^(PR (?:[A-Za-z][\w.-]*)?#[1-9][0-9]{0,6})(?:;|$)/;
const prMention = /\bPR\b|\bpull(?: request)?\b|#[0-9]/i;

/** The repository and number a well-formed reference names, or undefined. */
function pullRequestTarget(reference) {
  const match = prShape.exec(reference ?? "");
  const repository = match && Object.hasOwn(prRepositories, match[1] ?? "") ? prRepositories[match[1] ?? ""] : undefined;
  return repository ? { repository, number: match[2] } : undefined;
}

const assigned = new Map(Object.entries({
  42: [169, 170, 175],
  43: [171, 176, 179, 185, 186],
  44: [172, 173, 174],
  45: [69, 89, 96, 97, 141, 146, 147, 165, 180, 181],
  46: [68, 70, 71, 113, 164],
  47: [177, 178, 182, 187],
}).flatMap(([prompt, ids]) => ids.map(n => ["AUD-" + String(n).padStart(3, "0"), "Prompt " + prompt])));

export function ownerFor(finding) {
  // Explicit later read-path assignments supersede historical scope deferrals.
  // Money-moving findings, the shared conversion and reward boundary, and F17
  // remain frontier work. Prompt 47 owns the remaining non-money backlog.
  if (finding.moneyMoving || ["AUD-016", "AUD-073", "AUD-112"].includes(finding.id) ||
      finding.status === "frontier") return "F16";
  return assigned.get(finding.id) ?? "Prompt 47";
}

const fullFix = /^fixed$/i;
const residualFix = /^(?:residual addressed(?: in evaluation reader)?|named fix retained; script lifecycle residual addressed|read-only (?:capture\/sampler\/decay|metrics denomination|chronology|payload|conservation) residual addressed|sampling residual addressed)$/i;

function classify(status, note) {
  if (/^(?:fixed; frontier review required|read-path residual addressed; F17 KEEP unchanged|frontier)$/i.test(status))
    return "frontier";
  if (/^(?:documented? only(?: \(money-moving\))?|document-only|open — document only, F16)$/i.test(status))
    return "document-only";
  if (/^open(?: — STOP F16)?$/i.test(status)) return "open";
  if (/^partial(?: — STOP F16)?$/i.test(status) ||
      /^original (?:.+ )?fix retained; (?:.*\bopen\b.*|STOP F16)$/i.test(status) ||
      /^(?:chronology residual addressed; prior denomination STOP remains|read helper residual addressed; STOP F16 for protected CLI)$/i.test(status))
    return "partial";
  if (fullFix.test(status) || residualFix.test(status)) {
    // A scoped success is not evidence that explicitly unresolved work closed.
    return (/\b(?:remains? open|adapter open)\b/i.test(note) || /\b(?:F16|STOP)\b/.test(note)) ? "partial" : "fixed";
  }
  // Unknown or contradictory wording is no disposition: the caller rejects it.
  return undefined;
}

/**
 * Every finding row of one status file. Malformed rows and tables throw with
 * their source line. `known` holds the cataloged IDs. It is null when only the
 * table structure is checked.
 */
function readRows(text, path, known) {
  const rows = [];
  let header;
  let separator;
  let section = 0;
  let table = 0;
  const lines = text.split(/\r?\n/);
  for (const [offset, line] of lines.entries()) {
    const source = path + ":" + (offset + 1);
    if (/^#{1,6}\s/.test(line)) { header = undefined; section++; }
    if (!line.trim().startsWith("|")) {
      header = undefined;
      if (looseRow.test(line)) throw new Error(source + ": audit row without a leading pipe would be skipped");
      continue;
    }
    const cells = tableCells(line);
    if (cells[0] === "ID") {
      header = cells;
      table++;
      if (!tableColumns[path].header.test(cells.join("|")))
        throw new Error(source + ": malformed or reordered status table columns; expected " + tableColumns[path].expected);
      separator = offset + 1;
      const below = lines[separator]?.trim() ?? "";
      if (!below.startsWith("|") || tableCells(below).length !== cells.length || !isSeparator(tableCells(below)))
        throw new Error(source + ": status table header without a matching separator row");
      continue;
    }
    if (offset === separator) continue;
    if (!header) {
      if (/\bAUD[-_]?\d/i.test(line)) throw new Error(source + ": audit row outside a status table");
      continue;
    }
    const ids = [...new Set(cells[0].match(/\bAUD-\d{3}\b/g) ?? [])];
    for (const id of line.match(/\bAUD-\d{3}\b/g) ?? []) {
      if (known && !known.has(id)) throw new Error(source + ": unknown audit ID " + id);
    }
    if (ids.length === 0) throw new Error(source + ": cannot map row to audit ID");
    if (ids.length !== cells[0].match(/\bAUD-\d{3}\b/g).length)
      throw new Error(source + ": duplicate finding ID in one row (" + ids.join(", ") + ")");
    if (cells.length !== header.length)
      throw new Error(source + ": malformed row (" + ids.join(", ") + "); expected " + header.length +
        " cells, found " + cells.length + " (write a literal pipe as \\|)");
    const rawStatus = cells[header.indexOf("Status")];
    const note = cells.at(-1);
    const pullRequest = path === FIX && table > 1 ? prNote.exec(note)?.[1] : undefined;
    if (path === FIX && prMention.test(note) && !pullRequest)
      throw new Error(source + ": malformed PR reference (" + ids.join(", ") + "); a row after the frozen table opens its note with `PR #<n>`");
    if (pullRequest && !pullRequestTarget(pullRequest))
      throw new Error(source + ": unknown PR repository in " + pullRequest + " (" + ids.join(", ") + "); use `PR #<n>`, `PR bark-recon#<n>` or `PR BLOOM#<n>`");
    const pushed = path === FIX ? /^pushed ([0-9a-f]{7,64})(?:;|$)/.exec(note)?.[1] : undefined;
    if (path === FIX && /^pushed\b/i.test(note) && !pushed)
      throw new Error(source + ": invalid commit reference (" + ids.join(", ") + "); write `pushed <commit>` with 7 to 64 lowercase hex characters");
    const rawCommit = path === FIX ? pushed ?? pullRequest : cells[header.indexOf("Commit")];
    const commit = commitPattern.test(rawCommit ?? "") || (path === FIX && pullRequestTarget(rawCommit) !== undefined) ||
      (path === WAVE && (rawCommit === "self" || promptPattern.test(rawCommit))) ? rawCommit : null;
    const disposition = classify(rawStatus, note);
    if (!disposition)
      throw new Error(source + ": unknown disposition status " + JSON.stringify(rawStatus) + " (" + ids.join(", ") + ")");
    // A row for several findings has unclear scope: it stays visible as a conflict.
    const status = idPattern.test(cells[0]) ? disposition : "conflict";
    if ((status === "fixed" || fullFix.test(rawStatus) || residualFix.test(rawStatus) || /^fixed;/i.test(rawStatus)) && !commit) throw new Error(source + ": fixed row without a commit (" + ids.join(", ") + ")");
    // Only an em dash says that no commit is recorded.
    if (path === WAVE && rawCommit !== "—" && !commit)
      throw new Error(source + ": invalid commit reference");
    for (const id of ids) rows.push({ id, section, table, source, status, rawStatus, note, commit, line: line.trim() });
  }
  if (!rows.length) throw new Error(path + ": audit status table is missing");
  // Also check explicit cross-references outside tables, including scope notes.
  for (const id of text.match(/\bAUD-\d{3}\b/g) ?? []) {
    if (known && !known.has(id)) throw new Error(path + ": unknown audit ID " + id);
  }
  return rows;
}

export function deriveAuditStatus(findings, fixText, waveText, validateCommit) {
  const known = new Set(findings.map(f => f.id));
  if (!known.size || known.size !== findings.length ||
      findings.some(f => !idPattern.test(f.id) || !severities.includes(f.severity) || typeof f.moneyMoving !== "boolean"))
    throw new Error("audit findings require unique IDs, known severity and explicit moneyMoving flags");
  // Rows after the frozen FIX-STATUS table are the newest records: read them
  // after WAVE2-STATUS so that a later disposition supersedes both files.
  const fixes = readRows(fixText, FIX, known);
  const rows = [...fixes.filter(row => row.table === 1), ...readRows(waveText, WAVE, known),
    ...fixes.filter(row => row.table > 1)];
  for (const commit of new Set(rows.map(row => row.commit).filter(commit => commit && commit !== "self"))) validateCommit?.(commit);
  // Unlike an ordinary commit reference, "self" depends on each individual
  // row's introduction and the finding-specific changed paths. Never dedupe
  // these validations, even when several rows use the same literal.
  for (const row of rows.filter(row => row.commit === "self")) {
    if (row.status === "conflict") throw new Error(row.source + ": ambiguous self reference");
    if (!validateCommit) throw new Error(row.source + ": self reference requires a row provenance validator");
    validateCommit("self", { row, finding: findings.find(f => f.id === row.id) });
  }
  const byId = new Map();
  for (const row of rows) {
    const list = byId.get(row.id) ?? [];
    list.push(row);
    byId.set(row.id, list);
  }
  const details = new Map();
  const normalized = findings.map(finding => {
    const history = byId.get(finding.id) ?? [];
    let status = "open", source = null, commit = null;
    let last;
    let unresolved;
    const conflicts = [];
    const seenSections = new Set();
    for (const row of history) {
      const sectionKey = row.source.split(":")[0] + ":" + row.section;
      if (seenSections.has(sectionKey))
        throw new Error(row.source + ": duplicate finding ID " + finding.id + " in one status section; keep one row per finding");
      seenSections.add(sectionKey);
      if (row.status === "conflict") conflicts.push(row);
      if (row.status === "fixed" && !fullFix.test(row.rawStatus) && (!last || status === "open")) {
        // A recorded residual fix alone establishes some local work, not full closure.
        status = "partial";
        source = row.source;
        commit = row.commit;
        unresolved = row;
      } else if (row.status === "fixed" && !fullFix.test(row.rawStatus) &&
          ["partial", "document-only", "frontier"].includes(status)) {
        // A later addressed residual is narrower than the whole finding.
        // Preserve the earlier unresolved row until an explicit full fix.
        unresolved ??= last;
      } else {
        status = row.status;
        source = row.source;
        commit = row.commit;
        unresolved = status === "fixed" ? undefined : row;
      }
      last = row;
    }
    if (conflicts.length) {
      status = "conflict";
      source = [...new Set(conflicts.map(row => row.source))].join("; ");
      commit = null;
    }
    details.set(finding.id, {
      history,
      reason: conflicts.length ? "Ambiguous status rows; reconcile source records."
        : unresolved ? unresolved.rawStatus + " — " + unresolved.note
          : last?.rawStatus ?? "No disposition in either table.",
    });
    return { ...finding, status, statusSource: source, commit };
  });
  return { findings: normalized, details };
}

function sourceLinks(source) {
  if (!source) return "—";
  return source.split("; ").map(value => {
    const [path, line] = value.split(":");
    return "[" + path.split("/").at(-1) + ":" + line + "](" + path.split("/").at(-1) + "#L" + line + ")";
  }).join("; ");
}

const compareIds = (left, right) => left.id < right.id ? -1 : left.id > right.id ? 1 : 0;

export function renderOpen({ findings, details }) {
  // The text follows from the set of findings, not their order. A repeated ID
  // would keep its input order, and an unknown severity would drop the finding.
  const ids = findings.map(f => f.id).sort();
  const duplicate = ids.find((id, index) => id === ids[index - 1]);
  if (duplicate !== undefined) throw new Error("cannot render duplicate finding ID " + duplicate);
  const unlisted = findings.find(f => !severities.includes(f.severity));
  if (unlisted) throw new Error("cannot render unknown severity of " + unlisted.id);
  const out = [
    "# Unresolved audit findings",
    "",
    "Generated by `node scripts/audit-status.mjs --write`; checked by `--check`.",
    "Dispositions describe recorded local work, not independent review or production approval.",
    "Open, partial, conflict, document-only and frontier findings all remain unresolved.",
    "A missing row or commit is unknown, not a successful fix.",
    "Wave-3 runner commits may use stable references (`Prompt: wave3-NN`) to their exact Git trailers;",
    "only the newest uncommitted handoff may use such a reference before its runner commit exists.",
    "A `self` commit cell refers to the change introducing that exact status row, including",
    "prospective worktree changes. Validation requires a declared finding file to change there;",
    "the stable literal is retained in generated records, not an independent review of the fix.",
    "Owners follow the named wave-3 assignments (42–47); prompt 47 also owns the remaining",
    "non-money backlog. F16 covers money-moving and retained frontier boundaries (including",
    "AUD-016's F17 review). An assignment does not authorize edits across protected regions.",
    "See [frontier TODOs](../frontier-todos.md) and [fix review](2026-12-FIX-REVIEW.md).",
    "",
  ];
  for (const severity of severities) {
    const matching = findings.filter(f => f.severity === severity && f.status !== "fixed");
    if (!matching.length) continue;
    out.push("## " + severity + " (" + matching.length + ")", "");
    for (const owner of ["Prompt 42", "Prompt 43", "Prompt 44", "Prompt 45", "Prompt 46", "Prompt 47", "F16"]) {
      const group = matching.filter(f => ownerFor(f) === owner).sort(compareIds);
      if (!group.length) continue;
      out.push("### " + owner, "", "| ID | Status | Commit | Source row | Disposition |", "| --- | --- | --- | --- | --- |");
      for (const f of group) {
        // Escape bare pipes only. Notes already hold `\|` for a literal pipe.
        // Escaping that again would split the cell.
        const reason = details.get(f.id).reason.replace(/(\\*)\|/g,
          (match, slashes) => slashes.length % 2 ? match : slashes + "\\|");
        out.push("| " + f.id + " | " + f.status + " | " + (f.commit ?? "—") + " | " + sourceLinks(f.statusSource) + " | " + reason + " |");
      }
      out.push("");
    }
  }
  return out.join("\n");
}

export function validateAuditCommit(root, commit, git = args =>
  execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim()) {
  const prompt = typeof commit === "string" ? promptPattern.exec(commit) : null;
  if (!prompt) {
    // No option or revision expression reaches git, only plain hex.
    if (typeof commit !== "string" || !commitPattern.test(commit))
      throw new Error("invalid audit commit reference " + JSON.stringify(commit) +
        "; expected 7 to 64 lowercase hex characters or `Prompt: wave3-NN`");
    try {
      const type = git(["cat-file", "-t", commit]);
      if (type !== "commit") throw new Error("not a commit");
    } catch {
      throw new Error("audit commit " + commit + " is not available in local Git history");
    }
    return;
  }

  const number = Number(prompt[1]);
  const matches = id => {
    const reference = "Prompt: wave3-" + String(id).padStart(2, "0");
    // Restrict lookups to this branch's history, and require one exact Prompt
    // trailer (a matching line somewhere in a commit body is insufficient).
    const records = git(["log", "--format=%H%x1f%(trailers:key=Prompt,valueonly,separator=%x1f)", "--grep=^" + reference + "$", "HEAD"]);
    if (records === "") return [];
    const rows = records.split("\n");
    if (rows.length !== 1 || rows.some(row => {
      const [hash, value, ...extra] = row.split("\x1f");
      return !commitPattern.test(hash) || value !== reference.slice("Prompt: ".length) || extra.length;
    })) throw new Error("ambiguous or invalid audit commit reference " + reference);
    return rows;
  };
  if (matches(number).length === 1) return;

  // A missing prior commit must not pass just because its handoff file is
  // present. Only the single newly added next handoff (absent from HEAD) can
  // refer to a not-yet-created runner commit. Keep the reference stable after
  // commit so the generated catalog needs no self-referential hash.
  const committed = new Set(git(["ls-tree", "--name-only", "HEAD:docs/handoff"]).split("\n").filter(name => handoffPattern.test(name)));
  const local = readdirSync(join(root, "docs/handoff"), { withFileTypes: true })
    .filter(entry => entry.isFile() && handoffPattern.test(entry.name)).map(entry => entry.name);
  const pending = local.filter(name => !committed.has(name));
  const committedNumbers = [...committed].map(name => Number(handoffPattern.exec(name)[1]));
  if (pending.length === 1 && Number(handoffPattern.exec(pending[0])[1]) === number &&
      Math.max(...committedNumbers) === number - 1 && matches(number - 1).length === 1) return;
  throw new Error("audit commit " + commit + " is not available in local Git history and is not the next uncommitted handoff");
}

function matchesAuditRow(markdown, row) {
  // Identify the exact row in a status table, not a matching line in prose.
  // Duplicate identical rows make the introduction ambiguous.
  let header = [];
  let count = 0;
  for (const line of markdown.split(/\r?\n/)) {
    const text = line.trim();
    if (!text.startsWith("|")) { header = []; continue; }
    const cells = tableCells(text);
    if (cells[0] === "ID") { header = cells; continue; }
    if (text === row.line && cells[0] === row.id && header.includes("Status") &&
        cells[header.indexOf("Commit")] === "self") count++;
  }
  if (count > 1) throw new Error(row.source + ": ambiguous self reference for " + row.id);
  return count === 1;
}

function findingPaths(finding) {
  if (!Array.isArray(finding?.files) || !finding.files.length) throw new Error("self requires declared finding files");
  return [...new Set(finding.files.map(reference => {
    if (typeof reference !== "string" || !/:[0-9]+$/.test(reference))
      throw new Error(finding.id + ": invalid finding file reference");
    const path = reference.replace(/:[0-9]+$/, "");
    if (path.split("/").some(part => !part || part === "." || part === ".." || part === ".git" ||
        /[\\:\x00]/.test(part)) || [FIX, WAVE, CATALOG, OPEN].includes(path))
      throw new Error(finding.id + ": invalid finding file path");
    return path;
  }))];
}

function readWorktreeFile(root, path, prospectivePaths) {
  if (!prospectivePaths.has(path)) return null;
  let current = root;
  const parts = path.split("/");
  for (const [index, part] of parts.entries()) {
    current = join(current, part);
    let info;
    try { info = lstatSync(current); }
    catch (error) { if (error.code === "ENOENT") return null; throw error; }
    if (index === parts.length - 1 ? !info.isFile() : !info.isDirectory())
      throw new Error("invalid finding file: " + path);
  }
  return readFileSync(current);
}

// `git` is shared by the rows of one check, so each history read runs once (tcw-script-gates).
function validateSelfAuditRow(root, { row, finding }, git) {
  // Merge-aware: a row that a merge carried in resolves to the commit inside
  // the merged side that added it. `mergedOnto` holds the first parent of each
  // such merge; the finding file must be new to those as well, so a merge
  // cannot deliver a late row for a change the branch merged into already had.
  const { commit, parents, mergedOnto } = resolveSelfRow(root, WAVE, markdown => matchesAuditRow(markdown, row), git);
  // Use the catalog recorded at the introducing commit, not a later edit to
  // the finding's file list that could retroactively claim unrelated changes.
  const recorded = commit
    ? JSON.parse(readGitFile(root, commit, CATALOG, git)?.toString("utf8") ?? "[]").find(f => f.id === finding.id)
    : finding;
  const paths = findingPaths(recorded);
  const prospective = commit ? null : new Set(nulFields(registerGit(root, [
    "ls-files", "--cached", "--others", "--exclude-standard", "-z",
  ])));
  const equal = (left, right) => left === null ? right === null : right !== null && left.equals(right);
  const changed = paths.some(path => {
    const after = commit ? readGitFile(root, commit, path, git) : readWorktreeFile(root, path, prospective);
    return [...parents, ...mergedOnto].every(parent => !equal(after, readGitFile(root, parent, path, git)));
  });
  if (!changed) throw new Error(row.source + ": " + finding.id + " self reference has no change to a finding file in " + (commit ?? "the worktree"));
}

/** The lines of the first status table of a FIX-STATUS text. */
function frozenBlock(text) {
  const lines = text.split(/\r?\n/);
  let start = 0;
  while (start < lines.length && !/^\|\s*ID\s*\|/.test(lines[start].trim())) start++;
  if (start === lines.length) throw new Error(FIX + ": frozen status table is missing");
  let end = start;
  while (end < lines.length && lines[end].trim().startsWith("|")) end++;
  return lines.slice(start, end);
}

const blockDigest = block => ({ rows: block.length - 2, sha256: createHash("sha256").update(block.join("\n")).digest("hex") });

/**
 * The first status table of a FIX-STATUS text: its row count and the sha256 of
 * its lines. A pin is never computed over a file whose rows would be dropped or
 * misread, or over a frozen table that names a finding twice.
 */
export function frozenFixTable(text) {
  const block = frozenBlock(text);
  readRows(text, FIX, null);
  const ids = block.slice(2).map(line => tableCells(line)[0]);
  if (!ids.every(id => idPattern.test(id)))
    throw new Error(FIX + ": each frozen table line needs exactly one finding ID");
  const duplicate = ids.find((id, index) => ids.indexOf(id) !== index);
  if (duplicate) throw new Error(FIX + ": duplicate finding ID " + duplicate + " in the frozen status table");
  return blockDigest(block);
}

function checkFrozenFix(text, frozen) {
  // Any edit, addition, removal or reordering inside the first table fails;
  // a changed disposition is recorded as a new row in a later table.
  // The pin is compared before any row is parsed.
  const actual = blockDigest(frozenBlock(text));
  if (actual.rows !== frozen.rows || actual.sha256 !== frozen.sha256)
    throw new Error(FIX + ": the frozen status table changed (pinned " + frozen.rows + " rows, sha256 " +
      frozen.sha256 + "; found " + actual.rows + " rows, sha256 " + actual.sha256 +
      "); leave existing rows as they are and record new dispositions in a later table");
}

/**
 * Check `PR #<n>` references: with a working `gh`, the pull request of the
 * repository the reference names (pinned with `--repo`, never taken from the
 * checkout) must be merged and its merge commit must be in this branch's
 * history (it reached the trunk this check runs on). Without `gh` (missing,
 * logged out or no network) each reference is reported as not verified; the
 * row format was already checked, so a malformed reference still fails.
 */
export function pullRequestChecker(root, {
  gh = args => execFileSync("gh", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 60000 }).trim(),
  git = args => execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim(),
  notices = [],
} = {}) {
  const online = {};
  return reference => {
    const target = pullRequestTarget(reference);
    if (!target) throw new Error("malformed PR reference " + reference);
    const { repository, number } = target;
    if (!Object.hasOwn(online, repository)) {
      try { gh(["repo", "view", repository, "--json", "nameWithOwner"]); online[repository] = true; }
      catch { online[repository] = false; }
    }
    if (!online[repository]) {
      notices.push(reference + ": PR reference not verified (offline)");
      return;
    }
    let pr;
    try { pr = JSON.parse(gh(["pr", "view", number, "--repo", repository, "--json", "number,state,mergeCommit"])); }
    catch { throw new Error("audit " + reference + " is not a pull request of " + repository); }
    const oid = pr?.mergeCommit?.oid;
    if (pr?.number !== Number(number) || pr.state !== "MERGED" || typeof oid !== "string" || !/^[0-9a-f]{40,64}$/.test(oid))
      throw new Error("audit " + reference + " is not a merged pull request");
    try { git(["merge-base", "--is-ancestor", oid, "HEAD"]); }
    catch { throw new Error("audit " + reference + " merge commit " + oid + " is not in this branch's history"); }
  };
}

export function updateAuditStatus({ root = process.cwd(), write = false, validateCommit, frozen = frozenFix, gh, notices = [] } = {}) {
  const read = path => readFileSync(join(root, path), "utf8");
  const original = read(CATALOG);
  const fixText = read(FIX);
  checkFrozenFix(fixText, frozen);
  const checkPullRequest = pullRequestChecker(root, gh ? { gh, notices } : { notices });
  const git = memoizedRegisterGit();
  let usedSelfAudit = false;
  const checkCommit = validateCommit ?? ((commit, context) => {
    if (commit === "self") {
      usedSelfAudit = true;
      return validateSelfAuditRow(root, context, git);
    }
    return pullRequestTarget(commit) ? checkPullRequest(commit) : validateAuditCommit(root, commit);
  });
  const result = deriveAuditStatus(JSON.parse(original), fixText, read(WAVE), checkCommit);
  if (usedSelfAudit) {
    const startHead = git(root, ["rev-parse", "--verify", "HEAD^{commit}"]).toString("ascii").trim();
    const endHead = registerGit(root, ["rev-parse", "--verify", "HEAD^{commit}"]).toString("ascii").trim();
    if (startHead !== endHead) throw new Error("HEAD moved during audit status check (" + startHead + " -> " + endHead + ")");
  }
  const outputs = [[CATALOG, JSON.stringify(result.findings, null, 2) + "\n"], [OPEN, renderOpen(result)]];
  const drift = [];
  for (const [path, content] of outputs) {
    let current;
    try { current = read(path); }
    catch (error) { if (error.code !== "ENOENT") throw error; }
    if (current !== content) {
      if (write) writeFileSync(join(root, path), content);
      else drift.push(path + " is stale; run node scripts/audit-status.mjs --write");
    }
  }
  return { drift, result, notices };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const [mode, ...extra] = process.argv.slice(2);
  if (extra.length || !["--write", "--check"].includes(mode)) {
    console.error("usage: node scripts/audit-status.mjs --write | --check");
    process.exitCode = 2;
  } else {
    try {
      const { drift, result, notices } = updateAuditStatus({ write: mode === "--write" });
      for (const notice of notices) console.warn("audit-status: " + notice);
      if (drift.length) throw new Error(drift.join("\n"));
      const counts = result.findings.reduce((groups, f) => {
        groups[f.status] = (groups[f.status] ?? 0) + 1;
        return groups;
      }, {});
      console.log("audit-status: " + result.findings.length + " findings; " +
        Object.entries(counts).map(([status, count]) => status + "=" + count).join(", "));
    } catch (error) {
      console.error("audit-status: " + error.message);
      process.exitCode = 1;
    }
  }
}
