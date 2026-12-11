/** Explicitly bound synthetic snapshot/report reads only. The adapter cannot issue
 * a paper quote, call a simulator, mutate a ledger, or calculate a report. */
import { buildPaperAccount, buildPaperTrade, selectPaperReceipt, selectPaperSnapshot,
  type LaunchpadMode, type PaperViewBinding, type PaperViewPerformanceSource, type PaperViewSnapshotSource,
  type RouteMatch } from "@bark/api";
import { checkKeys } from "../launchpad/read.js";
import { R2ReadError } from "./errors.js";

type MaybePromise<T> = T | Promise<T>;
export interface R2PaperPorts {
  /** Trusted fixture binding. No request-supplied creator/account identity is accepted.
   * null means no approved binding; explicit not-created is an observed scoped absence. */
  readonly bind: (principalId: string) => MaybePromise<PaperViewBinding | { readonly status: "not-created" } | null>;
  /** Structurally compatible with an existing PaperLedger snapshot read. */
  readonly snapshot: (accountId: string) => MaybePromise<PaperViewSnapshotSource | null>;
  /** Stored or independently supplied report result, not a calculation port. */
  readonly report?: (accountId: string) => MaybePromise<PaperViewPerformanceSource | null>;
}

export async function readPaper(ports: R2PaperPorts | undefined, url: URL, match: RouteMatch, now: number,
  mode: LaunchpadMode, principalId: string) {
  if (mode !== "paper") throw new R2ReadError("mode-mismatch");
  const trade = match.route.path === "/v1/views/r2/paper/trade";
  if (!trade && match.route.path !== "/v1/views/r2/paper/account") throw new R2ReadError("not_found");
  try { decodeURIComponent(url.search); } catch { throw new R2ReadError("bad_request"); }
  checkKeys(url, trade ? ["mode", "receiptId"] : ["mode"]);
  const receiptId = url.searchParams.get("receiptId");
  if (receiptId !== null && (!receiptId.startsWith("paper:receipt:") || receiptId.length <= "paper:receipt:".length ||
      receiptId.length > 128 || /[\s/\\\u0000-\u001f\u007f]/.test(receiptId))) throw new R2ReadError("bad_request");
  if (!ports) throw new R2ReadError("not_implemented");
  const binding = await ports.bind(principalId);
  if (binding === null) throw new R2ReadError("unauthorized");
  if ("status" in binding) {
    if (binding.status !== "not-created") throw new R2ReadError("unauthorized");
    if (receiptId !== null) throw new R2ReadError("not_found");
    return trade ? buildPaperTrade(undefined, undefined, false, true) : buildPaperAccount(undefined, undefined, true);
  }
  if (typeof binding.accountId !== "string" || !binding.accountId.startsWith("paper:account:") ||
      binding.accountId.length <= "paper:account:".length || binding.accountId.length > 128 ||
      /[\s/\\\u0000-\u001f\u007f]/.test(binding.accountId) || typeof binding.creatorId !== "string" ||
      binding.creatorId.trim() === "") throw new R2ReadError("unauthorized");
  const source = await ports.snapshot(binding.accountId);
  if (!source) throw new R2ReadError("not_found");
  let snapshot: ReturnType<typeof selectPaperSnapshot>;
  try { snapshot = selectPaperSnapshot(source, binding); }
  catch { throw new R2ReadError("not_found"); }
  if (trade) {
    if (receiptId === null) return buildPaperTrade(snapshot);
    let selected: ReturnType<typeof selectPaperReceipt>;
    try { selected = selectPaperReceipt(source, binding, receiptId); }
    catch { throw new R2ReadError("not_found"); }
    if (selected === undefined || (selected.kind !== "order-recorded" && selected.kind !== "fill-recorded")) throw new R2ReadError("not_found");
    return buildPaperTrade(snapshot, selected);
  }
  // Optional reporting failures don't erase the independent ledger observation.
  let report: PaperViewPerformanceSource | null | undefined;
  try {
    const supplied = await ports.report?.(binding.accountId);
    if (supplied) report = Number.isSafeInteger(now * 1000) && supplied.period.endsAtMs <= now * 1000 ? supplied : null;
  } catch { report = null; /* no exception or private report data in the response */ }
  return buildPaperAccount(snapshot, report);
}
