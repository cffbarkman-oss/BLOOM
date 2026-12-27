/**
 * Telemetry over the outcomes of a failover reader: per-endpoint attempts, failure kinds, hedges,
 * the newest accepted context slot per commitment, and a redaction check of every record.
 *
 * Pure and synchronous: no network, no file system, no clock. It only reads the outcomes it is
 * given, and its result never repeats a string that failed the redaction check.
 *
 * Redaction: the reader promises that an observation or failure carries only an endpoint position
 * and a host, never the URL or provider text. A record is clean when it has exactly its documented
 * fields, each of the documented type, and a bare host. A bare host is a lower-case DNS name, an IPv4
 * address or a bracketed IPv6 address. A port from 1 to 65535 may follow. Anything else in a host flags
 * the record, such as a path, a query string, a fragment, a user part, an equals sign, an ampersand or
 * a percent sign. A record that throws while it is read is flagged too, and what it threw is dropped.
 * A flagged record is reported by position only. It is left out of every count, so the counts hold only
 * records that kept the contract. A token inside a host label looks like a host name, so endpoints must
 * not carry one.
 *
 * The commitment is the one other string a summary repeats, and the reader takes it from the caller's
 * params. It must be a plain name, or it is flagged and its slot is not tracked.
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

/**
 * The newest slot that accepted (`observed`) reads reported for a commitment. The reader copies a
 * read's slot from its answers, so a read with a flagged observation contributes no slot.
 */
export interface FailoverSlotSummary {
  commitment: string;
  slot: number;
}

/** Where a record that broke the redaction contract sits. Never carries the record's values. */
export interface FailoverFlaggedRecord {
  /** Position of the read in the summarized list. */
  read: number;
  /** `commitment` is the read's own commitment, when that is not a plain name. */
  record: "commitment" | "observation" | "failure";
  /** Position of the record in that read's `observations` or `failures`; 0 for its commitment. */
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
  /** Records that broke the redaction contract, in input order; a read's commitment comes first. */
  flagged: FailoverFlaggedRecord[];
  /** True when no record was flagged. */
  redactionClean: boolean;
}

const OBSERVATION_FIELDS: readonly string[] = ["endpoint", "host", "slot"];
const FAILURE_FIELDS: readonly string[] = ["endpoint", "host", "kind", "code", "status", "slot"];

// Shape of the WHATWG URL `host` of an http(s) URL. The groups are the text inside IPv6 brackets, a
// name or IPv4 address, and a port. Each group has its own check below.
const HOST_PARTS = /^(?:\[([0-9a-f:.]{2,45})\]|([a-z0-9._-]{1,254}))(?::([1-9][0-9]{0,4}))?$/u;
const MAX_PORT = 65_535;
const MAX_DNS_NAME = 253;
const IPV4 = /^(?:25[0-5]|2[0-4][0-9]|1[0-9]{2}|[1-9]?[0-9])(?:\.(?:25[0-5]|2[0-4][0-9]|1[0-9]{2}|[1-9]?[0-9])){3}$/u;
const IPV6_GROUP = /^[0-9a-f]{1,4}$/u;
// Private networks use underscores in names. The URL parser keeps them.
const DNS_LABEL = /^[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?$/u;
// The URL parser reads any name with a numeric last label as IPv4 text.
const NUMERIC_LABEL = /^(?:[0-9]+|0x[0-9a-f]*)$/u;
// `processed`, `confirmed`, `finalized` and the older Solana names fit. Digits and punctuation, which
// a URL or an API key needs, do not.
const COMMITMENT_NAME = /^[A-Za-z_]{1,16}$/u;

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

/** A label has 1 to 63 characters. A name has at most 253. One closing root dot is extra. */
function isDnsName(text: string): boolean {
  const name = text.endsWith(".") ? text.slice(0, -1) : text;
  const labels = name.split(".");
  return name.length <= MAX_DNS_NAME && labels.every((label) => DNS_LABEL.test(label)) && !NUMERIC_LABEL.test(labels.at(-1)!);
}

/** Eight groups, or fewer around one `::`. The last two groups may be written as an IPv4 address. */
function isIpv6(text: string): boolean {
  const tailAt = text.lastIndexOf(":") + 1;
  const tail = text.slice(tailAt);
  if (tail.includes(".") && !IPV4.test(tail)) return false;
  const halves = (tail.includes(".") ? text.slice(0, tailAt) + "0:0" : text).split("::");
  const groups = halves.flatMap((half) => (half === "" ? [] : half.split(":")));
  if (!groups.every((group) => IPV6_GROUP.test(group))) return false;
  return halves.length === 1 ? groups.length === 8 : halves.length === 2 && groups.length < 8;
}

function isBareHost(host: string): boolean {
  const parts = HOST_PARTS.exec(host);
  if (parts === null) return false;
  const [, ipv6, name, port] = parts;
  if (port !== undefined && Number(port) > MAX_PORT) return false;
  if (ipv6 !== undefined) return isIpv6(ipv6);
  return name !== undefined && (IPV4.test(name) || isDnsName(name));
}

function checkHost(host: unknown): host is string | null {
  return host === null || (typeof host === "string" && isBareHost(host));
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

/** Runs a check over a value that may throw when read. What it threw may hold a URL, so it is dropped. */
function quietly<T>(check: () => T | null): T | null {
  try {
    return check();
  } catch {
    return null;
  }
}

/** What the summary needs from one read. It is copied out once, so later steps see checked values. */
interface CheckedRead {
  status: FailoverRead["status"];
  commitment: string;
  hedged: boolean;
  /** The accepted slot of an observed read, else null. */
  slot: number | null;
  observations: unknown[];
  failures: unknown[];
}

/** Every position of a list, holes included: a hole reads as undefined, which no record check accepts. */
const entries = (list: readonly unknown[]): unknown[] => Array.from({ length: list.length }, (_, at) => list[at]);

function inspectRead(read: unknown): CheckedRead | null {
  if (!isPlainRecord(read)) return null;
  const { status, commitment, hedged, observations, failures } = read;
  if (status !== "observed" && status !== "inconsistent" && status !== "unavailable") return null;
  if (typeof commitment !== "string" || typeof hedged !== "boolean") return null;
  if (!Array.isArray(observations) || !Array.isArray(failures)) return null;
  const slot = status === "observed" ? read.slot : null;
  if (!(slot === null || isSlot(slot))) return null;
  return { status, commitment, hedged, slot, observations: entries(observations), failures: entries(failures) };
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
 * So does a hole in the list or a value that throws when read. No summary exists then, so a malformed
 * slot never replaces an accepted one. A record that breaks the redaction contract does not throw; it
 * is flagged and not counted.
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

  for (let readAt = 0; readAt < reads.length; readAt += 1) {
    const read = quietly(() => inspectRead(reads[readAt]));
    if (read === null) throw new TypeError("read " + readAt + " is not a failover read outcome");
    summary.reads += 1;
    summary[read.status] += 1;
    if (read.hedged) summary.hedged += 1;
    const named = COMMITMENT_NAME.test(read.commitment);
    if (!named) flagged.push({ read: readAt, record: "commitment", at: 0 });

    const answered = read.observations.map((record, at) => {
      const clean = quietly(() => inspectObservation(record));
      if (clean === null) flagged.push({ read: readAt, record: "observation", at });
      else count(clean, "answers");
      return clean;
    });
    // Failure positions below the winner, plus every flagged failure, since its position is unknown.
    let below = 0;
    const winner = read.status === "observed" && read.hedged && answered.length === 1 ? answered[0] ?? null : null;
    read.failures.forEach((record, at) => {
      const clean = quietly(() => inspectFailure(record, failureKinds));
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

    if (named && read.slot !== null && !answered.includes(null)) {
      const previous = highest[read.commitment];
      if (previous === undefined || read.slot > previous) highest[read.commitment] = read.slot;
    }
  }

  const endpoints = Object.values(tally)
    .sort((left, right) => left.endpoint - right.endpoint)
    .map(({ endpoint, host, mixed, attempts, answers, failures }) => ({ endpoint, host: mixed ? null : host, attempts, answers, failures }));
  const highestSlots = Object.keys(highest)
    .sort((left, right) => (left < right ? -1 : left > right ? 1 : 0))
    .map((commitment) => ({ commitment, slot: highest[commitment]! }));
  return { ...summary, endpoints, failureKinds, highestSlots, flagged, redactionClean: flagged.length === 0 };
}
