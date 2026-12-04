import {test} from 'node:test';
import assert from 'node:assert/strict';
import {
	UTC_MODE,
	LOCAL_MODE,
	detectLocalZone,
	resolveZone,
	formatDisplayTime,
	formatTickMark,
	describeZone,
	LOCAL_UNAVAILABLE_LABEL,
	clockHeading,
	clockBadge,
	eventDisplayItems,
	createClockController,
} from './display-clock.mjs';
import {readFile} from 'node:fs/promises';
import {events as fixtureEvents, fixture} from './data.mjs';
import {presentation, newDrawings} from './presentation.mjs';

// A constructor that behaves like Intl.DateTimeFormat but always throws,
// standing in for an environment with no usable Intl implementation.
function throwingDateTimeFormatCtor() {
	throw new Error('NO_INTL');
}

// A constructor that resolves successfully but reports no time zone at all.
class NoZoneDateTimeFormat {
	resolvedOptions() {
		return {};
	}
}

test('UTC mode formats a known instant explicitly as UTC', () => {
	const seconds = Date.UTC(2024, 0, 1, 12, 30, 0) / 1000;
	assert.equal(resolveZone(UTC_MODE, 'America/New_York').label, 'UTC');
	const text = formatDisplayTime(seconds, UTC_MODE, 'America/New_York');
	assert.equal(text, '12:30 UTC');
	assert.doesNotMatch(text, /GMT|\d{4}-\d{2}-\d{2}|:\d{2}:\d{2}/, 'UTC keeps the previous HH:MM UTC style');
});

test('explicit non-UTC zone formats the same instant with its own offset and wall time', () => {
	const seconds = Date.UTC(2024, 0, 1, 12, 30, 0) / 1000; // 2024-01-01T12:30:00Z
	const resolved = resolveZone(LOCAL_MODE, 'America/New_York');
	assert.equal(resolved.available, true);
	assert.equal(resolved.zone, 'America/New_York');
	const text = formatDisplayTime(seconds, LOCAL_MODE, 'America/New_York');
	// January is EST (UTC-5): 12:30 UTC -> 07:30 local.
	assert.equal(text, '2024-01-01 07:30:00 GMT-5');
});

test('DST fall-back fold: two distinct UTC instants sharing a local wall clock stay distinguishable', () => {
	// America/New_York falls back on 2024-11-03 at 06:00 UTC (02:00 EDT -> 01:00 EST).
	const beforeFold = Date.UTC(2024, 10, 3, 5, 30, 0) / 1000; // 01:30 EDT
	const afterFold = Date.UTC(2024, 10, 3, 6, 30, 0) / 1000; // 01:30 EST
	const before = formatDisplayTime(beforeFold, LOCAL_MODE, 'America/New_York');
	const after = formatDisplayTime(afterFold, LOCAL_MODE, 'America/New_York');
	// Same calendar date and wall-clock minute, but distinct identities.
	assert.equal(before, '2024-11-03 01:30:00 GMT-4');
	assert.equal(after, '2024-11-03 01:30:00 GMT-5');
	assert.notEqual(before, after);
	assert.notEqual(beforeFold, afterFold);
});

test('DST spring-forward: the skipped local hour never appears and the offset jumps correctly', () => {
	// America/New_York springs forward on 2024-03-10: 06:59:59 UTC -> 01:59:59 EST,
	// 07:00:00 UTC -> 03:00:00 EDT (02:xx local never occurs).
	const lastSecondBeforeGap = Date.UTC(2024, 2, 10, 6, 59, 59) / 1000;
	const firstSecondAfterGap = Date.UTC(2024, 2, 10, 7, 0, 0) / 1000;
	const before = formatDisplayTime(lastSecondBeforeGap, LOCAL_MODE, 'America/New_York');
	const after = formatDisplayTime(firstSecondAfterGap, LOCAL_MODE, 'America/New_York');
	assert.equal(before, '2024-03-10 01:59:59 GMT-5');
	assert.equal(after, '2024-03-10 03:00:00 GMT-4');
	assert.ok(!before.includes('02:') && !after.includes('02:'), 'the nonexistent 02:xx local hour must never be displayed');
});

test('invalid and nonfinite timestamps are reported explicitly, never silently coerced', () => {
	for (const bad of [NaN, Infinity, -Infinity, 'not-a-number', null, undefined, {}]) {
		assert.equal(formatDisplayTime(bad, UTC_MODE, 'UTC'), 'Invalid time');
		assert.equal(formatTickMark(bad, 3, UTC_MODE, 'UTC'), 'Invalid');
	}
});

test('unsupported/unavailable Intl: detectLocalZone never guesses a zone', () => {
	assert.equal(detectLocalZone(throwingDateTimeFormatCtor), null);
	assert.equal(detectLocalZone(NoZoneDateTimeFormat), null);
	assert.equal(detectLocalZone('not-a-constructor'), null);
});

test('unsupported/unavailable local zone stays an explicit unknown/disabled state, never a guessed offset', () => {
	const resolved = resolveZone(LOCAL_MODE, detectLocalZone(throwingDateTimeFormatCtor));
	assert.equal(resolved.available, false);
	assert.equal(resolved.zone, null);
	assert.equal(resolved.label, 'Local time unavailable');
	assert.equal(describeZone(LOCAL_MODE, null), 'Local time unavailable');
	const seconds = Date.UTC(2024, 0, 1, 12, 30, 0) / 1000;
	assert.equal(formatDisplayTime(seconds, LOCAL_MODE, null), 'Local time unavailable');
	assert.equal(formatTickMark(seconds, 3, LOCAL_MODE, null), 'Unavailable');
});

test('a formatter that throws mid-format still reports an explicit unavailable state', () => {
	const seconds = Date.UTC(2024, 0, 1, 12, 30, 0) / 1000;
	assert.equal(formatDisplayTime(seconds, LOCAL_MODE, 'America/New_York', {dateTimeFormatCtor: throwingDateTimeFormatCtor}), 'Local time unavailable');
	assert.equal(formatTickMark(seconds, 3, LOCAL_MODE, 'America/New_York', {dateTimeFormatCtor: throwingDateTimeFormatCtor}), 'Unavailable');
});

test('resolveZone rejects an unsupported mode rather than guessing a default', () => {
	assert.throws(() => resolveZone('nonsense', 'UTC'), /UNSUPPORTED_DISPLAY_CLOCK_MODE/);
});

test('tick marks shorten by tick-mark-type granularity using the same resolved zone', () => {
	const seconds = Date.UTC(2024, 5, 15, 9, 5, 0) / 1000;
	assert.equal(formatTickMark(seconds, 0, UTC_MODE, 'UTC'), '2024');
	assert.equal(formatTickMark(seconds, 1, UTC_MODE, 'UTC'), '2024-06');
	assert.equal(formatTickMark(seconds, 2, UTC_MODE, 'UTC'), '06-15');
	assert.equal(formatTickMark(seconds, 3, UTC_MODE, 'UTC'), '09:05');
	assert.equal(formatTickMark(seconds, 4, UTC_MODE, 'UTC'), '09:05');
});

// ---- CP-C03 correction regressions (F01 / W-1 and F02 / W-2) ----

const ZONE = 'America/New_York';
function recorder(localZone) {
	const calls = [];
	const render = Object.fromEntries(['formatters', 'table', 'events', 'chrome'].map((name) => [name, (state) => calls.push({name, state})]));
	return {calls, controller: createClockController({localZone, render})};
}

test('F01: before ready the control is disabled and a requested Local selection is refused without throwing or rendering', () => {
	const {calls, controller} = recorder(ZONE);
	const before = controller.state();
	assert.equal(before.ready, false);
	assert.equal(before.controlDisabled, true);
	assert.equal(before.localDisabled, true);
	assert.equal(before.mode, UTC_MODE);
	let result;
	assert.doesNotThrow(() => { result = controller.select(LOCAL_MODE); });
	assert.equal(result.refused, true);
	assert.equal(result.mode, UTC_MODE);
	assert.equal(controller.state().mode, UTC_MODE);
	assert.equal(calls.length, 0, 'no chart/table/event renderer may run before the charts exist');
});

test('F01: markReady initializes UTC, enables the control, and enables Local only when a zone was detected', () => {
	const withZone = recorder(ZONE);
	const state = withZone.controller.markReady();
	assert.equal(state.ready, true);
	assert.equal(state.mode, UTC_MODE);
	assert.equal(state.zoneLabel, 'UTC');
	assert.equal(state.badge, 'UTC');
	assert.equal(state.heading, 'UTC time');
	assert.equal(state.controlDisabled, false);
	assert.equal(state.localDisabled, false);
	assert.deepEqual(withZone.calls.map((c) => c.name), ['formatters', 'table', 'events', 'chrome']);

	for (const missing of [null, '']) {
		const none = recorder(missing).controller.markReady();
		assert.equal(none.controlDisabled, false);
		assert.equal(none.localDisabled, true);
		assert.equal(none.mode, UTC_MODE);
	}
});

test('F01: a Local request made before readiness cannot leak into the ready state', () => {
	const {controller} = recorder(ZONE);
	controller.select(LOCAL_MODE);
	const ready = controller.markReady();
	assert.equal(ready.mode, UTC_MODE);
	assert.equal(ready.badge, 'UTC');
	assert.equal(ready.heading, 'UTC time');
});

test('F01: after ready plus Local, mode, zone label, badge, heading and formatted rows all use the same zone', () => {
	const {controller} = recorder(ZONE);
	controller.markReady();
	const state = controller.select(LOCAL_MODE);
	assert.equal(state.changed, true);
	assert.equal(state.mode, LOCAL_MODE);
	assert.equal(state.zoneLabel, ZONE);
	assert.equal(state.badge, ZONE);
	assert.equal(state.heading, `Local time (${ZONE})`);
	const seconds = Date.UTC(2024, 0, 1, 12, 30, 0) / 1000;
	assert.equal(formatDisplayTime(seconds, state.mode, ZONE), '2024-01-01 07:30:00 GMT-5');
	assert.equal(formatTickMark(seconds, 3, state.mode, ZONE), '07:30');
	const back = controller.select(UTC_MODE);
	assert.equal(back.mode, UTC_MODE);
	assert.equal(back.heading, 'UTC time');
	assert.equal(formatDisplayTime(seconds, back.mode, ZONE), '12:30 UTC');
});

test('F02: every mode switch re-renders axis/crosshair formatters, table, event list and chrome with the same state', () => {
	const {calls, controller} = recorder(ZONE);
	controller.markReady();
	calls.length = 0;
	controller.select(LOCAL_MODE);
	assert.deepEqual(calls.map((c) => c.name), ['formatters', 'table', 'events', 'chrome']);
	assert.ok(calls.every((c) => c.state.mode === LOCAL_MODE && c.state.heading === `Local time (${ZONE})`));
	calls.length = 0;
	controller.select(UTC_MODE);
	assert.deepEqual(calls.map((c) => c.name), ['formatters', 'table', 'events', 'chrome']);
	assert.ok(calls.every((c) => c.state.mode === UTC_MODE));
});

test('F02: event labels change zone while identity, order, count and canonical seconds stay identical', () => {
	const snapshot = JSON.stringify(fixtureEvents);
	const utc = eventDisplayItems(fixtureEvents, UTC_MODE, ZONE);
	const local = eventDisplayItems(fixtureEvents, LOCAL_MODE, ZONE);
	assert.equal(utc.length, fixtureEvents.length);
	assert.equal(local.length, fixtureEvents.length);
	assert.deepEqual(local.map((e) => [e.index, e.time, e.kind, e.text]), utc.map((e) => [e.index, e.time, e.kind, e.text]));
	assert.deepEqual(local.map((e) => e.time), fixtureEvents.map((e) => e.time));
	assert.ok(utc.every((e) => /^\d{2}:\d{2} UTC$/.test(e.label)));
	assert.ok(utc.every((e) => e.label === `${new Date(e.time * 1000).toISOString().slice(11, 16)} UTC`), 'UTC event label equals the previous time() helper plus the UTC suffix');
	assert.ok(local.every((e) => /GMT-[45]$/.test(e.label)));
	assert.ok(local.every((e, i) => e.label !== utc[i].label));
	assert.equal(local[0].label, formatDisplayTime(fixtureEvents[0].time, LOCAL_MODE, ZONE));
	assert.equal(JSON.stringify(fixtureEvents), snapshot, 'canonical events are never mutated');
});

test('F02 negative: an empty (grounded project) event list stays empty in both modes; nothing is invented', () => {
	assert.deepEqual(eventDisplayItems([], UTC_MODE, ZONE), []);
	assert.deepEqual(eventDisplayItems([], LOCAL_MODE, ZONE), []);
});

test('no offset guessing: a missing or empty zone keeps Local disabled, explicit unavailable, and formatting UTC', () => {
	for (const missing of [detectLocalZone(NoZoneDateTimeFormat), detectLocalZone(throwingDateTimeFormatCtor), '']) {
		const {controller} = recorder(missing);
		const ready = controller.markReady();
		assert.equal(ready.localDisabled, true);
		assert.match(ready.localOptionLabel, new RegExp(LOCAL_UNAVAILABLE_LABEL));
		assert.equal(ready.badge, `UTC · ${LOCAL_UNAVAILABLE_LABEL}`);
		const attempt = controller.select(LOCAL_MODE);
		assert.equal(attempt.mode, UTC_MODE);
		assert.equal(attempt.heading, 'UTC time');
		assert.equal(clockHeading(LOCAL_MODE, missing), 'UTC time');
		assert.equal(clockBadge(LOCAL_MODE, missing), `UTC · ${LOCAL_UNAVAILABLE_LABEL}`);
		const seconds = Date.UTC(2024, 0, 1, 12, 30, 0) / 1000;
		assert.equal(formatDisplayTime(seconds, attempt.mode, missing), '12:30 UTC');
	}
});

test('no persistence: the clock module touches no storage and mode never changes presentation bytes', async () => {
	const source = await readFile(new URL('./display-clock.mjs', import.meta.url), 'utf8');
	assert.doesNotMatch(source, /localStorage|sessionStorage|indexedDB|document\.cookie/);
	const bars = fixture();
	const bounds = {start: bars[0].time, end: bars.at(-1).time};
	const controls = {interval: 1, scale: 'normal', sma: true, roc: true, showAnnotations: true};
	const build = () => JSON.stringify(presentation(controls, newDrawings().drawings, bounds));
	const before = build();
	assert.doesNotMatch(before, /clock|timezone|displayClock/i);
	const {controller} = recorder(ZONE);
	controller.markReady();
	controller.select(LOCAL_MODE);
	assert.equal(build(), before, 'saved presentation bytes are identical with Local active');
	controller.select(UTC_MODE);
	assert.equal(build(), before);
});

// ---- Option (b): the browser runs an inlined copy; the tested module and the copy must not diverge ----

const BLOCK = /^\/\/ BEGIN display-clock[^\n]*\n([\s\S]*?)\n\/\/ END display-clock\n/m;

test('drift guard: app.js inlined display-clock block is textually identical to display-clock.mjs minus export keywords', async () => {
	const app = await readFile(new URL('./app.js', import.meta.url), 'utf8');
	const module = await readFile(new URL('./display-clock.mjs', import.meta.url), 'utf8');
	const match = BLOCK.exec(app);
	assert.ok(match, 'BEGIN/END display-clock delimiters present in app.js');
	assert.equal(app.split('// BEGIN display-clock').length, 2, 'exactly one inlined block');
	assert.equal(match[1], module.replace(/^export /gm, '').trimEnd());
});

test('drift guard: the inlined block behaves like the tested module (evaluated copy)', async () => {
	const app = await readFile(new URL('./app.js', import.meta.url), 'utf8');
	const body = BLOCK.exec(app)[1];
	const copy = new Function(`${body}\nreturn {detectLocalZone, formatDisplayTime, formatTickMark, eventDisplayItems, createClockController, LOCAL_MODE, UTC_MODE};`)();
	const seconds = Date.UTC(2024, 10, 3, 5, 30, 0) / 1000;
	for (const mode of [UTC_MODE, LOCAL_MODE]) {
		assert.equal(copy.formatDisplayTime(seconds, mode, ZONE), formatDisplayTime(seconds, mode, ZONE));
		for (const type of [0, 1, 2, 3]) assert.equal(copy.formatTickMark(seconds, type, mode, ZONE), formatTickMark(seconds, type, mode, ZONE));
	}
	assert.deepEqual(copy.eventDisplayItems(fixtureEvents, LOCAL_MODE, ZONE), eventDisplayItems(fixtureEvents, LOCAL_MODE, ZONE));
	assert.equal(copy.detectLocalZone(throwingDateTimeFormatCtor), null);
});

test('no new static path: app.js and index.html never reference the display-clock module', async () => {
	const app = await readFile(new URL('./app.js', import.meta.url), 'utf8');
	const html = await readFile(new URL('./index.html', import.meta.url), 'utf8');
	const outside = app.replace(BLOCK, '');
	assert.doesNotMatch(outside, /display-clock\.mjs|from\s*['"]\.\/display-clock|import\s*\(/);
	assert.doesNotMatch(app, /^import .*display-clock/m);
	assert.doesNotMatch(html, /display-clock\.mjs/);
	const server = await readFile(new URL('./server.mjs', import.meta.url), 'utf8');
	assert.doesNotMatch(server, /display-clock/, 'the hash-pinned harness server is not changed to serve the clock');
});
