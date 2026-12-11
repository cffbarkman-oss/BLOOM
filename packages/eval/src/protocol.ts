import { createHash } from "node:crypto";
import { parseLabels, type Verdict } from "./labelling.js";

/** Versioned, deliberately closed protocol for the historical holder-signal benchmark.
 * The file hash pins bytes, while the commit names their checked-in provenance.
 * No date, sampling rule, threshold objective or seed depends on observed metrics. */
export interface EvalProtocol {
  readonly version: 1;
  readonly reportDate: string;
  readonly labelFile: Snapshot<"labels.jsonl">;
  readonly signalCache: Snapshot<"docs/evidence/signals-cache.jsonl">;
  readonly split: {
    readonly trainFraction: number;
    readonly seed: number;
    readonly temporal: "launch-slot";
    readonly missingLaunchSlot: "exclude";
    readonly stratified: "verdict-and-source";
  };
  readonly labelClasses: readonly ["rug", "unclear", "survivor"];
  readonly binary: { readonly positive: "rug"; readonly negative: "survivor"; readonly exclude: readonly ["unclear"] };
  readonly threshold: { readonly method: "max-f1"; readonly minPrecision: number };
  readonly uncertainty: "wilson-95";
  readonly calibration: "not-calibrated";
}

interface Snapshot<Path extends string> {
  readonly path: Path;
  readonly commit: string;
  readonly sha256: string;
}

function record(value: unknown, keys: readonly string[], name: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)
    || Object.keys(value).length !== keys.length || keys.some(key => !Object.hasOwn(value, key))) {
    throw new Error("invalid eval protocol " + name + " fields");
  }
  return value as Record<string, unknown>;
}

function snapshot<Path extends string>(value: unknown, path: Path): Snapshot<Path> {
  const input = record(value, ["path", "commit", "sha256"], path);
  if (input.path !== path || typeof input.commit !== "string" || !/^[0-9a-f]{40}$/.test(input.commit)
    || typeof input.sha256 !== "string" || !/^[0-9a-f]{64}$/.test(input.sha256)) {
    throw new Error("invalid eval protocol snapshot " + path);
  }
  return Object.freeze({ path, commit: input.commit, sha256: input.sha256 });
}

function exactArray(value: unknown, expected: readonly string[]): boolean {
  return Array.isArray(value) && value.length === expected.length && expected.every((item, i) => value[i] === item);
}

function validDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(value + "T00:00:00Z");
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

/** Reject malformed/missing fields rather than silently fall back to a different protocol. */
export function validateEvalProtocol(value: unknown): EvalProtocol {
  const input = record(value, ["version", "reportDate", "labelFile", "signalCache", "split", "labelClasses", "binary", "threshold", "uncertainty", "calibration"], "root");
  const split = record(input.split, ["trainFraction", "seed", "temporal", "missingLaunchSlot", "stratified"], "split");
  const binary = record(input.binary, ["positive", "negative", "exclude"], "binary");
  const threshold = record(input.threshold, ["method", "minPrecision"], "threshold");
  if (input.version !== 1 || !validDate(input.reportDate)
    || !exactArray(input.labelClasses, ["rug", "unclear", "survivor"])
    || binary.positive !== "rug" || binary.negative !== "survivor" || !exactArray(binary.exclude, ["unclear"])
    || split.temporal !== "launch-slot" || split.missingLaunchSlot !== "exclude" || split.stratified !== "verdict-and-source"
    || typeof split.trainFraction !== "number" || !Number.isFinite(split.trainFraction)
    || split.trainFraction <= 0 || split.trainFraction >= 1
    || typeof split.seed !== "number" || !Number.isSafeInteger(split.seed) || split.seed < 0 || split.seed > 0xffffffff
    || threshold.method !== "max-f1" || typeof threshold.minPrecision !== "number" || !Number.isFinite(threshold.minPrecision)
    || threshold.minPrecision < 0 || threshold.minPrecision > 1
    || input.uncertainty !== "wilson-95" || input.calibration !== "not-calibrated") {
    throw new Error("invalid eval protocol values");
  }
  return Object.freeze({
    version: 1, reportDate: input.reportDate,
    labelFile: snapshot(input.labelFile, "labels.jsonl"),
    signalCache: snapshot(input.signalCache, "docs/evidence/signals-cache.jsonl"),
    split: Object.freeze({ trainFraction: split.trainFraction, seed: split.seed, temporal: "launch-slot", missingLaunchSlot: "exclude", stratified: "verdict-and-source" }),
    labelClasses: Object.freeze(["rug", "unclear", "survivor"] as const),
    binary: Object.freeze({ positive: "rug", negative: "survivor", exclude: Object.freeze(["unclear"] as const) }),
    threshold: Object.freeze({ method: "max-f1", minPrecision: threshold.minPrecision }),
    uncertainty: "wilson-95", calibration: "not-calibrated",
  });
}

export function sha256(text: string | Uint8Array): string {
  return createHash("sha256").update(text).digest("hex");
}

export const HOLDOUT_COHORTS = ["promoted feeds", "LaunchLab sample", "Moonshot sample", "Boop sample", "Gecko sample", "other"] as const;
export type HoldoutCohort = typeof HOLDOUT_COHORTS[number];

function cohortFor(verifier: string): HoldoutCohort {
  if (verifier.startsWith("dexscreener-")) return "promoted feeds";
  if (verifier === "launchlab-random-sample" || verifier === "launchlab-uniform-sample") return "LaunchLab sample";
  if (verifier === "moonshot-uniform-sample") return "Moonshot sample";
  if (verifier === "boop-uniform-sample") return "Boop sample";
  if (verifier === "gecko-new-pool-sample") return "Gecko sample";
  return "other";
}

export interface HoldoutLabel {
  readonly id: string;
  readonly verdict: Verdict;
  readonly cohort: HoldoutCohort;
  /** Actual launch slot only. Never label/capture time, scan time or input row order. */
  readonly launchSlot: number | null;
}

/** Project the source labels onto only the metadata used for the split.
 * The existing intake validates identity and rejects duplicate or corrupt labels. */
export function parseHoldoutLabels(text: string): HoldoutLabel[] {
  const parsed = parseLabels(text);
  if (parsed.problems.length > 0) throw new Error("invalid holdout labels: " + parsed.problems.join("; "));
  const raw = text.split(/\r?\n/).filter(line => line.trim()).map(line => JSON.parse(line) as Record<string, unknown>);
  return parsed.records.map((row, i) => {
    const slot = raw[i].launchSlot;
    if (raw[i].mint !== row.mint) throw new Error("label order mismatch");
    if (slot != null && (typeof slot !== "number" || !Number.isSafeInteger(slot) || slot < 0)) {
      throw new Error("invalid launch slot for " + row.mint);
    }
    return { id: row.mint, verdict: row.verdict, cohort: cohortFor(row.verifier), launchSlot: typeof slot === "number" ? slot : null };
  });
}

export interface SplitIds {
  readonly train: readonly string[];
  readonly test: readonly string[];
  readonly excluded: readonly string[];
}
export interface HoldoutSplits {
  readonly temporal: SplitIds;
  readonly stratified: SplitIds;
}

function ids(rows: readonly HoldoutLabel[]): string[] {
  return rows.map(row => row.id).sort();
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Chronological split: strict slot boundary nearest the requested training count,
 * with ties toward the earlier boundary. Same-slot rows always stay together.
 * If no nonempty two-sided split is possible, no temporal metrics are produced.
 * Secondary split: independently hash-rank each verdict/source stratum using
 * the frozen seed and allocate floor(fraction * n) to train. This is NOT temporal. */
export function createHoldoutSplits(labels: readonly HoldoutLabel[], protocol: EvalProtocol): HoldoutSplits {
  const seen = new Set<string>();
  for (const row of labels) {
    if (typeof row.id !== "string" || !row.id.trim() || row.id.trim() !== row.id || seen.has(row.id)
      || !protocol.labelClasses.includes(row.verdict) || !HOLDOUT_COHORTS.includes(row.cohort)
      || (row.launchSlot !== null && (!Number.isSafeInteger(row.launchSlot) || row.launchSlot < 0))) {
      throw new Error("invalid or duplicate split label");
    }
    seen.add(row.id);
  }
  const known = labels.filter((row): row is HoldoutLabel & {launchSlot: number} => row.launchSlot !== null)
    .sort((a, b) => a.launchSlot - b.launchSlot || compare(a.id, b.id));
  const unknown = labels.filter(row => row.launchSlot === null);
  const target = known.length * protocol.split.trainFraction;
  let cut = 0;
  let distance = Infinity;
  for (let i = 1; i < known.length; i += 1) {
    if (known[i - 1].launchSlot === known[i].launchSlot) continue;
    if (Math.abs(target - i) < distance) {
      cut = i;
      distance = Math.abs(target - i);
    }
  }
  const temporal = cut === 0
    ? { train: [], test: [], excluded: ids(labels) }
    : { train: ids(known.slice(0, cut)), test: ids(known.slice(cut)), excluded: ids(unknown) };

  const strata = new Map<string, HoldoutLabel[]>();
  for (const row of labels) {
    const key = JSON.stringify([row.verdict, row.cohort]);
    const group = strata.get(key) ?? [];
    group.push(row);
    strata.set(key, group);
  }
  const train: HoldoutLabel[] = [];
  const test: HoldoutLabel[] = [];
  for (const group of strata.values()) {
    const ranked = group.map(row => ({ row, rank: sha256(JSON.stringify([protocol.split.seed, row.id])) }))
      .sort((a, b) => compare(a.rank, b.rank) || compare(a.row.id, b.row.id));
    const boundary = Math.floor(ranked.length * protocol.split.trainFraction);
    train.push(...ranked.slice(0, boundary).map(entry => entry.row));
    test.push(...ranked.slice(boundary).map(entry => entry.row));
  }
  return { temporal, stratified: { train: ids(train), test: ids(test), excluded: [] } };
}

export function renderSplitIds(splits: HoldoutSplits): string {
  return JSON.stringify(splits, null, 2) + "\n";
}
