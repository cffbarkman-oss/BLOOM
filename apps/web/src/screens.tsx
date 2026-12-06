import type { LaunchpadDiscovery } from "@bark/api-client";
import { useEffect, useRef, useState } from "react";
import { LifecycleHistory } from "./lifecycle.js";
import { CaseTrail } from "./case-trail.js";
import { StateBanner } from "./components.js";

import { releaseTwoTitles } from "./release-two.js";

export const titles = {
  ...releaseTwoTitles,
  register: "Launchpad", studio: "Launch studio", project: "Curve terminal", review: "Quote review",
  activity: "Activity and receipts", lifecycle: "Lifecycle and migration", claims: "Claims ledger",
  account: "Account and recovery", community: "Project community", support: "Support inbox",
  reference: "Reference",
} as const;
export type Page = keyof typeof titles;

const waterfall = ["Service", "Creator", "Restricted support", "Venue or LP", "Provider", "Gas",
  "Bridge", "Spread or impact", "Financing"];
const bounds = ["Route identity and version", "Quote ID and full hash", "Payer and physical source",
  "Required recipients and fund classes", "Requested debit and asset decimals", "Maximum gross debit per payer, source and asset",
  "Minimum net spendable receipt per recipient, leg and asset", "Expected receipt", "Original aggregate retry cap",
  "Remaining aggregate retry cap", "Maximum attempts including failures", "Fee sheet, basis, order and rounding",
  "Fixed and conditional expense", "Predicted variable expense", "Potential expense including failure",
  "Reconciled incurred expense", "Recoverable reserve and fee bearer", "Creation gas and minimums",
  "Graduation funding", "Direct-pool principal", "Cancellation and recovery conditions",
  "Quoted at and expires at (UTC)", "Remaining validity and chain freshness", "Disclosure, policy and session revision"];
const unknown = "Unknown — no observation";
function Facts({labels}: {labels: readonly string[]}) {
  return <dl className="facts">{labels.map(label => <div key={label}><dt>{label}</dt><dd>{unknown}</dd></div>)}</dl>;
}
function Links({pages}: {pages: Page[]}) {
  return <nav className="related" aria-label="Related screens">{pages.map(page =>
    <a key={page} id={"related-"+page} href={"#"+page}>{titles[page]}</a>)}</nav>;
}

type Draft = {name:string; symbol:string; supply:string; template:string; path:string};
const blank: Draft = {name:"", symbol:"", supply:"", template:"Quick", path:"Curve"};
type Ticket = {side:string; units:string};
type Intent = {action:string; units:string|null; origin:"studio"|"project"|"claims"; identity:string};
type ProjectRow = Extract<LaunchpadDiscovery["evidence"], {state:"observed"}>["value"]["items"][number];
export function ReleaseScreen({page, project, observation, available=true}: {page:Page; project:string|null; observation?:ProjectRow | undefined; available?:boolean}) {
  const [draft, edit] = useState<Draft>(blank);
  const [preview, show] = useState(false);
  const [saved, saveDraft] = useState<Draft|null>(null);
  const [ticket, setTicket] = useState<Ticket>({side:"Buy",units:""});
  const [review, setReview] = useState<Intent|null>(null);
  const [receipt, inspect] = useState(false);
  const [recovery, help] = useState(false);
  const [error, fail] = useState("");
  const [caseCategory, setCaseCategory] = useState<"Moderation"|"Receipt">("Receipt");
  const invalid = useRef<HTMLInputElement>(null);
  const correction = useRef(false);
  useEffect(() => {
    if (!correction.current || page === "review") return;
    correction.current = false;
    document.getElementById(page === "studio" ? "draft-name" : page === "project" ? "trade-units" : "claim-inspect")?.focus();
  }, [page]);
  const supply = useRef<HTMLInputElement>(null);
  function change(field:keyof Draft, value:string) {
    edit({...draft,[field]:value,...(field==="template" && value==="Quick" ? {path:"Curve"} : {})}); show(false); setReview(null); fail("");
  }
  function inspectIntent(intent:Intent) {
    fail(""); setReview(intent); window.location.hash = "review";
  }
  const projectPages: Page[] = ["project","lifecycle","claims","community"];
  const row = observation?.id === project ? observation : undefined;
  const stage = row?.facts.stage;
  const projectInfo = <section className="card"><h2>Discovery observation</h2><p>Project · {project ?? "Record not available"}</p>
    <p>Recorded stage · {stage?.value ?? "Unknown"}. {stage?.source ?? "Source unknown"} · {stage?.observedAt ?? "Time unknown"} · {row?.commitment ?? "Commitment unknown"} · {stage?.coverage ?? "unknown"} stage coverage. Age and freshness unknown.</p>
    <p>Authority · Mint and freeze control unknown.</p>
    <dl>{(["tokenId","poolId"] as const).map(key => {
      const fact = row?.facts[key];
      return <div key={key}><dt>{key === "tokenId" ? "Token attachment" : "Pool attachment"}</dt>
        <dd>{fact?.state === "observed" ? `${fact.value.chain} / ${fact.value.address}` : fact?.state ?? "unknown"}</dd></div>;
    })}</dl></section>;
  if (projectPages.includes(page) && !project) return <StateBanner state="blocked">Select a project in the <a href="#register">project register</a>.</StateBanner>;
  switch (page) {
    case "studio": return <section className="card"><h2>Requested configuration</h2><p>You can lose funds supplying liquidity. Creation fees, required funding and eligibility are unknown.</p>
      <form onSubmit={e => {e.preventDefault(); if (!draft.name.trim() || !draft.symbol.trim() || !/^[1-9][0-9]*$/.test(draft.supply)) {
        fail("Enter a name, symbol and positive whole number of base units."); if (!/^[1-9][0-9]*$/.test(draft.supply)) supply.current?.focus(); return;
      } fail(""); show(true);}}>
        <label>Template<select value={draft.template} onChange={e=>change("template",e.target.value)}><option>Quick</option><option>Advanced</option></select></label>
        <label>Project name<input id="draft-name" required value={draft.name} onChange={e=>change("name",e.target.value)}/></label>
        <label>Symbol<input required value={draft.symbol} onChange={e=>change("symbol",e.target.value)}/></label>
        <label>Fixed supply in base units<input ref={supply} aria-invalid={Boolean(error && !/^[1-9][0-9]*$/.test(draft.supply))} aria-describedby={error ? "draft-error" : undefined} required inputMode="numeric" value={draft.supply} onChange={e=>change("supply",e.target.value)}/></label>
        <label>Launch path<select value={draft.path} onChange={e=>change("path",e.target.value)}><option>Curve</option>{draft.template==="Advanced" && <option>Direct pool</option>}</select></label>
        <p>Solana · Synthetic token · 0 decimals. Team and ecosystem allocations disabled. Creator buy off.</p>
        <p>Mint and freeze authority overrides unavailable. Fee terms and protection unknown.</p>
        {error && <p id="draft-error" role="alert">{error}</p>}<button>Preview draft</button></form>
      {preview && <section aria-label="Draft preview"><h2>Draft preview</h2><p>{draft.name} ({draft.symbol}) · {draft.template} · {draft.path}</p>
        <p>{draft.supply} synthetic token base units · 0 decimals</p><p>In-memory configuration. No token or pool created.</p>
        <p>{draft.path==="Curve" ? "Graduation backing accrues from buyers. Virtual reserves are for pricing only." : "Upfront liquidity requirement unknown."}</p>
        <button disabled={!available} onClick={()=>saveDraft({...draft})}>Save local fixture draft</button>
        {saved && <p role="status">{saved.name} · Saved locally with {saved.supply} base units. No token or pool created.</p>}
        <button id="create-inspect" onClick={()=>inspectIntent({action:"Create",units:draft.supply,identity:draft.name,origin:"studio"})}>Inspect creation disclosures</button></section>}</section>;
    case "project": return <>{projectInfo}<section className="card"><h2>Price and trade history</h2><table><caption>Archived market observations · Synthetic</caption><thead><tr>
        <th scope="col">Trading pair</th><th scope="col">Price series</th><th scope="col">Coverage</th></tr></thead>
        <tbody><tr><th scope="row"><span className="mobile-label" aria-hidden="true">Trading pair</span>Pair unqualified</th><td><span className="mobile-label" aria-hidden="true">Price series</span>Series unavailable</td><td><span className="mobile-label" aria-hidden="true">Coverage</span>Unknown</td></tr></tbody></table>
      <Facts labels={["Fixed supply","Sold and remaining inventory","Team inventory","Net pool reserves","Actual quote backing","Virtual pricing reserves","Final-fill evidence","Venue pause","LP protection"]}/>
      <h2>Curve intent</h2><p>You can lose funds when liquidity or prices change. Fees, trade bounds and eligibility are unknown.</p><form onSubmit={e=>{e.preventDefault(); if (!/^[1-9][0-9]*$/.test(ticket.units)) {fail("Enter a positive whole number of base units."); invalid.current?.focus(); return;}
        inspectIntent({action:ticket.side,units:ticket.units,identity:project!,origin:"project"});}}>
        <label>Side<select value={ticket.side} onChange={e=>{setTicket({...ticket,side:e.target.value});setReview(null);}}><option>Buy</option><option>Sell</option></select></label>
        <label>Requested base units<input id="trade-units" ref={invalid} aria-invalid={Boolean(error)} aria-describedby={error ? "ticket-error" : undefined} inputMode="numeric" required value={ticket.units} onChange={e=>{setTicket({...ticket,units:e.target.value});setReview(null);fail("");}}/></label>
        <p>{ticket.side==="Buy" ? "Requested quote asset debit; minimum token receipt unknown." : "Requested token debit; minimum quote asset receipt unknown."} Asset and decimals unqualified. Fixture intent only.</p>{error && <p id="ticket-error" role="alert">{error}</p>}<button id="trade-inspect" disabled={!available}>Inspect trade disclosures</button></form>
      <Links pages={["lifecycle","claims","community","activity","support"]}/></section></>;
    case "review": return <section className="card"><h2>{review ? review.action+" intent" : "No selected intent"}</h2>
      {review && <p>{review.identity} · {review.units===null ? "Requested amount unknown" : review.units+" requested base units"} · Simulation / Demo</p>}
      <p>Token prices and liquidity can change. You can lose funds. Observations may be incomplete or stale. A quote is not a guarantee of execution or outcome.</p>
      <StateBanner state="frontier-pending">Quote incomplete — cannot authorize. F3 binding, eligibility and signer authority are unavailable. This simulation grants no authority.</StateBanner>
      <h2>Fee waterfall</h2><Facts labels={waterfall}/><h2>Terms and bounds</h2><Facts labels={bounds}/>
      {review && <a href={"#"+review.origin} onClick={()=>{ correction.current = true; setReview(null); }}>Correct {review.action.toLowerCase()} intent</a>}
      <Links pages={["activity","support"]}/></section>;
    case "activity": return <section className="card"><h2>Recorded receipts</h2><p>Demo archive · Partial scope · Freshness not established.</p>
      <button onClick={()=>inspect(!receipt)} aria-expanded={receipt}>Inspect synthetic claim receipt</button>
      {receipt && <section><h2>Receipt detail</h2><p>Fixture entry R-1 · claim record · 2026-12-03 14:00 UTC. Amount unknown.</p>
        <Facts labels={["Request","Authorization","Signer exposure","Submission","Execution result","Confirmation","Finality","Source debit","In transit","Destination spendability","Outstanding obligation","Reconciliation"]}/>
        <p>Do not submit again while the previous result is unknown.</p></section>}<Links pages={["support","account"]}/></section>;
    case "lifecycle": return <>{projectInfo}<section className="card"><LifecycleHistory project={project!}/><h2>Migration evidence</h2>
      <Facts labels={["Final fill","Terminal marginal price","Initial native spot","Net pool ratio","Reconciliation","Spent and unused reserves","Successor pool","Net liquidity","Migration time","LP rights and controller","Protection duration","Venue pause","Source debit","In transit","Destination spendability"]}/>
      <p>Migration outcome unknown. No successor route qualified.</p><Links pages={["project","activity","support"]}/></section></>;
    case "claims": return <>{projectInfo}<section className="card"><h2>Fund classes and rights</h2><p>You can lose funds through an ineligible or unfunded claim. Available liquidity, fees and net delivery are unknown.</p>
      <Facts labels={["User funds","Restricted programme funds","Beneficiary liabilities","Bark operating money","Earned creator fees","Restricted support","Protected LP principal","Recoverable reserves","Beneficiary and split instruction","Accrual period","Fractional carry","Allocated backing","Reserved requests","Disputed residual","Charge and threshold","Native asset owed","Funded entitlement","Delivered and reconciled"]}/>
      <StateBanner state="frontier-pending">Claimability unknown. F5 and F10 payout evidence unavailable. Receipt records alone cannot establish entitlement.</StateBanner>
      <button disabled={!available} id={available ? "claim-inspect" : undefined} onClick={()=>inspectIntent({action:"Claim",units:null,identity:project!,origin:"claims"})}>Inspect claim disclosures</button>
      <Links pages={["activity","support"]}/></section></>;
    case "account": return <section className="card"><h2>Session and wallet</h2><p>Signed out · Demo simulation · No approved wallet host.</p>
      <Facts labels={["Identity proof","Selected chain binding","Spending grant","Proof freshness","Qualified balances"]}/>
      <p>Connecting a wallet does not authorize transactions.</p><button aria-expanded={recovery} onClick={()=>help(!recovery)}>Inspect recovery and exit</button>
      {recovery && <p>Recovery and independent exit status unknown. No recovery request submitted. Existing receipts and rights require separate verification.</p>}
      <Links pages={["activity","support","register"]}/></section>;
    case "community": return <>{projectInfo}<section className="card"><h2>Creator announcements</h2><p>No visible announcements in this fixture view.</p>
      <h2>Moderated chat</h2><p>No visible messages in this fixture view. Author verification unknown.</p>
      <p>Posting and moderation require a scoped grant. Appeal assignment unavailable.</p>
      <a href="#support" onClick={()=>setCaseCategory("Moderation")}>Inspect appeal support options</a><Links pages={["support","project"]}/></section></>;
    case "support": return <CaseTrail initialSubject={caseCategory} available={available}/>;
    default: return null;
  }
}
