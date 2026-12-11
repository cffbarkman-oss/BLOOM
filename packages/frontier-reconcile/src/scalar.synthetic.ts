import { digest, label, units } from "./model.synthetic.js";
import type { ReconciliationInput, ReconciliationRecord } from "@bark/lifecycle";

// Read-only scalar worksheet projection. This result cannot close a journal effect.
export function scalar(input: ReconciliationInput): ReconciliationRecord {
  const { expected, observed } = input;
  const unknown = { status: "unknown" } as const;
  if (expected.status !== "observed" || observed.status !== "observed" ||
      [expected,observed].some(v => !v.evidence.id || v.evidence.source !== "synthetic"))
    return { ...input, ...label, verdict:"unresolved", difference:unknown };
  if (digest(expected.value.asset) !== digest(observed.value.asset))
    return { ...input, ...label, verdict:"mismatched", difference:unknown };
  const n = units(observed.value.units) - units(expected.value.units);
  return { ...input, ...label, verdict:n === 0n ? "matched" : "mismatched", difference:{ status:"observed", value:n,
    evidence:{ ...observed.evidence, id:digest([label,input,n]) } } };
}

export function parseUnits(value: unknown): bigint {
  if (typeof value !== "string" || value.length > 20 || !/^(?:0|[1-9][0-9]*)$/.test(value)) throw Error("noncanonical base units");
  return units(BigInt(value));
}
