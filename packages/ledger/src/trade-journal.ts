/**
 * Keeps the devnet trades of each wallet in one append-only file. One trade moves like this:
 *
 *   an intent                     unknown    The transaction may exist. Show "Outcome unknown. Don't retry."
 *   a finalized success           recorded   Its receipt has the amounts.
 *   a finalized failure           failed     The transaction failed. There are no amounts.
 *   two different final results   disputed   They contradict each other. A person has to check them.
 *
 * A final result never goes back to unknown, and no later result replaces it. An answer that is not
 * finalized yet counts as unknown.
 *
 * The host writes in this order:
 *   1. appendIntent before the wallet is asked.
 *   2. appendResult with `confirmation: null`, after signing and before the send. It keeps the signature.
 *   3. appendResult with each answer, until the trade has a final result.
 * So a crash after the send leaves an unknown trade with the signature to look up. A trade
 * that the wallet declined has no row of its own yet. It stays unknown too, without a signature.
 *
 * Nothing here signs, sends or retries. No answer permits a trade. The host checks the genesis hash.
 */
import { appendFileSync, closeSync, fsyncSync, openSync, readFileSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { isProxy } from "node:util/types";
import { recordDevnetTradeReceipt, type DevnetTradeEvidence, type DevnetTradeReceipt } from "./devnet-trade-receipt.js";
import { RecordConflictError } from "./store.js";

/** What the user approved. It has no amounts, because a quote is not a fill. */
export interface OwnTradeIntent extends Pick<DevnetTradeReceipt, "cluster" | "side" | "tokenMint" | "quoteMint"> {
  /** The wallet that trades. */
  readonly owner: string;
  /** One ID for each approved trade of this wallet. A second attempt is another trade with its own ID. */
  readonly requestId: string;
}

/** A final result. Amounts exist only inside the receipt of a recorded one. */
export type OwnTradeResult =
  | { readonly status: "recorded"; readonly receipt: Extract<DevnetTradeReceipt, { readonly state: "settled" }> }
  | { readonly status: "failed"; readonly slot: number };

export type OwnTrade = OwnTradeIntent & {
  /** When the intent was written, by the clock of the host. */
  readonly startedAtMs: number;
  /** Null until a result names the transaction. */
  readonly signature: string | null;
} & (
  | { readonly status: "unknown" }
  | OwnTradeResult
  /** Every different final result, in the order of writing. None of them is the answer. */
  | { readonly status: "disputed"; readonly results: readonly OwnTradeResult[] }
);

type Row = { readonly recordedAtMs: number } & (
  | { readonly kind: "intent"; readonly intent: OwnTradeIntent }
  | { readonly kind: "result"; readonly owner: string; readonly requestId: string; readonly evidence: DevnetTradeEvidence }
);

interface Trade {
  readonly intent: OwnTradeIntent;
  readonly startedAtMs: number;
  signature: string | null;
  readonly results: OwnTradeResult[];
}

const BASE58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

/** Base58 of exactly this many bytes, and not all zeros. Each leading "1" is one zero byte. */
function isId(text: unknown, width: 32 | 64): text is string {
  if (typeof text !== "string" || text.length > 88 || !/^1*[2-9A-HJ-NP-Za-km-z][1-9A-HJ-NP-Za-km-z]*$/.test(text)) return false;
  let number = 0n;
  for (const digit of text) number = number * 58n + BigInt(BASE58.indexOf(digit));
  return text.search(/[^1]/) + Math.ceil(number.toString(16).length / 2) === width;
}

const INTENT_FIELDS = ["cluster", "owner", "requestId", "side", "tokenMint", "quoteMint"] as const;

/** Copies each field once. It refuses a getter, a proxy and any unknown field. */
function readIntent(value: unknown): OwnTradeIntent {
  if (value === null || typeof value !== "object" || isProxy(value)) throw new Error("Expected a plain trade intent");
  const fields = new Map(Reflect.ownKeys(value).map(name => [name, Object.getOwnPropertyDescriptor(value, name)]));
  const [cluster, owner, requestId, side, tokenMint, quoteMint] = INTENT_FIELDS.map((name): unknown => {
    const field = fields.get(name);
    if (!field?.enumerable || !Object.hasOwn(field, "value")) throw new Error("Expected a trade intent field: " + name);
    return field.value;
  });
  if (fields.size !== INTENT_FIELDS.length) throw new Error("Unexpected trade intent field");
  if (cluster !== "devnet") throw new Error("Only devnet trades are kept");
  if (!isId(owner, 32)) throw new Error("Expected the wallet of the owner");
  if (typeof requestId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(requestId)) throw new Error("Expected a trade request ID");
  if (side !== "buy" && side !== "sell") throw new Error("Expected a buy or a sell");
  if (!isId(tokenMint, 32) || !isId(quoteMint, 32) || tokenMint === quoteMint) throw new Error("Expected two different mints");
  return Object.freeze({ cluster, owner, requestId, side, tokenMint, quoteMint });
}

/**
 * Lets the receipt recorder judge the evidence. The result is null while the outcome is unknown.
 * `kept` is the part that decided, and it is all that the file holds. Reading it back gives the same result.
 */
function judge(evidence: DevnetTradeEvidence, intent: OwnTradeIntent): {
  readonly signature: string; readonly result: OwnTradeResult | null; readonly kept: DevnetTradeEvidence;
} {
  const answer = recordDevnetTradeReceipt(evidence);
  if (answer.status === "refused") throw new Error("Trade evidence refused: " + answer.reason);
  // The recorder accepts plain data fields only, so these reads run no code of the caller.
  const { cluster, signature, confirmation } = evidence;
  // It does not check the signature of an unknown outcome.
  if (!isId(signature, 64)) throw new Error("Expected a transaction signature");
  if (answer.status === "recorded") {
    const { receipt } = answer;
    const { slot, side, tokenMint, quoteMint, tokenUnits, quoteUnits, barkFeeBps, barkFeeUnits } = receipt;
    if (side !== intent.side || tokenMint !== intent.tokenMint || quoteMint !== intent.quoteMint) {
      throw new RecordConflictError("The receipt is for another trade than the intent");
    }
    if (receipt.state === "settled") {
      const { commitment } = receipt;
      // Named one by one, so the file format does not follow the field order of the recorder.
      return { signature, result: Object.freeze({ status: "recorded", receipt }), kept: {
        cluster, signature, commitment, confirmation: { outcome: "confirmed", slot, retry: false },
        fill: { status: "confirmed", commitment, cluster, signature, slot, side, tokenMint, quoteMint,
          tokenUnits, quoteUnits, barkFeeBps, barkFeeUnits },
      } };
    }
  }
  if (answer.status === "failed" && confirmation?.outcome === "failed") {
    const { slot } = confirmation;
    return { signature, result: Object.freeze({ status: "failed", slot }), kept: {
      cluster, signature, commitment: "finalized", confirmation: { outcome: "failed", slot, retry: false }, fill: null,
    } };
  }
  return { signature, result: null, kept: { cluster, signature, commitment: null, confirmation: null, fill: null } };
}

function encode(row: Row): string {
  return JSON.stringify(row, (_name, value: unknown) => typeof value === "bigint" ? value.toString() : value);
}

/** Amounts are decimal strings in the file, so no JSON number can round them. */
function decode(line: string): Row {
  return JSON.parse(line, (name, value: unknown) =>
    name.endsWith("Units") && typeof value === "string" && /^[0-9]{1,20}$/.test(value) ? BigInt(value) : value) as Row;
}

function view({ intent, startedAtMs, signature, results }: Trade): OwnTrade {
  const facts = { ...intent, startedAtMs, signature };
  const [final, ...others] = results;
  if (final === undefined) return Object.freeze({ ...facts, status: "unknown" });
  if (others.length === 0) return Object.freeze({ ...facts, ...final });
  return Object.freeze({ ...facts, status: "disputed", results: Object.freeze([...results]) });
}

/**
 * One writer for each file, in an existing directory. Each row is flushed to disk before the call returns.
 * Opening checks the whole file and refuses it if one row is torn, changed or misplaced. Nothing is
 * repaired or skipped, because a missing row could hide a trade.
 */
export class FileTradeJournal {
  readonly #path: string;
  readonly #now: () => number;
  /** Trades by wallet, then by request ID, in the order of their intents. */
  readonly #owners = new Map<string, Map<string, Trade>>();
  readonly #signatures = new Map<string, Trade>();
  /** Bytes read or written here. With any other file size, this memory is out of date. */
  #size = 0;

  /** `now` gives Unix milliseconds. */
  constructor(path: string, now: () => number) {
    this.#path = resolve(path);
    this.#now = now;
    let bytes: Buffer;
    try {
      bytes = readFileSync(this.#path);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
      throw error;
    }
    const lines = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes).split("\n");
    if (lines.pop() !== "") throw new Error("Torn trade journal: its last row is incomplete");
    for (const [index, line] of lines.entries()) {
      try {
        this.#read(line)();
      } catch (error) {
        throw new Error("Invalid trade journal at line " + (index + 1), { cause: error });
      }
    }
    this.#size = bytes.length;
  }

  /**
   * "appended" is the first intent for this request ID. "duplicate" means that the trade was started before,
   * so it must not reach the wallet again. Other terms under a used ID throw RecordConflictError.
   */
  appendIntent(intent: OwnTradeIntent): "appended" | "duplicate" {
    return this.#append({ kind: "intent", recordedAtMs: this.#now(), intent });
  }

  /**
   * Writes evidence only when it adds something: the signature, or a new final result.
   * So a late unknown answer never hides a final one. Evidence that the recorder refuses throws and changes
   * nothing. That includes a success without its fill, so the trade stays unknown until the fill is read.
   * Another signature for this trade, or a signature of another trade, throws RecordConflictError.
   */
  appendResult(owner: string, requestId: string, evidence: DevnetTradeEvidence): "appended" | "duplicate" {
    return this.#append({ kind: "result", recordedAtMs: this.#now(), owner, requestId, evidence });
  }

  /** The trades of one wallet, oldest first. An empty list says only that none is written here. */
  trades(owner: string): readonly OwnTrade[] {
    this.#checkFile();
    return Object.freeze([...this.#tradesOf(owner).values()].map(view));
  }

  /** One trade of one wallet. Undefined says only that it is not written here. */
  trade(owner: string, requestId: string): OwnTrade | undefined {
    this.#checkFile();
    const trade = this.#tradesOf(owner).get(requestId);
    return trade && view(trade);
  }

  /** Every read goes through here, so each one needs an owner. */
  #tradesOf(owner: string): Map<string, Trade> {
    if (!isId(owner, 32)) throw new Error("Expected the wallet of the owner");
    return this.#owners.get(owner) ?? new Map<string, Trade>();
  }

  /** A second writer, a lost file and a failed write all change the size. Then only reopening helps. */
  #checkFile(): void {
    const size = statSync(this.#path, { throwIfNoEntry: false })?.size ?? 0;
    if (size !== this.#size) throw new Error("The trade journal changed on disk. Reopen it to check every row");
  }

  #append(row: Row): "appended" | "duplicate" {
    this.#checkFile();
    const change = this.#change(row);
    if (change === null) return "duplicate";
    const line = encode(change.row);
    // Memory takes the row as the file will give it back. A row that reopening would refuse is never written.
    const apply = this.#read(line);
    appendFileSync(this.#path, line + "\n", { mode: 0o600, flush: true });
    if (this.#size === 0) {
      // A new file survives a power loss only when its directory entry is on disk too.
      const directory = openSync(dirname(this.#path), "r");
      try { fsyncSync(directory); } finally { closeSync(directory); }
    }
    this.#size += Buffer.byteLength(line) + 1;
    apply();
    return "appended";
  }

  /** Checks one line of the file. The comparison also finds a repeated or extra field and a rounded number. */
  #read(line: string): () => void {
    const change = this.#change(decode(line));
    if (change === null || encode(change.row) !== line) throw new Error("This journal does not write such a row");
    return change.apply;
  }

  /** The one rule for a new row and for a row from the file. Null means that the row adds nothing. */
  #change(row: Row): { readonly row: Row; readonly apply: () => void } | null {
    const { kind, recordedAtMs } = row;
    if (!Number.isSafeInteger(recordedAtMs) || recordedAtMs <= 0) throw new Error("Expected a row time in Unix milliseconds");
    if (kind === "intent") {
      const intent = readIntent(row.intent);
      const trades = this.#tradesOf(intent.owner);
      const earlier = trades.get(intent.requestId);
      if (earlier !== undefined) {
        if (isDeepStrictEqual(earlier.intent, intent)) return null;
        throw new RecordConflictError("This request ID belongs to a trade with other terms");
      }
      const trade: Trade = { intent, startedAtMs: recordedAtMs, signature: null, results: [] };
      return { row: { kind, recordedAtMs, intent }, apply: () => {
        this.#owners.set(intent.owner, trades.set(intent.requestId, trade));
      } };
    }
    if (kind !== "result") throw new Error("Unknown trade row kind");
    const trade = this.#tradesOf(row.owner).get(row.requestId);
    if (trade === undefined) throw new Error("A result needs the intent of its trade first");
    const { signature, result, kept } = judge(row.evidence, trade.intent);
    if ((trade.signature ?? signature) !== signature || (this.#signatures.get(signature) ?? trade) !== trade) {
      throw new RecordConflictError("One trade has one transaction, and no two trades share it");
    }
    if (result === null ? trade.signature !== null : trade.results.some(known => isDeepStrictEqual(known, result))) return null;
    const { owner, requestId } = trade.intent;
    return { row: { kind, recordedAtMs, owner, requestId, evidence: kept }, apply: () => {
      trade.signature = signature;
      this.#signatures.set(signature, trade);
      if (result !== null) trade.results.push(result);
    } };
  }
}
