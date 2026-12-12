import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {evaluateLogScale, LOG_MODE, LINEAR_MODE, NO_PRICE_DATA_REASON, NON_POSITIVE_REASON} from './log-scale-guard.mjs';
import {fixture, aggregate, PRICE_SCALE} from './data.mjs';

const bar = (n, o = {}) => ({time: n, open: 10 + n, high: 12 + n, low: 9 + n, close: 11 + n, ...o});
const positive = Array.from({length: 5}, (_, i) => bar(i));

test('all-positive candle series allows log', () => {
	assert.deepEqual(evaluateLogScale('log', positive), {mode: LOG_MODE, refused: false, reason: null});
});

test('the real synthetic fixture (rendered units) allows log', () => {
	for (const interval of [1, 5, 15]) {
		const rows = aggregate(fixture(), interval).map((b) => ({open: b.open / PRICE_SCALE, high: b.high / PRICE_SCALE, low: b.low / PRICE_SCALE, close: b.close / PRICE_SCALE}));
		assert.equal(evaluateLogScale('log', rows).refused, false, `interval ${interval}`);
	}
});

test('a single zero price refuses log and falls back to linear', () => {
	const rows = positive.map((b, i) => (i === 2 ? {...b, low: 0} : b));
	const result = evaluateLogScale('log', rows);
	assert.equal(result.mode, LINEAR_MODE);
	assert.equal(result.refused, true);
	assert.equal(result.reason, NON_POSITIVE_REASON);
	assert.deepEqual(result.offending, {count: 1, firstIndex: 2, min: 0});
});

test('a single negative price refuses log', () => {
	const rows = positive.map((b, i) => (i === 4 ? {...b, close: -3.5} : b));
	const result = evaluateLogScale('log', rows);
	assert.equal(result.mode, LINEAR_MODE);
	assert.equal(result.refused, true);
	assert.deepEqual(result.offending, {count: 1, firstIndex: 4, min: -3.5});
});

test('mixed series: zero and negative in open/high/low/close of otherwise positive candles report count, first index and min', () => {
	const rows = positive.map((b, i) => (i === 1 ? {...b, open: 0} : i === 3 ? {...b, high: -2, low: -7} : b));
	const result = evaluateLogScale('log', rows);
	assert.equal(result.refused, true);
	assert.deepEqual(result.offending, {count: 3, firstIndex: 1, min: -7});
	for (const field of ['open', 'high', 'low', 'close']) {
		const one = positive.map((b, i) => (i === 0 ? {...b, [field]: -1} : b));
		assert.equal(evaluateLogScale('log', one).refused, true, field);
	}
});

test('NaN, Infinity, missing and non-number values refuse log (never counted as safe)', () => {
	for (const bad of [NaN, Infinity, -Infinity, undefined, null, '5', {}]) {
		const rows = positive.map((b, i) => (i === 0 ? {...b, close: bad} : b));
		const result = evaluateLogScale('log', rows);
		assert.equal(result.refused, true, String(bad));
		assert.equal(result.mode, LINEAR_MODE);
		assert.equal(result.offending.count, 1);
		assert.equal(result.offending.min, null);
	}
	assert.equal(evaluateLogScale('log', [{time: 1, open: 1, high: 2, low: 1}]).refused, true, 'missing close');
	assert.equal(evaluateLogScale('log', [null]).refused, true);
	assert.equal(evaluateLogScale('log', [{time: 1}]).refused, true, 'a row with no price field');
});

test('line rows are judged on value', () => {
	assert.equal(evaluateLogScale('log', [{time: 1, value: 3}, {time: 2, value: 4}]).refused, false);
	assert.deepEqual(evaluateLogScale('log', [{time: 1, value: 3}, {time: 2, value: 0}]).offending, {count: 1, firstIndex: 1, min: 0});
});

test('empty or absent series refuses log with an explicit reason', () => {
	for (const empty of [[], null, undefined, 'abc']) {
		assert.deepEqual(evaluateLogScale('log', empty), {mode: LINEAR_MODE, refused: true, reason: NO_PRICE_DATA_REASON});
	}
});

test('a linear request is never refused, whatever the data', () => {
	for (const data of [positive, [], [bar(0, {low: -1})], [bar(0, {close: NaN})], null]) {
		assert.deepEqual(evaluateLogScale('normal', data), {mode: LINEAR_MODE, refused: false, reason: null});
		assert.deepEqual(evaluateLogScale('linear', data), {mode: LINEAR_MODE, refused: false, reason: null});
	}
});

test('input is never mutated, clamped, dropped or invented', () => {
	const rows = [bar(0, {low: 0}), bar(1, {close: -4}), bar(2)];
	const before = JSON.stringify(rows);
	const frozen = Object.freeze(rows.map((r) => Object.freeze({...r})));
	evaluateLogScale('log', rows);
	evaluateLogScale('log', frozen);
	assert.equal(JSON.stringify(rows), before);
	assert.equal(rows.length, 3);
});

test('the module has no DOM, chart-library, storage or import dependency', async () => {
	const source = await readFile(new URL('./log-scale-guard.mjs', import.meta.url), 'utf8');
	assert.doesNotMatch(source, /^import\s|document\.|window\.|LightweightCharts|localStorage|sessionStorage|indexedDB/m);
});

const BLOCK = /^\/\/ BEGIN log-scale-guard[^\n]*\n([\s\S]*?)\n\/\/ END log-scale-guard\n/m;

test('drift guard: app.js inlined log-scale-guard block is textually identical to the module minus export keywords', async () => {
	const app = await readFile(new URL('./app.js', import.meta.url), 'utf8');
	const module = await readFile(new URL('./log-scale-guard.mjs', import.meta.url), 'utf8');
	const match = BLOCK.exec(app);
	assert.ok(match, 'BEGIN/END log-scale-guard delimiters present in app.js');
	assert.equal(app.split('// BEGIN log-scale-guard').length, 2, 'exactly one inlined block');
	assert.equal(match[1], module.replace(/^export /gm, '').trimEnd());
});

test('drift guard: the inlined block behaves like the tested module (evaluated copy)', async () => {
	const app = await readFile(new URL('./app.js', import.meta.url), 'utf8');
	const copy = new Function(`${BLOCK.exec(app)[1]}\nreturn evaluateLogScale;`)();
	const cases = [positive, [], [bar(0, {low: 0}), bar(1, {close: -4})], [bar(0, {high: NaN})], [{value: 2}, {value: -1}]];
	for (const data of cases) for (const mode of ['log', 'normal']) assert.deepEqual(copy(mode, data), evaluateLogScale(mode, data));
});

test('wiring: the only Logarithmic apply in app.js is behind the predicate, and the module is not imported by the browser', async () => {
	const app = await readFile(new URL('./app.js', import.meta.url), 'utf8');
	const html = await readFile(new URL('./index.html', import.meta.url), 'utf8');
	const server = await readFile(new URL('./server.mjs', import.meta.url), 'utf8');
	const outside = app.replace(BLOCK, '');
	assert.equal(outside.match(/PriceScaleMode\.Logarithmic/g).length, 1);
	assert.match(outside, /applyOptions\(\{mode:guard\.mode==='log'\?L\.PriceScaleMode\.Logarithmic:L\.PriceScaleMode\.Normal\}\)/);
	assert.doesNotMatch(outside, /\$\('scale'\)\.value==='log'\?L\.PriceScaleMode/);
	assert.doesNotMatch(outside, /log-scale-guard\.mjs|from\s*['"]\.\/log-scale-guard/);
	assert.doesNotMatch(html, /log-scale-guard/);
	assert.doesNotMatch(server, /log-scale-guard/);
});
