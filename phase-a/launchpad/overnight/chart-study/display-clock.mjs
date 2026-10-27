/**
 * Pure UTC/browser-local display formatting for the synthetic chart study.
 * Reuses Intl only; never guesses an offset and never mutates canonical data.
 * All functions accept an injectable Intl.DateTimeFormat constructor so the
 * unsupported/unavailable Intl path is testable without touching globals.
 */

export const UTC_MODE = 'utc';
export const LOCAL_MODE = 'local';

function isFiniteTimestamp(value) {
	return typeof value === 'number' && Number.isFinite(value);
}

/** Actual IANA zone the runtime resolves to, or null if Intl is unavailable/unsupported. */
export function detectLocalZone(dateTimeFormatCtor = Intl.DateTimeFormat) {
	try {
		if (typeof dateTimeFormatCtor !== 'function') return null;
		const zone = new dateTimeFormatCtor().resolvedOptions().timeZone;
		return typeof zone === 'string' && zone.length ? zone : null;
	} catch {
		return null;
	}
}

/**
 * Resolves the requested mode against the actual detected local zone.
 * Local is only ever reported available when a real IANA zone was found;
 * an unsupported/unavailable local zone is explicit, never a guessed offset.
 */
export function resolveZone(mode, localZone) {
	if (mode === UTC_MODE) return {mode: UTC_MODE, zone: 'UTC', available: true, label: 'UTC'};
	if (mode === LOCAL_MODE) {
		if (typeof localZone === 'string' && localZone.length) {
			return {mode: LOCAL_MODE, zone: localZone, available: true, label: localZone};
		}
		return {mode: LOCAL_MODE, zone: null, available: false, label: 'Local time unavailable'};
	}
	throw new Error('UNSUPPORTED_DISPLAY_CLOCK_MODE');
}

function buildParts(timeSeconds, zone, dateTimeFormatCtor) {
	const formatter = new dateTimeFormatCtor('en-US', {
		timeZone: zone,
		year: 'numeric',
		month: '2-digit',
		day: '2-digit',
		hour: '2-digit',
		minute: '2-digit',
		second: '2-digit',
		hour12: false,
		timeZoneName: 'shortOffset',
	});
	const parts = {};
	for (const part of formatter.formatToParts(new Date(timeSeconds * 1000))) parts[part.type] = part.value;
	return parts;
}

/**
 * Full explicit text for crosshair/table/event use: date, wall time and the
 * actual UTC offset for that exact instant. The offset is what distinguishes
 * two UTC instants that share a fall-back wall clock reading.
 */
export function formatDisplayTime(timeSeconds, mode, localZone, {dateTimeFormatCtor = Intl.DateTimeFormat} = {}) {
	if (!isFiniteTimestamp(timeSeconds)) return 'Invalid time';
	const resolved = resolveZone(mode, localZone);
	if (!resolved.available) return resolved.label;
	try {
		const p = buildParts(timeSeconds, resolved.zone, dateTimeFormatCtor);
		return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second} ${p.timeZoneName}`;
	} catch {
		return 'Local time unavailable';
	}
}

/** Short axis/tick-mark text; granularity follows the chart's own tickMarkType. */
export function formatTickMark(timeSeconds, tickMarkType, mode, localZone, {dateTimeFormatCtor = Intl.DateTimeFormat} = {}) {
	if (!isFiniteTimestamp(timeSeconds)) return 'Invalid';
	const resolved = resolveZone(mode, localZone);
	if (!resolved.available) return 'Unavailable';
	try {
		const p = buildParts(timeSeconds, resolved.zone, dateTimeFormatCtor);
		if (tickMarkType === 0) return p.year;
		if (tickMarkType === 1) return `${p.year}-${p.month}`;
		if (tickMarkType === 2) return `${p.month}-${p.day}`;
		return `${p.hour}:${p.minute}`;
	} catch {
		return 'Unavailable';
	}
}

/** Zone name shown in UI chrome (heading/tag text); same unavailable wording as formatDisplayTime. */
export function describeZone(mode, localZone) {
	return resolveZone(mode, localZone).label;
}
