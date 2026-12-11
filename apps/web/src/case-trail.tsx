import { useEffect, useRef, useState } from "react";

const sample = {
  synthetic: true,
  title: "Receipt inquiry", reference: "S-1", impact: "Unknown",
  entries: [
    ["2026-12-03T14:01:00Z", "Requester", "Opened a receipt inquiry."],
    ["2026-12-03T14:02:00Z", "Support", "Support requested reconciliation review."],
  ],
} as const;
const subjects = {
  Receipt: "Review the recorded receipt and outstanding reconciliation.",
  Recovery: "Check which recovery options are available.",
  Moderation: "Request an independent review of a moderation record.",
};
type Subject = keyof typeof subjects;
export function CaseTrail({initialSubject="Receipt",available=true}:{initialSubject?:Subject;available?:boolean}) {
  const [detail, select] = useState<"sample"|"local"|null>(null);
  const [draft, compose] = useState(false);
  const [subject, choose] = useState<Subject>(initialSubject);
  const [record, save] = useState<{synthetic:true; subject:Subject}|null>(null);
  const [corrected, correct] = useState(false);
  const [escalated, escalate] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const category = useRef<HTMLSelectElement>(null);
  useEffect(() => {
    if (draft) category.current?.focus();
    else if (detail === "local") heading.current?.focus();
  }, [draft, detail, corrected, escalated]);
  return <section className="card"><h2>Fixture cases</h2>
    <p>Case intake and replies unavailable. Do not enter any password, private key, seed phrase or recovery secret.</p>
    <button aria-expanded={detail==="sample"} onClick={()=>select(detail==="sample" ? null : "sample")}>View receipt inquiry</button>
    {record ? <button onClick={()=>select("local")}>View local case</button> :
      <button onClick={()=>compose(true)}>Prepare fixture case</button>}
    {draft && <form onSubmit={e=>{e.preventDefault();save({synthetic:true,subject});compose(false);select("local");}}>
      <label>Case category<select ref={category} value={subject} onChange={e=>choose(e.target.value as Subject)}>
        {Object.keys(subjects).map(value=><option key={value}>{value}</option>)}</select></label>
      <p>Case summary · {subjects[subject]}</p><p>Financial impact unknown. Linked evidence unqualified.</p>
      <button disabled={!available}>Record local example</button></form>}
    {detail==="local" && record && <section><h2 ref={heading} tabIndex={-1}>{record.subject} · Local case</h2>
      <p>{subjects[record.subject]}</p><ol aria-live="polite"><li>Requester recorded this synthetic example for this visit.</li>
      {corrected && <li>Requester corrected the synthetic record. The original entry is retained.</li>}
      {escalated && <li>Requester asked for independent assessment. Assignment unknown.</li>}</ol>
      <button disabled={!available || corrected || escalated} onClick={()=>correct(true)}>Append fixture correction</button>
      <button disabled={!available || escalated} onClick={()=>escalate(true)}>Record fixture escalation</button>
      <p>Delivery, assignment and financial outcome unknown.</p></section>}
    {detail==="sample" && <section><h2>{sample.title} · Open</h2><p>Synthetic case {sample.reference} · Financial impact unknown</p><ol>
      {sample.entries.map(([time,role,note])=><li key={time}><time dateTime={time}>{time}</time> · {role} · {note}</li>)}</ol>
      <p>Response target unknown. Correction, compensation and payout each require separate evidence.</p></section>}
    <nav className="related" aria-label="Related screens"><a href="#activity">Activity and receipts</a><a href="#account">Account and recovery</a></nav></section>;
}
