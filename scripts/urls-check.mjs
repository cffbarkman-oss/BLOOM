#!/usr/bin/env node
/**
 * Every http(s) host named anywhere in docs/ must be a bibliography host or an allowlisted exception.
 *
 * Appendix B is the bibliography for the research map; other docs legitimately name local servers,
 * placeholders and endpoints covered by findings. Those are allowed only by an entry that says why,
 * and an entry that matches nothing fails - a stale exception is a hole nobody is watching.
 *
 * Usage: node scripts/urls-check.mjs
 */

import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = process.cwd();
const map = readFileSync(join(ROOT, "docs/research/bark-map.md"), "utf8");
const appendixHosts = new Set(
  [...map.matchAll(/^\| \d{3} \| <([^>]+)> \|$/gm)].map((match) => match[1].replace(/^https?:\/\//, "").split("/")[0]),
);
const allow = JSON.parse(readFileSync(join(ROOT, "docs/url-allowlist.json"), "utf8")).entries;

function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...walk(path));
    else if (name.endsWith(".md")) out.push(path);
  }
  return out;
}

const seen = new Map();
for (const path of walk(join(ROOT, "docs"))) {
  const text = readFileSync(path, "utf8");
  for (const match of text.matchAll(/https?:\/\/([^\s<>)\]"']+)/g)) {
    const host = match[1].split("/")[0].split("?")[0].replace(/[.,)]+$/, "");
    if (host.length === 0) continue;
    const file = relative(ROOT, path);
    if (!seen.has(host)) seen.set(host, new Set());
    seen.get(host).add(file);
  }
}

const used = new Set();
const problems = [];
for (const [host, files] of seen) {
  if (appendixHosts.has(host)) continue;
  const entry = allow.find((candidate) => candidate.host === host);
  if (entry === undefined) {
    problems.push(host + " is named in " + [...files].sort().join(", ") + " but is neither a bibliography host nor an allowlisted exception");
    continue;
  }
  used.add(host);
  if (typeof entry.reason !== "string" || entry.reason.length < 10) problems.push(host + " is allowlisted without a reason");
  // the exception must name the document that justifies it, and that document must actually contain it
  if (typeof entry.namedIn !== "string" || entry.namedIn.length === 0) {
    problems.push(host + " is allowlisted without naming the document it appears in");
  } else if (!existsSync(join(ROOT, entry.namedIn))) {
    problems.push(host + " names a document that does not exist: " + entry.namedIn);
  } else if (!readFileSync(join(ROOT, entry.namedIn), "utf8").includes(host)) {
    problems.push(host + " names " + entry.namedIn + " but that document does not contain it");
  }
}
for (const entry of allow) {
  if (!used.has(entry.host)) problems.push("allowlist entry matches nothing: " + entry.host);
}

if (problems.length > 0) {
  console.log("url inventory failed:");
  for (const problem of problems) console.log("  - " + problem);
  process.exit(1);
}
console.log("url inventory ok: " + seen.size + " hosts in docs, " + allow.length + " allowlisted exceptions");
