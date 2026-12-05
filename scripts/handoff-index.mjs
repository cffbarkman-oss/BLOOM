#!/usr/bin/env node
/**
 * Generate the historical handoff inventory from local Markdown and git history.
 * Usage: node scripts/handoff-index.mjs --write | --check
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const UNKNOWN = "unknown";
const number = "[0-9][0-9,]*";

function readHistory(root) {
  const command = spawnSync("git", ["log", "--format=%H%x09%as%x09%s", "HEAD"], {
    cwd: root, encoding: "utf8",
    env: { ...process.env, GIT_OPTIONAL_LOCKS: "0" },
  });
  if (command.status !== 0) {
    throw new Error("cannot read local handoff history: " + (command.stderr || command.error?.message || "git log failed"));
  }
  return parseHistory(command.stdout);
}

export function parseHistory(text) {
  const commits = new Map();
  for (const line of text.trim().split("\n")) {
    const [hash, date, subject] = line.split("\t");
    if (!subject) continue;
    const wave1 = /^recon prompt (\d+):/.exec(subject);
    const harden = /^harden (harden-\d+):/.exec(subject);
    const runnerWave = /^(wave[23]-\d+)\(/.exec(subject);
    const astra = /^(?:STOP-RECORDED )?(astra-[A-Z]\d+[a-z]?(?:-\d+)?)\(/.exec(subject);
    const id = wave1 ? "wave1-" + wave1[1] : harden?.[1] ?? runnerWave?.[1] ?? astra?.[1];
    if (!id) continue;
    const records = commits.get(id) ?? [];
    records.unshift({ hash: hash.slice(0, 7), date }); // git log is newest-first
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
  const plainDisposition = /^Disposition:[ \t]*((?:stop|pass-with-limitations|blocked|decision-needed)\b[^\n]*)$/im.exec(text)?.[1];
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
        ? "wave3-79-wave3-consolidation.md" : undefined;
    if (ownerFile) {
      const owner = documents.find(doc => doc.file === ownerFile);
      if (!owner || !owner.text.includes("](" + file + ")")) {
        throw new Error(file + " companion must be linked from " + ownerFile);
      }
      continue;
    }
    const numbered = /^(\d+)-[\w-]+\.md$/.exec(file);
    const prefixed = /^((?:wave[23]|harden)-\d+)-[\w-]+\.md$/.exec(file);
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
  const groupOrder = ["wave1", "harden", "wave2", "wave3", "astra"];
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

export function renderIndex(documents, history) {
  const parts = collectParts(documents);
  const latestRunnerWave = parts.filter(({ id }) => /^wave[23]-/.test(id)).at(-1)?.id;
  const astra = parts.filter(({ id }) => /^astra-/.test(id));
  // r2 restarts the numeric sequence. Keep display order, but select the
  // prospective trailer within the latest round (including a split r2 item).
  const lastRound = astra.at(-1)?.id.slice(0, 7);
  const round = astra.filter(({ id }) => id.slice(0, 7) === lastRound);
  // A01–A21 were round one. New round-two items after A21 have no suffix.
  const secondRound = round.filter(({ id }) => /[a-z](?:-\d+)?$/.test(id) || idOrder(id) >= 22000);
  const latestAstra = (secondRound.at(-1) ?? round.at(-1))?.id;
  const rows = parts.map((part) => {
    const latest = part.id === latestRunnerWave || part.id === latestAstra;
    const commits = history.get(part.id) ?? [];
    const date = part.date ?? declaredDate(part.text) ?? commits[0]?.date ?? UNKNOWN;
    // The runner commit containing this very index cannot include its own hash.
    // Keep the newest runner prompt's stable trailer reference before/after commit,
    // separately for waves and Astra. The next handoff in that stream records
    // the previous actual hash(es).
    const commitCell = latest
      ? "`Prompt: " + part.id + "`"
      : commits.map(({ hash }) => "`" + hash + "`").join(", ") || UNKNOWN;
    // Newest handoff must supply a date; using the runner's later commit date could
    // make the generated index stale immediately after the commit.
    if (latest && !declaredDate(part.text) && !commits.length) {
      throw new Error(part.id + ": write a Date: YYYY-MM-DD line in the new handoff before committing the index");
    }
    const counts = workspaceCounts(part.text, part.embeddedHarden);
    const stops = escapeCell(stopNote(part.text));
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
    "local Git history on HEAD; the newest wave runner handoff and newest Astra handoff",
    "each use their stable prompt trailer (resolve with `git log --grep='^Prompt: wave3-NN$'`,",
    "replacing the entire prompt ID, e.g. with `astra-A01`). A commit cannot record its own",
    "hash. Regeneration after the next handoff in that stream records the previous hash(es).",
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
  ].join("\n");
}

export function updateIndex({ root = process.cwd(), write = false, history } = {}) {
  const dir = join(root, "docs/handoff");
  const path = join(dir, "INDEX.md");
  const documents = readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".md") && entry.name !== "INDEX.md")
    .map(({ name }) => ({ file: name, text: readFileSync(join(dir, name), "utf8") }));
  const rendered = renderIndex(documents, history ?? readHistory(root));
  if (existsSync(path) && readFileSync(path, "utf8") === rendered) return [];
  if (!write) return ["docs/handoff/INDEX.md is stale; run node scripts/handoff-index.mjs --write"];
  writeFileSync(path, rendered);
  return [];
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const args = process.argv.slice(2);
  if (args.length !== 1 || !["--write", "--check"].includes(args[0])) {
    console.error("usage: node scripts/handoff-index.mjs --write | --check");
    process.exitCode = 2;
  } else {
    try {
      const problems = updateIndex({ write: args[0] === "--write" });
      if (problems.length) {
        console.error(problems.join("\n"));
        process.exitCode = 1;
      } else {
        console.log(args[0] === "--write" ? "handoff index regenerated" : "handoff index ok");
      }
    } catch (error) {
      console.error(error.message);
      process.exitCode = 1;
    }
  }
}
