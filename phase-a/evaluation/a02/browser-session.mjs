/** Ephemeral existing Chromium CDP session for synthetic, origin-allowlisted checks. */
import { mkdtemp, rm } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
export async function withSyntheticBrowser(origin, callback) {
  const profile = await mkdtemp(path.join(tmpdir(), 'bark-a02-parity-browser-'));
  const chrome = spawn('/usr/bin/chromium', ['--headless', '--no-sandbox', '--disable-dev-shm-usage', '--disable-background-networking', '--disable-component-update', '--no-first-run', '--disable-default-apps', '--disable-sync', '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank'], { stdio: 'ignore' });
  let spawnError; chrome.on('error', error => { spawnError = error; });
  const pending = new Map(), requests = [], exceptions = [], blocked = [];
  let ws, nextId = 0;
  try {
    for (let n = 0; n < 200 && !existsSync(path.join(profile, 'DevToolsActivePort')); n++) { if (spawnError) throw spawnError; await new Promise(resolve => setTimeout(resolve, 25)); }
    const debug = Number(readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0]);
    const targets = await (await fetch(`http://127.0.0.1:${debug}/json/list`)).json();
    ws = new WebSocket(targets.find(target => target.type === 'page').webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { ws.addEventListener('open', resolve, { once: true }); ws.addEventListener('error', reject, { once: true }); });
    const send = (method, params = {}) => new Promise((resolve, reject) => {
      const id = ++nextId, timer = setTimeout(() => { pending.delete(id); reject(new Error('CDP timeout: ' + method)); }, 10000);
      pending.set(id, { resolve, reject, timer }); ws.send(JSON.stringify({ id, method, params }));
    });
    ws.addEventListener('message', async event => {
      const message = JSON.parse(event.data);
      if (message.id) { const promise = pending.get(message.id); if (promise) { clearTimeout(promise.timer); pending.delete(message.id); message.error ? promise.reject(new Error(JSON.stringify(message.error))) : promise.resolve(message.result); } }
      if (message.method === 'Runtime.exceptionThrown') exceptions.push(message.params.exceptionDetails.exception?.description || message.params.exceptionDetails.text);
      if (message.method === 'Network.requestWillBeSent') { const url = new URL(message.params.request.url); requests.push({ path: url.protocol === 'data:' ? '[embedded CSS SVG]' : url.pathname, loopback: url.origin === origin, embeddedImage: message.params.request.url.startsWith('data:image/svg+xml;base64,') }); }
      if (message.method === 'Fetch.requestPaused') {
        const { requestId, request } = message.params;
        if (new URL(request.url).origin !== origin && !request.url.startsWith('data:image/svg+xml;base64,')) { blocked.push(request.url); await send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' }); }
        else await send('Fetch.continueRequest', { requestId });
      }
    });
    const evaluate = async expression => { const value = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }); assert(!value.exceptionDetails, JSON.stringify(value.exceptionDetails)); return value.result.value; };
    const wait = async expression => { for (let n = 0; n < 200; n++) { if (await evaluate(expression)) return; await new Promise(resolve => setTimeout(resolve, 25)); } throw new Error('Condition timeout: ' + expression); };
    await send('Page.enable'); await send('Runtime.enable'); await send('Network.enable'); await send('Fetch.enable', { patterns: [{ urlPattern: '*', requestStage: 'Request' }] });
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    await send('Emulation.setDeviceMetricsOverride', { width: 1100, height: 900, deviceScaleFactor: 1, mobile: false });
    const result = await callback({ send, evaluate, wait, requests, exceptions, blocked });
    assert.deepEqual(exceptions, []); assert.deepEqual(blocked, []);
    assert(requests.length > 0 && requests.every(item => item.loopback || item.embeddedImage));
    return { result, requests, exceptions, blocked, browser: await send('Browser.getVersion') };
  } finally {
    for (const item of pending.values()) clearTimeout(item.timer); ws?.close();
    if (chrome.exitCode === null && !spawnError) { chrome.kill('SIGTERM'); await new Promise(resolve => chrome.once('exit', resolve)); }
    await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}
