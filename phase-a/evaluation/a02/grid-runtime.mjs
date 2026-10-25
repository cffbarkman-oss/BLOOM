/** Actual pinned React/grid/chart synthetic slice; no upstream application or install hooks. */
import http from 'node:http';
import { readFile, writeFile, mkdtemp, rm, chmod } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawn, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
const here = path.dirname(fileURLToPath(import.meta.url));
const [gridRootArg, chartRootArg, kernelArg, mode] = process.argv.slice(2);
assert(gridRootArg && chartRootArg && kernelArg && ['--verify', '--write'].includes(mode), 'Usage: grid-runtime.mjs GRID_PACKAGES CHART_PACKAGES KERNEL_TS --verify|--write');
const gridRoot = path.resolve(gridRootArg), chartRoot = path.resolve(chartRootArg), kernel = path.resolve(kernelArg);
const hash = data => createHash('sha256').update(data).digest('hex');
execFileSync('python3', [path.join(here, 'prepare-grid-package.py'), '--root', gridRoot, '--verify'], { stdio: 'inherit' });
execFileSync('python3', [path.join(here, 'prepare-chart-package.py'), '--root', chartRoot, '--verify'], { stdio: 'inherit' });
const temp = await mkdtemp(path.join(tmpdir(), 'bark-a02-grid-'));
try {
const binary = path.join(gridRoot, 'node_modules/@esbuild/linux-x64/bin/esbuild');
await chmod(binary, 0o700);
assert.equal(execFileSync(binary, ['--version'], { encoding: 'utf8' }).trim(), '0.28.2');
const buildStarted = performance.now();
const bundle = path.join(temp, 'grid.js'), metafile = path.join(temp, 'build.json');
execFileSync(binary, [path.join(here, 'grid-fixture.jsx'), '--bundle', '--platform=browser', '--format=iife', '--target=es2022', '--define:process.env.NODE_ENV="production"', '--alias:bark-kernel=' + kernel, '--legal-comments=linked', '--log-level=error', '--outfile=' + bundle, '--metafile=' + metafile], { env: { ...process.env, NODE_PATH: path.join(gridRoot, 'node_modules') }, cwd: here, encoding: 'utf8' });
const buildMilliseconds = performance.now() - buildStarted;
const css = Buffer.concat([await readFile(path.join(gridRoot, 'node_modules/react-grid-layout/css/styles.css')), await readFile(path.join(gridRoot, 'node_modules/react-resizable/css/styles.css')), await readFile(path.join(here, 'grid-fixture.css'))]);
const files = new Map([
  ['/', { data: await readFile(path.join(here, 'grid-fixture.html')), type: 'text/html' }],
  ['/grid.js', { data: await readFile(bundle), type: 'text/javascript' }],
  ['/grid.css', { data: css, type: 'text/css' }],
  ['/chart.js', { data: await readFile(path.join(chartRoot, 'lightweight-charts/package/dist/lightweight-charts.standalone.production.js')), type: 'text/javascript' }],
]);
const server = http.createServer((request, response) => {
  if (request.url === '/favicon.ico') { response.writeHead(204).end(); return; }
  const file = files.get(request.url);
  if (!file) { response.writeHead(404).end(); return; }
  response.writeHead(200, { 'Content-Type': file.type, 'X-Content-Type-Options': 'nosniff' }); response.end(file.data);
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const profile = path.join(temp, 'profile');
const chrome = spawn('/usr/bin/chromium', ['--headless', '--no-sandbox', '--disable-dev-shm-usage', '--disable-background-networking', '--disable-component-update', '--no-first-run', '--disable-default-apps', '--disable-sync', '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank'], { stdio: 'ignore' });
const start = new Date().toISOString(), pending = new Map(), exceptions = [], requests = [], blocked = [];
let ws, counter = 0;
try {
  for (let n = 0; n < 200 && !existsSync(path.join(profile, 'DevToolsActivePort')); n++) await new Promise(resolve => setTimeout(resolve, 25));
  const debugPort = Number(readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0]);
  const targets = await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json();
  ws = new WebSocket(targets.find(x => x.type === 'page').webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.addEventListener('open', resolve, { once: true }); ws.addEventListener('error', reject, { once: true }); });
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++counter, timer = setTimeout(() => { pending.delete(id); reject(new Error(`CDP timeout ${method}`)); }, 10000);
    pending.set(id, { resolve, reject, timer }); ws.send(JSON.stringify({ id, method, params }));
  });
  ws.addEventListener('message', async event => {
    const message = JSON.parse(event.data);
    if (message.id) { const p = pending.get(message.id); if (p) { clearTimeout(p.timer); pending.delete(message.id); message.error ? p.reject(new Error(JSON.stringify(message.error))) : p.resolve(message.result); } }
    if (message.method === 'Runtime.exceptionThrown') exceptions.push(message.params.exceptionDetails.text);
    if (message.method === 'Network.requestWillBeSent') { const url = new URL(message.params.request.url); requests.push({ path: url.protocol === 'data:' ? '[embedded CSS SVG]' : url.pathname, loopback: url.origin === origin, embeddedImage: message.params.request.url.startsWith('data:image/svg+xml;base64,') }); }
    if (message.method === 'Fetch.requestPaused') {
      const { requestId, request } = message.params;
      if (new URL(request.url).origin !== origin && !request.url.startsWith('data:image/svg+xml;base64,')) { blocked.push(request.url); await send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' }); }
      else await send('Fetch.continueRequest', { requestId });
    }
  });
  const evaluate = async expression => { const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }); assert(!r.exceptionDetails, JSON.stringify(r.exceptionDetails)); return r.result.value; };
  const wait = async expression => { for (let n = 0; n < 200; n++) { if (await evaluate(expression)) return; await new Promise(resolve => setTimeout(resolve, 25)); } throw new Error('Condition timed out: ' + expression); };
  const snap = () => evaluate('window.gridProbe.snapshot()');
  const select = async (id, value) => { await evaluate(`document.querySelector(${JSON.stringify('#' + id)}).value=${JSON.stringify(value)};document.querySelector(${JSON.stringify('#' + id)}).dispatchEvent(new Event('change',{bubbles:true}))`); await wait(`window.gridProbe.snapshot().${id === 'profile' ? 'owner' : 'mode'}===${JSON.stringify(value)}`); await new Promise(resolve => setTimeout(resolve, 50)); };
  const click = async id => { await evaluate(`document.querySelector(${JSON.stringify('#' + id)}).click()`); await new Promise(resolve => setTimeout(resolve, 50)); };
  await send('Runtime.enable'); await send('Page.enable'); await send('Network.enable'); await send('Fetch.enable', { patterns: [{ urlPattern: '*', requestStage: 'Request' }] });
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await send('Emulation.setDeviceMetricsOverride', { width: 1100, height: 800, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: origin + '/' });
  await wait('Boolean(window.gridProbe?.ready && window.gridProbe?.chart)');
  assert.equal((await snap()).balance, '1000000000');
  await evaluate(`window.gridProbe.contextLeaks=[];window.gridProbe.contextObserver=new MutationObserver(()=>{const balance=document.querySelector('#balance');if(balance&&(balance.dataset.owner!==document.querySelector('#profile').value||balance.dataset.mode!==document.querySelector('#mode').value))window.gridProbe.contextLeaks.push('displayed account/selected context mismatch')});window.gridProbe.contextObserver.observe(document.querySelector('#app'),{subtree:true,childList:true,attributes:true,characterData:true})`);
  assert.deepEqual(await evaluate('window.gridProbe.chart'), { version: '5.2.1', records: 30 });
  assert.equal(await evaluate('document.querySelectorAll("[data-panel]").length'), 3);
  await new Promise(resolve => setTimeout(resolve, 100));
  const before = (await snap()).layout.find(x => x.i === 'chart');
  await evaluate('document.querySelector("[data-panel=chart] .react-resizable-handle-se").scrollIntoView({block:"center"})');
  const handle = await evaluate('(()=>{const r=document.querySelector("[data-panel=chart] .react-resizable-handle-se").getBoundingClientRect();return{x:r.x+2,y:r.y+2}})()');
  assert.match(await evaluate(`document.elementFromPoint(${handle.x},${handle.y})?.className`), /react-resizable-handle-se/);
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...handle });
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', ...handle, button: 'left', clickCount: 1 });
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: handle.x - 100, y: handle.y + 45, button: 'left', buttons: 1 });
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: handle.x - 100, y: handle.y + 45, button: 'left', clickCount: 1 });
  await wait(`window.gridProbe.snapshot().layout.find(x=>x.i==='chart').w!==${before.w}||window.gridProbe.snapshot().layout.find(x=>x.i==='chart').h!==${before.h}`);
  const pointerLayout = (await snap()).layout;
  const chartAfterPointer = pointerLayout.find(x => x.i === 'chart');
  await evaluate('document.querySelector("#wider").focus()');
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });

  await wait(`window.gridProbe.snapshot().layout.find(x=>x.i==='chart').w===${chartAfterPointer.w + 1}`);
  await click('save-layout');
  const savedLayout = (await snap()).layout;
  await click('reserve'); await click('receipt'); await click('reserve');
  assert.equal((await snap()).balance, '998999999'); assert.equal((await snap()).entries, 1); assert.equal((await snap()).receipt, 'SIMULATED:grid-order');
  await select('mode', 'practice'); assert.equal((await snap()).balance, '1000000000');
  await evaluate('window.savedSetItem=Storage.prototype.setItem;Storage.prototype.setItem=function(){throw new Error("quota-fixture")}');
  await click('reserve'); assert.equal((await snap()).entries, 0); assert.equal((await snap()).balance, '1000000000');
  assert.match(await evaluate('document.querySelector("#notice").textContent'), /Denied: quota-fixture/);
  await evaluate('Storage.prototype.setItem=window.savedSetItem'); await click('receipt');
  assert.match(await evaluate('document.querySelector("#notice").textContent'), /Unknown fixture reservation/);
  await select('mode', 'event_paper'); assert.equal((await snap()).balance, '1000000000');
  await select('profile', 'synthetic-jamie'); assert.equal((await snap()).balance, '1000000000');
  await select('mode', 'demo'); assert.equal((await snap()).balance, '1000000000');
  await select('profile', 'synthetic-alex'); assert.equal((await snap()).balance, '998999999');
  assert.deepEqual(await evaluate('window.gridProbe.contextLeaks'), []);
  await evaluate('window.gridProbe.contextObserver.disconnect()');
  await evaluate('window.gridProbe=null'); await send('Page.reload');
  await wait('Boolean(window.gridProbe?.ready && window.gridProbe?.chart)');
  await wait('window.gridProbe.snapshot().balance==="998999999"');
  assert.deepEqual((await snap()).layout, savedLayout);
  const restored = await snap();
  assert.equal(await evaluate('document.querySelector("[data-receipt-status]").dataset.receiptStatus'), 'simulated');
  const financialBeforeDisplay = await snap();
  await evaluate('document.querySelector("#receipt-view").value="unknown";document.querySelector("#receipt-view").dispatchEvent(new Event("change",{bubbles:true}))');
  await wait('document.querySelector("[data-receipt-status]").dataset.receiptStatus==="unknown"');
  assert.match(await evaluate('document.querySelector("[data-receipt-status]").textContent'), /SIMULATED.*unknown.*no outcome/);
  await new Promise(resolve => setTimeout(resolve, 150));
  assert.equal(await evaluate('document.querySelector("[data-receipt-status]").dataset.receiptStatus'), 'unknown');
  assert.deepEqual(await snap(), financialBeforeDisplay);
  await evaluate('document.querySelector("#receipt-view").value="denied";document.querySelector("#receipt-view").dispatchEvent(new Event("change",{bubbles:true}))');
  await wait('document.querySelector("[data-receipt-status]").dataset.receiptStatus==="denied"');
  assert.deepEqual(await snap(), financialBeforeDisplay);
  assert.equal(await evaluate(`(()=>{const base={profile:'synthetic-alex',mode:'live',correlationId:'grid-order',status:'unknown',receiptId:null,source:'synthetic-receipt-fixture',observedAt:null,detail:'fixture'};try{window.gridProbe.assertReceiptObservation(base);return false}catch{return true}})()`), true);
  assert.equal(await evaluate(`(()=>{const base={profile:'synthetic-alex',mode:'demo',correlationId:'grid-order',status:'simulated',receiptId:'SIMULATED:other',source:'synthetic-receipt-fixture',observedAt:null,detail:'fixture'};try{window.gridProbe.assertReceiptObservation(base);return false}catch{return true}})()`), true);
  await evaluate('document.querySelector("#receipt-view").value="actual";document.querySelector("#receipt-view").dispatchEvent(new Event("change",{bubbles:true}))');
  await wait('document.querySelector("[data-receipt-status]").dataset.receiptStatus==="simulated"');
  assert.equal(await evaluate('document.querySelector("[data-receipt-display] details summary").tabIndex'), 0);
  await evaluate('document.querySelector("[data-receipt-display] details").open=true');
  assert.match(await evaluate('document.querySelector("[data-receipt-display] details").textContent'), /SIMULATED:grid-order/);
  assert.deepEqual(await snap(), financialBeforeDisplay);
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await wait('window.gridProbe.snapshot().mobile');
  assert.equal(await evaluate('document.documentElement.scrollWidth<=innerWidth'), true);
  assert.equal(await evaluate('document.querySelectorAll("#balance").length'), 1);
  assert.equal(await evaluate('document.querySelectorAll("[data-panel=evidence] details").length'), 6);
  const desktopOrder = restored.layout.sort((a, b) => a.y - b.y || a.x - b.x).map(x => x.i);
  assert.deepEqual(await evaluate('[...document.querySelectorAll("[data-panel]")].map(x=>x.dataset.panel)'), desktopOrder);
  const mobileScreenshot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
  assert.equal(await evaluate('!!document.querySelector(\'a[href="https://www.tradingview.com/"]\')'), true);
  assert.deepEqual(exceptions, []); assert.deepEqual(blocked, []); assert(requests.every(x => x.loopback || x.embeddedImage));
  const acceptance = ['React19.3 and actual grid1.5.4 render', 'actual chart5.2.1 with30 synthetic points', 'pointer resize changes grid layout', 'Enter keyboard alternative widens chart', 'saved layout restores after reload', 'exact shared-kernel receipt and idempotence', 'profile and all3 modes isolate fixtures', 'no displayed account under mismatched profile/mode labels', 'storage failure causes no hidden reservation', '390px focused layout without overflow', 'reduced-motion pointer scenario', 'matching DOM and visual panel order', 'six evidence states inspectable', 'attribution retained', 'receipt uncertainty/denial persist without kernel mutation', 'receipt live-mode and correlation mismatch rejected', 'receipt provenance and reason inspectable', 'zero uncaught page exceptions or external page requests'];
  const fixed = { status: 'pass', acceptance, kernel_sha256: hash(await readFile(kernel)), fixture_sha256: hash(await readFile(path.join(here, 'grid-fixture.jsx'))), receipt_component_sha256: hash(await readFile(path.join(here, 'receipt-display.jsx'))), html_sha256: hash(files.get('/').data), css_sha256: hash(css), bundle_sha256: hash(files.get('/grid.js').data), chart_bundle_sha256: hash(files.get('/chart.js').data), harness_sha256: hash(await readFile(fileURLToPath(import.meta.url))), package_review_sha256: hash(await readFile(path.join(here, 'GRID-PACKAGE-REVIEW.json'))) };
  const report = { ...fixed, start_utc: start, end_utc: new Date().toISOString(), build: { tool: 'esbuild0.28.2 pinned direct platform binary; no postinstall', milliseconds: buildMilliseconds, bytes: files.get('/grid.js').data.length, input_count: Object.keys(JSON.parse(await readFile(metafile, 'utf8')).inputs).length }, browser: await send('Browser.getVersion'), pointer_layout: pointerLayout, restored_state: restored, page_requests: requests, page_exceptions: exceptions, blocked_external_requests: blocked, scope: 'Generic synthetic selective-library slice only. Not full upstream apps, framework award, production identity/accounting, native-device or production performance qualification.' };
  if (mode === '--write') { await writeFile(path.join(here, 'GRID-RUNTIME.json'), JSON.stringify(report, null, 2) + '\n'); await writeFile(path.join(here, 'grid-technical-mobile.png'), Buffer.from(mobileScreenshot.data, 'base64')); }
  else { const previous = JSON.parse(await readFile(path.join(here, 'GRID-RUNTIME.json'), 'utf8')); for (const [key, value] of Object.entries(fixed)) assert.deepEqual(previous[key], value, 'Evidence drift ' + key + '; inspect before --write'); }
  console.log(JSON.stringify({ mode, status: 'pass', acceptance, build: report.build, page_request_count: requests.length, external_page_requests: blocked.length, scope: report.scope }, null, 2));
} finally {
  for (const p of pending.values()) clearTimeout(p.timer); ws?.close();
  if (chrome.exitCode === null) { chrome.kill('SIGTERM'); await new Promise(resolve => chrome.once('exit', resolve)); }
  await new Promise(resolve => server.close(resolve));
}
} finally {
  await rm(temp, { recursive: true, force: true });
}
