/**
 * Telemetry over the outcomes of a failover reader: per-endpoint attempts, failure kinds, hedges,
 * the newest accepted context slot per commitment, and a redaction check of every record.
 *
 * Pure and synchronous: no network, no file system, no clock. It only reads the outcomes it is
 * given, and its result never repeats a string that failed the redaction check.
 *
 * Redaction: the reader promises that an observation or failure carries only an endpoint position
 * and a host, never the URL or provider text. A record is clean when it has exactly its documented
 * fields, each of the documented type, and a bare host. A bare host is a lower-case name or IPv4
 * address, or a bracketed IPv6 address, and maybe a port. Anything else in a host flags the record,
 * such as a path, a query string, a fragment, a user part, an equals sign, an ampersand or a percent
 * sign. A flagged record is reported by position only. It is left out of every count, so the counts
 * hold only records that kept the contract. A token inside a host label looks like a host name, so
 * endpoints must not carry one.
 */

import type { FailoverFailureKind, FailoverRead } from "./failover.js";

/** Counts for one endpoint position across the summarized reads. */
export interface FailoverEndpointSummary {
  /** Position of the endpoint in the configured list. */
  endpoint: number;
  /** The host every clean record at this position reported; null when they disagree. */
  host: string | null;
  /**
   * Attempts that ended with a record: `answers` plus `failures`. An attempt cancelled because its
   * read had already settled (a hedge loser, say) leaves no record and is not counted.
   */
  attempts: number;
  /** Answers that passed the slot check. An inconsistent cross-check records two of them. */
  answers: number;
  failures: number;
}

/** The newest slot that accepted (`observed`) reads reported for a commitment. */
export interface FailoverSlotSummary {
  commitment: string;
  slot: number;
}

/** Where a record that broke the redaction contract sits. Never carries the record's values. */
export interface FailoverFlaggedRecord {
  /** Position of the read in the summarized list. */
  read: number;
  record: "observation" | "failure";
  /** Position of the record in that read's `observations` or `failures`. */
  at: number;
}

export interface FailoverSummary {
  reads: number;
  observed: number;
  inconsistent: number;
  unavailable: number;
  /** Reads that sent the hedge request. */
  hedged: number;
  /**
   * Hedged reads won by an attempt that overtook an earlier, still running one. Only a hedge makes
   * that possible. Without one, an endpoint is tried only after each earlier one has failed. A hedged
   * read is not counted when every earlier attempt failed before the answer. Its records cannot show
   * if the hedge or a failover sent the answering request.
   */
  hedgeWins: number;
  /** A row for each endpoint position that has a clean record, in order. */
  endpoints: FailoverEndpointSummary[];
  /** Clean failures by kind; every kind is present, zero included. */
  failureKinds: Record<FailoverFailureKind, number>;
  /** Newest accepted slot for each commitment, in code-unit order. */
  highestSlots: FailoverSlotSummary[];
  /** Records that broke the redaction contract, in input order. */
  flagged: FailoverFlaggedRecord[];
  /** True when no record was flagged. */
  redactionClean: boolean;
}

const OBSERVATION_FIELDS: readonly string[] = ["endpoint", "host", "slot"];
const FAILURE_FIELDS: readonly string[] = ["endpoint", "host", "kind", "code", "status", "slot"];

// Shape of the WHATWG URL `host` of an http(s) URL: a lower-case name or IPv4 address, or a
// bracketed IPv6 address, and maybe a port. Never a path, query or user part.
const BARE_HOST = /^(?:[a-z0-9._-]{1,253}|\[[0-9a-f:.]{2,45}\])(?::[0-9]{1,5})?$/u;

const isSlot = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Every own key, symbol or hidden, is allowed, and each required key is present. */
function checkFields(record: Record<string, unknown>, allowed: readonly string[], optional: string | null): boolean {
  const keys = Reflect.ownKeys(record);
  if (!keys.every((key) => typeof key === "string" && allowed.includes(key))) return false;
  for (const key of allowed) {
    if (key !== optional && !Object.hasOwn(record, key)) return false;
  }
  return true;
}

function checkHost(host: unknown): host is string | null {
  return host === null || (typeof host === "string" && BARE_HOST.test(host));
}

type CleanRecord = { endpoint: number; host: string | null };

function inspectObservation(record: unknown): CleanRecord | null {
  if (!isPlainRecord(record) || !checkFields(record, OBSERVATION_FIELDS, null)) return null;
  const { endpoint, host, slot } = record;
  if (!isSlot(endpoint) || !checkHost(host) || !(slot === null || isSlot(slot))) return null;
  return { endpoint, host };
}

function inspectFailure(record: unknown, kinds: Record<FailoverFailureKind, number>): (CleanRecord & { kind: FailoverFailureKind }) | null {
  if (!isPlainRecord(record) || !checkFields(record, FAILURE_FIELDS, "slot")) return null;
  const { endpoint, host, kind, code, status, slot } = record;
  if (!isSlot(endpoint) || !checkHost(host)) return null;
  if (typeof kind !== "string" || !Object.hasOwn(kinds, kind)) return null;
  if (typeof code !== "number" || !Number.isSafeInteger(code)) return null;
  if (!(status === null || (typeof status === "number" && Number.isSafeInteger(status)))) return null;
  if (Object.hasOwn(record, "slot") && !isSlot(slot)) return null;
  return { endpoint, host, kind: kind as FailoverFailureKind };
}

/** Refuses a value that is not a failover read outcome. The message names only its position. */
function checkRead(read: unknown, at: number): FailoverRead {
  const fail = () => new TypeError("read " + at + " is not a failover read outcome");
  if (!isPlainRecord(read)) throw fail();
  const { status, commitment, hedged, observations, failures } = read;
  if (status !== "observed" && status !== "inconsistent" && status !== "unavailable") throw fail();
  if (typeof commitment !== "string" || typeof hedged !== "boolean") throw fail();
  if (!Array.isArray(observations) || !Array.isArray(failures)) throw fail();
  if (status === "observed" && !(read.slot === null || isSlot(read.slot))) throw fail();
  return read as unknown as FailoverRead;
}

/** One endpoint's running counts; `mixed` notes that its records reported more than one host. */
type EndpointTally = FailoverEndpointSummary & { mixed: boolean };

/**
 * Summarize failover read outcomes, normally every read one reader returned. Endpoint positions
 * refer to that reader's configured list.
 *
 * Fails closed: a value that is not a read outcome (a missing or unknown `status`, a non-string
 * `commitment`, a non-boolean `hedged`, non-array `observations` or `failures`, or an `observed`
 * slot that is not a non-negative safe integer) throws a `TypeError` that names only its position.
 * A record that breaks the redaction contract does not throw; it is flagged and not counted.
 */
export function summarizeFailoverObservations(reads: readonly FailoverRead[]): FailoverSummary {
  if (!Array.isArray(reads)) throw new TypeError("reads must be an array");
  const failureKinds: Record<FailoverFailureKind, number> = {
    "timeout": 0,
    "transport failure": 0,
    "HTTP failure": 0,
    "non-JSON response": 0,
    "invalid response": 0,
    "RPC error": 0,
    "stale slot": 0,
  };
  const tally = Object.create(null) as Record<string, EndpointTally>;
  const highest = Object.create(null) as Record<string, number>;
  const flagged: FailoverFlaggedRecord[] = [];
  const summary = { reads: 0, observed: 0, inconsistent: 0, unavailable: 0, hedged: 0, hedgeWins: 0 };

  const count = (clean: CleanRecord, field: "answers" | "failures") => {
    const key = String(clean.endpoint);
    const row = tally[key] ?? { endpoint: clean.endpoint, host: clean.host, mixed: false, attempts: 0, answers: 0, failures: 0 };
    tally[key] = row;
    if (row.host !== clean.host) row.mixed = true;
    row.attempts += 1;
    row[field] += 1;
  };

  reads.forEach((value, readAt) => {
    const read = checkRead(value, readAt);
    summary.reads += 1;
    summary[read.status] += 1;
    if (read.hedged) summary.hedged += 1;

    const answered = read.observations.map((record, at) => {
      const clean = inspectObservation(record);
      if (clean === null) flagged.push({ read: readAt, record: "observation", at });
      else count(clean, "answers");
      return clean;
    });
    // Failure positions below the winner, plus every flagged failure, since its position is unknown.
    let below = 0;
    const winner = read.status === "observed" && read.hedged && answered.length === 1 ? answered[0] ?? null : null;
    read.failures.forEach((record, at) => {
      const clean = inspectFailure(record, failureKinds);
      if (clean === null) {
        flagged.push({ read: readAt, record: "failure", at });
        below += 1;
        return;
      }
      count(clean, "failures");
      failureKinds[clean.kind] += 1;
      if (winner !== null && clean.endpoint < winner.endpoint) below += 1;
    });
    // Each position is attempted at most once per read, so a position below the winner with no
    // record was still in flight when the winner answered.
    if (winner !== null && below < winner.endpoint) summary.hedgeWins += 1;

    if (read.status === "observed" && read.slot !== null) {
      const previous = highest[read.commitment];
      if (previous === undefined || read.slot > previous) highest[read.commitment] = read.slot;
    }
  });

  const endpoints = Object.values(tally)
    .sort((left, right) => left.endpoint - right.endpoint)
    .map(({ endpoint, host, mixed, attempts, answers, failures }) => ({ endpoint, host: mixed ? null : host, attempts, answers, failures }));
  const highestSlots = Object.keys(highest)
    .sort((left, right) => (left < right ? -1 : left > right ? 1 : 0))
    .map((commitment) => ({ commitment, slot: highest[commitment]! }));
  return { ...summary, endpoints, failureKinds, highestSlots, flagged, redactionClean: flagged.length === 0 };
}
