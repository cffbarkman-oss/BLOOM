/**
 * Provenance audit for launch and trade wallet labels and for their Arkham export.
 *
 * Bark derives creator labels from launches (`labelsFromLaunches`), receives other claims from trade
 * detectors, Arkham imports and manual review, merges them per wallet (`mergeEntityLabels`) and
 * publishes the result in Arkham's shape (`toArkhamRecords`). This audit runs that pipeline on the
 * given rows and reports, per row, why it was refused. It then checks an Arkham export against the
 * claims that the merge accepted, entry by entry.
 *
 * What it refuses, with every reason and never by throwing:
 * - a launch that is not an object with base58 `mint` and `creator` and a usable time
 *   (`labelsFromLaunches` itself skips an empty creator or mint without saying so);
 * - a launch whose `symbol` is padded or is not text. A null or blank symbol is no symbol, as in
 *   `labelsFromLaunches`, and refuses nothing;
 * - a claim the merge refuses (bad address, missing source, high confidence without evidence);
 * - a claim with the `launch-index` source that no given launch derives, field for field;
 * - every creator claim for a mint once two sources name different creators for it, or two of its
 *   launches carry different symbols. When the sources disagree, no creator label survives.
 *
 * What it checks in the export: wallet and entry order, duplicates, and that each entry exists, has
 * sources, and carries the sources and confidence the accepted claims support. With no export given,
 * it checks the one `toArkhamRecords` derives from the accepted claims.
 *
 * "conformant" is a statement about labels and their sources, never about the wallets themselves.
 * No input means "empty", which never reads as conformant.
 */

import { KIND_TO_TAG, toArkhamRecords, type ArkhamEntityRecord, type ArkhamTag } from "./arkham.js";
import {
  mergeEntityLabels,
  type EntityMergeError,
  type EntityMergeErrorCode,
  type MergedEntity,
  type MergedEntityLabels,
} from "./entity-merge.js";
import { labelsFromLaunches, type LaunchRecord } from "./from-launches.js";
import type { LabelRecord } from "./labels.js";

/** The source `labelsFromLaunches` writes on every claim it derives. */
const LAUNCH_SOURCE = "launch-index";
/** `labelsFromLaunches` writes the launch's mint after this prefix in each claim's evidence field. */
const MINT_EVIDENCE = "mint:";
/** The base58 public-key shape `validateLabel` requires of an address; the audit holds mints to it too. */
const BASE58_ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

/** Why a launch or label row was refused. */
export type ProvenanceAuditCode =
  /** A hole, a non-object, an unreadable field, or a field of the wrong type. */
  | "invalid-launch"
  | "invalid-mint"
  | "invalid-creator"
  /** A symbol with leading or trailing whitespace around its text. A blank one counts as absent. */
  | "invalid-symbol"
  /** A claim the merge refuses, with the merge's own code. */
  | EntityMergeErrorCode
  /** A `launch-index` claim that no given launch derives. */
  | "unbacked-launch-claim"
  | "conflicting-creator"
  | "conflicting-symbol";

export interface ProvenanceAuditError {
  code: ProvenanceAuditCode;
  message: string;
}

export interface RefusedRow {
  input: "launches" | "labels";
  /** Position in that input list. */
  index: number;
  /** Every reason found at the stage that refused the row. Never empty. */
  errors: ProvenanceAuditError[];
}

/** How an Arkham export departs from the accepted claims. */
export type ArkhamConformanceCode =
  /** A hole, a non-object, an unreadable field, or a field of the wrong type. */
  | "arkham-malformed"
  /** Wallets not in ascending address order, or entries not strongest first. */
  | "arkham-order"
  /** A wallet listed twice, or one (label, tag) pair listed twice for a wallet. */
  | "arkham-duplicate"
  /** A wallet with no accepted claim. */
  | "arkham-unbacked-wallet"
  /** A wallet the accepted claims cover but the export leaves out. */
  | "arkham-missing-wallet"
  /** An entry no accepted claim of that wallet supports. */
  | "arkham-unbacked-label"
  /** A supported (label, tag) pair the export leaves out. */
  | "arkham-missing-label"
  /** An entry with an empty source list. */
  | "arkham-unattributed"
  | "arkham-source-mismatch"
  | "arkham-confidence-mismatch";

export interface ArkhamNonconformity {
  code: ArkhamConformanceCode;
  /** Position of the export record; null for a wallet the export leaves out. */
  record: number | null;
  /** Position of the entry within that record when the finding is about one entry; otherwise null. */
  entry: number | null;
  /** The wallet concerned, when the record names one as a string. */
  address: string | null;
  message: string;
}

export interface LaunchTradeAuditInput {
  /** Launch observations; each accepted one yields a creator claim through `labelsFromLaunches`. */
  launches: readonly LaunchRecord[];
  /** Every other claim: trade detectors (`labelsFromTrades`), Arkham imports, manual review. */
  labels?: readonly LabelRecord[];
  /** An export to check, such as one published earlier. Absent: the derived export is checked. */
  arkham?: readonly ArkhamEntityRecord[];
  /** Unix seconds; enables the future-observation check and freshness, as in `mergeEntityLabels`. */
  now?: number;
  /** Staleness window passed to `mergeEntityLabels`. */
  ttlSeconds?: number;
}

export interface LaunchTradeAuditCoverage {
  launchRows: number;
  labelRows: number;
  /** Always launchRows + labelRows - acceptedClaims - duplicateClaims: no row goes unaccounted. */
  refusedRows: number;
  /** Distinct claims in the merged view. */
  acceptedClaims: number;
  /** Rows equal in every field to an accepted claim, counted across both inputs. */
  duplicateClaims: number;
  /** Wallets with at least one accepted claim. */
  wallets: number;
  /** Records in the checked export. */
  exportRecords: number;
}

export interface LaunchTradeAudit {
  /** "empty" when there is nothing to audit; "nonconformant" when any refused row or export finding exists. */
  status: "conformant" | "nonconformant" | "empty";
  /** Refused rows, launches before labels, each list in input order. */
  refused: RefusedRow[];
  /** `mergeEntityLabels` over the claims that survived every check. */
  merged: MergedEntityLabels;
  /** `toArkhamRecords` over the same claims: the export these labels support. */
  arkham: ArkhamEntityRecord[];
  /** Which export the nonconformities describe. */
  checkedExport: "supplied" | "derived";
  /** Export findings in record order, then wallets the export leaves out in address order. */
  nonconformities: ArkhamNonconformity[];
  coverage: LaunchTradeAuditCoverage;
}

/** Where a claim came from, so that a refusal names the caller's row. */
interface ClaimOrigin {
  input: "launches" | "labels";
  index: number;
}

/** A launch whose fields passed, with the one claim `labelsFromLaunches` derives from it. */
interface LaunchCandidate {
  index: number;
  mint: string;
  creator: string;
  symbol: string | undefined;
  claim: LabelRecord;
}

/** One statement of who created a mint, from a launch or a creator claim with mint evidence. */
interface CreatorAssertion {
  mint: string;
  creator: string;
  /** The launch's symbol; null for a label row, which carries none. */
  symbol: string | undefined | null;
  /** Position of the claim in the list the first merge checked. */
  at: number;
}

/** One (label, tag) pair a wallet's accepted claims support. */
interface ExpectedEntry {
  label: string;
  tag: ArkhamTag;
  confidence: number;
  sources: string[];
  matched: boolean;
}

/**
 * Audits launch and trade label rows and an Arkham export for provenance conformance.
 *
 * Steps, each on the survivors of the one before: launch fields; the merge's own checks on every
 * claim, run once over all of them; the `launch-index` backing rule; the per-mint agreement rule;
 * then the final merge, the derived export and the export check.
 *
 * The merged view and the export depend only on the rows' values, never on their order or the host
 * locale. Refusals name input positions. Each row field is read once; the inputs are not modified.
 *
 * @throws {TypeError} if `input` is not an object, `launches` is not an array, `labels` or `arkham`
 *   is present but not an array, or `now` or `ttlSeconds` is present but not a number.
 * @throws {RangeError} if `now` is not finite, or `ttlSeconds` is negative or not finite.
 */
export function auditLaunchTradeLabels(input: LaunchTradeAuditInput): LaunchTradeAudit {
  if (typeof input !== "object" || input === null) {
    throw new TypeError("auditLaunchTradeLabels: input must be an object");
  }
  const { launches, labels = [], arkham: supplied, now, ttlSeconds } = input;
  if (!Array.isArray(launches)) throw new TypeError("auditLaunchTradeLabels: launches must be an array");
  if (!Array.isArray(labels)) throw new TypeError("auditLaunchTradeLabels: labels must be an array");
  if (supplied !== undefined && !Array.isArray(supplied)) {
    throw new TypeError("auditLaunchTradeLabels: arkham must be an array when present");
  }
  if (now !== undefined) {
    if (typeof now !== "number") throw new TypeError("auditLaunchTradeLabels: now must be a number");
    if (!Number.isFinite(now)) throw new RangeError("auditLaunchTradeLabels: now must be finite");
  }
  if (ttlSeconds !== undefined) {
    if (typeof ttlSeconds !== "number") throw new TypeError("auditLaunchTradeLabels: ttlSeconds must be a number");
    if (!Number.isFinite(ttlSeconds) || ttlSeconds < 0) {
      throw new RangeError("auditLaunchTradeLabels: ttlSeconds must be finite and at least 0");
    }
  }
  const options = { now, ttlSeconds };
  const refused: RefusedRow[] = [];
  const refuse = (origin: ClaimOrigin, errors: ProvenanceAuditError[]): void => {
    refused.push({ input: origin.input, index: origin.index, errors });
  };

  // 1. Launch fields, then 2. the merge's claim checks over launch claims and label copies together.
  const candidates: LaunchCandidate[] = [];
  for (let index = 0; index < launches.length; index += 1) {
    const checked = checkLaunch(launches, index);
    if (Array.isArray(checked)) refuse({ input: "launches", index }, checked);
    else candidates.push(checked);
  }
  const claims: unknown[] = candidates.map((candidate) => candidate.claim);
  const origins: ClaimOrigin[] = candidates.map((candidate) => ({ input: "launches", index: candidate.index }));
  for (let index = 0; index < labels.length; index += 1) {
    // A hole is a missing claim; `Object.hasOwn` also ignores indices inherited from Array.prototype.
    if (!Object.hasOwn(labels, index)) {
      refuse({ input: "labels", index }, [{ code: "invalid-schema", message: "a hole in the list is not a label" }]);
      continue;
    }
    try {
      claims.push(copyLabelFields(labels[index]));
      origins.push({ input: "labels", index });
    } catch {
      refuse({ input: "labels", index }, [{ code: "invalid-schema", message: "a field of the label could not be read" }]);
    }
  }
  const usable = claims.map(() => true);
  for (const row of mergeEntityLabels(claims as LabelRecord[], options).rejected) {
    usable[row.index] = false;
    refuse(origins[row.index]!, row.errors.map(copyError));
  }

  // 3. A `launch-index` claim must equal, field for field, a claim derived from a launch given here.
  const launchesByMint = candidates.filter((_, at) => usable[at]).sort(
    (a, b) => codeUnitOrder(a.mint, b.mint) || a.index - b.index,
  );
  for (let at = candidates.length; at < claims.length; at += 1) {
    const claim = claims[at] as LabelRecord;
    if (!usable[at] || claim.source !== LAUNCH_SOURCE) continue;
    if (!derivedByLaunch(claim, launchesByMint)) {
      usable[at] = false;
      refuse(origins[at]!, [{
        code: "unbacked-launch-claim",
        message: "no launch given to this audit derives this " + LAUNCH_SOURCE + " claim",
      }]);
    }
  }

  // 4. Every creator assertion for one mint must agree; on any disagreement, none survives.
  const assertions: CreatorAssertion[] = [];
  for (let at = 0; at < claims.length; at += 1) {
    if (!usable[at]) continue;
    if (at < candidates.length) {
      const candidate = candidates[at]!;
      assertions.push({ mint: candidate.mint, creator: candidate.creator, symbol: candidate.symbol, at });
      continue;
    }
    const claim = claims[at] as LabelRecord;
    const evidence = claim.evidence;
    if (claim.kind === "creator" && evidence !== undefined && evidence.startsWith(MINT_EVIDENCE)) {
      assertions.push({ mint: evidence.slice(MINT_EVIDENCE.length), creator: claim.address, symbol: null, at });
    }
  }
  assertions.sort((a, b) => codeUnitOrder(a.mint, b.mint) || a.at - b.at);
  for (let start = 0; start < assertions.length;) {
    let end = start + 1;
    while (end < assertions.length && assertions[end]!.mint === assertions[start]!.mint) end += 1;
    const run = assertions.slice(start, end);
    const error = mintDisagreement(run);
    if (error !== null) {
      for (const assertion of run) {
        usable[assertion.at] = false;
        refuse(origins[assertion.at]!, [{ ...error }]);
      }
    }
    start = end;
  }

  // 5. Every survivor passed the first merge's checks with the same clock, so this merge refuses none.
  const survivors = claims.filter((_, at) => usable[at]) as LabelRecord[];
  const merged = mergeEntityLabels(survivors, options);
  const arkham = toArkhamRecords(survivors);
  const exported: readonly unknown[] = supplied ?? arkham;
  const nonconformities = checkExport(exported, merged.entities);

  refused.sort((a, b) => inputRank(a.input) - inputRank(b.input) || a.index - b.index);
  const rows = launches.length + labels.length;
  return {
    status: refused.length > 0 || nonconformities.length > 0 ? "nonconformant"
      : rows === 0 && exported.length === 0 ? "empty" : "conformant",
    refused,
    merged,
    arkham,
    checkedExport: supplied === undefined ? "derived" : "supplied",
    nonconformities,
    coverage: {
      launchRows: launches.length,
      labelRows: labels.length,
      refusedRows: refused.length,
      acceptedClaims: merged.coverage.acceptedRows,
      duplicateClaims: merged.coverage.duplicateRows,
      wallets: merged.entities.length,
      exportRecords: exported.length,
    },
  };
}

/** The launch with its derived claim, or every reason its fields are unusable. Each field is read once. */
function checkLaunch(launches: readonly unknown[], index: number): LaunchCandidate | ProvenanceAuditError[] {
  if (!Object.hasOwn(launches, index)) {
    return [{ code: "invalid-launch", message: "a hole in the list is not a launch" }];
  }
  let mint: unknown;
  let creator: unknown;
  let symbol: unknown;
  let observedAt: unknown;
  try {
    const value: unknown = launches[index];
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      return [{ code: "invalid-launch", message: "a launch must be an object" }];
    }
    const fields = value as Partial<Record<keyof LaunchRecord, unknown>>;
    mint = fields.mint;
    creator = fields.creator;
    symbol = fields.symbol;
    observedAt = fields.observedAt;
  } catch {
    return [{ code: "invalid-launch", message: "a field of the launch could not be read" }];
  }
  // The rule of `labelsFromLaunches`: a JSON null or blank text names nothing, so there is no symbol.
  if (symbol === null || (typeof symbol === "string" && symbol.trim() === "")) symbol = undefined;
  const errors: ProvenanceAuditError[] = [];
  if (typeof mint !== "string") errors.push({ code: "invalid-launch", message: "mint must be a string" });
  else if (!BASE58_ADDRESS.test(mint)) errors.push({ code: "invalid-mint", message: "mint is not a base58 public key" });
  if (typeof creator !== "string") errors.push({ code: "invalid-launch", message: "creator must be a string" });
  else if (!BASE58_ADDRESS.test(creator)) {
    errors.push({ code: "invalid-creator", message: "creator is not a base58 public key" });
  }
  if (symbol !== undefined && typeof symbol !== "string") {
    errors.push({ code: "invalid-launch", message: "symbol must be a string when present" });
  } else if (typeof symbol === "string" && symbol.trim() !== symbol) {
    errors.push({ code: "invalid-symbol", message: "symbol must not have leading or trailing whitespace" });
  }
  if (typeof observedAt !== "number") errors.push({ code: "invalid-launch", message: "observedAt must be a number" });
  if (errors.length > 0) return errors;

  const launch: LaunchRecord = { mint: mint as string, creator: creator as string, observedAt: observedAt as number };
  if (symbol !== undefined) launch.symbol = symbol as string;
  // Mint and creator are non-empty here, so `labelsFromLaunches` derives exactly one claim from it.
  const claim = labelsFromLaunches([launch])[0]!;
  return { index, mint: launch.mint, creator: launch.creator, symbol: launch.symbol, claim };
}

/** A plain copy with every claim field read once; a non-object is returned as is for the merge to refuse. */
function copyLabelFields(value: unknown): unknown {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return value;
  const fields = value as Partial<Record<keyof LabelRecord, unknown>>;
  const copy: Record<string, unknown> = {
    address: fields.address,
    label: fields.label,
    kind: fields.kind,
    source: fields.source,
    confidence: fields.confidence,
    observedAt: fields.observedAt,
  };
  const evidence = fields.evidence;
  if (evidence !== undefined) copy.evidence = evidence;
  return copy;
}

function copyError(error: EntityMergeError): ProvenanceAuditError {
  return { code: error.code, message: error.message };
}

/** True when some launch in `byMint`, which is sorted by mint, derives exactly `claim`, field for field. */
function derivedByLaunch(claim: LabelRecord, byMint: readonly LaunchCandidate[]): boolean {
  const evidence = claim.evidence;
  if (evidence === undefined || !evidence.startsWith(MINT_EVIDENCE)) return false;
  const mint = evidence.slice(MINT_EVIDENCE.length);
  for (let at = firstAtOrAfter(byMint, mint, (candidate) => candidate.mint); at < byMint.length; at += 1) {
    const derived = byMint[at]!.claim;
    if (byMint[at]!.mint !== mint) return false;
    if (derived.address === claim.address && derived.label === claim.label && derived.kind === claim.kind &&
      derived.source === claim.source && derived.confidence === claim.confidence &&
      derived.observedAt === claim.observedAt && derived.evidence === claim.evidence) return true;
  }
  return false;
}

/** The refusal for every assertion about one mint, or null when they agree. */
function mintDisagreement(run: readonly CreatorAssertion[]): ProvenanceAuditError | null {
  if (run.some((assertion) => assertion.creator !== run[0]!.creator)) {
    return { code: "conflicting-creator", message: "the sources name different creators for this mint" };
  }
  const symbols = run.filter((assertion) => assertion.symbol !== null).map((assertion) => assertion.symbol);
  if (symbols.some((symbol) => symbol !== symbols[0])) {
    // `labelsFromLaunches` writes the symbol into the label, so two symbols give two creator labels.
    return { code: "conflicting-symbol", message: "the launches of this mint carry different symbols" };
  }
  return null;
}

/**
 * Compares an export with the entries the merged entities support. Reads each export field once and
 * never throws on export content: a malformed record or entry becomes a finding.
 */
function checkExport(exported: readonly unknown[], entities: readonly MergedEntity[]): ArkhamNonconformity[] {
  const findings: ArkhamNonconformity[] = [];
  const note = (code: ArkhamConformanceCode, record: number | null, entry: number | null, address: string | null, message: string): void => {
    findings.push({ code, record, entry, address, message });
  };
  const seen = entities.map(() => false);
  let previous: string | undefined;
  for (let record = 0; record < exported.length; record += 1) {
    if (!Object.hasOwn(exported, record)) {
      note("arkham-malformed", record, null, null, "a hole in the export is not a record");
      continue;
    }
    let address: unknown;
    let listed: unknown;
    try {
      const value: unknown = exported[record];
      if (typeof value !== "object" || value === null || Array.isArray(value)) {
        note("arkham-malformed", record, null, null, "an export record must be an object");
        continue;
      }
      address = (value as { address?: unknown }).address;
      listed = (value as { labels?: unknown }).labels;
    } catch {
      note("arkham-malformed", record, null, null, "a field of the export record could not be read");
      continue;
    }
    if (typeof address !== "string") {
      note("arkham-malformed", record, null, null, "the record's address must be a string");
      continue;
    }
    if (previous !== undefined && address < previous) {
      note("arkham-order", record, null, address, "wallets must be in ascending address order");
    }
    previous = address;
    const found = entityAt(entities, address);
    if (found === -1) {
      note("arkham-unbacked-wallet", record, null, address, "no accepted claim names this wallet");
      continue;
    }
    if (seen[found]) {
      note("arkham-duplicate", record, null, address, "this wallet already has a record");
      continue;
    }
    seen[found] = true;
    if (!Array.isArray(listed)) {
      note("arkham-malformed", record, null, address, "the record's labels must be an array");
      continue;
    }
    const expected = expectedEntries(entities[found]!);
    let before: { label: string; tag: string; confidence: number } | undefined;
    for (let entry = 0; entry < listed.length; entry += 1) {
      const read = readEntry(listed, entry);
      if (typeof read === "string") {
        note("arkham-malformed", record, entry, address, read);
        continue;
      }
      if (before !== undefined && strongestFirst(before, read) > 0) {
        note("arkham-order", record, entry, address, "entries must be by confidence, then label, then tag");
      }
      before = read;
      const match = expected.find((candidate) => candidate.label === read.label && candidate.tag === read.tag);
      if (match === undefined) {
        note("arkham-unbacked-label", record, entry, address, "no accepted claim of this wallet supports this entry");
        continue;
      }
      if (match.matched) {
        note("arkham-duplicate", record, entry, address, "this label and tag are already listed for the wallet");
        continue;
      }
      match.matched = true;
      if (read.sources.length === 0) {
        note("arkham-unattributed", record, entry, address, "an entry without a source is not a label");
      } else if (read.sources.length !== match.sources.length || read.sources.some((source, at) => source !== match.sources[at])) {
        note("arkham-source-mismatch", record, entry, address,
          "sources must be " + match.sources.join(", ") + " in code-unit order");
      }
      if (read.confidence !== match.confidence) {
        note("arkham-confidence-mismatch", record, entry, address,
          "confidence must be " + match.confidence + ", the highest of its claims");
      }
    }
    for (const missing of expected) {
      if (!missing.matched) {
        note("arkham-missing-label", record, null, address, "the entry " + missing.label + " (" + missing.tag + ") is missing");
      }
    }
  }
  entities.forEach((entity, at) => {
    if (!seen[at]) note("arkham-missing-wallet", null, null, entity.address, "the export has no record for this wallet");
  });
  return findings;
}

/** An export entry's fields, each read once, or why the entry is unusable. */
function readEntry(listed: readonly unknown[], entry: number): { label: string; tag: string; confidence: number; sources: string[] } | string {
  if (!Object.hasOwn(listed, entry)) return "a hole in the labels list is not an entry";
  try {
    const value: unknown = listed[entry];
    if (typeof value !== "object" || value === null || Array.isArray(value)) return "an entry must be an object";
    const fields = value as { label?: unknown; tag?: unknown; confidence?: unknown; sources?: unknown };
    const label = fields.label;
    const tag = fields.tag;
    const confidence = fields.confidence;
    const sources = fields.sources;
    if (typeof label !== "string" || typeof tag !== "string") return "an entry's label and tag must be strings";
    if (typeof confidence !== "number" || !Number.isFinite(confidence)) return "an entry's confidence must be a finite number";
    if (!Array.isArray(sources)) return "an entry's sources must be an array";
    const copied: string[] = [];
    for (let at = 0; at < sources.length; at += 1) {
      const source: unknown = Object.hasOwn(sources, at) ? sources[at] : undefined;
      if (typeof source !== "string") return "every source must be a string";
      copied.push(source);
    }
    return { label, tag, confidence, sources: copied };
  } catch {
    return "a field of the entry could not be read";
  }
}

/**
 * The entries a wallet's accepted claims support, in export order. A pair keeps its highest
 * confidence and lists each source once in code-unit order, as Arkham's model has one entry per pair.
 */
function expectedEntries(entity: MergedEntity): ExpectedEntry[] {
  const pairs = entity.considered
    .map((claim) => ({ label: claim.label, tag: KIND_TO_TAG[claim.kind], confidence: claim.confidence, source: claim.source }))
    .sort((a, b) => codeUnitOrder(a.label, b.label) || codeUnitOrder(a.tag, b.tag) || codeUnitOrder(a.source, b.source));
  const expected: ExpectedEntry[] = [];
  for (const pair of pairs) {
    const last = expected[expected.length - 1];
    if (last !== undefined && last.label === pair.label && last.tag === pair.tag) {
      last.confidence = Math.max(last.confidence, pair.confidence);
      if (last.sources[last.sources.length - 1] !== pair.source) last.sources.push(pair.source);
    } else {
      expected.push({ label: pair.label, tag: pair.tag, confidence: pair.confidence, sources: [pair.source], matched: false });
    }
  }
  return expected.sort(strongestFirst);
}

/** Arkham entry order: confidence descending, then label, then tag, both in code-unit order. */
function strongestFirst(
  a: { label: string; tag: string; confidence: number },
  b: { label: string; tag: string; confidence: number },
): number {
  return (a.confidence > b.confidence ? -1 : a.confidence < b.confidence ? 1 : 0) ||
    codeUnitOrder(a.label, b.label) || codeUnitOrder(a.tag, b.tag);
}

/** Position of the entity for `address` in address-sorted `entities`, or -1. */
function entityAt(entities: readonly MergedEntity[], address: string): number {
  const at = firstAtOrAfter(entities, address, (entity) => entity.address);
  return at < entities.length && entities[at]!.address === address ? at : -1;
}

/** Binary search over a list sorted by key: the first position whose key is not below `key`. */
function firstAtOrAfter<T>(sorted: readonly T[], key: string, keyOf: (item: T) => string): number {
  let low = 0;
  let high = sorted.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (keyOf(sorted[middle]!) < key) low = middle + 1;
    else high = middle;
  }
  return low;
}

/** Launch rows are listed before label rows. */
function inputRank(input: ClaimOrigin["input"]): number {
  return input === "launches" ? 0 : 1;
}

/** UTF-16 code-unit order, the same on every host; `localeCompare` follows the runtime's ICU data and locale. */
function codeUnitOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
