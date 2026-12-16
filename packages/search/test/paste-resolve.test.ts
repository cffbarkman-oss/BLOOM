import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  MAX_PASTE_LENGTH, PASTE_HOSTS, isMintAddress, resolvePaste,
  type PasteRefusal, type PasteResolution, type PasteSource,
} from "../src/paste-resolve.js";

// Test-side base58 encoder (independent of the module's 32-byte check).
const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
function toBase58(bytes: Uint8Array): string {
  let zeros = 0;
  while (zeros < bytes.length && bytes[zeros] === 0) zeros += 1;
  let value = 0n;
  for (const byte of bytes) value = (value << 8n) | BigInt(byte);
  let out = "";
  while (value > 0n) {
    out = ALPHABET[Number(value % 58n)] + out;
    value /= 58n;
  }
  return "1".repeat(zeros) + out;
}

// Deterministic xorshift byte stream, so every run sees the same inputs.
function seededBytes(seed: number, length: number): Uint8Array {
  let x = seed >>> 0 || 1;
  const out = new Uint8Array(length);
  for (let i = 0; i < length; i += 1) {
    x ^= x << 13; x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5; x >>>= 0;
    out[i] = x & 0xff;
  }
  return out;
}

const WSOL = "So11111111111111111111111111111111111111112";
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const mintA = toBase58(seededBytes(7, 32));
const mintB = toBase58(seededBytes(11, 32));
const pairC = toBase58(seededBytes(13, 32));

const mint = (value: string, source: PasteSource): PasteResolution => ({ kind: "mint", mint: value, source });
const refused = (reason: PasteRefusal, source?: PasteSource): PasteResolution =>
  source === undefined ? { kind: "not-recognised", reason } : { kind: "not-recognised", reason, source };

describe("paste-resolve", () => {
  test("isMintAddress accepts exactly 32-byte base58 values", () => {
    for (let seed = 1; seed <= 400; seed += 1) {
      const bytes = seededBytes(seed, 32);
      if (seed % 5 === 0) bytes[0] = 0;
      if (seed % 25 === 0) bytes[1] = 0;
      assert.equal(isMintAddress(toBase58(bytes)), true, "seed " + seed);
      assert.equal(isMintAddress(toBase58(seededBytes(seed, 31))), false, "31 bytes, seed " + seed);
      assert.equal(isMintAddress(toBase58(seededBytes(seed, 33))), false, "33 bytes, seed " + seed);
    }
    assert.equal(isMintAddress("1".repeat(32)), true);
    assert.equal(isMintAddress(toBase58(new Uint8Array(32).fill(255))), true);
    assert.equal(isMintAddress(WSOL), true);
    assert.equal(isMintAddress(USDC), true);
    for (const bad of ["", "1".repeat(31), "1".repeat(33), mintA.slice(0, -1) + "0", mintA.slice(0, -1) + "O",
      mintA.slice(0, -1) + "I", mintA.slice(0, -1) + "l", mintA + "1", " " + mintA, "0x" + "ab".repeat(20)]) {
      assert.equal(isMintAddress(bad), false, JSON.stringify(bad));
    }
  });

  test("bare mints resolve as raw input", () => {
    assert.deepEqual(resolvePaste(mintA), mint(mintA, "raw"));
    assert.deepEqual(resolvePaste("  " + USDC + "\n"), mint(USDC, "raw"));
  });

  test("pump.fun coin links resolve to the mint", () => {
    for (const link of [
      "https://pump.fun/coin/" + mintA,
      "https://pump.fun/coin/" + mintA + "/",
      "https://www.pump.fun/coin/" + mintA + "?include-nsfw=true&ref=abc#chat",
      "HTTPS://PUMP.FUN/Coin/" + mintA,
      "http://pump.fun/coin/" + mintA,
      "pump.fun/coin/" + mintA,
      "https://pump.fun/" + mintA,
    ]) {
      assert.deepEqual(resolvePaste(link), mint(mintA, "pump.fun"), link);
    }
  });

  test("dexscreener links resolve as pair-or-mint", () => {
    const expected: PasteResolution = { kind: "pair-or-mint", address: pairC, source: "dexscreener" };
    assert.deepEqual(resolvePaste("https://dexscreener.com/solana/" + pairC), expected);
    assert.deepEqual(resolvePaste("https://www.dexscreener.com/solana/" + pairC + "?maker=x&utm_source=share"), expected);
    assert.deepEqual(resolvePaste("dexscreener.com/SOLANA/" + pairC), expected);
    assert.deepEqual(resolvePaste("https://dexscreener.com/base/" + pairC), refused("unsupported-path", "dexscreener"));
    assert.deepEqual(resolvePaste("https://dexscreener.com/solana"), refused("unsupported-path", "dexscreener"));
    assert.deepEqual(resolvePaste("https://dexscreener.com/solana/0x" + "ab".repeat(20)), refused("invalid-address", "dexscreener"));
  });

  test("birdeye token links resolve and check the chain parameter", () => {
    assert.deepEqual(resolvePaste("https://birdeye.so/token/" + mintA + "?chain=solana"), mint(mintA, "birdeye"));
    assert.deepEqual(resolvePaste("https://birdeye.so/token/" + mintA), mint(mintA, "birdeye"));
    assert.deepEqual(resolvePaste("https://www.birdeye.so/solana/token/" + mintA), mint(mintA, "birdeye"));
    assert.deepEqual(resolvePaste("https://birdeye.so/token/" + mintA + "?chain=Solana&utm=x"), mint(mintA, "birdeye"));
    assert.deepEqual(resolvePaste("https://birdeye.so/token/" + mintA + "?chain=bsc"), refused("unsupported-chain", "birdeye"));
    assert.deepEqual(resolvePaste("https://birdeye.so/token/" + mintA + "?chain=solana&chain=base"), refused("ambiguous", "birdeye"));
    assert.deepEqual(resolvePaste("https://birdeye.so/pair/" + mintA), refused("unsupported-path", "birdeye"));
  });

  test("jupiter token and swap links resolve to the looked-up token", () => {
    assert.deepEqual(resolvePaste("https://jup.ag/tokens/" + mintA), mint(mintA, "jupiter"));
    assert.deepEqual(resolvePaste("https://jup.ag/swap/SOL-" + mintA), mint(mintA, "jupiter"));
    assert.deepEqual(resolvePaste("https://jup.ag/swap/" + mintA + "-SOL"), mint(mintA, "jupiter"));
    assert.deepEqual(resolvePaste("https://jup.ag/swap/" + USDC + "-" + mintA), mint(mintA, "jupiter"));
    assert.deepEqual(resolvePaste("https://jup.ag/swap/" + mintA + "-" + USDC), mint(mintA, "jupiter"));
    assert.deepEqual(resolvePaste("https://jup.ag/swap/" + mintA + "-" + mintB), mint(mintB, "jupiter"));
    assert.deepEqual(resolvePaste("https://jup.ag/swap/" + WSOL + "-" + USDC), mint(USDC, "jupiter"));
    assert.deepEqual(resolvePaste("https://jup.ag/?sell=" + WSOL + "&buy=" + mintA), mint(mintA, "jupiter"));
    assert.deepEqual(resolvePaste("https://jup.ag/swap?sell=" + mintA + "&buy=" + WSOL), mint(mintA, "jupiter"));
    assert.deepEqual(resolvePaste("https://jup.ag/swap?buy=" + mintB), mint(mintB, "jupiter"));
    assert.deepEqual(resolvePaste("https://jup.ag/swap/SOL-USDC"), refused("invalid-address", "jupiter"));
    assert.deepEqual(resolvePaste("https://jup.ag/swap/" + mintA), refused("invalid-address", "jupiter"));
    assert.deepEqual(resolvePaste("https://jup.ag/swap/SOL-" + mintA + "-x"), refused("invalid-address", "jupiter"));
    assert.deepEqual(resolvePaste("https://jup.ag/"), refused("unsupported-path", "jupiter"));
    assert.deepEqual(resolvePaste("https://jup.ag/?buy=" + mintA + "&buy=" + mintB), refused("ambiguous", "jupiter"));
    assert.deepEqual(resolvePaste("https://jup.ag/perps/" + mintA), refused("unsupported-path", "jupiter"));
  });

  test("lookalike and look-through hosts are not recognised", () => {
    for (const link of [
      "https://pump.fun.evil.example/coin/" + mintA,
      "https://evilpump.fun/coin/" + mintA,
      "https://pump-fun.com/coin/" + mintA,
      "https://app.pump.fun/coin/" + mintA,
      "https://pump.fun./coin/" + mintA,
      "https://" + new URL("https://pуmp.fun").hostname + "/coin/" + mintA,
      "https://pуmp.fun/coin/" + mintA,
      "https://dexscreener.co/solana/" + pairC,
      "https://evil.example/https://pump.fun/coin/" + mintA,
      "https://evil.example/?u=pump.fun/coin/" + mintA,
      "https://evil.example\\@pump.fun/coin/" + mintA,
      "https://birdeye.so.example/token/" + mintA,
      "https://jup.ag.example/tokens/" + mintA,
    ]) {
      assert.deepEqual(resolvePaste(link), refused("unsupported-host"), link);
    }
  });

  test("credentials, ports and other schemes are refused", () => {
    assert.deepEqual(resolvePaste("https://pump.fun@evil.example/coin/" + mintA), refused("credentials"));
    assert.deepEqual(resolvePaste("https://user@pump.fun/coin/" + mintA), refused("credentials"));
    assert.deepEqual(resolvePaste("https://pump.fun:8443/coin/" + mintA), refused("port"));
    assert.deepEqual(resolvePaste("pump.fun:8443/coin/" + mintA), refused("port"));
    assert.deepEqual(resolvePaste("javascript:alert(1)//pump.fun/coin/" + mintA), refused("unsupported-scheme"));
    assert.deepEqual(resolvePaste("solana:" + mintA), refused("unsupported-scheme"));
    assert.deepEqual(resolvePaste("ftp://pump.fun/coin/" + mintA), refused("unsupported-scheme"));
    assert.deepEqual(resolvePaste("file:///coin/" + mintA), refused("unsupported-scheme"));
  });

  test("junk and oversized input are typed refusals", () => {
    assert.deepEqual(resolvePaste(""), refused("empty"));
    assert.deepEqual(resolvePaste(" \t\n"), refused("empty"));
    assert.deepEqual(resolvePaste("x".repeat(MAX_PASTE_LENGTH + 1)), refused("too-long"));
    assert.deepEqual(resolvePaste("check pump.fun/coin/" + mintA), refused("not-a-url"));
    assert.deepEqual(resolvePaste("https://"), refused("not-a-url"));
    assert.deepEqual(resolvePaste("https://[::1/coin"), refused("not-a-url"));
    assert.deepEqual(resolvePaste("BONK"), refused("unsupported-host"));
    assert.deepEqual(resolvePaste(mintA.slice(0, 20)), refused("unsupported-host"));
    assert.deepEqual(resolvePaste("https://pump.fun/coin/" + mintA + "0"), refused("invalid-address", "pump.fun"));
    assert.deepEqual(resolvePaste("https://pump.fun/coin/%31" + mintA.slice(1)), refused("invalid-address", "pump.fun"));
    assert.deepEqual(resolvePaste("https://pump.fun/coin//" + mintA), refused("unsupported-path", "pump.fun"));
    assert.deepEqual(resolvePaste("https://pump.fun/board"), refused("invalid-address", "pump.fun"));
    assert.deepEqual(resolvePaste("https://pump.fun/"), refused("unsupported-path", "pump.fun"));
  });

  test("host table lists each supported host once in lower case", () => {
    const hosts = PASTE_HOSTS.flatMap(entry => entry.hosts);
    assert.deepEqual(hosts.filter((host, i) => hosts.indexOf(host) !== i), []);
    for (const host of hosts) assert.equal(host, host.toLowerCase());
    assert.deepEqual(PASTE_HOSTS.map(entry => entry.source), ["pump.fun", "dexscreener", "birdeye", "jupiter"]);
    assert.ok(Object.isFrozen(PASTE_HOSTS));
  });
});
