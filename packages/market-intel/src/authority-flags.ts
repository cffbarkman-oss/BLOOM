/**
 * Authority and Token-2022 risk flags.
 *
 * Combines plain facts about one mint (mint, freeze and metadata update
 * authorities, the permanent delegate, the transfer-fee and transfer-hook
 * extensions) into one flag per id of the risk-state spec
 * (`docs/bark/engineering/risk-states/SPEC.md` section 2). Each flag has exactly
 * one of four states: observed-true, observed-false, unknown or unavailable.
 * Every unknown or unavailable flag carries one reason code from the spec's
 * table (S-5), shown in the table's exact words.
 *
 * Missing evidence never reads as absence (S-2): only an observation produces
 * "revoked", "0 bps" or "no extension". A setting that is zero or absent now is
 * shown together with the authority that can change it, and with any scheduled
 * fee change (S-17), so it reads as fixed only when that authority is observed
 * revoked. Observed values always name their source, time and, for Bark's own
 * reads, slot and commitment (S-3, S-10). A Bark read that observed nothing
 * carries no slot, and its readings name none.
 *
 * The input is a plain fact interface, not a decoder: an RPC reader, a recorded
 * fixture or a provider adapter fills it. Bark's own read is primary (S-7).
 * With no Bark observation, providers count only when they all agree; otherwise
 * the flag is "sources disagree" (S-8). Nothing is averaged and no score is
 * computed (S-4). Pure and deterministic: no network, clock or environment.
 */

/** The four display states of the spec (section 1.1). */
export type FlagStatus = "observed-true" | "observed-false" | "unknown" | "unavailable";

/** Unknown reasons a source may report for these flags (spec section 1.2). */
export type FactUnknownReason = "field-missing" | "no-provider-record" | "ambiguous" | "method-unpublished";

/** Unavailable reasons a source may report for these flags (spec section 1.2). */
export type FactUnavailableReason = "not-integrated" | "source-error" | "mainnet-read-off";

/** `sources-disagree` is never an input: it is produced only when sources are combined. */
export type FlagReason = FactUnknownReason | FactUnavailableReason | "sources-disagree";

/** Exact display text per reason code, as the spec's reason table gives it. */
export const FLAG_REASON_TEXT: Readonly<Record<FlagReason, string>> = Object.freeze({
  "field-missing": "Not known: the source did not report this.",
  "no-provider-record": "Not known: the source has no analysis for this token.",
  ambiguous: "Not known: the source's answer does not say either way.",
  "method-unpublished": "Not known: the source does not publish how it measures this.",
  "sources-disagree": "Not known: sources disagree.",
  "not-integrated": "Unavailable — analysis not integrated",
  "source-error": "Unavailable: the source could not be reached. Try again later.",
  "mainnet-read-off": "Unavailable: mainnet reads are off.",
});

const UNKNOWN_REASONS: readonly string[] = ["field-missing", "no-provider-record", "ambiguous", "method-unpublished"];
const UNAVAILABLE_REASONS: readonly string[] = ["not-integrated", "source-error", "mainnet-read-off"];

/** One fact as one source reported it. A non-observed fact must say why. */
export type Fact<T> =
  | { status: "observed"; value: T }
  | { status: "unknown"; reason: FactUnknownReason }
  | { status: "unavailable"; reason: FactUnavailableReason };

/**
 * An optional authority, delegate or program address. `present: false` is an
 * observed absence (revoked, or never set). `address: null` means the source
 * says one is set but does not report which.
 */
export type AddressSlot = { present: false } | { present: true; address: string | null };

/** A Token-2022 transfer-fee setting. */
export interface TransferFeeRate {
  /** Integer basis points, 0 to 10,000. */
  basisPoints: number;
  /** Cap per transfer, in the token's base units (u64). */
  maximumFee: bigint;
}

/** A different fee setting that takes effect from a later epoch. */
export interface ScheduledTransferFee extends TransferFeeRate {
  epoch: number;
}

/**
 * The transfer-fee extension. No extension means no fee can ever be charged.
 * `current: null` means the source reports a configured fee without a verified
 * rate (provider fee units are unverified, spec section 2).
 */
export type TransferFeeFacts =
  | { extension: false }
  | {
      extension: true;
      /** The setting in force at the observation. */
      current: TransferFeeRate | null;
      /** A different setting scheduled for a later epoch, or null when none is. */
      scheduled: Fact<ScheduledTransferFee | null>;
      /** The authority that can change the fee. */
      authority: Fact<AddressSlot>;
    };

/** The transfer-hook extension. `program` is the hook program run on every transfer. */
export type TransferHookFacts =
  | { extension: false }
  | { extension: true; program: AddressSlot; authority: Fact<AddressSlot> };

/** Every field is required: a source that does not cover one says so with a reason. */
export interface AuthorityFacts {
  mintAuthority: Fact<AddressSlot>;
  freezeAuthority: Fact<AddressSlot>;
  /** Present means the metadata can still be changed (mutable, with an update authority). */
  metadataUpdateAuthority: Fact<AddressSlot>;
  /** Token-2022 permanent delegate: can move or burn tokens in any account of the mint. */
  permanentDelegate: Fact<AddressSlot>;
  transferFee: Fact<TransferFeeFacts>;
  transferHook: Fact<TransferHookFacts>;
}

/**
 * Bark's own on-chain read, or a named provider. Times are Unix seconds. A Bark
 * read's `slot` is null when the read observed nothing (refused, failed, or
 * contradicted by its own reply). None of its facts may then be observed.
 */
export type FactSource =
  | { kind: "bark-read"; source: string; observedAt: number; slot: number | null; commitment: "confirmed" | "finalized" }
  | { kind: "provider"; source: string; observedAt: number };

export interface SourcedAuthorityFacts {
  /** The mint these facts describe; must match the mint being assessed. */
  mint: string;
  source: FactSource;
  facts: AuthorityFacts;
}

/** Flag ids reuse the spec's ids (section 2). */
export type AuthorityFlagId =
  | "mint-authority"
  | "freeze-authority"
  | "metadata-authority"
  | "balance-authority"
  | "transfer-fee"
  | "transfer-fee-authority"
  | "transfer-hook"
  | "transfer-hook-authority";

/** Every report holds every flag, in this order (spec R-2). */
export const AUTHORITY_FLAG_IDS: readonly AuthorityFlagId[] = Object.freeze([
  "mint-authority",
  "freeze-authority",
  "metadata-authority",
  "balance-authority",
  "transfer-fee",
  "transfer-fee-authority",
  "transfer-hook",
  "transfer-hook-authority",
]);

const FLAG_LABELS: Readonly<Record<AuthorityFlagId, string>> = Object.freeze({
  "mint-authority": "Mint authority",
  "freeze-authority": "Freeze authority",
  "metadata-authority": "Metadata update authority",
  "balance-authority": "Permanent delegate",
  "transfer-fee": "Transfer fee",
  "transfer-fee-authority": "Transfer fee authority",
  "transfer-hook": "Transfer hook",
  "transfer-hook-authority": "Transfer hook authority",
});

/** What one source said about one flag. */
export interface FlagReading {
  source: FactSource;
  status: FlagStatus;
  reason: FlagReason | null;
  text: string;
}

export interface AuthorityFlag {
  id: AuthorityFlagId;
  label: string;
  status: FlagStatus;
  /** Set exactly when the status is unknown or unavailable. */
  reason: FlagReason | null;
  /** Summary text: the observation with its scope, or the reason's exact text. */
  text: string;
  /** Sources the summary rests on: Bark's read alone, or every agreeing provider. Empty when not observed. */
  basis: FactSource[];
  /** Authority, delegate or hook program addresses the basis reports; more than one only when providers differ. */
  addresses: string[];
  /** Transfer fee only: the setting from Bark's own read. Provider rates are never shown. */
  fee: { current: TransferFeeRate; scheduled: Fact<ScheduledTransferFee | null> } | null;
  /** Transfer fee and hook only: the state of the authority that can change the setting (S-17). */
  changeAuthority: FlagStatus | null;
  /** Every source's own reading: Bark's read first, then providers in input order. */
  readings: FlagReading[];
  /** Observed readings that differ from the summary (S-7 expanded view, S-8 values). */
  disagreements: FlagReading[];
}

export interface AuthorityFlagReport {
  mint: string;
  flags: AuthorityFlag[];
  /**
   * Answered-check counts (S-1, S-4): never a grade or a safety signal. Whether
   * provider-only observations count toward coverage is open (spec Q5), so they
   * are counted apart.
   */
  checks: {
    total: number;
    observedByBarkRead: number;
    observedByProviderOnly: number;
    unknown: number;
    unavailable: number;
  };
}

type ReadingKind = "present" | "absent" | "no-extension" | "zero" | "charged" | "no-program" | "program";

interface Reading {
  source: FactSource;
  status: FlagStatus;
  reason: FlagReason | null;
  /** Null when the reading is not an observation. */
  kind: ReadingKind | null;
  address: string | null;
  /** Transfer fee readings only. */
  fee: (TransferFeeFacts & { extension: true }) | null;
  /** Setting readings only: this source's reading of the authority that can change the setting. */
  authority: FlagStatus | null;
  /** Extension authority readings only: whether this source observed the extension; null when it did not say. */
  extension: boolean | null;
}

interface Outcome {
  status: FlagStatus;
  reason: FlagReason | null;
  kind: ReadingKind | null;
  basis: Reading[];
  addresses: string[];
  /** Extension authority flags only: sources disagree on whether the extension exists. */
  extensionDisputed?: true;
}

const ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const SOURCE_NAME = /^[A-Za-z0-9](?:[A-Za-z0-9 ._-]{0,62}[A-Za-z0-9])?$/;
/** The evidence package's lexical backstop (S-6): a source name is shown in Bark's wording. */
const FORBIDDEN = /safe|clean|trusted|scam/i;
/**
 * Characters that draw nothing or that break or reorder the text around them:
 * the INVISIBLE and DISRUPTIVE classes of the evidence package. Such a source
 * name can look right on screen, so the error names the real cause.
 */
const HIDDEN = /[\p{Default_Ignorable_Code_Point}\u2800\p{Cc}\p{Zl}\p{Zp}\p{Bidi_Control}]/u;
const U64_MAX = 18_446_744_073_709_551_615n;
/** Largest Unix second a JavaScript date can show. */
const MAX_SECONDS = 8_640_000_000_000;
const EXTENSION_PRESENT: readonly (ReadingKind | null)[] = ["zero", "charged", "no-program", "program"];

function requireAddress(name: string, value: unknown): string {
  if (typeof value !== "string" || !ADDRESS.test(value)) throw new TypeError(name + " must be a base58 address");
  return value;
}

function requireCount(name: string, value: unknown, max: number): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0 || value > max) {
    throw new RangeError(name + " must be an integer from 0 to " + max);
  }
  return value;
}

function asRecord(name: string, value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new TypeError(name + " must be an object");
  return value as Record<string, unknown>;
}

function checkFact<T>(name: string, fact: unknown, checkValue: (value: unknown) => T): Fact<T> {
  const record = asRecord(name, fact);
  const { status, reason } = record;
  if (status === "observed") return { status, value: checkValue(record.value) };
  if (status === "unknown") {
    if (typeof reason !== "string" || !UNKNOWN_REASONS.includes(reason)) {
      throw new TypeError(name + " is unknown without an unknown reason from the spec table");
    }
    return { status, reason: reason as FactUnknownReason };
  }
  if (status === "unavailable") {
    if (typeof reason !== "string" || !UNAVAILABLE_REASONS.includes(reason)) {
      throw new TypeError(name + " is unavailable without an unavailable reason from the spec table");
    }
    return { status, reason: reason as FactUnavailableReason };
  }
  throw new TypeError(name + ".status must be observed, unknown or unavailable");
}

function checkAddressSlot(name: string, value: unknown): AddressSlot {
  const { present, address } = asRecord(name, value);
  if (present === false) {
    if (address !== undefined && address !== null) throw new TypeError(name + " is absent but names an address");
    return { present: false };
  }
  if (present !== true) throw new TypeError(name + ".present must be a boolean");
  return { present: true, address: address === null ? null : requireAddress(name + ".address", address) };
}

function checkRate(name: string, value: unknown): TransferFeeRate {
  const { basisPoints, maximumFee } = asRecord(name, value);
  if (typeof maximumFee !== "bigint" || maximumFee < 0n || maximumFee > U64_MAX) {
    throw new RangeError(name + ".maximumFee must be u64 base units");
  }
  return { basisPoints: requireCount(name + ".basisPoints", basisPoints, 10_000), maximumFee };
}

function checkScheduled(name: string, value: unknown): ScheduledTransferFee | null {
  if (value === null) return null;
  const rate = checkRate(name, value);
  return { ...rate, epoch: requireCount(name + ".epoch", asRecord(name, value).epoch, Number.MAX_SAFE_INTEGER) };
}

function requireNoExtensionFields(name: string, record: Record<string, unknown>, fields: readonly string[]): void {
  for (const field of fields) {
    if (record[field] !== undefined) throw new TypeError(name + " has no extension but sets " + field);
  }
}

function checkFeeFacts(name: string, value: unknown): TransferFeeFacts {
  const record = asRecord(name, value);
  if (record.extension === false) {
    requireNoExtensionFields(name, record, ["current", "scheduled", "authority"]);
    return { extension: false };
  }
  if (record.extension !== true) throw new TypeError(name + ".extension must be a boolean");
  return {
    extension: true,
    current: record.current === null ? null : checkRate(name + ".current", record.current),
    scheduled: checkFact(name + ".scheduled", record.scheduled, (v) => checkScheduled(name + ".scheduled.value", v)),
    authority: checkFact(name + ".authority", record.authority, (v) => checkAddressSlot(name + ".authority.value", v)),
  };
}

function checkHookFacts(name: string, value: unknown): TransferHookFacts {
  const record = asRecord(name, value);
  if (record.extension === false) {
    requireNoExtensionFields(name, record, ["program", "authority"]);
    return { extension: false };
  }
  if (record.extension !== true) throw new TypeError(name + ".extension must be a boolean");
  return {
    extension: true,
    program: checkAddressSlot(name + ".program", record.program),
    authority: checkFact(name + ".authority", record.authority, (v) => checkAddressSlot(name + ".authority.value", v)),
  };
}

function checkSource(name: string, value: unknown): FactSource {
  const record = asRecord(name, value);
  const { kind, source } = record;
  if (typeof source === "string" && HIDDEN.test(source)) {
    throw new TypeError(name + ".source must not hold hidden characters");
  }
  if (typeof source !== "string" || !SOURCE_NAME.test(source) || FORBIDDEN.test(source)) {
    throw new TypeError(name + ".source must be a short neutral source name");
  }
  const observedAt = requireCount(name + ".observedAt", record.observedAt, MAX_SECONDS);
  if (kind === "provider") return { kind, source, observedAt };
  if (kind !== "bark-read") throw new TypeError(name + ".kind must be bark-read or provider");
  const { commitment } = record;
  if (commitment !== "confirmed" && commitment !== "finalized") {
    throw new TypeError(name + ".commitment must be confirmed or finalized");
  }
  const slot = record.slot === null ? null : requireCount(name + ".slot", record.slot, Number.MAX_SAFE_INTEGER);
  return { kind, source, observedAt, slot, commitment };
}

function checkFacts(name: string, value: unknown): AuthorityFacts {
  const record = asRecord(name, value);
  const slot = (field: string): Fact<AddressSlot> =>
    checkFact(name + "." + field, record[field], (v) => checkAddressSlot(name + "." + field + ".value", v));
  return {
    mintAuthority: slot("mintAuthority"),
    freezeAuthority: slot("freezeAuthority"),
    metadataUpdateAuthority: slot("metadataUpdateAuthority"),
    permanentDelegate: slot("permanentDelegate"),
    transferFee: checkFact(name + ".transferFee", record.transferFee, (v) => checkFeeFacts(name + ".transferFee.value", v)),
    transferHook: checkFact(name + ".transferHook", record.transferHook, (v) => checkHookFacts(name + ".transferHook.value", v)),
  };
}

function missing(source: FactSource, fact: { status: "unknown" | "unavailable"; reason: FlagReason }): Reading {
  return { source, status: fact.status, reason: fact.reason, kind: null, address: null, fee: null, authority: null, extension: null };
}

function observed(source: FactSource, kind: ReadingKind, address: string | null = null): Reading {
  const status: FlagStatus = kind === "present" || kind === "charged" || kind === "program" ? "observed-true" : "observed-false";
  return { source, status, reason: null, kind, address, fee: null, authority: null, extension: null };
}

function slotReading(source: FactSource, fact: Fact<AddressSlot>): Reading {
  if (fact.status !== "observed") return missing(source, fact);
  return fact.value.present ? observed(source, "present", fact.value.address) : observed(source, "absent");
}

/** The authority of an extension: absent with the extension, unknown with an unknown extension fact. */
function extensionAuthorityReading(
  source: FactSource,
  fact: Fact<{ extension: false } | { extension: true; authority: Fact<AddressSlot> }>,
): Reading {
  if (fact.status !== "observed") return missing(source, fact);
  if (!fact.value.extension) return { ...observed(source, "no-extension"), extension: false };
  return { ...slotReading(source, fact.value.authority), extension: true };
}

function charges(rate: TransferFeeRate): boolean {
  return rate.basisPoints > 0 && rate.maximumFee > 0n;
}

function feeReading(source: FactSource, fact: Fact<TransferFeeFacts>): Reading {
  if (fact.status !== "observed") return missing(source, fact);
  const fee = fact.value;
  if (!fee.extension) return observed(source, "no-extension");
  const scheduled = fee.scheduled.status === "observed" ? fee.scheduled.value : null;
  const charged = fee.current === null || charges(fee.current) || (scheduled !== null && charges(scheduled));
  return { ...observed(source, charged ? "charged" : "zero"), fee };
}

function hookReading(source: FactSource, fact: Fact<TransferHookFacts>): Reading {
  if (fact.status !== "observed") return missing(source, fact);
  const hook = fact.value;
  if (!hook.extension) return observed(source, "no-extension");
  return hook.program.present ? observed(source, "program", hook.program.address) : observed(source, "no-program");
}

/** S-7 then S-8: Bark's observation wins; otherwise providers must all agree; otherwise the first reason. */
function combine(list: readonly Reading[]): Outcome {
  const bark = list.find((reading) => reading.source.kind === "bark-read" && reading.kind !== null);
  if (bark !== undefined) {
    return { status: bark.status, reason: null, kind: bark.kind, basis: [bark], addresses: bark.address === null ? [] : [bark.address] };
  }
  const seen = list.filter((reading) => reading.kind !== null);
  const first = seen[0];
  if (first !== undefined) {
    if (seen.some((reading) => reading.kind !== first.kind)) {
      return { status: "unknown", reason: "sources-disagree", kind: null, basis: [], addresses: [] };
    }
    const addresses: string[] = [];
    for (const reading of seen) {
      if (reading.address !== null && !addresses.includes(reading.address)) addresses.push(reading.address);
    }
    return { status: first.status, reason: null, kind: first.kind, basis: seen, addresses };
  }
  // A check that ran without an answer (unknown) says more than one that could not run.
  const fallback = list.find((reading) => reading.status === "unknown") ?? list[0];
  if (fallback === undefined) return { status: "unavailable", reason: "not-integrated", kind: null, basis: [], addresses: [] };
  return { status: fallback.status, reason: fallback.reason, kind: null, basis: [], addresses: [] };
}

function differs(reading: Reading, outcome: Outcome): boolean {
  // A source that saw the extension without its authority still contradicts "no extension".
  if (reading.kind === null) return reading.extension === true && (outcome.kind === "no-extension" || outcome.extensionDisputed === true);
  if (reading.kind !== outcome.kind) return true;
  const primary = outcome.basis[0];
  return (
    outcome.basis.length === 1 &&
    primary !== undefined &&
    primary.source.kind === "bark-read" &&
    reading !== primary &&
    reading.address !== null &&
    primary.address !== null &&
    reading.address !== primary.address
  );
}

function isoTime(seconds: number): string {
  return new Date(seconds * 1000).toISOString();
}

function sourceScope(source: FactSource): string {
  if (source.kind === "provider") return source.source + " (provider view, fetched " + isoTime(source.observedAt) + ")";
  // A read that observed nothing has no slot to name.
  const slot = source.slot === null ? "" : " at slot " + source.slot;
  return "Bark read via " + source.source + slot + " (" + source.commitment + ", " + isoTime(source.observedAt) + ")";
}

function holders(addresses: readonly string[]): string {
  if (addresses.length === 0) return "address not reported";
  if (addresses.length === 1) return "held by " + addresses[0];
  return "sources report different holders: " + addresses.join(", ");
}

function authorityPhrase(name: "fee" | "hook", status: FlagStatus | null, verb: string): string {
  if (status === "observed-true") return "the " + name + " authority can " + verb;
  if (status === "observed-false") return name + " authority revoked";
  return name + " authority not known";
}

function rateText(rate: TransferFeeRate): string {
  return rate.basisPoints + " bps, capped at " + rate.maximumFee + " base units per transfer";
}

/** Numbers come only from Bark's own read; `scheduleUnknown` is true when any basis source lacks the schedule. */
function feeStatement(
  kind: ReadingKind,
  fee: Reading["fee"],
  authority: FlagStatus | null,
  numbers: boolean,
  scheduleUnknown: boolean,
): string {
  let text: string;
  if (numbers && fee !== null && fee.current !== null) {
    text = "Transfer fee now " + rateText(fee.current);
    if (kind === "zero" && fee.current.basisPoints > 0) text += ", so nothing is charged";
    if (fee.scheduled.status === "observed" && fee.scheduled.value !== null) {
      text += "; changes to " + rateText(fee.scheduled.value) + " from epoch " + fee.scheduled.value.epoch;
    }
  } else {
    // Provider fee units are unverified (spec section 2): only the class of the reading is shown.
    text = kind === "zero" ? "No transfer fee charged now" : "Transfer fee configured, rate not verified";
  }
  if (scheduleUnknown) text += "; scheduled change not known";
  return text + "; " + authorityPhrase("fee", authority, "change it");
}

function scheduleUnknown(list: readonly Reading[]): boolean {
  return list.some((reading) => reading.fee !== null && reading.fee.scheduled.status !== "observed");
}

function statement(
  id: AuthorityFlagId,
  kind: ReadingKind,
  addresses: readonly string[],
  basis: readonly Reading[],
  authority: FlagStatus | null,
  numbers: boolean,
): string {
  const label = FLAG_LABELS[id];
  switch (kind) {
    case "present":
      return label + " present, " + holders(addresses);
    case "absent":
      return label + " revoked";
    case "no-extension":
      return id === "transfer-fee" || id === "transfer-fee-authority" ? "No transfer-fee extension" : "No transfer-hook extension";
    case "zero":
    case "charged":
      return feeStatement(kind, basis[0]?.fee ?? null, authority, numbers, scheduleUnknown(basis));
    case "no-program":
      return "No transfer-hook program now; " + authorityPhrase("hook", authority, "set one");
    case "program": {
      const program =
        addresses.length === 1
          ? "Transfers run hook program " + addresses[0]
          : addresses.length === 0
            ? "Transfers run a hook program, address not reported"
            : "Transfers run a hook program; sources report different programs: " + addresses.join(", ");
      return program + "; " + authorityPhrase("hook", authority, "change it");
    }
  }
}

function readingText(id: AuthorityFlagId, reading: Reading): string {
  if (reading.kind === null) {
    const extension =
      reading.extension !== true ? "" : id === "transfer-fee-authority" ? "Transfer-fee extension present. " : "Transfer-hook extension present. ";
    return sourceScope(reading.source) + ": " + extension + FLAG_REASON_TEXT[reading.reason as FlagReason];
  }
  const addresses = reading.address === null ? [] : [reading.address];
  const numbers = reading.source.kind === "bark-read";
  return sourceScope(reading.source) + ": " + statement(id, reading.kind, addresses, [reading], reading.authority, numbers);
}

function publicReading(id: AuthorityFlagId, reading: Reading): FlagReading {
  return { source: { ...reading.source }, status: reading.status, reason: reading.reason, text: readingText(id, reading) };
}

function buildFlag(id: AuthorityFlagId, list: readonly Reading[], outcome: Outcome, changeAuthority: FlagStatus | null): AuthorityFlag {
  const primary = outcome.basis[0];
  const fromBark = primary !== undefined && primary.source.kind === "bark-read";
  let text: string;
  if (outcome.kind === null) {
    text = FLAG_REASON_TEXT[outcome.reason as FlagReason];
  } else {
    text =
      statement(id, outcome.kind, outcome.addresses, outcome.basis, changeAuthority, fromBark) +
      ". " +
      outcome.basis.map((reading) => sourceScope(reading.source)).join("; ") +
      ".";
  }
  const feeFacts = fromBark ? primary.fee : null;
  return {
    id,
    label: FLAG_LABELS[id],
    status: outcome.status,
    reason: outcome.reason,
    text,
    basis: outcome.basis.map((reading) => ({ ...reading.source })),
    addresses: [...outcome.addresses],
    fee:
      feeFacts === null || feeFacts.current === null
        ? null
        : {
            current: { ...feeFacts.current },
            scheduled:
              feeFacts.scheduled.status === "observed"
                ? { status: "observed", value: feeFacts.scheduled.value === null ? null : { ...feeFacts.scheduled.value } }
                : { ...feeFacts.scheduled },
          },
    changeAuthority,
    readings: list.map((reading) => publicReading(id, reading)),
    disagreements: list.filter((reading) => differs(reading, outcome)).map((reading) => publicReading(id, reading)),
  };
}

/**
 * An authority reading that says "no extension" cannot stand against an observed extension (S-2). When
 * the setting is observed with the extension, it is dropped. When no Bark read observed the setting and
 * one source saw the extension while another saw none, the authority is "sources disagree" (S-8), even
 * if no source that saw the extension reported its authority.
 */
function authorityOutcome(list: readonly Reading[], setting: Outcome): Outcome {
  if (EXTENSION_PRESENT.includes(setting.kind)) return combine(list.filter((reading) => reading.kind !== "no-extension"));
  const disputed = list.some((reading) => reading.extension === true) && list.some((reading) => reading.extension === false);
  if (setting.kind === null && disputed) {
    return { status: "unknown", reason: "sources-disagree", kind: null, basis: [], addresses: [], extensionDisputed: true };
  }
  return combine(list);
}

/**
 * Builds every authority and Token-2022 flag for one mint.
 *
 * At most one source may be Bark's own read; source names must be unique, and
 * every source must describe `mint`. Malformed facts, a non-observed fact
 * without a reason, or a reason that does not belong to its state are contract
 * errors and throw, as is an observed fact from a Bark read without a slot. No
 * sources at all gives every flag "not integrated".
 */
export function assessAuthorityFlags(mint: string, sources: readonly SourcedAuthorityFacts[]): AuthorityFlagReport {
  requireAddress("mint", mint);
  if (!Array.isArray(sources)) throw new TypeError("sources must be an array");
  const names: string[] = [];
  const checked: { source: FactSource; facts: AuthorityFacts }[] = [];
  sources.forEach((entry: unknown, position) => {
    const name = "sources[" + position + "]";
    const record = asRecord(name, entry);
    if (record.mint !== mint) throw new RangeError(name + " describes another mint");
    const source = checkSource(name + ".source", record.source);
    if (names.includes(source.source)) throw new RangeError(name + " repeats the source " + source.source);
    names.push(source.source);
    const facts = checkFacts(name + ".facts", record.facts);
    // S-10: a Bark observation always names its slot.
    if (source.kind === "bark-read" && source.slot === null && Object.values(facts).some((fact) => fact.status === "observed")) {
      throw new RangeError(name + " is a Bark read with observed facts but no slot");
    }
    if (source.kind === "bark-read" && checked.some((item) => item.source.kind === "bark-read")) {
      throw new RangeError("at most one source may be a Bark read");
    }
    if (source.kind === "bark-read") checked.unshift({ source, facts });
    else checked.push({ source, facts });
  });

  const fee = checked.map(({ source, facts }) => feeReading(source, facts.transferFee));
  const feeAuthority = checked.map(({ source, facts }) => extensionAuthorityReading(source, facts.transferFee));
  const hook = checked.map(({ source, facts }) => hookReading(source, facts.transferHook));
  const hookAuthority = checked.map(({ source, facts }) => extensionAuthorityReading(source, facts.transferHook));
  fee.forEach((reading, position) => {
    if (reading.kind !== null) reading.authority = feeAuthority[position]?.status ?? null;
  });
  hook.forEach((reading, position) => {
    if (reading.kind !== null) reading.authority = hookAuthority[position]?.status ?? null;
  });

  const feeOutcome = combine(fee);
  const feeAuthorityOutcome = authorityOutcome(feeAuthority, feeOutcome);
  const hookOutcome = combine(hook);
  const hookAuthorityOutcome = authorityOutcome(hookAuthority, hookOutcome);
  const slotFlag = (id: AuthorityFlagId, pick: (facts: AuthorityFacts) => Fact<AddressSlot>): AuthorityFlag => {
    const list = checked.map(({ source, facts }) => slotReading(source, pick(facts)));
    return buildFlag(id, list, combine(list), null);
  };

  const flags = [
    slotFlag("mint-authority", (facts) => facts.mintAuthority),
    slotFlag("freeze-authority", (facts) => facts.freezeAuthority),
    slotFlag("metadata-authority", (facts) => facts.metadataUpdateAuthority),
    slotFlag("balance-authority", (facts) => facts.permanentDelegate),
    buildFlag("transfer-fee", fee, feeOutcome, feeAuthorityOutcome.status),
    buildFlag("transfer-fee-authority", feeAuthority, feeAuthorityOutcome, null),
    buildFlag("transfer-hook", hook, hookOutcome, hookAuthorityOutcome.status),
    buildFlag("transfer-hook-authority", hookAuthority, hookAuthorityOutcome, null),
  ];

  const checks = { total: flags.length, observedByBarkRead: 0, observedByProviderOnly: 0, unknown: 0, unavailable: 0 };
  for (const flag of flags) {
    if (flag.status === "unknown") checks.unknown += 1;
    else if (flag.status === "unavailable") checks.unavailable += 1;
    else if (flag.basis[0]?.kind === "bark-read") checks.observedByBarkRead += 1;
    else checks.observedByProviderOnly += 1;
  }
  return { mint, flags, checks };
}
