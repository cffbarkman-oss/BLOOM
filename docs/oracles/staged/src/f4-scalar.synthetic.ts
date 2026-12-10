import type { Leg, LegDecision, ScalarInput } from "./f4-scalar.js";
import type { OracleVector } from "./types.js";

type Expected = Readonly<{ verdict: LegDecision["verdict"]; manifest: "known" | "missing" | "duplicate" | "different"; legs: readonly LegDecision[] }>;
type Vector = OracleVector<ScalarInput> & { readonly expected: Expected };
const U = 18446744073709551615n;
const leg = (expected: Leg["expected"], actual: Leg["actual"], changes: Partial<Leg> = {}): Leg =>
  ({ id: "principal", expected, actual, binding: "same", evidence: "finalized", ...changes });
const decision = (difference: LegDecision["difference"], verdict: LegDecision["verdict"], reason: LegDecision["reason"], id = "principal"): LegDecision =>
  ({ id, difference, verdict, reason });
const one = (id: string, input: Leg, expected: LegDecision): Vector =>
  ({ id: "f4.scalar." + id, synthetic: true, input: {manifest: ["principal"], legs: [input]}, expected: { verdict: expected.verdict, manifest: "known", legs: [expected] } });

export const f4ScalarVectors: readonly Vector[] = [
  one("v01", leg(0n, 0n), decision(0n, "matched", "exact")),
  one("v02", leg(0n, 1n), decision(1n, "mismatched", "integer-difference")),
  one("v03", leg(1n, 0n), decision(-1n, "mismatched", "integer-difference")),
  one("v04", leg(1n, 1n), decision(0n, "matched", "exact")),
  one("v05-forward", leg(9007199254740992n, 9007199254740993n), decision(1n, "mismatched", "integer-difference")),
  one("v05-reverse", leg(9007199254740993n, 9007199254740992n), decision(-1n, "mismatched", "integer-difference")),
  one("v06-forward", leg(0n, U), decision(U, "mismatched", "integer-difference")),
  one("v06-reverse", leg(U, 0n), decision(-U, "mismatched", "integer-difference")),
  one("v07-adjacent", leg(U-1n, U), decision(1n, "mismatched", "integer-difference")),
  one("v07-equal", leg(U, U), decision(0n, "matched", "exact")),
  one("v08-expected-unknown", leg("unknown", 0n), decision("unknown", "unresolved", "missing-evidence")),
  one("v08-actual-unknown", leg(0n, "unknown"), decision("unknown", "unresolved", "missing-evidence")),
  one("v08-expected-unavailable", leg("unavailable", 0n), decision("unavailable", "unresolved", "unavailable-evidence")),
  one("v08-actual-unavailable", leg(0n, "unavailable"), decision("unavailable", "unresolved", "unavailable-evidence")),
  one("v08-both-unknown", leg("unknown", "unknown"), decision("unknown", "unresolved", "missing-evidence")),
  one("v08-both-missing", leg("unknown", "unavailable"), decision("unavailable", "unresolved", "unavailable-evidence")),
  one("v09-wrong-effect", leg(1n, 1n, { binding: "wrong-effect" }), decision("unknown", "mismatched", "unexpected-effect")),
  one("v09-unbound", leg(1n, 1n, { binding: "unbound" }), decision("unknown", "unresolved", "wrong-scope")),
  one("v09-unqualified", leg(1n, 1n, { binding: "wrong-effect", evidence: "unqualified" }), decision("unknown", "unresolved", "unqualified-source")),
  one("v09-confirmed", leg(1n, 1n, { evidence: "confirmed" }), decision("unknown", "unresolved", "not-finalized")),
  one("v10-negative", leg(-1n, 0n), decision("unknown", "unresolved", "invalid-input")),
  one("v10-overflow", leg(0n, U+1n), decision("unknown", "unresolved", "invalid-input")),
  { id: "f4.scalar.n02-mismatch-plus-missing", synthetic: true,
    input: { manifest: ["principal", "residual"], legs: [leg(95n, 94n), leg(1n, "unavailable", { id: "residual" })] },
    expected: { verdict: "mismatched", manifest: "known", legs: [
      decision(-1n, "mismatched", "integer-difference"), decision("unavailable", "unresolved", "unavailable-evidence", "residual"),
    ] } },
  { id: "f4.scalar.n02-complete", synthetic: true,
    input: { manifest: ["principal", "residual", "network-cost"], legs: [leg(95n, 95n), leg(1n, 1n, { id: "residual" }), leg(3n, 3n, { id: "network-cost" })] },
    expected: { verdict: "matched", manifest: "known", legs: [
      decision(0n, "matched", "exact"), decision(0n, "matched", "exact", "residual"), decision(0n, "matched", "exact", "network-cost"),
    ] } },
  { id: "f4.scalar.empty-manifest", synthetic: true, input: { manifest: null, legs: [] }, expected: { verdict: "unresolved", manifest: "missing", legs: [] } },
  { id: "f4.scalar.duplicate-manifest", synthetic: true, input: { manifest: ["principal"], legs: [leg(1n, 1n), leg(1n, 1n)] },
    expected: { verdict: "unresolved", manifest: "duplicate", legs: [decision(0n, "matched", "exact"), decision(0n, "matched", "exact")] } },
  { id: "f4.scalar.omitted-obligation", synthetic: true,
    input: { manifest: ["principal", "fee"], legs: [leg(1n, 1n)] },
    expected: { verdict: "unresolved", manifest: "different", legs: [decision(0n, "matched", "exact")] } },
];
