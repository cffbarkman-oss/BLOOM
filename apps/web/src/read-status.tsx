import { StateBanner, type ReadState } from "./components.js";
import { titles, type Page } from "./screen-titles.js";
import { readerSnapshot, type readerSnapshots } from "./screen-witness.synthetic.js";

// Reviewers can inject a read failure without changing the environment or account mode.
export const readExamples = {
  archive: "Archive snapshot", signedOut:"Signed-out reader", wrongGrant:"Insufficient read grant",
  paperReader:"Archived paper reader", eventReader:"Archived event reader", liveReader:"Archived live-labelled reader",
  loading: "Loading", empty: "Observed empty result", partial: "Partial coverage", unknown: "Unknown",
  unavailable: "Source unavailable", conflicting: "Conflicting sources", stale: "Stale",
  invalid: "Invalid response", missing: "Record unavailable", offline: "Offline",
  expired:"Session expired", mismatch:"Scope or mode mismatch", limited: "Rate limited", denied: "Scope denied", pending: "Frontier pending",
} as const;
export type Example = keyof typeof readExamples;
const observations: Record<Exclude<Example,"archive"|keyof typeof readerSnapshots>,readonly [ReadState,string]> = {
  loading:["loading","Waiting for the selected observation."],
  empty:["empty","No matching records in the selected fixture snapshot."],
  partial:["partial","Only the displayed fixture records were examined. Total coverage unknown."],
  unknown:["partial","No observation exists for the selected read."],
  conflicting:["partial","Sources disagree. The requested value is unknown."],
  unavailable:["error","The fixture source could not supply this read."],
  stale:["stale","Archived observation from 2026-12-03 14:00 UTC. Its age exceeds the fixture review window."],
  invalid:["error","The response failed validation."],
  missing:["error","Record not available."],
  offline:["stale","Offline. Reads paused. No requests queued."],
  limited:["blocked","Request limit reached. Reset time unknown. Await a later explicit refresh."],
  expired:["blocked","Session expired. Revalidation required."],
  mismatch:["blocked","The response belongs to a different scope or mode."],
  denied:["blocked","Eligibility not established. This record is unavailable for this context."],
  pending:["frontier-pending","This capability is unavailable in this build."],
};
export function ReadStatus({example,page}:{example:Example;page:Page}) {
  if (example==="archive") return null;
  const snapshot = readerSnapshot(example);
  if (snapshot) return <StateBanner state="blocked">{titles[page]} · {snapshot.mode} · Synthetic · Test profile · {snapshot.reason}</StateBanner>;
  const [state,message] = observations[example as keyof typeof observations];
  return <StateBanner state={state}>{titles[page]} · Illustrative read condition · {message}</StateBanner>;
}

/** One live read. A failed read says so and never carries a stand-in value. */
export type LiveReading<T> = {readonly status:"loading"} | {readonly status:"failed"; readonly reason:string} | {readonly status:"ready"; readonly value:T};
export function LiveReadStatus({subject,reading}:{subject:string;reading:LiveReading<unknown>}) {
  if (reading.status==="ready") return null;
  return reading.status==="loading" ? <StateBanner state="loading">{subject} · Reading from devnet.</StateBanner>
    : <StateBanner state="error">{subject} · {reading.reason} No fixture data is shown instead.</StateBanner>;
}
