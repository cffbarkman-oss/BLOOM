/**
 * Newly launched devnet tokens and the stage each one has reached: the live form of `GET /launchpad/discovery`.
 *
 * The plain JSON of that route holds synthetic replay data only. A host with a live source serves this form when a
 * client asks for it by name:
 *
 *   GET /launchpad/discovery?mode=demo&commitment=confirmed      Accept: application/vnd.bark.live-launches+json
 *   ...&group=near-graduation&limit=20                           only tokens that are about to graduate
 *   ...&cursor=<nextCursor>                                      the next page
 *
 * It is the same route, so the same key, `launchpad:read` grant, rate limit and query fields apply. The host does
 * those checks and reads the Accept header, then calls the function that `createLaunchFeed` returns. The host also
 * injects the data (LaunchFeedSource). Nothing here has a clock, a network or a store.
 *
 * Without `sort`, the newest launch comes first, and launches without a known time come last. A cursor names a
 * place in that order, not a row or an offset. So tokens that share a time are never repeated or skipped, also when
 * other tokens are launched or removed between two pages. Only a token whose own sort value changes can move.
 *
 * `status` is the one word to show. It is "live" only if nothing is in doubt:
 *
 *   live          fresh, and the evidence says that it is complete
 *   partial       fresh, but something is or may be missing
 *   stale         the last good facts; `staleReasons` says why they may be outdated
 *   unknown       nobody has observed it yet
 *   unavailable   it could not be read
 *
 * The status of the answer speaks for the list, the one of a row for that token. A row is never better than its source.
 */

import { mapRequestError, type ApiError, type RequestFailureCode } from "./http.js";
import type { LaunchpadCoverage, LaunchpadEvidence, LaunchpadMode } from "./launchpad.js";
import { clampLimit, decodeCursor, encodeCursor, LAUNCHPAD_DISCOVERY_CURSOR_SCOPE } from "./pagination.js";
import type { RouteMatch } from "./routes.js";
import { mapEvidence, unavailableEvidence, unknownEvidence } from "./views/r1/common.js";
import { commitmentValues, launchStages, type DiscoveryFactRow, type R1Commitment } from "./views/r1/discovery.js";
import { launchpadEvidence, launchpadWire, mode as modeSchema } from "./wire-launchpad.js";
import { array, choices, literal, obj, str, union, type WireSchema } from "./wire-schema.js";

export const LIVE_LAUNCHES_TYPE = "application/vnd.bark.live-launches+json";

/** There is no way to name mainnet. */
export const LAUNCH_FEED_NETWORKS = ["solana-devnet", "solana-localnet"] as const;
export type LaunchFeedNetwork = typeof LAUNCH_FEED_NETWORKS[number];

export const LAUNCH_FEED_STATUSES = ["live", "partial", "stale", "unknown", "unavailable"] as const;
export type LaunchFeedStatus = typeof LAUNCH_FEED_STATUSES[number];

/** - `feed-stale`: the source says that it lost touch with the network.
 * - `expired`: its last confirmation is older than its `maxAgeSeconds`.
 * - `clock-mismatch`: the confirmation is from the future, so its age is unknown. */
export const LAUNCH_FEED_STALE_REASONS = ["feed-stale", "expired", "clock-mismatch"] as const;
export type LaunchFeedStaleReason = typeof LAUNCH_FEED_STALE_REASONS[number];

export const LAUNCH_FEED_GROUPS = ["new", "near-graduation", "graduated", "unknown"] as const;
export type LaunchFeedGroup = typeof LAUNCH_FEED_GROUPS[number];

/** The facts of the plain JSON row and the launch time. Each one carries its own source, time and coverage. */
export interface LaunchFacts extends Readonly<DiscoveryFactRow["facts"]> {
  /** When the token was launched, in UTC as ISO 8601. */
  readonly launchedAt: LaunchpadEvidence<string>;
}

/** One launch as the source knows it: a plain object. Each field is read once. */
export interface LaunchRecord {
  readonly id: string;
  readonly synthetic?: false;
  /** Must be the requested one. A finalized page never shows what is only confirmed. */
  readonly commitment: R1Commitment;
  /** Only "public" is shown. The other two leave no trace in the answer. A missing or other value is not
   * shown either, but then the list says that it is partial. */
  readonly publication: "public" | "private" | "removed";
  /** What was observed, not what a user claims. A fact that is left out is unknown. `tokenId` is required: without
   * it nobody can tell the network. Its `chain` is "solana-devnet", "solana-localnet", "solana-testnet",
   * "solana-mainnet" or "bsc-mainnet". Any other name, such as "solana-unverified" or "solana:devnet", tells no
   * network either: a public launch with one is not shown, and the list says that it is partial.
   * Give each token once: if two records name one token, neither is shown. */
  readonly facts: Partial<LaunchFacts>;
}

export interface LaunchReading {
  /** Always false. A source that replays fixtures is never served as live. */
  readonly synthetic: false;
  /** What the source says of itself. Its age is checked here as well. */
  readonly status: "live" | "stale";
  /** All launches it knows, in any order, and at most MAX_LAUNCH_RECORDS. `observedAt` is when it last confirmed
   * the list, even if nothing changed. If it checks the launches one by one, that is the oldest check. */
  readonly launches: LaunchpadEvidence<readonly LaunchRecord[]>;
}

export interface LaunchFeedSource {
  readonly network: LaunchFeedNetwork;
  /** Without a newer confirmation, the list turns stale after this many whole seconds. */
  readonly maxAgeSeconds: number;
  /** Called for each request, so it must be cheap and local. If it throws, the answer says "unavailable".
   * The feed remembers nothing, so the source itself must never go back to an older list. */
  read(commitment: R1Commitment): LaunchReading | Promise<LaunchReading>;
}

export interface LaunchFeedItem {
  readonly synthetic: false;
  readonly id: string;
  readonly commitment: R1Commitment;
  readonly status: LaunchFeedStatus;
  readonly facts: LaunchFacts;
  /** Follows from the stage alone. "new" names a group. It does not say how old the token is. */
  readonly interpretation: { readonly group: LaunchFeedGroup };
}

export interface LaunchFeedPage {
  readonly items: readonly LaunchFeedItem[];
  readonly nextCursor?: string;
}

/** The envelope of the plain JSON with the labels of live data. */
export interface LaunchFeedBody {
  /** The mode of the account that asked. It does not choose the data. */
  readonly mode: LaunchpadMode;
  readonly synthetic: false;
  readonly network: LaunchFeedNetwork;
  readonly commitment: R1Commitment;
  readonly status: LaunchFeedStatus;
  /** Empty unless the status is "stale". */
  readonly staleReasons: readonly LaunchFeedStaleReason[];
  /** The clock of the server for this answer. */
  readonly asOf: string;
  /** "observed" coverage means that no launch is known to be missing from the list, over all its pages. */
  readonly evidence: LaunchpadEvidence<LaunchFeedPage>;
}

export interface LaunchFeedReply {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  /** An error exactly when the status is not 200. */
  readonly body: LaunchFeedBody | ApiError & { readonly mode?: LaunchpadMode };
}

const address = obj({ chain: choices(...LAUNCH_FEED_NETWORKS), address: str });
const fact = launchpadEvidence;
const [unknownList, unavailableList, observedList] = launchpadEvidence(obj({
  items: array(obj({
    synthetic: literal(false), id: str, commitment: choices(...commitmentValues), status: choices(...LAUNCH_FEED_STATUSES),
    facts: obj({ stage: fact(choices(...launchStages)), tokenId: fact(address), launchedAt: fact(str), curveId: fact(str),
      curveProgramId: fact(str), poolId: fact(address), poolProgramId: fact(str), migrationTime: fact(str), lastObservedActivity: fact(str) }),
    interpretation: obj({ group: choices(...LAUNCH_FEED_GROUPS) }),
  })),
  nextCursor: str,
}, ["nextCursor"])).oneOf!;
const answer = (status: WireSchema, evidence: WireSchema) => obj({ mode: modeSchema, synthetic: literal(false),
  network: choices(...LAUNCH_FEED_NETWORKS), commitment: choices(...commitmentValues), status,
  staleReasons: array(choices(...LAUNCH_FEED_STALE_REASONS)), asOf: str, evidence });
/** The wire shape of `LaunchFeedBody`. It is not in `WIRE_SCHEMAS`: those and the OpenAPI document describe the
 * plain JSON of each route. */
export const LIVE_LAUNCHES_SCHEMA: WireSchema = union(answer(choices("live", "partial", "stale"), observedList!),
  answer(literal("unknown"), unknownList!), answer(literal("unavailable"), unavailableList!));

const headers = (type: string) => ({ "content-type": type, "cache-control": "no-store" });

/** The most records that a source may hand over. One with more gives its newest, with "truncated" coverage. */
export const MAX_LAUNCH_RECORDS = 5_000;
/** Two clocks may differ by this much before a confirmation from the future counts as a contradiction. */
const CLOCK_TOLERANCE_SECONDS = 5;
/** Validators vote on the block time, so it can run further ahead. */
const BLOCK_TIME_TOLERANCE_SECONDS = 60;
/** Bounds a cursor as well: the longest id fits one in every spelling. */
const MAX_TEXT_LENGTH = 256;
const LONE_SURROGATE = /[\uD800-\uDFFF]/u;
const SOLANA_ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/u;
const NOT_LAUNCHED: readonly string[] = ["draft", "validated", "funding"] satisfies typeof launchStages[number][];
/** The names that tell a network. A token of another one in this list is certainly not on the network of the feed. */
const KNOWN_CHAINS: readonly string[] = [...LAUNCH_FEED_NETWORKS, "solana-testnet", "solana-mainnet", "bsc-mainnet"];
/** The same groups as in the plain JSON. A stage that is not named here is in "unknown". */
const GROUP_OF: Readonly<Record<string, LaunchFeedGroup | undefined>> = {
  published: "new", "curve-trading": "new", "graduation-pending": "near-graduation", migrating: "near-graduation", graduated: "graduated",
} satisfies Partial<Record<typeof launchStages[number], LaunchFeedGroup>>;

function isText(value: unknown): value is string {
  return typeof value === "string" && value.length <= MAX_TEXT_LENGTH && value.trim() !== "" && !LONE_SURROGATE.test(value);
}

/** Milliseconds since the epoch, or null unless it is a real UTC time in ISO 8601. */
function timeOf(value: unknown): number | null {
  if (typeof value !== "string") return null;
  const day = /^\d{4}-\d{2}-(\d{2})T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/u.exec(value)?.[1];
  const time = Date.parse(value);
  // An impossible date such as 30 February parses as another day.
  return new Date(time).getUTCDate() === Number(day) ? time : null;
}

/** A place in the order. Without a time it is behind all places with one. */
interface Place { readonly at: number | null; readonly id: string }
function compare(a: Place, b: Place): number {
  if (a.at !== b.at) return a.at === null ? 1 : b.at === null ? -1 : b.at - a.at;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/** Exactly the query that the route declares. Null for anything else. */
const DECLARED = launchpadWire[LAUNCHPAD_DISCOVERY_CURSOR_SCOPE]!.query!;
function readQuery(params: URLSearchParams) {
  const fits = Object.entries(DECLARED).every(([name, { schema, required }]) => {
    const given = params.getAll(name);
    const allowed = (schema.items ?? schema).enum;
    return (given.length > 0 || required !== true) && (given.length < 2 || schema.type === "array") &&
      (allowed === undefined || given.every(value => allowed.includes(value)));
  });
  const limit = params.get("limit");
  const chain = params.get("chain");
  const programIds = params.getAll("programId");
  if (!fits || [...params.keys()].some(name => !Object.hasOwn(DECLARED, name)) || chain?.trim() === "" ||
      programIds.some(id => id.trim() === "") ||
      (limit !== null && (!/^[0-9]+$/u.test(limit) || !Number.isSafeInteger(Number(limit))))) return null;
  return { mode: params.get("mode") as LaunchpadMode, commitment: params.get("commitment") as R1Commitment,
    sort: params.get("sort") ?? "launchedAt", groups: params.getAll("group"), programIds, chain,
    limit: clampLimit(limit === null ? undefined : Number(limit)), cursor: params.get("cursor") };
}
type Query = NonNullable<ReturnType<typeof readQuery>>;

/** What each fact may hold. Null refuses the value. `latest` is the last time that is not in the future. */
function acceptors(network: LaunchFeedNetwork, latest: number) {
  const text = (value: unknown) => isText(value) ? value : null;
  const time = (value: unknown) => (timeOf(value) ?? Infinity) > latest ? null : value as string;
  const place = (value: unknown) => {
    const { chain, address } = { ...value as Partial<Record<"chain" | "address", unknown>> };
    return isText(chain) && isText(address) && (chain !== network || SOLANA_ADDRESS.test(address)) ? { chain, address } : null;
  };
  return {
    stage: (value: unknown) => launchStages.find(stage => stage === value) ?? null,
    // Another chain gets through here, because `readRecord` has to tell it from an unknown one.
    tokenId: place, launchedAt: time, curveId: text, curveProgramId: text,
    // A pool on another chain contradicts the network that this answer names.
    poolId: (value: unknown) => { const found = place(value); return found?.chain === network ? found : null; },
    poolProgramId: text, migrationTime: time, lastObservedActivity: time,
  } satisfies { [Name in keyof LaunchFacts]: (value: unknown) => LaunchFacts[Name]["value"] };
}

type FactReader = <Name extends keyof LaunchFacts>(name: Name) => LaunchFacts[Name];
/** Reads a fact when it is first asked for, and only once. Most launches are not on the page, so most facts are
 * never needed. One bad value costs only its own fact. */
function factReader(given: Readonly<Record<string, unknown>>, accept: ReturnType<typeof acceptors>, latest: number): FactReader {
  const read = (name: keyof LaunchFacts): LaunchpadEvidence<unknown> => {
    const from = given[name];
    if (from === undefined) return unknownEvidence();
    try {
      const evidence = mapEvidence<unknown, unknown>({ ...from } as LaunchpadEvidence<unknown>, accept[name]);
      return evidence.state === "observed" && (evidence.value === null || Date.parse(evidence.observedAt) > latest)
        ? unavailableEvidence(evidence) : evidence;
    } catch { return unavailableEvidence(unknownEvidence()); }
  };
  const known: Partial<Record<keyof LaunchFacts, LaunchpadEvidence<unknown>>> = {};
  return <Name extends keyof LaunchFacts>(name: Name) => (known[name] ??= read(name)) as LaunchFacts[Name];
}

interface Launch extends Place {
  readonly group: LaunchFeedGroup;
  readonly fact: FactReader;
}

const isWhole = (evidence: LaunchpadEvidence<unknown>) => evidence.state === "observed" && evidence.coverage === "observed";

/** `best` is what the source as a whole allows. */
function statusOf(fact: FactReader, best: LaunchFeedStatus): LaunchFeedStatus {
  const stage = fact("stage");
  if (stage.state !== "observed") return stage.state;
  // A graduated token has a pool and a migration. Without them the graduation is only half known.
  const needed = ["stage", "tokenId", "launchedAt", ...(stage.value === "graduated" ? ["poolId", "migrationTime"] as const : [])] as const;
  return best === "live" && !needed.every(name => isWhole(fact(name))) ? "partial" : best;
}

/** Whether a launch passes the filters. Null when a fact is missing that decides it. */
function passes({ group, fact }: Launch, { groups, programIds }: Query): boolean | null {
  const inGroup = groups.length === 0 || groups.includes(group) ? true : group === "unknown" ? null : false;
  if (inGroup === false || programIds.length === 0) return inGroup;
  const curve = fact("curveProgramId"), pool = fact("poolProgramId");
  if ([curve, pool].some(({ value }) => value !== null && programIds.includes(value))) return inGroup;
  // Before graduation there is only the program of the curve.
  const deciding = group === "new" || group === "near-graduation" ? [curve] : [curve, pool];
  return deciding.every(({ state }) => state === "observed") ? false : null;
}

/** The sort value of a launch. The sort by project ID has none, so the ID alone decides. */
function sortTime(fact: FactReader, sort: string): number | null {
  const stage = fact("stage");
  const text = sort === "stageObservedAt" ? (stage.state === "observed" ? stage.observedAt : null)
    : sort === "launchedAt" || sort === "migrationTime" || sort === "lastObservedActivity" ? fact(sort).value : null;
  return text === null ? null : Date.parse(text);
}

/** What one record comes to. `keys` name it and its token. `launch` is null when it is not shown, and `unread`
 * says whether that leaves the list incomplete. */
interface Reading {
  readonly keys: readonly string[];
  readonly launch: Launch | null;
  readonly unread: boolean;
}

function readRecord(record: unknown, network: LaunchFeedNetwork, { commitment, sort }: Query, open: (facts: unknown) => FactReader): Reading {
  try {
    const { id, synthetic, publication, commitment: observedAs, facts } = { ...record as Partial<LaunchRecord> };
    if (!isText(id)) return { keys: [], launch: null, unread: true };
    const fact = open(facts);
    const stage = fact("stage"), token = fact("tokenId").value;
    // One project can have a token on another chain too. That record is not about this network at all.
    if (token !== null && token.chain !== network && KNOWN_CHAINS.includes(token.chain)) return { keys: [], launch: null, unread: false };
    const keys = ["id:" + id, ...(token === null ? [] : ["token:" + token.address])];
    if (publication === "private" || publication === "removed" || (stage.value !== null && NOT_LAUNCHED.includes(stage.value)))
      return { keys, launch: null, unread: false };
    if (publication !== "public" || (synthetic !== undefined && synthetic !== false) || observedAs !== commitment || token?.chain !== network)
      return { keys, launch: null, unread: true };
    return { keys, unread: false, launch: { id, at: sortTime(fact, sort), fact,
      group: stage.value === null ? "unknown" : GROUP_OF[stage.value] ?? "unknown" } };
  } catch { return { keys: [], launch: null, unread: true }; }
}

/** The list of the source. Every way to fail ends in "unavailable", so nothing unlabelled gets through. */
async function readSource(source: LaunchFeedSource, commitment: R1Commitment) {
  const unavailable = { list: unavailableEvidence<readonly unknown[]>(unknownEvidence()), stale: false };
  try {
    const { synthetic, status, launches } = { ...await source.read(commitment) };
    if (synthetic !== false || (status !== "live" && status !== "stale")) return unavailable;
    const list = mapEvidence({ ...launches } as LaunchpadEvidence<unknown>, (value): readonly unknown[] => {
      const length = Array.isArray(value) ? value.length : Infinity;
      if (length > MAX_LAUNCH_RECORDS) throw new RangeError("not a list, or too long");
      return Array.from({ length }, (_, at) => (value as readonly unknown[])[at]);
    });
    return { list, stale: status === "stale" };
  } catch { return unavailable; }
}

/**
 * The live form of `GET /launchpad/discovery` for one source. Throws unless the source names devnet or localnet
 * and an age limit.
 *
 * The result answers one request. It expects that the host has checked the key, the grant, the rate limit and the
 * mode. `now` is in Unix seconds. It gives null for any other route.
 */
export function createLaunchFeed(source: LaunchFeedSource) {
  const { network, maxAgeSeconds } = source;
  if (!LAUNCH_FEED_NETWORKS.includes(network)) throw new RangeError("A launch feed serves only devnet or localnet");
  if (!Number.isSafeInteger(maxAgeSeconds) || maxAgeSeconds < 1) throw new RangeError("A launch feed needs an age limit in whole seconds");

  return async ({ route }: RouteMatch, url: URL, now: number, requestId: string): Promise<LaunchFeedReply | null> => {
    if (route.method !== "GET" || route.path !== LAUNCHPAD_DISCOVERY_CURSOR_SCOPE) return null;
    const query = readQuery(url.searchParams);
    const refuse = (code: RequestFailureCode): LaunchFeedReply => {
      const { status, body } = mapRequestError(code, requestId);
      return { status, headers: headers("application/json; charset=utf-8"), body: { ...(query === null ? {} : { mode: query.mode }), ...body } };
    };
    if (query === null) return refuse("bad_request");
    const { mode, commitment, limit, cursor } = query;

    const scope = [LAUNCHPAD_DISCOVERY_CURSOR_SCOPE, "live", network, commitment, query.sort].join(":");
    const place = cursor === null ? null : /^(-?\d{1,16})?:(.+)$/su.exec(decodeCursor(cursor, scope) ?? "");
    if (cursor !== null && place === null) return refuse("invalid_cursor");
    const after: Place | null = place === null ? null : { at: place[1] === undefined ? null : Number(place[1]), id: place[2]! };

    const reply = (status: LaunchFeedStatus, evidence: LaunchpadEvidence<LaunchFeedPage>,
      staleReasons: readonly LaunchFeedStaleReason[] = []): LaunchFeedReply => ({ status: 200, headers: headers(LIVE_LAUNCHES_TYPE),
      body: { mode, synthetic: false, network, commitment, status, staleReasons, asOf: new Date(now * 1000).toISOString(), evidence } });
    // The source says nothing about another chain. An empty list would claim that it has no launches.
    if (query.chain !== null && query.chain !== network) return reply("unknown", unknownEvidence());
    const { list, stale } = await readSource(source, commitment);
    if (list.state !== "observed") return reply(list.state, list);

    const age = now - Date.parse(list.observedAt) / 1000;
    const staleReasons: readonly LaunchFeedStaleReason[] = [...(stale ? ["feed-stale"] as const : []),
      ...(age > maxAgeSeconds ? ["expired"] as const : age < -CLOCK_TOLERANCE_SECONDS ? ["clock-mismatch"] as const : [])];
    const judge = (coverage: LaunchpadCoverage) => staleReasons.length > 0 ? "stale" : coverage === "observed" ? "live" : "partial";

    const latest = (now + BLOCK_TIME_TOLERANCE_SECONDS) * 1000;
    const accept = acceptors(network, latest);
    const found = list.value.map(record => readRecord(record, network, query, facts => factReader({ ...facts as object }, accept, latest)));
    const named: Record<string, number> = Object.create(null);
    for (const { keys } of found) for (const key of keys) named[key] = (named[key] ?? 0) + 1;
    const isRepeated = ({ keys }: Reading) => keys.some(key => named[key] !== 1);
    const launches = found.flatMap(reading => reading.launch === null || isRepeated(reading) ? [] : [reading.launch]);
    const incomplete = found.some(reading => reading.unread || isRepeated(reading)) || launches.some(launch => passes(launch, query) === null);

    const rest = launches.filter(launch => passes(launch, query) === true && (after === null || compare(after, launch) < 0)).sort(compare);
    const shown = rest.slice(0, limit);
    const last = shown.at(-1);
    const items = shown.map(({ id, group, fact }): LaunchFeedItem => ({ synthetic: false, id, commitment,
      status: statusOf(fact, judge(list.coverage)),
      facts: { stage: fact("stage"), tokenId: fact("tokenId"), launchedAt: fact("launchedAt"), curveId: fact("curveId"),
        curveProgramId: fact("curveProgramId"), poolId: fact("poolId"), poolProgramId: fact("poolProgramId"),
        migrationTime: fact("migrationTime"), lastObservedActivity: fact("lastObservedActivity") },
      interpretation: { group } }));
    const nextCursor = last === undefined || rest.length === shown.length ? {} : { nextCursor: encodeCursor((last.at ?? "") + ":" + last.id, scope) };
    const coverage = list.coverage === "observed" && incomplete ? "partial" : list.coverage;
    return reply(judge(coverage), { ...list, coverage, value: { items, ...nextCursor } }, staleReasons);
  };
}
