/** Equal functional inputs across preserved baseline and generic selective-grid slice. */
import http from 'node:http';
import { readFile, writeFile, mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { buildGridBundle } from './grid-build.mjs';
import { withSyntheticBrowser } from './browser-session.mjs';
const here = path.dirname(fileURLToPath(import.meta.url));
const [gridArg, chartArg, kernelArg, baselineArg, mode] = process.argv.slice(2);
assert(gridArg && chartArg && kernelArg && baselineArg && ['--write', '--verify'].includes(mode), 'Usage: scenario-parity.mjs GRID_PACKAGES CHART_PACKAGES KERNEL_TS BASELINE_PUBLIC --write|--verify');
const gridRoot = path.resolve(gridArg), chartRoot = path.resolve(chartArg), kernel = path.resolve(kernelArg), baseline = path.resolve(baselineArg);
const scenario = JSON.parse(await readFile(path.join(here, 'COMMON-SCENARIO.json'), 'utf8'));
execFileSync('python3', [path.join(here, 'prepare-grid-package.py'), '--root', gridRoot, '--verify'], { stdio: 'inherit' });
execFileSync('python3', [path.join(here, 'prepare-chart-package.py'), '--root', chartRoot, '--verify'], { stdio: 'inherit' });
const temp = await mkdtemp(path.join(tmpdir(), 'bark-a02-common-scenario-'));
const hash = data => createHash('sha256').update(data).digest('hex');
let server;
try {
  const buildRoot = path.join(temp, 'private-build');
  const built = await buildGridBundle({ sourceRoot: here, packageRoot: gridRoot, kernelPath: kernel, buildRoot });
  // Same current kernel source, compiled as ESM for the unchanged baseline module import.
  execFileSync(path.join(buildRoot, 'tools/esbuild'), ['src/kernel.ts', '--format=esm', '--platform=browser', '--target=es2022', '--log-level=error', '--outfile=out/baseline-kernel.js'], { cwd: buildRoot, env: { ...process.env, NODE_PATH: '' } });
  const files = new Map(), baselineHashes = {};
  for (const relative of ['index.html', 'study.js', 'study.css', 'art/orchard.svg', 'art/gallery.svg', 'art/moon.svg']) {
    const data = await readFile(path.join(baseline, relative));
    baselineHashes[relative] = hash(data); files.set('/baseline/' + relative, { data, type: relative.endsWith('.js') ? 'text/javascript' : relative.endsWith('.css') ? 'text/css' : relative.endsWith('.svg') ? 'image/svg+xml' : 'text/html' });
  }
  files.set('/baseline/runtime/kernel.js', { data: await readFile(path.join(buildRoot, 'out/baseline-kernel.js')), type: 'text/javascript' });
  const gridHtml = (await readFile(path.join(here, 'grid-fixture.html'), 'utf8')).replace('<body>', `<body data-synthetic-amount="${scenario.intent.amount}" data-synthetic-fee="${scenario.intent.fee}" data-synthetic-id="${scenario.intent.id}">`);
  const css = Buffer.concat([await readFile(path.join(gridRoot, 'node_modules/react-grid-layout/css/styles.css')), await readFile(path.join(gridRoot, 'node_modules/react-resizable/css/styles.css')), await readFile(path.join(here, 'grid-fixture.css'))]);
  files.set('/grid/index.html', { data: Buffer.from(gridHtml), type: 'text/html' });
  files.set('/grid.js', { data: built.bundle, type: 'text/javascript' });
  files.set('/grid.js.LEGAL.txt', { data: built.legal, type: 'text/plain' });
  files.set('/grid.css', { data: css, type: 'text/css' });
  files.set('/chart.js', { data: await readFile(path.join(chartRoot, 'lightweight-charts/package/dist/lightweight-charts.standalone.production.js')), type: 'text/javascript' });
  server = http.createServer((request, response) => {
    if (request.url === '/favicon.ico') { response.writeHead(204).end(); return; }
    const file = files.get(request.url); if (!file) { response.writeHead(404).end(); return; }
    response.writeHead(200, { 'Content-Type': file.type, 'X-Content-Type-Options': 'nosniff' }); response.end(file.data);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const start = new Date().toISOString(), results = [];
  for (const candidate of ['baseline', 'grid']) {
    const observed = await withSyntheticBrowser(origin, async ({ send, evaluate, wait }) => {
      const ready = candidate === 'baseline' ? 'document.readyState==="complete"&&document.querySelectorAll("#evidence details").length===6' : 'Boolean(window.gridProbe?.ready&&window.gridProbe?.chart)';
      const key = modeValue => candidate === 'baseline' ? `bark-phase-a:synthetic-only:v1:${modeValue}` : `bark-grid-probe:v1:synthetic-alex:${modeValue}`;
      const getPersisted = async modeValue => JSON.parse(await evaluate(`localStorage.getItem(${JSON.stringify(key(modeValue))})`));
      const balance = async () => {
        const text = await evaluate('document.querySelector("#balance").textContent');
        if (candidate === 'grid') return BigInt(text).toString();
        const [whole, fraction] = text.replace(' TEST', '').replaceAll(',', '').split('.');
        assert.equal(fraction.length, 6); return (BigInt(whole) * 1000000n + BigInt(fraction)).toString();
      };
      await send('Page.addScriptToEvaluateOnNewDocument', { source: 'window.__parityDocumentId=crypto.randomUUID()' });
      const reloadReady = async () => {
        const before = await evaluate('window.__parityDocumentId');
        await send('Page.reload');
        await wait(`Boolean(window.__parityDocumentId&&window.__parityDocumentId!==${JSON.stringify(before)})`);
        await wait(ready); await new Promise(resolve => setTimeout(resolve, 60));
      };
      const click = async id => { await evaluate(`document.querySelector(${JSON.stringify('#' + id)}).click()`); await new Promise(resolve => setTimeout(resolve, 40)); };
      const selectMode = async value => { await evaluate(`document.querySelector('#mode').value=${JSON.stringify(value)};document.querySelector('#mode').dispatchEvent(new Event('change',{bubbles:true}))`); await new Promise(resolve => setTimeout(resolve, 60)); };
      await send('Page.navigate', { url: origin + '/' + candidate + '/index.html' }); await wait(ready);
      assert.equal(await balance(), scenario.settled_base_units);
      const evidenceText = await evaluate(candidate === 'baseline' ? 'document.querySelector("#evidence").textContent.toLowerCase()' : 'document.querySelector("[data-panel=evidence]").textContent.toLowerCase()');
      for (const state of new Set(scenario.evidence_states)) assert(evidenceText.includes(state));
      await click('expired'); await click('reserve');
      assert.match(await evaluate('document.querySelector("#notice").textContent'), /Quote expired/);
      assert.equal(await balance(), scenario.settled_base_units); assert.equal(await getPersisted('demo'), null);
      await click('expired'); await click('reserve'); const reserved = await getPersisted('demo');
      assert.equal(reserved.entries.length, 1); assert.equal(reserved.entries[0].status, 'reserved');
      assert.equal(reserved.entries[0].intent.amount, scenario.intent.amount); assert.equal(reserved.entries[0].intent.fee, scenario.intent.fee); assert.equal(reserved.entries[0].intent.id, scenario.intent.id);
      assert.equal(reserved.entries[0].intent.quoteExpires, scenario.intent.quoteExpires); assert.equal(reserved.entries[0].intent.policyVersion, scenario.intent.policyVersion);
      assert.equal(reserved.account.owner, scenario.profile); assert.equal(reserved.account.settled, scenario.settled_base_units);
      assert.equal(await balance(), scenario.remaining_base_units);
      await click('receipt'); await click('reserve'); const receipt = await getPersisted('demo');
      assert.equal(receipt.entries.length, 1); assert.equal(receipt.entries[0].receipt, 'SIMULATED:' + scenario.intent.id); assert.equal(await balance(), scenario.remaining_base_units);
      for (const value of scenario.modes.slice(1)) { await selectMode(value); assert.equal(await balance(), scenario.settled_base_units); assert.equal(await getPersisted(value), null); }
      await selectMode('practice');
      await evaluate('window.originalSetItem=Storage.prototype.setItem;Storage.prototype.setItem=function(){throw new Error("common-scenario-quota")}');
      await click('reserve'); assert.equal(await balance(), scenario.settled_base_units); assert.equal(await getPersisted('practice'), null);
      assert.match(await evaluate('document.querySelector("#notice").textContent'), /Denied: common-scenario-quota/);
      await evaluate('Storage.prototype.setItem=window.originalSetItem'); await click('receipt');
      assert.match(await evaluate('document.querySelector("#notice").textContent'), /Unknown fixture reservation/);
      await selectMode('demo'); assert.equal(await balance(), scenario.remaining_base_units);
      if (candidate === 'baseline') { await evaluate('document.querySelector("#candidate").value="workspace";document.querySelector("#candidate").dispatchEvent(new Event("change"))'); await click('save'); }
      else { await click('wider'); await click('save-layout'); }
      const expectedLayout = candidate === 'baseline' ? 'workspace' : await evaluate('window.gridProbe.snapshot().layout');
      await reloadReady();
      assert.equal(await balance(), scenario.remaining_base_units); assert.deepEqual(await getPersisted('demo'), receipt);
      assert.deepEqual(candidate === 'baseline' ? await evaluate('document.querySelector("#candidate").value') : await evaluate('window.gridProbe.snapshot().layout'), expectedLayout);
      const revokedPending = structuredClone(reserved); revokedPending.policyVersion = 2;
      await evaluate(`localStorage.setItem(${JSON.stringify(key('demo'))},${JSON.stringify(JSON.stringify(revokedPending))})`);
      await reloadReady(); await click('receipt');
      assert.match(await evaluate('document.querySelector("#notice").textContent'), /Policy changed/);
      assert.deepEqual(await getPersisted('demo'), revokedPending);
      assert.equal(await balance(), scenario.remaining_base_units);
      const historicalAfterRevocation = structuredClone(receipt); historicalAfterRevocation.policyVersion = 2;
      await evaluate(`localStorage.setItem(${JSON.stringify(key('demo'))},${JSON.stringify(JSON.stringify(historicalAfterRevocation))})`);
      await reloadReady(); await click('receipt'); await click('reserve');
      assert.deepEqual(await getPersisted('demo'), historicalAfterRevocation);
      assert.equal(await balance(), scenario.remaining_base_units);
      const corrupt = structuredClone(receipt); corrupt.account.mode = 'live';
      await evaluate(`localStorage.setItem(${JSON.stringify(key('demo'))},${JSON.stringify(JSON.stringify(corrupt))})`);
      await reloadReady();
      assert.equal(await balance(), scenario.settled_base_units);
      assert.match(await evaluate('document.querySelector("#notice").textContent'), /Invalid local study state rejected|Local study state rejected/);
      assert.deepEqual(await getPersisted('demo'), corrupt); // Rejected for display; not silently claimed deleted.
      const corruptionRecovery = { fresh_displayed_base_units: await balance(), invalid_live_mode_rejected: true, persisted_record_erased: false };
      await evaluate(`localStorage.setItem(${JSON.stringify(key('demo'))},${JSON.stringify(JSON.stringify(receipt))})`);
      await reloadReady(); assert.equal(await balance(), scenario.remaining_base_units);
      await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true }); await new Promise(resolve => setTimeout(resolve, 100));
      assert.equal(await evaluate('document.documentElement.scrollWidth<=innerWidth'), true);
      return { status: 'pass', revoked_pending_journal: revokedPending, historical_journal_after_revocation: historicalAfterRevocation, corrupt_state_recovery: corruptionRecovery, reserved_journal: reserved, simulated_journal: receipt, restored_journal: await getPersisted('demo'), visible_remaining_base_units: await balance(), layout_save_reload: 'pass via candidate-specific controls', mobile_no_horizontal_overflow: true, common_checks: ['same economic payload and canonical clock', 'explicit missing evidence states', 'expired quote denied without persistence', 'one reservation and one simulated receipt', 'duplicate replay has one economic effect', 'all three modes isolate accounts', 'storage failure leaves no hidden reservation', 'unknown receipt denied after failed storage', 'reload preserves exact journal', 'saved nondefault layout restored', 'policy revocation denies new receipt with journal retained', 'already recorded historical receipt survives revocation without new effect', 'corrupt live-mode stored record rejected without pretending deletion'] };
    });
    results.push({ candidate, ...observed.result, browser: observed.browser, page_requests: observed.requests, exceptions: observed.exceptions, blocked_external_requests: observed.blocked });
  }
  for (const field of ['reserved_journal', 'simulated_journal', 'restored_journal', 'visible_remaining_base_units', 'revoked_pending_journal', 'historical_journal_after_revocation', 'corrupt_state_recovery', 'common_checks']) assert.deepEqual(results[0][field], results[1][field], 'Scenario parity failed: ' + field);
  const fixed = { status: 'pass', scenario_sha256: hash(await readFile(path.join(here, 'COMMON-SCENARIO.json'))), kernel_sha256: hash(await readFile(kernel)), baseline_source_hashes: baselineHashes, grid_bundle_sha256: hash(built.bundle), grid_html_sha256: hash(Buffer.from(gridHtml)), harness_sha256: hash(await readFile(fileURLToPath(import.meta.url))), browser_helper_sha256: hash(await readFile(path.join(here, 'browser-session.mjs'))), build_helper_sha256: hash(await readFile(path.join(here, 'grid-build.mjs'))) };
  const report = { ...fixed, start_utc: start, end_utc: new Date().toISOString(), results, limits: scenario.limits, conclusion: 'Both pass the same explicitly bounded economic/evidence scenario with byte-identical kernel source and deep-equal persisted journals. This is functional parity, not equal whole-app chart/catalogue/layout behavior, delivery effort, benchmark or framework winner.' };
  const target = path.join(here, 'SCENARIO-PARITY.json');
  if (mode === '--write') await writeFile(target, JSON.stringify(report, null, 2) + '\n');
  else { const previous = JSON.parse(await readFile(target, 'utf8')); for (const [key, value] of Object.entries(fixed)) assert.deepEqual(previous[key], value, 'Comparison drift ' + key + '; inspect before --write'); }
  console.log(JSON.stringify({ mode, status: 'pass', candidates: results.map(item => item.candidate), common_checks: results[0].common_checks, deep_equal_economic_journals: true, conclusion: report.conclusion }, null, 2));
} finally {
  if (server?.listening) await new Promise(resolve => server.close(resolve)); await rm(temp, { recursive: true, force: true });
}
