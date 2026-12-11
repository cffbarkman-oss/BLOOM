#!/usr/bin/env node
/**
 * Generate the historical handoff inventory from local Markdown and git history. History only (owner G6, 8 Dec 2026):
 * not run by npm run check; scripts/history-pins.mjs freezes docs/handoff/. Usage: node scripts/handoff-index.mjs --write | --check
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { readSkipRecords, validateSkipCommit } from "./skip-record.mjs";

const UNKNOWN = "unknown";
const number = "[0-9][0-9,]*";

function gitRead(root, args) {
  const command = spawnSync("git", args, {
    cwd: root, encoding: "utf8", maxBuffer: 32 * 1024 * 1024,
    env: { ...process.env, GIT_OPTIONAL_LOCKS: "0" },
  });
  if (command.status !== 0) {
    throw new Error("cannot read local handoff history: " + (command.stderr || command.error?.message || "git log failed"));
  }
  return command.stdout;
}

const SKIP_SUBJECT = /^r3-runner\(skip\): (astra-[A-Z]\d{2}[a-z]?(?:-\d+)?)(?:\s|$)/;
const HISTORY_FORMAT = "%H%x00%as%x00%s%x00%(trailers:key=Prompt,valueonly,separator=%x1f,unfold=true)%x00%(trailers:key=Result,valueonly,separator=%x1f,unfold=true)";

function readHistory(root) {
  return parseHistory(gitRead(root, ["log", "--topo-order", "-z", "--format=" + HISTORY_FORMAT, "HEAD"]));
}

export function parseHistory(text) {
  const commits = new Map();
  let lines;
  if (text.includes("\0")) {
    const fields = text.split("\0");
    if (fields.pop() !== "" || fields.length % 5 !== 0) throw new Error("invalid handoff history record");
    lines = [];
    for (let i = 0; i < fields.length; i += 5) lines.push(fields.slice(i, i + 5));
  } else {
    // Preserve the lightweight tab-separated synthetic history input format.
    lines = text.trim().split("\n").map(line => line.split("\t"));
  }
  for (const [hash, date, subject, promptField = "", resultField = ""] of lines) {
    if (!subject) continue;
    const skipSubject = subject.startsWith("r3-runner(skip)");
    const skippedTrailer = resultField.split("\x1f").some(result => result.trim().toLowerCase() === "skipped");
    if (skipSubject || skippedTrailer) {
      const id = SKIP_SUBJECT.exec(subject)?.[1];
      if (!id || promptField.trim() !== id || resultField.trim() !== "skipped" || !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(hash)) {
        throw new Error("invalid runner skip commit identity or trailers");
      }
      const records = commits.get(id) ?? [];
      records.unshift({ hash: hash.slice(0, 7), fullHash: hash, date, result: "skipped", prompt: id });
      commits.set(id, records);
      continue;
    }
    const wave1 = /^recon prompt (\d+):/.exec(subject);
    const harden = /^harden (harden-\d+):/.exec(subject);
    const runnerWave = /^(wave[234]-\d+)\(/.exec(subject);
    const astra = /^(?:STOP-RECORDED )?(astra-[A-Z]\d+[a-z]?(?:-\d+)?)\(/.exec(subject);
    const id = wave1 ? "wave1-" + wave1[1] : harden?.[1] ?? runnerWave?.[1] ?? astra?.[1];
    if (!id) continue;
    const records = commits.get(id) ?? [];
    records.unshift({ hash: hash.slice(0, 7), fullHash: hash, date }); // git log is newest-first
    commits.set(id, records);
  }
  return commits;
}

function headingAnchor(heading) {
  return heading.toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, "").trim().replace(/\s+/g, "-");
}

function verificationSection(text) {
  return [...text.matchAll(/^## (?:Final )?Verification[^\n]*\n([\s\S]*?)(?=^## |(?![\s\S]))/gim)].at(-1)?.[1] ?? "";
}

function labeledCount(text, label) {
  return new RegExp(`\\b(${number})\\s+(?:${label})\\b`, "i").exec(text)?.[1] ?? UNKNOWN;
}

function formatCounts(counts) {
  return counts.map((value) => value === UNKNOWN ? value : Number(value.replaceAll(",", "")).toLocaleString("en-US")).join(" / ");
}

// Read the AFTER workspace total, never a package-specific or source-declaration count.
// Historical wave-1 tables omitted a separate failure column; use explicit verification
// prose when it supplies that number, otherwise leave it unknown.
export function workspaceCounts(text, harden = false) {
  if (harden) {
    const verification = text.split("**Verification:**")[1] ?? "";
    const match = new RegExp(
      `(${number}) registered(?: \\(up from ${number}\\))?,\\s*(${number}) pass(?:ed|ing)?,\\s*(${number}) (?:unchanged )?TODO,\\s*(zero|${number})\\s+(?:failed|failures?)`,
      "i"
    ).exec(verification.replace(/\s+/g, " "));
    return match ? formatCounts([match[1], match[2], match[3], match[4] === "zero" ? "0" : match[4]]) : formatCounts(Array(4).fill(UNKNOWN));
  }

  const section = verificationSection(text);
  const rows = section.split("\n").filter((line) => /^\|\s*(?:`npm test`|(?:All )?Workspace(?: [^|]*)?)\s*\|/i.test(line));
  if (rows.length > 1) throw new Error("ambiguous workspace verification rows");
  const after = rows[0]?.split("|").at(-2)?.trim() ?? "";
  const numeric = new RegExp(`^(${number})\\s*/\\s*(${number})\\s*/\\s*(${number})\\s*/\\s*(${number})$`).exec(after);
  if (numeric) return formatCounts(numeric.slice(1));
  const values = [
    labeledCount(after, "registered"),
    labeledCount(after, "pass(?:ed|ing)?"),
    labeledCount(after, "(?:unchanged )?TODOs?"),
    labeledCount(after, "fail(?:ed|ures?)?"),
  ];
  if (values[3] === UNKNOWN && values.slice(0, 3).every((value) => value !== UNKNOWN)) {
    // Negative wording is confined to the verification section, not a STOP or test name.
    // Do not derive a failure count by subtracting pass and TODO from the total.
    if (/\b(?:no|zero)\s+(?:(?:skips?|cancellations?|skipped|cancelled)(?:,\s*|\s+(?:or|and)\s+))*fail(?:ed|ures?)\b/i.test(section)) {
      values[3] = "0";
    }
  }
  return formatCounts(values);
}

export function stopNote(text) {
  const disposition = /^\*\*Disposition:\s*(STOP[\s\S]*?)\*\*/im.exec(text)?.[1];
  const plainDisposition = /^Disposition:[ \t]*((?:stop|pass-with-limitations|blocked|decision-needed|pass)\b[^\n]*)$/im.exec(text)?.[1];
  if (plainDisposition) return plainDisposition.trim();
  if (disposition) return disposition.replace(/\s+/g, " ").trim();

  // Explicit per-audit dispositions preserve STOPs even when the local verification was green.
  const stopped = new Set(), deferred = new Set();
  for (const [, id, status] of text.matchAll(/^\|\s*(AUD-\d+)\s*\|([^|]+)\|/gm)) {
    if (/\bSTOP F16\b/.test(status)) stopped.add(id);
    else if (/\bdocument only F16\b/.test(status)) deferred.add(id);
  }
  if (stopped.size || deferred.size) {
    return [
      stopped.size ? "STOP F16: " + [...stopped].sort().join(", ") : "",
      deferred.size ? "Document-only F16: " + [...deferred].sort().join(", ") : "",
    ].filter(Boolean).join("; ");
  }

  if (/\bNo STOP condition\b/i.test(text)) return "None recorded";
  const section = /^## [^\n]*\bSTOP notes?\b[^\n]*\n([\s\S]*?)(?=^## |(?![\s\S]))/im.exec(text)?.[1]?.trim();
  if (section && /^None\b/i.test(section)) return "None recorded";
  if (section) {
    const paragraph = section.split(/\n\s*\n/)[0].replace(/\s+/g, " ").trim();
    if (paragraph) return paragraph;
  }
  return UNKNOWN;
}

function declaredDate(text) {
  return /^(?:\*\*)?Date:(?:\*\*)?\s*(\d{4}-\d{2}-\d{2})\b/m.exec(text)?.[1];
}

function collectParts(documents) {
  const parts = [];
  for (const { file, text } of documents) {
    // Explicitly requested companion reports share their numbered handoff's
    // index row; do not create fictitious prompts or test counts for them.
    // Keep strict filename validation for every other Markdown document.
    const ownerFile = file === "VERIFY-24-29.md" ? "wave3-53-verify-ingest-read-paths.md"
      : file === "WAVE3-STATUS.md" || file === "WAVE3-REVIEW-CHECKLIST.md"
        ? "wave3-79-wave3-consolidation.md"
        : ["WAVE4-STATUS.md", "WAVE4-REVIEW-CHECKLIST.md", "PR-ROUND3.md"].includes(file)
          ? "wave4-131-wave4-consolidation.md" : undefined;
    if (ownerFile) {
      const owner = documents.find(doc => doc.file === ownerFile);
      if (!owner || !owner.text.includes("](" + file + ")")) {
        throw new Error(file + " companion must be linked from " + ownerFile);
      }
      continue;
    }
    const numbered = /^(\d+)-[\w-]+\.md$/.exec(file);
    const prefixed = /^((?:wave[234]|harden)-\d+)-[\w-]+\.md$/.exec(file);
    const astra = /^(astra-[A-Z]\d+[a-z]?(?:-\d+)?)-[a-z0-9]+(?:-[a-z0-9]+)*\.md$/.exec(file);
    const id = numbered ? "wave1-" + numbered[1] : prefixed?.[1] ?? astra?.[1];
    if (!id) throw new Error("unrecognized handoff filename: " + file);
    const hardenNotes = /^## (Harden notes[^\n]*)$/m.exec(text);
    if (hardenNotes && !numbered) throw new Error("unexpected embedded harden notes in " + file);
    parts.push({ id, file, text: hardenNotes ? text.slice(0, hardenNotes.index) : text });
    if (hardenNotes) {
      const heading = hardenNotes[1];
      parts.push({ id: "harden-" + numbered[1], file: file + "#" + headingAnchor(heading),
        text: text.slice(hardenNotes.index), date: /\d{4}-\d{2}-\d{2}/.exec(heading)?.[0],
        embeddedHarden: true });
    }
  }
  const seen = new Set();
  for (const part of parts) {
    if (seen.has(part.id)) throw new Error("duplicate handoff prompt id: " + part.id);
    seen.add(part.id);
  }
  const groupOrder = ["wave1", "harden", "wave2", "wave3", "wave4", "astra"];
  return parts.sort((a, b) => groupOrder.indexOf(a.id.split("-")[0]) - groupOrder.indexOf(b.id.split("-")[0])
    // Astra prefixes group by round (A, B, ...), then prompt number.
    || (a.id.startsWith("astra-") && b.id.startsWith("astra-") ? a.id.charCodeAt(6) - b.id.charCodeAt(6) : 0)
    || idOrder(a.id) - idOrder(b.id)
    || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

// Round-1 ids end in digits (astra-A05); r2 ids carry a letter and an optional sub-index (astra-A05b, astra-A21b-1).
function idOrder(id) {
  const r2 = /^astra-[A-Z](\d+)([a-z]?)(?:-(\d+))?$/.exec(id);
  if (r2) return Number(r2[1]) * 1000 + (r2[2] ? r2[2].charCodeAt(0) - 96 : 0) * 10 + Number(r2[3] ?? 0);
  return Number(id.match(/\d+$/)[0]);
}

function escapeCell(text) {
  return text.replaceAll("|", "\\|").replace(/\s+/g, " ");
}

const runnerPrompt = id => /^(?:wave[234]-|astra-)/.test(id);
const PENDING = "pending runner commit";

// A skip-only runner commit cannot introduce its generated index row. It is
// recorded by the next regeneration, with its real commit hash, never a pending
// marker. An inferred historical skip is distinct from a committed runner skip.
function collectSkipAttempts(skips, history) {
  const byPrompt = new Map();
  for (const record of skips) {
    if (byPrompt.has(record.prompt)) throw new Error("duplicate prompt skip record");
    byPrompt.set(record.prompt, record);
  }
  for (const [prompt, commits] of history) {
    const skipped = commits.filter(commit => commit.result === "skipped");
    if (!skipped.length) continue;
    const record = byPrompt.get(prompt);
    if (!record || record.historical || skipped.length !== 1) {
      throw new Error(prompt + ": missing, inferred or ambiguous runner skip record");
    }
  }
  return [...byPrompt.values()].sort((a, b) => a.prompt.localeCompare(b.prompt, "en", { numeric: true })).map(record => {
    const commit = (history.get(record.prompt) ?? []).find(commit => commit.result === "skipped");
    if (!record.historical && !commit) throw new Error(record.prompt + ": runner skip record has no reachable commit");
    return { record, commit };
  });
}

export function renderIndex(documents, history, { pending, skips = [] } = {}) {
  const parts = collectParts(documents);
  const skipAttempts = collectSkipAttempts(skips, history);
  // For explicitly injected (synthetic) histories without a tree, only an
  // absent runner record is prospective. Production supplies tree evidence.
  pending ??= new Map(parts.filter(part => runnerPrompt(part.id) && !(history.get(part.id) ?? []).some(commit => commit.result !== "skipped"))
    .map(part => [part.id, "worktree"]));
  const rows = parts.map((part) => {
    const prospective = pending.get(part.id);
    const attempts = history.get(part.id) ?? [];
    const commits = attempts.filter(commit => commit.result !== "skipped");
    const date = part.date ?? declaredDate(part.text) ?? commits[0]?.date ?? UNKNOWN;
    // HEAD's hash is not available to the tree it commits. Retain every older
    // recorded commit, replacing only the introducing HEAD or appending a
    // prospective marker for a new worktree handoff.
    const visible = prospective === "head" ? commits.slice(0, -1) : commits;
    const cells = visible.map(({ hash }) => "`" + hash + "`");
    if (prospective) cells.push(PENDING);
    const commitCell = cells.join(", ") || UNKNOWN;
    if (prospective === "worktree" && !declaredDate(part.text)) {
      throw new Error(part.id + ": write a Date: YYYY-MM-DD line in the new handoff before committing the index");
    }
    const counts = workspaceCounts(part.text, part.embeddedHarden);
    const stops = escapeCell(stopNote(part.text)) + (!prospective && attempts.at(-1)?.result === "skipped" ? "; latest attempt: skipped (see skip record below)" : "");
    return `| [${part.id}](${part.file}) | ${date} | ${commitCell} | ${counts} | ${stops} |`;
  });
  return [
    "# Handoff index",
    "",
    "Generated by `node scripts/handoff-index.mjs --write`; `--check` rejects stale content.",
    "The historical handoffs remain intact. Embedded harden notes are indexed as separate",
    "prompts, not as replacements for their wave-1 records.",
    "",
    "Dates come from the handoff or the commit author date. Commit references come from",
    "local Git history on HEAD. A new worktree handoff or a prompt whose latest commit is",
    "HEAD and introduced its handoff uses `pending runner commit` for that commit only.",
    "Check also accepts the exact real hash for the eligible HEAD row. The next handoff",
    "or later regeneration records the previous hash(es); no extra runner commit is needed for handoffs.",
    "Skip-only commits add only their skip record; regenerate both registers afterwards.",
    "Missing recorded information is unknown.",
    "",
    "The counts are each prompt's final full-workspace runtime suite (registered / pass /",
    "TODO / fail), not a sum of package or system suites or separate script tests. The",
    "STOP column preserves reported dispositions and is not current remediation status.",
    "Code written and tests passing do not establish independent review or production readiness.",
    "",
    "| Prompt (handoff) | Date | Commit(s) | Workspace tests (after) | STOP notes |",
    "| --- | --- | --- | --- | --- |",
    ...rows,
    "",
    "## Skip records",
    "",
    "These are skipped attempts, not completed handoffs. No workspace test totals are inferred.",
    "Historical cause inferences have no verified runner commit or date. The record links preserve",
    "the redacted check evidence and cause classification even if a later attempt succeeds.",
    "",
    "| Prompt (skip record) | Date | Commit | Result | Class | Cause |",
    "| --- | --- | --- | --- | --- | --- |",
    ...skipAttempts.map(({ record, commit }) => "| [" + record.prompt + "](../frontier/skips/" + record.file + ") | " +
      (commit?.date ?? UNKNOWN) + " | " + (commit ? "`" + commit.hash + "`" : UNKNOWN) +
      " | skipped | " + record.class + " | " + (record.historical ? "inferred, not verified" : record.cause) + " |"),
    "",
  ].join("\n");
}

export function updateIndex({ root = process.cwd(), write = false, history } = {}) {
  const dir = join(root, "docs/handoff");
  const path = join(dir, "INDEX.md");
  const documents = readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".md") && entry.name !== "INDEX.md")
    .map(({ name }) => ({ file: name, text: readFileSync(join(dir, name), "utf8") }));
  const skips = readSkipRecords(root);
  let pending;
  if (history === undefined) {
    history = readHistory(root);
    for (const { record, commit } of collectSkipAttempts(skips, history)) {
      if (commit) validateSkipCommit(root, { hash: commit.fullHash, prompt: record.prompt }, record);
    }
    const head = gitRead(root, ["rev-parse", "HEAD"]).trim();
    const headFiles = new Set(gitRead(root, ["ls-tree", "-rz", "--name-only", "HEAD", "--", "docs/handoff/"]).split("\0"));
    const parts = collectParts(documents).filter(part => runnerPrompt(part.id));
    pending = new Map(parts.filter(part => !headFiles.has("docs/handoff/" + part.file))
      .map(part => [part.id, "worktree"]));
    // A new prompt's commit will move HEAD, so mature the old pending row
    // before committing another handoff (regardless of its stream or ID).
    if (!pending.size) {
      const introduced = new Set(gitRead(root, ["diff-tree", "--root", "--no-commit-id", "--name-only",
        "--diff-filter=A", "--no-renames", "-r", "-z", "HEAD", "--", "docs/handoff/"]).split("\0"));
      for (const part of parts) {
        if (introduced.has("docs/handoff/" + part.file) && history.get(part.id)?.at(-1)?.fullHash === head) {
          pending.set(part.id, "head");
        }
      }
    }
  }
  const rendered = renderIndex(documents, history, { pending, skips });
  if (existsSync(path)) {
    const actual = readFileSync(path, "utf8");
    if (actual === rendered) return [];
    // Compare the complete alternative document, not a wildcard or regex cell
    // substitution. No other row, field or diagnostics can become stale.
    if (!write && pending && [...pending.values()].includes("head")) {
      const exact = new Map([...pending].filter(([, kind]) => kind !== "head"));
      if (actual === renderIndex(documents, history, { pending: exact, skips })) return [];
    }
  }
  if (!write) return ["docs/handoff/INDEX.md is stale; run node scripts/handoff-index.mjs --write"];
  writeFileSync(path, rendered);
  return [];
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const args = process.argv.slice(2);
  if (args.length > 1 || (args.length === 1 && !["--write", "--check"].includes(args[0]))) {
    console.error("usage: node scripts/handoff-index.mjs --write | --check");
    process.exitCode = 2;
  } else {
    try {
      const write = args[0] !== "--check";
      const problems = updateIndex({ write });
      if (problems.length) {
        console.error(problems.join("\n"));
        process.exitCode = 1;
      } else {
        console.log(write ? "handoff index regenerated" : "handoff index ok");
      }
    } catch (error) {
      console.error(error.message);
      process.exitCode = 1;
    }
  }
}
