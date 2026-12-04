// CH03-DST: a daylight-saving transition changes only the DISPLAYED wall-clock label, never the order, identity,
// count or UTC time of chart bars/events. Pure and deterministic: fixed epoch instants, no network, no wall clock.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {UTC_MODE, LOCAL_MODE, formatDisplayTime, eventDisplayItems, createClockController} from './display-clock.mjs';
import {aggregate} from './data.mjs';
import {snapMarkers, validateBarTimes} from './time-resolution.mjs';

const NY = 'America/New_York';
const STOCKHOLM = 'Europe/Stockholm';
const utc = (y, mo, d, h, mi = 0) => Date.UTC(y, mo - 1, d, h, mi, 0) / 1000;

// transition: UTC instant at which the offset changes; window covers 3h before to 4h after so the whole repeated/skipped hour is inside.
const TRANSITIONS = [
	{name: 'NY fall-back 2026-11-01', zone: NY, kind: 'fall', at: utc(2026, 11, 1, 6)},
	{name: 'Stockholm fall-back 2026-10-25', zone: STOCKHOLM, kind: 'fall', at: utc(2026, 10, 25, 1)},
	{name: 'NY spring-forward 2026-03-08', zone: NY, kind: 'spring', at: utc(2026, 3, 8, 7)},
	{name: 'Stockholm spring-forward 2026-03-29', zone: STOCKHOLM, kind: 'spring', at: utc(2026, 3, 29, 1)},
];

// Fixed 1-minute source bars spanning the transition; values are a deterministic function of the UTC minute only.
function sourceBars(at) {
	const start = at - 3 * 3600, bars = [];
	for (let i = 0; i < 7 * 60; i++) {
		const open = 1000 + ((i * 7) % 23), close = open + ((i * 5) % 11) - 5;
		bars.push({time: start + i * 60, open, high: Math.max(open, close) + 3, low: Math.min(open, close) - 3, close, volume: 100 + (i % 17)});
	}
	return bars;
}

const modes = (zone) => [[UTC_MODE, zone, 'UTC'], [LOCAL_MODE, NY, 'Local NY'], [LOCAL_MODE, STOCKHOLM, 'Local Stockholm']];

// What the chart table/event list does: label follows the clock; key, UTC time and order come only from the canonical bar.
function renderRows(bars, mode, zone) {
	return bars.map((bar, index) => ({key: bar.time, index, utcSeconds: bar.time, label: formatDisplayTime(bar.time, mode, zone), bar}));
}
const identity = (rows) => rows.map((r) => [r.key, r.index, r.utcSeconds, JSON.stringify(r.bar)]);
const wallOnly = (label) => label.slice(0, label.lastIndexOf(' ')); // 'YYYY-MM-DD HH:MM:SS' without the offset token

function assertOrderInvariant(bars, minutes, zone) {
	const canonicalTimes = bars.map((b) => b.time);
	const canonicalJson = JSON.stringify(bars);
	let reference = null;
	for (const [mode, modeZone, name] of modes(zone)) {
		const rows = renderRows(bars, mode, modeZone);
		assert.equal(rows.length, bars.length, `${name}: bar count preserved (${minutes}m)`);
		assert.deepEqual(rows.map((r) => r.utcSeconds), canonicalTimes, `${name}: UTC times and their order are the canonical ones (${minutes}m)`);
		assert.equal(new Set(rows.map((r) => r.key)).size, bars.length, `${name}: every bar key is distinct (${minutes}m)`);
		for (let i = 1; i < rows.length; i++) assert.ok(rows[i].utcSeconds > rows[i - 1].utcSeconds, `${name}: strictly increasing at ${i}`);
		const ids = identity(rows);
		if (reference === null) reference = ids; else assert.deepEqual(ids, reference, `${name}: keys/identity identical to UTC display`);
	}
	assert.equal(JSON.stringify(bars), canonicalJson, 'canonical bars are never mutated by formatting');
}

for (const {name, zone, kind, at} of TRANSITIONS) {
	for (const minutes of [1, 15]) {
		const bars = minutes === 1 ? sourceBars(at) : aggregate(sourceBars(at), 15);
		const label = kind === 'fall' ? 'A' : 'B';

		test(`${label}: ${name} (${minutes}m bars) — count, keys, UTC order identical under UTC, Local NY and Local Stockholm`, () => {
			validateBarTimes(bars);
			assertOrderInvariant(bars, minutes, zone);
			// the transition instant itself lies inside the series, so the series really crosses it
			assert.ok(bars[0].time < at && bars.at(-1).time > at);
		});

		if (kind === 'fall') {
			test(`A: ${name} (${minutes}m bars) — repeated local wall labels map to distinct instants, first occurrence before second`, () => {
				const rows = renderRows(bars, LOCAL_MODE, zone);
				const byWall = new Map();
				for (const r of rows) {
					const wall = wallOnly(r.label);
					byWall.set(wall, [...(byWall.get(wall) || []), r]);
				}
				const repeated = [...byWall.values()].filter((group) => group.length > 1);
				// the repeated hour contains 60/minutes wall slots, each shown exactly twice
				assert.equal(repeated.length, 60 / minutes, 'one repeated wall label per bar in the repeated hour');
				for (const [first, second] of repeated) {
					assert.equal(repeated.find((g) => g.length !== 2), undefined, 'each repeated wall time occurs exactly twice');
					assert.ok(first.utcSeconds < second.utcSeconds, 'first occurrence precedes the second in UTC');
					assert.equal(second.utcSeconds - first.utcSeconds, 3600, 'the two occurrences are exactly one hour apart');
					assert.notEqual(first.key, second.key);
					assert.notEqual(first.label, second.label, 'offset keeps the two labels distinguishable');
					assert.ok(first.index < second.index, 'first occurrence keeps the earlier row position');
				}
				assert.ok(repeated.every((g) => g[0].utcSeconds < at && g[1].utcSeconds >= at), 'first occurrence before the transition instant, second at/after it');
			});
		} else {
			test(`B: ${name} (${minutes}m bars) — no bar created, dropped, merged or reordered to fill or skip the missing local hour`, () => {
				const rows = renderRows(bars, LOCAL_MODE, zone);
				const times = rows.map((r) => r.utcSeconds);
				const step = minutes * 60;
				assert.equal(rows.length, bars.length);
				for (let i = 1; i < times.length; i++) assert.equal(times[i] - times[i - 1], step, 'constant UTC spacing straight through the gap: nothing inserted or removed');
				const walls = rows.map((r) => wallOnly(r.label));
				assert.equal(new Set(walls).size, walls.length, 'no repeated wall time on spring-forward');
				// the skipped local hour (02:xx) never appears, and the bar immediately before/after the gap are adjacent rows
				const skipped = new Set(rows.filter((r) => /^\d{4}-\d{2}-\d{2} 02:/.test(r.label)).map((r) => r.key));
				assert.equal(skipped.size, 0, 'nonexistent local 02:xx hour never displayed');
				const before = rows.findLast((r) => r.utcSeconds < at), after = rows.find((r) => r.utcSeconds >= at);
				assert.equal(after.index, before.index + 1, 'bars either side of the gap are adjacent');
				assert.equal(after.utcSeconds - before.utcSeconds, step);
			});
		}
	}
}

// ---- C: toggling the controller changes only the labels ----

test('C: controller UTC -> Local -> UTC leaves the rendered data sequence and order byte-identical; only labels change', () => {
	for (const {zone, at, name} of TRANSITIONS) {
		const bars = aggregate(sourceBars(at), 15);
		const events = Object.freeze([
			{time: at - 900, kind: 'before', text: 'before transition'},
			{time: at, kind: 'at', text: 'transition instant'},
			{time: at + 900, kind: 'after', text: 'after transition'},
		]);
		const canonical = JSON.stringify({bars, events});
		const snapshots = [];
		const labelsSeen = [];
		const controller = createClockController({
			localZone: zone,
			render: {
				table: (state) => {
					const rows = renderRows(bars, state.mode, zone);
					snapshots.push({mode: state.mode, data: JSON.stringify(identity(rows))});
					labelsSeen.push(JSON.stringify(rows.map((r) => r.label)));
				},
				events: (state) => {
					const items = eventDisplayItems(events, state.mode, zone);
					snapshots.push({mode: state.mode, data: JSON.stringify(items.map((e) => [e.index, e.time, e.kind, e.text]))});
					labelsSeen.push(JSON.stringify(items.map((e) => e.label)));
				},
			},
		});
		controller.markReady(); // UTC
		controller.select(LOCAL_MODE);
		controller.select(UTC_MODE);
		// markReady(utc), local, utc — two render targets each
		assert.equal(snapshots.length, 6, name);
		const tableSnaps = snapshots.filter((_, i) => i % 2 === 0), eventSnaps = snapshots.filter((_, i) => i % 2 === 1);
		for (const group of [tableSnaps, eventSnaps]) {
			assert.deepEqual(group.map((s) => s.mode), [UTC_MODE, LOCAL_MODE, UTC_MODE], name);
			assert.equal(group[0].data, group[1].data, `${name}: data sequence identical in UTC and Local`);
			assert.equal(group[0].data, group[2].data, `${name}: data sequence byte-identical before and after toggling back`);
		}
		const tableLabels = labelsSeen.filter((_, i) => i % 2 === 0), eventLabels = labelsSeen.filter((_, i) => i % 2 === 1);
		for (const labels of [tableLabels, eventLabels]) {
			assert.notEqual(labels[0], labels[1], `${name}: labels do change in Local`);
			assert.equal(labels[0], labels[2], `${name}: labels return to the UTC labels`);
		}
		assert.equal(JSON.stringify({bars, events}), canonical, `${name}: canonical data untouched`);
	}
});

// ---- D: sort/key by UTC instant, never by formatted local string ----

test('D: fold-hour events keep identity, count and order (they are keyed/sorted by UTC seconds, not by a wall-clock label)', () => {
	for (const {zone, at, name} of TRANSITIONS.filter((t) => t.kind === 'fall')) {
		// the same local wall minute occurs twice: one hour apart. 15-minute-aligned so every one has a real bucket.
		const first = at - 1800, second = at + 1800;
		const events = [{time: first, kind: 'k1', text: 'first 01:30 wall'}, {time: second, kind: 'k2', text: 'second 01:30 wall'}];
		const wallLabels = events.map((e) => wallOnly(formatDisplayTime(e.time, LOCAL_MODE, zone)));
		assert.equal(wallLabels[0], wallLabels[1], `${name}: precondition — both events share one wall-clock reading`);

		// A buggy implementation keyed by wall-clock label collapses them; prove this test is sensitive to that.
		const buggyByLabel = new Map(events.map((e) => [wallOnly(formatDisplayTime(e.time, LOCAL_MODE, zone)), e]));
		assert.equal(buggyByLabel.size, 1, `${name}: sensitivity — keying by local wall string WOULD collapse the two events`);

		// Real code paths: the display list, the marker snapper and the aggregator.
		const bars = aggregate(sourceBars(at), 15);
		for (const mode of [UTC_MODE, LOCAL_MODE]) {
			const items = eventDisplayItems(events, mode, zone);
			assert.equal(items.length, 2);
			assert.deepEqual(items.map((e) => e.time), [first, second], `${name}: order and UTC time preserved in ${mode}`);
			assert.deepEqual(items.map((e) => e.kind), ['k1', 'k2']);
		}
		const markers = snapMarkers(events, 15, bars);
		assert.deepEqual(markers.map((m) => [m.time, m.kind]), [[first, 'k1'], [second, 'k2']], `${name}: snapMarkers keeps both fold-hour events, in UTC order`);
		const swapped = snapMarkers([events[1], events[0]], 15, bars);
		assert.deepEqual(swapped.map((m) => m.kind), ['k2', 'k1'], `${name}: snapMarkers preserves the given order and does not sort by label`);
		const times = bars.map((b) => b.time);
		assert.ok(times.includes(first) && times.includes(second));
		assert.equal(new Set(times).size, bars.length, `${name}: aggregated buckets stay one per UTC instant`);
	}
});

test('D: source evidence — chart-study sort/dedupe/key code works on UTC seconds, never a formatted label', async () => {
	const read = (f) => readFile(new URL(f, import.meta.url), 'utf8');
	const [data, timeRes, clock, app] = await Promise.all(['./data.mjs', './time-resolution.mjs', './display-clock.mjs', './app.js'].map(read));
	// data.mjs:16 is the only .sort( in the chart data path and it sorts field NAMES; no array of bars/events is ever sorted.
	assert.deepEqual(data.match(/\.sort\([^)]*\)/g), ['.sort()']);
	assert.match(data, /Object\.keys\(b\)\.sort\(\)\.join/);
	for (const [file, source] of [['time-resolution.mjs', timeRes], ['display-clock.mjs', clock], ['app.js', app]]) assert.doesNotMatch(source, /\.sort\(|\.toSorted\(/, `${file} sorts nothing`);
	// time-resolution.mjs:36 and app.js:253: dedupe set is built from numeric bucket.time (UTC seconds).
	for (const source of [timeRes, app]) assert.match(source, /new Set\(buckets\.map\(bucket => bucket\.time\)\)/);
	// app.js:288 study lines map keyed by numeric p.time.
	assert.match(app, /new Map\(data\.map\(p=>\[p\.time,p\.value\]\)\)/);
	// no Map/Set/object key is ever derived from a formatted label or formatter output.
	for (const source of [data, timeRes, clock]) assert.doesNotMatch(source, /new (Map|Set)\([^)]*(label|formatDisplayTime|formatTickMark)/);
	assert.doesNotMatch(app, /new (Map|Set)\([^)]*(label|clockText|clockTick|formatDisplayTime|formatTickMark)/);
	// the table renders canonical bars in array order; the label is text only.
	assert.match(app, /\$\('rows'\)\.innerHTML=current\.map\(\(b,i\)=>`<tr><th scope="row">\$\{time\(b\.time\)\}<\/th>/);
});
