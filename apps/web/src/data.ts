import { BarkApiClient, type LaunchpadDiscovery } from "@bark/api-client";

const unknown = { state: "unknown", value: null, source: null, observedAt: null, coverage: "unknown" } as const;
const source = "Orchard fixture archive";
const observedAt = "2026-12-03T14:00:00Z";
const observation = { state: "observed", source, observedAt, coverage: "observed" } as const;
const records = [
  ["Orchard Almanac", "direct-pool-created", "unknown"],
  ["Copper Finch", "migrating", "near-graduation"],
  ["Midnight Grove", "abandoned", "unknown"],
  ["Thistle Creek", "failed", "unknown"],
] as const;

export const discoveryFixture = {
  synthetic: true, mode: "demo",
  evidence: { ...observation, coverage: "partial", value: {
    items: records.map(([id, stage, group]) => ({
      id, commitment: "confirmed",
      facts: { stage: { ...observation, value: stage }, tokenId: unknown, curveId: unknown,
        curveProgramId: unknown, poolId: unknown, poolProgramId: unknown, migrationTime: unknown,
        lastObservedActivity: unknown },
      interpretation: { group },
    })),
  } },
} satisfies LaunchpadDiscovery;

// Exercise the actual OpenAPI request and response validators without opening a socket.
export async function readDiscovery(body: unknown = discoveryFixture): Promise<LaunchpadDiscovery> {
  const client = new BarkApiClient("http://fixture.invalid", async (input, init) => {
    const url = new URL(String(input));
    if (init?.method !== "GET" || url.pathname !== "/launchpad/discovery"
      || url.searchParams.get("mode") !== "demo" || url.searchParams.get("commitment") !== "confirmed") {
      throw new Error("Unsupported fixture read");
    }
    return Response.json(body, { headers: { "Cache-Control": "no-store" } });
  });
  const result = await client.request("GET /launchpad/discovery", { query: { mode: "demo", commitment: "confirmed" } });
  if (result.mode !== "demo" || result.synthetic !== true || (result.evidence.state === "observed"
    && result.evidence.value.items.some(row => row.commitment !== "confirmed"))) throw new Error("Fixture scope mismatch");
  return result;
}

export { amountText, type DisplayAmount } from "./amount.js";
