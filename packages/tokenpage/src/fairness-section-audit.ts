/**
 * Read-only audit of what a token page will show.
 *
 * It takes the composed parts and never composes them itself.
 * Re-composing would only compare a builder with its own output.
 * Parts can be cached, mixed or edited before they are shown.
 * This audit finds that.
 *
 * Four sections are audited, in this order:
 * - identity: does the address name one token, with known fields;
 * - launch: does the shown phase follow from the graduation section (`graduationPhase`), or from the
 *   raise when the page has no such section (`launchPhase`);
 * - fairness: is the shown line the one the flow gives (`fairnessVerdict`);
 * - holders: do the shares prove the shown level (`HOLDER_CONCENTRATION_THRESHOLDS`).
 *
 * Every finding has one kind, and the kinds stay apart in each status:
 * - "defect": a part is malformed, or two parts contradict each other;
 * - "gap": something was not supplied, not read, or could not be read;
 * - "warning": the parts agree, and a reader must see it.
 *
 * "complete" means that nothing is missing, contradictory or worth a warning.
 * It is not a safety verdict. No finding here means "safe".
 *
 * Malformed parts are reported and never repaired. Only a non-object input throws.
 * Details hold fixed text and checked numbers, never text copied from the input.
 */
import {
  HOLDER_CONCENTRATION_THRESHOLDS, type HoldersConcentrationLevel, type HoldersSection,
} from "./holders-section.js";
import {
  addressProblem, IDENTITY_FIELD_TEXT, INVALID_ADDRESS_TEXT,
  type IdentityFields, type IdentitySection, type InvalidAddressReason,
} from "./identity-section.js";
import { fairnessVerdict, graduationPhase, launchPhase, type LaunchState, type Phase, type TokenPage } from "./page.js";
import type { GraduationSection } from "./tokenpage-graduation-progress.js";

/** The audited sections, in report order. */
export const FAIRNESS_AUDIT_SECTIONS = Object.freeze(["identity", "launch", "fairness", "holders"] as const);
export type FairnessAuditSection = (typeof FAIRNESS_AUDIT_SECTIONS)[number];

export type FairnessAuditKind = "defect" | "gap" | "warning";

function rule<S extends FairnessAuditSection, K extends FairnessAuditKind>(section: S, kind: K) {
  return Object.freeze({ section, kind });
}

/** Every finding code with its section and kind. The key order is the report order. */
export const FAIRNESS_AUDIT_CODES = Object.freeze({
  "identity-missing": rule("identity", "gap"),
  "identity-malformed": rule("identity", "defect"),
  /** The page view has no usable token identity of its own. */
  "page-identity-malformed": rule("identity", "defect"),
  /** `addressProblem` refuses the audited address. */
  "address-invalid": rule("identity", "defect"),
  /** The page view names another mint than the identity section. */
  "page-mint-mismatch": rule("identity", "defect"),
  /** The stated state does not follow from the section's content. */
  "identity-state-mismatch": rule("identity", "defect"),
  /** The address was read, and no token mint is there. */
  "identity-not-found": rule("identity", "defect"),
  "identity-not-read": rule("identity", "gap"),
  "identity-unavailable": rule("identity", "gap"),
  "identity-field-unknown": rule("identity", "gap"),
  "identity-field-unavailable": rule("identity", "gap"),
  /** The page view shows another value than the observed identity field. */
  "identity-field-mismatch": rule("identity", "defect"),
  /** A registry gives another value than the observed one. */
  "identity-field-disputed": rule("identity", "warning"),

  "launch-missing": rule("launch", "gap"),
  /** `launchPhase` refuses the raise figures, or the reserve share is out of range. */
  "launch-malformed": rule("launch", "defect"),
  /** The page view shows "unknown", or a phase that this audit does not know. */
  "phase-unknown": rule("launch", "gap"),
  /** The page view shows another phase than its graduation section, or than its raise when it has no section. */
  "phase-mismatch": rule("launch", "defect"),

  "flow-missing": rule("fairness", "gap"),
  "flow-malformed": rule("fairness", "defect"),
  "verdict-missing": rule("fairness", "gap"),
  /** A verdict is shown without a usable flow figure behind it. */
  "verdict-unsupported": rule("fairness", "defect"),
  "verdict-mismatch": rule("fairness", "defect"),
  /** Expected early on the curve, and still no evidence. */
  "late-flow-unrecorded": rule("fairness", "gap"),
  /** A verified graduation ended the curve, so a verdict of "yet" cannot come true any more. */
  "late-flow-absent-after-graduation": rule("fairness", "gap"),
  "late-buyers-down": rule("fairness", "warning"),

  "holders-missing": rule("holders", "gap"),
  "holders-malformed": rule("holders", "defect"),
  "holders-mint-mismatch": rule("holders", "defect"),
  "holders-not-read": rule("holders", "gap"),
  "holders-unavailable": rule("holders", "gap"),
  /** The balances do not account for all of supply. */
  "holders-partial": rule("holders", "gap"),
  /** One owner can hold many token accounts. */
  "holders-by-account": rule("holders", "gap"),
  "holder-count-unknown": rule("holders", "gap"),
  "holder-count-mismatch": rule("holders", "defect"),
  "clusters-not-read": rule("holders", "gap"),
  "clusters-unavailable": rule("holders", "gap"),
  "concentration-unknown": rule("holders", "gap"),
  "concentration-unavailable": rule("holders", "gap"),
  "concentration-malformed": rule("holders", "defect"),
  /** Shares from a partial scan are shown as exact. */
  "concentration-bound-overstated": rule("holders", "defect"),
  /** The shares and thresholds give another level. */
  "concentration-level-mismatch": rule("holders", "defect"),
  "page-concentration-malformed": rule("holders", "defect"),
  /** The page view and the section cannot both be right about the top ten. */
  "page-concentration-mismatch": rule("holders", "defect"),
  "concentration-high": rule("holders", "warning"),
  "concentration-elevated": rule("holders", "warning"),
} as const satisfies Record<string, { section: FairnessAuditSection; kind: FairnessAuditKind }>);
export type FairnessAuditCode = keyof typeof FAIRNESS_AUDIT_CODES;

const CODE_ORDER = Object.keys(FAIRNESS_AUDIT_CODES) as FairnessAuditCode[];

/** The part of the page view this audit reads. Every `TokenPage` is one. */
export type FairnessAuditPageView = Pick<TokenPage, "identity" | "flow" | "concentration" | "graduation"> & {
  /** "unknown" also for a surface that has no phase to show. */
  phase: Phase;
  /** Null when the raise was not read. */
  launch: LaunchState | null;
};

/** Null always means "the page has no such part"; it is a gap, never a pass. */
export interface TokenPageFairnessAuditInput {
  readonly page: FairnessAuditPageView | null;
  /** The fairness line as the surface shows it. */
  readonly shownVerdict: string | null;
  readonly identity: IdentitySection | null;
  readonly holders: HoldersSection | null;
}

export interface FairnessAuditFinding {
  readonly section: FairnessAuditSection;
  readonly code: FairnessAuditCode;
  readonly kind: FairnessAuditKind;
  /** Set only for findings about one identity field. */
  readonly field: keyof IdentityFields | null;
  readonly detail: string;
}

/** Worst finding first: defect, then gap, then warning. */
export type FairnessAuditStatus = "defective" | "incomplete" | "warned" | "complete";

export interface TokenPageFairnessAudit {
  readonly status: FairnessAuditStatus;
  readonly sections: Readonly<Record<FairnessAuditSection, FairnessAuditStatus>>;
  /** The audited address as supplied. Null when no part names one. */
  readonly address: string | null;
  readonly addressProblem: InvalidAddressReason | null;
  /** The phase that the graduation section gives, or the raise figures when there is no section,
   * whatever the page shows. Parts of another token never count: the phase is then "unknown".
   */
  readonly phase: Phase;
  /** The verdict the flow figures give; null without usable figures. */
  readonly verdict: string | null;
  /** The highest level the shown shares prove for `address`. Shares of another token
   * never count, and "unknown" is not a calm level.
   */
  readonly concentration: HoldersConcentrationLevel;
  /** In `FAIRNESS_AUDIT_CODES` order, then in identity field order. */
  readonly findings: readonly FairnessAuditFinding[];
}

type Loose = Record<string, unknown>;
type Report = (code: FairnessAuditCode, detail: string, field?: keyof IdentityFields) => void;

const FIELD_LABELS: Readonly<Record<keyof IdentityFields, string>> = Object.freeze({
  name: "Name",
  symbol: "Symbol",
  decimals: "Decimals",
  supply: "Supply",
  mintAuthority: "Mint authority",
  freezeAuthority: "Freeze authority",
});
const FIELD_NAMES = Object.keys(FIELD_LABELS) as (keyof IdentityFields)[];
/** The identity fields that the page view shows a second time. */
const PAGE_FIELDS: readonly (keyof IdentityFields)[] = ["name", "symbol", "decimals"];
const MAX_BPS = 10_000;
const U8_MAX = 255;
const U64_MAX = (1n << 64n) - 1n;

function looseOf(value: unknown): Loose | null {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value as Loose : null;
}

function isBps(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= MAX_BPS;
}

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

/** Both limits as published. Shares below them prove no level on their own. */
function provenLevel(top1Bps: number, top10Bps: number): "high" | "elevated" | null {
  for (const level of ["high", "elevated"] as const) {
    const limit = HOLDER_CONCENTRATION_THRESHOLDS[level];
    if (top1Bps >= limit.top1Bps || top10Bps >= limit.top10Bps) return level;
  }
  return null;
}

/** False for an observed value that `composeIdentitySection` could not have built. */
function isUsableValue(name: keyof IdentityFields, value: unknown): boolean {
  switch (name) {
    case "name":
    case "symbol":
      return typeof value === "string" && value.trim().length > 0;
    case "decimals":
      return isCount(value) && value <= U8_MAX;
    case "supply":
      return typeof value === "bigint" && value >= 0n && value <= U64_MAX;
    case "mintAuthority":
    case "freezeAuthority": {
      const authority = looseOf(value);
      if (authority?.status === "revoked") return true;
      const holder = authority?.holder;
      return authority?.status === "present"
        && (holder === null || (typeof holder === "string" && addressProblem(holder) === null));
    }
  }
}

function auditFields(section: Loose, pageIdentity: Loose | null, report: Report): void {
  const fields = looseOf(section.fields);
  const read = FIELD_NAMES.map((name) => ({ name, field: looseOf(fields?.[name]) }));
  if (read.some(({ field }) => field === null
    || (field.state !== "observed" && field.state !== "unknown" && field.state !== "unavailable"))) {
    report("identity-malformed", "The identity section lacks a readable field.");
    return;
  }
  // An unresolved section already says that nothing on chain was read.
  const resolved = section.state !== "unresolved";
  for (const { name, field } of read as { name: keyof IdentityFields; field: Loose }[]) {
    const label = FIELD_LABELS[name];
    if (field.state === "unknown") {
      const reason = field.reason;
      const text = typeof reason === "string" && Object.hasOwn(IDENTITY_FIELD_TEXT, reason)
        ? IDENTITY_FIELD_TEXT[reason as keyof typeof IDENTITY_FIELD_TEXT]
        : "Not known.";
      if (resolved) report("identity-field-unknown", label + ": " + text, name);
    } else if (field.state === "unavailable") {
      if (resolved) report("identity-field-unavailable", label + ": " + IDENTITY_FIELD_TEXT["source-error"], name);
    } else if (!isUsableValue(name, field.value) || !Array.isArray(field.disagreeing)) {
      report("identity-malformed", label + ": observed, but without a usable value or registry list.", name);
    } else {
      if (pageIdentity !== null && PAGE_FIELDS.includes(name) && pageIdentity[name] !== field.value) {
        report("identity-field-mismatch", label + ": the page view shows another value.", name);
      }
      if (field.disagreeing.length > 0) {
        report("identity-field-disputed",
          label + ": registries that differ: " + field.disagreeing.length.toString() + ".", name);
      }
    }
  }
  const named = read.some(({ name, field }) => (name === "name" || name === "symbol") && field?.state === "observed");
  if (resolved && section.state !== (named ? "identified" : "unidentified")) {
    report("identity-state-mismatch", "The identity state does not fit its name and symbol.");
  }
}

function auditIdentity(
  section: Loose | null, problem: InvalidAddressReason | null, pageIdentity: Loose | null, report: Report,
): void {
  if (section === null) return;
  const { state, reason } = section;
  // The address text alone decides this state.
  if ((state === "invalid-address") !== (problem !== null) || (problem !== null && reason !== problem)) {
    report("identity-state-mismatch", "The identity state does not fit the address text.");
  }
  if (state === "invalid-address") return;
  if (state === "not-found") {
    report("identity-not-found", reason === "not-a-mint"
      ? "The account at this address is not a token mint."
      : "No account exists at this address.");
    return;
  }
  if (state === "unresolved") {
    if (reason === "source-error") report("identity-unavailable", "The address could not be read.");
    else report("identity-not-read", "The address has not been read yet.");
  } else if (state !== "identified" && state !== "unidentified") {
    report("identity-malformed", "The identity section has no known state.");
    return;
  }
  auditFields(section, pageIdentity, report);
}

/** Returns the phase of the graduation section, or of the raise figures when there is no section, or null. */
function auditLaunch(page: Loose | null, report: Report): Phase | null {
  const shown = page?.phase;
  const launch = page?.launch ?? null;
  const section = page?.graduation ?? null;
  let phase: Phase | null = null;
  if (launch === null) {
    report("launch-missing", "No raise figures were supplied.");
  } else {
    try {
      phase = launchPhase(launch as LaunchState);
    } catch {
      report("launch-malformed", "The raise figures give no phase.");
    }
    if (phase !== null && !isBps((launch as LaunchState).reservedReleasedBps)) {
      report("launch-malformed", "The released reserve is not within 0 to 10000 bps.");
    }
  }
  // The raise says nothing about a migration, so a section replaces its answer, also with "unknown".
  if (section !== null) phase = graduationPhase(section as GraduationSection);
  if (page === null) return null;
  const known = shown === "curve" || shown === "target-reached" || shown === "graduated";
  const says = (section === null ? "The raise figures say " : "The graduation section says ") + (phase ?? "nothing either") + ".";
  // Next to a section, "unknown" is a claim, and it can be wrong. Without one, the surface has no phase to show.
  const stated = known || (shown === "unknown" && section !== null);
  if (stated && phase !== null && shown !== phase) {
    report("phase-mismatch", "The page shows " + shown + ". " + says);
  } else if (!known) {
    report("phase-unknown", "The page shows no known phase. " + says);
  }
  return phase;
}

/** Returns the verdict of the flow figures, or null. */
function auditFairness(page: Loose | null, shown: unknown, phase: Phase | null, report: Report): string | null {
  const flow = looseOf(page?.flow);
  const late = flow?.lateBuyerNetLamports;
  let verdict: string | null = null;
  if (page === null || page.flow === null || page.flow === undefined) {
    report("flow-missing", "No flow figures were supplied.");
  } else if (typeof late !== "bigint") {
    // `fairnessVerdict` would print NaN as if it were lamports.
    report("flow-malformed", "The late-buyer flow is not a bigint of lamports.");
  } else {
    verdict = fairnessVerdict(page as unknown as TokenPage);
    if (late < 0n) {
      report("late-buyers-down", "Late buyers are net down " + (-late).toString() + " lamports.");
    } else if (late === 0n) {
      if (phase === "graduated") {
        report("late-flow-absent-after-graduation", "The curve is over, but no late-buyer flow is recorded.");
      } else {
        report("late-flow-unrecorded", "No late-buyer flow is recorded.");
      }
    }
  }
  if (shown === null || shown === undefined) {
    if (verdict !== null) report("verdict-missing", "The page shows no fairness line.");
  } else if (verdict === null) {
    report("verdict-unsupported", "A fairness line is shown without usable flow figures.");
  } else if (shown !== verdict) {
    report("verdict-mismatch", "The shown fairness line is not the one the flow gives.");
  }
  return verdict;
}

interface ProvenShares {
  /** Null when no usable largest-holder share was supplied. */
  top1Bps: number | null;
  top10Bps: number;
  /** True only for an exact owner distribution, the one basis for a calm level. */
  exact: boolean;
}

/** Returns the shares the section proves, or null. */
function auditHolders(section: Loose | null, report: Report): ProvenShares | null {
  if (section === null) return null;
  if (section.state === "unknown" || section.state === "unavailable") {
    if (section.state === "unknown") report("holders-not-read", "Holder balances were not read.");
    else report("holders-unavailable", "The holder source could not answer.");
    return null;
  }
  const { coverage, identity } = section;
  const shares = looseOf(section.concentration);
  const clusters = looseOf(section.clusters);
  if (section.state !== "observed" || shares === null || clusters === null
    || (coverage !== "complete" && coverage !== "partial") || (identity !== "owner" && identity !== "token-account")) {
    report("holders-malformed", "The holders section has no readable state, scope or parts.");
    return null;
  }
  if (clusters.state === "unavailable") report("clusters-unavailable", "Cluster evidence could not be read.");
  else if (clusters.state === "unknown") report("clusters-not-read", "No cluster evidence was gathered.");
  else if (clusters.state !== "observed") report("holders-malformed", "The cluster evidence has no known state.");

  const byAccount = identity === "token-account";
  if (byAccount) report("holders-by-account", "Balances are per token account, not per owner.");
  const partial = coverage === "partial" || shares.bound === "at-least";
  if (partial) report("holders-partial", "The balances do not account for all of supply.");

  if (shares.state === "unknown" || shares.state === "unavailable") {
    if (shares.state === "unknown") report("concentration-unknown", "The balances give no share of supply.");
    else report("concentration-unavailable", "The shares of supply could not be read.");
    return null;
  }
  const { bound, top1Bps, top5Bps, top10Bps, level } = shares;
  if (shares.state !== "observed" || (bound !== "exact" && bound !== "at-least")
    || !isBps(top1Bps) || !isBps(top5Bps) || !isBps(top10Bps) || top1Bps > top5Bps || top5Bps > top10Bps) {
    report("concentration-malformed", "The shares are not rising steps within 0 to 10000 bps.");
    return null;
  }
  if (coverage === "partial" && bound === "exact") {
    report("concentration-bound-overstated", "A partial scan proves lower bounds only.");
  }
  const exact = !partial && !byAccount;
  const expected = provenLevel(top1Bps, top10Bps) ?? (exact ? "below-thresholds" : "unknown");
  if (level !== expected) {
    report("concentration-level-mismatch", "The shown level is not the proven one, " + expected + ".");
  }
  return { top1Bps, top10Bps, exact };
}

/** Which token the holder figures belong to. A part that names no mint is never tied. */
interface MintTies {
  /** The page view and the holders section name one mint, so their figures can be compared. */
  pageToHolders: boolean;
  /** The part names the audited address, so its shares count towards the level. */
  pageToAddress: boolean;
  holdersToAddress: boolean;
}

function auditConcentration(
  shown: ProvenShares | null, page: Loose | null, holders: Loose | null, ties: MintTies, report: Report,
): HoldersConcentrationLevel {
  const count = looseOf(holders?.holderCount);
  const pageShares = looseOf(page?.concentration);
  if (holders !== null && count?.state !== "observed") {
    report("holder-count-unknown", "The number of holders is not known.");
  }
  let pageTop10: number | null = null;
  if (page !== null) {
    if (pageShares === null || !isBps(pageShares.top10Bps) || !isCount(pageShares.holders)) {
      report("page-concentration-malformed", "The page view has no usable holder figures.");
    } else {
      pageTop10 = pageShares.top10Bps;
      if (ties.pageToHolders && count?.state === "observed" && count.value !== pageShares.holders) {
        report("holder-count-mismatch", "The page view and the section give different holder counts.");
      }
    }
  }
  if (ties.pageToHolders && shown !== null && pageTop10 !== null
    && (shown.exact ? pageTop10 !== shown.top10Bps : pageTop10 < shown.top10Bps)) {
    report("page-concentration-mismatch", "The page view says " + pageTop10.toString() + " bps for the top ten. The section says "
      + (shown.exact ? "" : "at least ") + shown.top10Bps.toString() + " bps.");
  }
  // Shares of another token say nothing about this one.
  const proven = ties.holdersToAddress ? shown : null;
  // The page figure can raise the level. It has no stated scope, so it never calms one.
  const top1 = proven?.top1Bps ?? null;
  const top10 = Math.max(proven?.top10Bps ?? 0, ties.pageToAddress ? pageTop10 ?? 0 : 0);
  const level = provenLevel(top1 ?? 0, top10);
  if (level === null) return proven?.exact === true ? "below-thresholds" : "unknown";
  const limit = HOLDER_CONCENTRATION_THRESHOLDS[level];
  report(level === "high" ? "concentration-high" : "concentration-elevated",
    "Largest holder: " + (top1 === null ? "not known" : top1.toString() + " bps") + " (limit " + limit.top1Bps.toString()
    + "). Top ten: " + top10.toString() + " bps (limit " + limit.top10Bps.toString() + ").");
  return level;
}

function worstOf(findings: readonly FairnessAuditFinding[]): FairnessAuditStatus {
  if (findings.some((finding) => finding.kind === "defect")) return "defective";
  if (findings.some((finding) => finding.kind === "gap")) return "incomplete";
  return findings.length > 0 ? "warned" : "complete";
}

/** Audits the identity, launch, fairness and holders parts of a page. */
export function summarizeTokenPageFairnessAudit(input: TokenPageFairnessAuditInput): TokenPageFairnessAudit {
  const parts = looseOf(input);
  if (parts === null) throw new TypeError("token page audit input must be an object");
  const findings: FairnessAuditFinding[] = [];
  const report: Report = (code, detail, field) => {
    findings.push({ ...FAIRNESS_AUDIT_CODES[code], code, field: field ?? null, detail });
  };

  // A part that names no token is not used.
  const identityPart = looseOf(parts.identity);
  const identity = typeof identityPart?.address === "string" ? identityPart : null;
  if (parts.identity === null || parts.identity === undefined) {
    report("identity-missing", "No identity section was supplied.");
  } else if (identity === null) {
    report("identity-malformed", "The identity section has no address text.");
  }
  const page = looseOf(parts.page);
  const pageIdentityPart = looseOf(page?.identity);
  const pageIdentity = typeof pageIdentityPart?.mint === "string" ? pageIdentityPart : null;
  if (parts.page !== null && parts.page !== undefined && pageIdentity === null) {
    report("page-identity-malformed", "The page view names no mint.");
  }
  const holdersPart = looseOf(parts.holders);
  const holders = typeof holdersPart?.mint === "string" ? holdersPart : null;
  if (parts.holders === null || parts.holders === undefined) {
    report("holders-missing", "No holders section was supplied.");
  } else if (holders === null) {
    report("holders-malformed", "The holders section names no mint.");
  }

  const address = (identity?.address ?? pageIdentity?.mint ?? holders?.mint ?? null) as string | null;
  const problem = address === null ? null : addressProblem(address);
  if (problem !== null) report("address-invalid", INVALID_ADDRESS_TEXT[problem]);
  const sameToken = pageIdentity === null || pageIdentity.mint === address;
  if (!sameToken) report("page-mint-mismatch", "The page view is for another mint.");
  if (holders !== null && holders.mint !== address) {
    report("holders-mint-mismatch", "The holders section is for another mint.");
  }

  // Fields of another token always differ, so the mint finding stands for them.
  auditIdentity(identity, problem, sameToken ? pageIdentity : null, report);
  const phase = auditLaunch(page, report);
  const verdict = auditFairness(page, parts.shownVerdict, phase, report);
  const ties: MintTies = {
    pageToHolders: pageIdentity !== null && holders !== null && pageIdentity.mint === holders.mint,
    pageToAddress: pageIdentity !== null && pageIdentity.mint === address,
    holdersToAddress: holders !== null && holders.mint === address,
  };
  const concentration = auditConcentration(auditHolders(holders, report), page, holders, ties, report);

  // The sort is stable, so findings of one code keep the identity field order.
  findings.sort((a, b) => CODE_ORDER.indexOf(a.code) - CODE_ORDER.indexOf(b.code));
  const statusOf = (section: FairnessAuditSection) => worstOf(findings.filter((finding) => finding.section === section));
  return {
    status: worstOf(findings),
    sections: {
      identity: statusOf("identity"),
      launch: statusOf("launch"),
      fairness: statusOf("fairness"),
      holders: statusOf("holders"),
    },
    address,
    addressProblem: problem,
    phase: ties.pageToAddress ? phase ?? "unknown" : "unknown",
    verdict,
    concentration,
    findings,
  };
}
