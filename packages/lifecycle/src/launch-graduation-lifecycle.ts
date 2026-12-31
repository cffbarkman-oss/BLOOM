/**
 * Follows a launched token from its creation, over its curve, to trading on its successor pool.
 *
 * Input: chain events that a venue decoder has already read on devnet or a localnet. For LaunchLab:
 *   created         the finalized initialize transaction of the curve
 *   curve-trade     each TradeEvent
 *   curve-completed the TradeEvent after which the pool status is 1. The same transaction is also a curve-trade
 *   migration       migrate_to_cpswap, with the pool it names as `successor`
 *   successor-pool  the account of that pool as read, with `swapsEnabled` from its status bits
 *   pool-trade      a swap on that pool
 *
 * The lifecycle log is the only memory. Every answer is read from it, so a restart changes nothing, and two
 * followers on one log agree. The log has no field for chain facts. They are the id of the evidence
 * reference of each transition, and they pass the same checks again when they are read back.
 *
 * Rules:
 * - Only a finalized event of a successful transaction moves a launch. Nothing recorded has to be undone.
 * - A launch moves forward only. A late or repeated event leaves it where it is.
 * - A migration alone opens nothing. Trading after graduation opens with a finalized reading of the very pool
 *   that the recorded migration names, with the launch's two mints and with swaps enabled.
 * - A stage that nobody saw is still recorded when a later event shows that the launch is past it. Its record
 *   says "unavailable", not "observed".
 * - An event is judged in full before the first write, so a refused one leaves no trace.
 *
 * Every statement is about the recorded, finalized events and says at which slot they end. "Closed" is permanent.
 * That a phase was open is not: a venue can pause a pool later, and the log keeps transitions only. So nothing
 * here says "open now". launch-phase-view.ts says it, from this status and a fresh reading.
 * This module observes. It asks no transition guard, because it performs no effect and permits none.
 */
import type { Evidence, EvidenceReference, ProjectId } from "@bark/project";
import { elements, timestamp } from "./codec.js";
import type { EvidencePurpose, LifecycleEvent, LifecycleEventType, LoggedLifecycleEvent } from "./events.js";
import { summarizeLifecycleTimeline } from "./log.js";
import type { LifecycleEventLog } from "./log.js";
import type { LaunchStage, LifecycleState } from "./states.js";

// The package entry exports this file, and through it the view of its status.
export * from "./launch-phase-view.js";

/** The networks this module follows. There is no way to name another one. */
export type LaunchNetwork = "devnet" | "localnet";

/** An account and the program that owns it. */
export interface LaunchVenueAddress {
  readonly programId: string;
  readonly address: string;
}

interface ChainFacts {
  readonly launchId: ProjectId;
  /** The host's id for the step that this event belongs to. */
  readonly stepId: string;
  /** Where the event was read. Another network than the follower's own is refused. */
  readonly network: string;
  readonly slot: number;
  readonly commitment: "processed" | "confirmed" | "finalized";
  /** ISO-8601 date-time with offset: when the source was read. */
  readonly observedAt: string;
  /** A label for the reader, such as "helius-devnet". Never a URL: a URL can hold an API key. */
  readonly source: string;
  readonly synthetic?: true;
}

interface TransactionFacts extends ChainFacts {
  readonly signature: string;
  /** False when the transaction failed. Null when its outcome is not known. */
  readonly succeeded: boolean | null;
  readonly mint: string;
}

interface ChainEvents {
  readonly "created": TransactionFacts & { readonly quoteMint: string; readonly curve: LaunchVenueAddress };
  readonly "curve-trade": TransactionFacts & { readonly curve: LaunchVenueAddress };
  readonly "curve-completed": TransactionFacts & { readonly curve: LaunchVenueAddress };
  readonly "migration": TransactionFacts & {
    readonly quoteMint: string; readonly curve: LaunchVenueAddress; readonly successor: LaunchVenueAddress;
  };
  /** An account reading, so it has no signature. */
  readonly "successor-pool": ChainFacts & {
    readonly pool: LaunchVenueAddress;
    /** In the order of the pool. Which one is the launch's own is checked, not assumed. */
    readonly mints: readonly [string, string];
    /** Null when the reading does not say. */
    readonly swapsEnabled: boolean | null;
  };
  readonly "pool-trade": TransactionFacts & { readonly pool: LaunchVenueAddress };
}

export type LaunchChainEventKind = keyof ChainEvents;
export type LaunchChainEvent = { [K in LaunchChainEventKind]: ChainEvents[K] & { readonly kind: K } }[LaunchChainEventKind];
export type LaunchChainEventOf<K extends LaunchChainEventKind> = Extract<LaunchChainEvent, { readonly kind: K }>;

/** A curve program and the pool program that its curves graduate to, as deployed on the followed network. */
export interface AdmittedLaunchVenue {
  /** Labels for display, such as "raydium-launchlab" and "raydium-cpmm". */
  readonly curveVenue: string;
  readonly curveProgramId: string;
  readonly successorVenue: string;
  readonly successorProgramId: string;
}

export interface LaunchVenue extends LaunchVenueAddress {
  readonly phase: "curve" | "post-graduation";
  readonly name: string;
}

/**
 * - seen-open: a finalized event showed trading in this phase at `slot`, or for a successor pool that it could be
 *   traded. It is as old as `observedAt` and does not say that the phase is still open.
 * - closed: a finalized event ended this phase for good.
 * - unopened: the launch is followed, and nothing recorded has started this phase.
 * - unknown: the recorded events do not say. Never read it as open or as closed.
 */
export interface LaunchTradingPhase {
  readonly status: "seen-open" | "closed" | "unopened" | "unknown";
  readonly reason: string;
  /** The slot of the event behind "seen-open" or "closed", otherwise null. */
  readonly slot: number | null;
  /** When that event was read, otherwise null. */
  readonly observedAt: string | null;
}

/** The recorded migration: the pool that it names, and the quote mint that this pool must hold. */
export type LaunchMigration = Pick<LaunchChainEventOf<"migration">, "slot" | "signature" | "quoteMint" | "successor">;

export interface LaunchTradingStatus {
  readonly launchId: ProjectId;
  readonly network: LaunchNetwork;
  /** Where the log stands. "unknown" when it is disputed, or has no event of this launch at all. */
  readonly state: LifecycleState | "unknown";
  /** Mint, curve account and slot of the recorded creation. Null together, when none can be read. */
  readonly mint: string | null;
  readonly curve: LaunchVenueAddress | null;
  readonly createdSlot: number | null;
  /** Null while no finalized migration is recorded. */
  readonly migration: LaunchMigration | null;
  /** The curve until a finalized event closes it, and then the verified pool. Not observed in between. */
  readonly venue: Evidence<LaunchVenue>;
  readonly curveTrading: LaunchTradingPhase;
  readonly postGraduationTrading: LaunchTradingPhase;
  /** Present when any recorded event is synthetic. */
  readonly synthetic?: true;
}

/** Same form as a ReconciliationGap: what the event lacks, never its text. */
export interface LaunchEventGap {
  readonly input: string;
  readonly status: "absent" | "malformed";
}

/**
 * - recorded: the launch moved. `recorded` holds the new log entries.
 * - unchanged: the event is understood and moves nothing.
 * - unproven: the event proves nothing yet. Deliver it again when it is finalized, its outcome is known or
 *   the event that it depends on is recorded.
 * - refused: the event cannot belong to this launch as recorded. Nothing was written.
 */
export type LaunchEventResult = { readonly status: LaunchTradingStatus } & (
  | { readonly outcome: "recorded"; readonly recorded: readonly LoggedLifecycleEvent[] }
  | {
    readonly outcome: "unchanged"; readonly reason: string;
    readonly code: "duplicate" | "already-passed" | "no-transition" | "transaction-failed";
  }
  | {
    readonly outcome: "unproven"; readonly reason: string;
    readonly code: "not-finalized" | "outcome-unknown" | "not-created" | "migration-not-recorded" | "pool-not-recorded" |
      "swaps-not-enabled";
  }
  | {
    readonly outcome: "refused"; readonly reason: string;
    readonly code: "wrong-network" | "venue-not-admitted" | "conflict" | "not-followed";
  }
) | {
  readonly outcome: "refused"; readonly code: "invalid-event"; readonly reason: string;
  /** Every missing or malformed input, also a missing launch or step id. */
  readonly missing: readonly LaunchEventGap[];
  /** Null when the event does not say which launch it is about. */
  readonly status: LaunchTradingStatus | null;
};

export interface LaunchGraduationLifecycle {
  /** Judge one event and record what it proves. Throws only when the log cannot be read or written. */
  record(event: LaunchChainEvent): LaunchEventResult;
  /** Read-only. A launch without records is unknown in every part. */
  status(launchId: ProjectId): LaunchTradingStatus;
}

export interface LaunchGraduationOptions {
  /**
   * The host may record its own validation and funding of a launch here. From the publication on, only the
   * follower's records carry chain facts. A launch with another record there is not followed.
   */
  readonly log: LifecycleEventLog;
  readonly network: LaunchNetwork;
  readonly venues: readonly AdmittedLaunchVenue[];
}

type Without<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
type Verdict = Without<Exclude<LaunchEventResult, { outcome: "recorded" } | { code: "invalid-event" }>, "status">;
type Refusal = Extract<Verdict, { outcome: "refused" }>;

interface RouteStep {
  readonly type: LifecycleEventType;
  readonly stage: LaunchStage;
  /** The event that shows this stage itself. Null for a stage that leaves nothing on the chain. */
  readonly kind: LaunchChainEventKind | null;
}

/** The curve route of the transition table, in order. A rank below is a position in this list. */
const ROUTE: readonly RouteStep[] = Object.freeze([
  { type: "validation-recorded", stage: "validated", kind: null },
  { type: "funding-started", stage: "funding", kind: null },
  { type: "publication-observed", stage: "published", kind: "created" },
  { type: "curve-trading-observed", stage: "curve-trading", kind: "curve-trade" },
  { type: "graduation-pending-observed", stage: "graduation-pending", kind: "curve-completed" },
  { type: "migration-started", stage: "migrating", kind: "migration" },
  { type: "graduation-observed", stage: "graduated", kind: "successor-pool" },
]);
const STAGES: readonly string[] = ROUTE.map(step => step.stage);
const PUBLISHED = STAGES.indexOf("published");

interface KindRule {
  readonly rank: number;
  /** What the evidence reference is about. A label, not proof that a guard's requirement is met. */
  readonly purpose: EvidencePurpose;
  /** The fields that identify the event on the chain. Together they are its evidence id. */
  readonly identity: readonly string[];
  /** The other fields that only this kind has. */
  readonly extra: readonly string[];
}

const KINDS: Readonly<Record<LaunchChainEventKind, KindRule>> = Object.freeze({
  "created": {
    rank: 2, purpose: "publication", identity: ["slot", "signature", "mint", "quoteMint", "curve"], extra: ["succeeded"],
  },
  "curve-trade": {
    rank: 3, purpose: "curve-trading", identity: ["slot", "signature", "mint", "curve"], extra: ["succeeded"],
  },
  "curve-completed": {
    rank: 4, purpose: "graduation-threshold", identity: ["slot", "signature", "mint", "curve"], extra: ["succeeded"],
  },
  "migration": {
    rank: 5, purpose: "net-reserves", extra: ["succeeded"],
    identity: ["slot", "signature", "mint", "quoteMint", "curve", "successor"],
  },
  // Not "protected-successor-liquidity": who can withdraw the liquidity is not checked here.
  "successor-pool": { rank: 6, purpose: "funded-pool", identity: ["slot", "pool", "mints"], extra: ["swapsEnabled"] },
  "pool-trade": { rank: 6, purpose: "funded-pool", identity: ["slot", "signature", "mint", "pool"], extra: ["succeeded"] },
});

const COMMON = Object.freeze(["launchId", "stepId", "network", "commitment", "observedAt", "source"]);
const COMMITMENTS: readonly unknown[] = Object.freeze(["processed", "confirmed", "finalized"]);
const LABEL_LIMIT = 256;
const ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
/** All ones is the empty signature of a transaction that nobody has signed. */
const SIGNATURE = /^(?!1+$)[1-9A-HJ-NP-Za-km-z]{64,88}$/;

// ---------------------------------------------------------------------------------------------------------
// Untrusted input. Each field is read once, and everything after this works on the copy.

const UNREADABLE = Symbol("unreadable");

/** An own data property. An accessor is caller code that can answer differently each time, so it never passes. */
function own(value: object, name: string): unknown {
  const property = Object.getOwnPropertyDescriptor(value, name);
  if (property === undefined) return undefined;
  return Object.hasOwn(property, "value") ? property.value : UNREADABLE;
}

const matching = (pattern: RegExp) => (value: unknown): string | undefined =>
  typeof value === "string" && pattern.test(value) ? value : undefined;
const address = matching(ADDRESS);

function label(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 && value.length <= LABEL_LIMIT ? value : undefined;
}

function answer(value: unknown): boolean | null | undefined {
  return typeof value === "boolean" || value === null ? value : undefined;
}

function venueAddress(value: unknown): LaunchVenueAddress | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const programId = address(own(value, "programId")), account = address(own(value, "address"));
  return programId === undefined || account === undefined ? undefined : { programId, address: account };
}

/** Undefined means malformed. No check accepts undefined itself. */
const CHECKS: Readonly<Record<string, (value: unknown) => unknown>> = Object.freeze({
  launchId: label, stepId: label, network: label,
  // The log keeps the source for good, so a URL with a key in it must not get there.
  source: (value: unknown) => label(value)?.includes("://") ? undefined : label(value),
  commitment: (value: unknown) => COMMITMENTS.includes(value) ? value : undefined,
  observedAt: (value: unknown) => label(value) === undefined ? undefined : timestamp(value),
  slot: (value: unknown) => Number.isSafeInteger(value) && (value as number) >= 0 ? value : undefined,
  signature: matching(SIGNATURE),
  succeeded: answer, swapsEnabled: answer,
  mint: address, quoteMint: address,
  curve: venueAddress, successor: venueAddress, pool: venueAddress,
  mints: (value: unknown) => {
    const pair = elements(value)?.map(address);
    return pair?.length === 2 && !pair.includes(undefined) ? pair : undefined;
  },
});

type Reading =
  | { readonly event: LaunchChainEvent }
  | { readonly event?: undefined; readonly launchId: ProjectId | undefined; readonly missing: readonly LaunchEventGap[] };

function readEvent(input: unknown): Reading {
  const missing: LaunchEventGap[] = [];
  const fields: Record<string, unknown> = {};
  const read = (name: string, check: (value: unknown) => unknown, optional = false): void => {
    let checked: unknown;
    let present = true;
    try {
      const value = own(input as object, name);
      present = value !== undefined;
      if (present) checked = check(value);
    } catch {
      // A proxy trap or an impossible date. Its message could quote the caller.
    }
    if (checked !== undefined) fields[name] = checked;
    else if (present || !optional) missing.push({ input: name, status: present ? "malformed" : "absent" });
  };

  if (typeof input !== "object" || input === null) {
    return { launchId: undefined, missing: [{ input: "event", status: input === undefined || input === null ? "absent" : "malformed" }] };
  }
  read("kind", value => Object.keys(KINDS).find(kind => kind === value));
  for (const name of COMMON) read(name, CHECKS[name]!);
  read("synthetic", value => value === true ? value : undefined, true);
  const rule = KINDS[fields.kind as LaunchChainEventKind] as KindRule | undefined;
  for (const name of [...rule?.identity ?? [], ...rule?.extra ?? []]) read(name, CHECKS[name]!);
  return missing.length === 0
    ? { event: fields as unknown as LaunchChainEvent }
    : { launchId: fields.launchId as ProjectId | undefined, missing };
}

// ---------------------------------------------------------------------------------------------------------
// Chain facts in the log

/** One field as text. Addresses and numbers contain neither ":" nor "/". */
function flat(value: unknown): string {
  if (Array.isArray(value)) return value.join("/");
  if (typeof value !== "object" || value === null) return String(value);
  const { programId, address: account } = value as LaunchVenueAddress;
  return programId + "/" + account;
}

/** Equal for two events exactly when they are the same event on the chain, whoever read it and whenever. */
function evidenceId(event: LaunchChainEvent): string {
  const fields = event as unknown as Readonly<Record<string, unknown>>;
  return ["solana", event.network, event.kind, ...KINDS[event.kind].identity.map(name => flat(fields[name]))].join(":");
}

function reference(event: LaunchChainEvent): EvidenceReference {
  return { id: evidenceId(event), source: event.source, observedAt: event.observedAt };
}

/** One per launch and step. So the log itself refuses a second, different record of the same step. */
function stepKey(type: LifecycleEventType): string {
  return "launch-graduation:" + type;
}

/** The record of one step. `event` is what shows it: the event of that stage, or a later one. */
function transition(step: RouteStep, event: LaunchChainEvent): LifecycleEvent {
  const evidence = reference(event);
  const seen = step.kind === event.kind;
  const observed = <T>(value: T): Evidence<T> => seen
    ? { status: "observed", value, evidence }
    : { status: "unavailable", reason: "not observed: the launch was first seen past this stage, at its " + event.kind + " event" };
  const unknown = { status: "unknown" } as const;
  return {
    type: step.type,
    launchId: event.launchId,
    idempotencyKey: stepKey(step.type),
    evidenceRefs: [{ ...evidence, purpose: KINDS[event.kind].purpose }],
    step: {
      stepId: event.stepId,
      actualStage: observed(step.stage),
      confirmation: observed("confirmed"),
      finality: observed("finalized"),
      // Amounts, owners and receipts are not part of a chain event here. Unknown is not zero.
      ownership: unknown, amountsSpent: unknown, unusedReserves: unknown,
      receipts: { sourceDebit: unknown, inTransit: unknown, destinationSpendability: unknown },
      permittedNextActions: unknown,
    },
    ...(event.synthetic === true ? { synthetic: true } : {}),
  };
}

/** The chain event behind a record that `transition` made. Undefined for any other record, or an altered one. */
function chainEvent({ event }: LoggedLifecycleEvent): LaunchChainEvent | undefined {
  const [found, ...more] = event.evidenceRefs;
  if (event.idempotencyKey !== stepKey(event.type) || found === undefined || more.length > 0) return undefined;
  const [, network, kind, ...values] = found.id.split(":");
  const known = Object.keys(KINDS).find(candidate => candidate === kind) as LaunchChainEventKind | undefined;
  if (known === undefined) return undefined;
  const venue = (text: string) => ({ programId: text.split("/")[0], address: text.split("/")[1] });
  const fields = Object.fromEntries(KINDS[known].identity.map((name, at) => {
    const text = values[at] ?? "";
    if (name === "slot") return [name, Number(text)];
    if (name === "mints") return [name, text.split("/")];
    return [name, name === "curve" || name === "successor" || name === "pool" ? venue(text) : text];
  }));
  const reading = readEvent({
    ...fields, kind, network, launchId: event.launchId, stepId: event.step.stepId,
    source: found.source, observedAt: found.observedAt,
    // Only such an event is ever recorded.
    commitment: "finalized", succeeded: true, swapsEnabled: true,
    ...(event.synthetic === true ? { synthetic: true } : {}),
  });
  // The exact id again, or it said more or less than was read from it.
  return reading.event !== undefined && evidenceId(reading.event) === found.id ? reading.event : undefined;
}

function find<K extends LaunchChainEventKind>(known: readonly LaunchChainEvent[], kind: K): LaunchChainEventOf<K> | undefined {
  return known.find((event): event is LaunchChainEventOf<K> => event.kind === kind);
}

const same = (a: LaunchVenueAddress, b: LaunchVenueAddress) => a.programId === b.programId && a.address === b.address;

// ---------------------------------------------------------------------------------------------------------

const refuse = (code: Refusal["code"], reason: string): Refusal => ({ outcome: "refused", code, reason });

/** What makes `event` impossible next to the recorded events. Undefined when nothing does. */
function contradiction(
  event: LaunchChainEvent, creation: LaunchChainEventOf<"created">, known: readonly LaunchChainEvent[],
): string | undefined {
  if ((event.synthetic === true) !== (creation.synthetic === true)) return "synthetic and observed events cannot describe one launch";
  if ("mint" in event && event.mint !== creation.mint) return "the event is about another mint";
  if ("quoteMint" in event && event.quoteMint !== creation.quoteMint) return "the event names another quote mint";
  if ("curve" in event && !same(event.curve, creation.curve)) return "the event is about another curve";
  if (creation.mint === creation.quoteMint) return "the launch cannot be quoted in its own mint";

  if (event.kind === "created" || event.kind === "curve-completed" || event.kind === "migration") {
    const recorded = find(known, event.kind); // Each of them happens once in the life of a curve.
    if (recorded !== undefined && evidenceId(recorded) !== evidenceId(event)) return "another " + event.kind + " event is recorded";
  }
  if ("pool" in event) {
    const migration = find(known, "migration");
    if (migration !== undefined && !same(event.pool, migration.successor)) return "the pool is not the successor that the migration names";
  }
  if (event.kind === "successor-pool" && !(event.mints.includes(creation.mint) && event.mints.includes(creation.quoteMint))) {
    return "the pool does not hold the launch's mint and quote mint";
  }

  const { rank } = KINDS[event.kind];
  for (const other of known) {
    if ("signature" in event && "signature" in other && event.signature === other.signature && event.slot !== other.slot) {
      return "the transaction is recorded in another slot";
    }
    const later = KINDS[other.kind].rank - rank; // Within one slot the order is not known, so equal slots pass.
    if (later > 0 && event.slot > other.slot) return "the event comes after the recorded " + other.kind + " event";
    if (later < 0 && event.slot < other.slot) return "the event comes before the recorded " + other.kind + " event";
  }
  return undefined;
}

interface Followed {
  readonly state: LifecycleState | "unknown";
  /** The rank of `state`, or -1 before the first step. */
  readonly reached: number;
  readonly known: readonly LaunchChainEvent[];
  readonly synthetic: boolean;
  /** Why no chain event can move this launch, and why nothing is claimed about its trading. */
  readonly problem?: string;
}

function checkedVenues(value: unknown): readonly AdmittedLaunchVenue[] {
  const venues = (elements(value) ?? []).map(entry => {
    if (typeof entry !== "object" || entry === null) throw new TypeError("each venue must be an object");
    const curveVenue = label(own(entry, "curveVenue")), successorVenue = label(own(entry, "successorVenue"));
    const curveProgramId = address(own(entry, "curveProgramId")), successorProgramId = address(own(entry, "successorProgramId"));
    if (curveVenue === undefined || successorVenue === undefined || curveProgramId === undefined || successorProgramId === undefined) {
      throw new TypeError("a venue needs two labels and two program ids");
    }
    return Object.freeze({ curveVenue, curveProgramId, successorVenue, successorProgramId });
  });
  if (venues.length === 0) throw new TypeError("at least one admitted venue is needed");
  if (venues.some((venue, at) => venues.slice(at + 1).some(other => other.curveProgramId === venue.curveProgramId))) {
    throw new TypeError("a curve program can be admitted once");
  }
  return Object.freeze(venues);
}

/** A follower on one network and one log. See the top of this file for the rules. */
export function createLaunchGraduationLifecycle(options: LaunchGraduationOptions): LaunchGraduationLifecycle {
  const { log, network } = options;
  if (network !== "devnet" && network !== "localnet") throw new TypeError("only devnet or localnet can be followed");
  const venues = checkedVenues(options.venues);
  const foreign = refuse("wrong-network", "the event was not read on " + network);

  /** Every reason why an event does not fit a launch with these recorded events. */
  function objection(event: LaunchChainEvent, known: readonly LaunchChainEvent[]): Verdict | undefined {
    if (event.network !== network) return foreign;
    const creation = event.kind === "created" ? event : find(known, "created");
    if (creation === undefined) {
      // Events can arrive out of order. The creation may still come, so this one is not refused for good.
      return { outcome: "unproven", code: "not-created", reason: "no finalized creation of this launch is recorded" };
    }
    const venue = venues.find(({ curveProgramId }) => curveProgramId === creation.curve.programId);
    if (venue === undefined) return refuse("venue-not-admitted", "the curve program is not an admitted venue");
    if (event.kind === "migration" && event.successor.programId !== venue.successorProgramId) {
      return refuse("venue-not-admitted", "the successor program is not the one that " + venue.curveVenue + " graduates to");
    }
    const reason = contradiction(event, creation, known);
    return reason === undefined ? undefined : refuse("conflict", reason);
  }

  function follow(launchId: ProjectId): Followed {
    const supplied = log.replayLaunch?.(launchId) ?? log.replay();
    const timeline = summarizeLifecycleTimeline(launchId, supplied, "supplied");
    const { currentState: state, entries, unreadable } = timeline;
    const known: LaunchChainEvent[] = [];
    const result = { state, reached: STAGES.indexOf(state), known, synthetic: timeline.synthetic === true };
    if (timeline.status === "disputed") {
      const [reason] = [...unreadable, ...entries].flatMap(entry => "reason" in entry ? [entry.reason] : []);
      return { ...result, state: "unknown", problem: "the lifecycle log is disputed for this launch: " + (reason ?? "no reason given") };
    }
    if (result.reached < 0 && state !== "unknown") {
      return { ...result, problem: "the launch is " + state + ", and no chain event moves it from there" };
    }
    for (const { position } of entries) {
      const entry = supplied[position]!;
      const event = chainEvent(entry);
      if (event === undefined) {
        // The host may have recorded its own validation and funding. From the publication on, chain facts are needed.
        if (ROUTE.some(({ type }, rank) => type === entry.event.type && rank < PUBLISHED)) continue;
        return { ...result, problem: "the record " + entry.event.type + " has no readable chain facts" };
      }
      const refused = objection(event, known);
      if (refused !== undefined) return { ...result, problem: "the record " + entry.event.type + " does not fit: " + refused.reason };
      known.push(event);
    }
    return result;
  }

  function describe(launchId: ProjectId, { state, reached, known, synthetic, problem }: Followed): LaunchTradingStatus {
    const usable = problem === undefined ? known : [];
    const creation = find(usable, "created"), migration = find(usable, "migration");
    const common = {
      launchId, network, state, mint: creation?.mint ?? null, curve: creation?.curve ?? null, createdSlot: creation?.slot ?? null,
      migration: migration === undefined ? null : {
        slot: migration.slot, signature: migration.signature, quoteMint: migration.quoteMint, successor: migration.successor,
      },
      ...(synthetic ? { synthetic: true as const } : {}),
    };
    const phase = (status: LaunchTradingPhase["status"], reason: string, event?: LaunchChainEvent) =>
      ({ status, reason, slot: event?.slot ?? null, observedAt: event?.observedAt ?? null });
    const venue = creation && venues.find(({ curveProgramId }) => curveProgramId === creation.curve.programId);
    if (creation === undefined || venue === undefined) {
      const reason = problem ?? "no finalized creation of this launch is recorded";
      return {
        ...common, venue: { status: "unavailable", reason },
        curveTrading: phase("unknown", reason), postGraduationTrading: phase("unknown", reason),
      };
    }

    // A write that stopped half-way leaves the log behind its own evidence. The evidence counts.
    const furthest = Math.max(reached, ...known.map(({ kind }) => KINDS[kind].rank));
    const at = (name: LaunchStage) => furthest >= STAGES.indexOf(name);
    const trade = find(known, "curve-trade"), pool = find(known, "successor-pool");
    const closing = find(known, "curve-completed") ?? migration;
    const pending = "the curve has migrated, but no finalized reading of its successor pool is recorded";
    return {
      ...common,
      venue: pool !== undefined
        ? { status: "observed", value: { phase: "post-graduation", name: venue.successorVenue, ...pool.pool }, evidence: reference(pool) }
        : at("graduation-pending")
          ? { status: "unavailable", reason: at("migrating") ? pending : "the curve is complete, and its migration is not recorded" }
          : { status: "observed", value: { phase: "curve", name: venue.curveVenue, ...creation.curve }, evidence: reference(creation) },
      curveTrading: closing !== undefined
        ? phase("closed", closing.kind === "migration" ? "the curve has migrated" : "the curve is complete", closing)
        : trade !== undefined
          ? phase("seen-open", "a finalized trade on the curve is recorded, and nothing has completed it", trade)
          : phase("unknown", "the curve exists, but no finalized trade on it is recorded"),
      postGraduationTrading: pool !== undefined
        ? phase("seen-open", "the migration's successor pool was read with swaps enabled", pool)
        : at("migrating")
          ? phase("unknown", pending)
          : phase("unopened", "no finalized migration of the curve is recorded"),
    };
  }

  /** True when another launch already has this mint or this curve. Asked once per launch, before its first record. */
  function claimedElsewhere(event: LaunchChainEventOf<"created">): boolean {
    const named = ({ id }: EvidenceReference) => id.includes(event.mint) || id.includes(event.curve.address);
    return log.replay().some(entry => {
      // Only a record that names one of them is worth reading in full.
      if (entry.event.launchId === event.launchId || !entry.event.evidenceRefs.some(named)) return false;
      const other = chainEvent(entry);
      return other?.kind === "created" && other.network === network &&
        (other.mint === event.mint || other.curve.address === event.curve.address);
    });
  }

  /** Undefined when the event moves the launch. */
  function judge(event: LaunchChainEvent, { reached, known, problem }: Followed): Verdict | undefined {
    if (event.network !== network) return foreign;
    if (problem !== undefined) return refuse("not-followed", problem);

    // An event that proves nothing is not compared either. It cannot contradict anything.
    if (event.commitment !== "finalized") {
      return { outcome: "unproven", code: "not-finalized", reason: "the event is " + event.commitment + ", not finalized" };
    }
    if ("succeeded" in event && event.succeeded === null) {
      return { outcome: "unproven", code: "outcome-unknown", reason: "it is not known whether the transaction succeeded" };
    }
    if ("succeeded" in event && event.succeeded === false) {
      return known.some(other => "signature" in other && other.signature === event.signature)
        ? refuse("conflict", "the transaction is recorded as successful")
        : { outcome: "unchanged", code: "transaction-failed", reason: "the transaction failed, so the launch stays where it is" };
    }

    const refused = objection(event, known);
    if (refused !== undefined) return refused;
    if ("pool" in event && find(known, "migration") === undefined) {
      return { outcome: "unproven", code: "migration-not-recorded", reason: "no finalized migration that names a successor pool is recorded" };
    }
    if (event.kind === "pool-trade") {
      return find(known, "successor-pool") === undefined
        ? { outcome: "unproven", code: "pool-not-recorded", reason: "a trade does not verify its pool, and no reading of the pool is recorded" }
        : { outcome: "unchanged", code: "no-transition", reason: "the launch has already graduated" };
    }
    if (event.kind === "successor-pool" && event.swapsEnabled !== true) {
      return {
        outcome: "unproven", code: "swaps-not-enabled",
        reason: (event.swapsEnabled === false ? "the pool does not accept swaps" : "it is not known whether the pool accepts swaps") +
          " at slot " + event.slot + ", and the log keeps transitions only",
      };
    }
    if (reached >= KINDS[event.kind].rank) {
      const recorded = find(known, event.kind);
      if (recorded === undefined) {
        return { outcome: "unchanged", code: "already-passed", reason: "the launch was already seen past this stage" };
      }
      return evidenceId(recorded) === evidenceId(event)
        ? { outcome: "unchanged", code: "duplicate", reason: "this event is already recorded" }
        : { outcome: "unchanged", code: "no-transition", reason: "the launch has already reached this stage" };
    }
    if (event.kind === "created" && find(known, "created") === undefined && claimedElsewhere(event)) {
      return refuse("conflict", "the mint or the curve belongs to another launch");
    }
    return undefined;
  }

  const status = (launchId: ProjectId): LaunchTradingStatus => describe(launchId, follow(launchId));

  return Object.freeze({
    record(input: LaunchChainEvent): LaunchEventResult {
      const reading = readEvent(input);
      if (reading.event === undefined) {
        const { launchId, missing } = reading;
        return {
          outcome: "refused", code: "invalid-event", missing,
          reason: "missing input: " + missing.map(gap => gap.input + " (" + gap.status + ")").join(", "),
          status: launchId === undefined ? null : status(launchId),
        };
      }
      const { event } = reading;
      const followed = follow(event.launchId);
      const verdict = judge(event, followed);
      if (verdict !== undefined) return { ...verdict, status: describe(event.launchId, followed) };

      // Each append is a true step on its own. If a later one fails, the same event delivered again goes on from there.
      const recorded = ROUTE.slice(followed.reached + 1, KINDS[event.kind].rank + 1).map(step =>
        log.append(transition(step, (step.kind === null ? undefined : find(followed.known, step.kind)) ?? event)));
      return { outcome: "recorded", recorded, status: status(event.launchId) };
    },
    status,
  });
}
