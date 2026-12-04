import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {SOURCE_RESOLUTION_SECONDS, SUPPORTED_INTERVALS, resolveInterval, validateBarTimes, snapMarkers} from './time-resolution.mjs';
import {fixture, aggregate, events} from './data.mjs';
import {presentation, parsePresentation} from './presentation.mjs';

const bar = (time, close = 10) => ({time, open: close, high: close + 1, low: close - 1, close, volume: 1});
const named = code => err => err instanceof Error && err.message === code;
// The same sequence the app runs on every refresh: validate times, resolve the requested interval, then aggregate real bars only.
const serve = (bars, minutes) => {
	validateBarTimes(bars);
	const resolved = resolveInterval(minutes);
	if (resolved.refused) throw Error(resolved.reason);
	return aggregate(bars, minutes);
};
const gapBars = () => [0, 1, 2, 7, 8, 30, 31, 45, 46, 47, 120, 121].map(m => ({time: 1793016000 + m * 60, open: 1000 + m, high: 1010 + m, low: 990 + m, close: 1005 + m, volume: 10 + m}));

// AC-CH03 clause "No invented subsecond history": each test is mapped in the PR body.
test('source resolution is explicit: whole-second UNIX times on whole-minute boundaries', () => {
	assert.equal(SOURCE_RESOLUTION_SECONDS, 60);
	assert.deepEqual([...SUPPORTED_INTERVALS], [1, 5, 15]);
	assert.equal(validateBarTimes(fixture()).length, 120);
	assert.ok(fixture().every(b => Number.isInteger(b.time) && b.time % SOURCE_RESOLUTION_SECONDS === 0));
});

test('fractional and sub-second bar times reject with a named error, never rounded or truncated', () => {
	for (const t of [0.5, 60.001, 120.999, 1793016000.5, 1e-9, 60.0000001]) {
		const bars = [bar(t)];
		assert.throws(() => validateBarTimes(bars), named('SUBSECOND_BAR_TIME_REJECTED'), String(t));
		assert.throws(() => serve(bars, 1));
		assert.equal(bars[0].time, t, 'input is never rewritten');
	}
	for (const t of [NaN, Infinity, -Infinity, '60', null, undefined, 60n]) assert.throws(() => validateBarTimes([bar(t)]), named('BAR_TIME_NOT_FINITE'), String(t));
	assert.throws(() => validateBarTimes([null]), named('BAR_TIME_NOT_FINITE'));
	assert.throws(() => validateBarTimes('x'), named('BARS_REQUIRED'));
	assert.throws(() => validateBarTimes([bar(2 ** 60)]), named('BAR_TIME_NOT_SAFE_INTEGER'));
});

test('whole-second but non-minute times reject as not source aligned, never snapped', () => {
	for (const t of [1, 59, 61, 90]) {
		assert.throws(() => validateBarTimes([bar(t)]), named('BAR_TIME_NOT_SOURCE_ALIGNED'), String(t));
		assert.throws(() => serve([bar(t)], 1));
	}
});

test('duplicate and out-of-order times reject with distinct named errors', () => {
	assert.throws(() => validateBarTimes([bar(0), bar(0, 20)]), named('DUPLICATE_BAR_TIME'));
	assert.throws(() => validateBarTimes([bar(60), bar(0)]), named('BAR_TIME_NOT_INCREASING'));
	assert.throws(() => validateBarTimes([bar(0), bar(120), bar(60)]), named('BAR_TIME_NOT_INCREASING'));
	for (const bars of [[bar(0), bar(0, 20)], [bar(60), bar(0)]]) assert.throws(() => serve(bars, 1));
});

test('sub-minute and sub-second interval requests are refused with no output and no interpolated bars', () => {
	const data = fixture(), before = JSON.stringify(data);
	for (const m of [0.5, 1 / 60, 0.25, 1 / 60000, 0.001, 0.9999]) {
		assert.throws(() => serve(data, m), named('INTERVAL_FINER_THAN_SOURCE'), String(m));
		assert.throws(() => aggregate(data, m), /INTERVAL/, 'the underlying aggregate also refuses and returns nothing');
		assert.throws(() => snapMarkers(events, m, aggregate(data, 1)), named('INTERVAL_FINER_THAN_SOURCE'));
	}
	for (const m of [0, -1, NaN, Infinity, '1', null, undefined]) assert.throws(() => serve(data, m), /INTERVAL/, String(m));
	assert.equal(JSON.stringify(data), before);
	assert.equal(serve(data, 1).length, data.length, 'the native interval returns exactly the real bars, none added');
});

test('resolveInterval reports an explicit refusal state and never substitutes another interval', () => {
	for (const m of [1, 5, 15]) assert.deepEqual(resolveInterval(m), {sourceResolutionSeconds: 60, requested: m, applied: m, refused: false, reason: null});
	assert.deepEqual(resolveInterval(0.5), {sourceResolutionSeconds: 60, requested: 0.5, applied: null, refused: true, reason: 'INTERVAL_FINER_THAN_SOURCE'});
	assert.equal(resolveInterval(2).reason, 'SUPPORTED_FIXTURE_INTERVAL');
	assert.equal(resolveInterval(NaN).reason, 'INTERVAL_NOT_FINITE_NUMBER');
	assert.equal(resolveInterval(0).applied, null);
	assert.equal(resolveInterval(0).reason, 'INTERVAL_FINER_THAN_SOURCE');
});

test('restored presentation state cannot request a sub-minute interval', () => {
	const bars = fixture(), bounds = {start: bars[0].time, end: bars.at(-1).time}, controls = {interval: 5, scale: 'normal', sma: true, roc: true, showAnnotations: true};
	const good = JSON.stringify(presentation(controls, [], bounds));
	assert.equal(parsePresentation(good, bounds).controls.interval, 5);
	for (const interval of [0.5, 1 / 60, 0, -1, 0.001, 60]) assert.throws(() => parsePresentation(good.replace('"interval":5', '"interval":' + JSON.stringify(interval)), bounds), /UNSUPPORTED_PRESENTATION_CONTROL/, String(interval));
	assert.throws(() => presentation({...controls, interval: 0.5}, [], bounds));
});

test('gap fixture: no synthetic buckets, true sample counts, OHLCV only from real bars', () => {
	const src = gapBars(), total = src.reduce((a, b) => a + b.volume, 0);
	for (const n of [1, 5, 15]) {
		const out = serve(src, n), width = n * 60;
		assert.equal(out.reduce((a, b) => a + b.samples, 0), src.length);
		assert.equal(out.reduce((a, b) => a + b.volume, 0), total);
		assert.deepEqual(out.map(b => b.time), [...new Set(src.map(b => Math.floor(b.time / width) * width))]);
		if (n > 1) assert.ok(out.length < (src.at(-1).time - src[0].time) / width, 'gaps are not filled');
		for (const b of out) {
			const members = src.filter(x => Math.floor(x.time / width) * width === b.time);
			assert.ok(members.length > 0, 'every bucket has at least one real source bar');
			assert.deepEqual(b, {time: b.time, open: members[0].open, high: Math.max(...members.map(x => x.high)), low: Math.min(...members.map(x => x.low)), close: members.at(-1).close, volume: members.reduce((a, x) => a + x.volume, 0), samples: members.length});
		}
		for (let i = 1; i < out.length; i++) assert.ok(out[i].time > out[i - 1].time);
	}
	assert.deepEqual(serve(src, 15).map(b => b.samples), [5, 2, 3, 2]);
	assert.deepEqual(serve(src, 5).map(b => b.samples), [3, 2, 2, 3, 2]);
	assert.equal(serve(src, 1).length, src.length);
});

test('bucket times are divisible by interval*60 and a subset of floor-aligned real source times', () => {
	for (const src of [fixture(), gapBars()]) for (const n of [1, 5, 15]) {
		const out = serve(src, n), aligned = new Set(src.map(b => Math.floor(b.time / (n * 60)) * n * 60));
		assert.ok(out.every(b => Number.isInteger(b.time) && b.time % (n * 60) === 0 && aligned.has(b.time)));
		assert.equal(out.length, aligned.size);
	}
});

test('markers are never placed on non-existent buckets', () => {
	const [launch, buy, sell] = events, full = fixture();
	for (const n of [1, 5, 15]) assert.equal(snapMarkers(events, n, serve(full, n)).length, events.length, 'all real events keep their markers on real data');
	const src = full.filter(b => b.time !== buy.time);
	assert.equal(serve(src, 1).some(b => b.time === buy.time), false);
	assert.deepEqual(snapMarkers(events, 1, serve(src, 1)).map(x => x.text), [launch.text, sell.text]);
	// Coarser buckets still exist because other real bars share them: the marker snaps to that real bucket, not a fabricated one.
	const five = snapMarkers(events, 5, serve(src, 5));
	assert.equal(five.length, 3);
	assert.ok(five.every(x => serve(src, 5).some(b => b.time === x.time)));
	for (const n of [1, 5, 15]) assert.deepEqual(snapMarkers(events, n, serve([bar(launch.time)], n)).map(x => x.text), [launch.text]);
	// A wholly missing bucket at every interval: the event is dropped, not invented.
	const far = {time: launch.time + 3600 * 24, kind: 'trade', text: 'No data here'};
	for (const n of [1, 5, 15]) assert.deepEqual(snapMarkers([far], n, serve(full, n)), []);
	assert.deepEqual(snapMarkers(events, 1, []), []);
	assert.throws(() => snapMarkers(events, 1), named('MARKER_BUCKETS_REQUIRED'));
	assert.throws(() => snapMarkers(events, 1, undefined), named('MARKER_BUCKETS_REQUIRED'));
	assert.throws(() => snapMarkers([{...launch, time: launch.time + 0.5}], 1, serve(full, 1)), named('SUBSECOND_EVENT_TIME_REJECTED'));
	assert.throws(() => snapMarkers([{...launch, time: NaN}], 1, serve(full, 1)), named('EVENT_TIME_NOT_FINITE'));
	assert.equal(events.length, 3, 'canonical events are never mutated');
});

const BLOCK = /^\/\/ BEGIN time-resolution[^\n]*\n([\s\S]*?)\n\/\/ END time-resolution\n/m;
test('drift guard: app.js inlined time-resolution block is textually identical to the module minus export keywords', async () => {
	const app = await readFile(new URL('./app.js', import.meta.url), 'utf8'), module = await readFile(new URL('./time-resolution.mjs', import.meta.url), 'utf8'), match = BLOCK.exec(app);
	assert.ok(match, 'BEGIN/END time-resolution delimiters present in app.js');
	assert.equal(app.split('// BEGIN time-resolution').length, 2, 'exactly one inlined block');
	assert.equal(match[1], module.replace(/^export /gm, '').trimEnd());
});

test('drift guard: the inlined block behaves like the tested module (evaluated copy)', async () => {
	const app = await readFile(new URL('./app.js', import.meta.url), 'utf8'), copy = new Function(`${BLOCK.exec(app)[1]}\nreturn {resolveInterval, validateBarTimes, snapMarkers, SOURCE_RESOLUTION_SECONDS};`)();
	assert.equal(copy.SOURCE_RESOLUTION_SECONDS, SOURCE_RESOLUTION_SECONDS);
	for (const m of [1, 5, 15, 2, 0.5, 0, NaN, 1 / 60]) assert.deepEqual(copy.resolveInterval(m), resolveInterval(m));
	for (const bars of [fixture(), [bar(0.5)], [bar(0), bar(0)], [bar(60), bar(0)], [bar(1)], [bar(NaN)]]) {
		const a = (() => { try { return copy.validateBarTimes(bars).length; } catch (e) { return e.message; } })(), b = (() => { try { return validateBarTimes(bars).length; } catch (e) { return e.message; } })();
		assert.equal(a, b);
	}
	assert.deepEqual(copy.snapMarkers(events, 5, serve(fixture(), 5)), snapMarkers(events, 5, serve(fixture(), 5)));
});

test('wiring: app.js never serves an interval or marker without the guard, and the module is not imported by the browser', async () => {
	const app = await readFile(new URL('./app.js', import.meta.url), 'utf8'), html = await readFile(new URL('./index.html', import.meta.url), 'utf8'), server = await readFile(new URL('./server.mjs', import.meta.url), 'utf8'), outside = app.replace(BLOCK, '');
	assert.equal(outside.match(/aggregate\(source,interval\)/g).length, 1, 'one aggregate call serving the applied interval');
	assert.match(outside, /resolveInterval\(requestedInterval\)/);
	assert.match(outside, /validateBarTimes\(source\)/);
	assert.match(outside, /interval=intervalResolutionState\.applied;current=aggregate\(source,interval\)/);
	assert.match(outside, /snapMarkers\(events,minutes,buckets\)/);
	assert.match(outside, /chartMarkers\(interval,current\)/);
	assert.doesNotMatch(outside, /secondsVisible:true/);
	assert.match(outside, /secondsVisible:false/);
	assert.doesNotMatch(outside, /time-resolution\.mjs|from\s*['"]\.\/time-resolution/);
	assert.doesNotMatch(html, /time-resolution/);
	assert.doesNotMatch(server, /time-resolution/);
});
