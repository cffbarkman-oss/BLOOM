import { readFileSync } from "node:fs";
import { copyNeutral, type Evidence } from "./evidence.js";

/** TODO(Q09): no approved thresholds, field providers or retention. These are
 * display-only planning placeholders or explicitly supplied synthetic limits. */
export interface FreshnessPolicy {
  readonly status: "PREFERRED planning values, not final";
  readonly freshnessSeconds: Readonly<Record<string, number | null>>;
}
export const DEFAULT_FRESHNESS_POLICY: FreshnessPolicy = Object.freeze({
  status: "PREFERRED planning values, not final", freshnessSeconds: Object.freeze({}),
});
export interface Freshness {
  readonly ageSeconds: number | null;
  readonly state: "unknown" | "fresh" | "stale";
  readonly limitSeconds: number | null;
}
export type FreshEvidence<T> = Evidence<T> & {readonly freshness: Freshness};

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

/** Copy first, then validate the copy. Each field is read once, so the limits
 * checked are the limits returned. Rejected input is never echoed. */
export function parseFreshnessPolicy(value: unknown): FreshnessPolicy {
  let policy: unknown;
  try {
    policy = copyNeutral(value);
  } catch {
    throw new TypeError("Invalid freshness policy");
  }
  if (!isRecord(policy) || Object.keys(policy).length !== 2 || policy.status !== DEFAULT_FRESHNESS_POLICY.status ||
      !isRecord(policy.freshnessSeconds) ||
      Object.values(policy.freshnessSeconds).some(v => v !== null && (!Number.isSafeInteger(v) || (v as number) < 0)))
    throw new TypeError("Invalid freshness policy");
  return policy as unknown as FreshnessPolicy;
}
export function loadFreshnessPolicy(path: string | URL = new URL("../../../../config/evidence.json", import.meta.url)): FreshnessPolicy {
  return parseFreshnessPolicy(JSON.parse(readFileSync(path, "utf8")));
}

/** Age is independent of any provisional threshold. Future times remain unknown. */
export function freshness(observedAt: number | null, asOf: number | null, limitSeconds: number | null): Freshness {
  if ((asOf !== null && (!Number.isFinite(asOf) || asOf < 0)) ||
      (limitSeconds !== null && (!Number.isSafeInteger(limitSeconds) || limitSeconds < 0)))
    throw new RangeError("Invalid freshness inputs");
  const ageSeconds = asOf !== null && observedAt !== null && Number.isFinite(observedAt) && observedAt >= 0 && observedAt <= asOf
    ? asOf - observedAt : null;
  return {ageSeconds, limitSeconds, state: ageSeconds === null || limitSeconds === null
    ? "unknown" : ageSeconds > limitSeconds ? "stale" : "fresh"};
}

/** Nested independent observations retain their own age rather than inherit the
 * enclosing bundle's time. This traverses only the plain evidence output.
 * A Map, Date or class instance is left for copyNeutral to refuse, never
 * flattened into an observed empty record. */
export function withFreshness<T>(entry: Evidence<T>, asOf: number | null, policy: FreshnessPolicy = DEFAULT_FRESHNESS_POLICY): FreshEvidence<T> {
  const decorate = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(decorate);
    if (value === null || typeof value !== "object") return value;
    const prototype: unknown = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) return value;
    const result = Object.fromEntries(Object.entries(value).map(([key, item]) => [key, decorate(item)]));
    if (typeof result.method === "string" && typeof result.kind === "string" &&
        (result.state === "observed" || result.state === "unknown" || result.state === "unavailable") &&
        (result.observedAt === null || typeof result.observedAt === "number")) {
      const limit = Object.hasOwn(policy.freshnessSeconds, result.method) ? policy.freshnessSeconds[result.method] ?? null : null;
      result.freshness = freshness(result.observedAt, asOf, limit);
    }
    return result;
  };
  return copyNeutral(decorate(entry)) as FreshEvidence<T>;
}
