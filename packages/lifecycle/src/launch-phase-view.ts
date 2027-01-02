/**
 * One phase for one launch, and the one market where its token can be traded now.
 *
 * Input: the status that launch-graduation-lifecycle.ts reads from its log, and the newest reading that the host
 * holds of the curve account and of the successor pool. The first rule that applies decides:
 *
 *   unknown         the log has no creation of this launch, is disputed or cannot be read
 *   review          the launch is incomplete, awaiting reconciliation, failed or abandoned
 *   graduated       the successor pool is recorded
 *   migrating       the migration is recorded
 *   curve-complete  the completion is recorded, or a current curve reading is at or above its target
 *   on-curve        a current curve reading is open and below its target
 *   unknown         anything else
 *
 * - What is recorded is finalized and permanent. No reading takes a launch back to an earlier phase.
 * - A market is perishable. It needs a current reading: finalized, at most 60 seconds old at `atMs`, not older
 *   than the recorded events, and about exactly the recorded network, mint and account. So a pool that is paused after
 *   the graduation leaves the launch graduated, without a market.
 *
 * Pure: no clock, network, key or stored value. Nothing is signed, sent or permitted, and a bad status or reading
 * never throws. Whether a reading is true is not checked: its reader has to take the identity from the chain.
 * A host that holds several readings of one account passes the one with the highest slot.
 */
import type { ProjectId } from "@bark/project";
import { elements, timestamp } from "./codec.js";
import type {
  LaunchChainEventOf, LaunchNetwork, LaunchTradingPhase, LaunchTradingStatus, LaunchVenueAddress,
} from "./launch-graduation-lifecycle.js";
import { LAUNCH_STAGES } from "./states.js";

/** A reading of exactly this age is still current. */
export const LAUNCH_READING_MAX_AGE_MS = 60_000;

type ReadingFacts = "network" | "slot" | "commitment" | "observedAt" | "synthetic";

/** One read of the curve account. */
export interface LaunchCurveReading extends Pick<LaunchChainEventOf<"curve-trade">, ReadingFacts | "mint" | "curve"> {
  /** What buyers have paid in, and what completes the curve, in base units of the quote mint. */
  readonly raised: bigint;
  readonly target: bigint;
  /** The account's own flag that it takes trades. Null when the reading does not say. */
  readonly open: boolean | null;
}

/** One read of the successor pool. The "successor-pool" event that the lifecycle records fits as it is. */
export type LaunchPoolReading = Pick<LaunchChainEventOf<"successor-pool">, ReadingFacts | "pool" | "mints" | "swapsEnabled">;

export interface LaunchPhaseRequest {
  readonly status: LaunchTradingStatus;
  /** Null while the host has no reading. */
  readonly curve: LaunchCurveReading | null;
  readonly pool: LaunchPoolReading | null;
  /** The time of the view in Unix milliseconds, by the clock that also dates the readings. */
  readonly atMs: number;
}

/** An account that a current reading shows open for trades. It holds for `slot` and is as old as `observedAt`. */
export interface LaunchMarket extends LaunchVenueAddress {
  readonly kind: "curve" | "pool";
  readonly slot: number;
  readonly observedAt: string;
}

const READING_TEXTS = {
  "current": "the reading is current",
  "absent": "there is no reading",
  "unrecorded": "no recorded event names the account that the reading would have to match",
  // Refused: the reading is about something else, or could be.
  "wrong-network": "the reading does not name the network of this launch",
  "wrong-mint": "the reading does not name the mint of this launch",
  "wrong-account": "the reading does not name the recorded account",
  "wrong-origin": "synthetic and observed evidence cannot describe one launch",
  "malformed": "the reading is malformed",
  // About this launch, but not about how things are now.
  "not-finalized": "the reading is not finalized",
  "age-unknown": "the age of the reading cannot be measured",
  "stale": "the reading is more than " + LAUNCH_READING_MAX_AGE_MS / 1000 + " seconds old",
  "before-record": "the reading is older than the recorded events",
  "contradicts-record": "the reading shows an open curve, but a finalized event has closed it",
} as const;
export type LaunchReadingVerdict = keyof typeof READING_TEXTS;

interface Decided<P extends string, M extends LaunchMarket | null> {
  readonly phase: P;
  readonly market: M;
  /** What the phase rests on. Without a market it also says why there is none. */
  readonly reason: string;
  /** The slot of the event or reading that decided the phase. Null for "review" and "unknown". */
  readonly slot: number | null;
}
type Decision = Decided<"on-curve", LaunchMarket> | Decided<"graduated", LaunchMarket | null> |
  Decided<"curve-complete" | "migrating" | "review" | "unknown", null>;
export type LaunchPhase = Decision["phase"];

export type LaunchPhaseView = Decision & {
  /** Null when the status is malformed. */
  readonly launchId: ProjectId | null;
  readonly network: LaunchNetwork | null;
  /** Null when no creation can be read. */
  readonly mint: string | null;
  /** What became of each reading. Only a "current" one can decide anything. */
  readonly readings: { readonly curve: LaunchReadingVerdict; readonly pool: LaunchReadingVerdict };
  /** Present when any recorded event is synthetic. */
  readonly synthetic?: true;
};

type Untrusted<T> = { readonly [K in keyof T]?: unknown };
/** A status with a creation that can be read. */
type Created = LaunchTradingStatus & { readonly mint: string; readonly curve: LaunchVenueAddress; readonly createdSlot: number };
/** `reading` is there only when the verdict is "current". */
type Judged<T> = { readonly verdict: LaunchReadingVerdict; readonly reading?: T };

const REVIEWED: readonly unknown[] = Object.freeze(["incomplete", "awaiting-reconciliation", "failed", "abandoned"]);
const U64_MAX = 18_446_744_073_709_551_615n;

/** A detached copy that reads each own field once. Undefined for anything without such a copy. */
function copyOf<T>(value: T): Untrusted<T> | undefined {
  try {
    const copy = structuredClone(value);
    return typeof copy === "object" && copy !== null ? copy : undefined;
  } catch {
    return undefined; // A getter that throws, a proxy or a function. The message could quote the caller.
  }
}

const isText = (value: unknown): value is string => typeof value === "string" && value.length > 0;
const isSlot = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;
const isUnits = (value: unknown, least: bigint) => typeof value === "bigint" && value >= least && value <= U64_MAX;
const isFlag = (value: unknown) => typeof value === "boolean" || value === null;

function isAccount(value: unknown): value is LaunchVenueAddress {
  const { programId, address } = (value ?? {}) as Untrusted<LaunchVenueAddress>;
  return isText(programId) && isText(address);
}

const isSame = (value: unknown, recorded: LaunchVenueAddress) =>
  isAccount(value) && value.programId === recorded.programId && value.address === recorded.address;

function isTrading(value: unknown): value is LaunchTradingPhase {
  const { status, slot } = (value ?? {}) as Untrusted<LaunchTradingPhase>;
  return status === "seen-open" || status === "closed" ? isSlot(slot) : (status === "unopened" || status === "unknown") && slot === null;
}

/** A missing field is not the same as "nothing is recorded", so a status that lacks one is not used. */
function isCreated(status: Untrusted<LaunchTradingStatus>): status is Created {
  const { state, mint, curve, createdSlot, curveTrading, postGraduationTrading: after } = status;
  const migration = status.migration as LaunchTradingStatus["migration"] | undefined;
  return (LAUNCH_STAGES as readonly unknown[]).includes(state) && isText(mint) && isAccount(curve) && isSlot(createdSlot) &&
    isTrading(curveTrading) && isTrading(after) && (state === "graduated") === (after.status === "seen-open") &&
    (migration === null ? state !== "graduated"
      : migration !== undefined && isSlot(migration.slot) && isText(migration.quoteMint) && isAccount(migration.successor));
}

/** The identity comes first, so that a mix-up is named whatever the age. `since` is the newest recorded slot. */
function judge<T extends LaunchCurveReading | LaunchPoolReading>(
  given: T | null, atMs: unknown, launch: Created | undefined, since: number | undefined,
  match: (reading: Untrusted<T>, launch: Created) => { readonly mint: boolean; readonly account: boolean; readonly wellFormed: boolean },
): Judged<T> {
  if (given === null || given === undefined) return { verdict: "absent" };
  if (launch === undefined || since === undefined) return { verdict: "unrecorded" };
  const reading = copyOf(given);
  if (reading === undefined) return { verdict: "malformed" };
  const { mint, account, wellFormed } = match(reading, launch);
  if (reading.network !== launch.network) return { verdict: "wrong-network" };
  if (!mint) return { verdict: "wrong-mint" };
  if (!account) return { verdict: "wrong-account" };
  if ((reading.synthetic === true) !== (launch.synthetic === true)) return { verdict: "wrong-origin" };
  if (!wellFormed || !isSlot(reading.slot)) return { verdict: "malformed" };
  if (reading.commitment !== "finalized") return { verdict: "not-finalized" };
  let age = Number.NaN;
  try {
    if (typeof atMs === "number") age = atMs - Date.parse(timestamp(reading.observedAt));
  } catch { /* Not a date-time, so the age stays unknown. */ }
  if (!(age >= 0)) return { verdict: "age-unknown" }; // Also when the reading is dated after `atMs`.
  if (age > LAUNCH_READING_MAX_AGE_MS) return { verdict: "stale" };
  return reading.slot < since ? { verdict: "before-record" } : { verdict: "current", reading: reading as T };
}

const marketOf = (kind: LaunchMarket["kind"], { programId, address }: LaunchVenueAddress, slot: number, observedAt: string): LaunchMarket =>
  ({ kind, programId, address, slot, observedAt });
const undecided = (reason: string): Decision => ({ phase: "unknown", market: null, slot: null, reason });

function decide(launch: Created, curve: Judged<LaunchCurveReading>, pool: Judged<LaunchPoolReading>): Decision {
  const { migration, curveTrading, postGraduationTrading: after } = launch;
  if (migration !== null && after.status === "seen-open") {
    const graduated = (market: LaunchMarket | null, reason: string) => ({ phase: "graduated", market, slot: after.slot, reason }) as const;
    if (pool.reading === undefined) return graduated(null, "the pool is not known to be open now: " + READING_TEXTS[pool.verdict]);
    const { swapsEnabled, slot, observedAt } = pool.reading;
    if (swapsEnabled === true) {
      return graduated(marketOf("pool", migration.successor, slot, observedAt), "the pool accepts swaps at slot " + slot);
    }
    return graduated(null, (swapsEnabled === false ? "the pool does not accept swaps" : "whether the pool accepts swaps is not known") +
      " at slot " + slot);
  }
  if (migration !== null) {
    return { phase: "migrating", market: null, slot: migration.slot, reason: "the curve has migrated, and its pool is not recorded" };
  }
  if (curveTrading.status === "closed") {
    return { phase: "curve-complete", market: null, slot: curveTrading.slot, reason: "the completion of the curve is recorded" };
  }

  if (curve.reading === undefined) return undecided("the curve is not known to be open now: " + READING_TEXTS[curve.verdict]);
  const { raised, target, open, slot, observedAt } = curve.reading;
  if (raised >= target) return { phase: "curve-complete", market: null, slot, reason: "the curve is at its target at slot " + slot };
  if (open !== true) {
    return undecided(open === false ? "the curve is closed below its target, and no recorded event says why"
      : "the reading does not say whether the curve takes trades");
  }
  const market = marketOf("curve", launch.curve, slot, observedAt);
  return { phase: "on-curve", market, slot, reason: "the curve is open below its target at slot " + slot };
}

/** See the top of this file for the rules. */
export function viewLaunchPhase({ status: given, curve: givenCurve, pool: givenPool, atMs }: LaunchPhaseRequest): LaunchPhaseView {
  const status = copyOf(given);
  const { launchId, state, mint, curveTrading, synthetic } = status ?? {};
  const network = (["devnet", "localnet"] as const).find(known => known === status?.network);
  const named = isText(launchId) && network !== undefined;
  const launch = named && status !== undefined && isCreated(status) ? status : undefined;
  const migration = launch?.migration ?? undefined;

  let curve = judge(givenCurve, atMs, launch, migration?.slot ?? launch?.curveTrading.slot ?? launch?.createdSlot, (reading, recorded) => ({
    mint: reading.mint === recorded.mint, account: isSame(reading.curve, recorded.curve),
    wellFormed: isUnits(reading.raised, 0n) && isUnits(reading.target, 1n) && isFlag(reading.open),
  }));
  const closed = migration !== undefined || launch?.curveTrading.status === "closed";
  if (closed && curve.reading?.open === true) curve = { verdict: "contradicts-record" };
  // Before a migration is recorded, nothing says which pool would be the successor.
  const pool = judge(givenPool, atMs, launch, migration && (launch?.postGraduationTrading.slot ?? migration.slot), (reading, recorded) => {
    const pair = elements(reading.mints) ?? [];
    return {
      mint: pair.length === 2 && pair.includes(recorded.mint) && pair.includes(migration?.quoteMint),
      account: migration !== undefined && isSame(reading.pool, migration.successor), wellFormed: isFlag(reading.swapsEnabled),
    };
  });

  let decision = undecided("the status of the launch is malformed");
  if (named && REVIEWED.includes(state)) {
    decision = { phase: "review", market: null, slot: null, reason: "the launch is " + String(state) + " and has to be reviewed" };
  } else if (launch !== undefined) decision = decide(launch, curve, pool);
  // The lifecycle gives the reason why it reads no creation there, such as a disputed log.
  else if (named && mint === null && isTrading(curveTrading) && isText(curveTrading.reason)) decision = undecided(curveTrading.reason);
  return {
    ...decision, launchId: named ? launchId : null, network: named ? network : null, mint: launch?.mint ?? null,
    readings: { curve: curve.verdict, pool: pool.verdict }, ...(synthetic === true ? { synthetic } : {}),
  };
}
