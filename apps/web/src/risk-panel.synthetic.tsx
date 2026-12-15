import { RiskPanel, type RiskFact } from "./risk-panel.js";

// Illustrative token risk facts for the private preview. They have no project, mint or wallet
// binding and were not read from any chain. Each evidence state appears at least once.
export const riskExample = {
  synthetic: true, profile: "test",
  facts: [
    {label: "Mint authority", reading: {state: "unknown"}, source: null, observedAt: null},
    {label: "Freeze authority", reading: {state: "unknown"}, source: null, observedAt: null},
    {label: "Transfer fee extension", reading: {state: "observed", value: {present: false,
      detail: "no transfer fee extension in the synthetic mint record"}}, source: "Synthetic mint record", observedAt: "2026-12-14T09:00:00Z"},
    {label: "Permanent delegate", reading: {state: "observed", value: {present: true,
      detail: "a delegate can move tokens out of any holder account"}}, source: "Synthetic mint record", observedAt: "2026-12-14T09:00:00Z"},
    {label: "Transfer hook", reading: {state: "unavailable"}, source: "Synthetic extension read", observedAt: null},
    {label: "Locked liquidity", reading: {state: "unavailable"}, source: "Synthetic lock registry", observedAt: null},
  ] satisfies readonly RiskFact[],
} as const;

export function RiskExample({project}: {project: string}) {
  return <section className="card" aria-label="Token risk facts"><h2>Token risk facts</h2>
    <p>Synthetic example · Test profile · Not read from {project}. No token or chain read.</p>
    <RiskPanel facts={riskExample.facts} caption="Synthetic token risk facts"/></section>;
}
