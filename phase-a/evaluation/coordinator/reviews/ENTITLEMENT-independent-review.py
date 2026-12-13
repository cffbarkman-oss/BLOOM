"""Independent finite receipt attacks; no Node/vendor/network execution."""
import copy,hashlib,json,pathlib,random,sys,unittest
from fractions import Fraction
sys.path.insert(0,'phase-a/launchpad/entitlement')
from model import ReceiptBook,entitlement_fit,fee_asset,preview,rational_carry
Q={'chain':'mock-solana','mint':'mock-quote','program':'mock-spl','decimals':6}
B={**Q,'mint':'mock-base','program':'mock-token2022'}
def row(identifier,**fields):return {'synthetic':True,'batch':'mock-independent','asset':copy.deepcopy(Q),'mode':'practice','fee_context':'QUOTE_INPUT','receipt_id':'mock-'+identifier,**fields}
def fund(identifier='fund',amount='295',outcome='settled',event='mock-earned',kind='earned_fee'):return row(identifier,funding_kind=kind,event_key=event,amount=amount,outcome=outcome)
def native(identifier='native',amount='12',outcome='settled'):return row(identifier,funding_kind='native_creator_earned_fee',recipient='mock-creator',amount=amount,outcome=outcome)
def result(identifier,key,recipient,paid,outcome,conclusive=False):return row(identifier,claim_id=key,recipient=recipient,cumulative_paid=str(paid),outcome=outcome,remainder_conclusive_nonexecution=conclusive)
def book():return ReceiptBook('mock-independent',Q,'practice',{'mock-creator':'40','mock-support':'110','mock-cashback':'150'},restricted_residual='7',native_creator_required='12')
def invariant(b):
 assert all(0<=b.paid[k]+b.external_paid[k]<=b.owed[k] for k in b.owed)
 reserved=sum(a['requested']-a['paid'] for a in b.attempts.values() if not a['closed'])
 assert all(0<=a['paid']<=a['requested'] for a in b.attempts.values())
 assert sum(b.paid.values())+reserved<=max(0,b.funded-b.restricted)
 s=b.summary();assert s['paid']+s['owed_remaining']==s['accrued_owed'];assert s['paid']<=s['actual_supplied_settled_funding'];assert s['claimable_now_global_cap']<=b.available()
 assert b.available()==max(0,b.funded-sum(b.paid.values())-b.restricted-reserved)
def denied_atomic(test,b,fn):
 before=copy.deepcopy(vars(b))
 with test.assertRaises((ValueError,KeyError)):fn()
 test.assertEqual(vars(b),before);invariant(b)
class IndependentEntitlementTests(unittest.TestCase):
 def test_native_fail_unknown_settle_gate_and_single_topup(self):
  b=book();b.fund(fund());denied_atomic(self,b,lambda:b.request('mock-c','mock-creator','28'))
  for outcome in ['unknown','failed_nonexecution']:
   b.native_creator_receipt(native(outcome,outcome=outcome,amount='0'));denied_atomic(self,b,lambda:b.request('mock-c','mock-creator','28'))
  for amount in ['11','13','40']:
   denied_atomic(self,b,lambda x=amount:b.native_creator_receipt(native('wrong'+x,amount=x)))
  n=native();b.native_creator_receipt(n);before=copy.deepcopy(vars(b));self.assertEqual(b.native_creator_receipt(n),'replay');self.assertEqual(vars(b),before)
  denied_atomic(self,b,lambda:b.native_creator_receipt(native('duplicate-economic-native')))
  b.request('mock-c','mock-creator','28');b.resolve(result('creator-paid','mock-c','mock-creator',28,'settled'));self.assertEqual(b.paid['mock-creator']+b.external_paid['mock-creator'],40)
  denied_atomic(self,b,lambda:b.request('mock-over','mock-creator','1'));invariant(b)
 def test_scope_mutations_at_all_three_receipt_entrypoints(self):
  variants=[('asset.chain','mock-other'),('asset.mint','mock-other'),('asset.program','mock-other'),('asset.decimals',9),('asset.decimals',True),('mode','demo'),('batch','mock-other'),('fee_context','BASE_OUTPUT'),('fee_context','QUOTE_OUTPUT'),('synthetic',False)]
  for field,value in variants:
   for method in ['fund','native_creator_receipt','resolve']:
    b=book();b.fund(fund());b.native_creator_receipt(native());b.request('mock-k','mock-support','10')
    r=fund('bad',event='mock-other') if method=='fund' else native('bad',amount='0',outcome='unknown') if method=='native_creator_receipt' else result('bad','mock-k','mock-support',10,'settled')
    if field.startswith('asset.'):r['asset'][field.split('.')[1]]=value
    else:r[field]=value
    denied_atomic(self,b,lambda:getattr(b,method)(r))
 def test_partial_unknown_then_conclusive_retry_keeps_every_delta_once(self):
  b=book();b.fund(fund());b.request('mock-k','mock-cashback','100');b.resolve(result('partial','mock-k','mock-cashback',30,'partial'))
  self.assertEqual(b.available(),188);denied_atomic(self,b,lambda:b.request('mock-retry','mock-cashback','70'))
  denied_atomic(self,b,lambda:b.resolve(result('regress','mock-k','mock-cashback',29,'partial')))
  denied_atomic(self,b,lambda:b.resolve(result('invent-unknown','mock-k','mock-cashback',31,'unknown')))
  denied_atomic(self,b,lambda:b.resolve(result('erase','mock-k','mock-cashback',30,'failed_nonexecution')))
  b.resolve(result('unknown','mock-k','mock-cashback',30,'unknown'));b.resolve(result('conclusive','mock-k','mock-cashback',30,'partial',True));self.assertEqual(b.available(),258)
  b.request('mock-retry','mock-cashback','120');paid=result('final','mock-retry','mock-cashback',120,'settled');b.resolve(paid);before=copy.deepcopy(vars(b));b.resolve(paid);self.assertEqual(vars(b),before);self.assertEqual(b.paid['mock-cashback'],150)
  denied_atomic(self,b,lambda:b.resolve(result('late-old','mock-k','mock-cashback',100,'settled')));denied_atomic(self,b,lambda:b.request('mock-over','mock-cashback','1'));invariant(b)
 def test_unknown_funding_duplicate_event_and_reserved_cap(self):
  b=book();b.fund(fund('unknown',outcome='unknown'));self.assertEqual(b.available(),0);denied_atomic(self,b,lambda:b.request('mock-k','mock-support','1'))
  f=fund();b.fund(f);b.fund(f);self.assertEqual(b.funded,295)
  for outcome in ['settled','unknown','failed_nonexecution']:denied_atomic(self,b,lambda x=outcome:b.fund(fund('new'+x,outcome=x)))
  for kind in ['lp_principal','customer_deposit','operator_subsidy','protected_reserve']:denied_atomic(self,b,lambda x=kind:b.fund(fund('wrongkind',event='mock-other',kind=x)))
  b.request('mock-a','mock-support','110');b.request('mock-b','mock-cashback','150');self.assertEqual(b.available(),28);denied_atomic(self,b,lambda:b.request('mock-c','mock-cashback','1'));invariant(b)
 def test_receipt_collision_changed_replay_and_source_input_mutability(self):
  b=book();f=fund();b.fund(f);changed=copy.deepcopy(f);changed['event_key']='mock-other';denied_atomic(self,b,lambda:b.fund(changed));changed=copy.deepcopy(f);changed['amount']='296';denied_atomic(self,b,lambda:b.fund(changed))
  f['amount']='999';self.assertEqual(b.funded,295);b.request('mock-a','mock-support','10');r=result('claim','mock-a','mock-support',10,'settled');b.resolve(r)
  changed=copy.deepcopy(r);changed['cumulative_paid']='9';denied_atomic(self,b,lambda:b.resolve(changed));denied_atomic(self,b,lambda:b.request('mock-a','mock-support','11'));invariant(b)
 def test_rounding_and_no_implicit_conversion_or_carry_payment(self):
  fixtures=json.loads(pathlib.Path('phase-a/launchpad/entitlement/FEE-PREVIEW-FIXTURES.json').read_text())['fixtures']
  for r in fixtures:
   amount=int(r['input']['grossUnits']);fit=entitlement_fit(str(amount),creator_percentage=0);ceil=(amount*68+9999)//10000;floor=sum(amount*rate//10000 for rate in [60,3,5]);self.assertEqual(int(r['preview']['totalFeeUnits']),floor);self.assertEqual(fit['native']['total_fee'],ceil);self.assertEqual(fit['unallocated_restricted_residual'],ceil-floor)
   self.assertEqual(sum(fit['accrued'].values()),floor-fit['native']['protocol']);self.assertEqual(fit['partner_available_after_restricted_residual'],floor-fit['native']['protocol'])
  self.assertFalse(fee_asset('buy','OutputToken',B,Q)['funds_quote_entitlements_without_conversion']);self.assertFalse(entitlement_fit(fee_asset_matches=False)['fit']);self.assertFalse(entitlement_fit(creator_percentage=6)['fit']);self.assertEqual(entitlement_fit()['creator_topup'],28000)
  self.assertEqual(rational_carry(['1']*10000)['whole_atomic_units_if_policy_qualified'],3);b=ReceiptBook('mock-independent',Q,'practice',{'mock-creator':'0'});b.fund(fund());denied_atomic(self,b,lambda:b.request('mock-carry','mock-creator','3'))
 def test_deterministic_adversarial_sequences_conserve_funding_and_liabilities(self):
  rng=random.Random(260026);rejected=accepted=0
  for trial in range(40):
   b=book();b.fund(fund());b.native_creator_receipt(native());ids=[]
   for step in range(100):
    before=copy.deepcopy(vars(b));receipt_id='r'+str(trial)+'-'+str(step)
    try:
     if not ids or rng.randrange(3)==0:
      key='mock-k'+str(step);who=rng.choice(list(b.owed));b.request(key,who,str(rng.randrange(1,180)));ids.append(key)
     else:
      key=rng.choice(ids);a=b.attempts[key];who=a['recipient'];outcome=rng.choice(['partial','unknown','settled','failed_nonexecution']);value=rng.randrange(a['requested']+2);b.resolve(result(receipt_id,key,who,value,outcome,bool(rng.randrange(2))))
     accepted+=1
    except ValueError:
     rejected+=1;self.assertEqual(vars(b),before)
    invariant(b)
  self.assertGreater(accepted,100);self.assertGreater(rejected,100);print(json.dumps({'adversarial_operations':4000,'accepted':accepted,'rejected_without_mutation':rejected}))
if __name__=='__main__':unittest.main(verbosity=2)
