import { useEffect, useState } from "react";
import type { LaunchpadDiscovery } from "@bark/api-client";
import { readDiscovery } from "./data.js";
import { Amount, EvidenceChip, InfoDialog, ReadBoundary, ReadTable, Search, StateBanner, Tabs, Toast, type ReadState } from "./components.js";

const densities = ["Simple", "Balanced", "Advanced"] as const;
type Density = typeof densities[number];
function savedDensity(): Density {
  try { return densities.find(item => item === localStorage.getItem("bark.preview.density")) ?? "Balanced"; }
  catch { return "Balanced"; }
}

function Register({data}: {data: LaunchpadDiscovery}) {
  const [filter, change] = useState("");
  const evidence = data.evidence;
  if (evidence.state !== "observed") return <StateBanner state="partial">Discovery {evidence.state}. Coverage unknown.</StateBanner>;
  const rows = evidence.value.items.filter(row => row.id.toLowerCase().includes(filter.toLowerCase()));
  return <section className="card"><div className="card-head"><div><h2>Project register</h2>
    <p>{evidence.source} · <time dateTime={evidence.observedAt}>{evidence.observedAt}</time></p></div>
    <Search value={filter} change={change}/></div>
    {rows.length ? <ReadTable caption="Recorded project identities and observations" headings={["Project identity", "Recorded stage", "Commitment"]}>
      {rows.map(row => <tr key={row.id}><th scope="row">{row.id}</th>
        <td><span className="mobile-label" aria-hidden="true">Recorded stage</span>{row.facts.stage.state === "observed" ? <><EvidenceChip>{row.facts.stage.value}</EvidenceChip>
          <small>{row.facts.stage.source} · {row.facts.stage.observedAt}</small></> : row.facts.stage.state}</td>
        <td><span className="mobile-label" aria-hidden="true">Commitment</span>{row.commitment}</td></tr>)}</ReadTable> :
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
const route = () => window.location.hash === "#reference" ? "reference" : "register";
export function App() {
  const [page, navigate] = useState(route);
  const [density, setDensity] = useState(savedDensity);
  const [notice, announce] = useState("");
  const [read, setRead] = useState<ReadResult>({status:"loading"});
  useEffect(() => {
    let current = true;
    readDiscovery().then(data => { if (current) setRead({status:"ready", data}); },
      () => { if (current) setRead({status:"error"}); });
    const onHash = () => { navigate(route()); document.getElementById("content")?.focus(); };
    window.addEventListener("hashchange", onHash);
    return () => { current = false; window.removeEventListener("hashchange", onHash); };
  }, []);
  function apply(next: Density) {
    setDensity(next);
    try { localStorage.setItem("bark.preview.density", next); announce(next + " density saved."); }
    catch { announce(next + " density applied for this visit."); }
  }
  return <div data-density={density}><a className="skip" href="#content" onClick={e => { e.preventDefault(); document.getElementById("content")?.focus(); }}>Skip to content</a>
    <header><span className="brand"><b aria-hidden="true">✦</b> Bark</span><span>Night Orchard</span>
      <span className="scope">Simulation · Demo · Synthetic</span></header>
    <div className="layout"><aside><nav aria-label="Workspace"><a href="#register" aria-current={page==="register" ? "page" : undefined}>Project register</a>
      <a href="#reference" aria-current={page==="reference" ? "page" : undefined}>Read model reference</a></nav>
      <InfoDialog title="Preview details"><p>Private simulation with synthetic observations. Account disconnected.
        Sol 61/62 screen endpoints are unavailable. Financial actions are blocked.</p></InfoDialog></aside>
      <main id="content" tabIndex={-1}><div className="title"><div><p className="kicker">Night Orchard / Workspace</p>
        <h1>{page==="register" ? "Launchpad" : "Reference"}</h1></div>
        <label>Display density<select value={density} onChange={e => apply(e.target.value as Density)}>
          {densities.map(d => <option key={d}>{d}</option>)}</select></label></div>
        <section className="disclosures" aria-label="Workspace disclosures"><div><h2>Access</h2><p>Read only · Disconnected</p></div>
          <div><h2>Warnings</h2><p>Synthetic observations</p></div><div><h2>Fees</h2><p><Amount value={{status:"frontier-pending",item:"F3"}}/></p></div></section>
        <ReadBoundary key={page}>{page==="reference" ? <Reference/> : read.status==="ready" ? <Register data={read.data}/> :
          <StateBanner state={read.status==="error" ? "error" : "loading"}>Discovery observation {read.status==="error" ? "unavailable." : "requested."}</StateBanner>}</ReadBoundary>
        <Toast message={notice}/></main></div></div>;
}
