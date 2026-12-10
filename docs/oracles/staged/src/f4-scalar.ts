// Independent synthetic scalar obligation model: reconciliation.md §4.3, §5a.2.
// A fact here is already a normalized verifier witness, not a client/RPC value.
export type Amount = bigint | "unknown" | "unavailable";
export type Leg = Readonly<{
  id: string;
  expected: Amount;
  actual: Amount;
  binding: "same" | "wrong-effect" | "unbound";
  evidence: "finalized" | "confirmed" | "unqualified";
}>;
export type Difference = bigint | "unknown" | "unavailable";
export type LegDecision = Readonly<{
  id: string;
  difference: Difference;
  verdict: "matched" | "mismatched" | "unresolved";
  reason: "exact" | "integer-difference" | "unexpected-effect" | "invalid-input" |
    "wrong-scope" | "not-finalized" | "unqualified-source" | "missing-evidence" | "unavailable-evidence";
}>;
const U64 = (1n << 64n) - 1n;
const inRange = (amount: bigint): boolean => amount >= 0n && amount <= U64;

export function decodeUnits(input: unknown): bigint | null {
  // This boundary deliberately supports only canonical unsigned strings.
  if (typeof input !== "string" || input.length > 20 || !/^(0|[1-9][0-9]*)$/.test(input)) return null;
  const units = BigInt(input);
  return inRange(units) ? units : null;
}
export function compareLeg(leg: Leg): LegDecision {
  const unresolved = (reason: LegDecision["reason"], difference: Difference = "unknown"): LegDecision =>
    ({ id: leg.id, difference, verdict: "unresolved", reason });
  if ([leg.expected, leg.actual].some(n => typeof n === "bigint" && !inRange(n))) return unresolved("invalid-input");
  // Only verifier-qualified facts can establish a definite contradiction.
  if (leg.evidence === "unqualified") return unresolved("unqualified-source");
  if (leg.binding === "unbound") return unresolved("wrong-scope");
  if (leg.evidence === "confirmed") return unresolved("not-finalized");
  if (leg.binding === "wrong-effect") {
    return { id: leg.id, difference: "unknown", verdict: "mismatched", reason: "unexpected-effect" };
  }
  if (leg.expected === "unavailable" || leg.actual === "unavailable") return unresolved("unavailable-evidence", "unavailable");
  if (leg.expected === "unknown" || leg.actual === "unknown") return unresolved("missing-evidence");
  const difference = leg.actual - leg.expected;
  return difference === 0n
    ? { id: leg.id, difference, verdict: "matched", reason: "exact" }
    : { id: leg.id, difference, verdict: "mismatched", reason: "integer-difference" };
}

export type ScalarInput = Readonly<{ manifest: readonly string[] | null; legs: readonly Leg[] }>;
export function compareLegs({ manifest: expectedIds, legs }: ScalarInput): Readonly<{
  verdict: LegDecision["verdict"];
  manifest: "known" | "missing" | "duplicate" | "different";
  legs: readonly LegDecision[];
}> {
  const decisions = legs.map(compareLeg);
  const actualIds = new Set(legs.map(leg => leg.id));
  const manifest = !expectedIds || expectedIds.length === 0 ? "missing"
    : actualIds.size !== legs.length || new Set(expectedIds).size !== expectedIds.length ? "duplicate"
    : expectedIds.length !== legs.length || expectedIds.some(id => !actualIds.has(id)) ? "different" : "known";
  // A proved mismatch dominates unknown obligations, but no missing or
  // ambiguous manifest can succeed. All individual differences are retained.
  const verdict = decisions.some(leg => leg.verdict === "mismatched") ? "mismatched"
    : manifest !== "known" || decisions.some(leg => leg.verdict === "unresolved") ? "unresolved"
    : "matched";
  return { verdict, manifest, legs: decisions };
}
