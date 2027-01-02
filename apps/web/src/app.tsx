import { SellRisk, sellExample } from "./sell-risk.synthetic.js";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { LaunchpadDiscovery } from "@bark/api-client";
import type { FixtureConsent } from "./transfer-review.synthetic.js";
import { readerSnapshot } from "./screen-witness.synthetic.js";
import { ContractScreen } from "./contract-screen.js";
import type { Scenario } from "./contract-reads.js";
type ArchivePorts = {
  ReleaseScreen: typeof import("./screens.js").ReleaseScreen;
  readDiscovery: typeof import("./data.js").readDiscovery;
  TransferExample: typeof import("./transfer-review.synthetic.js").TransferExample;
  ScreenWitness: typeof import("./screen-witness.synthetic.js").ScreenWitness;
  ReleaseTwoScreen: typeof import("./release-two.js").ReleaseTwoScreen;
  ScenarioObservation: typeof import("./release-two.js").ScenarioObservation;
};
import { Register, initialFilters, type ProjectRow } from "./register.js";
import { Amount, InfoDialog, ReadBoundary, StateBanner, Tabs, Toast, type ReadState } from "./components.js";

import { readExamples, ReadStatus, type Example } from "./read-status.js";
import { liveTitle, titles, type Page, type Route } from "./screen-titles.js";

import { isReleaseTwo, PaperBanner } from "./release-two.js";
import { LIVE_DISCLOSURE, liveActions, LiveDevnetWorkspace, LiveDisclosures, openLive, sameOriginPorts, type LiveDevnetPorts } from "./web-live-devnet-workspace.js";

const densities = ["Simple", "Balanced", "Advanced"] as const;
type Density = typeof densities[number];
function savedDensity(): Density {
  try { return densities.find(item => item === localStorage.getItem("bark.preview.density")) ?? "Balanced"; }
  catch { return "Balanced"; }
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
      {name: "Sell risk", content: <section><h3>Sell simulation</h3><p>Synthetic example · Test profile</p>
        <SellRisk result={sellExample}/></section>},
    ]}/></section>;
}

type ReadResult = {status:"loading" | "error"} | {status:"ready"; data: LaunchpadDiscovery};
const route = (): Route => {
  const name = window.location.hash.slice(1) || "register";
  return name==="live" || Object.hasOwn(titles,name) ? name as Route : "missing";
};
// `live` gives the live devnet mode its wallet, balances and transport. Without it, that mode can only read the market
// of the page's own host. The fixed archive has no live mode.
export function App({fixtureConsent,archive,live}: {archive?:ArchivePorts;fixtureConsent?: FixtureConsent;live?:LiveDevnetPorts} = {}) {
  const contract = !archive;
  const [current, navigate] = useState(route);
  const isLive = contract && current==="live";
  // No fixture screen or fixture read has the live route as its page.
  const page: Page | "missing" = current==="live" ? "missing" : current;
  const [filters, changeFilters] = useState(initialFilters);
  const [selection, select] = useState<{id:string|null; row?:ProjectRow}>({id:null});
  const project=selection.id;
  function selectProject(id:string|null,row?:ProjectRow) { select(row ? {id,row} : {id}); }
  const [density, setDensity] = useState(savedDensity);
  const [example, chooseExample] = useState<Example>("archive");
  const scenarios: Partial<Record<Example, Scenario>> = {
    archive:new URLSearchParams(location.search).get("scenario")==="compliance-pending" ? "compliance-pending" : "fresh",
    stale:"stale",partial:"partial",empty:"empty",unavailable:"error",
  };
  const scenario = scenarios[example];
  const snapshot = readerSnapshot(example);
  const showRecords = ["archive","stale","partial","offline"].includes(example);
  const [generation, rebind] = useState(0);
  const [offline, setOffline] = useState(!navigator.onLine);
  const [notice, announce] = useState("");
  const [read, setRead] = useState<ReadResult>({status:"loading"});
  const ports = useMemo(() => live ?? sameOriginPorts(window.location.origin), [live]);
  // The open live session with the wallet address, its balances, the trade under review and the last trade sent. In memory only.
  const session = useRef(openLive());
  const [, redraw] = useState(0);
  const actions = useMemo(() => liveActions(ports, () => session.current, next => { session.current = next; redraw(n=>n+1); }), [ports]);
  const target = session.current.focus;
  const previous = useRef(current);
  const returns = useRef(new Map<number, {id:string; scroll:number}>());
  const nextReturn = useRef(0);
  useLayoutEffect(() => {
    document.title = (isLive ? liveTitle : page === "missing" ? "Record not available" : titles[page]) + " · Bark";
    if (previous.current === current) return;
    previous.current = current;
    const saved = returns.current.get(history.state?.barkReturn);
    const anchor = saved
      ? document.getElementById(saved.id) : null;
    (anchor ?? document.getElementById("route-title"))?.focus();
    if (anchor && saved) window.scrollTo(0, saved.scroll);
  }, [page,current,isLive]);
  useEffect(() => {
    if (!isLive) return;
    const network = () => actions.networkChanged();
    const restored = (event:PageTransitionEvent) => { if (event.persisted) network(); };
    announce(LIVE_DISCLOSURE);
    void actions.search();
    // Quotes and balances grow old without an event. So the screen looks at the clock every second.
    const clock = setInterval(() => redraw(n=>n+1), 1000);
    window.addEventListener("online", network);
    window.addEventListener("offline", network);
    window.addEventListener("pageshow", restored);
    return () => { clearInterval(clock); window.removeEventListener("online", network); window.removeEventListener("offline", network);
      window.removeEventListener("pageshow", restored); actions.close(); announce("Fixture preview. Synthetic data only."); };
  }, [isLive,actions]);
  useLayoutEffect(() => { if (target) document.getElementById(target.id)?.focus(); }, [target]);
  useEffect(() => {
    let mounted = true;
    if (archive) archive.readDiscovery().then(data => { if (mounted) setRead({status:"ready", data}); },
      () => { if (mounted) setRead({status:"error"}); });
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
    return () => { mounted = false; document.removeEventListener("visibilitychange",visibility); window.removeEventListener("pageshow",restored); window.removeEventListener("online",network); window.removeEventListener("offline",network); window.removeEventListener("hashchange", onHash); };
  }, [archive]);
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
      <span className="scope">{isLive ? "Live · Solana devnet · Test network" : <>Simulation · {page==="paper" || page==="practice" || (contract && !isReleaseTwo(page) && !snapshot) ? "Paper" : snapshot?.mode ?? "Demo"}{isReleaseTwo(page)
        ? <><span className="r2-synthetic-badge"> · Synthetic</span><span className="r2-no-observation"> · No qualified observation</span></> : (contract || read.status === "ready" && read.data.synthetic) && " · Synthetic"}</>}</span></header>
    <div className="layout"><aside><nav aria-label="Workspace"><a href="#register" aria-current={page==="register" ? "page" : undefined}>Project register</a>
      {(["studio","activity","account","support","market"] as const).map(key=><a href={"#"+key} key={key} aria-current={page===key ? "page" : undefined}>{titles[key]}</a>)}
      <a href="#reference" aria-current={page==="reference" ? "page" : undefined}>Read model reference</a>
      {contract && <a href="#live" aria-current={isLive ? "page" : undefined}>{liveTitle}</a>}</nav>
      {!isLive && <InfoDialog title="Preview details"><p>Private simulation with synthetic observations. Account disconnected.
        This preview uses local fixtures. Financial actions are blocked.</p><label>Fixture read condition<select value={example} onChange={event=>{
          const next = event.target.value as Example;
          chooseExample(next);
          if (contract) selectProject(project);
          returns.current.clear();
          if (readerSnapshot(next) || ["denied","expired","mismatch"].includes(next)) { selectProject(null); changeFilters(initialFilters); rebind(n=>n+1); }
        }}>{Object.entries(readExamples).map(([key,title])=><option key={key} value={key}>{title}</option>)}</select></label>{archive && page==="register" && showRecords && <archive.ScreenWitness page={page} project={project}/>}</InfoDialog>}</aside>
      <main id="content" tabIndex={-1}><div className="title"><div><p className="kicker">Night Orchard / {isLive ? "Live mode" : "Workspace"}</p>
        <h1 id="route-title" tabIndex={-1}>{isLive ? liveTitle : page==="missing" ? "Record not available" : titles[page]}</h1></div>
        <label>Display density<select disabled={page==="project" || page==="studio" || page==="terminal"} value={density} onChange={e => apply(e.target.value as Density)}>
          {densities.map(d => <option key={d}>{d}</option>)}</select></label></div>
        {isLive ? <><LiveDisclosures connected={session.current.account?.status==="connected"}/>
          <ReadBoundary key="live"><LiveDevnetWorkspace ports={ports} session={session.current} actions={actions} offline={offline}/></ReadBoundary></> : <>
        <section className="disclosures" aria-label="Workspace disclosures">{page!=="register" && page!=="reference" &&
          <><div><h2>Identity</h2><p>{showRecords && ["project","lifecycle","claims","community"].includes(page) ? project ?? "No project binding" : "No verified binding"}</p></div>
          <div><h2>Authority</h2><p>Unverified · No spending grant</p></div></>}<div><h2>Access</h2><p>Read only · Disconnected</p></div>
          <div><h2>Warnings</h2><p>{isReleaseTwo(page) ? "Synthetic observations only · See each read for source qualification." : "Synthetic observations"}</p>{(page==="project" || page==="terminal") && <SellRisk/>}</div><div><h2>Fees</h2><p><Amount value={{status:"frontier-pending",item:"F3"}}/></p></div></section>
        {(page==="paper" || page==="practice") && <PaperBanner/>}
        {offline && <StateBanner state="stale">Offline. Historical synthetic records only. No requests queued.</StateBanner>}
        {page==="terminal" && <p role="note">Non-binding route preview · Simulation only</p>}
        {contract && page!=="reference" && page!=="missing" ? <ReadBoundary key={JSON.stringify([generation,project,example])}>
          {offline ? <ReadStatus example="offline" page={page}/> : scenario ?
            <ContractScreen page={page} project={project} select={selectProject} observation={selection.row?.commitment===filters.commitment ? selection.row : undefined} scenario={scenario} filters={filters} change={changeFilters}/> : <ReadStatus example={example} page={page}/>}
        </ReadBoundary> : archive ? <>
        {isReleaseTwo(page) && (example==="partial" || example==="stale") ?
          offline ? <ReadStatus example="offline" page={page}/> :
          <archive.ScenarioObservation key={JSON.stringify([page,example])} page={page} condition={example}/> : page!=="missing" && <ReadStatus example={example} page={page}/>}
        <ReadBoundary key={page}>{!showRecords ? null : page==="missing" ? <p>Screen unavailable.</p> : page==="reference" ? <Reference/> : page!=="register" ? null : read.status==="ready" ? <Register data={read.data} select={selectProject} filters={filters} change={changeFilters}/> :
          <StateBanner state={read.status==="error" ? "error" : "loading"}>Discovery observation {read.status==="error" ? "unavailable." : "requested."}</StateBanner>}</ReadBoundary>
        <ReadBoundary key={JSON.stringify([generation,project])}><archive.ReleaseScreen available={!offline && example==="archive"} page={page==="missing" || (!showRecords && page!=="review") ? "reference" : page} project={project}
          observation={selected}/></ReadBoundary>
        {page==="review" && example==="archive" && !offline && <archive.TransferExample key={generation} port={fixtureConsent}/>}
        {showRecords && page!=="register" && <archive.ScreenWitness key={JSON.stringify([page,generation,project])} page={page} project={project}/>}
        {isReleaseTwo(page) && !offline && example==="archive" && <ReadBoundary key={JSON.stringify([page,generation,project,example])}>
          <archive.ReleaseTwoScreen page={page} project={project} select={selectProject}/></ReadBoundary>}
        </> : page==="reference" ? <Reference/> : <p>Screen unavailable.</p>}</>}
        <Toast message={notice}/></main></div></div>;
}
