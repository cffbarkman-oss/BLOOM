import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { LaunchpadDiscovery } from "@bark/api-client";
import { TransferExample, type FixtureConsent } from "./transfer-review.synthetic.js";
import { ScreenWitness, readerSnapshot } from "./screen-witness.synthetic.js";
import { readDiscovery } from "./data.js";
import { Amount, EvidenceChip, InfoDialog, ReadBoundary, ReadTable, Search, StateBanner, Tabs, Toast, type ReadState } from "./components.js";

import { readExamples, ReadStatus, type Example } from "./read-status.js";
import { ReleaseScreen, titles, type Page } from "./screens.js";

import { isReleaseTwo, PaperBanner, ReleaseTwoScreen, ScenarioObservation } from "./release-two.js";

const densities = ["Simple", "Balanced", "Advanced"] as const;
type Density = typeof densities[number];
function savedDensity(): Density {
  try { return densities.find(item => item === localStorage.getItem("bark.preview.density")) ?? "Balanced"; }
  catch { return "Balanced"; }
}

type Filters = {identity:string; group:string; chain:string; program:string; commitment:string; sort:string};
const initialFilters:Filters = {identity:"",group:"All groups",chain:"Any attachment",program:"",commitment:"confirmed",sort:"Archive order"};
function Register({data, select, filters, change}: {data: LaunchpadDiscovery; select:(id:string)=>void;
  filters:Filters; change:(value:Filters)=>void}) {
  const update = (field:keyof Filters,value:string)=>change({...filters,[field]:value});
  const evidence = data.evidence;
  if (evidence.state !== "observed") return <StateBanner state="partial">Discovery {evidence.state}. Coverage unknown.</StateBanner>;
  const rows = evidence.value.items.filter(row => row.id.toLowerCase().includes(filters.identity.toLowerCase()) &&
    (filters.group==="All groups" || row.interpretation.group===filters.group) &&
    (filters.chain==="Any attachment" || [row.facts.tokenId,row.facts.poolId].some(f=>f.value?.chain==="solana")) &&
    (!filters.program || [row.facts.poolProgramId,row.facts.curveProgramId].some(f=>f.value===filters.program)));
  if (filters.sort==="Project identity") rows.sort((a,b)=>a.id.localeCompare(b.id,"en"));
  return <section className="card"><div className="card-head"><div><h2>Project register</h2>
    <p>{evidence.source} · <time dateTime={evidence.observedAt}>{evidence.observedAt}</time></p></div>
    <Search value={filters.identity} change={v=>update("identity",v)}/></div>
    <details><summary>Discovery filters</summary>
      <label>Projection group<select value={filters.group} onChange={e=>update("group",e.target.value)}>
        <option>All groups</option><option value="new">New</option><option value="near-graduation">Near graduation</option>
        <option value="graduated">Graduated</option><option value="unknown">Unknown</option></select></label>
      <label>Chain filter<select value={filters.chain} onChange={e=>update("chain",e.target.value)}><option>Any attachment</option><option>Observed Solana attachment</option></select></label>
      <label>Observed program ID<input value={filters.program} onChange={e=>update("program",e.target.value)}/></label>
      <label>Commitment<select value={filters.commitment} onChange={e=>update("commitment",e.target.value)}><option>confirmed</option><option>finalized</option></select></label>
      <label>Sort<select value={filters.sort} onChange={e=>update("sort",e.target.value)}><option>Archive order</option><option>Project identity</option></select></label>
      <button onClick={()=>change(initialFilters)}>Reset filters</button></details>
    {filters.commitment!=="confirmed" ? <StateBanner state="partial">No finalized discovery snapshot available.</StateBanner> : rows.length ? <ReadTable caption="Recorded project identities and observations" headings={["Project identity", "Recorded stage", "Commitment"]}>
      {rows.map(row => <tr key={row.id}><th scope="row"><a id={"project-link-"+row.id} href="#project" onClick={()=>select(row.id)}>{row.id}</a></th>
        <td><span className="mobile-label" aria-hidden="true">Recorded stage</span>{row.facts.stage.state === "observed" ? <><EvidenceChip>{row.facts.stage.value}</EvidenceChip>
          <small>{row.facts.stage.source} · {row.facts.stage.observedAt}</small></> : row.facts.stage.state}</td>
        <td><span className="mobile-label" aria-hidden="true">Commitment</span>{row.commitment}<details><summary>Evidence</summary><dl>
        {Object.entries(row.facts).filter(([key])=>key!=="stage").map(([key,fact])=><div key={key}><dt>{key}</dt>
          <dd>{fact.state==="observed" ? (typeof fact.value==="object" ? fact.value.chain+" / "+fact.value.address : String(fact.value)) : fact.state}</dd></div>)}
        </dl></details></td></tr>)}</ReadTable> :
      <StateBanner state="empty">No matching records in this fixture selection.</StateBanner>}
    <p className="foot">Coverage: {evidence.coverage}. Freshness not established.</p></section>;
}

const cases: Record<ReadState, string> = {
  loading: "Waiting for a discovery observation.", empty: "No projects match this fixture filter.",
  partial: "Only the displayed records were examined.", stale: "The fixture source marks this observation stale.",
  blocked: "This profile grants read-only access.", error: "The source response could not be validated.",
  "frontier-pending": "The fee read model is pending F3.",
};
function Reference() {
  const [sample, choose] = useState<ReadState>("partial");
  return <section className="card"><h2>Read model reference</h2>
    <Tabs label="Reference topics" panels={[
      {name: "Read states", content: <><label>Fixture state<select value={sample}
        onChange={e => choose(e.target.value as ReadState)}>{Object.keys(cases).map(key =>
          <option key={key}>{key}</option>)}</select></label><StateBanner state={sample}>{cases[sample]}</StateBanner></>},
      {name: "Amount display", content: <><p>Synthetic denomination · supplied decimal string</p>
        <Amount value={{status:"observed", decimal:"9007199254740993.000001", asset:"fixture:orchard-credit", decimals:6}}/>
        <p>Fee disclosure · <Amount value={{status:"frontier-pending", item:"F3"}}/></p></>},
    ]}/></section>;
}

type ReadResult = {status:"loading" | "error"} | {status:"ready"; data: LaunchpadDiscovery};
const route = (): Page | "missing" => {
  const name = window.location.hash.slice(1) || "register";
  return Object.hasOwn(titles,name) ? name as Page : "missing";
};
export function App({fixtureConsent}: {fixtureConsent?: FixtureConsent} = {}) {
  const [page, navigate] = useState(route);
  const [filters, changeFilters] = useState(initialFilters);
  const [project, selectProject] = useState<string|null>(null);
  const [density, setDensity] = useState(savedDensity);
  const [example, chooseExample] = useState<Example>("archive");
  const snapshot = readerSnapshot(example);
  const showRecords = ["archive","stale","partial","offline"].includes(example);
  const [generation, rebind] = useState(0);
  const [offline, setOffline] = useState(!navigator.onLine);
  const [notice, announce] = useState("");
  const [read, setRead] = useState<ReadResult>({status:"loading"});
  const previous = useRef(page);
  const returns = useRef(new Map<number, {id:string; scroll:number}>());
  const nextReturn = useRef(0);
  useLayoutEffect(() => {
    document.title = (page === "missing" ? "Record not available" : titles[page]) + " · Bark";
    if (previous.current === page) return;
    previous.current = page;
    const saved = returns.current.get(history.state?.barkReturn);
    const anchor = saved
      ? document.getElementById(saved.id) : null;
    (anchor ?? document.getElementById("route-title"))?.focus();
    if (anchor && saved) window.scrollTo(0, saved.scroll);
  }, [page]);
  useEffect(() => {
    let current = true;
    readDiscovery().then(data => { if (current) setRead({status:"ready", data}); },
      () => { if (current) setRead({status:"error"}); });
    let previousPage = route();
    const paperMode = (name:string)=>name==="paper" || name==="practice";
    const onHash = () => {
      const next = route();
      if (paperMode(previousPage)!==paperMode(next)) rebind(n=>n+1);
      previousPage=next;
      navigate(next); };
    const clearVisit = () => { returns.current.clear(); selectProject(null); changeFilters(initialFilters); rebind(n=>n+1); };
    const restored = (event:PageTransitionEvent) => { if (event.persisted) clearVisit(); };
    const network = () => {setOffline(!navigator.onLine); clearVisit();};
    const visibility = () => { if (document.visibilityState==="hidden") clearVisit(); };
    document.addEventListener("visibilitychange",visibility);
    window.addEventListener("pageshow", restored);
    window.addEventListener("online", network);
    window.addEventListener("offline", network);
    window.addEventListener("hashchange", onHash);
    return () => { current = false; document.removeEventListener("visibilitychange",visibility); window.removeEventListener("pageshow",restored); window.removeEventListener("online",network); window.removeEventListener("offline",network); window.removeEventListener("hashchange", onHash); };
  }, []);
  function apply(next: Density) {
    setDensity(next);
    try { localStorage.setItem("bark.preview.density", next); announce(next + " density saved."); }
    catch { announce(next + " density applied for this visit."); }
  }
  const selected = read.status === "ready" && read.data.evidence.state === "observed"
    ? read.data.evidence.value.items.find(row => row.id === project) : undefined;
  return <div data-density={density} onClickCapture={event => {
    const trigger = (event.target as Element).closest("a,button");
    if (trigger?.id) {
      const key = history.state?.barkReturn ?? ++nextReturn.current;
      returns.current.set(key, {id:trigger.id, scroll:window.scrollY});
      history.replaceState({...history.state, barkReturn:key}, "");
    }
  }}><a className="skip" href="#content" onClick={e => { e.preventDefault(); document.getElementById("content")?.focus(); }}>Skip to content</a>
    <header><span className="brand"><b aria-hidden="true">✦</b> Bark</span><span>Night Orchard</span>
      <span className="scope">Simulation · {page==="paper" || page==="practice" ? "Paper" : snapshot?.mode ?? "Demo"}{isReleaseTwo(page)
        ? <><span className="r2-synthetic-badge"> · Synthetic</span><span className="r2-no-observation"> · No qualified observation</span></> : read.status === "ready" && read.data.synthetic && " · Synthetic"}</span></header>
    <div className="layout"><aside><nav aria-label="Workspace"><a href="#register" aria-current={page==="register" ? "page" : undefined}>Project register</a>
      {(["studio","activity","account","support","market"] as const).map(key=><a href={"#"+key} key={key} aria-current={page===key ? "page" : undefined}>{titles[key]}</a>)}
      <a href="#reference" aria-current={page==="reference" ? "page" : undefined}>Read model reference</a></nav>
      <InfoDialog title="Preview details"><p>Private simulation with synthetic observations. Account disconnected.
        This preview uses local fixtures. Financial actions are blocked.</p><label>Fixture read condition<select value={example} onChange={event=>{
          const next = event.target.value as Example;
          chooseExample(next);
          returns.current.clear();
          if (readerSnapshot(next) || ["denied","expired","mismatch"].includes(next)) { selectProject(null); changeFilters(initialFilters); rebind(n=>n+1); }
        }}>{Object.entries(readExamples).map(([key,title])=><option key={key} value={key}>{title}</option>)}</select></label>{page==="register" && showRecords && <ScreenWitness page={page} project={project}/>}</InfoDialog></aside>
      <main id="content" tabIndex={-1}><div className="title"><div><p className="kicker">Night Orchard / Workspace</p>
        <h1 id="route-title" tabIndex={-1}>{page==="missing" ? "Record not available" : titles[page]}</h1></div>
        <label>Display density<select disabled={page==="project" || page==="studio" || page==="terminal"} value={density} onChange={e => apply(e.target.value as Density)}>
          {densities.map(d => <option key={d}>{d}</option>)}</select></label></div>
        <section className="disclosures" aria-label="Workspace disclosures">{page!=="register" && page!=="reference" &&
          <><div><h2>Identity</h2><p>{showRecords && ["project","lifecycle","claims","community"].includes(page) ? project ?? "No project binding" : "No verified binding"}</p></div>
          <div><h2>Authority</h2><p>Unverified · No spending grant</p></div></>}<div><h2>Access</h2><p>Read only · Disconnected</p></div>
          <div><h2>Warnings</h2><p>{isReleaseTwo(page) ? "Synthetic observations only · See each read for source qualification." : "Synthetic observations"}</p></div><div><h2>Fees</h2><p><Amount value={{status:"frontier-pending",item:"F3"}}/></p></div></section>
        {(page==="paper" || page==="practice") && <PaperBanner/>}
        {offline && <StateBanner state="stale">Offline. Historical synthetic records only. No requests queued.</StateBanner>}
        {page==="terminal" && <p role="note">Non-binding route preview · Simulation only</p>}
        {isReleaseTwo(page) && (example==="partial" || example==="stale") ?
          offline ? <ReadStatus example="offline" page={page}/> :
          <ScenarioObservation key={JSON.stringify([page,example])} page={page} condition={example}/> : page!=="missing" && <ReadStatus example={example} page={page}/>}
        <ReadBoundary key={page}>{!showRecords ? null : page==="missing" ? <p>Screen unavailable.</p> : page==="reference" ? <Reference/> : page!=="register" ? null : read.status==="ready" ? <Register data={read.data} select={selectProject} filters={filters} change={changeFilters}/> :
          <StateBanner state={read.status==="error" ? "error" : "loading"}>Discovery observation {read.status==="error" ? "unavailable." : "requested."}</StateBanner>}</ReadBoundary>
        <ReadBoundary key={JSON.stringify([generation,project])}><ReleaseScreen available={!offline && example==="archive"} page={page==="missing" || (!showRecords && page!=="review") ? "reference" : page} project={project}
          observation={selected}/></ReadBoundary>
        {page==="review" && example==="archive" && !offline && <TransferExample key={generation} port={fixtureConsent}/>}
        {showRecords && page!=="register" && <ScreenWitness key={JSON.stringify([page,generation,project])} page={page} project={project}/>}
        {isReleaseTwo(page) && !offline && example==="archive" && <ReadBoundary key={JSON.stringify([page,generation,project,example])}>
          <ReleaseTwoScreen page={page} project={project} select={selectProject}/></ReadBoundary>}
        <Toast message={notice}/></main></div></div>;
}
