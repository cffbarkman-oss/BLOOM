export class Denied extends Error {
}
const modes = ['demo', 'practice', 'event_paper'];
const fail = (condition, reason) => { if (!condition)
    throw new Denied(reason); };
function utc(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.000Z$/.test(value))
        return false;
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) && new Date(parsed).toISOString() === value;
}
export function amount(value) {
    fail(typeof value === 'string' && /^(0|[1-9][0-9]{0,77})$/.test(value), 'Exact nonnegative base-unit string required');
    return BigInt(value);
}
export function initial(mode = 'demo', owner = 'synthetic-alex') {
    fail(modes.includes(mode), 'Live mode is unavailable');
    return { version: 1, account: { id: `${mode}:test-account`, owner, mode, settled: '1000000000' }, policyVersion: 1, entries: [] };
}
export function validate(state) {
    fail(state.version === 1 && modes.includes(state.account.mode), 'Invalid synthetic state');
    fail(state.account.id === `${state.account.mode}:test-account`, 'Account/mode mismatch');
    fail(typeof state.account.owner === 'string' && state.account.owner.length > 0, 'Owner required');
    fail(Number.isSafeInteger(state.policyVersion) && state.policyVersion > 0, 'Invalid policy version');
    const ids = new Set();
    for (const record of state.entries) {
        validateIntent(record.intent);
        fail(!ids.has(record.intent.id), 'Duplicate intent');
        ids.add(record.intent.id);
        fail(record.intent.account === state.account.id && record.intent.mode === state.account.mode && record.intent.actor === state.account.owner, 'Foreign entry');
        fail(record.status === 'reserved' || record.status === 'simulated', 'Invalid state transition');
        fail(record.status === 'reserved' ? record.receipt === null : record.receipt === `SIMULATED:${record.intent.id}`, 'Invalid receipt');
    }
    fail(spendable(state) >= 0n, 'Reservations exceed settled fixture balance');
}
function validateIntent(intent) {
    fail(JSON.stringify(Object.keys(intent).sort()) === JSON.stringify(['account', 'actor', 'amount', 'fee', 'id', 'mode', 'policyVersion', 'quoteExpires']), 'Unexpected or missing intent fields');
    fail(typeof intent.id === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(intent.id), 'Invalid intent ID');
    fail(modes.includes(intent.mode), 'Live mode is unavailable');
    fail(amount(intent.amount) > 0n, 'Positive fixture amount required');
    amount(intent.fee);
    fail(Number.isSafeInteger(intent.policyVersion) && intent.policyVersion > 0, 'Invalid policy version');
    fail(utc(intent.quoteExpires), 'Valid explicit UTC quote expiry required');
}
export function spendable(state) {
    return amount(state.account.settled) - state.entries.reduce((sum, x) => sum + amount(x.intent.amount) + amount(x.intent.fee), 0n);
}
function same(a, b) {
    return Object.keys(a).every(key => a[key] === b[key]);
}
export function reserve(state, intent, now) {
    validate(state);
    validateIntent(intent);
    fail(intent.actor === state.account.owner && intent.account === state.account.id && intent.mode === state.account.mode, 'Actor/account/mode denied');
    const previous = state.entries.find(x => x.intent.id === intent.id);
    if (previous) {
        fail(same(previous.intent, intent), 'Idempotency key reused with different payload');
        return structuredClone(state);
    }
    fail(utc(now) && Date.parse(intent.quoteExpires) > Date.parse(now), 'Quote expired or invalid UTC clock');
    fail(intent.policyVersion === state.policyVersion, 'Policy changed');
    fail(amount(intent.amount) + amount(intent.fee) <= spendable(state), 'Insufficient unreserved fixture balance');
    const next = structuredClone(state);
    next.entries.push({ intent: structuredClone(intent), status: 'reserved', receipt: null });
    return next;
}
export function simulateReceipt(state, id) {
    validate(state);
    const next = structuredClone(state);
    const entry = next.entries.find(x => x.intent.id === id);
    fail(Boolean(entry), 'Unknown fixture reservation');
    if (!entry)
        throw new Denied('Unknown fixture reservation');
    if (entry.status === 'simulated')
        return next;
    fail(entry.intent.policyVersion === state.policyVersion, 'Policy changed; new simulated outcome denied');
    entry.status = 'simulated';
    entry.receipt = `SIMULATED:${id}`;
    return next;
}
export function resume(serialized) {
    const state = JSON.parse(serialized);
    validate(state);
    return state;
}
export const evidence = [
    { area: 'Market', state: 'mock', value: '2.00 TEST', source: 'synthetic-source-a', observedAt: '2026-10-25T12:00:00.000Z' },
    { area: 'Risk', state: 'unavailable', value: 'Analysis not integrated', source: 'none', observedAt: null },
    { area: 'Wallet', state: 'unknown', value: 'Ownership cannot be established', source: 'synthetic-source-b', observedAt: '2026-10-25T12:00:00.000Z' },
    { area: 'Developer', state: 'stale', value: 'Historical observation only', source: 'synthetic-source-c', observedAt: '2026-10-01T12:00:00.000Z' },
    { area: 'Bundle/insider', state: 'conflicting', value: 'Sources disagree; no verdict', source: 'synthetic-source-a + synthetic-source-b', observedAt: '2026-10-25T12:00:00.000Z' },
    { area: 'Social', state: 'mock', value: 'Attributed synthetic research', source: 'synthetic-profile', observedAt: '2026-10-25T12:00:00.000Z' }
];
export const candidates = [
    { id: 'modular', title: 'Bark modular shell', pattern: 'Explicit mode/account/evidence boundaries', desktop: ['table', 'chart', 'evidence', 'ticket'], mobile: ['chart', 'evidence', 'ticket', 'table'] },
    { id: 'workspace', title: 'OpenTerminal workspace study', pattern: 'Selective workspace patterns; no upstream financial/auth code adopted', desktop: ['chart', 'table', 'ticket', 'evidence'], mobile: ['chart', 'ticket', 'evidence', 'table'] },
    { id: 'solana', title: 'Blix workflow study', pattern: 'Selective fee/freshness/receipt patterns; no relay/vault code adopted', desktop: ['table', 'ticket', 'chart', 'evidence'], mobile: ['ticket', 'chart', 'evidence', 'table'] }
];
