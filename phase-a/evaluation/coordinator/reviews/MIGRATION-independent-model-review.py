import sys,hashlib,pathlib,json,random,math
from fractions import Fraction
sys.path.insert(0,'phase-a/launchpad/qualification')
import integer_model as m
rng=random.Random(20261025)
# A different derivation: binary search the monotone rational ceiling net function.
checks=0
for rate in [0,1,20,9999]:
 for target in [0,1,2,499,500,501,25_000_000_000,200_000_000_000_000]+[rng.randrange(1,10**12) for _ in range(80)]:
  ref=lambda g:math.ceil(Fraction(g*(10000-rate),10000))
  lo,hi=0,math.ceil(Fraction(target*10000,10000-rate))
  while lo<hi:
   mid=(lo+hi)//2
   if ref(mid)>=target:hi=mid
   else:lo=mid+1
  if lo>m.U64:
   try:m.minimum_gross(target,rate)
   except ValueError:pass
   else:raise AssertionError('u64 overflow accepted')
  else:assert m.minimum_gross(target,rate)==lo
  checks+=1
for _ in range(3000):
 base,quote=rng.randrange(1,10**15),rng.randrange(1,10**15);kept_b,kept_q=rng.randrange(1,base+1),rng.randrange(1,quote+1)
 try:r=m.compounding_transfer_adjust(base,quote,kept_b,kept_q)
 except ValueError:
  assert Fraction(quote*kept_b,base)<1
  continue
 assert 0<r['base_deposit']<=kept_b and 0<r['quote_deposit']<=kept_q
 assert r['base_deposit']+r['base_surplus']==kept_b and r['quote_deposit']+r['quote_surplus']==kept_q
 assert Fraction(r['quote_deposit'],r['base_deposit'])<=Fraction(quote,base)
for _ in range(3000):
 amount=rng.randrange(0,2**64);creator=rng.randrange(101);host=bool(rng.randrange(2));r=m.trading_fee(amount,creator_percentage=creator,has_native_host=host)
 fee=math.ceil(Fraction(amount*68,10000));protocol=math.floor(Fraction(fee,5));nativehost=math.floor(Fraction(protocol,5)) if host else 0;nativecreator=math.floor(Fraction((fee-protocol)*creator,100))
 assert r==dict(amount_excluding_fee=amount-fee,total_fee=fee,protocol=protocol-nativehost,native_host=nativehost,native_creator=nativecreator,partner=fee-protocol-nativecreator)
for x in [0,1,99,100,101,1001,2**128-1]+[rng.randrange(2**128) for _ in range(1000)]:
 r=m.candidate_a_distribution(x);assert sum(r.values())==x;assert r['creator_unlocked_residual']==int(x%100!=0)
r=m.report();assert r['approved_net_target_recalibration']['net_result']['base_net']==200_000_000_000_000;assert r['approved_net_target_recalibration']['net_result']['quote_net']==25_000_000_000
print(json.dumps({'independent_minimum_gross_binary_search_cases':checks,'transfer_price_and_conservation_cases':3000,'rational_trading_split_cases':3000,'liquidity_residual_cases':1007,'status':'PASS'}))
# Retained source config.rs clamps zero-period cliff_duration to at least1.
source=(pathlib.Path('phase-a/launchpad/qualification/source-excerpts/programs/dynamic-bonding-curve/src/state/config.rs/706-804.txt').read_text());assert 'cliff_duration_from_migration_time.max(1)' in source
source_zero_cliff=math.floor(Fraction(math.floor(Fraction((2**128-1)*11,100))*10000,2**128-1));print(json.dumps({'zero_cliff_elapsed0_model':m.cliff_locked_bps(11,0,0),'retained_source_expected':source_zero_cliff,'published25h_results_affected':False}))
