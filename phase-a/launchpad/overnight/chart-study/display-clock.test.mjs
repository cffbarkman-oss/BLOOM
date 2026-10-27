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
} from './display-clock.mjs';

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
	assert.equal(text, '2024-01-01 12:30:00 GMT+0');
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
