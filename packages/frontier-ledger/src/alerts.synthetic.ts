import { createHash } from "node:crypto";
import { requireAssumption, requireDecision } from "@bark/frontier-gates/decisions";
import { profile } from "@bark/frontier-gates/profile";
import { openSimulation } from "./session.js";

/** The trusted F5 session verifies the beneficiary, grant, rights and current backing together. */
export function openAlertLedger(...policy: Parameters<typeof openSimulation>) {
  if (profile !== "test") requireDecision(requireAssumption("DECISION-Q14-INFORMATIONAL-ALERTS").question);
  requireAssumption("DECISION-Q14-INFORMATIONAL-ALERTS");
  const session = openSimulation(...policy);
  const canClaim = session.canClaim;
  function claimAvailableAlert(...args: Parameters<typeof canClaim>) {
    const [request, price, grant] = structuredClone(args);
    const recipient = request.beneficiaryId;
    if (typeof recipient !== "string" || !recipient.trim() || !canClaim(request, price, grant)) return null;
    const asset = request.assetOwed;
    if (asset.kind !== "chainAsset") return null;
    const eventId = createHash("sha256").update(JSON.stringify([
      "claim-available", request.projectId, asset.chain, asset.assetId, asset.decimals, recipient, request.id
    ])).digest("hex");
    return Object.freeze({ synthetic: true, profile: "test", type: "claim-available", recipient, eventId } as const);
  }
  return { session, claimAvailableAlert };
}
