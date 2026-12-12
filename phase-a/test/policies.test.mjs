import test from 'node:test';
import assert from 'node:assert/strict';
import { policy } from '../public/runtime/policies.js';
test('pre-149 community route retains reviewed minima separately from subscription and trading', () => {
  assert.equal(policy.community.length,6);
  const gold=policy.community.find(x=>x.working_name==='Gold');
  assert.deepEqual(gold,{working_name:'Gold',total:600,reviewed:100,posts:12,replies:100,chat:300,groups:2});
  assert.equal(policy.community.find(x=>x.working_name==='Diamond').reviewed,1000);
  assert(!('subscription' in gold)); assert(!('moderator' in gold));
});
test('original source flags stay historical while current capsule records later provisional approval', () => {
  assert.equal(policy.achievements.selected,false);
  assert.match(policy.status,/Approved provisional/);
  assert.equal(policy.achievements.live_and_paper_separate,true);
  assert.equal(policy.achievements.activity_points,0);
  assert.equal(policy.achievements.no_inactivity_decay,true);
});
test('seven exact strategy defaults remain distinct; budgets are not fee schedules or new authority', () => {
  assert.equal(policy.mandates.templates.length,7);
  assert.equal(policy.mandates.templates.find(x=>x.template==='Explore New Launches').max_entry_pct,0.5);
  assert.equal(policy.mandates.shared.automatic_renewal,false);
  assert.equal(policy.execution.urgent_exit.enabled_by_default,false);
  assert.equal(policy.execution.leverage.includes('no universal multiple'),true);
});
test('privacy is a first-class inherited policy, with unselected financial duration kept open', () => {
  assert.equal(policy.privacy.active_deletion_days_max,7);
  assert.equal(policy.privacy.backup_residual_days_max,30);
  assert.equal(policy.privacy.default_AI_history_days,90);
  assert.match(policy.privacy.financial_record_duration,/unselected/);
});
