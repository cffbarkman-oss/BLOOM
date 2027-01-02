/**
 * The labelling intake.
 *
 * Item 25 of the ledger is partial-human: it needs 200 launches judged by a person, and nothing in
 * code can replace that judgement. What code can do is stop the judgement from being lost - a
 * schema, a duplicate check, and a progress figure that says how far from 200 the project is.
 *
 * A label is a claim about the past, made later, with a name attached. The fields are chosen so
 * that claim can be audited: who said it, when, what they looked at, and how sure they were.
 */

import { isUnitMint } from "./units.js";

export type Verdict = "rug" | "survivor" | "unclear";

export interface LabelRecord {
  mint: string;
  verdict: Verdict;
  /** Who made the call. A label without a person is not evidence. */
  verifier: string;
  /** ISO timestamp with an explicit zone of the decision, not of the launch. */
  labelledAt: string;
  /** What the verifier looked at, in their words. */
  notes: string;
  /** Optional links or evidence references. */
  evidence: string[];
}

export interface LabelFile {
  records: LabelRecord[];
  problems: string[];
}

const VERDICTS: Verdict[] = ["rug", "survivor", "unclear"];

/** Legacy dates without a known zone require a correction by the labeller, not a local guess. */
function decisionTime(value: string): number {
  const match = /^(\d{4}-\d{2}-\d{2})T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.exec(value);
  if (match === null || match[0] !== value) return Number.NaN;
  const date = new Date(match[1] + "T00:00:00Z");
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== match[1]) return Number.NaN;
  return Date.parse(value);
}

/**
 * Input guards. Each public entry point refuses a malformed argument instead of returning a figure
 * built from it: a NaN threshold or a negative target would otherwise print as a real measurement.
 */
function requireRecordList(records: unknown, caller: string): asserts records is LabelRecord[] {
  if (!Array.isArray(records)) throw new TypeError(caller + ": records must be an array");
  for (let index = 0; index < records.length; index += 1) {
    const record: unknown = records[index];
    if (typeof record !== "object" || record === null) throw new TypeError(caller + ": record " + index + " is not an object");
  }
}

function requireCount(value: unknown, caller: string, name: string): asserts value is number {
  if (typeof value !== "number") throw new TypeError(caller + ": " + name + " must be a number");
  if (!Number.isSafeInteger(value) || value < 0) throw new RangeError(caller + ": " + name + " must be a non-negative safe integer");
}

/** Parse a JSONL label file, reporting every problem instead of failing on the first. */
export function parseLabels(text: string): LabelFile {
  if (typeof text !== "string") throw new TypeError("parseLabels: text must be a string");
  const records: LabelRecord[] = [];
  const problems: string[] = [];
  const seen = new Set<string>();
  let lineNumber = 0;

  for (const line of text.split(String.fromCharCode(10))) {
    lineNumber += 1;
    const trimmed = line.trim();
    if (trimmed.length === 0) continue;
    let decoded: unknown;
    try {
      decoded = JSON.parse(trimmed) as unknown;
    } catch {
      problems.push("line " + lineNumber + ": not JSON");
      continue;
    }
    if (typeof decoded !== "object" || decoded === null || Array.isArray(decoded)) {
      problems.push("line " + lineNumber + ": expected a label object");
      continue;
    }
    const parsed = decoded as Record<string, unknown>;
    const mint = parsed["mint"];
    const verdict = parsed["verdict"];
    const verifier = parsed["verifier"];
    const labelledAt = parsed["labelledAt"];
    const notes = parsed["notes"];
    const evidence = parsed["evidence"];

    if (!isUnitMint(mint) || mint.length < 32) {
      problems.push("line " + lineNumber + ": mint is missing or too short");
      continue;
    }
    if (typeof verdict !== "string" || !VERDICTS.includes(verdict as Verdict)) {
      problems.push("line " + lineNumber + ": verdict must be rug, survivor or unclear");
      continue;
    }
    if (typeof verifier !== "string" || verifier.trim().length < 2) {
      problems.push("line " + lineNumber + ": a label needs a verifier");
      continue;
    }
    if (typeof labelledAt !== "string" || !Number.isFinite(decisionTime(labelledAt))) {
      problems.push("line " + lineNumber + ": labelledAt must be an ISO date with an explicit timezone");
      continue;
    }
    if (typeof notes !== "string" || notes.trim().length < 5) {
      problems.push("line " + lineNumber + ": notes must say what was looked at");
      continue;
    }
    if (evidence !== undefined && (!Array.isArray(evidence) || evidence.some(entry => typeof entry !== "string"))) {
      problems.push("line " + lineNumber + ": evidence must be an array of strings");
      continue;
    }
    if (seen.has(mint)) {
      problems.push("line " + lineNumber + ": " + mint + " is already labelled");
      continue;
    }
    seen.add(mint);
    records.push({
      mint,
      verdict: verdict as Verdict,
      verifier,
      labelledAt,
      notes,
      evidence: Array.isArray(evidence) ? evidence.filter((entry): entry is string => typeof entry === "string") : [],
    });
  }
  return { records, problems };
}

/**
 * True for a verifier name that a script in this repository writes: the captures ("dexscreener-..."),
 * the launchpad and pool samplers ("...-sample") and the decay rule ("...+decay"). `label add` writes
 * the user name. A new labelling script needs a name that matches here, or its labels count as a person's.
 */
export function isAutomatedVerifier(verifier: string): boolean {
  if (typeof verifier !== "string") throw new TypeError("isAutomatedVerifier: verifier must be a string");
  return verifier.startsWith("dexscreener-") || verifier.endsWith("-sample") || verifier.endsWith("+decay");
}

/** Every figure except `automated` covers only the labels by a person. */
export interface LabelProgress {
  labelled: number;
  target: number;
  remaining: number;
  byVerdict: Record<Verdict, number>;
  /** Share of decisions that were "unclear" - a high rate means the definition needs work. */
  unclearRate: number;
  /** Labels written by a script: they do not count toward the target. Absent when there are none. */
  automated?: number;
}

export function labellingProgress(records: LabelRecord[], target = 200): LabelProgress {
  requireRecordList(records, "labellingProgress");
  requireCount(target, "labellingProgress", "target");
  const byVerdict: Record<Verdict, number> = { rug: 0, survivor: 0, unclear: 0 };
  let labelled = 0;
  let automated = 0;
  for (let index = 0; index < records.length; index += 1) {
    const { verdict, verifier }: { verdict: unknown; verifier: unknown } = records[index] as LabelRecord;
    // Own keys only: "__proto__" must not reach the prototype or add a bucket.
    if (typeof verdict !== "string" || !Object.hasOwn(byVerdict, verdict)) {
      throw new RangeError("labellingProgress: record " + index + " has an unknown verdict");
    }
    if (typeof verifier !== "string") throw new TypeError("labellingProgress: record " + index + " has no verifier");
    if (isAutomatedVerifier(verifier)) {
      automated += 1;
      continue;
    }
    byVerdict[verdict as Verdict] += 1;
    labelled += 1;
  }
  return {
    labelled,
    target,
    remaining: Math.max(0, target - labelled),
    byVerdict,
    unclearRate: labelled === 0 ? 0 : Math.round((byVerdict.unclear / labelled) * 1000) / 1000,
    ...(automated > 0 ? { automated } : {}),
  };
}

export function renderProgress(progress: LabelProgress, file: string): string {
  const NL = String.fromCharCode(10);
  const automated = progress.automated ?? 0;
  const lines = [
    "labels " + file,
    "",
    "  labelled  " + progress.labelled + " of " + progress.target + " (" + progress.remaining + " to go)",
    "  verdicts  rug " + progress.byVerdict.rug + ", survivor " + progress.byVerdict.survivor + ", unclear " + progress.byVerdict.unclear,
    "  unclear   " + Math.round(progress.unclearRate * 100) + "% of decisions",
  ];
  if (automated > 0) {
    lines.push("  scripts   " + automated + " more label" + (automated === 1 ? "" : "s") + ", not counted: the target is labels by a person");
  }
  if (progress.labelled === 0) {
    lines.push("", "  no labels " + (automated > 0 ? "by a person " : "") + "yet: the benchmark is blocked on this file, not on code");
  } else if (progress.unclearRate > 0.2) {
    lines.push("", "  high unclear rate: define rug and survivor more sharply before labelling further");
  }
  return lines.join(NL);
}

export interface LabellingCost {
  /** Decisions used, after breaks were excluded. */
  intervals: number;
  medianSeconds: number | null;
  /** Nearest rank: the smallest measured gap that at least 90% of the gaps do not exceed. */
  p90Seconds: number | null;
  /** Gaps longer than the break threshold: a person leaving, not a label taking that long. */
  excludedBreaks: number;
}

/**
 * Estimate what labelling costs from what the file already records.
 *
 * Each decision carries a timestamp, so the gaps between consecutive decisions are a measurement
 * of the work - as long as breaks are excluded. A single gap of nine hours between two labels is
 * a night, not a slow decision, and including it would inflate every estimate afterwards.
 *
 * This is a proxy: it measures the pace of a person who is labelling, which includes reading,
 * thinking and second-guessing. That is the thing being estimated.
 */
export function labellingCost(records: LabelRecord[], breakSeconds = 1800): LabellingCost {
  requireRecordList(records, "labellingCost");
  if (typeof breakSeconds !== "number") throw new TypeError("labellingCost: breakSeconds must be a number");
  if (!Number.isFinite(breakSeconds) || breakSeconds <= 0) {
    throw new RangeError("labellingCost: breakSeconds must be finite and above zero");
  }
  const times = records
    .map((record) => (typeof record.labelledAt === "string" ? decisionTime(record.labelledAt) : Number.NaN))
    .filter((time) => Number.isFinite(time))
    .sort((a, b) => a - b);
  const gaps: number[] = [];
  let excludedBreaks = 0;
  for (let index = 1; index < times.length; index += 1) {
    const gap = ((times[index] as number) - (times[index - 1] as number)) / 1000;
    if (gap <= 0) continue;
    if (gap > breakSeconds) {
      excludedBreaks += 1;
      continue;
    }
    gaps.push(gap);
  }
  if (gaps.length === 0) {
    return { intervals: 0, medianSeconds: null, p90Seconds: null, excludedBreaks };
  }
  gaps.sort((a, b) => a - b);
  const mid = Math.floor(gaps.length / 2);
  const median = gaps.length % 2 === 0 ? ((gaps[mid - 1] as number) + (gaps[mid] as number)) / 2 : (gaps[mid] as number);
  // Nearest rank is the ceil(0.9 n)-th smallest gap, and the array counts from zero. The index floor(0.9 n)
  // is one rank too high whenever n is a multiple of 10: with ten gaps it reads the maximum.
  const p90 = gaps[Math.max(0, Math.ceil(gaps.length * 0.9) - 1)] as number;
  return { intervals: gaps.length, medianSeconds: Math.round(median), p90Seconds: Math.round(p90), excludedBreaks };
}

export function renderCost(cost: LabellingCost, decisions: number, target = 200): string {
  if (typeof cost !== "object" || cost === null) throw new TypeError("renderCost: cost must be an object");
  requireCount(decisions, "renderCost", "decisions");
  requireCount(target, "renderCost", "target");
  const NL = String.fromCharCode(10);
  if (cost.medianSeconds === null) {
    return ["labelling cost", "", "  not measurable yet: need at least two decisions in the same session"].join(NL);
  }
  const remaining = Math.max(0, target - decisions);
  const hoursRemaining = Math.round(((cost.medianSeconds * remaining) / 3600) * 10) / 10;
  return [
    "labelling cost",
    "",
    "  decisions   " + decisions + " (breaks excluded: " + cost.excludedBreaks + ")",
    "  median      " + cost.medianSeconds + "s per label, from " + cost.intervals + " intervals",
    "  p90         " + cost.p90Seconds + "s per label",
    "  remaining   " + remaining + " labels, about " + hoursRemaining + "h at the median",
    "",
    "  this measures the pace of whoever labelled the file; with one session it describes one person",
  ].join(NL);
}

