import { Component, useId, useRef, useState, type ReactNode, type KeyboardEvent } from "react";
import { amountText, type DisplayAmount } from "./amount.js";

export function Button({children, onClick}: {children: ReactNode; onClick: () => void}) {
  return <button type="button" onClick={onClick}>{children}</button>;
}
export function Search({value, change}: {value: string; change: (v: string) => void}) {
  return <label className="search">Filter projects<input type="search" value={value}
    onChange={event => change(event.target.value)} placeholder="Project identity" /></label>;
}
export function ReadTable({caption, headings, children}: {caption: string; headings: string[]; children: ReactNode}) {
  return <table><caption>{caption}</caption><thead><tr>{headings.map(h => <th key={h} scope="col">{h}</th>)}</tr></thead>
    <tbody>{children}</tbody></table>;
}
export function Tabs({label, panels}: {label: string; panels: readonly {name: string; content: ReactNode}[]}) {
  const id = useId();
  const [active, select] = useState(0);
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  function move(e: KeyboardEvent, i: number) {
    const targets: Record<string, number> = { Home: 0, End: panels.length - 1,
      ArrowRight: (i + 1) % panels.length, ArrowLeft: (i + panels.length - 1) % panels.length };
    if (!Object.hasOwn(targets, e.key)) return;
    e.preventDefault();
    select(targets[e.key]);
    buttons.current[targets[e.key]]?.focus();
  }
  return <><div role="tablist" aria-label={label}>{panels.map(({name}, i) =>
    <button type="button" key={name} ref={el => { buttons.current[i] = el; }} role="tab" id={id+"t"+i}
      aria-controls={id+"p"+i} aria-selected={active === i} tabIndex={active === i ? 0 : -1}
      onKeyDown={e => move(e,i)} onClick={() => select(i)}>{name}</button>)}</div>
    {panels.map(({name, content}, i) => <div key={name} role="tabpanel" hidden={active !== i}
      tabIndex={0} id={id+"p"+i} aria-labelledby={id+"t"+i}>{content}</div>)}</>;
}
export function InfoDialog({title, children}: {title: string; children: ReactNode}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  return <><Button onClick={() => ref.current?.showModal()}>{title}</Button>
    <dialog ref={ref} aria-labelledby={id}><h2 id={id}>{title}</h2>{children}
      <Button onClick={() => ref.current?.close()}>Close</Button></dialog></>;
}
export function Toast({message}: {message: string}) { return <div role="status">{message}</div>; }
export function EvidenceChip({children}: {children: ReactNode}) { return <span className="chip">{children}</span>; }
export function Amount({value}: {value: DisplayAmount}) { return <span className="amount">{amountText(value)}</span>; }
export const states = {
  loading: "Loading", empty: "Empty result", partial: "Partial coverage", stale: "Stale observation",
  blocked: "Access blocked", error: "Read failed", "frontier-pending": "Frontier pending",
} as const;
export type ReadState = keyof typeof states;
export function StateBanner({state, children}: {state: ReadState; children: ReactNode}) {
  return <div className="banner" data-state={state} role={state === "error" ? "alert" : "status"}>
    <strong>{states[state]}</strong> <span>{children}</span></div>;
}
export class ReadBoundary extends Component<{children: ReactNode}, {failed: boolean}> {
  override state = {failed: false};
  static getDerivedStateFromError() { return {failed: true}; }
  override render() {
    return this.state.failed ? <StateBanner state="error">This panel could not be displayed.</StateBanner> : this.props.children;
  }
}
