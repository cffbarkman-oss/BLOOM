import { decodeBase58, isOnCurve, NATIVE_SOL_MINT, SYSTEM_PROGRAM } from "@bark/solana";

/**
 * The cross-chain trade Bark asks bridge providers about. It is checked before any request.
 *
 * checkBridgeTrade() takes untrusted input and returns a frozen copy, or the first bad field.
 * The answer never repeats an input value, so it is safe to log.
 * Addresses come back in one spelling, so later checks can compare them as text.
 *
 * Not covered:
 *   - EIP-55 checksums. A mistyped EVM address of the right length passes.
 *   - Whether a token exists, or has the stated decimals. A provider's reply is held to them instead.
 *   - Wallets owned by a Solana program, such as a multisig vault. They are off the curve and refused.
 */

export type BridgeChain = "solana" | "ethereum" | "bnb" | "arbitrum" | "base" | "hyperevm";

export interface BridgeTrade {
  readonly sourceChain: BridgeChain;
  readonly destinationChain: BridgeChain;
  /** A mint on Solana, a contract in lower case on EVM. Never a native coin. */
  readonly sourceToken: string;
  readonly sourceDecimals: number;
  readonly destinationToken: string;
  readonly destinationDecimals: number;
  /** What leaves the owner, in source base units. */
  readonly amount: bigint;
  /** The wallet that pays, on the source chain. */
  readonly owner: string;
  /** The wallet that is paid, on the destination chain. */
  readonly recipient: string;
  readonly slippageBps: number;
  /** The caller's own floor, in destination base units. A quote below it is refused. */
  readonly minReceive: bigint;
}

/** "trade" means the shape is wrong, including hidden fields and accessors. */
export type BridgeTradeField = keyof BridgeTrade | "trade";

export type BridgeTradeCheck =
  | { readonly ok: true; readonly trade: BridgeTrade }
  | { readonly ok: false; readonly field: BridgeTradeField };

const CHAINS: readonly unknown[] = ["solana", "ethereum", "bnb", "arbitrum", "base", "hyperevm"];

const FIELDS: readonly (keyof BridgeTrade)[] = [
  "sourceChain", "destinationChain", "sourceToken", "sourceDecimals", "destinationToken", "destinationDecimals",
  "amount", "owner", "recipient", "slippageBps", "minReceive",
];

const U64_MAX = 2n ** 64n - 1n;
const U256_MAX = 2n ** 256n - 1n;
const MAX_DECIMALS = 38;
const MAX_SLIPPAGE_BPS = 500;

const EVM_ADDRESS = /^0x[0-9a-fA-F]{40}$/;
/** Every base58 text that can hold 32 bytes. The bound keeps the decoder away from huge input. */
const BASE58_ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

/** Placeholders for a chain's own coin. None is a token, and money sent to one as a wallet is lost. */
const NATIVE_COINS: readonly string[] = [
  "0x" + "0".repeat(40), "0x" + "e".repeat(40), SYSTEM_PROGRAM.toBase58(), NATIVE_SOL_MINT,
];

export function checkBridgeTrade(input: unknown): BridgeTradeCheck {
  if (typeof input !== "object" || input === null) return bad("trade");
  try {
    const keys = Reflect.ownKeys(input);
    if (keys.length !== FIELDS.length || !FIELDS.every((field) => keys.includes(field))) return bad("trade");
    // Take ownership and value from the same descriptor. A later lookup could reach the prototype.
    return checkFields((field) => {
      const descriptor = Object.getOwnPropertyDescriptor(input, field);
      if (!descriptor?.enumerable || !Object.hasOwn(descriptor, "value")) throw new TypeError("invalid trade field");
      return descriptor.value;
    });
  } catch {
    // A proxy can also refuse inspection. Keep its error private.
    return bad("trade");
  }
}

/** Read in validation order and keep only the checked values. */
function checkFields(read: (field: keyof BridgeTrade) => unknown): BridgeTradeCheck {
  const sourceChain = read("sourceChain");
  if (!isChain(sourceChain)) return bad("sourceChain");
  const destinationChain = read("destinationChain");
  if (!isChain(destinationChain) || destinationChain === sourceChain) return bad("destinationChain");
  const sourceToken = addressOn(sourceChain, read("sourceToken"));
  if (sourceToken === null) return bad("sourceToken");
  const sourceDecimals = read("sourceDecimals");
  if (!isIntegerUpTo(MAX_DECIMALS, sourceDecimals)) return bad("sourceDecimals");
  const destinationToken = addressOn(destinationChain, read("destinationToken"));
  if (destinationToken === null) return bad("destinationToken");
  const destinationDecimals = read("destinationDecimals");
  if (!isIntegerUpTo(MAX_DECIMALS, destinationDecimals)) return bad("destinationDecimals");
  const amount = read("amount");
  if (!isAmountOn(sourceChain, amount)) return bad("amount");
  const owner = walletOn(sourceChain, read("owner"));
  if (owner === null || owner === sourceToken) return bad("owner");
  const recipient = walletOn(destinationChain, read("recipient"));
  if (recipient === null || recipient === destinationToken) return bad("recipient");
  const slippageBps = read("slippageBps");
  if (!isIntegerUpTo(MAX_SLIPPAGE_BPS, slippageBps)) return bad("slippageBps");
  const minReceive = read("minReceive");
  if (!isAmountOn(destinationChain, minReceive)) return bad("minReceive");

  return {
    ok: true,
    trade: Object.freeze({
      sourceChain, destinationChain, sourceToken, sourceDecimals, destinationToken, destinationDecimals,
      amount, owner, recipient, slippageBps, minReceive,
    }),
  };
}

function bad(field: BridgeTradeField): BridgeTradeCheck {
  return { ok: false, field };
}

function isChain(value: unknown): value is BridgeChain {
  return CHAINS.includes(value);
}

function isIntegerUpTo(max: number, value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= max;
}

/** Largest token balance in base units on a checked chain. */
export function maxAmountOn(chain: BridgeChain): bigint {
  return chain === "solana" ? U64_MAX : U256_MAX;
}

function isAmountOn(chain: BridgeChain, value: unknown): value is bigint {
  return typeof value === "bigint" && value >= 1n && value <= maxAmountOn(chain);
}

/** The address in its one spelling. Null when it is malformed or stands for a native coin. */
function addressOn(chain: BridgeChain, value: unknown): string | null {
  if (typeof value !== "string") return null;
  let address = value;
  if (chain === "solana") {
    // Base58 gives 32 bytes exactly one text, so a text that decodes to 32 bytes is canonical.
    if (!BASE58_ADDRESS.test(value) || decodeBase58(value).length !== 32) return null;
  } else {
    if (!EVM_ADDRESS.test(value)) return null;
    address = value.toLowerCase();
  }
  return NATIVE_COINS.includes(address) ? null : address;
}

/** A Solana wallet can sign, so it lies on the curve. No token account or other derived address does. */
function walletOn(chain: BridgeChain, value: unknown): string | null {
  const address = addressOn(chain, value);
  if (address === null || chain !== "solana") return address;
  return isOnCurve(decodeBase58(address)) ? address : null;
}
