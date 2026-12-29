/**
 * Conformance audit over the quick preset, wallet visibility and the repository record codec.
 * Pure: no file, network or environment access. Synthetic input only.
 * A "pass" means every supplied case conformed; it is not permission to launch anything.
 */
import { decodeFileRepositoryRecord } from "./repository.js";
import type { Amount, Evidence, IdentityDisclosure, ProjectConfiguration, WalletAssociation } from "./types.js";
import { quickPreset, validateProjectConfig, walletVisibility } from "./validate.js";

export interface PresetCase {
  readonly label: string;
  readonly identity: IdentityDisclosure;
  readonly fixedSupply: Amount;
}

export interface VisibilityCase {
  readonly label: string;
  readonly association: WalletAssociation;
}

/** One journal line, exactly as FileRepository writes it (no newline, no surrounding whitespace). */
export interface RecordLineCase {
  readonly label: string;
  readonly line: string;
}

export interface PresetMatrixInput {
  readonly presets: readonly PresetCase[];
  readonly wallets: readonly VisibilityCase[];
  /** The codec must accept each line, and must reject every proper prefix of it. */
  readonly wellFormedLines: readonly RecordLineCase[];
  /** The codec must reject each line. */
  readonly malformedLines: readonly RecordLineCase[];
}

/** The implementations under audit. Defaults are the package's own; tests swap in faulty ones. */
export interface PresetMatrixSubjects {
  readonly quickPreset: typeof quickPreset;
  readonly validateProjectConfig: typeof validateProjectConfig;
  readonly walletVisibility: typeof walletVisibility;
  readonly decodeFileRepositoryRecord: (line: string) => unknown;
}

export type PresetMatrixFindingKind =
  | "preset-threw"
  | "preset-invalid"
  | "preset-input-altered"
  | "preset-reserves-share"
  | "preset-asserts-evidence"
  | "visibility-threw"
  | "visibility-unexpected"
  | "visibility-widened"
  | "visibility-narrowed"
  | "record-rejected"
  | "record-misdecoded"
  | "truncation-accepted"
  | "malformed-accepted"
  | "malformed-unchecked";

export interface PresetMatrixFinding {
  readonly kind: PresetMatrixFindingKind;
  readonly label: string;
  readonly detail: string;
}

export interface PresetMatrixCounts {
  readonly presets: number;
  /** Presets with no issue from validateProjectConfig and no other preset finding. */
  readonly validPresets: number;
  readonly wallets: number;
  /** Results of the audited walletVisibility, whether or not they conformed. */
  readonly publicWallets: number;
  readonly privateWallets: number;
  readonly wellFormedLines: number;
  /** Well-formed lines the codec decoded to a consistent record. */
  readonly acceptedLines: number;
  readonly truncations: number;
  readonly rejectedTruncations: number;
  readonly malformedLines: number;
  /** Malformed lines the codec was given and refused. A case without a string line is not one. */
  readonly rejectedMalformed: number;
}

export interface PresetMatrixReport {
  /** "incomplete" when an axis had no cases: nothing checked is never a pass. */
  readonly verdict: "pass" | "fail" | "incomplete";
  readonly counts: PresetMatrixCounts;
  /** Input order: presets, wallets, good lines and their prefixes, malformed lines. */
  readonly findings: readonly PresetMatrixFinding[];
}

const packageSubjects: PresetMatrixSubjects = Object.freeze({
  quickPreset, validateProjectConfig, walletVisibility, decodeFileRepositoryRecord,
});

function reason(error: unknown): string {
  return error instanceof Error ? error.message : "non-Error thrown (" + typeof error + ")";
}

function sameIdentity(a: IdentityDisclosure, b: IdentityDisclosure): boolean {
  return a.name === b.name && a.symbol === b.symbol && a.description === b.description;
}

/** Same asset identity and the same units, compared exactly as bigint. */
function sameSupply(a: Amount, b: Amount): boolean {
  const x = a.asset, y = b.asset;
  return a.units === b.units && x.kind === y.kind && x.chain === y.chain && x.decimals === y.decimals &&
    (x.kind === "projectToken" ? y.kind === "projectToken" && x.projectId === y.projectId
      : y.kind === "chainAsset" && x.assetId === y.assetId);
}

/** Every evidence slot a fresh preset carries. A preset has observed nothing, so each must be unknown. */
function evidenceSlots(config: ProjectConfiguration): readonly (readonly [string, Evidence<unknown>])[] {
  const slots: (readonly [string, Evidence<unknown>])[] = [
    ["warnings", config.warnings],
    ["authority.observedMintAuthority", config.authority.observedMintAuthority],
    ["authority.observedFreezeAuthority", config.authority.observedFreezeAuthority],
    ["fees.sheetReference", config.fees.sheetReference],
    ["fees.description", config.fees.description],
    ["path.quoteReference", config.path.quoteReference],
    ["path.poolId", config.path.poolId],
    ["path.lpControl", config.path.lpControl],
  ];
  if (config.path.kind === "curve") {
    slots.push(["path.curveStateReference", config.path.curveStateReference]);
    slots.push(["path.migrationTime", config.path.migrationTime]);
  }
  return slots;
}

/** Findings for one preset case; an empty list means it conformed. */
function auditPreset(subjects: PresetMatrixSubjects, item: PresetCase): PresetMatrixFinding[] {
  const found: PresetMatrixFinding[] = [];
  const add = (kind: PresetMatrixFindingKind, detail: string) => found.push({ kind, label: item.label, detail });
  try {
    const config = subjects.quickPreset({ identity: item.identity, fixedSupply: item.fixedSupply });
    const issues = subjects.validateProjectConfig(config);
    if (issues.length !== 0) {
      add("preset-invalid", issues.map(issue => (issue.path || "(root)") + ": " + issue.message).join("; "));
      return found;
    }
    if (!sameIdentity(config.identity, item.identity)) add("preset-input-altered", "identity differs from the input");
    if (!sameSupply(config.supply.fixedSupply, item.fixedSupply)) add("preset-input-altered", "fixed supply differs from the input");
    if (config.supply.team.kind !== "none" || config.supply.team.allocationBps !== 0) {
      add("preset-reserves-share", "team allocation " + config.supply.team.allocationBps + " bps");
    }
    if (config.supply.ecosystemBps !== 0) add("preset-reserves-share", "ecosystem allocation " + config.supply.ecosystemBps + " bps");
    if (config.creatorBuy !== false) add("preset-reserves-share", "creator buy is on");
    for (const [path, slot] of evidenceSlots(config)) {
      if (slot.status !== "unknown") add("preset-asserts-evidence", path + " is " + slot.status + ", expected unknown");
    }
  } catch (error) {
    found.length = 0;
    add("preset-threw", reason(error));
  }
  return found;
}

/** Public only from an own data field equal to "public"; inherited or accessor fields never count. */
function explicitlyPublic(association: unknown): boolean {
  if (typeof association !== "object" || association === null) return false;
  const field = Object.getOwnPropertyDescriptor(association, "visibility");
  return field !== undefined && "value" in field && field.value === "public";
}

/** True when the decoded envelope is well typed and its value has its id. */
function consistentRecord(decoded: unknown): boolean {
  if (typeof decoded !== "object" || decoded === null) return false;
  const { id, version, revisionId, recordedAt, value } = decoded as Record<string, unknown>;
  return typeof id === "string" && id.length > 0 && typeof version === "number" && Number.isSafeInteger(version) &&
    version > 0 && typeof revisionId === "string" && typeof recordedAt === "string" &&
    typeof value === "object" && value !== null && (value as Record<string, unknown>).id === id;
}

function rejects(subjects: PresetMatrixSubjects, line: string): boolean {
  try {
    subjects.decodeFileRepositoryRecord(line);
    return false;
  } catch {
    return true;
  }
}

/**
 * Audits a synthetic matrix and returns deterministic counts and findings.
 * Truncation cost is quadratic in line length: every proper prefix of each well-formed line is decoded.
 */
export function auditProjectPresetMatrix(
  input: PresetMatrixInput,
  subjects: PresetMatrixSubjects = packageSubjects,
): PresetMatrixReport {
  const findings: PresetMatrixFinding[] = [];
  let validPresets = 0;
  for (const item of input.presets) {
    const found = auditPreset(subjects, item);
    if (found.length === 0) validPresets++;
    findings.push(...found);
  }

  let publicWallets = 0, privateWallets = 0;
  for (const item of input.wallets) {
    const add = (kind: PresetMatrixFindingKind, detail: string) => findings.push({ kind, label: item.label, detail });
    let shown: unknown;
    let expectPublic: boolean;
    try {
      expectPublic = explicitlyPublic(item.association);
      shown = subjects.walletVisibility(item.association);
    } catch (error) {
      add("visibility-threw", reason(error));
      continue;
    }
    if (shown === "public") publicWallets++;
    else if (shown === "private") privateWallets++;
    else {
      add("visibility-unexpected", "returned a value other than public or private");
      continue;
    }
    if (shown === "public" && !expectPublic) add("visibility-widened", "public without an own explicit public field");
    if (shown === "private" && expectPublic) add("visibility-narrowed", "explicit public field shown as private");
  }

  let acceptedLines = 0, truncations = 0, rejectedTruncations = 0;
  for (const item of input.wellFormedLines) {
    let decoded: unknown;
    try {
      decoded = subjects.decodeFileRepositoryRecord(item.line);
      if (consistentRecord(decoded)) acceptedLines++;
      else findings.push({ kind: "record-misdecoded", label: item.label, detail: "decoded without a consistent id, version and value" });
    } catch (error) {
      findings.push({ kind: "record-rejected", label: item.label, detail: reason(error) });
    }
    for (let length = 0; length < item.line.length; length++) {
      truncations++;
      if (rejects(subjects, item.line.slice(0, length))) rejectedTruncations++;
      else {
        findings.push({
          kind: "truncation-accepted", label: item.label,
          detail: "prefix of " + length + " of " + item.line.length + " characters decoded",
        });
      }
    }
  }

  let rejectedMalformed = 0;
  for (const item of input.malformedLines) {
    // The codec throws on a value that is not text, which would pass for a real refusal.
    const line: unknown = item.line;
    if (typeof line !== "string") {
      findings.push({ kind: "malformed-unchecked", label: item.label, detail: "line is not a string (" + typeof line + ")" });
    } else if (rejects(subjects, line)) rejectedMalformed++;
    else findings.push({ kind: "malformed-accepted", label: item.label, detail: "malformed line decoded" });
  }

  const counts: PresetMatrixCounts = {
    presets: input.presets.length, validPresets,
    wallets: input.wallets.length, publicWallets, privateWallets,
    wellFormedLines: input.wellFormedLines.length, acceptedLines, truncations, rejectedTruncations,
    malformedLines: input.malformedLines.length, rejectedMalformed,
  };
  const empty = counts.presets === 0 || counts.wallets === 0 || counts.wellFormedLines === 0 || counts.malformedLines === 0;
  return { verdict: findings.length !== 0 ? "fail" : empty ? "incomplete" : "pass", counts, findings };
}
