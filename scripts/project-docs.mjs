#!/usr/bin/env node
/** Generate the audit inventory in the current state document and check portable frontier references. */
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const STATE = "docs/state-of-the-project.md";
const START = "<!-- audit-status:start -->";
const END = "<!-- audit-status:end -->";
const OBSOLETE = ["docs/recon/final-report.md", "docs/recon/resume-checkpoint.md"];

// A research prompt is external to this repository. Do not turn a local path into a broken
// relative link or assume that its contents are available in the checkout.
export const portableFrontierText = (text) =>
  text.replaceAll("/home/bark/code/recon-prompts/", "bark-research:recon-prompts/");

export function frontierReferenceProblems(text) {
  // /tmp is allowed for explicit local test output destinations, not a source reference.
  return /(?:\/home\/|\/Users\/|[A-Za-z]:\\Users\\|file:\/\/)/.test(text)
    ? ["machine-specific source reference; use a repo-relative path or bark-research reference"] : [];
}

function auditRows(text) {
  return [...text.matchAll(/^\| (AUD-\d{3}) \| (.+?) \| (.+) \|$/gm)]
    .map(([, id, status, notes]) => ({ id, status, notes }));
}

function allIds(text) {
  return [...text.matchAll(/\bAUD-\d{3}\b/g)].map(([id]) => id);
}

function formatIds(ids) {
  const sorted = [...new Set(ids)].sort();
  return sorted.length ? sorted.map(id => "\x60" + id + "\x60").join(", ") : "None recorded.";
}

export function renderAuditSummary(state, wave, fixes, findings) {
  const known = new Set(findings.map(finding => finding.id));
  if (!known.size || known.size !== findings.length ||
      findings.some(finding => !/^AUD-\d{3}$/.test(finding.id) || typeof finding.moneyMoving !== "boolean")) {
    throw new Error("audit findings require unique IDs and explicit moneyMoving flags");
  }
  const waveRows = auditRows(wave);
  const fixRows = auditRows(fixes);
  if (!waveRows.length || !fixRows.length) throw new Error("audit status table is missing");
  for (const id of [...allIds(wave), ...allIds(fixes)]) {
    if (!known.has(id)) throw new Error("unknown audit ID " + id);
  }

  // Keep open residuals across multiple sections: a subsequent fix to a different part
  // of a finding is not evidence that an earlier protected residual was closed.
  const open = new Set();
  const deferred = new Set();
  const seen = new Set(fixRows.map(({ id }) => id));
  for (const { id, status, notes } of waveRows) {
    seen.add(id);
    if (/\b(?:open|partial|STOP|F16)\b/i.test(status) ||
        /\b(?:remains? open|adapter open|F16)\b/i.test(notes)) open.add(id);
    if (/\b(?:F16|STOP)\b/i.test(status + " " + notes)) deferred.add(id);
    // A wholly addressed row can still leave an explicit residual in its notes.
    // The source status files remain authoritative for the scope of the local fix.
  }
  // Also include the explicit prose deferrals outside the tables.
  for (const [sentence] of wave.matchAll(/^AUD-\d{3}[^\n]*\bremains? out of scope[^\n]*/gm)) {
    for (const id of allIds(sentence)) {
      seen.add(id);
      open.add(id);
      if (/\bF16\b/.test(sentence)) deferred.add(id);
    }
  }
  const money = findings.filter(finding => finding.moneyMoving).map(finding => finding.id);
  const moneySet = new Set(money);
  const otherOpen = [...open].filter(id => !moneySet.has(id));
  const untracked = findings.filter(finding => !finding.moneyMoving && !seen.has(finding.id)).map(finding => finding.id);
  const lines = [
    START,
    "Generated inventory from [WAVE2-STATUS](audit/WAVE2-STATUS.md),",
    "[FIX-STATUS](audit/FIX-STATUS.md) and [findings.json](audit/findings.json).",
    "An addressed local residual does not establish system-level closure.",
    "",
    "- **Open or partial in WAVE2-STATUS (excluding the money-moving list below):** " + formatIds(otherOpen),
    "- **Explicit F16 deferrals among those open/partial findings:** " + formatIds(otherOpen.filter(id => deferred.has(id))),
    "- **F16 — remaining money-moving audit items (document-only):** " + formatIds(money),
    "- **No entry in either status file (non-money-moving; disposition unavailable here):** " + formatIds(untracked),
    "",
    "**F17:** AUD-016 KEEP was decided in [prompt 14](handoff/wave2-14-integrate-wave1-and-audit.md#f17-kept-for-frontier-review);",
    "the keeper-facing market adapter is unchanged and still requires frontier review.",
    "The [audit review](audit/2026-12-FIX-REVIEW.md) and [handoffs](handoff/INDEX.md)",
    "retain earlier concerns and later limited-scope follow-ups; absence from the open list is not",
    "evidence of a complete fix or independent review. The [frontier TODO registry](frontier-todos.md)",
    "tracks the unresolved implementation boundaries and their source/test sites.",
    END,
  ];
  const start = state.indexOf(START);
  const end = state.indexOf(END);
  if (start < 0 || end < start || start !== state.lastIndexOf(START) || end !== state.lastIndexOf(END)) {
    throw new Error("expected exactly one audit inventory block in " + STATE);
  }
  return state.slice(0, start) + lines.join("\n") + state.slice(end + END.length);
}

function markdownFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))
    .flatMap(entry => entry.isDirectory() ? markdownFiles(join(dir, entry.name))
      : entry.isFile() && entry.name.endsWith(".md") ? [join(dir, entry.name)] : []);
}

export function updateProjectDocs({ root = process.cwd(), write = false } = {}) {
  const read = path => readFileSync(join(root, path), "utf8");
  const changes = [];
  const problems = [];
  try {
    const state = read(STATE);
    const rendered = renderAuditSummary(state, read("docs/audit/WAVE2-STATUS.md"),
      read("docs/audit/FIX-STATUS.md"), JSON.parse(read("docs/audit/findings.json")));
    if (state !== rendered) changes.push([join(root, STATE), rendered]);
    const frontier = join(root, "docs/frontier");
    if (existsSync(frontier)) {
      for (const path of markdownFiles(frontier)) {
        const original = readFileSync(path, "utf8");
        const portable = portableFrontierText(original);
        for (const problem of frontierReferenceProblems(portable)) problems.push(path + ": " + problem);
        if (portable !== original) changes.push([path, portable]);
      }
    }
    for (const path of OBSOLETE) {
      if (!read(path).split("\n").slice(0, 6).some(line => line.startsWith("> **Historical snapshot — superseded for current project status:**") &&
          line.includes("[state of the project](../state-of-the-project.md)"))) {
        problems.push(path + " lacks the historical snapshot header linking its replacement");
      }
    }
    if (problems.length) return problems;
    if (write) {
      for (const [path, rendered] of changes) writeFileSync(path, rendered);
      return [];
    }
    return changes.map(([path]) => path + " is stale or nonportable; run node scripts/project-docs.mjs --write");
  } catch (error) {
    return [error.message];
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const [mode, ...extra] = process.argv.slice(2);
  if (extra.length || !["--write", "--check"].includes(mode)) {
    console.error("usage: node scripts/project-docs.mjs --write | --check");
    process.exitCode = 2;
  } else {
    const problems = updateProjectDocs({ write: mode === "--write" });
    if (problems.length) {
      console.error("project docs failed:\n  - " + problems.join("\n  - "));
      process.exitCode = 1;
    } else {
      console.log("project docs ok: audit inventory, portable frontier references and historical headers");
    }
  }
}
