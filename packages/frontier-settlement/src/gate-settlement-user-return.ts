/**
 * Accepts a devnet settlement or refund only when its finalized balance changes match the approved intent.
 *
 * reconcileDevnetSettlement makes the one lookup of confirmDevnetSend and reads the balances of that receipt:
 *
 *   reconciled  Exactly two token balances changed, both in the approved mint: the source lost the amount and the
 *               original user gained it. The claim store then tied the signature to this intent.
 *   failed      The transaction landed with an error, and no token moved.
 *   refused     Complete evidence contradicts the intent, or the signature or intent is already settled.
 *   unknown     Evidence is missing, partial or unreadable. It is never read as another status.
 *
 * - Nothing here signs, sends or tries again. No status is a permission to pay again, "failed" and "refused" included.
 * - The original user is the only receiver an intent can name. The host takes it from its own funding record.
 *   This check doesn't prove who funded the intent.
 * - The original user may pay the network fee and the rent of its own token accounts, and no other SOL.
 * - Balances count per owner. A transfer fee or any second payment in the same transaction is refused.
 * - Plain SOL has no mint. So this check can't reconcile a refund in plain SOL, only in wrapped SOL.
 */
import { createHash } from "node:crypto";
import { ClusterNotAllowed } from "@bark/frontier-gates/cluster";
import { requireAssumption, requireDecision } from "@bark/frontier-gates/decisions";
import { flagEnabled } from "@bark/frontier-gates/flags";
import { profile } from "@bark/frontier-gates/profile";
import { isReadRecord, NATIVE_SOL_MINT } from "@bark/solana";
import { isBase58Bytes, isPublicId, readDevnetSend, UNKNOWN, type DevnetConfirmationTransport } from "./devnet-send-confirm.js";

export { confirmDevnetSend } from "./devnet-send-confirm.js";
export type { DevnetConfirmation, DevnetConfirmationTransport } from "./devnet-send-confirm.js";

// F10 itself stays closed. This check only reads devnet, so the localnet profile can't load it either.
const { question } = requireAssumption("ASSUME-SETTLEMENT-OPTION-3");
if (profile === "localnet" || flagEnabled("F10")) requireDecision(question);

export interface DevnetSettlementIntent {
  readonly cluster: "devnet";
  readonly kind: "settlement" | "refund";
  /** The host's own unique name for the intent: 1 to 128 letters, digits, dots, underscores, colons or hyphens. */
  readonly intentId: string;
  /** The owner of the token accounts that pay, such as an escrow authority. */
  readonly source: string;
  /** The wallet that funded the intent. A settlement and a refund both have to return to it. */
  readonly originalUser: string;
  readonly mint: string;
  /** In base units of the mint. */
  readonly amount: bigint;
}

export interface SettlementClaim {
  readonly signature: string;
  readonly intentId: string;
  /** SHA-256 of every field of the intent, so an edited intent doesn't pass as the settled one. */
  readonly intentDigest: string;
}

/** The host's durable record of settled intents. */
export interface SettlementClaims {
  /**
   * In one atomic, durable step: keep the claim, unless a kept claim already has its signature or its intentId.
   * Then answer with every kept claim that has one of the two, the new one included. Reject when it may not be durable.
   * The same claim can come again, for example after a restart.
   */
  claim(claim: SettlementClaim): Promise<readonly SettlementClaim[]>;
}

export type SettlementRefusal =
  | "invalid-intent" | "wrong-network" | "wrong-mint" | "wrong-recipient" | "wrong-source" | "wrong-amount"
  /** SOL left the original user beyond the network fee and the rent of its own token accounts. */
  | "user-charged"
  | "signature-already-used" | "intent-already-settled";

export type DevnetSettlementResult =
  | (DevnetSettlementIntent & {
    readonly status: "reconciled"; readonly signature: string; readonly slot: number; readonly retry: false;
  })
  | { readonly status: "failed"; readonly slot: number; readonly retry: false }
  | { readonly status: "refused"; readonly reason: SettlementRefusal; readonly retry: false }
  | {
    readonly status: "unknown"; readonly reason: "unconfirmed" | "balances-unreadable" | "claim-unrecorded";
    readonly retry: false; readonly message: typeof UNKNOWN.message;
  };

interface Units { readonly owner: string; readonly mint: string; readonly units: bigint }
/** One token account as the receipt lists it. */
interface Holding extends Units { readonly account: number }
interface Evidence {
  /** Every owner and mint whose total changed, and by how much. */
  readonly changes: readonly Units[];
  /** The change in SOL of the original user and its token accounts, before the network fee. */
  readonly userLamports: bigint;
}

const INTENT_FIELDS: readonly string[] = ["cluster", "kind", "intentId", "source", "originalUser", "mint", "amount"];
const INTENT_ID = /^[A-Za-z0-9._:-]{1,128}$/;
const U64_MAX = (1n << 64n) - 1n;
/** A u64 as the node writes it: no sign and no leading zero. */
const UNITS = /^(?:0|[1-9]\d{0,19})$/;
/** An account index is one byte. */
const MAX_ACCOUNTS = 256;

const refused = (reason: SettlementRefusal): DevnetSettlementResult =>
  Object.freeze({ status: "refused", reason, retry: false });
const unknown = (reason: Extract<DevnetSettlementResult, { status: "unknown" }>["reason"]): DevnetSettlementResult =>
  Object.freeze({ status: "unknown", reason, retry: false, message: UNKNOWN.message });

/** A plain copy that reads each field once. Undefined for a proxy, a function or a throwing getter. */
function copyOf(value: unknown): unknown {
  try {
    return structuredClone(value);
  } catch {
    return undefined;
  }
}

/** The own fields of an object. Any other value has none. */
function fieldsOf(value: unknown): Readonly<Record<string, unknown>> {
  return Object.assign(Object.create(null), isReadRecord(value) ? value : null);
}

/** A list without holes, or null when it is no list or too long. A hole becomes undefined and fails the next check. */
function listOf(value: unknown, most: number): readonly unknown[] | null {
  return Array.isArray(value) && value.length <= most ? Array.from(value) : null;
}

const isCount = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) >= 0;

/** A checked copy of the intent, or null. The cluster is left to the network check. */
function approvedIntent(value: unknown): DevnetSettlementIntent | null {
  const copy = fieldsOf(copyOf(value));
  const { cluster, kind, intentId, source, originalUser, mint, amount } = copy;
  // An extra field, such as another recipient, would ask for something that is not checked here.
  if (Object.keys(copy).some(name => !INTENT_FIELDS.includes(name)) ||
      (kind !== "settlement" && kind !== "refund") || typeof intentId !== "string" || !INTENT_ID.test(intentId) ||
      !isPublicId(source, 32) || !isPublicId(originalUser, 32) || source === originalUser || !isPublicId(mint, 32) ||
      typeof amount !== "bigint" || amount <= 0n || amount > U64_MAX) return null;
  return Object.freeze({ cluster: cluster as "devnet", kind, intentId, source, originalUser, mint, amount });
}

function lamportsOf(value: unknown, accounts: number): readonly bigint[] | null {
  const list = listOf(value, accounts);
  return list?.length === accounts && list.every(isCount) ? list.map(units => BigInt(units)) : null;
}

/** Null when an entry is incomplete, or when an account is listed twice and would count double. */
function holdingsOf(value: unknown, accounts: number): readonly Holding[] | null {
  const holdings: Holding[] = [];
  for (const entry of listOf(value, accounts) ?? [null]) {
    const { accountIndex: account, owner, mint, uiTokenAmount } = fieldsOf(entry);
    const { amount } = fieldsOf(uiTokenAmount);
    if (!isCount(account) || account >= accounts || holdings.some(holding => holding.account === account) ||
        !isBase58Bytes(owner, 32) || !isBase58Bytes(mint, 32) ||
        typeof amount !== "string" || !UNITS.test(amount) || BigInt(amount) > U64_MAX) return null;
    holdings.push({ account, owner, mint, units: BigInt(amount) });
  }
  return holdings;
}

/** What the finalized receipt says about balances, or null when any part is missing or contradicts another. */
function evidenceOf(receipt: unknown, user: string): Evidence | null {
  const { transaction, meta } = fieldsOf(copyOf(receipt));
  const { fee, loadedAddresses, preBalances, postBalances, preTokenBalances, postTokenBalances } = fieldsOf(meta);
  // The balance lists follow the static keys, then the loaded writable keys, then the loaded readonly keys.
  const { writable, readonly } = fieldsOf(loadedAddresses);
  const keys = [fieldsOf(fieldsOf(transaction).message).accountKeys, writable ?? [], readonly ?? []]
    .flatMap(list => listOf(list, MAX_ACCOUNTS) ?? [null]);
  if (keys.length > MAX_ACCOUNTS || !isCount(fee) ||
      !keys.every((key, at) => isBase58Bytes(key, 32) && keys.indexOf(key) === at)) return null;

  const [pre, post] = [lamportsOf(preBalances, keys.length), lamportsOf(postBalances, keys.length)];
  const [before, after] = [holdingsOf(preTokenBalances, keys.length), holdingsOf(postTokenBalances, keys.length)];
  if (!pre || !post || !before || !after) return null;
  // Only the network fee leaves a transaction. Any other total means that a balance is wrong.
  const sum = (units: readonly bigint[]) => units.reduce((total, unit) => total + unit, 0n);
  if (sum(pre) - sum(post) !== BigInt(fee)) return null;
  // A token account that only one side lists was opened or closed, so the other side holds no SOL.
  // If it holds SOL, the node left out its token balance.
  const gap = (one: readonly Holding[], other: readonly Holding[], lamports: readonly bigint[]) =>
    one.some(({ account }) => lamports[account] !== 0n && !other.some(holding => holding.account === account));
  if (gap(before, after, post) || gap(after, before, pre)) return null;

  const totals: { -readonly [K in keyof Units]: Units[K] }[] = [];
  for (const { owner, mint, units } of [...before.map(one => ({ ...one, units: -one.units })), ...after]) {
    const total = totals.find(one => one.owner === owner && one.mint === mint);
    if (total) total.units += units;
    else totals.push({ owner, mint, units });
  }
  const owned = (side: readonly Holding[], lamports: readonly bigint[]) => sum(lamports.filter((_, at) =>
    keys[at] === user || side.some(({ account, owner }) => account === at && owner === user)));
  // The first key pays the network fee.
  const userLamports = owned(after, post) - owned(before, pre) + (keys[0] === user ? BigInt(fee) : 0n);
  return { changes: totals.filter(({ units }) => units !== 0n), userLamports };
}

/** The first difference between the balance changes and the intent, or null for an exact match. */
function mismatch({ changes, userLamports }: Evidence, intent: DevnetSettlementIntent): SettlementRefusal | null {
  const { source, originalUser, mint, amount } = intent;
  if (changes.some(change => change.mint !== mint)) return "wrong-mint";
  if (changes.some(({ owner, units }) => units > 0n && owner !== originalUser)) return "wrong-recipient";
  if (changes.some(({ owner, units }) => units < 0n && owner !== source)) return "wrong-source";
  const moved = (owner: string) => changes.find(change => change.owner === owner)?.units;
  if (moved(originalUser) !== amount || moved(source) !== -amount) return "wrong-amount";
  // Wrapped SOL arrives as SOL of the user's token account too. It can't make up for SOL that the user lost.
  return userLamports < (mint === NATIVE_SOL_MINT ? amount : 0n) ? "user-charged" : null;
}

/** Null when the store holds this claim and nothing that conflicts with it. */
async function conflict(claims: SettlementClaims, claim: SettlementClaim): Promise<SettlementRefusal | "unrecorded" | null> {
  // One kept claim can have the signature, and another the intent. There can't be a third.
  let kept: readonly ReturnType<typeof fieldsOf>[];
  try {
    kept = (listOf(copyOf(await claims.claim(claim)), 2) ?? []).map(fieldsOf);
  } catch {
    return "unrecorded";
  }
  const bySignature = kept.filter(one => one.signature === claim.signature);
  const byIntent = kept.filter(one => one.intentId === claim.intentId);
  if (kept.length === 0 || !kept.every(one => bySignature.includes(one) || byIntent.includes(one))) return "unrecorded";
  if (!bySignature.every(one => one.intentId === claim.intentId && one.intentDigest === claim.intentDigest)) {
    return "signature-already-used";
  }
  return byIntent.every(one => one.signature === claim.signature) ? null : "intent-already-settled";
}

/**
 * Check one submitted settlement or refund against its approved intent. See the top of this file for the statuses.
 * It makes two reads and at most one claim. After an unknown answer, the same call may look again.
 */
export async function reconcileDevnetSettlement(
  intent: DevnetSettlementIntent, signature: string, transport: DevnetConfirmationTransport, claims: SettlementClaims,
): Promise<DevnetSettlementResult> {
  const approved = approvedIntent(intent);
  if (approved === null) return refused("invalid-intent");
  const reading = await readDevnetSend(approved.cluster, signature, transport).catch((error: unknown) => {
    if (error instanceof ClusterNotAllowed) return null;
    throw error;
  });
  if (reading === null) return refused("wrong-network");
  const { confirmation, receipt } = reading;
  if (confirmation.outcome === "unknown") return unknown("unconfirmed");
  const evidence = evidenceOf(receipt, approved.originalUser);
  if (evidence === null) return unknown("balances-unreadable");
  const { outcome, slot } = confirmation;
  // A failed transaction moves no tokens. A receipt that shows a move contradicts itself.
  if (outcome === "failed" && evidence.changes.length > 0) return unknown("balances-unreadable");
  if (outcome === "failed") return Object.freeze({ status: "failed", slot, retry: false });
  const reason = mismatch(evidence, approved);
  if (reason !== null) return refused(reason);

  // The fields have a fixed order and no line breaks, so two different intents can't give the same text.
  const intentDigest = createHash("sha256").update(Object.values(approved).join("\n")).digest("hex");
  const taken = await conflict(claims, Object.freeze({ signature, intentId: approved.intentId, intentDigest }));
  if (taken === "unrecorded") return unknown("claim-unrecorded");
  return taken === null ? Object.freeze({ ...approved, status: "reconciled", signature, slot, retry: false }) : refused(taken);
}
