// The loopback host owns the repositories, viewer binding and visibility projection.
import { fixtureEnvelope } from "./fixture-envelope.synthetic.js";
import { scenarioObservation } from "./observation.synthetic.js";
import { listingHistory } from "./listing-history.synthetic.js";
import { SocialBackend, type CommunityIdentity } from "@bark/community";
import { createEvidenceBundle, evidence } from "@bark/evidence";
import { requireAssumption, requireDecision } from "@bark/frontier-gates/decisions";
import { ListingService, MarketService, MARKET_SORTS, RouteQuoteService, type ListingRecord, type MarketSort, type MarketProjectInputs } from "@bark/market";
import { PaperLedger, ReferenceSimulator, type PaperOrder } from "@bark/paper";
import { InMemoryRepository } from "@bark/project";
import { createVenueRegistry, discover, FixtureReplaySource, projectEvents, type FixtureEvent } from "@bark/projection";

const at = "2026-12-03T14:00:00.000Z";
const seconds = Date.parse(at) / 1000;
const context = { source:"Orchard fixture archive", observedAt:seconds, coverage:{examined:1,total:null}, confidence:null };
const projects = [
  ["Copper Finch","FIN","bark-launched"], ["Orchard Almanac","ALM","bark-launched"], ["External example","EXT","external"],
] as const;
const tools = {evidence,createEvidenceBundle};
function marketFixture() {
  const events:FixtureEvent[] = projects.map(([projectId,symbol],index)=>({
    synthetic:true, id:"synthetic-stage-"+index+":0", signature:"synthetic-stage-"+index, index:0, slot:index+1,
    blockTime:seconds, observedAt:at, commitment:"confirmed", source:"bark", kind:"launch", projectId,
    mint:"fixture-"+symbol, chain:"solana-localnet", programId:"fixture-curve", payload:{type:"stage",stage:symbol==="FIN" ? "migrating" : symbol==="ALM" ? "direct-pool-created" : "published"},
  }));
  events.push({...events[0]!, id:"fixture-holders:0",signature:"fixture-holders",slot:5,kind:"liquidity",
    payload:{type:"holders",snapshotReference:"fixture-holder-window",accounts:[{address:"fixture-token-account",amount:"9007199254740993"}],totalSupply:"18014398509481986"}});
  const inputs = new Map<string,MarketProjectInputs>(projects.map(([id,symbol,origin])=>[id,{
    origin:{status:"observed",value:origin,evidence:{id:"fixture-origin-"+symbol,source:context.source,observedAt:at}},
    identity:evidence("fact","archive.identity",{state:"observed",value:{name:id,symbol}},context),
    chart:evidence("fact","archive.one-minute-window",{state:"observed",value:{interval:"1m" as const,
      candles:[{time:seconds,open:2,high:3,low:1,close:2,volumeBase:11n,volumeQuote:22n,quoteMint:"fixture-credit",trades:3}],markers:[]}},context),
    evidence:[evidence("fact","archive.origin",{state:"observed",value:origin},context)],
  }]));
  const market = new MarketService({tools,commitment:"confirmed",discover,inputs,
    projection:projectEvents(new FixtureReplaySource(events),createVenueRegistry([{programId:"fixture-curve",name:"Orchard",role:"curve",accounts:{}}])),
    listings:new ListingService(new InMemoryRepository<ListingRecord>(()=>at)),
    quotes:new RouteQuoteService({async quote(request) {return {state:"observed",context,value:{request,
      quote:{inAmount:request.amount},fees:{},expiry:{}}};}},tools),
  });
  for (const [id] of projects) market.review(id,"fixture-reviewer",at);
  return market;
}
function socialFixture() {
  const social = SocialBackend.memory(()=>seconds);
  const identity = (principalId:string):CommunityIdentity=>({principalId,credential:{id:"fixture-reader",scopes:["read"]},roles:[],chatProjects:[]});
  const viewer = identity("fixture-reader"), author = identity("fixture-author");
  social.service.upsertProfile(author,{handle:"orchard",displayName:"Orchard observer",bio:"Synthetic project notes",privacy:{visibility:"public"}});
  for (const visibility of ["public","private"] as const) social.service.publish(author,{kind:"ruff",
    text:visibility==="public" ? "The project published its December field notes." : "Private fixture journal entry.",
    link:{kind:"asset",id:"fixture-FIN"},visibility});
  social.service.upsertProfile(viewer,{handle:"reader",displayName:"Fixture reader",bio:"Archive participant"});
  const hidden = social.service.publish(viewer,{kind:"ruff",text:"Suppressed fixture original.",link:{kind:"asset",id:"fixture-FIN"},visibility:"public"});
  const moderator:CommunityIdentity={...identity("fixture-moderator"),roles:[{role:"bark-moderator"}]};
  const action=social.moderation.moderate(moderator,{id:"fixture-action",target:{kind:"post",id:hidden.id},action:"hide",ground:"spam",reason:"Duplicate project note"});
  social.moderation.appeal(viewer,"fixture-appeal",action.id,"Review the duplicate classification");
  return {feed:(asset:string)=>social.service.feed(viewer,"asset",asset),profile:()=>social.service.profile(viewer,author.principalId),
    actions:()=>social.moderation.ownActions(viewer),appeals:()=>social.moderation.ownAppeals(viewer)};
}
function paperArchive() {
  const ledger = new PaperLedger(42);
  const account = ledger.createAccount("paper-fixture-reader",seconds*1000);
  const order:PaperOrder = {mode:"paper",accountId:account.id,id:"paper:order:field-notes",disclosure:account.disclosure,
    baseAssetId:"paper-finch",baseUnits:10n,side:"buy",quoteRequestId:"fixture-paper-review",createdAtMs:account.openedAtMs+1};
  const allInQuoteUnits = 125n;
  const simulation = new ReferenceSimulator(account.disclosure.seed).simulate(order,{status:"observed",value:{
    mode:"paper",accountId:account.id,orderId:order.id,requestId:order.quoteRequestId,baseAssetId:order.baseAssetId,
    side:order.side,baseUnits:order.baseUnits,allInQuoteUnits,quotedAtMs:order.createdAtMs}});
  if (simulation.status!=="filled") throw Error("Paper fixture unavailable");
  ledger.registerOrder(order);
  const receipt = ledger.recordFill(simulation.fill);
  const previous = ledger.snapshot(account.id);
  const next = ledger.resetAccount(account.id,simulation.fill.filledAtMs+1);
  return {synthetic:true,mode:account.mode,model:account.disclosure.model,seed:account.disclosure.seed,
    delayMs:account.disclosure.latencyModel.delayMs,asset:order.baseAssetId,quantity:String(order.baseUnits),
    quoteAsset:account.quoteAsset,allIn:String(allInQuoteUnits),receipt:receipt.kind,at:new Date(receipt.atMs).toISOString(),
    previousStatus:ledger.snapshot(account.id).status,previousCash:String(previous.balance.quoteUnits),
    nextStatus:ledger.snapshot(next.id).status,nextCash:String(ledger.snapshot(next.id).balance.quoteUnits)};
}
export type PaperArchive = ReturnType<typeof paperArchive>;
export function releaseTwoFixture() {
  if (process.env.NODE_ENV==="production") requireDecision(requireAssumption("ASSUME-Q07-BARK-LAUNCHED-ONLY").question);
  const { profile } = requireAssumption("ASSUME-Q07-BARK-LAUNCHED-ONLY");
  const listing = profile === "test" ? listingHistory() : null;
  requireAssumption("DECISION-Q14-INFORMATIONAL-ALERTS");
  requireAssumption("ASSUME-Q09-NO-CALIBRATION-SOURCE");
  const market = marketFixture(), social = socialFixture(), paper = paperArchive();
  const read = async (url:URL):Promise<unknown>=>{
    const params = url.searchParams;
    const allowed = url.pathname.endsWith("/quote") ? ["amount","inputMint","outputMint","network"] :
      url.pathname==="/market/search" ? ["q","sort","limit"] : url.pathname==="/market/discovery" ? ["sort","limit"] : [];
    if ([...params.keys()].some(key=>!allowed.includes(key) || params.getAll(key).length!==1)) return null;
    if (url.pathname==="/market/discovery" || url.pathname==="/market/search") {
      const q = params.get("q") ?? "", sort = (params.get("sort") ?? "recency") as MarketSort;
      if (q.length>128 || /[\u0000-\u001f\u007f]/.test(q) || !MARKET_SORTS.includes(sort)) return null;
      const limit=params.get("limit") ?? "50";
      if (!/^[1-9][0-9]{0,2}$/.test(limit) || Number(limit)>200) return null;
      return market.search(q,sort,Number(limit));
    }
    const match = /^\/market\/projects\/([^/]+)(?:\/(evidence|holders|quote))?$/.exec(url.pathname);
    if (match) {
      const id = decodeURIComponent(match[1]!);
      const project = market.project(id);
      if (project?.listing.value?.status!=="listed") return null;
      switch(match[2]) {
        case "evidence":return market.evidence(id,seconds);
        case "holders":return market.holders(id);
        case "quote":{
          const amount=params.get("amount");
          if (!amount || !/^[1-9][0-9]{0,127}$/.test(amount) || params.get("network")!=="simulation" ||
              params.get("inputMint")!=="fixture-credit" || params.get("outputMint")!==project.address.value?.address) return null;
          return market.quote(id,{amount:BigInt(amount),inputMint:"fixture-credit",outputMint:project.address.value.address,network:"simulation"});
        }
        default:return project;
      }
    }
    switch(url.pathname) {
      case "/social/feed/asset/fixture-FIN":return social.feed("fixture-FIN");
      case "/social/feed/asset/fixture-ALM":return social.feed("fixture-ALM");
      case "/social/profiles/fixture-author":return social.profile();
      case "/social/moderation":return social.actions();
      case "/social/appeals":return social.appeals();
      case "/fixtures/stale.synthetic.json":
      case "/fixtures/partial.synthetic.json": {
        const {results} = market.search("", "recency", 50);
        const fresh = {observedAt: seconds, examined: results.length, total: results.length};
        return scenarioObservation(fresh, url.pathname === "/fixtures/stale.synthetic.json" ? "stale" : "partial");
      }
      case "/fixtures/paper":return paper;
      case "/fixtures/listing-history.synthetic.json":return listing ?? requireDecision(requireAssumption("ASSUME-Q07-BARK-LAUNCHED-ONLY").question);
      default:return null;
    }
  };
  return async (url: URL) => {
    const data = await read(url);
    return data === null ? null : fixtureEnvelope(url, profile, data);
  };
}
