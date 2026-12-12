"""Offline rational/Decimal oracle for the disclosed completed-close study formulas."""
import json,subprocess,sys,hashlib,math
from fractions import Fraction as F
from decimal import Decimal,localcontext
root=sys.argv[1];vectors=[]
for j in range(12):
 interval=[1,5,15][j%3];n=96;closes=[100000+((i*i*97+j*733+i*j*31)%17000) for i in range(n)]
 if j==0:closes=[50000]*n
 if j==1:closes=[10000,20000,90000,30000,80000,10000]*16
 opts={'bandPeriod':[20,3,1][j%3],'bandMultiplier':[2,1.5,3][j%3],'macdFast':[12,2,1][j%3],'macdSlow':[26,3,2][j%3],'macdSignal':[9,2,1][j%3],'interval':interval}
 bars=[];t=1200
 for i,x in enumerate(closes):
  t+=interval*60
  if j>=3 and i==40:t+=interval*60
  b={'time':t,'close':x,'samples':interval}
  if j>=6 and i==57:b['close']=None
  if j>=9 and i==73:b['samples']=0
  bars.append(b)
 vectors.append({'bars':bars,'options':opts})
source="""import {readFileSync} from 'node:fs';import {pathToFileURL} from 'node:url';import {resolve} from 'node:path';const {additionalStudies}=await import(pathToFileURL(resolve(process.argv[1],'phase-a/launchpad/overnight/chart-study/common-studies.mjs')).href);console.log(JSON.stringify(JSON.parse(readFileSync(0,'utf8')).map(v=>additionalStudies(v.bars,v.options))));"""
payload=json.dumps(vectors,separators=(',',':')).encode();output=subprocess.check_output(['node','--input-type=module','-e',source,root],input=payload);actual=json.loads(output)
def ema(values,p):
 out=[None]*len(values)
 if len(values)<p:return out
 seed=sum(values[:p],F(0))/p;alpha=F(2,p+1);q=1-alpha
 for i in range(p-1,len(values)):
  out[i]=seed*q**(i-p+1)+sum((alpha*values[k]*q**(i-k) for k in range(p,i+1)),F(0))
 return out
count=missing=0;max_error=0
for v,a in zip(vectors,actual):
 o=v['options'];segments=[];active=[];previous=None;invalid=[]
 for i,b in enumerate(v['bars']):
  complete=isinstance(b['close'],int) and 0<b['close']<=2**53-1 and b['samples']==o['interval']
  if previous is not None and b['time']-previous!=o['interval']*60 or not complete:
   if active:segments.append(active);active=[]
  previous=b['time']
  if complete:active.append((i,b['close']))
  else:invalid.append(i)
 if active:segments.append(active)
 for i in invalid:
  for key in ['bandMiddle','bandUpper','bandLower','macd','macdSignal','macdHistogram']:
   assert a[key][i]['status']=='unavailable-input' and 'value' not in a[key][i];missing+=1
 for segment in segments:
  values=[F(x) for _,x in segment];fast=ema(values,o['macdFast']);slow=ema(values,o['macdSlow']);macd=[f-s if f is not None and s is not None else None for f,s in zip(fast,slow)];available=[x for x in macd if x is not None];signals=ema(available,o['macdSignal']);line_index=0
  for j,(i,_) in enumerate(segment):
   expected={}
   if j+1>=o['bandPeriod']:
    w=values[j+1-o['bandPeriod']:j+1];mean=sum(w,F(0))/len(w);variance=sum(((x-mean)**2 for x in w),F(0))/len(w)
    with localcontext() as ctx:
     ctx.prec=70;deviation=(Decimal(variance.numerator)/Decimal(variance.denominator)).sqrt()/10000;middle=Decimal(mean.numerator)/Decimal(mean.denominator)/10000;span=Decimal(str(o['bandMultiplier']))*deviation;expected.update(bandMiddle=float(middle),bandUpper=float(middle+span),bandLower=float(middle-span))
   if macd[j] is not None:
    expected['macd']=float(macd[j]/10000);signal=signals[line_index];line_index+=1
    if signal is not None:expected.update(macdSignal=float(signal/10000),macdHistogram=float((macd[j]-signal)/10000))
   for key in ['bandMiddle','bandUpper','bandLower','macd','macdSignal','macdHistogram']:
    p=a[key][i];assert p['time']==v['bars'][i]['time']
    if key not in expected:assert p['status']=='warm-up' and 'value' not in p;missing+=1;continue
    assert p['status']=='available';error=abs(p['value']-expected[key]);max_error=max(max_error,error);assert error<=2e-10*max(1,abs(expected[key])),(key,i,p['value'],expected[key]);count+=1
print(json.dumps({'candidateRoot':root,'vectors':len(vectors),'comparedAvailable':count,'checkedUnavailable':missing,'maxAbsoluteDifference':max_error,'inputSha256':hashlib.sha256(payload).hexdigest(),'actualOutputSha256':hashlib.sha256(output).hexdigest(),'oracle':'independent closed-form rational EMA, rational population variance with Decimal70 square root; only final display units converted to float','productionPrecisionClaim':False},indent=2))
