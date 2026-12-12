// Focused, EXECUTED regression test for the CP-C02 roadmap-feedback "reset/undo/
// context/sections pending network" gap.
//
// Independent review confirmed the typing-debounce fix (roadmap-feedback.test.mjs)
// but found a second instance of the same class of bug: when Reset (or Undo, or
// a context switch, or section reordering) replaces the form with valid content
// and then calls the shared `update()` function, `update()` only clears/sets the
// roadmap field marking inside `render()`/its `catch`, both of which run only
// AFTER the awaited /api/preview round trip resolves. Between the synchronous
// fillForm() and that resolution, a stale roadmap error/aria-invalid from BEFORE
// the action could still be showing even though the new content is already known
// (locally, via the same real validateAppearance) to be valid.
//
// Fix: `update()`'s try block now calls the real `roadmapFieldError(null)`
// immediately after `readForm()` succeeds, before `await request(...)`. Since
// every caller of update() (reset, undo, context switch, sections reorder, and
// the typing path's own debounced call) funnels through this one function, a
// single change closes the gap for all of them.
//
// Like roadmap-feedback.test.mjs, this does not reimplement app.js's logic: it
// extracts the exact shipped lines for `$`, `esc`, `names`, the module-level
// `let` declarations, `roadmapFieldError`, `sectionControls`, `fillForm`,
// `readForm`, `render`, `request` and `update` out of the real app.js, pins them
// against drift, assembles them into one shared scope (mirroring app.js's own
// module scope) via `Function`, and drives them with a controllable fake
// `fetch` so the test can assert state at an exact point mid-flight, before the
// simulated network response is released.
//
// Known limit: still a source-extraction + minimal-fake-DOM unit test, not a
// real browser/DOM test (see roadmap-feedback.test.mjs for the same caveat and
// the standing reason full-page/browser checks are out of scope here).

import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {validateAppearance, defaultAppearance} from '../phase-a/launchpad/overnight/creator-studio/appearance.mjs';

const appJsPath = fileURLToPath(new URL('../phase-a/launchpad/overnight/creator-studio/app.js', import.meta.url));
const src = readFileSync(appJsPath, 'utf8');
const lines = src.split('\n');

function extractLine(startsWith) {
  const matches = lines.filter(l => l.startsWith(startsWith));
  assert.equal(matches.length, 1, `expected exactly one app.js line starting with ${JSON.stringify(startsWith)}, found ${matches.length}`);
  return matches[0];
}

function extractBlock(startsWith) {
  const startIndex = lines.findIndex(l => l.startsWith(startsWith));
  assert.ok(startIndex !== -1, `expected a line starting with ${JSON.stringify(startsWith)}`);
  let endIndex = startIndex;
  while (lines[endIndex].trim() !== '}') {
    endIndex++;
    assert.ok(endIndex < lines.length, `unterminated block starting with ${JSON.stringify(startsWith)}`);
  }
  return lines.slice(startIndex, endIndex + 1).join('\n');
}

// --- Pin the exact code shape the fix depends on, before executing any of it. ---
const dollarMatch = src.match(/const \$=(id=>document\.getElementById\(id\))/);
assert.ok(dollarMatch, '$ helper must still resolve elements via document.getElementById');
const escMatch = src.match(/esc=(.+?);let draft,/);
assert.ok(escMatch, 'esc helper must still exist immediately before the module-level let declarations');
const letDeclMatch = src.match(/;(let draft,[^;]+;)/);
assert.ok(letDeclMatch, 'module-level let declarations (draft,last,history,epoch,...) must still exist verbatim');

const namesLine = extractLine('const names=');
const roadmapLimitMessageLine = extractLine('const ROADMAP_LIMIT_MESSAGE=');
const roadmapFieldErrorLine = extractLine('function roadmapFieldError(message)');
const sectionControlsLine = extractLine('function sectionControls(focus)');
const fillFormLine = extractLine('function fillForm(a)');
const readFormLine = extractLine('function readForm()');
const renderBlock = extractBlock('function render(p)');
const requestLine = extractLine('async function request(path,body)');
const updateBlock = extractBlock('async function update(');

// The specific fix under test: the synchronous recheck must happen between
// readForm() succeeding and the network await, inside update() itself.
assert.match(
  updateBlock,
  /try\{const a=readForm\(\);roadmapFieldError\(null\);const p=await request\(/,
  'update() must synchronously clear the roadmap field marking right after readForm() succeeds, before awaiting the preview request — this is what makes reset/undo/context/sections-reorder resolve the field without waiting on the network'
);
assert.match(renderBlock, /roadmapFieldError\(null\);draftControls/, 'render() must still clear any stale marking on every accepted success path');

// --- Audit the other paths named in this turn's instruction for the same bug class. ---
// import.applyCandidate and assistance.accept must stay fully synchronous: no
// `async`, hence no pending-network window during which fillForm()'s new,
// already-valid content could be shown next to a stale roadmap marking.
assert.match(src, /applyCandidate:\(p,serial\)=>\{/, 'import applyCandidate must remain synchronous (no async keyword)');
assert.doesNotMatch(src, /applyCandidate:async\(p,serial\)=>/, 'import applyCandidate must not become async');
assert.match(src, /accept:\(p,serial,base\)=>\{/, 'assistance accept must remain synchronous (no async keyword)');
assert.doesNotMatch(src, /accept:async\(p,serial,base\)=>/, 'assistance accept must not become async');

// draft load's acceptLoad IS async (it has its own preview round trip), but it
// is safe as long as it only replaces the field (fillForm) together with
// render(), AFTER that round trip resolves — never before. Verify that ordering
// still holds, rather than just asserting by inspection.
{
  const start = src.indexOf('acceptLoad:async(p,serial)=>{');
  const end = src.indexOf(',loadFailed:', start);
  assert.ok(start !== -1 && end !== -1 && end > start, 'acceptLoad...loadFailed boundary must be found');
  const acceptLoadSrc = src.slice(start, end);
  const awaitIdx = acceptLoadSrc.indexOf('await request(');
  const fillFormIdx = acceptLoadSrc.indexOf('fillForm(fresh.appearance)');
  assert.ok(awaitIdx !== -1 && fillFormIdx !== -1, 'acceptLoad must still await the preview request and still call fillForm with the fresh appearance');
  assert.ok(fillFormIdx > awaitIdx, 'draft load must only replace the roadmap field (via fillForm) together with render(), after the preview request resolves — otherwise it would share the same pending-state staleness bug as reset/undo');
}

// --- Minimal fake DOM, scoped to exactly what sectionControls/fillForm/readForm/render/update touch. ---
function makeElement(id) {
  const attrs = new Map();
  return {
    id, value: '', textContent: '', innerHTML: '', hidden: false, disabled: false,
    getAttribute(name) { return attrs.has(name) ? attrs.get(name) : null; },
    setAttribute(name, value) { attrs.set(name, String(value)); },
    removeAttribute(name) { attrs.delete(name); },
    hasAttribute(name) { return attrs.has(name); },
  };
}
const elementIds = [
  'roadmap', 'roadmap-error', 'display-name', 'tagline', 'narrative', 'announcement',
  'preset', 'layout', 'link-label-0', 'link-label-1', 'link-label-2',
  'link-url-0', 'link-url-1', 'link-url-2', 'export', 'context',
  'sections', 'link-fields', 'preview', 'undo', 'error', 'status',
];
const elements = new Map(elementIds.map(id => [id, makeElement(id)]));
const fakeDocument = {
  getElementById(id) {
    if (!elements.has(id)) throw new Error('FAKE_DOM_MISSING_ELEMENT:' + id);
    return elements.get(id);
  },
};
function $(id) { return fakeDocument.getElementById(id); }
elements.get('context').value = 'curve';

// --- Controllable fake fetch, so assertions can run strictly before the simulated network response arrives. ---
function makeControllableFetch() {
  const pending = [];
  const fetchImpl = (url, opts) => new Promise(resolve => pending.push({url, opts, resolve}));
  const releaseNext = responsePayload => {
    const next = pending.shift();
    assert.ok(next, 'expected a pending fetch to release');
    next.resolve({ ok: true, json: async () => responsePayload });
  };
  return {fetchImpl, releaseNext, pendingCount: () => pending.length};
}

function buildHarness(fetchImpl) {
  const body = `
${namesLine}
const token='FAKE_TOKEN';
${letDeclMatch[1]}
${roadmapLimitMessageLine}
${roadmapFieldErrorLine}
${sectionControlsLine}
const esc=${escMatch[1]};
${fillFormLine}
${readFormLine}
${renderBlock}
${requestLine}
${updateBlock}
return {fillForm, update, readForm, roadmapFieldError, setDraft:d=>{draft=d;}};
`;
  return new Function('$', 'validateAppearance', 'fetch', body)($, validateAppearance, fetchImpl);
}

const base = defaultAppearance();
function seedValidFields() {
  elements.get('display-name').value = base.displayName;
  elements.get('tagline').value = base.tagline;
  elements.get('narrative').value = base.narrative;
  elements.get('announcement').value = base.announcement;
  elements.get('preset').value = base.preset;
  elements.get('layout').value = base.layout;
  for (let i = 0; i < 3; i++) { elements.get('link-label-' + i).value = base.links[i]?.label ?? ''; elements.get('link-url-' + i).value = base.links[i]?.url ?? ''; }
  elements.get('roadmap').value = base.roadmap.join('\n');
}

test('REGRESSION: reset-style fillForm()+update() clears a stale roadmap marking before the preview request resolves', async () => {
  const {fetchImpl, releaseNext} = makeControllableFetch();
  const harness = buildHarness(fetchImpl);
  harness.setDraft(base);
  seedValidFields();

  // Simulate a stale marking left over from an earlier, now-irrelevant mistake.
  harness.roadmapFieldError('STALE_FROM_EARLIER_MISTAKE');
  assert.equal($('roadmap-error').hidden, false, 'precondition: a stale marking is present before the reset-style action');

  // Mirror the real reset handler: fillForm() with valid content, then update(), without awaiting it yet.
  harness.fillForm(base);
  const pending = harness.update();

  // No await, no timer wait: this is the exact regression condition — the
  // network request is still outstanding at this point.
  assert.equal($('roadmap-error').hidden, true, 'stale roadmap marking must not survive into the pending-network window once the replaced content is locally valid');
  assert.equal($('roadmap').hasAttribute('aria-invalid'), false);
  assert.equal($('export').disabled, true, 'export must remain blocked until the pending preview request actually resolves');

  releaseNext({appearance: base, context: {path: 'curve', disclosures: [], economicDigest: 'D', permissionDigest: 'P'}});
  assert.equal(await pending, true, 'the preview request must still resolve and complete normally once released');
  assert.equal($('export').disabled, false, 'export unblocks once the round trip actually confirms validity');
});

test('REGRESSION: undo (same fillForm()+update() sequence) clears a stale roadmap marking before the preview request resolves', async () => {
  const {fetchImpl, releaseNext} = makeControllableFetch();
  const harness = buildHarness(fetchImpl);
  harness.setDraft(base);
  seedValidFields();

  harness.roadmapFieldError('STALE_FROM_EARLIER_MISTAKE');
  const historyAppearance = {...base, roadmap: ['Only one roadmap line now']};
  harness.fillForm(historyAppearance); // what undo's fillForm(history.pop()) does
  const pending = harness.update({skipHistory: true});

  assert.equal($('roadmap-error').hidden, true, 'undo must clear a stale roadmap marking without waiting for the network round trip');
  assert.equal($('roadmap').hasAttribute('aria-invalid'), false);

  releaseNext({appearance: historyAppearance, context: {path: 'curve', disclosures: [], economicDigest: 'D', permissionDigest: 'P'}});
  assert.equal(await pending, true);
});

test('a context switch (no fillForm, field already valid) does not need to wait on the network to stay clear', async () => {
  const {fetchImpl, releaseNext} = makeControllableFetch();
  const harness = buildHarness(fetchImpl);
  harness.setDraft(base);
  seedValidFields();
  harness.roadmapFieldError(null);

  const pending = harness.update(); // what $('context').addEventListener('change',()=>update()) does
  assert.equal($('roadmap-error').hidden, true);
  releaseNext({appearance: base, context: {path: 'direct', disclosures: [], economicDigest: 'D2', permissionDigest: 'P2'}});
  assert.equal(await pending, true);
});
