import { PublicKey } from "@bark/solana";

/**
 * pump.fun program constants.
 *
 * Names and offsets follow the Anchor IDL published in @pump-fun/pump-sdk
 * 4.3.1 (MIT). Every constant here was then re-derived from mainnet bytes:
 * account lengths, event lengths and fee arithmetic all land exactly on the
 * IDL layout, which is why this file no longer carries "docs" guesses.
 *
 * What the cross-check bought us:
 *   - discriminators verified end to end (create_v2, buy_v2, sell, tradeEvent)
 *   - the fee slot in TradeEvent re-identified (fee_basis_points, not fee)
 *   - the 166-byte BondingCurve decoded in full, including quote-mint support
 */

/** The bonding-curve program. Owns curve accounts. */
export const PUMP_PROGRAM_ID = new PublicKey("6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P");

/** Fee program invoked as a CPI on every trade. Observed, not in the pump IDL. */
export const PUMP_FEE_PROGRAM_ID = new PublicKey("pfeeUxB6jkeY1Hxd7CsFCAjcbHA9rWtchMGdZ6VojVZ");

/** Router the current frontend uses; CPIs into PUMP_PROGRAM_ID. */
export const PUMP_ROUTER_PROGRAM_ID = new PublicKey("m9obQHAPyZeZ88w7XUY8Te6a8rBmhXsfKco7u8G8tnB");

/** Token program used by current launches (Token-2022). */
export const PUMP_TOKEN_PROGRAM_ID = new PublicKey("TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb");

/** Singleton configuration account, owner = PUMP_PROGRAM_ID. */
export const PUMP_GLOBAL_ACCOUNT = new PublicKey("4wTV1YmiEkRvAtNtsSGPtUrqRYQMe5SKy2uB4Jjaxnjf");

/** Global fee recipient observed in the global account and in TradeEvents. */
export const PUMP_FEE_RECIPIENT = new PublicKey("62qc2CNXwrYqQScmEdiZFFAnJR262PxWEuNQtxfafNgV");

/** Anchor event authority used by emit_cpi instructions. */
export const PUMP_EVENT_AUTHORITY = new PublicKey("Ce6TQqeHC9p8KetsN6JsjHK7UTZk7nasjjnr7XxXp9F1");

/** Seed prefix for a bonding-curve PDA (classic namespace). */
export const BONDING_CURVE_SEED = "bonding-curve";

export type PumpAction = "create" | "buy" | "sell" | "migrate" | "complete";

/**
 * Anchor discriminators, hex encoded.
 *
 * Source: IDL 4.3.1, confirmed against mainnet transaction and account data
 * captured in docs/evidence.
 */
export const DISCRIMINATORS = {
  // accounts
  bondingCurveAccount: "17b7f83760d8ac60",
  globalAccount: "a7e8e8b1c86c727f",
  feeConfigAccount: "8f3492bbdb7b4c9b",
  quoteControlAccount: "38f423eec1d5a2c9",

  // instructions
  create: "181ec828051c0777",
  createV2: "d6904cec5f8b31b4",
  buy: "66063d1201daebea",
  buyV2: "b817ee6167c5d33d",
  buyExactSolIn: "38fc74089edfcd5f",
  sell: "33e685a4017f83ad",
  sellV2: "5df6823ce7e940b2",
  migrate: "9beae792ec9ea21e",
  migrateV2: "bbcb121fceedfe29",
  collectCreatorFee: "1416567bc61cdb84",

  // events
  tradeEvent: "bddb7fd34ee661ee",
  createEvent: "1b72a94ddeeb6376",
  completeEvent: "5f72619cd42e9808",
  // Not from IDL 4.3.1 and not yet seen in a capture: the pinned pump-public-docs IDL (events.ts).
  postCompleteBuyEvent: "6fb06d8b316cd5fb",
  collectCreatorFeeEvent: "7a027f010ebf0caf",

  // framework
  eventCpi: "e445a52e51cb9a1d",
} as const;

export type DiscriminatorName = keyof typeof DISCRIMINATORS;

/** Exactly 8 bytes as 16 hex digits: no "0x" prefix, sign, whitespace or separator. */
const DISCRIMINATOR_HEX = /^[0-9a-fA-F]{16}$/;

/** Names the kind received ("Null", "Number", "Array", "Int8Array") without echoing the value itself. */
function kindOf(value: unknown): string {
  return Object.prototype.toString.call(value).slice(8, -1);
}

/**
 * Refuses anything that is not exactly 16 hex digits.
 *
 * Number.parseInt alone is not a validator: it returns NaN for "zz" and for the
 * missing pairs of a short string (a Uint8Array stores NaN as 0), reads "6g" as
 * 6, " 1" as 1 and "-1" as -1 (stored as 255), and ignores everything past the
 * 16th character. Each of those used to yield a wrong discriminator, and some
 * made matchesDiscriminator accept bytes the real discriminator would refuse.
 *
 * Both failures are TypeError on purpose. The decoders turn RangeError from a
 * short payload into a data error (see withEventDecodeError in events.ts), and a
 * malformed discriminator is a programming error that must not pass as bad data.
 */
function requireDiscriminatorHex(hex: unknown): string {
  if (typeof hex !== "string") {
    throw new TypeError("pump.fun discriminator must be a string of 16 hex digits (8 bytes), got " + kindOf(hex));
  }
  if (!DISCRIMINATOR_HEX.test(hex)) {
    throw new TypeError(
      "pump.fun discriminator must be exactly 16 hex digits (8 bytes), got "
        + (hex.length === 16 ? "a non-hex character" : hex.length + " characters"),
    );
  }
  return hex;
}

/**
 * Decodes a hex discriminator into its 8 raw bytes. Upper- and lower-case
 * digits decode alike.
 *
 * @throws TypeError unless `hex` is a string of 16 hex digits.
 */
export function hexToDiscriminator(hex: string): Uint8Array {
  const valid = requireDiscriminatorHex(hex);
  const out = new Uint8Array(8);
  for (let i = 0; i < 8; i += 1) {
    out[i] = Number.parseInt(valid.slice(i * 2, i * 2 + 2), 16);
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
    Object.fromEntries(Object.values(DISCRIMINATORS).map((hex) => [hex, hexToDiscriminator(hex)])),
  ),
);

/**
 * True when `data` starts with the 8 bytes that `hex` encodes. Data shorter
 * than 8 bytes never matches. Bytes after the first 8 are ignored. A
 * DISCRIMINATORS value is compared with its pre-parsed bytes; any other
 * well-formed value is parsed on each call.
 *
 * Both arguments are checked before the length, so a malformed discriminator
 * throws even for data too short to compare.
 *
 * @throws TypeError unless `data` is a Uint8Array (a Buffer is one) and `hex`
 *   is a string of 16 hex digits.
 */
export function matchesDiscriminator(data: Uint8Array, hex: string): boolean {
  if (!(data instanceof Uint8Array)) {
    throw new TypeError("pump.fun discriminator data must be a Uint8Array, got " + kindOf(data));
  }
  // Only a real string is looked up: an array holding a listed value would turn into its key.
  const expected = (typeof hex === "string" ? DISCRIMINATOR_BYTES[hex] : undefined) ?? hexToDiscriminator(hex);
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

/** Instruction names as they appear in logs. */
export const PROGRAM_LOGS = {
  create: "Instruction: Create",
  createV2: "Instruction: CreateV2",
  buy: "Instruction: Buy",
  buyV2: "Instruction: BuyV2",
  sell: "Instruction: Sell",
  sellV2: "Instruction: SellV2",
  routerBuy: "Instruction: PumpBondingCurveBuy",
  routerSell: "Instruction: PumpBondingCurveSell",
} as const;
