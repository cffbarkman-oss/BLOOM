import type { RiskFact } from "./risk-panel.js";
import { WatchlistTable, type WatchObservation, type WatchlistRead } from "./watchlist.js";

// Illustrative watchlist for the private preview. It has no account, project, mint or wallet
// binding and was not read from any venue or chain. The list has the @bark/market Watchlist shape.
// Each price, change and risk state appears at least once, one watched project has no
// observation, and one observation is not on the list (it must not be shown).
const observedAt = "2026-12-16T09:00:00Z";
const mixedRisk = [
  {label: "Mint authority", reading: {state: "observed", value: {present: false, detail: "no mint authority in the synthetic mint record"}},
    source: "Synthetic mint record", observedAt},
  {label: "Permanent delegate", reading: {state: "observed", value: {present: true, detail: "a delegate can move tokens out of any holder account"}},
    source: "Synthetic mint record", observedAt},
  {label: "Transfer hook", reading: {state: "unknown"}, source: null, observedAt: null},
  {label: "Locked liquidity", reading: {state: "unavailable"}, source: "Synthetic lock registry", observedAt: null},
] satisfies readonly RiskFact[];
const observedRisk = [
  {label: "Mint authority", reading: {state: "observed", value: {present: false, detail: "no mint authority in the synthetic mint record"}},
    source: "Synthetic mint record", observedAt},
  {label: "Freeze authority", reading: {state: "observed", value: {present: false, detail: "no freeze authority in the synthetic mint record"}},
    source: "Synthetic mint record", observedAt},
] satisfies readonly RiskFact[];

export const watchlistExample = {
  synthetic: true, profile: "test",
  list: {id: "synthetic-watchlist", projectIds: ["synthetic-lantern-moth", "synthetic-quill-heron", "synthetic-amber-wren", "synthetic-slate-fox", "synthetic-ash-vole"]},
  observations: [
    {projectId: "synthetic-lantern-moth", name: "Lantern Moth", price: {state: "observed", value: {decimal: "0.000042", quote: "fixture-credit"}},
      change: {state: "observed", value: {bps: 1234, windowHours: 24}}, risk: mixedRisk, source: "Synthetic market record", observedAt},
    {projectId: "synthetic-quill-heron", name: "Quill Heron", price: {state: "observed", value: {decimal: "1.5", quote: "fixture-credit"}},
      change: {state: "observed", value: {bps: -500, windowHours: 24}}, risk: observedRisk, source: "Synthetic market record", observedAt},
    {projectId: "synthetic-amber-wren", name: "Amber Wren", price: {state: "unknown"}, change: {state: "unknown"},
      risk: [], source: null, observedAt: null},
    {projectId: "synthetic-slate-fox", name: "Slate Fox", price: {state: "unavailable"}, change: {state: "unavailable"},
      risk: [{label: "Mint authority", reading: {state: "unavailable"}, source: "Synthetic mint record", observedAt: null}],
      source: "Synthetic market record", observedAt: null},
    {projectId: "synthetic-off-list", name: "Off List", price: {state: "observed", value: {decimal: "9", quote: "fixture-credit"}},
      change: {state: "observed", value: {bps: 0, windowHours: 24}}, risk: observedRisk, source: "Synthetic market record", observedAt},
  ] satisfies readonly WatchObservation[],
} as const;

export function WatchlistExample() {
  const read: WatchlistRead = {status: "ready", list: watchlistExample.list, observations: watchlistExample.observations};
  return <section className="card" aria-label="Watchlist prices and risk facts"><h2>Watchlist prices and risk facts</h2>
    <p>Synthetic example · Test profile · No account binding. Not read from any account, venue or chain.</p>
    <WatchlistTable read={read} caption="Synthetic watchlist"/></section>;
}
