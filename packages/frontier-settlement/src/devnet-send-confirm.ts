import { isDeepStrictEqual } from "node:util";
import { ClusterNotAllowed, requireCluster } from "@bark/frontier-gates/cluster";
import { decodeBase58, isBase58, isReadRecord, SolanaRpc, type FetchLike } from "@bark/solana";

const UNKNOWN = Object.freeze({ outcome: "unknown", retry: false, message: "Outcome unknown. Don't retry." } as const);

export type DevnetConfirmation =
  | typeof UNKNOWN
  | { readonly outcome: "confirmed" | "failed"; readonly slot: number; readonly retry: false };

export interface DevnetConfirmationTransport {
  readonly endpoint: string;
  /** One request per invocation. The host supplies a fetch without retries. */
  readonly fetch: FetchLike;
}

function isTransactionId(value: unknown): value is string {
  if (typeof value !== "string" || value.length < 64 || value.length > 88 || !isBase58(value)) return false;
  const bytes = decodeBase58(value);
  // An empty signature slot is not a submitted transaction.
  return bytes.length === 64 && bytes.some(byte => byte !== 0);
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

/**
 * Check an already submitted transaction once. A cluster refusal rejects before lookup.
 * A finalized getTransaction receipt carries the signature as well as the execution status.
 * Missing evidence leaves the send unresolved. Balance reconciliation remains separate.
 */
export async function confirmDevnetSend(
  cluster: string, signature: string, transport: DevnetConfirmationTransport,
): Promise<DevnetConfirmation> {
  if (cluster !== "devnet") throw new ClusterNotAllowed("Devnet confirmation requires devnet");
  if (!isTransactionId(signature)) return UNKNOWN;

  // Pin both reads to one transport. A redirect could bypass the genesis check.
  let rpc: SolanaRpc;
  let genesis: string;
  try {
    const { endpoint, fetch } = transport;
    if (typeof endpoint !== "string" || !endpoint || typeof fetch !== "function") return UNKNOWN;
    rpc = new SolanaRpc({
      endpoint, maxRetries: 0,
      fetch: (url, init) => fetch(url, { ...init, redirect: "error" }),
    });
    genesis = await rpc.getGenesisHash();
  } catch {
    return UNKNOWN;
  }

  await requireCluster({ getGenesisHash: async () => genesis }, "devnet");
  try {
    return classify(await rpc.getFinalizedReceipt(signature), signature);
  } catch {
    // Transport failures and unreadable replies prove nothing about execution.
    return UNKNOWN;
  }
}
