/**
 * Whether one launch is ready to move from its bonding curve to its pool, and what that move would do.
 *
 * A read-only view over the policy in migration.ts, for the launch page and the M2 cycle.
 * It builds no transaction, signs nothing and permits nothing. Devnet and localnet only.
 *
 * - ready: a current, finalized reading shows a completed curve awaiting migration with tokens for the pool.
 *   The config must also be valid. Only this status carries a plan.
 * - not-ready: the curve still takes trades, or the config has errors.
 * - migrated: the migration has already run. This launch is never ready again.
 * - unknown: the evidence is missing, unusable or too old. This status wins over a config error, which stays listed.
 *
 * A completed curve never reopens, so even an old reading verifies the graduation. It does not
 * show that the migration is still to come, so that launch is unknown and not ready.
 *
 * The plan shows gross amounts. The view reports a venue fee separately and never deducts it.
 * Bark adds no fee. The zero-fee profile sets the protocol's surplus share to 0.
 */

import { isClaimNetwork, type ClaimNetwork } from "./claims.js";
import {
  planMigration, validateMigrationConfig,
  type MigrationConfig, type MigrationError, type MigrationInput, type MigrationPlan,
} from "./migration.js";

/** An older curve reading is stale. About a minute, the limit that the token page sets for a curve. */
export const LAUNCH_GRADUATION_STALE_AFTER_SLOTS = 150;

/** Both amounts must come from the same reading, even when one is zero. */
export interface LaunchMigrationFeeAmounts {
  readonly quoteLamports: bigint;
  /** Smallest units of the launched token. */
  readonly baseAmount: bigint;
}

/**
 * One reading of the launch's curve account. Pass the newest one.
 *
 * The status words are those of `CurveStatus` in @bark/venues. A `GraduationCurve` from there maps onto this
 * type: baseMint is the mint, realQuote is the quote reserve and targetQuote is the threshold.
 */
export interface LaunchGraduationEvidence {
  readonly network: ClaimNetwork;
  /** The launched token, as the curve account names it. */
  readonly mint: string;
  readonly slot: number;
  /** Only a finalized reading counts. */
  readonly commitment: "processed" | "confirmed" | "finalized";
  /** The curve's own status. "unknown" when the host cannot name it, for example after a venue upgrade. */
  readonly status: "funding" | "awaiting-migration" | "migrated" | "unknown";
  /** Required while the curve awaits its migration, and read only then. */
  readonly amounts?: Readonly<MigrationInput> | null;
  /** Venue charge for this mint at this slot. Omit when unread. */
  readonly venueFee?: LaunchMigrationFeeAmounts | null;
}

export interface LaunchMigrationRequest {
  readonly network: ClaimNetwork;
  readonly mint: string;
  /** The newest finalized slot that the host has seen, this reading's own slot included. */
  readonly asOfSlot: number;
  /** Null while the host has no reading. */
  readonly graduation: LaunchGraduationEvidence | null;
  readonly config: MigrationConfig;
}

/** The config's own values, unchanged even when they are invalid. Null where it states no text or number. */
export interface LaunchMigrationPolicy {
  readonly venue: string | null;
  readonly surplusCreatorBps: number | null;
  readonly surplusProtocolBps: number | null;
  readonly leftoverReceiver: string | null;
  readonly lockBps: number | null;
  readonly feeKeyOwner: string | null;
}

export type LaunchMigrationDoubt =
  | "no-evidence"
  | "wrong-network"
  | "wrong-mint"
  | "not-finalized"
  | "status-unknown"
  /** A field is missing or is no possible reading. */
  | "malformed-evidence"
  /** The curve calls itself complete and holds less than its threshold. */
  | "reserve-below-threshold"
  /** The curve reached its threshold but has no tokens reserved for the pool. */
  | "pool-inventory-empty"
  /** The slot to measure the age against is missing, or is older than the reading. */
  | "age-unknown"
  | "stale-evidence";

interface LaunchMigrationFacts {
  readonly ok: true;
  readonly network: ClaimNetwork;
  readonly mint: string;
  /** Slot of the finalized reading that was judged. Null when no reading could be judged. */
  readonly evidenceSlot: number | null;
  readonly policy: LaunchMigrationPolicy;
  /** The venue's surplus destination. This describes the rule and proves no payment. */
  readonly surplusSettlement: "pool" | "unknown";
  /** Only a current plan can have an observed charge. Neither leg is inferred. */
  readonly venueFee: { readonly status: "unknown" } | ({ readonly status: "observed" } & LaunchMigrationFeeAmounts);
  /** Every reason from validateMigrationConfig. An empty list means that the config is valid. */
  readonly configErrors: readonly Readonly<MigrationError>[];
}

export type LaunchMigrationView = LaunchMigrationFacts & (
  /** The plan's amounts are exact lamports and base units, from planMigration. */
  | { readonly status: "ready"; readonly graduation: "verified"; readonly plan: MigrationPlan }
  | { readonly status: "not-ready"; readonly graduation: "verified" | "not-graduated"; readonly plan: null }
  | { readonly status: "migrated"; readonly graduation: "verified"; readonly plan: null }
  | {
    readonly status: "unknown";
    readonly graduation: "verified" | "unknown";
    readonly plan: null;
    readonly reason: LaunchMigrationDoubt;
  }
);

export type LaunchMigrationReadiness =
  | LaunchMigrationView
  | { readonly ok: false; readonly reason: "network-not-allowed" | "mint-malformed" };

/** Lamports and token amounts are u64 on chain, so no account can hold a larger number. */
const U64_MAX = 18_446_744_073_709_551_615n;

/** Checks the shape only. All ones is the empty address of an account that was never written. */
const MINT = /^(?!1+$)[1-9A-HJ-NP-Za-km-z]{32,44}$/;

/** Reads each named own field once. An inherited, missing or unreadable field is undefined. */
function readOwn<K extends string>(value: unknown, names: readonly K[]): Readonly<Record<K, unknown>> {
  const fields = Object.create(null) as Record<K, unknown>;
  for (const name of names) {
    fields[name] = undefined;
    try {
      if (typeof value === "object" && value !== null && Object.hasOwn(value, name)) {
        fields[name] = (value as Record<K, unknown>)[name];
      }
    } catch {
      // A getter or proxy that throws states nothing. The checks below then name what is missing.
    }
  }
  return fields;
}

function text(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function rate(value: unknown): number | null {
  return typeof value === "number" ? value : null;
}

function isU64(value: unknown): value is bigint {
  return typeof value === "bigint" && value >= 0n && value <= U64_MAX;
}

const UNKNOWN_FEE = Object.freeze({ status: "unknown" } as const);

function readVenueFee(graduation: unknown): LaunchMigrationFacts["venueFee"] {
  const { venueFee } = readOwn(graduation, ["venueFee"]);
  const { quoteLamports, baseAmount } = readOwn(venueFee, ["quoteLamports", "baseAmount"]);
  return isU64(quoteLamports) && isU64(baseAmount)
    ? Object.freeze({ status: "observed", quoteLamports, baseAmount })
    : UNKNOWN_FEE;
}

function isSlot(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

/** The one copy that is both validated and shown, so the view names exactly what was checked. */
function readPolicy(config: unknown): LaunchMigrationPolicy {
  const stated = readOwn(config, [
    "venue", "surplusCreatorBps", "surplusProtocolBps", "leftoverReceiver", "lockBps", "feeKeyOwner",
  ]);
  return Object.freeze({
    venue: text(stated.venue),
    surplusCreatorBps: rate(stated.surplusCreatorBps),
    surplusProtocolBps: rate(stated.surplusProtocolBps),
    leftoverReceiver: text(stated.leftoverReceiver),
    lockBps: rate(stated.lockBps),
    feeKeyOwner: text(stated.feeKeyOwner),
  });
}

/** Null unless every amount is stated. A threshold of 0 is refused, since every curve reaches it. */
function readAmounts(value: unknown): MigrationInput | null {
  const { quoteReserveLamports, thresholdLamports, leftoverBase, poolBase } =
    readOwn(value, ["quoteReserveLamports", "thresholdLamports", "leftoverBase", "poolBase"]);
  return isU64(quoteReserveLamports) && isU64(thresholdLamports) && thresholdLamports > 0n &&
      isU64(leftoverBase) && isU64(poolBase)
    ? { quoteReserveLamports, thresholdLamports, leftoverBase, poolBase }
    : null;
}

type Verdict = { readonly slot: number | null } & (
  | { readonly stage: "completed"; readonly amounts: MigrationInput }
  | { readonly stage: "funding" | "migrated" }
  | { readonly stage: "unknown"; readonly graduation: "verified" | "unknown"; readonly reason: LaunchMigrationDoubt }
);

/** What the evidence proves about this launch, whatever its config says. */
function judgeEvidence(evidence: unknown, network: ClaimNetwork, mint: string, asOfSlot: unknown): Verdict {
  const doubt = (
    reason: LaunchMigrationDoubt, slot: number | null = null, graduation: "verified" | "unknown" = "unknown",
  ): Verdict => ({ stage: "unknown", slot, graduation, reason });

  if (evidence === null || evidence === undefined) return doubt("no-evidence");
  const read = readOwn(evidence, ["network", "mint", "slot", "commitment", "status", "amounts"]);
  const { slot, status } = read;
  if (read.network !== network) return doubt("wrong-network");
  if (read.mint !== mint) return doubt("wrong-mint");
  if (read.commitment !== "finalized") return doubt("not-finalized");
  if (!isSlot(slot)) return doubt("malformed-evidence");
  // Final and irreversible, so its age does not matter.
  if (status === "migrated") return { stage: "migrated", slot };
  if (status !== "funding" && status !== "awaiting-migration") return doubt("status-unknown", slot);

  const age = isSlot(asOfSlot) && asOfSlot >= slot ? asOfSlot - slot : null;
  const aged = age === null ? "age-unknown" : age > LAUNCH_GRADUATION_STALE_AFTER_SLOTS ? "stale-evidence" : null;
  if (status === "funding") return aged === null ? { stage: "funding", slot } : doubt(aged, slot);

  const amounts = readAmounts(read.amounts);
  if (amounts === null) return doubt("malformed-evidence", slot);
  if (amounts.quoteReserveLamports < amounts.thresholdLamports) return doubt("reserve-below-threshold", slot);
  if (aged !== null) return doubt(aged, slot, "verified");
  if (amounts.poolBase === 0n) return doubt("pool-inventory-empty", slot, "verified");
  return { stage: "completed", slot, amounts };
}

/** Judges one launch. No input makes it throw. A bad request is refused, and bad evidence is unknown. */
export function viewLaunchMigrationReadiness(request: LaunchMigrationRequest): LaunchMigrationReadiness {
  const { network, mint, asOfSlot, graduation, config } =
    readOwn(request, ["network", "mint", "asOfSlot", "graduation", "config"]);
  if (!isClaimNetwork(network)) return Object.freeze({ ok: false, reason: "network-not-allowed" });
  if (typeof mint !== "string" || !MINT.test(mint)) return Object.freeze({ ok: false, reason: "mint-malformed" });

  const policy = readPolicy(config);
  const checked = policy as MigrationConfig; // Not yet proven. The errors below say whether it is one.
  const configErrors = validateMigrationConfig(checked);
  const verdict = judgeEvidence(graduation, network, mint, asOfSlot);
  const facts: LaunchMigrationFacts = {
    ok: true, network, mint, evidenceSlot: verdict.slot, policy, configErrors,
    surplusSettlement: policy.venue === "cpmm" ? "pool" : "unknown",
    venueFee: UNKNOWN_FEE,
  };

  switch (verdict.stage) {
    case "unknown":
      return Object.freeze({ ...facts, status: "unknown", graduation: verdict.graduation, plan: null, reason: verdict.reason });
    case "migrated":
      return Object.freeze({ ...facts, status: "migrated", graduation: "verified", plan: null });
    case "funding":
      return Object.freeze({ ...facts, status: "not-ready", graduation: "not-graduated", plan: null });
    case "completed":
      return configErrors.length > 0
        ? Object.freeze({ ...facts, status: "not-ready", graduation: "verified", plan: null })
        : Object.freeze({
          ...facts, status: "ready", graduation: "verified",
          venueFee: readVenueFee(graduation), plan: planMigration(verdict.amounts, checked),
        });
  }
}
