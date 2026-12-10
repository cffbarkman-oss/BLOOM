#!/usr/bin/env node
// Provenance marker gate, not copyright determination or source similarity detection.
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { digest, trackedPaths, readTreePath, utf8 } from "./security-scan-io.mjs";

const allowlistFile = new URL("../config/forbidden-source-allowlist.json", import.meta.url);
const markers = [
  ["meteora-program", /meteoraag[/\\](?:damm-v2|dynamic-bonding-curve|dynamic-amm|mercurial-dynamic-amm|dynamic-vault|dlmm)(?![a-z0-9_-])/iu],
  ["raydium-sdk", /raydium-sdk-v2/iu],
  ["hyperliquid", /hyperliquid-source/iu],
];
const key = (path, finding) => `${path}\0${finding.kind}\0${finding.digest}`;

export function validateSourceApprovals(entries) {
  if (!Array.isArray(entries)) throw new Error("Invalid forbidden-source allowlist");
  const approvals = new Set();
  for (const entry of entries) {
    if (typeof entry !== "object" || entry === null ||
        Object.keys(entry).sort().join(",") !== "digest,kind,path,reason" ||
        typeof entry.path !== "string" || !entry.path ||
        entry.path.includes("\\") || entry.path.startsWith("/") ||
        entry.path.split("/").some((part) => part === "" || part === "." || part === "..") ||
        !markers.some(([kind]) => kind === entry.kind) ||
        typeof entry.reason !== "string" || entry.reason.trim().length < 12 ||
        typeof entry.digest !== "string" || !/^[0-9a-f]{64}$/u.test(entry.digest)) {
      throw new Error("Invalid forbidden-source allowlist entry");
    }
    const id = key(entry.path, entry);
    if (approvals.has(id)) throw new Error("Duplicate forbidden-source allowlist entry");
    approvals.add(id);
  }
  return approvals;
}

export function scanSource(path, text, approvals = new Set()) {
  const findings = [];
  for (const [kind, pattern] of markers) {
    // Paths are never suppressible. Only known citation/marker definition lines
    // have narrowly scoped approvals; whole source files are never exempted.
    if (pattern.test(path)) findings.push({ kind, line: 0, digest: digest(path) });
  }
  const lines = text.split(/\r?\n/u);
  for (let i = 0; i < lines.length; i++) {
    for (const [kind, pattern] of markers) {
      if (!pattern.test(lines[i].normalize("NFKC"))) continue;
      const finding = { kind, line: i + 1, digest: digest(lines[i]) };
      if (!approvals.has(key(path, finding))) findings.push(finding);
    }
  }
  return findings;
}

function main() {
  if (process.argv.slice(2).join(" ") !== "--check") {
    process.stderr.write("Usage: node scripts/forbidden-source-check.mjs --check\n");
    process.exitCode = 2;
    return;
  }
  try {
    const approvals = validateSourceApprovals(JSON.parse(readFileSync(allowlistFile, "utf8")));
    let count = 0;
    for (const path of trackedPaths()) {
      const bytes = readTreePath(path);
      // Secret scan is responsible for fail-closed binary approvals. Still scan
      // any text bytes decodable within binaries, conservatively including path.
      const text = utf8(bytes) ?? bytes.toString("latin1");
      for (const { line, kind } of scanSource(path, text, approvals)) {
        process.stderr.write(`forbidden-source: ${JSON.stringify(path)}:${line} [${kind}]\n`);
        count++;
      }
    }
    if (count) process.exitCode = 1;
    else process.stdout.write("forbidden-source: tree marker check passed\n");
  } catch {
    process.stderr.write("forbidden-source: could not complete repository or allowlist read\n");
    process.exitCode = 1;
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
