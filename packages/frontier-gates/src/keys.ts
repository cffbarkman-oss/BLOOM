import { createPublicKey, generateKeyPairSync, sign, verify } from "node:crypto";
import { spawnSync } from "node:child_process";
import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { decodeBase58, encodeBase58, isBase58 } from "@bark/solana";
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

function openSigner(path: string, approved: string, directory: string) {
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
