import { BarkApiClient, type GetV1ViewsR2MarketplaceRequest, type GetV1ViewsR2TerminalByProjectIdRequest } from "@bark/api-client";
import type { Page } from "./screen-titles.js";

export type ContractPage = Exclude<Page, "reference">;
export type Scenario = "fresh" | "stale" | "partial" | "empty" | "error" | "compliance-pending";

export type ScreenQuery = {receiptId?:string|null;commitment?:"confirmed"|"finalized"; market?:GetV1ViewsR2MarketplaceRequest["query"]; preview?:GetV1ViewsR2TerminalByProjectIdRequest["query"]};

export async function readScreen(page: ContractPage, origin: string, scenario: Scenario, projectId: string,
  signal: AbortSignal, transport: typeof fetch = fetch, query: ScreenQuery = {}) {
  const client = new BarkApiClient(origin, async (input, init) => {
    const url = new URL(String(input));
    if (url.origin !== origin || !url.pathname.startsWith("/v1/views/") || init?.method !== "GET") {
      throw Error("Unexpected screen read");
    }
    const headers = new Headers(init.headers);
    headers.set("X-Bark-Scenario", scenario);
    const response = await transport(url, {...init, headers, signal, credentials:"omit", cache:"no-store",
      redirect:"error", referrerPolicy:"no-referrer"});
    if (response.headers.get("x-bark-synthetic") !== "true" || response.headers.get("x-bark-scenario") !== scenario) {
      throw Error("Source qualification missing");
    }
    if (response.headers.get("x-bark-profile") !== "test" ||
        response.headers.get("x-bark-view-id") !== url.pathname+url.search ||
        response.headers.get("cache-control") !== "no-store") throw Error("Unbound contract response");
    const digest=await crypto.subtle.digest("SHA-256",await response.clone().arrayBuffer());
    const hex=Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,"0")).join("");
    if (response.headers.get("x-bark-content-sha256") !== hex) throw Error("Contract response changed");
    return response;
  });
  const view=await operation(client,page,projectId,query);
  const mode=view.screen.startsWith("R1") || page==="paper" || page==="practice" ? "paper" : "demo";
  if (view.mode!==mode || !view.synthetic || view.action!=="blocked") throw Error("Contract scope mismatch");
  const data=view.data;
  if (data && "projectId" in data && data.projectId!==projectId) throw Error("Project mismatch");
  if (view.screen==="R1-02" || view.screen==="R1-03") {
    const draft=view.data.draft.evidence;
    if (draft.state==="observed" && draft.value.id!==projectId) throw Error("Project mismatch");
  }
  if (view.screen==="R1-01" && view.data && (view.data.commitment!==(query.commitment ?? "confirmed") ||
    view.data.projects.evidence.value?.items.some(row=>row.commitment!==view.data!.commitment))) throw Error("Commitment mismatch");
  if (view.screen==="R2-02" && view.data) {
    if (view.data.project.id!==projectId) throw Error("Project mismatch");
    const preview=view.data.preview.data;
    if (preview && (!query.preview || preview.request.amount!==query.preview.amount ||
      preview.request.inputMint!==query.preview.inputMint || preview.request.outputMint!==query.preview.outputMint ||
      preview.request.network!==query.preview.network || (preview.quote.inAmount.state==="observed" &&
      preview.quote.inAmount.value!==query.preview.amount))) throw Error("Unbound preview");
  }
  if (view.screen==="R2-09" && view.data.receipt.status==="observed" &&
      (view.data.receipt.value.id!==query.receiptId || view.data.account.status!=="observed" ||
      view.data.receipt.value.accountId!==view.data.account.value.id)) throw Error("Receipt scope mismatch");
  return view;
}

function operation(client:BarkApiClient,page:ContractPage,projectId:string,query:ScreenQuery) {
  const paper = {query:{mode:"paper"}} as const;
  const demo = {query:{mode:"demo"}} as const;
  const params = {projectId};
  const r1 = {...paper, params};
  const r2 = {...demo, params};
  switch (page) {
    case "register": return client.getV1ViewsR1Discovery({query:{mode:"paper",commitment:query.commitment ?? "confirmed"}});
    case "studio": return client.getV1ViewsR1StudioByProjectId(r1);
    case "project": return client.getV1ViewsR1ProjectByProjectId(r1);
    case "review": return client.getV1ViewsR1QuoteReviewByProjectId(r1);
    case "activity": return client.getV1ViewsR1ActivityByProjectId(r1);
    case "lifecycle": return client.getV1ViewsR1LifecycleByProjectId(r1);
    case "claims": return client.getV1ViewsR1ClaimsByProjectId(r1);
    case "account": return client.getV1ViewsR1Account(paper);
    case "community": return client.getV1ViewsR1CommunityByProjectId(r1);
    case "support": return client.getV1ViewsR1Support(paper);
    case "market": return client.getV1ViewsR2Marketplace({query:query.market ?? demo.query});
    case "terminal": return client.getV1ViewsR2TerminalByProjectId({params,query:query.preview ?? demo.query});
    case "intelligence": return client.getV1ViewsR2IntelligenceByProjectId(r2);
    case "watchlist": return client.getV1ViewsR2Watchlist(demo);
    case "social": return client.getV1ViewsR2CommunityByProjectId(r2);
    case "profile": return client.getV1ViewsR2ProfileByPrincipalId({...demo, params:{principalId:"synthetic-other"}});
    case "moderation": return client.getV1ViewsR2Moderation({query:{mode:"demo", projectId}});
    case "paper": return client.getV1ViewsR2PaperAccount(paper);
    case "practice": return client.getV1ViewsR2PaperTrade(query.receiptId ? {query:{mode:"paper",receiptId:query.receiptId}} : paper);
    case "listing": return client.getV1ViewsR2ListingOpsByProjectId(r2);
    case "embed": return client.getV1ViewsR2EmbedByProjectId(r2);
  }
}
export type ScreenView = Awaited<ReturnType<typeof readScreen>>;
