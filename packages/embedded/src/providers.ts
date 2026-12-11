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

export type Failure =
  | "custodial"
  | "not-exportable"
  | "no-solana"
  | "no-recovery"
  | "no-policy-engine";

export interface Assessment {
  ok: boolean;
  failures: Failure[];
  warnings: string[];
  /** Higher is better; used only to order compatible providers. */
  score: number;
}

const SOLANA = "solana:mainnet";

/**
 * What Bark requires.
 *
 * Custody is a hard no: the claim ledger's premise (F44) is that Bark cannot redirect a lamport,
 * and a provider that holds keys breaks that premise regardless of its security posture.
 * Export is required for the same reason - "non-custodial" without an exit is a nicer word for
 * custody.
 */
export const REQUIREMENTS = {
  allowCustodial: false,
  requireExport: true,
  requireSolana: true,
  requireRecovery: true,
  preferPolicyEngine: true,
} as const;

const CUSTODY_SCORE: Record<Custody, number> = {
  self: 3,
  enclave: 2,
  mpc: 1,
  custodial: 0,
};

export function assess(provider: ProviderProfile): Assessment {
  const failures: Failure[] = [];
  const warnings: string[] = [];

  if (!REQUIREMENTS.allowCustodial && provider.custody === "custodial") {
    failures.push("custodial");
  }
  if (REQUIREMENTS.requireExport && !provider.exportable) {
    failures.push("not-exportable");
  }
  if (REQUIREMENTS.requireSolana && !provider.chains.includes(SOLANA)) {
    failures.push("no-solana");
  }
  if (REQUIREMENTS.requireRecovery && provider.recovery === "none") {
    failures.push("no-recovery");
  }
  if (REQUIREMENTS.preferPolicyEngine && !provider.policyEngine) {
    warnings.push("no policy engine: limits and allowlists cannot be enforced by the provider");
  }
  if (provider.recovery === "email") {
    warnings.push("email recovery makes the account as strong as the mailbox");
  }

  const score = CUSTODY_SCORE[provider.custody] * 10 + (provider.policyEngine ? 5 : 0) + (provider.exportable ? 2 : 0);
  return { ok: failures.length === 0, failures, warnings, score };
}

/**
 * Chooses a provider.
 *
 * Compatible providers are ranked by custody strength, then policy engine, then export, then name.
 * The name tiebreak is arbitrary but stable, for the same reason as the wallet picker: a selection
 * that changes between builds is a bug someone has to debug.
 */
export function chooseProvider(providers: ProviderProfile[]): ProviderProfile | null {
  const compatible = providers.filter((provider) => assess(provider).ok);
  if (compatible.length === 0) return null;
  compatible.sort((a, b) => {
    const scoreA = assess(a).score;
    const scoreB = assess(b).score;
    if (scoreB !== scoreA) return scoreB - scoreA;
    return a.name.localeCompare(b.name);
  });
  return compatible[0]!;
}

/** A one-line verdict for a decision record. */
export function describeFit(provider: ProviderProfile): string {
  const assessment = assess(provider);
  if (!assessment.ok) {
    return provider.name + ": rejected (" + assessment.failures.join(", ") + ")";
  }
  const warning = assessment.warnings.length > 0 ? " - " + assessment.warnings[0] : "";
  return provider.name + ": acceptable (" + provider.custody + ", score " + assessment.score + ")" + warning;
}
