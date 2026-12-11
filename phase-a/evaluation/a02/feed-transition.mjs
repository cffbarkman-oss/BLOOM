/** Finite manual synthetic feed-state probe using the reviewed existing grid/chart slice. */
import http from 'node:http';
import { readFile, writeFile, mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { buildGridBundle } from './grid-build.mjs';
import { withSyntheticBrowser } from './browser-session.mjs';
import { syntheticFeedCases } from './synthetic-feed-cases.js';
const here = path.dirname(fileURLToPath(import.meta.url));
const [gridArg, chartArg, kernelArg, mode] = process.argv.slice(2);
assert(gridArg && chartArg && kernelArg && ['--write', '--verify'].includes(mode), 'Usage: feed-transition.mjs GRID_PACKAGES CHART_PACKAGES KERNEL_TS --write|--verify');
const gridRoot = path.resolve(gridArg), chartRoot = path.resolve(chartArg), kernel = path.resolve(kernelArg);
assert.deepEqual(syntheticFeedCases.map(item => item.state), ['empty', 'mock', 'mock', 'stale', 'disconnected', 'empty']);
const hash = data => createHash('sha256').update(data).digest('hex');
execFileSync('python3', [path.join(here, 'prepare-grid-package.py'), '--root', gridRoot, '--verify'], { stdio: 'inherit' });
execFileSync('python3', [path.join(here, 'prepare-chart-package.py'), '--root', chartRoot, '--verify'], { stdio: 'inherit' });
const temp = await mkdtemp(path.join(tmpdir(), 'bark-a02-feed-'));
let server;
try {
  const built = await buildGridBundle({ sourceRoot: here, packageRoot: gridRoot, kernelPath: kernel, buildRoot: path.join(temp, 'private-build') });
  const html = (await readFile(path.join(here, 'grid-fixture.html'), 'utf8')).replace('<body>', '<body data-synthetic-feed="enabled">');
  const css = Buffer.concat([await readFile(path.join(gridRoot, 'node_modules/react-grid-layout/css/styles.css')), await readFile(path.join(gridRoot, 'node_modules/react-resizable/css/styles.css')), await readFile(path.join(here, 'grid-fixture.css'))]);
  const files = new Map([
    ['/', { data: Buffer.from(html), type: 'text/html' }],
    ['/grid.js', { data: built.bundle, type: 'text/javascript' }],
    ['/grid.js.LEGAL.txt', { data: built.legal, type: 'text/plain' }],
    ['/grid.css', { data: css, type: 'text/css' }],
    ['/chart.js', { data: await readFile(path.join(chartRoot, 'lightweight-charts/package/dist/lightweight-charts.standalone.production.js')), type: 'text/javascript' }],
  ]);
  server = http.createServer((request, response) => {
    if (request.url === '/favicon.ico') { response.writeHead(204).end(); return; }
    const file = files.get(request.url); if (!file) { response.writeHead(404).end(); return; }
    response.writeHead(200, { 'Content-Type': file.type, 'X-Content-Type-Options': 'nosniff' }); response.end(file.data);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`, start = new Date().toISOString();
  let screenshot;
  const observed = await withSyntheticBrowser(origin, async ({ send, evaluate, wait, exceptions }) => {
    await send('Page.navigate', { url: origin + '/' });
    await wait('Boolean(window.gridProbe?.ready&&window.gridProbe?.feedSnapshot)');
    for (const id of ['reserve', 'receipt']) { await evaluate(`document.querySelector(${JSON.stringify('#' + id)}).click()`); await new Promise(resolve => setTimeout(resolve, 40)); }
    const fixtureBefore = await evaluate('window.gridProbe.feedFixtureJson()');
    const journalBefore = await evaluate('window.gridProbe.snapshot().serializedJournal');
    assert.equal(JSON.parse(journalBefore).entries[0].receipt, 'SIMULATED:grid-order');
    const steps = [];
    for (let index = 0; index < syntheticFeedCases.length; index++) {
      const expected = syntheticFeedCases[index];
      if (index) { await evaluate('document.querySelector("#feed-next").click()'); try { await wait(`window.gridProbe.feedSnapshot().id===${JSON.stringify(expected.id)}`); } catch (error) { console.log('Feed transition diagnostics', exceptions, await evaluate('window.gridProbe.feedSnapshot()')); throw error; } }
      const actual = await evaluate('window.gridProbe.feedSnapshot()');
      assert.equal(actual.id, expected.id); assert.equal(actual.state, expected.state); assert.equal(actual.source, expected.source); assert.equal(actual.observedAt, expected.observedAt);
      assert.deepEqual(actual.chartData, expected.bars);
      assert.match(await evaluate('document.querySelector("#feed-state").textContent'), new RegExp('SYNTHETIC FEED FIXTURE.*' + expected.state.toUpperCase()));
      assert.match(await evaluate('document.querySelector("#feed-evidence").textContent'), /synthetic-feed-fixture/);
      assert.match(await evaluate('document.querySelector("#feed-evidence").textContent'), /No live source or trading inference/);
      if (!expected.bars.length) assert.match(await evaluate('document.querySelector("#feed-value").textContent'), /unavailable; no observation/);
      if (expected.state === 'stale') assert.match(await evaluate('document.querySelector("#feed-evidence").textContent'), /No automatic age threshold/);
      if (expected.state === 'disconnected') {
        assert.match(await evaluate('document.querySelector("#feed-evidence").textContent'), /Last-known mock points remain labelled/);
        assert.deepEqual(actual.chartData, steps[2].chartData);
        await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
        await wait('window.gridProbe.snapshot().mobile');
        await evaluate('document.querySelector("#feed-evidence").open=true');
        assert.equal(await evaluate('document.documentElement.scrollWidth<=innerWidth'), true);
        screenshot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
      }
      assert.equal(await evaluate('window.gridProbe.snapshot().serializedJournal'), journalBefore, 'Feed display changed complete synthetic journal');
      steps.push(actual);
    }
    assert.equal(await evaluate('document.querySelector("#feed-next").disabled'), true);
    await evaluate('document.querySelector("#feed-next").click()');
    assert.equal(await evaluate('window.gridProbe.feedSnapshot().id'), 'empty-reset');
    assert.equal(await evaluate('window.gridProbe.snapshot().serializedJournal'), journalBefore);
    assert.equal(await evaluate('window.gridProbe.feedFixtureJson()'), fixtureBefore);
    assert.deepEqual(steps.map(item => item.operation), ['replace', 'append', 'append', 'replace', 'replace', 'replace']);
    return { status: 'pass', steps, serialized_journal_before: journalBefore, serialized_journal_after: await evaluate('window.gridProbe.snapshot().serializedJournal'), canonical_fixture_unchanged: true, no_background_feed_timer: 'Data-only sequence; only finite manual button events, no automatic transition or source polling', eof_disabled: true };
  });
  const fixed = { status: 'pass', cases: syntheticFeedCases.length, fixture_data_sha256: hash(await readFile(path.join(here, 'synthetic-feed-cases.js'))), grid_bundle_sha256: hash(built.bundle), html_sha256: hash(Buffer.from(html)), kernel_sha256: hash(await readFile(kernel)), harness_sha256: hash(await readFile(fileURLToPath(import.meta.url))), browser_helper_sha256: hash(await readFile(path.join(here, 'browser-session.mjs'))), build_helper_sha256: hash(await readFile(path.join(here, 'grid-build.mjs'))) };
  const report = { ...fixed, start_utc: start, end_utc: new Date().toISOString(), ...observed, scope: 'Finite manual synthetic display sequence only. No live collector, freshness methodology, streaming service, worker, new package, trading activation, framework/performance award or production acceptance.' };
  const target = path.join(here, 'FEED-TRANSITION.json');
  if (mode === '--write') { await writeFile(target, JSON.stringify(report, null, 2) + '\n'); await writeFile(path.join(here, 'feed-technical-disconnected.png'), Buffer.from(screenshot.data, 'base64')); }
  else { const previous = JSON.parse(await readFile(target, 'utf8')); for (const [key, value] of Object.entries(fixed)) assert.deepEqual(previous[key], value, 'Feed proof drift: ' + key + '; inspect before --write'); }
  console.log(JSON.stringify({ mode, status: 'pass', cases: syntheticFeedCases.length, chart_point_counts: observed.result.steps.map(item => item.chartData.length), journal_unchanged: observed.result.serialized_journal_before === observed.result.serialized_journal_after, external_page_requests: observed.blocked.length, scope: report.scope }, null, 2));
} finally {
  if (server?.listening) await new Promise(resolve => server.close(resolve)); await rm(temp, { recursive: true, force: true });
}
