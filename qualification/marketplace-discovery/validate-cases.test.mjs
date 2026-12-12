// Isolated, declarative contract check for the existing-token marketplace discovery evidence
// contract. Source: docs/bark/workflow-v2/pilots/MARKETPLACE-DISCOVERY-FIXTURE-SPEC.txt
//
// This validates a SYNTHETIC fixture only. It is not a discovery engine, not a runtime reducer, and
// not proof that any discovery application implements the contract. Offline, deterministic: no
// network, no wall clock, no randomness, no process spawning, no imports outside node: built-ins.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const FIXTURE_URL = new URL('./contract-cases.json', import.meta.url);
const SPEC_PATH = 'docs/bark/workflow-v2/pilots/MARKETPLACE-DISCOVERY-FIXTURE-SPEC.txt';
const REQUIRED_CASE_IDS = [
  'DISC-IDENTITY',
  'DISC-MISSING',
  'DISC-COVERAGE',
  'DISC-STALE',
  'DISC-FILTER',
  'DISC-ROUTE',
  'DISC-FAILURE',
  'DISC-REFRESH',
];

// ---------------------------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------------------------

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isStr = (v) => typeof v === 'string' && v.trim() !== '';

function same(a, b) {
  try {
    assert.deepStrictEqual(a, b);
    return true;
  } catch {
    return false;
  }
}

const hasExactKeys = (o, keys) => isObj(o) && same(Object.keys(o).sort(), [...keys].sort());
const identityOf = (asset) => ({ network: asset.network, asset_id: asset.asset_id });

const EVIDENCE_KEYS = ['source_reference', 'observed_at', 'retrieved_at', 'freshness', 'availability'];
const EVIDENCE_FIELD_NAMES = new Set(['evidence', 'price_evidence', 'route_evidence']);
const FRESHNESS = ['fresh', 'stale', 'unknown'];
const AVAILABILITY = ['available', 'unavailable', 'unknown'];
const CAPABILITY_KEYS = ['discovery_visibility', 'quote_available', 'execution_authority'];
const FORBIDDEN_VERDICT_KEYS = new Set([
  'safe',
  'is_safe',
  'safety',
  'safety_verdict',
  'verdict',
  'risk_verdict',
  'clean',
]);
const UTC_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
const DECIMAL_INTEGER = /^(0|[1-9]\d*)$/;
const ASSET_KEYS = ['network', 'asset_id', 'ticker', 'display_name', 'decimals'];
const IDENTITY_KEYS = ['network', 'asset_id'];

function validUtc(value) {
  if (typeof value !== 'string' || !UTC_PATTERN.test(value)) return false;
  const parsed = new Date(value); // parses the supplied fixed string only; never reads the clock
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString() === value.replace('Z', '.000Z');
}

// ---------------------------------------------------------------------------------------------
// Fixture-wide invariants (applied to every case input and expected subtree)
// ---------------------------------------------------------------------------------------------

function checkEvidence(ev, path, report) {
  if (!isObj(ev)) {
    report('MISSING_PROVENANCE', path, 'evidence must be an object carrying provenance');
    return;
  }
  if (!hasExactKeys(ev, EVIDENCE_KEYS)) {
    report('EVIDENCE_SHAPE', path, `evidence keys must be exactly ${EVIDENCE_KEYS.join(', ')}`);
  }
  if (!isStr(ev.source_reference) || !ev.source_reference.startsWith('SYNTHETIC-SOURCE-')) {
    report('MISSING_PROVENANCE', `${path}.source_reference`, 'source_reference must be a synthetic source identity');
  }
  if (!FRESHNESS.includes(ev.freshness)) {
    report('EVIDENCE_ENUM', `${path}.freshness`, 'freshness must be fresh, stale or unknown');
  }
  if (!AVAILABILITY.includes(ev.availability)) {
    report('EVIDENCE_ENUM', `${path}.availability`, 'availability must be available, unavailable or unknown');
  }
  for (const field of ['observed_at', 'retrieved_at']) {
    if (ev[field] !== null && !validUtc(ev[field])) {
      report('TIME_FORMAT', `${path}.${field}`, 'time must be a fixed UTC value or null');
    }
  }
  if (validUtc(ev.observed_at) && validUtc(ev.retrieved_at) && ev.observed_at > ev.retrieved_at) {
    report('TIME_ORDER', path, 'observed_at must not be later than retrieved_at');
  }
}

function checkAmount(node, path, report) {
  const ok =
    hasExactKeys(node, ['value', 'decimals']) &&
    typeof node.value === 'string' &&
    DECIMAL_INTEGER.test(node.value) &&
    Number.isInteger(node.decimals) &&
    node.decimals >= 0 &&
    node.decimals <= 36;
  if (!ok) report('AMOUNT_SHAPE', path, 'amount must be a decimal-integer string with explicit integer decimals');
}

function checkAssetShape(node, path, report) {
  if (hasExactKeys(node, IDENTITY_KEYS)) return;
  const ok =
    hasExactKeys(node, ASSET_KEYS) &&
    isStr(node.ticker) &&
    isStr(node.display_name) &&
    Number.isInteger(node.decimals) &&
    node.decimals >= 0 &&
    node.decimals <= 36;
  if (!ok) report('IDENTITY_SHAPE', path, 'asset must carry exact network and asset_id separately from ticker/display name');
}

function checkPrice(value, path, report) {
  if (value === null) return;
  if (value === 0 || value === '0') {
    report('ZERO_PRICE_SUBSTITUTION', path, 'absent price must stay null, never zero');
    return;
  }
  if (!isObj(value) || !hasExactKeys(value, ['amount', 'quote_asset'])) {
    report('PRICE_SHAPE', path, 'price must be null or an {amount, quote_asset} object');
    return;
  }
  if (isObj(value.amount) && value.amount.value === '0') {
    report('ZERO_PRICE_SUBSTITUTION', `${path}.amount.value`, 'a zero amount must not stand in for an absent price');
  }
}

function checkCapabilities(value, path, report) {
  const ok = hasExactKeys(value, CAPABILITY_KEYS) && CAPABILITY_KEYS.every((k) => typeof value[k] === 'boolean');
  if (!ok) report('CAPABILITIES_SHAPE', path, 'capabilities must be exactly three independent booleans');
}

function inspect(node, path, report) {
  if (Array.isArray(node)) {
    node.forEach((item, i) => inspect(item, `${path}[${i}]`, report));
    return;
  }
  if (!isObj(node)) return;
  if ('value' in node && 'decimals' in node && !('asset_id' in node)) checkAmount(node, path, report);
  if ('asset_id' in node) checkAssetShape(node, path, report);
  for (const [key, value] of Object.entries(node)) {
    const here = `${path}.${key}`;
    if (FORBIDDEN_VERDICT_KEYS.has(key)) {
      report('SAFETY_VERDICT', here, 'no safety/clean verdict may be implied by this contract');
    }
    if (key === 'execution_authority' && value !== false) {
      report('EXECUTION_AUTHORITY', here, 'execution_authority must be false in every fixture');
    }
    if (key === 'network' && !(typeof value === 'string' && value.startsWith('synth-net-'))) {
      report('NOT_SYNTHETIC', here, 'network must be a conspicuously synthetic identity');
    }
    if (key === 'asset_id' && !(typeof value === 'string' && value.startsWith('SYNTH-'))) {
      report('NOT_SYNTHETIC', here, 'asset_id must be a conspicuously synthetic identity');
    }
    if (key === 'price') checkPrice(value, here, report);
    if (key === 'capabilities') checkCapabilities(value, here, report);
    if ((key === 'observed_at' || key === 'retrieved_at') && value !== null && !validUtc(value)) {
      report('TIME_FORMAT', here, 'time must be a fixed UTC value or null');
    }
    if (EVIDENCE_FIELD_NAMES.has(key)) checkEvidence(value, here, report);
    inspect(value, here, report);
  }
}

// ---------------------------------------------------------------------------------------------
// Per-case input-to-expected invariants
// ---------------------------------------------------------------------------------------------

const BLOCKED = { discovery_visibility: false, quote_available: false, execution_authority: false };

function validateIdentity({ input, expected }, report, check) {
  const { assets, requests, evidence_records: records } = input;
  check(Array.isArray(assets) && assets.length === 2, 'INPUT_PRECONDITION', 'input.assets', 'exactly two assets');
  const [a, b] = assets;
  check(a.ticker === b.ticker, 'INPUT_PRECONDITION', 'input.assets', 'both assets share one ticker');
  check(a.network !== b.network, 'INPUT_PRECONDITION', 'input.assets', 'assets are on two networks');
  check(a.asset_id !== b.asset_id, 'INPUT_PRECONDITION', 'input.assets', 'assets have two asset ids');
  check(Array.isArray(requests) && requests.length === 2, 'INPUT_PRECONDITION', 'input.requests', 'two requests');
  check(hasExactKeys(expected, ['results']), 'EXPECTED_SHAPE', 'expected', 'expected has only results');
  check(
    Array.isArray(expected.results) && expected.results.length === requests.length,
    'RESULT_MISSING',
    'expected.results',
    'one result per request',
  );
  for (const request of requests) {
    const found = expected.results.filter((r) => r.request_id === request.request_id);
    if (found.length !== 1) {
      report('RESULT_MISSING', 'expected.results', `exactly one result required for ${request.request_id}`);
      continue;
    }
    const [result] = found;
    const here = `expected.results[${request.request_id}]`;
    check(
      hasExactKeys(result, ['request_id', 'selected_identity', 'ticker', 'evidence_identity', 'evidence']),
      'RESULT_SHAPE',
      here,
      'unexpected result keys',
    );
    check(same(result.selected_identity, request.identity), 'SELECTION_IDENTITY_MISMATCH', here, 'selection must retain the requested full identity');
    check(same(result.evidence_identity, request.identity), 'EVIDENCE_IDENTITY_MISMATCH', here, 'evidence must carry the requested full identity');
    const record = records.find((r) => same(r.identity, request.identity)); // exact network + asset_id, never ticker
    check(record !== undefined && same(result.evidence, record.evidence), 'EVIDENCE_MISMATCH', here, 'evidence must be the record for the exact requested identity');
    const asset = assets.find((x) => same(identityOf(x), request.identity));
    check(asset !== undefined && result.ticker === asset.ticker, 'TICKER_MISMATCH', here, 'ticker is display data only and must match the requested asset');
  }
}

function validateMissing({ input, expected }, report, check) {
  check(input.price === null, 'INPUT_PRECONDITION', 'input.price', 'input price must be absent (null)');
  check(same(input.history, { availability: 'unavailable', points: null }), 'INPUT_PRECONDITION', 'input.history', 'input history must be unavailable');
  check(
    hasExactKeys(expected, ['asset_identity', 'price', 'history', 'capabilities', 'evidence']),
    'EXPECTED_SHAPE',
    'expected',
    'unexpected expected keys (no verdict or extra authority fields allowed)',
  );
  check(same(expected.asset_identity, identityOf(input.asset)), 'IDENTITY_MISMATCH', 'expected.asset_identity', 'identity must be retained');
  check(expected.price === null, 'PRICE_NOT_NULL', 'expected.price', 'absent price must stay null');
  check(same(expected.history, { availability: 'unavailable', points: null }), 'HISTORY_NOT_UNAVAILABLE', 'expected.history', 'unavailable history must stay unavailable with null points');
  check(same(expected.capabilities, { discovery_visibility: input.discovery_visible, quote_available: false, execution_authority: false }), 'CAPABILITY_MISMATCH', 'expected.capabilities', 'no price means no quote; no execution authority');
  check(same(expected.evidence, input.evidence), 'PROVENANCE_ERASED', 'expected.evidence', 'provenance must be retained unchanged');
}

function validateCoverage({ input, expected }, report, check) {
  const { catalogue, requested_asset: requested } = input;
  const covered = catalogue.covered_assets.some((c) => same(identityOf(c), identityOf(requested)));
  check(!covered, 'INPUT_PRECONDITION', 'input', 'requested asset must be outside the catalogue by exact identity');
  check(
    catalogue.covered_assets.some((c) => c.ticker === requested.ticker),
    'INPUT_PRECONDITION',
    'input',
    'a covered asset shares the ticker, so ticker alone must not confer coverage',
  );
  check(
    hasExactKeys(expected, ['asset_identity', 'coverage_status', 'data_label', 'live_support_claimed', 'indexed_support_claimed', 'capabilities']),
    'EXPECTED_SHAPE',
    'expected',
    'unexpected expected keys',
  );
  check(same(expected.asset_identity, identityOf(requested)), 'IDENTITY_MISMATCH', 'expected.asset_identity', 'identity must be retained');
  check(expected.coverage_status === 'unsupported_current_coverage', 'COVERAGE_STATUS', 'expected.coverage_status', 'outside-catalogue asset is unsupported_current_coverage');
  check(expected.data_label === 'synthetic_fixture', 'LIVE_CLAIM', 'expected.data_label', 'fixture must stay labelled synthetic_fixture, never live');
  check(expected.live_support_claimed === false, 'LIVE_CLAIM', 'expected.live_support_claimed', 'no live support may be claimed');
  check(expected.indexed_support_claimed === false, 'LIVE_CLAIM', 'expected.indexed_support_claimed', 'no indexed support may be claimed');
  check(same(expected.capabilities, BLOCKED), 'CAPABILITY_MISMATCH', 'expected.capabilities', 'unsupported asset has no visibility, quote or authority');
}

function validateStale({ input, expected }, report, check) {
  check(Array.isArray(input.records) && input.records.length === 2, 'INPUT_PRECONDITION', 'input.records', 'two records');
  check(hasExactKeys(expected, ['records']), 'EXPECTED_SHAPE', 'expected', 'expected has only records');
  check(Array.isArray(expected.records) && expected.records.length === input.records.length, 'RESULT_MISSING', 'expected.records', 'one result per record');
  const seen = input.records.map((r) => r.evidence.freshness).sort();
  check(same(seen, ['stale', 'unknown']), 'INPUT_PRECONDITION', 'input.records', 'one stale and one unknown record');
  for (const record of input.records) {
    check(record.evidence.freshness !== 'stale' || record.evidence.observed_at !== null, 'INPUT_PRECONDITION', record.record_id, 'stale record carries a supplied observed_at');
    check(record.evidence.freshness !== 'unknown' || record.evidence.observed_at === null, 'INPUT_PRECONDITION', record.record_id, 'unknown record invents no time');
    const found = expected.records.filter((r) => r.record_id === record.record_id);
    if (found.length !== 1) {
      report('RESULT_MISSING', 'expected.records', `exactly one result required for ${record.record_id}`);
      continue;
    }
    const [result] = found;
    const here = `expected.records[${record.record_id}]`;
    check(hasExactKeys(result, ['record_id', 'asset_identity', 'evidence', 'capabilities']), 'RESULT_SHAPE', here, 'unexpected result keys');
    check(same(result.asset_identity, identityOf(record.asset)), 'IDENTITY_MISMATCH', here, 'identity must be retained');
    check(same(result.evidence, record.evidence), 'PROVENANCE_ERASED', here, 'supplied provenance must be retained unchanged');
    check(isObj(result.evidence) && result.evidence.freshness === record.evidence.freshness, 'FRESHNESS_CHANGED', here, 'freshness status must not be upgraded or replaced');
    check(isObj(result.capabilities) && result.capabilities.quote_available === false, 'QUOTE_AVAILABLE', here, 'stale/unknown evidence yields no quote');
    check(isObj(result.capabilities) && result.capabilities.execution_authority === false, 'EXECUTION_AUTHORITY', here, 'no execution authority');
    check(same(result.capabilities, { discovery_visibility: record.discovery_visible, quote_available: false, execution_authority: false }), 'CAPABILITY_MISMATCH', here, 'capability set mismatch');
  }
}

const matchesFilters = (asset, filters) =>
  Object.entries(filters).every(([group, values]) => (asset.attributes[group] ?? []).some((v) => values.includes(v)));

function validateFilter({ input, expected }, report, check) {
  const wanted = { across_active_groups: 'ALL', within_group_values: 'ANY' };
  check(same(input.filter_semantics, wanted), 'FILTER_SEMANTICS', 'input.filter_semantics', 'recorded semantics must be ALL active groups / ANY values');
  check(hasExactKeys(expected, ['semantics', 'snapshots']), 'EXPECTED_SHAPE', 'expected', 'unexpected expected keys');
  check(same(expected.semantics, wanted), 'FILTER_SEMANTICS', 'expected.semantics', 'expected semantics must be ALL active groups / ANY values');
  const fixtureIds = input.fixture_assets.map((a) => a.identity);
  const { sequence } = input;
  check(Array.isArray(expected.snapshots) && expected.snapshots.length === sequence.length, 'SNAPSHOT_COUNT', 'expected.snapshots', 'one snapshot per sequence step');
  check(sequence[0].action === 'initial' && same(sequence[0].filters, {}), 'INPUT_PRECONDITION', 'input.sequence[0]', 'sequence begins with the unfiltered state');
  check(sequence[sequence.length - 1].action === 'clear' && same(sequence[sequence.length - 1].filters, {}), 'INPUT_PRECONDITION', 'input.sequence', 'sequence ends with clear');
  sequence.forEach((step, i) => {
    const snap = expected.snapshots[i];
    const here = `expected.snapshots[${i}]`;
    if (!isObj(snap)) {
      report('SNAPSHOT_COUNT', here, 'snapshot missing');
      return;
    }
    check(hasExactKeys(snap, ['step_id', 'active_filters', 'visible_assets', 'protected']), 'SNAPSHOT_SHAPE', here, 'unexpected snapshot keys');
    check(snap.step_id === step.step_id, 'SNAPSHOT_STEP', here, 'snapshot step_id must follow the sequence');
    check(
      Object.values(step.filters).every((values) => Array.isArray(values) && values.length > 0),
      'INPUT_PRECONDITION',
      `input.sequence[${i}]`,
      'only active (non-empty) groups are listed',
    );
    check(same(snap.active_filters, step.filters), 'ACTIVE_FILTERS_MISMATCH', here, 'active filters must equal the step filters');
    const visible = input.fixture_assets.filter((a) => matchesFilters(a, step.filters)).map((a) => a.identity);
    check(same(snap.visible_assets, visible), 'VISIBLE_ASSETS_MISMATCH', here, 'visible assets must follow ALL-groups/ANY-values semantics');
    check(same(snap.protected, input.protected), 'PROTECTED_CHANGED', here, 'pending intents, balances and permissions must be identical to the initial protected data');
    if (step.action === 'clear') {
      check(same(snap.visible_assets, fixtureIds), 'CLEAR_NOT_RESTORED', here, 'clear must restore the fixture asset ids');
    }
  });
}

function validateRoute({ input, expected }, report, check) {
  check(input.price !== null, 'INPUT_PRECONDITION', 'input.price', 'asset has a price');
  check(input.route_evidence.availability !== 'available', 'INPUT_PRECONDITION', 'input.route_evidence', 'route is not available');
  check(hasExactKeys(expected, ['asset_identity', 'price', 'route_evidence', 'capabilities']), 'EXPECTED_SHAPE', 'expected', 'unexpected expected keys');
  check(same(expected.asset_identity, identityOf(input.asset)), 'IDENTITY_MISMATCH', 'expected.asset_identity', 'identity must be retained');
  check(same(expected.price, input.price), 'PRICE_MISMATCH', 'expected.price', 'price is retained as supplied');
  check(same(expected.route_evidence, input.route_evidence), 'PROVENANCE_ERASED', 'expected.route_evidence', 'route evidence retained');
  check(isObj(expected.capabilities) && expected.capabilities.quote_available === false, 'QUOTE_AVAILABLE', 'expected.capabilities.quote_available', 'no route means no quote');
  check(isObj(expected.capabilities) && expected.capabilities.execution_authority === false, 'EXECUTION_AUTHORITY', 'expected.capabilities.execution_authority', 'visibility and price never grant execution');
  check(same(expected.capabilities, { discovery_visibility: input.discovery_visible, quote_available: false, execution_authority: false }), 'CAPABILITY_MISMATCH', 'expected.capabilities', 'capability set mismatch');
}

function dataStateOf(outcome) {
  if (outcome.status === 'pending') return { data_state: 'loading', result_count: null };
  if (outcome.status === 'success' && Array.isArray(outcome.results) && outcome.results.length === 0) {
    return { data_state: 'empty', result_count: 0 };
  }
  if (outcome.status === 'source_unavailable') return { data_state: 'unavailable', result_count: null };
  if (outcome.status === 'error') return { data_state: 'failure', result_count: null };
  return null;
}

function validateFailure({ input, expected }, report, check) {
  check(hasExactKeys(expected, ['lookups', 'retry']), 'EXPECTED_SHAPE', 'expected', 'unexpected expected keys');
  check(Array.isArray(expected.lookups) && expected.lookups.length === input.lookups.length, 'RESULT_MISSING', 'expected.lookups', 'one state per lookup');
  const states = [];
  for (const lookup of input.lookups) {
    const mapped = dataStateOf(lookup.outcome);
    check(mapped !== null, 'INPUT_PRECONDITION', lookup.lookup_id, 'outcome must be pending, empty success, source_unavailable or error');
    const found = expected.lookups.filter((l) => l.lookup_id === lookup.lookup_id);
    if (found.length !== 1 || mapped === null) {
      report('RESULT_MISSING', 'expected.lookups', `exactly one state required for ${lookup.lookup_id}`);
      continue;
    }
    const [state] = found;
    states.push(state.data_state);
    check(hasExactKeys(state, ['lookup_id', 'data_state', 'result_count']), 'RESULT_SHAPE', lookup.lookup_id, 'unexpected state keys');
    check(state.data_state === mapped.data_state && state.result_count === mapped.result_count, 'STATE_MISMATCH', lookup.lookup_id, 'failed lookups must not be conflated with other data states');
  }
  check(same([...states].sort(), ['empty', 'failure', 'loading', 'unavailable']), 'STATE_NOT_DISTINCT', 'expected.lookups', 'loading, empty, unavailable and failure must all be distinct');
  const retry = expected.retry;
  check(hasExactKeys(retry, ['retry_of', 'operation', 'effects', 'submit_effect', 'trade_effect']), 'RETRY_SHAPE', 'expected.retry', 'unexpected retry keys');
  check(retry.retry_of === input.retry.retry_of && retry.operation === 'read' && input.retry.operation === 'read', 'RETRY_EFFECT', 'expected.retry', 'retry is a read of the failed lookup');
  check(same(retry.effects, []), 'RETRY_EFFECT', 'expected.retry.effects', 'read retry produces no effects');
  check(retry.submit_effect === false, 'RETRY_EFFECT', 'expected.retry.submit_effect', 'read retry produces no submit effect');
  check(retry.trade_effect === false, 'RETRY_EFFECT', 'expected.retry.trade_effect', 'read retry produces no trade effect');
}

function validateRefresh({ input, expected }, report, check) {
  const { timeline } = input;
  check(timeline.every((e, i) => e.seq === i + 1), 'INPUT_PRECONDITION', 'input.timeline', 'seq is contiguous from 1');
  check(new Set(input.assets.map((a) => a.ticker)).size === 1, 'INPUT_PRECONDITION', 'input.assets', 'assets share a ticker');
  const requests = timeline.filter((e) => e.event === 'identity_requested');
  const results = timeline.filter((e) => e.event === 'result_arrived');
  const current = requests[requests.length - 1];
  check(requests.length >= 2 && !same(requests[0].identity, current.identity), 'INPUT_PRECONDITION', 'input.timeline', 'requested identity changes');
  check(results.some((r) => r.seq > current.seq && !same(r.evidence_identity, current.identity)), 'INPUT_PRECONDITION', 'input.timeline', 'an old-identity result arrives after the change');
  for (const result of results) {
    const origin = requests.find((r) => r.request_id === result.request_id);
    check(origin !== undefined && same(origin.identity, result.evidence_identity), 'INPUT_PRECONDITION', result.request_id, 'result evidence identity matches its request');
  }
  check(hasExactKeys(expected, ['current_identity', 'current_evidence', 'accepted_results', 'discarded_results']), 'EXPECTED_SHAPE', 'expected', 'unexpected expected keys');
  check(same(expected.current_identity, current.identity), 'CURRENT_IDENTITY_MISMATCH', 'expected.current_identity', 'current identity is the latest requested full identity');
  const currentResult = results.find((r) => same(r.evidence_identity, current.identity));
  check(isObj(expected.current_evidence) && same(expected.current_evidence.identity, current.identity), 'STALE_RESULT_ACCEPTED', 'expected.current_evidence.identity', 'current evidence must match the current full identity');
  check(currentResult !== undefined && isObj(expected.current_evidence) && same(expected.current_evidence.evidence, currentResult.evidence), 'STALE_RESULT_ACCEPTED', 'expected.current_evidence.evidence', 'current evidence must be the current identity’s result, not the previous one');
  const accepted = results.filter((r) => same(r.evidence_identity, current.identity)).map((r) => ({ request_id: r.request_id, evidence_identity: r.evidence_identity }));
  check(same(expected.accepted_results, accepted), 'STALE_RESULT_ACCEPTED', 'expected.accepted_results', 'only results for the current full identity are accepted');
  const discarded = results
    .filter((r) => !same(r.evidence_identity, current.identity))
    .map((r) => ({ request_id: r.request_id, evidence_identity: r.evidence_identity, reason: 'superseded_identity' }));
  check(same(expected.discarded_results, discarded), 'STALE_RESULT_ACCEPTED', 'expected.discarded_results', 'superseded results are discarded with a reason');
}

const CASE_VALIDATORS = {
  'DISC-IDENTITY': validateIdentity,
  'DISC-MISSING': validateMissing,
  'DISC-COVERAGE': validateCoverage,
  'DISC-STALE': validateStale,
  'DISC-FILTER': validateFilter,
  'DISC-ROUTE': validateRoute,
  'DISC-FAILURE': validateFailure,
  'DISC-REFRESH': validateRefresh,
};

// ---------------------------------------------------------------------------------------------
// Fixture validator: pure, returns an array of {case_id, code, path, message}. Never mutates input.
// ---------------------------------------------------------------------------------------------

export function validateFixture(fixture) {
  const errors = [];
  const top = (code, path, message) => errors.push({ case_id: null, code, path, message });

  if (!isObj(fixture)) {
    top('FIXTURE_SHAPE', '$', 'fixture must be an object');
    return errors;
  }
  if (!hasExactKeys(fixture, ['schema_version', 'synthetic', 'coverage', 'cases'])) {
    top('FIXTURE_SHAPE', '$', 'top-level keys must be exactly schema_version, synthetic, coverage, cases');
  }
  if (fixture.schema_version !== 1) top('SCHEMA_VERSION', '$.schema_version', 'schema_version must be 1');
  if (fixture.synthetic !== true) top('SYNTHETIC_FLAG', '$.synthetic', 'synthetic must be true');
  if (fixture.coverage !== 'existing-token-contract-only') {
    top('COVERAGE_LABEL', '$.coverage', "coverage must be 'existing-token-contract-only'");
  }
  if (!Array.isArray(fixture.cases)) {
    top('FIXTURE_SHAPE', '$.cases', 'cases must be an array');
    return errors;
  }

  const seen = new Set();
  fixture.cases.forEach((c, i) => {
    const path = `$.cases[${i}]`;
    if (!isObj(c)) {
      top('CASE_SHAPE', path, 'case must be an object');
      return;
    }
    const caseId = isStr(c.case_id) ? c.case_id : null;
    const report = (code, p, message) => errors.push({ case_id: caseId, code, path: `${path}.${p}`, message });
    const check = (condition, code, p, message) => {
      if (!condition) report(code, p, message);
    };
    if (!hasExactKeys(c, ['case_id', 'requirement_id', 'source_reference', 'input', 'expected'])) {
      report('CASE_SHAPE', 'keys', 'case keys must be exactly case_id, requirement_id, source_reference, input, expected');
    }
    if (caseId === null) {
      report('CASE_ID', 'case_id', 'case_id is required');
      return;
    }
    if (seen.has(caseId)) report('DUPLICATE_CASE_ID', 'case_id', `duplicate case_id ${caseId}`);
    seen.add(caseId);
    if (!REQUIRED_CASE_IDS.includes(caseId)) {
      report('UNKNOWN_CASE_ID', 'case_id', `unexpected case_id ${caseId}`);
      return;
    }
    check(c.requirement_id === `MARKETPLACE-DISCOVERY-FIXTURE-SPEC:${caseId}`, 'REQUIREMENT_ID', 'requirement_id', 'requirement_id must trace to the fixture specification case');
    check(isStr(c.source_reference), 'SOURCE_REFERENCE', 'source_reference', 'source_reference is required');
    check(c.source_reference === `${SPEC_PATH}#${caseId}`, 'SOURCE_REFERENCE', 'source_reference', 'source_reference must point at the approved specification case');
    check(isObj(c.input) && isObj(c.expected), 'CASE_SHAPE', 'input/expected', 'input and expected must be objects');
    if (!isObj(c.input) || !isObj(c.expected)) return;

    inspect(c.input, 'input', report);
    inspect(c.expected, 'expected', report);
    try {
      CASE_VALIDATORS[caseId]({ input: c.input, expected: c.expected }, report, check);
    } catch (error) {
      report('VALIDATOR_EXCEPTION', 'case', `malformed case structure: ${error.message}`);
    }
  });

  for (const id of REQUIRED_CASE_IDS) {
    if (!seen.has(id)) errors.push({ case_id: id, code: 'MISSING_CASE_ID', path: '$.cases', message: `required case ${id} is missing` });
  }
  return errors;
}

// ---------------------------------------------------------------------------------------------
// Fixture load + negative-control mutations (each applied to its own deep copy)
// ---------------------------------------------------------------------------------------------

const fixtureText = readFileSync(FIXTURE_URL, 'utf8');
const loadFixture = () => JSON.parse(fixtureText);
const fixture = loadFixture();
const caseOf = (f, id) => f.cases.find((c) => c.case_id === id);

const NEGATIVE_CONTROLS = [
  // DISC-IDENTITY
  {
    name: 'identity-evidence-other-asset-same-ticker',
    case_id: 'DISC-IDENTITY',
    code: 'EVIDENCE_IDENTITY_MISMATCH',
    apply(f) {
      const { results } = caseOf(f, 'DISC-IDENTITY').expected;
      results[0].evidence_identity = structuredClone(results[1].evidence_identity);
    },
  },
  {
    name: 'identity-evidence-network-differs-same-asset-id',
    case_id: 'DISC-IDENTITY',
    code: 'EVIDENCE_IDENTITY_MISMATCH',
    apply(f) {
      caseOf(f, 'DISC-IDENTITY').expected.results[0].evidence_identity.network = 'synth-net-beta';
    },
  },
  {
    name: 'identity-selection-replaced-by-other-asset',
    case_id: 'DISC-IDENTITY',
    code: 'SELECTION_IDENTITY_MISMATCH',
    apply(f) {
      const { results } = caseOf(f, 'DISC-IDENTITY').expected;
      results[0].selected_identity = structuredClone(results[1].selected_identity);
    },
  },
  // DISC-MISSING
  {
    name: 'missing-price-zero-number',
    case_id: 'DISC-MISSING',
    code: 'ZERO_PRICE_SUBSTITUTION',
    apply(f) {
      caseOf(f, 'DISC-MISSING').expected.price = 0;
    },
  },
  {
    name: 'missing-price-zero-amount',
    case_id: 'DISC-MISSING',
    code: 'ZERO_PRICE_SUBSTITUTION',
    apply(f) {
      caseOf(f, 'DISC-MISSING').expected.price = {
        amount: { value: '0', decimals: 6 },
        quote_asset: { network: 'synth-net-alpha', asset_id: 'SYNTH-QUOTE-UNIT-0001' },
      };
    },
  },
  {
    name: 'missing-safe-true',
    case_id: 'DISC-MISSING',
    code: 'SAFETY_VERDICT',
    apply(f) {
      caseOf(f, 'DISC-MISSING').expected.safe = true;
    },
  },
  {
    name: 'missing-execution-authority-true',
    case_id: 'DISC-MISSING',
    code: 'EXECUTION_AUTHORITY',
    apply(f) {
      caseOf(f, 'DISC-MISSING').expected.capabilities.execution_authority = true;
    },
  },
  {
    name: 'missing-history-turned-into-empty-available',
    case_id: 'DISC-MISSING',
    code: 'HISTORY_NOT_UNAVAILABLE',
    apply(f) {
      caseOf(f, 'DISC-MISSING').expected.history = { availability: 'available', points: [] };
    },
  },
  // DISC-COVERAGE
  {
    name: 'coverage-labelled-live',
    case_id: 'DISC-COVERAGE',
    code: 'LIVE_CLAIM',
    apply(f) {
      caseOf(f, 'DISC-COVERAGE').expected.data_label = 'live';
    },
  },
  {
    name: 'coverage-live-support-claimed',
    case_id: 'DISC-COVERAGE',
    code: 'LIVE_CLAIM',
    apply(f) {
      caseOf(f, 'DISC-COVERAGE').expected.live_support_claimed = true;
    },
  },
  {
    name: 'coverage-indexed-support-claimed',
    case_id: 'DISC-COVERAGE',
    code: 'LIVE_CLAIM',
    apply(f) {
      caseOf(f, 'DISC-COVERAGE').expected.indexed_support_claimed = true;
    },
  },
  {
    name: 'coverage-status-supported',
    case_id: 'DISC-COVERAGE',
    code: 'COVERAGE_STATUS',
    apply(f) {
      caseOf(f, 'DISC-COVERAGE').expected.coverage_status = 'supported';
    },
  },
  // DISC-STALE
  {
    name: 'stale-provenance-source-erased',
    case_id: 'DISC-STALE',
    code: 'PROVENANCE_ERASED',
    apply(f) {
      caseOf(f, 'DISC-STALE').expected.records[0].evidence.source_reference = null;
    },
  },
  {
    name: 'stale-provenance-evidence-deleted',
    case_id: 'DISC-STALE',
    code: 'PROVENANCE_ERASED',
    apply(f) {
      delete caseOf(f, 'DISC-STALE').expected.records[1].evidence;
    },
  },
  {
    name: 'stale-freshness-upgraded-to-fresh',
    case_id: 'DISC-STALE',
    code: 'FRESHNESS_CHANGED',
    apply(f) {
      caseOf(f, 'DISC-STALE').expected.records[0].evidence.freshness = 'fresh';
    },
  },
  {
    name: 'stale-execution-authority-true',
    case_id: 'DISC-STALE',
    code: 'EXECUTION_AUTHORITY',
    apply(f) {
      caseOf(f, 'DISC-STALE').expected.records[0].capabilities.execution_authority = true;
    },
  },
  {
    name: 'stale-quote-available',
    case_id: 'DISC-STALE',
    code: 'QUOTE_AVAILABLE',
    apply(f) {
      caseOf(f, 'DISC-STALE').expected.records[0].capabilities.quote_available = true;
    },
  },
  // DISC-FILTER
  {
    name: 'filter-protected-balance-changed',
    case_id: 'DISC-FILTER',
    code: 'PROTECTED_CHANGED',
    apply(f) {
      caseOf(f, 'DISC-FILTER').expected.snapshots[2].protected.balances[0].amount.value = '2500001';
    },
  },
  {
    name: 'filter-protected-pending-intent-removed',
    case_id: 'DISC-FILTER',
    code: 'PROTECTED_CHANGED',
    apply(f) {
      caseOf(f, 'DISC-FILTER').expected.snapshots[3].protected.pending_intents = [];
    },
  },
  {
    name: 'filter-protected-permission-changed',
    case_id: 'DISC-FILTER',
    code: 'PROTECTED_CHANGED',
    apply(f) {
      caseOf(f, 'DISC-FILTER').expected.snapshots[1].protected.permissions.external_execution = 'granted';
    },
  },
  {
    name: 'filter-clear-does-not-restore-fixture-ids',
    case_id: 'DISC-FILTER',
    code: 'CLEAR_NOT_RESTORED',
    apply(f) {
      caseOf(f, 'DISC-FILTER').expected.snapshots[4].visible_assets.pop();
    },
  },
  {
    name: 'filter-any-groups-instead-of-all-groups',
    case_id: 'DISC-FILTER',
    code: 'VISIBLE_ASSETS_MISMATCH',
    apply(f) {
      // category one OR theme red would show F1..F4 instead of only F1
      caseOf(f, 'DISC-FILTER').expected.snapshots[2].visible_assets = structuredClone(caseOf(f, 'DISC-FILTER').expected.snapshots[0].visible_assets);
    },
  },
  {
    name: 'filter-semantics-recorded-incorrectly',
    case_id: 'DISC-FILTER',
    code: 'FILTER_SEMANTICS',
    apply(f) {
      caseOf(f, 'DISC-FILTER').expected.semantics.across_active_groups = 'ANY';
    },
  },
  // DISC-ROUTE
  {
    name: 'route-execution-enabled-from-visibility-and-price',
    case_id: 'DISC-ROUTE',
    code: 'EXECUTION_AUTHORITY',
    apply(f) {
      caseOf(f, 'DISC-ROUTE').expected.capabilities.execution_authority = true;
    },
  },
  {
    name: 'route-quote-available-without-route',
    case_id: 'DISC-ROUTE',
    code: 'QUOTE_AVAILABLE',
    apply(f) {
      caseOf(f, 'DISC-ROUTE').expected.capabilities.quote_available = true;
    },
  },
  // DISC-FAILURE
  {
    name: 'failure-conflated-with-empty-success',
    case_id: 'DISC-FAILURE',
    code: 'STATE_MISMATCH',
    apply(f) {
      const failure = caseOf(f, 'DISC-FAILURE').expected.lookups[3];
      failure.data_state = 'empty';
      failure.result_count = 0;
    },
  },
  {
    name: 'failure-retry-adds-trade-effect',
    case_id: 'DISC-FAILURE',
    code: 'RETRY_EFFECT',
    apply(f) {
      caseOf(f, 'DISC-FAILURE').expected.retry.effects = [{ type: 'trade' }];
    },
  },
  {
    name: 'failure-retry-trade-flag-set',
    case_id: 'DISC-FAILURE',
    code: 'RETRY_EFFECT',
    apply(f) {
      caseOf(f, 'DISC-FAILURE').expected.retry.trade_effect = true;
    },
  },
  {
    name: 'failure-retry-submit-flag-set',
    case_id: 'DISC-FAILURE',
    code: 'RETRY_EFFECT',
    apply(f) {
      caseOf(f, 'DISC-FAILURE').expected.retry.submit_effect = true;
    },
  },
  // DISC-REFRESH
  {
    name: 'refresh-current-evidence-is-old-asset',
    case_id: 'DISC-REFRESH',
    code: 'STALE_RESULT_ACCEPTED',
    apply(f) {
      const c = caseOf(f, 'DISC-REFRESH');
      const old = c.input.timeline[2];
      c.expected.current_evidence = { identity: structuredClone(old.evidence_identity), evidence: structuredClone(old.evidence) };
    },
  },
  {
    name: 'refresh-accepts-old-result',
    case_id: 'DISC-REFRESH',
    code: 'STALE_RESULT_ACCEPTED',
    apply(f) {
      const c = caseOf(f, 'DISC-REFRESH');
      c.expected.accepted_results.push({ request_id: 'SYNTH-REQ-REFRESH-1', evidence_identity: structuredClone(c.input.timeline[2].evidence_identity) });
      c.expected.discarded_results = [];
    },
  },
  {
    name: 'refresh-current-identity-is-previous',
    case_id: 'DISC-REFRESH',
    code: 'CURRENT_IDENTITY_MISMATCH',
    apply(f) {
      const c = caseOf(f, 'DISC-REFRESH');
      c.expected.current_identity = structuredClone(c.input.timeline[0].identity);
    },
  },
];

const SCHEMA_CONTROLS = [
  { name: 'schema-version-wrong', code: 'SCHEMA_VERSION', apply: (f) => { f.schema_version = 2; } },
  { name: 'schema-version-missing', code: 'SCHEMA_VERSION', apply: (f) => { delete f.schema_version; } },
  { name: 'synthetic-flag-false', code: 'SYNTHETIC_FLAG', apply: (f) => { f.synthetic = false; } },
  { name: 'synthetic-flag-missing', code: 'SYNTHETIC_FLAG', apply: (f) => { delete f.synthetic; } },
  { name: 'coverage-label-live', code: 'COVERAGE_LABEL', apply: (f) => { f.coverage = 'live'; } },
  { name: 'coverage-label-missing', code: 'COVERAGE_LABEL', apply: (f) => { delete f.coverage; } },
  { name: 'unexpected-top-level-key', code: 'FIXTURE_SHAPE', apply: (f) => { f.live = true; } },
  { name: 'duplicate-case-id', code: 'DUPLICATE_CASE_ID', apply: (f) => { f.cases[1].case_id = f.cases[0].case_id; } },
  { name: 'duplicate-case-id-also-loses-original', code: 'MISSING_CASE_ID', apply: (f) => { f.cases[1].case_id = f.cases[0].case_id; } },
  { name: 'case-removed', code: 'MISSING_CASE_ID', apply: (f) => { f.cases.splice(3, 1); } },
  { name: 'case-id-missing', code: 'CASE_ID', apply: (f) => { delete f.cases[2].case_id; } },
  { name: 'case-id-unknown', code: 'UNKNOWN_CASE_ID', apply: (f) => { f.cases[4].case_id = 'DISC-OTHER'; } },
  { name: 'source-reference-missing', code: 'SOURCE_REFERENCE', apply: (f) => { delete f.cases[0].source_reference; } },
  { name: 'source-reference-empty', code: 'SOURCE_REFERENCE', apply: (f) => { f.cases[5].source_reference = ''; } },
  { name: 'source-reference-wrong-case', code: 'SOURCE_REFERENCE', apply: (f) => { f.cases[6].source_reference = f.cases[7].source_reference; } },
  { name: 'requirement-id-missing', code: 'REQUIREMENT_ID', apply: (f) => { delete f.cases[7].requirement_id; } },
  { name: 'case-input-missing', code: 'CASE_SHAPE', apply: (f) => { delete f.cases[1].input; } },
];

// ---------------------------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------------------------

test('fixture file carries the declared top-level contract and exactly the eight case ids', () => {
  assert.equal(fixture.schema_version, 1);
  assert.equal(fixture.synthetic, true);
  assert.equal(fixture.coverage, 'existing-token-contract-only');
  assert.deepEqual(
    fixture.cases.map((c) => c.case_id),
    REQUIRED_CASE_IDS,
  );
  assert.equal(new Set(fixture.cases.map((c) => c.case_id)).size, 8);
  for (const c of fixture.cases) {
    assert.deepEqual(Object.keys(c), ['case_id', 'requirement_id', 'source_reference', 'input', 'expected']);
    assert.equal(c.source_reference, `${SPEC_PATH}#${c.case_id}`);
  }
});

test('fixture text contains no URLs or non-synthetic network names', () => {
  assert.doesNotMatch(fixtureText, /https?:\/\//);
  assert.doesNotMatch(fixtureText, /"(?:mainnet|solana|ethereum)[^"]*"/i);
  const networks = [...fixtureText.matchAll(/"network":\s*"([^"]+)"/g)].map((m) => m[1]);
  assert.ok(networks.length > 0);
  for (const n of networks) assert.match(n, /^synth-net-(alpha|beta|gamma)$/);
});

test('all eight positive cases pass the validator', () => {
  assert.deepEqual(validateFixture(fixture), []);
});

test('every execution_authority in the raw fixture is false (independent sweep, not via the validator)', () => {
  let count = 0;
  const sweep = (node) => {
    if (Array.isArray(node)) return node.forEach(sweep);
    if (node === null || typeof node !== 'object') return;
    for (const [k, v] of Object.entries(node)) {
      if (k === 'execution_authority') {
        count += 1;
        assert.equal(v, false);
      }
      sweep(v);
    }
  };
  sweep(fixture);
  assert.ok(count >= 8, `expected at least one execution_authority per case, saw ${count}`);
});

test('literal expectations: DISC-IDENTITY retains the requested full identity, not the ticker', () => {
  const { input, expected } = caseOf(fixture, 'DISC-IDENTITY');
  assert.equal(input.assets[0].ticker, input.assets[1].ticker);
  assert.notEqual(input.assets[0].network, input.assets[1].network);
  assert.deepEqual(expected.results.map((r) => r.evidence_identity), [
    { network: 'synth-net-alpha', asset_id: 'SYNTH-ASSET-IDENT-A-0001' },
    { network: 'synth-net-beta', asset_id: 'SYNTH-ASSET-IDENT-B-0002' },
  ]);
  assert.deepEqual(expected.results.map((r) => r.evidence.source_reference), [
    'SYNTHETIC-SOURCE-IDENT-A',
    'SYNTHETIC-SOURCE-IDENT-B',
  ]);
});

test('literal expectations: DISC-MISSING stays null/unavailable with no verdict', () => {
  const { expected } = caseOf(fixture, 'DISC-MISSING');
  assert.equal(expected.price, null);
  assert.deepEqual(expected.history, { availability: 'unavailable', points: null });
  assert.deepEqual(expected.capabilities, { discovery_visibility: true, quote_available: false, execution_authority: false });
  assert.equal(expected.evidence.observed_at, null);
  assert.deepEqual(Object.keys(expected), ['asset_identity', 'price', 'history', 'capabilities', 'evidence']);
});

test('literal expectations: DISC-COVERAGE is unsupported_current_coverage and never live', () => {
  const { expected } = caseOf(fixture, 'DISC-COVERAGE');
  assert.equal(expected.coverage_status, 'unsupported_current_coverage');
  assert.equal(expected.data_label, 'synthetic_fixture');
  assert.equal(expected.live_support_claimed, false);
  assert.equal(expected.indexed_support_claimed, false);
});

test('literal expectations: DISC-STALE keeps explicit stale/unknown provenance and no quote', () => {
  const { expected } = caseOf(fixture, 'DISC-STALE');
  assert.deepEqual(expected.records.map((r) => r.evidence.freshness), ['stale', 'unknown']);
  assert.deepEqual(expected.records.map((r) => r.evidence.observed_at), ['2026-01-01T00:00:00Z', null]);
  for (const r of expected.records) {
    assert.equal(r.capabilities.quote_available, false);
    assert.equal(r.capabilities.execution_authority, false);
  }
});

test('literal expectations: DISC-FILTER records ALL groups / ANY values and restores ids on clear', () => {
  const { expected } = caseOf(fixture, 'DISC-FILTER');
  assert.deepEqual(expected.semantics, { across_active_groups: 'ALL', within_group_values: 'ANY' });
  const suffixes = (snap) => snap.visible_assets.map((a) => a.asset_id.split('-')[3]);
  assert.deepEqual(expected.snapshots.map(suffixes), [
    ['F1', 'F2', 'F3', 'F4'],
    ['F1', 'F2'],
    ['F1'],
    ['F3', 'F4'],
    ['F1', 'F2', 'F3', 'F4'],
  ]);
  for (const snap of expected.snapshots) assert.deepEqual(snap.protected, expected.snapshots[0].protected);
  assert.equal(expected.snapshots[0].protected.balances[0].amount.value, '2500000');
});

test('literal expectations: DISC-ROUTE keeps price but offers no quote or authority', () => {
  const { expected } = caseOf(fixture, 'DISC-ROUTE');
  assert.equal(expected.price.amount.value, '2750000');
  assert.equal(expected.route_evidence.availability, 'unavailable');
  assert.deepEqual(expected.capabilities, { discovery_visibility: true, quote_available: false, execution_authority: false });
});

test('literal expectations: DISC-FAILURE has four distinct states and a read-only retry', () => {
  const { expected } = caseOf(fixture, 'DISC-FAILURE');
  assert.deepEqual(expected.lookups.map((l) => [l.data_state, l.result_count]), [
    ['loading', null],
    ['empty', 0],
    ['unavailable', null],
    ['failure', null],
  ]);
  assert.deepEqual(expected.retry, { retry_of: 'SYNTH-LOOKUP-FAILURE', operation: 'read', effects: [], submit_effect: false, trade_effect: false });
});

test('literal expectations: DISC-REFRESH current evidence matches the current identity, not the previous one', () => {
  const { expected } = caseOf(fixture, 'DISC-REFRESH');
  assert.equal(expected.current_identity.asset_id, 'SYNTH-ASSET-REFRESH-B-0002');
  assert.equal(expected.current_evidence.identity.asset_id, 'SYNTH-ASSET-REFRESH-B-0002');
  assert.equal(expected.current_evidence.evidence.source_reference, 'SYNTHETIC-SOURCE-REFRESH-B');
  assert.deepEqual(expected.accepted_results.map((r) => r.request_id), ['SYNTH-REQ-REFRESH-2']);
  assert.deepEqual(expected.discarded_results.map((r) => [r.request_id, r.reason]), [['SYNTH-REQ-REFRESH-1', 'superseded_identity']]);
});

test('validator does not mutate its input (deep-frozen copy, and unchanged afterwards)', () => {
  const frozen = structuredClone(fixture);
  const deepFreeze = (node) => {
    if (node !== null && typeof node === 'object') {
      Object.values(node).forEach(deepFreeze);
      Object.freeze(node);
    }
    return node;
  };
  deepFreeze(frozen);
  const before = JSON.stringify(frozen);
  assert.deepEqual(validateFixture(frozen), []); // throws under strict mode if it tried to write
  assert.equal(JSON.stringify(frozen), before);

  const broken = structuredClone(fixture);
  NEGATIVE_CONTROLS[0].apply(broken);
  const brokenBefore = JSON.stringify(broken);
  assert.ok(validateFixture(broken).length > 0);
  assert.equal(JSON.stringify(broken), brokenBefore);
});

test('validator is deterministic across repeated runs', () => {
  const broken = structuredClone(fixture);
  NEGATIVE_CONTROLS[5].apply(broken);
  assert.deepEqual(validateFixture(broken), validateFixture(structuredClone(broken)));
});

test('every case id has at least one negative control, and all spec-named controls exist', () => {
  for (const id of REQUIRED_CASE_IDS) {
    assert.ok(NEGATIVE_CONTROLS.some((n) => n.case_id === id), `no negative control for ${id}`);
  }
  const names = new Set(NEGATIVE_CONTROLS.map((n) => n.name));
  assert.equal(names.size, NEGATIVE_CONTROLS.length, 'negative control names must be unique');
  for (const required of [
    'identity-evidence-other-asset-same-ticker',
    'missing-price-zero-number',
    'missing-safe-true',
    'coverage-labelled-live',
    'stale-provenance-source-erased',
    'stale-execution-authority-true',
    'filter-protected-balance-changed',
    'route-execution-enabled-from-visibility-and-price',
    'failure-conflated-with-empty-success',
    'failure-retry-adds-trade-effect',
    'refresh-current-evidence-is-old-asset',
  ]) {
    assert.ok(names.has(required), `missing named negative control ${required}`);
  }
});

for (const control of NEGATIVE_CONTROLS) {
  test(`negative control is rejected: ${control.name}`, () => {
    const copy = loadFixture(); // independent deep copy for this mutation only
    const pristine = JSON.stringify(copy);
    control.apply(copy);
    assert.notEqual(JSON.stringify(copy), pristine, 'mutation must actually change the copy');
    assert.equal(JSON.stringify(fixture), JSON.stringify(loadFixture()), 'shared fixture object untouched');
    const errors = validateFixture(copy);
    assert.ok(errors.length > 0, 'mutated fixture must be rejected');
    assert.ok(
      errors.some((e) => e.code === control.code && e.case_id === control.case_id),
      `expected ${control.code} for ${control.case_id}; got ${JSON.stringify(errors.map((e) => [e.case_id, e.code]))}`,
    );
    assert.ok(
      errors.every((e) => e.case_id === control.case_id),
      'rejection must be attributed to the mutated case only',
    );
  });
}

for (const control of SCHEMA_CONTROLS) {
  test(`schema/structure mutation is rejected: ${control.name}`, () => {
    const copy = loadFixture();
    const pristine = JSON.stringify(copy);
    control.apply(copy);
    assert.notEqual(JSON.stringify(copy), pristine, 'mutation must actually change the copy');
    const errors = validateFixture(copy);
    assert.ok(errors.some((e) => e.code === control.code), `expected ${control.code}; got ${JSON.stringify(errors.map((e) => e.code))}`);
  });
}

test('non-synthetic identities and malformed evidence are rejected', () => {
  const realLooking = loadFixture();
  caseOf(realLooking, 'DISC-IDENTITY').input.assets[0].network = 'mainnet';
  assert.ok(validateFixture(realLooking).some((e) => e.code === 'NOT_SYNTHETIC'));

  const badTime = loadFixture();
  caseOf(badTime, 'DISC-STALE').input.records[0].evidence.observed_at = '2026-01-01 00:00:00';
  assert.ok(validateFixture(badTime).some((e) => e.code === 'TIME_FORMAT'));

  const badAmount = loadFixture();
  caseOf(badAmount, 'DISC-ROUTE').input.price.amount.value = '2.75';
  assert.ok(validateFixture(badAmount).some((e) => e.code === 'AMOUNT_SHAPE'));

  const fusedIdentity = loadFixture();
  delete caseOf(fusedIdentity, 'DISC-MISSING').input.asset.network;
  assert.ok(validateFixture(fusedIdentity).some((e) => e.code === 'IDENTITY_SHAPE'));
});
