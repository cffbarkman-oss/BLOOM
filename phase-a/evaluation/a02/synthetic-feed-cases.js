/** Data-only finite synthetic events; not a source collector or freshness methodology. */
const first = Object.freeze({ time: 1792929600, open: 100, high: 102, low: 99, close: 101 });
const second = Object.freeze({ time: 1792929660, open: 101, high: 103, low: 100, close: 102 });
const bars = Object.freeze([first, second]);
export const syntheticFeedCases = Object.freeze([
  Object.freeze({ id: 'empty', state: 'empty', source: 'synthetic-feed-fixture', observedAt: null, bars: Object.freeze([]), reason: 'No synthetic observation is available; no zero price or safety verdict follows.' }),
  Object.freeze({ id: 'mock-first', state: 'mock', source: 'synthetic-feed-fixture', observedAt: '2026-10-25T12:00:00.000Z', bars: Object.freeze([first]), reason: 'First predetermined mock observation; no live connection exists.' }),
  Object.freeze({ id: 'mock-append', state: 'mock', source: 'synthetic-feed-fixture', observedAt: '2026-10-25T12:01:00.000Z', bars, reason: 'Second predetermined mock observation; chart append only, no fill-price inference.' }),
  Object.freeze({ id: 'stale', state: 'stale', source: 'synthetic-feed-fixture', observedAt: '2026-10-25T12:01:00.000Z', bars, reason: 'The fixture explicitly marks the observation stale. No automatic age threshold or product policy is inferred.' }),
  Object.freeze({ id: 'disconnected', state: 'disconnected', source: 'synthetic-feed-fixture', observedAt: '2026-10-25T12:01:00.000Z', bars, reason: 'Display-only disconnected example. Last-known mock points remain labelled; no source polling or reconnect occurs.' }),
  Object.freeze({ id: 'empty-reset', state: 'empty', source: 'synthetic-feed-fixture', observedAt: null, bars: Object.freeze([]), reason: 'Fixture reset removes chart values. Missing data is not a safe or profitable outcome.' }),
]);
