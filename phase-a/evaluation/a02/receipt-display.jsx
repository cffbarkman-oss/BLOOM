/* Newly authored props-only presentation study. No store, clock, API or execution authority. */
import React from 'react';
const labels = {
  not_submitted: 'SIMULATED — no action submitted',
  reserved: 'SIMULATED reservation pending',
  simulated: 'SIMULATED receipt recorded',
  unknown: 'SIMULATED delivery unknown — no outcome determined',
  denied: 'SIMULATED action denied — display fixture only',
};
export function assertReceiptObservation(observation) {
  if (!observation || !['demo', 'practice', 'event_paper'].includes(observation.mode)) throw new Error('Live mode is unavailable in receipt study');
  if (typeof observation.profile !== 'string' || !observation.profile || observation.profile.length > 80) throw new Error('Synthetic profile required');
  if (typeof observation.correlationId !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(observation.correlationId)) throw new Error('Correlation ID required');
  if (!Object.hasOwn(labels, observation.status) || observation.source !== 'synthetic-receipt-fixture') throw new Error('Invalid synthetic observation');
  if (observation.status === 'simulated' ? observation.receiptId !== `SIMULATED:${observation.correlationId}` : observation.receiptId !== null) throw new Error('Receipt/status/correlation mismatch');
  if (typeof observation.detail !== 'string' || !observation.detail) throw new Error('Inspectible reason required');
  if (observation.observedAt !== null && (typeof observation.observedAt !== 'string' || !Number.isFinite(Date.parse(observation.observedAt)) || new Date(observation.observedAt).toISOString() !== observation.observedAt)) throw new Error('Explicit canonical UTC observation required');
  return observation;
}
export function ReceiptDisplay({ observation }) {
  assertReceiptObservation(observation);
  return <section data-receipt-display aria-label="Synthetic receipt presentation">
    <h3>Synthetic receipt display fixture</h3>
    <p role="status" aria-live="polite" data-receipt-status={observation.status}><strong>{labels[observation.status]}</strong></p>
    <p>Profile {observation.profile}; mode {observation.mode}; correlation {observation.correlationId}.</p>
    <details><summary>Inspect synthetic receipt evidence</summary><p>{observation.detail}</p><p>Source: {observation.source} (mock). Observed: {observation.observedAt || 'unavailable'}. Receipt: {observation.receiptId || 'unavailable'}.</p><p>Presentation grants no permission, performs no retry and determines no external settlement outcome.</p></details>
  </section>;
}
