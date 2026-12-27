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
// The pattern covers the whole prompt. That refuses blank names, separators,
// `..`, null bytes and control characters. The retry number is bounded
// too: an endless one would be a file name that no file system accepts.
const PROMPT = /^astra-[A-Z]\d{2}[a-z]?(?:-\d{1,4})?$/;
const OID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const DIRECTORY = "docs/frontier/skips";
const HEADING = "## Redacted failing output (last 40 lines)";
const MASK = "[REDACTED: sensitive line]";
const PATH_MASK = "[REDACTED: host or path line]";
const CONTROL_MASK = "[REDACTED: control or markup line]";
const LONG_MASK = "[REDACTED: overlong line]";
// Forty lines alone do not bound a record. A longer line is masked whole. A cut
// could split a credential, and no shape would recognise the rest.
const LINE_LIMIT = 1000;

export function skipFileForPrompt(prompt) {
  if (typeof prompt !== "string" || !PROMPT.test(prompt)) throw new Error("invalid skip record prompt");
  return prompt.replace(/^astra-/, "") + ".md";
}
// A one-element array passes a bare RegExp test after string coercion.
const isOid = value => typeof value === "string" && OID.test(value);
const invalidRecord = () => new Error("invalid skip record (schema, redaction or filename)");
const invalidCommit = () => new Error("invalid skip commit (parent, sole addition or content)");

// Cover all current secret-scan text shapes without importing built workspace
// modules: failed npm ci/build are themselves recordable skip causes. The
// offline selftests cross-check the real scanner, including its shaped fixtures.
// For logs we additionally mask public-key-length strings, hex/byte key shapes,
// opaque tokens and whole PEM blocks, and any credential that follows a name, a
// flag or an auth scheme. Output is untrusted and can be huge, so every pattern
// runs in linear time: it tests the one character next to a separator, never the
// run around it.
const KEY_SHAPE = /[1-9A-HJ-NP-Za-km-z]{32,}/u;
const HEX_SHAPE = /(?<![a-f0-9])(?:0x)?(?:[a-f0-9]{128}|[a-f0-9]{64})(?![a-f0-9])/iu;
// Several providers issue a plain UUID as the API key.
const UUID = /[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}/iu;
const KEY_PREFIX = /(?<![a-z0-9])(?:(?:sk[-_]|[rp]k_(?:live|test)_|gh[pousr]_|github_pat_|gl(?:pat|dt|rt|cbt|ptt|ft|soat|agent|oas)-|xox[a-z][-.]|xapp-|AKIA|ASIA|AIza|npm_|hf_|glsa_|whsec_|do[opr]_v1_|dckr_pat_|shp(?:at|ca|pa|ss)_|sq0[a-z]{3}-|AGE-SECRET-KEY-|ya29\.|eyJ)[a-z0-9_-]|(?:bk_|pypi-)[a-z0-9_-]{16}|SG\.[a-z0-9_-]{8})/iu;
const BYTE_ARRAY = /\[\s*\d{1,3}(?:\s*,\s*\d{1,3}){31,}\s*\]/u;
// A credential word ends the name, whatever comes before it: `GITHUB_TOKEN`,
// `githubToken`, `x-api-key`. A name that only starts with one is ordinary
// diagnostic text (`tokenMint`, `tokenCount`).
const CREDENTIAL = String.raw`(?:pass(?:word|wd|phrase|code)|pwd|mnemonic|(?:seed|recovery)[\s_-]*phrase|(?:private|secret|api|access|signing|encryption|master|session)[\s_-]*key|key[\s_-]*pair|session[\s_-]*id|authorization|cookie|secret|token|credential)s?`;
const NAMED = CREDENTIAL + String.raw`(?:\d{1,4}|[_-]?(?:value|hash|text|string))?(?:\s*[\\"'\x60]{1,4})?\s*(?:=>|->|[:=])`;
const ASSIGNMENT = new RegExp(NAMED + String.raw`\s*\S`, "iu");
// The value may follow on the next line: `password:` or a YAML `token: |`.
const OPEN_ASSIGNMENT = new RegExp(NAMED + String.raw`\s*(?:["'\x60|>\\]+\s*)?$`, "iu");
const FLAG = new RegExp(String.raw`(?<![\p{L}\p{N}_-])--?[a-z0-9_-]{0,64}` + CREDENTIAL + String.raw`[\s=]+\S`, "iu");
// Without a separator only an opaque value counts, so "token is missing" stays.
const SPOKEN = new RegExp(CREDENTIAL + String.raw`\s+(?:(?:is|was|are)\s+\S*\d|(?=\S*\d)(?=\S*\p{L})\S{6})`, "iu");
// Environment names are upper case and may carry a suffix (`API_KEY_2`).
const ENVIRONMENT = /(?<![\p{L}\p{N}_])(?=[A-Z0-9_]*(?:KEY|TOKEN|SECRET|PASSW|PASSPHRASE|PASSCODE|_PASS|PWD|CREDENTIAL|CREDS|SEED|MNEMONIC|PRIVATE|AUTH|COOKIE|SESSION|DSN|SIGNER))[A-Z_][A-Z0-9_]*(?:\s*["'])?\s*[:=]\s*\S/u;
// A numeric `seed: 42` replays a property test and is not a wallet seed.
const SEED_VALUE = /(?<![\p{L}\p{N}])seed(?:\s*[\\"']{1,4})?\s*[:=]\s*["']?(?!["'\s]|-?\d{1,20}(?![\p{L}\p{N}]))\S/iu;
const BEARER = /\bbearer\s+(?:\S{8}|\S*\d)/iu;
const BASIC = /\b(?:[Bb]asic|BASIC)\s+(?=\S*(?:[\d=]|[a-z][A-Z]))[A-Za-z0-9+/]{8}/u;
const QUERY = /[?&][\p{L}\p{N}_.[\]-]{1,64}=\S/u;
const PEM_MARKER = /---- ?(BEGIN|END) ([A-Z0-9][A-Z0-9 ]{0,80}?) ?----/giu;
const WORD_RUN = /^(?:[\p{L}\p{M}]{2,16}\s+){11,23}[\p{L}\p{M}]{2,16}$/u;
// At least twelve list words in a row. BIP-39 English words have three to eight
// letters. The run may sit inside a longer line, or be numbered, comma separated
// or split over lines.
const SEED_RUN = /(?<![\p{L}\p{N}_-])(?:(?:\d{1,2}[.):]?\s*)?[a-z]{3,8}[\s,;]+){11,}(?:\d{1,2}[.):]?\s*)?[a-z]{3,8}(?![\p{L}\p{N}_])/u;
const QUOTED = /"([^"]+)"|'([^']+)'|`([^`]+)`/gu;
const BYTE_LINE = /^\s*(?:\d{1,3}\s*,\s*){8,}\d{1,3}\s*,?\s*$/u;
const URL = /:\/\//u;
const IPV4 = /(?<![a-z0-9])\d{1,3}(?:\.\d{1,3}){3}(?![a-z0-9])/iu;
const IPV6 = /(?:[\da-f]{0,4}:){2}/iu;
const DOT_HOST = /[\p{L}\p{N}_-]\.\p{L}/u;
// Any character may come before `@`, as a password can end with it
// (`user:p!@host`).
const HOST_CONTEXT = /(?:host(?:name)?|server|remote|peer)\s*[:=]\s*\S|\b(?:localhost|loopback)\b|\S@\S/iu;
const PATH = /(?:^|[\s="'`([{,:])(?:~(?:[/\\]|\b)|[/\\]|[a-z]:[/\\])|[\p{L}\p{N}_.@~-][/\\][\p{L}\p{N}_.@~-]|\.ssh\b|\.env(?:\.|\b)/iu;
// Line separators, lone surrogates and invisible characters, not only C0/C1.
const CONTROL = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u;
const FENCE = /^\s*(?:`{3,}|~{3,})/u;
const WORD_COUNT = new Set([12, 15, 18, 21, 24]);
function mnemonicShape(candidate) {
  const value = candidate.trim();
  return WORD_RUN.test(value) && WORD_COUNT.has(value.split(/\s+/u).length);
}

const quotedWords = match => mnemonicShape(match[1] ?? match[2] ?? match[3]);
// Any unbroken run of 32 letters with a digit in it, or the same length in a
// base64 or base64url alphabet when it mixes cases as well. Long kebab-case
// item names and long decimal amounts stay readable.
function opaqueRun(line) {
  return (line.match(/[A-Za-z0-9_+/=-]{32,}/gu) ?? []).some(run => /\d/u.test(run) &&
    (/[a-z]/u.test(run) && /[A-Z]/u.test(run) ||
      (run.match(/[A-Za-z0-9]{32,}/gu) ?? []).some(part => /\d/u.test(part) && /[A-Za-z]/u.test(part))));
}

function maskReason(line) {
  if (line.length > LINE_LIMIT) return LONG_MASK;
  if (CONTROL.test(line.replaceAll("\t", "")) || FENCE.test(line)) return CONTROL_MASK;
  if (KEY_SHAPE.test(line) || HEX_SHAPE.test(line) || UUID.test(line) || KEY_PREFIX.test(line) ||
      opaqueRun(line) || BYTE_ARRAY.test(line) || BYTE_LINE.test(line) || ASSIGNMENT.test(line) ||
      FLAG.test(line) || SPOKEN.test(line) || ENVIRONMENT.test(line) || SEED_VALUE.test(line) ||
      BEARER.test(line) || BASIC.test(line) || QUERY.test(line) || SEED_RUN.test(line) ||
      mnemonicShape(line) || Array.from(line.matchAll(QUOTED)).some(quotedWords)) return MASK;
  // Mask the entire affected line, rather than guessing where a credential,
  // quoted path with spaces, or shell-expanded path ends.
  if (URL.test(line) || IPV4.test(line) || IPV6.test(line) || DOT_HOST.test(line) ||
      HOST_CONTEXT.test(line) || PATH.test(line)) return PATH_MASK;
  return null;
}

const clean = value => stripVTControlCharacters(value.replace(/\r\n/g, "\n")).normalize("NFKC");
const newlines = value => value.split("\n").length - 1;

function sanitize(input) {
  if (typeof input !== "string") throw invalidRecord();
  const normalized = clean(input);
  const lines = normalized.split("\n");
  const masks = new Map();
  // The label of the open PEM block, and whether a credential name still waits
  // for its value.
  let pem = null, named = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    let block = pem !== null;
    // One line can close a block and open the next (concatenated files), and
    // only the matching label closes a block.
    for (const [, marker, name] of line.matchAll(PEM_MARKER)) {
      const label = name.toUpperCase();
      if (marker.toUpperCase() === "BEGIN") pem = label;
      else if (pem === label) pem = null;
      else if (!block) {
        // The log starts inside a block: mask the body lines above its end.
        for (let j = i - 1; j >= 0 && /^\s*\S+\s*$/u.test(lines[j]); j--) masks.set(j, MASK);
      }
      block = true;
    }
    const opens = OPEN_ASSIGNMENT.test(line);
    const reason = block || opens || named && line.trim() ? MASK : maskReason(line);
    if (reason) masks.set(i, reason);
    named = opens || named && !line.trim();
  }
  // Mark all lines in a scanner-matching multiline quote, byte-array or seed
  // word shape, including the portion entering the tail when its start falls
  // outside it.
  for (const [shape, accept] of [[QUOTED, quotedWords], [BYTE_ARRAY, () => true], [SEED_RUN, () => true]]) {
    let index = 0, first = 0;
    for (const match of normalized.matchAll(new RegExp(shape.source, "gu"))) {
      if (!match[0].includes("\n") || !accept(match)) continue;
      first += newlines(normalized.slice(index, match.index));
      index = match.index;
      const last = first + newlines(match[0]);
      for (let i = first; i <= last; i++) masks.set(i, MASK);
    }
  }
  return lines.map((line, i) => masks.get(i) ?? line);
}

export function redactSkipOutput(input) {
  const lines = sanitize(input);
  // A conventional trailing newline terminates the final line, not a 41st
  // empty line. Keep real blank lines, including multiple trailing newlines.
  if (lines.at(-1) === "") lines.pop();
  let output = lines.slice(-40).join("\n");
  // Cutting and masking can pair the remaining quotes differently, and a record
  // must be its own redaction. Each pass masks one more line or stops, so there
  // are at most forty.
  for (let next = sanitize(output).join("\n"); next !== output; next = sanitize(output).join("\n")) output = next;
  return output || "[no failing output captured]";
}

function safeInline(value) {
  return typeof value === "string" && value.trim() === value && value.length > 0 &&
    !/[\r\n]/u.test(value) && sanitize(value)[0] === value;
}
function safeOutput(value) {
  return value.length > 0 && value.split("\n").length <= 40 &&
    sanitize(value).join("\n") === value;
}
const STOP_PREFIX = /^(R3-RESULT:\s*STOP\b|STOP(?:-RECORDED)?\b)(?:\s+|:\s*)?(.*)$/su;
function redactStop(value) {
  if (typeof value !== "string") throw invalidRecord();
  // Clean before matching, as a coloured STOP line has escapes at both ends.
  const line = clean(value).trim();
  if (/[\r\n]/u.test(line)) throw invalidRecord();
  const marker = STOP_PREFIX.exec(line);
  if (!marker) throw invalidRecord();
  const reason = sanitize(marker[2])[0].trim();
  return marker[1].replace(/\s+/gu, " ") + (reason ? " " + reason : "");
}

// Every field is required except `class`: the taxonomy records a cause that
// nobody identified as "unknown".
export function renderSkipRecord(fields) {
  const { prompt, base, check, class: classification = "unknown", stop, output } = fields ?? {};
  const file = skipFileForPrompt(prompt);
  if (!isOid(base) || !safeInline(check) || check === "unknown" ||
      !STOP_CLASSES.includes(classification)) throw invalidRecord();
  const text = [
    "# Prompt skip record", "", "prompt: " + prompt, "base: " + base, "check: " + check,
    "class: " + classification, "cause: recorded", "fix-attempt STOP: " + redactStop(stop), "",
    HEADING, "", "```text", redactSkipOutput(output), "```", "",
  ].join("\n");
  return parseSkipRecord({ file, text }).text;
}

export function parseSkipRecord(source) {
  const { file, text } = source ?? {};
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
  } else if (!isOid(base) || !safeInline(check) || check === "unknown" ||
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
export function validateSkipCommit(root, commit, record, readGit = defaultReadGit) {
  try {
    const { hash, prompt } = commit;
    // Parse the record text again instead of trusting the caller's object, and
    // require every field of that object to agree with it. This runs before any
    // Git read, so a flag-like hash or base never becomes a Git argument.
    const checked = parseSkipRecord({ file: skipFileForPrompt(prompt), text: record.text });
    if (!isOid(hash) || checked.historical ||
        Object.keys(checked).some(field => record[field] !== checked[field])) throw invalidCommit();
    const path = DIRECTORY + "/" + checked.file;
    if (readGit(root, ["show", "-s", "--format=%P", hash]).trim() !== checked.base ||
        readGit(root, ["diff-tree", "--no-commit-id", "--name-status", "--no-renames", "-r", "-z",
          checked.base, hash]) !== "A\0" + path + "\0") throw invalidCommit();
    let committed;
    if (readGit === defaultReadGit) {
      committed = readGitFile(root, hash, path)?.toString("utf8");
    } else {
      const entry = /^(?:100644|100755) blob ([0-9a-f]{40,64})\t([^\0]+)\0$/.exec(
        readGit(root, ["--literal-pathspecs", "ls-tree", "-z", hash, "--", path]));
      if (!entry || entry[2] !== path) throw invalidCommit();
      committed = readGit(root, ["cat-file", "blob", entry[1]]);
    }
    // The checked text already passed the schema, so equal bytes pass it too.
    if (committed !== checked.text) throw invalidCommit();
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
