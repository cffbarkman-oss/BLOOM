import { isUint8Array } from "node:util/types";
import { requireCluster, type GenesisProvider } from "@bark/frontier-gates/cluster";
import { isBoundDevnetWallet, type BoundDevnetWallet } from "@bark/frontier-gates/keys";
import { profile } from "@bark/frontier-gates/profile";
import { bytesEqual } from "@bark/solana";
import { verifies } from "./proof.js";
import { qualificationOnly } from "./session.js";
import { fixtureBlockhash, inspectUnsigned } from "./transaction.js";

// The offline profile may use this fixed synthetic payer. On devnet only a bound wallet names the payer.
const fixturePayer = "4zvwRjXUKGfvwnParsHAS3HuSVzV5cA4McphgmoCtajS";

export interface DevnetPreview {
  readonly chain: "solana:devnet";
  readonly recentHashHex: string;
  readonly networkFeeLamports: bigint;
  /** Serialized Solana message shown for approval, without the signature vector. */
  readonly message: Uint8Array;
}

/** Supplied by the caller at handoff. The key stays with the external signer. */
export interface DevnetTestKey {
  readonly kind: "devnet-test";
  readonly publicKey: string;
  sign(message: Uint8Array): Uint8Array | Promise<Uint8Array>;
}

/** All observations must come from the same trusted rehearsal endpoint. */
export interface DevnetCluster extends GenesisProvider {
  isBlockhashValid(recentHashHex: string): Promise<boolean>;
  observeFee(message: Uint8Array): Promise<bigint | null>;
}

/** The preview a session still holds for signing. The message is a detached copy. */
export interface AcceptedPreview {
  readonly payer: string;
  readonly message: Uint8Array;
  readonly recentHashHex: string;
}

const present = Symbol("present the accepted preview");

/** Made only by createDevnetSignerSession. */
export interface DevnetSignerSession {
  /** Signs the accepted message once. Any attempt consumes the preview. */
  sign(message: Uint8Array, key: DevnetTestKey): Promise<Uint8Array>;
  /** Module-private. A look-alike fails to compile and is refused at run time. */
  readonly [present]: () => void;
}

// Written only by a session of this module, while acceptedPreview is asking it.
let presented: { readonly by: DevnetSignerSession; readonly preview: AcceptedPreview } | undefined;
function takePresented() {
  const answer = presented;
  presented = undefined;
  return answer;
}

/**
 * Undefined once signing has started, and for anything that is not itself a session made here.
 * A copy, proxy or derived object may reach the real session. The answer then names that session, not the caller.
 */
export function acceptedPreview(session: DevnetSignerSession): AcceptedPreview | undefined {
  takePresented();
  try {
    session[present]();
  } catch {
    // Not a session. The caller's object can throw anything.
  }
  const answer = takePresented();
  return answer !== undefined && answer.by === session ? answer.preview : undefined;
}

// Read the native view length before copying. Callers can shadow length.
export function viewLength(bytes: Uint8Array): number {
  return Reflect.get(Uint8Array.prototype, "length", bytes);
}

function snapshot(preview: DevnetPreview, payer: string) {
  try {
    const { chain, recentHashHex, message, networkFeeLamports } = preview;
    if (chain !== "solana:devnet" || typeof recentHashHex !== "string" || !/^[0-9a-f]{64}$/.test(recentHashHex)
        || (profile === "test" && recentHashHex !== fixtureBlockhash)
        || !isUint8Array(message) || viewLength(message) > 1232 - 65) throw Error();
    const expected = new Uint8Array(message);
    // Supply one empty signature slot to the existing legacy/v0 transfer reader.
    const header = new Uint8Array(65);
    header[0] = 1;
    const { amount } = inspectUnsigned(Buffer.concat([header, expected]), payer, recentHashHex);
    // R1–R5 cap for one plain transfer. No priority fee, rent or Bark fee.
    if (typeof networkFeeLamports !== "bigint" || networkFeeLamports < 0n
        || amount === 0n || amount + networkFeeLamports > 500_000_000n) throw Error();
    return { expected, recentHashHex, networkFeeLamports, amount };
  } catch {
    throw Error("Devnet preview refused");
  }
}

/**
 * One reviewed transfer per session. Returns only a detached Ed25519 signature.
 * openDevnetWallet made the wallet, so the owner-approved plan names the payer. Its budget is reserved before the key is used.
 */
export function createDevnetSignerSession(preview: DevnetPreview, cluster: DevnetCluster, wallet?: BoundDevnetWallet): DevnetSignerSession {
  qualificationOnly();
  if (wallet === undefined ? profile !== "test" : !isBoundDevnetWallet(wallet)) throw Error("Devnet wallet binding required");
  const payer = wallet?.address ?? fixturePayer;
  let pending: ReturnType<typeof snapshot> | undefined = snapshot(preview, payer);
  const session: DevnetSignerSession = Object.freeze({
    [present]() {
      if (!pending) return;
      const { expected, recentHashHex } = pending;
      presented = { by: session, preview: { payer, message: expected.slice(), recentHashHex } };
    },
    async sign(message: Uint8Array, key: DevnetTestKey): Promise<Uint8Array> {
      if (!pending) throw Error("Devnet preview consumed");
      const { expected, recentHashHex, networkFeeLamports, amount } = pending;
      pending = undefined; // Consume before calling out, even on failure.
      const requireUnchanged = () => {
        if (!isUint8Array(message) || viewLength(message) !== expected.length
            || !bytesEqual(expected, new Uint8Array(message))) throw Error("Preview message changed");
      };
      requireUnchanged();

      // Solana messages carry a blockhash but no cluster identity.
      await requireCluster(cluster, "devnet");
      try {
        if (await cluster.isBlockhashValid(recentHashHex) !== true) throw Error();
      } catch {
        throw Error("Devnet blockhash unavailable");
      }
      try {
        if (await cluster.observeFee(expected.slice()) !== networkFeeLamports) throw Error();
      } catch {
        throw Error("Devnet network fee unconfirmed");
      }
      await requireCluster(cluster, "devnet");
      requireUnchanged();
      let signature: Uint8Array;
      try {
        if (key.kind !== "devnet-test" || key.publicKey !== payer) throw Error();
      } catch {
        throw Error("Devnet signer refused");
      }
      // Stored before the key is used. Any later failure leaves the reservation open and stops the wallet.
      const reservation = await wallet?.reserve(expected, { amount, networkFee: networkFeeLamports, priorityFee: 0n, tip: 0n, rent: 0n });
      requireUnchanged();
      // The budget may have been lost since then. Nothing waits between this check and the call of the key.
      wallet?.requireReserved(reservation!, expected);
      try {
        const reply = await key.sign(expected.slice());
        if (!isUint8Array(reply) || reply.length !== 64) throw Error();
        signature = new Uint8Array(reply);
        if (!verifies(payer, expected, signature)) throw Error();
        wallet?.signed(reservation!, expected, signature);
      } catch {
        // Wallet errors can contain private details. Never attach the cause.
        throw Error("Devnet signer refused");
      }
      requireUnchanged();
      return signature;
    },
  });
  return session;
}
