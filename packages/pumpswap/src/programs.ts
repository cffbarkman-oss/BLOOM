import { PublicKey } from "@bark/solana";

/**
 * PumpSwap: the AMM every graduated pump.fun token migrates into.
 *
 * Addresses and discriminators come from the Anchor IDL in
 * @pump-fun/pump-sdk 4.3.1 (pump_amm.json, MIT), confirmed against a live pool
 * and a live swap captured on 2026-11-08.
 *
 * Discriminator collision warning: pump and pump_amm use IDENTICAL
 * discriminators for buy, sell, buy_v2, sell_v2 and for the BondingCurve and
 * FeeConfig accounts. A discriminator alone cannot tell you which program you
 * are looking at - the owning program is the only disambiguator. Any indexer
 * that switches on the first eight bytes without checking the owner will
 * confuse a bonding curve with an AMM pool.
 */

export const PUMPSWAP_PROGRAM_ID = new PublicKey("pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA");

export const DISCRIMINATORS = {
  // accounts
  pool: "f19a6d0411b16dbc",
  globalConfig: "95089ccaa0fcb0d9",
  feeConfig: "8f3492bbdb7b4c9b",
  bondingCurve: "17b7f83760d8ac60",

  // instructions
  buy: "66063d1201daebea",
  buyV2: "b817ee6167c5d33d",
  buyExactQuoteIn: "c62e1552b4d9e870",
  sell: "33e685a4017f83ad",
  sellV2: "5df6823ce7e940b2",
  createPool: "e992d18ecf6840bc",
  deposit: "f223c68952e1f2b6",
  withdraw: "b712469c946da122",

  // events
  buyEvent: "67f4521f2cf57777",
  sellEvent: "3e2f370aa503dc2a",
  createPoolEvent: "b1310cd2a076a774",
  depositEvent: "78f83d531f8e6b90",
  withdrawEvent: "1609851aa02c47c0",

  // framework
  eventCpi: "e445a52e51cb9a1d",
} as const;

/** Fee configuration observed on a live swap: 20 / 5 / 75 bps. */
export const OBSERVED_FEES = {
  lpFeeBps: 20,
  protocolFeeBps: 5,
  coinCreatorFeeBps: 75,
} as const;

/** Exactly 8 bytes as 16 hex digits: no "0x" prefix, sign, whitespace or separator. */
const DISCRIMINATOR_HEX = /^[0-9a-fA-F]{16}$/;

/** The 8 bytes that `hex` names. Refuses anything but exactly 16 hex digits with a RangeError. */
function bytesFromHex(hex: string): Uint8Array {
  if (!DISCRIMINATOR_HEX.test(hex)) {
    throw new RangeError(
      "PumpSwap discriminator must be exactly 16 hex digits (8 bytes), got "
        + (hex.length === 16 ? "a non-hex character" : hex.length + " characters"),
    );
  }
  const out = new Uint8Array(8);
  for (let i = 0; i < 8; i += 1) {
    out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

/**
 * Every listed discriminator as bytes, parsed once when the module loads. The
 * decoders compare several of them with each event, so the hex is not read again.
 * A malformed value stops the load instead of becoming bytes that match nothing.
 *
 * The table is fixed: only DISCRIMINATORS values are keys, so a string passed in
 * by a caller is never kept. It has no prototype, so an inherited name such as
 * "constructor" finds nothing and is refused as malformed hex.
 */
const DISCRIMINATOR_BYTES: Readonly<Record<string, Uint8Array | undefined>> = Object.freeze(
  Object.assign(
    Object.create(null) as Record<string, Uint8Array | undefined>,
    Object.fromEntries(Object.values(DISCRIMINATORS).map((hex) => [hex, bytesFromHex(hex)])),
  ),
);

/** Names the kind received ("Null", "Number", "Array", "Int8Array") without echoing the value itself. */
function kindOf(value: unknown): string {
  return Object.prototype.toString.call(value).slice(8, -1);
}

/**
 * True when `data` starts with the 8 bytes that `hex` encodes. Data shorter
 * than 8 bytes never matches. Bytes after the first 8 are ignored. Upper- and
 * lower-case hex digits match alike. A DISCRIMINATORS value is compared with its
 * pre-parsed bytes; any other well-formed value is parsed on each call.
 *
 * Both arguments are checked before the length, so a malformed discriminator
 * throws even for data too short to compare.
 *
 * Number.parseInt alone is not a validator: it returns NaN for "zz" and for the
 * missing pairs of a short string, reads "6g" as 6, " 1" and "+1" as 1, and
 * ignores everything past the 16th character. The old loop therefore answered
 * false for some malformed discriminators and true for others ("6g" matched a
 * 0x06 byte; a valid discriminator with any suffix matched its own bytes).
 *
 * A malformed `hex` is a RangeError, since the value has the right type but lies
 * outside the 16-hex-digit form. The event decoders turn RangeError into
 * EventDecodeError, so they must only pass DISCRIMINATORS values; the hardening
 * test pins every one of those to the 16-hex-digit form, which keeps this
 * error unreachable from the decoders.
 *
 * @throws TypeError unless `data` is a Uint8Array (a Buffer is one) and `hex`
 *   is a string.
 * @throws RangeError unless `hex` is exactly 16 hex digits.
 */
export function matchesDiscriminator(data: Uint8Array, hex: string): boolean {
  if (!(data instanceof Uint8Array)) {
    throw new TypeError("PumpSwap discriminator data must be a Uint8Array, got " + kindOf(data));
  }
  if (typeof hex !== "string") {
    throw new TypeError("PumpSwap discriminator must be a string of 16 hex digits (8 bytes), got " + kindOf(hex));
  }
  const expected = DISCRIMINATOR_BYTES[hex] ?? bytesFromHex(hex);
  if (data.length < 8) {
    return false;
  }
  for (let i = 0; i < 8; i += 1) {
    if (data[i] !== expected[i]) {
      return false;
    }
  }
  return true;
}
