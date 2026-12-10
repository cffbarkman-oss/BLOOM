import { OwnerDecisionPending } from "./errors.js";

export type Profile = "test" | "localnet" | "devnet";

// An unset variable selects no profile and is refused. It is never read as `test`, so a
// process nobody configured cannot pass a `profile !== "test"` fence, and every frontier
// module that loads this one fails closed at import. The single exception matches the recon
// rule in @bark/compliance: the offline node:test worker that runs the synthetic suites
// stands in for an explicit `test`. An explicit value always takes precedence, even there.
export function parseProfile(value: unknown, nodeTestWorker = false): Profile {
  if (value === undefined) {
    if (nodeTestWorker === true) return "test";
    throw new OwnerDecisionPending("Frontier profile unset; set BARK_FRONTIER_PROFILE explicitly");
  }
  if (value === "test" || value === "localnet" || value === "devnet") return value;
  throw new OwnerDecisionPending("Unsupported frontier profile");
}

const worker = process.env.NODE_TEST_CONTEXT;
export const profile = parseProfile(process.env.BARK_FRONTIER_PROFILE, worker === "child-v8" || worker === "child");
