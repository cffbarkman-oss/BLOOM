/** Actual pinned chart-library probe. Private synthetic loopback only; no upstream app execution. */
import http from 'node:http';
import { readFile, writeFile, mkdtemp, rm } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawn, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
const here = path.dirname(fileURLToPath(import.meta.url));
const packageRoot = process.argv[2];
const mode = process.argv[3];
assert(packageRoot && ['--verify', '--write'].includes(mode), 'Usage: node chart-runtime.mjs PACKAGE_ROOT --verify|--write');
execFileSync('python3', [path.join(here, 'prepare-chart-package.py'), '--root', packageRoot, '--verify'], { stdio: 'inherit' });
const hash = data => createHash('sha256').update(data).digest('hex');
const files = new Map([
  ['/', { data: await readFile(path.join(here, 'chart-fixture.html')), type: 'text/html' }],
  ['/harness.js', { data: await readFile(path.join(here, 'chart-fixture.js')), type: 'text/javascript' }],
  ['/chart.js', { data: await readFile(path.join(packageRoot, 'lightweight-charts/package/dist/lightweight-charts.standalone.production.js')), type: 'text/javascript' }],
]);
const server = http.createServer((request, response) => {
  if (request.url === '/favicon.ico') { response.writeHead(204).end(); return; }
  const file = files.get(request.url);
  if (!file) { response.writeHead(404).end(); return; }
  response.writeHead(200, { 'Content-Type': file.type, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'public, max-age=60' });
  response.end(file.data);
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const profile = await mkdtemp(path.join(tmpdir(), 'bark-a02-chart-'));
const chrome = spawn('/usr/bin/chromium', ['--headless', '--no-sandbox', '--disable-dev-shm-usage', '--disable-background-networking', '--disable-component-update', '--no-first-run', '--disable-default-apps', '--disable-sync', '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank'], { stdio: 'ignore' });
const start = new Date().toISOString();
const pending = new Map(), exceptions = [], requests = [], blocked = [], iterations = [];
let ws, counter = 0, screenshot;
try {
  for (let n = 0; n < 200 && !existsSync(path.join(profile, 'DevToolsActivePort')); n++) await new Promise(resolve => setTimeout(resolve, 25));
  const debugPort = Number(readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0]);
  const targets = await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json();
  ws = new WebSocket(targets.find(x => x.type === 'page').webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.addEventListener('open', resolve, { once: true }); ws.addEventListener('error', reject, { once: true }); });
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++counter;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`CDP timeout: ${method}`)); }, 10000);
    pending.set(id, { resolve, reject, timer }); ws.send(JSON.stringify({ id, method, params }));
  });
  ws.addEventListener('message', async event => {
    const message = JSON.parse(event.data);
    if (message.id) {
      const promise = pending.get(message.id);
      if (promise) { clearTimeout(promise.timer); pending.delete(message.id); message.error ? promise.reject(new Error(JSON.stringify(message.error))) : promise.resolve(message.result); }
    }
    if (message.method === 'Runtime.exceptionThrown') exceptions.push(message.params.exceptionDetails.text);
    if (message.method === 'Network.requestWillBeSent') {
      const url = new URL(message.params.request.url); requests.push({ path: url.pathname, loopback: url.origin === origin });
    }
    if (message.method === 'Fetch.requestPaused') {
      const { requestId, request } = message.params;
      if (new URL(request.url).origin !== origin) { blocked.push(request.url); await send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' }); }
      else await send('Fetch.continueRequest', { requestId });
    }
  });
  const evaluate = async expression => {
    const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    assert(!result.exceptionDetails, JSON.stringify(result.exceptionDetails)); return result.result.value;
  };
  await send('Runtime.enable'); await send('Page.enable'); await send('Network.enable');
  await send('Fetch.enable', { patterns: [{ urlPattern: '*', requestStage: 'Request' }] });
  await send('Emulation.setDeviceMetricsOverride', { width: 1000, height: 650, deviceScaleFactor: 1, mobile: false });
  for (const iteration of ['cold_fresh_profile', 'warm_same_profile']) {
    await send('Emulation.setDeviceMetricsOverride', { width: 1000, height: 650, deviceScaleFactor: 1, mobile: false });
    await evaluate('window.probe = null');
    await send('Page.navigate', { url: origin + '/' });
    let ready = false;
    for (let n = 0; n < 200; n++) { if (await evaluate('Boolean(window.probe?.ready)')) { ready = true; break; } await new Promise(resolve => setTimeout(resolve, 25)); }
    assert(ready, 'Chart fixture did not finish');
    assert.equal(await evaluate('LightweightCharts.version()'), '5.2.1');
    assert.equal(await evaluate('window.probe.emptyCount'), 0);
    assert.equal(await evaluate('window.probe.series.data().length'), 201);
    assert.equal(await evaluate('window.probe.series.data().at(-2).close'), 120.5);
    assert.equal(await evaluate('window.probe.series.data().at(-1).close'), 121);
    const sizes = [];
    for (const [width, mobile] of [[1000, false], [390, true]]) {
      await send('Emulation.setDeviceMetricsOverride', { width, height: 650, deviceScaleFactor: 1, mobile });
      const size = await evaluate('window.probe.resize()');
      assert(size.container > 0 && size.canvas > 0 && !size.overflow);
      assert(Number.isFinite(size.timeCoordinate) && Number.isFinite(size.priceCoordinate));
      sizes.push({ width, ...size });
    }
    assert.match(await evaluate('document.body.textContent'), /Copyright.*2025 TradingView/);
    assert.equal(await evaluate('!!document.querySelector(\'a[href="https://www.tradingview.com/"]\')'), true);
    if (!screenshot) screenshot = await send('Page.captureScreenshot', { format: 'png' });
    const timings = await evaluate('window.probe.timings');
    const removed = await evaluate('window.probe.dispose()');
    assert(removed.before > 0); assert.equal(removed.after, 0);
    iterations.push({ iteration, sizes, timings, removed });
  }
  assert.deepEqual(exceptions, []); assert.deepEqual(blocked, []);
  assert(requests.length > 0 && requests.every(request => request.loopback));
  const acceptance = ['actual pinned library version', 'empty/setData/update append and replace', '201 synthetic OHLC records', 'finite data coordinates', 'desktop/mobile resize and no overflow', 'visible TradingView notice/link', 'remove disposes canvas', 'no uncaught page exception', 'no external page request', 'cold and warm same-profile lifecycle'];
  const fixed = { status: 'pass', fixture_sha256: hash(files.get('/').data), harness_sha256: hash(files.get('/harness.js').data), runtime_harness_sha256: hash(await readFile(fileURLToPath(import.meta.url))), bundle_sha256: hash(files.get('/chart.js').data), package_review_sha256: hash(await readFile(path.join(here, 'PRIMITIVE-PACKAGE-REVIEW.json'))), acceptance };
  const report = { ...fixed, recorded_at: new Date().toISOString(), started_at: start, browser: await send('Browser.getVersion'), iterations, page_requests: requests, blocked_external_requests: blocked, page_exceptions: exceptions, scope: 'Private local synthetic chart primitive only. Timings describe two executions and frame waits, not comparative performance, device/native qualification or production acceptance. No production dependency award or redistribution clearance.' };
  const reportPath = path.join(here, 'CHART-RUNTIME.json');
  if (mode === '--write') {
    await writeFile(reportPath, JSON.stringify(report, null, 2) + '\n');
    await writeFile(path.join(here, 'chart-technical-mobile.png'), Buffer.from(screenshot.data, 'base64'));
  } else {
    const existing = JSON.parse(await readFile(reportPath, 'utf8'));
    for (const [key, value] of Object.entries(fixed)) assert.deepEqual(existing[key], value, `Evidence drift: ${key}; review before --write`);
  }
  console.log(JSON.stringify({ mode, status: 'pass', acceptance, iterations, page_request_count: requests.length, external_page_requests: blocked.length, scope: report.scope }, null, 2));
} finally {
  for (const entry of pending.values()) clearTimeout(entry.timer);
  ws?.close();
  if (chrome.exitCode === null) { chrome.kill('SIGTERM'); await new Promise(resolve => chrome.once('exit', resolve)); }
  await new Promise(resolve => server.close(resolve));
  await rm(profile, { recursive: true, force: true });
}
