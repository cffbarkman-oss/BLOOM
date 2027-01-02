/**
 * Read-only view for a partner's embed: can the user still take an embedded token back out of a bridge's escrow?
 *
 *   const timeline = bridgeTransferTimeline(transfer, observations); // @bark/lifecycle
 *   escrowRecoveryEmbedView({ timeline, escrow }, { provider, transferId, sourceNetwork, destinationNetwork },
 *     request.mint, nowSeconds); // `request` is what `verifyEmbed` accepted.
 *
 * `bridgeStatusEmbedView` judges the evidence, so both views always agree. This view adds three rules:
 *
 * - One token. The signature of an embed covers one mint. Escrow that holds any other token is refused.
 * - Devnet only. The escrow is on Solana devnet and the delivery goes to a listed EVM test network. A transfer
 *   in the other direction is refused too, because its escrow holds the token of the other network.
 * - Unknown is unavailable. Recoverable needs fresh readings and the host's finding that the user controls the escrow.
 *
 * | Timeline status                      | View                            |
 * | ------------------------------------ | ------------------------------- |
 * | in-transit, expired                  | recoverable                     |
 * | refunding                            | refunding                       |
 * | refunded                             | refunded                        |
 * | completed                            | delivered                       |
 * | awaiting-source, delivering, unknown | unavailable, `recovery-unknown` |
 *
 * A status that contradicts its reason is `recovery-unknown` too. So is one that is too old, unless it is final.
 *
 * The result is plain data. It has no action, link, callback or transaction. It shows no amount, wallet or order id.
 * Take the expected transfer from the signed-in user's own record. The embed URL does not sign one.
 * Showing this to users waits for the legal answer on provider terms (BRIDGE2, 24 Dec 2026).
 */

import {
  at, bridgeStatusEmbedView,
  type BridgeRecovery, type BridgeStatusEmbedView, type BridgeStatusReading, type BridgeStatusTransfer,
  type BridgeStatusUnavailableReason,
} from "./bridge-status-embed.js";
import { isMint, isObject } from "./market-ticket-embed.js";

/** Every timeline status that settles the recovery. All others are unavailable. */
const SETTLING_STATUSES = ["in-transit", "expired", "refunding", "refunded", "completed"] as const;

const UNAVAILABLE_MESSAGE = "Escrow recovery unavailable. Outcome unknown. Don't retry.";

/** Why nothing is shown. Each reason is a fixed code that repeats no input. */
export type EscrowRecoveryUnavailableReason =
  | BridgeStatusUnavailableReason
  /** The escrow is not on Solana devnet, or the delivery does not go to an EVM test network. */
  | "network-not-devnet"
  /** The escrow holds another token than the embed was signed for. */
  | "token-not-embedded"
  /** The evidence does not settle whether the funds can be recovered. `details` says why. */
  | "recovery-unknown";

/** A settled status view. Its other fields are described at `BridgeStatusEmbedView`. */
type SettledStatus = Omit<Extract<BridgeStatusEmbedView, { state: "status" }>, "state" | "recovery">;

export type EscrowRecoveryEmbedView =
  | SettledStatus & {
    readonly state: "recovery";
    /** The token in escrow. It is always the mint of the embed. */
    readonly mint: string;
    /** The status of the timeline, word for word. */
    readonly transferStatus: typeof SETTLING_STATUSES[number];
    /** Only "recoverable" means that a refund is still possible. */
    readonly recovery: Exclude<BridgeRecovery, "unknown">;
  }
  | {
    readonly state: "unavailable";
    /** For the host. The page shows `message` and `details`. */
    readonly reason: EscrowRecoveryUnavailableReason;
    readonly message: typeof UNAVAILABLE_MESSAGE;
    /** Why the recovery is unknown, one fixed line each. Empty for every other reason. */
    readonly details: readonly string[];
    /** A loaded widget must stop showing `details` at this Unix second. Null when they do not age. */
    readonly staleAt: number | null;
  };

function unavailable(
  reason: EscrowRecoveryUnavailableReason, details: readonly string[] = [], staleAt: number | null = null,
): EscrowRecoveryEmbedView {
  return Object.freeze({ state: "unavailable", reason, message: UNAVAILABLE_MESSAGE, details: Object.freeze(details), staleAt });
}

/**
 * Copies what the view uses, and reads each field once. The mint and the status are checked in two places.
 * Without a copy, an object that changes between two reads could pair the mint of one transfer with the
 * status of another.
 */
function copyReading(reading: unknown) {
  const timeline = at(reading, "timeline"), seen = at(timeline, "transfer"), steps = at(timeline, "steps");
  const escrowed = at(seen, "sent", "asset"), status = at(timeline, "status");
  const copy = {
    escrow: at(reading, "escrow"),
    timeline: {
      transfer: isObject(seen) ? {
        provider: at(seen, "provider"),
        transferId: at(seen, "transferId"),
        sent: { asset: { chain: at(escrowed, "chain") } },
        minimumReceived: { asset: { chain: at(seen, "minimumReceived", "asset", "chain") } },
      } : undefined,
      status,
      reason: at(timeline, "reason"),
      refundShortfall: at(timeline, "refundShortfall"),
      steps: at(steps, "length") === 4
        ? ["0", "1", "2", "3"].map(index => ({ evidence: { observedAt: at(steps, index, "evidence", "observedAt") } })) : [],
    },
  };
  // The fields are still unchecked. `bridgeStatusEmbedView` checks each of them.
  return { copy: copy as BridgeStatusReading, mint: at(escrowed, "assetId"), status };
}

/**
 * The recovery of one bridge transfer at `nowSeconds`, a Unix second from the trusted server clock.
 *
 * `transfer` is the transfer that the page is about, and `embedMint` is the mint of the verified embed request.
 * The inputs may be decoded data. Malformed input gives a reason and does not throw. The result is frozen
 * plain JSON data.
 */
export function escrowRecoveryEmbedView(
  reading: BridgeStatusReading, transfer: BridgeStatusTransfer, embedMint: string, nowSeconds: number,
): EscrowRecoveryEmbedView {
  const { copy, mint, status } = copyReading(reading);
  const view = bridgeStatusEmbedView(copy, transfer, nowSeconds);
  if (view.state === "unavailable") return unavailable(view.reason);

  // The networks of the view are those of the timeline. A reading of any other network got no status above.
  if (view.source.id !== "solana:devnet" || !view.destination.id.startsWith("eip155:")) return unavailable("network-not-devnet");
  // Two missing mints are equal, so equality alone proves nothing.
  if (!isMint(mint) || mint !== embedMint) return unavailable("token-not-embedded");

  const { recovery } = view, transferStatus = SETTLING_STATUSES.find(known => known === status);
  if (recovery === "unknown" || transferStatus === undefined) return unavailable("recovery-unknown", view.details, view.staleAt);
  return Object.freeze({ ...view, state: "recovery", mint, transferStatus, recovery });
}
