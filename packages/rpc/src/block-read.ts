/**
 * Some transactions of one slot in one request: the whole block, taken apart while it arrives.
 *
 * A block is megabytes of JSON, nearly all of it about other programs. Parsing it in one go would
 * hold up every web request of the process, so the body is split at its transactions chunk by chunk,
 * and only a transaction that mentions the watched address is parsed. Nothing else is kept.
 *
 * Any doubt is an error, and the caller then reads the transactions one by one.
 */
import { setImmediate as letOthersRun } from "node:timers/promises";
import { isReadRecord, readJsonRpcResult } from "@bark/solana";
import type { FetchLike } from "./fetcher.js";

/** Stop reading a block above this many bytes. */
const MAX_BLOCK_BYTES = 16 * 1_024 * 1_024;
const ZERO = Buffer.from("0");
/** Let timers and web requests in after this many bytes. */
const BYTES_PER_TURN = 64 * 1_024;

export interface BlockTransaction {
  /** Zero-based position in the block. */
  index: number;
  /** As the provider sent it: `transaction`, `meta` and `version`, not validated. */
  record: Record<string, unknown>;
}

export interface BlockRead {
  blockTime: unknown;
  /** By signature. Only transactions that mention the address. */
  transactions: Map<string, BlockTransaction>;
}

const QUOTE = 0x22;
const BACKSLASH = 0x5c;
/** The names on the way to the list, by the depth of the object that holds them. */
const PATH = [undefined, "result", "transactions"] as const;
const LIST = PATH.length;

/**
 * Cut the elements of `result.transactions` out of an answer, wherever its chunks end.
 *
 * Each element must be an object. It is handed out and leaves a `0` behind, and the rest is then a small
 * JSON document of its own, to be parsed as usual. Only the list under exactly that path counts, once: the
 * same objects in another list stay in the rest.
 */
function createSplitter(onTransaction: (text: Buffer, index: number) => void) {
  // 0 outside a string, 1 inside one, 2 just behind a backslash.
  let text = 0;
  let depth = 0;
  /** How many containers around this byte are on the way to the list. LIST: the innermost of them is the list. */
  let onPath = 0;
  /** The last string outside the list, while it can still be a name on the path. */
  let string = "";
  /** The string before the last colon. */
  let name = "";
  let listed = false;
  let count = 0;
  /** The pieces so far of the transaction that the last chunk cut off. */
  let taken: Buffer[] | undefined;
  const rest: Uint8Array[] = [];
  return {
    push(bytes: Uint8Array) {
      const chunk = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const length = chunk.length;
      let from = 0;
      let inText = text;
      let level = depth;
      for (let at = 0; at < length; at += 1) {
        const byte = chunk[at]!;
        if (inText !== 0) {
          if (inText === 2) inText = 1;
          else if (byte === BACKSLASH) inText = 2;
          else if (byte === QUOTE) inText = 0;
          // An escaped name keeps its backslash here. It then matches nothing, and the block is refused.
          if (inText !== 0 && level < LIST && string.length < 16) string += String.fromCharCode(byte);
          continue;
        }
        const opens = byte === 0x7b || byte === 0x5b; // { [
        const inList = level === LIST && onPath === LIST;
        if (inList && !(byte === 0x7b || byte === 0x5d || byte === 0x2c || byte <= 0x20)) { // { ] ,
          throw new Error("block lists something that is not an object");
        }
        if (byte === QUOTE) {
          inText = 1;
          string = "";
        } else if (byte === 0x3a) { // colon
          if (level < LIST) name = string;
        } else if (opens) {
          if (inList) {
            // Copies, here and below: a view would keep the whole chunk in memory.
            rest.push(new Uint8Array(chunk.subarray(from, at)), ZERO);
            from = at;
            taken = [];
          } else if (level === onPath && level < LIST && (level === 0 || name === PATH[level])
            && byte === (level + 1 === LIST ? 0x5b : 0x7b)) {
            onPath += 1;
            if (onPath === LIST) {
              if (listed) throw new Error("block has two lists of transactions");
              listed = true;
            }
          }
          level += 1;
        } else if (byte === 0x7d || byte === 0x5d) { // } ]
          level -= 1;
          if (level < onPath) onPath = level;
          if (level === LIST && taken !== undefined) {
            const end = chunk.subarray(from, at + 1);
            onTransaction(taken.length === 0 ? end : Buffer.concat([...taken, end]), count);
            from = at + 1;
            taken = undefined;
            count += 1;
          }
        }
      }
      text = inText;
      depth = level;
      if (from < length) (taken ?? rest).push(Buffer.from(chunk.subarray(from)));
    },
    /** The rest, parsed, and how many transactions were handed out. */
    end: () => ({ rest: JSON.parse(Buffer.concat(rest).toString("utf8")) as unknown, count }),
  };
}

export async function readBlock(options: {
  url: string;
  fetchImpl: FetchLike;
  address: string;
  slot: number;
  signal: AbortSignal;
  /** The provider sent this HTTP status or RPC error code instead of a block. */
  onFailure?: (code: number) => void;
}): Promise<BlockRead> {
  const { url, fetchImpl, address, slot, signal, onFailure } = options;
  const response = await fetchImpl(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "getBlock",
      params: [slot, {
        commitment: "finalized", encoding: "json", transactionDetails: "full",
        maxSupportedTransactionVersion: 1, rewards: false,
      }],
    }),
    signal,
    redirect: "error",
  });
  if (!response.ok) onFailure?.(response.status);
  const body = (response as { body?: ReadableStream<Uint8Array> | null }).body;
  if (body == null) throw new Error("block body is not a stream");
  const reader = body.getReader();
  // Node's fetch can forget its signal once the headers are in. Cancelling the reader always works.
  const cancel = () => { reader.cancel().catch(() => {}); };
  signal.addEventListener("abort", cancel, { once: true });
  try {
    if (!response.ok) throw new Error("block refused");
    const transactions = new Map<string, BlockTransaction>();
    const splitter = createSplitter((text, index) => {
      if (!text.includes(address)) return;
      const record = JSON.parse(text.toString("utf8")) as Record<string, unknown>;
      const signatures = isReadRecord(record.transaction) ? record.transaction.signatures : undefined;
      const signature: unknown = Array.isArray(signatures) ? signatures[0] : undefined;
      if (typeof signature !== "string" || signature.length === 0 || transactions.has(signature)) {
        throw new Error("block has a contradictory transaction");
      }
      transactions.set(signature, { index, record });
    });
    let bytes = 0;
    let turn = BYTES_PER_TURN;
    for (;;) {
      const { done, value } = await reader.read();
      // A cancelled read ends like a finished one, but half a block does not parse below.
      if (done) break;
      bytes += value.length;
      if (bytes > MAX_BLOCK_BYTES) throw new Error("block too large");
      splitter.push(value);
      if (bytes >= turn) {
        turn = bytes + BYTES_PER_TURN;
        await letOthersRun();
      }
    }
    const { rest, count } = splitter.end();
    const block = readJsonRpcResult(rest, 1, (kind, code) => {
      if (code !== undefined) onFailure?.(code);
      throw new Error(kind);
    });
    const list = isReadRecord(block) ? block.transactions : undefined;
    if (!isReadRecord(block) || !Array.isArray(list) || list.length !== count || !list.every((entry) => entry === 0)) {
      throw new Error("block is not a list of transactions");
    }
    return { blockTime: block.blockTime, transactions };
  } finally {
    signal.removeEventListener("abort", cancel);
    cancel();
  }
}
