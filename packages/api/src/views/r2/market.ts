/** Pure selection of captured marketplace observations; never ranking, pricing or fee computation. */
import { researchEvidence } from "../../wire-market.js";
import { array, bool, choices, decimal, literal, nil, nonnegative, nullable, num, obj, query, ref, str, type WireRoute } from "../../wire-schema.js";
import { observedSeconds, pending, pendingSchema, r2Envelope, r2EnvelopeSchema, r2ModeQuery, unavailable, unavailableSchema, type R2Mode } from "./common.js";

type State = "observed" | "unknown" | "unavailable";
type Kind = "fact" | "interpretation" | "risk" | "prediction";
interface Coverage { readonly examined: number | null; readonly total: number | null }
type Confidence = { readonly basis: "source-reported"; readonly score: number } |
  { readonly basis: "heuristic"; readonly level: "low" | "medium" | "high" };
interface Card {
  readonly detector: string;
  readonly labels: { readonly total: number; readonly rug: number; readonly unclear: number; readonly survivor: number };
  readonly heldOutValidated: false;
  readonly calibrationReference: null;
  readonly caveats: readonly string[];
}
interface Freshness { readonly ageSeconds: number | null; readonly limitSeconds: number | null; readonly state: "unknown"|"stale"|"fresh" }
interface Age extends Omit<Freshness, "state"> {
  readonly observedAt: number | null;
  readonly asOf: number | null;
  readonly freshness: Freshness["state"];
}
export interface MarketObservation<T> {
  readonly kind: Kind;
  readonly state: State;
  readonly value: T | null;
  readonly source: string | null;
  readonly observedAt: number | null;
  readonly method: string;
  readonly coverage: Coverage;
  readonly confidence: Confidence | null;
  readonly modelCard: Card | null;
  readonly freshness?: Freshness;
}
const card = obj({ detector: str, labels: obj({ total: nonnegative, rug: nonnegative, unclear: nonnegative, survivor: nonnegative }),
  heldOutValidated: literal(false), calibrationReference: nil, caveats: array(str) });
/** Reuse the research observation shape, but expose the bounded method-card subset only. */
const e = (value: Parameters<typeof researchEvidence>[0]) => {
  const schema = researchEvidence(value);
  return { oneOf: schema.oneOf!.map(branch => ({ ...branch, properties: { ...branch.properties!, modelCard: nullable(card) } })) };
};
const bad = (): never => { throw new TypeError("Invalid captured market observation"); };
const finite = (n: number): number => Number.isFinite(n) ? n : bad();
const count = (n: number): number => Number.isSafeInteger(n) && n >= 0 && !Object.is(n, -0) ? n : bad();
const nonneg = (n: number): number => finite(n) >= 0 ? n : bad();
/** A duration, such as an age or an age limit. */
const span = (n: number | null): number | null => n === null ? null : nonneg(n);
/** An observation time under the shared R2 rule. This wire carries a JSON number, so the fraction stays exact. */
const at = (n: number): number => observedSeconds(n) ?? bad();
const stamp = (n: number | null): number | null => n === null ? null : at(n);
/** The two hidden-character classes of `neutralText` in @bark/evidence. The first draws nothing, so it is
 * dropped while matching and kept in the served text. The second breaks or reorders the text around it. */
const INVISIBLE = /[\p{Default_Ignorable_Code_Point}\u2800]/gu;
const DISRUPTIVE = /[\p{Cc}\p{Zl}\p{Zp}\p{Bidi_Control}]/u;
const text = (s: string): string => {
  if (typeof s !== "string" || DISRUPTIVE.test(s)) return bad();
  const seen = s.normalize("NFKC").replace(INVISIBLE, "");
  return seen.trim() !== "" && !/safe|clean|trusted|scam/i.test(seen) ? s : bad();
};
const label = <T extends string>(s: T, valid: readonly T[]): T => valid.includes(s) ? s : bad();
function coverage(c: Coverage): Coverage {
  const examined = c.examined === null ? null : count(c.examined), total = c.total === null ? null : count(c.total);
  if (examined !== null && total !== null && examined > total) return bad();
  return { examined, total };
}
function confidence(c: Confidence | null): Confidence | null {
  if (c === null) return null;
  if (c.basis === "source-reported" && nonneg(c.score) <= 1) return { basis: c.basis, score: c.score };
  if (c.basis === "heuristic") return { basis: c.basis, level: label(c.level, ["low","medium","high"]) };
  return bad();
}
function modelCard(c: Card | null): Card | null {
  if (c === null) return null;
  if (c.heldOutValidated !== false || c.calibrationReference !== null) return bad();
  const { total, rug, unclear, survivor } = c.labels;
  return { detector: text(c.detector), labels: {total: count(total), rug: count(rug), unclear: count(unclear), survivor: count(survivor)},
    heldOutValidated: false, calibrationReference: null, caveats: c.caveats.map(text) };
}
function freshness(f: Freshness): Freshness {
  return { ageSeconds: span(f.ageSeconds), limitSeconds: span(f.limitSeconds),
    state: label(f.state, ["unknown","fresh","stale"]) };
}
function age(a: Age): Age {
  return { observedAt: stamp(a.observedAt), asOf: stamp(a.asOf), ageSeconds: span(a.ageSeconds),
    limitSeconds: span(a.limitSeconds), freshness: label(a.freshness,["unknown","fresh","stale"]) };
}
export function marketObservation<T,U>(input: MarketObservation<T>, select: (value: T) => U): MarketObservation<U> {
  const kind = label(input.kind, ["fact","interpretation","risk"]);
  const state = label(input.state, ["observed","unknown","unavailable"]);
  if ((state === "observed") !== (input.value !== null) || (state !== "observed" && input.confidence !== null)) return bad();
  return { kind, state, value: state === "observed" ? select(input.value!) : null,
    source: input.source === null ? null : text(input.source), observedAt: stamp(input.observedAt),
    method: text(input.method), coverage: coverage(input.coverage), confidence: confidence(input.confidence),
    modelCard: modelCard(input.modelCard), ...(input.freshness === undefined ? {} : {freshness: freshness(input.freshness)}) };
}
export function missingMarketObservation<T>(method: string, state: "unknown" | "unavailable" = "unknown"): MarketObservation<T> {
  return { kind:"fact", state, value:null, source:null, observedAt:null, method, coverage:{examined:null,total:null},confidence:null,modelCard:null };
}
const observed = (entry: MarketObservation<unknown>) => entry.state === "observed";
const units = (n: bigint): string => typeof n === "bigint" && n >= 0n ? n.toString() : bad();
const address = (a: { readonly chain: string; readonly address: string }) => ({chain:text(a.chain), address:ident(a.address)});
type Address = ReturnType<typeof address>;
const addressSchema = obj({chain:str, address:str});
const sorts = ["recency","volume","holders","graduationProgress"] as const;
type Sort = typeof sorts[number];
const orders = ["exact-address","selected-data-desc","prefix","approximate-prefix","project-id-asc"] as const;
type Ordering = typeof orders[number];
const listingStatuses = ["listed","pending","refused","delisted"] as const;
const admissionReasons = ["bark-origin-observed","external-origin-observed","origin-not-established","configured-policy"] as const;
const delistReasons = ["owner-request","listing-policy","source-unavailable","administrative"] as const;
interface Listing {
  readonly status: typeof listingStatuses[number];
  readonly admission: { readonly state: "admitted" | "pending" | "refused"; readonly reason: typeof admissionReasons[number];
    readonly evidenceReferences: readonly { readonly id:string; readonly source:string; readonly observedAt:string }[] };
  readonly originState: State;
  readonly delistReason: typeof delistReasons[number] | null;
  readonly history: readonly { readonly action:"admission"|"delist"; readonly at:string; readonly reason:typeof admissionReasons[number]|typeof delistReasons[number]; readonly status:typeof listingStatuses[number] }[];
}
function selectListing(l: Listing): Listing {
  return { status: label(l.status, listingStatuses), admission: { state:label(l.admission.state, ["admitted","pending","refused"]),
    reason: label(l.admission.reason, admissionReasons), evidenceReferences:l.admission.evidenceReferences.map(r => ({id:ident(r.id),source:text(r.source),observedAt:text(r.observedAt)})) },
    originState:label(l.originState,["observed","unknown","unavailable"]),
    delistReason:l.delistReason === null ? null : label(l.delistReason,delistReasons),
    history:l.history.map(h => ({action:label(h.action,["admission","delist"]),at:text(h.at),
      reason:label(h.reason,[...admissionReasons,...delistReasons]),status:label(h.status,listingStatuses)})) };
}
type ListingEvidence = MarketObservation<Listing>;
const listing = e(ref("PublicMarketListing"));
/** Default policy is the only supported catalog/preview eligibility; this is
 * consumption of a recorded decision, never a new admission evaluation. */
export function recordedDefaultListing(entry: ListingEvidence): boolean {
  const l = entry.value;
  return entry.state === "observed" && l !== null && l.status === "listed" && l.originState === "observed" &&
    l.admission.state === "admitted" && l.admission.reason === "bark-origin-observed" && l.admission.evidenceReferences.length > 0;
}
type Commitment = "confirmed"|"finalized";
type Group = "new"|"near-graduation"|"graduated"|"unknown";
interface StreamCoverage {
  readonly chain:string; readonly commitment: Commitment; readonly window: {readonly from:number;readonly to:number};
  readonly coverage:"partial"; readonly missingSlots:number;
  readonly gaps:readonly {readonly from:number;readonly to:number;readonly status:"unknown";readonly coverage:"unknown";
    readonly source:null;readonly observedAt:null;readonly evidence:null;readonly commitment:Commitment}[];
}
type FieldAges = { readonly name:Age; readonly symbol:Age; readonly address:Age; readonly stage:Age;
  readonly rankingInputs:{ readonly [K in Sort]:Age } };
export interface MarketRowSource {
  readonly id:string; readonly name:MarketObservation<string>; readonly symbol:MarketObservation<string>; readonly address:MarketObservation<Address>;
  readonly rankingInputs:{ readonly [K in Sort]: MarketObservation<number> };
  readonly listing:ListingEvidence; readonly commitment:Commitment; readonly stage:MarketObservation<string>;
  readonly group:Group; readonly streamCoverage:MarketObservation<StreamCoverage>; readonly fieldAges:FieldAges; readonly projectionAge:Age;
}
const stream = (s: StreamCoverage): StreamCoverage => ({
  chain:text(s.chain), commitment:label(s.commitment,["confirmed","finalized"]),
  window:{from:count(s.window.from),to:count(s.window.to)},coverage:label(s.coverage,["partial"]), missingSlots:count(s.missingSlots),
  gaps:s.gaps.map(g=>({from:count(g.from),to:count(g.to),status:label(g.status,["unknown"]),coverage:label(g.coverage,["unknown"]),
    source:null,observedAt:null,evidence:null,commitment:label(g.commitment,["confirmed","finalized"])})),
});
const bps = (n:number) => count(n)<=10_000 ? n : bad();
function row(input: MarketRowSource) {
  const r = input.rankingInputs, a = input.fieldAges;
  return { id:ident(input.id),name:marketObservation(input.name,shown),symbol:marketObservation(input.symbol,shown),address:marketObservation(input.address,address),
    rankingInputs:{ recency:marketObservation(r.recency,at),volume:marketObservation(r.volume,nonneg),holders:marketObservation(r.holders,count),
      graduationProgress:marketObservation(r.graduationProgress,bps) },
    listing:marketObservation(input.listing,selectListing),commitment:label(input.commitment,["confirmed","finalized"]),
    stage:marketObservation(input.stage,text),group:label(input.group,["new","near-graduation","graduated","unknown"]),
    streamCoverage:marketObservation(input.streamCoverage,stream),projectionAge:age(input.projectionAge),
    fieldAges:{name:age(a.name),symbol:age(a.symbol),address:age(a.address),stage:age(a.stage),
      rankingInputs:{recency:age(a.rankingInputs.recency),volume:age(a.rankingInputs.volume),holders:age(a.rankingInputs.holders),
        graduationProgress:age(a.rankingInputs.graduationProgress)}} };
}
const ageSchema = ref("MarketObservationAge");
const rankAges = obj({recency:ageSchema,volume:ageSchema,holders:ageSchema,graduationProgress:ageSchema});
const fieldAges = { name:ageSchema,symbol:ageSchema,address:ageSchema,stage:ageSchema,rankingInputs:rankAges };
const rank = obj({recency:e(num),volume:e(num),holders:e(nonnegative),graduationProgress:e(nonnegative)});
const commitment = choices("confirmed","finalized");
const streamSchema = obj({chain:str,commitment,window:obj({from:nonnegative,to:nonnegative}),coverage:literal("partial"),
  missingSlots:nonnegative,gaps:array(obj({from:nonnegative,to:nonnegative,status:literal("unknown"),coverage:literal("unknown"),
    source:nil,observedAt:nil,evidence:nil,commitment}))});
const rowFields = {id:str,name:e(str),symbol:e(str),address:e(addressSchema),rankingInputs:rank,
  listing,commitment,stage:e(str),group:choices("new","near-graduation","graduated","unknown"),streamCoverage:e(streamSchema),
  fieldAges:obj(fieldAges),projectionAge:ageSchema};
const matches = ["exact-address","prefix","approximate-prefix","browse"] as const;
export interface MarketSearchSource {
  readonly sort:Sort; readonly query:string; readonly ordering:readonly Ordering[]; readonly rankingInputs:readonly Sort[];
  readonly total:number; readonly results:readonly (MarketRowSource&{readonly match:typeof matches[number]})[];
  readonly state: State; readonly coverage:Coverage;
}
const staleRow = (r:MarketRowSource) => r.projectionAge.freshness==="stale" ||
  [r.fieldAges.name,r.fieldAges.symbol,r.fieldAges.address,r.fieldAges.stage,...Object.values(r.fieldAges.rankingInputs)].some(a=>a.freshness==="stale");
export function buildMarketplace(mode:R2Mode, input:MarketSearchSource, limit:number) {
  const state=label(input.state,["observed","unknown","unavailable"]);
  // Do not silently broaden a catalog or substitute a differently scoped source.
  if (input.results.some(r=>!recordedDefaultListing(r.listing)) || (state!=="observed" && input.results.length!==0) ||
      count(input.total)<input.results.length || input.results.length>count(limit)) return bad();
  const results=input.results.flatMap(served);
  const incomplete=results.some(r=>[r.name,r.symbol,r.address,r.stage,...Object.values(r.rankingInputs)].some(v=>!observed(v)));
  return r2Envelope("R2-01",mode,state!=="observed"?"partial":results.some(staleRow)?"stale":results.length<input.results.length?"partial":results.length===0?"empty":incomplete?"partial":"observed",{
    query:typeof input.query==="string" && input.query.length<=128 && !/[\u0000-\u001f\u007f]/.test(input.query)?input.query:bad(),sort:label(input.sort,sorts),ordering:input.ordering.map(o=>label(o,orders)),
    rankingInputs:input.rankingInputs.map(s=>label(s,sorts)),sourceState:state,coverage:coverage(input.coverage),resultLimit:limit,
    localResultCount:state==="observed"?results.length:null, matchingCount:state==="observed"?input.total:null, results,
    listingMeaning:"administrative-not-endorsement" as const, watchlist:unavailable("conditional extension; Q14"),
  });
}
const marketplaceSchema=r2EnvelopeSchema("R2-01",obj({query:str,sort:choices(...sorts),ordering:array(choices(...orders)),
  rankingInputs:array(choices(...sorts)),sourceState:choices("observed","unknown","unavailable"),coverage:ref("ResearchCoverage"),
  resultLimit:nonnegative,localResultCount:nullable(nonnegative),matchingCount:nullable(nonnegative),results:array(obj({...rowFields,match:choices(...matches)})),
  listingMeaning:literal("administrative-not-endorsement"),watchlist:unavailableSchema}));

const intervals=["1m","5m","15m","1h","4h","1d"] as const;
const markers=["launch","graduation","fee-change","reserve-release"] as const;
interface MarketChartSource {
  readonly interval:typeof intervals[number];
  readonly candles:readonly {readonly time:number;readonly open:number;readonly high:number;readonly low:number;readonly close:number;
    readonly trades:number;readonly quoteMint?:string;readonly quoteDecimals?:number|null}[];
  readonly markers:readonly {readonly time:number;readonly kind:typeof markers[number];readonly label:string}[];
}
interface MarketTradeSource {
  readonly id:string; readonly blockTime:number; readonly price:MarketObservation<number>;
  readonly side:MarketObservation<"buy"|"sell">; readonly pool:MarketObservation<string>;
}
export interface MarketProjectSource extends MarketRowSource {
  readonly priceUsd:MarketObservation<number>; readonly liquidityUsd:MarketObservation<number>;
  readonly chart:MarketObservation<MarketChartSource>;readonly history:MarketObservation<readonly MarketObservation<MarketTradeSource>[]>;
  readonly fieldAges:FieldAges & {readonly priceUsd:Age;readonly liquidityUsd:Age;readonly chart:Age;readonly history:Age};
}
const chart=(c:MarketChartSource)=>({ interval:label(c.interval,intervals),candles:c.candles.map(v=>({
  time:at(v.time),open:nonneg(v.open),high:nonneg(v.high),low:nonneg(v.low),close:nonneg(v.close),trades:count(v.trades),
  quoteMint:v.quoteMint===undefined?null:ident(v.quoteMint),quoteDecimals:v.quoteDecimals==null?null:count(v.quoteDecimals),
})),markers:c.markers.map(v=>({time:at(v.time),kind:label(v.kind,markers),label:text(v.label)})) });
const chartSchema=obj({interval:choices(...intervals),candles:array(obj({time:num,open:num,high:num,low:num,close:num,trades:nonnegative,
  quoteMint:nullable(str),quoteDecimals:nullable(nonnegative)})),markers:array(obj({time:num,kind:choices(...markers),label:str}))});
const trade=(t:MarketTradeSource)=>({id:ident(t.id),blockTime:at(t.blockTime),price:marketObservation(t.price,nonneg),
  side:marketObservation(t.side,s=>label(s,["buy","sell"])),pool:marketObservation(t.pool,ident)});
const historySchema=e(array(e(obj({id:str,blockTime:num,price:e(num),side:e(choices("buy","sell")),pool:e(str)}))));
const networks=["simulation","devnet","localnet"] as const;
export interface PreviewRequest {
  readonly inputMint:string;readonly outputMint:string;readonly amount:bigint;readonly network:typeof networks[number];
}
interface RouteStep {
  readonly ammKey:string;readonly label:string;readonly inputMint:string;readonly outputMint:string;
  readonly inAmount:bigint;readonly outAmount:bigint;readonly percent:number;readonly updateContextSlot:number|null;
}
interface PreviewFields {
  readonly inAmount:MarketObservation<bigint>;readonly outAmount:MarketObservation<bigint>;readonly otherAmountThreshold:MarketObservation<bigint>;
  readonly slippageBps:MarketObservation<number>;readonly priceImpactPct:MarketObservation<number>;readonly swapUsdValue:MarketObservation<number>;
  readonly contextSlot:MarketObservation<number>;readonly timeTaken:MarketObservation<number>;readonly routePlan:MarketObservation<readonly RouteStep[]>;
}
export interface PreviewSource {
  readonly projectId:string;readonly listing:ListingEvidence;readonly state:State;readonly coverage:Coverage;
  readonly preview:null|{readonly kind:"route-quote-preview";readonly request:PreviewRequest;readonly state:State;readonly coverage:Coverage;
    readonly quote:PreviewFields;
    readonly fees:{readonly feeBps:MarketObservation<number>;readonly feeMint:MarketObservation<string>;readonly signatureFeeLamports:MarketObservation<bigint>;
      readonly prioritizationFeeLamports:MarketObservation<bigint>;readonly rentFeeLamports:MarketObservation<bigint>};
    readonly expiry:{readonly expiresAt:MarketObservation<number>;readonly lastValidBlockHeight:MarketObservation<bigint>};
  };
}
function sameRequest(a:PreviewRequest,b:PreviewRequest):boolean {
  return a.inputMint===b.inputMint && a.outputMint===b.outputMint && a.amount===b.amount && a.network===b.network;
}
export function boundPreviewRequest(project:MarketProjectSource, request:PreviewRequest):boolean {
  const a=project.address;
  const id=(v:string)=>typeof v==="string" && v.length>0 && v.length<=128 && !/[\s/\\\u0000-\u001f\u007f]/.test(v);
  return id(request.inputMint)&&id(request.outputMint)&&request.inputMint!==request.outputMint&&
    typeof request.amount==="bigint"&&request.amount>0n&&request.amount.toString().length<=128&&networks.includes(request.network)&&
    recordedDefaultListing(project.listing) && a.state==="observed" && a.value!==null &&
    (a.value.address===request.inputMint || a.value.address===request.outputMint) &&
    (a.value.chain==="solana" || a.value.chain.startsWith("solana-")) &&
    (request.network==="simulation" || a.value.chain==="solana-"+request.network);
}
function selectPreview(input:PreviewSource,project:MarketProjectSource,requested:PreviewRequest) {
  if (input.projectId!==project.id || !recordedDefaultListing(input.listing) || !boundPreviewRequest(project,requested)) return bad();
  const p=input.preview;
  if(p===null) return null;
  if(p.kind!=="route-quote-preview" || !sameRequest(p.request,requested) ||
    (p.quote.inAmount.state==="observed" && p.quote.inAmount.value!==requested.amount)) return bad();
  const q=p.quote,f=p.fees,x=p.expiry,r=p.request;
  return { kind:"route-quote-preview" as const, request:{inputMint:ident(r.inputMint),outputMint:ident(r.outputMint),amount:units(r.amount),network:label(r.network,networks)},
    state:label(p.state,["observed","unknown","unavailable"]),coverage:coverage(p.coverage),
    quote:{inAmount:marketObservation(q.inAmount,units),outAmount:marketObservation(q.outAmount,units),otherAmountThreshold:marketObservation(q.otherAmountThreshold,units),
      slippageBps:marketObservation(q.slippageBps,bps), priceImpactPct:marketObservation(q.priceImpactPct,finite), swapUsdValue:marketObservation(q.swapUsdValue,nonneg),
      contextSlot:marketObservation(q.contextSlot,count),timeTaken:marketObservation(q.timeTaken,nonneg),routePlan:marketObservation(q.routePlan,steps=>steps.map(s=>({
        ammKey:ident(s.ammKey),label:text(s.label),inputMint:ident(s.inputMint),outputMint:ident(s.outputMint),inAmount:units(s.inAmount),outAmount:units(s.outAmount),
        percent:nonneg(s.percent)<=100?s.percent:bad(),updateContextSlot:s.updateContextSlot===null?null:count(s.updateContextSlot),
      })))},
    fees:{feeBps:marketObservation(f.feeBps,bps),feeMint:marketObservation(f.feeMint,ident),signatureFeeLamports:marketObservation(f.signatureFeeLamports,units),
      prioritizationFeeLamports:marketObservation(f.prioritizationFeeLamports,units),rentFeeLamports:marketObservation(f.rentFeeLamports,units)},
    expiry:{expiresAt:marketObservation(x.expiresAt,nonneg),lastValidBlockHeight:marketObservation(x.lastValidBlockHeight,units)},
  };
}
const previewSchema=obj({kind:literal("route-quote-preview"),request:obj({inputMint:str,outputMint:str,amount:decimal,network:choices(...networks)}),
  state:choices("observed","unknown","unavailable"),coverage:ref("ResearchCoverage"),quote:obj({inAmount:e(decimal),outAmount:e(decimal),otherAmountThreshold:e(decimal),
    slippageBps:e(nonnegative),priceImpactPct:e(num),swapUsdValue:e(num),contextSlot:e(nonnegative),timeTaken:e(num),routePlan:e(array(obj({
      ammKey:str,label:str,inputMint:str,outputMint:str,inAmount:decimal,outAmount:decimal,percent:num,updateContextSlot:nullable(nonnegative)})))}),
  fees:obj({feeBps:e(nonnegative),feeMint:e(str),signatureFeeLamports:e(decimal),prioritizationFeeLamports:e(decimal),rentFeeLamports:e(decimal)}),
  expiry:obj({expiresAt:e(num),lastValidBlockHeight:e(decimal)})});
/** All shown amounts are reported raw observations; no relation between fee/amount fields is derived. */
export function buildTerminal(mode:R2Mode,project:MarketProjectSource,request?:PreviewRequest,preview?:PreviewSource|null){
  let selected:ReturnType<typeof selectPreview>=null;
  // Optional panel cannot imply validity, permission or scope. A stale or
  // mismatched response is discarded (not substituted with another preview).
  if(mode!=="paper" && request!==undefined && preview!=null){
    try { selected=selectPreview(preview,project,request); } catch { selected=null; }
  }
  const stale=staleRow(project)||[project.fieldAges.priceUsd,project.fieldAges.liquidityUsd,project.fieldAges.chart,project.fieldAges.history].some(a=>a.freshness==="stale");
  return r2Envelope("R2-02",mode,stale?"stale":!recordedDefaultListing(project.listing)?"blocked":"partial",{
    project:row(project), priceUsd:marketObservation(project.priceUsd,nonneg),liquidityUsd:marketObservation(project.liquidityUsd,nonneg),
    chart:marketObservation(project.chart,chart),history:marketObservation(project.history,rows=>rows.map(r=>marketObservation(r,trade))),
    fieldAges:{priceUsd:age(project.fieldAges.priceUsd),liquidityUsd:age(project.fieldAges.liquidityUsd),chart:age(project.fieldAges.chart),history:age(project.fieldAges.history)},
    chartAndAmounts:unavailable("unqualified series, window and denomination mapping; no computed volume or trade amounts"),
    priceMeaning:"indicative-only" as const, disclosureRegions:["identity","warnings","authority","fees"] as const,
    warnings:unavailable("qualified project warning observations not supplied"),authority:unavailable("qualified authority observations not supplied"),
    preview:{label:"non-binding" as const, state:request===undefined?"not-requested" as const:selected===null?"unavailable" as const:selected.state,
      data:selected, validity:unavailable("qualified provider expiry and block-height validity not established")},
    // TODO(frontier: F3): exact all-in review, consent, debit and receipt terms remain unavailable.
    executableQuote:pending("F3"),
    // TODO(frontier: F6): no qualified venue execution route, plan or transaction.
    execution:pending("F6"),
  });
}
const terminalSchema=r2EnvelopeSchema("R2-02",obj({project:obj(rowFields),priceUsd:e(num),liquidityUsd:e(num),chart:e(chartSchema),history:historySchema,
  fieldAges:obj({priceUsd:ageSchema,liquidityUsd:ageSchema,chart:ageSchema,history:ageSchema}),chartAndAmounts:unavailableSchema,
  priceMeaning:literal("indicative-only"),disclosureRegions:array(choices("identity","warnings","authority","fees")),warnings:unavailableSchema,
  authority:unavailableSchema,preview:obj({label:literal("non-binding"),state:choices("not-requested","unknown","unavailable","observed"),
    data:nullable(previewSchema),validity:unavailableSchema}),executableQuote:pendingSchema("F3"),execution:pendingSchema("F6")}));

interface RawFraction {readonly numerator:bigint;readonly denominator:bigint}
function fraction(f:RawFraction) {
  if(f.denominator<=0n || f.numerator>f.denominator) return bad();
  return {numerator:units(f.numerator),denominator:units(f.denominator)};
}
interface HolderSnapshot {
  readonly snapshotReference:string;readonly population:"token-accounts";readonly truncated:boolean;
  readonly accounts:readonly {readonly address:string;readonly amount:bigint}[];
  readonly observedSupply:bigint;
}
export interface HolderSource {
  readonly projectId:string;readonly snapshot:MarketObservation<HolderSnapshot>;readonly totalSupply:MarketObservation<bigint>;
  readonly supplyCoverage:MarketObservation<RawFraction>;readonly holderCount:MarketObservation<number>;
  readonly projectionAge:Age;readonly fieldAges:{readonly snapshot:Age;readonly totalSupply:Age;readonly supplyCoverage:Age;readonly holderCount:Age};
}
export interface IntelHolderSnapshot extends HolderSnapshot {
  readonly totalSupply:MarketObservation<bigint>;readonly observedShare:RawFraction|null;
}
type HolderPanelSource = MarketObservation<IntelHolderSnapshot>;
function selectSnapshot(s:HolderSnapshot) {
  return { snapshotReference:ident(s.snapshotReference),population:label(s.population,["token-accounts"]),
    truncated:typeof s.truncated==="boolean"?s.truncated:bad(),
    accounts:s.accounts.map(a=>({address:ident(a.address),rawBaseUnits:units(a.amount)})), observedRawBaseUnits:units(s.observedSupply) };
}
function holderSnapshot<O extends HolderSnapshot,T>(v:MarketObservation<O>, select:(s:O)=>T) {
  const selected=marketObservation(v,select);
  // For a truncated account snapshot the denominator is never a census claim.
  if(v.state==="observed" && v.value?.truncated) return {...selected,coverage:{examined:selected.coverage.examined,total:null}};
  return selected;
}
const fractionSchema=obj({numerator:decimal,denominator:decimal});
const snapshotFields={snapshotReference:str,population:literal("token-accounts"),
  truncated:{type:"boolean"} as const,accounts:array(obj({address:str,rawBaseUnits:decimal})),observedRawBaseUnits:decimal};
function selectHolders(s:HolderSource|null|undefined,project:MarketProjectSource) {
  if(project.address.state!=="observed" || s==null) return null;
  if(s.projectId!==project.id) return bad();
  return { snapshot:holderSnapshot(s.snapshot,selectSnapshot),totalSupply:marketObservation(s.totalSupply,units),
    supplyCoverage:marketObservation(s.supplyCoverage,fraction),holderCount:marketObservation(s.holderCount,count),
    projectionAge:age(s.projectionAge),fieldAges:{snapshot:age(s.fieldAges.snapshot),totalSupply:age(s.fieldAges.totalSupply),
      supplyCoverage:age(s.fieldAges.supplyCoverage),holderCount:age(s.fieldAges.holderCount)} };
}
const holdersSchema=obj({snapshot:e(obj(snapshotFields)),totalSupply:e(decimal),supplyCoverage:e(fractionSchema),holderCount:e(nonnegative),
  projectionAge:ageSchema,fieldAges:obj({snapshot:ageSchema,totalSupply:ageSchema,supplyCoverage:ageSchema,holderCount:ageSchema})});
function selectIntelHolders(s:HolderPanelSource|null|undefined,project:MarketProjectSource) {
  if(project.address.state!=="observed"||s==null) return null;
  return holderSnapshot(s,v=>({...selectSnapshot(v),totalSupply:marketObservation(v.totalSupply,units),
    observedShare:v.observedShare===null?null:fraction(v.observedShare)}));
}
const intelHoldersSchema=e(obj({...snapshotFields,totalSupply:e(decimal),observedShare:nullable(fractionSchema)}));

interface ResearchBundleSource {
  readonly subject:{readonly kind:"token";readonly mint:string}|{readonly kind:"developer";readonly wallet:string};
  readonly asOf:number;
  readonly entries:readonly MarketObservation<unknown>[];
  readonly grade:{readonly freshness:readonly {readonly index:number;readonly observedAt:number|null;readonly ageSeconds:number|null}[]};
}
export interface ResearchSource {
  readonly projectId:string;readonly state:State;readonly coverage:Coverage;readonly bundle:ResearchBundleSource|null;
  readonly projectionAge:Age;
}
const riskIds=["holder-concentration","bundled-entry","liquidity","holder-base","age"] as const;
type RiskId=typeof riskIds[number];
const asRecord=(x:unknown):Record<string,unknown> =>
  typeof x==="object" && x!==null && !Array.isArray(x)?x as Record<string,unknown>:bad();
const riskFactors=(input:unknown)=>{
  if(!Array.isArray(input)) return bad();
  return input.map(i=>{
    const f=asRecord(i);
    return {id:label(f.id as RiskId,riskIds),severity:nonneg(f.severity as number),weight:nonneg(f.weight as number)};
  });
};
const riskSchema=array(obj({id:choices(...riskIds),severity:num,weight:num}));
const venueNames=["curve","curveProgram","pool","poolProgram","stage","migrationTime","swapState"] as const;
const venueFacts=(input:unknown)=>{
  const v=asRecord(input);
  const select=(k:typeof venueNames[number],check=text)=>marketObservation(v[k] as MarketObservation<string>,check);
  // Pool-link identities/attribution are not supplied as a raw value.
  return {curve:select("curve",ident),curveProgram:select("curveProgram",ident),pool:select("pool",ident),poolProgram:select("poolProgram",ident),
    stage:select("stage"),migrationTime:select("migrationTime"),swapState:select("swapState")};
};
const venueSchema=obj(Object.fromEntries(venueNames.map(k=>[k,e(str)])));
function tradeMetrics(input:unknown,mint:string){
  const v=asRecord(input);
  if(v.mint!==mint) return bad();
  const n=(k:string)=>count(v[k] as number);
  return {mint:ident(mint),trades:n("trades"),buys:n("buys"),sells:n("sells"),reportedAttributed:n("reportedAttributed"),
    reportedUnattributed:n("reportedUnattributed"),amountIncomplete:n("amountIncomplete"),uniqueTraders:n("uniqueTraders"),
    firstTradeAt:stamp(v.firstTradeAt as number|null),lastTradeAt:stamp(v.lastTradeAt as number|null),
    orderUnknown:typeof v.orderUnknown==="boolean"?v.orderUnknown:bad()};
}
const metricsSchema=obj({mint:str,trades:nonnegative,buys:nonnegative,sells:nonnegative,reportedAttributed:nonnegative,
  reportedUnattributed:nonnegative,amountIncomplete:nonnegative,uniqueTraders:nonnegative,firstTradeAt:nullable(num),lastTradeAt:nullable(num),orderUnknown:bool});
const researchMethods=["market-intel.assessRisk","market-intel.deriveTokenMetrics","projection.venueFacts","market.evidence"] as const;
type SelectedEntry=MarketObservation<ReturnType<typeof riskFactors>|ReturnType<typeof venueFacts>|ReturnType<typeof tradeMetrics>|null>;
function selectEntry(input:MarketObservation<unknown>,mint:string):SelectedEntry|null {
  // No arbitrary provider payload, wallet attribution, owner identity, forecasts,
  // funding clusters or aggregate verdict. New methods need explicit DTO review.
  if(input.kind==="prediction"||!(researchMethods as readonly string[]).includes(input.method)) return null;
  if(input.method==="market-intel.assessRisk") {
    if(input.kind!=="risk") return bad();
    if(input.modelCard===null&&observed(input)) return marketObservation({...input,state:"unavailable",value:null,confidence:null},()=>null);
    return marketObservation(input,riskFactors);
  }
  if(input.method==="market-intel.deriveTokenMetrics"){
    if(input.kind!=="interpretation") return bad();
    if(input.modelCard===null&&observed(input)) return marketObservation({...input,state:"unavailable",value:null,confidence:null},()=>null);
    return marketObservation(input,v=>tradeMetrics(v,mint));
  }
  if(input.kind!=="fact") return bad();
  if(input.method==="projection.venueFacts") return marketObservation(input,venueFacts);
  if(observed(input)) return null;
  return marketObservation(input,()=>null);
}
function research(source:ResearchSource|null|undefined,project:MarketProjectSource) {
  if(source==null) return null;
  if(source.projectId!==project.id) return bad();
  const b=source.bundle;
  if(b===null||project.address.state!=="observed"||project.address.value===null) return null;
  if(b.subject.kind!=="token"||b.subject.mint!==project.address.value.address) return bad();
  const mint=b.subject.mint;
  const entries=b.entries.flatMap((entry,index)=>{
    const selected=selectEntry(entry,mint);
    if(selected===null) return [];
    const f=b.grade.freshness.find(x=>x.index===index);
    return [{ observation:selected,ageSeconds:f===undefined||f.observedAt!==entry.observedAt||entry.observedAt===null ? null:span(f.ageSeconds) }];
  });
  return {subject:{kind:"token" as const,mint:ident(mint)},asOf:at(b.asOf),projectionAge:age(source.projectionAge),
    sourceState:label(source.state,["observed","unknown","unavailable"]),coverage:coverage(source.coverage),
    // Quality counts describe only the selected observation set, not all data or the token.
    quality:entries.length===0?null:{observed:entries.filter(x=>x.observation.state==="observed").length,
      unknown:entries.filter(x=>x.observation.state==="unknown").length,unavailable:entries.filter(x=>x.observation.state==="unavailable").length},
    facts:entries.filter(x=>x.observation.kind==="fact"),interpretations:entries.filter(x=>x.observation.kind==="interpretation"),
    risks:entries.filter(x=>x.observation.kind==="risk"),
  };
}
const researchEntrySchema=obj({observation:e({oneOf:[riskSchema,venueSchema,metricsSchema]}),ageSeconds:nullable(num)});
const researchSchema=obj({subject:obj({kind:literal("token"),mint:str}),asOf:num,projectionAge:ageSchema,
  sourceState:choices("observed","unknown","unavailable"),coverage:ref("ResearchCoverage"),
  quality:nullable(obj({observed:nonnegative,unknown:nonnegative,unavailable:nonnegative})),
  facts:array(researchEntrySchema),interpretations:array(researchEntrySchema),risks:array(researchEntrySchema)});
/** Two independent holder sources are never pooled; attribution stays withheld. */
export function buildIntelligence(mode:R2Mode,project:MarketProjectSource,evidence?:ResearchSource|null,holders?:HolderSource|null,
  intelHolders?:HolderPanelSource|null) {
  const selectedResearch=research(evidence,project),selectedHolders=selectHolders(holders,project),selectedIntel=selectIntelHolders(intelHolders,project);
  const stale=staleRow(project)||selectedResearch?.projectionAge.freshness==="stale"||selectedHolders?.projectionAge.freshness==="stale"||
    selectedIntel?.freshness?.state==="stale"||Object.values(selectedHolders?.fieldAges??{}).some(a=>a.freshness==="stale");
  return r2Envelope("R2-03",mode,stale?"stale":"partial",{
    projectId:ident(project.id),address:marketObservation(project.address,address),commitment:label(project.commitment,["confirmed","finalized"]),
    listing:marketObservation(project.listing,selectListing),
    research:selectedResearch,holders:selectedHolders,intelHolders:selectedIntel,
    denomination:unavailable("raw token base units only; decimal precision not established"),
    developerHistory:unavailable("not available under current disclosure policy; Q05"),
    attribution:unavailable("not available under current disclosure policy; Q05"),
    disclosure:"observations-and-interpretations-not-verdicts" as const,
  });
}
const intelligenceSchema=r2EnvelopeSchema("R2-03",obj({projectId:str,address:e(addressSchema),commitment,listing,
  research:nullable(researchSchema),holders:nullable(holdersSchema),intelHolders:nullable(intelHoldersSchema),denomination:unavailableSchema,
  developerHistory:unavailableSchema,attribution:unavailableSchema,disclosure:literal("observations-and-interpretations-not-verdicts")}));
export function buildListingOps(mode:R2Mode,project:MarketProjectSource) {
  const listing=marketObservation(project.listing,selectListing);
  return r2Envelope("R2-10",mode,staleRow(project)?"stale":observed(listing)?"blocked":"partial",{
    projectId:ident(project.id),address:marketObservation(project.address,address),listing,projectionAge:age(project.projectionAge),
    // TODO(Q07): production listing operations, broader admission and appeal policy are not qualified.
    policy:"default-bark-origin-only" as const,policyMeaning:"administrative-not-trade-authority" as const,
    review:unavailable("read-only view; no admission review or mutation"),delist:unavailable("read-only view; no delist mutation"),
    appeal:unavailable("listing appeal policy not established"),
  });
}
const listingOpsSchema=r2EnvelopeSchema("R2-10",obj({projectId:str,address:e(addressSchema),listing,projectionAge:ageSchema,
  policy:literal("default-bark-origin-only"),policyMeaning:literal("administrative-not-trade-authority"),
  review:unavailableSchema,delist:unavailableSchema,appeal:unavailableSchema}));

export const marketSchemas={R2Marketplace:marketplaceSchema,R2Terminal:terminalSchema,R2Intelligence:intelligenceSchema,R2ListingOps:listingOpsSchema};
const identifier={...str,minLength:1,maxLength:128};
export const marketWire:Record<string,WireRoute>={
  "/v1/views/r2/marketplace":{query:{...r2ModeQuery,q:query({...str,maxLength:128}),sort:query(choices(...sorts)),
    limit:query({...nonnegative,minimum:1,maximum:200})},response:ref("R2Marketplace")},
  "/v1/views/r2/terminal/:projectId":{query:{...r2ModeQuery,inputMint:query(identifier),outputMint:query(identifier),
    amount:query({...decimal,pattern:"^[1-9][0-9]*$",maxLength:128}),network:query(choices(...networks))},response:ref("R2Terminal")},
  "/v1/views/r2/intelligence/:projectId":{query:r2ModeQuery,response:ref("R2Intelligence")},
  "/v1/views/r2/listing-ops/:projectId":{query:r2ModeQuery,response:ref("R2ListingOps")},
};
export type R2Marketplace=ReturnType<typeof buildMarketplace>;
export type R2Terminal=ReturnType<typeof buildTerminal>;
export type R2Intelligence=ReturnType<typeof buildIntelligence>;
export type R2ListingOps=ReturnType<typeof buildListingOps>;

/** `text` above screens wording that Bark or a source authors (methods, sources,
 * caveats, labels, stages). An identifier chosen outside Bark (project id, mint,
 * account, pool, program, reference) is not wording: one unbroken ASCII token is
 * validated by that format and passed through, and the listed terms are never
 * matched inside it. A value that is only such a term is not an identifier.
 * Anything else is judged as wording. */
function ident(s: string): string {
  const token = typeof s === "string" && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(s) && !/^(?:safe|clean|trusted|scam)$/i.test(s);
  return token ? s : text(s);
}
/** Creator-chosen display text (token name and symbol). It is served as the
 * attributed observation it is, with its source and method; it is not Bark's
 * wording, so only the blank and control-character checks apply. */
function shown(s: string): string {
  return typeof s === "string" && s.trim() !== "" && !/[\u0000-\u001f\u007f]/.test(s) ? s : bad();
}
/** One catalog row, or nothing when the row fails a field check. A failing row is
 * withheld on its own: the other rows are still served, and buildMarketplace then
 * reports "partial", never "empty" or "observed". */
function served(r: MarketSearchSource["results"][number]) {
  try { return [{ ...row(r), match: label(r.match, matches) }]; } catch { return []; }
}
/** The wording screen above, for a sibling contract that shows a source-authored label. Throws when it refuses. */
export { text as screenedMarketText };
