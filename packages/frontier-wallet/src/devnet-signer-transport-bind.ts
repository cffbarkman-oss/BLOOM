import { isUint8Array } from "node:util/types";
import { requireCluster } from "@bark/frontier-gates/cluster";
import { bytesEqual } from "@bark/solana";
import { acceptedPreview, viewLength, type DevnetSignerSession } from "./devnet-signer-session.js";
import { digest } from "./proof.js";
import { inspectUnsigned } from "./transaction.js";

export { createDevnetSignerSession } from "./devnet-signer-session.js";
export type { DevnetCluster, DevnetPreview, DevnetSignerSession, DevnetTestKey } from "./devnet-signer-session.js";

/** The endpoint that will carry the transaction. Binding reads its genesis hash and nothing else. */
export interface DevnetBindingCluster {
  getGenesisHash(signal: AbortSignal): Promise<string>;
}

/** Evidence that these exact bytes match one live session on devnet. It grants no signing or sending authority. */
export interface DevnetUnsignedBinding {
  readonly status: "bound";
  readonly signed: false;
  readonly chain: "solana:devnet";
  readonly payer: string;
  readonly recentHashHex: string;
  /** SHA-256 of the message that the session will sign. */
  readonly messageDigest: string;
  /** One empty signature slot, then the message. Each call returns a new copy. */
  unsignedTransaction(): Uint8Array;
}

export interface DevnetBindingRefusal {
  readonly status: "refused";
  /**
   * - `session`: not made by createDevnetSignerSession, or its preview is already spent.
   * - `preview`: the length or the message differs from the accepted preview, for example in payer or blockhash.
   * - `transaction`: not bytes, or not exactly one empty signature slot.
   * - `cluster`: the endpoint is missing, unreadable, too slow or not devnet.
   */
  readonly reason: "session" | "preview" | "transaction" | "cluster";
}

const SIGNATURE_LIST_BYTES = 65;
const GENESIS_DEADLINE_MS = 30_000;

function refuse(reason: DevnetBindingRefusal["reason"]): DevnetBindingRefusal {
  return Object.freeze({ status: "refused", reason });
}

// A silent endpoint must become a refusal. Late evidence loses the race.
async function servesDevnet(cluster: DevnetBindingCluster): Promise<boolean> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout>;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(Error("Devnet genesis deadline exceeded"));
      controller.abort();
    }, GENESIS_DEADLINE_MS);
  });
  try {
    const provider = { getGenesisHash: () => cluster.getGenesisHash(controller.signal) };
    await Promise.race([requireCluster(provider, "devnet"), deadline]);
    return true;
  } catch {
    // Provider errors can hold endpoint credentials. Report the refusal only.
    return false;
  } finally {
    clearTimeout(timer!);
  }
}

/**
 * Bind an unsigned transaction to a live devnet signer session, before any transport step.
 * This never signs, sends or consumes the session, and it takes no key.
 * session.sign still checks the key, blockhash and network fee. Transport must check genesis again.
 */
export async function bindDevnetSignerTransport(
  unsignedTransaction: Uint8Array, session: DevnetSignerSession, cluster: DevnetBindingCluster,
): Promise<DevnetUnsignedBinding | DevnetBindingRefusal> {
  // Local checks come first. A transaction they refuse causes no network read.
  const accepted = acceptedPreview(session);
  if (!accepted) return refuse("session");
  const { payer, message, recentHashHex } = accepted;
  if (!isUint8Array(unsignedTransaction)) return refuse("transaction");
  if (viewLength(unsignedTransaction) !== SIGNATURE_LIST_BYTES + message.length) return refuse("preview");

  // Check and keep one private copy. The caller can change its own bytes during the read below.
  const wire = Buffer.concat([new Uint8Array(unsignedTransaction)]);
  if (!bytesEqual(message, wire.subarray(SIGNATURE_LIST_BYTES))) return refuse("preview");
  try {
    inspectUnsigned(wire, payer, recentHashHex);
  } catch {
    // The message already equals an inspected preview. Only the signature list can fail here.
    return refuse("transaction");
  }

  if (!await servesDevnet(cluster)) return refuse("cluster");
  // Signing may have started during the read. A spent preview cannot be bound.
  if (!acceptedPreview(session)) return refuse("session");
  return Object.freeze({
    status: "bound", signed: false, chain: "solana:devnet", payer, recentHashHex, messageDigest: digest(message),
    unsignedTransaction: () => new Uint8Array(wire),
  });
}
