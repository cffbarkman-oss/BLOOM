import { createHmac, randomBytes } from "node:crypto";
import type { IncomingMessage } from "node:http";
import { isIPv4, isIPv6 } from "node:net";
import {
  LIMIT_POLICY_V1, routePolicyKey, TokenBucketService, type BucketDecision, type BucketKey,
  type BucketStore, type RateLimit, type RouteMatch, type AbusePolicy, type AbuseSignalKind,
  type AbuseSignalPolicy, type IpRateLimitPolicy,
} from "@bark/api";

type Subject = BucketKey["subject"];
type IdentifiedSubject = Extract<Subject, { id: string }>;
export const principalSubject = (id: string): Subject => ({ kind: "principal", id });
export const keySubject = (id: string): Subject => ({ kind: "key", id });
const GLOBAL: BucketKey = { route: "<global>", subject: { kind: "global" } };
/** Anonymous traffic's own process-wide share, sized by the same declared ceiling, so it
 * can never spend the share of callers with a verified key or bound principal. */
const ANONYMOUS_CEILING: BucketKey = { route: "<global>", subject: { kind: "anonymous" } };
const UNMATCHED = "<unmatched>";
/** Route key of the CORS preflight bucket. A host may tune its per-peer window as
 * `ipRoutes["<preflight>"]`, which then needs an `ipHash`. */
const PREFLIGHT = "<preflight>";

/** A private observation, not a moderation decision or an authority grant. */
export interface AbuseSignalRecord {
  readonly policyVersion: 1;
  readonly kind: AbuseSignalKind;
  readonly action: AbuseSignalPolicy["action"];
  readonly subject: IdentifiedSubject;
  readonly route: string;
  readonly observedAt: number;
  readonly threshold: number;
  readonly windowSeconds: number;
}

export interface RateLimiterOptions {
  /** Default: memory. A host may explicitly supply a durable local bucket store. */
  readonly store?: BucketStore;
  /** TODO(policy): no default per-IP quota or approved IP correlation policy. */
  readonly ipRoutes?: IpRateLimitPolicy;
  /** Host-only digest of the transport peer; never use forwarding headers. It gets one address
   * per peer, not the raw socket text: an IPv4 address in dotted form (also for its IPv4-mapped
   * IPv6 form), or the first address of an IPv6 /64, such as `2001:db8:1:2::`. */
  readonly ipHash?: (peerAddress: string) => string | null;
  /** TODO(policy): explicit local thresholds only; no default abuse classifier. */
  readonly abuse?: AbusePolicy;
  /** Private host observer. Actions are records only, not automatically executed. */
  readonly recordAbuse?: (record: AbuseSignalRecord) => unknown;
}

function validLimit(policy: RateLimit): RateLimit {
  if (!Number.isSafeInteger(policy.max) || policy.max <= 0 ||
      !Number.isSafeInteger(policy.windowSeconds) || policy.windowSeconds <= 0 ||
      !Number.isSafeInteger(policy.max * policy.windowSeconds))
    throw new Error("Invalid rate policy");
  return Object.freeze({ max: policy.max, windowSeconds: policy.windowSeconds });
}
const asWindow = (policy: RateLimit) => ({ ...policy, refill: "window" as const });

function configuredIpRoutes(options: RateLimiterOptions): ReadonlyMap<string, RateLimit> {
  const result = new Map<string, RateLimit>();
  for (const [route, policy] of Object.entries(options.ipRoutes ?? LIMIT_POLICY_V1.ipRoutes)) {
    if ((route !== PREFLIGHT && !Object.hasOwn(LIMIT_POLICY_V1.routes, route)) || !policy)
      throw new Error("Invalid IP route policy");
    result.set(route, validLimit(policy));
  }
  if (result.size > 0 && typeof options.ipHash !== "function") throw new Error("IP hash provider required");
  return result;
}

/** Every peer digest is made from this address, on every path: IPv4 as is, IPv4-mapped IPv6
 * as its IPv4 address, any other IPv6 address as the first address of its /64 (zone ids
 * dropped). One client rotating through its /64 is then one peer and one bucket.
 * Null for anything that is not an IP address: that request has no peer. */
function peerAddress(address: unknown): string | null {
  if (typeof address !== "string") return null;
  const bare = address.replace(/%.*$/su, "");
  if (isIPv4(bare)) return bare;
  if (!isIPv6(bare)) return null;
  let text = bare;
  const dotted = /(\d+)\.(\d+)\.(\d+)\.(\d+)$/u.exec(text);
  if (dotted) {
    const [a, b, c, d] = dotted.slice(1).map(Number) as [number, number, number, number];
    text = text.slice(0, dotted.index) + (a * 256 + b).toString(16) + ":" + (c * 256 + d).toString(16);
  }
  const [head = "", tail] = text.split("::");
  const left = head === "" ? [] : head.split(":");
  const right = tail === undefined || tail === "" ? [] : tail.split(":");
  const words = [...left, ...Array<string>(8 - left.length - right.length).fill("0"), ...right]
    .map(word => Number("0x" + word));
  const [w0, w1, w2, w3, w4, w5, w6 = 0, w7 = 0] = words;
  if (w0 === 0 && w1 === 0 && w2 === 0 && w3 === 0 && w4 === 0 && w5 === 0xffff)
    return [w6 >> 8, w6 & 255, w7 >> 8, w7 & 255].join(".");
  return words.slice(0, 4).map(word => word.toString(16)).join(":") + "::";
}

function configuredSignals(options: RateLimiterOptions): ReadonlyMap<AbuseSignalKind, AbuseSignalPolicy> {
  const result = new Map<AbuseSignalKind, AbuseSignalPolicy>();
  for (const [kind, policy] of Object.entries(options.abuse ?? LIMIT_POLICY_V1.abuse)) {
    if (!["auth-failure", "message-request-spam", "report-flooding"].includes(kind) || !policy ||
        (policy.action !== "throttle" && policy.action !== "flag-for-review")) throw new Error("Invalid abuse policy");
    validLimit({ max: policy.threshold, windowSeconds: policy.windowSeconds });
    result.set(kind as AbuseSignalKind, Object.freeze({ threshold: policy.threshold, windowSeconds: policy.windowSeconds, action: policy.action }));
  }
  if (result.size > 0 && typeof options.recordAbuse !== "function") throw new Error("Abuse record sink required");
  return result;
}

function signalKind(route: string, status: number): AbuseSignalKind | null {
  if (status === 401 || status === 403) return "auth-failure";
  if (status < 200 || (status >= 300 && status !== 429)) return null;
  if (route === "POST /social/dm/requests/send") return "message-request-spam";
  if (route === "POST /v1/moderation/reports" ||
      route === "POST /social/rooms/reports/send" ||
      route === "POST /social/dm/reports/send") return "report-flooding";
  return null;
}

interface Observation {
  readonly route: string;
  readonly subject: Subject;
  readonly ip: IdentifiedSubject | null;
}

/** Existing process ceiling and caller/route windows use discrete bucket refills.
 * Continuous refill would change the currently advertised fixed-window contract.
 *
 * Admission order, narrowest first: the optional per-peer (IP hash) bucket, then the caller's
 * route bucket, then the process-wide share for the caller's class (verified callers and
 * anonymous traffic each have their own, sized by `LIMIT_POLICY_V1.global`). The first refusal
 * ends admission, so a refused request never spends a wider (shared) bucket. */
export function createRateLimiter(now: number, options: RateLimiterOptions = {}) {
  const ipRoutes = configuredIpRoutes(options);
  const signals = configuredSignals(options);
  const hashIp = options.ipHash;
  const recordAbuse = options.recordAbuse;
  const service = new TokenBucketService(options.store);
  const globalPolicy = asWindow(LIMIT_POLICY_V1.global);
  const observations = new WeakMap<IncomingMessage, Observation>();
  service.prime(GLOBAL, globalPolicy, now);
  service.prime(ANONYMOUS_CEILING, globalPolicy, now);
  let nextPruneAt = now + globalPolicy.windowSeconds;

  function ceiling(key: BucketKey, at: number): BucketDecision {
    if (at >= nextPruneAt) {
      service.prune(at);
      nextPruneAt = at + globalPolicy.windowSeconds;
    }
    return service.consume(key, globalPolicy, at);
  }

  function peer(req?: IncomingMessage): IdentifiedSubject | null {
    if (!hashIp) return null;
    const address = peerAddress(req?.socket?.remoteAddress);
    if (address === null) return null;
    try {
      const id = hashIp(address);
      return typeof id === "string" && /^[0-9a-f]{64}$/.test(id) ? { kind: "ip-hash", id } : null;
    } catch { return null; }
  }

  // Preflights always get a per-peer window. Without a host `ipHash`, the peer is an HMAC
  // of the same peer address under a random key that never leaves this limiter, so the
  // digest cannot be joined across processes, restarts or other data. Never forwarding headers.
  const preflightPolicy = asWindow(ipRoutes.get(PREFLIGHT) ?? validLimit(LIMIT_POLICY_V1.preflight));
  const localPeerKey = hashIp ? null : randomBytes(32);
  function localPeer(req?: IncomingMessage): IdentifiedSubject | null {
    if (localPeerKey === null) return null;
    const address = peerAddress(req?.socket?.remoteAddress);
    if (address === null) return null;
    return { kind: "ip-hash", id: createHmac("sha256", localPeerKey).update(address).digest("hex") };
  }

  return {
    /** The verified callers' process-wide share; consumeRoute spends it after the caller's
     * own buckets admit the request. */
    consumeGlobal(at: number): BucketDecision {
      return ceiling(GLOBAL, at);
    },
    consumeRoute(match: RouteMatch | null, actor: Subject | null, at: number, req?: IncomingMessage): BucketDecision {
      const route = match === null ? UNMATCHED : routePolicyKey(match.route.method, match.route.path);
      const policy = match?.route.rateLimit ?? LIMIT_POLICY_V1.unmatched;
      const subject: Subject = actor ?? { kind: "anonymous" };
      const ipPolicy = ipRoutes.get(route);
      const ip = ipPolicy || signals.size > 0 ? peer(req) : null;
      if (req && signals.size > 0) observations.set(req, { route, subject, ip });
      // Narrowest first: a peer refused by its explicit IP cap spends neither the shared
      // anonymous route bucket nor any process-wide share.
      if (ipPolicy) {
        if (ip === null) throw new Error("IP quota identity unavailable");
        const peerDecision = service.consume({ route, subject: ip }, asWindow(ipPolicy), at);
        if (!peerDecision.allowed) return peerDecision;
      }
      const primary = service.consume({ route, subject }, asWindow(policy), at);
      if (!primary.allowed) return primary;
      // Rejected credentials are anonymous here, so they spend only the anonymous share.
      const shared = ceiling("id" in subject ? GLOBAL : ANONYMOUS_CEILING, at);
      // Keep advertised caller quotas unless a process-wide share denies.
      return shared.allowed ? primary : shared;
    },
    /** CORS preflight admission: the peer's own preflight window, then the anonymous
     * process-wide share. It never spends the unmatched bucket, so junk 404/405 traffic
     * cannot refuse a preflight. Requests with no peer identity share one peer-sized window. */
    consumePreflight(at: number, req?: IncomingMessage): BucketDecision {
      const subject: Subject = { kind: "anonymous" };
      const hostIp = peer(req);
      // Abuse observations keep only the host digest, as consumeRoute does.
      if (req && signals.size > 0) observations.set(req, { route: PREFLIGHT, subject, ip: hostIp });
      const ip = localPeerKey === null ? hostIp : localPeer(req);
      const primary = service.consume({ route: PREFLIGHT, subject: ip ?? subject }, preflightPolicy, at);
      if (!primary.allowed) return primary;
      const shared = ceiling(ANONYMOUS_CEILING, at);
      return shared.allowed ? primary : shared;
    },
    /** Invoke once for completed HTTP responses; no effect on auth, access or moderation. */
    completed(req: IncomingMessage, status: number, clock: number | (() => number)): unknown {
      const observation = observations.get(req);
      if (!observation) return;
      observations.delete(req);
      const kind = signalKind(observation.route, status);
      if (kind === null) return;
      const policy = signals.get(kind);
      if (!policy) return;
      const subject = "id" in observation.subject ? observation.subject : observation.ip;
      // Unbound/unknown traffic cannot be attributed to an invented principal.
      if (!subject || (kind !== "auth-failure" && subject.kind === "ip-hash")) return;
      const at = typeof clock === "function" ? clock() : clock;
      const decision = service.consume({ route: "<signal:" + kind + ">", subject },
        { max: policy.threshold, windowSeconds: policy.windowSeconds, refill: "window" }, at);
      // Emit at the configured threshold, once per signal window per subject.
      if (decision.allowed && decision.remaining === 0) {
        return recordAbuse?.(Object.freeze({ policyVersion: 1, kind, action: policy.action,
          subject: Object.freeze({ ...subject }), route: observation.route, observedAt: at,
          threshold: policy.threshold, windowSeconds: policy.windowSeconds }));
      }
    },
  };
}

export type ConsumeRouteWindow = ReturnType<typeof createRateLimiter>["consumeRoute"];
