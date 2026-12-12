// Focused, EXECUTED regression test for the CP-C02 roadmap-feedback staleness fix.
//
// Bug reproduced by WORKING: after the user corrects the #roadmap textarea (so it
// no longer violates APPEARANCE_ROADMAP_LIMIT), the field-level error guidance and
// aria-invalid stayed stale through the ~120ms debounce window before the async
// preview round trip resolved.
//
// This test does not reimplement app.js's logic by hand. It extracts the exact
// shipped source lines for `$`, `roadmapFieldError`, `readForm` and `schedule` out
// of the real phase-a/launchpad/overnight/creator-studio/app.js file at test time,
// pins them against drift, and executes them (via Function) against a minimal
// fake DOM plus the real, unmodified `validateAppearance`/`defaultAppearance`.
// Assertions run immediately after calling schedule() with no await/timer wait,
// which is the whole point: it proves the fix resolves synchronously and does not
// depend on the debounced async round trip.
//
// Known limit: this is a source-extraction + minimal-fake-DOM unit test of the
// exact fixed functions, not a full browser/DOM test of the live page (rendering,
// real CSS, real event dispatch, focus order). A full-page/browser check remains
// out of scope here per TEST-COMMANDS.txt (cloud-only chromium helper unavailable
// locally) and is left to WORKING.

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

// --- Pin the exact code shape the fix depends on, before executing any of it. ---
const dollarMatch = src.match(/const \$=(id=>document\.getElementById\(id\))/);
assert.ok(dollarMatch, '$ helper must still resolve elements via document.getElementById');

const roadmapFieldErrorLine = extractLine('function roadmapFieldError(message)');
assert.equal(
  roadmapFieldErrorLine,
  "function roadmapFieldError(message){const field=$('roadmap'),note=$('roadmap-error');if(message){field.setAttribute('aria-invalid','true');field.setAttribute('aria-describedby','roadmap-hint roadmap-error');note.textContent=message;note.hidden=false;}else{field.removeAttribute('aria-invalid');field.setAttribute('aria-describedby','roadmap-hint');note.textContent='';note.hidden=true;}}",
  'roadmapFieldError must still set/clear aria-invalid, aria-describedby and the #roadmap-error text via textContent only'
);

const readFormLine = extractLine('function readForm()');
assert.match(readFormLine, /return validateAppearance\(/, 'readForm must remain a thin pass-through to the real validateAppearance');

const scheduleLine = extractLine('function schedule()');
assert.match(
  scheduleLine,
  /^function schedule\(\)\{\+\+epoch;clearTimeout\(timer\);\$\('export'\)\.disabled=true;try\{readForm\(\);roadmapFieldError\(null\);\}catch\(error\)\{roadmapFieldError\(error\.message===['"]APPEARANCE_ROADMAP_LIMIT['"]\?ROADMAP_LIMIT_MESSAGE:null\);\}timer=setTimeout/,
  'schedule() must synchronously re-check the roadmap field (via the real readForm) before the debounced setTimeout, so the fix does not wait on the async round trip'
);

const messageMatch = src.match(/const ROADMAP_LIMIT_MESSAGE='([^']+)';/);
assert.ok(messageMatch, 'ROADMAP_LIMIT_MESSAGE constant must still exist as a plain string');
const ROADMAP_LIMIT_MESSAGE = messageMatch[1];

// --- Minimal fake DOM: only the elements readForm()/roadmapFieldError()/schedule() touch. ---
function makeElement(id) {
  const attrs = new Map();
  return {
    id,
    value: '',
    textContent: '',
    hidden: false,
    disabled: false,
    getAttribute(name) { return attrs.has(name) ? attrs.get(name) : null; },
    setAttribute(name, value) { attrs.set(name, String(value)); },
    removeAttribute(name) { attrs.delete(name); },
    hasAttribute(name) { return attrs.has(name); },
  };
}

const elementIds = [
  'roadmap', 'roadmap-error', 'display-name', 'tagline', 'narrative', 'announcement',
  'preset', 'layout', 'link-label-0', 'link-label-1', 'link-label-2',
  'link-url-0', 'link-url-1', 'link-url-2', 'export',
];
const elements = new Map(elementIds.map(id => [id, makeElement(id)]));
const fakeDocument = {
  getElementById(id) {
    if (!elements.has(id)) throw new Error('FAKE_DOM_MISSING_ELEMENT:' + id);
    return elements.get(id);
  },
};
const $ = new Function('document', `return (${dollarMatch[1]});`)(fakeDocument);

// Seed fields with a known-valid baseline (mirrors what fillForm would have set).
const base = defaultAppearance();
$('display-name').value = base.displayName;
$('tagline').value = base.tagline;
$('narrative').value = base.narrative;
$('announcement').value = base.announcement;
$('preset').value = base.preset;
$('layout').value = base.layout;
for (let i = 0; i < 3; i++) { $('link-label-' + i).value = base.links[i]?.label ?? ''; $('link-url-' + i).value = base.links[i]?.url ?? ''; }
$('roadmap').value = base.roadmap.join('\n');

const draft = base;
const readForm = new Function('$', 'validateAppearance', 'draft', `${readFormLine} return readForm;`)($, validateAppearance, draft);

const roadmapFieldError = new Function('$', `${roadmapFieldErrorLine} return roadmapFieldError;`)($);

let updateCalls = 0;
const updateStub = async () => { updateCalls++; };
const harness = new Function(
  '$', 'readForm', 'roadmapFieldError', 'ROADMAP_LIMIT_MESSAGE', 'update',
  `let epoch=0,timer; const draftControls=null,importControls=null,assistanceControls=null,legacyInspection=null;
   ${scheduleLine}
   return {schedule};`
)($, readForm, roadmapFieldError, ROADMAP_LIMIT_MESSAGE, updateStub);

test('typing 5 non-blank roadmap lines synchronously marks the field invalid with plain-language guidance', () => {
  $('roadmap').value = 'a\nb\nc\nd\ne';
  harness.schedule();
  assert.equal($('roadmap-error').hidden, false);
  assert.equal($('roadmap-error').textContent, ROADMAP_LIMIT_MESSAGE);
  assert.equal($('roadmap').getAttribute('aria-invalid'), 'true');
  assert.equal($('roadmap').getAttribute('aria-describedby'), 'roadmap-hint roadmap-error');
  assert.equal($('export').disabled, true);
});

test('REGRESSION: correcting to 4 lines clears the stale guidance immediately, with no await/timer wait', () => {
  $('roadmap').value = 'a\nb\nc\nd\ne';
  harness.schedule();
  assert.equal($('roadmap-error').hidden, false, 'precondition: field starts marked invalid');

  $('roadmap').value = 'a\nb\nc\nd';
  harness.schedule();
  // No await, no setTimeout wait: proves the clear happens synchronously, not
  // only after the 120ms debounced update()/network round trip resolves.
  assert.equal($('roadmap-error').hidden, true, 'stale roadmap-limit guidance must not survive a correcting edit while validation is pending');
  assert.equal($('roadmap-error').textContent, '');
  assert.equal($('roadmap').hasAttribute('aria-invalid'), false);
  assert.equal($('roadmap').getAttribute('aria-describedby'), 'roadmap-hint');
  // Local correctness is known immediately, but export/preview protections are
  // untouched: still disabled until the real async preview round trip confirms it.
  assert.equal($('export').disabled, true);
  assert.equal(updateCalls, 0, 'the synchronous recheck must not itself invoke update()/network preview');
});

test('an unrelated validation failure is never mis-attributed to roadmap-count', () => {
  $('roadmap').value = base.roadmap.join('\n');
  harness.schedule();
  assert.equal($('roadmap-error').hidden, true, 'precondition: roadmap itself is valid');

  $('display-name').value = '';
  harness.schedule();
  assert.equal($('roadmap-error').hidden, true, 'a non-roadmap, non-APPEARANCE_ROADMAP_LIMIT failure must not mark the roadmap field');
  assert.equal($('roadmap').hasAttribute('aria-invalid'), false);

  $('display-name').value = base.displayName;
});

test('debounced update() is still scheduled after the synchronous recheck (mechanism unchanged)', async () => {
  updateCalls = 0;
  $('roadmap').value = base.roadmap.join('\n');
  harness.schedule();
  assert.equal(updateCalls, 0, 'update() must not run synchronously');
  await new Promise(resolve => setTimeout(resolve, 200));
  assert.equal(updateCalls, 1, 'the debounced update() call must still fire once after ~120ms');
});
