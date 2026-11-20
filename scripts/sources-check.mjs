#!/usr/bin/env node
/**
 * The source index, checked against the network.
 *
 * Appendix B lists every URL the report cites, with the status it returned when fetched. Nothing
 * verified those rows since, so a link could rot and the appendix would keep claiming 200 - the
 * bibliography's version of a dangling citation.
 *
 * Three outcomes, deliberately distinct:
 *   ok     2xx or 3xx
 *   gated  401, 403 or 429 - reachable, but not to a bot (documented as gated, not broken)
 *   dead   404, 410, 5xx, a network error or a timeout
 *
 * This is the only check that needs the network, so it does not run in CI. It runs when someone asks
 * it to, and --update regenerates the table rather than leaving a human to retype statuses.
 *
 * Usage:
 *   node scripts/sources-check.mjs            report drift, exit 0
 *   node scripts/sources-check.mjs --check    exit 1 if any source is dead
 *   node scripts/sources-check.mjs --update   rewrite the Appendix B table with fresh statuses
 */

import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = process.cwd();
const MAP = "docs/research/bark-map.md";
const text = readFileSync(join(ROOT, MAP), "utf8");

const section = text.slice(text.indexOf("## Appendix B"));
const rows = [...section.matchAll(/^\| (\d{3}) \| <([^>]+)> \|$/gm)].map((m) => ({
  recorded: Number(m[1]),
  url: m[2],
  line: m[0],
}));

if (rows.length === 0) {
  console.log("sources check failed: no Appendix B rows found");
  process.exit(1);
}

/**
 * --offline checks the bookkeeping only: no probe, no network.
 *
 * CI cannot reach the internet, so this is the half of the source check it can run: every appendix
 * URL must be cited somewhere in the body, none may repeat, and the row count must match. A link's
 * liveness stays a --check job on a machine that has a network.
 */
if (process.argv.includes("--offline")) {
  const body = text.slice(0, text.indexOf("## Appendix B"));
  const problems = [];
  const seen = new Map();
  // findings usually name a host and a path, not a canonical URL, so the citation test is the host:
  // weaker than a link, and stated here rather than hidden behind a full-URL match that fails on
  // every finding that says "api.backpack.exchange" without a scheme
  for (const row of rows) {
    const parts = row.url.replace(/^https?:\/\//, "").split("/");
    const host = parts[0];
    // a row with a path must be cited at least at host plus its first segment, so a passing mention of
    // a parent domain cannot stand in for a specific subdomain page; a root row is satisfied by its host
    const prefix = parts.length > 1 && parts[1] !== "" ? host + "/" + parts[1] : host;
    if (!body.includes(row.url) && !body.includes(prefix)) problems.push("appendix row is not cited in any finding: " + row.url);
    seen.set(row.url, (seen.get(row.url) ?? 0) + 1);
  }
  for (const [url, count] of seen) if (count > 1) problems.push("appendix repeats a URL " + count + " times: " + url);
  const sentence = /Appendix B lists (\d+) sources/.exec(text);
  if (sentence !== null && Number(sentence[1]) !== rows.length) {
    problems.push("the appendix sentence says " + sentence[1] + " sources but the table has " + rows.length);
  }
  if (problems.length > 0) {
    console.log("sources offline check failed:");
    for (const problem of problems) console.log("  - " + problem);
    process.exit(1);
  }
  console.log("sources offline ok: " + rows.length + " appendix rows, all cited, none repeated");
  process.exit(0);
}

async function probe(url, attempt = 1) {
  try {
    const response = await fetch(url, {
      method: "GET",
      redirect: "follow",
      // some sources (crt.sh among them) are simply slow; 8s called them dead when they were not
      signal: AbortSignal.timeout(15_000),
      headers: { "user-agent": "bark-recon source check (one request per source)" },
    });
    const status = response.status;
    await response.arrayBuffer().catch(() => undefined);
    if (status >= 200 && status < 400) return { outcome: "ok", status };
    if (status === 401 || status === 403 || status === 429) return { outcome: "gated", status };
    return { outcome: "dead", status };
  } catch (error) {
    // one retry, because a network blip should not become a permanent "dead" in a generated table
    if (attempt === 1) {
      await new Promise((resolve) => setTimeout(resolve, 750));
      return probe(url, 2);
    }
    return { outcome: "dead", status: 0, error: error instanceof Error ? error.message : String(error) };
  }
}

const results = [];
// bounded concurrency: 6 at a time, so 27 sources finish in seconds without hammering anyone
const queue = [...rows];
async function worker() {
  for (;;) {
    const row = queue.shift();
    if (row === undefined) return;
    results.push({ ...row, ...(await probe(row.url)) });
  }
}
await Promise.all(Array.from({ length: 6 }, worker));
results.sort((a, b) => a.url.localeCompare(b.url));

const ok = results.filter((r) => r.outcome === "ok");
const gated = results.filter((r) => r.outcome === "gated");
const dead = results.filter((r) => r.outcome === "dead");

for (const result of dead) {
  console.log("  DEAD  " + result.url + " (" + (result.error ?? result.status) + ")");
}
for (const result of gated) {
  const drift = result.recorded === 200 ? "  (recorded 200)" : "";
  console.log("  gated " + result.url + " (" + result.status + ")" + drift);
}
const drifted = ok.filter((r) => r.recorded !== 200);
for (const result of drifted) {
  console.log("  ok    " + result.url + " (" + result.status + ", recorded " + result.recorded + ")");
}

console.log(
  "sources: " + rows.length + " checked, " + ok.length + " ok, " + gated.length + " gated, " + dead.length + " dead",
);

if (process.argv.includes("--update")) {
  const table = results
    .map((r) => "| " + (r.outcome === "ok" ? 200 : r.status) + " | <" + r.url + "> |")
    .join("\n");
  const block = "| Status | Source |\n| --- | --- |\n" + table;
  const start = section.indexOf("| Status | Source |");
  const end = section.indexOf("\n\n", start);
  let rewritten = section.slice(0, start) + block + section.slice(end);
  // the sentence above the table is generated too, or it describes the previous world
  const today = new Date().toISOString().slice(0, 10);
  const sentence =
    "Every URL cited in this report. " + results.length + " unique sources, re-checked " + today +
    " by scripts/sources-check.mjs: " + ok.length + " resolve, " + gated.length + " bot-gated, " +
    dead.length + " dead (dead sources fail --check and must be removed or explained). " +
    "This appendix is regenerated, not hand-maintained.";
  const NL = String.fromCharCode(10);
  const outLines = rewritten.split(NL);
  const at = outLines.findIndex((line) => line.startsWith("Every URL cited in this report."));
  if (at >= 0) outLines[at] = sentence;
  rewritten = outLines.join(NL);
  writeFileSync(join(ROOT, MAP), text.slice(0, text.indexOf("## Appendix B")) + rewritten, "utf8");
  console.log("appendix B rewritten with " + results.length + " rows");
}

if (process.argv.includes("--check") && dead.length > 0) {
  console.log("sources check failed: " + dead.length + " dead source(s)");
  process.exit(1);
}
