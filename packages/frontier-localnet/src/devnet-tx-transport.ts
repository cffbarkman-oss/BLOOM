import { isProxy, isSharedArrayBuffer, isUint8Array } from "node:util/types";
import { requireCluster } from "@bark/frontier-gates/cluster";
import { detectTransactionVersion, encodeBase58 } from "@bark/solana";

/** Exact fields required from the adapter after observing execution. */
export interface DevnetTxConfirmation {
  /** Base58 transaction id from the first signature. */
  readonly signature: string;
  readonly confirmationStatus: "confirmed" | "finalized";
  readonly execution: "succeeded" | "failed";
}

/**
 * Trusted adapter bound to one fixed endpoint for both operations.
 * Submit once with signature preflight enabled. Only reads may follow submission.
 * Map absent or ambiguous execution evidence to "unknown".
 */
export interface DevnetTxSender {
  getGenesisHash(signal: AbortSignal): Promise<string>;
  sendAndConfirm(signedTransaction: Uint8Array, options: {
    readonly signal: AbortSignal;
    readonly maxRetries: 0;
    readonly skipPreflight: false;
  }): Promise<DevnetTxConfirmation | "timeout" | "unknown">;
}

export type DevnetTxOutcome =
  | { readonly status: "refused"; readonly reason: "invalid-transaction" | "cluster" | "sender" }
  | { readonly status: "confirmed" | "failed" | "outcome-unknown" };

const PACKET_BYTES = 1232;
const SIGNATURE_BYTES = 64;
const DEADLINE_MS = 30_000;

// Snapshot the view before handing control to the adapter. Check the signature
// envelope only. The caller verifies signatures and authorizes the exact message.
function signedPacket(input: Uint8Array): Uint8Array | undefined {
  if (!isUint8Array(input) || isSharedArrayBuffer(input.buffer) || input.byteLength > PACKET_BYTES) return;
  const bytes = new Uint8Array(input);
  if (bytes.length > PACKET_BYTES) return;
  const detected = detectTransactionVersion(bytes);
  if (detected.version !== "legacy" && detected.version !== 0) return;

  // Both counts fit one byte within the packet limit.
  const count = bytes[0]!;
  const versioned = detected.version === 0;
  const header = detected.messageOffset + (versioned ? 1 : 0);
  if (count === 0 || detected.messageOffset !== 1 + count * SIGNATURE_BYTES || header + 4 > bytes.length) return;
  const accounts = bytes[header + 3]!;
  // Header, accounts, blockhash, instruction count and optional lookup count.
  const minimum = header + 4 + accounts * 32 + 32 + 1 + (versioned ? 1 : 0);
  if (bytes[header] !== count || bytes[header + 1]! >= count || accounts < count ||
      bytes[header + 2]! > accounts - count || minimum > bytes.length) return;
  for (let start = 1; start < detected.messageOffset; start += SIGNATURE_BYTES) {
    if (!bytes.subarray(start, start + SIGNATURE_BYTES).some(Boolean)) return;
  }
  return bytes;
}

function executionOutcome(reply: unknown, signature: string): DevnetTxOutcome {
  const unknown = { status: "outcome-unknown" } as const;
  if (!reply || typeof reply !== "object" || isProxy(reply) || Array.isArray(reply)) return unknown;
  const prototype = Object.getPrototypeOf(reply);
  if ((prototype !== Object.prototype && prototype !== null) || Reflect.ownKeys(reply).length !== 3) return unknown;
  // Only accept the adapter's three own data fields. Never invoke evidence getters.
  const field = (name: keyof DevnetTxConfirmation) => Object.getOwnPropertyDescriptor(reply, name)?.value;
  const commitment = field("confirmationStatus");
  if (field("signature") !== signature || (commitment !== "confirmed" && commitment !== "finalized")) return unknown;
  switch (field("execution")) {
    case "succeeded": return { status: "confirmed" };
    case "failed": return { status: "failed" };
    default: return unknown;
  }
}

/**
 * One attempt per call with a shared 30-second deadline.
 * Refusal means the send method was never called.
 * On outcome-unknown, do not retry. Reconcile using the original transaction id.
 */
export async function submitDevnetTransaction(
  signedTransaction: Uint8Array, sender: DevnetTxSender,
): Promise<DevnetTxOutcome> {
  let bytes: Uint8Array | undefined;
  try { bytes = signedPacket(signedTransaction); } catch { /* Detached or unreadable view. */ }
  if (!bytes) return { status: "refused", reason: "invalid-transaction" };
  if (!sender || typeof sender !== "object") return { status: "refused", reason: "sender" };
  const signature = encodeBase58(bytes.subarray(1, 1 + SIGNATURE_BYTES));

  const controller = new AbortController();
  const { signal } = controller;
  let timer: ReturnType<typeof setTimeout>;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error("Devnet transaction deadline exceeded"));
      controller.abort();
    }, DEADLINE_MS);
  });

  let dispatched = false;
  try {
    const { getGenesisHash, sendAndConfirm } = sender;
    if (typeof getGenesisHash !== "function" || typeof sendAndConfirm !== "function") {
      return { status: "refused", reason: "sender" };
    }
    // Race only the read. Late genesis evidence cannot trigger a background write.
    const provider = { getGenesisHash: () => getGenesisHash.call(sender, signal) };
    await Promise.race([requireCluster(provider, "devnet"), deadline]);
    if (signal.aborted || sender.sendAndConfirm !== sendAndConfirm || sender.getGenesisHash !== getGenesisHash) {
      return { status: "refused", reason: "sender" };
    }

    dispatched = true;
    const pending = sendAndConfirm.call(sender, bytes, { signal, maxRetries: 0, skipPreflight: false });
    const reply = await Promise.race([pending, deadline]);
    return signal.aborted ? { status: "outcome-unknown" } : executionOutcome(reply, signature);
  } catch {
    // The adapter might transmit the packet before throwing synchronously.
    return dispatched ? { status: "outcome-unknown" } : { status: "refused", reason: "cluster" };
  } finally {
    clearTimeout(timer!);
  }
}
