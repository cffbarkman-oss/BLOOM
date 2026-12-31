/**
 * Keeps a replayed devnet receipt from counting as a new fill. Devnet only.
 *
 * A receipt is what the host read about one transaction, in three parts:
 *   - the genesis hash of the node;
 *   - the answer of confirmDevnetSend (packages/frontier-settlement/src/devnet-send-confirm.ts);
 *   - the finalized getTransaction reply ("json" encoding) that SolanaRpc.getFinalizedReceipt returns.
 * A fill is one Raydium trade that decodeRaydiumInstruction finds among the top-level instructions.
 *
 * A receipt is a replay when either of its two identities is already recorded:
 *   - The signature. A transaction lands at most once, so a copy with another slot changes nothing.
 *   - The message. The runtime never executes one message twice, whatever its signature. So a recorded
 *     message with a new signature is the old fill renamed.
 *
 * What an answer does not say:
 *   - The signature is not verified here. The reply is the node's claim, checked only for consistency.
 *   - A fill is not bound to an order. The host compares trader, pool and mints with its own order.
 *   - The amounts are the instruction's arguments. Received amounts and fees need other evidence.
 *   - No answer is a permission to send again.
 *
 * The check is pure: no network, no storage, no transaction. The host owns the history. It must check a receipt
 * and append the accepted fill in one synchronous step. Otherwise two copies of a receipt could both pass.
 */
import { createHash } from "node:crypto";
import { profile } from "@bark/frontier-gates/profile";
import { cpmm, decodeRaydiumInstruction } from "./instruction-data.js";

export interface DevnetReceipt {
  /** getGenesisHash from the node that gave the receipt. A cluster name proves nothing. */
  readonly genesisHash: string;
  /** The first signature of the transaction, base58. */
  readonly signature: string;
  /** What confirmDevnetSend answered for this signature. Null before it has answered. */
  readonly confirmation:
    | { readonly outcome: "confirmed" | "failed"; readonly slot: number }
    | { readonly outcome: "unknown" }
    | null;
  /** The finalized getTransaction reply as parsed JSON. Null when the node has none. */
  readonly reply: unknown;
}

/** The two identities of an accepted fill. A DevnetFill is one. */
export interface FillIdentity {
  readonly signature: string;
  /** SHA-256 of the signed message content, 64 hex digits. The text it hashes is this module's own. */
  readonly messageSha256: string;
}

export interface AcceptedFills {
  /** True only when `fills` holds every fill ever accepted. A cut, evicted or half-loaded list is false. */
  readonly complete: boolean;
  readonly fills: readonly FillIdentity[];
}

export interface DevnetFill extends FillIdentity {
  readonly cluster: "devnet";
  readonly slot: number;
  /** "launch": a trade on a LaunchLab curve. "marketplace": a swap in a CPMM pool. */
  readonly market: "launch" | "marketplace";
  readonly action: "buy_exact_in" | "sell_exact_in" | "swap_base_input";
  readonly trader: string;
  readonly pool: string;
  readonly inputMint: string;
  readonly outputMint: string;
  /** Instruction arguments, in base units of the input mint and the output mint. Not what was received. */
  readonly instructed: { readonly amountIn: bigint; readonly minimumAmountOut: bigint };
}

export type DevnetReceiptCheck =
  /** A confirmed fill that is new to a complete history. Append it before it is shown. */
  | { readonly status: "accepted"; readonly fill: DevnetFill }
  /** Already recorded, under `signature`. The recorded fill stands, whatever this copy says about it. */
  | { readonly status: "replay"; readonly by: "signature" | "message"; readonly signature: string }
  /** The transaction landed and failed, so it filled nothing. A reply that says otherwise makes it unknown. */
  | { readonly status: "failed" }
  /** The evidence proves neither a new fill nor a replay. Never show it as a confirmed fill. */
  | {
      readonly status: "unknown";
      readonly reason: "unconfirmed" | "receipt-unreadable" | "receipt-mismatch" | "history-unreadable" | "history-incomplete";
    }
  | { readonly status: "refused"; readonly reason: "devnet-not-proven" | "no-supported-trade" | "several-trades" };

type Unknown = Extract<DevnetReceiptCheck, { status: "unknown" }>["reason"];
type Refusal = Extract<DevnetReceiptCheck, { status: "refused" }>["reason"];
type Fields = Readonly<Record<string, unknown>>;

interface Instruction {
  readonly programIdIndex: number;
  readonly accounts: readonly number[];
  /** Base58. */
  readonly data: string;
}
interface Lookup {
  readonly accountKey: string;
  readonly writableIndexes: readonly number[];
  readonly readonlyIndexes: readonly number[];
}
interface Message {
  readonly sha256: string;
  /** Static keys, then loaded writable keys, then loaded readonly keys. Instructions index this list. */
  readonly keys: readonly string[];
  readonly instructions: readonly Instruction[];
}

const DEVNET_GENESIS = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
const BASE58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const BASE58_TEXT = /^[1-9A-HJ-NP-Za-km-z]*$/;
const SIGNATURE_TEXT = /^[1-9A-HJ-NP-Za-km-z]{64,88}$/;
const SHA256_TEXT = /^[0-9a-f]{64}$/;

const unknown = (reason: Unknown): DevnetReceiptCheck => Object.freeze({ status: "unknown", reason });
const refused = (reason: Refusal): DevnetReceiptCheck => Object.freeze({ status: "refused", reason });

/** A plain copy that reads every caller field once. Undefined for a proxy, a function or a throwing getter. */
function snapshot(value: unknown): unknown {
  try {
    return structuredClone(value);
  } catch {
    return undefined;
  }
}

/** The own fields of an object, with no prototype to supply a missing one. Anything else has no fields. */
function fieldsOf(value: unknown): Fields {
  const fields: Record<string, unknown> = Object.create(null);
  return typeof value === "object" && !Array.isArray(value) ? Object.assign(fields, value) : fields;
}

/** Checks every item of a snapshot's list. A hole reads as undefined, so it stops the walk. */
function everyItem<T>(value: unknown, is: (item: unknown) => item is T): value is readonly T[] {
  if (!Array.isArray(value)) return false;
  for (const item of value as readonly unknown[]) if (!is(item)) return false;
  return true;
}

/** Decodes base58 text up to the length of a signature. Null when malformed. */
function bytesOf(text: unknown): Uint8Array | null {
  if (typeof text !== "string" || text.length > 88) return null;
  const bytes: number[] = [];
  for (const character of text) {
    let carry = BASE58.indexOf(character);
    if (carry < 0) return null;
    for (let at = 0; at < bytes.length; at += 1) {
      carry += bytes[at] * 58;
      bytes[at] = carry & 255;
      carry >>= 8;
    }
    if (carry > 0) bytes.push(carry);
  }
  // Each leading "1" is one zero byte.
  for (let at = 0; text[at] === "1"; at += 1) bytes.push(0);
  return Uint8Array.from(bytes.reverse());
}

function isSlot(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}
function isByte(value: unknown): value is number {
  return isSlot(value) && value <= 255;
}
/** A 32-byte base58 value: an address or a blockhash. */
function isKey(value: unknown): value is string {
  return bytesOf(value)?.length === 32;
}
function isInstruction(value: unknown): value is Instruction {
  const { programIdIndex, accounts, data } = fieldsOf(value);
  return isByte(programIdIndex) && everyItem(accounts, isByte) && typeof data === "string" && BASE58_TEXT.test(data);
}
function isLookup(value: unknown): value is Lookup {
  const { accountKey, writableIndexes, readonlyIndexes } = fieldsOf(value);
  return isKey(accountKey) && everyItem(writableIndexes, isByte) && everyItem(readonlyIndexes, isByte);
}
function isIdentity(value: unknown): value is FillIdentity {
  const { signature, messageSha256 } = fieldsOf(value);
  return typeof signature === "string" && SIGNATURE_TEXT.test(signature)
    && typeof messageSha256 === "string" && SHA256_TEXT.test(messageSha256);
}

/** The signed message of a reply and the accounts it names, or null when any part is missing or malformed. */
function messageOf(version: "legacy" | 0, transaction: Fields, meta: Fields): Message | null {
  const { header, accountKeys, recentBlockhash, instructions, addressTableLookups } = fieldsOf(transaction.message);
  const { numRequiredSignatures, numReadonlySignedAccounts, numReadonlyUnsignedAccounts } = fieldsOf(header);
  const counts = [numRequiredSignatures, numReadonlySignedAccounts, numReadonlyUnsignedAccounts];
  const lookups = addressTableLookups ?? [];
  if (!everyItem(counts, isByte) || !everyItem(accountKeys, isKey) || !isKey(recentBlockhash)
      || !everyItem(instructions, isInstruction) || !everyItem(lookups, isLookup)
      || (version === "legacy" && lookups.length > 0)) return null;

  // A node may leave loadedAddresses out. That is accepted only for a message that loads nothing.
  const loaded = fieldsOf(meta.loadedAddresses);
  const writable = loaded.writable ?? [], readonly = loaded.readonly ?? [];
  if (!everyItem(writable, isKey) || !everyItem(readonly, isKey)
      || writable.length !== lookups.reduce((sum, lookup) => sum + lookup.writableIndexes.length, 0)
      || readonly.length !== lookups.reduce((sum, lookup) => sum + lookup.readonlyIndexes.length, 0)) return null;
  const keys = [...accountKeys, ...writable, ...readonly];
  // A program is always a static key.
  if (!instructions.every(({ programIdIndex, accounts }) =>
    programIdIndex < accountKeys.length && accounts.every(account => account < keys.length))) return null;

  // One text per message. Each part is checked base58 or a number, so it cannot contain a separator.
  // An instruction line starts with a number of at most three digits and a lookup line with an address.
  const text = [
    version, ...counts, accountKeys.join(), recentBlockhash,
    ...instructions.map(({ programIdIndex, accounts, data }) => `${programIdIndex}:${accounts.join()}:${data}`),
    ...lookups.map(lookup => `${lookup.accountKey}:${lookup.writableIndexes.join()}:${lookup.readonlyIndexes.join()}`),
  ].join("\n");
  return { sha256: createHash("sha256").update(text).digest("hex"), keys, instructions };
}

/** Every supported trade among the top-level instructions. A launch, an exact-out trade or a CPI is none. */
function tradesOf({ keys, instructions }: Message) {
  return instructions.flatMap(({ programIdIndex, accounts, data }) => {
    const program = keys[programIdIndex];
    const trade = decodeRaydiumInstruction(program, bytesOf(data) ?? new Uint8Array(), accounts);
    if (trade.status !== "decoded") return [];
    const { action, amountIn, minimumAmountOut, fixedAccounts } = trade;
    const [input, output] = action === "swap_base_input" ? ["input_token_mint", "output_token_mint"]
      : action === "buy_exact_in" ? ["quote_token_mint", "base_token_mint"] : ["base_token_mint", "quote_token_mint"];
    const account = (role: string) => keys[fixedAccounts.filter(row => row.role === role)[0].accountIndex];
    return [{
      market: program === cpmm ? "marketplace" as const : "launch" as const, action,
      trader: account("payer"), pool: account("pool_state"), inputMint: account(input), outputMint: account(output),
      instructed: Object.freeze({ amountIn, minimumAmountOut }),
    }];
  });
}

/**
 * Says whether a devnet receipt is a new confirmed fill, given every fill accepted before it.
 * Only "accepted" may enter the history or be shown as a new fill. Malformed input never throws and is never accepted.
 * A recorded signature stays a replay even when this copy is unconfirmed, failed or cut short.
 */
export function checkDevnetReceiptReplay(receipt: DevnetReceipt, accepted: AcceptedFills): DevnetReceiptCheck {
  const { genesisHash, signature, confirmation, reply } = fieldsOf(snapshot(receipt));
  // The localnet profile may not take devnet evidence. requireCluster has the same rule.
  if (genesisHash !== DEVNET_GENESIS || (profile !== "test" && profile !== "devnet")) return refused("devnet-not-proven");
  const signatureBytes = bytesOf(signature);
  // An all-zero signature is an empty slot, not a transaction.
  if (typeof signature !== "string" || signatureBytes?.length !== 64 || signatureBytes.every(byte => byte === 0)) {
    return unknown("receipt-unreadable");
  }
  const { complete, fills } = fieldsOf(snapshot(accepted));
  if (typeof complete !== "boolean" || !everyItem(fills, isIdentity)) return unknown("history-unreadable");
  if (fills.some(fill => fill.signature === signature)) return Object.freeze({ status: "replay", by: "signature", signature });

  const { outcome, slot } = fieldsOf(confirmation);
  if ((outcome !== "confirmed" && outcome !== "failed") || !isSlot(slot)) return unknown("unconfirmed");
  // Without a reply nothing contradicts a failure. A fill needs the reply.
  if (outcome === "failed" && (reply === null || reply === undefined)) return Object.freeze({ status: "failed" });

  const { slot: replySlot, version, transaction, meta } = fieldsOf(reply);
  const sent = fieldsOf(transaction), result = fieldsOf(meta);
  if (!isSlot(replySlot) || (version !== "legacy" && version !== 0) || !Array.isArray(sent.signatures) || result.err === undefined) {
    return unknown("receipt-unreadable");
  }
  // The reply must describe the transaction that was confirmed, with the same outcome.
  if (replySlot !== slot || sent.signatures[0] !== signature || (result.err === null) !== (outcome === "confirmed")) {
    return unknown("receipt-mismatch");
  }
  if (outcome === "failed") return Object.freeze({ status: "failed" });
  const message = messageOf(version, sent, result);
  if (message === null) return unknown("receipt-unreadable");
  const recorded = fills.find(fill => fill.messageSha256 === message.sha256);
  if (recorded) return Object.freeze({ status: "replay", by: "message", signature: recorded.signature });

  const trades = tradesOf(message);
  if (trades.length !== 1) return refused(trades.length === 0 ? "no-supported-trade" : "several-trades");
  // A list with gaps can prove a replay, never that a receipt is new.
  if (!complete) return unknown("history-incomplete");
  return Object.freeze({
    status: "accepted",
    fill: Object.freeze({ cluster: "devnet", signature, messageSha256: message.sha256, slot, ...trades[0] }),
  });
}
