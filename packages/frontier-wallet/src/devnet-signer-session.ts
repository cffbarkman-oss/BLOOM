import { isUint8Array } from "node:util/types";
import { requireCluster, type GenesisProvider } from "@bark/frontier-gates/cluster";
import { profile } from "@bark/frontier-gates/profile";
import { bytesEqual } from "@bark/solana";
import { verifies } from "./proof.js";
import { qualificationOnly } from "./session.js";
import { fixtureBlockhash, inspectUnsigned } from "./transaction.js";

// Public pin from frontier-gates/src/keys.ts (module-private there).
// The offline profile has a separate, fixed synthetic payer.
const devnetPayer = "FFJ3H7Dc1ardw88RuG9ErhQtBN5xvNmqJFuFYhjKRHpv";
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

// Read the native view length before copying. Callers can shadow length.
function viewLength(bytes: Uint8Array): number {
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
    return { expected, recentHashHex, networkFeeLamports };
  } catch {
    throw Error("Devnet preview refused");
  }
}

/** One reviewed transfer per session. Returns only a detached Ed25519 signature. */
export function createDevnetSignerSession(preview: DevnetPreview, cluster: DevnetCluster) {
  qualificationOnly();
  const payer = profile === "test" ? fixturePayer : devnetPayer;
  let pending: ReturnType<typeof snapshot> | undefined = snapshot(preview, payer);
  return Object.freeze({
    async sign(message: Uint8Array, key: DevnetTestKey): Promise<Uint8Array> {
      if (!pending) throw Error("Devnet preview consumed");
      const { expected, recentHashHex, networkFeeLamports } = pending;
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
        const reply = await key.sign(expected.slice());
        if (!isUint8Array(reply) || reply.length !== 64) throw Error();
        signature = new Uint8Array(reply);
        if (!verifies(payer, expected, signature)) throw Error();
      } catch {
        // Wallet errors can contain private details. Never attach the cause.
        throw Error("Devnet signer refused");
      }
      requireUnchanged();
      return signature;
    },
  });
}
