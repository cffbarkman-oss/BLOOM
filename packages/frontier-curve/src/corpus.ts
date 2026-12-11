import { isDeepStrictEqual } from "node:util";
import { compareTrade } from "./parity.synthetic.js";
import { adapters, modes, paths, Q, U } from "./model.synthetic.js";
import type { Effect, Instruction, Path, State } from "./model.synthetic.js";

export interface SyntheticEntry {
  lane: "synthetic"; synthetic: true; profile: "test"; path: Path; id: string;
  source: "scripted-mock" | "synthetic-sdk-model";
  ideal: { sale: bigint; netBase: bigint; netQuote: bigint };
  pre: State; instruction: Instruction; observed: Effect;
}
// S80 v1 omits the instruction bodies and historical pool/config snapshots.
// This branch cannot enter a predictor or contribute to the execution minima.
export interface RecordedCandidate {
  lane: "recorded"; recorded: true; synthetic: false; profile: "devnet"; path: Path; id: string;
  program: string; slot: string; recordSha256: string;
  classification: "buy" | "sell" | "create" | "migrate" | "failed" | "unknown";
  provenance: { signature: string; slot: string; programId: string; capturedAt: string;
    captureProfile: "devnet-read-only"; decoderVersion: string };
  // The S80 validator has checked the v2 schema and exact manifest membership.
  pre: readonly unknown[] | null; post: readonly unknown[] | null;
  instructionWitnesses: readonly unknown[]; providerIntegers: null; accountDataHashes: null;
  admission: "missing-bound-state-and-intent";
}
export type CorpusEntry = SyntheticEntry | RecordedCandidate;
const minima = { finalFills: 100, migrations: 20, negatives: 30 };
export function shortfall(count: typeof minima) {
  return { finalFills: Math.max(0, minima.finalFills - count.finalFills),
    migrations: Math.max(0, minima.migrations - count.migrations), negatives: Math.max(0, minima.negatives - count.negatives) };
}

/** S80 observations are useful discovery inputs. No S80 v1 member can
 * establish an executed parity case: v2 explicitly fixes both fields to null.
 * Refuse new formats until their economic evidence has a reviewed decoder.
 */
export function assessRecorded(path: Path, candidates: readonly RecordedCandidate[]) {
  for (const candidate of candidates) {
    if (candidate.path !== path || candidate.lane !== "recorded" || candidate.synthetic !== false ||
        candidate.recorded !== true || candidate.provenance?.signature !== candidate.id ||
        candidate.provenance?.slot !== candidate.slot || candidate.provenance?.programId !== candidate.program ||
        candidate.provenance?.captureProfile !== "devnet-read-only" || !candidate.provenance.decoderVersion ||
        !Number.isFinite(Date.parse(candidate.provenance.capturedAt)) ||
        candidate.profile !== "devnet" || candidate.admission !== "missing-bound-state-and-intent" ||
        candidate.providerIntegers !== null || candidate.accountDataHashes !== null) {
      throw new TypeError("Unsupported recorded parity evidence");
    }
  }
  const count = { finalFills: 0, migrations: 0, negatives: 0 };
  return { lane: "recorded" as const, synthetic: false as const, profile: "devnet" as const, path,
    discovery: { status: "not-scanned" as const, count: null }, candidates, count, deficit: shortfall(count), verdict: "unqualified" as const,
    missing: ["reviewed deployment/configuration binding", "finalized pre/post state and instruction",
      "independent integer predictions and per-asset effects", "both directions and applicable boundary partitions"],
    requiredResetReplays: 3, requiredPerSupportedMode: 10 };
}

const stateFields = ["base", "quote", "sqrt", "liquidity", "inventory", "raised", "threshold", "migrationBase"] as const;
function exactly(value: object, fields: readonly string[]) {
  return value && Reflect.ownKeys(value).length === fields.length && fields.every(field => Object.hasOwn(value, field));
}

function validate(entry: SyntheticEntry) {
  const { pre, instruction: ix, ideal } = entry;
  if (entry.lane !== "synthetic" || entry.synthetic !== true || entry.profile !== "test" ||
      !paths.includes(entry.path) || !["scripted-mock", "synthetic-sdk-model"].includes(entry.source) ||
      typeof entry.id !== "string" || !entry.id.trim()) throw new TypeError("Invalid synthetic parity entry");
  if (!exactly(ideal, ["sale", "netBase", "netQuote"]) ||
      !Object.values(ideal).every(v => typeof v === "bigint" && v > 0n) || ideal.sale <= ideal.netBase) {
    throw new TypeError("Invalid ideal calibration");
  }
  if (!exactly(pre, [...stateFields, "migrated"]) || !stateFields.every(k =>
    typeof pre[k] === "bigint" && pre[k] >= 0n && pre[k] <= (k === "liquidity" || k === "sqrt" ? Q * Q - 1n : U)) ||
      pre.base === 0n || pre.quote === 0n || pre.sqrt === 0n || pre.liquidity === 0n || pre.threshold === 0n ||
      pre.inventory > ideal.sale || pre.inventory > pre.base || pre.raised > pre.quote || typeof pre.migrated !== "boolean") {
    throw new TypeError("Invalid synthetic provider state");
  }
  const valid = ix.kind === "migrate"
    ? exactly(ix, ["kind", "permission"]) && typeof ix.permission === "boolean"
    : ix.kind === "trade" && exactly(ix, ["kind", "side", "mode", "cap", "target"]) && modes.includes(ix.mode) &&
      ["buy", "sell"].includes(ix.side) && typeof ix.cap === "bigint" && typeof ix.target === "bigint";
  if (!valid) throw new TypeError("Invalid synthetic instruction");
}

function sameInput(a: SyntheticEntry, b: SyntheticEntry) {
  return a.path === b.path && isDeepStrictEqual(a.pre, b.pre) && isDeepStrictEqual(a.instruction, b.instruction);
}

interface Difference { id: string; field: string; expected: string; observed: string }
function mismatch(entry: SyntheticEntry, prediction: Effect): Difference | undefined {
  for (const field of Object.keys(prediction) as (keyof Effect)[]) {
    const expected = prediction[field];
    const actual = entry.observed[field];
    if (isDeepStrictEqual(expected, actual)) continue;
    if (field === "post" && entry.observed.post) {
      for (const key of [...stateFields, "migrated"] as const) {
        if (prediction.post[key] !== entry.observed.post[key]) return { id: entry.id, field: "post." + key,
          expected: String(prediction.post[key]), observed: String(entry.observed.post[key]) };
      }
    }
    return { id: entry.id, field, expected: String(expected), observed: String(actual) };
  }
  if (!isDeepStrictEqual(prediction, entry.observed)) throw new TypeError("Unexpected observation fields");
  return undefined;
}

export function runSynthetic(path: Path, entries: readonly SyntheticEntry[]) {
  const byId = new Map<string, SyntheticEntry>();
  const comparisons = [];
  const distinct: SyntheticEntry[] = [];
  const count = { finalFills: 0, migrations: 0, negatives: 0 };
  const perMode = { "exact-out": 0, "partial-fill": 0, "bounded-exact-in": 0 };
  const failures: Difference[] = [];
  const trades = [];
  const boundaries = { width: false, permission: false, inventoryBeforeThreshold: false,
    thresholdBeforeInventory: false, belowCap: false, overCap: false, exactCap: false, lastUnit: false, dustRemainder: false, unusedUnit: false };
  const fractionalCeilings = { engineR: 0, engineI: 0 };
  let sells = 0;
  for (const entry of entries) {
    validate(entry);
    if (entry.path !== path) throw new TypeError("Mixed path corpus");
    const bound = byId.get(entry.id);
    if (bound && (!sameInput(bound, entry) || bound.source !== entry.source || !isDeepStrictEqual(bound.ideal, entry.ideal)))
      throw new TypeError("Conflicting case identity");
    byId.set(entry.id, entry);
    const previous = distinct.find(row => sameInput(entry, row));
    if (previous) {
      if (!isDeepStrictEqual(previous.ideal, entry.ideal) || !isDeepStrictEqual(previous.observed, entry.observed)) throw new TypeError("Conflicting replay");
      continue;
    }
    distinct.push(entry);
    const { pre, instruction: ix, observed } = entry;
    const prediction = adapters[path].predict(pre, ix);
    const failure = mismatch(entry, prediction);
    if (ix.kind === "trade") {
      const comparison = compareTrade(entry, ix, prediction);
      comparisons.push(comparison);
      if (!failure && observed.status === "fill" && ix.mode === "exact-out") {
        for (const policy of ["engineR", "engineI"] as const) {
          const engine = comparison[policy];
          if (engine.status === "fill" && engine.rounding.residual.numerator > 0n) fractionalCeilings[policy]++;
        }
      }
    }
    if (failure) { failures.push(failure); continue; }
    if (observed.status === "migration") count.migrations++;
    else if (observed.status !== "fill") {
      count.negatives++;
      boundaries.width ||= observed.status === "width";
      boundaries.permission ||= observed.status === "permission";
      if (ix.kind === "migrate" && observed.status === "threshold") {
        boundaries.inventoryBeforeThreshold ||= pre.inventory === 0n && pre.raised < pre.threshold;
        boundaries.thresholdBeforeInventory ||= pre.inventory > 0n && pre.raised >= pre.threshold;
      }
      if (ix.kind === "trade" && ix.side === "buy" && observed.status === "limit") {
        boundaries.belowCap ||= ix.cap === pre.threshold - pre.raised - 1n;
        boundaries.overCap ||= ix.cap === pre.threshold - pre.raised + 1n;
      }
    }
    else if (ix.kind === "trade") {
      if (ix.side === "buy" && observed.post.inventory === 0n && observed.post.raised === pre.threshold) {
        boundaries.exactCap ||= observed.debit === ix.cap && observed.unused === 0n;
        boundaries.lastUnit ||= pre.inventory === 1n && observed.receipt === 1n;
        boundaries.unusedUnit ||= ix.mode === "partial-fill" && observed.unused === 1n;
        count.finalFills++;
        perMode[ix.mode]++;
      }
      boundaries.dustRemainder ||= ix.side === "buy" && observed.post.inventory === 1n && observed.post.raised < pre.threshold;
      if (ix.side === "sell") sells++;
      // Exact ideal calibration (§4): x0=S²/(S-B), y0=BR/(S-B).
      // At the same sold supply x=x0-sold and y=x0*y0/x. Keep common
      // denominators throughout so nonintegral virtual reserves remain exact.
      const { sale, netBase, netQuote } = entry.ideal;
      const scale = sale - netBase;
      const x = sale * sale - (sale - pre.inventory) * scale;
      const k = sale * sale * netBase * netQuote;
      const debit = observed.debit;
      const buy = ix.side === "buy";
      const numerator = buy ? x * x * debit : k * debit;
      const denominator = buy ? k + debit * scale * x : x * (x + debit * scale);
      trades.push({ synthetic: true, profile: "test", lane: "synthetic", source: entry.source, path, id: entry.id, side: ix.side, debit: observed.debit,
        nativeReceipt: observed.receipt, idealNumerator: numerator, denominator,
        nativeMinusIdealNumerator: observed.receipt * denominator - numerator });
    }
  }
  const deficit = shortfall(count);
  const complete = Object.values(deficit).every(n => n === 0) && modes.every(mode => perMode[mode] >= 10) && sells > 0
    && Object.values(fractionalCeilings).every(n => n > 0) && Object.values(boundaries).every(Boolean) && comparisons.every(c =>
      c.engineR.status !== "unrepresentable-state" && c.engineI.status !== "unrepresentable-state");
  const verdict: "synthetic-pass" | "synthetic-fail" | "synthetic-incomplete" =
    failures.length ? "synthetic-fail" : complete ? "synthetic-pass" : "synthetic-incomplete";
  return { lane: "synthetic" as const, synthetic: true as const, profile: "test" as const,
    path, verdict, count, deficit, perMode, sells, boundaries, fractionalCeilings, failures, trades, comparisons };
}
