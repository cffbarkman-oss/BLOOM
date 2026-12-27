/**
 * The identity section of a token page: which token an address is, and whether it resolves at all.
 *
 * Implements the identity header of the token page spec (`docs/TOKEN_PAGE_SPEC.md` section 4.1, with
 * the page states of section 6). Pure, like `composeTokenPage`: every read is passed in, nothing is
 * fetched, and the output is a value a renderer draws without deciding anything.
 *
 * Four page states, decided in this order:
 * - "invalid-address": the text is not a Solana address, which is base58 of exactly 32 bytes.
 *   Decided from the text alone. No read can exist for such an address, so a supplied read is refused.
 * - "not-found": a slot-stamped read found no account at the address, or an account that is not a
 *   mint. A registry listing or leftover on-chain metadata for the address never makes it found.
 * - "unidentified": the mint account was read, but no source gives it a name or symbol. On-chain
 *   facts are shown; the name and symbol fields say why they are missing.
 * - "identified": the mint account was read and a name or a symbol is known.
 *
 * A mint read that has not answered (never read, or the read failed) is none of the four. The section
 * is then "unresolved" (the spec's loading or provider-error state), never "not-found": a missing
 * read is not an observation of absence.
 *
 * Every field carries its own source, observation time and provenance. "on-chain" is a slot-stamped
 * account read. "registry" is an off-chain token list, which is the weaker claim (spec section 4.1).
 * - Decimals, supply and both authorities come from the mint account. A field the read did not
 *   report is "unknown": never 0, "revoked" or a registry's number. Registry decimals are a
 *   cross-check only: a wrong one would mis-scale every amount on the page.
 * - Name and symbol come from on-chain metadata first. A registry fills one only when on-chain
 *   metadata has none, and only when every registry that lists it agrees.
 * - A registry value that differs from the shown one is listed beside it (`disagreeing`), never
 *   instead of it. Registry never overrides on-chain.
 * - Names and symbols are printed without hidden characters, but compared with them: a registry whose
 *   text differs only by a hidden character is still listed, even when both values then print the same.
 * - Authorities use exactly two values, "present" and "revoked" (spec 4.1 vocabulary correction).
 *   An absent authority reads "revoked", also when it was never set. An unread one is "unknown".
 *
 * Throws on malformed or self-contradictory reads (another mint's facts, a time after `now`, one
 * registry source twice) rather than guessing.
 */

const BASE58_ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
/** The longest base58 text of 32 bytes (all 0xff) has 44 characters. */
const MAX_ADDRESS_CHARS = 44;
const ADDRESS_BYTES = 32;
const U64_MAX = (1n << 64n) - 1n;
const U8_MAX = 255;

export type InvalidAddressReason = "empty" | "not-base58" | "not-32-bytes";

/** One line per reason, shown as the whole identity header of an invalid address. */
export const INVALID_ADDRESS_TEXT: Readonly<Record<InvalidAddressReason, string>> = Object.freeze({
  empty: "No address entered.",
  "not-base58": "Not a Solana address: it contains characters outside base58.",
  "not-32-bytes": "Not a Solana address: it does not decode to 32 bytes.",
});

/**
 * Why `address` is not a Solana address, or null when it is one. The text is judged exactly as given:
 * surrounding spaces count as characters outside base58 (trimming belongs to the input field). The spec's
 * empty landing state (section 6) belongs to the page, which has no identity section then. An empty
 * string that still reaches this module is "empty", so it can never trigger a read.
 */
export function addressProblem(address: string): InvalidAddressReason | null {
  if (typeof address !== "string") throw new TypeError("address must be a string");
  if (address.length === 0) return "empty";
  for (const char of address) {
    if (!BASE58_ALPHABET.includes(char)) return "not-base58";
  }
  if (address.length > MAX_ADDRESS_CHARS) return "not-32-bytes";
  // Base58 keeps each leading zero byte as one "1"; the rest is the big-endian value of the other bytes.
  let zeros = 0;
  while (zeros < address.length && address[zeros] === "1") zeros += 1;
  let value = 0n;
  for (let i = zeros; i < address.length; i += 1) {
    value = value * 58n + BigInt(BASE58_ALPHABET.indexOf(address.charAt(i)));
  }
  let bytes = zeros;
  for (; value > 0n; value >>= 8n) bytes += 1;
  return bytes === ADDRESS_BYTES ? null : "not-32-bytes";
}

/** A slot-stamped read of one on-chain account. Times are unix seconds. */
export interface OnChainObservation {
  /** Who read it, for example "bark-read devnet". Shown as given. */
  source: string;
  slot: number;
  observedAt: number;
}

/** An authority as the mint account stores it. `address: null`: set, but the read did not say which. */
export type AuthorityReading = { present: true; address: string | null } | { present: false };

/** The read of the account at the page's address. A field of a read mint is null when not reported. */
export type MintAccountRead =
  | { state: "unknown" }
  | { state: "unavailable"; reason: string }
  | { state: "no-account"; address: string; observation: OnChainObservation }
  | { state: "not-a-mint"; address: string; observation: OnChainObservation }
  | {
    state: "mint";
    address: string;
    observation: OnChainObservation;
    decimals: number | null;
    /** Raw token units (u64), no decimals applied. */
    supply: bigint | null;
    mintAuthority: AuthorityReading | null;
    freezeAuthority: AuthorityReading | null;
  };

/**
 * The on-chain metadata read, from a metadata account or a Token-2022 metadata extension.
 * `record: null` means the read found no metadata for the mint.
 */
export type OnChainMetadataRead =
  | { state: "unknown" }
  | { state: "unavailable"; reason: string }
  | { state: "observed"; mint: string; observation: OnChainObservation; record: { name: string; symbol: string } | null };

/** One off-chain registry's entry for the mint. An omitted field is not listed by that registry. */
export interface RegistryEntry {
  mint: string;
  /** The registry, for example "token-list:strict". Unique within one read. */
  source: string;
  observedAt: number;
  name?: string;
  symbol?: string;
  decimals?: number;
}

/** Every registry consulted. `entries: []` means they were read and none lists the mint. */
export type RegistryRead =
  | { state: "unknown" }
  | { state: "unavailable"; reason: string }
  | { state: "observed"; entries: readonly RegistryEntry[] };

export interface IdentitySectionInput {
  /** The address as entered. */
  address: string;
  /** Omitted when the account was not read. */
  mint?: MintAccountRead;
  /** Omitted when on-chain metadata was not read. */
  metadata?: OnChainMetadataRead;
  /** Omitted when no registry was read. */
  registry?: RegistryRead;
  /** Unix seconds when the section is composed. */
  now: number;
}

export type IdentityProvenance = "on-chain" | "registry";

/** A registry's value for one field. */
export interface RegistryClaim<T> {
  value: T;
  source: string;
  observedAt: number;
}

export type IdentityFieldUnknownReason = "not-read" | "not-reported" | "none-found" | "registries-disagree";

export type IdentityFieldUnavailableReason = "source-error";

/** Display text per reason for a field with no value. */
export const IDENTITY_FIELD_TEXT: Readonly<Record<IdentityFieldUnknownReason | IdentityFieldUnavailableReason, string>> =
  Object.freeze({
    "not-read": "Not known: not read yet.",
    "not-reported": "Not known: the read did not report this.",
    "none-found": "Not known: no source names this token.",
    "registries-disagree": "Not known: registries disagree.",
    "source-error": "Unavailable: the source could not be reached.",
  });

export type IdentityField<T> =
  | ({
    state: "observed";
    value: T;
    source: string;
    observedAt: number;
    /**
     * Registry values that differ from `value`, sorted by source. Shown beside it, never instead.
     * Names and symbols are compared before hidden characters are removed, so a listed one can print
     * the same as `value`: the sources still gave different text.
     */
    disagreeing: RegistryClaim<T>[];
  } & ({ provenance: "on-chain"; slot: number } | { provenance: "registry"; slot: null }))
  | {
    state: "unknown";
    reason: IdentityFieldUnknownReason;
    text: string;
    /** Registry values not used as this field's value, sorted by source. */
    claims: RegistryClaim<T>[];
  }
  | { state: "unavailable"; reason: IdentityFieldUnavailableReason; text: string; detail: string };

/** The spec's two authority values. Unknown is a field state, never a third value. */
export type AuthorityStatus = "present" | "revoked";

export type AuthorityValue = { status: "present"; holder: string | null } | { status: "revoked" };

export interface IdentityFields {
  name: IdentityField<string>;
  symbol: IdentityField<string>;
  decimals: IdentityField<number>;
  /** Raw token units. Unknown is never shown as 0. */
  supply: IdentityField<bigint>;
  mintAuthority: IdentityField<AuthorityValue>;
  freezeAuthority: IdentityField<AuthorityValue>;
}

/** The four page states of the spec, in the order they are decided. */
export const IDENTITY_PAGE_STATES = Object.freeze(["invalid-address", "not-found", "unidentified", "identified"] as const);

export type IdentityPageState = (typeof IDENTITY_PAGE_STATES)[number];

/** A source that still lists a token at an address where the mint read found none. */
export interface IdentityListing {
  provenance: IdentityProvenance;
  source: string;
}

export type IdentitySection =
  | {
    state: "invalid-address";
    address: string;
    reason: InvalidAddressReason;
    sentence: string;
    fields: null;
    generatedAt: number;
  }
  | {
    state: "not-found";
    address: string;
    reason: "no-account" | "not-a-mint";
    observation: OnChainObservation;
    /** Metadata or registries that still list a token here; the mint read wins over them. */
    listedBy: IdentityListing[];
    sentence: string;
    fields: null;
    generatedAt: number;
  }
  | {
    /** Not one of the four page states: the mint read has not answered, so nothing is decided. */
    state: "unresolved";
    address: string;
    reason: "not-read" | "source-error";
    sentence: string;
    fields: IdentityFields;
    generatedAt: number;
  }
  | {
    state: "unidentified" | "identified";
    address: string;
    /** The mint account read that resolved the address. */
    observation: OnChainObservation;
    sentence: string;
    fields: IdentityFields;
    generatedAt: number;
  };

type Unread = { state: "unknown" } | { state: "unavailable"; reason: string };

interface CheckedMintFacts {
  state: "mint";
  observation: OnChainObservation;
  decimals: number | null;
  supply: bigint | null;
  mintAuthority: AuthorityValue | null;
  freezeAuthority: AuthorityValue | null;
}

type CheckedMint =
  | Unread
  | { state: "no-account"; observation: OnChainObservation }
  | { state: "not-a-mint"; observation: OnChainObservation }
  | CheckedMintFacts;

const NOT_READ: { state: "unknown" } = Object.freeze({ state: "unknown" });

function nonEmptyString(value: unknown, name: string): string {
  if (typeof value !== "string" || value.trim().length === 0) throw new TypeError(name + " must be a non-empty string");
  return value;
}

function unixSeconds(value: unknown, name: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(name + " must be a nonnegative integer of unix seconds");
  }
  return value;
}

function observedTime(value: unknown, name: string, now: number): number {
  const time = unixSeconds(value, name);
  if (time > now) throw new RangeError(name + " cannot be later than now");
  return time;
}

function checkedObservation(value: unknown, name: string, now: number): OnChainObservation {
  if (typeof value !== "object" || value === null) throw new TypeError(name + " must be an object");
  const o = value as OnChainObservation;
  if (typeof o.slot !== "number" || !Number.isSafeInteger(o.slot) || o.slot < 0) {
    throw new RangeError(name + ".slot must be a nonnegative integer");
  }
  return {
    source: nonEmptyString(o.source, name + ".source"),
    slot: o.slot,
    observedAt: observedTime(o.observedAt, name + ".observedAt", now),
  };
}

function checkedDecimals(value: unknown, name: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0 || value > U8_MAX) {
    throw new RangeError(name + " must be an integer from 0 to 255");
  }
  return value;
}

/** A name or symbol from one source. */
interface DisplayText {
  /** As the source gave it, without padding. Decides whether two sources agree. Never printed. */
  read: string;
  /** What the page prints: `read` without hidden characters. Never empty. */
  shown: string;
}

/**
 * Characters a name never needs: controls (C0, DEL, C1), lone surrogates (`\p{Cs}` never matches half
 * of a valid pair), bidirectional controls (the set @bark/chart refuses in drawing text), and the
 * zero-width space, word joiner and byte order mark.
 */
const HIDDEN_CHARACTERS = /[\p{Cc}\p{Cs}\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069\u200b\u2060\ufeff]/gu;

/** An emoji. `\p{Emoji}` alone would also admit digits, "#" and "*". */
const EMOJI = String.raw`(?=\p{Extended_Pictographic})\p{Emoji}`;
const ARABIC_LETTER = String.raw`(?=\p{Script=Arabic})\p{L}`;

/**
 * Every zero-width joiner and non-joiner. Group 1 matches only where one has a real use:
 * - U+200D between two emoji, the first with an optional variation selector or skin tone.
 * - U+200C between two Arabic-script letters, as Persian spelling needs. Vowel and hamza marks belong
 *   to the letter they follow.
 * Each branch matches the joiner before it looks back, so only a joiner pays for the look back over a
 * run of marks, and a long run costs linear time.
 */
const JOINERS = new RegExp(
  String.raw`(\u200d(?<=${EMOJI}[\ufe0e\ufe0f\u{1f3fb}-\u{1f3ff}]?\u200d)(?=${EMOJI})`
    + String.raw`|\u200c(?<=${ARABIC_LETTER}\p{M}*\u200c)(?=${ARABIC_LETTER}))|[\u200c\u200d]`,
  "gu",
);

/**
 * A name or symbol, both as read and as printed. Null when nothing is left to print: an empty name is
 * no name.
 *
 * Reading drops the fixed-width NUL padding and the surrounding spaces. Printing also removes, anywhere
 * in the text, the `HIDDEN_CHARACTERS` and every joiner that `JOINERS` does not keep. Unseen, they make
 * a name read as another one (U+202E turns a stored "LOS" into "SOL"), and an inner NUL or a lone
 * surrogate would make `escapeHtml` refuse the whole page. Nothing marks where one was removed.
 *
 * Agreement between sources is therefore decided on `read`. A name with a hidden character is not the
 * name it looks like; comparing the printed texts would report that the sources agree, which hides
 * exactly the case a reader needs to see.
 */
function displayText(value: unknown, name: string): DisplayText | null {
  if (typeof value !== "string") throw new TypeError(name + " must be a string");
  // The lookbehind starts one match per run of NULs, so a long inner run costs linear time.
  const read = value.replace(/(?<!\u0000)\u0000+$/u, "").trim();
  // Joiners second: what counts is the characters printed next to them.
  const shown = read.replace(HIDDEN_CHARACTERS, "").replace(JOINERS, "$1").trim();
  return shown.length === 0 ? null : { read, shown };
}

function shownClaims(claims: RegistryClaim<DisplayText>[]): RegistryClaim<string>[] {
  return claims.map((claim) => ({ ...claim, value: claim.value.shown }));
}

function checkedAuthority(value: unknown, name: string): AuthorityValue | null {
  if (value === null) return null;
  if (typeof value !== "object") throw new TypeError(name + " must be an authority reading or null");
  const reading = value as AuthorityReading;
  if (reading.present === false) return { status: "revoked" };
  if (reading.present !== true) throw new TypeError(name + ".present must be true or false");
  if (reading.address === null) return { status: "present", holder: null };
  if (typeof reading.address !== "string" || addressProblem(reading.address) !== null) {
    throw new RangeError(name + ".address must be a Solana address or null");
  }
  return { status: "present", holder: reading.address };
}

function checkedSupply(value: unknown): bigint | null {
  if (value === null) return null;
  if (typeof value !== "bigint" || value < 0n || value > U64_MAX) {
    throw new RangeError("mint supply must be a u64 bigint of raw units, or null if unreported");
  }
  return value;
}

function unread(value: unknown, name: string): Unread | null {
  if (typeof value !== "object" || value === null) throw new TypeError(name + " must be a read state object");
  const read = value as { state?: unknown; reason?: unknown };
  if (read.state === "unknown") return NOT_READ;
  if (read.state === "unavailable") return { state: "unavailable", reason: nonEmptyString(read.reason, name + ".reason") };
  return null;
}

function bySource(a: { source: string }, b: { source: string }): number {
  return a.source < b.source ? -1 : a.source > b.source ? 1 : 0;
}

function checkedMint(value: unknown, address: string, now: number): CheckedMint {
  const early = unread(value, "mint");
  if (early !== null) return early;
  const read = value as Exclude<MintAccountRead, Unread>;
  if (read.state !== "no-account" && read.state !== "not-a-mint" && read.state !== "mint") {
    throw new TypeError("mint state must be unknown, unavailable, no-account, not-a-mint or mint");
  }
  if (read.address !== address) throw new RangeError("the mint read is for another address");
  const observation = checkedObservation(read.observation, "mint.observation", now);
  if (read.state === "no-account") return { state: "no-account", observation };
  if (read.state === "not-a-mint") return { state: "not-a-mint", observation };
  return {
    state: "mint",
    observation,
    decimals: read.decimals === null ? null : checkedDecimals(read.decimals, "mint decimals"),
    supply: checkedSupply(read.supply),
    mintAuthority: checkedAuthority(read.mintAuthority, "mintAuthority"),
    freezeAuthority: checkedAuthority(read.freezeAuthority, "freezeAuthority"),
  };
}

interface CheckedMetadata {
  read: Unread | { state: "observed"; observation: OnChainObservation; exists: boolean };
  name: DisplayText | null;
  symbol: DisplayText | null;
}

function checkedMetadata(value: unknown, address: string, now: number): CheckedMetadata {
  const early = unread(value, "metadata");
  if (early !== null) return { read: early, name: null, symbol: null };
  const read = value as Extract<OnChainMetadataRead, { state: "observed" }>;
  if (read.state !== "observed") throw new TypeError("metadata state must be unknown, unavailable or observed");
  if (read.mint !== address) throw new RangeError("the metadata read is for another mint");
  const observation = checkedObservation(read.observation, "metadata.observation", now);
  if (read.record === null) return { read: { state: "observed", observation, exists: false }, name: null, symbol: null };
  if (typeof read.record !== "object") throw new TypeError("metadata record must be an object or null");
  return {
    read: { state: "observed", observation, exists: true },
    name: displayText(read.record.name, "metadata name"),
    symbol: displayText(read.record.symbol, "metadata symbol"),
  };
}

interface CheckedRegistry {
  read: Unread | { state: "observed" };
  /** Entry sources, sorted. */
  listing: string[];
  name: RegistryClaim<DisplayText>[];
  symbol: RegistryClaim<DisplayText>[];
  decimals: RegistryClaim<number>[];
}

function checkedRegistry(value: unknown, address: string, now: number): CheckedRegistry {
  const out: CheckedRegistry = { read: NOT_READ, listing: [], name: [], symbol: [], decimals: [] };
  const early = unread(value, "registry");
  if (early !== null) return { ...out, read: early };
  const read = value as Extract<RegistryRead, { state: "observed" }>;
  if (read.state !== "observed") throw new TypeError("registry state must be unknown, unavailable or observed");
  if (!Array.isArray(read.entries)) throw new TypeError("registry entries must be an array");
  const seen = new Set<string>();
  for (const entry of read.entries as unknown[]) {
    if (typeof entry !== "object" || entry === null) throw new TypeError("a registry entry must be an object");
    const e = entry as RegistryEntry;
    const source = nonEmptyString(e.source, "registry source");
    if (seen.has(source)) throw new RangeError("registry source listed twice: " + source);
    seen.add(source);
    if (e.mint !== address) throw new RangeError("registry entry " + source + " is for another mint");
    const observedAt = observedTime(e.observedAt, "registry " + source + " observedAt", now);
    out.listing.push(source);
    const name = e.name === undefined ? null : displayText(e.name, "registry " + source + " name");
    if (name !== null) out.name.push({ value: name, source, observedAt });
    const symbol = e.symbol === undefined ? null : displayText(e.symbol, "registry " + source + " symbol");
    if (symbol !== null) out.symbol.push({ value: symbol, source, observedAt });
    if (e.decimals !== undefined) {
      out.decimals.push({ value: checkedDecimals(e.decimals, "registry " + source + " decimals"), source, observedAt });
    }
  }
  out.read = { state: "observed" };
  out.listing.sort();
  out.name.sort(bySource);
  out.symbol.sort(bySource);
  out.decimals.sort(bySource);
  return out;
}

function unknownField<T>(reason: IdentityFieldUnknownReason, claims: RegistryClaim<T>[] = []): IdentityField<T> {
  return { state: "unknown", reason, text: IDENTITY_FIELD_TEXT[reason], claims };
}

function unavailableField<T>(detail: string): IdentityField<T> {
  return { state: "unavailable", reason: "source-error", text: IDENTITY_FIELD_TEXT["source-error"], detail };
}

function onChainValue<T>(value: T, observation: OnChainObservation, disagreeing: RegistryClaim<T>[]): IdentityField<T> {
  return {
    state: "observed",
    value,
    provenance: "on-chain",
    source: observation.source,
    slot: observation.slot,
    observedAt: observation.observedAt,
    disagreeing,
  };
}

/** A field only the mint account reports. Registry claims are cross-checks, never the value. */
function mintField<T>(
  mint: Unread | CheckedMintFacts,
  pick: (facts: CheckedMintFacts) => T | null,
  claims: RegistryClaim<T>[] = [],
): IdentityField<T> {
  if (mint.state === "unknown") return unknownField("not-read", claims);
  if (mint.state === "unavailable") return unavailableField("mint account: " + mint.reason);
  const value = pick(mint);
  if (value === null) return unknownField("not-reported", claims);
  return onChainValue(value, mint.observation, claims.filter((claim) => claim.value !== value));
}

/** Name or symbol: on-chain metadata first, then registries only when they all agree on the text as read. */
function displayField(
  onChain: DisplayText | null,
  metadata: CheckedMetadata["read"],
  registry: CheckedRegistry["read"],
  claims: RegistryClaim<DisplayText>[],
): IdentityField<string> {
  // Metadata values exist only when the read observed a record.
  if (onChain !== null && metadata.state === "observed") {
    const disagreeing = claims.filter((claim) => claim.value.read !== onChain.read);
    return onChainValue(onChain.shown, metadata.observation, shownClaims(disagreeing));
  }
  if (claims.length > 0) {
    const first = claims[0]!;
    if (claims.some((claim) => claim.value.read !== first.value.read)) {
      return unknownField("registries-disagree", shownClaims(claims));
    }
    // All agree: name the newest entry, the first by source on a tie (claims are sorted by source).
    let pick = first;
    for (const claim of claims) if (claim.observedAt > pick.observedAt) pick = claim;
    return {
      state: "observed",
      value: pick.value.shown,
      provenance: "registry",
      source: pick.source,
      slot: null,
      observedAt: pick.observedAt,
      disagreeing: [],
    };
  }
  const failed: string[] = [];
  if (metadata.state === "unavailable") failed.push("on-chain metadata: " + metadata.reason);
  if (registry.state === "unavailable") failed.push("registry: " + registry.reason);
  if (failed.length > 0) return unavailableField(failed.join("; "));
  if (metadata.state === "unknown" || registry.state === "unknown") return unknownField("not-read");
  return unknownField("none-found");
}

/** Builds the identity section. Throws on malformed or self-contradictory reads rather than guessing. */
export function composeIdentitySection(input: IdentitySectionInput): IdentitySection {
  if (typeof input !== "object" || input === null) throw new TypeError("identity section input must be an object");
  const address = input.address;
  if (typeof address !== "string") throw new TypeError("address must be a string");
  const now = unixSeconds(input.now, "now");
  const rawMint: unknown = input.mint ?? NOT_READ;
  const rawMetadata: unknown = input.metadata ?? NOT_READ;
  const rawRegistry: unknown = input.registry ?? NOT_READ;

  const problem = addressProblem(address);
  if (problem !== null) {
    for (const [name, read] of [["mint", rawMint], ["metadata", rawMetadata], ["registry", rawRegistry]] as const) {
      const state = unread(read, name);
      if (state === null || state.state !== "unknown") {
        throw new RangeError("a malformed address cannot have been read, but a " + name + " read was supplied");
      }
    }
    return {
      state: "invalid-address",
      address,
      reason: problem,
      sentence: INVALID_ADDRESS_TEXT[problem],
      fields: null,
      generatedAt: now,
    };
  }

  const mint = checkedMint(rawMint, address, now);
  const metadata = checkedMetadata(rawMetadata, address, now);
  const registry = checkedRegistry(rawRegistry, address, now);

  if (mint.state === "no-account" || mint.state === "not-a-mint") {
    const listedBy: IdentityListing[] = [];
    if (metadata.read.state === "observed" && metadata.read.exists) {
      listedBy.push({ provenance: "on-chain", source: metadata.read.observation.source });
    }
    for (const source of registry.listing) listedBy.push({ provenance: "registry", source });
    const head = mint.state === "no-account"
      ? "No account exists at this address (read at slot " + mint.observation.slot.toString() + ")."
      : "The account at this address is not a token mint (read at slot " + mint.observation.slot.toString() + ").";
    const tail = listedBy.length === 0
      ? ""
      : " Still listed as a token by " + listedBy.map((l) => l.source).join(", ") + "; the mint read wins.";
    return {
      state: "not-found",
      address,
      reason: mint.state,
      observation: mint.observation,
      listedBy,
      sentence: head + tail,
      fields: null,
      generatedAt: now,
    };
  }

  const fields: IdentityFields = {
    name: displayField(metadata.name, metadata.read, registry.read, registry.name),
    symbol: displayField(metadata.symbol, metadata.read, registry.read, registry.symbol),
    decimals: mintField(mint, (facts) => facts.decimals, registry.decimals),
    supply: mintField(mint, (facts) => facts.supply),
    mintAuthority: mintField(mint, (facts) => facts.mintAuthority),
    freezeAuthority: mintField(mint, (facts) => facts.freezeAuthority),
  };

  if (mint.state === "unknown" || mint.state === "unavailable") {
    return {
      state: "unresolved",
      address,
      reason: mint.state === "unknown" ? "not-read" : "source-error",
      sentence: mint.state === "unknown"
        ? "The address has not been read yet; whether a token exists here is unknown."
        : "The address could not be read (" + mint.reason + "); whether a token exists here is unknown.",
      fields,
      generatedAt: now,
    };
  }

  const slot = mint.observation.slot.toString();
  const identified = fields.name.state === "observed" || fields.symbol.state === "observed";
  return {
    state: identified ? "identified" : "unidentified",
    address,
    observation: mint.observation,
    sentence: identified
      ? "Token mint found (read at slot " + slot + ")."
      : "Token mint found (read at slot " + slot + "), but no name or symbol is known: on-chain facts only.",
    fields,
    generatedAt: now,
  };
}
