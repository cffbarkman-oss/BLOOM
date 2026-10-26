import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, rm, writeFile, readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {startWorkspace, parseArguments} from './launcher.mjs';
import {startHarness} from './interface/server.mjs';

async function withDirectory(run) {
  const directory = await mkdtemp(join(tmpdir(), 'bark-workspace-check-'));
  try { await run(directory); } finally { await rm(directory, {recursive: true, force: true}); }
}
const getState = async handle => (await fetch(handle.origin + '/api/state',
  {headers: {'X-Bark-Fixture-Token': handle.token}})).json();

test('one launcher starts isolated creator/order studies, closes both and preserves restart state', () => withDirectory(async directory => {
  let workspace = await startWorkspace({directory});
  const origins = workspace.origins;
  try {
    assert.notEqual(origins.creator, origins.orders);
    assert.equal(origins.charts, null);
    assert.equal(origins.beneficiaries, null);
    assert.equal(origins.studio, null);
    assert.equal((await fetch(origins.creator)).status, 200);
    assert.equal((await fetch(origins.orders)).status, 200);
    const before = await getState(workspace.creator);
    const response = await fetch(origins.creator + '/api/action', {method: 'POST',
      headers: {'Content-Type': 'application/json', Origin: origins.creator, 'X-Bark-Fixture-Token': workspace.creator.token},
      body: JSON.stringify({requestId: 'launcher-check-1', expectedVersion: before.version,
        action: 'trader.review', payload: {tokenId: 'mock-orchard', side: 'buy', amount: '1'}})});
    assert.equal(response.status, 200);
    await workspace.close();
    await workspace.close();
    await assert.rejects(fetch(origins.creator));
    await assert.rejects(fetch(origins.orders));
    workspace = await startWorkspace({directory});
    assert.equal((await getState(workspace.creator)).version, before.version + 1);
    assert.equal((await getState(workspace.creator)).trader.quote.amount, '1');
    assert.equal((await getState(workspace.orders)).version, 1);
  } finally { await workspace.close(); }
}));

test('unadmitted optional renderer fails startup and releases already opened journals', () => withDirectory(async directory => {
  const wrong = join(directory, 'wrong.js'); await writeFile(wrong, 'not admitted');
  await assert.rejects(startWorkspace({directory, chartBundle: wrong}), /HASH_MISMATCH/);
  const workspace = await startWorkspace({directory});
  await workspace.close();
}));

test('corrupt order journal remains intact and failed startup releases creator writer', () => withDirectory(async directory => {
  const first = await startWorkspace({directory}); await first.close();
  const orderLog = join(directory, 'order-study', 'events.ndjson');
  await writeFile(orderLog, 'damaged');
  await assert.rejects(startWorkspace({directory}), /TORN_TAIL/);
  assert.equal(await readFile(orderLog, 'utf8'), 'damaged');
  const creator = await startHarness({directory: join(directory, 'creator-study')});
  await creator.close();
}));

test('directory and CLI inputs are explicit; unknown switches do not start services', async () => {
  for (const directory of [undefined, '', 'relative', '/tmp/../tmp/study']) {
    await assert.rejects(startWorkspace({directory}), /ABSOLUTE/);
  }
  for (const args of [[], ['--directory'], ['--other', '/tmp/study'], ['--directory', '/tmp/study', '--install', 'yes']]) {
    assert.throws(() => parseArguments(args), /USAGE/);
  }
  assert.deepEqual(parseArguments(['--directory', '/tmp/study']), {directory: '/tmp/study'});
});

test('opt-in previews retain separate origins, tokens, read-only backing and joint cleanup', () => withDirectory(async directory => {
  const workspace = await startWorkspace({directory, includePreviews: true});
  const origins = Object.values(workspace.origins).filter(Boolean);
  try {
    assert.equal(new Set(origins).size, 4);
    for (const origin of origins) assert.equal((await fetch(origin)).status, 200);
    const data = await (await fetch(workspace.beneficiaries.origin + '/api/study')).json();
    assert.equal(data.label, 'READ_ONLY_SYNTHETIC_STUDY_NO_FINANCIAL_AUTHORITY');
    assert.equal((await fetch(workspace.beneficiaries.origin + '/api/action', {method:'POST'})).status, 405);
    const initial = await (await fetch(workspace.studio.origin + '/api/initial', {
      headers:{'X-Bark-Fixture-Token':workspace.studio.token}
    })).json();
    assert.ok(initial.appearance);
    assert.equal((await fetch(workspace.creator.origin + '/api/state', {
      headers:{'X-Bark-Fixture-Token':workspace.studio.token}
    })).status, 403);
    assert.equal((await fetch(workspace.studio.origin + '/api/initial', {
      headers:{'X-Bark-Fixture-Token':workspace.creator.token}
    })).status, 403);
  } finally { await workspace.close(); }
  for (const origin of origins) await assert.rejects(fetch(origin));
}));

test('preview option is explicit, unique and does not weaken the reviewed chart gate', () => withDirectory(async directory => {
  assert.deepEqual(parseArguments(['--directory','/tmp/study','--include-previews']), {directory:'/tmp/study',includePreviews:true});
  for (const tail of [['--include-previews','--include-previews'],['--include-previews','true'],['--chart-bundle'],['--chart-bundle','--include-previews']]) {
    assert.throws(() => parseArguments(['--directory','/tmp/study',...tail]), /USAGE/);
  }
  assert.deepEqual(parseArguments(['--directory','/tmp/study','--include-previews','--chart-bundle','/tmp/reviewed.js']),
    {directory:'/tmp/study',includePreviews:true,chartBundle:'/tmp/reviewed.js'});
  await assert.rejects(startWorkspace({directory,includePreviews:'true'}), /PREVIEW_BOOLEAN/);
  const wrong = join(directory, 'wrong-preview-renderer.js'); await writeFile(wrong, 'not admitted');
  await assert.rejects(startWorkspace({directory,includePreviews:true,chartBundle:wrong}), /HASH_MISMATCH/);
  const reopened = await startWorkspace({directory,includePreviews:true});
  await reopened.close();
}));
