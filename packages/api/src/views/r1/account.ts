import type { LaunchpadMode } from "../../launchpad.js";
import { literal, obj } from "../../wire-schema.js";
import { pending, pendingSchema, r1Envelope, r1EnvelopeSchema, unavailable, unavailableSchema, type R1Envelope } from "./common.js";

/** A bound API account is not an authenticated browser session or wallet proof. */
function accountData() {
  return {
    binding: "authenticated-account" as const,
    grant: "read" as const,
    browserSession: unavailable("no-reviewed-session"),
    chain: unavailable("no-qualified-chain-binding"),
    environment: unavailable("no-qualified-environment"),
    identityVisibility: unavailable("no-reviewed-visibility-policy"),
    proofFreshness: unavailable("no-wallet-proof"),
    // TODO(frontier: F9) Wallet, independent recovery/exit and funds require reviewed F9 bindings.
    walletProvider: pending("F9"),
    walletProof: pending("F9"),
    balances: pending("F9"),
    recovery: pending("F9"),
    independentExit: pending("F9"),
    pendingAttempts: unavailable("no-authorized-attempt-read"),
    // TODO(frontier: F14) The binding is not an eligibility decision.
    eligibility: pending("F14"),
  };
}

export type R1AccountView = R1Envelope<"R1-08", ReturnType<typeof accountData>>;

export function accountView(mode: LaunchpadMode, synthetic?: true): R1AccountView {
  return r1Envelope("R1-08", mode, "frontier-pending", accountData(), synthetic);
}

export const accountSchema = r1EnvelopeSchema("R1-08", obj({
    binding: literal("authenticated-account"), grant: literal("read"),
    browserSession: unavailableSchema, chain: unavailableSchema, environment: unavailableSchema,
    identityVisibility: unavailableSchema, proofFreshness: unavailableSchema, walletProvider: pendingSchema("F9"),
    walletProof: pendingSchema("F9"), balances: pendingSchema("F9"), recovery: pendingSchema("F9"),
    independentExit: pendingSchema("F9"), pendingAttempts: unavailableSchema, eligibility: pendingSchema("F14"),
  }));
