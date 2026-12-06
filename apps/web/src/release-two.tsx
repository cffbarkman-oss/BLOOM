import { useEffect, useRef, useState, type ReactNode } from "react";
import { BarkApiClient, type MarketProject, type MarketSearch, type ResearchCoverage, type ResearchFreshness, type ResearchModelCard } from "@bark/api-client";
import { unwrapFixture, type FixtureEnvelope } from "./fixture-envelope.synthetic.js";
import { observationAge, observationState, type Condition, type ArchiveObservation } from "./observation.synthetic.js";
import { StateBanner } from "./components.js";
import type { listingHistory } from "./listing-history.synthetic.js";
import type { PaperArchive } from "./release-two-fixture.js";

export const releaseTwoTitles = {
  market:"Marketplace", terminal:"Market project", intelligence:"Project intelligence", watchlist:"Watchlist",
  social:"Social project hub", profile:"Social profile", moderation:"Moderation and appeals",
  paper:"Paper account", practice:"Paper trade archive", listing:"Listing review", embed:"Embedded chart",
} as const;
type Screen = keyof typeof releaseTwoTitles;
export function isReleaseTwo(page:string):page is Screen {return Object.hasOwn(releaseTwoTitles,page);}
const paperLabel = "Paper — simulated results only; not live or verified performance.";
export function PaperBanner() {return <p className="scope" role="note">{paperLabel}</p>;}

function Links({pages}:{pages:Screen[]}) {
  return <nav className="related" aria-label="Release two destinations">{pages.map(page=>
    <a key={page} href={"#"+page}>{releaseTwoTitles[page]}</a>)}</nav>;
}
type FixtureRead = (url: string | URL, init?: RequestInit) => Promise<Response>;

function CompactLabel({text}:{text:string}) {
  return <span className="mobile-label" aria-hidden="true">{text}</span>;
}
function Read<T>({load,children}:{load:(client:BarkApiClient,signal:AbortSignal,read:FixtureRead)=>Promise<T>;children:(data:T)=>ReactNode}) {
  const [attempt,retry] = useState(0);
  const [result,set] = useState<{data:T; envelope:FixtureEnvelope}|{failed:string}|null>(null);
  // Callers key this panel by every input to the read. A new binding discards the old result.
  useEffect(()=>{
    const controller = new AbortController();
    let envelope: FixtureEnvelope;
    let failure = "Response validation failed.";
    const read: FixtureRead = async (input, init) => {
      const url = new URL(input, window.location.origin);
      failure = "Source unavailable.";
      const response = await fetch(url, {...init, signal:controller.signal, cache:"no-store",
        credentials:"omit", referrerPolicy:"no-referrer", redirect:"error"});
      if (!response.ok) {
        failure = response.status === 429 ? "Request limit reached." : response.status === 404
          ? "Selected record missing." : "Source unavailable.";
        throw Error(failure);
      }
      failure = "Response validation failed.";
      return unwrapFixture(response, url, body => { envelope = body; });
    };
    const client = new BarkApiClient(window.location.origin,(url,init)=>read(String(url),init));
    load(client,controller.signal,read).then(data=>{
      if (!controller.signal.aborted) set(envelope ? {data,envelope} : {failed:"Source qualification missing."});
    }, ()=>{if (!controller.signal.aborted) set({failed:failure});});
    return ()=>controller.abort();
  },[attempt]);
  if (!result) return <StateBanner state="loading">Reading the selected fixture observation. Source qualification pending.</StateBanner>;
  if ("failed" in result) return <StateBanner state="error">Fixture record unavailable for this view. {result.failed} No qualified observation.
    <button onClick={()=>{set(null);retry(n=>n+1);}}>Retry fixture read</button></StateBanner>;
  return <div data-fixture-synthetic={result.envelope.synthetic}><p>Simulation · Synthetic fixture · Execution profile · {result.envelope.profile}</p>{children(result.data)}</div>;
}
type Observation = {state:string;source:string|null;observedAt:number|null;method:string;coverage:ResearchCoverage;freshness?:ResearchFreshness;modelCard?:ResearchModelCard|null;value:unknown};
function Fact({label,item,display}:{label:string;item:Observation;display?:ReactNode}) {
  const value = display ?? (typeof item.value==="number" || typeof item.value==="string" ? String(item.value) : "Observed");
  return <div><dt>{label}</dt><dd>{item.modelCard && <p>Model limitations · {item.modelCard.detector}. Held-out validation unestablished.
      Historical labels: {item.modelCard.labels.total} ({item.modelCard.labels.rug} rug, {item.modelCard.labels.unclear} unclear,
      {" "}{item.modelCard.labels.survivor} survivor). {item.modelCard.caveats.join(" ")}</p>}
    {item.state==="observed" ? value : item.state}
    <small>{item.source ?? "Source unknown"} · {item.method} · {item.observedAt===null ? "Time unknown" : new Date(item.observedAt*1000).toISOString()}</small>
    <small>Examined {item.coverage.examined ?? "unknown"} / {item.coverage.total ?? "unknown"} · {item.freshness ?
      `Freshness: ${item.freshness.state} · Age: ${item.freshness.ageSeconds ?? "unknown"} seconds` : "Freshness not established"}</small></dd></div>;
}
function Market({select}:{select:(id:string)=>void}) {
  const field = useRef<HTMLInputElement>(null);
  const [query,edit] = useState(""), [sort,order] = useState<MarketSearch["sort"]>("recency");
  const [search,apply] = useState({q:"",sort}), [invalid,fail] = useState(false);
  return <section className="card"><h2>Listed project snapshot</h2><p>Assumed admission requires observed Bark launch origin. Listing describes catalog status only.</p>
    <form onSubmit={e=>{e.preventDefault();const bad=query.trim().length>128 || /[\u0000-\u001f\u007f]/.test(query);fail(bad);if (bad) field.current?.focus(); else apply({q:query.trim(),sort});}}>
      <label>Public token search<input ref={field} type="search" value={query} aria-invalid={invalid} aria-describedby={invalid ? "catalog-error" : undefined} onChange={e=>{edit(e.target.value);fail(false);}}/></label>
      <label>Order by<select value={sort} onChange={e=>order(e.target.value as MarketSearch["sort"])}>
        <option value="recency">Last activity</option><option value="volume">Reported volume</option>
        <option value="holders">Observed holders</option><option value="graduationProgress">Graduation progress</option></select></label>
      {invalid && <p role="alert" id="catalog-error">Public token search · Use up to 128 characters without control characters.</p>}<button>Search catalog</button>
      <button type="button" onClick={()=>{edit("");order("recency");apply({q:"",sort:"recency"});fail(false);}}>Reset search</button></form>
    <Read key={JSON.stringify(search)} load={c=>search.q ? c.request("GET /market/search",{query:search}) : c.request("GET /market/discovery",{query:{sort:search.sort}})}>
      {data=>data.state!=="observed" ? <StateBanner state={data.state === "unavailable" ? "error" : "partial"}>Catalog observations {data.state}. Examined {data.coverage.examined ?? "unknown"} / {data.coverage.total ?? "unknown"} · Freshness unknown.</StateBanner> : <>
        <p>Catalog coverage · Examined {data.coverage.examined ?? "unknown"} / {data.coverage.total ?? "unknown"} · Freshness unknown.</p>
        <p role="status">{data.results.length} matches displayed · snapshot limit 50 · unknown ranking inputs last</p>
        {!data.results.length && <p>No listed matches in this snapshot.</p>}
        {data.results.map(row=><article key={row.id}><h3><a href="#terminal" onClick={()=>select(row.id)}>{row.name.value ?? row.id} · {row.address.value?.address ?? "Address unknown"}</a></h3>
          <p>{row.match} · {row.commitment} · {row.listing.value?.status ?? "Listing unknown"}</p><dl className="facts">
          <Fact label="Ranking input" item={row.rankingInputs[data.sort]}/></dl></article>)}</>}</Read>
    <Links pages={["watchlist","social","paper","listing","embed"]}/></section>;
}
function Preview({project}:{project:MarketProject}) {
  const field = useRef<HTMLInputElement>(null);
  const [amount,edit] = useState(""),[request,set] = useState(""),[invalid,fail] = useState(false);
  const mint=project.address.value?.address;
  return <section><h2>Non-binding route preview</h2><p>Simulation · Read-only venue observation. Prices and costs may change.</p>
    {!mint || project.listing.value?.status!=="listed" ? <p>Route unavailable for this project.</p> : <>
      <form onSubmit={e=>{e.preventDefault();const valid=/^[1-9][0-9]{0,127}$/.test(amount);fail(!valid);if (!valid) field.current?.focus();set(valid ? amount : "");}}>
        <label>Input base units · fixture-credit · 0 decimals<input ref={field} aria-invalid={invalid} aria-describedby={invalid ? "preview-error" : undefined} inputMode="numeric" value={amount} onChange={e=>{edit(e.target.value);set("");fail(false);}}/></label>
        <p>Output · {mint} · synthetic token · 0 decimals</p>{invalid && <p role="alert" id="preview-error">Input base units · Enter 1 to 128 digits starting with a nonzero digit.</p>}
        <button>Preview route</button></form>{request && <Read key={request} load={async c=>{
          const query={amount:request,inputMint:"fixture-credit",outputMint:mint,network:"simulation"} as const;
          const result=await c.request("GET /market/projects/:projectId/quote",{params:{projectId:project.id},query});
          const preview=result.preview;
          if (!preview || result.projectId!==project.id || result.listing.value?.status!=="listed" ||
              Object.entries(query).some(([k,v])=>preview.request[k as keyof typeof query]!==v) ||
              (preview.quote.inAmount.state==="observed" && preview.quote.inAmount.value!==request)) throw Error("Unbound preview");
          return preview;
        }}>{preview=><><dl className="facts">{Object.entries({...preview.quote,...preview.fees,...preview.expiry}).map(([key,fact])=>
          <Fact key={key} label={key} item={fact}/>)}</dl><p>All-in cost and validity unknown. Authorization unavailable.</p></>}</Read>}</>}
    <a href="#project">Open launchpad curve terminal</a></section>;
}
function Project({id}:{id:string}) {
  return <Read load={async c=>{const p=await c.request("GET /market/projects/:projectId",{params:{projectId:id}});
    if(p.id!==id) throw Error("Project mismatch");return p;}}>{p=><section className="card">
    <h2>{p.name.value ?? p.id}</h2><p>{p.address.value?.chain} · {p.address.value?.address ?? "Address unknown"} · {p.commitment}</p>
    <dl className="facts"><Fact label="Listing status" item={p.listing} display={p.listing.value?.status}/>
      <Fact label="Observed stage" item={p.stage}/><Fact label="Indicative USD price" item={p.priceUsd}/>
      <Fact label="Indicative USD liquidity" item={p.liquidityUsd}/><Fact label="Price series" item={p.chart}/>
      <Fact label="Trade history" item={p.history} display={p.history.value?.length===0 ? "No recorded trades in this series" : undefined}/></dl>
    {p.chart.value && <table><caption>One-minute indicative candles · {p.address.value?.address} / fixture-credit · Synthetic</caption>
      <thead><tr>{["UTC","Open / high / low / close","Base volume (0 decimals)","Quote volume (0 decimals)"].map(h=><th key={h} scope="col">{h}</th>)}</tr></thead>
      <tbody>{p.chart.value.candles.map(row=><tr key={row.time}><th scope="row"><CompactLabel text="UTC"/>{new Date(row.time*1000).toISOString()}</th>
        <td><CompactLabel text="Open / high / low / close"/>{[row.open,row.high,row.low,row.close].join(" / ")}</td><td><CompactLabel text="Base volume (0 decimals)"/>{row.volumeBase} {p.address.value?.address}</td><td><CompactLabel text="Quote volume (0 decimals)"/>{row.volumeQuote} {row.quoteMint}</td></tr>)}</tbody></table>}
    <Preview project={p}/><Links pages={["intelligence","social","paper","listing","market"]}/></section>}</Read>;
}
function Intelligence({id}:{id:string}) {
  const params={projectId:id};
  return <section className="card"><h2>{id} evidence</h2><Read load={async c=>{
    const v=await c.request("GET /market/projects/:projectId/evidence",{params});if(v.projectId!==id) throw Error("Scope mismatch");return v;
  }}>{v=><><h3>Research observations</h3><dl className="facts">{!v.bundle && <div><dt>Evidence bundle</dt><dd>{v.state} · Coverage unknown</dd></div>}{v.bundle?.entries.map((entry,i)=>
    <Fact key={i} item={entry} label={entry.kind+" · "+entry.method}/>)}</dl><p>Detector calibration unavailable. Developer attribution withheld.</p></>}</Read>
    <h3>Holder population</h3><Read load={async c=>{const v=await c.request("GET /market/projects/:projectId/holders",{params});
      if(v.projectId!==id) throw Error("Scope mismatch");return v;}}>{v=><dl className="facts">
      <Fact label="Token account snapshot" item={v.snapshot} display={v.snapshot.value && "Truncated token-account sample · "+v.snapshot.value.snapshotReference}/><Fact label="Independent holder count" item={v.holderCount}/>
      {v.snapshot.value?.accounts.map(row=><div key={row.address}><dt>{row.address}</dt><dd>{row.amount} base units · {id} synthetic token · 0 decimals · Owner {row.owner ?? "unknown"}</dd></div>)}
      <Fact label="Supply coverage" item={v.supplyCoverage} display={v.supplyCoverage.value && v.supplyCoverage.value.numerator+"/"+v.supplyCoverage.value.denominator}/></dl>}</Read>
    <Links pages={["terminal","market"]}/></section>;
}
function Social({page,project}:{page:"social"|"profile"|"moderation";project:string|null}) {
  if (page==="social" && project!=="Orchard Almanac" && project!=="Copper Finch") return <section className="card">
    <h2>Select a listed project</h2><p>Each project has its own discussion.</p><Links pages={["market","profile","moderation"]}/></section>;
  const assetId=project==="Orchard Almanac" ? "fixture-ALM" : "fixture-FIN";
  if (page==="social") return <section className="card"><h2>{project} · Project discussion</h2><a href="#community">Open creator announcements and moderated chat</a>
    <p>Public statements visible to the synthetic reader. Creator verification unknown.</p><Read load={c=>c.request("GET /social/feed/asset/:assetId",{params:{assetId}})}>
      {feed=><>{feed.items.length===0 && <p>No visible statements in this snapshot.</p>}{feed.items.map(post=><article key={post.id}>
        <h3>{post.statement}</h3><p>{post.content.map(n=>n.text).join("")}</p><small>{new Date(post.createdAt*1000).toISOString()} · Project feed · Partial coverage · Freshness unknown</small></article>)}</>}</Read>
    <Links pages={["profile","moderation","market"]}/></section>;
  if (page==="profile") return <section className="card"><h2>Visible profile</h2><Read load={c=>c.request("GET /social/profiles/:principalId",{params:{principalId:"fixture-author"}})}>
    {p=><><h3>{p.displayName}</h3><p>{p.bio.map(n=>n.text).join("")}</p><p>Visibility · {p.privacy.visibility}</p></>}</Read>
    <dl className="facts">{["Participation reputation","Verified performance","Subscription status"].map(label=><div key={label}><dt>{label}</dt><dd>Unknown · No scoped observation</dd></div>)}</dl>
    <p>Mute and block preferences require the owner’s session.</p><Links pages={["social","moderation"]}/></section>;
  return <section className="card"><h2>Own moderation records</h2><Read load={c=>c.request("GET /social/moderation",{})}>
    {actions=>actions.length ? actions.map(item=><p key={item.action.id}>{item.action.action} · {item.state} · {item.action.ground} · {item.action.reason} · {new Date(item.action.createdAt*1000).toISOString()}</p>) : <p>No actions in this reader’s fixture view.</p>}</Read>
    <h3>Own appeals</h3><Read load={c=>c.request("GET /social/appeals",{})}>{items=>items.length ? items.map(item=><p key={item.appeal.id}>Appeal {item.state} · {new Date(item.appeal.createdAt*1000).toISOString()}</p>) : <p>No appeals in this reader’s fixture view.</p>}</Read>
    <p>Moderator audit and reviewer decisions require separate grants.</p><a href="#support">Open support inbox</a></section>;
}
async function readPaper(fixtureFetch:FixtureRead, signal:AbortSignal):Promise<PaperArchive> {
  const res=await fixtureFetch("/fixtures/paper",{signal});
  if (!res.ok) throw Error("Archive unavailable");
  const p=await res.json();
  if (p?.synthetic!==true || p.mode!=="paper" || p.model!=="reference-naive" || p.receipt!=="fill-recorded" ||
      !Number.isSafeInteger(p.seed) || p.seed<0 || p.seed>0xffffffff || !Number.isSafeInteger(p.delayMs) || p.delayMs<0 ||
      p.previousStatus!=="retired" || p.nextStatus!=="active" || p.quoteAsset!=="paper-usd-cent" || p.asset!=="paper-finch" ||
      ![p.previousCash,p.nextCash,p.allIn,p.quantity].every(v=>typeof v==="string" && /^(0|[1-9][0-9]*)$/.test(v)) ||
      typeof p.at!=="string" || new Date(p.at).toISOString()!==p.at) throw Error("Invalid paper archive");
  return p;
}
function Paper({practice}:{practice:boolean}) {
  const [detail,show]=useState(false);
  return <section className="card"><h2>{practice ? "Illustrative simulated order" : "Private reference ledger"}</h2>
    <Read load={(_,signal,read)=>readPaper(read,signal)}>{p=><><p>Paper · Synthetic archive · {p.at} · One recorded example · Freshness not established</p>
      <p>{p.model} · Model seed {p.seed} · Fixed simulated latency {p.delayMs} ms. Uses the supplied all-in fictional quote. Additional impact, queue and liquidity are unmodelled.</p>
      {practice ? <><h3>Archived buy review</h3><p>Simulated receipt · {p.quantity} base units of {p.asset}, 0 decimals</p>
        <p>All-in simulated debit · {p.allIn} base units of {p.quoteAsset}, 2 decimals</p>
        <button aria-expanded={detail} onClick={()=>show(!detail)}>Inspect ledger receipt</button>
        {detail && <p>Simulated fill recorded · {p.at} · {p.receipt}. Paper only.</p>}
        <p>New order unavailable. The host has no qualified paper quote expiry or single-use review binding.</p></> :
        <><h3>Active paper account</h3><p>Fictional cash · {p.nextCash} base units of {p.quoteAsset}, 2 decimals</p>
        <h3>Performance</h3><p>Period valuations and marks unavailable. Flow-neutral PnL, time-weighted return and XIRR unknown.</p>
        <button aria-expanded={detail} onClick={()=>show(!detail)}>Inspect reset history</button>
        {detail && <p>Prior account · {p.previousStatus} · Ending cash {p.previousCash} base units of {p.quoteAsset}, 2 decimals.
          Recorded reset opened a separate {p.nextStatus} account. The prior receipts remain readable.</p>}</>}
      <Links pages={practice ? ["paper"] : ["practice","market"]}/></>}</Read></section>;
}
function Listing() {
  return <section className="card"><h2>Listing operations and appeals</h2>
    <p>Assumed admission policy requires observed Bark launch origin.</p>
    <h3>Appeal policy</h3>
    <p id="appeal-policy">policy-pending (Q07). Appeal grounds, assignment and relisting await an owner decision.
      This archive grants read access only.</p>
    <button type="button" disabled aria-describedby="appeal-policy">Submit listing appeal</button>
    <Read load={async (_, signal, fixtureFetch) => {
      const response = await fixtureFetch("/fixtures/listing-history.synthetic.json", {signal});
      if (!response.ok) throw Error("Listing history unavailable");
      const record: ReturnType<typeof listingHistory> = await response.json();
      if (record?.synthetic !== true || record.profile !== "test" || record.project !== "fixture-oriole" ||
          record.asset?.address !== "fixture-ORI" || record.asset.chain !== "solana-localnet" ||
          record.state !== "rejected" || record.decision !== "refused" ||
          !["upheld","reconsideration-requested"].includes(record.outcome) ||
          ![record.decidedAt,record.appealedAt,record.reviewedAt].every(at => new Date(at).toISOString() === at) ||
          record.decidedAt > record.appealedAt || record.appealedAt > record.reviewedAt) throw Error("Invalid listing archive");
      return record;
    }}>{record => <><h3>Read-only listing history</h3>
      <p>{record.project} · {record.asset.chain} / {record.asset.address} · Retained listing request: {record.state}</p>
      <p>Synthetic listing workflow · Test profile · One requester’s archived case · Freshness unknown</p>
      <table><caption>Recorded decisions and appeal</caption>
        <thead><tr><th scope="col">Record</th><th scope="col">UTC</th></tr></thead>
        <tbody>{[[`Admission ${record.decision}`,record.decidedAt],["Appeal filed",record.appealedAt],
          [`Independent review · ${record.outcome}`,record.reviewedAt]].map(([event,at]) =>
            <tr key={event}><th scope="row"><CompactLabel text="Record"/>{event}</th><td><CompactLabel text="UTC"/><time dateTime={at}>{at}</time></td></tr>)}</tbody>
      </table></>}</Read>
    <Links pages={["market"]}/><a href="#support">Open support inbox</a></section>;
}
export function ReleaseTwoScreen({page,project,select}:{page:Screen;project:string|null;select:(id:string)=>void}) {
  switch(page) {
    case "market":return <Market select={select}/>;
    case "terminal":case "intelligence":return project ? (page==="terminal" ? <Project id={project}/> : <Intelligence id={project}/>) :
      <section className="card"><p>Select a listed project to inspect its observations.</p><Links pages={["market"]}/></section>;
    case "profile":case "social":case "moderation":return <Social page={page} project={project}/>;
    case "paper":case "practice":return <Paper practice={page==="practice"}/>;
    case "watchlist":return <section className="card"><h2>Watched projects</h2><p>No bound watchlist account. Membership unknown.</p>
      <h3>Alert preferences</h3><StateBanner state="blocked">Alert evaluation and delivery disabled under assumed Q14 off.</StateBanner><Links pages={["market"]}/></section>;
    case "listing":return <Listing/>;
    case "embed":return <section className="card"><h2>Partner frame access</h2><StateBanner state="blocked">Embed disabled under assumed Q14 off. Partner and framing origin unqualified.</StateBanner></section>;
  }
}


export function ScenarioObservation({page, condition}: {page: Screen; condition: Condition}) {
  return <Read load={async (_, signal, read) => {
    const response = await read("/fixtures/"+condition+".synthetic.json", {signal});
    if (!response.ok) throw Error("Archive unavailable");
    const observation: ArchiveObservation = await response.json();
    const state = observationState(observation);
    const partial = observation.total === null || observation.examined < observation.total;
    if (state === "archive" || (condition === "stale" ? state !== "stale" : !partial)) throw Error("Observation mismatch");
    return {state, observation};
  }}>{({state, observation}) => <StateBanner state={state}>{releaseTwoTitles[page]} · Catalog-only scenario · Listed project snapshot · {state === "stale"
    ? <>Archived observation from <time>{new Date(observation.observedAt * 1000).toISOString()}</time>. Its age exceeds the fixture review window.</>
    : <>Only the displayed fixture records were examined.</>} · Age {observationAge(observation)} seconds · Coverage {observation.total === null || observation.examined < observation.total ? "partial" : "complete"} · Examined {observation.examined} / {observation.total ?? "unknown"}</StateBanner>}</Read>;
}
