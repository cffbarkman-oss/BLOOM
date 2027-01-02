/**
 * Token-2022 transfer-restriction flags: close authority, pause authority and
 * transfer blocked.
 *
 * This module builds three flags of the risk-state spec
 * (`docs/bark/engineering/risk-states/SPEC.md` section 2): `close-authority`,
 * `pause-authority` and `transfer-blocked`. They sit next to the eight flags
 * that `assessAuthorityFlags` builds. Each flag has exactly
 * one of four states: observed-true, observed-false, unknown or unavailable,
 * and every unknown or unavailable flag carries one reason code from the
 * spec's table, in its exact words (S-5). The reason codes, their display text
 * and the fact shape all come from `authority-flags.ts`.
 *
 * Missing evidence never reads as absence (S-2). Only an observation produces
 * "revoked", "no pause extension" or "not paused now":
 * - The Pausable extension (Token-2022 type 26) is listed by the mint decoder
 *   but its value is not decoded: the spec leaves its live shape unverified
 *   until a live-shape check. A mint that carries it gives `pause-authority`
 *   unavailable `not-integrated`, and the paused part of `transfer-blocked`
 *   the same. Its bytes are never read as "revoked" or "not paused".
 * - An extension type the decoder does not name comes from a newer token
 *   program and could restrict transfers in a way this module cannot see. Any
 *   fact that would read as absent is then unknown (`field-missing`), as in
 *   `mint-facts-read.ts`. A decoded value that shows a restriction stays
 *   observed: no other extension undoes it.
 * - A classic SPL Token mint has no extension area, so all three settings are
 *   observed absent for that one mint account at the read's slot.
 *
 * `transfer-blocked` combines three settings, each kept as its own part:
 * non-transferable, new accounts frozen by default (DefaultAccountState), and
 * paused now. Any one observed in force makes the flag observed-true. It is
 * observed-false only when all three are observed absent. Otherwise it carries
 * the reason of a part that was not observed, an unknown one before an
 * unavailable one, and its parts show what was observed. A setting that is off now
 * names the authority that can switch it on (S-17): "Not paused now; pause
 * authority not known". It reads as fixed only when that authority is
 * observed revoked. The freeze authority is that key for the default state:
 * the token program lets only it change the default or thaw an account.
 *
 * Scope: this flag set covers these three settings only. A transfer hook, and
 * the freeze authority's power to freeze one holder's account, each have their
 * own flag in `assessAuthorityFlags`. None of this is a sell verdict (spec
 * `honeypot`).
 *
 * One source per assessment. GoPlus reports `closable`, `non_transferable` and
 * `default_account_state`, but the spec admits those live field names only
 * after a live-shape check, so no provider merge is built here yet. Pure and
 * deterministic: no network, clock or environment.
 */

import type { Token2022Mint } from "@bark/solana";
import {
  FLAG_REASON_TEXT,
  type AddressSlot,
  type Fact,
  type FactSource,
  type FactUnavailableReason,
  type FactUnknownReason,
  type FlagReason,
  type FlagStatus,
} from "./authority-flags.js";

/** The MintCloseAuthority extension. `authority` absent means the extension is set but nobody holds it. */
export type CloseAuthorityFacts = { extension: false } | { extension: true; authority: AddressSlot };

/**
 * The Pausable extension: whether transfers are paused now, and the authority
 * that can pause or resume them.
 */
export type PauseFacts =
  | { extension: false }
  | { extension: true; paused: Fact<boolean>; authority: Fact<AddressSlot> };

/** The DefaultAccountState extension: the state in which each new token account of this mint starts. */
export type DefaultAccountStateFacts = { extension: false } | { extension: true; state: "initialized" | "frozen" };

/** Every field is required. A source that does not cover a field gives its reason. */
export interface TransferRestrictionFacts {
  closeAuthority: Fact<CloseAuthorityFacts>;
  pause: Fact<PauseFacts>;
  /** True when the NonTransferable extension is set: holders cannot transfer the token at all. */
  nonTransferable: Fact<boolean>;
  defaultAccountState: Fact<DefaultAccountStateFacts>;
  /** The base mint's freeze authority. Only this key can thaw an account or change the default account state. */
  freezeAuthority: Fact<AddressSlot>;
}

export interface SourcedTransferRestrictionFacts {
  /** The mint these facts describe; must match the mint being assessed. */
  mint: string;
  source: FactSource;
  facts: TransferRestrictionFacts;
}

/** Flag ids reuse the spec's ids (section 2). */
export type TransferRestrictionFlagId = "close-authority" | "pause-authority" | "transfer-blocked";

/** Every report holds every flag, in this order. */
export const TRANSFER_RESTRICTION_FLAG_IDS: readonly TransferRestrictionFlagId[] = Object.freeze([
  "close-authority",
  "pause-authority",
  "transfer-blocked",
]);

/** The settings `transfer-blocked` combines. */
export type TransferBlockPartId = "non-transferable" | "default-frozen" | "paused";

const FLAG_LABELS: Readonly<Record<TransferRestrictionFlagId, string>> = Object.freeze({
  "close-authority": "Mint close authority",
  "pause-authority": "Pause authority",
  "transfer-blocked": "Transfers blocked",
});

/** One setting of `transfer-blocked`, with its own state. observed-true means the setting blocks transfers now. */
export interface TransferBlockPart {
  id: TransferBlockPartId;
  status: FlagStatus;
  /** Set exactly when the status is unknown or unavailable. */
  reason: FlagReason | null;
  /** The observation, or the reason's exact text. */
  text: string;
  /** The state of the authority that can change this setting (S-17); null when no key can. */
  changeAuthority: FlagStatus | null;
  /** The source this part's observation rests on, with its scope; empty when the part is not observed. */
  basis: FactSource[];
  /**
   * The source an independently observed change authority rests on, with its scope. Filled whenever
   * changeAuthority is observed-true or observed-false, even when the setting itself is not observed
   * (S-3, S-10); empty otherwise.
   */
  changeAuthorityBasis: FactSource[];
}

export interface TransferRestrictionFlag {
  id: TransferRestrictionFlagId;
  label: string;
  status: FlagStatus;
  /** Set exactly when the status is unknown or unavailable. */
  reason: FlagReason | null;
  /** Summary text: the observation with its scope, or the exact text of the reason. */
  text: string;
  /** The source the summary rests on; empty when not observed. */
  basis: FactSource[];
  /** The authority address the source reports; empty when none is present or reported. */
  addresses: string[];
  /** The state of the authority that can change the setting (S-17); null when nobody can or the flag is an authority itself. */
  changeAuthority: FlagStatus | null;
  /**
   * The source an independently observed change authority rests on, with its scope. Filled whenever
   * changeAuthority is observed-true or observed-false, even when the flag itself is not observed
   * (S-3, S-10); empty otherwise.
   */
  changeAuthorityBasis: FactSource[];
  /** `transfer-blocked` only: its three settings in a fixed order. Empty for the other flags. */
  parts: TransferBlockPart[];
}

export interface TransferRestrictionReport {
  mint: string;
  flags: TransferRestrictionFlag[];
  /** Answered-check counts (S-1, S-4): never a grade or a safety signal. Provider-only observations are counted apart (spec Q5). */
  checks: {
    total: number;
    observedByBarkRead: number;
    observedByProviderOnly: number;
    unknown: number;
    unavailable: number;
  };
}

type MissingFact =
  | { status: "unknown"; reason: FactUnknownReason }
  | { status: "unavailable"; reason: FactUnavailableReason };

/** One flag or part before its source scope is added. */
interface Outcome {
  status: FlagStatus;
  reason: FlagReason | null;
  /** The observation, or null when not observed. */
  statement: string | null;
  addresses: string[];
  changeAuthority: FlagStatus | null;
  /** Set when an unresolved aggregate still carries observed statements from its parts. */
  partial?: boolean;
}

const UNKNOWN_REASONS: readonly string[] = ["field-missing", "no-provider-record", "ambiguous", "method-unpublished"];
const UNAVAILABLE_REASONS: readonly string[] = ["not-integrated", "source-error", "mainnet-read-off"];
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
/** Largest Unix second a JavaScript date can show. */
const MAX_SECONDS = 8_640_000_000_000;
/** Upstream `ExtensionType::Pausable` (solana-program/token-2022 at bb1cb315). */
const PAUSABLE = 26;
const NOT_INTEGRATED: MissingFact = { status: "unavailable", reason: "not-integrated" };
const FIELD_MISSING: MissingFact = { status: "unknown", reason: "field-missing" };

// ---------------------------------------------------------------- input checks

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

function checkBoolean(name: string, value: unknown): boolean {
  if (typeof value !== "boolean") throw new TypeError(name + " must be a boolean");
  return value;
}

/** An extension record: `{ extension: false }` alone, or `{ extension: true }` with its fields. */
function extensionRecord(name: string, value: unknown, fields: readonly string[]): Record<string, unknown> | null {
  const record = asRecord(name, value);
  if (record.extension === false) {
    for (const field of fields) {
      if (record[field] !== undefined) throw new TypeError(name + " has no extension but sets " + field);
    }
    return null;
  }
  if (record.extension !== true) throw new TypeError(name + ".extension must be a boolean");
  return record;
}

function checkClose(name: string, value: unknown): CloseAuthorityFacts {
  const record = extensionRecord(name, value, ["authority"]);
  if (record === null) return { extension: false };
  return { extension: true, authority: checkAddressSlot(name + ".authority", record.authority) };
}

function checkPause(name: string, value: unknown): PauseFacts {
  const record = extensionRecord(name, value, ["paused", "authority"]);
  if (record === null) return { extension: false };
  return {
    extension: true,
    paused: checkFact(name + ".paused", record.paused, (v) => checkBoolean(name + ".paused.value", v)),
    authority: checkFact(name + ".authority", record.authority, (v) => checkAddressSlot(name + ".authority.value", v)),
  };
}

function checkDefaultAccountStateFacts(name: string, value: unknown): DefaultAccountStateFacts {
  const record = extensionRecord(name, value, ["state"]);
  if (record === null) return { extension: false };
  const { state } = record;
  if (state !== "initialized" && state !== "frozen") throw new TypeError(name + ".state must be initialized or frozen");
  return { extension: true, state };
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

function checkFacts(name: string, value: unknown): TransferRestrictionFacts {
  const record = asRecord(name, value);
  const field = <T>(key: string, check: (fieldName: string, v: unknown) => T): Fact<T> =>
    checkFact(name + "." + key, record[key], (v) => check(name + "." + key + ".value", v));
  return {
    closeAuthority: field("closeAuthority", checkClose),
    pause: field("pause", checkPause),
    nonTransferable: field("nonTransferable", checkBoolean),
    defaultAccountState: field("defaultAccountState", checkDefaultAccountStateFacts),
    freezeAuthority: field("freezeAuthority", checkAddressSlot),
  };
}

// ---------------------------------------------------------------- facts from Bark's decoded mint

function holder(key: { toBase58(): string } | null): AddressSlot {
  return key === null ? { present: false } : { present: true, address: key.toBase58() };
}

function seen<T>(value: T): Fact<T> {
  return { status: "observed", value };
}

/**
 * The facts of one mint decoded by `readToken2022Mint`, for the token program
 * that owns the account. The caller checks the owner and keeps the read's slot
 * for the source, as `readMintFacts` does.
 *
 * A classic SPL Token mint (`spl-token`) is the 82-byte base layout, so every
 * extension is observed absent; a decoded classic mint with any extension is a
 * contract error and throws. For a Token-2022 mint, a Pausable entry makes the
 * pause fact unavailable (`not-integrated`), and an extension type the decoder
 * does not name makes every fact that would read as absent unknown
 * (`field-missing`).
 */
export function transferRestrictionFactsOfMint(mint: Token2022Mint, program: "spl-token" | "token-2022"): TransferRestrictionFacts {
  if (program !== "spl-token" && program !== "token-2022") throw new TypeError("program must be spl-token or token-2022");
  if (typeof mint !== "object" || mint === null || !Array.isArray(mint.extensions)) {
    throw new TypeError("mint must be a decoded mint");
  }
  if (program === "spl-token" && mint.extensions.length > 0) {
    throw new RangeError("a classic SPL Token mint has no extensions");
  }
  // A type the layout reference does not name comes from a newer token program.
  const unrecognised = mint.extensions.some((entry) => entry.name === null);
  const absence = <T>(value: T): Fact<T> => (unrecognised ? { ...FIELD_MISSING } : seen(value));
  const close = mint.mintCloseAuthority;
  const state = mint.defaultAccountState;
  return {
    // A close extension whose key was cleared reads as revoked, an absence, so it turns unknown too.
    closeAuthority:
      close === null
        ? absence<CloseAuthorityFacts>({ extension: false })
        : close.closeAuthority === null
          ? absence<CloseAuthorityFacts>({ extension: true, authority: { present: false } })
          : seen({ extension: true, authority: holder(close.closeAuthority) }),
    // The Pausable value is not decoded (its live shape is unverified, spec), so this read knows only that it exists.
    pause: mint.extensions.some((entry) => entry.type === PAUSABLE) ? { ...NOT_INTEGRATED } : absence<PauseFacts>({ extension: false }),
    nonTransferable: mint.nonTransferable ? seen(true) : absence(false),
    defaultAccountState: state === null ? absence<DefaultAccountStateFacts>({ extension: false }) : seen({ extension: true, state }),
    freezeAuthority: seen(holder(mint.freezeAuthority)),
  };
}

/** Facts for a read that observed nothing: each fact takes the state and reason of `missing`. */
export function missingTransferRestrictionFacts(missing: MissingFact): TransferRestrictionFacts {
  const fact = checkFact("missing", missing, () => {
    throw new TypeError("missing must be unknown or unavailable");
  }) as MissingFact;
  return {
    closeAuthority: { ...fact },
    pause: { ...fact },
    nonTransferable: { ...fact },
    defaultAccountState: { ...fact },
    freezeAuthority: { ...fact },
  };
}

// ---------------------------------------------------------------- flags

/** changeAuthority stays null only for established inapplicability; a setting that was not observed leaves it not known. */
function notObserved(fact: MissingFact, changeAuthority: FlagStatus | null = null): Outcome {
  return { status: fact.status, reason: fact.reason, statement: null, addresses: [], changeAuthority };
}

/** The status of an authority fact, whether or not the setting it governs was observed. */
function authorityStatus(fact: Fact<AddressSlot>): FlagStatus {
  return fact.status === "observed" ? slotStatus(fact) : fact.status;
}

function observedOutcome(blocks: boolean, statement: string, addresses: string[] = [], changeAuthority: FlagStatus | null = null): Outcome {
  return { status: blocks ? "observed-true" : "observed-false", reason: null, statement, addresses, changeAuthority };
}

function slotStatus(fact: Fact<AddressSlot>): FlagStatus {
  if (fact.status !== "observed") return fact.status;
  return fact.value.present ? "observed-true" : "observed-false";
}

function heldBy(slot: AddressSlot & { present: true }): string {
  return slot.address === null ? "address not reported" : "held by " + slot.address;
}

function closeOutcome(fact: Fact<CloseAuthorityFacts>): Outcome {
  if (fact.status !== "observed") return notObserved(fact);
  const close = fact.value;
  if (!close.extension) return observedOutcome(false, "No mint close authority extension");
  if (!close.authority.present) return observedOutcome(false, "Mint close authority revoked");
  const { authority } = close;
  return observedOutcome(
    true,
    "Mint close authority present, " + heldBy(authority) + "; it can close the mint account once the supply is 0",
    authority.address === null ? [] : [authority.address],
  );
}

function pauseAuthorityOutcome(fact: Fact<PauseFacts>): Outcome {
  if (fact.status !== "observed") return notObserved(fact);
  const pause = fact.value;
  if (!pause.extension) return observedOutcome(false, "No pause extension");
  const authority = pause.authority;
  if (authority.status !== "observed") return notObserved(authority);
  if (!authority.value.present) return observedOutcome(false, "Pause authority revoked");
  const slot = authority.value;
  return observedOutcome(true, "Pause authority present, " + heldBy(slot), slot.address === null ? [] : [slot.address]);
}

function nonTransferablePart(fact: Fact<boolean>): Outcome {
  if (fact.status !== "observed") return notObserved(fact);
  return fact.value
    ? observedOutcome(true, "Non-transferable: holders cannot transfer this token")
    : observedOutcome(false, "No non-transferable extension");
}

function defaultFrozenPart(fact: Fact<DefaultAccountStateFacts>, freeze: Fact<AddressSlot>): Outcome {
  if (fact.status !== "observed") return notObserved(fact, authorityStatus(freeze));
  const state = fact.value;
  if (!state.extension) return observedOutcome(false, "No default-account-state extension");
  const authority = slotStatus(freeze);
  if (state.state === "frozen") {
    const thaw =
      authority === "observed-true"
        ? "the freeze authority can thaw them"
        : authority === "observed-false"
          ? "freeze authority revoked, so they cannot be thawed"
          : "freeze authority not known";
    return observedOutcome(true, "New token accounts start frozen; " + thaw, [], authority);
  }
  const change =
    authority === "observed-true"
      ? "the freeze authority can set this default to frozen instead"
      : authority === "observed-false"
        ? "freeze authority revoked"
        : "freeze authority not known";
  return observedOutcome(false, "New token accounts start unfrozen now; " + change, [], authority);
}

function pausedPart(fact: Fact<PauseFacts>): Outcome {
  // An undecoded or unread Pausable leaves the pause authority not known, never inapplicable.
  if (fact.status !== "observed") return notObserved(fact, fact.status);
  const pause = fact.value;
  if (!pause.extension) return observedOutcome(false, "No pause extension");
  if (pause.paused.status !== "observed") return notObserved(pause.paused, authorityStatus(pause.authority));
  const authority = slotStatus(pause.authority);
  if (pause.paused.value) {
    const resume =
      authority === "observed-true"
        ? "the pause authority can resume them"
        : authority === "observed-false"
          ? "pause authority revoked, so they cannot be resumed"
          : "pause authority not known";
    return observedOutcome(true, "Transfers are paused now; " + resume, [], authority);
  }
  // S-17: "not paused" never reads as settled while the pause authority is present or not known.
  const change =
    authority === "observed-true"
      ? "the pause authority can pause them"
      : authority === "observed-false"
        ? "pause authority revoked"
        : "pause authority not known";
  return observedOutcome(false, "Not paused now; " + change, [], authority);
}

/** Present wins (a key can change it), then unknown, then unavailable, then revoked. Null when no part has an authority. */
function combinedAuthority(statuses: readonly (FlagStatus | null)[]): FlagStatus | null {
  const order: readonly FlagStatus[] = ["observed-true", "unknown", "unavailable", "observed-false"];
  return order.find((status) => statuses.includes(status)) ?? null;
}

/** Any part in force blocks; all parts absent is not blocked; otherwise a check ran without an answer (unknown) before one that could not run. */
function blockedOutcome(parts: readonly Outcome[]): Outcome {
  const changeAuthority = combinedAuthority(parts.map((part) => part.changeAuthority));
  // Every observed part keeps its statement, with its S-17 authority pairing, in the summary whatever the
  // aggregate is; an unresolved aggregate keeps its exact reason text after them.
  const statements = (keepAbsent: boolean): string[] =>
    parts
      .filter((part) => part.statement !== null && (keepAbsent || part.status === "observed-true" || part.statement.includes(";")))
      .map((part) => part.statement as string);
  if (parts.some((part) => part.status === "observed-true")) return observedOutcome(true, statements(false).join(". "), [], changeAuthority);
  if (parts.every((part) => part.status === "observed-false")) {
    return observedOutcome(false, statements(true).join(". "), [], changeAuthority);
  }
  const missing = (parts.find((part) => part.status === "unknown") ?? parts.find((part) => part.status === "unavailable")) as Outcome;
  const paired = statements(false);
  if (paired.length === 0) return { ...missing, statement: null, addresses: [], changeAuthority };
  return {
    status: missing.status,
    reason: missing.reason,
    statement: paired.join(". ") + ". " + FLAG_REASON_TEXT[missing.reason as FlagReason],
    addresses: [],
    changeAuthority,
    partial: true,
  };
}

function isoTime(seconds: number): string {
  return new Date(seconds * 1000).toISOString();
}

/** Who observed something, where and when, as each scoped text names it. */
export function sourceScope(source: FactSource): string {
  if (source.kind === "provider") return source.source + " (provider view, fetched " + isoTime(source.observedAt) + ")";
  // A read that observed nothing has no slot to name.
  const slot = source.slot === null ? "" : " at slot " + source.slot;
  return "Bark read via " + source.source + slot + " (" + source.commitment + ", " + isoTime(source.observedAt) + ")";
}

function outcomeText(outcome: Outcome): string {
  return outcome.statement ?? FLAG_REASON_TEXT[outcome.reason as FlagReason];
}

/** A change authority is observed when it is present (observed-true) or revoked (observed-false). */
function authorityObserved(status: FlagStatus | null): boolean {
  return status === "observed-true" || status === "observed-false";
}

function buildFlag(
  id: TransferRestrictionFlagId,
  outcome: Outcome,
  source: FactSource | null,
  parts: TransferBlockPart[] = [],
): TransferRestrictionFlag {
  const observed = outcome.statement !== null && source !== null;
  // A partial summary names the scope of its observed statements but is not itself an observation.
  const scoped = observed && outcome.partial !== true;
  return {
    id,
    label: FLAG_LABELS[id],
    status: outcome.status,
    reason: outcome.reason,
    text: observed ? outcome.statement + ". Scope: this mint account, " + sourceScope(source) + "." : outcomeText(outcome),
    basis: scoped ? [{ ...source }] : [],
    addresses: [...outcome.addresses],
    changeAuthority: outcome.changeAuthority,
    changeAuthorityBasis: source !== null && authorityObserved(outcome.changeAuthority) ? [{ ...source }] : [],
    parts: parts.map((part) => {
      const scopedPart =
        source === null || (part.status !== "observed-true" && part.status !== "observed-false")
          ? part
          : {
              ...part,
              text: part.text + " Scope: this mint account, " + sourceScope(source) + ".",
              basis: [{ ...source }],
            };
      return source !== null && authorityObserved(part.changeAuthority)
        ? { ...scopedPart, changeAuthorityBasis: [{ ...source }] }
        : scopedPart;
    }),
  };
}

/**
 * Builds the close-authority, pause-authority and transfer-blocked flags for
 * one mint from one source.
 *
 * The source must describe `mint`. Malformed facts, a non-observed fact
 * without a reason, or a reason that does not belong to its state are contract
 * errors and throw, as is an observed fact from a Bark read without a slot
 * (S-10). No source (null) gives every flag "not integrated".
 */
export function assessTransferRestrictionFlags(
  mint: string,
  sourced: SourcedTransferRestrictionFacts | null,
): TransferRestrictionReport {
  requireAddress("mint", mint);
  let source: FactSource | null = null;
  let facts: TransferRestrictionFacts = missingTransferRestrictionFacts(NOT_INTEGRATED);
  if (sourced !== null) {
    const record = asRecord("sourced", sourced);
    if (record.mint !== mint) throw new RangeError("sourced describes another mint");
    source = checkSource("sourced.source", record.source);
    facts = checkFacts("sourced.facts", record.facts);
    if (source.kind === "bark-read" && source.slot === null && Object.values(facts).some((fact) => fact.status === "observed")) {
      throw new RangeError("sourced is a Bark read with observed facts but no slot");
    }
  }

  const partOutcomes: [TransferBlockPartId, Outcome][] = [
    ["non-transferable", nonTransferablePart(facts.nonTransferable)],
    ["default-frozen", defaultFrozenPart(facts.defaultAccountState, facts.freezeAuthority)],
    ["paused", pausedPart(facts.pause)],
  ];
  const parts: TransferBlockPart[] = partOutcomes.map(([id, outcome]) => ({
    id,
    status: outcome.status,
    reason: outcome.reason,
    text: outcomeText(outcome),
    changeAuthority: outcome.changeAuthority,
    basis: [],
    changeAuthorityBasis: [],
  }));

  const flags = [
    buildFlag("close-authority", closeOutcome(facts.closeAuthority), source),
    buildFlag("pause-authority", pauseAuthorityOutcome(facts.pause), source),
    buildFlag("transfer-blocked", blockedOutcome(partOutcomes.map(([, outcome]) => outcome)), source, parts),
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
