/**
 * The gate between stored creator labels and a verified creator identity.
 *
 * A label is a claim. Whoever writes the row chooses its source name, its confidence and its evidence
 * text, so an imported row can look exactly like one Bark derived from a launch. Nothing in a row can
 * therefore make it verified. The gate compares the labels about one token with evidence the caller
 * verified elsewhere. It names a creator only when both agree:
 *
 * - the evidence is current: it has started, has not ended and was not withdrawn;
 * - all current evidence names one creator;
 * - a label within its TTL names that same creator for that same mint on that same network.
 *
 * Every other outcome has `creator: null` and a reason. The evidence decides first. A label that
 * contradicts it is reported in `conflicts` but cannot replace the verified creator or take the
 * status away. Otherwise anyone able to import a row could switch off a genuine creator's status.
 *
 * The gate reads and compares. It stores nothing, changes no label and fetches nothing. The result
 * holds no evidence text and no label text, only public fields.
 */

import { DEFAULT_LABEL_TTL_SECONDS, validateLabel, type LabelRecord } from "./labels.js";

/**
 * Every network a creator label can be bound to, named as in `ClaimNetwork` of @bark/authenticity.
 *
 * Mainnet is left out on purpose. Bark stays on devnet and localnet until the outside audit and the
 * owner's approval. A mainnet token never gets a verified creator here.
 */
export type CreatorNetwork = "solana-devnet" | "solana-localnet";

/** One token on one network. The same keypairs give the same addresses on every Solana cluster. */
export interface CreatorSubject {
  network: CreatorNetwork;
  /** The cluster's genesis hash, base58. Two local validators share the network name but never this. */
  genesisHash: string;
  mint: string;
}

/** What a verified claim says. A `NetworkClaim` of @bark/authenticity fits; other fields are not read. */
export interface CreatorClaimFacts extends CreatorSubject {
  /** The creator's wallet, base58. */
  creator: string;
  /** Unix seconds. */
  signedAt: number;
  /** Unix seconds. At this second the claim no longer holds. */
  expiresAt: number;
}

/**
 * The outcome of checking one claim, as `gateSignedCreator` of @bark/authenticity returns it. Pass
 * verdicts and never raw claims: an entry without a boolean `valid` makes all the evidence unusable.
 */
export type CreatorVerdict =
  | { readonly valid: true; readonly claim: Readonly<CreatorClaimFacts> }
  | { readonly valid: false; readonly reason: string };

/** A withdrawal. It covers every claim for this creator and token signed at or before `revokedAt`. */
export interface CreatorRevocation extends CreatorSubject {
  creator: string;
  /** Unix seconds. */
  revokedAt: number;
}

/** Entries about other tokens are ignored. Both lists are required: no revocations is `[]`. */
export interface CreatorEvidence {
  readonly verdicts: readonly CreatorVerdict[];
  readonly revocations: readonly CreatorRevocation[];
}

/** Evidence that was not read is never the same as evidence that says nothing. */
export type CreatorEvidenceReading =
  | { readonly state: "observed"; readonly value: CreatorEvidence }
  | { readonly state: "unknown" | "unavailable" };

export const CREATOR_TRUST_LIMITS = Object.freeze({
  /** A longer verdict or revocation list is refused as unusable, never cut short. */
  evidenceEntries: 1_000,
  /** At most this many conflicting labels are listed. `conflictCount` always holds the full number. */
  listedConflicts: 20,
});

/** Every reason for not verifying a creator, and the status each one gives. */
const STATUS_BY_REASON = Object.freeze({
  /** No usable creator label names this token. That says nothing about who created it. */
  "no-label": "unlabelled",
  /** The evidence was not read. */
  "evidence-unavailable": "unknown",
  /** The evidence was read, but at least one part of it is malformed. */
  "evidence-unusable": "unknown",
  /** Current evidence names more than one creator. */
  "evidence-disagrees": "conflicting",
  /** Labels name another creator than the current evidence, and none on this network agrees with it. */
  "labels-contradict-evidence": "conflicting",
  /** Labels name different creators, and no evidence settles it. */
  "labels-disagree": "conflicting",
  "evidence-revoked": "revoked",
  "evidence-expired": "expired",
  /** The evidence is current, but every label that agrees with it is older than the TTL. */
  "label-expired": "expired",
  "evidence-not-yet-valid": "unverified",
  "no-evidence": "unverified",
  /** The labels that agree with the evidence do not say which network they mean. */
  "label-without-network": "unverified",
  /** The token is not on devnet or localnet, or its genesis hash does not fit its network. */
  "unsupported-network": "unverified",
} as const);

export type CreatorTrustReason = keyof typeof STATUS_BY_REASON;

/** A creator that current evidence and a current label agree on. Every value comes from the evidence. */
export interface VerifiedCreator extends Readonly<CreatorSubject> {
  readonly address: string;
  /** Unix seconds. At this second the identity no longer holds; drop any cached copy. */
  readonly validUntil: number;
}

/** A label that disagrees, without its text or its evidence. It never identifies the creator. */
export interface ConflictingCreatorLabel {
  readonly address: string;
  readonly source: string;
  readonly confidence: number;
  readonly observedAt: number;
  /** Null when the label names the mint but no network. */
  readonly network: CreatorNetwork | null;
}

interface CreatorTrustBase {
  /**
   * When current evidence names one creator: the labels naming someone else. When it names several:
   * every label. Without current evidence: every label, once two of them disagree. Strongest first.
   */
  readonly conflicts: readonly ConflictingCreatorLabel[];
  readonly conflictCount: number;
}

export type CreatorLabelTrust =
  | CreatorTrustBase & { readonly status: "verified"; readonly reason: null; readonly creator: VerifiedCreator }
  | CreatorTrustBase & {
    readonly status: (typeof STATUS_BY_REASON)[CreatorTrustReason];
    readonly reason: CreatorTrustReason;
    readonly creator: null;
  };

const DEVNET_GENESIS = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
/** Devnet, testnet and mainnet. A local validator makes a genesis of its own. */
const PUBLIC_GENESIS: readonly string[] = [
  DEVNET_GENESIS,
  "4uhcVJyU9pJkvQyS88uRDiswHXSCkY3zQawwpjk2NsNY",
  "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d",
];

const BASE58_KEY = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
/** The text `creatorLabelEvidence` writes. */
const BOUND_EVIDENCE = /^mint:[1-9A-HJ-NP-Za-km-z]{32,44}@solana-(?:devnet|localnet):[1-9A-HJ-NP-Za-km-z]{32,44}$/;
/** Allowed lead of a signing time over the caller's clock, as in `validateLabel`. */
const CLOCK_SKEW_SECONDS = 60;

const isAddress = (value: unknown): value is string => typeof value === "string" && BASE58_KEY.test(value);
const isSeconds = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;

/** The name and the hash must agree, so neither can pass one network off as another. */
function isSupportedNetwork({ network, genesisHash }: CreatorSubject): boolean {
  if (network === "solana-devnet") return genesisHash === DEVNET_GENESIS;
  return network === "solana-localnet" && isAddress(genesisHash) && !PUBLIC_GENESIS.includes(genesisHash);
}

/** A copy with every field read once. */
function readSubject(caller: string, subject: CreatorSubject): CreatorSubject {
  if (typeof subject !== "object" || subject === null) throw new TypeError(caller + ": the token must be an object");
  const { network, genesisHash, mint } = subject;
  if (typeof network !== "string" || typeof genesisHash !== "string" || !isAddress(mint)) {
    throw new TypeError(caller + ": the token needs a network, a genesisHash and a base58 mint");
  }
  return { network, genesisHash, mint };
}

/**
 * The evidence text that ties a creator label to one token on one network. `labelsFromLaunches` writes
 * it for a launch with a known network. The older text, `mint:` and the mint, names no network.
 *
 * The text is a reference and not proof: anyone can write it.
 *
 * @throws {TypeError} if a field is missing, is not text or the mint is not base58.
 * @throws {RangeError} if the network is not supported or its genesis hash does not fit it.
 */
export function creatorLabelEvidence(subject: CreatorSubject): string {
  const token = readSubject("creatorLabelEvidence", subject);
  if (!isSupportedNetwork(token)) {
    throw new RangeError("creatorLabelEvidence: only a devnet or localnet token with its own genesis hash is supported");
  }
  return "mint:" + token.mint + "@" + token.network + ":" + token.genesisHash;
}

/** True for a creator label whose evidence names its token and network in the exact form above. */
export function isNetworkBoundCreatorLabel(record: Pick<LabelRecord, "kind" | "evidence">): boolean {
  return record.kind === "creator" && record.evidence !== undefined && BOUND_EVIDENCE.test(record.evidence);
}

/**
 * Decides whether `records` name a verified creator for `subject` at `now`.
 *
 * `records` can hold labels about anything. Only valid creator labels whose evidence names this mint
 * count, on this network or without one. Labels about another network or mint, malformed ones and
 * ones from the future are skipped, as `resolve` skips what it cannot rank.
 *
 * The answer depends only on the values, never on the order of labels or of evidence. It holds at `now`:
 * drop a kept one at `creator.validUntil`, and when a revocation arrives.
 *
 * `verified` says who created the token. It never says that the creator or token is safe.
 *
 * @throws {TypeError} if `records` is not an array, `subject` is malformed, or `now` or `ttlSeconds`
 *   is not a number.
 * @throws {RangeError} if `now` is not finite, or `ttlSeconds` is negative or not finite.
 */
export function gateCreatorLabel(
  records: readonly LabelRecord[],
  subject: CreatorSubject,
  evidence: CreatorEvidenceReading,
  now: number,
  ttlSeconds: number = DEFAULT_LABEL_TTL_SECONDS,
): CreatorLabelTrust {
  if (!Array.isArray(records)) throw new TypeError("gateCreatorLabel: records must be an array");
  const token = readSubject("gateCreatorLabel", subject);
  if (typeof now !== "number" || typeof ttlSeconds !== "number") {
    throw new TypeError("gateCreatorLabel: now and ttlSeconds must be numbers");
  }
  if (!Number.isFinite(now) || !Number.isFinite(ttlSeconds) || ttlSeconds < 0) {
    throw new RangeError("gateCreatorLabel: now must be finite, and ttlSeconds finite and at least 0");
  }
  if (!isSupportedNetwork(token)) return refuse("unsupported-network", []);

  const labels = labelsAbout(records, token, now);
  if (labels.length === 0) return refuse("no-label", []);
  const disputed = labels.some((label) => label.address !== labels[0]!.address) ? labels : [];

  const facts = readEvidence(evidence, token);
  if (typeof facts === "string") return refuse(facts, disputed);
  const standing = facts.claims.filter((claim) => !facts.revocations.some(
    (revocation) => revocation.creator === claim.creator && claim.signedAt <= revocation.revokedAt));
  const current = standing.filter((claim) => claim.signedAt <= now + CLOCK_SKEW_SECONDS && now < claim.expiresAt);

  if (current.length > 0) {
    const address = current[0]!.creator;
    if (current.some((claim) => claim.creator !== address)) return refuse("evidence-disagrees", labels);
    const rivals = labels.filter((label) => label.address !== address);
    const agreeing = labels.filter((label) => label.address === address && label.network !== null);
    if (agreeing.length === 0) {
      return refuse(rivals.length > 0 ? "labels-contradict-evidence" : "label-without-network", rivals);
    }
    const seenAt = agreeing.reduce((latest, label) => Math.max(latest, label.observedAt), 0);
    if (now - seenAt > ttlSeconds) return refuse("label-expired", rivals);
    const evidenceEnd = current.reduce((latest, claim) => Math.max(latest, claim.expiresAt), 0);
    return Object.freeze({
      status: "verified",
      reason: null,
      creator: Object.freeze({
        address,
        network: token.network,
        genesisHash: token.genesisHash,
        mint: token.mint,
        // A label still counts at exactly its TTL, so it ends one second later.
        validUntil: Math.min(evidenceEnd, Math.floor(seenAt + ttlSeconds) + 1),
      }),
      ...conflictsFrom(rivals),
    });
  }

  // Nothing current. What the evidence says about a labelled creator comes before what labels say.
  const labelled = ({ creator }: { creator: string }): boolean => labels.some((label) => label.address === creator);
  if (facts.revocations.some(labelled)) return refuse("evidence-revoked", disputed);
  if (facts.refusedAsExpired || standing.some((claim) => now >= claim.expiresAt && labelled(claim))) {
    return refuse("evidence-expired", disputed);
  }
  if (disputed.length > 0) return refuse("labels-disagree", disputed);
  return refuse(standing.some(labelled) ? "evidence-not-yet-valid" : "no-evidence", []);
}

function refuse(reason: CreatorTrustReason, conflicts: readonly ConflictingCreatorLabel[]): CreatorLabelTrust {
  return Object.freeze({ status: STATUS_BY_REASON[reason], reason, creator: null, ...conflictsFrom(conflicts) });
}

function conflictsFrom(labels: readonly ConflictingCreatorLabel[]): CreatorTrustBase {
  const listed = [...labels].sort(strongestFirst).slice(0, CREATOR_TRUST_LIMITS.listedConflicts);
  return { conflicts: Object.freeze(listed), conflictCount: labels.length };
}

/** Confidence, then recency, as in `resolve`; the other fields only make the order total. */
function strongestFirst(a: ConflictingCreatorLabel, b: ConflictingCreatorLabel): number {
  return b.confidence - a.confidence || b.observedAt - a.observedAt ||
    codeUnitOrder(a.address, b.address) || codeUnitOrder(a.source, b.source) ||
    codeUnitOrder(a.network ?? "", b.network ?? "");
}

function codeUnitOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** The usable creator labels about the token, in their public form. Each field is read once. */
function labelsAbout(records: readonly LabelRecord[], token: CreatorSubject, now: number): ConflictingCreatorLabel[] {
  const bound = creatorLabelEvidence(token);
  const unbound = "mint:" + token.mint;
  const found: ConflictingCreatorLabel[] = [];
  const { length } = records;
  for (let at = 0; at < length; at += 1) {
    const record: unknown = records[at];
    if (typeof record !== "object" || record === null) continue;
    const { kind, evidence } = record as LabelRecord;
    if (kind !== "creator" || (evidence !== bound && evidence !== unbound)) continue;
    const { address, label, source, confidence, observedAt } = record as LabelRecord;
    if (validateLabel({ address, label, kind, source, confidence, observedAt, evidence }, now).length > 0) continue;
    found.push(Object.freeze({
      address, source, confidence, observedAt, network: evidence === bound ? token.network : null,
    }));
  }
  return found;
}

/** What the evidence says about one token. */
interface EvidenceFacts {
  claims: Array<Pick<CreatorClaimFacts, "creator" | "signedAt" | "expiresAt">>;
  revocations: Array<Pick<CreatorRevocation, "creator" | "revokedAt">>;
  /** The verifier refused a claim only because of its age. It checks a claim's dates last. */
  refusedAsExpired: boolean;
}

/**
 * Copies the evidence about `token`, or gives the reason it cannot be used. One malformed entry makes
 * all of it unusable. That entry could be a withdrawal or a second creator.
 */
function readEvidence(
  reading: CreatorEvidenceReading,
  token: CreatorSubject,
): EvidenceFacts | "evidence-unavailable" | "evidence-unusable" {
  try {
    const { state } = reading;
    if (state === "unknown" || state === "unavailable") return "evidence-unavailable";
    if (state !== "observed") return "evidence-unusable";
    const { verdicts, revocations } = (reading as { value: CreatorEvidence }).value;
    const facts: EvidenceFacts = { claims: [], revocations: [], refusedAsExpired: false };
    eachEntry(verdicts, (verdict) => {
      const { valid } = verdict;
      if (valid === false) {
        if ((verdict as { reason: unknown }).reason === "expired") facts.refusedAsExpired = true;
        return;
      }
      if (valid !== true) throw new TypeError("not a verdict");
      const { network, genesisHash, mint, creator, signedAt, expiresAt } = (verdict as { claim: CreatorClaimFacts }).claim;
      if (!isAddress(creator) || !isSeconds(signedAt) || !isSeconds(expiresAt) || expiresAt <= signedAt) {
        throw new TypeError("not a claim");
      }
      if (isSameToken({ network, genesisHash, mint }, token)) facts.claims.push({ creator, signedAt, expiresAt });
    });
    eachEntry(revocations, (revocation) => {
      const { network, genesisHash, mint, creator, revokedAt } = revocation;
      if (!isAddress(creator) || !isSeconds(revokedAt)) throw new TypeError("not a revocation");
      if (isSameToken({ network, genesisHash, mint }, token)) facts.revocations.push({ creator, revokedAt });
    });
    return facts;
  } catch {
    return "evidence-unusable";
  }
}

/** Visits every own entry of a list within the limit. A hole is a missing entry, so it throws. */
function eachEntry<T>(list: readonly T[], visit: (entry: T) => void): void {
  if (!Array.isArray(list)) throw new TypeError("not a list");
  const { length } = list;
  if (length > CREATOR_TRUST_LIMITS.evidenceEntries) throw new RangeError("too many entries");
  for (let at = 0; at < length; at += 1) {
    if (!Object.hasOwn(list, at)) throw new TypeError("a hole in the list");
    visit(list[at] as T);
  }
}

/** Throws for an entry that does not say which token it is about. */
function isSameToken(entry: CreatorSubject, token: CreatorSubject): boolean {
  const { network, genesisHash, mint } = readSubject("evidence", entry);
  return network === token.network && genesisHash === token.genesisHash && mint === token.mint;
}
