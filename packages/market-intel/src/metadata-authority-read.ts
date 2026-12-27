/**
 * Bark's own slot-stamped read of one mint's Metaplex metadata update authority.
 *
 * Fills the `metadataUpdateAuthority` fact that `readMintFacts` leaves
 * unavailable (`not-integrated`), as a `bark-read` source (risk-state spec
 * S-7, owner pick M2). `toSourcedAuthorityFacts` turns the result into a
 * `SourcedAuthorityFacts` whose other facts are `not-integrated`, for
 * `assessAuthorityFlags`. That function takes at most one Bark read per
 * report, and this read has its own slot, so it is not merged into a mint
 * read here (proposal: one combined read is the wiring item's open question).
 *
 * One request, one bank. A single `getMultipleAccounts` reads, in this order,
 * the mint's metadata PDA (["metadata", program, mint] under the Token
 * Metadata program), the mint itself and the Clock sysvar, so every fact holds
 * at one slot. The Clock's own slot must equal the reply's context slot. The
 * mint is read because only its owner says which token program it belongs to.
 *
 * Every result is observed, unknown or unavailable; none reads as absent by
 * default (S-2):
 * - A classic SPL Token mint (owner, 82-byte initialized layout) whose
 *   metadata PDA holds a `MetadataV1` account of the Token Metadata program
 *   naming this mint: `isMutable` false is observed absent (`present: false`),
 *   because nobody can change the metadata any more; `isMutable` true is
 *   observed present with the stored update authority's address.
 * - A Token-2022 mint is unknown (`field-missing`), whatever its Metaplex
 *   account says. Token-2022 can keep its metadata in the mint itself
 *   (MetadataPointer and TokenMetadata extensions) with its own update
 *   authority, which this read does not decode; an immutable Metaplex account
 *   would otherwise read as "revoked" while the extension could still change
 *   the name, symbol or uri.
 * - No mint or no metadata account at the slot, a mint owner that is neither
 *   token program, a metadata account the Token Metadata program does not own,
 *   bytes the `MetadataV1` layout refuses, or a stored mint other than this
 *   one: unknown (`field-missing`), with the slot of the read.
 * - A transport, HTTP or JSON-RPC failure, a malformed reply, a payload that
 *   contradicts its reported size, or a Clock that contradicts the reply:
 *   unavailable (`source-error`), with no slot.
 *
 * Mainnet stays behind the runner opt-in (7 Dec Q8, M2), with exactly the
 * cluster rules of `readMintFacts` (same hosts, same genesis hashes, same
 * labels): the official devnet hosts are devnet; a loopback host is localnet
 * only after the injected client's genesis hash shows it is no public cluster;
 * every other endpoint is read only when the caller's `env.BARK_MAINNET_READ`
 * is exactly "1". Without it, no account request is sent and the fact is
 * unavailable (`mainnet-read-off`). A genesis hash that cannot be read, or is
 * not the base58 form of 32 bytes, refuses the read as a source error. These
 * rules are copied, not imported, because `mint-facts-read.ts` does not export
 * them; a test pins both modules to the same answer per endpoint.
 *
 * Read-only: the injected client sends one read request and nothing else, or
 * two for a loopback endpoint (its genesis hash, then the accounts). The module
 * reads no process environment or clock of its own except `Date.now` when the
 * caller passes no `now`.
 */

import {
  ByteReader,
  decodeAccountData,
  findMetadataAddress,
  MetadataReadError,
  PublicKey,
  ReadTransportError,
  readToken2022Mint,
  readTokenMetadata,
  SPL_TOKEN_PROGRAM,
  TOKEN_2022_MINT_BASE_LENGTH,
  TOKEN_2022_PROGRAM,
  TOKEN_METADATA_PROGRAM,
  Token2022ExtensionError,
  type RpcAccountInfo,
  type TokenMetadata,
} from "@bark/solana";
import type { AddressSlot, Fact, FactSource, SourcedAuthorityFacts } from "./authority-flags.js";
import type { MintFactsReadOptions } from "./mint-facts-read.js";

/** The same options as `readMintFacts`: injected client, commitment, caller environment and clock. */
export type MetadataAuthorityReadOptions = MintFactsReadOptions;

/** Bark's own read source; `slot` is null when the read observed nothing. */
export type BarkReadSource = Extract<FactSource, { kind: "bark-read" }>;

export interface SourcedMetadataAuthority {
  /** The mint this fact describes. */
  mint: string;
  /** The Metaplex metadata PDA the read asked for (derived, so known even when nothing was read). */
  metadataAddress: string;
  source: BarkReadSource;
  /** Present means the metadata can still be changed, by the address given. */
  metadataUpdateAuthority: Fact<AddressSlot>;
}

/** The cluster label of an endpoint, and whether reading from it needs the opt-in. */
interface Cluster {
  label: string;
  mainnet: boolean;
}

const CLOCK_SYSVAR = "SysvarC1ock11111111111111111111111111111111";
const SYSVAR_OWNER = "Sysvar1111111111111111111111111111111111111";
/** slot u64, epoch_start_timestamp i64, epoch u64, leader_schedule_epoch u64, unix_timestamp i64. */
const CLOCK_LENGTH = 40;
const SPL_TOKEN_OWNER = SPL_TOKEN_PROGRAM.toBase58();
const TOKEN_2022_OWNER = TOKEN_2022_PROGRAM.toBase58();
const METADATA_OWNER = TOKEN_METADATA_PROGRAM.toBase58();
/** Largest Unix millisecond a JavaScript date can hold. */
const MAX_MILLISECONDS = 8_640_000_000_000_000;
const LOOPBACK_HOSTS: readonly string[] = ["127.0.0.1", "localhost", "[::1]"];
const DEVNET_HOSTS: readonly string[] = ["api.devnet.solana.com", "devnet.helius-rpc.com"];
const MAINNET_HOSTS: readonly string[] = ["api.mainnet-beta.solana.com", "mainnet.helius-rpc.com"];
/** Genesis hashes of the public clusters; a local validator's genesis is none of them. */
const MAINNET_GENESIS = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";
const DEVNET_GENESIS = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
const TESTNET_GENESIS = "4uhcVJyU9pJkvQyS88uRDiswHXSCkY3zQawwpjk2NsNY";

const LOCALNET: Cluster = { label: "Solana localnet RPC", mainnet: false };
const DEVNET: Cluster = { label: "Solana devnet RPC", mainnet: false };
const MAINNET: Cluster = { label: "Solana mainnet RPC", mainnet: true };
/** Any other endpoint, and a loopback endpoint with an unreadable or testnet genesis hash. */
const OTHER: Cluster = { label: "Solana RPC", mainnet: true };

type MissingFact = Extract<Fact<AddressSlot>, { status: "unknown" | "unavailable" }>;

const FIELD_MISSING: MissingFact = { status: "unknown", reason: "field-missing" };
const SOURCE_ERROR: MissingFact = { status: "unavailable", reason: "source-error" };
const READS_OFF: MissingFact = { status: "unavailable", reason: "mainnet-read-off" };
const NOT_INTEGRATED: MissingFact = { status: "unavailable", reason: "not-integrated" };

/** A string that is the base58 form of exactly 32 bytes. */
function isAddress(value: unknown): value is string {
  if (typeof value !== "string") return false;
  try {
    return new PublicKey(value).toBase58() === value;
  } catch {
    return false;
  }
}

/** The cluster an endpoint's host names, or null for a loopback host: its genesis hash decides. */
function hostCluster(host: string | null): Cluster | null {
  if (typeof host === "string") {
    if (LOOPBACK_HOSTS.includes(host.replace(/:\d+$/, ""))) return null;
    if (DEVNET_HOSTS.includes(host)) return DEVNET;
    if (MAINNET_HOSTS.includes(host)) return MAINNET;
  }
  return OTHER;
}

/** The cluster behind a loopback endpoint: localnet, unless the genesis hash belongs to a public cluster. */
function genesisCluster(genesis: string): Cluster {
  if (genesis === MAINNET_GENESIS) return MAINNET;
  if (genesis === DEVNET_GENESIS) return DEVNET;
  return genesis === TESTNET_GENESIS ? OTHER : LOCALNET;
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

/** Whether the Clock is a well-formed sysvar of the bank that served the read. */
function clockMatches(account: RpcAccountInfo | null, slot: number): boolean {
  if (account === null || account.owner !== SYSVAR_OWNER || account.executable) return false;
  const bytes = accountBytes(account);
  if (bytes === null || bytes.length !== CLOCK_LENGTH) return false;
  // Number() of a u64 above the safe range never equals a safe-integer slot.
  return Number(new ByteReader(bytes).u64()) === slot;
}

/** Whether the account is an initialized classic SPL Token mint (exactly the 82-byte base layout). */
function isClassicMint(account: RpcAccountInfo, bytes: Uint8Array): boolean {
  if (account.owner !== SPL_TOKEN_OWNER || account.executable || bytes.length !== TOKEN_2022_MINT_BASE_LENGTH) return false;
  try {
    readToken2022Mint(bytes);
    return true;
  } catch (error) {
    if (error instanceof Token2022ExtensionError) return false;
    throw error;
  }
}

/** The metadata of `mint`, or null when the account is not a `MetadataV1` of the program for this mint. */
function metadataOf(account: RpcAccountInfo, bytes: Uint8Array, mint: string): TokenMetadata | null {
  if (account.owner !== METADATA_OWNER || account.executable) return null;
  let metadata: TokenMetadata;
  try {
    metadata = readTokenMetadata(bytes);
  } catch (error) {
    if (error instanceof MetadataReadError) return null;
    throw error;
  }
  return metadata.mint.toBase58() === mint ? metadata : null;
}

/** The fact the three accounts of one bank give. */
function authorityFact(
  mint: string,
  mintAccount: RpcAccountInfo,
  mintBytes: Uint8Array,
  metadataAccount: RpcAccountInfo | null,
  metadataBytes: Uint8Array | null,
): Fact<AddressSlot> {
  // Token-2022 can hold its own metadata and update authority in the mint (not decoded here).
  if (!isClassicMint(mintAccount, mintBytes)) return { ...FIELD_MISSING };
  if (metadataAccount === null || metadataBytes === null) return { ...FIELD_MISSING };
  const metadata = metadataOf(metadataAccount, metadataBytes, mint);
  if (metadata === null) return { ...FIELD_MISSING };
  if (!metadata.isMutable) return { status: "observed", value: { present: false } };
  return { status: "observed", value: { present: true, address: metadata.updateAuthority.toBase58() } };
}

/**
 * Reads the metadata update authority of one mint at one slot. Throws only on
 * caller errors (a malformed mint, commitment, environment or clock, or a
 * client that cannot read a loopback endpoint's genesis hash) and on errors
 * that are not read failures. A read that fails or is refused returns an
 * unavailable fact, with no slot.
 */
export async function readMetadataAuthority(
  mint: string,
  options: MetadataAuthorityReadOptions,
): Promise<SourcedMetadataAuthority> {
  if (!isAddress(mint)) throw new TypeError("mint must be a base58 address of 32 bytes");
  const { rpc, commitment, env } = options;
  if (commitment !== "confirmed" && commitment !== "finalized") {
    throw new RangeError("commitment must be confirmed or finalized");
  }
  if (typeof env !== "object" || env === null) throw new TypeError("env must be the caller's environment");
  const now = options.now ?? Date.now;
  const metadataAddress = findMetadataAddress(mint).address.toBase58();
  const sourced = (cluster: Cluster, slot: number | null, fact: Fact<AddressSlot>): SourcedMetadataAuthority => ({
    mint,
    metadataAddress,
    source: { kind: "bark-read", source: cluster.label, observedAt: observedSeconds(now), slot, commitment },
    metadataUpdateAuthority: fact,
  });

  let cluster = hostCluster(rpc.host);
  if (cluster === null) {
    if (typeof rpc.getGenesisHash !== "function") throw new TypeError("a loopback endpoint needs rpc.getGenesisHash");
    let genesis: unknown;
    try {
      genesis = await rpc.getGenesisHash();
    } catch (error) {
      if (error instanceof ReadTransportError) return sourced(OTHER, null, { ...SOURCE_ERROR });
      throw error;
    }
    // A genesis hash has an address's shape (base58 of 32 bytes); any other reply is malformed.
    if (!isAddress(genesis)) return sourced(OTHER, null, { ...SOURCE_ERROR });
    cluster = genesisCluster(genesis);
  }
  if (cluster.mainnet && env.BARK_MAINNET_READ !== "1") return sourced(cluster, null, { ...READS_OFF });
  let read: { slot: number; value: Array<RpcAccountInfo | null> };
  try {
    read = await rpc.getMultipleAccountsAt([metadataAddress, mint, CLOCK_SYSVAR], commitment);
  } catch (error) {
    if (error instanceof ReadTransportError) return sourced(cluster, null, { ...SOURCE_ERROR });
    throw error;
  }
  const [metadataAccount = null, mintAccount = null, clock = null] = read.value;
  const metadataBytes = metadataAccount === null ? null : accountBytes(metadataAccount);
  const mintBytes = mintAccount === null ? null : accountBytes(mintAccount);
  if (
    read.value.length !== 3 ||
    !clockMatches(clock, read.slot) ||
    (metadataAccount !== null && metadataBytes === null) ||
    (mintAccount !== null && mintBytes === null)
  ) {
    return sourced(cluster, null, { ...SOURCE_ERROR });
  }
  if (mintAccount === null || mintBytes === null) return sourced(cluster, read.slot, { ...FIELD_MISSING });
  return sourced(cluster, read.slot, authorityFact(mint, mintAccount, mintBytes, metadataAccount, metadataBytes));
}

/**
 * The read as a `SourcedAuthorityFacts` for `assessAuthorityFlags`: the
 * metadata update authority as read, every other fact `not-integrated`
 * (this read does not cover them), so it never overrides a mint read.
 */
export function toSourcedAuthorityFacts(read: SourcedMetadataAuthority): SourcedAuthorityFacts {
  return {
    mint: read.mint,
    source: { ...read.source },
    facts: {
      mintAuthority: { ...NOT_INTEGRATED },
      freezeAuthority: { ...NOT_INTEGRATED },
      metadataUpdateAuthority: read.metadataUpdateAuthority,
      permanentDelegate: { ...NOT_INTEGRATED },
      transferFee: { ...NOT_INTEGRATED },
      transferHook: { ...NOT_INTEGRATED },
    },
  };
}
