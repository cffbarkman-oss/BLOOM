#!/usr/bin/env node
/** Runner skip records. Offline, read-only Git access; works even after a failed build.
 * The redactor is deliberately conservative and shape-based, not a completeness guarantee.
 * Never echo untrusted input in diagnostics, even on a schema or read error.
 */
import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { stripVTControlCharacters } from "node:util";
import { registerGit, readGitFile } from "./register-self-row.mjs";

export const STOP_CLASSES = Object.freeze(["process", "test-contract", "boundary", "toolchain",
  "evidence", "decision", "timeout", "unknown"]);
const PROMPT = /^astra-[A-Z]\d{2}[a-z]?(?:-\d+)?$/;
const OID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const DIRECTORY = "docs/frontier/skips";
const HEADING = "## Redacted failing output (last 40 lines)";
const MASK = "[REDACTED: sensitive line]";
const PATH_MASK = "[REDACTED: host or path line]";
const CONTROL_MASK = "[REDACTED: control or markup line]";

export function skipFileForPrompt(prompt) {
  if (typeof prompt !== "string" || !PROMPT.test(prompt)) throw new Error("invalid skip record prompt");
  return prompt.replace(/^astra-/, "") + ".md";
}
const invalidRecord = () => new Error("invalid skip record (schema, redaction or filename)");
const invalidCommit = () => new Error("invalid skip commit (parent, sole addition or content)");

// Cover all current secret-scan text shapes without importing built workspace
// modules: failed npm ci/build are themselves recordable skip causes. The
// offline selftests cross-check the real scanner, including its shaped fixtures.
// For logs we additionally mask public-key-length strings, hex/byte key shapes,
// assignment-labelled secrets, and whole PEM blocks.
const KEY_SHAPE = /[1-9A-HJ-NP-Za-km-z]{32,}/u;
const HEX_SHAPE = /(?<![a-f0-9])(?:0x)?(?:[a-f0-9]{128}|[a-f0-9]{64})(?![a-f0-9])/iu;
const KEY_PREFIX = /(?<![a-z0-9])(?:sk[-_]|gh[pousr]_|github_pat_|xox[baprs]-|AKIA|ASIA|AIza|npm_|rk_live_|pk_live_)[a-z0-9_-]+/iu;
const BYTE_ARRAY = /\[\s*\d{1,3}(?:\s*,\s*\d{1,3}){31,}\s*\]/u;
const ASSIGNMENT = /\b(?:password|passphrase|passcode|mnemonic|seed[\s_-]*phrase|private[\s_-]*key|secret[\s_-]*key|api[\s_-]*key|client[\s_-]*secret|access[\s_-]*token|refresh[\s_-]*token|auth[\s_-]*token|authorization|bearer[\s_-]*token|secret|token|credential)\s*["']?\s*[:=]\s*\S/iu;
const PEM_BEGIN = /-----BEGIN [A-Z0-9][A-Z0-9 ]{0,80}-----/iu;
const PEM_END = /-----END [A-Z0-9][A-Z0-9 ]{0,80}-----/iu;
const WORD_RUN = /^(?:[\p{L}\p{M}]{2,16}\s+){11,23}[\p{L}\p{M}]{2,16}$/u;
const BYTE_LINE = /^\s*(?:\d{1,3}\s*,\s*){8,}\d{1,3}\s*,?\s*$/u;
const URL = /\b[a-z][a-z0-9+.-]*:\/\//iu;
const IPV4 = /(?<![a-z0-9])\d{1,3}(?:\.\d{1,3}){3}(?![a-z0-9])/iu;
const IPV6 = /(?:[\da-f]{0,4}:){2,}[\da-f:.]*/iu;
const DOT_HOST = /(?<![\p{L}\p{N}_-])(?:[\p{L}\p{N}_-]+\.)+[\p{L}][\p{L}\p{N}_-]*(?![\p{L}\p{N}_-])/u;
const HOST_CONTEXT = /\b(?:host(?:name)?|server|remote|peer)\s*[:=]\s*\S|\b(?:localhost|loopback)\b|[\p{L}\p{N}_.-]+@[\p{L}\p{N}_.-]+/iu;
const PATH = /(?:^|[\s="'`([{,:])(?:~(?:[/\\]|\b)|[/\\]|[a-z]:[/\\])\S*|[\p{L}\p{N}_.@~-]+[/\\][\p{L}\p{N}_.@~-]+|\.ssh\b|\.env(?:\.|\b)/iu;
const CONTROL = /[\p{Cc}\p{Cf}]/u;
const FENCE = /^\s*(?:`{3,}|~{3,})/u;
const WORD_COUNT = new Set([12, 15, 18, 21, 24]);
function mnemonicShape(candidate) {
  const value = candidate.trim();
  return WORD_RUN.test(value) && WORD_COUNT.has(value.split(/\s+/u).length);
}

function maskReason(line) {
  if (CONTROL.test(line.replaceAll("\t", "")) || FENCE.test(line)) return CONTROL_MASK;
  if (KEY_SHAPE.test(line) || HEX_SHAPE.test(line) || KEY_PREFIX.test(line) ||
      BYTE_ARRAY.test(line) || BYTE_LINE.test(line) || ASSIGNMENT.test(line) ||
      PEM_BEGIN.test(line) || PEM_END.test(line) || mnemonicShape(line) ||
      Array.from(line.matchAll(/"([^"]+)"|'([^']+)'|`([^`]+)`/gu),
        match => match[1] ?? match[2] ?? match[3]).some(mnemonicShape)) return MASK;
  // Mask the entire affected line, rather than guessing where a credential,
  // quoted path with spaces, or shell-expanded path ends.
  if (URL.test(line) || IPV4.test(line) || IPV6.test(line) || DOT_HOST.test(line) ||
      HOST_CONTEXT.test(line) || PATH.test(line)) return PATH_MASK;
  return null;
}

function sanitize(input) {
  if (typeof input !== "string") throw invalidRecord();
  const normalized = stripVTControlCharacters(input.replace(/\r\n/g, "\n")).normalize("NFKC");
  const lines = normalized.split("\n");
  const masks = new Map();
  let pem = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (PEM_BEGIN.test(line)) pem = true;
    const reason = pem ? MASK : maskReason(line);
    if (reason) masks.set(i, reason);
    if (PEM_END.test(line)) pem = false;
  }
  // Mark all lines in a scanner-matching multiline quote or byte-array shape,
  // including the portion entering the tail when its start falls outside it.
  const multiline = [
    ...Array.from(normalized.matchAll(/"([^"]+)"|'([^']+)'|`([^`]+)`/gu))
      .filter(match => match[0].includes("\n") && mnemonicShape(match[1] ?? match[2] ?? match[3])),
    ...Array.from(normalized.matchAll(new RegExp(BYTE_ARRAY.source, "gu")))
      .filter(match => match[0].includes("\n")),
  ];
  for (const match of multiline) {
    const first = normalized.slice(0, match.index).split("\n").length - 1;
    const last = first + match[0].split("\n").length - 1;
    for (let i = first; i <= last; i++) masks.set(i, MASK);
  }
  return lines.map((line, i) => masks.get(i) ?? line);
}

export function redactSkipOutput(input) {
  const lines = sanitize(input);
  // A conventional trailing newline terminates the final line, not a 41st
  // empty line. Keep real blank lines, including multiple trailing newlines.
  if (lines.at(-1) === "") lines.pop();
  return lines.slice(-40).join("\n") || "[no failing output captured]";
}

function safeInline(value) {
  return typeof value === "string" && value.trim() === value && value.length > 0 &&
    !/[\r\n]/u.test(value) && sanitize(value)[0] === value;
}
function safeOutput(value) {
  return value.length > 0 && value.split("\n").length <= 40 &&
    sanitize(value).join("\n") === value;
}
const STOP_PREFIX = /^(R3-RESULT:\s*STOP\b|STOP(?:-RECORDED)?\b)(?:\s+|:\s*)?(.*)$/u;
function redactStop(value) {
  if (typeof value !== "string") throw invalidRecord();
  const line = value.trim();
  if (/[\r\n]/u.test(line)) throw invalidRecord();
  const marker = STOP_PREFIX.exec(line);
  if (!marker) throw invalidRecord();
  const reason = sanitize(marker[2])[0];
  return marker[1] + (reason ? " " + reason : "");
}

export function renderSkipRecord({ prompt, base, check, class: classification = "unknown", stop, output }) {
  if (!OID.test(base) || !safeInline(check) || check === "unknown" ||
      !STOP_CLASSES.includes(classification)) throw invalidRecord();
  const text = [
    "# Prompt skip record", "", "prompt: " + prompt, "base: " + base, "check: " + check,
    "class: " + classification, "cause: recorded", "fix-attempt STOP: " + redactStop(stop), "",
    HEADING, "", "```text", redactSkipOutput(output), "```", "",
  ].join("\n");
  return parseSkipRecord({ file: skipFileForPrompt(prompt), text }).text;
}

export function parseSkipRecord({ file, text }) {
  if (typeof file !== "string" || typeof text !== "string" || !text.endsWith("\n")) throw invalidRecord();
  const lines = text.split("\n");
  // Exact metadata and fence structure prevents log content from creating
  // declarations or extra Markdown rows. Only the metadata layout differs
  // between a historical inference and a runner-recorded skip.
  if (lines[0] !== "# Prompt skip record" || lines[1] !== "" ||
      !lines[2]?.startsWith("prompt: ") || !lines[3]?.startsWith("base: ") ||
      !lines[4]?.startsWith("check: ") || !lines[5]?.startsWith("class: ") ||
      !lines[6]?.startsWith("cause: ")) throw invalidRecord();
  const prompt = lines[2].slice(8), base = lines[3].slice(6), check = lines[4].slice(7);
  const classification = lines[5].slice(7), cause = lines[6].slice(7);
  if (!PROMPT.test(prompt) || file !== skipFileForPrompt(prompt) ||
      !STOP_CLASSES.includes(classification) || !["recorded", "inferred"].includes(cause)) throw invalidRecord();
  const historical = cause === "inferred";
  const metadataEnd = historical ? 8 : 7;
  const inference = historical && lines[7]?.startsWith("inference: ") ? lines[7].slice(11) : undefined;
  if (!lines[metadataEnd]?.startsWith("fix-attempt STOP: ") || lines[metadataEnd + 1] !== "" ||
      lines[metadataEnd + 2] !== HEADING || lines[metadataEnd + 3] !== "" ||
      lines[metadataEnd + 4] !== "```text" || lines.at(-2) !== "```" ||
      lines.length < metadataEnd + 8) throw invalidRecord();
  const stop = lines[metadataEnd].slice("fix-attempt STOP: ".length);
  const output = lines.slice(metadataEnd + 5, -2).join("\n");
  if (historical) {
    if (base !== "unknown" || check !== "unknown" || stop !== "unknown" || output !== "unknown" ||
        !inference?.startsWith("inferred, not verified — ") || !safeInline(inference) ||
        inference.length <= "inferred, not verified — ".length) throw invalidRecord();
  } else if (!OID.test(base) || !safeInline(check) || check === "unknown" ||
      !STOP_PREFIX.test(stop) || redactStop(stop) !== stop || !safeOutput(output)) {
    throw invalidRecord();
  }
  return { file, prompt, class: classification, historical, cause, base, check, stop, text,
    ...(historical ? { inference } : {}), output };
}

export function readSkipRecords(root = process.cwd()) {
  const dir = join(root, DIRECTORY);
  try {
    const info = lstatSync(dir);
    if (!info.isDirectory()) throw invalidRecord();
    return readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name, "en"))
      .map(entry => {
        if (!entry.isFile() || !entry.name.endsWith(".md")) throw invalidRecord();
        return parseSkipRecord({ file: entry.name, text: readFileSync(join(dir, entry.name), "utf8") });
      });
  } catch (error) {
    if (error?.code === "ENOENT") {
      // Missing directory is only the pre-S87/no-skips case; a disappeared
      // file after listing the directory is invalid, not an empty register.
      try { lstatSync(dir); } catch (inner) { if (inner?.code === "ENOENT") return []; }
    }
    throw invalidRecord();
  }
}

const defaultReadGit = (root, args) => registerGit(root, args).toString("utf8");
export function validateSkipCommit(root, { hash, prompt }, record, readGit = defaultReadGit) {
  try {
    if (!OID.test(hash) || record?.historical || record?.prompt !== prompt ||
        record?.file !== skipFileForPrompt(prompt) || !OID.test(record.base)) throw invalidCommit();
    const path = DIRECTORY + "/" + record.file;
    const parents = readGit(root, ["show", "-s", "--format=%P", hash]).trim();
    if (parents !== record.base ||
        readGit(root, ["diff-tree", "--no-commit-id", "--name-status", "--no-renames", "-r", "-z",
          record.base, hash]) !== "A\0" + path + "\0") throw invalidCommit();
    let committed;
    if (readGit === defaultReadGit) {
      committed = readGitFile(root, hash, path)?.toString("utf8");
    } else {
      const entry = /^(?:100644|100755) blob ([0-9a-f]{40,64})\t([^\0]+)\0$/.exec(
        readGit(root, ["--literal-pathspecs", "ls-tree", "-z", hash, "--", path]));
      if (!entry || entry[2] !== path) throw invalidCommit();
      committed = readGit(root, ["cat-file", "blob", entry[1]]);
    }
    if (committed !== record.text) throw invalidCommit();
    // Validate the committed schema independently of callers' parsed object.
    const checked = parseSkipRecord({ file: record.file, text: committed });
    if (checked.historical || checked.prompt !== prompt || checked.base !== parents) throw invalidCommit();
  } catch {
    throw invalidCommit();
  }
}

function main(args) {
  if (args.length === 1 && args[0] === "--check") {
    readSkipRecords();
    process.stdout.write("skip record schemas and redaction checks passed\n");
    return;
  }
  const fields = {};
  const names = new Set(["prompt", "base", "check", "class", "stop", "stop-file"]);
  for (let i = 0; i < args.length; i += 2) {
    const name = args[i].startsWith("--") ? args[i].slice(2) : "";
    if (!names.has(name) || Object.hasOwn(fields, name) || args[i + 1] === undefined) throw invalidRecord();
    fields[name] = args[i + 1];
  }
  if (Object.hasOwn(fields, "stop") === Object.hasOwn(fields, "stop-file")) throw invalidRecord();
  if (Object.hasOwn(fields, "stop-file")) fields.stop = readFileSync(fields["stop-file"], "utf8");
  fields.output = readFileSync(0, "utf8");
  process.stdout.write(renderSkipRecord(fields));
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try { main(process.argv.slice(2)); } catch {
    process.stderr.write("skip-record: invalid inputs or read failure; use --check or --prompt <id> --base <commit> --check <step> --class <class> --stop-file <file> < output.log\n");
    process.exitCode = 1;
  }
}
