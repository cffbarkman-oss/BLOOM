import { setTimeout as setDeadline, clearTimeout as clearDeadline } from "node:timers";
import { measureDexScreenerPairs } from "../packages/venues/dist/src/dexscreener-pairs.js";

/** Resolve a complete measurement, an explicit empty result, or an unavailable
 * reason. The deadline covers both fetching and decoding the body. */
export async function fetchLaunchObservation(mint, { includeVolume = true, timeoutMs = 15_000 } = {}) {
  const controller = new AbortController();
  let timer;
  const deadline = new Promise(resolve => {
    timer = setDeadline(() => {
      controller.abort();
      resolve({ status: "unavailable", reason: "timeout" });
    }, timeoutMs);
  });
  const read = async () => {
    let response;
    try {
      response = await fetch("https://api.dexscreener.com/latest/dex/tokens/" + mint, {
        headers: { "user-agent": "bark-recon/0.1" }, signal: controller.signal,
      });
    } catch {
      return { status: "unavailable", reason: controller.signal.aborted ? "timeout" : "provider-failure" };
    }
    if (!response.ok) return { status: "unavailable", reason: "provider-failure" };
    let payload;
    try { payload = await response.json(); }
    catch { return { status: "unavailable", reason: controller.signal.aborted ? "timeout" : "malformed-response" }; }
    const result = measureDexScreenerPairs(payload, mint, includeVolume);
    if (result.status === "unavailable") return result;
    return { status: result.status, value: { mint, capturedAt: Math.floor(Date.now() / 1000), ...result.value } };
  };
  try {
    const result = await Promise.race([read(), deadline]);
    if (result.status === "unavailable") {
      process.stderr.write("skipping " + mint + ": DexScreener observation unavailable (" + result.reason + ")\n");
    }
    return result;
  } finally {
    clearDeadline(timer);
  }
}
