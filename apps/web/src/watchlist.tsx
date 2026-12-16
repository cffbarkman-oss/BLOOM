import type { Input } from "@bark/evidence";
import type { Watchlist } from "@bark/market";
import type { ProjectId } from "@bark/project";
import { StateBanner } from "./components.js";
import { RiskPanel, riskRow, type RiskEvidence, type RiskFact } from "./risk-panel.js";

// An exact, preformatted indicative price; the screen never scales, sums or rounds it.
export type WatchPrice = {readonly decimal: string; readonly quote: string};
// Signed whole basis points over a whole number of hours (-10000 is a fall to zero).
export type WatchChange = {readonly bps: number; readonly windowHours: number};
// One project's observations for the watchlist, keyed by the @bark/market project id.
export type WatchObservation = {
  readonly projectId: ProjectId;
  readonly name: string;
  readonly price: Input<WatchPrice>;
  readonly change: Input<WatchChange>;
  readonly risk: readonly RiskFact[];
  readonly source: string | null;
  readonly observedAt: string | null;
};
export type WatchlistRead =
  | {readonly status: "loading"}
  | {readonly status: "unavailable"}
  | {readonly status: "ready"; readonly list: Watchlist | null; readonly observations: readonly WatchObservation[]};

const INVALID = "Unknown — reading invalid and not used";
const UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?Z$/;
const DECIMAL = /^(?:0|[1-9][0-9]{0,63})(?:\.[0-9]{1,64})?$/;

// The wording screen of neutralText (@bark/evidence), as in risk-panel.tsx. It cannot be imported
// at run time: that package reads files through node:fs, which the browser bundle cannot load.
function neutral(text: unknown): text is string {
  return typeof text === "string" && text.trim().length > 0 && text.length <= 128 &&
    !/safe|clean|trusted|scam/i.test(text.normalize("NFKC")) && !/[\u0000-\u001f\u007f]/.test(text);
}
function field(value: unknown, key: string): unknown {
  return value !== null && typeof value === "object" ? (value as Record<string, unknown>)[key] : undefined;
}
// Unknown and unavailable keep their own words; anything malformed reads as unknown.
function missing(reading: unknown): string | null {
  const state = field(reading, "state");
  if (state === "unknown") return "Unknown — no observation";
  if (state === "unavailable") return "Unavailable — source could not supply this read";
  return state === "observed" ? null : INVALID;
}

export function priceText(reading: Input<WatchPrice>): string {
  const gap = missing(reading);
  if (gap !== null) return gap;
  const value = field(reading, "value"), decimal = field(value, "decimal"), quote = field(value, "quote");
  return typeof decimal === "string" && DECIMAL.test(decimal) && neutral(quote) ? decimal + " " + quote : INVALID;
}

export function changeText(reading: Input<WatchChange>): string {
  const gap = missing(reading);
  if (gap !== null) return gap;
  const value = field(reading, "value"), bps = field(value, "bps"), hours = field(value, "windowHours");
  if (typeof bps !== "number" || !Number.isSafeInteger(bps) || bps < -10000 ||
      typeof hours !== "number" || !Number.isSafeInteger(hours) || hours < 1 || hours > 8760) return INVALID;
  const size = Math.abs(bps);
  const percent = Math.trunc(size / 100) + "." + String(size % 100).padStart(2, "0") + "%";
  return (bps > 0 ? "+" + percent : bps < 0 ? "−" + percent : percent) + " over " + hours + " h";
}

// The badge only counts the risk panel's own row states; it is never a rating and never says safe.
export function riskBadge(facts: readonly RiskFact[]): {state: RiskEvidence; text: string} {
  if (!Array.isArray(facts) || facts.length === 0) return {state: "unknown", text: "Risk facts unknown · none read"};
  const read = facts.map(fact => ({fact, row: riskRow(fact)}));
  const count = (state: RiskEvidence) => read.filter(({row}) => row.state === state).length;
  const present = read.filter(({fact, row}) => row.state === "observed" && field(field(fact.reading, "value"), "present") === true).length;
  const observed = count("observed"), unknown = count("unknown"), unavailable = count("unavailable");
  return {
    state: observed === facts.length ? "observed" : unavailable > 0 ? "unavailable" : "unknown",
    text: present + " present · " + observed + " of " + facts.length + " observed · " + unknown + " unknown · " + unavailable + " unavailable",
  };
}

function RiskBadge({facts, project}: {facts: readonly RiskFact[]; project: string}) {
  const badge = riskBadge(facts);
  if (!Array.isArray(facts) || facts.length === 0) return <span className="chip" data-state={badge.state}>{badge.text}</span>;
  return <details><summary><span className="chip" data-state={badge.state}>{badge.text}</span></summary>
    <RiskPanel facts={facts} caption={"Risk facts · " + project}/></details>;
}

// The list from @bark/market decides membership and order; observations only fill rows in.
export function WatchlistTable({read, caption}: {read: WatchlistRead; caption: string}) {
  if (read.status === "loading") return <StateBanner state="loading">Watchlist observations are loading. Prices, changes and risk facts not shown yet.</StateBanner>;
  if (read.status !== "ready") return <StateBanner state="error">Watchlist source unavailable. Membership, prices and risk facts unknown.</StateBanner>;
  if (read.list === null) return <StateBanner state="empty">No watchlist with this id. Membership unknown.</StateBanner>;
  const ids: unknown = field(read.list, "projectIds");
  if (!Array.isArray(ids) || !ids.every(id => typeof id === "string" && id.trim().length > 0)) {
    return <StateBanner state="error">Watchlist record invalid and not used. Membership unknown.</StateBanner>;
  }
  const watched = (ids as string[]).filter((id, i) => ids.indexOf(id) === i);
  if (watched.length === 0) return <StateBanner state="empty">No projects on this watchlist.</StateBanner>;
  const observations = Array.isArray(read.observations) ? read.observations : [];
  return <><p><strong>{watched.length} watched {watched.length === 1 ? "project" : "projects"}</strong> · indicative prices, not quotes.
    A missing reading is unknown, not zero and not a pass.</p>
    <table className="watchlist"><caption>{neutral(caption) ? caption : "Watchlist"}</caption><thead><tr>
      <th scope="col">Project</th><th scope="col">Indicative price</th><th scope="col">Change</th><th scope="col">Risk facts</th>
      <th scope="col">Source</th><th scope="col">Observed at (UTC)</th></tr></thead>
      <tbody>{watched.map(id => {
        const seen = observations.find(item => field(item, "projectId") === id);
        const label = seen !== undefined && neutral(seen.name) ? seen.name + " · " + id : id;
        if (seen === undefined) return <tr key={id} data-state="unknown">
          <th scope="row"><span className="mobile-label" aria-hidden="true">Project</span>{id}</th>
          <td colSpan={5}>No observation for this project · price, change and risk facts unknown</td></tr>;
        return <tr key={id}>
          <th scope="row"><span className="mobile-label" aria-hidden="true">Project</span>{label}</th>
          <td><span className="mobile-label" aria-hidden="true">Indicative price</span>{priceText(seen.price)}</td>
          <td><span className="mobile-label" aria-hidden="true">Change</span>{changeText(seen.change)}</td>
          <td><span className="mobile-label" aria-hidden="true">Risk facts</span><RiskBadge facts={seen.risk} project={label}/></td>
          <td><span className="mobile-label" aria-hidden="true">Source</span>{neutral(seen.source) ? seen.source : "Source unknown"}</td>
          <td><span className="mobile-label" aria-hidden="true">Observed at (UTC)</span>
            {typeof seen.observedAt === "string" && UTC.test(seen.observedAt) ? seen.observedAt : "Time unknown"}</td></tr>;
      })}</tbody></table></>;
}
