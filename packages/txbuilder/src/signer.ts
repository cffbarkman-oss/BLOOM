/**
 * Ed25519 signing without an SDK.
 *
 * Solana uses ed25519 over the raw message bytes, and Node exposes ed25519 through node:crypto if
 * the 32-byte seed is wrapped in a PKCS8 envelope. That is the whole trick: no dependency, no
 * keychain, and a signature the tests can verify offline.
 *
 * The private key material here is a seed passed by the caller. Nothing in this module generates,
 * stores or logs a key.
 */

import { createPrivateKey, createPublicKey, sign as cryptoSign, verify as cryptoVerify } from "node:crypto";

const PKCS8_PREFIX = Buffer.from("302e020100300506032b657004220420", "hex");

/**
 * In bytes: the largest legacy or v0 transaction the network accepts, signatures included. It is the
 * 1,280-byte IPv6 minimum MTU less 48 bytes of packet headers. The v1 layout has a larger limit of
 * its own, but this module refuses v1 before it compares any size.
 */
const WIRE_LIMIT_BYTES = 1232;

export interface LocalKeypair {
  publicKey: Uint8Array;
  sign(message: Uint8Array): Uint8Array;
}

/** Derives a keypair from a 32-byte ed25519 seed. */
export function keypairFromSeed(seed: Uint8Array): LocalKeypair {
  if (seed.length !== 32) throw new Error("an ed25519 seed must be 32 bytes");
  const privateKey = createPrivateKey({
    key: Buffer.concat([PKCS8_PREFIX, Buffer.from(seed)]),
    format: "der",
    type: "pkcs8",
  });
  const spki = createPublicKey(privateKey).export({ format: "der", type: "spki" });
  const publicKey = Uint8Array.from(spki.subarray(spki.length - 32));
  return {
    publicKey,
    sign: (message: Uint8Array): Uint8Array => Uint8Array.from(cryptoSign(null, message, privateKey)),
  };
}

/** Verifies a signature against a public key, used by tests and by the validator harness. */
export function verifySignature(message: Uint8Array, signature: Uint8Array, publicKey: Uint8Array): boolean {
  const key = createPublicKey({
    key: Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), Buffer.from(publicKey)]),
    format: "der",
    type: "spki",
  });
  return cryptoVerify(null, message, key, Buffer.from(signature));
}

export class UnsupportedVersionError extends Error {
  public override readonly name = "UnsupportedVersionError";
  public readonly version: number;
  constructor(version: number) {
    super(
      "cannot assemble a v" + version + " transaction: signatures belong at the end of a v1 message, " +
        "and this builder emits the signature-first layout",
    );
    this.version = version;
  }
}

/**
 * Locates the signer keys a legacy or v0 message commits to: the header's required-signature count
 * and the offset of the first account key. The first `required` account keys are the signers, in
 * signature order. Anything that does not fit the layout throws instead of guessing.
 */
function messageSigners(message: Uint8Array): { required: number; keysAt: number } {
  const first = message[0]!;
  let offset = 0;
  if ((first & 0x80) !== 0) {
    const version = first & 0x7f;
    if (version === 1) throw new UnsupportedVersionError(1);
    if (version !== 0) throw new Error("cannot assemble a v" + version + " transaction: unknown message version");
    offset = 1;
  }
  if (message.length < offset + 4) throw new Error("the message is shorter than its header");
  const required = message[offset]!;
  offset += 3;
  // Compact-u16 account key count: up to three bytes, seven bits each, read as the runtime reads it
  // (solana-sdk short-vec, decode_shortu16_len). A zero byte after the first is an alias of a
  // shorter encoding and a value above u16 overflows; both are refused, not normalised.
  let keyCount = 0;
  for (let shift = 0; ; shift += 7) {
    if (shift > 14 || offset >= message.length) throw new Error("the message account key count is malformed");
    const byte = message[offset]!;
    offset += 1;
    if (byte === 0 && shift > 0) throw new Error("the message account key count is not canonical: a zero byte after the first");
    keyCount |= (byte & 0x7f) << shift;
    if (keyCount > 0xffff) throw new Error("the message account key count is malformed: above u16");
    if ((byte & 0x80) === 0) break;
  }
  if (required === 0) throw new Error("the message header requires no signers; a transaction needs a fee payer");
  if (required > keyCount) throw new Error("the message header requires more signers than it has account keys");
  if (offset + required * 32 > message.length) throw new Error("the message is shorter than its signer keys");
  return { required, keysAt: offset };
}

/**
 * Assembles the wire transaction: a signature count, the signatures, then the message.
 *
 * Refuses a v1 message (0x81). The layout differs fundamentally - signatures move to the end and
 * addresses are inline - so concatenating would produce bytes that look like a transaction and fail
 * verification. Refusing before sending is the difference between an error and a lost fee. Any
 * other version except legacy and v0 is refused too, because its signer keys cannot be located.
 *
 * The signer set comes from the message itself, not from the caller: the header's
 * required-signature count must equal both `required` and the number of signatures, and each
 * signature must verify (ed25519, over the message bytes) against the account key at its index in
 * the message. The slots are walked by index, so an empty slot (a hole in a sparse array, or
 * `undefined`) is refused like a wrong signature. A missing, extra, reordered or foreign signature
 * is refused here rather than producing a transaction that fails on chain or signs for someone else.
 *
 * A transaction above the 1,232-byte wire limit is refused by its size, once the signature count is
 * known to be right and before any signature is verified, because the network would drop it.
 */
export function assembleTransaction(message: Uint8Array, signatures: Uint8Array[], required: number): Uint8Array {
  if (message.length === 0) {
    throw new Error("cannot assemble an empty message");
  }
  const signers = messageSigners(message);
  if (signatures.length !== required) {
    throw new Error("expected " + required + " signatures, got " + signatures.length);
  }
  if (signers.required !== required) {
    throw new Error("the message header requires " + signers.required + " signatures, not " + required);
  }
  const wireBytes = 1 + required * 64 + message.length;
  if (wireBytes > WIRE_LIMIT_BYTES) {
    throw new Error("the transaction is " + wireBytes + " bytes, above the " + WIRE_LIMIT_BYTES + "-byte wire limit");
  }
  const parts: number[] = [required];
  for (let index = 0; index < required; index += 1) {
    const signature: Uint8Array | undefined = signatures[index];
    if (signature === undefined || signature === null) throw new Error("signature slot " + index + " is empty");
    if (!(signature instanceof Uint8Array) || signature.length !== 64) throw new Error("an ed25519 signature is 64 bytes");
    const key = message.subarray(signers.keysAt + index * 32, signers.keysAt + (index + 1) * 32);
    let valid = false;
    try {
      valid = verifySignature(message, signature, key);
    } catch {
      valid = false;
    }
    if (!valid) throw new Error("signature " + index + " does not verify against message signer key " + index);
    parts.push(...signature);
  }
  parts.push(...message);
  return Uint8Array.from(parts);
}
