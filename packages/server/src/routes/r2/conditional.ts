import { requireReconCompliance } from "@bark/compliance";
import { buildEmbed, buildWatchlist, conditionalEvidence, recordedDefaultListing, type R2Mode, type R2State,
  type WatchedList, type WatchedProject } from "@bark/api";
import type { AccountWatchlists, MarketService } from "@bark/market";
import type { AccountReference } from "@bark/project";
import type { createLiveWatchlists, LiveWatchlistSource } from "../../server-live-watchlist.js";
import { R2ReadError } from "./errors.js";

export interface R2WatchlistPorts {
  /** The host binds a credential to exactly one synthetic account and its permitted mode/event. */
  bind(credentialId: string): { readonly synthetic: true; readonly account: AccountReference } | null;
  /** The live form also needs `allSaved`. */
  readonly store: { forAccount(account: AccountReference): Pick<AccountWatchlists, "list"> & Partial<Pick<AccountWatchlists, "allSaved">> };
  readonly projects?: Pick<MarketService, "project">;
  /** Default off. Serves this route as LIVE_WATCHLIST_TYPE. The plain JSON never reads it. */
  readonly live?: LiveWatchlistSource;
}

export interface R2EmbedPorts {
  /** Synthetic test-only approval, evaluated by a trusted host before reading any chart.
   * No signed URLs, signing material, public partner registration or frame authorization. */
  bind(credentialId: string): { readonly synthetic: true; readonly projectId: string;
    readonly origin: string; readonly expiresAt: number } | null;
  readonly projects: Pick<MarketService, "project">;
}
const limit = 50;

/** The host is trusted, but its answer is still checked. A missing, incomplete or
 * other-mode account grants nothing. */
function usableAccount(account: AccountReference | undefined, mode: R2Mode): account is AccountReference {
  return account?.mode === mode && typeof account.id === "string" && account.id.trim() !== "" &&
    (account.mode !== "event" || typeof account.eventId === "string" && account.eventId.trim() !== "");
}

/** The list and account are selected by the host, never a caller query or account ID. */
function boundLists(ports: R2WatchlistPorts | undefined, mode: R2Mode, principalId: string) {
  // A half-built port is as unconfigured as a missing one.
  if (typeof ports?.bind !== "function" || typeof ports.store?.forAccount !== "function")
    throw new R2ReadError("not_implemented");
  const binding = ports.bind(principalId);
  // Read the account once, so the store receives exactly the object that was checked.
  const account = binding?.synthetic === true ? binding.account : undefined;
  if (!usableAccount(account, mode)) throw new R2ReadError("unauthorized");
  return { ports, account, lists: ports.store.forAccount(account) };
}

/** Every saved list, with the facts of one live source. Unlike the plain form below, it has no limit on lists or tokens. */
export function readLiveWatchlists(configured: R2WatchlistPorts | undefined, live: ReturnType<typeof createLiveWatchlists>,
  mode: R2Mode, principalId: string, asOf: number) {
  const { account, lists } = boundLists(configured, mode, principalId);
  const saved = lists.allSaved?.();
  if (saved === undefined) throw new R2ReadError("not_implemented");
  return live(saved, account, asOf);
}

export function readWatchlist(configured: R2WatchlistPorts | undefined, mode: R2Mode, principalId: string) {
  const { ports, lists: watched } = boundLists(configured, mode, principalId);
  const source = watched.list();
  let partial = source.length > limit;
  let stale = false;
  const lists: WatchedList[] = source.slice(0, limit).map(list => {
    let listPartial = list.projectIds.length > limit;
    const projects: WatchedProject[] = list.projectIds.slice(0, limit).map(projectId => {
      let page: ReturnType<MarketService["project"]> = null;
      try { page = ports.projects?.project(projectId) ?? null; } catch { /* preserve the watched ref */ }
      if (page?.id !== projectId) page = null;
      const name = conditionalEvidence(page?.name, "market.name", value => value);
      const address = conditionalEvidence(page?.address, "market.address", ({ chain, address }) => ({ chain, address }));
      const listingStatus = conditionalEvidence(page?.listing, "market.listing", value => value.status);
      if (name.state !== "observed" || address.state !== "observed" || listingStatus.state !== "observed") listPartial = true;
      if (page?.projectionAge.freshness === "stale" || page?.fieldAges.name.freshness === "stale" ||
          page?.fieldAges.address.freshness === "stale") stale = true;
      return { projectId, name, address, listingStatus };
    });
    partial ||= listPartial;
    return { id: list.id, projects, coverage: listPartial ? "partial" : "observed" };
  });
  const state: R2State = stale ? "stale" : partial ? "partial" : !lists.some(list => list.projects.length) ? "empty" : "observed";
  return buildWatchlist(mode, state, lists, partial ? "partial" : "observed");
}

export function readEmbed(ports: R2EmbedPorts | undefined, mode: R2Mode, principalId: string,
  projectId: string, origin: string | undefined, now: number) {
  if (typeof ports?.bind !== "function" || typeof ports.projects?.project !== "function")
    throw new R2ReadError("not_implemented");
  if (mode !== "demo") throw new R2ReadError("mode-mismatch");
  const grant = ports.bind(principalId);
  // This is only the restricted synthetic view route, not a framing endpoint.
  // A missing, expired or mismatched host approval cannot reveal chart records.
  if (grant?.synthetic !== true || grant.projectId !== projectId || !origin || origin !== grant.origin ||
      !Number.isSafeInteger(grant.expiresAt) || !Number.isSafeInteger(now) || now < 0 || now >= grant.expiresAt)
    throw new R2ReadError("unauthorized");
  let parsed: URL;
  try { parsed = new URL(origin); } catch { throw new R2ReadError("unauthorized"); }
  if (parsed.protocol !== "https:" || parsed.origin !== origin) throw new R2ReadError("unauthorized");
  // A fixture partner grant does not establish approval for promotional
  // distribution of the listed project to this channel.
  requireReconCompliance("promotion");
  const page = ports.projects.project(projectId);
  requireReconCompliance("promotion");
  if (!page || page.id !== projectId || !recordedDefaultListing(page.listing))
    throw new R2ReadError("not_found");
  const identity = conditionalEvidence(page.address, "market.address", ({ chain, address }) => ({ chain, address }));
  if (identity.state !== "observed") throw new R2ReadError("not_found");
  const chart = conditionalEvidence(page.chart, "market.chart", value => ({
    interval: value.interval,
    candles: value.candles.slice(-limit).map(({ time, open, high, low, close }) => {
      if (!Number.isSafeInteger(time) || time < 0 || ![open, high, low, close].every(Number.isFinite))
        throw new TypeError("invalid chart observation");
      return { time: BigInt(time).toString(), open, high, low, close };
    }),
  }));
  const state: R2State = page.fieldAges.chart.freshness === "stale" || page.projectionAge.freshness === "stale" ? "stale"
    : chart.state === "observed" && chart.value?.candles.length === 0 ? "empty" : "partial";
  return buildEmbed(state, true, { identity, chart, chartCoverage: chart.state === "observed" ? "partial" : "unknown" });
}
