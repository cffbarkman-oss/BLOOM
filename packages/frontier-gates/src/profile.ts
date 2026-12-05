import { OwnerDecisionPending } from "./errors.js";

export type Profile = "test" | "localnet" | "devnet";

export function parseProfile(value: unknown): Profile {
  if (value === undefined) return "test";
  if (value === "test" || value === "localnet" || value === "devnet") return value;
  throw new OwnerDecisionPending("Unsupported frontier profile");
}

export const profile = parseProfile(process.env.BARK_FRONTIER_PROFILE);
