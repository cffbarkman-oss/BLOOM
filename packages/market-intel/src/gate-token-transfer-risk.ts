/**
 * Token transfer gate: what can stop, tax or seize a token, read just before a trade.
 *
 * `readTokenTransferRisk` sends the one request of `readMintFacts` (the mint and
 * the Clock sysvar). When the caller names a token account, it is added to that
 * same request. Every check therefore holds at one slot. Two existing flag
 * builders state the mint's settings: `assessAuthorityFlags` and
 * `assessTransferRestrictionFlags`. This module adds the checks that they lack
 * (the extension types and the token account) and one status over all of them.
 *
 * The status is the worst check, in this order:
 * - `blocking`: a restriction is in force now, or a transfer fee is already scheduled.
 * - `unknown`: a check has no answer. Its reason code tells a read that gave none
 *   (unknown) from one that could not run (unavailable).
 * - `changeable`: nothing is in force, but some key can still add a restriction later.
 * - `none-observed`: every check has an answer, and nothing above was found.
 *   That is a fact about one slot, never a safety verdict.
 *
 * It fails closed. `blocked` is false for `none-observed` only. A refused or
 * failed read, a mint or token account whose bytes do not follow the layout, and
 * an extension type without a reviewed effect on transfers are all `unknown`.
 * The extension check goes by type number. A type that the decoder learns to
 * name later stays unknown here until its effect on transfers is reviewed.
 *
 * Which launch gate this serves: `TOKEN_TRANSFER_LAUNCH_GATE`, that is G8. For
 * its threat RT02, `docs/frontier/anti-snipe-mev.md` denies every authority or
 * extension effect that nobody has qualified yet. The allowlist for that is its open item
 * F11-23 and does not exist yet, so a held key blocks too. That includes the
 * freeze authority of a well-known token. Passing this check never closes G8.
 *
 * Out of scope: the mint, metadata and mint close authorities, which cannot stop
 * a transfer (a mint closes only at zero supply); the venue; and whether a sell
 * runs, which `@bark/simulate` rates. Settings can change in the next slot, so
 * read again right before a trade.
 *
 * Read-only: no transaction is built, signed or sent. Amounts are exact bigint
 * base units.
 */

import {
  ByteReader,
  decodeAccountData,
  PublicKey,
  readToken2022Mint,
  SPL_TOKEN_PROGRAM,
  TOKEN_2022_PROGRAM,
  TOKEN_ACCOUNT_MIN_LENGTH,
  type RpcAccountInfo,
  type Token2022Mint,
} from "@bark/solana";
import {
  assessAuthorityFlags,
  FLAG_REASON_TEXT,
  type AuthorityFlag,
  type Fact,
  type FactSource,
  type FlagReason,
  type FlagStatus,
} from "./authority-flags.js";
import { readMintFacts, type MintFactsReadOptions } from "./mint-facts-read.js";
import {
  assessTransferRestrictionFlags,
  missingTransferRestrictionFacts,
  sourceScope,
  transferRestrictionFactsOfMint,
  type TransferRestrictionFacts,
} from "./transfer-restriction-flags.js";

/** The release gate in `docs/frontier/GATES.md` that this check serves, with its threat and its open item. */
export const TOKEN_TRANSFER_LAUNCH_GATE = Object.freeze({
  id: "G8",
  requirement: "Funded-use security review and F16 closure",
  threat: "RT02",
  openItem: "F11-23",
} as const);

export type TokenTransferStatus = "blocking" | "unknown" | "changeable" | "none-observed";

/** Worst first. */
const STATUS_ORDER: readonly TokenTransferStatus[] = ["blocking", "unknown", "changeable", "none-observed"];

const MINT_CHECK_IDS = [
  "extensions",
  "non-transferable",
  "default-frozen",
  "paused",
  "pause-authority",
  "freeze-authority",
  "balance-authority",
  "transfer-fee",
  "transfer-fee-authority",
  "transfer-hook",
  "transfer-hook-authority",
] as const;
const ACCOUNT_CHECK_IDS = ["account-frozen", "account-delegate", "account-settings"] as const;

/** Where a flag or flag part already states the fact, its id is reused. */
export type TokenTransferCheckId = (typeof MINT_CHECK_IDS)[number] | (typeof ACCOUNT_CHECK_IDS)[number];

/** Each check's label, and how a present setting affects a trade. */
const CHECKS: Readonly<Record<TokenTransferCheckId, { label: string; present: "blocking" | "changeable" }>> = Object.freeze({
  extensions: { label: "Token extensions", present: "blocking" },
  "non-transferable": { label: "Non-transferable token", present: "blocking" },
  "default-frozen": { label: "New accounts start frozen", present: "blocking" },
  paused: { label: "Transfers paused", present: "blocking" },
  "pause-authority": { label: "Pause authority", present: "changeable" },
  "freeze-authority": { label: "Freeze authority", present: "changeable" },
  "balance-authority": { label: "Permanent delegate", present: "blocking" },
  "transfer-fee": { label: "Transfer fee", present: "blocking" },
  "transfer-fee-authority": { label: "Transfer fee authority", present: "changeable" },
  "transfer-hook": { label: "Transfer hook", present: "blocking" },
  "transfer-hook-authority": { label: "Transfer hook authority", present: "changeable" },
  "account-frozen": { label: "Token account frozen", present: "blocking" },
  "account-delegate": { label: "Token account delegate", present: "blocking" },
  "account-settings": { label: "Token account settings", present: "blocking" },
});

export interface TokenTransferCheck {
  id: TokenTransferCheckId;
  label: string;
  status: TokenTransferStatus;
  /** Set exactly when the status is `unknown`: `not-integrated`, `source-error` and `mainnet-read-off` mean unavailable. */
  reason: FlagReason | null;
  /** The observation with its scope, or why there is none. */
  text: string;
}

/** The trader's own token account, as its bytes hold it. */
export interface TokenAccountFacts {
  address: string;
  /** The wallet or program that owns the tokens. The caller compares it with the trader. */
  owner: string;
  /** Balance in base units. */
  amount: bigint;
  frozen: boolean;
  /** `amount` is what the delegate may still move, in base units. It can exceed the balance. */
  delegate: { address: string; amount: bigint } | null;
  /** A key set to close the account. Only a wrapped SOL account can close while it still holds a balance. */
  closeAuthority: string | null;
  wrappedSol: boolean;
  /** The token program refuses every transfer out of a marked account, whatever its mint says now. */
  nonTransferable: boolean;
  /** On: a program cannot use the owner's signature to move tokens, so swaps fail. */
  cpiGuard: boolean;
  /** On: an incoming transfer without a memo fails. */
  memoRequired: boolean;
  /** The confidential transfer extension refuses every ordinary incoming transfer, so a buy into this account fails. */
  incomingTransfersOff: boolean;
  /** Extension types on this account without a reviewed effect on transfers. */
  unreviewedExtensions: number[];
}

export interface TokenTransferRisk {
  mint: string;
  /** `mint` when no token account was named. Nothing here then describes the trader's own account. */
  scope: "mint" | "mint-and-account";
  /** The worst status in `checks`. */
  status: TokenTransferStatus;
  /** True unless the status is `none-observed`. A trade must not go on while it is true. */
  blocked: boolean;
  /** Every check of the scope, always all of them and in one order. */
  checks: TokenTransferCheck[];
  /** The exact fee in force and a scheduled one, when the mint has the fee extension. */
  transferFee: AuthorityFlag["fee"];
  /** Null when no account was named, when none exists yet, or when it could not be read. */
  tokenAccount: TokenAccountFacts | null;
  /** The read behind every check. Its slot is null when nothing was observed. */
  source: FactSource;
  launchGate: typeof TOKEN_TRANSFER_LAUNCH_GATE;
}

export interface TokenTransferReadOptions extends MintFactsReadOptions {
  /** The trader's token account for this mint. It may not exist yet. */
  tokenAccount?: string;
}

/** One observation or missing answer, before it is rated. */
interface Reading {
  id: string;
  status: FlagStatus;
  reason: FlagReason | null;
  text: string;
}

const SPL_TOKEN_OWNER = SPL_TOKEN_PROGRAM.toBase58();
const TOKEN_2022_OWNER = TOKEN_2022_PROGRAM.toBase58();
const SYSTEM_PROGRAM = "11111111111111111111111111111111";
/**
 * Mint extension types whose effect on transfers is reviewed. The source is
 * solana-program/token-2022 at commit bb1cb315.
 * - 1, 6, 9, 12, 14 and 26 can restrict a transfer. Each has its own check above.
 * - 3 closes a mint without supply; 4 and 16 act on confidential balances only.
 * - 10 and 25 change the displayed amount, never the base units.
 * - 18 to 23 are metadata and group records.
 *
 * ConfidentialMintBurn (24) and PermissionedBurn (28) have a name but no review.
 */
const REVIEWED_MINT_TYPES: readonly number[] = [1, 3, 4, 6, 9, 10, 12, 14, 16, 18, 19, 20, 21, 22, 23, 25, 26];
const CONFIDENTIAL_ACCOUNT = 5;
const CONFIDENTIAL_ACCOUNT_LENGTH = 295;
/** `allow_non_confidential_credits` in that value. The program refuses ordinary incoming transfers while it is zero. */
const ORDINARY_CREDITS_OFFSET = 262;
const MEMO_TRANSFER = 8;
const CPI_GUARD = 11;
const NON_TRANSFERABLE_ACCOUNT = 13;
/**
 * Token account extension types with a reviewed effect.
 * - 5, 8, 11 and 13 can stop a transfer on their own, so the parser below reads them.
 *   13 can outlive the mint setting it came from: a mint closed at zero supply can
 *   be created again at the same address without it.
 * - 2, 15 and 27 only refuse a transfer sent without the mint. The mint settings
 *   behind them have their own checks.
 * - 7 and 17 stop no transfer.
 */
const REVIEWED_ACCOUNT_TYPES: readonly number[] =
  [2, CONFIDENTIAL_ACCOUNT, 7, MEMO_TRANSFER, CPI_GUARD, NON_TRANSFERABLE_ACCOUNT, 15, 17, 27];
/** A longer Token-2022 account holds its type in the byte after the base layout; 2 is a token account. */
const ACCOUNT_TYPE_TOKEN = 2;
const MULTISIG_LENGTH = 355;
/** Every known extension together takes under 1 KiB. The limit bounds the work on a hostile reply. */
const MAX_TOKEN_ACCOUNT_LENGTH = 4_096;
/** How many extension types one text names. */
const MAX_NAMED_TYPES = 8;

// ---------------------------------------------------------------- token account bytes

/** A key behind a u32 option tag; undefined when the tag is neither 0 nor 1. */
function optionalKey(reader: ByteReader): string | null | undefined {
  const tag = reader.u32();
  const key = reader.bytes(32);
  return tag === 0 ? null : tag === 1 ? new PublicKey(key).toBase58() : undefined;
}

/**
 * The account's facts and its mint, or null when the bytes are not an initialized
 * token account of `program`. Layout: solana-program/token-2022 at bb1cb315,
 * `interface/src/state.rs`. Facts only; no code is copied from there.
 */
function tokenAccountOf(address: string, bytes: Uint8Array, program: string): { mint: string; facts: TokenAccountFacts } | null {
  const extended = bytes.length > TOKEN_ACCOUNT_MIN_LENGTH;
  if (bytes.length < TOKEN_ACCOUNT_MIN_LENGTH || bytes.length > MAX_TOKEN_ACCOUNT_LENGTH) return null;
  if (extended && (program !== TOKEN_2022_OWNER || bytes.length === MULTISIG_LENGTH)) return null;
  const reader = new ByteReader(bytes);
  const mint = new PublicKey(reader.bytes(32)).toBase58();
  const owner = new PublicKey(reader.bytes(32)).toBase58();
  const amount = reader.u64();
  const delegate = optionalKey(reader);
  const lifecycle = reader.u8();
  const nativeTag = reader.u32();
  reader.skip(8);
  const delegatedAmount = reader.u64();
  const closeAuthority = optionalKey(reader);
  if (delegate === undefined || closeAuthority === undefined || nativeTag > 1) return null;
  // 1 is initialized and 2 is frozen; 0 is an account nobody set up.
  if (lifecycle !== 1 && lifecycle !== 2) return null;
  if (extended && reader.u8() !== ACCOUNT_TYPE_TOKEN) return null;

  const seen: number[] = [];
  let nonTransferable = false;
  let cpiGuard = false;
  let memoRequired = false;
  let incomingTransfersOff = false;
  while (reader.remaining >= 2) {
    const type = reader.u16();
    if (type === 0) break;
    if (reader.remaining < 2) return null;
    const length = reader.u16();
    if (reader.remaining < length || seen.includes(type)) return null;
    seen.push(type);
    const value = reader.bytes(length);
    if (type === CONFIDENTIAL_ACCOUNT) {
      if (length !== CONFIDENTIAL_ACCOUNT_LENGTH) return null;
      incomingTransfersOff = value[ORDINARY_CREDITS_OFFSET] === 0;
      continue;
    }
    if (type === NON_TRANSFERABLE_ACCOUNT) {
      // The marker has no value.
      if (length !== 0) return null;
      nonTransferable = true;
      continue;
    }
    if (type !== CPI_GUARD && type !== MEMO_TRANSFER) continue;
    if (length !== 1) return null;
    // The program reads every byte but zero as on.
    if (type === CPI_GUARD) cpiGuard = value[0] !== 0;
    else memoRequired = value[0] !== 0;
  }
  return {
    mint,
    facts: {
      address,
      owner,
      amount,
      frozen: lifecycle === 2,
      delegate: delegate === null ? null : { address: delegate, amount: delegatedAmount },
      closeAuthority,
      wrappedSol: nativeTag === 1,
      nonTransferable,
      cpiGuard,
      memoRequired,
      incomingTransfersOff,
      unreviewedExtensions: seen.filter((type) => !REVIEWED_ACCOUNT_TYPES.includes(type)),
    },
  };
}

/** The named account at the read's slot. Observed null: no token account exists there yet. */
function tokenAccountFact(
  address: string,
  account: RpcAccountInfo | null | undefined,
  mint: string,
  mintProgram: string | null,
): Fact<TokenAccountFacts | null> {
  if (account === undefined) return { status: "unavailable", reason: "source-error" };
  if (account === null) return { status: "observed", value: null };
  const bytes = decodeAccountData(account);
  if (account.space !== undefined && account.space !== bytes.length) return { status: "unavailable", reason: "source-error" };
  // Anybody can send SOL to an address before its token account is created there.
  if (account.owner === SYSTEM_PROGRAM && bytes.length === 0) return { status: "observed", value: null };
  const tokenOwned = account.owner === SPL_TOKEN_OWNER || account.owner === TOKEN_2022_OWNER;
  const read = tokenOwned && account.owner === mintProgram && !account.executable
    ? tokenAccountOf(address, bytes, account.owner)
    : null;
  if (read === null || read.mint !== mint) return { status: "unknown", reason: "field-missing" };
  return { status: "observed", value: read.facts };
}

// ---------------------------------------------------------------- readings

function missingReading(id: string, reason: FlagReason, status: "unknown" | "unavailable", detail = ""): Reading {
  return { id, status, reason, text: FLAG_REASON_TEXT[reason] + detail };
}

/** The first types by number, with the decoder's names, plus a count of all the rest. */
function typeList(types: readonly { type: number; name: string | null }[]): string {
  const named = types.slice(0, MAX_NAMED_TYPES).map(({ type, name }) => (name === null ? "type " + type : name + " (type " + type + ")"));
  const rest = types.length - named.length;
  return named.join(", ") + (rest > 0 ? " and " + rest + " more" : "");
}

function extensionReading(mint: Token2022Mint, scope: string): Reading {
  const unreviewed = mint.extensions.filter((entry) => !REVIEWED_MINT_TYPES.includes(entry.type));
  if (unreviewed.length > 0) {
    return missingReading("extensions", "ambiguous", "unknown",
      " Extensions with no reviewed effect on transfers: " + typeList(unreviewed) + "." + scope);
  }
  const text = mint.extensions.length === 0
    ? "This mint has no extensions."
    : "Every extension of this mint has a reviewed effect on transfers.";
  return { id: "extensions", status: "observed-false", reason: null, text: text + scope };
}

function accountReadings(address: string, fact: Fact<TokenAccountFacts | null>, source: FactSource): Reading[] {
  if (fact.status !== "observed") {
    const detail = fact.status === "unknown" ? " This address holds no readable token account of this mint." : "";
    return ACCOUNT_CHECK_IDS.map((id) => missingReading(id, fact.reason, fact.status, detail));
  }
  const scope = " Scope: token account " + address + ", " + sourceScope(source) + ".";
  const observed = (id: string, present: boolean, text: string): Reading =>
    ({ id, status: present ? "observed-true" : "observed-false", reason: null, text: text + "." + scope });
  const account = fact.value;
  if (account === null) return ACCOUNT_CHECK_IDS.map((id) => observed(id, false, "No token account exists here yet"));

  const { delegate, closeAuthority } = account;
  // A close needs an empty account, except for wrapped SOL, where it pays out the whole balance.
  const closer = account.wrappedSol && closeAuthority !== account.owner ? closeAuthority : null;
  const powers = [
    ...(delegate === null ? [] : [
      "Delegate " + delegate.address + " may move up to " + delegate.amount + " base units; the balance is " + account.amount,
    ]),
    ...(closer === null ? [] : ["Close authority " + closer + " can take the wrapped SOL in this account"]),
  ];
  const settings = [
    ...(account.nonTransferable ? ["This account is marked non-transferable, so no token in it can be sold"] : []),
    ...(account.cpiGuard ? ["CPI Guard is on, so a swap program cannot move the tokens here"] : []),
    ...(account.memoRequired ? ["Incoming transfers fail without a memo"] : []),
    ...(account.incomingTransfersOff ? ["Ordinary incoming transfers are off, so a buy into this account cannot succeed"] : []),
  ];
  const unreviewed = account.unreviewedExtensions.map((type) => ({ type, name: null }));
  return [
    observed("account-frozen", account.frozen, account.frozen
      ? "This token account is frozen, and only the freeze authority can thaw it"
      : "This token account is not frozen"),
    // An approval with nothing left to move is shown, but it moves nothing.
    observed("account-delegate", closer !== null || (delegate !== null && delegate.amount > 0n),
      powers.length === 0 ? "No other key can move these tokens on this account's approval" : powers.join(". ")),
    settings.length === 0 && unreviewed.length > 0
      ? missingReading("account-settings", "ambiguous", "unknown",
        " Account extensions with no reviewed effect on transfers: " + typeList(unreviewed) + "." + scope)
      : observed("account-settings", settings.length > 0,
        settings.length === 0 ? "No account setting stops a transfer" : settings.join(". ")),
  ];
}

/** A fee of zero now is not known to stay zero when the read could not date a later change. */
function feeReading(flag: AuthorityFlag): Reading {
  const scheduled = flag.fee?.scheduled;
  if (flag.status !== "observed-false" || scheduled === undefined || scheduled.status === "observed") return flag;
  return { id: flag.id, status: scheduled.status, reason: scheduled.reason, text: flag.text };
}

function checkOf(id: TokenTransferCheckId, readings: readonly Reading[]): TokenTransferCheck {
  const { label, present } = CHECKS[id];
  const reading = readings.find((entry) => entry.id === id);
  // A check without a reading is a defect in this module. It must never pass as answered.
  if (reading === undefined) throw new Error("token transfer check without a reading: " + id);
  const status = reading.status === "observed-true" ? present : reading.status === "observed-false" ? "none-observed" : "unknown";
  return { id, label, status, reason: reading.reason, text: reading.text };
}

function worstOf(checks: readonly TokenTransferCheck[]): TokenTransferStatus {
  return STATUS_ORDER.find((status) => checks.some((check) => check.status === status)) ?? "unknown";
}

// ---------------------------------------------------------------- public functions

function isAddress(value: unknown): value is string {
  // 32 bytes take 32 to 44 base58 digits. The length check keeps long text out of the decoder.
  if (typeof value !== "string" || value.length < 32 || value.length > 44) return false;
  try {
    return new PublicKey(value).toBase58() === value;
  } catch {
    return false;
  }
}

/**
 * Reads one mint, and the trader's token account when it is named, at one slot
 * and rates every transfer check.
 *
 * Endpoints follow the rules of `readMintFacts`: devnet and localnet always, and
 * any other only with `env.BARK_MAINNET_READ` set to "1". It throws what
 * `readMintFacts` throws for caller errors, and for a malformed `tokenAccount`,
 * which it refuses before any request. A read that fails or is refused does not
 * throw: every check is then `unknown` and the token stays blocked.
 */
export async function readTokenTransferRisk(mint: string, options: TokenTransferReadOptions): Promise<TokenTransferRisk> {
  const { rpc, tokenAccount } = options;
  if (tokenAccount !== undefined && !isAddress(tokenAccount)) {
    throw new TypeError("tokenAccount must be a base58 address of 32 bytes");
  }
  // readMintFacts applies the cluster rules, checks the bank and decodes the mint's facts. This client only adds the
  // token account to its request and keeps the reply, so that both use the same bytes at the same slot.
  let reply: readonly (RpcAccountInfo | null | undefined)[] = [];
  const sourced = await readMintFacts(mint, {
    ...options,
    rpc: {
      host: rpc.host,
      ...(typeof rpc.getGenesisHash === "function" ? { getGenesisHash: rpc.getGenesisHash.bind(rpc) } : {}),
      getMultipleAccountsAt: async (addresses, commitment) => {
        const read = await rpc.getMultipleAccountsAt(tokenAccount === undefined ? addresses : [...addresses, tokenAccount], commitment);
        reply = read.value;
        return read;
      },
    },
  });
  const { source } = sourced;
  const scope = " Scope: this mint account, " + sourceScope(source) + ".";

  // One decode fills every fact of the mint, so the freeze authority is observed exactly when all of them are.
  const { freezeAuthority } = sourced.facts;
  const mintAccount = reply[0] ?? null;
  let restrictions: TransferRestrictionFacts;
  let extensions: Reading;
  if (freezeAuthority.status === "observed" && mintAccount !== null) {
    const decoded = readToken2022Mint(decodeAccountData(mintAccount));
    restrictions = transferRestrictionFactsOfMint(decoded, mintAccount.owner === SPL_TOKEN_OWNER ? "spl-token" : "token-2022");
    extensions = extensionReading(decoded, scope);
  } else {
    const missing = freezeAuthority.status === "observed"
      ? { status: "unavailable", reason: "source-error" } as const
      : freezeAuthority;
    restrictions = missingTransferRestrictionFacts(missing);
    extensions = missingReading("extensions", missing.reason, missing.status);
  }

  const authorityFlags = assessAuthorityFlags(mint, [sourced]).flags;
  const restrictionFlags = assessTransferRestrictionFlags(mint, { mint, source, facts: restrictions }).flags;
  const readings: Reading[] = [
    extensions,
    ...restrictionFlags,
    ...restrictionFlags.flatMap((flag) => flag.parts),
    ...authorityFlags.map((flag) => (flag.id === "transfer-fee" ? feeReading(flag) : flag)),
  ];
  let account: Fact<TokenAccountFacts | null> = { status: "observed", value: null };
  if (tokenAccount !== undefined) {
    // Unavailable means that the read as a whole was refused or failed, whatever its reply held.
    account = freezeAuthority.status === "unavailable"
      ? freezeAuthority
      : tokenAccountFact(tokenAccount, reply[2], mint, mintAccount?.owner ?? null);
    readings.push(...accountReadings(tokenAccount, account, source));
  }

  const ids: readonly TokenTransferCheckId[] = tokenAccount === undefined ? MINT_CHECK_IDS : [...MINT_CHECK_IDS, ...ACCOUNT_CHECK_IDS];
  const checks = ids.map((id) => checkOf(id, readings));
  const status = worstOf(checks);
  return {
    mint,
    scope: tokenAccount === undefined ? "mint" : "mint-and-account",
    status,
    blocked: status !== "none-observed",
    checks,
    transferFee: authorityFlags.find((flag) => flag.id === "transfer-fee")?.fee ?? null,
    tokenAccount: account.status === "observed" ? account.value : null,
    source,
    launchGate: TOKEN_TRANSFER_LAUNCH_GATE,
  };
}

/**
 * The status of a transfer result that another module hands over. It throws
 * unless the result holds every check of its scope and its status and `blocked`
 * follow from them. A cut or edited result can then never read as less than it is.
 */
export function tokenTransferStatusOf(risk: TokenTransferRisk): TokenTransferStatus {
  const { scope, status, blocked, checks } = risk;
  if (scope !== "mint" && scope !== "mint-and-account") throw new TypeError("transfer.scope must be mint or mint-and-account");
  const ids: readonly string[] = scope === "mint" ? MINT_CHECK_IDS : [...MINT_CHECK_IDS, ...ACCOUNT_CHECK_IDS];
  if (!Array.isArray(checks) || checks.length !== ids.length || !ids.every((id, index) => checks[index]?.id === id)) {
    throw new RangeError("transfer.checks must hold every check of its scope, in order");
  }
  if (!checks.every((check) => STATUS_ORDER.includes(check.status))) throw new RangeError("transfer.checks has an unknown status");
  if (status !== worstOf(checks) || blocked !== (status !== "none-observed")) {
    throw new RangeError("transfer.status and transfer.blocked must follow from transfer.checks");
  }
  return status;
}
