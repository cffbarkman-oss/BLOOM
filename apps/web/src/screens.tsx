import { useState, type ReactNode } from "react";
import { IntentScreen, Facts, Links, type IntentScreenProps } from "./intent-screen.js";
import { LifecycleHistory } from "./lifecycle.js";
import { CaseTrail } from "./case-trail.js";
import { RiskExample } from "./risk-panel.synthetic.js";
import { WatchlistExample } from "./watchlist.synthetic.js";
import { MarketTicketEntry, MarketTicketScreen, type TicketVisit } from "./market-trade-ticket.js";

export { titles, type Page } from "./screen-titles.js";

// The fixed archive harness supplies historical panels to the same intent forms.
export function ReleaseScreen(props:IntentScreenProps) {
  const {page,project,available=true}=props;
  const [receipt, inspect] = useState(false);
  const [caseCategory, setCaseCategory] = useState<"Moderation"|"Receipt">("Receipt");
  const [visit, showTicket] = useState<TicketVisit|null>(null);
  // A ticket opens from the marketplace and shows on the quote review screen. Any other screen closes it,
  // so a curve or claim intent never lands on an old ticket.
  if (visit && page!=="market" && page!=="review") showTicket(null);
  const ticket = page==="review" ? visit : null;
  function archive(projectInfo:ReactNode) {
    switch (page) {
    case "activity": return <section className="card"><h2>Recorded receipts</h2><p>Demo archive · Partial scope · Freshness not established.</p>
      <button onClick={()=>inspect(!receipt)} aria-expanded={receipt}>Inspect synthetic claim receipt</button>
      {receipt && <section><h2>Receipt detail</h2><p>Fixture entry R-1 · claim record · 2026-12-03 14:00 UTC. Amount unknown.</p>
        <Facts labels={["Request","Authorization","Signer exposure","Submission","Execution result","Confirmation","Finality","Source debit","In transit","Destination spendability","Outstanding obligation","Reconciliation"]}/>
        <p>Do not submit again while the previous result is unknown.</p></section>}<Links pages={["support","account"]}/></section>;
    case "lifecycle": return <>{projectInfo}<section className="card"><LifecycleHistory project={project!}/><h2>Migration evidence</h2>
      <Facts labels={["Final fill","Terminal marginal price","Initial native spot","Net pool ratio","Reconciliation","Spent and unused reserves","Successor pool","Net liquidity","Migration time","LP rights and controller","Protection duration","Venue pause","Source debit","In transit","Destination spendability"]}/>
      <p>Migration outcome unknown. No successor route qualified.</p><Links pages={["project","activity","support"]}/></section></>;
    case "community": return <>{projectInfo}<section className="card"><h2>Creator announcements</h2><p>No visible announcements in this fixture view.</p>
      <h2>Moderated chat</h2><p>No visible messages in this fixture view. Author verification unknown.</p>
      <p>Posting and moderation require a scoped grant. Appeal assignment unavailable.</p>
      <a href="#support" onClick={()=>setCaseCategory("Moderation")}>Inspect appeal support options</a><Links pages={["support","project"]}/></section></>;
    case "support": return <CaseTrail initialSubject={caseCategory} available={available}/>;
      default: return null;
    }
  }
  // Always the first child, so its drafts survive. It shows nothing on the reference page.
  const screen = <IntentScreen {...props} page={ticket ? "reference" : page} archive={archive}/>;
  if (page==="market") return <>{screen}<MarketTicketEntry open={showTicket}/></>;
  if (ticket) return <>{screen}<MarketTicketScreen visit={ticket} change={showTicket} available={available}/></>;
  // The synthetic risk example follows the project's own observation and is labelled as unbound.
  if (page==="project" && project) return <>{screen}<RiskExample project={project}/></>;
  // The synthetic watchlist example has no account binding and is labelled as such.
  return page==="watchlist" ? <>{screen}<WatchlistExample/></> : screen;
}
