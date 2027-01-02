/**
 * Embedded wallet requirements.
 *
 * Three providers dominate this market (F22): Dynamic appeared in six products, Turnkey in Padre,
 * Privy in Nansen and Aka. All three describe themselves as non-custodial, all three offer an
 * export path, and all three ship a policy layer - verified from their own documentation on
 * 2026-11-19, not from marketing pages.
 *
 * So the decision is not "which is safest" - they make the same claim. It is which one Bark can
 * commit to without ever holding a key, and whether the choice survives a provider change. This
 * module encodes the requirements so the decision is argued once, in code, instead of per sprint.
 */

export type Custody = "self" | "enclave" | "mpc" | "custodial";

export type Recovery = "passkey" | "email" | "social" | "seed-phrase" | "none";

export interface ProviderProfile {
  name: string;
  /** Where the key actually lives while signing. */
  custody: Custody;
  /** Whether the user can take their key out without permission. */
  exportable: boolean;
  /** Whether access can be restricted by rules rather than by trust. */
  policyEngine: boolean;
  /** CAIP-2 style chains supported for signing. */
  chains: string[];
  /** How a user recovers access. */
  recovery: Recovery;
  notes?: string;
}

/**
 * Why a provider is rejected.
 *
 * A known bad value and a missing or unrecognised value are reported apart: "custodial" and
 * "unknown-custody" both reject, but only one of them is a fact about the provider. A record loaded
 * from JSON or built without type checking is not evidence, so anything outside the listed values
 * is "unknown-*", never a pass.
 */
export type Failure =
  | "custodial"
  | "unknown-custody"
  | "not-exportable"
  | "unknown-export"
  | "no-solana"
  | "no-recovery"
  | "unknown-recovery"
  | "no-policy-engine"
  | "unknown-policy-engine";

export interface Assessment {
  ok: boolean;
  failures: Failure[];
  warnings: string[];
  /** Higher is better; used only to order compatible providers. */
  score: number;
}

/**
 * What Bark requires.
 *
 * Custody is a hard no: the claim ledger's premise (F44) is that Bark cannot redirect a lamport,
 * and a provider that holds keys breaks that premise regardless of its security posture.
 * Export is required for the same reason - "non-custodial" without an exit is a nicer word for
 * custody.
 *
 * Frozen, because every verdict reads these flags live: one stray write would otherwise let a
 * custodial provider pass for the rest of the process.
 */
export const REQUIREMENTS = Object.freeze({
  allowCustodial: false,
  requireExport: true,
  requireSolana: true,
  requireRecovery: true,
  preferPolicyEngine: true,
} as const);

const CUSTODY_SCORE: Record<Custody, number> = {
  self: 3,
  enclave: 2,
  mpc: 1,
  custodial: 0,
};

/** The only custody and recovery values Bark recognises; anything else is unknown, not acceptable. */
const KNOWN_CUSTODY: readonly string[] = ["self", "enclave", "mpc", "custodial"];
const KNOWN_RECOVERY: readonly string[] = ["passkey", "email", "social", "seed-phrase", "none"];

/**
 * Checks one provider against Bark's requirements for one Solana chain.
 *
 * The chain is always the caller's: there is no default, so a devnet pilot never inherits a mainnet
 * requirement. A chain that is not a Solana chain (or no chain at all) cannot satisfy the Solana
 * requirement and is reported as "no-solana".
 *
 * The score is total: unknown or missing values add nothing, so it is always a finite number.
 */
export function assess(provider: ProviderProfile, chain: string): Assessment {
  const failures: Failure[] = [];
  const warnings: string[] = [];
  const custodyKnown = typeof provider.custody === "string" && KNOWN_CUSTODY.includes(provider.custody);
  const recoveryKnown = typeof provider.recovery === "string" && KNOWN_RECOVERY.includes(provider.recovery);
  const solanaChain = typeof chain === "string" && chain.startsWith("solana:") && chain.length > "solana:".length;

  if (!custodyKnown) {
    failures.push("unknown-custody");
  } else if (!REQUIREMENTS.allowCustodial && provider.custody === "custodial") {
    failures.push("custodial");
  }
  if (typeof provider.exportable !== "boolean") {
    failures.push("unknown-export");
  } else if (REQUIREMENTS.requireExport && provider.exportable !== true) {
    failures.push("not-exportable");
  }
  if (REQUIREMENTS.requireSolana && !(solanaChain && Array.isArray(provider.chains) && provider.chains.includes(chain))) {
    failures.push("no-solana");
  }
  if (!recoveryKnown) {
    failures.push("unknown-recovery");
  } else if (REQUIREMENTS.requireRecovery && provider.recovery === "none") {
    failures.push("no-recovery");
  }
  if (typeof provider.policyEngine !== "boolean") {
    failures.push("unknown-policy-engine");
  } else if (REQUIREMENTS.preferPolicyEngine && !provider.policyEngine) {
    warnings.push("no policy engine: limits and allowlists cannot be enforced by the provider");
  }
  if (provider.recovery === "email") {
    warnings.push("email recovery makes the account as strong as the mailbox");
  }

  const custodyPoints = custodyKnown ? CUSTODY_SCORE[provider.custody] : 0;
  const score = custodyPoints * 10 + (provider.policyEngine === true ? 5 : 0) + (provider.exportable === true ? 2 : 0);
  return { ok: failures.length === 0, failures, warnings, score };
}

/** A name with nothing a reader can see: empty, spaces, control or zero-width characters, blank braille. */
const BLANK_NAME = /^[\s\p{Default_Ignorable_Code_Point}\p{Cc}\u2800]*$/u;

/**
 * Chooses a provider for one Solana chain, which the caller names.
 *
 * Compatible providers are ranked by custody strength, then policy engine, then export, then name.
 * The name tiebreak is arbitrary but stable, for the same reason as the wallet picker: a selection
 * that changes between builds is a bug someone has to debug. Only providers that pass every
 * requirement are ranked, so a provider of unknown custody is never chosen.
 *
 * A record without a visible string name is skipped, however well it scores. The decision could not
 * say who was chosen. The tiebreak would have no text to compare. assess() judges fit alone, so a
 * missing name is not one of its failures.
 */
export function chooseProvider(providers: ProviderProfile[], chain: string): ProviderProfile | null {
  const compatible = providers.flatMap((provider) => {
    // read once: the checked name is the one the tiebreak compares
    const name: unknown = provider?.name;
    if (typeof name !== "string" || BLANK_NAME.test(name)) return [];
    const { ok, score } = assess(provider, chain);
    return ok ? [{ provider, name, score }] : [];
  });
  if (compatible.length === 0) return null;
  compatible.sort((a, b) => (b.score !== a.score ? b.score - a.score : a.name.localeCompare(b.name)));
  return compatible[0]!.provider;
}

/** A one-line verdict for a decision record, for the Solana chain the caller names. */
export function describeFit(provider: ProviderProfile, chain: string): string {
  const assessment = assess(provider, chain);
  if (!assessment.ok) {
    return provider.name + ": rejected (" + assessment.failures.join(", ") + ")";
  }
  const warning = assessment.warnings.length > 0 ? " - " + assessment.warnings[0] : "";
  return provider.name + ": acceptable (" + provider.custody + ", score " + assessment.score + ")" + warning;
}
