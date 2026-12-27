// Synthetic normalized scalar projection only; the implementation's scalar
// worksheet cannot establish effect closure or verify a complete manifest.
import { scalar } from "../packages/frontier-reconcile/dist/src/scalar.synthetic.js";

const bindings = ["same", "wrong-effect", "unbound"];
const qualifications = ["finalized", "confirmed", "unqualified"];

// A malformed vector is a harness fault, so it throws.
// buildReport records any throw as a disagreement.
// A "refused" row would blame the implementation for our own mistake.
function check(value, reason) {
  if (!value) throw new TypeError("malformed F4 scalar input: " + reason);
}
function identity(value) {
  return typeof value === "string" && value !== "";
}
function checkObligations(input) {
  check(input !== null && typeof input === "object", "input");
  const { manifest, legs } = input;
  // Array.from turns holes into undefined; every() alone would skip them.
  check(manifest === null || Array.isArray(manifest) && Array.from(manifest).every(identity), "manifest");
  check(Array.isArray(legs) && Array.from(legs).every(leg => identity(leg?.id)), "legs");
}
function checkLeg(leg) {
  // Any bigint passes: refusing one outside u64 is the implementation's job.
  // A missing amount is not an observation, nor an implied "unknown".
  for (const amount of [leg.expected, leg.actual]) {
    check(typeof amount === "bigint" || amount === "unknown" || amount === "unavailable", "amount");
  }
  // An unlisted value would otherwise pass as a bound, qualified fact.
  check(bindings.includes(leg.binding), "binding");
  check(qualifications.includes(leg.evidence), "evidence");
}
function evidence(amount, asset, source, id) {
  if (amount === "unknown") return { status: "unknown" };
  if (amount === "unavailable") return { status: "unavailable", reason: "synthetic fact unavailable" };
  return { status: "observed", value: { asset, units: amount },
    evidence: { id, source, observedAt: "2026-12-07T00:00:00Z" } };
}
function asset(assetId) {
  return { kind: "chainAsset", assetId, chain: "synthetic", decimals: 0 };
}
export function scalarHasAggregate(input) {
  checkObligations(input);
  return input.manifest === null || input.manifest.length !== 1 ||
    input.legs.length !== 1 || input.manifest[0] !== input.legs[0].id;
}
export function compareScalarImplementation(input) {
  checkObligations(input);
  input.legs.forEach(checkLeg);
  const legs = input.legs.map(leg => {
    try {
      // A qualified unexpected denomination is representable. There is no
      // separate per-fact scope/finality field in the scalar worksheet:
      // submit the otherwise identical normalized amount without faking
      // missing evidence to make the result align with the oracle.
      const r = scalar({
        launchId: "synthetic-launch", stepId: leg.id,
        expected: evidence(leg.expected, asset("quote"), "synthetic", leg.id + "-expected"),
        observed: evidence(leg.actual, asset(leg.binding === "wrong-effect" ? "other" : "quote"),
          leg.evidence === "unqualified" ? "unqualified-synthetic-hint" : "synthetic", leg.id + "-actual"),
      });
      return { id: leg.id, verdict: r.verdict,
        difference: r.difference.status === "observed" ? r.difference.value : r.difference.status };
    } catch (error) {
      if (error.message !== "invalid base units") throw error;
      return { id: leg.id, verdict: "refused", difference: "unknown" };
    }
  });
  return { legs, aggregate: scalarHasAggregate(input) ? "unsupported: scalar worksheet has no obligation manifest" : null };
}
