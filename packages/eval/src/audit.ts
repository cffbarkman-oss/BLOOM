/**
 * Blind audit sampling for rule-based labels.
 *
 * The 203 labels were decided by a rule, not a person. To check the rule, a human reviews a random sample
 * without seeing the rule's verdict - the sheet carries the measurements and the capture time, the key stays
 * separate. Agreement is then reported, including every disagreement rather than a rounded percentage.
 */

import { isUnitMint, isObservationTime } from "./units.js";

export interface AuditRecord {
  mint: string;
  verdict: "rug" | "survivor" | "unclear";
  liquidityUsd?: number;
  volume24hUsd?: number;
  capturedAt?: number;
  evidence?: string[];
}

export interface AuditSheetRow {
  mint: string;
  liquidityUsd: number | null;
  volume24hUsd: number | null;
  capturedAt: number | null;
  evidence: string[];
}

export interface AuditSample {
  sheet: AuditSheetRow[];
  key: Array<{ mint: string; rule: "rug" | "survivor" | "unclear" }>;
}

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4_294_967_296;
  };
}

export function sampleForAudit(records: AuditRecord[], size: number, seed: number): AuditSample {
  if (!Number.isSafeInteger(size) || size <= 0) throw new Error("audit size must be a positive integer");
  if (records.length === 0) throw new Error("nothing to sample");
  if (!Number.isSafeInteger(seed)) throw new Error("invalid audit seed");
  const seen = new Set<string>();
  for (const record of records) {
    if (!isUnitMint(record?.mint) || !isVerdict(record.verdict)) throw new Error("invalid audit record");
    if (seen.has(record.mint)) throw new Error("duplicate audit mint " + record.mint);
    seen.add(record.mint);
    for (const measurement of [record.liquidityUsd, record.volume24hUsd]) {
      if (measurement !== undefined && (!Number.isFinite(measurement) || measurement < 0)) {
        throw new Error("invalid audit measurement");
      }
    }
    if (record.evidence !== undefined && (!Array.isArray(record.evidence) || record.evidence.some(entry => typeof entry !== "string"))) {
      throw new Error("invalid audit evidence references");
    }
    if (record.capturedAt !== undefined && !isObservationTime(record.capturedAt)) throw new Error("invalid audit time");
  }
  const pool = [...records];
  const random = mulberry32(seed);
  for (let index = pool.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(random() * (index + 1));
    [pool[index], pool[swap]] = [pool[swap] as AuditRecord, pool[index] as AuditRecord];
  }
  const chosen = pool.slice(0, Math.min(size, pool.length));
  return {
    sheet: chosen.map((record) => ({
      mint: record.mint,
      liquidityUsd: record.liquidityUsd ?? null,
      volume24hUsd: record.volume24hUsd ?? null,
      capturedAt: record.capturedAt ?? null,
      evidence: record.evidence ?? [],
    })),
    key: chosen.map((record) => ({ mint: record.mint, rule: record.verdict })),
  };
}

export interface AuditAgreement {
  total: number;
  agree: number;
  rate: number;
  disagreements: Array<{ mint: string; rule: string; human: string }>;
  /** Cohen's kappa on the decidable pairs only; null when one class is unused. */
  kappa: number | null;
}

function isVerdict(value: unknown): value is AuditRecord["verdict"] {
  return value === "rug" || value === "survivor" || value === "unclear";
}

export function auditAgreement(
  human: Array<{ mint: string; verdict: "rug" | "survivor" | "unclear" }>,
  key: Array<{ mint: string; rule: "rug" | "survivor" | "unclear" }>,
): AuditAgreement {
  if (human.length !== key.length) throw new Error("audit sheet and key must have the same number of rows");
  const byMint = new Map<string, AuditRecord["verdict"]>();
  for (const entry of key) {
    if (!isUnitMint(entry?.mint)) throw new Error("invalid key mint");
    if (!isVerdict(entry.rule)) throw new Error("invalid rule verdict for mint " + entry.mint);
    if (byMint.has(entry.mint)) throw new Error("duplicate key mint " + entry.mint);
    byMint.set(entry.mint, entry.rule);
  }
  const disagreements: Array<{ mint: string; rule: string; human: string }> = [];
  let total = 0;
  let agree = 0;
  let both = 0;
  let agreeDecidable = 0;
  let ruleRug = 0;
  let humanRug = 0;
  for (const entry of human) {
    if (!isUnitMint(entry?.mint)) throw new Error("invalid human mint");
    if (!isVerdict(entry.verdict)) throw new Error("invalid human verdict for mint " + entry.mint + ": expected rug, survivor or unclear");
    const rule = byMint.get(entry.mint);
    if (rule === undefined) throw new Error("no unused key row for mint " + entry.mint + " (unmatched or duplicate human mint)");
    // Equal row counts and consuming each key row once ensure a one-to-one match.
    byMint.delete(entry.mint);
    total += 1;
    if (rule === entry.verdict) agree += 1;
    else disagreements.push({ mint: entry.mint, rule, human: entry.verdict });
    if (rule !== "unclear" && entry.verdict !== "unclear") {
      both += 1;
      if (rule === entry.verdict) agreeDecidable += 1;
      if (rule === "rug") ruleRug += 1;
      if (entry.verdict === "rug") humanRug += 1;
    }
  }
  const observed = both === 0 ? 0 : agreeDecidable / both;
  const expected = both === 0 ? 0 : (ruleRug / both) * (humanRug / both) + (1 - ruleRug / both) * (1 - humanRug / both);
  const kappa = both === 0 || expected === 1 ? null : (observed - expected) / (1 - expected);
  return { total, agree, rate: total === 0 ? 0 : agree / total, disagreements, kappa };
}
