import { createHash, createPublicKey, verify } from "node:crypto";
import { decodeBase58, isBase58, isOnCurve } from "@bark/solana";

export function digest(data: string | Uint8Array): string {
  return createHash("sha256").update(data).digest("hex");
}

export function publicBytes(address: string): Buffer {
  if (address.length > 44 || !isBase58(address)) throw Error("Invalid wallet address");
  const bytes = Buffer.from(decodeBase58(address));
  if (bytes.length !== 32) throw Error("Invalid wallet address");
  return bytes;
}

// Reject points of order dividing eight, including the identity. Double
// twice using projective Edwards y-coordinates and test 4P for y = +/-1.
function signingPoint(bytes: Uint8Array): boolean {
  if (bytes.length !== 32 || !isOnCurve(bytes)) return false;
  const prime = (1n << 255n) - 19n;
  const d = 37095705934669439343138083508754565189542113879843219016388785533085940283555n;
  const encoded = Buffer.from(bytes);
  encoded[31] &= 127;
  let y = BigInt("0x" + encoded.reverse().toString("hex")), z = 1n;
  for (let i = 0; i < 2; i++) {
    const yy = y * y % prime, zz = z * z % prime;
    const mixed = 2n * yy * zz, fourth = d * yy * yy;
    y = (fourth + mixed - zz * zz) % prime;
    z = (zz * zz + d * mixed - fourth) % prime;
  }
  return z !== 0n && (y - z) % prime !== 0n && (y + z) % prime !== 0n;
}

export function verifies(address: string, message: Uint8Array, signature: Uint8Array): boolean {
  const bytes = publicBytes(address);
  if (signature.length !== 64 || !signingPoint(bytes) || !signingPoint(signature.subarray(0, 32))) return false;
  const key = createPublicKey({ format: "jwk", key: {
    kty: "OKP", crv: "Ed25519", x: bytes.toString("base64url"),
  } });
  return verify(null, message, key, signature);
}
