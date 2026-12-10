import { requireDecision } from "@bark/frontier-gates/decisions";

export function openWorkspace(): never {
  return requireDecision("Q13");
}
