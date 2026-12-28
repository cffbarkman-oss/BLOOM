/**
 * Finalized address history between two slots (rehearsal step D9).
 * Spec: docs/bark/backend/DEVNET-E2E-REHEARSAL.md, step D9.
 *
 * The receipt replay (receipt-replay.ts) checks balances, not completeness.
 * It leaves listing the account's transactions to its caller.
 * This module lists them for one address and one slot window.
 * It then compares that list with the run's own signatures.
 *
 * The window is every slot from `fromSlot` to `toSlot`, both included.
 * For D9, `toSlot` is the closing read's slot.
 * `fromSlot` is the opening read's slot plus one.
 * A balance read at slot S already includes the transactions of slot S.
 *
 * There are three dispositions.
 * - `matched`: the window is complete and lists exactly the run's signatures.
 * - `foreign`: the window lists a signature that is not the run's.
 *   It is a stop, and it outranks `unknown`.
 *   That stop is a proposal (plan-03); spec D9 has none yet.
 *   Open question for the owner: which foreign transactions stop D9?
 *   Every one (built here), or only those that move the wallet's SOL or tokens?
 * - `unknown`: nothing is foreign, yet the window is incomplete or misses a run signature.
 *   Unknown is never matched.
 *
 * This is how a window is read and proven.
 * - Pages come newest first, as getSignaturesForAddress returns them.
 * - Each page asks for finalized history with `minContextSlot` set to `toSlot`.
 *   A node whose finalized history is below `toSlot` refuses (-32016).
 * - After the first page, `before` is the previous page's last signature.
 * - Only a listed entry older than `fromSlot` proves the lower edge.
 *   The first such entry is the floor, and reading stops at its page.
 * - `until` is never sent: a listing it ends looks like a cut one.
 *
 * A short page only shows what that node still holds.
 * Agave without long-term storage ends a listing at its oldest block.
 * It returns no error (rpc/src/rpc.rs and ledger/src/blockstore.rs, v4.5.0).
 * So a short page without the floor leaves the window incomplete.
 * So do a failed read and a malformed page.
 * So does reaching the page cap.
 * A page with an entry that is not finalized is not used either.
 * Neither is a page out of slot order or one that repeats a signature.
 *
 * Complete means the node's own finalized listing covers the window.
 * That is the node's claim, as with every RPC read.
 *
 * Read-only: the injected reader is the only call this module makes.
 * Devnet and localnet only; same-model review is not an audit.
 */

import { decodeBase58, encodeBase58 } from "./base58.js";
import { PublicKey } from "./public-key.js";
import { isReadRecord } from "./read-transport-error.js";

/** The most entries one getSignaturesForAddress call returns. */
export const ADDRESS_HISTORY_PAGE_LIMIT = 1_000;

/** Pages read at most, unless the input sets `maxPages`. */
export const ADDRESS_HISTORY_MAX_PAGES = 10;

/** The getSignaturesForAddress config each page sends. */
export interface AddressHistoryReadConfig {
  readonly commitment: "finalized";
  /** Always `toSlot`. */
  readonly minContextSlot: number;
  readonly limit: number;
  /** The previous page's last signature; absent on the first page. */
  readonly before?: string;
}

/**
 * Lists one page: the getSignaturesForAddress result for (address, config).
 * Send `config` unchanged, as `rpc.call("getSignaturesForAddress", [address, config])` does.
 * SolanaRpc's typed helper drops `commitment` and `minContextSlot` (18 Dec 2026).
 * A throw makes the window incomplete; it never reads as an empty page.
 */
export type AddressHistoryReader = (address: string, config: AddressHistoryReadConfig) => Promise<unknown>;

export type AddressHistoryDisposition = "matched" | "foreign" | "unknown";

export interface AddressHistoryInput {
  /** The address whose history is listed (the rehearsal wallet). */
  address: string;
  /** First slot of the window, included. */
  fromSlot: number;
  /** Last slot of the window, included; each page's `minContextSlot`. */
  toSlot: number;
  /** The run's transaction signatures, in any order. */
  signatures: readonly string[];
  getSignaturesForAddress: AddressHistoryReader;
  /** Entries per page, 1 to 1000; default 1000. */
  pageLimit?: number;
  /** Pages read at most; default ADDRESS_HISTORY_MAX_PAGES. */
  maxPages?: number;
}

/** One finalized entry inside the window. */
export interface AddressHistoryEntry {
  signature: string;
  slot: number;
  /** `run`: one of the run's signatures. `foreign`: any other one, a stop. */
  kind: "run" | "foreign";
}

export interface RunSignatureStatus {
  signature: string;
  /** `listed` only when a used page lists it inside the window. */
  status: "listed" | "unknown";
  /** The slot where a used page lists it; null when no used page does. */
  slot: number | null;
}

export interface AddressHistoryReason {
  disposition: "foreign" | "unknown";
  /** The signature it is about; null for the whole window. */
  signature: string | null;
  /** Fixed text plus public chain facts: signatures, slots, counts. */
  text: string;
}

export interface AddressHistoryWindow {
  disposition: AddressHistoryDisposition;
  address: string;
  fromSlot: number;
  toSlot: number;
  /** `complete` only when the floor was reached on used pages alone. */
  coverage: "complete" | "incomplete";
  /** Slot of the newest listed entry below `fromSlot`, or null. */
  floorSlot: number | null;
  /** Pages asked for, a failed or unused one included. */
  pages: number;
  /** Every entry the used pages list inside the window, newest first. */
  entries: AddressHistoryEntry[];
  /** The run's signatures, in input order. */
  runSignatures: RunSignatureStatus[];
  /** The coverage gap, then foreign entries, then run signatures not listed. */
  reasons: AddressHistoryReason[];
}

type Dictionary = Record<string, true>;

interface Checked {
  address: string;
  fromSlot: number;
  toSlot: number;
  signatures: string[];
  run: Dictionary;
  read: AddressHistoryReader;
  pageLimit: number;
  maxPages: number;
}

/** One listed entry as the node reports it. */
interface Listed {
  signature: string;
  slot: number;
  /** The node's confirmationStatus; null when it reports none. */
  mark: "processed" | "confirmed" | "finalized" | null;
}

function isSafeCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

/** A canonical base58 address: 32 bytes that encode back to the same text. */
function isAddressText(value: unknown): value is string {
  if (typeof value !== "string" || value.length < 32 || value.length > 44) return false;
  try {
    return new PublicKey(value).toBase58() === value;
  } catch {
    return false;
  }
}

/** A canonical base58 transaction signature (64 bytes). */
function isSignatureText(value: unknown): value is string {
  if (typeof value !== "string" || value.length < 64 || value.length > 88) return false;
  try {
    const bytes = decodeBase58(value);
    return bytes.length === 64 && encodeBase58(bytes) === value;
  } catch {
    return false;
  }
}

/** A whole count from 1 to `most`; `fallback` when absent. */
function countOf(value: unknown, name: string, fallback: number, most: number): number {
  if (value === undefined) return fallback;
  if (typeof value !== "number" || !Number.isSafeInteger(value)) throw new TypeError(name + " must be a whole number");
  if (value < 1 || value > most) throw new RangeError(name + " must be from 1 to " + most);
  return value;
}

function checkedInput(input: AddressHistoryInput): Checked {
  if (!isReadRecord(input)) throw new TypeError("readAddressHistoryWindow needs an input object");
  const { address, fromSlot, toSlot, signatures, getSignaturesForAddress } = input;
  if (!isAddressText(address)) throw new TypeError("address must be a base58 address");
  if (!isSafeCount(fromSlot) || !isSafeCount(toSlot)) throw new TypeError("fromSlot and toSlot must be slot numbers");
  if (fromSlot > toSlot) throw new RangeError("fromSlot must not be after toSlot");
  if (!Array.isArray(signatures) || !signatures.every(isSignatureText)) {
    throw new TypeError("signatures must be base58 transaction signatures");
  }
  const run: Dictionary = Object.create(null);
  for (const signature of signatures) {
    if (run[signature]) throw new RangeError("a signature is listed twice; the run sends each once");
    run[signature] = true;
  }
  if (typeof getSignaturesForAddress !== "function") throw new TypeError("getSignaturesForAddress must be a function");
  const pageLimit = countOf(input.pageLimit, "pageLimit", ADDRESS_HISTORY_PAGE_LIMIT, ADDRESS_HISTORY_PAGE_LIMIT);
  const maxPages = countOf(input.maxPages, "maxPages", ADDRESS_HISTORY_MAX_PAGES, Number.MAX_SAFE_INTEGER);
  return { address, fromSlot, toSlot, signatures: [...signatures], run, read: getSignaturesForAddress, pageLimit, maxPages };
}

/** A confirmationStatus as the node writes it; undefined when it is no known mark. */
function markOf(value: unknown): Listed["mark"] | undefined {
  if (value === undefined || value === null) return null;
  return value === "processed" || value === "confirmed" || value === "finalized" ? value : undefined;
}

/** The page's entries, or why it is not a well-formed listing. Each field is read once. */
function listedOf(reply: unknown, limit: number): Listed[] | string {
  if (!Array.isArray(reply)) return "not a list";
  if (reply.length > limit) return "more than " + limit + " entries";
  const listed: Listed[] = [];
  for (let at = 0; at < reply.length; at += 1) {
    const entry: unknown = reply[at];
    const malformed = "entry " + (at + 1) + " is not a signature, slot and status";
    if (!isReadRecord(entry)) return malformed;
    const { signature, slot, confirmationStatus } = entry;
    const mark = markOf(confirmationStatus);
    if (!isSignatureText(signature) || !isSafeCount(slot) || mark === undefined) return malformed;
    listed.push({ signature, slot, mark });
  }
  return listed;
}

/** Why a well-formed page cannot be used; null when it can. */
function unusable(page: readonly Listed[], listedSlot: Readonly<Record<string, number>>, lowest: number | null): string | null {
  let previous = lowest;
  const fresh: Dictionary = Object.create(null);
  for (const entry of page) {
    const named = entry.signature + " at slot " + entry.slot;
    if (entry.mark !== "finalized") return named + " is not finalized (" + (entry.mark ?? "no status") + ")";
    if (previous !== null && entry.slot > previous) return "slot " + entry.slot + " follows slot " + previous + ", out of order";
    if (entry.signature in listedSlot || fresh[entry.signature]) return named + " is listed twice";
    fresh[entry.signature] = true;
    previous = entry.slot;
  }
  return null;
}

/** The config of one page: frozen, finalized, bound to `toSlot`. */
function pageConfig(toSlot: number, limit: number, before: string | null): AddressHistoryReadConfig {
  return Object.freeze(before === null
    ? { commitment: "finalized" as const, minContextSlot: toSlot, limit }
    : { commitment: "finalized" as const, minContextSlot: toSlot, limit, before });
}

function unknownRun(signature: string, slot: number | null, fromSlot: number): AddressHistoryReason {
  const where = slot === null ? "is missing from the window"
    : "is listed at slot " + slot + (slot < fromSlot ? ", before the window" : ", after the window");
  return { disposition: "unknown", signature, text: "run signature " + signature + " " + where };
}

/**
 * Lists `address` newest first, page by page, down to the floor below `fromSlot`.
 * Then it compares the window with the run's signatures.
 * Only malformed input throws (TypeError or RangeError), before any read.
 * A failing reader never throws here: the window is incomplete instead.
 */
export async function readAddressHistoryWindow(input: AddressHistoryInput): Promise<AddressHistoryWindow> {
  const checked = checkedInput(input);
  const { address, fromSlot, toSlot, pageLimit, maxPages } = checked;
  // The slot of every entry on a used page, by signature.
  const listedSlot: Record<string, number> = Object.create(null);
  const inWindow: AddressHistoryEntry[] = [];
  let lowest: number | null = null;
  let floorSlot: number | null = null;
  let gap: string | null = null;
  let before: string | null = null;
  let pages = 0;
  while (floorSlot === null && gap === null) {
    if (pages === maxPages) {
      gap = "page cap of " + maxPages + " reached with none below slot " + fromSlot;
      break;
    }
    pages += 1;
    let reply: unknown;
    try {
      reply = await checked.read(address, pageConfig(toSlot, pageLimit, before));
    } catch {
      gap = "page " + pages + ": the read failed; that is never an empty page";
      break;
    }
    const page = listedOf(reply, pageLimit);
    const problem = typeof page === "string" ? page : unusable(page, listedSlot, lowest);
    if (typeof page === "string" || problem !== null) {
      gap = "page " + pages + ": " + problem;
      break;
    }
    for (const entry of page) {
      listedSlot[entry.signature] = entry.slot;
      lowest = entry.slot;
      if (entry.slot < fromSlot) {
        if (floorSlot === null) floorSlot = entry.slot;
      } else if (entry.slot <= toSlot) {
        const kind = checked.run[entry.signature] === true ? "run" : "foreign";
        inWindow.push({ signature: entry.signature, slot: entry.slot, kind });
      }
    }
    if (floorSlot === null && page.length < pageLimit) {
      gap = "page " + pages + ": " + page.length + " of " + pageLimit + " entries and none below slot " + fromSlot
        + ". A short page does not prove that nothing older exists.";
    }
    before = page[page.length - 1]?.signature ?? null;
  }

  const reasons: AddressHistoryReason[] = [];
  if (gap !== null) reasons.push({ disposition: "unknown", signature: null, text: gap });
  for (const entry of inWindow) {
    if (entry.kind === "foreign") {
      reasons.push({ disposition: "foreign", signature: entry.signature,
        text: "foreign transaction " + entry.signature + " at slot " + entry.slot });
    }
  }
  const runSignatures = checked.signatures.map((signature): RunSignatureStatus => {
    const slot = signature in listedSlot ? listedSlot[signature]! : null;
    if (slot !== null && slot >= fromSlot && slot <= toSlot) return { signature, status: "listed", slot };
    reasons.push(unknownRun(signature, slot, fromSlot));
    return { signature, status: "unknown", slot };
  });
  const foreign = inWindow.some((entry) => entry.kind === "foreign");
  const missing = runSignatures.some((status) => status.status === "unknown");
  const disposition: AddressHistoryDisposition = foreign ? "foreign" : gap !== null || missing ? "unknown" : "matched";
  return {
    disposition, address, fromSlot, toSlot, coverage: gap === null ? "complete" : "incomplete", floorSlot, pages,
    entries: inWindow, runSignatures, reasons,
  };
}
