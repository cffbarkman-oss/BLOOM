import { useEffect, useState } from "react";
import { BarkApiClient, type LaunchpadLifecycle } from "@bark/api-client";
import { StateBanner } from "./components.js";

// Each tuple is a separate historical observation (record label, actual stage).
// A stored "graduated" label alone cannot establish reconciled protection.
const history = new Map<string, readonly (readonly [string,string])[]>([
  ["Orchard Almanac", [["draft","draft"],["funding","funding"],["direct-pool-created","direct-pool-created"]]],
  ["Copper Finch", [["draft","draft"],["validated","validated"],["funding","funding"],["published","published"],
    ["curve-trading","curve-trading"],["graduation-pending","graduation-pending"],["migrating","migrating"],
    ["graduated","migrating"],["awaiting-reconciliation","migrating"]]],
  ["Midnight Grove", [["draft","draft"],["validated","validated"],["incomplete","validated"],
    ["abandoned","validated"]]],
  ["Thistle Creek", [["validated","validated"],["failed","validated"]]],
]);
const absent = {state:"unknown",value:null,source:null,observedAt:null,coverage:"unknown"} as const;
function fixture(project:string, index:number): LaunchpadLifecycle {
  const step = history.get(project)?.[index];
  if (!step) return {mode:"demo",synthetic:true,evidence:absent};
  const reference = {state:"observed",source:"Orchard lifecycle archive",coverage:"partial",
    observedAt:"2026-12-03T13:0"+index+":00Z"} as const;
  const [state,actual] = step;
  return {mode:"demo",synthetic:true,evidence:{...reference,value:{state,step:{
    stepId:"fixture-step-"+index,actualStage:{...reference,value:actual},
    confirmation:state==="migrating" ? {...reference,value:"confirmed"} : absent,finality:absent,
    amountsSpent:absent,unusedReserves:absent,permittedNextActions:absent,
  }}}};
}
export function LifecycleHistory({project}: {project:string}) {
  const stages = history.get(project) ?? [];
  const [index,select] = useState(stages.length-1);
  const [result, receive] = useState<LaunchpadLifecycle|"error"|null>(null);
  useEffect(()=>{
    let current = true;
    const client = new BarkApiClient("http://fixture.invalid",async (input,init)=>{
      const url = new URL(String(input));
      if (init?.method !== "GET" || url.pathname !== "/launchpad/projects/"+encodeURIComponent(project)+"/lifecycle" ||
        url.search !== "?mode=demo") throw Error("Scope mismatch");
      return Response.json(fixture(project,index), { headers: { "Cache-Control": "no-store" } });
    });
    client.request("GET /launchpad/projects/:projectId/lifecycle",{params:{projectId:project},query:{mode:"demo"}})
      .then(record=>{if (current) receive(record.mode==="demo" && record.synthetic===true ? record : "error");},
        ()=>{if (current) receive("error");});
    return ()=>{current=false;};
  },[project,index]);
  const evidence = result && result!=="error" ? result.evidence : null;
  return <section><h2>Recorded step history</h2>
    <label>Archived lifecycle step<select value={index} onChange={e=>{receive(null);select(e.target.selectedIndex);}}>
      {stages.map(([label],i)=><option key={label} value={i}>{label}</option>)}</select></label>
    {evidence?.state==="observed" ? <><p>Recorded state · {evidence.value.state}</p>
      <p>Actual stage · {evidence.value.step.actualStage.value ?? "Unknown"}</p>
      <p>Confirmation · {evidence.value.step.confirmation.value ?? "Unknown"} · Finality · {evidence.value.step.finality.value ?? "Unknown"}</p>
      <p>{evidence.source} · <time dateTime={evidence.observedAt}>{evidence.observedAt}</time> · {evidence.coverage} coverage. Freshness not established.</p></> :
      <StateBanner state={result===null ? "loading" : result==="error" ? "error" : "partial"}>Lifecycle observation {result===null ? "requested." : "unavailable."}</StateBanner>}
    </section>;
}
