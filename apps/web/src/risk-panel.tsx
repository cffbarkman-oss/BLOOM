import type { Input } from "@bark/evidence";

// One plain token risk fact. Present or not present is the observation; the panel never rates it.
export type RiskFinding = {readonly present: boolean; readonly detail: string};
export type RiskFact = {
  readonly label: string;
  readonly reading: Input<RiskFinding>;
  readonly source: string | null;
  readonly observedAt: string | null;
};
export type RiskEvidence = "observed" | "unknown" | "unavailable";

// The words carry the state; colour (data-state) only repeats it.
export const riskStateWords: Readonly<Record<RiskEvidence, string>> = {
  observed: "Observed", unknown: "Unknown — no observation", unavailable: "Unavailable — source could not supply this read",
};
const INVALID = "Unknown — reading invalid and not used";
const UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?Z$/;

// The wording screen of neutralText (@bark/evidence). It cannot be imported at run time: that
// package reads files through node:fs, which the browser bundle cannot load.
function neutral(text: string): boolean {
  return text.trim().length > 0 && !/safe|clean|trusted|scam/i.test(text.normalize("NFKC")) && !/[\u0000-\u001f\u007f]/.test(text);
}
function wording(text: unknown, fallback: string): string {
  return typeof text === "string" && neutral(text) ? text : fallback;
}

// Anything that is not a well-formed observation reads as unknown, never as observed or absent.
export function riskRow(fact: RiskFact): {state: RiskEvidence; stateText: string; reading: string} {
  const reading: unknown = fact.reading;
  const state: unknown = reading !== null && typeof reading === "object" ? (reading as {state?: unknown}).state : undefined;
  if (state === "unknown" || state === "unavailable") return {state, stateText: riskStateWords[state], reading: "Not established"};
  if (state === "observed") {
    const value: unknown = (reading as {value?: unknown}).value;
    const present: unknown = value !== null && typeof value === "object" ? (value as {present?: unknown}).present : undefined;
    if (typeof present === "boolean") {
      const detail = wording((value as {detail?: unknown}).detail, "Detail withheld by evidence policy");
      return {state, stateText: riskStateWords.observed, reading: (present ? "Present" : "Not present") + " · " + detail};
    }
  }
  return {state: "unknown", stateText: INVALID, reading: "Not established"};
}

export function RiskPanel({facts, caption}: {facts: readonly RiskFact[]; caption: string}) {
  const rows = facts.map(fact => ({fact, ...riskRow(fact)}));
  const count = (state: RiskEvidence) => rows.filter(row => row.state === state).length;
  if (rows.length === 0) return <p><strong>Risk facts unknown</strong> · no risk fact was read</p>;
  return <>
    <p><strong>{count("observed")} of {rows.length} facts observed</strong> · {count("unknown")} unknown · {count("unavailable")} unavailable.
      A fact that was not observed is not a pass.</p>
    <table className="risk-facts"><caption>{wording(caption, "Token risk facts")}</caption><thead><tr>
      <th scope="col">Risk fact</th><th scope="col">State</th><th scope="col">Reading</th><th scope="col">Source</th><th scope="col">Observed at (UTC)</th></tr></thead>
      <tbody>{rows.map(({fact, state, stateText, reading}, i) => <tr key={i} data-state={state}>
        <th scope="row"><span className="mobile-label" aria-hidden="true">Risk fact</span>{wording(fact.label, "Fact label withheld")}</th>
        <td><span className="mobile-label" aria-hidden="true">State</span>{stateText}</td>
        <td><span className="mobile-label" aria-hidden="true">Reading</span>{reading}</td>
        <td><span className="mobile-label" aria-hidden="true">Source</span>{wording(fact.source, "Source unknown")}</td>
        <td><span className="mobile-label" aria-hidden="true">Observed at (UTC)</span>
          {typeof fact.observedAt === "string" && UTC.test(fact.observedAt) ? fact.observedAt : "Time unknown"}</td>
      </tr>)}</tbody></table></>;
}
