import type { LaunchpadDiscovery, R1Discovery } from "@bark/api-client";
import { EvidenceChip, ReadTable, Search, StateBanner } from "./components.js";

type DiscoveryProjects = LaunchpadDiscovery | NonNullable<R1Discovery["data"]>["projects"];
export type ProjectRow = Extract<DiscoveryProjects["evidence"], {state:"observed"}>["value"]["items"][number];

export type Filters = {identity:string; group:string; chain:string; program:string; commitment:string; sort:string};
export const initialFilters:Filters = {identity:"",group:"All groups",chain:"Any attachment",program:"",commitment:"confirmed",sort:"Archive order"};
export function Register({data, select, filters, change, commitment="confirmed"}: {data:DiscoveryProjects; select:(id:string,row:ProjectRow)=>void;
  commitment?:string; filters:Filters; change:(value:Filters)=>void}) {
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
    {filters.commitment!==commitment ? <StateBanner state="partial">No finalized discovery snapshot available.</StateBanner> : rows.length ? <ReadTable caption="Recorded project identities and observations" headings={["Project identity", "Recorded stage", "Commitment"]}>
      {rows.map(row => <tr key={row.id}><th scope="row"><a id={"project-link-"+row.id} href="#project" onClick={()=>select(row.id,row)}>{row.id}</a></th>
        <td><span className="mobile-label" aria-hidden="true">Recorded stage</span>{row.facts.stage.state === "observed" ? <><EvidenceChip>{row.facts.stage.value}</EvidenceChip>
          <small>{row.facts.stage.source} · {row.facts.stage.observedAt}</small></> : row.facts.stage.state}</td>
        <td><span className="mobile-label" aria-hidden="true">Commitment</span>{row.commitment}<details><summary>Evidence</summary><dl>
        {Object.entries(row.facts).filter(([key])=>key!=="stage").map(([key,fact])=><div key={key}><dt>{key}</dt>
          <dd>{fact.state==="observed" ? (typeof fact.value==="object" ? fact.value.chain+" / "+fact.value.address : String(fact.value)) : fact.state}</dd></div>)}
        </dl></details></td></tr>)}</ReadTable> :
      <StateBanner state="empty">No matching records in this fixture selection.</StateBanner>}
    <p className="foot">Coverage: {evidence.coverage}. Freshness not established.</p></section>;
}

