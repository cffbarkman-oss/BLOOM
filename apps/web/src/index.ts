import { requireAssumption, requireDecision } from "@bark/frontier-gates/decisions";

export function openWorkspace(): never {
  return requireDecision(requireAssumption("ASSUME-Q13-NIGHT-ORCHARD-DARK").question);
}
