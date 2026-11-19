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

export type Verdict = "rug" | "survivor" | "unclear";

export interface LabelRecord {
  mint: string;
  verdict: Verdict;
  /** Who made the call. A label without a person is not evidence. */
  verifier: string;
  /** ISO timestamp of the decision, not of the launch. */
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

/** Parse a JSONL label file, reporting every problem instead of failing on the first. */
export function parseLabels(text: string): LabelFile {
  const records: LabelRecord[] = [];
  const problems: string[] = [];
  const seen = new Set<string>();
  let lineNumber = 0;

  for (const line of text.split(String.fromCharCode(10))) {
    lineNumber += 1;
    const trimmed = line.trim();
    if (trimmed.length === 0) continue;
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(trimmed) as Record<string, unknown>;
    } catch {
      problems.push("line " + lineNumber + ": not JSON");
      continue;
    }
    const mint = parsed["mint"];
    const verdict = parsed["verdict"];
    const verifier = parsed["verifier"];
    const labelledAt = parsed["labelledAt"];
    const notes = parsed["notes"];
    const evidence = parsed["evidence"];

    if (typeof mint !== "string" || mint.length < 32) {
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
    if (typeof labelledAt !== "string" || Number.isNaN(Date.parse(labelledAt))) {
      problems.push("line " + lineNumber + ": labelledAt must be an ISO date");
      continue;
    }
    if (typeof notes !== "string" || notes.trim().length < 5) {
      problems.push("line " + lineNumber + ": notes must say what was looked at");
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

export interface LabelProgress {
  labelled: number;
  target: number;
  remaining: number;
  byVerdict: Record<Verdict, number>;
  /** Share of decisions that were "unclear" - a high rate means the definition needs work. */
  unclearRate: number;
}

export function labellingProgress(records: LabelRecord[], target = 200): LabelProgress {
  const byVerdict: Record<Verdict, number> = { rug: 0, survivor: 0, unclear: 0 };
  for (const record of records) byVerdict[record.verdict] += 1;
  return {
    labelled: records.length,
    target,
    remaining: Math.max(0, target - records.length),
    byVerdict,
    unclearRate: records.length === 0 ? 0 : Math.round((byVerdict.unclear / records.length) * 1000) / 1000,
  };
}

export function renderProgress(progress: LabelProgress, file: string): string {
  const NL = String.fromCharCode(10);
  const lines = [
    "labels " + file,
    "",
    "  labelled  " + progress.labelled + " of " + progress.target + " (" + progress.remaining + " to go)",
    "  verdicts  rug " + progress.byVerdict.rug + ", survivor " + progress.byVerdict.survivor + ", unclear " + progress.byVerdict.unclear,
    "  unclear   " + Math.round(progress.unclearRate * 100) + "% of decisions",
  ];
  if (progress.labelled === 0) {
    lines.push("", "  no labels yet: the benchmark is blocked on this file, not on code");
  } else if (progress.unclearRate > 0.2) {
    lines.push("", "  high unclear rate: define rug and survivor more sharply before labelling further");
  }
  return lines.join(NL);
}
