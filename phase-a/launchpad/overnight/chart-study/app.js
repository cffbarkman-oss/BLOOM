import {fixture,aggregate,sma,roc,markers,events,PRICE_SCALE} from './data.mjs';
const L=window.LightweightCharts;if(!L)throw Error('VERIFIED_LOCAL_RENDERER_REQUIRED');
const $=id=>document.getElementById(id),source=fixture();let interval=1,current,ma,momentum,rendered=Promise.resolve();
const options={layout:{background:{type:L.ColorType.Solid,color:'#1e1e26'},textColor:'#b9b2a8',fontFamily:'Arial, sans-serif',fontSize:11,attributionLogo:true},grid:{vertLines:{color:'#2b2a34'},horzLines:{color:'#32313d'}},rightPriceScale:{borderColor:'#ffffff1d'},timeScale:{borderColor:'#ffffff1d',timeVisible:true,secondsVisible:false},crosshair:{mode:L.CrosshairMode.Normal},handleScroll:{mouseWheel:true,pressedMouseMove:true,horzTouchDrag:true,vertTouchDrag:false},handleScale:{mouseWheel:true,pinch:true}};
const chart=L.createChart($('chart'),{...options,width:$('chart').clientWidth,height:$('chart').clientHeight});
const candles=chart.addSeries(L.CandlestickSeries,{upColor:'#74bd96',downColor:'#bd8289',borderUpColor:'#74bd96',borderDownColor:'#bd8289',wickUpColor:'#74bd96',wickDownColor:'#bd8289',priceFormat:{type:'price',precision:4,minMove:.0001}});
const volume=chart.addSeries(L.HistogramSeries,{priceScaleId:'',priceFormat:{type:'volume'},lastValueVisible:false,priceLineVisible:false});volume.priceScale().applyOptions({scaleMargins:{top:.8,bottom:0}});candles.priceScale().applyOptions({scaleMargins:{top:.08,bottom:.24}});
const average=chart.addSeries(L.LineSeries,{color:'#d6ba89',lineWidth:2,priceLineVisible:false,lastValueVisible:false,crosshairMarkerVisible:false});
const mchart=L.createChart($('momentum'),{...options,width:$('momentum').clientWidth,height:$('momentum').clientHeight,rightPriceScale:{borderColor:'#ffffff1d'},timeScale:{visible:false},handleScroll:false,handleScale:false});
const mseries=mchart.addSeries(L.LineSeries,{color:'#aebbd2',lineWidth:2,priceLineVisible:false,priceFormat:{type:'custom',minMove:.01,formatter:v=>v.toFixed(2)+'%'}});
const mark=L.createSeriesMarkers(candles,[]);const formatted=n=>(n/PRICE_SCALE).toFixed(4),time=t=>new Date(t*1000).toISOString().slice(11,16);
function schedule(){rendered=new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));return rendered;}
function refresh(){
 interval=Number($('interval').value);current=aggregate(source,interval);ma=sma(current);momentum=roc(current);
 candles.setData(current.map(b=>{const color=b.close>b.open?'#74bd96':b.close<b.open?'#bd8289':'#b9b2a8';return {time:b.time,open:b.open/PRICE_SCALE,high:b.high/PRICE_SCALE,low:b.low/PRICE_SCALE,close:b.close/PRICE_SCALE,color,borderColor:color,wickColor:color};}));
 volume.setData(current.map(b=>({time:b.time,value:b.volume,color:b.close>b.open?'#355842':b.close<b.open?'#65434a':'#77717c'})));
 average.setData(ma.map(b=>b.value===undefined?{time:b.time}:{time:b.time,value:b.value}));average.applyOptions({visible:$('sma').checked});
 mseries.setData(momentum.map(b=>b.value===undefined?{time:b.time}:{time:b.time,value:b.value}));$('momentum-section').hidden=!$('roc').checked;
 mark.setMarkers(markers(interval).map(e=>({time:e.time,position:'aboveBar',color:'#d6ba89',shape:e.kind==='launch'?'circle':'arrowDown',text:e.text})));
 chart.priceScale('right').applyOptions({mode:$('scale').value==='log'?L.PriceScaleMode.Logarithmic:L.PriceScaleMode.Normal});
 $('latest').textContent=formatted(source.at(-1).close);$('summary').textContent=`${current.length} synthetic ${interval}-minute bars · ${time(source[0].time)}–${time(source.at(-1).time)} UTC · generated offline`;
 $('row-count').textContent=`${current.length} rows`;
 $('rows').innerHTML=current.map((b,i)=>`<tr><th scope="row">${time(b.time)}</th><td>${formatted(b.open)}</td><td>${formatted(b.high)}</td><td>${formatted(b.low)}</td><td>${formatted(b.close)}</td><td>${b.volume}</td><td>${ma[i].value===undefined?'Unavailable':ma[i].value.toFixed(4)}</td><td>${momentum[i].value===undefined?'Unavailable':momentum[i].value.toFixed(2)}</td></tr>`).join('');
 $('table-caption').textContent=`Generated ${interval}-minute OHLC in MOCK-Q, volume in synthetic base units. SMA and ROC need their full warm-up.`;
 chart.timeScale().fitContent();resize();return schedule();
}
function resize(){chart.resize($('chart').clientWidth,$('chart').clientHeight);if(!$('momentum-section').hidden)mchart.resize($('momentum').clientWidth,$('momentum').clientHeight);}
chart.timeScale().subscribeVisibleLogicalRangeChange(range=>{if(range)mchart.timeScale().setVisibleLogicalRange(range);});
for(const id of ['interval','scale','sma','roc'])$(id).addEventListener('change',refresh);
$('fit').addEventListener('click',()=>{chart.timeScale().fitContent();schedule();});
function zoom(factor){const range=chart.timeScale().getVisibleLogicalRange();if(!range)return;const middle=(range.from+range.to)/2,half=(range.to-range.from)*factor/2;chart.timeScale().setVisibleLogicalRange({from:middle-half,to:middle+half});schedule();}
$('zoom-in').addEventListener('click',()=>zoom(.7));$('zoom-out').addEventListener('click',()=>zoom(1.4));
$('events').innerHTML=events.map(e=>`<li><time>${time(e.time)} UTC</time>${e.text}</li>`).join('');
const observer=new ResizeObserver(()=>{resize();schedule();});observer.observe($('chart'));
window.chartStudy={ready:false,whenSettled:()=>rendered,snapshot:()=>({interval,rows:current.length,volume:current.reduce((s,b)=>s+b.volume,0),smaVisible:$('sma').checked,rocVisible:$('roc').checked,scale:$('scale').value,markers:markers(interval),candles:candles.data(),volumeBars:volume.data(),flatSamples:current.filter(b=>b.close===b.open).map(b=>{const r=$('chart').getBoundingClientRect();return {time:b.time,x:r.x+chart.timeScale().timeToCoordinate(b.time),wickY:r.y+candles.priceToCoordinate((b.high+b.open)/2/PRICE_SCALE),volumeY:r.y+volume.priceToCoordinate(b.volume/2)};}),sma:ma,roc:momentum,range:chart.timeScale().getVisibleLogicalRange(),library:L.version()}),dispose:()=>{observer.disconnect();chart.remove();mchart.remove();}};
await refresh();window.chartStudy.ready=true;
