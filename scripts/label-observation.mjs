/** Read the measurements used for labels; unavailable data is not an empty market. */
export async function fetchLaunchObservation(mint, { includeVolume = true } = {}) {
  try {
    const response = await fetch("https://api.dexscreener.com/latest/dex/tokens/" + mint, {
      headers: { "user-agent": "bark-recon/0.1" },
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) throw new Error("HTTP " + response.status);
    const { pairs } = await response.json();
    // Only an explicit empty array establishes that no pair was observed.
    if (!Array.isArray(pairs)) throw new Error("expected a pairs array");
    let liquidityUsd = 0;
    let volume24hUsd = 0;
    for (const pair of pairs) {
      const liquidity = pair?.liquidity?.usd;
      if (!Number.isFinite(liquidity) || liquidity < 0) throw new Error("invalid pair liquidity");
      liquidityUsd = Math.max(liquidityUsd, liquidity);
      // Decay only needs liquidity. Capture also needs a measured volume for every pair.
      if (includeVolume) {
        const volume = pair?.volume?.h24;
        if (!Number.isFinite(volume) || volume < 0) throw new Error("invalid pair volume");
        volume24hUsd = Math.max(volume24hUsd, volume);
      }
    }
    const observation = { mint, liquidityUsd, capturedAt: Math.floor(Date.now() / 1000), hasPair: pairs.length > 0 };
    return includeVolume ? { ...observation, volume24hUsd } : observation;
  } catch (error) {
    process.stderr.write("skipping " + mint + ": DexScreener observation unavailable (" + (error instanceof Error ? error.message : String(error)) + ")\n");
    return null;
  }
}
