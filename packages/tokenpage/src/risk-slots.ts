/**
 * Risk slots: the token page risk read model.
 *
 * Source: docs/bark/engineering/risk-states/SPEC.md (cited as RS).
 * RS R-2 wants every section 2 flag id on the page.
 * A flag is never missing from the page. It is unknown or unavailable.
 * This module builds exactly that. It is pure and fetches nothing.
 *
 * `buildRiskSection` in risk-section.ts lists only the facts it gets.
 * This module adds the fixed-slot view over the same states.
 *
 * Rules kept here, each tested in test/risk-slots.test.ts:
 * - A slot with no input is unavailable, reason `not-integrated`.
 * - `source-match` is always unavailable, `definition-pending` (R-9).
 * - LP lock never reads "unlocked" (L-3, L-5, L-6, L-8).
 * - Coverage is "complete" only when every slot was observed.
 * - Reasons are codes with the exact RS 1.2 display text (S-5).
 * - Bark wording never says safe, clean, trusted or scam (S-6).
 * - A zero or absent setting names its live authority (S-17).
 *
 * Inputs are structural: states, codes, amounts and times.
 * Malformed input is refused with a TypeError, never coerced.
 * Error messages name the slot and field, never the rejected value.
 */

import type { Severity } from "./page.js";

/** The RS section 2 flag ids, in spec table order. */
export const RISK_SLOT_IDS: readonly RiskSlotId[] = Object.freeze([
  "mint-authority",
  "freeze-authority",
  "close-authority",
  "balance-authority",
  "metadata-authority",
  "transfer-fee",
  "transfer-fee-authority",
  "transfer-hook",
  "transfer-hook-authority",
  "pause-authority",
  "transfer-blocked",
  "lp-lock",
  "honeypot",
  "holder-concentration",
  "developer-history",
  "address-listing",
  "source-match",
] as const);

/** Reviewed locker programs and the only display names Bark uses for them (as in packages/venues/src/lp-protection.ts). */
export const RISK_SLOT_LP_LOCKERS: readonly { readonly programId: string; readonly name: string }[] = Object.freeze([
  Object.freeze({ programId: "LockrWmn6K5twhz3y9w1dQERbmgSaRkfnTeTKbpofwE", name: "Raydium LP-Lock" }),
  Object.freeze({ programId: "strmRqUCoQUgGUan5YhzUZa6KqdzwX5L6FpUxfmKg5m", name: "Streamflow" }),
]);

export type RiskSlotId =
  | "mint-authority" | "freeze-authority" | "close-authority" | "balance-authority" | "metadata-authority"
  | "transfer-fee" | "transfer-fee-authority" | "transfer-hook" | "transfer-hook-authority" | "pause-authority"
  | "transfer-blocked" | "lp-lock" | "honeypot" | "holder-concentration" | "developer-history" | "address-listing"
  | "source-match";

/** Short labels taken from the RS section 2 "Flag" column. */
const SLOT_LABEL: Readonly<Record<RiskSlotId, string>> = {
  "mint-authority": "Mint authority",
  "freeze-authority": "Freeze authority",
  "close-authority": "Mint close authority",
  "balance-authority": "Balance authority (permanent delegate)",
  "metadata-authority": "Metadata authority",
  "transfer-fee": "Transfer fee",
  "transfer-fee-authority": "Transfer fee authority",
  "transfer-hook": "Transfer hook",
  "transfer-hook-authority": "Transfer hook authority",
  "pause-authority": "Pause authority",
  "transfer-blocked": "Transfers blocked",
  "lp-lock": "LP lock",
  "honeypot": "Transfer restrictions",
  "holder-concentration": "Holder concentration",
  "developer-history": "Developer history",
  "address-listing": "Address listing",
  "source-match": "Source match",
};

/**
 * Unknown reasons: a check ran but gave no usable answer.
 * `method-unpublished` is a proposal until Charlie answers RS Q1.
 * `lock-expired` comes from RS L-8, not from the 1.2 table.
 * It is labelled a proposal for that reason.
 */
export type RiskSlotUnknownReason =
  | "field-missing"
  | "no-provider-record"
  | "ambiguous"
  | "sources-disagree"
  | "method-unpublished"
  | "simulation-test-failure"
  | "lock-expired";

/** Unavailable reasons: Bark could not run the check this time. */
export type RiskSlotUnavailableReason =
  | "not-integrated"
  | "definition-pending"
  | "source-error"
  | "mainnet-read-off"
  | "venue-program-changed"
  | "no-lp-token";

export type RiskSlotReason = RiskSlotUnknownReason | RiskSlotUnavailableReason;

/**
 * The exact display text for each fixed reason (RS 1.2).
 * Three reasons carry a detail and are rendered by `reasonText`.
 */
export const RISK_SLOT_REASON_TEXT: Readonly<Record<Exclude<RiskSlotReason, "simulation-test-failure" | "lock-expired">, string>> = Object.freeze({
  "field-missing": "Not known: the source did not report this.",
  "no-provider-record": "Not known: the source has no analysis for this token.",
  "ambiguous": "Not known: the source's answer does not say either way.",
  "sources-disagree": "Not known: sources disagree.",
  "method-unpublished": "Not known: the source does not publish how it measures this.",
  "not-integrated": "Unavailable — analysis not integrated",
  "definition-pending": "Unavailable — definition pending",
  "source-error": "Unavailable: the source could not be reached. Try again later.",
  "mainnet-read-off": "Unavailable: mainnet reads are off.",
  "venue-program-changed": "unavailable: venue program changed",
  // Wording from RS L-6: only a curve lacks an LP token.
  "no-lp-token": "No LP token exists before graduation.",
});

/** A check that ran and answered: present or absent. */
export interface RiskSlotObservedInput {
  readonly state: "observed";
  /** True: the condition was found. False: not found, in scope only. */
  readonly present: boolean;
  /** Required when present, refused when absent. */
  readonly severity?: Severity;
  /** Optional caller note. It is checked for contradictions but never displayed: the row text is generated. */
  readonly sentence?: string;
  /** Slot of an on-chain read (RS S-10). */
  readonly slot?: number;
  /** Commitment of an on-chain read (RS S-10). */
  readonly commitment?: "confirmed" | "finalized";
  readonly source: string;
  /** Unix seconds of the observation. */
  readonly observedAt: number;
  readonly evidence?: string;
  /**
   * Structural origin (RS S-10, S-11). "bark-read": Bark's own on-chain read, which needs slot and commitment.
   * "provider": a provider observation. Absent means bark-read, so slot and commitment are required.
   */
  readonly readKind?: "bark-read" | "provider";
  /** transfer-fee only: the fee rate in basis points read by Bark. */
  readonly feeBps?: number;
  /** transfer-fee only: the maximum fee in raw units; 0 means nothing is charged. */
  readonly feeCap?: bigint;
  /** Whether the Token-2022 extension exists; false means there is no such setting or authority. */
  readonly extensionPresent?: boolean;
  /** holder-concentration only (RS R-8). */
  readonly concentration?: RiskSlotConcentrationEvidence;
  /** developer-history only (RS section 2, TPS 4.6). */
  readonly developer?: RiskSlotDeveloperEvidence;
  /** address-listing only (RS section 2). */
  readonly listing?: RiskSlotListingEvidence;
}

/** RS R-8: concentration names population, N, denominator, exclusions, snapshot slot and truncated flag. */
export interface RiskSlotConcentrationEvidence {
  readonly population: "token-accounts" | "owners";
  readonly n: number;
  readonly denominator: "mint-supply";
  readonly exclusions: readonly string[];
  readonly snapshotSlot: number;
  readonly truncated: boolean;
}

/** Developer history names the deployer, its attribution method and prior-token count. */
export interface RiskSlotDeveloperEvidence {
  readonly deployer: string;
  readonly attribution: string;
  readonly priorTokens: number;
}

/** An address listing names the listed address and the provider list. */
export interface RiskSlotListingEvidence {
  readonly address: string;
  readonly list: string;
}

/** One source's value, listed when sources disagree (RS S-8). */
export interface RiskSlotSourceValue {
  readonly source: string;
  readonly value: string;
}

/** A check that ran but gave no usable answer. */
export interface RiskSlotUnknownInput {
  readonly state: "unknown";
  readonly reason: Exclude<RiskSlotUnknownReason, "lock-expired">;
  readonly source: string;
  /** Unix seconds of the attempt. */
  readonly observedAt: number;
  /** Required for `simulation-test-failure`, refused otherwise. */
  readonly detail?: string;
  /** Two or more sources for `sources-disagree`, refused otherwise. */
  readonly values?: readonly RiskSlotSourceValue[];
}

/** No check could be made. `no-lp-token` comes only from an LP input. */
export interface RiskSlotUnavailableInput {
  readonly state: "unavailable";
  readonly reason: Exclude<RiskSlotUnavailableReason, "no-lp-token">;
}

/**
 * Pool types for the LP lock slot.
 * - `lp-token`: a pool with a fungible LP token.
 * - `concentrated`: liquidity sits in position NFTs (RS L-5).
 * - `bonding-curve`: before graduation, no LP token exists (RS L-6).
 */
export type LpPoolType = "lp-token" | "concentrated" | "bonding-curve";

/** LP tokens or position liquidity observed burned. */
export interface LpBurnedPart {
  readonly kind: "burned";
  /** Stable identity of the evidence (burn or lock account), used to reject duplicates. */
  readonly evidenceId?: string;
  /** Raw LP units, or position liquidity units. */
  readonly amount: bigint;
  /** Who holds the fee rights (M1); null when not known. */
  readonly feeRights: string | null;
}

/** LP tokens or positions held by a named locker program (RS L-1, L-2). */
export interface LpLockerPart {
  readonly kind: "locker";
  /** Stable identity of the lock account, used to reject duplicates. */
  readonly evidenceId?: string;
  readonly amount: bigint;
  /** The locker's display name. */
  readonly locker: string;
  /** The locker's program id. */
  readonly lockerProgram: string;
  /** Unix seconds; null when the unlock time is not known or the lock is permanent. */
  readonly unlocksAt: number | null;
  /** True when the lock never unlocks. A null unlock time without it is not known. */
  readonly permanent?: boolean;
  /** Whether the lock can be cancelled (M1); null when not known. */
  readonly cancellable: boolean | null;
  readonly feeRights: string | null;
}

export type LpLockPart = LpBurnedPart | LpLockerPart;

/** One read of the primary pool's lock state (RS section 3). */
export interface RiskSlotLpInput {
  readonly state: "lp";
  readonly poolType: LpPoolType;
  readonly pool: string;
  readonly source: string;
  /** Unix seconds of the read. */
  readonly observedAt: number;
  /** All LP units, or all position liquidity. Refused for a curve. */
  readonly total?: bigint;
  /** Burns and named-locker holds that were observed. */
  readonly parts: readonly LpLockPart[];
  /** Slot of the on-chain LP read (RS S-10, L-2). */
  readonly slot?: number;
  /** Commitment of the on-chain LP read (RS S-10, L-2). */
  readonly commitment?: "confirmed" | "finalized";
  /** Why nothing was observed. Required exactly when parts is empty. */
  readonly unknownReason?: Exclude<RiskSlotUnknownReason, "lock-expired" | "sources-disagree" | "simulation-test-failure">;
  /** Other pools of the token that this read did not cover (RS L-7). */
  readonly otherPoolsNotChecked: number;
}

export type RiskSlotInput =
  | RiskSlotObservedInput | RiskSlotUnknownInput | RiskSlotUnavailableInput | RiskSlotLpInput | RiskSlotSellInput;

export interface RiskSlotsInput {
  /** Unix seconds of "now", used only to expire locks (RS L-8). */
  readonly now: number;
  /** Inputs by slot id. A missing id is a slot nobody checked. */
  readonly slots: Readonly<Partial<Record<RiskSlotId, RiskSlotInput>>>;
}

/** One LP part as the page states it. */
export interface LpLockPartRow {
  readonly kind: "burned" | "locker";
  readonly amount: bigint;
  /** The share of `total` as display text, rounded down. */
  readonly share: string;
  readonly locker: string | null;
  readonly lockerProgram: string | null;
  readonly unlocksAt: number | null;
  readonly cancellable: boolean | null;
  readonly feeRights: string | null;
  /** A locker part whose unlock time has passed (RS L-8). */
  readonly expired: boolean;
  /** True when the lock never unlocks. */
  readonly permanent: boolean;
  /** Whether this locker part counts as observed protection (reviewed locker, known unlock, known cancellability, live). */
  readonly qualified: boolean;
  /** Stable identity of the evidence, or null when none was supplied. */
  readonly evidenceId: string | null;
}

/** A sell simulation result for the honeypot slot. Provider verdicts are not accepted here. */
export interface RiskSlotSellInput {
  readonly state: "sell-simulation";
  readonly outcome: "reverted" | "ran" | "failed";
  /** Whether the revert was attributed to a transfer restriction. */
  readonly attributed?: boolean;
  readonly source: string;
  readonly observedAt: number;
  readonly slot?: number;
  readonly commitment?: "confirmed" | "finalized";
  readonly detail?: string;
}

export interface LpLockDetail {
  readonly pool: string;
  readonly poolType: LpPoolType;
  readonly source: string;
  readonly observedAt: number;
  readonly total: bigint | null;
  readonly parts: readonly LpLockPartRow[];
  /** Units neither burned nor in a live lock. Null for a curve. */
  readonly notKnownAmount: bigint | null;
  readonly otherPoolsNotChecked: number;
}

/** A setting whose authority can still change it (RS S-17). */
export interface RiskSlotChangeableBy {
  readonly id: RiskSlotId;
  /** "present": observed present. "not-known": unknown or unavailable. */
  readonly authority: "present" | "not-known";
}

export interface RiskSlotRow {
  readonly id: RiskSlotId;
  readonly label: string;
  readonly state: "observed" | "unknown" | "unavailable";
  /**
   * The risk finding of an observed flag: "present" or "absent".
   * Null on unknown and unavailable rows. Null on an observed LP row too:
   * a burn or a lock is neither a risk finding nor its absence.
   */
  readonly finding: "present" | "absent" | null;
  /** Severity of a present finding; null on every other row. */
  readonly severity: Severity | null;
  /** The reason code of an unknown or unavailable row; else null. */
  readonly reason: RiskSlotReason | null;
  /** What the page says on this row. */
  readonly text: string;
  readonly source: string | null;
  readonly observedAt: number | null;
  readonly evidence: string | null;
  /** Each source's value when sources disagree; else empty. */
  readonly values: readonly RiskSlotSourceValue[];
  /** The LP read behind the `lp-lock` row, else null. */
  readonly lp: LpLockDetail | null;
  /** Set when an absent setting can still be changed (RS S-17). */
  readonly changeableBy: RiskSlotChangeableBy | null;
}

export interface RiskSlotsCoverage {
  /** Always the number of spec ids, never only the supplied ones. */
  readonly total: number;
  readonly observed: number;
  readonly unknown: number;
  readonly unavailable: number;
  /** Observed rows whose finding is present. */
  readonly present: number;
  /**
   * "complete" only when no slot is unknown or unavailable.
   * It counts answered checks. It never means the token has no risk.
   * It cannot happen today: `source-match` has no approved method.
   */
  readonly summary: "complete" | "partial" | "none-observed";
  /** For example "3 checks not known"; null only when complete (R-3). */
  readonly notKnownText: string | null;
}

export interface RiskSlots {
  /** One row per spec id, in RS section 2 order. */
  readonly rows: readonly RiskSlotRow[];
  /**
   * The most severe present finding. Ties go to the earlier id.
   * Null means none was observed. That is not "no risk" (RS R-3).
   */
  readonly highest: RiskSlotRow | null;
  readonly coverage: RiskSlotsCoverage;
}

/** RS S-17: each setting and the authority that can change it. */
const SETTING_AUTHORITY: Readonly<Partial<Record<RiskSlotId, { id: RiskSlotId; name: string }>>> = {
  "transfer-fee": { id: "transfer-fee-authority", name: "fee authority" },
  "transfer-hook": { id: "transfer-hook-authority", name: "hook authority" },
  "transfer-blocked": { id: "pause-authority", name: "pause authority" },
};

const SEVERITY_RANK: Readonly<Record<Severity, number>> = { high: 0, medium: 1, low: 2 };

/**
 * RS S-6 lexical backstop: the wording screen of packages/evidence/src/evidence.ts (`neutralText`).
 * The three patterns are copied from there, because this package does not depend on that one; a test
 * reads both files and fails when they differ. One difference is deliberate: that screen admits an
 * account address that spells a listed term by chance. This one refuses it.
 */
const FORBIDDEN_WORDING = /safe|clean|trusted|scam/i;
/** Draws nothing: zero-width characters, soft hyphen, variation selectors, blank fillers. */
const INVISIBLE = /[\p{Default_Ignorable_Code_Point}\u2800]/gu;
/** Breaks or reorders the text around it: controls, line separators, bidirectional controls. */
const DISRUPTIVE = /[\p{Cc}\p{Zl}\p{Zp}\p{Bidi_Control}]/u;

/** The invisible characters that still take up room. NFKC has already folded the Hangul fillers together. */
const BLANK_CELL = /[\u115f\u1160\u2800]/gu;

/**
 * Whether the text matches the pattern in any way a reader can see it.
 *
 * A zero-width character joins its neighbours: "s\u200bafe" reads "safe". A blank cell parts them:
 * "is\u2800active" reads "is active", which only a pattern with a word boundary can tell from "isactive".
 * So the text is matched as written, with every invisible character removed, and with each blank cell as
 * a space. Only the match sees these readings: what the page shows stays as supplied.
 */
export function readsAs(pattern: RegExp, value: string): boolean {
  const text = value.normalize("NFKC");
  return [text, text.replace(INVISIBLE, ""), text.replace(BLANK_CELL, " ").replace(INVISIBLE, "")]
    .some((reading) => pattern.test(reading));
}

/** Whether text shows something and holds nothing that breaks or reorders the line it stands on. */
export function isPlainLine(value: string): boolean {
  return value.normalize("NFKC").replace(INVISIBLE, "").trim().length > 0 && !DISRUPTIVE.test(value);
}

function fail(id: string, message: string): never {
  throw new TypeError("risk slot " + id + ": " + message);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isSlotId(value: string): value is RiskSlotId {
  return (RISK_SLOT_IDS as readonly string[]).includes(value);
}

function requireText(record: Record<string, unknown>, field: string, id: string): string {
  const value = record[field];
  if (typeof value !== "string" || !isPlainLine(value)) {
    fail(id, field + " must be a non-empty single-line string");
  }
  return value;
}

/** Text that Bark shows as wording, screened by S-6. */
function requireWording(record: Record<string, unknown>, field: string, id: string): string {
  const value = requireText(record, field, id);
  if (readsAs(FORBIDDEN_WORDING, value)) fail(id, field + " uses wording RS S-6 forbids");
  return value;
}

/** The last second a JavaScript Date can show (8.64e15 ms). */
const MAX_SECONDS = 8_640_000_000_000;

function requireSeconds(value: unknown, field: string, id: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0 || value > MAX_SECONDS) {
    fail(id, field + " must be a nonnegative integer of unix seconds");
  }
  return value;
}

function requireObservedAt(record: Record<string, unknown>, id: string, now: number): number {
  const at = requireSeconds(record.observedAt, "observedAt", id);
  if (at > now) fail(id, "observedAt is later than now");
  return at;
}

function refuseField(record: Record<string, unknown>, field: string, id: string, why: string): void {
  if (record[field] !== undefined) fail(id, field + " " + why);
}

function isoTime(seconds: number): string {
  return new Date(seconds * 1000).toISOString().replace(".000Z", "Z");
}

/** The not-integrated row for a slot nobody supplied. */
function unavailableRow(id: RiskSlotId, reason: Exclude<RiskSlotUnavailableReason, "no-lp-token">): RiskSlotRow {
  return {
    id, label: SLOT_LABEL[id], state: "unavailable", finding: null, severity: null, reason,
    text: RISK_SLOT_REASON_TEXT[reason], source: null, observedAt: null, evidence: null,
    values: [], lp: null, changeableBy: null,
  };
}

function observedRow(id: RiskSlotId, record: Record<string, unknown>, now: number): RiskSlotRow {
  if (id === "lp-lock") fail(id, "an LP lock comes only from an LP read (RS L-3)");
  if (id === "honeypot") fail(id, "the honeypot slot comes only from a sell simulation");
  const sentence = record.sentence === undefined ? null : requireWording(record, "sentence", id);
  const source = requireText(record, "source", id);
  const observedAt = requireObservedAt(record, id, now);
  const evidence = record.evidence === undefined ? null : requireText(record, "evidence", id);
  let finding: "present" | "absent";
  let severity: Severity | null = null;
  if (record.present === true) {
    const rated: unknown = record.severity;
    if (typeof rated !== "string" || !Object.hasOwn(SEVERITY_RANK, rated)) {
      fail(id, "a present finding needs a severity of low, medium or high");
    }
    finding = "present";
    severity = rated as Severity;
  } else if (record.present === false) {
    refuseField(record, "severity", id, "is refused on an absent finding");
    finding = "absent";
  } else {
    return fail(id, "present must be true or false");
  }
  // Supplied optional fee and extension fields are validated whichever way `present` points.
  if (record.extensionPresent !== undefined && typeof record.extensionPresent !== "boolean") fail(id, "extensionPresent must be a boolean");
  if (record.feeBps !== undefined && (typeof record.feeBps !== "number" || !Number.isSafeInteger(record.feeBps) || record.feeBps < 0 || record.feeBps > 10_000)) fail(id, "feeBps must be an integer from 0 to 10000");
  if (record.feeCap !== undefined && (typeof record.feeCap !== "bigint" || record.feeCap < 0n)) fail(id, "feeCap must be a nonnegative bigint");
  const insufficient = insufficientEvidence(id, record);
  if (insufficient !== null) return unknownEvidenceRow(id, insufficient, source, observedAt);
  // RS S-2, S-3: the displayed wording is generated from the validated finding, never taken from the caller.
  if (sentence !== null) {
    const claimsAbsent = readsAs(/revoked|absent|not present|renounced|disabled|none/iu, sentence);
    const claimsPresent = readsAs(/\bpresent\b|\bset\b|\benabled\b|\bheld by\b/iu, sentence);
    if (finding === "present" && claimsAbsent) fail(id, "sentence contradicts a present finding");
    if (finding === "absent" && claimsPresent) fail(id, "sentence contradicts an absent finding");
  }
  const scope = readScope(record, id, source);
  const label = SLOT_LABEL[id];
  const generated = finding === "present" ? label + " present" : absentText(id, record);
  return {
    id, label, state: "observed", finding, severity, reason: null,
    text: generated + ". " + scope, source, observedAt, evidence, values: [], lp: null, changeableBy: null,
  };
}

const ABSENT_TEXT: Readonly<Partial<Record<RiskSlotId, string>>> = Object.freeze({
  "mint-authority": "Mint authority revoked",
  "freeze-authority": "Freeze authority revoked",
  "close-authority": "Mint close authority revoked",
  "balance-authority": "No permanent delegate",
  "metadata-authority": "Metadata authority revoked",
  "transfer-fee": "0 bps now",
  "transfer-fee-authority": "Transfer fee authority revoked",
  "transfer-hook": "no hook program now",
  "transfer-hook-authority": "Transfer hook authority revoked",
  "pause-authority": "Pause authority revoked",
  "transfer-blocked": "not paused now",
});

/** Display labels generated from validated source identifiers; caller prose is never displayed. */
const SOURCE_LABEL: Readonly<Record<string, string>> = Object.freeze({
  "mint-account": "mint account",
  "pool-read": "pool read",
  "sell-sim": "Bark sell simulation",
  "bark-sell-simulation": "Bark sell simulation",
  "goplus": "GoPlus (provider view)",
  "GoPlus": "GoPlus (provider view)",
  "rugcheck": "RugCheck (provider view)",
  "RugCheck": "RugCheck (provider view)",
  "read": "Bark read",
});

/** RS L-3: an LP row returns a known source identifier, or the neutral "lp-read"; caller prose never comes back as the source. */
function controlledLpSource(source: string): string {
  return Object.hasOwn(SOURCE_LABEL, source) || source === "lp-read" ? source : "lp-read";
}

function sourceLabel(source: string, provider: boolean): string {
  const known = Object.hasOwn(SOURCE_LABEL, source) ? SOURCE_LABEL[source] : undefined;
  if (known !== undefined) return known as string;
  return provider ? "a provider" : "Bark read";
}

function readKindOf(record: Record<string, unknown>, id: string): "bark-read" | "provider" {
  const kind = record.readKind;
  if (kind === undefined) return "bark-read";
  if (kind !== "bark-read" && kind !== "provider") fail(id, "readKind must be bark-read or provider");
  return kind;
}

function requireSlotCommitment(record: Record<string, unknown>, id: string): { slot: number; commitment: string } {
  const slot = record.slot;
  if (typeof slot !== "number" || !Number.isSafeInteger(slot) || slot < 0) fail(id, "an on-chain observation needs its slot");
  const commitment = record.commitment;
  if (commitment !== "confirmed" && commitment !== "finalized") fail(id, "an on-chain observation needs commitment confirmed or finalized");
  return { slot, commitment };
}

/** RS S-10: an on-chain observation names its slot and commitment. The origin is structural, never guessed from the name. */
function readScope(record: Record<string, unknown>, id: string, source: string): string {
  const kind = readKindOf(record, id);
  if (kind === "provider") {
    refuseField(record, "slot", id, "is refused on a provider observation");
    refuseField(record, "commitment", id, "is refused on a provider observation");
    return "Scope: " + sourceLabel(source, true) + ", fetched " + isoTime(record.observedAt as number) + " (provider cache age not published).";
  }
  const { slot, commitment } = requireSlotCommitment(record, id);
  return "Scope: " + sourceLabel(source, false) + " at slot " + String(slot) + " (" + commitment + ", " + isoTime(record.observedAt as number) + ").";
}

const CONCENTRATION_EXCLUSIONS: readonly string[] = ["curve", "pool", "burn", "team-vesting", "known-program-account"];

/** Flag-specific structural evidence (RS section 2, R-8). Returns a reason when the evidence is insufficient. */
function insufficientEvidence(id: RiskSlotId, record: Record<string, unknown>): RiskSlotUnknownReason | null {
  if (id === "holder-concentration") {
    const c = record.concentration;
    if (!isRecord(c)) return "field-missing";
    if (c.population !== "token-accounts" && c.population !== "owners") return "method-unpublished";
    if (typeof c.n !== "number" || !Number.isSafeInteger(c.n) || c.n <= 0) return "field-missing";
    if (c.denominator !== "mint-supply") return "method-unpublished";
    if (!Array.isArray(c.exclusions) || !c.exclusions.every((e) => typeof e === "string" && CONCENTRATION_EXCLUSIONS.includes(e))) return "field-missing";
    if (typeof c.snapshotSlot !== "number" || !Number.isSafeInteger(c.snapshotSlot) || c.snapshotSlot < 0) return "field-missing";
    if (typeof c.truncated !== "boolean") return "field-missing";
    return null;
  }
  if (id === "developer-history") {
    const d = record.developer;
    if (!isRecord(d)) return "method-unpublished";
    if (typeof d.deployer !== "string" || d.deployer.length === 0) return "field-missing";
    if (typeof d.attribution !== "string" || d.attribution.length === 0 || d.attribution === "unpublished") return "method-unpublished";
    if (typeof d.priorTokens !== "number" || !Number.isSafeInteger(d.priorTokens) || d.priorTokens < 0) return "field-missing";
    return null;
  }
  if (id === "address-listing") {
    const l = record.listing;
    if (!isRecord(l)) return "field-missing";
    if (typeof l.address !== "string" || l.address.length === 0 || typeof l.list !== "string" || l.list.length === 0) return "field-missing";
    return null;
  }
  return null;
}

function unknownEvidenceRow(id: RiskSlotId, reason: RiskSlotUnknownReason, source: string, observedAt: number): RiskSlotRow {
  return {
    id, label: SLOT_LABEL[id], state: "unknown", finding: null, severity: null, reason,
    text: RISK_SLOT_REASON_TEXT[reason as Exclude<RiskSlotReason, "simulation-test-failure" | "lock-expired">],
    source, observedAt, evidence: null, values: [], lp: null, changeableBy: null,
  };
}

/** Absent-finding wording that distinguishes zero charges, zero rates, missing extensions and revoked authorities. */
function absentText(id: RiskSlotId, record: Record<string, unknown>): string {
  const extension = record.extensionPresent;
  if (extension !== undefined && typeof extension !== "boolean") fail(id, "extensionPresent must be a boolean");
  if (id === "transfer-fee") {
    if (extension === false) return "No transfer fee extension";
    const bps = record.feeBps;
    const cap = record.feeCap;
    if (bps !== undefined && (typeof bps !== "number" || !Number.isSafeInteger(bps) || bps < 0 || bps > 10_000)) fail(id, "feeBps must be an integer from 0 to 10000");
    if (cap !== undefined && (typeof cap !== "bigint" || cap < 0n)) fail(id, "feeCap must be a nonnegative bigint");
    if (record.readKind === "provider") return "Transfer fee reported not charged (provider view)";
    if (bps === 0) return "0 bps now";
    if (cap === 0n) return "No transfer fee charged now; the fee rate is " + (bps === undefined ? "not known" : String(bps) + " bps") + " and the fee cap is 0";
    if (bps !== undefined && bps > 0) fail(id, "absent transfer-fee cannot have feeBps > 0 unless feeCap is 0");
    return "Transfer fee not charged now";
  }
  if (extension === false) {
    if (id === "transfer-hook" ) return "no hook program now";
    if (id === "transfer-hook-authority") return "No transfer hook extension";
    if (id === "transfer-fee-authority") return "No transfer fee extension";
    if (id === "pause-authority") return "No pause extension";
    if (id === "close-authority") return "No mint close authority extension";
    if (id === "balance-authority") return "No permanent delegate";
  }
  return ABSENT_TEXT[id] ?? SLOT_LABEL[id] + " not found";
}

function sellRow(id: RiskSlotId, record: Record<string, unknown>, now: number): RiskSlotRow {
  if (id !== "honeypot") fail(id, "a sell simulation belongs to the honeypot slot");
  const source = requireText(record, "source", id);
  if (source !== "sell-sim" && source !== "bark-sell-simulation") fail(id, "a sell simulation must come from Bark's own simulation");
  if (record.readKind !== undefined && record.readKind !== "bark-read") fail(id, "a sell simulation is a Bark read");
  const observedAt = requireObservedAt(record, id, now);
  // A simulation that did not run observed nothing on chain, so it needs no slot or commitment.
  // Optional fields that are supplied are still validated.
  if (record.outcome === "failed") {
    if (record.slot !== undefined && (typeof record.slot !== "number" || !Number.isSafeInteger(record.slot) || record.slot < 0)) fail(id, "slot must be a nonnegative integer");
    if (record.commitment !== undefined && record.commitment !== "confirmed" && record.commitment !== "finalized") fail(id, "commitment must be confirmed or finalized");
  }
  if (record.outcome !== "failed" && record.detail !== undefined) fail(id, "detail is only for a failed sell simulation");
  const scope = record.outcome === "failed" ? "" : readScope({ ...record, readKind: "bark-read" }, id, source);
  const base = { id, label: SLOT_LABEL[id], reason: null, source, observedAt, evidence: null, values: [], lp: null, changeableBy: null } as const;
  if (record.outcome === "reverted") {
    if (record.attributed !== undefined && typeof record.attributed !== "boolean") fail(id, "attributed must be a boolean");
    const text = record.attributed === true
      ? "A sell of this size reverted in simulation"
      : "The sell simulation reverted for an unattributed reason";
    return { ...base, state: "observed", finding: "present", severity: "high", text: text + ". " + scope };
  }
  refuseField(record, "attributed", id, "is only for a reverted sell");
  if (record.outcome === "ran") {
    // Unrated: a sell that ran is not an observed absence of transfer restrictions.
    return { ...base, state: "unknown", reason: "ambiguous", finding: null, severity: null,
      text: "Not known: the sell ran in simulation; proceeds were not checked. " + scope };
  }
  if (record.outcome === "failed") {
    const detail = record.detail === undefined ? "no reason given" : simulationDetail(record, id);
    return { ...base, state: "unknown", reason: "simulation-test-failure", finding: null, severity: null,
      text: "Not known: the sell could not be simulated (" + detail + ")." };
  }
  return fail(id, "outcome must be reverted, ran or failed");
}

/** Simulation failure explanations come from controlled reason codes, never caller prose. */
const SIMULATION_DETAIL: Readonly<Record<string, string>> = Object.freeze({
  "blockhash-expired": "blockhash expired",
  "test-wallet-unfunded": "the test wallet cannot pay fees or rent",
  "missing-account": "a required account is missing",
  "timeout": "the simulation timed out",
  "rpc-error": "the simulation node returned an error",
});

function simulationDetail(record: Record<string, unknown>, id: string): string {
  const detail = requireWording(record, "detail", id);
  return Object.hasOwn(SIMULATION_DETAIL, detail) ? SIMULATION_DETAIL[detail] as string : "no reason given";
}

const LP_UNLOCKED_WORDING = /unlocked|not\s+(?:currently\s+)?locked|(?<![0-9.])0+(?:\.0+)?\s*%[^.;]{0,40}?locked|locked\s*[:=]?\s*0+(?:\.0+)?\s*%(?![0-9])/iu;

function sourceValues(raw: unknown, id: string): RiskSlotSourceValue[] {
  if (!Array.isArray(raw) || raw.length < 2) fail(id, "sources-disagree needs values from two or more sources");
  for (let at = 0; at < raw.length; at++) if (!Object.hasOwn(raw, at)) fail(id, "values must not be sparse");
  const originals: string[] = [];
  const listed = raw.map((item: unknown, listedIndex: number) => {
    if (!isRecord(item)) return fail(id, "each value must be an object");
    const value = requireText(item, "value", id);
    const source = requireText(item, "source", id);
    originals.push(source);
    // Disagreement values are shown in the expanded view, so they pass the same wording rules as the row text.
    for (const shown of [value, source]) {
      if (readsAs(FORBIDDEN_WORDING, shown)) fail(id, "a disagreement value uses wording RS S-6 forbids");
      if (id === "lp-lock" && readsAs(LP_UNLOCKED_WORDING, shown)) fail(id, "an LP disagreement value reads unlocked (RS L-3)");
    }
    // RS L-3: LP disagreement data never carries caller wording, so it cannot read unlocked.
    if (id === "lp-lock") return { source: "source " + String(listedIndex + 1), value: "not known" };
    return { source, value };
  });
  listed.forEach((item, at) => {
    if (originals.slice(0, at).some((earlier) => earlier === originals[at])) fail(id, "values repeat a source");
  });
  return listed;
}

function unknownRow(id: RiskSlotId, record: Record<string, unknown>, now: number): RiskSlotRow {
  const reason = record.reason;
  const source = requireText(record, "source", id);
  const observedAt = requireObservedAt(record, id, now);
  let text: string;
  let values: RiskSlotSourceValue[] = [];
  if (reason === "simulation-test-failure") {
    if (id !== "honeypot") fail(id, "simulation-test-failure belongs to the honeypot slot");
    text = "Not known: the sell could not be simulated (" + simulationDetail(record, id) + ").";
  } else if (reason === "field-missing" || reason === "no-provider-record" || reason === "ambiguous"
    || reason === "method-unpublished" || reason === "sources-disagree") {
    refuseField(record, "detail", id, "is only for simulation-test-failure");
    text = RISK_SLOT_REASON_TEXT[reason];
  } else {
    return fail(id, "reason is not an unknown reason code");
  }
  if (reason === "sources-disagree") values = sourceValues(record.values, id);
  else refuseField(record, "values", id, "is only for sources-disagree");
  return {
    id, label: SLOT_LABEL[id], state: "unknown", finding: null, severity: null, reason,
    text, source: id === "lp-lock" ? controlledLpSource(source) : source, observedAt, evidence: null, values, lp: null, changeableBy: null,
  };
}

function unavailableInputRow(id: RiskSlotId, record: Record<string, unknown>): RiskSlotRow {
  const reason = record.reason;
  if (reason === "definition-pending") {
    if (id !== "source-match") fail(id, "definition-pending belongs to the source-match slot");
    return unavailableRow(id, reason);
  }
  if (reason === "not-integrated" || reason === "source-error" || reason === "mainnet-read-off"
    || reason === "venue-program-changed") {
    return unavailableRow(id, reason);
  }
  if (reason === "no-lp-token") return fail(id, "no-lp-token comes only from an LP read of a bonding curve");
  return fail(id, "reason is not an unavailable reason code");
}

/** Hundredths of a percent as text, for example 4000 is "40%". */
function percentText(hundredths: bigint): string {
  const whole = hundredths / 100n;
  const cents = hundredths % 100n;
  if (cents === 0n) return whole.toString() + "%";
  const digits = cents < 10n ? "0" + cents.toString() : cents.toString();
  return whole.toString() + "." + digits.replace(/0$/u, "") + "%";
}

/** A share rounded down, so an observed lock is never overstated. */
function shareDown(amount: bigint, total: bigint): string {
  const hundredths = (amount * 10_000n) / total;
  return hundredths === 0n ? "under 0.01%" : percentText(hundredths);
}

/** A share rounded up. A part not known is never understated. */
function shareUp(amount: bigint, total: bigint): string {
  return percentText((amount * 10_000n + total - 1n) / total);
}

function requireAmount(value: unknown, field: string, id: string): bigint {
  if (typeof value !== "bigint" || value <= 0n) fail(id, field + " must be a positive bigint");
  return value;
}

function lpPart(raw: unknown, id: string, now: number): LpLockPartRow {
  if (!isRecord(raw)) return fail(id, "each LP part must be an object");
  const amount = requireAmount(raw.amount, "part amount", id);
  const feeRights = raw.feeRights === null ? null : requireText(raw, "feeRights", id);
  const evidenceId = raw.evidenceId === undefined ? null : requireText(raw, "evidenceId", id);
  if (raw.kind === "burned") {
    for (const field of ["locker", "lockerProgram", "unlocksAt", "cancellable", "permanent"]) {
      refuseField(raw, field, id, "is refused on a burned part");
    }
    return { kind: "burned", amount, share: "", locker: null, lockerProgram: null, unlocksAt: null, cancellable: null, feeRights, expired: false, permanent: false, qualified: true, evidenceId };
  }
  if (raw.kind === "locker") {
    const claimed = requireText(raw, "locker", id);
    const lockerProgram = requireText(raw, "lockerProgram", id);
    const reviewed = RISK_SLOT_LP_LOCKERS.find((entry) => entry.programId === lockerProgram);
    // The display name comes from the reviewed mapping; a claimed name that differs is refused.
    if (reviewed !== undefined && claimed !== reviewed.name) fail(id, "locker name does not match the reviewed locker program");
    const locker = reviewed === undefined ? "an unreviewed locker program" : reviewed.name;
    if (raw.permanent !== undefined && typeof raw.permanent !== "boolean") fail(id, "permanent must be a boolean");
    const permanent = raw.permanent === true;
    if (permanent && raw.unlocksAt !== null) fail(id, "a permanent lock has no unlock time");
    const unlocksAt = raw.unlocksAt === null ? null : requireSeconds(raw.unlocksAt, "unlocksAt", id);
    if (raw.cancellable !== null && typeof raw.cancellable !== "boolean") fail(id, "cancellable must be a boolean or null");
    const cancellable = raw.cancellable as boolean | null;
    const expired = !permanent && unlocksAt !== null && unlocksAt <= now;
    const qualified = reviewed !== undefined && (permanent || unlocksAt !== null) && cancellable !== null && !expired;
    return { kind: "locker", amount, share: "", locker, lockerProgram, unlocksAt, cancellable, feeRights, expired, permanent, qualified, evidenceId };
  }
  return fail(id, "an LP part kind must be burned or locker");
}

function lpUnknownReason(raw: unknown, id: string): Exclude<RiskSlotUnknownReason, "lock-expired" | "sources-disagree" | "simulation-test-failure"> {
  if (raw === "field-missing" || raw === "no-provider-record" || raw === "ambiguous" || raw === "method-unpublished") return raw;
  if (raw === undefined) return fail(id, "unknownReason is required when no part was observed");
  return fail(id, "unknownReason is not a reason allowed for an LP read");
}

function lpRow(id: RiskSlotId, record: Record<string, unknown>, now: number): RiskSlotRow {
  if (id !== "lp-lock") fail(id, "an LP read belongs to the lp-lock slot");
  const pool = requireText(record, "pool", id);
  const source = requireText(record, "source", id);
  const lpSource = controlledLpSource(source);
  const observedAt = requireObservedAt(record, id, now);
  const others = record.otherPoolsNotChecked;
  if (typeof others !== "number" || !Number.isSafeInteger(others) || others < 0) {
    fail(id, "otherPoolsNotChecked must be a nonnegative integer");
  }
  const partsIn: unknown = record.parts;
  if (!Array.isArray(partsIn)) return fail(id, "parts must be an array");
  for (let at = 0; at < partsIn.length; at++) if (!Object.hasOwn(partsIn, at)) fail(id, "parts must not be sparse");
  const poolType = record.poolType;
  if (poolType !== "lp-token" && poolType !== "concentrated" && poolType !== "bonding-curve") {
    return fail(id, "poolType must be lp-token, concentrated or bonding-curve");
  }
  const othersNote = others === 0 ? "" : " " + String(others) + (others === 1 ? " other pool" : " other pools") + " not checked.";
  const base = { id, label: SLOT_LABEL[id], finding: null, severity: null, evidence: null, values: [], changeableBy: null } as const;

  if (poolType === "bonding-curve") {
    // RS L-6: a fact about the venue. It is not a lock, not coverage.
    refuseField(record, "total", id, "is refused for a bonding curve");
    refuseField(record, "unknownReason", id, "is refused for a bonding curve");
    if (partsIn.length !== 0) fail(id, "a bonding curve has no LP token to burn or lock");
    if (record.slot !== undefined && (typeof record.slot !== "number" || !Number.isSafeInteger(record.slot) || record.slot < 0)) fail(id, "slot must be a nonnegative integer");
    if (record.commitment !== undefined && record.commitment !== "confirmed" && record.commitment !== "finalized") fail(id, "commitment must be confirmed or finalized");
    const lp: LpLockDetail = { pool, poolType, source: lpSource, observedAt, total: null, parts: [], notKnownAmount: null, otherPoolsNotChecked: others };
    return { ...base, state: "unavailable", reason: "no-lp-token", text: RISK_SLOT_REASON_TEXT["no-lp-token"] + othersNote, source: null, observedAt: null, lp };
  }

  const total = requireAmount(record.total, "total", id);
  const { slot: lpSlot, commitment: lpCommitment } = requireSlotCommitment(record, id);
  void lpSlot;
  void lpCommitment;
  const read = partsIn.map((raw: unknown) => lpPart(raw, id, now));
  // Duplicate or overlapping holdings are never summed twice.
  read.forEach((part, at) => {
    for (const earlier of read.slice(0, at)) {
      if (part.evidenceId !== null && earlier.evidenceId === part.evidenceId) fail(id, "parts repeat an evidence identity");
      if ((part.evidenceId === null || earlier.evidenceId === null) && earlier.kind === part.kind && earlier.amount === part.amount
        && earlier.lockerProgram === part.lockerProgram && earlier.unlocksAt === part.unlocksAt) {
        fail(id, "parts repeat a holding without distinct evidence identities");
      }
    }
  });
  const sum = read.reduce((acc, part) => acc + part.amount, 0n);
  if (sum > total) fail(id, "parts add up to more than total");
  const parts = read.map((part) => ({ ...part, share: shareDown(part.amount, total) }));
  const live = parts.filter((part) => part.qualified);
  const lapsed = parts.filter((part) => part.expired);
  const unqualified = parts.filter((part) => !part.qualified && !part.expired);
  const notKnownAmount = total - live.reduce((acc, part) => acc + part.amount, 0n);
  const lp: LpLockDetail = { pool, poolType, source: lpSource, observedAt, total, parts, notKnownAmount, otherPoolsNotChecked: others };
  const lapsedNote = lapsed.map((part) => "lock expired at " + isoTime(part.unlocksAt as number)).join("; ");

  if (parts.length === 0) {
    // RS L-1, L-4, L-5: nothing observed burned or locked is unknown.
    const reason = lpUnknownReason(record.unknownReason, id);
    return { ...base, state: "unknown", reason, text: RISK_SLOT_REASON_TEXT[reason] + othersNote, source: lpSource, observedAt, lp };
  }
  refuseField(record, "unknownReason", id, "is refused when parts were observed");

  if (live.length === 0 && lapsed.length === 0 && unqualified.length > 0) {
    // Locks without qualified evidence (unreviewed locker, unknown unlock time or cancellability) protect nothing observed.
    return { ...base, state: "unknown", reason: "field-missing", text: RISK_SLOT_REASON_TEXT["field-missing"] + othersNote, source: lpSource, observedAt, lp };
  }

  if (live.length === 0) {
    // RS L-8: every observed lock expired, so the state is unknown.
    return { ...base, state: "unknown", reason: "lock-expired", text: "Not known: " + lapsedNote + "." + othersNote, source: lpSource, observedAt, lp };
  }

  // RS L-2 and L-3: name what was observed. The rest is "not known".
  // Bark never says "unlocked", "not locked" or "0% locked".
  const unit = poolType === "lp-token" ? "of LP tokens" : "of position liquidity";
  const stated = live.map((part) => part.kind === "burned"
    ? part.share + " " + unit + " burned"
    : part.share + " " + unit + " held by " + (part.locker as string) + ", "
      + (part.permanent
        ? (part.cancellable === false ? "permanent lock" : part.cancellable === true ? "no scheduled unlock, cancellable" : "no scheduled unlock, cancellability not known")
        : "unlocks " + isoTime(part.unlocksAt as number) + (part.cancellable === true ? ", cancellable" : "")));
  if (notKnownAmount > 0n) stated.push(shareUp(notKnownAmount, total) + " not known");
  if (lapsed.length > 0) stated.push(lapsedNote);
  return { ...base, state: "observed", reason: null, text: stated.join("; ") + "." + othersNote, source: lpSource, observedAt, lp };
}

function slotRow(id: RiskSlotId, raw: unknown, now: number): RiskSlotRow {
  if (raw === undefined) return unavailableRow(id, id === "source-match" ? "definition-pending" : "not-integrated");
  if (!isRecord(raw)) return fail(id, "input must be an object");
  if (id === "source-match" && !(raw.state === "unavailable" && raw.reason === "definition-pending")) {
    // RS section 2 and TPS 4.4: no source-match method is approved.
    return fail(id, "source-match stays unavailable, definition pending");
  }
  switch (raw.state) {
    case "observed": return observedRow(id, raw, now);
    case "unknown": return unknownRow(id, raw, now);
    case "unavailable": return unavailableInputRow(id, raw);
    case "lp": return lpRow(id, raw, now);
    case "sell-simulation": return sellRow(id, raw, now);
    default: return fail(id, "state must be observed, unknown, unavailable, lp or sell-simulation");
  }
}

/** Inserts the S-17 pairing before the scope sentence, so the scope stays last. */
function pairText(text: string, pairing: string): string {
  const at = text.indexOf(". Scope: ");
  return at === -1 ? text + pairing : text.slice(0, at) + pairing + text.slice(at);
}

/** RS S-17: an absent setting names its live authority. */
function withAuthority(row: RiskSlotRow, built: readonly RiskSlotRow[]): RiskSlotRow {
  const pair = SETTING_AUTHORITY[row.id];
  if (pair === undefined || row.finding !== "absent") return row;
  const authority = built.find((other) => other.id === pair.id) as RiskSlotRow;
  if (authority.finding === "absent") return row;
  if (authority.finding === "present") {
    return { ...row, text: pairText(row.text, "; the " + pair.name + " can change it"), changeableBy: { id: pair.id, authority: "present" } };
  }
  return { ...row, text: pairText(row.text, "; " + pair.name + " not known"), changeableBy: { id: pair.id, authority: "not-known" } };
}

/**
 * Build one row per RS section 2 flag id.
 * Unknown slot ids and malformed inputs are refused, never dropped.
 */
export function buildRiskSlots(input: RiskSlotsInput): RiskSlots {
  if (!isRecord(input)) throw new TypeError("risk slots input must be an object");
  const now = requireSeconds(input.now, "now", "input");
  const supplied: unknown = input.slots;
  if (!isRecord(supplied)) throw new TypeError("risk slots input: slots must be an object");
  for (const key of Object.keys(supplied)) {
    if (!isSlotId(key)) throw new TypeError("risk slots input: a slot id is not a spec id");
  }
  const built = RISK_SLOT_IDS.map((id) => slotRow(id, Object.hasOwn(supplied, id) ? supplied[id] : undefined, now));
  const final = built.map((row) => withAuthority(row, built));

  let observed = 0;
  let unknown = 0;
  let unavailable = 0;
  let present = 0;
  let highest: RiskSlotRow | null = null;
  for (const row of final) {
    if (row.state === "observed") observed += 1;
    else if (row.state === "unknown") unknown += 1;
    else unavailable += 1;
    if (row.severity === null) continue;
    present += 1;
    if (highest === null || SEVERITY_RANK[row.severity] < SEVERITY_RANK[highest.severity as Severity]) highest = row;
  }
  const notKnown = unknown + unavailable;
  const summary = notKnown === 0 ? "complete" : observed === 0 ? "none-observed" : "partial";
  const notKnownText = notKnown === 0 ? null : String(notKnown) + (notKnown === 1 ? " check not known" : " checks not known");
  return {
    rows: final,
    highest,
    coverage: { total: final.length, observed, unknown, unavailable, present, summary, notKnownText },
  };
}
