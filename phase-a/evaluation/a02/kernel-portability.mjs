/** Platform-boundary probe, not a framework benchmark or malicious-code sandbox. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import vm from 'node:vm';
const here = path.dirname(fileURLToPath(import.meta.url));
const source = path.resolve(here, '../../src/kernel.ts');
const compiler = process.argv[2];
assert(compiler, 'Pass existing reviewed typescript/lib/tsc.js path; this script never installs dependencies');
const temp = await mkdtemp(path.join(tmpdir(), 'bark-a02-portability-'));
const hash = value => createHash('sha256').update(value).digest('hex');
try {
  const version = execFileSync(process.execPath, [compiler, '--version'], { encoding: 'utf8' }).trim();
  assert.equal(version, 'Version 5.9.3');
  execFileSync(process.execPath, [compiler, source, '--target', 'ES2022', '--module', 'commonjs', '--strict', '--noUncheckedIndexedAccess', '--exactOptionalPropertyTypes', '--outDir', temp], { encoding: 'utf8' });
  const code = await readFile(path.join(temp, 'kernel.js'), 'utf8');
  // No require is supplied. A newly introduced runtime import fails the VM load.
  const context = vm.createContext({ exports: {}, structuredClone }, { name: 'bark-synthetic-platform-probe', codeGeneration: { strings: false, wasm: false } });
  vm.runInContext(code, context, { timeout: 1000 });
  assert.equal(vm.runInContext('typeof process', context), 'undefined');
  assert.equal(vm.runInContext('typeof require', context), 'undefined');
  assert.equal(vm.runInContext('typeof fetch', context), 'undefined');
  const isolated = context.exports;
  const ordinary = createRequire(import.meta.url)(path.join(temp, 'kernel.js'));
  function workload(kernel) {
    const results = [];
    for (const mode of ['demo', 'practice', 'event_paper']) {
      let state = kernel.initial(mode, 'synthetic-portability');
      for (let n = 0; n < 20; n++) {
        const intent = { id: `portable_${n}`, actor: state.account.owner, account: state.account.id, mode, amount: '1000000', fee: '1', quoteExpires: '2026-10-25T12:01:00.000Z', policyVersion: 1 };
        state = kernel.reserve(state, intent, '2026-10-25T12:00:00.000Z');
        state = kernel.simulateReceipt(state, intent.id);
        // A replay after expiry must remain the same historical synthetic result.
        state = kernel.reserve(kernel.resume(JSON.stringify(state)), intent, '2026-10-25T12:02:00.000Z');
      }
      assert.equal(state.entries.length, 20);
      assert.equal(kernel.spendable(state).toString(), '979999980');
      assert.throws(() => kernel.initial('live'));
      const foreign = { id: 'foreign', actor: 'other', account: state.account.id, mode, amount: '1', fee: '0', quoteExpires: '2026-10-25T12:01:00.000Z', policyVersion: 1 };
      assert.throws(() => kernel.reserve(state, foreign, '2026-10-25T12:00:00.000Z'));
      results.push(state);
    }
    return JSON.stringify(results);
  }
  const normal = workload(ordinary), portable = workload(isolated);
  assert.equal(portable, normal);
  const result = {
    kind: 'existing-kernel-platform-boundary-probe', status: 'pass', compiler: version, node: process.version,
    source_sha256: hash(await readFile(source)), emitted_sha256: hash(code), result_sha256: hash(portable),
    modes: 3, reservations_and_receipts: 60, duplicate_replays_after_expiry: 60,
    checks: ['same exact outputs in ordinary CommonJS and isolated VM context', 'no process/require/fetch globals in probe context', 'no runtime imports required', 'live mode and foreign actor denied', 'JSON interruption/resume preserves exact base units'],
    limits: 'VM receives structuredClone from host. It is a portability probe, not a security boundary. No React/Next/Expo/native/upstream runtime, build performance, UI performance or production acceptance claim.'
  };
  const report = path.join(here, 'PORTABILITY.json');
  if (process.argv.includes('--write')) await writeFile(report, JSON.stringify(result, null, 2) + '\n');
  else assert.deepEqual(JSON.parse(await readFile(report, 'utf8')), result, 'Probe drift; review before --write');
  console.log('A02 portability passed: 3 modes, 60 exact reservations/receipts/resumes/replays, identical outputs without Node runtime APIs');
} finally {
  await rm(temp, { recursive: true, force: true });
}
