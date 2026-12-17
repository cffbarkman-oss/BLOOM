/**
 * Bark's own slot-stamped read of one mint's authority and Token-2022 facts.
 *
 * Fills the `SourcedAuthorityFacts` that `assessAuthorityFlags` combines, as
 * the primary `bark-read` source (risk-state spec S-7, owner pick M2). It
 * covers mint and freeze authority of SPL Token and Token-2022 mints, plus the
 * permanent delegate, transfer-fee and transfer-hook extensions of Token-2022
 * mints. The source names the cluster, the slot, the commitment and the
 * observation time (S-10).
 *
 * One request, one bank. A single `getMultipleAccounts` reads the mint and the
 * Clock sysvar together, so every fact holds at one slot, and the epoch that
 * selects the transfer fee in force is that bank's own epoch, the one the
 * token program charges with. The Clock's own slot must equal the reply's
 * context slot. The EpochSchedule sysvar is not used: on devnet (17 Dec 2026)
 * its account read 8,192 slots per epoch, while the node's own schedule and
 * epochs ran on 432,000.
 *
 * Every fact is observed, unknown or unavailable; none reads as absent by
 * default (S-2):
 * - An SPL Token mint is exactly the 82-byte classic layout, which
 *   `readToken2022Mint` reads with the same checks. The classic program has no
 *   extensions, so its delegate, fee and hook facts are observed absent.
 * - A Token-2022 mint is read by `readToken2022Mint`. An extension type that
 *   reader does not know comes from a newer token program and could add a
 *   delegate, a fee or a hook, so any of those three facts that would read as
 *   absent (no delegate, no fee extension, no hook extension) is unknown
 *   (`field-missing`) instead. A fact that shows a decoded delegate, fee or
 *   hook extension stays observed: no other extension changes its fields.
 * - The metadata update authority is always unavailable (`not-integrated`),
 *   because this read covers the mint account and no metadata account.
 * - No account at the slot, an owner that is neither token program, or bytes
 *   the layout refuses: every fact the read covers is unknown
 *   (`field-missing`).
 * - A transport, HTTP or JSON-RPC failure, a malformed reply, a payload that
 *   contradicts its reported size, or a Clock that contradicts the reply:
 *   unavailable (`source-error`).
 *
 * Mainnet stays behind the runner opt-in (7 Dec Q8, M2). Only the official
 * devnet hosts and loopback addresses count as devnet or localnet; any other
 * endpoint is read only when the caller's `env.BARK_MAINNET_READ` is exactly
 * "1". Without it nothing is sent and every fact the read covers is
 * unavailable (`mainnet-read-off`). A refused or failed read has no slot. Its
 * source then carries slot 0, and none of its facts is observed.
 *
 * Read-only: the injected client sends one read request and nothing else. The
 * module reads no process environment or clock of its own except `Date.now`
 * when the caller passes no `now`.
 */

import {
  ByteReader,
  decodeAccountData,
  PublicKey,
  ReadTransportError,
  readToken2022Mint,
  SPL_TOKEN_PROGRAM,
  TOKEN_2022_MINT_BASE_LENGTH,
  TOKEN_2022_PROGRAM,
  Token2022ExtensionError,
  token2022TransferFeeAt,
  type RpcAccountInfo,
  type SolanaRpc,
  type Token2022Mint,
  type Token2022TransferFeeConfig,
} from "@bark/solana";
import type {
  AddressSlot,
  AuthorityFacts,
  Fact,
  FactUnavailableReason,
  FactUnknownReason,
  ScheduledTransferFee,
  SourcedAuthorityFacts,
  TransferFeeFacts,
  TransferHookFacts,
} from "./authority-flags.js";

export interface MintFactsReadOptions {
  /** A `SolanaRpc`, or anything with its `host` and `getMultipleAccountsAt`. */
  rpc: Pick<SolanaRpc, "host" | "getMultipleAccountsAt">;
  /** Commitment of the read, recorded with the facts. */
  commitment: "confirmed" | "finalized";
  /** The caller's environment: a mainnet endpoint is read only when `BARK_MAINNET_READ` is exactly "1". */
  env: Readonly<Record<string, string | undefined>>;
  /** Unix time in milliseconds, called once per read to stamp the observation time. Defaults to `Date.now`. */
  now?: () => number;
}

type MissingFact =
  | { status: "unknown"; reason: FactUnknownReason }
  | { status: "unavailable"; reason: FactUnavailableReason };

const CLOCK_SYSVAR = "SysvarC1ock11111111111111111111111111111111";
const SYSVAR_OWNER = "Sysvar1111111111111111111111111111111111111";
/** slot u64, epoch_start_timestamp i64, epoch u64, leader_schedule_epoch u64, unix_timestamp i64. */
const CLOCK_LENGTH = 40;
const SPL_TOKEN_OWNER = SPL_TOKEN_PROGRAM.toBase58();
const TOKEN_2022_OWNER = TOKEN_2022_PROGRAM.toBase58();
const MAX_SAFE_EPOCH = 9_007_199_254_740_991n;
/** Largest Unix millisecond a JavaScript date can hold. */
const MAX_MILLISECONDS = 8_640_000_000_000_000;
const LOOPBACK_HOSTS: readonly string[] = ["127.0.0.1", "localhost", "[::1]"];
const DEVNET_HOSTS: readonly string[] = ["api.devnet.solana.com", "devnet.helius-rpc.com"];
const MAINNET_HOSTS: readonly string[] = ["api.mainnet-beta.solana.com", "mainnet.helius-rpc.com"];

const FIELD_MISSING: MissingFact = { status: "unknown", reason: "field-missing" };
const SOURCE_ERROR: MissingFact = { status: "unavailable", reason: "source-error" };
const READS_OFF: MissingFact = { status: "unavailable", reason: "mainnet-read-off" };

function seen<T>(value: T): Fact<T> {
  return { status: "observed", value };
}

function fieldMissing(): MissingFact {
  return { ...FIELD_MISSING };
}

/** A string that is the base58 form of exactly 32 bytes. */
function isAddress(value: unknown): value is string {
  if (typeof value !== "string") return false;
  try {
    return new PublicKey(value).toBase58() === value;
  } catch {
    return false;
  }
}

function holder(key: PublicKey | null): AddressSlot {
  return key === null ? { present: false } : { present: true, address: key.toBase58() };
}

/** Every fact the mint read covers takes `missing`. The metadata authority is outside this read. */
function everyFact(missing: MissingFact): AuthorityFacts {
  return {
    mintAuthority: { ...missing },
    freezeAuthority: { ...missing },
    metadataUpdateAuthority: { status: "unavailable", reason: "not-integrated" },
    permanentDelegate: { ...missing },
    transferFee: { ...missing },
    transferHook: { ...missing },
  };
}

/** The endpoint's cluster label, and whether a read from it needs the mainnet opt-in. */
function endpointCluster(host: string | null): { label: string; mainnet: boolean } {
  if (typeof host === "string") {
    if (LOOPBACK_HOSTS.includes(host.replace(/:\d+$/, ""))) return { label: "Solana localnet RPC", mainnet: false };
    if (DEVNET_HOSTS.includes(host)) return { label: "Solana devnet RPC", mainnet: false };
    if (MAINNET_HOSTS.includes(host)) return { label: "Solana mainnet RPC", mainnet: true };
  }
  return { label: "Solana RPC", mainnet: true };
}

function observedSeconds(now: () => number): number {
  const milliseconds = now();
  if (typeof milliseconds !== "number" || !(milliseconds >= 0 && milliseconds <= MAX_MILLISECONDS)) {
    throw new RangeError("now() must return Unix time in milliseconds");
  }
  return Math.floor(milliseconds / 1000);
}

/** The payload bytes, or null when they contradict the size the node reported. */
function accountBytes(account: RpcAccountInfo): Uint8Array | null {
  const bytes = decodeAccountData(account);
  return account.space === undefined || account.space === bytes.length ? bytes : null;
}

/** The epoch of the bank that served the read; null when its Clock is missing, malformed or names another slot. */
function clockEpoch(account: RpcAccountInfo | null, slot: number): bigint | null {
  if (account === null || account.owner !== SYSVAR_OWNER || account.executable) return null;
  const bytes = accountBytes(account);
  if (bytes === null || bytes.length !== CLOCK_LENGTH) return null;
  const reader = new ByteReader(bytes);
  const clockSlot = reader.u64();
  reader.i64();
  const epoch = reader.u64();
  // Number() of a u64 above the safe range never equals a safe-integer slot.
  return Number(clockSlot) === slot ? epoch : null;
}

/** The fee in force at the bank's epoch, and a different fee scheduled for a later epoch. */
function feeFacts(config: Token2022TransferFeeConfig, epoch: bigint): TransferFeeFacts {
  const { current, scheduled } = token2022TransferFeeAt(config, epoch);
  let next: Fact<ScheduledTransferFee | null> = seen(null);
  if (scheduled !== null && (scheduled.basisPoints !== current.basisPoints || scheduled.maximumFee !== current.maximumFee)) {
    next = scheduled.epoch > MAX_SAFE_EPOCH
      ? fieldMissing()
      : seen({ basisPoints: scheduled.basisPoints, maximumFee: scheduled.maximumFee, epoch: Number(scheduled.epoch) });
  }
  return {
    extension: true,
    current: { basisPoints: current.basisPoints, maximumFee: current.maximumFee },
    scheduled: next,
    authority: seen(holder(config.transferFeeConfigAuthority)),
  };
}

function factsOfMint(mint: Token2022Mint, epoch: bigint): AuthorityFacts {
  // A type the layout reference does not name comes from a newer token program.
  const unrecognised = mint.extensions.some((entry) => entry.name === null);
  const absence = <T>(value: T): Fact<T> => (unrecognised ? fieldMissing() : seen(value));
  const delegate = mint.permanentDelegate?.delegate ?? null;
  const hook = mint.transferHook;
  return {
    mintAuthority: seen(holder(mint.mintAuthority)),
    freezeAuthority: seen(holder(mint.freezeAuthority)),
    metadataUpdateAuthority: { status: "unavailable", reason: "not-integrated" },
    permanentDelegate: delegate === null ? absence<AddressSlot>({ present: false }) : seen(holder(delegate)),
    transferFee: mint.transferFeeConfig === null
      ? absence<TransferFeeFacts>({ extension: false })
      : seen(feeFacts(mint.transferFeeConfig, epoch)),
    transferHook: hook === null
      ? absence<TransferHookFacts>({ extension: false })
      : seen({ extension: true, program: holder(hook.programId), authority: seen(holder(hook.authority)) }),
  };
}

function mintAccountFacts(account: RpcAccountInfo, bytes: Uint8Array, epoch: bigint): AuthorityFacts {
  const classic = account.owner === SPL_TOKEN_OWNER;
  if (account.executable || (!classic && account.owner !== TOKEN_2022_OWNER)) return everyFact(FIELD_MISSING);
  // The classic program's mint is exactly the 82-byte base layout; longer accounts are token accounts or multisigs.
  if (classic && bytes.length !== TOKEN_2022_MINT_BASE_LENGTH) return everyFact(FIELD_MISSING);
  let mint: Token2022Mint;
  try {
    mint = readToken2022Mint(bytes);
  } catch (error) {
    if (error instanceof Token2022ExtensionError) return everyFact(FIELD_MISSING);
    throw error;
  }
  return factsOfMint(mint, epoch);
}

/**
 * Reads one mint at one slot. Throws only on caller errors (a malformed mint,
 * commitment, environment or clock) and on errors that are not read failures;
 * a read that fails or is refused returns unavailable facts.
 */
export async function readMintFacts(mint: string, options: MintFactsReadOptions): Promise<SourcedAuthorityFacts> {
  if (!isAddress(mint)) throw new TypeError("mint must be a base58 address of 32 bytes");
  const { rpc, commitment, env } = options;
  if (commitment !== "confirmed" && commitment !== "finalized") {
    throw new RangeError("commitment must be confirmed or finalized");
  }
  if (typeof env !== "object" || env === null) throw new TypeError("env must be the caller's environment");
  const now = options.now ?? Date.now;
  const cluster = endpointCluster(rpc.host);
  const sourced = (slot: number, facts: AuthorityFacts): SourcedAuthorityFacts => ({
    mint,
    source: { kind: "bark-read", source: cluster.label, observedAt: observedSeconds(now), slot, commitment },
    facts,
  });

  if (cluster.mainnet && env.BARK_MAINNET_READ !== "1") return sourced(0, everyFact(READS_OFF));
  let read: { slot: number; value: Array<RpcAccountInfo | null> };
  try {
    read = await rpc.getMultipleAccountsAt([mint, CLOCK_SYSVAR], commitment);
  } catch (error) {
    if (error instanceof ReadTransportError) return sourced(0, everyFact(SOURCE_ERROR));
    throw error;
  }
  const [account = null, clock = null] = read.value;
  const epoch = clockEpoch(clock, read.slot);
  const bytes = account === null ? null : accountBytes(account);
  if (epoch === null || (account !== null && bytes === null)) return sourced(0, everyFact(SOURCE_ERROR));
  if (account === null || bytes === null) return sourced(read.slot, everyFact(FIELD_MISSING));
  return sourced(read.slot, mintAccountFacts(account, bytes, epoch));
}
