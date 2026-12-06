import { decodeBase58 } from "./base58.js";
import type { RpcAccountInfo } from "./types.js";

/**
 * Decodes the payload of an RPC account, honouring the encoding tag the node
 * reports. Nodes may answer with base64 even when base58 was requested, so the
 * tag is authoritative and the payload must never be assumed.
 */
export function decodeAccountData(account: RpcAccountInfo): Uint8Array {
  const [payload, encoding] = account.data;
  if (encoding === "base64") {
    return new Uint8Array(Buffer.from(payload, "base64"));
  }
  if (encoding === "base58") {
    return decodeBase58(payload);
  }
  throw new Error("Unsupported account encoding: " + String(encoding));
}

/** Caller-side provenance and layout requirements for a read-only RPC account. */
export interface ProgramAccountDataContract {
  program: string;
  name: string;
  size: number | ((length: number) => boolean);
  discriminator?: string;
}

/**
 * Validate the RPC envelope before interpreting account fields.
 *
 * Raw fixture decoders remain separate: matching byte layout is not proof of
 * program ownership. Size checks follow each caller's supported layout contract.
 */
export function readProgramAccountData(account: RpcAccountInfo, contract: ProgramAccountDataContract): Uint8Array {
  if (account.owner !== contract.program || account.executable !== false) {
    throw new Error(contract.name + ": expected a program-owned non-executable account");
  }
  const bytes = decodeAccountData(account);
  const supportedSize = typeof contract.size === "number" ? bytes.length === contract.size : contract.size(bytes.length);
  if (!supportedSize || (account.space !== undefined && account.space !== bytes.length)) {
    throw new Error(contract.name + ": unsupported account size");
  }
  if (contract.discriminator !== undefined && Buffer.from(bytes.subarray(0, 8)).toString("hex") !== contract.discriminator) {
    throw new Error(contract.name + ": unexpected account discriminator");
  }
  return bytes;
}
