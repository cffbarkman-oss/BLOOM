import { generateKeyPairSync, sign } from "node:crypto";
import { spawnSync } from "node:child_process";
import { closeSync, constants, fstatSync, openSync, readFileSync, realpathSync } from "node:fs";
import { isAbsolute, relative, sep } from "node:path";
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
function command(binary: string, args: string[], fd: number): string {
  const result = spawnSync(binary, args, { stdio: ["ignore", "pipe", "ignore", fd],
    env: { PATH: process.env.PATH, HOME: process.env.HOME }, maxBuffer: 256, timeout: 5000, encoding: "utf8" });
  if (result.status !== 0 || result.error) throw new Error("Signer unavailable");
  return result.stdout.trim();
}
function publicAddress(value: unknown): value is string {
  return typeof value === "string" && value.length <= 44 && isBase58(value) && decodeBase58(value).length === 32;
}

export function loadDevnetSigner(path: string) {
  if (profile !== "devnet") throw new Error("Devnet profile required");
  let fd: number | undefined;
  try {
    if (!isAbsolute(path) || path !== process.env.BARK_DEVNET_KEYPAIR || !outside(path)) throw new Error();
    fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.nlink !== 1 || !outside(realpathSync("/proc/self/fd/" + fd))) throw new Error();
    const descriptor = "/proc/self/fd/3";
    const publicKey = command("solana-keygen", ["pubkey", descriptor], fd);
    if (!publicAddress(publicKey) || !Array.isArray(denied) || !denied.every(publicAddress)
        || denied.includes(publicKey)) throw new Error();
    let handle: number | undefined = fd;
    const signer = Object.freeze({
      publicKey,
      // Solana's off-chain domain prefix prevents this operation from signing a transaction.
      signOffchainMessage(message: string) {
        if (handle === undefined || command("solana-keygen", ["pubkey", descriptor], handle) !== publicKey)
          throw new Error("Signer unavailable");
        const output = command("solana", ["--url", "devnet", "--keypair", descriptor,
          "sign-offchain-message", "--", message], handle);
        if (output.length > 88 || !isBase58(output) || decodeBase58(output).length !== 64)
          throw new Error("Signer unavailable");
        return decodeBase58(output);
      },
      close() {
        if (handle !== undefined) closeSync(handle);
        handle = undefined;
      },
    });
    fd = undefined; // The returned handle now owns the descriptor.
    return signer;
  } catch {
    throw new Error("Devnet signer refused");
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

export function generateTestSigner() {
  if (profile !== "test") throw new Error("Test profile required");
  const pair = generateKeyPairSync("ed25519");
  const publicKey = encodeBase58(Buffer.from(pair.publicKey.export({ format: "jwk" }).x!, "base64url"));
  return Object.freeze({ publicKey, sign(message: Uint8Array) { return sign(null, message, pair.privateKey); } });
}
