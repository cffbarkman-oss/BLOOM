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

import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { bloomOwnedTree } from "./forbidden-source-check.mjs";
import { parseSourceRows } from "./source-rows.mjs";

function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...walk(path));
    else if (name.endsWith(".md")) out.push(path);
  }
  return out;
}

/**
 * The hosts named in `files` (repository-relative docs) and what is wrong with them. `read(file)` returns
 * the text of a repository file, or undefined when it does not exist.
 *
 * Rule CG-U1 (combined BLOOM + bark-recon tree, see combined-gate-scope.md): the bibliography is the
 * source list of bark-recon's research map, so it governs bark-recon's docs. A BLOOM-owned doc (exact
 * pinned path list, `owned`) cites BLOOM's own sources and is not read here. Adding its hosts to the
 * allowlist instead would let bark-recon docs cite them too, which is the blanket this gate exists to stop.
 */
export function urlInventory(files, read, appendixHosts, allow, owned = new Map()) {
  const seen = new Map();
  let outside = 0;
  for (const file of files) {
    if (owned.has(file)) {
      outside += 1;
      continue;
    }
    for (const match of read(file).matchAll(/https?:\/\/([^\s<>)\]"']+)/g)) {
      const host = match[1].split("/")[0].split("?")[0].replace(/[.,):`]+$/, "");
      if (host.length === 0) continue;
      if (!seen.has(host)) seen.set(host, new Set());
      seen.get(host).add(file);
    }
  }

  const used = new Set();
  const problems = [];
  for (const [host, named] of seen) {
    if (appendixHosts.has(host)) continue;
    const entry = allow.find((candidate) => candidate.host === host);
    if (entry === undefined) {
      problems.push(host + " is named in " + [...named].sort().join(", ") + " but is neither a bibliography host nor an allowlisted exception");
      continue;
    }
    used.add(host);
    if (typeof entry.reason !== "string" || entry.reason.length < 10) problems.push(host + " is allowlisted without a reason");
    // the exception must name the document that justifies it, and that document must actually contain it
    if (typeof entry.namedIn !== "string" || entry.namedIn.length === 0) {
      problems.push(host + " is allowlisted without naming the document it appears in");
    } else if (read(entry.namedIn) === undefined) {
      problems.push(host + " names a document that does not exist: " + entry.namedIn);
    } else if (!read(entry.namedIn).includes(host)) {
      problems.push(host + " names " + entry.namedIn + " but that document does not contain it");
    }
  }
  for (const entry of allow) {
    if (!used.has(entry.host)) problems.push("allowlist entry matches nothing: " + entry.host);
  }
  return { hosts: seen.size, outside, problems };
}

function main() {
  const ROOT = process.cwd();
  const map = readFileSync(join(ROOT, "docs/research/bark-map.md"), "utf8");
  const appendixHosts = new Set(
    parseSourceRows(map).map((row) => new URL(row.url).host),
  );
  const allow = JSON.parse(readFileSync(join(ROOT, "docs/url-allowlist.json"), "utf8")).entries;
  const read = (file) => existsSync(join(ROOT, file)) ? readFileSync(join(ROOT, file), "utf8") : undefined;
  const files = walk(join(ROOT, "docs")).map((path) => relative(ROOT, path));
  const { hosts, outside, problems } = urlInventory(files, read, appendixHosts, allow, bloomOwnedTree());

  if (problems.length > 0) {
    console.log("url inventory failed:");
    for (const problem of problems) console.log("  - " + problem);
    process.exit(1);
  }
  console.log("url inventory ok: " + hosts + " hosts in docs, " + allow.length + " allowlisted exceptions" +
    (outside ? " (rule CG-U1: " + outside + " BLOOM-owned doc(s) out of scope)" : ""));
}

// Run as a script, also through a symlinked path: compare resolved paths, so a
// link never turns the gate into a silent exit 0 that checked nothing.
if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) main();
