import { createHash, createPublicKey, generateKeyPairSync, sign, verify } from "node:crypto";
import { spawnSync } from "node:child_process";
import { closeSync, constants, fstatSync, fsyncSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, realpathSync,
  renameSync, writeFileSync } from "node:fs";
import { userInfo } from "node:os";
import { dirname, isAbsolute, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { decodeBase58, encodeBase58, isBase58 } from "@bark/solana";
import { requireCluster, type GenesisProvider } from "./cluster.js";
import { addRecord, admitDebit, checkChain, isCount, isPending, latestRecord, NO_BUDGET, proveOutcome, readProof, readWalletPlan,
  sealRecord, spentBy, storeProof, walletRefusal, type WalletChain, type WalletDebit, type WalletEvidence, type WalletOutcome,
  type WalletQuery } from "./devnet-wallet-binding.js";
import { profile } from "./profile.js";

const repo = realpathSync(fileURLToPath(new URL("../../../../", import.meta.url)));
const denied: unknown = JSON.parse(readFileSync(new URL("../../../../docs/frontier/denied-public-keys.json",
  import.meta.url), "utf8"));
function outside(path: string) {
  const name = relative(repo, path);
  return name === ".." || name.startsWith(".." + sep);
}
// The binary is a regular file reached through no symlink. It and every directory above it are
// owned by root or by this user, and none is group- or world-writable. The one exception is a
// sticky directory (such as /tmp) above the binary's own directory: only an entry's owner can
// replace it there, and that owner is checked too.
function trusted(binary: string): boolean {
  try {
    if (!isAbsolute(binary) || realpathSync(binary) !== binary) return false;
    const user = process.getuid!();
    for (let at = binary, depth = 0; ; at = dirname(at), depth++) {
      const stat = lstatSync(at);
      if (depth === 0 ? !stat.isFile() : !stat.isDirectory()) return false;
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
  readWallet(address: string): Promise<WalletChain>;
  /** Whether a finalized block has this blockhash and it is still valid, and a finalized block height read after that. */
  readBlockhash(blockhash: string): Promise<{ readonly valid: boolean; readonly blockHeight: number }>;
  /** The evidence that settles one reservation. It repeats the query: an answer to another question is refused. */
  readOutcome(query: WalletQuery): Promise<WalletEvidence>;
}
// Solana accepts a blockhash for 150 blocks. Its block is no later than the finalized height read at the reservation.
// So this height plus 150 is never below the real limit. The value of a durable nonce is not a valid blockhash and is refused.
const BLOCKHASH_BLOCKS = 150;

/** A disposable wallet named by the owner-approved plan. Only this module can make one. It holds no key. */
export interface BoundDevnetWallet {
  readonly address: string;
  /** The finalized snapshot that was checked when the wallet was opened. */
  readonly opened: { readonly balance: bigint; readonly slot: number };
  /** `reservation` is the identifier of the open reservation, or null when none is open. */
  budget(): { readonly funded: boolean; readonly spent: bigint; readonly transactions: number; readonly pending: boolean;
    readonly reservation: string | null };
  /** Stores this exact message's worst case before anything signs it, and returns its identifier. One is open at a time. */
  reserve(message: Uint8Array, debit: WalletDebit): Promise<string>;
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

async function openWallet(planFile: Uint8Array, path: string, reader: DevnetWalletReader, directory: string,
  approved: string | null, budgets: string): Promise<BoundDevnetWallet> {
  const plan = readWalletPlan(planFile), { address, limits } = plan;
  if (approved === null || plan.sha256 !== approved) throw walletRefusal("The wallet plan is not the one the owner approved");
  if (address === null || address === APPROVED_DEVNET_ADDRESS || !Array.isArray(denied) || !denied.every(publicAddress)
      || denied.includes(address)) throw walletRefusal("The wallet plan names no wallet, or one that is denied");
  await requireCluster(reader, "devnet");
  openSigner(path, address, directory, true).close();

  // Keyed to the wallet alone: no run id, plan, process or key path leads to another budget.
  const store = join(budgets, address), latest = join(budgets + "-latest", address + ".json");
  const file = (index: number) => join(store, String(index).padStart(3, "0") + ".json");
  let budget = NO_BUDGET;
  const absent = (path: string) => lstatSync(path, { throwIfNoEntry: false }) === undefined;
  // Every use starts here. No budget is accepted only while `opening` a wallet that neither place knows.
  const load = (opening = false) => {
    let texts, last;
    try {
      if (!outside(store) || !outside(latest)) throw new Error();
      if (opening && absent(store) && absent(latest)) return;
      texts = readdirSync(store).sort().map((name, index) => {
        if (join(store, name) !== file(index) || !trusted(file(index))) throw new Error();
        return readFileSync(file(index), "utf8");
      });
      if (!trusted(latest)) throw new Error();
      last = readFileSync(latest, "utf8");
    } catch { throw walletRefusal("The wallet budget is missing, corrupt or not private; nothing may be signed"); }
    let found = NO_BUDGET;
    for (const text of texts) found = addRecord(found, plan, text);
    // This also refuses while another process is between its two writes. After a crash there it refuses for good.
    // An open wallet remembers how long its budget was. So it also notices old copies of both places.
    if (found.records === 0 || found.records < budget.records || last !== latestRecord(address, found))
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
        for (const root of [budgets, dirname(latest)]) mkdirSync(root, { recursive: true, mode: 0o700 });
        mkdirSync(store, { mode: 0o700 });
        sync(budgets, "r");
      }
      // The exclusive create admits one writer per record. Both places are synced before anything can be signed.
      sync(file(budget.records), "wx", text);
      sync(store, "r");
      sync(latest + ".next", "wx", latestRecord(address, next));
      renameSync(latest + ".next", latest);
      sync(dirname(latest), "r");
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
  const refresh = async (opening = false) => {
    const chain = await observe(() => reader.readWallet(address), "The finalized wallet history is unavailable");
    load(opening);
    const { slot, balance, funding } = checkChain(limits, budget, chain);
    if (budget.records === 0) append({ kind: "opened", address, plan: plan.sha256 });
    else if (budget.funding === null && funding !== null) append({ kind: "funded", signature: funding });
    return Object.freeze({ slot, balance });
  };
  const opened = await refresh(true);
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
    budget() {
      load();
      return { funded: budget.funding !== null, spent: spentBy(budget), transactions: budget.reserved.length, pending: isPending(budget),
        reservation: isPending(budget) ? budget.reserved.at(-1)!.id : null };
    },
    async reserve(message: Uint8Array, debit: WalletDebit) {
      const exact = new Uint8Array(message);
      const costs = { amount: debit.amount, networkFee: debit.networkFee, priorityFee: debit.priorityFee, tip: debit.tip, rent: debit.rent };
      // The fee payer is the first account key of a legacy or v0 message. The blockhash follows the last account key.
      const keys = exact[0] === 0x80 ? 5 : 4, count = exact[keys - 1]!, end = keys + count * 32 + 32;
      if (encodeBase58(exact.subarray(keys, keys + 32)) !== address) throw walletRefusal("The message has another fee payer");
      if (count > 127 || end > exact.length) throw walletRefusal("The message has no readable blockhash");
      const { valid, blockHeight } = await observe(() => reader.readBlockhash(encodeBase58(exact.subarray(end - 32, end))), "The blockhash could not be checked");
      if (valid !== true || !isCount(blockHeight)) throw walletRefusal("The blockhash is not finalized and valid, so the message has no known last block height");
      const { balance } = await refresh();
      if (budget.funding === null) throw walletRefusal("The wallet is not funded yet");
      if (isPending(budget)) throw walletRefusal("Outcome unknown. Don't retry. The last reservation has no proven outcome");
      admitDebit(limits, { balance, spent: spentBy(budget), transactions: BigInt(budget.reserved.length) }, costs);
      append({ kind: "reserved", message: createHash("sha256").update(exact).digest("hex"), lastBlockHeight: blockHeight + BLOCKHASH_BLOCKS,
        ...Object.fromEntries(Object.entries(costs).map(([name, cost]) => [name, String(cost)])) });
      return budget.reserved.at(-1)!.id;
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
      append({ kind: "settled", outcome: proveOutcome(plan, budget, readProof(proof)), proof });
      return budget.reserved.at(-1)!.outcome!;
    },
  });
  issued.add(wallet);
  return wallet;
}

/** Opens the wallet that the approved plan names. Nothing in the arguments or the environment can name another. */
export async function openDevnetWallet(planFile: Uint8Array, path: string, reader: DevnetWalletReader) {
  if (profile !== "devnet") throw new Error("Devnet profile required");
  return openWallet(planFile, path, reader, SOLANA_CLI_DIRECTORY, approvedPlan(), join(userInfo().homedir, ".bark-devnet-wallets"));
}

/** Test profile only: the same checks with stand-in binaries, a stand-in approval and another budget directory. */
export async function openDevnetWalletForTest(...args: Parameters<typeof openWallet>) {
  if (profile !== "test") throw new Error("Test profile required");
  return openWallet(...args);
}
