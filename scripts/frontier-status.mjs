#!/usr/bin/env node
/** Generate a branch-local frontier evidence register, without server state or Git writes. History only (owner G6, 8 Dec 2026): not run by npm run check; scripts/history-pins.mjs freezes docs/frontier/STATUS.md. */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { pathToFileURL } from "node:url";
import { STOP_CLASSES, readSkipRecords, validateSkipCommit } from "./skip-record.mjs";

const TARGET = "docs/frontier/STATUS.md";
const PROMPT = /^astra-[A-Z]\d+[a-z]?(?:-\d+)?$/;
const HANDOFF = /^(astra-[A-Z]\d+[a-z]?(?:-\d+)?)-[a-z0-9]+(?:-[a-z0-9]+)*\.md$/;
const RESULTS = new Set(["pass", "pass-with-limitations", "stop", "blocked", "decision-needed"]);
const QUESTIONS = [
  ...Array.from({ length: 17 }, (_, i) => "Q" + String(i + 1).padStart(2, "0")),
  ...Array.from({ length: 9 }, (_, i) => "N" + (i + 1)),
];
const QUESTION_SET = new Set(QUESTIONS);
const ASSUMPTION = /^(?:ASSUME|DECISION)-[A-Z0-9]+(?:-[A-Z0-9]+)*$/;
const UNKNOWN = "unknown";
const SKIP_SUBJECT = /^r3-runner\(skip\): (astra-[A-Z]\d{2}[a-z]?(?:-\d+)?)(?:\s|$)/;

/** A single explicit class wins; otherwise only clear, non-conflicting legacy
 * subject phrases have a class. A STOP on its own does not explain the cause. */
export function classifyStop(subject, result) {
  if (!["stop", "blocked", "decision-needed"].includes(result)) return UNKNOWN;
  const explicit = [...subject.matchAll(/(?:STOP-RECORDED\s+\[([a-z-]+)\]|\bclass:\s*([a-z-]+)\b)/gi)]
    .map(match => (match[1] ?? match[2]).toLowerCase());
  if (explicit.length) {
    return explicit.length === 1 && STOP_CLASSES.includes(explicit[0]) ? explicit[0] : UNKNOWN;
  }
  const rules = [
    ["process", /frontier-status|handoff-index|stale (?:register|generated)|register (?:bug|gate|failure)|(?:pre-commit|verify) gate (?:fail|reject)/i],
    ["test-contract", /conflict(?:s|ed)? with an existing .+test|test[- ]expectation|test[- ]contract|verdict test conflict/i],
    ["boundary", /import boundary|protected region|reviewer model authored code in scope|lifetime principal restriction/i],
    ["toolchain", /io_uring|toolchain|compiler unavailable/i],
    ["evidence", /missing (?:qualified .+|offline document|wave-3 ledger contract kit|F10 fee destination)|(?:evidence|consent) unavailable|insufficient qualified|funding unproven|IDLs conflict with pinned|no allow-listed complete .+ layout/i],
    ["decision", /owner decision|requires Q\d+|\bQ\d+(?:\/O\d+)?\b.*(?:decision|unresolved)|\bunresolved Q\d+/i],
    ["timeout", /\btimed out\b|\btimeout\b/i],
  ];
  // Slugs name the work, not why the attempt stopped.
  const reason = subject.replace(/^(?:STOP-RECORDED\s+)?astra-[A-Z]\d+[a-z]?(?:-\d+)?(?:\([^)]*\))?:\s*/, "");
  const matches = rules.filter(([, pattern]) => pattern.test(reason));
  return matches.length === 1 ? matches[0][0] : UNKNOWN;
}
const FORMAT = "%H%x00%s%x00%(trailers:key=Prompt,valueonly,separator=%x1f)%x00%(trailers:key=Gate,valueonly,separator=%x1f)%x00%(trailers:key=Result,valueonly,separator=%x1f)";

function gitRead(root, args) {
  const run = spawnSync("git", args, {
    cwd: root, encoding: "utf8", maxBuffer: 32 * 1024 * 1024,
    env: { ...process.env, GIT_OPTIONAL_LOCKS: "0" },
  });
  if (run.status !== 0) throw new Error("cannot read frontier history: " + (run.stderr || run.error?.message || "git failed"));
  return run.stdout;
}

function readHistory(root) {
  if (gitRead(root, ["rev-parse", "--is-shallow-repository"]).trim() !== "false") {
    throw new Error("cannot check frontier status with incomplete (shallow) history");
  }
  // HEAD ancestry only. Remote-tracking refs and other worktrees are not portable CI inputs.
  return gitRead(root, ["log", "--topo-order", "-z", "--format=" + FORMAT, "HEAD"]);
}

/** Git supplies actual trailers, not arbitrary lines in a commit message.
 * Records are descendant/newest-first; do not revive an older pass when the
 * most recent attempt has malformed evidence. Keep going after each bad record.
 */
export function parseHistory(raw) {
  const commits = [], problems = [];
  const fields = raw.split("\0");
  if (fields.at(-1) !== "") problems.push("malformed Git history: missing terminal separator");
  else fields.pop();
  if (fields.length % 5 !== 0) problems.push("malformed Git history: incomplete record at " + (fields[Math.floor(fields.length / 5) * 5] || UNKNOWN));

  for (let i = 0; i + 4 < fields.length; i += 5) {
    const [hash, subject, promptField, gateField, resultField] = fields.slice(i, i + 5);
    if (!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(hash)) {
      problems.push("malformed Git commit identity: " + (hash || UNKNOWN));
      continue;
    }
    const trailers = promptField.split("\x1f").map(value => value.trim());
    // A skip-only runner commit has no handoff, and may have no Gate trailer.
    // Accept it only with the runner subject and an exact matching Prompt and
    // Result. In particular, an ordinary Astra commit cannot claim skipped.
    if (/^r3-runner\(skip\):/.test(subject)) {
      const subjectId = SKIP_SUBJECT.exec(subject)?.[1];
      const prompt = trailers.length === 1 && PROMPT.test(trailers[0]) ? trailers[0] : undefined;
      const samePrompt = prompt && subjectId === prompt;
      const validResult = resultField.trim() === "skipped";
      const gate = gateField.trim();
      const validGate = !/[\x00-\x1f\x7f]/.test(gate);
      if (!samePrompt) problems.push(hash + ": malformed or conflicting runner skip Prompt trailer/subject");
      if (!validResult) problems.push(hash + ": runner skip requires exactly one Result: skipped");
      if (!validGate) problems.push(hash + ": ambiguous runner skip Gate trailer");
      // Keep the malformed attempt visible as unknown rather than reviving an
      // earlier pass; never infer a prompt from arbitrary diagnostic prose.
      if (subjectId ?? prompt) commits.push({
        hash, prompt: subjectId ?? prompt, gate: validGate && gate ? gate : UNKNOWN,
        result: samePrompt && validResult ? "skipped" : UNKNOWN, skipAttempt: true,
      });
      continue;
    }
    const subjectId = /^(?:STOP-RECORDED\s+)?(astra-[A-Z]\d+[a-z]?(?:-\d+)?)(?=[(:\s]|$)/.exec(subject)?.[1];
    const astraSubject = /^(?:STOP-RECORDED\s+)?astra-/.test(subject);
    if (!astraSubject && !trailers.some(value => value.startsWith("astra-"))) continue;

    const issue = detail => problems.push(hash + ": " + detail);
    questionsIn(subject + "\n" + gateField, hash, problems);
    const prompt = trailers.length === 1 && PROMPT.test(trailers[0]) ? trailers[0] : undefined;
    if (!prompt || (astraSubject && subjectId !== prompt)) {
      issue("missing, malformed, duplicate or conflicting Astra Prompt trailer/subject");
      // If the subject gives a recognized prompt, keep this attempt as unknown,
      // rather than displaying an earlier attempt as the latest valid result.
      if (subjectId) commits.push({ hash, prompt: subjectId, gate: UNKNOWN, result: UNKNOWN });
      continue;
    }
    const gate = gateField.trim();
    const validGate = gate && !/[\x00-\x1f\x7f]/.test(gate);
    if (!validGate) issue("missing or ambiguous Gate trailer for " + prompt);
    const stopMarker = /^(?:STOP-RECORDED\b|astra-[A-Z]\d+[a-z]?(?:-\d+)?(?:\([^)]*\))?:\s*STOP-RECORDED\b)(.*)$/.exec(subject);
    const stopPrefix = Boolean(stopMarker);
    const explicitResult = resultField.trim().toLowerCase();
    const result = explicitResult || (stopPrefix ? "stop" : UNKNOWN);
    const validResult = RESULTS.has(result) && !(stopPrefix && result !== "stop");
    if (!validResult) issue("missing, unknown or conflicting Result trailer for " + prompt);
    commits.push({ hash, prompt, gate: validGate ? gate : UNKNOWN, result: validResult ? result : UNKNOWN,
      class: validResult ? classifyStop(subject, result) : UNKNOWN, stopReason: stopMarker?.[1].replace(/^[:\s]+/, "").trim() });
  }
  return { commits, problems };
}

// Only actual non-fenced Markdown lines are status declarations. Code examples
// do not count as a disposition or as a question/blocker.
function documentLines(text) {
  let fence = null;
  const lines = [];
  for (const line of text.split(/\r?\n/)) {
    const marker = /^\s{0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (marker && !fence) { fence = marker[1]; continue; }
    if (fence && marker && marker[1][0] === fence[0] && marker[1].length >= fence.length && !marker[2].trim()) {
      fence = null;
      continue;
    }
    if (!fence) lines.push(line);
  }
  return lines;
}

function questionsIn(text, context, problems) {
  const ids = new Set();
  for (const match of text.matchAll(/\b(?:Q\d+|N[1-9]\d*)\b/g)) {
    const id = match[0];
    if (!QUESTION_SET.has(id)) problems.push(context + ": unknown question ID " + id);
    else ids.add(id);
  }
  // Expand explicit inclusive ranges, e.g. Q01–Q03, without inferring
  // intermediate questions from unrelated mentions.
  for (const [, first, last] of text.matchAll(/\b([QN]\d+)\s*[-–—]\s*([QN]\d+)\b/g)) {
    if (!QUESTION_SET.has(first) || !QUESTION_SET.has(last)) continue;
    const from = QUESTIONS.indexOf(first), to = QUESTIONS.indexOf(last);
    if (first[0] !== last[0] || from > to) problems.push(context + ": reversed question range " + first + "–" + last);
    else for (const id of QUESTIONS.slice(from, to + 1)) ids.add(id);
  }
  return ids;
}

function dispositionResult(text) {
  const match = /^(pass[- ]with[- ]limitations|decision[- ]needed|blocked|stop|pass)(?=$|[\s:—–.])/i.exec(text);
  return match?.[1].toLowerCase().replaceAll(" ", "-") ?? UNKNOWN;
}

function parseHandoff(doc, problems) {
  const context = doc.file;
  const declarations = { disposition: [], gate: [], blocked: [], "decision-needed": [], "assumptions-invoked": [] };
  const lines = documentLines(doc.text);
  // Validate question references in the handoff, including the disposition and
  // structured evidence. Do not infer blockers from unrelated prose.
  questionsIn(lines.join("\n"), context, problems);
  for (const line of lines) {
    const match = /^\s*(?:[-*+]\s+)?(?:\*\*)?(disposition|gate|blocked|decision-needed|assumptions[- ]invoked)(?:\*\*)?\s*:\s*(?:\*\*)?\s*(.*?)\s*$/i.exec(line);
    if (!match) continue;
    const key = match[1].toLowerCase().replaceAll(" ", "-");
    const value = match[2].replace(/\*\*$/, "").trim();
    if (!value) problems.push(context + ": empty " + key + " line");
    else declarations[key].push(value);
  }
  const [disposition] = declarations.disposition;
  if (declarations.disposition.length !== 1) problems.push(context + ": expected exactly one disposition line");
  const result = declarations.disposition.length === 1 ? dispositionResult(disposition) : UNKNOWN;
  if (disposition && result === UNKNOWN) problems.push(context + ": unknown disposition result");
  if (declarations.gate.length > 1 || declarations.gate.some(gate => /[\x00-\x1f\x7f]/.test(gate))) {
    problems.push(context + ": ambiguous or malformed Gate declaration");
  }
  if (declarations["assumptions-invoked"].length > 1) problems.push(context + ": ambiguous assumptions-invoked lines");

  const decisions = declarations["decision-needed"];
  if (result === "decision-needed" && !decisions.length) decisions.push(disposition);
  for (const decision of decisions) {
    if (!questionsIn(decision, context, []).size) problems.push(context + ": decision-needed line requires a known Q ID or N ID");
  }
  const blockedQuestions = new Set();
  for (const detail of [...declarations.blocked, ...decisions, ...(result !== "pass" && disposition ? [disposition] : [])]) {
    for (const id of questionsIn(detail, context, [])) blockedQuestions.add(id);
  }
  const blocked = declarations.blocked.length || !["stop", "blocked"].includes(result)
    ? declarations.blocked : [disposition];
  return {
    file: doc.file, disposition: disposition ?? UNKNOWN, result, gate: declarations.gate[0],
    blocked, decisions, blockedQuestions,
    invoked: declarations["assumptions-invoked"][0],
  };
}

function assumptionIds(value, context, catalog, problems) {
  if (/^none$/i.test(value)) return "none";
  const ids = value.split(",").map(id => id.trim().replace(/^`([^`]+)`$/, "$1"));
  if (!ids.length || ids.some(id => !ASSUMPTION.test(id) || !catalog.has(id)) || new Set(ids).size !== ids.length) {
    problems.push(context + ": unknown, malformed or duplicate assumption IDs: " + value);
    return UNKNOWN;
  }
  return ids.join(", ");
}

function parseAssumptions(text, problems) {
  const catalog = new Set(), mappings = new Map();
  if (text === null || text === undefined) return { catalog, mappings };
  const context = "docs/frontier/ASSUMPTIONS.md";
  const lines = documentLines(text);
  questionsIn(lines.join("\n"), context, problems);
  // The generated register has an ID catalog and a separate prompt table.
  // Respect the actual column heading: applicability is not invocation.
  let table = null;
  const rows = [];
  for (const line of lines) {
    if (!/^\s*\|.*\|\s*$/.test(line)) { table = null; continue; }
    const cells = line.trim().slice(1, -1).split(/(?<!\\)\|/).map(cell => cell.trim());
    if (cells[0] === "ID") { table = "catalog"; continue; }
    if (cells[0] === "Prompt") {
      table = cells[1] === "Applicable assumptions" ? "applicable" : cells[1] === "Invoked assumptions" ? "invoked" : null;
      if (!table) problems.push(context + ": unrecognized prompt assumptions table header");
      continue;
    }
    if (cells.every(cell => /^:?-+:?$/.test(cell))) continue;
    if (table === "catalog") {
      const id = cells[0].replace(/^`([^`]+)`$/, "$1");
      if (!ASSUMPTION.test(id) || catalog.has(id)) problems.push(context + ": malformed or duplicate assumption ID " + id);
      else catalog.add(id);
    } else if (table) {
      rows.push({ type: table, cells });
    }
  }
  for (const { type, cells } of rows) {
    const label = /^(?:\[([^\]]+)\]\(\.\.\/handoff\/(astra-[A-Z]\d+[a-z]?(?:-\d+)?)-[\w-]+\.md\)|(?:astra-)?([A-Z]\d+[a-z]?(?:-\d+)?))$/.exec(cells[0]);
    const prompt = label?.[2] ?? (label?.[3] ? "astra-" + label[3] : undefined);
    if (!prompt || (label[1] && ![prompt, prompt.slice(6)].includes(label[1])) || cells.length < 2) {
      problems.push(context + ": malformed prompt mapping " + cells[0]);
      continue;
    }
    const map = mappings.get(prompt) ?? {};
    if (map[type] !== undefined) problems.push(context + ": duplicate " + type + " mapping for " + prompt);
    map[type] = assumptionIds(cells[1], context + " " + prompt, catalog, problems);
    mappings.set(prompt, map);
  }
  return { catalog, mappings };
}

// Preserve literal source text as Markdown table values; pipes/backslashes and
// HTML metacharacters cannot create rows, columns or embedded HTML.
function cell(text) {
  return String(text).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll("\\", "\\\\").replaceAll("|", "\\|").replace(/\s+/g, " ").trim();
}
function list(values) {
  return values.length > 0 ? values.map(cell).join("; ") : "none recorded";
}

export function buildStatus({ history, handoffs, assumptions, skips = [], headHandoffPrompts, headHash, headIntroducedHandoffs, extraProblems = [] }) {
  const { commits, problems } = parseHistory(history);
  problems.push(...extraProblems);
  const { catalog, mappings } = parseAssumptions(assumptions, problems);
  const latest = new Map(), latestOrdinary = new Map(), skipCommits = new Map();
  for (const commit of commits) {
    if (!latest.has(commit.prompt)) latest.set(commit.prompt, commit);
    if (commit.skipAttempt) {
      if (skipCommits.has(commit.prompt)) problems.push(commit.prompt + ": multiple runner skip commits for a single skip record");
      else skipCommits.set(commit.prompt, commit);
    } else if (!latestOrdinary.has(commit.prompt)) latestOrdinary.set(commit.prompt, commit);
  }
  const skipRecords = new Map();
  for (const skip of skips) {
    if (skipRecords.has(skip.prompt)) problems.push(skip.prompt + ": duplicate skip records");
    else skipRecords.set(skip.prompt, skip);
    if (!skip.historical && !skipCommits.has(skip.prompt)) problems.push(skip.prompt + ": skip record has no reachable runner skip commit");
    if (skip.historical && skipCommits.has(skip.prompt)) problems.push(skip.prompt + ": historical inferred skip cannot stand in for runner skip evidence");
  }
  for (const [prompt] of skipCommits) {
    if (!skipRecords.has(prompt)) problems.push(prompt + ": no matching skip record for runner skip commit");
  }

  const documents = new Map();
  for (const doc of [...handoffs].sort((a, b) => a.file.localeCompare(b.file, "en"))) {
    const prompt = HANDOFF.exec(doc.file)?.[1];
    const parsed = parseHandoff(doc, problems);
    if (!prompt) problems.push(doc.file + ": malformed Astra handoff filename");
    else if (documents.has(prompt)) problems.push(prompt + ": duplicate handoffs (" + documents.get(prompt).file + ", " + doc.file + ")");
    else documents.set(prompt, parsed);
  }

  const reverse = new Map(QUESTIONS.map(id => [id, []]));
  const rows = [];
  const skipLink = (prompt, skip) => skip ? "[" + prompt + "](skips/" + skip.file + ")" : prompt + " (skip record unavailable)";
  const skipDisposition = skip => skip?.historical ? "skipped — inferred, not verified" : skip ? "skipped — runner skip record" : UNKNOWN;
  const skipBlocker = skip => skip?.historical ? skip.inference : skip?.stop ?? UNKNOWN;
  for (const prompt of [...new Set([...latest.keys(), ...documents.keys(), ...skipRecords.keys()])].sort()) {
    const commit = latest.get(prompt);
    const doc = documents.get(prompt);
    const skip = skipRecords.get(prompt);
    const prior = latestOrdinary.get(prompt);
    // A new worktree handoff precedes the runner-owned commit. Allow a
    // first implementation retry after a skip record. The old skip remains in
    // the separate runs table, never becomes evidence of the new attempt.
    const worktreePending = doc && !prior && headHandoffPrompts !== undefined && !headHandoffPrompts.has(prompt);
    const headPending = commit && !commit.skipAttempt && commit.hash === headHash && headIntroducedHandoffs?.has(doc?.file);
    const pending = worktreePending || headPending;

    // An older handoff may exist after a retry was skipped. Validate it
    // against its latest ordinary attempt, not the runner-only skip commit.
    if (prior && doc && prior.result !== UNKNOWN && doc.result !== UNKNOWN && prior.result !== doc.result) {
      problems.push(prior.hash + ": " + prompt + " Result and handoff disposition conflict");
    }
    if (prior && doc?.gate !== undefined && prior.gate !== UNKNOWN && prior.gate !== doc.gate) {
      problems.push(prior.hash + ": " + prompt + " Gate and handoff declaration conflict");
    }
    if ((commit?.skipAttempt && !pending) || (!commit && !doc && skip)) {
      if (doc && !prior) problems.push(prompt + ": handoff has no reachable Astra commit");
      if (prior && !doc) problems.push(prompt + ": no matching handoff for commit " + prior.hash);
      // Historical inference is reported as such and has no execution commit.
      // A malformed runner attempt still has unknown result, never a pass.
      const result = commit?.result ?? (skip.historical ? "skipped" : UNKNOWN);
      rows.push("| " + [skipLink(prompt, skip), cell(result), cell(commit?.gate ?? UNKNOWN),
        commit ? "`" + commit.hash + "`" : UNKNOWN, cell(skipDisposition(skip)), cell(skipBlocker(skip)),
        UNKNOWN, "Invoked: unknown", cell(skip?.class ?? UNKNOWN)].join(" | ") + " |");
      for (const q of questionsIn(skip?.stop ?? "", prompt, [])) reverse.get(q).push(prompt);
      continue;
    }
    if (!prior && !pending) problems.push(prompt + ": handoff has no reachable Astra commit");
    if (!doc) problems.push(prompt + ": no matching handoff for commit " + commit.hash);
    // Render the actual pre-commit evidence in the pending representation, but
    // always validate the real history and trailer compatibility above.
    const visibleCommit = pending ? undefined : commit;
    const blockedQuestions = new Set(doc?.blockedQuestions ?? []);
    const blockers = [...(doc?.blocked ?? [])];
    if (visibleCommit?.stopReason) {
      blockers.push("STOP-RECORDED subject: " + visibleCommit.stopReason);
      for (const q of questionsIn(visibleCommit.stopReason, visibleCommit.hash, [])) blockedQuestions.add(q);
    }
    for (const q of blockedQuestions) reverse.get(q).push(prompt);
    // Use structured mapping(s) from the assumption register, never the entire
    // catalog or assumptions guessed from a referenced question.
    const mapping = mappings.get(prompt);
    let invoked = mapping?.invoked ?? UNKNOWN;
    if (doc?.invoked !== undefined) {
      const explicit = assumptionIds(doc.invoked, doc.file, catalog, problems);
      if (mapping?.invoked !== undefined && mapping.invoked !== explicit) {
        problems.push(doc.file + ": assumptions-invoked conflicts with ASSUMPTIONS.md");
        invoked = UNKNOWN;
      } else invoked = explicit;
    }
    const recorded = (mapping?.applicable !== undefined ? "Applicable: " + mapping.applicable + "; " : "") + "Invoked: " + invoked;
    const handoffLink = doc ? "[" + prompt + "](../handoff/" + doc.file + ")" : prompt + " (handoff unavailable)";
    rows.push("| " + [handoffLink, cell(visibleCommit?.result ?? UNKNOWN), cell(visibleCommit?.gate ?? doc?.gate ?? UNKNOWN),
      visibleCommit ? "`" + visibleCommit.hash + "`" : pending ? "pending runner commit" : UNKNOWN, cell(doc?.disposition ?? UNKNOWN),
      doc || blockers.length ? list(blockers) : UNKNOWN, doc ? list(doc.decisions) : UNKNOWN, cell(recorded), cell(visibleCommit?.class ?? UNKNOWN)].join(" | ") + " |");
  }

  // Retain skipped attempts after a later successful retry. The latest prompt
  // evidence table above remains latest-only (including for ordinary results).
  const skipRows = [];
  for (const prompt of [...new Set([...skipRecords.keys(), ...skipCommits.keys()])].sort()) {
    const skip = skipRecords.get(prompt);
    const commit = skipCommits.get(prompt);
    skipRows.push("| " + [skipLink(prompt, skip), cell(commit?.result ?? (skip?.historical ? "skipped" : UNKNOWN)),
      cell(skip?.class ?? UNKNOWN), commit ? "`" + commit.hash + "`" : UNKNOWN, cell(skip?.cause ?? UNKNOWN),
      skip?.base && skip.base !== UNKNOWN ? "`" + skip.base + "`" : UNKNOWN, cell(skip?.check ?? UNKNOWN),
      cell(skipBlocker(skip))].join(" | ") + " |");
  }

  const diagnostics = [...new Set(problems)];
  const markdown = [
    "# Frontier status register",
    "",
    "Generated by `node scripts/frontier-status.mjs --write`; `--check` rejects drift and invalid evidence.",
    "Scope: reachable HEAD history, local Astra handoffs/assumption register and skip records;",
    "other refs and server runner logs are not inputs. A missing record is unknown.",
    "Historical skip cause inferences are reported as inferred, not verified.",
    "Results are recorded prompt dispositions, not independent gate approval or production readiness.",
    "Assumption applicability does not prove invocation. No question is closed by this report.",
    "",
    "Maintenance: use a unique `astra-<round><number>(slug): …`-style subject (or another round letter),",
    "one `Prompt:`, `Gate:` and `Result:` trailer, and a matching `docs/handoff/astra-<round><number>-slug.md`",
    "with one `Disposition: <result> — <reason>` line. Record explicit `blocked:` and",
    "`decision-needed: Qnn/Nn <question>` lines. Results: pass, pass-with-limitations, stop,",
    "blocked, decision-needed. Legacy STOP-RECORDED subjects may supply a missing Result only.",
    "A runner skip commit uses `r3-runner(skip): astra-<id> …`, a matching `Prompt:` and",
    "`Result: skipped` (Gate optional). It adds only the matching `docs/frontier/skips/<id>.md`.",
    "Regenerate registers separately after the skip-only commit; stale tables are not valid evidence.",
    "The class column follows [STOP taxonomy](STOP-TAXONOMY.md): source is the commit subject",
    "or skip record, and unclassified/ambiguous causes are unknown.",
    "In ASSUMPTIONS.md, use registered IDs and prompt tables headed Applicable assumptions",
    "or Invoked assumptions; an explicit `assumptions-invoked:` handoff line can also cite the catalog.",
    "A new handoff uses pending runner commit, with unknown trailer fields until the commit exists",
    "(an optional Gate: declaration records the expected gate and must match the runner trailer).",
    "The exact pending row or exact committed row is valid only at the handoff's introducing HEAD.",
    "When another handoff is added or HEAD advances, regenerate to record the real trailer evidence",
    "and hash. Pending rows do not waive validation of the actual trailers once committed.",
    "",
    "## Latest prompt evidence",
    "",
    ...(rows.length ? [] : ["No Astra prompt evidence in the current branch. Status is unavailable, not passed.", ""]),
    "| Prompt | Result | Gate | Commit | Handoff or skip disposition | Blockers | Decision-needed questions | Assumptions | class |",
    "| --- | --- | --- | --- | --- | --- | --- | --- | --- |",
    ...rows,
    "",
    "## Skip runs",
    "",
    "Includes historical inferences and every recorded skip, even if a later ordinary attempt succeeded.",
    "An inferred skip has no execution commit and cannot establish a failure's actual cause.",
    "",
    "| Prompt | Result | class | Runner commit | Cause provenance | Base commit | Failing check | Fix-attempt STOP or inference |",
    "| --- | --- | --- | --- | --- | --- | --- | --- |",
    ...skipRows,
    ...(skipRows.length ? [] : ["", "No skip records; absence of a record does not prove that all runs executed."]),
    "",
    "## Questions → blocked items",
    "",
    "Based on explicit blocked/decision-needed lines, Q and N references in non-pass dispositions and",
    "legacy STOP-RECORDED subject reasons,",
    "not all questions referenced by designs or assumptions. No mapped item does not mean answered.",
    "",
    "| Question | Prompt(s) |",
    "| --- | --- |",
    ...QUESTIONS.map(q => "| " + q + " | " + list(reverse.get(q)) + " |"),
    "",
    "## STOP / validation notes",
    "",
    ...(diagnostics.length ? diagnostics.map(problem => "- STOP: " + cell(problem)) : ["None recorded."]),
    "",
  ].join("\n");
  return { markdown, problems: diagnostics };
}

export function updateStatus({ root = process.cwd(), write = false, history } = {}) {
  const dir = join(root, "docs/handoff");
  const entries = readdirSync(dir, { withFileTypes: true });
  const handoffs = entries
    .filter(entry => entry.name.startsWith("astra-") && entry.name.endsWith(".md"))
    .map(entry => {
      if (!entry.isFile()) throw new Error("not a regular Astra handoff: " + entry.name);
      return { file: entry.name, text: readFileSync(join(dir, entry.name), "utf8") };
    });
  const assumptionPath = join(root, "docs/frontier/ASSUMPTIONS.md");
  const assumptions = existsSync(assumptionPath) ? readFileSync(assumptionPath, "utf8") : null;
  const input = { history: history ?? readHistory(root), handoffs, assumptions, skips: readSkipRecords(root) };
  const provenanceProblems = [];
  if (history === undefined) {
    const { commits } = parseHistory(input.history);
    const skips = new Map(input.skips.map(skip => [skip.prompt, skip]));
    for (const commit of commits.filter(commit => commit.skipAttempt && commit.result === "skipped")) {
      const record = skips.get(commit.prompt);
      if (!record || record.historical) continue; // buildStatus reports missing/inferred records.
      try {
        validateSkipCommit(root, commit, record);
      } catch (error) {
        provenanceProblems.push(commit.hash + ": " + error.message);
      }
    }
  }
  if (history === undefined) {
    const headFiles = new Set(gitRead(root, ["ls-tree", "-rz", "--name-only", "HEAD", "--", "docs/handoff/"])
      .split("\0").filter(Boolean).map(file => basename(file)));
    input.headHandoffPrompts = new Set([...headFiles].map(file => HANDOFF.exec(file)?.[1]).filter(Boolean));
    // A following runner commit moves HEAD; mature the previous pending row
    // before it happens, including when the following handoff is a Sol prompt.
    const newHandoff = entries.some(entry => entry.isFile() && entry.name.endsWith(".md")
      && entry.name !== "INDEX.md" && !headFiles.has(entry.name));
    if (!newHandoff) {
      input.headHash = gitRead(root, ["rev-parse", "HEAD"]).trim();
      input.headIntroducedHandoffs = new Set(gitRead(root, ["diff-tree", "--root", "--no-commit-id",
        "--diff-filter=A", "--no-renames", "-r", "--name-only", "-z", "HEAD", "--", "docs/handoff/"])
        .split("\0").filter(Boolean).map(file => basename(file)));
    }
  }
  input.extraProblems = provenanceProblems;
  const { markdown, problems } = buildStatus(input);
  const target = join(root, TARGET);
  const current = existsSync(target) ? readFileSync(target, "utf8") : null;
  if (current !== markdown) {
    // Write diagnostics as well as all interpretable rows, but still fail the
    // command so neither a STOP nor an ambiguous record looks like a clean gate.
    if (write) writeFileSync(target, markdown);
    else if (!input.headIntroducedHandoffs?.size
      || current !== buildStatus({ ...input, headIntroducedHandoffs: undefined }).markdown) {
      problems.push(TARGET + " is stale; run node scripts/frontier-status.mjs --write");
    }
  }
  return problems;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  if (args.length !== 1 || !["--write", "--check"].includes(args[0])) {
    console.error("usage: node scripts/frontier-status.mjs --write | --check");
    process.exitCode = 2;
  } else {
    try {
      const problems = updateStatus({ write: args[0] === "--write" });
      if (problems.length) {
        for (const problem of problems) console.error("STOP: " + problem);
        process.exitCode = 1;
      } else console.log(args[0] === "--write" ? "frontier status regenerated" : "frontier status ok");
    } catch (error) {
      console.error("STOP: " + error.message);
      process.exitCode = 1;
    }
  }
}
