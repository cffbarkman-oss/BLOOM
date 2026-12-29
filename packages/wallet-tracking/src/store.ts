import { createHash, randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { decodeCursor, encodeCursor } from "@bark/api";
import { requireReconCompliance } from "@bark/compliance";
import {
  assertFixtureEvent, createProgramRegistry, createVenueRegistry, decodePipelineEvent, prepareReplay, projectEvents,
  type EventSource, type FixtureEvent, type ProgramRegistry, type VenueRegistry,
} from "@bark/projection";
import { PublicKey } from "@bark/solana";
import type { TrackedWallet, TrackingChain, TrackingPage, TrackingPageOptions, TrackWalletInput,
  WalletActivity, WalletActivityConflict, WalletActivityPage, WalletConflictReason, WalletTrackingRefresh } from "./types.js";

const MAX_TIME = 253402041599;
const MAX_PAGE = 200;
const DEFAULT_CAPACITY = 100000;
const MAX_RETIREMENT_LISTENERS = 16;

export class WalletTrackingInputError extends Error {
  constructor(readonly code: "bad_request" | "invalid_cursor" | "conflict" | "not_implemented", message: string) {
    super(message);
    this.name = "WalletTrackingInputError";
  }
}

/** TODO(Q14): synthetic wallet tracking is deliberately opt-in, not a product release. */
export function parseWalletTrackingFlag(env: { readonly BARK_WALLET_TRACKING?: string }): boolean {
  const value = env.BARK_WALLET_TRACKING;
  if (value === undefined || value === "0") return false;
  if (value === "1") return true;
  throw new Error("BARK_WALLET_TRACKING must be 0 or 1");
}

function identity(...parts: readonly (string | number | null)[]): string {
  return createHash("sha256").update(JSON.stringify(parts)).digest("hex");
}
function occurrenceId(event: FixtureEvent): string {
  return identity("wallet-tracking-observation", event.chain, event.signature, event.source, event.kind, event.index);
}
function sameFinalizedFact(a: FixtureEvent, b: FixtureEvent): boolean {
  return a.slot === b.slot && a.blockTime === b.blockTime && a.projectId === b.projectId &&
    a.mint === b.mint && a.programId === b.programId && a.pool === b.pool && isDeepStrictEqual(a.payload, b.payload);
}
function validId(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9:._-]{0,199}$/.test(value);
}
function hexId(value: unknown): value is string {
  return typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
}
function requireUser(userId: unknown): asserts userId is string {
  if (!validId(userId)) throw new WalletTrackingInputError("bad_request", "Invalid tracking principal");
}
function validTime(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= MAX_TIME;
}
function validText(value: unknown, max: number): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= max &&
    value.trim().length > 0 && !/[\p{Cc}\p{Cf}]/u.test(value) &&
    Buffer.from(value, "utf8").toString("utf8") === value;
}

/** Address validation proves syntax and decoded length only, never ownership. */
export function isWalletAddress(value: unknown): value is string {
  if (typeof value !== "string" || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(value)) return false;
  try { return new PublicKey(value).toBase58() === value; } catch { return false; }
}
function checkedInput(input: TrackWalletInput): { address: string; label: string } {
  if (!input || typeof input !== "object" || Array.isArray(input) ||
      (Object.getPrototypeOf(input) !== Object.prototype && Object.getPrototypeOf(input) !== null) ||
      !Object.keys(input).every(key => ["address", "label", "visibility"].includes(key)) ||
      !isWalletAddress(input.address) || !validText(input.label, 100) ||
      (input.visibility !== undefined && input.visibility !== "private")) {
    throw new WalletTrackingInputError("bad_request", "Invalid tracked wallet record");
  }
  return { address: input.address, label: input.label };
}

interface Membership {
  readonly record: TrackedWallet;
  /** Source snapshot generation at subscription creation, never advanced on label edits. */
  readonly createdRevision: number;
}
interface UserList {
  readonly byId: Map<string, Membership>;
  readonly byAddress: Map<string, string>;
}
interface Retry {
  readonly id: string;
  /** Retain digests, not deleted addresses or labels. */
  readonly fingerprint: string;
}
interface Occurrence {
  readonly fingerprint: string;
  readonly address: string | null;
  readonly firstRevision: number;
  readonly firstObservedAt: string;
}
interface Feed {
  readonly items: readonly WalletActivity[];
  readonly conflicts: readonly WalletActivityConflict[];
  readonly positions: ReadonlyMap<string, number>;
}

type FeedCoverage = Pick<WalletActivityPage, "coverage" | "window" | "gaps" | "gapsTruncated" | "attributionCoverage">;
const unknownCoverage: FeedCoverage = {
  coverage: "unknown", window: null, gaps: Object.freeze([]), gapsTruncated: false, attributionCoverage: "unknown",
};

function page<T extends { readonly id: string }>(
  items: readonly T[], options: TrackingPageOptions, scope: string, position: (id: string) => number | undefined,
): { items: readonly T[]; nextCursor?: string } {
  const limit = options.limit ?? 50;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_PAGE) {
    throw new WalletTrackingInputError("bad_request", "Invalid page limit");
  }
  let from = 0;
  if (options.cursor !== undefined) {
    const decoded = decodeCursor(options.cursor, scope);
    const index = decoded === null || !hexId(decoded) ? undefined : position(decoded);
    if (index === undefined) throw new WalletTrackingInputError("invalid_cursor", "Invalid or unavailable cursor");
    from = index + 1;
  }
  const slice = items.slice(from, from + limit);
  return {
    items: slice,
    ...(slice.length && from + slice.length < items.length ? { nextCursor: encodeCursor(slice.at(-1)!.id, scope) } : {}),
  };
}

/** Single-process synthetic read model. The host is responsible for trusted principal
 * binding and accepted source snapshots. Lists and retry identities have no public
 * reverse lookup. TODO(frontier: F14): Q05 identity, private-list retention and
 * deletion policy before real-purpose processing. TODO(Q08): durable generations and replay. */
export class WalletTrackingStore {
  readonly enabled: boolean;
  readonly chain: TrackingChain;
  readonly #maxEntries: number;
  readonly #namespace = randomUUID();
  readonly #users = new Map<string, UserList>();
  readonly #retries = new Map<string, Retry>();
  readonly #retirementListeners = new Set<(userId: string, trackingId: string) => void>();
  #revision = 0;
  #sequence = 0;
  #membershipCount = 0;
  #occurrences = new Map<string, Occurrence>();
  #activityById = new Map<string, WalletActivity>();
  #feeds = new Map<string, Feed>();
  #coverage: FeedCoverage = unknownCoverage;

  constructor(options: { readonly enabled?: boolean; readonly chain?: TrackingChain; readonly maxEntries?: number } = {}) {
    this.enabled = options.enabled ?? parseWalletTrackingFlag({ BARK_WALLET_TRACKING: process.env.BARK_WALLET_TRACKING });
    this.chain = options.chain ?? "solana-localnet";
    this.#maxEntries = options.maxEntries ?? DEFAULT_CAPACITY;
    if (typeof this.enabled !== "boolean" || !["solana-localnet", "solana-devnet"].includes(this.chain) ||
        !Number.isSafeInteger(this.#maxEntries) || this.#maxEntries < 1 || this.#maxEntries > DEFAULT_CAPACITY) {
      throw new Error("Invalid synthetic wallet tracking options");
    }
  }

  #assertEnabled(): void {
    if (!this.enabled) throw new WalletTrackingInputError("not_implemented", "Wallet tracking is disabled");
  }

  #capacity(): never {
    throw new WalletTrackingInputError("conflict", "Synthetic wallet tracking capacity reached");
  }

  /** A new retry key can edit a label; a retry of a retired generation cannot
   * recreate it. Existing address records remain private and preserve creation time. */
  add(userId: string, input: TrackWalletInput, now: number, retryKey: string): TrackedWallet | null {
    this.#assertEnabled();
    requireUser(userId);
    if (!validTime(now) || !validText(retryKey, 200)) throw new WalletTrackingInputError("bad_request", "Invalid tracking request");
    const { address, label } = checkedInput(input);
    const owner = identity("wallet-tracking-retry-owner", userId) + ":";
    const key = owner + identity("wallet-tracking-retry", userId, retryKey);
    const fingerprint = identity(address, label, "private");
    const user = this.#users.get(userId);
    const previous = this.#retries.get(key);
    if (previous !== undefined) {
      if (previous.fingerprint !== fingerprint) throw new WalletTrackingInputError("conflict", "Tracking retry conflict");
      return user?.byId.get(previous.id)?.record ?? null;
    }
    // Removal keeps retry keys, so one user may hold only a share of the global cap.
    const share = Math.min(this.#maxEntries, MAX_RETRIES_PER_USER);
    let held = 0;
    for (const retained of this.#retries.keys()) {
      if (retained.startsWith(owner) && ++held >= share) this.#capacity();
    }
    const previousId = user?.byAddress.get(address);
    const membership = previousId === undefined ? undefined : user?.byId.get(previousId);
    if (this.#retries.size >= this.#maxEntries || (!membership && this.#membershipCount >= this.#maxEntries)) this.#capacity();
    const list: UserList = user ?? { byId: new Map(), byAddress: new Map() };
    const id = membership?.record.id ?? identity("wallet-tracking-member", this.#namespace, ++this.#sequence);
    const createdAt = membership?.record.createdAt ?? now;
    const record: TrackedWallet = Object.freeze({ synthetic: true, id, address, label, visibility: "private", createdAt });
    list.byId.set(id, { record, createdRevision: membership?.createdRevision ?? this.#revision });
    list.byAddress.set(address, id);
    if (!user) this.#users.set(userId, list);
    if (!membership) this.#membershipCount += 1;
    this.#retries.set(key, { id, fingerprint });
    return record;
  }

  get(userId: string, id: string): TrackedWallet | null {
    if (!this.enabled) return null;
    requireUser(userId);
    if (!hexId(id)) return null;
    return this.#users.get(userId)?.byId.get(id)?.record ?? null;
  }

  /** Host-only synthetic lifecycle hook for synchronous retirement of derived
   * private state. Listeners must be idempotent and cannot enqueue effects.
   * A failure prevents the membership removal, rather than concealing data. */
  onRemove(listener: (userId: string, trackingId: string) => void): void {
    requireReconCompliance("privacy");
    this.#assertEnabled();
    if (typeof listener !== "function") throw new WalletTrackingInputError("bad_request", "Invalid retirement listener");
    if (this.#retirementListeners.has(listener)) return;
    if (this.#retirementListeners.size >= MAX_RETIREMENT_LISTENERS) this.#capacity();
    this.#retirementListeners.add(listener);
  }

  remove(userId: string, id: string): boolean {
    this.#assertEnabled();
    requireUser(userId);
    const list = this.#users.get(userId);
    const member = list?.byId.get(id);
    if (!list || !member) return false;
    if (this.#retirementListeners.size > 0) requireReconCompliance("privacy");
    for (const listener of this.#retirementListeners) listener(userId, id);
    list.byId.delete(id);
    list.byAddress.delete(member.record.address);
    this.#membershipCount -= 1;
    if (list.byId.size === 0) this.#users.delete(userId);
    // Keep bounded retry digests so delayed add retries do not resurrect the list.
    return true;
  }

  list(userId: string, options: TrackingPageOptions = {}): TrackingPage {
    this.#assertEnabled();
    requireUser(userId);
    const list = this.#users.get(userId);
    const items = [...(list?.byId.values() ?? [])].map(member => member.record)
      .sort((a, b) => b.createdAt - a.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    const scope = identity("wallet-tracking-list", this.#namespace, userId);
    return { synthetic: true, ...page(items, options, scope, id => {
      const index = items.findIndex(item => item.id === id);
      return index < 0 ? undefined : index;
    }) };
  }

  /** Every wallet on one user's own list, sorted exactly like list(). It takes
   * only a principal, never an address. Each call returns a new array. */
  owned(userId: string): readonly TrackedWallet[] {
    this.#assertEnabled();
    requireUser(userId);
    return [...(this.#users.get(userId)?.byId.values() ?? [])].map(member => member.record)
      .sort((a, b) => b.createdAt - a.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  }

  activity(userId: string, id: string, options: TrackingPageOptions = {}): WalletActivityPage | null {
    this.#assertEnabled();
    const tracked = this.get(userId, id);
    if (!tracked) return null;
    const feed = this.#feeds.get(tracked.address);
    const scope = identity("wallet-tracking-activity-page", this.#namespace, userId, id);
    return { synthetic: true, ...structuredClone(this.#coverage), ...bounded(feed?.conflicts ?? []),
      ...page(feed?.items ?? [], options, scope, itemId => feed?.positions.get(itemId)) };
  }

  /** Alert eligibility binds a current generation and the exact source occurrence.
   * The read feed may show prior history; an alert never treats it as new activity. */
  alertEligible(userId: string, trackingId: string, activityId: string): WalletActivity | null {
    if (!this.enabled) return null;
    requireUser(userId);
    const member = this.#users.get(userId)?.byId.get(trackingId);
    const activity = this.#activityById.get(activityId);
    const occurrence = this.#occurrences.get(activityId);
    if (!member || !activity || !occurrence || member.record.address !== activity.address ||
        occurrence.firstRevision <= member.createdRevision ||
        activity.blockTime <= member.record.createdAt ||
        Date.parse(occurrence.firstObservedAt) <= member.record.createdAt * 1000 ||
        !validTime(Math.floor(Date.parse(occurrence.firstObservedAt) / 1000)) ||
        Date.parse(occurrence.firstObservedAt) < activity.blockTime * 1000) return null;
    return activity;
  }

  /** Read accepted finalized fixture observations; absence and non-attribution
   * never imply a wallet was inactive. No chain reads, subscriptions or effects.
   * Replacements are atomic; an inconsistent input throws without changing views.
   *
   * One contradicted record does not fail the rest. As in the projection it is isolated: no
   * view or alert shows it, its slot no longer counts as observed, and the feeds of the
   * wallets it names report it, as does the result. Nothing of it is retained, so a
   * corrected snapshot restores it. */
  refresh(source: EventSource): WalletTrackingRefresh {
    this.#assertEnabled();
    if (!source || source.synthetic !== true) throw new Error("Expected synthetic wallet tracking source");
    const snapshot = source.read();
    if (!Array.isArray(snapshot)) throw new Error("Expected synthetic projection events");
    if (snapshot.length > this.#maxEntries) this.#capacity();
    const detached = structuredClone(snapshot);
    // Legacy and qualified IDs refer to the same occurrence, not two observations.
    // Observation timestamps can differ on retries; retain the earliest source time.
    // Scope one chain, never combine slots.
    const scoped: FixtureEvent[] = [];
    const earliest = new Map<string, string>();
    for (const event of detached) {
      assertFixtureEvent(event);
      if (event.chain !== this.chain || event.commitment !== "finalized") continue;
      scoped.push(event);
      const id = sourceEventId(event);
      const first = earliest.get(id);
      if (first === undefined || Date.parse(event.observedAt) < Date.parse(first)) earliest.set(id, event.observedAt);
    }
    // A withheld record affects each wallet that one of its copies names, and the wallet it was
    // accepted for before. None of them learns of another.
    const withheld = new Map<string, { readonly conflict: WalletActivityConflict; readonly wallets: ReadonlySet<string | null> }>();
    const withhold = (event: FixtureEvent, reason: WalletConflictReason, named: Iterable<string | null>) => {
      const eventId = sourceEventId(event);
      const conflict: WalletActivityConflict = Object.freeze({ synthetic: true, eventId, kind: event.kind, reason });
      withheld.set(eventId, { conflict, wallets: new Set([this.#occurrences.get(occurrenceId(event))?.address ?? null, ...named]) });
    };
    // Compare the copies before the normal projection dedupe, which keeps the first one.
    for (const { event, wallets } of conflictingCopies(scoped).values()) withhold(event, "conflicting-copies", wallets);
    let replay = prepareReplay(withheld.size === 0 ? scoped : scoped.filter(event => !withheld.has(sourceEventId(event))));
    const programs = createProgramRegistry();
    const venues = createVenueRegistry();
    const readings = new Map<string, Reading>();
    const accepted: FixtureEvent[] = [];
    for (const event of replay.events) {
      const reading = readEvent(event, programs, venues);
      // Known non-attributed observations also retain replay identity, so a
      // conflicting retry cannot be treated as new activity for another list.
      const known = this.#occurrences.get(occurrenceId(event));
      if (known !== undefined && known.fingerprint !== reading.fingerprint) withhold(event, "conflicting-replay", [reading.address]);
      else if (reading.admitted) accepted.push(event);
      readings.set(event.id, reading);
    }
    for (const event of identityConflicts(accepted, venues, event => this.#occurrences.has(occurrenceId(event)))) {
      withhold(event, "projection-conflict", [readings.get(event.id)!.address]);
    }
    if (withheld.size > 0) replay = prepareReplay(replay.events.filter(event => !withheld.has(event.id)));
    // Store only occurrence identifiers, neutral fields and first-observation timestamps,
    // never raw financial quantities or holder account lists.
    const revision = this.#revision + 1;
    const occurrences = new Map(this.#occurrences);
    const activities = new Map<string, WalletActivity>();
    const byAddress = new Map<string, WalletActivity[]>();
    for (const event of replay.events) {
      const { category, address, fingerprint } = readings.get(event.id)!;
      const id = occurrenceId(event);
      let occurrence = occurrences.get(id);
      const first = earliest.get(event.id)!;
      if (!occurrence) {
        if (occurrences.size >= this.#maxEntries) this.#capacity();
        occurrence = { fingerprint, address, firstRevision: revision, firstObservedAt: first };
        occurrences.set(id, occurrence);
      } else if (Date.parse(first) < Date.parse(occurrence.firstObservedAt)) {
        occurrence = { ...occurrence, firstObservedAt: first };
        occurrences.set(id, occurrence);
      }
      if (category === null || address === null || !validTime(event.blockTime) || !validId(event.projectId) ||
          !validText(event.id, 1024) || !validText(event.programId, 200)) continue;
      const activity: WalletActivity = Object.freeze({
        synthetic: true, id, category, projectId: event.projectId, address, blockTime: event.blockTime,
        provenance: Object.freeze({ eventId: event.id, source: event.source, programId: event.programId,
          chain: this.chain, commitment: "finalized", slot: event.slot, observedAt: occurrence.firstObservedAt }),
        coverage: "observed",
      });
      activities.set(id, activity);
      const items = byAddress.get(address);
      if (items) items.push(activity);
      else byAddress.set(address, [activity]);
    }
    const conflicts: WalletActivityConflict[] = [];
    const conflictsOf = new Map<string, WalletActivityConflict[]>();
    for (const { conflict, wallets } of withheld.values()) {
      conflicts.push(conflict);
      for (const address of wallets) {
        if (address === null) continue;
        const listed = conflictsOf.get(address);
        if (listed) listed.push(conflict);
        else conflictsOf.set(address, [conflict]);
      }
    }
    const feeds = new Map<string, Feed>();
    for (const address of new Set([...byAddress.keys(), ...conflictsOf.keys()])) {
      const items = byAddress.get(address) ?? [];
      items.sort((a, b) => b.provenance.slot - a.provenance.slot || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
      feeds.set(address, { items, positions: new Map(items.map((item, index) => [item.id, index])),
        conflicts: (conflictsOf.get(address) ?? []).sort(byEventId) });
    }
    const window = replay.streamCoverage.find(item => item.chain === this.chain && item.commitment === "finalized");
    const coverage: FeedCoverage = window ? {
      coverage: "partial", window: window.window,
      gaps: window.gaps.slice(0, MAX_PAGE).map(({ from, to }) => ({ from, to, status: "unknown" })),
      gapsTruncated: window.gaps.length > MAX_PAGE, attributionCoverage: "unknown",
    } : unknownCoverage;
    this.#coverage = coverage;
    this.#feeds = feeds;
    this.#activityById = activities;
    this.#occurrences = occurrences;
    this.#revision = revision;
    return { synthetic: true, ...bounded(conflicts.sort(byEventId)) };
  }
}

/** TODO(frontier: F14): Q14/Q05 release scope, tracking consent and retention.
 * Enabling fixture evaluation cannot qualify production wallet tracking. */
export function walletTrackingReleaseStatus(): { readonly state: "unavailable"; readonly reason: "frontier-pending" } {
  return { state: "unavailable", reason: "frontier-pending" };
}

/** Proposed limit on retry keys one user may hold per process, counting label edits
 * and removed wallets. Declared last so reviewed line numbers hold. */
const MAX_RETRIES_PER_USER = 1000;

/** The identifier that replay gives an event, whichever identifier format its source used. */
function sourceEventId(event: FixtureEvent): string {
  return event.signature + ":" + event.source + ":" + event.kind + ":" + event.index;
}
function byEventId(a: WalletActivityConflict, b: WalletActivityConflict): number {
  return a.eventId < b.eventId ? -1 : a.eventId > b.eventId ? 1 : 0;
}
function bounded(conflicts: readonly WalletActivityConflict[]): Pick<WalletActivityPage, "conflicts" | "conflictsTruncated"> {
  return { conflicts: conflicts.slice(0, MAX_PAGE), conflictsTruncated: conflicts.length > MAX_PAGE };
}
/** The events that share a key, in source order. */
function grouped(events: readonly FixtureEvent[], key: (event: FixtureEvent) => string): readonly FixtureEvent[][] {
  const groups = new Map<string, FixtureEvent[]>();
  for (const event of events) {
    const group = groups.get(key(event));
    if (group) group.push(event);
    else groups.set(key(event), [event]);
  }
  return [...groups.values()];
}

/** Records of which two finalized copies state different facts, by canonical event identifier.
 * Each comes with its first copy and the wallets that any copy names. A copy that the store would
 * not admit names nobody. Pass the events of one chain only. A copy without a transaction position
 * agrees with any position, so all known positions are compared together. The order of the copies
 * therefore never decides the verdict. An observation time may differ on a retry. */
export function conflictingCopies(events: readonly FixtureEvent[]):
  ReadonlyMap<string, { readonly event: FixtureEvent; readonly wallets: ReadonlySet<string> }> {
  const contradicted = grouped(events, sourceEventId).filter(copies =>
    new Set(copies.flatMap(copy => copy.transactionIndex ?? [])).size > 1 ||
    !copies.every(copy => sameFinalizedFact(copies[0]!, copy)));
  if (contradicted.length === 0) return new Map();
  const programs = createProgramRegistry();
  const venues = createVenueRegistry();
  return new Map(contradicted.map(copies => [sourceEventId(copies[0]!), { event: copies[0]!,
    wallets: new Set(copies.flatMap(copy => readEvent(copy, programs, venues).address ?? [])) }]));
}

/** What one event says about a wallet, and a digest of its accepted facts. */
interface Reading {
  readonly admitted: boolean;
  readonly category: WalletActivity["category"] | null;
  readonly address: string | null;
  readonly fingerprint: string;
}
/** One text for equal payloads, whatever the order of their keys. A bigint is written bare with an
 * "n", which no other value can produce. An undefined field states nothing, so it is left out. */
function payloadText(value: unknown): string {
  if (typeof value === "bigint") return value + "n";
  if (Array.isArray(value)) return "[" + value.map(payloadText).join() + "]";
  if (value === null || typeof value !== "object") return String(JSON.stringify(value));
  const fields = Object.entries(value).filter(([, field]) => field !== undefined).sort(([a], [b]) => a < b ? -1 : 1);
  return "{" + fields.map(([key, field]) => JSON.stringify(key) + ":" + payloadText(field)).join() + "}";
}
/** Read from the event alone, so that no other record can change it. The digest covers the payload,
 * so a replay with another side or size differs. It leaves out the transaction position, which may
 * become known later and which no view shows. */
function readEvent(event: FixtureEvent, programs: ProgramRegistry, venues: VenueRegistry): Reading {
  const venue = venues.get(event.programId);
  const admitted = decodePipelineEvent("wallet-tracking-source", event, programs, venue).status === "decoded";
  const payload = event.payload;
  let category: WalletActivity["category"] | null = null;
  let participant: string | undefined;
  if (admitted) switch (payload.type) {
    case "launch": category = "launch"; participant = payload.creatorAddress; break;
    case "trade": category = "trade"; participant = payload.trader; break;
    case "pump-trade":
      category = "trade";
      participant = venue?.decodeTrade?.(event, Buffer.from(payload.dataHex, "hex")).trader;
      break;
    case "migration": category = "migration"; participant = payload.actorAddress; break;
    default: break;
  }
  const address = isWalletAddress(participant) ? participant : null;
  return { admitted, category, address, fingerprint: identity(payloadText(payload), admitted ? "decoded" : "unknown", category,
    address, event.projectId, event.mint, event.programId, event.pool ?? null, event.slot, event.blockTime) };
}

/** The projector names a contradicted identity only by message, and each of those starts with
 * this word. Any other failure is not about one record, so it still fails the refresh. */
function contradictory(events: readonly FixtureEvent[], venues: VenueRegistry): boolean {
  try { projectEvents({ synthetic: true, read: () => events }, venues); } catch (error) {
    if (error instanceof Error && error.message.startsWith("Conflicting ")) return true;
    throw error;
  }
  return false;
}

/** The identity that a record states inside its project, if any. Launches can contradict only
 * launches, and curve and pool records only each other. Trades, stages, holders and global
 * accounts state none of these, so they stay. */
function identityClaim({ payload }: FixtureEvent): "launch" | "route" | null {
  switch (payload.type) {
    case "launch": return "launch";
    case "account": return payload.accountKind === "global" ? null : "route";
    case "migration": case "venue-instruction": return "route";
    default: return null;
  }
}

/** The few claims that state everything which these agreeing claims of one project state. For each
 * identity fact the projection names the record it was read from. A new claim that contradicts any
 * of the claims also contradicts one of these, so each test can stay small. */
function identityWitnesses(claims: readonly FixtureEvent[], venues: VenueRegistry): readonly FixtureEvent[] {
  const [project] = projectEvents({ synthetic: true, read: () => claims }, venues).projects.values();
  if (project === undefined) return claims;
  const { launch, curveId, curveProgramId, poolId, poolProgramId, poolLinks } = project.finalized;
  const facts = [launch, curveId, curveProgramId, poolId, poolProgramId, ...poolLinks.map(link => link.poolEvidence)];
  const named = new Set(facts.map(fact => fact.evidence?.id));
  return claims.filter(claim => named.has(claim.id));
}

/** The events to withhold because the projection finds their identities contradictory.
 *
 * Records accepted by an earlier refresh stay, as saved records do in the projection, unless
 * they contradict each other. A new record that contradicts them is withheld alone. The projection
 * admits the other new events one by one, so the first in replay order wins. A replaced snapshot
 * gives no such order of trust. If those events still contradict each other, all are withheld.
 * The work is linear in the events, and only a contradictory snapshot costs more. */
function identityConflicts(events: readonly FixtureEvent[], venues: VenueRegistry,
  known: (event: FixtureEvent) => boolean): readonly FixtureEvent[] {
  if (!contradictory(events, venues)) return [];
  const withheld = new Set<string>();
  const kept = () => events.filter(event => !withheld.has(event.id));
  // A project has one mint, and a mint has one project. Drop what an accepted record refutes
  // first, so that it cannot cast doubt on anything else.
  const bindings = [["projectId", "mint"], ["mint", "projectId"]] as const;
  for (const [key, fact] of bindings) {
    for (const group of grouped(events, event => event[key])) {
      const settled = new Set(group.filter(known).map(event => event[fact]));
      if (settled.size === 1) for (const event of group) if (!settled.has(event[fact])) withheld.add(event.id);
    }
  }
  const open = kept();
  for (const [key, fact] of bindings) {
    for (const group of grouped(open, event => event[key])) {
      if (group.some(event => event[fact] !== group[0]![fact])) for (const event of group) withheld.add(event.id);
    }
  }
  for (const group of grouped(kept(), event => event.projectId)) {
    for (const claim of ["launch", "route"] as const) {
      const claims = group.filter(event => identityClaim(event) === claim);
      if (claims.length < 2 || !contradictory(claims, venues)) continue;
      const accepted = claims.filter(known);
      let doubted: readonly FixtureEvent[] = claims;
      if (accepted.length > 0 && !contradictory(accepted, venues)) {
        const witnesses = identityWitnesses(accepted, venues);
        for (const event of claims) if (!known(event) && contradictory([...witnesses, event], venues)) withheld.add(event.id);
        const open = claims.filter(event => !withheld.has(event.id));
        doubted = contradictory(open, venues) ? open.filter(event => !known(event)) : [];
      }
      for (const event of doubted) withheld.add(event.id);
    }
  }
  // What these rules do not separate still fails the refresh.
  projectEvents({ synthetic: true, read: kept }, venues);
  return events.filter(event => withheld.has(event.id));
}
