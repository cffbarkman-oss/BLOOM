export const SOURCE_RESOLUTION_SECONDS = 60;
export const SUPPORTED_INTERVALS = Object.freeze([1, 5, 15]);

// CH03: the source is 1-minute bars with whole-second UNIX times. Nothing finer than the source exists, so nothing finer is ever
// served: a finer (or otherwise unsupported) interval is refused with a named reason, never interpolated, repeated or forward-filled.
export function resolveInterval(requested) {
	const base = {sourceResolutionSeconds: SOURCE_RESOLUTION_SECONDS, requested};
	if (typeof requested !== 'number' || !Number.isFinite(requested)) return {...base, applied: null, refused: true, reason: 'INTERVAL_NOT_FINITE_NUMBER'};
	if (requested * 60 < SOURCE_RESOLUTION_SECONDS) return {...base, applied: null, refused: true, reason: 'INTERVAL_FINER_THAN_SOURCE'};
	if (!SUPPORTED_INTERVALS.includes(requested)) return {...base, applied: null, refused: true, reason: 'SUPPORTED_FIXTURE_INTERVAL'};
	return {...base, applied: requested, refused: false, reason: null};
}

// A bar time is never rounded, truncated or snapped into acceptance: it is already a whole-minute UNIX second, or it is rejected by name.
export function validateBarTimes(bars) {
	if (!Array.isArray(bars)) throw Error('BARS_REQUIRED');
	let previous = -Infinity;
	for (const bar of bars) {
		const time = bar === null || typeof bar !== 'object' ? undefined : bar.time;
		if (typeof time !== 'number' || !Number.isFinite(time)) throw Error('BAR_TIME_NOT_FINITE');
		if (!Number.isInteger(time)) throw Error('SUBSECOND_BAR_TIME_REJECTED');
		if (!Number.isSafeInteger(time)) throw Error('BAR_TIME_NOT_SAFE_INTEGER');
		if (time === previous) throw Error('DUPLICATE_BAR_TIME');
		if (time < previous) throw Error('BAR_TIME_NOT_INCREASING');
		if (time % SOURCE_RESOLUTION_SECONDS !== 0) throw Error('BAR_TIME_NOT_SOURCE_ALIGNED');
		previous = time;
	}
	return bars;
}

// Markers snap only onto buckets that exist in the aggregated rows. An event whose bucket has no real source bar is omitted, never invented.
export function snapMarkers(events, minutes, buckets) {
	const resolved = resolveInterval(minutes);
	if (resolved.refused) throw Error(resolved.reason);
	if (!Array.isArray(events) || !Array.isArray(buckets)) throw Error('MARKER_BUCKETS_REQUIRED');
	const width = minutes * 60, present = new Set(buckets.map(bucket => bucket.time));
	return events.map(event => {
		if (typeof event.time !== 'number' || !Number.isFinite(event.time)) throw Error('EVENT_TIME_NOT_FINITE');
		if (!Number.isInteger(event.time)) throw Error('SUBSECOND_EVENT_TIME_REJECTED');
		return {...event, time: Math.floor(event.time / width) * width};
	}).filter(marker => present.has(marker.time));
}
