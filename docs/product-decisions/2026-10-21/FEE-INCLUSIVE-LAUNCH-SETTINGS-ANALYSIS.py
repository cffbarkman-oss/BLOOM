from decimal import Decimal as D, getcontext
from pathlib import Path
import json
getcontext().prec=50
# Offline planning arithmetic only: no network, wallet, provider SDK or application execution.
out=Path(__file__).resolve().parent
S=D('1000000000'); B=D('200000000'); Q=D('25000'); f=D('.0068'); m=D('.002')
def near(a,b): assert abs(a-b)<D('1e-25'),(a,b)
def curve(m):
 bg=B/(1-m); a=S-bg; g=Q/(1-m)
 x=a*a/(a-bg); y=g*bg/(a-bg); k=x*y
 p0=y/x; p1=k/(x-a)**2
 near(k/(x-a)-y,g); near(p1,Q/B); near(a+bg,S)
 near(bg*(1-m),B); near(g*(1-m),Q)
 gross=g/(1-f); near(gross*(1-f),g)
 # Buy, then immediately sell the same tokens, without other trades or rounding.
 buy=D('1000'); net=buy*(1-f); tokens=x-k/(y+net)
 quote_before_sell=y+net
 quote_out=quote_before_sell-k/(x-tokens+tokens)
 near(quote_out,net)
 sell_received=quote_out*(1-f)
 cashback=D('.25')*D('.006')*(buy+quote_out)
 assert sell_received+cashback<buy
 return dict(migration_rate=m,supply=S,curve_sale=a,gross_pool_tokens=bg,net_pool_tokens=B,gross_quote_reserve=g,net_quote_pool=Q,virtual_tokens=x,virtual_quote=y,initial_price=p0,terminal_price=p1,price_multiple=p1/p0,gross_monotonic_buy_input=gross,monotonic_buy_fees=gross-g,base_migration_fee=bg-B,quote_migration_fee=g-Q,roundtrip_gross_buy=buy,roundtrip_received=sell_received,roundtrip_cashback=cashback,roundtrip_loss_after_cashback=buy-sell_received-cashback)
rows=[]
for service in [D('.004'),D('.006'),D('.008')]:
 for cb in [D('.05'),D('.10'),D('.15'),D('.20'),D('.25')]:
  for provider_mode in ['none','20pct_service','20pct_curve_total']:
   for referral in [D('.15'),D('.20')]:
    n=D('1000'); sf=n*service; creator=n*D('.0003'); support=n*D('.0005'); total=sf+creator+support
    cost={'none':D(0),'20pct_service':sf*D('.20'),'20pct_curve_total':total*D('.20')}[provider_mode]
    cashback=sf*cb; referral_paid=(sf-cashback-cost)*referral
    retained=sf-cashback-cost-referral_paid
    near(total,cost+creator+support+cashback+referral_paid+retained)
    assert retained>0
    rows.append(dict(service_rate=service,cashback_rate=cb,provider_mode=provider_mode,referral_rate=referral,fee_base=n,total_fee=total,provider=cost,creator=creator,support=support,cashback=cashback,referral=referral_paid,bloom_before_operations=retained))
calc={'status':'Analytical proposal only; no deployed-program execution, integer-rounding verification, provider qualification or price approval','date':'2026-10-23','basis':'Fees on gross quote input for buys and pre-fee quote output for sells; no transfer fees/dynamic fees/additional migration fee; proportional 0.2% migration stress case','formulas':{'gross_quote':'Q/(1-m)','gross_base':'B/(1-m)','curve_sale':'S-gross_base','virtual_base':'A*A/(A-gross_base)','virtual_quote':'gross_quote*gross_base/(A-gross_base)','gross_buy_input':'gross_quote/(1-f)','retention':'(service-cashback-provider)*(1-referral_rate)'},'curves':[curve(D(0)),curve(m)],'fee_cases':rows,'checks':{'fee_conservation_cases':len(rows),'supply_conservation':'PASS','migration_price_continuity':'PASS','net_reserves':'PASS','immediate_roundtrip_no_profit_after_cashback':'PASS'},'illustrations':{'gross_input_1000_net_curve':D(1000)*(1-f),'net_curve_1000_gross_input':D(1000)/(1-f),'naive_net_quote':Q*(1-m),'naive_net_base':B*(1-m),'net_notional_fee_equivalent_input_rate':f/(1+f),'pool_net_quote_impact_1000_pct':D(1000)/Q*100}}
(out/'FEE-INCLUSIVE-LAUNCH-SETTINGS-CALCULATIONS.json').write_text(json.dumps(calc,default=str,indent=2)+'\n')
print(json.dumps({'curves':calc['curves'],'checks':calc['checks'],'illustrations':calc['illustrations']},default=str,indent=2))
