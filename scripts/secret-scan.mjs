#!/usr/bin/env node
// Shape-only offline scan. Never validate, derive, or display a credential.
import { basename } from "node:path";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { detectSecret } from "../packages/support/dist/src/secrets.js";
import { digest, trackedPaths, readTreePath, historyEntries, historyBlobs, utf8 } from "./security-scan-io.mjs";
import { BaseRefNotFoundError, resolveBaseRef } from "./base-ref.mjs";

const allowlistFile = new URL("../config/secret-scan-allowlist.json", import.meta.url);
const shapes = [
  ["base58", /(?<![0-9A-Za-z])[1-9A-HJ-NP-Za-km-z]{64,88}(?![0-9A-Za-z])/gu, true],
  ["pem", /-----BEGIN [A-Z0-9][A-Z0-9 ]{0,80}-----/gi, true],
  ["api-prefix", /(?<![a-z0-9])(?:sk[-_]|gh[pousr]_|github_pat_|xox[baprs]-|AKIA|ASIA)[a-z0-9_-]+/gi, true],
  ["api-prefix", /(?<![a-z0-9])(?:AIza|npm_|rk_live_|pk_live_)[a-z0-9_-]{12,}/gi, false],
  // Bark issues bk_ plus 24 random bytes encoded as 32 base64url characters.
  ["api-prefix", /(?<![a-z0-9])bk_[a-z0-9_-]{32}(?![a-z0-9_-])/gi, false],
];
// A prose-length word run is too broad for scanning an entire repository.
// Apply the support detector only to isolated words in a complete quoted value
// or an otherwise bare line, with a mnemonic-sized word count. Not a BIP list
// or a guarantee that unflagged material is safe.
const wordRun = /^[\p{L}\p{M}]{2,16}(?:\s+[\p{L}\p{M}]{2,16}){11,23}$/u;
const mnemonicCounts = new Set([12, 15, 18, 21, 24]);
// A seed or Solana CLI keypair file (and the same bytes pasted into source)
// is one bracketed list of exactly 32 or 64 integers 0-255, on one line or
// across lines. Other array lengths and out-of-range integers do not match.
const byteValue = String.raw`(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)`;
const byteArray = new RegExp(String.raw`\[\s*(?:(?:${byteValue}\s*,\s*){31}|(?:${byteValue}\s*,\s*){63})${byteValue}\s*,?\s*\]`, "gu");
// A 32- or 64-byte hex value assigned to a key-like name (PRIVATE_KEY=...,
// "secretKey": "...", payer_key: 0x...). Plain digests elsewhere are not keys.
const hexKey = /(?:^|[^\p{L}\p{N}])(?:(?:private|secret|signing|signer|payer|wallet|deployer|authority)[\s_-]*key|priv[_-]?key|secret|seed|keypair)["'`]?\s*[:=]\s*["'`]?(?:0x)?(?:[0-9a-f]{128}|[0-9a-f]{64})(?![0-9a-z])/giu;
// Capture simple environment/source/JSON assignments without evaluating code.
// A quoted value is a literal; an unquoted value must not look like a variable,
// property access or call. An unquoted value ends at the first space, `&`,
// opening parenthesis, bracket or brace, or closing bracket or brace, except
// that a leading `Bearer ` scheme word is kept (`Authorization: Bearer <jwt>`).
// So a form body (`user=a&password=...`), an object (`o={apiKey:"..."}`) or a
// call (`c = Client(api_key="...")`) still reaches the later name. The caller
// skips an unquoted value that runs into an opener, as that is a call or index
// expression. A closing parenthesis stays in the value, so a keyword argument
// `f(password=db_password)` is not a literal. Names are read up to 64
// characters, so long hyphenated or
// base64url lines cost linear time. The caller applies the credential-name and
// value rules separately for generic credentials and short base58 key material.
const assignment = /(?:^|[^\p{L}\p{N}_$])(["'`]?)([\p{L}_$][\p{L}\p{N}_$-]{0,63})\1\s*[:=]\s*(?:(["'`])([^"'`\r\n]+)\3(?!\s*(?:\+|\.))|((?:Bearer\s+)?[^\s,;(){}[\]"'`&][^\s,;({}[\]"'`&]*))/giu;
const codeOpener = new Set(["(", "[", "{"]);
const credentialName = /(?:^|[_-])(?:password|passphrase|passcode|mnemonic|seed[\s_-]*phrase|private[\s_-]*key|secret[\s_-]*key|api[\s_-]*key|client[\s_-]*secret|access[\s_-]*token|refresh[\s_-]*token|auth[\s_-]*token|bearer[\s_-]*token|authorization)$/iu;
const camelBoundary = /([\p{Ll}\p{N}])(?=\p{Lu})/gu;
const base58Name = /key|secret|seed/iu;
const publicBase58Name = /^(?:pub[\s_-]*key|public[\s_-]*key|amm[\s_-]*key)$/iu;
const base58Short = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/u;
// These are deliberately inert fixture/documentation words, not a host- or
// path-based exemption. A credential remains suspicious on an example host.
// Well-known default password words count only as the whole value, so
// `operator:secret@` is inert while `secret-` plus random text is not. After a
// fixture word, each further word is at most 16 letters or 4 digits, so
// `test_` plus random hex or base64url is not a placeholder either.
const placeholder = /^(?:(?:synthetic|fake|fixture|invented|fictional|fabricated|placeholder|example|test|demo|sample|marker|dummy|redacted|omitted)(?:[-_ ](?:[a-z]{1,16}|\d{1,4}))*|secret|password|passwd|pass|changeme|abc|null|undefined|none|\.\.\.|…)$/iu;
const barkFixture = /^(?:synthetic|test|fixture|fake|demo|example|read|write|admin|trade)[-_][a-z0-9_-]+$/iu;
const dynamicValue = /\$\{|\{\{|<[^>]+>|\$\(/u;
// A scheme is read up to 32 characters and a user name stops at its first
// colon, so long dotted lines and colon-heavy hosts cost linear time.
const urlShape = /\b[a-z][a-z0-9+.-]{0,31}:\/\/[^\s<>"'`]+/giu;
const userinfo = /^[a-z][a-z0-9+.-]{0,31}:\/\/[^/@?#\s:]+:([^/@?#\s]*)@/iu;
const credentialQuery = /[?&](?:api[-_]?key|apikey|token|access_token|refresh_token|auth_token)=([^&#\s]*)/giu;
// A JWT/JWS: three base64url segments, the header being base64url JSON (`eyJ`).
// Long dotted property chains have no such header, so they stay quiet.
const jwtShape = /^eyJ[A-Za-z0-9_-]{7,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}$/u;

function literalCredential(value, quoted) {
  const candidate = value.trim().replace(/^Bearer\s+/iu, "");
  if (!candidate || !/[\p{L}\p{N}]/u.test(candidate) || placeholder.test(candidate) || dynamicValue.test(candidate)) return false;
  // Quoted literals include arbitrary passwords. Bare values need punctuation
  // so ordinary identifiers, property reads, calls and type annotations stay
  // quiet; fixed hex/base58 shapes have their own rules. A bare JWT is
  // checked before the dot exclusion that keeps property reads quiet.
  return quoted || jwtShape.test(candidate) || (candidate.length >= 8 &&
    /[^\p{L}\p{N}]/u.test(candidate) && !/[().[\]{}]/u.test(candidate));
}

// A seed/secret/private-key callee such as `Keypair.fromSeed(` or
// `createKeyPairFromPrivateKeyBytes(`, optionally wrapping the array once
// (`new Uint8Array(`, `Uint8Array.from(`, `Buffer.from(`). A wrapper named
// after a public key (`createWithSeed(new PublicKey([...]))`) does not count.
const seedCall = /(?:seed|secret[\s_-]*key|private[\s_-]*key)(?:[\s_-]*bytes)?\s*\(\s*(?:(?:new\s+)?(?![\p{L}\p{N}_$.]*pub(?:lic)?[\s_-]*key\s*\()[\p{L}_$][\p{L}\p{N}_$.]*\s*\(\s*)?$/iu;
// A key-like name, optionally with a type annotation (`const seed: Uint8Array
// =`, `const seed: number[] =`, Rust `const SECRET_KEY: [u8; 32] =`), assigned
// the array bare or wrapped once. A name ending in a public-key word
// (`pubkey:`, `PublicKey =`) or a public-key wrapper (`new PublicKey(`) does
// not count.
const seedAssignment = /(?:^|[^\p{L}\p{N}_$])["'`]?(?:(?:[\p{L}_$][\p{L}\p{N}_$-]{0,63})?(?:key|secret|seed)(?<!pub(?:lic)?[\s_-]*key)|keypair)["'`]?(?:\s*:\s*[^=:,(){}\n]{1,64}?\s*=|\s*[:=])\s*(?:(?:new\s+)?(?![\p{L}\p{N}_$.]*pub(?:lic)?[\s_-]*key\s*\()[\p{L}_$][\p{L}\p{N}_$.]*\s*\(\s*)?$/iu;

function seedArrayContext(text, match) {
  // Nested or standalone 32-byte arrays are common account/public-key data,
  // so require an adjacent key-like assignment or seed/private-key call. Only
  // a bounded window before the array is read, so the cost stays linear.
  const prefix = text.slice(Math.max(0, match.index - 256), match.index);
  return seedAssignment.test(prefix) || seedCall.test(prefix);
}

export function scanText(path, text) {
  const findings = [];
  // Retain exact line bytes for scoped approvals; matching uses NFKC like support.
  const lines = text.split(/\r?\n/u);
  const report = (kind, line, value) => findings.push({ kind, line, digest: digest(value) });
  const name = basename(path);
  if (name === ".env" || name.startsWith(".env.")) {
    if (name !== ".env.example") report("env-file", 1, path);
    else {
      for (let i = 0; i < lines.length; i++) {
        if (!/^\s*(?:#.*|[A-Za-z_][A-Za-z0-9_]*\s*=\s*)?$/u.test(lines[i])) {
          report("env-value", i + 1, lines[i]);
        }
      }
    }
  }
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    const normalized = line.normalize("NFKC");
    for (const [kind, pattern, useSupport] of shapes) {
      for (const match of normalized.matchAll(pattern)) {
        const candidate = match[0];
        // A validated SHA-256 fingerprint field is metadata, not a base58 key.
        // Limit this exception to the exact declared digest value in each of
        // the two gate allowlists; still scan other fields on the same line.
        if (kind === "base58" && /^[a-f0-9]{64}$/u.test(candidate) &&
            ["config/secret-scan-allowlist.json", "config/forbidden-source-allowlist.json"].includes(path) &&
            /"digest"\s*:\s*"$/u.test(normalized.slice(0, match.index)) &&
            normalized[match.index + candidate.length] === '"') continue;
        if (kind === "api-prefix" && /^bk_/iu.test(candidate) && barkFixture.test(candidate.slice(3))) continue;
        if (!useSupport || detectSecret(candidate)) report(kind, index + 1, line);
      }
    }
    for (const match of normalized.matchAll(assignment)) {
      const name = match[2];
      // `x = load_key(...)` or `x = secrets[name]`: the unquoted value stops
      // at the opener, and a callee or indexed name is not a literal.
      if (match[5] !== undefined && codeOpener.has(normalized[match.index + match[0].length])) continue;
      const value = match[4] ?? match[5] ?? "";
      if (base58Name.test(name) && !publicBase58Name.test(name) && base58Short.test(value)) report("base58-key", index + 1, line);
      if (credentialName.test(name.replace(camelBoundary, "$1_")) && literalCredential(value, match[4] !== undefined)) {
        report("credential-assignment", index + 1, line);
      }
    }
    for (const match of normalized.matchAll(urlShape)) {
      const candidate = match[0];
      const user = userinfo.exec(candidate);
      const values = [
        ...(user ? [user[1]] : []),
        ...Array.from(candidate.matchAll(credentialQuery), (query) => query[1]),
      ];
      if (values.some((value) => value && !placeholder.test(value) && !dynamicValue.test(value))) {
        report("credential-url", index + 1, line);
      }
    }
    const mnemonicAssignment = /(?:^|[^\p{L}\p{N}])(?:mnemonic|seed[\s_-]*phrase)\s*[:=]\s*(.+)$/iu.exec(normalized);
    const candidates = [normalized.trim(), ...(mnemonicAssignment ? [mnemonicAssignment[1].trim()] : []), ...Array.from(normalized.matchAll(/"([^"]+)"|'([^']+)'|`([^`]+)`/gu), (match) => match[1] ?? match[2] ?? match[3])];
    for (const candidate of candidates) {
      if (wordRun.test(candidate) && mnemonicCounts.has(candidate.split(/\s+/u).length) && detectSecret(candidate)) {
        report("seed-words", index + 1, line);
      }
    }
  }
  // Also detect bare word runs in multiline backtick/quoted text.
  for (const match of text.normalize("NFKC").matchAll(/"([^"]+)"|'([^']+)'|`([^`]+)`/gu)) {
    const candidate = match[1] ?? match[2] ?? match[3];
    if (!candidate.includes("\n") || !wordRun.test(candidate) ||
        !mnemonicCounts.has(candidate.split(/\s+/u).length) || !detectSecret(candidate)) continue;
    const offset = match.index;
    const line = text.normalize("NFKC").slice(0, offset).split("\n").length;
    report("seed-words", line, match[0]);
  }
  // Key material shapes that span lines or need an assignment context. Only
  // the line number and a digest are kept; the value itself is never shown.
  const normalizedText = text.normalize("NFKC");
  for (const match of normalizedText.matchAll(byteArray)) {
    const length = (match[0].match(/\d+/g) ?? []).length;
    if (length === 32 && !seedArrayContext(normalizedText, match)) continue;
    report("byte-array", normalizedText.slice(0, match.index).split("\n").length, match[0]);
  }
  for (const match of normalizedText.matchAll(hexKey)) {
    report("hex-key", normalizedText.slice(0, match.index).split("\n").length, match[0]);
  }
  return findings;
}

export function validateAllowlist(entries) {
  if (!Array.isArray(entries)) throw new Error("Invalid secret-scan allowlist");
  const keys = new Set();
  for (const entry of entries) {
    if (typeof entry !== "object" || entry === null ||
        Object.keys(entry).sort().join(",") !== "digest,kind,path,reason" ||
        typeof entry.path !== "string" || !entry.path || entry.path.includes("\\") || entry.path.startsWith("/") ||
        entry.path.split("/").some((part) => part === "" || part === "." || part === "..") ||
        !["base58", "base58-key", "pem", "api-prefix", "seed-words", "binary", "byte-array", "hex-key", "credential-assignment", "credential-url"].includes(entry.kind) ||
        typeof entry.reason !== "string" || entry.reason.trim().length < 12 ||
        typeof entry.digest !== "string" || !/^[0-9a-f]{64}$/u.test(entry.digest)) {
      throw new Error("Invalid secret-scan allowlist entry");
    }
    const key = approvalKey(entry.path, entry);
    if (keys.has(key)) throw new Error("Duplicate secret-scan allowlist entry");
    keys.add(key);
  }
  return keys;
}

const approvalKey = (path, finding) => `${path}\0${finding.kind}\0${finding.digest}`;
function shapedFilename(path) {
  return scanText("path.txt", path).some(({ kind }) =>
    ["base58", "base58-key", "pem", "api-prefix", "seed-words", "byte-array", "hex-key", "credential-assignment", "credential-url"].includes(kind));
}

export function scanBytes(path, bytes, approvals) {
  const text = utf8(bytes);
  const findings = text === undefined
    ? [{ kind: "binary", line: 1, digest: digest(bytes) }, ...(basename(path) === ".env" || basename(path).startsWith(".env.")
      ? [{ kind: "env-file", line: 1, digest: digest(path) }] : [])]
    : scanText(path, text);
  if (shapedFilename(path)) findings.push({ kind: "filename", line: 0, digest: digest(path) });
  return findings.filter((finding) => !approvals.has(approvalKey(path, finding)));
}

function repositoryInputs() {
  const base = resolveBaseRef();
  return { trackedPaths, readTreePath, historyEntries: () => historyEntries(undefined, base), historyBlobs };
}

export function scanRepository(approvals, inputs = repositoryInputs()) {
  const result = [];
  const seen = new Set();
  const reported = new Set();
  const scan = (path, bytes, scope) => {
    const key = `${path}\0${digest(bytes)}`;
    if (seen.has(key)) return;
    seen.add(key);
    for (const finding of scanBytes(path, bytes, approvals)) {
      const id = approvalKey(path, finding);
      if (reported.has(id)) continue;
      reported.add(id);
      result.push({ path, scope, ...finding });
    }
  };
  for (const path of inputs.trackedPaths()) scan(path, inputs.readTreePath(path), "tree");
  const entries = inputs.historyEntries();
  const blobs = inputs.historyBlobs(entries);
  for (const { path, oid } of entries) scan(path, blobs.get(oid), "history");
  return result;
}

export function renderSecretFinding({ path, scope, line, kind }) {
  // Paths are diagnostic, not trusted: a credential-shaped filename would
  // itself be sensitive. Preserve the useful env-file path diagnostics.
  const sensitiveName = shapedFilename(path);
  return `secret-scan: ${scope} ${JSON.stringify(sensitiveName ? "[REDACTED path]" : path)}:${line} [${kind}]`;
}

export function checkSecretScan(approvals, inputs, write = (line) => process.stderr.write(line)) {
  const findings = scanRepository(approvals, inputs);
  for (const finding of findings) write(renderSecretFinding(finding) + "\n");
  return findings.length ? 1 : 0;
}

function main() {
  if (process.argv.slice(2).join(" ") !== "--check") {
    process.stderr.write("Usage: node scripts/secret-scan.mjs --check\n");
    process.exitCode = 2;
    return;
  }
  try {
    const approvals = validateAllowlist(JSON.parse(readFileSync(allowlistFile, "utf8")));
    process.exitCode = checkSecretScan(approvals);
    if (process.exitCode === 0) process.stdout.write("secret-scan: tree and history shape checks passed (not a completeness guarantee)\n");
  } catch (error) {
    process.stderr.write("secret-scan: " + (error instanceof BaseRefNotFoundError
      ? error.message : "could not complete repository or allowlist read") + "\n");
    process.exitCode = 1;
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
