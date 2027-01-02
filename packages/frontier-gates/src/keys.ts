import { createHash, createPublicKey, generateKeyPairSync, sign, verify } from "node:crypto";
import { spawnSync } from "node:child_process";
import { closeSync, constants, fstatSync, fsyncSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, realpathSync,
  renameSync, writeFileSync } from "node:fs";
import { userInfo } from "node:os";
import { dirname, isAbsolute, join, relative, sep } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { decodeBase58, encodeBase58, isBase58 } from "@bark/solana";
import { requireCluster, type GenesisProvider } from "./cluster.js";
import { addRecord, admitDebit, checkChain, continues, hasNews, isCount, isPending, isTransactionError, latestRecord, NO_BUDGET, proveOutcome,
  readChain, readProof, readWalletPlan, sealRecord, spentBy, storeChain, storeProof, walletRefusal, type WalletChain, type WalletDebit,
  type WalletEvidence, type WalletHeight, type WalletOutcome, type WalletQuery, type WalletTransaction } from "./devnet-wallet-binding.js";
import { profile } from "./profile.js";

const repo = realpathSync(fileURLToPath(new URL("../../../../", import.meta.url)));
const denied: unknown = JSON.parse(readFileSync(new URL("../../../../docs/frontier/denied-public-keys.json",
  import.meta.url), "utf8"));
function outside(path: string, of = repo) {
  const name = relative(of, path);
  return name === ".." || name.startsWith(".." + sep);
}
// The binary is a regular file reached through no symlink. It and every directory above it are
// owned by root or by this user, and none is group- or world-writable. The one exception is a
// sticky directory (such as /tmp) above the binary's own directory: only an entry's owner can
// replace it there, and that owner is checked too. With `directory` the same holds for a directory.
function trusted(binary: string, directory = false): boolean {
  try {
    if (!isAbsolute(binary) || realpathSync(binary) !== binary) return false;
    const user = process.getuid!();
    for (let at = binary, depth = 0; ; at = dirname(at), depth++) {
      const stat = lstatSync(at);
      if (depth === 0 && !directory ? !stat.isFile() : !stat.isDirectory()) return false;
      if (stat.uid !== 0 && stat.uid !== user) return false;
      if ((stat.mode & 0o022) !== 0 && (depth < 2 || (stat.mode & 0o1000) === 0)) return false;
      if (at === dirname(at)) return depth > 0;
    }
  } catch {
    return false;
  }
}
// The binary is named by its absolute path and checked before it is handed the descriptor. The
// child gets an empty environment, so neither it nor the spawn looks anything up on PATH.
function command(binary: string, args: string[], fd: number): string {
  if (!trusted(binary)) throw new Error("Signer unavailable");
  const result = spawnSync(binary, args, { stdio: ["ignore", "pipe", "ignore", fd],
    env: {}, maxBuffer: 256, timeout: 5000, encoding: "utf8" });
  if (result.status !== 0 || result.error) throw new Error("Signer unavailable");
  return result.stdout.trim();
}
function publicAddress(value: unknown): value is string {
  return typeof value === "string" && value.length <= 44 && isBase58(value) && decodeBase58(value).length === 32;
}

// Solana off-chain message, version 0, as `solana sign-offchain-message` signs it (CLI 4.1.2,
// crate solana-offchain-message 3.0.0): the 16-byte signing domain, a zero version byte, the
// format, the text length as a little-endian u16, then the text. Formats: 0 printable ASCII and
// 1 other UTF-8, both up to 1212 bytes; 2 UTF-8 up to 65515 bytes. Text the CLI would refuse, or
// that cannot be passed to it unchanged as one argument, has no encoding here.
function offchainMessage(message: string): Buffer | undefined {
  const text = Buffer.from(message, "utf8");
  if (text.length === 0 || text.length > 65515 || text.includes(0) || text.toString("utf8") !== message)
    return undefined;
  const format = text.length > 1212 ? 2 : text.every(byte => byte >= 0x20 && byte <= 0x7e) ? 0 : 1;
  const header = Buffer.concat([Buffer.from("\xffsolana offchain", "latin1"), Buffer.alloc(4)]);
  header[17] = format;
  header.writeUInt16LE(text.length, 18);
  return Buffer.concat([header, text]);
}
function verified(address: string, message: Uint8Array, signature: Uint8Array): boolean {
  try {
    const x = Buffer.from(decodeBase58(address)).toString("base64url");
    return verify(null, message, createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x }, format: "jwk" }), signature);
  } catch {
    return false;
  }
}

// The one wallet the devnet signer may open: the capped devnet wallet of owner decision 6 Dec 2026 #3,
// quoted in full in finding CLAUDE-wallet-authority-010 (docs/review/CLAUDE-wallet-authority.md) and
// confirmed by the owner on 10 Dec 2026. Pinned here under owner decisions 8 Dec 2026 R8 and
// 10 Dec 2026 Money 6 (A). It is a public address, not a secret, and is never derived from a key file.
const APPROVED_DEVNET_ADDRESS = "FFJ3H7Dc1ardw88RuG9ErhQtBN5xvNmqJFuFYhjKRHpv";
// The one directory `solana-keygen` and `solana` are run from. PATH is never consulted.
// Install note: docs/frontier/devnet-signer.md.
const SOLANA_CLI_DIRECTORY = "/opt/bark/solana/bin";

const ownedWith = (mode: number, stat: { uid: number; mode: number }) =>
  stat.uid === process.getuid!() && (stat.mode & 0o7777) === mode;

// `sealed` is the stricter rule for a disposable wallet: a 600 key file in a 700 directory, both owned by this user.
function openSigner(path: string, approved: string, directory: string, sealed = false) {
  const keygen = directory + "/solana-keygen";
  const solana = directory + "/solana";
  let fd: number | undefined;
  try {
    if (!isAbsolute(path) || path !== process.env.BARK_DEVNET_KEYPAIR || !outside(path)) throw new Error();
    fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const stat = fstatSync(fd);
    // The path must be the opened file's own, with no symlinked directory and no dot-dot in it.
    const opened = realpathSync("/proc/self/fd/" + fd);
    if (!stat.isFile() || stat.nlink !== 1 || opened !== path || !outside(opened)) throw new Error();
    if (sealed && !(trusted(path) && ownedWith(0o600, stat) && ownedWith(0o700, lstatSync(dirname(path))))) throw new Error();
    const descriptor = "/proc/self/fd/3";
    const publicKey = command(keygen, ["pubkey", descriptor], fd);
    // An allow-list of one, and the deny-list as before.
    if (!publicAddress(publicKey) || publicKey !== approved || !Array.isArray(denied) || !denied.every(publicAddress)
        || denied.includes(publicKey)) throw new Error();
    let handle: number | undefined = fd;
    const signer = Object.freeze({
      publicKey,
      // Solana's off-chain domain prefix prevents this operation from signing a transaction.
      signOffchainMessage(message: string) {
        const expected = offchainMessage(message);
        if (handle === undefined || expected === undefined
            || command(keygen, ["pubkey", descriptor], handle) !== publicKey) throw new Error("Signer unavailable");
        const output = command(solana, ["--url", "devnet", "--keypair", descriptor,
          "sign-offchain-message", "--", message], handle);
        if (output.length > 88 || !isBase58(output)) throw new Error("Signer unavailable");
        const signature = decodeBase58(output);
        // The CLI's answer is checked, not trusted: it must be this key's signature over this message.
        if (signature.length !== 64 || !verified(publicKey, expected, signature))
          throw new Error("Signer unavailable");
        return signature;
      },
      close() {
        if (handle !== undefined) closeSync(handle);
        handle = undefined;
      },
    });
    fd = undefined; // The returned handle now owns the descriptor.
    return signer;
  } catch (error) {
    // One of two fixed texts leaves here, never a path or a cause. "Signer unavailable" comes from
    // `command` alone: a missing or untrusted CLI, or one that gave no answer. Everything else is a
    // refused key.
    const unavailable = error instanceof Error && error.message === "Signer unavailable";
    throw new Error(unavailable ? "Signer unavailable" : "Devnet signer refused");
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

export function loadDevnetSigner(path: string) {
  if (profile !== "devnet") throw new Error("Devnet profile required");
  return openSigner(path, APPROVED_DEVNET_ADDRESS, SOLANA_CLI_DIRECTORY);
}

// Test profile only: the same checks with stand-in binaries from `directory` and, when given, a
// stand-in for the approved address. Both are arguments, so no environment setting can select them,
// and `loadDevnetSigner` takes neither.
export function loadPathSignerForTest(path: string, directory: string, approved = APPROVED_DEVNET_ADDRESS) {
  if (profile !== "test") throw new Error("Test profile required");
  return openSigner(path, approved, directory);
}

export function generateTestSigner() {
  if (profile !== "test") throw new Error("Test profile required");
  const pair = generateKeyPairSync("ed25519");
  const publicKey = encodeBase58(Buffer.from(pair.publicKey.export({ format: "jwk" }).x!, "base64url"));
  return Object.freeze({ publicKey, sign(message: Uint8Array) { return sign(null, message, pair.privateKey); } });
}

/** Finalized reads from the one trusted devnet endpoint. */
export interface DevnetWalletReader extends GenesisProvider {
  /** A snapshot of slot `minimum` or later. */
  readWallet(address: string, minimum: number): Promise<WalletChain>;
  /** Whether a finalized block has this blockhash and it is still valid, and a finalized block height read after that. */
  readBlockhash(blockhash: string): Promise<WalletHeight & { readonly valid: boolean }>;
  /** What devnet charges for exactly this message: its network and priority fee together, read at slot `minimum` or later. */
  readFee(message: Uint8Array, minimum: number): Promise<bigint>;
  /** The evidence that settles one reservation. It repeats the query: an answer to another question is refused. */
  readOutcome(query: WalletQuery): Promise<WalletEvidence>;
}

// ---- The reader that openDevnetWallet always uses: read-only calls to the fixed endpoint. A reply that is not exactly as expected throws. ----
const DEVNET_ENDPOINT = "https://api.devnet.solana.com";
const unreadable = () => new Error("The devnet reply is missing, malformed or contradicts itself");
const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);
const isList = (value: unknown): value is unknown[] => Array.isArray(value);
type ReadMethod = "getGenesisHash" | "getEpochInfo" | "isBlockhashValid" | "getFeeForMessage" | "getSignatureStatuses" | "getBalance" | "getSignaturesForAddress" | "getTransaction";
async function ask(method: ReadMethod, params: unknown[] = []): Promise<unknown> {
  for (let attempt = 0; ; attempt++) {
    const response = await fetch(DEVNET_ENDPOINT, { method: "POST", redirect: "error", signal: AbortSignal.timeout(30_000),
      headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
    // Reads only: the public endpoint limits bursts, so a refused read waits and asks again.
    if (response.status === 429 && attempt < 3) { await delay(2000 * 2 ** attempt); continue; }
    const reply: unknown = response.ok ? await response.json() : null;
    if (!isRecord(reply) || reply.id !== 1 || reply.jsonrpc !== "2.0" || reply.error) throw unreadable();
    return reply.result;
  }
}
/** A value with the slot it was read at, never one before `minimum`. */
async function askAt(method: ReadMethod, params: unknown[], minimum = 0) {
  const found = await ask(method, params), slot = isRecord(found) && isRecord(found.context) ? found.context.slot : undefined;
  if (!isCount(slot) || slot < minimum) throw unreadable();
  return { value: (found as Record<string, unknown>).value, slot };
}
/** The error of a status, a listed row or a transaction: null for success. A missing one is never success. The older `status` must agree. */
function readError({ err, status }: Record<string, unknown>): unknown {
  if (err !== null && !isTransactionError(err) || status !== undefined && !isDeepStrictEqual(status, err === null ? { Ok: null } : { Err: err }))
    throw unreadable();
  return err;
}
/**
 * The wallet's lamports around one transaction. Every account must have one address and two balances: before and after it. Another
 * account, such as a faucet that funds the wallet, may hold more lamports than a JSON number states exactly. The wallet may not.
 * The message itself names its signers first, and the first of them pays. An account from a lookup table cannot sign, so it cannot be the payer.
 */
function readBalances(address: string, signers: number, message: unknown, meta: Record<string, unknown>) {
  const loaded = meta.loadedAddresses ?? { writable: [], readonly: [] }, { preBalances, postBalances } = meta;
  const lists = [isRecord(message) ? message.accountKeys : null, ...isRecord(loaded) ? [loaded.writable, loaded.readonly] : [null]];
  if (!lists.every(isList) || !isList(preBalances) || !isList(postBalances) || lists[0]!.length < signers) throw unreadable();
  const keys = lists.flat(), at = keys.indexOf(address), before = preBalances[at], after = postBalances[at];
  if (!keys.every((key, index) => publicAddress(key) && keys.indexOf(key) === index) || !isCount(before) || !isCount(after)
      || ![preBalances, postBalances].every(list => list.length === keys.length && list.every(one => Number.isInteger(one) && (one as number) >= 0)))
    throw unreadable();
  return { paid: lists[0]![0] === address, before: BigInt(before), after: BigInt(after) };
}
/** One finalized snapshot, the oldest transaction first. checkChain then follows the balances from zero. */
async function readWallet(address: string, minimum: number): Promise<WalletChain> {
  const commitment = "finalized";
  const { value: balance, slot } = await askAt("getBalance", [address, { commitment, minContextSlot: minimum }], minimum);
  const listed = await ask("getSignaturesForAddress", [address, { commitment, limit: 1000, minContextSlot: slot }]);
  // A list of 1,000 may be cut off.
  if (!isCount(balance) || !isList(listed) || listed.length >= 1000) throw unreadable();
  const history: WalletTransaction[] = [];
  for (const row of listed.reverse()) { // The RPC lists the newest first.
    if (!isRecord(row) || row.confirmationStatus !== commitment || typeof row.signature !== "string" || !isCount(row.slot)) throw unreadable();
    const { signature, slot: landed } = row, err = readError(row);
    const found = await ask("getTransaction", [signature, { commitment, encoding: "json", maxSupportedTransactionVersion: 0 }]);
    if (!isRecord(found) || found.slot !== landed || !isRecord(found.transaction) || !isRecord(found.meta)) throw unreadable();
    const { transaction: { signatures, message }, meta } = found;
    if (!isList(signatures) || signatures[0] !== signature || !isDeepStrictEqual(readError(meta), err)) throw unreadable();
    history.push({ signature, slot: landed, err, ...readBalances(address, signatures.length, message, meta) });
  }
  return { slot, balance: BigInt(balance), history };
}
async function readHeight(minimum: number): Promise<WalletHeight> {
  const found = await ask("getEpochInfo", [{ commitment: "finalized", minContextSlot: minimum }]);
  if (!isRecord(found)) throw unreadable();
  const { blockHeight, absoluteSlot: slot } = found;
  if (!isCount(blockHeight) || !isCount(slot) || slot < minimum || blockHeight > slot) throw unreadable();
  return { blockHeight, slot };
}
/** Takes no setting and no argument that names another endpoint. Every method only reads public data. */
export const devnetWalletReader: DevnetWalletReader = Object.freeze({
  getGenesisHash: () => ask("getGenesisHash") as Promise<string>, // requireCluster compares it.
  readWallet,
  /** The height comes second. The blockhash was valid in a finalized block. So its own block is no later than this height. */
  async readBlockhash(blockhash: string) {
    const { value: valid, slot } = await askAt("isBlockhashValid", [blockhash, { commitment: "finalized" }]);
    if (typeof valid !== "boolean") throw unreadable();
    return { valid, ...await readHeight(slot) };
  },
  /** Null means that the finalized block does not know the blockhash. Then the fee is unknown, and never zero. */
  async readFee(message: Uint8Array, minimum: number) {
    const { value } = await askAt("getFeeForMessage", [Buffer.from(message).toString("base64"), { commitment: "finalized", minContextSlot: minimum }], minimum);
    if (!isCount(value)) throw unreadable();
    return BigInt(value);
  },
  /** The height comes first. A transaction that is past its limit by then, and absent from the later reads, can no longer land. */
  async readOutcome({ reservation, wallet, message, signature }: WalletQuery) {
    const { blockHeight, slot } = await readHeight(0);
    let read: Pick<WalletEvidence, "status" | "statusSlot"> = {};
    if (signature !== null) {
      const { value, slot: statusSlot } = await askAt("getSignatureStatuses", [[signature], { searchTransactionHistory: true }], slot);
      // One signature was asked for, so the answer has one entry. Only a null there says that the signature has no status.
      if (!isList(value) || value.length !== 1) throw unreadable();
      const [entry] = value;
      if (entry === null) read = { status: null, statusSlot };
      else if (isRecord(entry) && isCount(entry.slot) && typeof entry.confirmationStatus === "string" && (entry.confirmations === null || isCount(entry.confirmations)))
        read = { status: { slot: entry.slot, confirmations: entry.confirmations, confirmationStatus: entry.confirmationStatus, err: readError(entry) }, statusSlot };
      else throw unreadable();
    }
    return { reservation, wallet, message, signature, blockHeight, slot, ...read, chain: await readWallet(wallet, slot) };
  },
});

/** `reservation` is the identifier of the open reservation, or null when none is open. */
export interface WalletSpending {
  readonly funded: boolean; readonly spent: bigint; readonly transactions: number; readonly pending: boolean; readonly reservation: string | null;
}
/** A disposable wallet named by the owner-approved plan. Only this module can make one. It holds no key. */
export interface BoundDevnetWallet {
  readonly address: string;
  /** What was checked together when the wallet was opened: one finalized snapshot, and the budget that it was checked against. */
  readonly opened: { readonly balance: bigint; readonly slot: number; readonly budget: WalletSpending };
  /** Refuses once the stored budget differs from the one of `opened`. It compares the number of records and the last seal. */
  requireUnchanged(): void;
  /** The budget as it is stored now. Never combine it with the balance of `opened`. */
  budget(): WalletSpending;
  /**
   * Stores this exact message's worst case before anything signs it, and returns its identifier. One is open at a time.
   * The network and priority fee must together be what the wallet's own reader quotes for the message.
   */
  reserve(message: Uint8Array, debit: WalletDebit): Promise<string>;
  /** Call it right before the key is used. Refuses unless both places of the budget still hold this open, unsigned reservation of the message. */
  requireReserved(reservation: string, message: Uint8Array): void;
  /** Stores the verified signature, so that the transaction can be found in finalized history. */
  signed(reservation: string, message: Uint8Array, signature: Uint8Array): void;
  /** Reads finalized evidence for the open reservation. Stores the outcome it proves, and returns it. It frees no budget. */
  settle(reservation: string): Promise<WalletOutcome>;
}
const issued = new WeakSet<object>();
export const isBoundDevnetWallet = (value: unknown): value is BoundDevnetWallet =>
  typeof value === "object" && value !== null && issued.has(value);

// The owner's approval is one reviewed line of the rehearsal script. It is read here, never passed in.
// Importing the script would wait on itself while the script runs.
function approvedPlan(): string | null {
  const script = readFileSync(new URL("../../../../scripts/frontier/devnet-e2e-rehearsal.mjs", import.meta.url), "utf8");
  const found = [...script.matchAll(/^export const APPROVED_PLAN_SHA256 = (?:null|"([0-9a-f]{64})");$/gm)];
  return found.length === 1 ? found[0]![1] ?? null : null;
}

/**
 * Where the latest state of each budget is kept: outside the home directory that holds the budget, so that an old copy of that
 * directory never brings back both. Root makes it once, and nothing here does (docs/frontier/devnet-signer.md).
 */
const LATEST_STATES = "/var/lib/bark-devnet-wallets";

async function openWallet(planFile: Uint8Array, path: string, reader: DevnetWalletReader, directory: string,
  approved: string | null, budgets: string, states: string): Promise<BoundDevnetWallet> {
  const plan = readWalletPlan(planFile), { address, limits } = plan;
  if (approved === null || plan.sha256 !== approved) throw walletRefusal("The wallet plan is not the one the owner approved");
  if (address === null || address === APPROVED_DEVNET_ADDRESS || !Array.isArray(denied) || !denied.every(publicAddress)
      || denied.includes(address)) throw walletRefusal("The wallet plan names no wallet, or one that is denied");
  if (!outside(states, dirname(budgets)) || !outside(states) || !trusted(states, true) || !ownedWith(0o700, lstatSync(states)))
    throw walletRefusal("The directory for the latest state of the budget is missing, not private or inside the home directory; nothing may be signed");
  await requireCluster(reader, "devnet");
  openSigner(path, address, directory, true).close();

  // Keyed to the wallet alone: no run id, plan, process or key path leads to another budget.
  const store = join(budgets, address), latest = join(states, address + ".json");
  const file = (index: number) => join(store, String(index).padStart(3, "0") + ".json");
  let budget = NO_BUDGET;
  const absent = (path: string) => lstatSync(path, { throwIfNoEntry: false }) === undefined;
  // Every use starts here. No budget is accepted only while `opening` a wallet that neither place knows.
  const load = (opening = false) => {
    let texts, last;
    try {
      if (!outside(store)) throw new Error();
      if (opening && absent(store) && absent(latest)) return;
      texts = readdirSync(store).sort().map((name, index) => {
        if (join(store, name) !== file(index) || !trusted(file(index))) throw new Error();
        return readFileSync(file(index), "utf8");
      });
      if (!trusted(latest)) throw new Error();
      last = readFileSync(latest, "utf8");
    } catch { throw walletRefusal("The wallet budget is missing, corrupt or not private; nothing may be signed"); }
    let found = NO_BUDGET, continued = budget.records === 0;
    for (const text of texts) {
      found = addRecord(found, plan, text);
      if (found.records === budget.records) continued = found.seal === budget.seal;
    }
    // This also refuses while another process is between its two writes. After a crash there it refuses for good.
    // An open wallet remembers the last record that it saw. So it also notices old copies of both places, longer again or not.
    if (found.records === 0 || !continued || last !== latestRecord(address, found))
      throw walletRefusal("The wallet budget and the record of its latest state disagree: a record is lost or half written; nothing may be signed");
    budget = found;
  };
  const sync = (path: string, flags: "wx" | "r", text?: string) => {
    const fd = openSync(path, flags, 0o600);
    try { if (text !== undefined) writeFileSync(fd, text); fsyncSync(fd); } finally { closeSync(fd); }
  };
  const append = (record: object) => {
    const text = sealRecord(budget.seal, record);
    const next = addRecord(budget, plan, text);
    try {
      if (budget.records === 0) {
        mkdirSync(budgets, { recursive: true, mode: 0o700 });
        mkdirSync(store, { mode: 0o700 });
        sync(budgets, "r");
      }
      // The exclusive create admits one writer per record. Both places are synced before anything can be signed.
      sync(file(budget.records), "wx", text);
      sync(store, "r");
      sync(latest + ".next", "wx", latestRecord(address, next));
      renameSync(latest + ".next", latest);
      sync(states, "r");
    } catch { throw walletRefusal("The wallet budget could not be recorded, or another process is using it; nothing may be signed"); }
    budget = next;
  };
  // The endpoint must be devnet before and after each read. Its error can hold an endpoint credential and is dropped.
  const observe = async <T>(read: () => Promise<T>, refusal: string): Promise<T> => {
    await requireCluster(reader, "devnet");
    let found;
    try { found = await read(); } catch { throw walletRefusal(refusal); }
    await requireCluster(reader, "devnet");
    return found;
  };
  /** Checks a snapshot, and stores it when it shows anything new. So what was once seen as finalized holds for every later answer and process. */
  const keep = (chain: WalletChain) => {
    const { funding } = checkChain(limits, budget, chain);
    if (budget.records === 0) append({ kind: "opened", address, plan: plan.sha256, chain: storeChain(chain) });
    else if (budget.funding === null && funding !== null) append({ kind: "funded", chain: storeChain(chain) });
    else if (hasNews(budget, chain)) append({ kind: "observed", chain: storeChain(chain) });
  };
  const refresh = async (minimum: number, opening = false): Promise<WalletChain> => {
    const chain = readChain(await observe(async () => storeChain(await reader.readWallet(address, minimum)), "The finalized wallet history is unavailable"));
    load(opening);
    if (chain.slot < minimum) throw walletRefusal("The finalized history is older than the block height");
    keep(chain);
    return chain;
  };
  const spending = (): WalletSpending => Object.freeze({ funded: budget.funding !== null, spent: spentBy(budget), transactions: budget.reserved.length,
    pending: isPending(budget), reservation: isPending(budget) ? budget.reserved.at(-1)!.id : null });
  const { slot, balance } = await refresh(0, true), { records, seal } = budget;
  const opened = Object.freeze({ balance, slot, budget: spending() });
  /** The open reservation in the budget as it is stored now, if it is the one that the caller means. */
  const openReservation = (reservation: string) => {
    load();
    const last = budget.reserved.at(-1);
    if (last === undefined || !isPending(budget) || last.id !== reservation)
      throw walletRefusal("This names no open reservation. An outcome is never taken from the caller; nothing was recorded");
    return last;
  };

  const wallet: BoundDevnetWallet = Object.freeze({
    address,
    opened,
    requireUnchanged() {
      load();
      if (budget.records !== records || budget.seal !== seal)
        throw walletRefusal("The wallet budget changed after the wallet was opened, so the balance checked then no longer belongs to it");
    },
    budget() {
      load();
      return spending();
    },
    async reserve(message: Uint8Array, debit: WalletDebit) {
      const exact = new Uint8Array(message);
      const costs = { amount: debit.amount, networkFee: debit.networkFee, priorityFee: debit.priorityFee, tip: debit.tip, rent: debit.rent };
      // The fee payer is the first account key of a legacy or v0 message. The blockhash follows the last account key.
      const keys = exact[0] === 0x80 ? 5 : 4, count = exact[keys - 1]!, end = keys + count * 32 + 32;
      if (encodeBase58(exact.subarray(keys, keys + 32)) !== address) throw walletRefusal("The message has another fee payer");
      if (count > 127 || end > exact.length) throw walletRefusal("The message has no readable blockhash");
      const { valid, blockHeight, slot } = await observe(() => reader.readBlockhash(encodeBase58(exact.subarray(end - 32, end))), "The blockhash could not be checked");
      if (valid !== true || !isCount(blockHeight) || !isCount(slot)) throw walletRefusal("The blockhash is not finalized and valid, so the message has no known last block height");
      const quoted = await observe(() => reader.readFee(exact.slice(), slot), "The fee of the message could not be read");
      const chain = await refresh(slot);
      if (!continues(budget, { blockHeight, slot }, chain)) throw walletRefusal("The block height is impossible for its slot, or contradicts an earlier one");
      if (budget.funding === null) throw walletRefusal("The wallet is not funded yet");
      if (isPending(budget)) throw walletRefusal("Outcome unknown. Don't retry. The last reservation has no proven outcome");
      admitDebit(limits, { balance: chain.balance, spent: spentBy(budget), transactions: BigInt(budget.reserved.length) }, costs);
      if (quoted !== costs.networkFee + costs.priorityFee) throw walletRefusal("The network and priority fee are not what devnet quotes for this message");
      append({ kind: "reserved", message: createHash("sha256").update(exact).digest("hex"), blockHeight, slot,
        ...Object.fromEntries(Object.entries(costs).map(([name, cost]) => [name, String(cost)])), chain: storeChain(chain) });
      return budget.reserved.at(-1)!.id;
    },
    requireReserved(reservation: string, message: Uint8Array) {
      const open = openReservation(reservation);
      if (open.signature !== null || createHash("sha256").update(message).digest("hex") !== open.message)
        throw walletRefusal("The open reservation is for another message, or it was signed already");
    },
    signed(reservation: string, message: Uint8Array, signature: Uint8Array) {
      if (createHash("sha256").update(message).digest("hex") !== openReservation(reservation).message || !verified(address, message, signature))
        throw walletRefusal("The signature is not this wallet's for the reserved message");
      append({ kind: "signed", signature: encodeBase58(signature) });
    },
    async settle(reservation: string) {
      const { message, signature } = openReservation(reservation);
      const proof = await observe(async () => storeProof(await reader.readOutcome({ reservation, wallet: address, message, signature })),
        "Outcome unknown. Don't retry. The finalized evidence is unavailable");
      openReservation(reservation); // Another process may have signed or settled during the read. What is stored now decides.
      const evidence = readProof(proof);
      let outcome;
      try { outcome = proveOutcome(plan, budget, evidence); } catch (error) {
        // It proves no outcome. But a finalized transaction that it shows may not disappear from the next answer.
        try { if (evidence.wallet === address) keep(evidence.chain); } catch { /* The snapshot was refused itself, or could not be stored. The outcome stays unknown in both cases. */ }
        throw error;
      }
      append({ kind: "settled", outcome, proof });
      return outcome;
    },
  });
  issued.add(wallet);
  return wallet;
}

/**
 * Opens the wallet that the approved plan names. Nothing in the arguments or the environment can name another.
 * It believes only its own reader. A caller that passes one is refused, so it cannot take its own reader for the one in use.
 */
export async function openDevnetWallet(planFile: Uint8Array, path: string, ...others: never[]) {
  if (profile !== "devnet") throw new Error("Devnet profile required");
  if (others.length > 0) throw walletRefusal("The wallet reads finalized evidence itself. Another reader is not accepted");
  return openWallet(planFile, path, devnetWalletReader, SOLANA_CLI_DIRECTORY, approvedPlan(), join(userInfo().homedir, ".bark-devnet-wallets"), LATEST_STATES);
}

/** Test profile only: the same checks with stand-in binaries, a stand-in approval and other directories for the budget. */
export async function openDevnetWalletForTest(...args: Parameters<typeof openWallet>) {
  if (profile !== "test") throw new Error("Test profile required");
  return openWallet(...args);
}
