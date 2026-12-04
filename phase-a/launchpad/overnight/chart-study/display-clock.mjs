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
 * Display text for crosshair/table/summary/event use.
 * UTC keeps the study's original 'HH:MM UTC' style. Local shows date, wall time and the
 * actual offset for that exact instant; the offset is what distinguishes two UTC instants
 * that share a fall-back wall clock reading.
 */
export function formatDisplayTime(timeSeconds, mode, localZone, {dateTimeFormatCtor = Intl.DateTimeFormat} = {}) {
	if (!isFiniteTimestamp(timeSeconds)) return 'Invalid time';
	const resolved = resolveZone(mode, localZone);
	if (!resolved.available) return resolved.label;
	if (resolved.mode === UTC_MODE) return `${new Date(timeSeconds * 1000).toISOString().slice(11, 16)} UTC`;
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

export const LOCAL_UNAVAILABLE_LABEL = 'Local time unavailable';

/** Table column heading that names the active clock. Anchor-input legends stay an explicit, separate 'UTC time'. */
export function clockHeading(mode, localZone) {
	const resolved = resolveZone(mode, localZone);
	if (mode === LOCAL_MODE && resolved.available) return `Local time (${resolved.zone})`;
	return 'UTC time';
}

/** Chrome badge text: the active zone; when Local cannot be offered, UTC plus an explicit unavailable state. */
export function clockBadge(mode, localZone) {
	const active = describeZone(mode === LOCAL_MODE && !resolveZone(LOCAL_MODE, localZone).available ? UTC_MODE : mode, localZone);
	return resolveZone(LOCAL_MODE, localZone).available ? active : `${active} · ${LOCAL_UNAVAILABLE_LABEL}`;
}

/**
 * Display-only labels for the standalone event list. Canonical event objects are never mutated or reordered;
 * identity (index/time/kind/text), order and count are preserved, only the displayed time string follows the clock.
 */
export function eventDisplayItems(events, mode, localZone, options = {}) {
	return events.map((event, index) => ({index, time: event.time, kind: event.kind, text: event.text, label: formatDisplayTime(event.time, mode, localZone, options)}));
}

/**
 * Transient per-chart clock state. Nothing here reads or writes storage and nothing is part of a presentation or
 * current view. Until markReady() is called (charts, series and clock wiring exist) the control is disabled and
 * select() refuses every request, so a delayed startup can never apply Local to charts that do not exist yet.
 * `render` callbacks receive the same resolved state so axis, crosshair, table, event list and chrome always agree.
 */
export function createClockController({localZone, render = {}}) {
	const localAvailable = resolveZone(LOCAL_MODE, localZone).available;
	let ready = false;
	let mode = UTC_MODE;
	function state() {
		return {
			ready,
			mode,
			localAvailable,
			zoneLabel: describeZone(mode, localZone),
			badge: clockBadge(mode, localZone),
			heading: clockHeading(mode, localZone),
			controlDisabled: !ready,
			localDisabled: !ready || !localAvailable,
			localOptionLabel: localAvailable ? 'Browser local' : `Browser local (${LOCAL_UNAVAILABLE_LABEL})`,
		};
	}
	function apply() {
		const snapshot = state();
		for (const name of ['formatters', 'table', 'events', 'chrome']) render[name]?.(snapshot);
		return snapshot;
	}
	return {
		state,
		markReady() {
			if (ready) return state();
			ready = true;
			mode = UTC_MODE;
			return apply();
		},
		select(requested) {
			if (!ready) return {...state(), refused: true};
			const next = requested === LOCAL_MODE && localAvailable ? LOCAL_MODE : UTC_MODE;
			if (next === mode) return {...state(), changed: false};
			mode = next;
			return {...apply(), changed: true};
		},
	};
}
