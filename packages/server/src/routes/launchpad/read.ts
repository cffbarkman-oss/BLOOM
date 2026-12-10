import { clampLimit, decodeCursor, encodeCursor, LAUNCHPAD_DISCOVERY_CURSOR_SCOPE } from "@bark/api";
import type { DiscoveryGroup, DiscoveryQuery, DiscoverySortKey } from "@bark/projection";
import { LaunchpadInputError, type AccountContext, type LaunchpadPorts, type LaunchpadResult, type ReceiptPageQuery } from "./ports.js";

function badQuery(): never {
  throw new LaunchpadInputError("bad_request", "invalid launchpad query");
}

export function checkKeys(url: URL, allowed: readonly string[], repeated: readonly string[] = []): void {
  for (const key of new Set(url.searchParams.keys())) {
    if (!allowed.includes(key) || (!repeated.includes(key) && url.searchParams.getAll(key).length !== 1)) {
      badQuery();
    }
  }
}

export function pageQuery(url: URL, scope: string): ReceiptPageQuery {
  const limitText = url.searchParams.get("limit");
  if (limitText !== null && (!/^[0-9]+$/.test(limitText) || !Number.isSafeInteger(Number(limitText)))) {
    return badQuery();
  }
  const limit = clampLimit(limitText === null ? undefined : Number(limitText));
  const cursor = url.searchParams.get("cursor");
  if (cursor === null) return { limit };
  const id = decodeCursor(cursor, scope);
  if (id === null) throw new LaunchpadInputError("invalid_cursor", "invalid launchpad cursor");
  // The injected read port uses the pure list cursor contract. Only the HTTP boundary needs
  // route-specific wire cursors, so remove the transport scope before passing it through.
  return { limit, cursor: encodeCursor(id) };
}

export function discoveryQuery(url: URL, scope = LAUNCHPAD_DISCOVERY_CURSOR_SCOPE): DiscoveryQuery {
  checkKeys(url, ["mode", "limit", "cursor", "commitment", "sort", "group", "programId", "chain"], ["group", "programId"]);
  const commitment = url.searchParams.get("commitment");
  if (commitment !== "confirmed" && commitment !== "finalized") return badQuery();
  const sort = url.searchParams.get("sort");
  const sorts: readonly DiscoverySortKey[] = ["lastObservedActivity", "migrationTime", "stageObservedAt", "projectId"];
  if (sort !== null && !sorts.includes(sort as DiscoverySortKey)) return badQuery();
  const groups = url.searchParams.getAll("group");
  const allowedGroups: readonly DiscoveryGroup[] = ["new", "near-graduation", "graduated", "unknown"];
  if (!groups.every(group => allowedGroups.includes(group as DiscoveryGroup))) return badQuery();
  const programIds = url.searchParams.getAll("programId");
  const chain = url.searchParams.get("chain");
  if (chain?.trim() === "" || programIds.some(id => id.trim() === "")) return badQuery();
  return {
    commitment,
    ...pageQuery(url, scope),
    ...(sort === null ? {} : { sort: sort as DiscoverySortKey }),
    ...(groups.length === 0 ? {} : { groups: groups as DiscoveryGroup[] }),
    ...(programIds.length === 0 ? {} : { programIds }),
    ...(chain === null ? {} : { chain }),
  };
}

/** Thin calls to domain-specific read ports; response selection/serialization is separate. */
export async function readLaunchpad(
  ports: LaunchpadPorts,
  context: AccountContext,
  path: string,
  params: Readonly<Record<string, string>>,
  url: URL,
): Promise<LaunchpadResult> {
  if (path === LAUNCHPAD_DISCOVERY_CURSOR_SCOPE) {
    return { kind: "discovery", record: await ports.listDiscovery(context, discoveryQuery(url)) };
  }
  const projectId = params.projectId;
  if (typeof projectId !== "string" || projectId.trim().length === 0) return badQuery();
  if (path === "/launchpad/projects/:projectId/receipts") {
    checkKeys(url, ["mode", "limit", "cursor"]);
    const page = pageQuery(url, path);
    return { kind: "receipts", record: await ports.listReceipts(context, projectId), page };
  }
  checkKeys(url, ["mode"]);
  switch (path) {
    case "/launchpad/projects/:projectId":
      return { kind: "draft", record: await ports.readDraft(context, projectId) };
    case "/launchpad/projects/:projectId/quote":
      return { kind: "quote", record: await ports.readQuote(context, projectId) };
    case "/launchpad/projects/:projectId/lifecycle":
      return { kind: "lifecycle", record: await ports.readLifecycle(context, projectId) };
    case "/launchpad/projects/:projectId/claim-status":
      return { kind: "claimStatus", record: await ports.readClaimStatus(context, projectId) };
    default:
      return badQuery();
  }
}
