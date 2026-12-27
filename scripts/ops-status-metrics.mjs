#!/usr/bin/env node
/** Offline, report-only OpenMetrics/Prometheus text gauges. No RPC, no writes,
 * no runtime admission changes, and no raw evidence or identifiers in output. */
import { closeSync, constants, fstatSync, openSync, readSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { updateStatus } from "./frontier-status.mjs";
import { programDriftPins, classifyDrift, parseUnambiguousJson } from "./program-drift.mjs";

const DRIFT_STATUSES = ["unchanged", "upgraded", "authority-changed", "idl-mismatch", "unavailable"];
const FRONTIER_RESULTS = ["pass", "pass-with-limitations", "stop", "blocked", "decision-needed", "skipped", "unknown"];

const HELP = Object.freeze({
  bark_program_drift_report_age_seconds: "Age of the observed report timestamp at collection.",
  bark_program_drift_report_timestamp_seconds: "Observed report timestamp in Unix seconds.",
  bark_program_drift_reports_available: "Fresh enabled complete devnet report available (not program qualification).",
  bark_program_drift_programs: "Rows by comparison result in a fresh complete devnet report.",
  bark_frontier_status_register_valid: "Current nonempty frontier register validated against local evidence (not release approval).",
  bark_frontier_status_observed_timestamp_seconds: "Unix seconds of the last successful local register validation.",
  bark_frontier_status_prompts: "Latest recorded prompt dispositions; not independent gate approval.",
});
export const STATUS_METRIC_NAMES = Object.freeze(Object.keys(HELP));
// The only labels besides `synthetic`. Every value is static and needs no escaping.
const LABELS = Object.freeze({
  bark_program_drift_programs: Object.freeze(["status", DRIFT_STATUSES]),
  bark_frontier_status_prompts: Object.freeze(["result", FRONTIER_RESULTS]),
});

const record = value => value !== null && typeof value === "object" && !Array.isArray(value);
// ECMAScript time ends here. A later clock value names no instant.
const maxTimeMs = 8_640_000_000_000_000;
const markedSynthetic = flag => flag !== undefined && flag !== false;
const nowValid = nowMs => Number.isSafeInteger(nowMs) && nowMs >= 0 && nowMs <= maxTimeMs;
const finiteSlot = value => Number.isSafeInteger(value) && value >= 0;
const hash = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const address = value => typeof value === "string" && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(value);
const semver = value => typeof value === "string" && /^\d+\.\d+\.\d+(?:[-+][A-Za-z0-9.-]+)?$/.test(value);
const nullable = (value, predicate) => value === null || predicate(value);
const reportInstant = value => typeof value === "string" && Number.isFinite(Date.parse(value)) &&
  new Date(value).toISOString() === value;
const defaultManifest = () => parseUnambiguousJson(readFileSync(new URL("../docs/programs.json", import.meta.url), "utf8"), "manifest unavailable");
const validMaxAge = value => Number.isSafeInteger(value) && value > 0;
const parseMaxAge = value => typeof value === "string" && /^[1-9][0-9]{0,15}$/.test(value) &&
  validMaxAge(Number(value)) ? Number(value) : null;

/** One plain copy, read once. A value cannot change between check and output.
 * Anything that throws or cannot be cloned is missing, and its error is dropped. */
function plainCopy(value) {
  try { return structuredClone(value); } catch { return undefined; }
}
/** Unreadable options carry no provenance. They never reach the real lane. */
function readOptions(options) {
  const copy = plainCopy(options);
  return record(copy) ? copy : { synthetic: true };
}

/** Renders one gauge family; every emitted line comes from here.
 * `value` is null for no sample, or one number for an unlabelled metric.
 * A labelled metric takes a Map: one count per vocabulary entry.
 * Samples follow the vocabulary order, never the input order.
 * An undeclared name, label or number throws. The error never repeats it. */
export function statusGauge(metric, synthetic, value) {
  const refuse = () => { throw new Error("status gauge refused"); };
  if (!STATUS_METRIC_NAMES.includes(metric) || typeof synthetic !== "boolean") refuse();
  const lines = ["# HELP " + metric + " " + HELP[metric], "# TYPE " + metric + " gauge"];
  if (value === null) return lines;
  const lane = `${metric}{synthetic="${synthetic}"`;
  if (!Object.hasOwn(LABELS, metric)) {
    if (!Number.isFinite(value) || value < 0) refuse();
    return [...lines, `${lane}} ${value}`];
  }
  const [label, vocabulary] = LABELS[metric];
  if (!(value instanceof Map) || value.size !== vocabulary.length) refuse();
  for (const name of vocabulary) {
    const count = value.get(name);
    if (!Number.isSafeInteger(count) || count < 0) refuse();
    lines.push(`${lane},${label}="${name}"} ${count}`);
  }
  return lines;
}

function observedShape(value) {
  return record(value) &&
    nullable(value.programAccountContextSlot, finiteSlot) && nullable(value.programDataContextSlot, finiteSlot) &&
    nullable(value.idlAccountContextSlot, finiteSlot) && nullable(value.deployedSlot, finiteSlot) &&
    nullable(value.programDataAddress, address) && nullable(value.idlAccountAddress, address) &&
    nullable(value.executableSha256, hash) && nullable(value.idlSha256, hash) &&
    nullable(value.idlVersion, semver) && nullable(value.upgradeAuthority, field => field === "immutable" || address(field)) &&
    nullable(value.idlAddressMatches, field => typeof field === "boolean");
}

function driftCounts(report, manifest) {
  if (report?.schemaVersion !== 1 || report.enabled !== true || report.stopped !== false ||
      typeof report.synthetic !== "boolean" || !Array.isArray(report.rows)) return null;
  let pins;
  try { pins = programDriftPins(manifest).filter(pin => pin.cluster === "devnet"); }
  catch { return null; }
  if (pins.length === 0 || report.rows.length !== pins.length ||
      (manifest.synthetic === true && report.synthetic !== true)) return null;
  const remaining = new Map(pins.map(pin => [pin.programId, pin]));
  const counts = new Map(DRIFT_STATUSES.map(state => [state, 0]));
  for (const row of report.rows) {
    if (!record(row)) return null;
    const pin = remaining.get(row.programId);
    if (!pin || row.cluster !== "devnet" || row.synthetic !== report.synthetic ||
        !DRIFT_STATUSES.includes(row.status) || row.pinsMatch !== (row.status === "unchanged") ||
        !Array.isArray(row.reasons) || row.reasons.length > 64 ||
        !row.reasons.every(reason => typeof reason === "string" && /^[a-z0-9-]{1,64}$/.test(reason)) ||
        !observedShape(row.observed)) return null;
    const { unavailable, ...identity } = pin;
    if (!Object.entries(identity).every(([field, expected]) => isDeepStrictEqual(row[field], expected))) return null;
    if (classifyDrift(pin.expected, row.observed, [...row.reasons]) !== row.status) return null;
    if (row.status === "unchanged" && (unavailable || pin.addressBasis === "repo-pin-unverified-devnet" ||
        pin.idlAccountKind !== "anchor" || row.observed.programAccountContextSlot === null ||
        row.observed.programDataContextSlot === null || row.observed.idlAccountContextSlot === null ||
        row.observed.programDataAddress === null || row.observed.idlAccountAddress === null ||
        row.observed.programDataContextSlot < row.observed.programAccountContextSlot ||
        row.observed.idlAccountContextSlot < row.observed.programDataContextSlot ||
        row.observed.deployedSlot >= row.observed.programDataContextSlot)) return null;
    if (unavailable && row.status !== "unavailable") return null;
    remaining.delete(row.programId);
    counts.set(row.status, counts.get(row.status) + 1);
  }
  return counts;
}

/** Unknown age is omitted. An explicit positive safe-integer freshness limit
 * is required for availability; no default policy is authorized. Missing
 * limits and stale/incomplete reports emit failure and NO row counts, not
 * invented zero counts. A valid report can itself contain unavailable/drifted
 * comparisons. Caller-supplied limits are for report observations only, not
 * qualification or release approval. */
export function driftMetrics(candidate, options = {}) {
  const { manifest, nowMs = Date.now(), maxAgeSeconds = null, synthetic: forceSynthetic = false } = readOptions(options);
  const report = plainCopy(candidate);
  // Only an absent or exactly `false` caller or manifest flag keeps the real lane.
  const synthetic = markedSynthetic(forceSynthetic) || report?.synthetic === true || markedSynthetic(manifest?.synthetic);
  const timestamp = report?.schemaVersion === 1 && typeof report.synthetic === "boolean" &&
    reportInstant(report.generatedAt) ? Date.parse(report.generatedAt) : null;
  const age = nowValid(nowMs) && timestamp !== null && timestamp >= 0 && timestamp <= nowMs
    ? (nowMs - timestamp) / 1_000 : null;
  let counts = null;
  if (age !== null && validMaxAge(maxAgeSeconds) && age <= maxAgeSeconds &&
      (!synthetic || report?.synthetic === true)) {
    try { counts = driftCounts(report, manifest ?? defaultManifest()); }
    catch { /* No inventory/report is not a clean comparison. */ }
  }
  return [
    ...statusGauge("bark_program_drift_reports_available", synthetic, counts !== null ? 1 : 0),
    ...statusGauge("bark_program_drift_report_age_seconds", synthetic, age),
    ...statusGauge("bark_program_drift_report_timestamp_seconds", synthetic, age === null ? null : timestamp / 1_000),
    ...statusGauge("bark_program_drift_programs", synthetic, counts),
  ].join("\n") + "\n";
}

function frontierCounts(markdown) {
  if (typeof markdown !== "string") return null;
  const [head, body, extra] = markdown.split("\n## Latest prompt evidence\n");
  if (typeof head !== "string" || !body || extra !== undefined) return null;
  const [section, rest, repeated] = body.split("\n## Skip runs\n");
  if (!rest || repeated !== undefined) return null;
  const nonEmpty = section.split("\n").filter(Boolean);
  const header = "| Prompt | Result | Gate | Commit | Handoff or skip disposition | Blockers | Decision-needed questions | Assumptions | class |";
  if (nonEmpty[0] !== header || nonEmpty[1] !== "| --- | --- | --- | --- | --- | --- | --- | --- | --- |" ||
      nonEmpty.length < 3) return null;
  const counts = new Map(FRONTIER_RESULTS.map(result => [result, 0]));
  const prompts = new Set();
  for (const row of nonEmpty.slice(2)) {
    // The first four columns have bounded generator vocabularies except the
    // escaped Gate cell, which is parsed but never emitted. A backslash there
    // matches one way only. An ambiguous cell would backtrack exponentially.
    const match = /^\| (?:\[(astra-[A-Z]\d+[a-z]?(?:-\d+)?)\]\([^)]+\)|(astra-[A-Z]\d+[a-z]?(?:-\d+)?) \((?:handoff|skip record) unavailable\)) \| ([a-z-]+) \| (?:\\.|[^|\\])* \| (`[a-f0-9]{40}(?:[a-f0-9]{24})?`|unknown) \| /.exec(row);
    if (!match || !FRONTIER_RESULTS.includes(match[3]) || (match[4] === "unknown" && !["unknown", "skipped"].includes(match[3]))) return null;
    const prompt = match[1] ?? match[2];
    if (prompts.has(prompt)) return null;
    prompts.add(prompt);
    counts.set(match[3], counts.get(match[3]) + 1);
  }
  return counts;
}

/** A caller must supply the generator's validation result for this exact
 * register. A stale/missing/pending register does not emit prompt counts. */
export function frontierMetrics(options = {}) {
  const { markdown, problems, synthetic: lane = true, nowMs = Date.now() } = readOptions(options);
  const synthetic = lane !== false;
  const counts = Array.isArray(problems) && problems.length === 0 && nowValid(nowMs)
    ? frontierCounts(markdown) : null;
  return [
    ...statusGauge("bark_frontier_status_register_valid", synthetic, counts !== null ? 1 : 0),
    ...statusGauge("bark_frontier_status_observed_timestamp_seconds", synthetic, counts === null ? null : nowMs / 1_000),
    ...statusGauge("bark_frontier_status_prompts", synthetic, counts),
  ].join("\n") + "\n";
}

function readBounded(path) {
  // The caller supplies a local regular file. Do not follow symlinks, block on
  // arbitrary special files, or read arbitrary-size snapshots.
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = fstatSync(fd);
    const maxBytes = 8 * 1024 * 1024;
    if (!info.isFile() || info.size > maxBytes) throw Error("report unavailable");
    const buffer = Buffer.alloc(info.size);
    let offset = 0;
    while (offset < buffer.length) {
      const bytes = readSync(fd, buffer, offset, buffer.length - offset, offset);
      if (bytes === 0) throw Error("report changed");
      offset += bytes;
    }
    const after = fstatSync(fd);
    if (info.size !== after.size || info.mtimeMs !== after.mtimeMs) throw Error("report changed");
    return new TextDecoder("utf-8", { fatal: true }).decode(buffer);
  } finally { closeSync(fd); }
}

export function collectFrontier(options = {}) {
  const { root = process.cwd(), nowMs = Date.now(), synthetic = true } = readOptions(options);
  try {
    const path = join(root, "docs/frontier/STATUS.md");
    const markdown = readBounded(path);
    const problems = updateStatus({ root, write: false });
    if (readBounded(path) !== markdown) throw Error("register changed");
    return frontierMetrics({ markdown, problems, nowMs, synthetic });
  } catch {
    return frontierMetrics({ nowMs, synthetic });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  if (args.length === 1 && args[0] === "frontier") {
    process.stdout.write(collectFrontier({ synthetic: false }));
  } else if (args[0] === "drift" && (args.length === 2 || (args.length === 4 && args[2] === "--max-age-seconds"))) {
    let report;
    try { report = parseUnambiguousJson(readBounded(args[1]), "report unavailable"); } catch { /* report unavailable */ }
    process.stdout.write(driftMetrics(report, {
      synthetic: args[1].includes(".synthetic."),
      maxAgeSeconds: parseMaxAge(args[3]),
    }));
  } else {
    console.error("usage: node scripts/ops-status-metrics.mjs frontier | drift <report.json> [--max-age-seconds <positive-integer>]");
    process.exitCode = 2;
  }
}
