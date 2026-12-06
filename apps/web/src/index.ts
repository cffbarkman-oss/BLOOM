import { requireAssumption, requireDecision } from "@bark/frontier-gates/decisions";

export function openWorkspace(): never {
  return requireDecision(requireAssumption("DECISION-Q13-DARK-FIRST").question);
}
