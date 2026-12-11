import { requireAssumption, requireDecision } from "@bark/frontier-gates/decisions";
import { profile } from "@bark/frontier-gates/profile";
import { check } from "./exact.js";
import type { Delivery } from "./session.js";

/** Only a test-chain verifier could eventually qualify a real occurrence. */
export interface F10DeliveryEvidence {
  readonly source: "synthetic-fixture";
  read(observation: Delivery): Delivery;
}

export const fixtureDeliveryEvidence: F10DeliveryEvidence = Object.freeze({
  source: "synthetic-fixture",
  read(observation: Delivery) {
    if (profile !== "test") requireDecision(requireAssumption("DECISION-Q03-EARNED-CLAIMS").question);
    check(observation.synthetic === true && observation.manifest?.verifier === "synthetic-fixture",
      "missing synthetic delivery provenance");
    return structuredClone(observation);
  }
});
