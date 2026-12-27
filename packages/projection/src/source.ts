import { assertEvents, type EventEnvelope } from "@bark/stream";
import { decodeCursor, encodeCursor, MAX_CURSOR_LENGTH, LAUNCHPAD_DISCOVERY_CURSOR_SCOPE, R1_DISCOVERY_CURSOR_SCOPE } from "@bark/api";
import type { FileEventStore } from "@bark/runner";
import type { ProjectId, Chain, Timestamp } from "@bark/project";
import type { LaunchStage } from "@bark/lifecycle";

export type Commitment = "confirmed" | "finalized";
export type AccountKind = "curve" | "pool" | "global";
export type FixturePayload =
  /** Explicit launch-attribution observation, not inferred from fee rights or activity. */
  | { readonly type: "launch"; readonly creatorAddress: string }
  | { readonly type: "account"; readonly accountKind: AccountKind; readonly address: string; readonly dataHex: string }
  | { readonly type: "stage"; readonly stage: Exclude<LaunchStage, "graduated"> }
  | { readonly type: "migration"; readonly fromCurve: string; readonly actorAddress?: string }
  | { readonly type: "venue-instruction"; readonly dataHex: string; readonly accounts: readonly string[] }
  | { readonly type: "trade"; readonly baseSize: bigint; readonly quoteSize: bigint; readonly price?: number;
      /** Explicit quote mint only; absence is unknown, not native SOL. */
      readonly quoteMint?: string; readonly side?: "buy" | "sell"; readonly trader?: string }
  | { readonly type: "pump-trade"; readonly dataHex: string }
  | { readonly type: "holders"; readonly snapshotReference: string;
      readonly accounts: readonly { readonly address: string; readonly amount: string; readonly owner?: string }[];
      /** Same mint and observation scope as the account list. Decimal base units. */
      readonly totalSupply?: string };

/** Metadata not supplied by @bark/stream's chain event envelope. */
export interface FixtureObservation extends EventEnvelope<unknown> {
  readonly synthetic: true;
  readonly projectId: ProjectId;
  readonly chain: Chain;
  readonly mint: string;
  readonly programId: string;
  readonly commitment: Commitment;
  readonly observedAt: Timestamp;
}

export interface FixtureEvent extends FixtureObservation {
  readonly payload: FixturePayload;
}

/** Detached read snapshot. The default type remains the synthetic projection input;
 * unqualified ingestion sources must declare a different event type and provenance.
 * TODO(Q09): field providers and freshness/confidence limits. */
export interface EventSource<Event = FixtureEvent, Synthetic extends boolean = true> {
  readonly synthetic: Synthetic;
  read(): readonly Event[];
}

const text = (v: unknown): v is string => typeof v === "string" && v.trim().length > 0;
export function isObservationTime(value: unknown): value is Timestamp {
  return typeof value === "string" && Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString() === value;
}

/** Fixture identity could not safely serve as a discovery cursor position. */
export class FixtureProjectIdError extends Error {
  override readonly name = "FixtureProjectIdError";
  constructor(readonly code: "invalid-project-id" | "unrepresentable-project-id") {
    super(code === "invalid-project-id"
      ? "Expected explicit project identity with valid UTF-8 text"
      : "Project identity exceeds the supported discovery cursor representation");
  }
}

/** Ids the discovery cursor codec always returns unchanged; assertDiscoveryProjectId says why. */
const PLAIN_PROJECT_ID = /^[A-Za-z0-9._:-]{1,128}$/;

function assertDiscoveryProjectId(value: unknown): asserts value is ProjectId {
  if (typeof value !== "string") throw new FixtureProjectIdError("invalid-project-id");
  // This is exact, not an approximate limit. Each of these characters is one byte in UTF-8 and is
  // never escaped in JSON text. Even 128 of them under the longest scope make a cursor of 212
  // characters, far below MAX_CURSOR_LENGTH, so every check below would pass.
  if (PLAIN_PROJECT_ID.test(value)) return;
  // A UTF-16 code unit needs at least one byte even before JSON and base64url
  // encoding. Refuse oversized strings before allocating encoding buffers.
  if (value.length > MAX_CURSOR_LENGTH) throw new FixtureProjectIdError("unrepresentable-project-id");
  if (!text(value) || Buffer.from(value, "utf8").toString("utf8") !== value) {
    throw new FixtureProjectIdError("invalid-project-id");
  }
  // Any other id goes through the cursor codec itself, including version/scope and escaping
  // overhead, rather than an approximate character limit that can disagree with the wire.
  for (const scope of [undefined, LAUNCHPAD_DISCOVERY_CURSOR_SCOPE, R1_DISCOVERY_CURSOR_SCOPE]) {
    try {
      if (decodeCursor(encodeCursor(value, scope), scope) !== value) {
        throw new FixtureProjectIdError("unrepresentable-project-id");
      }
    } catch (error) {
      if (error instanceof RangeError) throw new FixtureProjectIdError("unrepresentable-project-id");
      throw error;
    }
  }
}

export function assertFixtureMetadata(event: EventEnvelope): asserts event is FixtureObservation {
  const candidate = event as Partial<FixtureObservation>;
  if (!candidate || typeof candidate !== "object" || candidate.synthetic !== true ||
      !text(candidate.chain) ||
      !text(candidate.mint) || !text(candidate.programId) ||
      (candidate.commitment !== "confirmed" && candidate.commitment !== "finalized") ||
      !isObservationTime(candidate.observedAt) || !text(candidate.signature) ||
      !["pumpfun", "pumpswap", "bags", "raydium", "meteora", "bark"].includes(candidate.source ?? "") ||
      !Number.isSafeInteger(candidate.slot) || !Number.isSafeInteger(candidate.index) ||
      !Number.isSafeInteger(candidate.blockTime) ||
      !Number.isFinite(new Date(event.blockTime * 1000).getTime()) ||
      (candidate.pool !== undefined && !text(candidate.pool))) {
    throw new Error("Expected synthetic event with explicit project identity and observation metadata");
  }
  assertDiscoveryProjectId(candidate.projectId);
  assertEvents([event]);
}

export function assertFixtureEvent(event: EventEnvelope): asserts event is FixtureEvent {
  assertFixtureMetadata(event);
  const payload = event.payload as FixturePayload;
  if (!payload || typeof payload !== "object") throw new Error("Missing fixture payload");
  const hex = (v: unknown) => typeof v === "string" && /^(?:[a-fA-F0-9]{2})+$/.test(v);
  switch (payload.type) {
    case "launch":
      if (event.kind !== "launch" || !text(payload.creatorAddress) || /\s/.test(payload.creatorAddress)) break;
      return;
    case "account":
      if (!["curve", "pool", "global"].includes(payload.accountKind) || !text(payload.address) || !hex(payload.dataHex)) break;
      return;
    case "stage":
      if (!["draft", "validated", "funding", "published", "curve-trading", "graduation-pending", "migrating", "direct-pool-created"].includes(payload.stage)) break;
      return;
    case "migration":
      if (event.kind !== "graduation" || !text(event.pool) || !text(payload.fromCurve) || payload.fromCurve === event.pool ||
          (payload.actorAddress !== undefined && (!text(payload.actorAddress) || /\s/.test(payload.actorAddress)))) break;
      return;
    case "venue-instruction":
      if ((event.kind !== "graduation" && event.kind !== "launch") || !hex(payload.dataHex) ||
          !Array.isArray(payload.accounts) || !Array.from(payload.accounts).every(text)) break;
      return;
    case "trade":
      if (event.kind !== "trade" || typeof payload.baseSize !== "bigint" || payload.baseSize < 0n ||
          typeof payload.quoteSize !== "bigint" || payload.quoteSize < 0n ||
          (payload.quoteMint !== undefined && (!text(payload.quoteMint) || /\s/.test(payload.quoteMint) || payload.quoteMint === event.mint)) ||
          (payload.price !== undefined && (!Number.isFinite(payload.price) || payload.price < 0)) ||
          (payload.side !== undefined && payload.side !== "buy" && payload.side !== "sell") ||
          (payload.trader !== undefined && (!text(payload.trader) || /\s/.test(payload.trader)))) break;
      return;
    case "pump-trade":
      if (event.kind !== "trade" || !hex(payload.dataHex)) break;
      return;
    case "holders":
      if (!text(payload.snapshotReference) || !Array.isArray(payload.accounts)) break;
      return; // The holder adapter verifies row and supply semantics.
  }
  throw new Error("Invalid fixture payload for " + event.id);
}

/** Detached, repeatable fixtures; the same signature may be observed at both commitments. */
export class FixtureReplaySource implements EventSource {
  readonly synthetic = true as const;
  private readonly events: readonly FixtureEvent[];

  constructor(events: readonly EventEnvelope[]) {
    if (!Array.isArray(events)) throw new Error("Expected a fixture event array");
    const snapshot = structuredClone(events);
    // Array.from visits absent entries too; map would silently skip a hole.
    this.events = Array.from(snapshot, event => {
      assertFixtureEvent(event);
      return event;
    });
  }

  /** TODO(Q08): datastore. FileEventStore is read-only here; use separate fixture stores
   * for commitments because the underlying store deduplicates by event id alone.
   * FileEventStore may skip torn lines; never assert complete chain coverage. */
  static fromStores(...stores: readonly Pick<FileEventStore, "snapshot">[]): FixtureReplaySource {
    return new FixtureReplaySource(stores.flatMap(store => [...store.snapshot()]));
  }

  read(): readonly FixtureEvent[] {
    return structuredClone(this.events);
  }
}
