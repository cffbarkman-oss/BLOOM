import { useEffect, useRef, useState, type ReactNode } from "react";
import { ApiClientError } from "@bark/api-client";
import { Register, type Filters, type ProjectRow } from "./register.js";
import { StateBanner } from "./components.js";
import { readScreen, type ContractPage, type Scenario, type ScreenView, type ScreenQuery } from "./contract-reads.js";
import { IntentScreen } from "./intent-screen.js";
import { titles } from "./screen-titles.js";

type PanelProps = {page:ContractPage; scenario:Scenario; project:string|null; select:(id:string,row?:ProjectRow)=>void; observation?:ProjectRow|undefined; filters:Filters; change:(value:Filters)=>void};
const scoped = new Set<ContractPage>(["project","lifecycle","claims","community","terminal","intelligence","social","listing","embed"]);
const destinations: Partial<Record<ContractPage, readonly ContractPage[]>> = {
  market:["watchlist","social","paper","listing","embed"], terminal:["intelligence","social","paper","listing","market"],
  social:["profile","moderation","market"], paper:["practice","market"], practice:["paper","market"],
  register:["studio","activity","account","support"], lifecycle:["project","activity","support"],
};

function Facts({rows}:{rows:readonly (readonly [string,ReactNode])[]}) {
  return <dl className="facts">{rows.map(([name,value])=><div key={name}><dt>{name}</dt><dd>{value ?? "Unknown"}</dd></div>)}</dl>;
}
type Evidence = {state:string; source:string|null; observedAt:number|string|null;coverage?:string|{examined:string|number|null;total:string|number|null}};
function Source({item}:{item:Evidence}) {
  const time=typeof item.observedAt==="number" ? new Date(item.observedAt*1000).toISOString() : item.observedAt;
  const coverage=typeof item.coverage==="object" ? (item.coverage.examined ?? "unknown")+" / "+(item.coverage.total ?? "unknown") : item.coverage;
  return <small>{item.state} · {item.source ?? "Source unknown"} · {time ?? "Time unknown"} · Coverage: {coverage ?? "unknown"}</small>;
}
function RoutePreview({projectId,mint,quoteMint,decimals,scenario}:{projectId:string;mint:string;quoteMint:string;decimals:number;scenario:Scenario}) {
  const [amount,edit]=useState("");
  const [request,submit]=useState("");
  const [invalid,fail]=useState(false);
  const [result,set]=useState<Extract<ScreenView,{screen:"R2-02"}>|"error"|null>(null);
  const field=useRef<HTMLInputElement>(null);
  useEffect(()=>{
    if (!request) return;
    const controller=new AbortController();
    const preview={mode:"demo",network:"simulation",inputMint:quoteMint,outputMint:mint,amount:request} as const;
    readScreen("terminal",location.origin,scenario,projectId,controller.signal,fetch,{preview}).then(view=>{
      if (!controller.signal.aborted) set(view.screen==="R2-02" ? view : "error");
    },()=>{if (!controller.signal.aborted) set("error");});
    return ()=>controller.abort();
  },[request,projectId,mint,quoteMint,scenario]);
  const preview=result && result!=="error" ? result.data?.preview : null;
  return <section><h2>Non-binding route preview</h2><p>Simulation · Read-only venue observation. Prices and costs may change.</p>
    <form onSubmit={event=>{
      event.preventDefault();
      const valid=/^[1-9][0-9]{0,127}$/.test(amount);fail(!valid);
      if (valid) submit(amount); else field.current?.focus();
    }}><label>Input base units · {quoteMint} · {decimals} decimals<input ref={field} inputMode="numeric" aria-invalid={invalid}
      aria-describedby={invalid ? "preview-error" : undefined} value={amount} onChange={event=>{
        edit(event.target.value);submit("");set(null);fail(false);
      }}/></label>{invalid && <p id="preview-error" role="alert">Input base units · Enter 1 to 128 digits starting with a nonzero digit.</p>}
      <button>Preview route</button></form>
    {request && (result==="error" ? <StateBanner state="error">Source unavailable.</StateBanner> :
      preview ? <><p>{preview.state} · {preview.data?.request.amount ?? "Unknown"} · {preview.data?.request.inputMint}</p>
        <p>All-in cost and validity unknown. Authorization unavailable.</p></> : <StateBanner state="loading">Source qualification pending.</StateBanner>)}
  </section>;
}
function Observations({view,select,filters,change,scenario,selectReceipt}:{view:ScreenView;selectReceipt:(id:string)=>void} & Pick<PanelProps,"select"|"filters"|"change"|"scenario">) {
  const link = (id:string, page:"project"|"terminal",label:string) =>
    <a key={id} href={"#"+page} onClick={()=>select(id)}>{label}</a>;
  if (!view.data) return <p>Record not available.</p>;
  switch (view.screen) {
    case "R1-01": return <Register data={view.data.projects}
      select={select} filters={filters} change={change} commitment={view.data.commitment}/>;
    case "R1-02": case "R1-03": {
      const draft=view.data.draft.evidence;
      return <><h2>Requested configuration</h2><Source item={draft}/>{draft.state==="observed" &&
        <Facts rows={[["Project name",draft.value.identity.name],["Symbol",draft.value.identity.symbol],["Launch path",draft.value.path.kind]]}/>}
        {view.screen==="R1-03" && <><h2>Recorded stage</h2><Source item={view.data.lifecycle.evidence}/>
          <p>{view.data.lifecycle.evidence.value?.step?.actualStage.value ?? "Unknown"}</p></>}</>;
    }
    case "R1-04": return <Facts rows={[["Quote ID and full hash",view.data.quoteHash.status],["Authorization",view.data.consent.status]]}/>;
    case "R1-05": case "R1-07": {
      const receipts=view.data.receipts.evidence;
      return <><h2>Recorded receipts</h2><Source item={receipts}/>{receipts.state==="observed" &&
        <ul>{receipts.value.items.map(row=><li key={row.id}>{row.id} · {row.kind} · {row.recordedAt}</li>)}</ul>}</>;
    }
    case "R1-06": {
      const evidence=view.data.lifecycle.evidence;
      return <><h2>Migration evidence</h2><Source item={evidence}/>
        <Facts rows={[["Recorded stage",typeof evidence.value?.state==="string" ? evidence.value.state : evidence.value?.state.status],["Reconciliation",view.data.reconciliation.status]]}/></>;
    }
    case "R1-08": return <Facts rows={[["Identity proof",view.data.walletProof.status],["Access",view.data.grant],["Qualified balances",view.data.balances.status]]}/>;
    case "R1-09": {
      const snapshot=view.data.snapshot.evidence;
      return <><h2>Creator announcements</h2><Source item={snapshot}/>{snapshot.value?.announcements.map(row=>
        <p key={row.id}>{row.content.map(part=>part.text).join(" ")} · {row.attribution.statement}</p>)}
        <h2>Moderated chat</h2>{snapshot.value?.chat.map(row=><p key={row.id}>
          {row.content.map(part=>part.text).join(" ")} · {row.attribution.verification.state}</p>)}</>;
    }
    case "R1-10": {
      const snapshot=view.data.snapshot.evidence;
      return <><h2>Support inbox</h2><Source item={snapshot}/>{snapshot.value?.items.map(row=>
        <details key={row.id}><summary>{row.category} · {row.summary}</summary>
          <p>{row.status} · {row.updatedAt} · {row.financialImpact}</p>
          <ol>{row.history.map(entry=><li key={entry.id}>{entry.role} · {entry.type} · {entry.at} · {entry.summary}</li>)}</ol>
        </details>)}</>;
    }
    case "R2-01": return <><h2>Listed project snapshot</h2><p>{view.data.sourceState} · Examined {view.data.coverage.examined ?? "unknown"} / {view.data.coverage.total ?? "unknown"}</p>
      <ul>{view.data.results.map(row=><li key={row.id}>{link(row.id,"terminal",row.name.value ?? row.id)} · {row.commitment}<Source item={row.name}/></li>)}</ul></>;
    case "R2-02": {
      const candle=view.data.chart.value?.candles[0];
      return <><h2>{view.data.project.name.value ?? view.data.project.id}</h2><Source item={view.data.project.name}/>
      <Facts rows={[["Indicative USD price",view.data.priceUsd.value ?? view.data.priceUsd.state],["Indicative USD liquidity",view.data.liquidityUsd.value ?? view.data.liquidityUsd.state],
        ["Price series",view.data.chart.state],["Trade history",view.data.history.state],["Non-binding route preview",view.data.preview.state],["Authorization",view.data.execution.status]]}/>
      {view.data.chart.value && <table><caption>One-minute indicative candles · {view.data.project.address.value?.address ?? "Address unknown"} · Synthetic</caption>
        <thead><tr><th scope="col">UTC</th><th scope="col">Open / high / low / close</th></tr></thead>
        <tbody>{view.data.chart.value.candles.map(row=><tr key={row.time}><th scope="row">{new Date(row.time*1000).toISOString()}</th>
          <td><span className="mobile-label" aria-hidden="true">Open / high / low / close</span>{[row.open,row.high,row.low,row.close].join(" / ")} · {row.quoteMint}</td></tr>)}</tbody></table>}
      {view.data.project.listing.value?.status==="listed" && view.data.project.address.value && candle &&
        typeof candle.quoteMint==="string" && typeof candle.quoteDecimals==="number" &&
        <RoutePreview projectId={view.data.project.id} mint={view.data.project.address.value.address}
          quoteMint={candle.quoteMint} decimals={candle.quoteDecimals} scenario={scenario}/>}</>;
    }
    case "R2-03": return <><h2>Research observations</h2><Source item={view.data.address}/><Facts rows={[["Project identity",view.data.projectId],
      ["Holder population",view.data.holders?.holderCount.state],["Developer attribution",view.data.attribution.status]]}/></>;
    case "R2-04": return <><h2>Watched projects</h2>{view.data.lists?.map(list=><ul key={list.id}>{list.projects.map(row=><li key={row.projectId}>
      {link(row.projectId,"terminal",row.name.value ?? row.projectId)}<Source item={row.name}/></li>)}</ul>)}<p>Alert preferences · {view.data.delivery.status}</p></>;
    case "R2-05": return <><h2>Creator announcements</h2><Source item={view.data.announcements}/>
      {view.data.announcements.value?.map(row=><p key={row.id}>{row.content.map(part=>part.text).join(" ")} · {row.attribution.statement}</p>)}
      <h2>Moderated chat</h2><Source item={view.data.discussion}/>{view.data.discussion.value?.map(row=>
        <p key={row.id}>{row.content.map(part=>part.text).join(" ")} · {row.attribution.verification.state}</p>)}</>;
    case "R2-06": return <><h2>{view.data.identity.value?.displayName ?? "Identity"}</h2><Source item={view.data.identity}/>
      <p>{view.data.identity.value?.bio.map(part=>part.text).join(" ")}</p></>;
    case "R2-07": return <><h2>Moderation and appeals</h2>{[view.data.community,view.data.social].map((evidence,i)=><div key={i}>
      <Source item={evidence}/>
      {evidence.value?.actions.map(row=><p key={row.action.id}>{row.action.action} · {row.state} · {row.action.reason}</p>)}
      {evidence.value?.appeals.map(row=><p key={row.appeal.id}>Appeal {row.state} · {row.appeal.reason}</p>)}</div>)}</>;
    case "R2-08": case "R2-09": return <><Facts rows={[["Paper account",view.data.accountStatus],["Model",view.data.model],
      ["Ending cash",view.data.balance.status==="observed" ? view.data.balance.value.quoteUnits+" base units of "+view.data.quoteAsset+", 2 decimals" : view.data.balance.status],
      ["Paper trade archive",view.screen==="R2-09" ? view.data.recordState : view.data.receipts.status]]}/>
      {view.data.disclosure.status==="observed" && <p>{view.data.model} · Model seed {view.data.disclosure.value.seed} · Fixed simulated latency {view.data.disclosure.value.latencyModel.delayMs} ms.</p>}
      <details><summary>{view.screen==="R2-09" ? "Inspect ledger receipt" : "Inspect reset history"}</summary>
        {view.screen==="R2-09" ? <p>{view.data.receipt.status==="observed" ? view.data.receipt.value.kind : view.data.receipt.status}</p> :
          <Facts rows={[["Prior account",view.data.account.status==="observed" ? view.data.account.value.resetFrom : view.data.account.status],["Recorded receipts",view.data.receipts.status]]}/>}</details>
      {view.screen==="R2-08" && view.data.receipts.status==="observed" && <ul>{view.data.receipts.value.rows.map(row=>
        <li key={row.id}><a href="#practice" onClick={()=>selectReceipt(row.id)}>Inspect ledger receipt · {row.kind}</a></li>)}</ul>}</>;
    case "R2-10": return <><h2>Read-only listing history</h2><Source item={view.data.listing}/>
      <Facts rows={[["Listing status",view.data.listing.value?.status],["Authority",view.data.policyMeaning]]}/>
      <p id="appeal-policy">policy-pending (Q07). Appeal grounds, assignment and relisting await an owner decision.</p>
      <button disabled aria-describedby="appeal-policy">Submit listing appeal</button></>;
    case "R2-11": return <><h2>Partner frame access</h2><StateBanner state="blocked">{view.data.publicRelease} · {view.data.distribution.status}</StateBanner></>;
  }
}

export function ContractScreen(props:PanelProps) {
  if (scoped.has(props.page) && !props.project) return <StateBanner state="blocked">Select a project in the <a href="#register">project register</a>.</StateBanner>;
  return <BoundScreen {...props}/>;
}
function BoundScreen({page,scenario,project,select,observation,filters,change}:PanelProps) {
  const [receiptId,selectReceipt]=useState<string|null>(null);
  const [query,edit]=useState("");
  const [market,search]=useState<NonNullable<ScreenQuery["market"]>>({mode:"demo",sort:"recency"});
  const [sort,order]=useState(market.sort);
  const commitment=filters.commitment==="finalized" ? "finalized" : "confirmed";
  const requestKey=JSON.stringify([page,scenario,project,commitment,market,receiptId]);
  const [attempt,retry]=useState(0);
  const [response,settle]=useState<{key:string;value:ScreenView|"error"|"blocked"}|null>(null);
  const result=response?.key===requestKey ? response.value : null;
  useEffect(()=>{
    const controller=new AbortController();
    const set=(value:ScreenView|"error"|"blocked")=>settle({key:requestKey,value});
    readScreen(page,location.origin,scenario,project ?? "synthetic-project",controller.signal,fetch,{commitment,market,receiptId}).then(view=>{
      if (controller.signal.aborted) return;
      set(view);
    },error=>{
      if (!controller.signal.aborted) set(error instanceof ApiClientError && [401,403,501].includes(error.status) ? "blocked" : "error");
    });
    return ()=>controller.abort();
  },[page,scenario,project,attempt,requestKey,commitment,market,receiptId]);
  let panel:ReactNode;
  if (!result) panel= <StateBanner state="loading">Reading the selected fixture observation. Source qualification pending.</StateBanner>;
  else if (typeof result==="string") panel= <section data-contract-result={result}><StateBanner state={result}>Fixture record unavailable for this view. No qualified observation.
    <button onClick={()=>{settle(null);retry(n=>n+1);}}>Retry fixture read</button></StateBanner></section>;
  else panel=<section className="card" data-contract-result={result.screen} data-fixture-synthetic={result.synthetic}>
    <p>Simulation · Synthetic fixture · Execution profile · test · {result.mode} · {result.freshness}</p>
    {result.state!=="observed" && <StateBanner state={result.state}>{titles[page]}</StateBanner>}
    <Observations selectReceipt={selectReceipt} view={result} select={select} filters={filters} change={change} scenario={scenario}/>
    <p tabIndex={0} data-money-action={result.action}>Read only · Disconnected · No spending grant</p>
    {!["project","review","claims","account"].includes(page) && <nav aria-label={result.screen.startsWith("R1") ? "Related screens" : "Release two destinations"}>{(destinations[page] ?? ["market","register"]).map(key=>
      <a key={key} href={"#"+key}>{titles[key]}</a>)}</nav>}
  </section>;
  return <>{page==="market" && <form className="card" onSubmit={event=>{
    event.preventDefault();search({mode:"demo",q:query.trim(),sort:sort ?? "recency"});
  }}><label>Public token search<input type="search" maxLength={128} value={query} onChange={event=>edit(event.target.value)}/></label>
    <label>Order by<select value={sort} onChange={event=>order(event.target.value as typeof sort)}>
      <option value="recency">Last activity</option><option value="volume">Reported volume</option>
      <option value="holders">Observed holders</option><option value="graduationProgress">Graduation progress</option></select></label>
    <button>Search catalog</button><button type="button" onClick={()=>{edit("");order("recency");search({mode:"demo",sort:"recency"});}}>Reset search</button>
  </form>}{panel}
    <IntentScreen mode="Paper" page={result && typeof result==="object" && ["studio","project","review","claims","account"].includes(page) ? page : "reference"}
      project={project} observation={observation} available={scenario==="fresh"}/>
  </>;
}
