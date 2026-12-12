import test from 'node:test';
import assert from 'node:assert/strict';
import { initial, reserve, simulateReceipt, resume, spendable, amount, evidence } from '../public/runtime/kernel.js';
const now = '2026-10-25T12:00:00.000Z';
const draft = (state, overrides = {}) => ({ id: 'fixture-1', actor: state.account.owner, account: state.account.id, mode: state.account.mode, amount: '100000000', fee: '10000', quoteExpires: '2026-10-25T12:01:00.000Z', policyVersion: 1, ...overrides });
test('exact integer amounts reject lossy, signed, fractional and exponent inputs', () => {
  assert.equal(amount('9007199254740993'), 9007199254740993n);
  for (const value of ['01', '-1', '1.1', '1e6', '', '9'.repeat(79), 1]) assert.throws(() => amount(value));
});
test('reservations consume principal plus fee exactly; failed reservations change no state', () => {
  const s = initial(); const a = reserve(s, draft(s), now);
  assert.equal(spendable(a), 899990000n); assert.deepEqual(s, initial());
  const before = JSON.stringify(a);
  assert.throws(() => reserve(a, draft(a, { id: 'fixture-2', amount: '900000000' }), now));
  assert.equal(JSON.stringify(a), before);
});
test('mode, actor, account, expiry, policy and additional fields are independently enforced', () => {
  const s = initial();
  for (const patch of [{mode:'live'}, {mode:'practice'}, {actor:'other'}, {account:'practice:test-account'}, {quoteExpires:now}, {policyVersion:2}, {signer:'anything'}]) {
    assert.throws(() => reserve(s, draft(s, patch), now), JSON.stringify(patch));
  }
  assert.throws(() => initial('live'));
});
test('idempotent retry after interruption returns same result even after quote expiry; payload changes reject', () => {
  const s = initial(); const i = draft(s); const reserved = reserve(s, i, now);
  const restored = resume(JSON.stringify(reserved)); const done = simulateReceipt(restored, i.id);
  const retry = reserve(done, i, '2026-10-25T13:00:00.000Z');
  assert.deepEqual(retry, done); assert.equal(retry.entries.length, 1); assert.equal(spendable(retry),899990000n);
  assert.throws(() => reserve(done, {...i, amount:'1'}, now));
  assert.deepEqual(simulateReceipt(done, i.id),done);
  const changed={...done,policyVersion:2};assert.deepEqual(simulateReceipt(changed,i.id),changed);
});
test('corrupt or foreign persisted records are rejected before resume', () => {
  const s = initial(); const a = reserve(s, draft(s), now);
  for (const mutate of [x=>x.account.mode='live',x=>x.entries.push(x.entries[0]),x=>x.entries[0].intent.actor='other',x=>x.entries[0].status='filled',x=>x.entries[0].receipt='REAL',x=>x.account.settled='1']) {
    const altered=structuredClone(a); mutate(altered); assert.throws(()=>resume(JSON.stringify(altered)));
  }
});
test('evidence states remain distinct and missing/stale/conflicting data never becomes a safety verdict', () => {
  assert.deepEqual([...new Set(evidence.map(x=>x.state))].sort(),['conflicting','mock','stale','unavailable','unknown']);
  for (const row of evidence) assert(!/safe|clean|profit guarantee/i.test(row.value));
});
