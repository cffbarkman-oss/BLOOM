import { closeSync, constants, fstatSync, lstatSync, openSync, readSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";

// Snapshot of explicitly named local registers, not a gate check or an approval.
// No arbitrary filenames from Markdown are opened; frontier links are only checked
// by metadata, and the handoff records the index itself names are read only to
// confirm which companion reports they link to.
const SOURCES = {
  gates: "docs/frontier/gates.json",
  frontier: "docs/frontier/STATUS.md",
  audit: "docs/audit/OPEN.md",
  r3: "docs/audit/R3-FINDINGS.json",
  handoffs: "docs/handoff/INDEX.md",
  skips: "docs/frontier/skips",
} as const;
const MAX_BYTES = 8 * 1024 * 1024;
const RESULTS = ["pass", "pass-with-limitations", "stop", "blocked", "decision-needed", "skipped", "unknown"] as const;
const SEVERITIES = ["critical", "high", "medium", "low", "info"] as const;
const AUDIT_STATES = ["open", "partial", "conflict", "document-only", "frontier"] as const;
const R3_STATES = ["open", "fixed (pending independent review)", "closed (model review)", "reopened", "disputed",
  "decision-needed", "not re-reviewed: fix prompt missing"] as const;
const STOP_CLASSES = ["process", "test-contract", "boundary", "toolchain", "evidence", "decision", "timeout", "unknown"] as const;
const ASTRA = /^astra-[A-Z]\d+[a-z]?(?:-\d+)?$/;
const PROMPT = /^(?:wave\d+-\d+|harden-\d+|astra-[A-Z]\d+[a-z]?(?:-\d+)?)$/;
const FULL_HASH = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
const SHORT_HASH = /^[a-f0-9]{7,64}$/;

const invalid = (): never => { throw new Error("invalid local register"); };
function attempt<T>(fn: () => T): T | null { try { return fn(); } catch { return null; } }
function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function nonempty(value: unknown): value is string { return typeof value === "string" && value.trim() !== ""; }
function member<T extends string>(value: unknown, allowed: readonly T[]): value is T {
  return typeof value === "string" && allowed.includes(value as T);
}
function counts<T extends string>(keys: readonly T[]): Record<T, number> {
  return Object.fromEntries(keys.map(key => [key, 0])) as Record<T, number>;
}
function unique(set: Set<string>, key: string): void {
  if (set.has(key)) invalid();
  set.add(key);
}

/** Reject symlink directory components and nonregular files before touching a
 * register. O_NOFOLLOW/O_NONBLOCK on the file itself also refuses symlinks and
 * prevents a special file from blocking the command. */
function localPath(root: string, relative: string, kind: "file" | "dir"): string {
  let path = resolve(root);
  if (!lstatSync(path).isDirectory()) invalid();
  const parts = relative.split("/");
  for (const [i, part] of parts.entries()) {
    if (!part || part === ".." || part === ".") invalid();
    path = join(path, part);
    const info = lstatSync(path);
    if (!(i === parts.length - 1 && kind === "file" ? info.isFile() : info.isDirectory())) invalid();
  }
  return path;
}
function readRegister(root: string, relative: string): string {
  const path = localPath(root, relative, "file");
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = fstatSync(fd);
    if (!info.isFile() || info.nlink !== 1 || info.size > MAX_BYTES) invalid();
    const buffer = Buffer.alloc(info.size + 1);
    let offset = 0;
    while (offset < buffer.length) {
      const n = readSync(fd, buffer, offset, buffer.length - offset, null);
      if (n === 0) break;
      offset += n;
    }
    if (offset !== info.size || fstatSync(fd).size !== info.size) invalid();
    return new TextDecoder("utf-8", { fatal: true }).decode(buffer.subarray(0, offset));
  } finally { closeSync(fd); }
}

function readArray(text: string): unknown[] {
  const value: unknown = JSON.parse(text);
  if (!Array.isArray(value)) return invalid();
  // JSON.parse validates syntax but accepts duplicate object members; such
  // records cannot establish an unambiguous status. Tokenize the now-valid
  // text, including escaped strings, and check keys within each object.
  const stack: (Set<string> | null)[] = [];
  for (const match of text.matchAll(/"(?:\\.|[^"\\])*"|[{}\[\]]/g)) {
    const token = match[0];
    if (token === "{") stack.push(new Set());
    else if (token === "[") stack.push(null);
    else if (token === "}" || token === "]") stack.pop();
    else {
      let end = match.index + token.length;
      while (end < text.length && /\s/.test(text[end])) end++;
      if (text[end] === ":") {
        const keys = stack.at(-1);
        if (!keys) invalid();
        unique(keys!, JSON.parse(token) as string);
      }
    }
  }
  return value;
}

function gatesSummary(rows: unknown[]) {
  // Current gate catalog has exactly G1–G11, each open (see frontier-gates.mjs).
  // A changed or partial catalog cannot establish a complete count.
  if (rows.length !== 11) invalid();
  const seen = new Set<string>();
  const entries = rows.map(row => {
    if (!record(row) || typeof row.id !== "string" || !/^G(?:[1-9]|10|11)$/.test(row.id) ||
        row.status !== "open" || !nonempty(row.definition) || !nonempty(row.signers) || !nonempty(row.evidence)) return invalid();
    unique(seen, row.id);
    return { id: row.id, status: row.status };
  });
  return { total: entries.length, byStatus: { open: entries.length }, entries };
}

function markdownLines(text: string, title: string): string[] {
  const lines = text.replaceAll("\r\n", "\n").split("\n");
  if (lines[0] !== title) invalid();
  return lines;
}
function section(lines: string[], title: string): string[] {
  const start = lines.indexOf(title);
  if (start < 0 || lines.lastIndexOf(title) !== start) return invalid();
  const end = lines.findIndex((line, i) => i > start && line.startsWith("## "));
  return lines.slice(start + 1, end === -1 ? undefined : end);
}
/** Generator cells permit escaped pipes/backslashes. Split only at literal
 * unescaped pipes and never emit the unconstrained prose columns. */
function cells(line: string): string[] {
  if (!line.startsWith("| ") || !line.endsWith(" |")) return invalid();
  return line.slice(2, -2).split(/(?<!\\)(?:\\\\)*\|/).map(cell => cell.trim());
}
function table(lines: string[], header: string): string[][] {
  const start = lines.indexOf(header);
  if (start < 0 || lines.lastIndexOf(header) !== start) return invalid();
  const width = cells(header).length;
  const separator = "| " + Array.from({ length: width }, () => "---").join(" | ") + " |";
  if (lines[start + 1] !== separator) return invalid();
  const rows: string[][] = [];
  let i = start + 2;
  for (; i < lines.length && lines[i].startsWith("|"); i++) {
    const row = cells(lines[i]);
    if (row.length !== width) return invalid();
    rows.push(row);
  }
  // Refuse fragmented or duplicated table blocks.
  if (lines.slice(0, start).some(line => line.startsWith("|")) || lines.slice(i).some(line => line.startsWith("|"))) invalid();
  return rows;
}
const FRONTIER_HEADER = "| Prompt | Result | Gate | Commit | Handoff or skip disposition | Blockers | Decision-needed questions | Assumptions | class |";
const SKIP_HEADER = "| Prompt | Result | class | Runner commit | Cause provenance | Base commit | Failing check | Fix-attempt STOP or inference |";
const INDEX_HEADER = "| Prompt (handoff) | Date | Commit(s) | Workspace tests (after) | STOP notes |";
const INDEX_SKIP_HEADER = "| Prompt (skip record) | Date | Commit | Result | Class | Cause |";
const AUDIT_HEADER = "| ID | Status | Commit | Source row | Disposition |";

function link(value: string, prefix: string, allowed: RegExp): { prompt: string; target: string } {
  const match = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(value);
  if (!match || !allowed.test(match[1]) || !match[2].startsWith(prefix)) return invalid();
  return { prompt: match[1], target: match[2].slice(prefix.length) };
}

function handoffTarget(prompt: string, target: string): boolean {
  if (!/^[a-zA-Z0-9-]+\.md(?:#harden-notes-codex-\d{4}-\d{2}-\d{2})?$/.test(target) || target.length > 160) return false;
  if (prompt.startsWith("astra-") || /^wave[234]-/.test(prompt)) return target.startsWith(prompt + "-");
  if (prompt.startsWith("harden-") && target.startsWith(prompt + "-")) return true;
  return target.startsWith(prompt.split("-")[1] + "-");
}
function skipTarget(prompt: string): string { return prompt.slice("astra-".length) + ".md"; }

function frontierSummary(root: string, text: string) {
  const lines = markdownLines(text, "# Frontier status register");
  const validation = section(lines, "## STOP / validation notes").filter(Boolean);
  if (validation.length !== 1 || validation[0] !== "None recorded.") invalid();
  const rows = table(section(lines, "## Latest prompt evidence"), FRONTIER_HEADER);
  if (rows.length === 0) invalid();
  const seen = new Set<string>();
  const byResult = counts(RESULTS);
  for (const row of rows) {
    const [label, result, , commit] = row;
    if (!member(result, RESULTS)) return invalid();
    if (commit === "pending runner commit" || commit === "unknown") {
      if (commit === "pending runner commit" ? result !== "unknown" : !["unknown", "skipped"].includes(result)) invalid();
    } else if (!FULL_HASH.test(commit.slice(1, -1)) || !commit.startsWith("`") || !commit.endsWith("`")) invalid();
    let prompt: string;
    if (label.startsWith("[")) {
      const isSkip = label.includes("](skips/");
      const parsed = link(label, isSkip ? "skips/" : "../handoff/", ASTRA);
      prompt = parsed.prompt;
      if (isSkip) {
        if (parsed.target !== skipTarget(prompt) || !["skipped", "unknown"].includes(result)) invalid();
        localPath(root, SOURCES.skips + "/" + parsed.target, "file");
      } else {
        if (!handoffTarget(prompt, parsed.target)) invalid();
        localPath(root, "docs/handoff/" + parsed.target, "file");
      }
    } else {
      const missing = /^(astra-[A-Z]\d+[a-z]?(?:-\d+)?) \((?:handoff|skip record) unavailable\)$/.exec(label);
      if (!missing || result !== "unknown") return invalid();
      prompt = missing[1];
    }
    unique(seen, prompt);
    byResult[result]++;
  }
  return { total: rows.length, byResult };
}

function auditSummary(text: string) {
  const lines = markdownLines(text, "# Unresolved audit findings");
  const starts = lines.flatMap((line, i) => line.startsWith("## ") ? [i] : []);
  // An absent/truncated body has no affirmative zero-finding witness.
  if (starts.length === 0) invalid();
  const bySeverity = counts(SEVERITIES);
  const byStatus = counts(AUDIT_STATES);
  const ids = new Set<string>(), groups = new Set<string>();
  for (const [index, start] of starts.entries()) {
    const heading = /^## ([a-z]+) \((\d+)\)$/.exec(lines[start]);
    if (!heading || !member(heading[1], SEVERITIES)) return invalid();
    unique(groups, heading[1]);
    const body = lines.slice(start + 1, starts[index + 1]);
    const owners = body.flatMap((line, i) => line.startsWith("### ") ? [i] : []);
    if (owners.length === 0 || body.slice(0, owners[0]).some(Boolean)) invalid();
    let amount = 0;
    for (const [i, owner] of owners.entries()) {
      if (!/^### (?:Prompt 4[2-7]|F16)$/.test(body[owner])) invalid();
      const rows = table(body.slice(owner + 1, owners[i + 1]), AUDIT_HEADER);
      if (rows.length === 0) invalid();
      for (const [id, status] of rows) {
        if (!/^AUD-\d{3}$/.test(id) || !member(status, AUDIT_STATES)) return invalid();
        unique(ids, id);
        byStatus[status]++;
        amount++;
      }
    }
    if (amount !== Number(heading[2])) invalid();
    bySeverity[heading[1]] = amount;
  }
  return { unresolved: ids.size, bySeverity, byStatus };
}

function r3Summary(rows: unknown[]) {
  if (rows.length === 0) invalid();
  const seen = new Set<string>();
  const byStatus = counts(R3_STATES);
  for (const row of rows) {
    if (!record(row) || typeof row.id !== "string" || !/^R3-(?:G\d+[ab]?|RECON)-\d{3}$/.test(row.id) ||
        !member(row.status, R3_STATES) || !member(row.severity, SEVERITIES) || !nonempty(row.title) ||
        !nonempty(row.statusSource)) return invalid();
    if (["closed (model review)", "reopened"].includes(row.status) &&
        (!nonempty(row.commit) || !FULL_HASH.test(row.commit) || !nonempty(row.reviewStatus))) invalid();
    unique(seen, row.id);
    byStatus[row.status]++;
  }
  return { total: rows.length, unresolved: rows.length - byStatus["closed (model review)"], byStatus };
}

function dateValue(value: string): string | null {
  if (value === "unknown") return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(Date.parse(value)) ||
      new Date(value).toISOString().slice(0, 10) !== value) return invalid();
  return value;
}
function commitValue(value: string, validator: RegExp): string | null {
  if (value === "unknown") return null;
  if (!value.startsWith("`") || !value.endsWith("`") || !validator.test(value.slice(1, -1))) return invalid();
  return value.slice(1, -1);
}
function numberValue(value: string): number | null {
  if (value === "unknown") return null;
  if (!/^(?:0|[1-9]\d*|[1-9]\d{0,2}(?:,\d{3})+)$/.test(value)) return invalid();
  const number = Number(value.replaceAll(",", ""));
  if (!Number.isSafeInteger(number)) return invalid();
  return number;
}
function workspaceTests(value: string) {
  const fields = value.split(" / ").map(numberValue);
  if (fields.length !== 4) return invalid();
  const [registered, pass, todo, fail] = fields;
  if (registered !== null) {
    const known = [pass, todo, fail].filter((n): n is number => n !== null);
    const sum = known.reduce((a, b) => a + b, 0);
    if (sum > registered || (known.length === 3 && sum !== registered)) invalid();
  }
  return { registered, pass, todo, fail };
}
function handoffsSummary(root: string, text: string) {
  const lines = markdownLines(text, "# Handoff index");
  const boundary = lines.indexOf("## Skip records");
  if (boundary < 0) return invalid();
  const rows = table(lines.slice(0, boundary), INDEX_HEADER);
  if (rows.length === 0) invalid();
  // The index document and the reports already recorded as index-owned are never
  // handoff records. Their literal names are pinned by the generated review
  // inventories, so they stay declared here and no row may name one of them.
  const supplemental = new Set(["INDEX.md", "VERIFY-24-29.md", "WAVE3-STATUS.md", "WAVE3-REVIEW-CHECKLIST.md"]);
  const indexName = SOURCES.handoffs.split("/").at(-1);
  const seen = new Set<string>(), files = new Set<string>();
  const entries = rows.map(([label, date, commitCell, testCell, notes]) => {
    const { prompt, target } = link(label, "", PROMPT);
    unique(seen, prompt);
    const file = target.split("#")[0];
    if (!handoffTarget(prompt, target) || supplemental.has(file)) invalid();
    localPath(root, "docs/handoff/" + file, "file");
    files.add(file);
    const commits = commitCell.split(", ");
    const pending = commits.at(-1) === "pending runner commit";
    if (pending) commits.pop();
    const observed = commits.map(c => commitValue(c, SHORT_HASH));
    if (observed.includes(null) && (observed.length !== 1 || pending)) invalid();
    const resultText = /^(pass-with-limitations|pass|stop|blocked|decision-needed)\b(?:\s|$)/i.exec(notes)?.[1].toLowerCase();
    return { prompt, handoff: "docs/handoff/" + target, date: dateValue(date), commit: pending ? null : observed.at(-1) ?? null,
      pending, workspaceTests: workspaceTests(testCell), disposition: resultText ?? null };
  });
  // An index can otherwise look complete after a whole handoff row is lost. The
  // generator already refuses a companion report that its owning handoff does not
  // link, so a document that no row names is acceptable only when an indexed
  // record links to it; the index document itself is not a handoff record either.
  for (const entry of readdirSync(localPath(root, "docs/handoff", "dir"), { withFileTypes: true })) {
    if (!entry.name.endsWith(".md")) continue;
    if (!entry.isFile()) invalid();
    if (files.has(entry.name) || entry.name === indexName) continue;
    let companion = false;
    for (const file of files) {
      if (readRegister(root, "docs/handoff/" + file).includes("](" + entry.name + ")")) {
        companion = true;
        break;
      }
    }
    if (!companion) invalid();
  }
  return { total: entries.length, entries };
}

function skipsSummary(root: string, frontier: string, index: string) {
  const statusSection = section(markdownLines(frontier, "# Frontier status register"), "## Skip runs");
  const rows = table(statusSection, SKIP_HEADER);
  if (!rows.length && !statusSection.includes("No skip records; absence of a record does not prove that all runs executed.")) invalid();
  const indexRows = table(section(markdownLines(index, "# Handoff index"), "## Skip records"), INDEX_SKIP_HEADER);
  const actual = readdirSync(localPath(root, SOURCES.skips, "dir"), { withFileTypes: true });
  if (actual.some(file => !file.isFile() || !/^[A-Z]\d+[a-z]?(?:-\d+)?\.md$/.test(file.name)) ||
      actual.length !== rows.length || indexRows.length !== rows.length) invalid();
  const seen = new Set<string>();
  const entries = rows.map(([label, result, causeClass, commitCell, provenance]) => {
    const { prompt, target } = link(label, "skips/", ASTRA);
    unique(seen, prompt);
    if (target !== skipTarget(prompt) || !actual.some(file => file.name === target) || result !== "skipped" ||
        !member(causeClass, STOP_CLASSES) || !member(provenance, ["inferred", "recorded"] as const)) return invalid();
    const commit = commitValue(commitCell, FULL_HASH);
    if ((provenance === "recorded") !== (commit !== null)) invalid();
    const corroborated = indexRows.filter(row => row[0] === "[" + prompt + "](../frontier/skips/" + target + ")");
    if (corroborated.length !== 1) return invalid();
    const [, rawDate, indexCommitCell, indexResult, indexClass, indexCause] = corroborated[0];
    const indexCommit = commitValue(indexCommitCell, SHORT_HASH);
    const date = dateValue(rawDate);
    if (indexResult !== "skipped" || causeClass !== indexClass ||
        (provenance === "inferred" ? indexCause !== "inferred, not verified" || indexCommit !== null || date !== null
          : indexCause !== "recorded" || !indexCommit || !commit?.startsWith(indexCommit))) invalid();
    return { prompt, record: SOURCES.skips + "/" + target, causeClass, provenance, commit, date };
  });
  return { total: entries.length, entries };
}

export function inspectStatus(root: string, { synthetic = false }: { synthetic?: boolean } = {}) {
  const read = (source: string) => readRegister(root, source);
  const frontierText = attempt(() => read(SOURCES.frontier));
  const indexText = attempt(() => read(SOURCES.handoffs));
  const gateRows = attempt(() => readArray(read(SOURCES.gates)));
  const r3Rows = attempt(() => readArray(read(SOURCES.r3)));
  const sourceSynthetic = [gateRows, r3Rows].some(rows => rows?.some(row => record(row) && row.synthetic === true));
  const gates = gateRows === null ? null : attempt(() => gatesSummary(gateRows));
  const frontier = frontierText === null ? null : attempt(() => frontierSummary(root, frontierText));
  const audit = attempt(() => auditSummary(read(SOURCES.audit)));
  const r3 = r3Rows === null ? null : attempt(() => r3Summary(r3Rows));
  const handoffs = indexText === null ? null : attempt(() => handoffsSummary(root, indexText));
  const skips = frontierText === null || indexText === null ? null : attempt(() => skipsSummary(root, frontierText, indexText));
  const reports = { gates, frontier, audit, r3, skips, handoffs };
  const unavailable = (Object.keys(reports) as (keyof typeof reports)[])
    .filter(key => reports[key] === null).map(key => SOURCES[key]);
  return { synthetic: synthetic || sourceSynthetic, evidence: "repository-registers-only" as const, ...reports, unavailable };
}
