import { requireReconCompliance } from "@bark/compliance";
import { buildMarketplace,buildTerminal,buildIntelligence,buildListingOps,boundPreviewRequest,
  type PreviewRequest,type RouteMatch,type R2Mode,type R2Marketplace,type R2Terminal,type R2Intelligence,type R2ListingOps } from "@bark/api";
import type { MarketService,MarketSort } from "@bark/market";
import type { IntelReader } from "@bark/evidence";
import { R2ReadError } from "./errors.js";

export interface R2MarketPorts {
  readonly service:Pick<MarketService,"search"|"discovery"|"project"|"holders"|"evidence"|"quote"> & Partial<Pick<MarketService,"listingWorkflow">>;
  /** An independent, explicitly synthetic, same-mint/chain/commitment holder snapshot only. */
  readonly intel?:Pick<IntelReader,"chain"|"commitment"|"holders">;
}
const bad=():never=>{throw new R2ReadError("bad_request");};
const sorts:readonly MarketSort[]=["recency","volume","holders","graduationProgress"];
const validId=(v:string|null|undefined):v is string =>typeof v==="string"&&v.length>=1&&v.length<=128&&!/[\s/\\\u0000-\u001f\u007f]/.test(v);
function catalogQuery(url:URL) {
  const raw=url.searchParams.get("q")??"";
  const q=raw.trim(),sort=url.searchParams.get("sort"),limitText=url.searchParams.get("limit");
  if(raw.length>128||/[\u0000-\u001f\u007f]/.test(raw)||
    (sort!==null&&!sorts.includes(sort as MarketSort))||
    (limitText!==null&&(!/^[1-9][0-9]{0,2}$/.test(limitText)||Number(limitText)>200))) return bad();
  return {q,sort:sort===null?undefined:sort as MarketSort,limit:limitText===null?50:Number(limitText)};
}
function previewQuery(url:URL):PreviewRequest|undefined {
  if(!["inputMint","outputMint","amount","network"].some(k=>url.searchParams.has(k))) return undefined;
  const inputMint=url.searchParams.get("inputMint"),outputMint=url.searchParams.get("outputMint"),amount=url.searchParams.get("amount");
  const network=url.searchParams.get("network")??"simulation";
  if(!validId(inputMint)||!validId(outputMint)||inputMint===outputMint||amount===null||!/^[1-9][0-9]{0,127}$/.test(amount)||
      (network!=="simulation"&&network!=="devnet"&&network!=="localnet")) return bad();
  return {inputMint,outputMint,amount:BigInt(amount),network};
}
function readOptional<T>(call:()=>T):T|undefined {
  try{return call();}catch{return undefined;}
}
/** GET-only adapter. No review/delist policy or write port is available. */
export async function readMarket(options:R2MarketPorts|undefined,url:URL,match:RouteMatch,now:number,mode:R2Mode):Promise<R2Marketplace|R2Terminal|R2Intelligence|R2ListingOps>{
  const path=match.route.path;
  if(path==="/v1/views/r2/marketplace"){
    const {q,sort,limit}=catalogQuery(url);
    if(!options) throw new R2ReadError("not_implemented");
    requireReconCompliance("promotion");
    const source=q===""?options.service.discovery(sort,limit):options.service.search(q,sort,limit);
    if(source.query!==q||source.sort!==(sort??"recency")) throw new Error("Inconsistent catalog snapshot");
    return buildMarketplace(mode,source,limit);
  }
  const projectId=match.params.projectId;
  if(!validId(projectId)) return bad();
  const request=path==="/v1/views/r2/terminal/:projectId"?previewQuery(url):undefined;
  if(!options) throw new R2ReadError("not_implemented");
  const project=options.service.project(projectId);
  if(project===null||project.id!==projectId) throw new R2ReadError("not_found");
  switch(path){
    case "/v1/views/r2/terminal/:projectId":{
      if(request===undefined) return buildTerminal(mode,project);
      // Check canonical subject separately from listing policy. A disallowed listing
      // never reaches the quote port, even when the request references its token.
      if(project.address.state==="observed"&&
        (request.inputMint!==project.address.value.address&&request.outputMint!==project.address.value.address||
        request.network!=="simulation"&&project.address.value.chain!=="solana-"+request.network)) return bad();
      // R2-09 paper uses its own independently bound review/receipt scaffold.
      // No real or paper executable quote is constructed here.
      if(mode==="paper"||!boundPreviewRequest(project,request)) return buildTerminal(mode,project,request);
      let preview:Awaited<ReturnType<MarketService["quote"]>>|undefined;
      try { preview=await options.service.quote(projectId,request); } catch { preview=undefined; }
      return buildTerminal(mode,project,request,preview);
    }
    case "/v1/views/r2/intelligence/:projectId":{
      const evidence=readOptional(()=>options.service.evidence(projectId,now));
      const holders=readOptional(()=>options.service.holders(projectId));
      const intel=options.intel,address=project.address;
      const matchingIntel=intel!==undefined&&address.state==="observed"&&intel.chain===address.value.chain&&intel.commitment===project.commitment;
      // Never invoke developer history/wallet identity readers. Even IntelReader.token
      // may internally compose creator attribution; consume only the holder reader.
      const distribution=matchingIntel?readOptional(()=>intel.holders(address.value.address,now)):undefined;
      return buildIntelligence(mode,project,evidence,holders,distribution);
    }
    case "/v1/views/r2/listing-ops/:projectId":return buildListingOps(mode,project);
    default:return bad();
  }
}
