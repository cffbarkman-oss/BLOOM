/** Evidence has no repository today. This contract covers its existing
 * serialized snapshot representation for any future Q08 receipt adapter.
 * The capture function may serialize directly, or append and read back the
 * serialized receipt; no persistence/replay/retention policy is asserted. */
import assert from "node:assert/strict";
import { createEvidenceBundle, evidence, type EvidenceBundle } from "../src/index.js";

export function evidenceSnapshotContract(capture: (bundle: EvidenceBundle) => string): void {
  const fixture = { synthetic: true, mint: "synthetic-token", suppliedUnits: 9_007_199_254_740_993n, asOf: 2000 };
  const input = { units: fixture.suppliedUnits, synthetic: true };
  const bundle = createEvidenceBundle({ kind: "token", mint: fixture.mint }, [
    evidence("fact", "synthetic.amount", { state: "observed", value: input }),
    evidence("fact", "synthetic.unknown", { state: "unknown" }),
    evidence("fact", "synthetic.unavailable", { state: "unavailable" }),
  ], fixture.asOf);
  input.units = 1n;
  const result = JSON.parse(capture(bundle));
  assert.deepEqual(result.subject, { kind: "token", mint: fixture.mint });
  assert.equal(result.asOf, fixture.asOf);
  assert.deepEqual(result.entries.map((entry: { state: string; value: unknown }) => ({ state: entry.state, value: entry.value })), [
    { state: "observed", value: { synthetic: true, units: fixture.suppliedUnits.toString() } },
    { state: "unknown", value: null },
    { state: "unavailable", value: null },
  ]);
  assert.deepEqual(result.grade.dataQuality, { observed: 1, unknown: 1, unavailable: 1 });
  result.entries[0].value.units = "0";
  assert.equal(JSON.parse(capture(bundle)).entries[0].value.units, fixture.suppliedUnits.toString());
}
