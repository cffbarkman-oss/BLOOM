import type { MarketProject } from "@bark/api-client";
import type { LiveBalanceFeed, LiveBalanceSnapshot, LiveBalanceView, TokenBalance, TradingWarning } from "@bark/projection";
import type { FormEvent, ReactNode } from "react";
import { StateBanner } from "./components.js";
import { base58, isAddress, LIVE_LIMIT, liveReads, liveToken, liveValue, NOT_OFFERED, readFailure, type LiveFeed, type LiveReads, type LiveToken } from "./data.js";
import { checkTicket, decimalText, MarketTradeTicket, recordTicketReview, type MarketTicket, type TicketReview, type TicketSide } from "./market-trade-ticket.js";
import { LiveReadStatus, type LiveReading } from "./read-status.js";
import { neutral } from "./text-screen.js";

// The live devnet mode: browse, pick a token, read a wallet's balances, review a trade, sign it in the wallet and send it.
//
// This module keeps nothing. `App` holds one LiveSession in memory, and every action replaces it.
// Four parts of a session can wait for an answer: the search, the token, the account and the trade. Each request puts
// a new object in its part. An answer counts only while that same object is still there. So a change of wallet, token,
// network or amount drops the answers under way and the open review, without a second bookkeeping.
//
// Nothing here holds a key. Only `sign` asks a wallet for a signature, and only the user's own press calls `sign`.

const DEVNET_GENESIS = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
const DEVNET = "solana:devnet";
const SYSTEM = "11111111111111111111111111111111";
const COMPUTE_BUDGET = "ComputeBudget111111111111111111111111111111";
const ASSOCIATED_TOKEN = "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL";
const TOKEN_PROGRAMS: readonly string[] = ["TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"];
export const WRAPPED_SOL = "So11111111111111111111111111111111111111112";
const SOL = {mint: WRAPPED_SOL, symbol: "devnet SOL", decimals: 9} as const;

const PACKET_BYTES = 1232;
const SIGNATURE_FEE = 5_000n;
// The owner's ceiling for priority fee and tip per transaction, 0.01 SOL (MAX_PRIORITY_PLUS_TIP_LAMPORTS in @bark/execution).
const MAX_PRIORITY_LAMPORTS = 10_000_000n;
const MAX_COMPUTE_UNITS = 1_400_000n;
// More rent than any plain token account costs. It counts only when the quote reports no rent.
const MAX_ACCOUNT_RENT = 5_000_000n;
const READ_MS = 15_000;
const CONNECT_MS = 120_000;
const SEND_MS = 60_000;
/** How long the page repeats that the feed is live. The answer does not say how long it holds. */
const LIVE_SECONDS = 60;

// ---- What the host supplies ----

export type LiveAccount = {readonly address: string; readonly chains: readonly string[]};
export type LiveWallet = {
  readonly name: string;
  /** Opens the wallet so that the user can choose an account. */
  readonly connect: () => Promise<LiveAccount>;
  /** The account that is selected now, without opening the wallet. */
  readonly account: () => LiveAccount | null;
  /** Calls back after a change of account or network. Returns the function that ends it. */
  readonly subscribe: (changed: () => void) => () => void;
  /** Signs these exact bytes. It must not send them. "declined" only when the user refused. */
  readonly signTransaction: (request: {readonly chain: typeof DEVNET; readonly address: string; readonly transaction: Uint8Array}) => Promise<Uint8Array | "declined">;
};
export type VenueTrade = {
  readonly inputMint: string;
  readonly outputMint: string;
  readonly amountIn: bigint;
  readonly minimumOut: bigint;
  /** The accounts that pay and receive. A venue that moves native SOL uses the wallet itself. */
  readonly from: string;
  readonly to: string;
  /** Anything the instruction adds for Bark or a referrer. It must be exactly zero. */
  readonly addedFee: bigint;
};
/** A venue that may appear in a transaction. The host writes these in code. They never come from the transaction's builder. */
export type LiveVenue = {
  readonly programId: string;
  readonly name: string;
  /** The trade in one instruction of this program, or null for anything else. */
  readonly readTrade: (instruction: {readonly accounts: readonly string[]; readonly data: Uint8Array}) => VenueTrade | null;
};
export type TransactionRequest = {
  readonly network: "devnet";
  readonly wallet: string;
  readonly side: TicketSide;
  readonly inputMint: string;
  readonly outputMint: string;
  readonly amount: string;
  readonly minimumOut: string;
  readonly barkFeeBps: 0;
};
/** Builds the unsigned bytes. Its answer is not trusted: the bytes are read and checked here. */
export type LiveBuilder = {readonly build: (request: TransactionRequest, signal: AbortSignal) => Promise<Uint8Array>};
/** The reply shape of DevnetTxSender in @bark/frontier-localnet, so one adapter can serve both. */
export type LiveConfirmation = {readonly signature: string; readonly confirmationStatus: "confirmed" | "finalized"; readonly execution: "succeeded" | "failed"};
/** One adapter on one devnet endpoint. */
export type LiveTransport = {
  readonly getGenesisHash: (signal: AbortSignal) => Promise<string>;
  /**
   * Runs the unsigned bytes on devnet without any effect, and keeps their own blockhash. So a blockhash of another
   * network fails here. The lamports are all the SOL that these accounts hold together before and after the run, with
   * their rent. An account that does not exist holds 0.
   */
  readonly simulate: (transaction: Uint8Array, accounts: readonly string[], signal: AbortSignal) =>
    Promise<{readonly status: "succeeded"; readonly lamportsBefore: bigint; readonly lamportsAfter: bigint} | {readonly status: "failed" | "unknown"}>;
  /** Submits once, without retries. Only reads may follow. */
  readonly sendAndConfirm: (signed: Uint8Array, options: {readonly signal: AbortSignal; readonly maxRetries: 0; readonly skipPreflight: false}) =>
    Promise<LiveConfirmation | "timeout" | "unknown">;
  /** Looks up one transaction. "not-executed" needs finalized proof that it did not run and can no longer land. */
  readonly findTransaction: (signature: string, signal: AbortSignal) => Promise<LiveConfirmation | "not-executed" | "unknown">;
};
/** Pass one stable object. Another object counts as another network and ends the open session. */
export type LiveDevnetPorts = {
  readonly market: LiveReads;
  /**
   * A LiveBalanceFeed of @bark/projection fits as it is. `refresh` must check the genesis hash of its own endpoint
   * before it sends the address there. The page does not check that endpoint first.
   */
  readonly balances: Pick<LiveBalanceFeed, "view" | "read" | "refresh"> | null;
  readonly wallets: readonly LiveWallet[];
  readonly venues: readonly LiveVenue[];
  readonly builder: LiveBuilder | null;
  readonly transport: LiveTransport | null;
  /** Unix milliseconds. */
  readonly clock?: () => number;
};
/** Market reads from the page's own host. Wallet, balances and trading stay off until a host supplies them. */
export const sameOriginPorts = (origin: string): LiveDevnetPorts =>
  ({market: liveReads(origin), balances: null, wallets: [], venues: [], builder: null, transport: null});

// ---- Checking an unsigned transaction ----

/** A reason for the user. The text of any other error is never shown. */
class Refusal extends Error {}
function refuse(reason: string): never { throw new Refusal(reason); }
const reasonOf = (error: unknown, otherwise: string) => error instanceof Refusal ? error.message : otherwise;

const little = (bytes: Uint8Array) => bytes.reduceRight((value, byte) => value * 256n + BigInt(byte), 0n);
const sol = (lamports: bigint) => decimalText(lamports, 9) + " devnet SOL";

/** Reads a legacy or v0 transaction in full. Nothing may be left over, unresolved, or written in another way. */
function readWire(wire: Uint8Array) {
  if (wire.length > PACKET_BYTES) refuse("The transaction is larger than the network accepts.");
  let at = 0;
  const take = (length: number) => {
    if (at + length > wire.length) refuse("The transaction is incomplete.");
    at += length;
    return wire.subarray(at - length, at);
  };
  const byte = () => take(1)[0]!;
  const count = () => {
    const low = byte();
    if (low < 128) return low;
    const high = byte();
    return high > 0 && high < 128 ? low - 128 + high * 128 : refuse("The transaction has a malformed length.");
  };
  if (count() !== 1) refuse("The transaction needs a signature from somebody else.");
  if (take(64).some(Boolean)) refuse("The transaction is already signed.");
  const versioned = (wire[at] ?? 0) > 127;
  if (versioned && byte() !== 128) refuse("The transaction has a version that this page cannot read.");
  if (byte() !== 1 || byte() !== 0) refuse("The transaction needs a signature from somebody else.");
  byte(); // How many of the other accounts are read-only. The programs enforce it.
  const payerAt = at + 1;
  const accounts = Array.from({length: count()}, () => base58(take(32)));
  if (accounts.some((account, index) => accounts.indexOf(account) !== index)) refuse("The transaction names an account twice.");
  const blockhash = base58(take(32));
  const name = (index: number) => accounts[index] ?? refuse("The transaction points to an account that it does not name.");
  const calls = Array.from({length: count()}, () => ({
    program: name(byte()), accounts: Array.from(take(count()), name), data: take(count()).slice(),
  }));
  if (versioned && count() !== 0) refuse("The transaction loads accounts from a lookup table, which this page cannot show you.");
  if (at !== wire.length) refuse("The transaction has bytes after its end.");
  return {accounts, blockhash, calls, payerAt};
}

export type CheckedTransaction = {
  /** The exact bytes that were checked, and the only ones that a wallet is asked to sign. */
  readonly wire: Uint8Array;
  /** Where the wallet's public address starts in them. */
  readonly payerAt: number;
  readonly blockhash: string;
  readonly venue: string;
  readonly venueProgram: string;
  readonly amountIn: bigint;
  readonly minimumOut: bigint;
  readonly networkFee: bigint;
  readonly newAccounts: number;
  /** The accounts whose SOL the test run adds up: the wallet, and each of its wrapped SOL accounts that the transaction closes or the balances show. */
  readonly solAccounts: readonly string[];
  /** SOL to add to what the run shows as taken: a sale's least proceeds, which must arrive in a counted account, or a payment from one that is not counted. */
  readonly credit: bigint;
  /** True when this trade's SOL stays in, or comes from, a wrapped account that is not counted. That is safe only for a new account. */
  readonly uncounted: boolean;
};
/**
 * Reads the unsigned bytes and compares them with the reviewed trade. It throws the reason for a refusal.
 *
 * A single venue instruction must sell exactly the reviewed amount for at least the reviewed minimum, from and to the
 * wallet's own accounts. An account counts as the wallet's own when the live balances list it, or when the same
 * transaction creates it through the associated token program, which fails for any other account. Around the trade only
 * these are allowed: compute budget, the wallet's own token accounts, and wrapping or unwrapping the SOL of this trade.
 */
export function readUnsigned(input: Uint8Array, trade: TransactionRequest, venues: readonly LiveVenue[], tokens: readonly TokenBalance[]): CheckedTransaction {
  if (!(input instanceof Uint8Array)) refuse("The builder returned no transaction.");
  const wire = input.slice();
  const {accounts, blockhash, calls, payerAt} = readWire(wire);
  const {wallet, side, inputMint, outputMint} = trade;
  if (accounts[0] !== wallet) refuse("Another account pays for the transaction.");
  const by = (...programs: readonly string[]) => calls.filter(call => programs.includes(call.program));

  const budget = by(COMPUTE_BUDGET).map(call => call.data);
  const limits = budget.filter(data => data[0] === 2 && data.length === 5), prices = budget.filter(data => data[0] === 3 && data.length === 9);
  if (limits.length + prices.length !== budget.length || limits.length > 1 || prices.length > 1) refuse("The transaction has an unknown compute budget.");
  const price = prices[0] ? little(prices[0].subarray(1)) : 0n;
  if (price > 0n && !limits[0]) refuse("The transaction sets a priority fee without its limit.");
  const units = limits[0] ? little(limits[0].subarray(1)) : 0n;
  const priority = ((units < MAX_COMPUTE_UNITS ? units : MAX_COMPUTE_UNITS) * price + 999_999n) / 1_000_000n;
  if (priority > MAX_PRIORITY_LAMPORTS) refuse("The priority fee of " + sol(priority) + " is higher than the limit of " + sol(MAX_PRIORITY_LAMPORTS) + ".");

  const created = by(ASSOCIATED_TOKEN).map(({accounts: [payer, account, owner, mint], data}) =>
    data.length < 2 && (data[0] ?? 0) < 2 && payer === wallet && owner === wallet && (mint === inputMint || mint === outputMint)
      ? {account: account!, mint} : refuse("The transaction creates an account that this trade does not need."));

  const trades = calls.flatMap(call => venues.filter(venue => venue.programId === call.program).map(venue => ({venue, call})));
  const [found] = trades;
  if (!found || trades.length !== 1) return refuse("The transaction must hold exactly one trade on a venue that this page knows.");
  let terms: VenueTrade | null = null;
  try { terms = found.venue.readTrade({accounts: found.call.accounts, data: found.call.data}); } catch { /* Not a trade that the venue's reader knows. */ }
  if (terms === null) return refuse("The transaction holds a venue instruction that this page cannot read.");
  if (terms.inputMint !== inputMint || terms.outputMint !== outputMint) refuse("The transaction trades other tokens than the ones you reviewed.");
  if (terms.amountIn !== BigInt(trade.amount)) refuse("The transaction spends another amount than the one you reviewed.");
  if (typeof terms.minimumOut !== "bigint" || terms.minimumOut < BigInt(trade.minimumOut)) refuse("The transaction accepts less than the worst output you reviewed.");
  if (terms.addedFee !== 0n) refuse("The transaction adds a fee for Bark or a referrer, or does not rule it out. Bark charges no fee.");
  const own = (account: string, mint: string) => (mint === WRAPPED_SOL && account === wallet)
    || created.some(row => row.account === account && row.mint === mint)
    || tokens.some(row => row.status === "observed" && row.account === account && row.mint === mint);
  if (!own(terms.from, inputMint)) refuse("The transaction pays from an account that is not known to be yours.");
  if (side === "sell" && !tokens.some(row => row.status === "observed" && row.account === terms.from && row.amount >= terms.amountIn)) refuse("You hold less than this trade sells.");
  if (!own(terms.to, outputMint)) refuse("The transaction pays out to an account that is not known to be yours.");

  const solAccount = side === "buy" ? terms.from : terms.to;
  const wrapped = by(SYSTEM).reduce((sum, {accounts: [from, to, ...more], data}) =>
    side === "buy" && data.length === 12 && little(data.subarray(0, 4)) === 2n && from === wallet && to === solAccount && to !== wallet && more.length === 0
      ? sum + little(data.subarray(4)) : refuse("The transaction moves SOL outside this trade."), 0n);
  if (wrapped > terms.amountIn) refuse("The transaction moves more SOL than this trade spends.");
  const closed = by(...TOKEN_PROGRAMS).map(call => {
    const {accounts: [account, to, owner], data} = call, plain = data.length === 1 && account === solAccount;
    if (plain && data[0] === 17) return false;
    // The close must be the last use of the account. Opened again, it could keep SOL that this page calls returned.
    const last = calls.filter(({accounts}) => accounts.includes(solAccount)).at(-1) === call;
    return plain && data[0] === 9 && to === wallet && owner === wallet && last ? true : refuse("The transaction changes a token account outside this trade.");
  }).includes(true);
  const stranger = calls.find(({program}) => program !== found.venue.programId && ![SYSTEM, COMPUTE_BUDGET, ASSOCIATED_TOKEN, ...TOKEN_PROGRAMS].includes(program));
  if (stranger) refuse("The transaction calls a program that this page does not know: " + stranger.program);

  const fresh = created.map(row => row.account).filter((account, index, all) => all.indexOf(account) === index
    && !tokens.some(row => row.account === account) && !(closed && account === solAccount));
  // SOL that comes back in the same transaction must not hide a debit. Nor may a debit fall on SOL that was wrapped before.
  // So count each wrapped account too, with all it held before, and expect a sale's proceeds. An account that could not be
  // read may be one. Proceeds above the minimum can still cover an equal debit. The wallet then ends with at least the
  // minimum less the debit, as the page says.
  const solAccounts = accounts.filter(account => account === wallet || closed && account === solAccount
    || tokens.some(row => row.account === account && (row.status === "unreadable" || row.status === "observed" && row.mint === WRAPPED_SOL)));
  const uncounted = !solAccounts.includes(solAccount);
  const credit = side === "sell" ? (uncounted ? 0n : terms.minimumOut) : uncounted ? terms.amountIn - wrapped : 0n;
  return {wire, payerAt, blockhash, venue: found.venue.name, venueProgram: found.venue.programId, amountIn: terms.amountIn,
    minimumOut: terms.minimumOut, networkFee: SIGNATURE_FEE + priority, newAccounts: fresh.length,
    solAccounts, credit, uncounted};
}

/** The wallet may only fill its own signature slot. Any other change gives different terms, so it is refused. */
async function readSigned(returned: Uint8Array, {wire, payerAt}: CheckedTransaction): Promise<Uint8Array> {
  if (!(returned instanceof Uint8Array)) refuse("The wallet returned no signature. Bark sent nothing.");
  const signed = Uint8Array.from(returned);
  if (signed.length !== wire.length || signed.some((byte, index) => (index < 1 || index > 64) && byte !== wire[index])) {
    refuse("The wallet returned a different transaction. Bark did not send it.");
  }
  let valid = signed.subarray(1, 65).some(Boolean);
  try {
    const owner = await crypto.subtle.importKey("raw", wire.slice(payerAt, payerAt + 32), "Ed25519", false, ["verify"]);
    valid &&= await crypto.subtle.verify("Ed25519", owner, signed.slice(1, 65), signed.slice(65));
  } catch { /* An older browser has no Ed25519. The network checks the signature before it runs anything. */ }
  return valid ? signed : refuse("The wallet returned a signature that does not fit this trade. Bark did not send it.");
}

// ---- The session ----

export type LiveTrade = {
  readonly side: TicketSide;
  /** As typed, in whole units of the asset that is spent. */
  readonly amount: string;
  readonly step: "edit" | "quoting" | "ticket" | "checking" | "checked" | "signing";
  readonly problem: string | null;
  readonly ticket: MarketTicket | null;
  readonly review: TicketReview | null;
  readonly checked: (CheckedTransaction & {readonly rent: bigint; readonly debit: bigint}) | null;
};
export type LiveSelection = {
  readonly token: LiveToken;
  readonly project: LiveReading<MarketProject>;
  readonly decimals: LiveReading<number>;
  /** Why these facts may not be current, or null. A live report alone does not end it. The token must be read again under one. */
  readonly doubt: string | null;
};
export type LiveConnection =
  | {readonly status: "connecting"; readonly wallet: LiveWallet; readonly address: null}
  | {readonly status: "connected"; readonly wallet: LiveWallet; readonly address: string; readonly release: () => void};
export type SentTrade = {
  readonly signature: string;
  readonly address: string;
  readonly name: string;
  readonly sentAt: number;
  readonly outcome: keyof typeof outcomes;
  readonly looking: boolean;
};
export type LiveMarket = {readonly query: string; readonly tokens: readonly LiveToken[]; readonly withheld: number; readonly total: number; readonly coverage: string; readonly readAt: number};
/** What the newest market answer said about the live feed. "unknown" when it said nothing, "not-offered" when the host has no live form. */
export type LiveFeedReading = {readonly state: LiveFeed["state"] | "unknown" | "not-offered"; readonly readAt: number};
export type LiveSession = {
  /** The search text as typed. The results name the text they were read for. */
  readonly query: string;
  readonly market: LiveReading<LiveMarket>;
  readonly feed: LiveFeedReading;
  /** The newest state that the server reported. An answer without a state, a failed read and an older report do not change it. */
  readonly report: LiveFeed | null;
  readonly selection: LiveSelection | null;
  readonly account: LiveConnection | null;
  /** The balance reading under way. A later one replaces it. */
  readonly refreshing: object | null;
  readonly trade: LiveTrade;
  /** The last trade that was sent. It outlives every change of token, wallet and mode, because its outcome still matters. */
  readonly sent: SentTrade | null;
  /** The latest message for the page's one status line. */
  readonly notice: string;
  /** The element to focus after an action replaced the control that was pressed. */
  readonly focus: {readonly id: string} | null;
};

const outcomes = {
  sending: ["loading", "Sent to devnet. Waiting for the network to answer."],
  confirmed: ["partial", "The network confirmed the trade. It is not final yet."],
  finalized: ["empty", "The trade succeeded and is final."],
  failing: ["blocked", "A block includes the trade, but it reported an error. Wait for the final result before you try again."],
  failed: ["blocked", "The trade ran and failed, and that is final. You did not trade. The network may still have charged its fee."],
  unknown: ["blocked", "Outcome unknown. Don't retry. The trade may still have gone through."],
  "not-executed": ["blocked", "The trade did not run and can no longer land. A new trade needs your fresh approval."],
} as const;
/** While one of these holds, a second trade could be a double trade. */
const unresolved = (sent: SentTrade | null) => sent !== null && ["sending", "failing", "unknown"].includes(sent.outcome);

const newTrade = (side: TicketSide = "buy"): LiveTrade => ({side, amount: "", step: "edit", problem: null, ticket: null, review: null, checked: null});
export const openLive = (sent: SentTrade | null = null): LiveSession =>
  ({query: "", market: {status: "loading"}, feed: {state: "unknown", readAt: 0}, report: null, selection: null, account: null, refreshing: null, trade: newTrade(), sent, notice: "", focus: null});

export const LIVE_DISCLOSURE = "Live devnet mode. This is Solana's test network, not real funds. Anyone can create a token and copy a name. "
  + "Prices can change and you can lose everything you trade. Nothing is signed until you press Sign and approve it in your wallet.";

const utc = (second: number) => new Date(second * 1000).toISOString().slice(0, 19) + "Z";
/** The page's own clock, in Unix seconds. */
const clockOf = ({clock}: LiveDevnetPorts) => Math.floor((clock ?? Date.now)() / 1000);
/** Why the tokens may not be current, or null. Only a later report of a live feed ends a doubt. */
const feedDoubt = ({report}: Pick<LiveSession, "report">) =>
  report === null || report.state === "live" ? null : "Live feed " + report.state + " at " + utc(report.asOf) + ". " + report.reason;
/** The same for the selected token. Its facts can be older than the report that the feed is live again. */
const tokenDoubt = (session: LiveSession) => feedDoubt(session)
  ?? (session.selection?.doubt ? session.selection.doubt + " This token was not fully read again since then." : null);
/** The doubt about the selected token as a reason why no trade can start, or null. */
function doubtBlock(session: LiveSession): string | null {
  const doubt = tokenDoubt(session);
  return doubt && doubt + (feedDoubt(session) === null ? " No trade can start until it is. Search for its mint address and select it again."
    : " No trade can start until the feed is live again. To read it again, search with an empty field.");
}
/** Drops the reason of a refused trade when its doubt no longer holds. No step is under way while a reason shows. */
const withoutReason = (trade: LiveTrade, doubt: string | null): Partial<LiveSession> =>
  doubt !== null && trade.problem?.startsWith(doubt) ? {trade: {...trade, problem: null}} : {};
/** The feed's state as it was reported. A live report proves nothing about now once it is old or the page is offline. */
function feedText({feed: {state, readAt}, report}: LiveSession, now: number, offline: boolean): string {
  if (state === "not-offered") return "Feed not offered · This host has no live list.";
  if (state === "unknown" || report === null) return "Feed unknown · The last read came without a feed state.";
  if (state !== "live") return "Feed " + state + " · " + report.reason + (report.observedAt === null ? "" : " Last confirmed at " + utc(report.observedAt) + ".");
  return offline || now < readAt || now - readAt > LIVE_SECONDS ? "Feed unknown · It was live at " + utc(report.asOf) + ". Search again to read it now."
    : "Feed live · Its source confirmed this list at " + utc(report.observedAt!) + ".";
}

const tokenLabel = ({symbol, mint}: LiveToken) => symbol.text ?? mint;
const walletLabel = ({name}: LiveWallet) => neutral(name) && name.length <= 32 ? name.trim() : "Unnamed wallet";
/** Whole units to base units, digit by digit. Null for anything but a plain positive number that fits a u64. */
export function parseAmount(text: string, decimals: number): bigint | null {
  const match = /^(0|[1-9][0-9]{0,19})(?:\.([0-9]+))?$/.exec(text.trim());
  if (!match || (match[2]?.length ?? 0) > decimals) return null;
  const units = BigInt(match[1]! + (match[2] ?? "").padEnd(decimals, "0"));
  return units > 0n && units < 2n ** 64n ? units : null;
}
/** A lamport amount that the quote reports, or null. */
function reported(fact: {readonly state: string; readonly value: unknown}): bigint | null {
  return fact.state === "observed" && typeof fact.value === "string" && /^[0-9]{1,20}$/.test(fact.value) ? BigInt(fact.value) : null;
}
function devnetAddress(account: LiveAccount | null): string | null {
  return account && isAddress(account.address) && Array.isArray(account.chains) && account.chains.includes(DEVNET) ? account.address : null;
}
/** The balances of this one address on devnet. A reading of another wallet or network is never returned. */
export function liveBalances(ports: LiveDevnetPorts, account: LiveConnection | null): LiveBalanceView | null {
  if (!ports.balances || account?.status !== "connected") return null;
  const view = ports.balances.read();
  if (view.address !== account.address) return null;
  if (!("snapshot" in view)) return view;
  const {address, chain, genesisHash, synthetic} = view.snapshot;
  return address === account.address && chain === "solana-devnet" && genesisHash === DEVNET_GENESIS && !synthetic ? view : null;
}

/** One deadline per call. A port that ignores the signal is left behind. */
async function within<T>(ms: number, run: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const abort = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([run(abort.signal), new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => { reject(Error("No answer in time")); abort.abort(); }, ms);
    })]);
  } finally { clearTimeout(timer); }
}
/** False when the connection leads to another network. An unreadable network is a refusal. */
async function onDevnet(transport: LiveTransport): Promise<boolean> {
  return await within(READ_MS, signal => transport.getGenesisHash(signal)).catch(() => refuse("The network could not be checked. Bark sent nothing.")) === DEVNET_GENESIS;
}
const LEFT_DEVNET = "The connection does not lead to Solana devnet, so your wallet was disconnected from this page.";

export type LiveActions = ReturnType<typeof liveActions>;
/** Everything a user can do. `read` and `write` reach the one session that the caller keeps. */
export function liveActions(ports: LiveDevnetPorts, read: () => LiveSession, write: (session: LiveSession) => void) {
  const now = () => clockOf(ports);
  const change = (part: Partial<LiveSession>) => write({...read(), ...part});
  /** Ends the open trade. A later answer or signature for it is dropped. */
  const endTrade = (why: string): Partial<LiveSession> => {
    const {trade} = read();
    return {trade: newTrade(trade.side), notice: trade.ticket || trade.step === "quoting" ? why + " The open trade review was dropped. Nothing was sent." : why};
  };

  async function search() {
    const query = read().query.trim(), market: LiveSession["market"] = {status: "loading"};
    change({market});
    let next: LiveSession["market"], state: LiveFeedReading["state"] = "unknown", report: LiveFeed | null = null;
    try {
      const found = await ports.market.search(query);
      report = found.feed ?? null;
      const tokens = found.results.flatMap(row => liveToken(row) ?? []);
      next = report?.state === "unavailable" ? {status: "failed", reason: "The live feed is unavailable. " + report.reason} : found.state !== "observed" ? {status: "failed", reason: "The live source has no observation for this search."} : {status: "ready", value: {
        query, tokens, withheld: found.results.length - tokens.length, total: found.total, readAt: now(),
        coverage: (found.coverage.examined ?? "unknown") + " of " + (found.coverage.total ?? "unknown")}};
    } catch (error) {
      const reason = readFailure(error);
      next = {status: "failed", reason};
      // Only the live list has a live form. A host without the text search says nothing about its feed.
      if (query === "" && reason === NOT_OFFERED) state = "not-offered";
    }
    if (read().market !== market) return;
    const {report: held, trade, selection} = read();
    if (report !== null && held !== null && report.asOf < held.asOf) {
      next = {status: "failed", reason: "The live source answered with an older list than before."};
      report = null;
    }
    change({market: next, feed: {state: report?.state ?? state, readAt: now()}, report: report ?? held, ...(report && selection ? withoutReason(trade, selection.doubt) : {})});
    if (report === null || selection === null) return;
    // The selected token was read before this report. So a doubt covers it too, and a live list replaces what it says about this token.
    const doubt = feedDoubt({report}), {projectId, mint} = selection.token;
    const token = next.status === "ready" ? next.value.tokens.find(row => row.projectId === projectId && row.mint === mint) : undefined;
    if (doubt !== null) change({selection: {...selection, doubt}});
    else if (token && selection.doubt === null) change({selection: {...selection, token}});
    else if (token) await readToken(token, selection.doubt);
  }

  const select = (token: LiveToken) => readToken(token, feedDoubt(read()), {...endTrade(tokenLabel(token) + " selected."), focus: {id: "live-token"}});
  /** Makes this row the selected token and reads the rest. A doubt ends only when both reads succeed and no other report came meanwhile. */
  async function readToken(token: LiveToken, doubt: string | null, also: Partial<LiveSession> = {}) {
    const request: LiveSelection["project"] = {status: "loading"}, {report} = read();
    change({...also, selection: {token, project: request, decimals: {status: "loading"}, doubt}});
    const [project, page] = await Promise.allSettled([ports.market.project(token.projectId), ports.market.token(token.mint)]);
    const {selection, trade} = read();
    if (selection?.project !== request) return;
    // Both answers must be about this exact mint. A name or a project id is not an identity.
    const same = project.status === "fulfilled" && project.value.id === token.projectId && liveToken(project.value)?.mint === token.mint;
    const identity = page.status === "fulfilled" && page.value.page.identity.mint === token.mint ? page.value.page.identity : null;
    const answer: Pick<LiveSelection, "project" | "decimals"> = {
      project: same ? {status: "ready", value: project.value}
        : {status: "failed", reason: project.status === "rejected" ? readFailure(project.reason) : "The live source answered for another token."},
      decimals: identity && Number.isInteger(identity.decimals) && identity.decimals >= 0 && identity.decimals <= 255 ? {status: "ready", value: identity.decimals}
        : {status: "failed", reason: page.status === "rejected" ? readFailure(page.reason) : "The live source answered for another token."}};
    const current = answer.project.status === "ready" && answer.decimals.status === "ready" && feedDoubt(read()) === null && read().report === report;
    change({selection: {...selection, ...answer, doubt: current ? null : selection.doubt}, ...(current ? withoutReason(trade, selection.doubt) : {})});
  }

  async function refreshBalances() {
    const {balances} = ports, refreshing = {};
    if (!balances || read().account?.status !== "connected") return;
    change({refreshing});
    try { await within(SEND_MS, () => balances.refresh()); } catch { /* `liveBalances` shows what the feed holds now, and how old it is. */ }
    if (read().refreshing === refreshing) change({refreshing: null});
  }

  function watch(address: string | null) {
    try { ports.balances?.view(address); } catch { /* A host's own listener failed. `liveBalances` still checks whose balances it shows. */ }
  }
  function drop(why: string) {
    const {account} = read();
    if (account?.status === "connected") try { account.release(); } catch { /* It only ends a subscription. */ }
    watch(null);
    change({...endTrade(why), account: null, refreshing: null});
  }
  async function adopt(wallet: LiveWallet, address: string, why: string) {
    drop(why);
    let release: () => void;
    try { release = wallet.subscribe(() => { void walletChanged(wallet); }); }
    catch { return change({notice: "This wallet cannot report a change of account, so it is not used."}); }
    change({account: {status: "connected", wallet, address, release}});
    watch(address);
    await refreshBalances();
  }
  /** Compares the session with the account that is selected in the wallet now. */
  function walletChanged(wallet: LiveWallet): Promise<void> | null {
    const {account} = read();
    if (account?.status !== "connected" || account.wallet !== wallet) return null;
    let address: string | null = null;
    try { address = devnetAddress(wallet.account()); } catch { /* An unreadable wallet counts as disconnected. */ }
    if (address === account.address) return null;
    if (address !== null) return adopt(wallet, address, "Your wallet switched to another account.");
    drop("Your wallet disconnected or left Solana devnet.");
    return Promise.resolve();
  }
  async function connect(wallet: LiveWallet) {
    if (read().account !== null) return;
    change(endTrade("Waiting for your wallet."));
    const account: LiveConnection = {status: "connecting", wallet, address: null};
    change({account});
    let address: string | null = null, why = "The wallet did not connect.";
    try {
      address = devnetAddress(await within(CONNECT_MS, () => wallet.connect()));
      if (address === null) why = "This wallet has no account on Solana devnet. Switch it to devnet and connect again.";
    } catch { /* A refusal and a failure look the same to the user: there is no connection. */ }
    if (read().account !== account) return;
    change({focus: {id: "live-wallet"}});
    if (address === null) change({account: null, notice: why});
    else await adopt(wallet, address, "Wallet connected on Solana devnet.");
  }

  /** Why no trade can start, or null. */
  function tradeBlock(): string | null {
    const {selection, sent} = read();
    if (unresolved(sent)) return "Your last trade has no final outcome yet. Check it before you trade again.";
    if (selection === null) return "Select a token first.";
    const doubt = doubtBlock(read());
    if (doubt !== null) return doubt;
    if (selection.token.listing !== "listed") return "This token is not listed for trading.";
    return selection.decimals.status === "ready" ? null : selection.decimals.status === "loading" ? "Waiting for the token's decimals."
      : "The token's decimals are unknown, so an amount cannot be read. " + selection.decimals.reason;
  }
  function edit(part: {readonly side?: TicketSide; readonly amount?: string}) {
    const {trade} = read();
    // An amount for one side is an amount of the other asset, so a change of side clears it.
    change({trade: {...newTrade(trade.side), amount: trade.amount, ...(part.side ? newTrade(part.side) : part)}, ...(trade.ticket ? {notice: "The trade changed. Get a new quote."} : {})});
  }
  async function quote() {
    const {trade: before, selection} = read();
    if (["quoting", "checking", "signing"].includes(before.step)) return;
    const {side, amount} = before, failed = (problem: string) => change({trade: {...newTrade(side), amount, problem}, focus: {id: "live-amount"}});
    const block = tradeBlock();
    if (block !== null || selection?.decimals.status !== "ready") return failed(block ?? "Select a token first.");
    const token = {mint: selection.token.mint, symbol: selection.token.symbol.text ?? "", decimals: selection.decimals.value};
    const units = parseAmount(amount, side === "buy" ? SOL.decimals : token.decimals);
    if (units === null) return failed("Enter a positive amount with at most " + (side === "buy" ? SOL.decimals : token.decimals) + " decimals.");
    const trade: LiveTrade = {...newTrade(side), amount, step: "quoting"};
    change({trade, notice: "Asking for a quote."});
    const [inputMint, outputMint] = side === "buy" ? [SOL.mint, token.mint] : [token.mint, SOL.mint];
    let answer: Awaited<ReturnType<LiveReads["quote"]>>;
    try { answer = await ports.market.quote({projectId: selection.token.projectId, inputMint, outputMint, amount: String(units)}); }
    catch (error) { if (read().trade === trade) failed(readFailure(error)); return; }
    if (read().trade !== trade) return;
    if (answer.projectId !== selection.token.projectId || answer.preview === null) return failed("The live source has no quote for this trade.");
    if (liveValue(answer.listing)?.status !== "listed") return failed("The quote does not show this token as listed for trading.");
    const {outAmount, otherAmountThreshold} = answer.preview.quote;
    if ([outAmount, otherAmountThreshold].some(fact => fact.state === "observed" && liveValue(fact) === null)) return failed("The quote is synthetic, so it cannot be used here.");
    change({trade: {...trade, step: "ticket", ticket: {network: "devnet", side, token, quoteAsset: SOL, amount: String(units), barkFeeBps: 0, quote: answer.preview}},
      notice: "Quote received. Read every term before you continue.", focus: {id: "live-ticket"}});
  }
  function review() {
    const {trade} = read();
    // While a check or a signature is under way, the trade object must stay the same.
    if ((trade.step === "ticket" || trade.step === "checked") && trade.ticket) change({trade: {...trade, review: recordTicketReview(trade.ticket, now()), problem: null}});
  }
  /** Why the reviewed ticket no longer counts now, or null. */
  function staleReview({ticket, review: seen}: LiveTrade): string | null {
    const check = ticket && checkTicket(ticket, now());
    if (!check || check.status !== "ready") return check?.reason ?? "Get a quote first.";
    return seen?.terms === check.terms ? null : "Mark the ticket as reviewed first.";
  }

  async function prepare() {
    const {trade: before, account} = read(), {builder, transport, balances, venues} = ports;
    if (before.step !== "ticket" || !before.ticket) return;
    const block = tradeBlock() ?? staleReview(before) ?? (account?.status !== "connected" ? "Connect a wallet first."
      : builder && transport && balances ? null : "This host cannot prepare trades.");
    if (block !== null || account?.status !== "connected" || !builder || !transport || !balances) return change({trade: {...before, problem: block}});
    if (walletChanged(account.wallet)) return;
    const {ticket} = before;
    const trade: LiveTrade = {...before, step: "checking", problem: null, checked: null};
    change({trade, notice: "Preparing and checking the transaction. Nothing is signed."});
    const open = () => read().trade === trade;
    const stillReviewed = () => { const stale = tradeBlock() ?? staleReview(before); if (stale !== null) refuse(stale); };
    /** The balances as they stand now. It refuses when the ticket, the token or the balances no longer count. */
    const balancesNow = (): LiveBalanceSnapshot => {
      stillReviewed();
      const view = liveBalances(ports, account);
      return view?.status === "live" ? view.snapshot : refuse("Your balances could not be read just now, so the trade cannot be checked.");
    };
    try {
      // Two reads start together. The balance feed checks its own endpoint's network before it sends the address there,
      // so it need not wait for this answer. The builder must: it gets the address, and nothing is built for another network.
      const reading = refreshBalances(), devnet = await onDevnet(transport);
      if (!open()) return;
      if (!devnet) return drop(LEFT_DEVNET);
      stillReviewed();
      const terms = checkTicket(ticket, now());
      if (terms.status !== "ready") return refuse(terms.reason);
      const {spend, receive, amount} = terms.trade, request: TransactionRequest = {network: "devnet", wallet: account.address, side: ticket.side,
        inputMint: spend.mint, outputMint: receive.mint, amount: String(amount), minimumOut: String(terms.quote.worst.units), barkFeeBps: 0};
      // The builder works while the balances load. The first failure refuses the trade, and nobody looks at the other's answer.
      const [bytes] = await Promise.all([
        within(READ_MS, signal => builder.build(request, signal)).catch(() => refuse("The transaction could not be built. Get a new quote and try again.")),
        reading.then(balancesNow),
      ]);
      if (!open()) return;
      // Asked again, because the slower of the two may have taken a while.
      const {tokens, sol: held, coverage} = balancesNow();
      if (tokens.some(row => row.status === "observed" && row.mint === ticket.token.mint && row.mintFacts.status === "observed" && row.mintFacts.decimals !== ticket.token.decimals)) {
        return refuse("Devnet reports other decimals for this token, so the amount would mean something else.");
      }
      const checked = readUnsigned(bytes, request, venues, tokens);
      // An account that this reading left out may hold SOL from before, and the test run would not show it.
      if (checked.uncounted && coverage !== "complete") return refuse("Some of your balances could not be read, so the trade cannot be checked.");
      const {signatureFeeLamports, prioritizationFeeLamports, rentFeeLamports} = ticket.quote!.fees;
      const signatureFee = reported(signatureFeeLamports), priorityFee = reported(prioritizationFeeLamports), rentFee = reported(rentFeeLamports);
      if (signatureFee !== null && priorityFee !== null && checked.networkFee > signatureFee + priorityFee) refuse("The transaction pays a higher network fee than your reviewed quote.");
      const known = (ticket.side === "buy" ? amount : 0n) + checked.networkFee;
      const funds = held.status === "observed" ? held.lamports : 0n;
      if (held.status === "unavailable") return refuse("Your SOL balance could not be read, so the trade cannot be checked.");
      if (funds < known) refuse("This trade can take " + sol(known) + " and your wallet holds " + sol(funds) + ".");
      const run = await within(READ_MS, signal => transport.simulate(checked.wire.slice(), checked.solAccounts, signal)).catch(() => ({status: "unknown"} as const));
      if (!open()) return;
      if (run.status !== "succeeded") return refuse(run.status === "failed" ? "The transaction failed in a devnet test run, so there is nothing to sign."
        : "The transaction could not be test-run on devnet, so there is nothing to sign.");
      if (typeof run.lamportsBefore !== "bigint" || typeof run.lamportsAfter !== "bigint") return refuse("The test run did not report your SOL, so there is nothing to sign.");
      const taken = run.lamportsBefore + checked.credit - run.lamportsAfter, rent = taken > known ? taken - known : 0n;
      if (rent > (rentFee ?? BigInt(checked.newAccounts) * MAX_ACCOUNT_RENT)) refuse("In a test run the transaction took " + sol(rent) + " more than the trade and its fees.");
      stillReviewed();
      change({trade: {...trade, step: "checked", checked: {...checked, rent, debit: known + rent}},
        notice: "The transaction matches the ticket you reviewed. It is not signed.", focus: {id: "live-check"}});
    } catch (error) {
      if (open()) change({trade: {...before, problem: reasonOf(error, "The transaction could not be checked.")}});
    }
  }

  async function sign() {
    const {trade: before, account} = read(), {transport} = ports, {checked, ticket} = before;
    if (before.step !== "checked" || !checked || !ticket || account?.status !== "connected" || !transport || walletChanged(account.wallet)) return;
    // Back to the ticket: the checked bytes are used once.
    const stop = (problem: string) => change({trade: {...before, step: "ticket", checked: null, problem}, focus: {id: "live-ticket"}});
    const block = tradeBlock() ?? staleReview(before);
    if (block !== null) return stop(block);
    const trade: LiveTrade = {...before, step: "signing", problem: null};
    change({trade, notice: "Check the trade in your wallet. Approve or decline it there."});
    const open = () => read().trade === trade;
    let signed: Uint8Array;
    try {
      const devnet = await onDevnet(transport);
      if (!open()) return;
      if (!devnet) return drop(LEFT_DEVNET);
      const returned = await account.wallet.signTransaction({chain: DEVNET, address: account.address, transaction: checked.wire.slice()})
        .catch(() => refuse("The wallet returned no signature. Bark sent nothing."));
      if (returned === "declined") return refuse("You declined the trade in your wallet. Bark sent nothing.");
      signed = await readSigned(returned, checked);
      // Time passed in the wallet, so ask everything again before the one step that cannot be undone.
      const still = await onDevnet(transport);
      if (!open()) return change({notice: "A signature arrived for a trade that you had left. Bark dropped it and sent nothing."});
      if (!still) return drop(LEFT_DEVNET);
      if (walletChanged(account.wallet)) return;
      const late = tradeBlock() ?? staleReview(trade);
      if (late !== null) return refuse(late + " Bark sent nothing.");
    } catch (error) {
      if (open()) stop(reasonOf(error, "The wallet's answer could not be read. Bark sent nothing."));
      return;
    }
    const {side, token} = ticket, label = token.symbol || token.mint;
    const sent: SentTrade = {signature: base58(signed.subarray(1, 65)), address: account.address, sentAt: now(), outcome: "sending", looking: false,
      name: side === "buy" ? "Buy " + label + " with devnet SOL" : "Sell " + label + " for devnet SOL"};
    change({trade: newTrade(side), sent, notice: outcomes.sending[1], focus: {id: "live-result"}});
    let reply: Awaited<ReturnType<LiveTransport["sendAndConfirm"]>> = "unknown";
    // An error can follow the submission, so it proves nothing about the outcome.
    try { reply = await within(SEND_MS, signal => transport.sendAndConfirm(signed, {signal, maxRetries: 0, skipPreflight: false})); } catch { /* Unknown. */ }
    await settle(sent.signature, reply);
  }
  async function settle(signature: string, reply: LiveConfirmation | "not-executed" | "timeout" | "unknown") {
    const {sent} = read();
    if (sent?.signature !== signature) return;
    // An answer is an outcome only when it names this transaction and says how it ran.
    const known = typeof reply === "object" && reply?.signature === signature && ["confirmed", "finalized"].includes(reply.confirmationStatus) ? reply : null;
    const outcome = reply === "not-executed" && sent.looking ? reply : known?.execution === "succeeded" ? known.confirmationStatus
      : known?.execution === "failed" ? known.confirmationStatus === "finalized" ? "failed" : "failing"
      // A check that finds nothing does not undo a confirmation that was already seen.
      : sent.outcome === "sending" ? "unknown" : sent.outcome;
    change({sent: {...sent, outcome, looking: false}, notice: outcomes[outcome][1], ...(sent.looking ? {focus: {id: "live-result"}} : {})});
    // The balances from before the trade no longer hold, and a reading under way may be older than the trade. So start over.
    const {account} = read();
    // A host can change its ports while a trade is on its way. The older feed must then ignore an address that connected later.
    if (account?.status !== "connected" || ports.balances?.read().address !== account.address) return;
    watch(null);
    watch(account.address);
    await refreshBalances();
  }
  async function checkAgain() {
    const {sent} = read(), {transport} = ports;
    if (!sent || sent.looking || sent.outcome === "sending" || !transport) return;
    change({sent: {...sent, looking: true}, notice: "Looking up the trade on devnet."});
    let reply: Awaited<ReturnType<LiveTransport["findTransaction"]>> = "unknown";
    try {
      if (await onDevnet(transport)) reply = await within(READ_MS, signal => transport.findTransaction(sent.signature, signal));
    } catch { /* Still unknown. */ }
    await settle(sent.signature, reply);
  }

  return {
    search, select, connect, refreshBalances, edit, quote, review, prepare, sign, checkAgain,
    type: (query: string) => change({query}),
    disconnect: () => { drop("Wallet disconnected from this page."); change({focus: {id: "live-wallet"}}); },
    cancel: () => change({...endTrade("Trade cancelled."), focus: {id: "live-amount"}}),
    /** The browser went offline or came back. */
    networkChanged: () => change(endTrade("The connection changed.")),
    /** Leaves the live mode. Only a trade that was sent stays known. */
    close: () => { drop(""); write(openLive(read().sent)); },
  };
}

// ---- The screen ----

type LiveProps = {readonly ports: LiveDevnetPorts; readonly session: LiveSession; readonly actions: LiveActions; readonly offline: boolean};
const Facts = ({facts}: {facts: readonly (readonly [string, ReactNode, string?])[]}) => <dl className="facts">{facts.map(([name, value, note]) =>
  <div key={name}><dt className="kicker">{name}</dt><dd>{value}{note && <small>{note}</small>}</dd></div>)}</dl>;
const submit = (run: () => unknown) => (event: FormEvent) => { event.preventDefault(); void run(); };
/** A heading that can take the focus after an action. */
const Title = ({id, children}: {id: string; children: ReactNode}) => <h2 id={id} tabIndex={-1}>{children}</h2>;

/** How current one token is. The live list gives no verdict on a quiet token. A doubt about its feed comes first, and then nothing is called fresh. */
function observation({commitment, age: {freshness, ageSeconds}}: LiveToken, doubt: string | null): string {
  const verdict = freshness === "stale" ? "Stale · observed " : freshness === "fresh" && doubt === null ? "Fresh · observed " : "Last event ";
  return commitment + " · " + (doubt === null ? "" : doubt + " · ") + (ageSeconds === null ? "Age unknown" : verdict + ageSeconds + " s before the answer");
}

export function LiveDisclosures({connected}: {connected: boolean}) {
  return <section className="disclosures" aria-label="Live devnet disclosures">
    <div><h2>Network</h2><p>Solana devnet · A test network, not real funds</p></div>
    <div><h2>Access</h2><p>{connected ? "Wallet connected · Every signature needs your approval" : "No wallet connected"}</p></div>
    <div><h2>Fees</h2><p>Bark fee 0% (0 bps) · Venue and network fees apply</p></div>
    <div><h2>Risk</h2><p>Anyone can create a token and copy a name. Compare the mint address. You can lose everything you trade.</p></div>
  </section>;
}

function Market({ports, session, actions, offline}: LiveProps) {
  const {query, market, selection} = session, doubt = feedDoubt(session);
  return <section className="card" aria-labelledby="live-market"><Title id="live-market">Live tokens</Title>
    <form role="search" onSubmit={submit(actions.search)}>
      <label>Search by name, symbol or mint address<input type="search" maxLength={128} value={query} onChange={event => actions.type(event.target.value)}/></label>
      <button disabled={offline}>Search live tokens</button></form>
    <LiveReadStatus subject="Live tokens" reading={market}/>
    {market.status !== "loading" && <p>{feedText(session, clockOf(ports), offline)}</p>}
    {market.status === "ready" && <>
      <p>{market.value.total > LIVE_LIMIT ? "The first " + LIVE_LIMIT + " of " + market.value.total + " tokens" : market.value.total + " tokens found"}{market.value.query && " for " + market.value.query} · Coverage {market.value.coverage} · Read {utc(market.value.readAt)}</p>
      {market.value.withheld > 0 && <p>{market.value.withheld} not shown: on another network, synthetic, or without an exact mint address.</p>}
      {market.value.tokens.length === 0 ? <StateBanner state="empty">No live devnet token matches this search.</StateBanner> :
        <table><caption>Live devnet tokens. A name is a claim by its creator.</caption>
          <thead><tr><th scope="col">Token</th><th scope="col">Stage and listing</th><th scope="col">Observation</th></tr></thead>
          <tbody>{market.value.tokens.map((token, index) => <tr key={index}>
            <th scope="row"><button type="button" aria-pressed={selection?.token.projectId === token.projectId && selection.token.mint === token.mint} disabled={offline}
              aria-describedby={"live-token-" + index} onClick={() => { void actions.select(token); }}>Select {tokenLabel(token)}</button>
              <small id={"live-token-" + index}>{token.name.text ?? "Name " + token.name.missing} · Mint {token.mint}</small></th>
            <td><span className="mobile-label" aria-hidden="true">Stage and listing</span>{token.stage ?? "Stage unknown"} · {token.listing ?? "Listing unknown"}</td>
            <td><span className="mobile-label" aria-hidden="true">Observation</span>{observation(token, doubt)}</td></tr>)}</tbody></table>}</>}
  </section>;
}

function Selected({session}: LiveProps) {
  const {selection} = session, doubt = tokenDoubt(session);
  if (!selection) return null;
  const {token, project, decimals} = selection;
  const usd = (fact: MarketProject["priceUsd"]) => { const value = liveValue(fact); return value === null ? "Unknown — no observation" : value + " USD"; };
  return <section className="card" aria-labelledby="live-token"><Title id="live-token">{tokenLabel(token)}</Title>
    {doubt !== null && <StateBanner state="stale">{doubt} Everything shown about this token may have changed.</StateBanner>}
    <Facts facts={[["Name", token.name.text ?? "Name " + token.name.missing, "Chosen by the creator. Anyone can copy it."], ["Mint", token.mint],
      ["Stage", token.stage ?? "Unknown — no observation"], ["Listing", token.listing ?? "Unknown — no observation"],
      ["Decimals", decimals.status === "ready" ? decimals.value : decimals.status === "loading" ? "Reading" : "Unknown. " + decimals.reason],
      ["Observation", observation(token, doubt)]]}/>
    <LiveReadStatus subject="Token details" reading={project}/>
    {project.status === "ready" && <Facts facts={[["Indicative price", usd(project.value.priceUsd)], ["Indicative liquidity", usd(project.value.liquidityUsd)]]}/>}
  </section>;
}

const plainWarnings: Record<TradingWarning["code"], string> = {
  "account-frozen": "This account is frozen", "non-transferable": "The token cannot be transferred", "cpi-guard": "A setting on this account stops swaps",
  "memo-required": "Incoming transfers need a memo", "new-accounts-frozen": "New accounts start frozen", "transfer-fee": "The token takes a fee on every transfer",
  "transfer-hook": "Another program can refuse a transfer", "permanent-delegate": "A third party can move or burn these tokens", pausable: "An authority can pause transfers",
  "extension-unrecognised": "The token has a setting that Bark cannot read", "restrictions-unknown": "The token's transfer rules could not be read",
};
function Holding({row}: {row: TokenBalance}) {
  if (row.status !== "observed") return <li>{row.status === "missing" ? "Closed or moved" : "Could not be read"} · Account {row.account}</li>;
  const {mint, amount, mintFacts, warnings, account} = row;
  return <li><strong className="amount">{mintFacts.status === "observed" ? decimalText(amount, mintFacts.decimals) : amount + " base units, decimals unknown"}</strong> · Mint {mint}
    <small>Account {account}{warnings.map(({code, effect}) => " · " + plainWarnings[code] + " (" + effect + ")").join("")}</small></li>;
}
const SHOWN_HOLDINGS = 100;
function Balances({snapshot}: {snapshot: LiveBalanceSnapshot}) {
  const {sol: held, tokens, coverage, gaps, observedAt, slots} = snapshot;
  return <><Facts facts={[["SOL", <strong className="amount">{held.status === "observed" ? sol(held.lamports)
    : held.status === "missing" ? "No account. This address was never funded, or it was emptied." : "Unknown. It could not be read."}</strong>],
    ["Read at", observedAt, "Slot " + slots.from + (slots.to === slots.from ? "" : " to " + slots.to) + " · Devnet confirmed by its genesis hash"]]}/>
    {coverage === "partial" && <StateBanner state="partial">Some balances are missing from this reading. {gaps.length} reads failed or were cut.</StateBanner>}
    <h3>Tokens</h3>{tokens.length === 0 ? <p>{coverage === "complete" ? "This wallet holds no tokens." : "No tokens in the part that was read."}</p>
      : <ul>{tokens.slice(0, SHOWN_HOLDINGS).map(row => <Holding key={row.account} row={row}/>)}</ul>}
    {tokens.length > SHOWN_HOLDINGS && <p>{tokens.length - SHOWN_HOLDINGS} more token accounts are not shown.</p>}</>;
}
function Wallet({ports, session: {account, refreshing}, actions, offline}: LiveProps) {
  const view = liveBalances(ports, account);
  return <section className="card" aria-labelledby="live-wallet"><Title id="live-wallet">Your wallet</Title>
    {account?.status === "connected" ? <>
      <Facts facts={[["Wallet", walletLabel(account.wallet)], ["Address", account.address]]}/>
      <button type="button" disabled={offline || !ports.balances} onClick={() => { void actions.refreshBalances(); }}>{refreshing ? "Reading balances" : "Refresh balances"}</button>{" "}
      <button type="button" onClick={actions.disconnect}>Disconnect</button>
      {!ports.balances ? <StateBanner state="blocked">This host does not offer live balances.</StateBanner>
        : view === null ? <StateBanner state="error">The balance reading is for another wallet or network, so it is not shown.</StateBanner>
        : view.status === "unavailable" ? <StateBanner state="error">Your balances could not be read. No amount is assumed.</StateBanner>
        : "snapshot" in view ? <>{view.status === "stale" && <StateBanner state="stale">These balances may have changed since they were read.</StateBanner>}<Balances snapshot={view.snapshot}/></>
        : <StateBanner state="loading">Reading your balances from devnet.</StateBanner>}
    </> : <>
      <p>Connecting shows your public address and its balances. It gives no permission to trade.</p>
      {ports.wallets.length === 0 ? <StateBanner state="blocked">This host does not offer a wallet connection.</StateBanner>
        : ports.wallets.map((wallet, index) => <button type="button" key={index} disabled={offline} aria-disabled={account !== null} onClick={() => { void actions.connect(wallet); }}>
          {account?.wallet === wallet ? "Waiting for " : "Connect "}{walletLabel(wallet)}</button>)}
      {account !== null && <button type="button" onClick={actions.disconnect}>Stop waiting</button>}</>}
  </section>;
}

function Check({checked, ticket, wallet}: {checked: NonNullable<LiveTrade["checked"]>; ticket: MarketTicket; wallet: LiveWallet}) {
  const buy = ticket.side === "buy", {token} = ticket, label = token.symbol || token.mint;
  const amount = (units: bigint, isToken: boolean) => isToken ? decimalText(units, token.decimals) + " " + label : sol(units);
  return <><p>Bark read these terms from the unsigned bytes and test-ran them on devnet. A test run cannot promise the same result later.</p>
    <Facts facts={[
      ["You spend exactly", <strong>{amount(checked.amountIn, !buy)}</strong>], ["You receive at least", <strong>{amount(checked.minimumOut, buy)}</strong>, "Otherwise the trade fails and does not happen."],
      ["Most SOL this can take", <strong>{sol(checked.debit)}</strong>, "Network fee " + checked.networkFee + " lamports · new account rent " + checked.rent + " lamports" + (buy ? " · your payment" : "")],
      ["Bark fee", <strong>0% (0 bps)</strong>], ["Network", "Solana devnet"], ["Venue", checked.venue, "Program " + checked.venueProgram],
      ["Signature", "1, from " + walletLabel(wallet) + " only"], ["After you sign", "Bark sends the trade once. It cannot be cancelled or undone."]]}/></>;
}

function Trade({ports, session, actions, offline}: LiveProps) {
  const {selection, trade, account, sent} = session, {side, amount, step, ticket, checked, problem} = trade;
  if (!selection) return null;
  const now = clockOf(ports), doubt = doubtBlock(session);
  const waiting = unresolved(sent), closed = offline || waiting || doubt !== null, busy = step === "quoting" || step === "checking" || step === "signing";
  const spends = side === "buy" ? "devnet SOL" : tokenLabel(selection.token);
  const view = liveBalances(ports, account);
  const holdings = view && "snapshot" in view ? view.snapshot.tokens.flatMap(row => row.status === "observed" && row.mint === selection.token.mint ? row : []) : null;
  const fresh = ticket !== null && checkTicket(ticket, now).status === "ready";
  return <section className="card" aria-labelledby="live-trade"><Title id="live-trade">Trade {tokenLabel(selection.token)}</Title>
    {waiting && <StateBanner state="blocked">Your last trade has no final outcome yet. Check it below before you trade again.</StateBanner>}
    {doubt !== null && <StateBanner state="blocked">{doubt}</StateBanner>}
    {side === "sell" && holdings !== null && <p>You hold {selection.decimals.status !== "ready" ? "an unknown amount"
      : decimalText(holdings.reduce((sum, row) => sum + row.amount, 0n), selection.decimals.value)} {tokenLabel(selection.token)} in {holdings.length} token accounts.</p>}
    <form onSubmit={submit(actions.quote)}>
      <label>Side<select value={side} disabled={busy} onChange={event => actions.edit({side: event.target.value === "sell" ? "sell" : "buy"})}>
        <option value="buy">Buy with devnet SOL</option><option value="sell">Sell for devnet SOL</option></select></label>
      <label htmlFor="live-amount">Amount of {spends} to {side === "buy" ? "spend" : "sell"}</label>
      <input id="live-amount" inputMode="decimal" autoComplete="off" maxLength={64} value={amount} readOnly={busy} aria-invalid={problem !== null && ticket === null}
        aria-describedby={problem === null ? undefined : "live-problem"} onChange={event => actions.edit({amount: event.target.value})}/>
      <button disabled={closed} aria-disabled={busy}>{step === "quoting" ? "Asking for a quote" : ticket ? "Get a new quote" : "Get a quote"}</button></form>
    {problem !== null && <p id="live-problem" role="alert">{problem}</p>}
    {ticket && <>
      <div id="live-ticket" tabIndex={-1} role="group" aria-label="Trade ticket">
        <MarketTradeTicket ticket={ticket} now={now} review={trade.review} available={!closed} onConfirm={actions.review}/></div>
      <section aria-labelledby="live-check"><Title id="live-check">Check and sign</Title>
        {checked === null || account?.status !== "connected" ? <><p id="live-prepare-note">Bark requests an unsigned transaction and compares it with the ticket. Your public address is sent for this. Nothing is signed.</p>
          <button type="button" aria-describedby="live-prepare-note" disabled={closed || !fresh || trade.review === null || account?.status !== "connected"} aria-disabled={busy}
            onClick={() => { void actions.prepare(); }}>{step === "checking" ? "Checking the transaction" : "Prepare and check the transaction"}</button>
          {account?.status !== "connected" ? <p>Connect a wallet to continue.</p> : trade.review === null && <p>Mark the ticket as reviewed to continue.</p>}</> : <>
          <Check checked={checked} ticket={ticket} wallet={account.wallet}/>
          <button type="button" disabled={closed || !fresh} aria-disabled={busy} onClick={() => { void actions.sign(); }}>
            {step === "signing" ? "Waiting for " + walletLabel(account.wallet) : "Sign in " + walletLabel(account.wallet) + " and send to devnet"}</button></>}{" "}
        <button type="button" onClick={actions.cancel}>Cancel this trade</button>
      </section></>}
  </section>;
}

function Result({ports, session: {sent}, actions, offline}: LiveProps) {
  if (!sent) return null;
  const [tone, text] = outcomes[sent.outcome], settled = !["confirmed", "sending", "failing", "unknown"].includes(sent.outcome);
  return <section className="card" aria-labelledby="live-result"><Title id="live-result">Last trade</Title>
    {tone === "empty" || tone === "partial" ? <p><span className="chip">{sent.outcome === "finalized" ? "Final" : "Confirmed"}</span> {text}</p> : <div className="banner" data-state={tone}>{text}</div>}
    <Facts facts={[["Trade", sent.name], ["Wallet", sent.address], ["Transaction id", sent.signature, "Copy it before you close this page. Bark keeps it only while the page is open."], ["Sent", utc(sent.sentAt)]]}/>
    {!settled && sent.outcome !== "sending" && <button type="button" disabled={offline || !ports.transport} aria-disabled={sent.looking} onClick={() => { void actions.checkAgain(); }}>
      {sent.looking ? "Looking up the trade" : "Check the outcome again"}</button>}
  </section>;
}

export function LiveDevnetWorkspace(props: LiveProps) {
  const {notice} = props.session;
  return <div data-live-network="devnet">
    <p role="status">{notice}</p>
    {props.offline && <StateBanner state="stale">Offline. Live reads and trading are paused. No fixture data is shown instead.</StateBanner>}
    <Result {...props}/><Market {...props}/><Selected {...props}/><Wallet {...props}/><Trade {...props}/>
  </div>;
}
