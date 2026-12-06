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

// A distinct test-only operation. The immutable local program address is the
// SHA-256 of the repository-built ELF. Its sole instruction accepts no accounts.
export const localReceiptProgram = encodeBase58(Buffer.from(
  "daff2737969b25cdb0f474911fc08a0ca8b7dc777e35e83bf1e27212fcdaee84", "hex"));

export function inspectReceiptTransfer(wire: Buffer, payer: string, recentHash: string) {
  const message = wire.subarray(65);
  const receipt = publicBytes(localReceiptProgram);
  if (message.length !== 186 || !message.subarray(0, 4).equals(Buffer.from([1, 0, 2, 4]))
      || !message.subarray(100, 132).equals(receipt) || message[164] !== 2
      || !message.subarray(182).equals(Buffer.from([3, 0, 1, 1]))
      || [4, 36].some(start => message.subarray(start, start + 32).equals(receipt)))
    throw Error("Unqualified local receipt");
  // Strip only the validated second program and instruction. Check the
  // remaining canonical System transfer with the same parser as A11.
  const transfer = Buffer.concat([wire.subarray(0, 65), Buffer.from([1, 0, 1, 3]),
    message.subarray(4, 100), message.subarray(132, 164), Buffer.from([1]), message.subarray(165, 182)]);
  return { ...inspectUnsigned(transfer, payer, recentHash), message };
}

export function exactReturn(unsigned: Buffer, returned: Uint8Array, address: string): Buffer {
  if (!(returned instanceof Uint8Array) || returned.length !== unsigned.length || returned[0] !== 1) throw Error("Wallet return rejected");
  const wire = Buffer.from(returned);
  if (!wire.subarray(65).equals(unsigned.subarray(65))
      || !verifies(address, wire.subarray(65), wire.subarray(1, 65))) throw Error("Wallet return rejected");
  return wire;
}
