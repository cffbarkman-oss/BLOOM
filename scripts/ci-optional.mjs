#!/usr/bin/env node
/** Dispatch-only helpers. No signer, funded operation or provider fallback. */
import { mkdir } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { isAddress, isSignature } from "./check-recorded-fixtures.mjs";

export async function runOptional(lane, {
  env = process.env,
  makeDir = mkdir,
  capture = async (...args) => (await import("./capture-tx.mjs")).runCapture(...args),
  start = async () => (await import("@bark/frontier-localnet/test")).findValidator(),
} = {}) {
  if (lane === "capture") {
    const program = env.BARK_CAPTURE_PROGRAM;
    const signature = env.BARK_CAPTURE_SIGNATURE;
    if (env.BARK_CAPTURE_ENABLED !== "1" || env.BARK_RPC_URL !== "https://api.devnet.solana.com" ||
        env.BARK_MAINNET_READ === "1" || !isAddress(program) || !isSignature(signature)) {
      throw new Error("Capture requires explicit devnet opt-in and valid public input");
    }
    const directory = "dist/ci-capture/devnet";
    await makeDir(directory, { recursive: true });
    // The existing capture gate checks the exact program, signature and cluster
    // against the response before publishing; no caller-selected path or URL.
    await capture(["--cluster", "devnet", "--signature", signature,
      "--out", directory + "/" + program + "-" + signature.slice(0, 12) + ".recorded.json"],
    { env: { BARK_CAPTURE_ENABLED: "1", BARK_RPC_URL: "https://api.devnet.solana.com" } });
    return;
  }
  if (lane === "localnet") {
    if (env.BARK_LOCALNET !== "1" || env.BARK_FRONTIER_PROFILE !== "test") {
      throw new Error("Localnet requires explicit test profile and opt-in");
    }
    const session = await start();
    try {
      const evidence = session.evidence;
      if (evidence?.synthetic !== true || evidence.cluster !== "localnet" || evidence.profile !== "test" ||
          await session.rpc("getHealth") !== "ok") throw new Error("Synthetic localnet health unavailable");
      return evidence;
    } finally {
      await session.stop();
    }
  }
  throw new Error("Unknown optional lane");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.argv.length !== 3) throw new Error("Expected one optional lane");
    const result = await runOptional(process.argv[2]);
    console.log(result === undefined ? "Public devnet observation captured; not qualified evidence" : JSON.stringify(result));
  } catch {
    console.error("Optional lane unavailable: validate public inputs, opt-in and toolchain");
    process.exitCode = 1;
  }
}
