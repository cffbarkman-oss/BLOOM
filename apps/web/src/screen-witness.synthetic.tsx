import { useState } from "react";

// Separate bound read-only snapshots. Their data never shares the demo project selection.
export const readerSnapshots = {
  signedOut:{synthetic:true,profile:"test",mode:"Demo",reason:"Signed out. Only fixture help is available."},
  wrongGrant:{synthetic:true,profile:"test",mode:"Demo",reason:"The reader lacks the grant for this record."},
  paperReader:{synthetic:true,profile:"test",mode:"Paper",reason:"Simulated paper partition. No launch or payout grant."},
  eventReader:{synthetic:true,profile:"test",mode:"Event",reason:"Separate synthetic event partition. No launch or payout grant."},
  liveReader:{synthetic:true,profile:"test",mode:"Live",reason:"Live-labelled account fixture. Synthetic data only. No spending grant."},
} as const;
export function readerSnapshot(example:string) {
  return Object.hasOwn(readerSnapshots,example) ? readerSnapshots[example as keyof typeof readerSnapshots] : undefined;
}

// Independent, immutable archived examples. Selecting a record never advances a workflow.
const cases = {
  register: {
    "Invalid cursor": "Page reference is invalid. Reset the discovery filters and read the first page.",
    "Changed snapshot": "The stored page reference no longer occurs in this snapshot. Coverage across pages is unknown.",
  },
  studio: {
    "Saving": "Fixture draft acknowledgement pending. Publication unavailable.",
    "Saved": "Draft acknowledged. Mint and pool attachments unknown.",
    "Denied": "Draft grant unavailable. Local edits may be inspected.",
    "Known failure": "Validation failed before the draft was recorded. Correct the requested configuration.",
    "Idempotency conflict": "The same draft request reference has different terms. Inspect the original record.",
    "Uncertain save": "Draft acknowledgement unavailable. Check the existing request through support. No second save.",
  },
  project: {
    "Curve trading": "Curve stage recorded. Spendable balance, price series and trade route unqualified.",
    "Graduation pending": "Final-fill evidence incomplete. Curve intent blocked.",
    "Migration in progress": "Successor liquidity and spendability unknown. Curve intent blocked.",
    "Direct pool": "Direct-pool creation recorded. Curve trading unavailable.",
    "Graduated": "Historical graduation label. Current protection and successor trading unknown.",
    "Paused": "Venue pause recorded. LP protection independently unknown.",
    "Incomplete": "Actual stage unresolved. Inspect lifecycle and reconciliation.",
    "Chart unavailable": "No matching stored trades in this series. Lifecycle observations remain readable.",
  },
  review: {
    "Expired": "The test clock exceeded consent expiry. Old terms are read-only.",
    "Invalidated": "The intent, scope or terms changed. A fresh explicit review is required.",
    "Waiting for signer": "Historical handoff requested. Admission and signature unknown.",
    "Rejected before exposure": "Synthetic no-exposure and no-dispatch evidence recorded. No retry grant.",
    "Cancelled before dispatch": "Synthetic pre-exposure disposition recorded. No transfer sent.",
    "Result unknown": "Previous request outcome unknown. Inspect activity. Do not consume a replacement grant.",
  },
  activity: {
    "Rejected before exposure": "No exposure or dispatch according to the fixture disposition.",
    "Possible exposure": "Signer exposure possible. Submission unknown. Reconciliation required.",
    "Confirmed": "Confirmation recorded. Finality, destination spendability and reconciliation unknown.",
    "Finalized": "Finality recorded. Receipt matching and obligation discharge pending.",
    "Reconciled": "Fixture receipt and obligation matched. The scope of this archived match is one receipt.",
    "Mismatch": "Received amount differs from the obligation. Discharge disputed. Inspect support.",
  },
  lifecycle: {
    "Interrupted migration": "Actual stage migrating. Final fill, dual price parity, spent and unused reserves unqualified.",
    "Historical lock": "Historical protection observation only. Current tranche rights and venue pause unknown.",
  },
  claims: {
    "Accrued": "Accrual recorded. Backing and claimability unknown.",
    "Claimable in fixture": "Synthetic entitlement backed in the archive. Claim request unavailable.",
    "Review pending": "Native asset and beneficiary terms await review. No conversion selected.",
    "Requested": "Request recorded. No delivery observation.",
    "Consumed": "Claim reservation consumed. Destination balance and discharge unknown.",
    "Outcome unknown": "Check the existing obligation. Do not repeat the claim.",
    "Partial delivery": "One receipt matched. Residual obligation open.",
    "Full delivery": "Delivery recorded. Finality and reconciliation pending.",
    "Discharged": "Finalized receipt and synthetic obligation matched in this example.",
    "Known failure": "Payout failed. Incurred costs and outstanding rights require independent evidence.",
  },
  account: {
    "Connected read-only": "Connection observed. No current identity proof or spending grant.",
    "Proof stale": "Proof freshness expired. Revalidation required.",
    "Scoped preview": "Synthetic reader may view this fixture. Spending unavailable.",
    "Revoked": "Previous binding revoked. Do not replay a prior request.",
    "Host cancelled": "Host returned a cancellation. Financial outcome unknown.",
    "Host timeout": "No host response. Do not initiate another handoff.",
    "Recovery requested": "Recovery request recorded. Current binding unchanged.",
    "Recovery waiting": "Awaiting independent recovery evidence.",
    "Recovery accepted": "Recovery record accepted. A fresh binding is required before access.",
    "Recovery rejected": "Recovery request denied. Claims and receipt history require separate review.",
    "Recovery unknown": "Recovery outcome unavailable. Check the existing request through support.",
  },
  community: {
    "Creator statement": "Creator announcement · Synthetic field notes. Author role is separate from project safety.",
    "Participant": "Participant chat · Synthetic question about the project. Verification unknown.",
    "Held": "Post held for review. Body withheld.",
    "Denied": "Project posting grant unavailable. No post delivered.",
    "Pending": "Submission pending. No acknowledgement yet.",
    "Acknowledged": "Post acknowledgement recorded for this fixture reference.",
    "Duplicate": "Existing acknowledgement found. No second post.",
    "Unknown outcome": "Acknowledgement unavailable. Refresh visible history only.",
    "Visibility changed": "Viewer snapshot invalidated. Refresh the permitted feed. Body withheld.",
    "Removed": "Moderation removal recorded. Body withheld.",
    "Reversed": "Moderation action reversed. Current viewer visibility requires a fresh read.",
    "Appeal pending": "Appeal recorded. Independent reviewer unassigned.",
    "Appeal upheld": "Independent review retained the moderation action. Body withheld.",
    "Appeal overturned": "Independent review overturned the action. Current visibility unknown.",
  },
  support: {
    "In progress": "Case assigned for review. Financial impact unknown.",
    "Waiting on user": "A nonsecret correction was requested. No payment authorized.",
    "Resolved": "Nonfinancial case closed after a recorded correction. No compensation instruction.",
    "Reopened": "Earlier resolution retained in history. New unmatched receipt reopened the case.",
    "Correction recorded": "Correction appended to the case trail. Earlier entries retained.",
    "Escalated": "Independent assessment requested. Assignment and response target unknown.",
    "Unknown intake": "Case acknowledgement unavailable. Inspect the existing reference before another request.",
    "Payment proposed": "Proposal recorded. Approval, execution and reconciliation unknown.",
    "Payment approved": "Approval recorded. No execution or matched receipt.",
    "Execution reported": "Execution record present. Beneficiary receipt and reconciliation pending.",
  },
} as const;

export const witnessSource = {synthetic:true, profile:"test", cases} as const;
export function ScreenWitness({page,project}:{page:string;project:string|null}) {
  const [which,choose] = useState("");
  if (!Object.hasOwn(cases,page) || (!project && ["project","lifecycle","claims","community"].includes(page))) return null;
  const rows:Readonly<Record<string,string>> = cases[page as keyof typeof cases];
  return <section className="card"><h2>Archived state examples</h2><p>Synthetic · Test profile · Independent examples</p>
    <label>Archived {page} condition<select value={which} onChange={e=>choose(e.target.value)}>
      <option value="">Select an example</option>{Object.keys(rows).map(k=><option key={k}>{k}</option>)}</select></label>
    <p role="status">{rows[which]}</p></section>;
}
