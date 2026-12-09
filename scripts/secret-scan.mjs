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
];
// A prose-length word run is too broad for scanning an entire repository.
// Apply the support detector only to isolated words in a complete quoted value
// or an otherwise bare line, with a mnemonic-sized word count. Not a BIP list
// or a guarantee that unflagged material is safe.
const wordRun = /^[\p{L}\p{M}]{2,16}(?:\s+[\p{L}\p{M}]{2,16}){11,23}$/u;
const mnemonicCounts = new Set([12, 15, 18, 21, 24]);
// A Solana CLI keypair file (and the same bytes pasted into source) is one
// bracketed list of exactly 64 integers 0-255, on one line or across lines.
const byteValue = String.raw`(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)`;
const byteArray = new RegExp(String.raw`\[\s*(?:${byteValue}\s*,\s*){63}${byteValue}\s*,?\s*\]`, "gu");
// A 32- or 64-byte hex value assigned to a key-like name (PRIVATE_KEY=...,
// "secretKey": "...", payer_key: 0x...). Plain digests elsewhere are not keys.
const hexKey = /(?:^|[^\p{L}\p{N}])(?:(?:private|secret|signing|signer|payer|wallet|deployer|authority)[\s_-]*key|priv[_-]?key|secret|seed|keypair)["'`]?\s*[:=]\s*["'`]?(?:0x)?(?:[0-9a-f]{128}|[0-9a-f]{64})(?![0-9a-z])/giu;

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
        if (!useSupport || detectSecret(candidate)) report(kind, index + 1, line);
      }
    }
    const assignment = /(?:^|[^\p{L}\p{N}])(?:mnemonic|seed[\s_-]*phrase)\s*[:=]\s*(.+)$/iu.exec(normalized);
    const candidates = [normalized.trim(), ...(assignment ? [assignment[1].trim()] : []), ...Array.from(normalized.matchAll(/"([^"]+)"|'([^']+)'|`([^`]+)`/gu), (match) => match[1] ?? match[2] ?? match[3])];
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
  for (const [kind, pattern] of [["byte-array", byteArray], ["hex-key", hexKey]]) {
    for (const match of normalizedText.matchAll(pattern)) {
      report(kind, normalizedText.slice(0, match.index).split("\n").length, match[0]);
    }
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
        !["base58", "pem", "api-prefix", "seed-words", "binary", "byte-array", "hex-key"].includes(entry.kind) ||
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
    ["base58", "pem", "api-prefix", "seed-words"].includes(kind));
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
