/** Synthetic chart data and transparent display calculations. No market feed or trading signal. */
export const PRICE_SCALE=10000;
const assert=(ok,code)=>{if(!ok)throw Error(code);};
export function fixture(){
 const start=1793016000,bars=[];let last=1200;
 for(let i=0;i<120;i++){
  const open=last,close=open+((i*17)%31)-12,high=Math.max(open,close)+7+(i%9),low=Math.min(open,close)-5-(i%6);last=close;
  bars.push({time:start+i*60,open,high,low,close,volume:300+(i*43)%700});
 }
 return bars;
}
export function validateBars(bars){
 assert(Array.isArray(bars),'BARS_REQUIRED');let previous=-1;
 for(const b of bars){
  assert(b&&Object.getPrototypeOf(b)===Object.prototype,'PLAIN_BAR_REQUIRED');
  assert(Object.keys(b).sort().join('|')==='close|high|low|open|time|volume','EXACT_BAR_FIELDS');
  assert(Object.values(Object.getOwnPropertyDescriptors(b)).every(d=>'value' in d),'BAR_DATA_FIELDS_ONLY');
  assert([b.time,b.open,b.high,b.low,b.close,b.volume].every(Number.isSafeInteger),'INTEGER_BAR_REQUIRED');
  assert(b.time>previous&&b.time%60===0,'ORDERED_MINUTE_TIMESTAMPS');previous=b.time;
  assert(b.open>0&&b.close>0&&b.low>0&&b.high>=Math.max(b.open,b.close)&&b.low<=Math.min(b.open,b.close)&&b.high>=b.low&&b.volume>=0,'VALID_OHLCV_REQUIRED');
 }
 return bars;
}
export function aggregate(bars,minutes){
 validateBars(bars);assert([1,5,15].includes(minutes),'SUPPORTED_FIXTURE_INTERVAL');const result=[];
 for(const b of bars){
  const time=Math.floor(b.time/(minutes*60))*minutes*60;let bucket=result.at(-1);
  if(!bucket||bucket.time!==time){bucket={time,open:b.open,high:b.high,low:b.low,close:b.close,volume:b.volume,samples:1};result.push(bucket);}
  else{bucket.high=Math.max(bucket.high,b.high);bucket.low=Math.min(bucket.low,b.low);bucket.close=b.close;assert(Number.isSafeInteger(bucket.volume+b.volume),'VOLUME_OVERFLOW');bucket.volume+=b.volume;bucket.samples++;}
 }
 return result;
}
export function sma(bars,period=10){
 assert(Number.isSafeInteger(period)&&period>0,'POSITIVE_PERIOD');const output=[];
 for(let i=0;i<bars.length;i++){
  if(i<period-1){output.push({time:bars[i].time});continue;}
  const sum=bars.slice(i-period+1,i+1).reduce((a,b)=>a+b.close,0);assert(Number.isSafeInteger(sum),'SMA_OVERFLOW');
  output.push({time:bars[i].time,value:sum/period/PRICE_SCALE,numerator:sum,denominator:period*PRICE_SCALE});
 }
 return output;
}
export function roc(bars,period=10){
 assert(Number.isSafeInteger(period)&&period>0,'POSITIVE_PERIOD');return bars.map((b,i)=>{
  if(i<period)return {time:b.time};const base=bars[i-period].close;assert(base>0,'ROC_REFERENCE_REQUIRED');
  const numerator=(b.close-base)*100;assert(Number.isSafeInteger(numerator),'ROC_OVERFLOW');return {time:b.time,value:numerator/base,numerator,denominator:base};
 });
}
export const events=Object.freeze([
 {time:1793016000,kind:'launch',text:'Demo launch'},
 {time:1793016000+37*60,kind:'trade',text:'Simulated buy'},
 {time:1793016000+83*60,kind:'trade',text:'Simulated sell'}
]);
export function markers(minutes){assert([1,5,15].includes(minutes),'SUPPORTED_FIXTURE_INTERVAL');return events.map(e=>({...e,time:Math.floor(e.time/(minutes*60))*minutes*60}));}
