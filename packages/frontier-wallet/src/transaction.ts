import { encodeBase58 } from "@bark/solana";
import { digest, publicBytes, verifies } from "./proof.js";

export type Version = "legacy" | 0;
export const devnetGenesis = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
export const fixtureBlockhash = digest("bark/f9/non-landable-synthetic-blockhash/v1");

// The sole synthetic F6 witness is a canonical, single-instruction SOL
// transfer. No deployed venue, lookup table, CPI or refreshed blockhash qualifies.
export function inspectUnsigned(wire: Buffer, payer: string, recentHash: string) {
  const message = wire.subarray(65);
  const version: Version = message[0] === 0x80 ? 0 : "legacy";
  const offset = version === 0 ? 1 : 0;
  const body = message.subarray(offset);
  if (wire[0] !== 1 || wire.subarray(1, 65).some(Boolean)
      || body.length !== 150 + offset || (offset && body[150] !== 0)
      || !body.subarray(0, 4).equals(Buffer.from([1, 0, 1, 3]))
      || !body.subarray(4, 36).equals(publicBytes(payer))
      || body.subarray(68, 100).some(Boolean)
      || body.subarray(100, 132).toString("hex") !== recentHash
      || !body.subarray(132, 142).equals(Buffer.from([1, 2, 2, 0, 1, 12, 2, 0, 0, 0]))) throw Error("Unqualified synthetic candidate");
  const recipient = encodeBase58(body.subarray(36, 68));
  if (recipient === payer || !body.subarray(36, 68).some(Boolean) || !body.subarray(4, 36).some(Boolean))
    throw Error("Aliased source or destination");
  return { version, recipient, message, amount: body.readBigUInt64LE(142) };
}

export function exactReturn(unsigned: Buffer, returned: Uint8Array, address: string): Buffer {
  if (!(returned instanceof Uint8Array) || returned.length !== unsigned.length || returned[0] !== 1) throw Error("Wallet return rejected");
  const wire = Buffer.from(returned);
  if (!wire.subarray(65).equals(unsigned.subarray(65))
      || !verifies(address, wire.subarray(65), wire.subarray(1, 65))) throw Error("Wallet return rejected");
  return wire;
}
