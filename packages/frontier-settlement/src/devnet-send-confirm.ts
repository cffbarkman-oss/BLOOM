import { isDeepStrictEqual } from "node:util";
import { ClusterNotAllowed, requireCluster } from "@bark/frontier-gates/cluster";
import { decodeBase58, isBase58, isReadRecord, SolanaRpc, type FetchLike } from "@bark/solana";

export const UNKNOWN = Object.freeze({ outcome: "unknown", retry: false, message: "Outcome unknown. Don't retry." } as const);

export type DevnetConfirmation =
  | typeof UNKNOWN
  | { readonly outcome: "confirmed" | "failed"; readonly slot: number; readonly retry: false };

export interface DevnetConfirmationTransport {
  readonly endpoint: string;
  /** One request per invocation. The host supplies a fetch without retries. */
  readonly fetch: FetchLike;
}

/** Base58 of exactly 32 or 64 bytes. Each byte value has only one such text. */
export function isBase58Bytes(value: unknown, size: 32 | 64): value is string {
  return typeof value === "string" && value.length >= size && value.length <= (size === 64 ? 88 : 44) &&
    isBase58(value) && decodeBase58(value).length === size;
}

/** A usable signature or address. All zeros is an empty signature slot, or the system program. */
export function isPublicId(value: unknown, size: 32 | 64): value is string {
  return isBase58Bytes(value, size) && /[^1]/.test(value);
}

// A JSON field must be an own data property. Never infer success from a prototype.
function field(record: object, key: string): unknown {
  return Object.getOwnPropertyDescriptor(record, key)?.value;
}

// Solana encodes transaction errors as a variant name or a single tagged value.
function isTransactionError(value: unknown): boolean {
  const name = /^[A-Z][A-Za-z0-9]*$/;
  if (typeof value === "string") return name.test(value);
  if (!isReadRecord(value)) return false;
  const keys = Object.keys(value);
  return keys.length === 1 && name.test(keys[0]) && field(value, keys[0]) != null;
}

function classify(receipt: Record<string, unknown> | null, signature: string): DevnetConfirmation {
  if (receipt === null) return UNKNOWN;
  const slot = field(receipt, "slot");
  const version = field(receipt, "version");
  if (typeof slot !== "number" || !Number.isSafeInteger(slot) || slot < 0 ||
      (version !== "legacy" && version !== 0)) return UNKNOWN;

  // Only the first signature identifies the transaction, even for multiple signers.
  const transaction = field(receipt, "transaction");
  if (!isReadRecord(transaction)) return UNKNOWN;
  const signatures = field(transaction, "signatures");
  if (!Array.isArray(signatures) || field(signatures, "0") !== signature) return UNKNOWN;

  const meta = field(receipt, "meta");
  if (!isReadRecord(meta)) return UNKNOWN;
  const err = field(meta, "err");
  if (err !== null && !isTransactionError(err)) return UNKNOWN;
  // The deprecated status may corroborate err. It can never replace it.
  if (Object.hasOwn(meta, "status") &&
      !isDeepStrictEqual(field(meta, "status"), err === null ? { Ok: null } : { Err: err })) return UNKNOWN;

  return Object.freeze({ outcome: err === null ? "confirmed" : "failed", slot, retry: false });
}

/** One answer and the finalized receipt it came from. While the outcome is unknown, the receipt proves nothing. */
export interface DevnetSendReading {
  readonly confirmation: DevnetConfirmation;
  readonly receipt: Readonly<Record<string, unknown>> | null;
}

const UNREAD: DevnetSendReading = Object.freeze({ confirmation: UNKNOWN, receipt: null });

/**
 * Check an already submitted transaction once. A cluster refusal rejects before lookup.
 * A finalized getTransaction receipt carries the signature as well as the execution status.
 * Missing evidence leaves the send unresolved. "confirmed" says nothing about amounts:
 * reconcileDevnetSettlement compares the balances of that receipt with an approved intent.
 */
export async function confirmDevnetSend(
  cluster: string, signature: string, transport: DevnetConfirmationTransport,
): Promise<DevnetConfirmation> {
  return (await readDevnetSend(cluster, signature, transport)).confirmation;
}

/** The lookup of confirmDevnetSend, for callers in this package that need the receipt too. */
export async function readDevnetSend(
  cluster: string, signature: string, transport: DevnetConfirmationTransport,
): Promise<DevnetSendReading> {
  if (cluster !== "devnet") throw new ClusterNotAllowed("Devnet confirmation requires devnet");
  if (!isPublicId(signature, 64)) return UNREAD;

  // Pin both reads to one transport. A redirect could bypass the genesis check.
  let rpc: SolanaRpc;
  let genesis: string;
  try {
    const { endpoint, fetch } = transport;
    if (typeof endpoint !== "string" || !endpoint || typeof fetch !== "function") return UNREAD;
    rpc = new SolanaRpc({
      endpoint, maxRetries: 0,
      fetch: (url, init) => fetch(url, { ...init, redirect: "error" }),
    });
    genesis = await rpc.getGenesisHash();
  } catch {
    return UNREAD;
  }

  await requireCluster({ getGenesisHash: async () => genesis }, "devnet");
  try {
    const receipt = await rpc.getFinalizedReceipt(signature);
    return { confirmation: classify(receipt, signature), receipt };
  } catch {
    // Transport failures and unreadable replies prove nothing about execution.
    return UNREAD;
  }
}
