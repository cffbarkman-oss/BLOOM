import { useEffect, useRef, useState } from "react";
import records from "../fixtures/f3-transfer.synthetic.json" with { type: "json" };

// Only the isolated browser test host supplies this port. The preview has no write transport.
export interface FixtureConsent {
  select(digest: string | null): Promise<void>;
  consume(digest: string): Promise<string>;
}

export function TransferExample({port}: {port?: FixtureConsent}) {
  const [index, choose] = useState(0);
  const [step, move] = useState<"edit"|"review"|"waiting"|"consumed"|"unknown">("edit");
  const [risk, acknowledge] = useState(false);
  const [consent, confirm] = useState(false);
  const previous = useRef(step);
  const heading = useRef<HTMLHeadingElement>(null);
  const input = useRef<HTMLSelectElement>(null);
  useEffect(() => {
    if (previous.current !== step && step !== "waiting") {
      (step === "edit" ? input.current : heading.current)?.focus();
    }
    previous.current = step;
  }, [step]);
  const record = records[index];
  useEffect(()=>()=>{ void port?.select(null).catch(()=>{}); },[port]);
  async function review() {
    move("waiting");
    try { await port?.select(record.digest); move("review"); } catch { move("unknown"); }
  }
  async function correct() {
    move("waiting");
    try { await port?.select(null); acknowledge(false); confirm(false); move("edit"); } catch { move("unknown"); }
  }
  async function consume() {
    if (!port || !risk || !consent || step !== "review") return;
    move("waiting");
    try { move(await port.consume(record.digest) === "consumed" ? "consumed" : "unknown"); }
    catch { move("unknown"); }
  }
  return <section className="card" aria-label="Separate transfer example">
    <h2 ref={heading} tabIndex={-1}>Transfer rehearsal</h2><p>Synthetic · Test profile · Separate from the launch intent. No wallet or chain.</p>
    {step==="edit" && <><label>Transfer input<select ref={input} value={index} onChange={e=>choose(e.target.selectedIndex)}>
      {records.map((r,i)=><option key={r.digest} value={i}>{r.input} base units · synthetic-chain / X · 0 decimals</option>)}</select></label>
      <button onClick={review}>Inspect transfer terms</button></>}
    {step==="review" && <><p>Fixture clock is frozen. These terms apply to one synthetic transfer.</p>
      <dl className="facts">{record.rows.map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
      <button onClick={correct}>Correct transfer input</button>
      {port ? <><label><input type="checkbox" checked={risk} onChange={e=>acknowledge(e.target.checked)}/>I reviewed the cost and loss disclosures</label>
        <label><input type="checkbox" checked={consent} onChange={e=>confirm(e.target.checked)}/>Use this transfer grant once in the test store</label>
        <button disabled={!risk || !consent} onClick={consume}>Consume synthetic transfer consent</button></>
        : <p>Read-only example. Consent consumption is available in the isolated test harness.</p>}</>}
    {step==="waiting" && <p role="status">Waiting for the fixture host.</p>}
    {step==="consumed" && <p role="status">Consent consumed once. Synthetic funds reserved. No transfer dispatched.</p>}
    {step==="unknown" && <p role="alert">Result unavailable. Inspect the existing record. Do not retry.</p>}
  </section>;
}
