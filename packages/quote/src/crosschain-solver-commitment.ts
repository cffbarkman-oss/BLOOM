import { createHash } from "node:crypto";
import { evaluateQuoteValidity } from "./crosschain-validity.js";
import { canonicalJson } from "./hash.js";
import type { AssetAmount, AssetIdentity, Unknown } from "./types.js";

/**
 * What a solver signs when it promises to fill one cross-chain quote, and the check of it.
 *
 * A cross-chain quote may carry the "firm" label only while this check returns "verified". With any
 * other status the quote is indicative.
 *
 * The flow: Bark builds the terms from its own quote. The solver signs their digest. The check then
 * compares the solver's terms with Bark's, one by one, and asks the injected verifier about the
 * signature. The first rule that applies decides, in this order:
 *
 *   refused   malformed                   the message is not a signed version 1 commitment
 *   unknown   quote-malformed             Bark's own terms are unusable, so nothing can be compared
 *   refused   term-mismatch               at least one term differs from the quote
 *   unknown   clock-unknown               `nowMs` is no reading in Unix milliseconds
 *   refused   expired                     `nowMs` has reached `expiryMs`
 *   unknown   verifier-missing            there is no function to ask
 *   unknown   verifier-failed             the verifier threw
 *   unknown   verifier-answer-malformed   the answer is not a boolean, and a promise is not one
 *   refused   signature-invalid           the verifier answered false
 *   verified  signature-valid             the verifier answered true
 *
 * "verified" is a signed promise and nothing more. It supports at most "optimistic_prefunded". No
 * funds were seen, locked or moved. Nothing has settled.
 *
 * Pure: no network, clock, key, signing or stored state. Bad data gives a status, never an exception.
 * Only an error that the caller's own objects throw, for example in a getter, propagates unchanged.
 *
 * Not checked here: whether the solver holds the funds, and whether this commitment was used before.
 * The result holds for `nowMs` only. Check again right before consent. The result is not a consent.
 */

/** Part of the signed data, so a signature made for another purpose never fits. */
export const SOLVER_COMMITMENT_DOMAIN = "bark.quote.crosschain-solver-commitment";
/** Raise it with every change to the terms or their meaning. Any other version is refused. */
export const SOLVER_COMMITMENT_VERSION = 1;

/**
 * Exactly these fields, on every level. An unknown field is refused and not dropped, because it may
 * hold a condition that the reader would never see.
 *
 * Text is compared exactly. The caller brings chain names, asset ids and addresses into one canonical
 * form first. A chain name must also tell a test network from a main network.
 */
export interface SolverCommitmentTerms {
  readonly version: typeof SOLVER_COMMITMENT_VERSION;
  readonly domain: typeof SOLVER_COMMITMENT_DOMAIN;
  readonly solverId: string;
  /** `quoteHash` of the full quote: 64 lowercase hex digits. */
  readonly quoteHash: string;
  readonly routeId: string;
  /** Ties the promise to one attempt of the user. */
  readonly idempotencyKey: string;
  /** What the solver takes on the source chain. */
  readonly input: AssetAmount;
  /** What the recipient is credited on the destination chain. */
  readonly output: AssetAmount;
  readonly recipient: string;
  /** Unix milliseconds. The promise has already ended at this moment. */
  readonly expiryMs: number;
}

/** The solver's message. Any field next to these two is unsigned and ignored. */
export interface SolverCommitment {
  readonly terms: SolverCommitmentTerms;
  /** Opaque here. Its encoding is a matter between the solver and the verifier. */
  readonly signature: string;
}

/**
 * Answers whether `signature` is the signature of `solverId` over `digest`.
 *
 * The verifier picks the scheme, because each chain has its own. It must look up the solver's key in a
 * trusted list. A key taken from the solver's message proves nothing.
 */
export type SolverSignatureVerifier = (request: {
  readonly solverId: string;
  /** `solverCommitmentDigest` of the checked terms. */
  readonly digest: string;
  readonly signature: string;
}) => boolean;

export interface SolverCommitmentCheck {
  /** Untrusted. */
  readonly commitment: SolverCommitment;
  /** The same terms as Bark's own quote states them. Never copy them from the solver's message. */
  readonly quoteTerms: SolverCommitmentTerms;
  /** The caller's clock in Unix milliseconds. */
  readonly nowMs: number | Unknown;
  readonly verifySignature?: SolverSignatureVerifier;
}

type Term = keyof SolverCommitmentTerms;
/** "terms" stands for the whole object: it is missing, or it has a field that is not a term. */
export type SolverCommitmentField = Term | "terms" | "signature";

/** Frozen on every level. Only "verified" may proceed. */
export type SolverCommitmentResult =
  | {
    readonly status: "verified"; readonly reason: "signature-valid";
    /** The most this result supports. The type allows no stronger claim. */
    readonly finality: "optimistic_prefunded";
    readonly digest: string;
    /** The checked copy. Use this one from here on, because the caller's object may have changed. */
    readonly terms: SolverCommitmentTerms;
  }
  | {
    readonly status: "refused"; readonly reason: "malformed" | "term-mismatch" | "expired" | "signature-invalid";
    readonly finality: Unknown;
    /** Every field at fault, in the order of `SolverCommitmentTerms`. */
    readonly fields: readonly SolverCommitmentField[];
  }
  | {
    readonly status: "unknown";
    readonly reason:
      | "quote-malformed" | "clock-unknown" | "verifier-missing" | "verifier-failed" | "verifier-answer-malformed";
    readonly finality: Unknown;
    /** The faults in `quoteTerms` for "quote-malformed". Empty for every other reason. */
    readonly fields: readonly SolverCommitmentField[];
  };

/**
 * SHA-256 of the terms as canonical JSON, in lowercase hex. The order of the keys never matters.
 *
 * A fingerprint and not a check. A decimal string and its bigint give the same digest. Solvers can
 * therefore compute it from JSON text. `checkSolverCommitment` accepts the bigint only.
 */
export function solverCommitmentDigest(terms: SolverCommitmentTerms): string {
  return createHash("sha256").update(canonicalJson(terms), "utf8").digest("hex");
}

// The readers below turn untrusted data into frozen copies. They read each field only once, so a
// getter cannot answer differently between check and use. They return undefined for bad data.

/** Absent and inherited fields give undefined, and no reader accepts that. */
function field(container: unknown, key: string): unknown {
  return typeof container === "object" && container !== null && Object.hasOwn(container, key)
    ? Reflect.get(container, key) : undefined;
}

/** True for an object with no own field besides `names`. The readers find a missing one. */
function hasOnly(value: unknown, names: readonly PropertyKey[]): boolean {
  return typeof value === "object" && value !== null && Reflect.ownKeys(value).every(key => names.includes(key));
}

/** With the u flag this finds a lone UTF-16 surrogate only. Canonical JSON cannot encode one. */
const LONE_SURROGATE = /\p{Surrogate}/u;

function readText(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() !== "" && !LONE_SURROGATE.test(value) ? value : undefined;
}

function readHash(value: unknown): string | undefined {
  return typeof value === "string" && /^[0-9a-f]{64}$/.test(value) ? value : undefined;
}

function readAsset(value: unknown): AssetIdentity | undefined {
  if (!hasOnly(value, ["chain", "assetId", "decimals"])) return undefined;
  const chain = readText(field(value, "chain"));
  const assetId = readText(field(value, "assetId"));
  const decimals = field(value, "decimals");
  if (chain === undefined || assetId === undefined) return undefined;
  if (typeof decimals !== "number" || !Number.isSafeInteger(decimals) || decimals < 0) return undefined;
  return Object.freeze({ chain, assetId, decimals });
}

/** 0 units are refused: such a promise takes or delivers nothing. */
function readAmount(value: unknown): AssetAmount | undefined {
  if (!hasOnly(value, ["asset", "units"])) return undefined;
  const asset = readAsset(field(value, "asset"));
  const units = field(value, "units");
  return asset === undefined || typeof units !== "bigint" || units <= 0n ? undefined : Object.freeze({ asset, units });
}

/** The validity module owns the rule for Unix milliseconds. It throws on anything else. */
function readDeadline(value: unknown): number | undefined {
  const deadlineMs = value as number;
  try {
    evaluateQuoteValidity({ kind: "unix-ms", deadlineMs }, "unknown");
    return deadlineMs;
  } catch {
    return undefined;
  }
}

// One reader per term. A term added to the interface fails to compile until it is placed here, and
// from then on it is also read, compared and signed.
const READERS = Object.freeze({
  version: value => value === SOLVER_COMMITMENT_VERSION ? value : undefined,
  domain: value => value === SOLVER_COMMITMENT_DOMAIN ? value : undefined,
  solverId: readText,
  quoteHash: readHash,
  routeId: readText,
  idempotencyKey: readText,
  input: readAmount,
  output: readAmount,
  recipient: readText,
  expiryMs: readDeadline,
} satisfies { readonly [Name in Term]: (value: unknown) => SolverCommitmentTerms[Name] | undefined });
const TERMS = Object.freeze(Object.keys(READERS)) as readonly Term[];

type TermsReading =
  | { readonly ok: true; readonly terms: SolverCommitmentTerms }
  | { readonly ok: false; readonly fields: readonly SolverCommitmentField[] };

function readTerms(value: unknown): TermsReading {
  if (!hasOnly(value, TERMS)) return { ok: false, fields: ["terms"] };
  const copy = TERMS.map(name => [name, READERS[name](field(value, name))] as const);
  const fields = copy.filter(([, term]) => term === undefined).map(([name]) => name);
  if (fields.length > 0) return { ok: false, fields };
  // Each reader accepted its own term, so the copy has every field with the right type.
  return { ok: true, terms: Object.freeze(Object.fromEntries(copy)) as unknown as SolverCommitmentTerms };
}

type Refused = Extract<SolverCommitmentResult, { readonly status: "refused" }>;
type Undecided = Extract<SolverCommitmentResult, { readonly status: "unknown" }>;

function refused(reason: Refused["reason"], ...fields: SolverCommitmentField[]): Refused {
  return Object.freeze({ status: "refused", reason, finality: "unknown", fields: Object.freeze(fields) });
}

function undecided(reason: Undecided["reason"], ...fields: SolverCommitmentField[]): Undecided {
  return Object.freeze({ status: "unknown", reason, finality: "unknown", fields: Object.freeze(fields) });
}

/** Check one signed commitment against one quote. See the top of this file for the rules. */
export function checkSolverCommitment(input: SolverCommitmentCheck): SolverCommitmentResult {
  const commitment = field(input, "commitment");
  const offered = readTerms(field(commitment, "terms"));
  const signature = readText(field(commitment, "signature"));
  if (!offered.ok || signature === undefined) {
    const fields: SolverCommitmentField[] = offered.ok ? [] : [...offered.fields];
    if (signature === undefined) fields.push("signature");
    return refused("malformed", ...fields);
  }

  const quoted = readTerms(field(input, "quoteTerms"));
  if (!quoted.ok) return undecided("quote-malformed", ...quoted.fields);

  // Both sides passed the same readers, so equal canonical JSON means an equal term. This compares
  // the very text that is signed: no difference can be signed and still go unnoticed.
  const { terms } = offered;
  const different = TERMS.filter(name => canonicalJson(terms[name]) !== canonicalJson(quoted.terms[name]));
  if (different.length > 0) return refused("term-mismatch", ...different);

  const nowMs = field(input, "nowMs") as number | Unknown;
  const validity = evaluateQuoteValidity({ kind: "unix-ms", deadlineMs: terms.expiryMs }, { kind: "unix-ms", nowMs });
  if (validity.status === "unknown") return undecided("clock-unknown");
  if (validity.status === "expired") return refused("expired", "expiryMs");

  const verifySignature = field(input, "verifySignature");
  if (typeof verifySignature !== "function") return undecided("verifier-missing");
  const digest = solverCommitmentDigest(terms);
  let answer: unknown;
  try {
    answer = verifySignature(Object.freeze({ solverId: terms.solverId, digest, signature }));
  } catch {
    // The error is dropped on purpose. Its text comes from outside and may hold private data.
    return undecided("verifier-failed");
  }
  if (typeof answer !== "boolean") return undecided("verifier-answer-malformed");
  if (!answer) return refused("signature-invalid", "signature");
  return Object.freeze({
    status: "verified", reason: "signature-valid", finality: "optimistic_prefunded", digest, terms,
  });
}
