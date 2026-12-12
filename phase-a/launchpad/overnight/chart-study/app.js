import {currentView,validateCurrentView,validateWindow} from './current-view.mjs';
import {makeViewSource} from './current-view-source.mjs';
import {mountCurrentViews} from './current-view-ui.js';
import {initializeProjectControls} from './project-controls.js';
import {initializeLibrary} from './library-ui.js';
import {commonStudies,additionalStudies,studySegments} from './common-studies.mjs';
import {PRESENTATION_BYTES,newDrawings,changeDrawing,duplicateDrawing,presentation,parsePresentation,validatePresentation,restoreDrawings,logicalAtTime,timeAtLogical,coordinateAtLogical,logicalAtCoordinate,formatPriceUnits} from './presentation.mjs';
import {fixture,aggregate,sma,roc,events,PRICE_SCALE} from './data.mjs';
let libraryUI=null,viewUI=null;
let drawingState=newDrawings(),pickTarget=null,annotationFrame=null,projections=[],presentationWork=Promise.resolve(),presentationIntent=0,geometryFrame=null,disposed=false;
const STORAGE_KEY='bark.local-chart.presentation.v1';
const project=location.pathname==='/project-pane'?window.projectChartContext:null;
if(location.pathname==='/project-pane'&&!project?.projection?.bars)throw Error('BOUND_PROJECT_DATASET_REQUIRED');
const chartMarkers=project?()=>[]:(minutes,buckets)=>snapMarkers(events,minutes,buckets);
const devicePane=['a','b','c','d','e','f','g','h'].some(id=>location.pathname==='/pane-'+id);
const L=window.LightweightCharts;if(!L)throw Error('VERIFIED_LOCAL_RENDERER_REQUIRED');
const $=id=>document.getElementById(id),source=project?project.projection.bars:fixture();let interval=1,current,ma,momentum,common,additional,emaLines=[],rsiLines=[],bandLines=[],macdLines=[],signalLines=[],rendered=Promise.resolve();
// BEGIN display-clock (mirrors display-clock.mjs; display-clock.test.mjs fails if this block drifts)
/**
 * Pure UTC/browser-local display formatting for the synthetic chart study.
 * Reuses Intl only; never guesses an offset and never mutates canonical data.
 * All functions accept an injectable Intl.DateTimeFormat constructor so the
 * unsupported/unavailable Intl path is testable without touching globals.
 */

const UTC_MODE = 'utc';
const LOCAL_MODE = 'local';

function isFiniteTimestamp(value) {
	return typeof value === 'number' && Number.isFinite(value);
}

/** Actual IANA zone the runtime resolves to, or null if Intl is unavailable/unsupported. */
function detectLocalZone(dateTimeFormatCtor = Intl.DateTimeFormat) {
	try {
		if (typeof dateTimeFormatCtor !== 'function') return null;
		const zone = new dateTimeFormatCtor().resolvedOptions().timeZone;
		return typeof zone === 'string' && zone.length ? zone : null;
	} catch {
		return null;
	}
}

/**
 * Resolves the requested mode against the actual detected local zone.
 * Local is only ever reported available when a real IANA zone was found;
 * an unsupported/unavailable local zone is explicit, never a guessed offset.
 */
function resolveZone(mode, localZone) {
	if (mode === UTC_MODE) return {mode: UTC_MODE, zone: 'UTC', available: true, label: 'UTC'};
	if (mode === LOCAL_MODE) {
		if (typeof localZone === 'string' && localZone.length) {
			return {mode: LOCAL_MODE, zone: localZone, available: true, label: localZone};
		}
		return {mode: LOCAL_MODE, zone: null, available: false, label: 'Local time unavailable'};
	}
	throw new Error('UNSUPPORTED_DISPLAY_CLOCK_MODE');
}

function buildParts(timeSeconds, zone, dateTimeFormatCtor) {
	const formatter = new dateTimeFormatCtor('en-US', {
		timeZone: zone,
		year: 'numeric',
		month: '2-digit',
		day: '2-digit',
		hour: '2-digit',
		minute: '2-digit',
		second: '2-digit',
		hour12: false,
		timeZoneName: 'shortOffset',
	});
	const parts = {};
	for (const part of formatter.formatToParts(new Date(timeSeconds * 1000))) parts[part.type] = part.value;
	return parts;
}

/**
 * Display text for crosshair/table/summary/event use.
 * UTC keeps the study's original 'HH:MM UTC' style. Local shows date, wall time and the
 * actual offset for that exact instant; the offset is what distinguishes two UTC instants
 * that share a fall-back wall clock reading.
 */
function formatDisplayTime(timeSeconds, mode, localZone, {dateTimeFormatCtor = Intl.DateTimeFormat} = {}) {
	if (!isFiniteTimestamp(timeSeconds)) return 'Invalid time';
	const resolved = resolveZone(mode, localZone);
	if (!resolved.available) return resolved.label;
	if (resolved.mode === UTC_MODE) return `${new Date(timeSeconds * 1000).toISOString().slice(11, 16)} UTC`;
	try {
		const p = buildParts(timeSeconds, resolved.zone, dateTimeFormatCtor);
		return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second} ${p.timeZoneName}`;
	} catch {
		return 'Local time unavailable';
	}
}

/** Short axis/tick-mark text; granularity follows the chart's own tickMarkType. */
function formatTickMark(timeSeconds, tickMarkType, mode, localZone, {dateTimeFormatCtor = Intl.DateTimeFormat} = {}) {
	if (!isFiniteTimestamp(timeSeconds)) return 'Invalid';
	const resolved = resolveZone(mode, localZone);
	if (!resolved.available) return 'Unavailable';
	try {
		const p = buildParts(timeSeconds, resolved.zone, dateTimeFormatCtor);
		if (tickMarkType === 0) return p.year;
		if (tickMarkType === 1) return `${p.year}-${p.month}`;
		if (tickMarkType === 2) return `${p.month}-${p.day}`;
		return `${p.hour}:${p.minute}`;
	} catch {
		return 'Unavailable';
	}
}

/** Zone name shown in UI chrome (heading/tag text); same unavailable wording as formatDisplayTime. */
function describeZone(mode, localZone) {
	return resolveZone(mode, localZone).label;
}

const LOCAL_UNAVAILABLE_LABEL = 'Local time unavailable';

/** Table column heading that names the active clock. Anchor-input legends stay an explicit, separate 'UTC time'. */
function clockHeading(mode, localZone) {
	const resolved = resolveZone(mode, localZone);
	if (mode === LOCAL_MODE && resolved.available) return `Local time (${resolved.zone})`;
	return 'UTC time';
}

/** Chrome badge text: the active zone; when Local cannot be offered, UTC plus an explicit unavailable state. */
function clockBadge(mode, localZone) {
	const active = describeZone(mode === LOCAL_MODE && !resolveZone(LOCAL_MODE, localZone).available ? UTC_MODE : mode, localZone);
	return resolveZone(LOCAL_MODE, localZone).available ? active : `${active} · ${LOCAL_UNAVAILABLE_LABEL}`;
}

/**
 * Display-only labels for the standalone event list. Canonical event objects are never mutated or reordered;
 * identity (index/time/kind/text), order and count are preserved, only the displayed time string follows the clock.
 */
function eventDisplayItems(events, mode, localZone, options = {}) {
	return events.map((event, index) => ({index, time: event.time, kind: event.kind, text: event.text, label: formatDisplayTime(event.time, mode, localZone, options)}));
}

/**
 * Transient per-chart clock state. Nothing here reads or writes storage and nothing is part of a presentation or
 * current view. Until markReady() is called (charts, series and clock wiring exist) the control is disabled and
 * select() refuses every request, so a delayed startup can never apply Local to charts that do not exist yet.
 * `render` callbacks receive the same resolved state so axis, crosshair, table, event list and chrome always agree.
 */
function createClockController({localZone, render = {}}) {
	const localAvailable = resolveZone(LOCAL_MODE, localZone).available;
	let ready = false;
	let mode = UTC_MODE;
	function state() {
		return {
			ready,
			mode,
			localAvailable,
			zoneLabel: describeZone(mode, localZone),
			badge: clockBadge(mode, localZone),
			heading: clockHeading(mode, localZone),
			controlDisabled: !ready,
			localDisabled: !ready || !localAvailable,
			localOptionLabel: localAvailable ? 'Browser local' : `Browser local (${LOCAL_UNAVAILABLE_LABEL})`,
		};
	}
	function apply() {
		const snapshot = state();
		for (const name of ['formatters', 'table', 'events', 'chrome']) render[name]?.(snapshot);
		return snapshot;
	}
	return {
		state,
		markReady() {
			if (ready) return state();
			ready = true;
			mode = UTC_MODE;
			return apply();
		},
		select(requested) {
			if (!ready) return {...state(), refused: true};
			const next = requested === LOCAL_MODE && localAvailable ? LOCAL_MODE : UTC_MODE;
			if (next === mode) return {...state(), changed: false};
			mode = next;
			return {...apply(), changed: true};
		},
	};
}
// END display-clock
// BEGIN log-scale-guard (mirrors log-scale-guard.mjs; log-scale-guard.test.mjs fails if this block drifts)
const LOG_MODE = 'log';
const LINEAR_MODE = 'linear';
const NO_PRICE_DATA_REASON = 'no price data';
const NON_POSITIVE_REASON = 'non-positive or non-finite price values';

// Log scale needs strictly positive, finite prices. Candle/bar rows contribute open, high, low and close;
// line rows contribute value. Volume and study series are never passed in. Nothing is clamped, offset,
// dropped or invented, and the input is never mutated: a bad value refuses log instead of being repaired.
function priceFields(row) {
	if (row === null || typeof row !== 'object') return [undefined];
	if ('open' in row || 'high' in row || 'low' in row || 'close' in row) return [row.open, row.high, row.low, row.close];
	return [row.value];
}

function evaluateLogScale(requestedMode, values) {
	if (requestedMode !== LOG_MODE) return {mode: LINEAR_MODE, refused: false, reason: null};
	if (!Array.isArray(values) || values.length === 0) return {mode: LINEAR_MODE, refused: true, reason: NO_PRICE_DATA_REASON};
	let count = 0, firstIndex = -1, min = null;
	for (let index = 0; index < values.length; index++) {
		for (const price of priceFields(values[index])) {
			if (typeof price === 'number' && Number.isFinite(price) && price > 0) continue;
			count++;
			if (firstIndex < 0) firstIndex = index;
			if (typeof price === 'number' && Number.isFinite(price) && (min === null || price < min)) min = price;
		}
	}
	if (count === 0) return {mode: LOG_MODE, refused: false, reason: null};
	return {mode: LINEAR_MODE, refused: true, reason: NON_POSITIVE_REASON, offending: {count, firstIndex, min}};
}
// END log-scale-guard
// BEGIN time-resolution (mirrors time-resolution.mjs; time-resolution.test.mjs fails if this block drifts)
const SOURCE_RESOLUTION_SECONDS = 60;
const SUPPORTED_INTERVALS = Object.freeze([1, 5, 15]);

// CH03: the source is 1-minute bars with whole-second UNIX times. Nothing finer than the source exists, so nothing finer is ever
// served: a finer (or otherwise unsupported) interval is refused with a named reason, never interpolated, repeated or forward-filled.
function resolveInterval(requested) {
	const base = {sourceResolutionSeconds: SOURCE_RESOLUTION_SECONDS, requested};
	if (typeof requested !== 'number' || !Number.isFinite(requested)) return {...base, applied: null, refused: true, reason: 'INTERVAL_NOT_FINITE_NUMBER'};
	if (requested * 60 < SOURCE_RESOLUTION_SECONDS) return {...base, applied: null, refused: true, reason: 'INTERVAL_FINER_THAN_SOURCE'};
	if (!SUPPORTED_INTERVALS.includes(requested)) return {...base, applied: null, refused: true, reason: 'SUPPORTED_FIXTURE_INTERVAL'};
	return {...base, applied: requested, refused: false, reason: null};
}

// A bar time is never rounded, truncated or snapped into acceptance: it is already a whole-minute UNIX second, or it is rejected by name.
function validateBarTimes(bars) {
	if (!Array.isArray(bars)) throw Error('BARS_REQUIRED');
	let previous = -Infinity;
	for (const bar of bars) {
		const time = bar === null || typeof bar !== 'object' ? undefined : bar.time;
		if (typeof time !== 'number' || !Number.isFinite(time)) throw Error('BAR_TIME_NOT_FINITE');
		if (!Number.isInteger(time)) throw Error('SUBSECOND_BAR_TIME_REJECTED');
		if (!Number.isSafeInteger(time)) throw Error('BAR_TIME_NOT_SAFE_INTEGER');
		if (time === previous) throw Error('DUPLICATE_BAR_TIME');
		if (time < previous) throw Error('BAR_TIME_NOT_INCREASING');
		if (time % SOURCE_RESOLUTION_SECONDS !== 0) throw Error('BAR_TIME_NOT_SOURCE_ALIGNED');
		previous = time;
	}
	return bars;
}

// Markers snap only onto buckets that exist in the aggregated rows. An event whose bucket has no real source bar is omitted, never invented.
function snapMarkers(events, minutes, buckets) {
	const resolved = resolveInterval(minutes);
	if (resolved.refused) throw Error(resolved.reason);
	if (!Array.isArray(events) || !Array.isArray(buckets)) throw Error('MARKER_BUCKETS_REQUIRED');
	const width = minutes * 60, present = new Set(buckets.map(bucket => bucket.time));
	return events.map(event => {
		if (typeof event.time !== 'number' || !Number.isFinite(event.time)) throw Error('EVENT_TIME_NOT_FINITE');
		if (!Number.isInteger(event.time)) throw Error('SUBSECOND_EVENT_TIME_REJECTED');
		return {...event, time: Math.floor(event.time / width) * width};
	}).filter(marker => present.has(marker.time));
}
// END time-resolution
// Transient per-mounted-chart display clock only: display strings change, canonical UTC data, drawings, anchors and saved bytes never do.
// Memory only (no storage, not in presentation/current-view), resets to UTC on reload. The control stays disabled until charts exist.
const localZone=detectLocalZone();
const clock=createClockController({localZone,render:{
 formatters:()=>{for(const c of [chart,mchart,rchart,dchart]){c.applyOptions({localization:{timeFormatter:t=>clockText(t)}});c.timeScale().applyOptions({tickMarkFormatter:(t,type)=>clockTick(t,type)});}},
 table:()=>{renderTimeText();renderRows();},
 events:()=>{renderEvents();},
 chrome:state=>{$('display-clock-zone').textContent=state.badge;$('rows-time-heading').textContent=state.heading;const select=$('display-clock');select.querySelector('option[value="local"]').disabled=state.localDisabled;select.querySelector('option[value="local"]').textContent=state.localOptionLabel;select.disabled=state.controlDisabled;select.value=state.mode;}}});
function clockText(t){return formatDisplayTime(t,clock.state().mode,localZone);}
function clockTick(t,tickMarkType){return formatTickMark(t,tickMarkType,clock.state().mode,localZone);}
const bounds={start:source[0].time,end:source.at(-1).time};
const viewSource=await makeViewSource(source,project);
const options={localization:{timeFormatter:t=>clockText(t)},layout:{background:{type:L.ColorType.Solid,color:'#1e1e26'},textColor:'#b9b2a8',fontFamily:'Arial, sans-serif',fontSize:11,attributionLogo:true},grid:{vertLines:{color:'#2b2a34'},horzLines:{color:'#32313d'}},rightPriceScale:{borderColor:'#ffffff1d'},timeScale:{borderColor:'#ffffff1d',timeVisible:true,secondsVisible:false,lockVisibleTimeRangeOnResize:true,tickMarkFormatter:(t,type)=>clockTick(t,type)},crosshair:{mode:L.CrosshairMode.Normal},handleScroll:{mouseWheel:true,pressedMouseMove:true,horzTouchDrag:true,vertTouchDrag:false},handleScale:{mouseWheel:true,pinch:true}};
const chart=L.createChart($('chart'),{...options,width:$('chart').clientWidth,height:$('chart').clientHeight});
const priceOptions=type=>({upColor:'#74bd96',downColor:'#bd8289',...(type==='candles'?{borderUpColor:'#74bd96',borderDownColor:'#bd8289',wickUpColor:'#74bd96',wickDownColor:'#bd8289'}:{openVisible:true,thinBars:true}),priceFormat:{type:'price',precision:4,minMove:.0001}});
let activePriceView='candles',candles=chart.addSeries(L.CandlestickSeries,priceOptions('candles'));
const volume=chart.addSeries(L.HistogramSeries,{priceScaleId:'',priceFormat:{type:'volume'},lastValueVisible:false,priceLineVisible:false});volume.priceScale().applyOptions({scaleMargins:{top:.8,bottom:0}});candles.priceScale().applyOptions({scaleMargins:{top:.08,bottom:.24}});
const average=chart.addSeries(L.LineSeries,{color:'#d6ba89',lineWidth:2,priceLineVisible:false,lastValueVisible:false,crosshairMarkerVisible:false});
const mchart=L.createChart($('momentum'),{...options,width:$('momentum').clientWidth,height:$('momentum').clientHeight,rightPriceScale:{borderColor:'#ffffff1d'},timeScale:{visible:false},handleScroll:false,handleScale:false});
const mseries=mchart.addSeries(L.LineSeries,{color:'#aebbd2',lineWidth:2,priceLineVisible:false,priceFormat:{type:'custom',minMove:.01,formatter:v=>v.toFixed(2)+'%'}});
const rchart=L.createChart($('rsi-chart'),{...options,width:$('rsi-chart').clientWidth,height:$('rsi-chart').clientHeight,timeScale:{visible:false},handleScroll:false,handleScale:false});
const dchart=L.createChart($('macd-chart'),{...options,width:$('macd-chart').clientWidth,height:$('macd-chart').clientHeight,timeScale:{visible:false},handleScroll:false,handleScale:false});
const histogram=dchart.addSeries(L.HistogramSeries,{color:'#77717c',priceScaleId:'right',priceLineVisible:false,lastValueVisible:false,priceFormat:{type:'custom',minMove:.000001,formatter:v=>v.toFixed(6)}});
// Retain observed completed-close timestamps even when a pane has no warmed-up values.
// Invisible and excluded from autoscale; never substitute a displayed zero study value.
const domainOptions={visible:false,priceLineVisible:false,lastValueVisible:false,crosshairMarkerVisible:false,autoscaleInfoProvider:()=>null};
const rocTimeDomain=mchart.addSeries(L.LineSeries,domainOptions),rsiTimeDomain=rchart.addSeries(L.LineSeries,domainOptions),macdTimeDomain=dchart.addSeries(L.LineSeries,domainOptions);
function updateStudyLines(target,old,points,visible,color,lineWidth=2){for(const line of old)target.removeSeries(line);if(!visible)return [];return studySegments(points).map(data=>{const line=target.addSeries(L.LineSeries,{color,lineWidth,priceLineVisible:false,lastValueVisible:false,crosshairMarkerVisible:false,priceFormat:{type:'custom',minMove:target===dchart ? .000001 : .0001,formatter:v=>target===dchart?v.toFixed(6):target===chart?v.toFixed(4):v.toFixed(2)}});const values=new Map(data.map(p=>[p.time,p.value]));line.setData(points.map(p=>values.has(p.time)?{time:p.time,value:values.get(p.time)}:{time:p.time}));return line;});}
let mark=L.createSeriesMarkers(candles,[]);const formatted=n=>(n/PRICE_SCALE).toFixed(4),time=t=>clockText(t);
// Matching logical ranges alone do not align pixels when numeric labels have different widths.
// Grow all scales to the widest renderer-measured label gutter, then reapply the shared range.
function alignPlotGeometry(){const charts=[chart,mchart,rchart,dchart],width=Math.max(...charts.map(c=>c.priceScale('right').width()));for(const c of charts)if((c.priceScale('right').options().minimumWidth??0)<width)c.priceScale('right').applyOptions({minimumWidth:width});const range=chart.timeScale().getVisibleLogicalRange();if(range){mchart.timeScale().setVisibleLogicalRange(range);rchart.timeScale().setVisibleLogicalRange(range);dchart.timeScale().setVisibleLogicalRange(range);}}
function schedule(){rendered=new Promise(resolve=>requestAnimationFrame(()=>{alignPlotGeometry();requestAnimationFrame(()=>requestAnimationFrame(()=>{renderAnnotations();resolve();}));}));return rendered;}
function queueGeometry(){if(disposed||geometryFrame!==null)return;rendered=new Promise(resolve=>{geometryFrame=requestAnimationFrame(()=>{geometryFrame=null;if(!disposed){alignPlotGeometry();requestAnimationFrame(()=>{if(!disposed)renderAnnotations();resolve();});}else resolve();});});}
for(const c of [chart,mchart,rchart,dchart])c.timeScale().subscribeSizeChange(queueGeometry);
async function whenSettled(){for(let i=0;i<20;i++){const r=rendered,p=presentationWork;await Promise.all([r,p]);if(r===rendered&&p===presentationWork&&geometryFrame===null)return;}throw Error('CHART_LAYOUT_DID_NOT_SETTLE');}
function plotGeometry(){const entries=[['price',chart,'chart'],['roc',mchart,'momentum'],['rsi',rchart,'rsi-chart'],['macd',dchart,'macd-chart']];return entries.map(([name,c,id])=>({name,visible:!!$(id).getClientRects().length,paneWidth:c.paneSize().width,priceScaleWidth:c.priceScale('right').width(),range:c.timeScale().getVisibleLogicalRange(),points:[0,Math.floor(current.length/2),current.length-1].map(i=>({index:i,time:current[i].time,x:c.timeScale().timeToCoordinate(current[i].time),pageX:$(id).getBoundingClientRect().x+c.timeScale().timeToCoordinate(current[i].time)}))}));}
function selectPriceSeries(type){if(!['candles','ohlc'].includes(type))throw Error('SUPPORTED_PRICE_VIEW_REQUIRED');if(type===activePriceView)return;const previous=candles,data=previous.data(),markers=mark.markers();const next=chart.addSeries(type==='ohlc'?L.BarSeries:L.CandlestickSeries,priceOptions(type));next.setData(data);next.setSeriesOrder(previous.seriesOrder());next.priceScale().applyOptions({scaleMargins:{top:.08,bottom:.24}});mark.detach();chart.removeSeries(previous);candles=next;mark=L.createSeriesMarkers(candles,markers);activePriceView=type;}
function renderRows(){
 $('rows').innerHTML=current.map((b,i)=>`<tr><th scope="row">${time(b.time)}</th><td>${formatted(b.open)}</td><td>${formatted(b.high)}</td><td>${formatted(b.low)}</td><td>${formatted(b.close)}</td><td>${b.volume}</td><td>${ma[i].value===undefined?'Unavailable':ma[i].value.toFixed(4)}</td><td>${momentum[i].value===undefined?'Unavailable':momentum[i].value.toFixed(2)}</td><td aria-label="${common.ema[i].value===undefined?'Unavailable. '+common.ema[i].reason:common.ema[i].value.toFixed(4)}">${common.ema[i].value===undefined?'Unavailable':common.ema[i].value.toFixed(4)}</td><td aria-label="${common.rsi[i].value===undefined?'Unavailable. '+common.rsi[i].reason:common.rsi[i].value.toFixed(2)}">${common.rsi[i].value===undefined?'Unavailable':common.rsi[i].value.toFixed(2)}</td>${['bandUpper','bandMiddle','bandLower','macd','macdSignal','macdHistogram'].map(key=>{const p=additional[key][i],digits=key.startsWith('band')?4:6;return `<td aria-label="${p.value===undefined?'Unavailable. '+p.reason:p.value.toFixed(digits)}">${p.value===undefined?'Unavailable':p.value.toFixed(digits)}</td>`;}).join('')}</tr>`).join('');
}
function renderTimeText(){
 if(!current)return;
 $('summary').textContent=`${current.length} synthetic ${interval}-minute bars from ${SOURCE_RESOLUTION_SECONDS/60}-minute source data, no finer history · ${time(source[0].time)} – ${time(source.at(-1).time)} · generated offline`;
}
// CH03: log scale is only applied when every rendered price is finite and > 0. The select keeps the user's request ('log') so saved presentation/current-view bytes round-trip unchanged; only the renderer is refused.
let intervalResolutionState={sourceResolutionSeconds:SOURCE_RESOLUTION_SECONDS,requested:1,applied:1,refused:false,reason:null};
const intervalResolutionStatus=document.createElement('p');intervalResolutionStatus.id='interval-resolution-status';intervalResolutionStatus.className='study-note';intervalResolutionStatus.setAttribute('role','status');intervalResolutionStatus.setAttribute('aria-live','polite');intervalResolutionStatus.hidden=true;$('interval').closest('.controls').after(intervalResolutionStatus);
let logScaleState={requested:'normal',applied:'linear',refused:false,reason:null};
const logScaleStatus=document.createElement('p');logScaleStatus.id='log-scale-status';logScaleStatus.className='study-note';logScaleStatus.setAttribute('role','status');logScaleStatus.setAttribute('aria-live','polite');logScaleStatus.hidden=true;$('scale').closest('.controls').after(logScaleStatus);
function logScaleMessage(guard){return guard.offending?`Log scale unavailable: data contains zero, negative or non-finite prices (${guard.offending.count} value${guard.offending.count===1?'':'s'}, first at row ${guard.offending.firstIndex+1}). Showing linear.`:`Log scale unavailable: ${guard.reason}. Showing linear.`;}
function guardLogScale(requested,rows){const guard=evaluateLogScale(requested,rows);logScaleState={requested,applied:guard.mode,refused:guard.refused,reason:guard.reason,...(guard.offending?{offending:guard.offending}:{})};logScaleStatus.textContent=guard.refused?logScaleMessage(guard):'';logScaleStatus.hidden=!guard.refused;return guard;}
function setPriceScaleMode(guard){chart.priceScale('right').applyOptions({mode:guard.mode==='log'?L.PriceScaleMode.Logarithmic:L.PriceScaleMode.Normal});}
function refresh(preserveWindow=false){
 // Only manual display edits of the same interval retain the transient horizontal view.
 // Initial/load/profile/interval paths keep deliberate Fit semantics and no viewport is persisted.
 // CH03: bar times are validated by name (no sub-second, duplicate, out-of-order or unaligned time), and an interval finer than (or unsupported by) the 1-minute source is refused; it is never upsampled, interpolated or forward-filled. The last served interval stays applied.
 validateBarTimes(source);
 const requestedInterval=Number($('interval').value),resolved=resolveInterval(requestedInterval);
 intervalResolutionState={sourceResolutionSeconds:SOURCE_RESOLUTION_SECONDS,requested:requestedInterval,applied:resolved.refused?interval:resolved.applied,refused:resolved.refused,reason:resolved.reason};
 intervalResolutionStatus.textContent=resolved.refused?`Interval unavailable at this resolution: source data is ${SOURCE_RESOLUTION_SECONDS/60}-minute, so ${Number.isFinite(requestedInterval)?'a '+requestedInterval+'-minute':'the requested'} interval cannot be shown (${resolved.reason}). Keeping ${interval}-minute.`:'';intervalResolutionStatus.hidden=!resolved.refused;
 if(resolved.refused)$('interval').value=String(interval);
 const keepWindow=preserveWindow&&current&&Number($('interval').value)===interval;
 selectPriceSeries($('price-view').value);
 interval=intervalResolutionState.applied;current=aggregate(source,interval);ma=sma(current);momentum=roc(current);common=commonStudies(current,{interval});additional=additionalStudies(current,{interval});
 const priceRows=current.map(b=>{const color=b.close>b.open?'#74bd96':b.close<b.open?'#bd8289':'#b9b2a8';return {time:b.time,open:b.open/PRICE_SCALE,high:b.high/PRICE_SCALE,low:b.low/PRICE_SCALE,close:b.close/PRICE_SCALE,color,borderColor:color,wickColor:color};});
 // Decide before any data or mode change: a refused log request never reaches the renderer, and data never enters a log scale that is not already known-valid.
 const guard=guardLogScale($('scale').value,priceRows);if(guard.mode!=='log')setPriceScaleMode(guard);
 candles.setData(priceRows);if(guard.mode==='log')setPriceScaleMode(guard);
 volume.setData(current.map(b=>({time:b.time,value:b.volume,color:b.close>b.open?'#355842':b.close<b.open?'#65434a':'#77717c'})));
 average.setData(ma.map(b=>b.value===undefined?{time:b.time}:{time:b.time,value:b.value}));average.applyOptions({visible:$('sma').checked});
 const observedTimes=current.map(b=>({time:b.time,value:b.close/PRICE_SCALE}));rocTimeDomain.setData(observedTimes);rsiTimeDomain.setData(observedTimes);
 mseries.setData(momentum.map(b=>b.value===undefined?{time:b.time}:{time:b.time,value:b.value}));$('momentum-section').hidden=!$('roc').checked;
 emaLines=updateStudyLines(chart,emaLines,common.ema,$('ema').checked,'#b9b2a8');rsiLines=updateStudyLines(rchart,rsiLines,common.rsi,$('rsi').checked,'#d6ba89');$('rsi-section').hidden=!$('rsi').checked;
 for(const line of bandLines)chart.removeSeries(line);bandLines=[];for(const key of ['bandLower','bandMiddle','bandUpper'])bandLines.push(...updateStudyLines(chart,[],additional[key],$('bollinger').checked,key==='bandMiddle'?'#b9b2a8':'#d6ba89',1));
 macdTimeDomain.setData(observedTimes);macdLines=updateStudyLines(dchart,macdLines,additional.macd,$('macd').checked,'#b9b2a8');signalLines=updateStudyLines(dchart,signalLines,additional.macdSignal,$('macd').checked,'#d6ba89');histogram.setData($('macd').checked?additional.macdHistogram.map(p=>p.value===undefined?{time:p.time}:{time:p.time,value:p.value}):[]);$('macd-section').hidden=!$('macd').checked;
 mark.setMarkers(chartMarkers(interval,current).map(e=>({time:e.time,position:'aboveBar',color:'#d6ba89',shape:e.kind==='launch'?'circle':'arrowDown',text:e.text})));
 $('latest').textContent=formatted(source.at(-1).close);renderTimeText();
 $('row-count').textContent=`${current.length} rows`;
 renderRows();
 $('table-caption').textContent=`Generated ${interval}-minute OHLC aggregated only from real ${SOURCE_RESOLUTION_SECONDS/60}-minute source bars (no interpolated or sub-minute rows) in ${project?project.context.instrument.quote.displaySymbol:'MOCK-Q'}, volume in synthetic ${project?project.context.instrument.base.displaySymbol:'base'} units. SMA/ROC and optional EMA/RSI/Bollinger/MACD need full disclosed warm-up. New-study values are available here even when their plots are off.`;
 $('study-status').textContent=`EMA10: ${common.ema.filter(p=>p.status==='available').length}/${current.length} available; Wilder RSI14: ${common.rsi.filter(p=>p.status==='available').length}/${current.length} available; Bollinger20: ${additional.bandMiddle.filter(p=>p.status==='available').length}/${current.length}; MACD12/26 line: ${additional.macd.filter(p=>p.status==='available').length}/${current.length}, signal9: ${additional.macdSignal.filter(p=>p.status==='available').length}/${current.length}. Unavailable values are not zero. No trading advice or authority.`;
 // The native time scale already retains same-domain ranges. Re-queuing a captured
 // range here can overwrite a wheel/pan received before the renderer's next frame.
 if(!keepWindow)chart.timeScale().fitContent();$('chart-description').textContent='Synthetic '+(activePriceView==='ohlc'?'OHLC bars':'candlesticks')+' with volume beneath. Price view changes display only. The equivalent OHLC table and event list provide the same data.';resize();return schedule();
}
function resize(){chart.resize($('chart').clientWidth,$('chart').clientHeight);if(!$('momentum-section').hidden)mchart.resize($('momentum').clientWidth,$('momentum').clientHeight);if(!$('rsi-section').hidden){rchart.resize($('rsi-chart').clientWidth,$('rsi-chart').clientHeight);const range=chart.timeScale().getVisibleLogicalRange();if(range)rchart.timeScale().setVisibleLogicalRange(range);}if(!$('macd-section').hidden){dchart.resize($('macd-chart').clientWidth,$('macd-chart').clientHeight);const range=chart.timeScale().getVisibleLogicalRange();if(range)dchart.timeScale().setVisibleLogicalRange(range);}renderAnnotations();}
chart.timeScale().subscribeVisibleLogicalRangeChange(range=>{if(range){mchart.timeScale().setVisibleLogicalRange(range);rchart.timeScale().setVisibleLogicalRange(range);dchart.timeScale().setVisibleLogicalRange(range);}renderAnnotations();});
for(const id of ['interval','scale','price-view','sma','roc','ema','rsi','bollinger','macd'])$(id).addEventListener('change',()=>{invalidatePresentation();refresh(id!=='interval');});
$('fit').addEventListener('click',()=>{invalidatePresentation();chart.timeScale().fitContent();schedule();});
function zoom(factor){invalidatePresentation();const range=chart.timeScale().getVisibleLogicalRange();if(!range)return;const middle=(range.from+range.to)/2,half=(range.to-range.from)*factor/2;chart.timeScale().setVisibleLogicalRange({from:middle-half,to:middle+half});schedule();}
$('zoom-in').addEventListener('click',()=>zoom(.7));$('zoom-out').addEventListener('click',()=>zoom(1.4));
function renderEvents(){$('events').innerHTML=eventDisplayItems(project?[]:events,clock.state().mode,localZone).map(e=>`<li><time>${e.label}</time>${e.text}</li>`).join('');}
renderEvents();
$('display-clock').addEventListener('change',()=>clock.select($('display-clock').value===LOCAL_MODE?LOCAL_MODE:'utc'));
const observer=new ResizeObserver(()=>{resize();schedule();});observer.observe($('chart'));
window.chartStudy={ready:false,whenSettled,snapshot:()=>({projectBinding:project?structuredClone(project.binding):null,plotGeometry:plotGeometry(),interval,sourceResolutionSeconds:SOURCE_RESOLUTION_SECONDS,intervalResolution:structuredClone(intervalResolutionState),rows:current.length,volume:current.reduce((s,b)=>s+b.volume,0),smaVisible:$('sma').checked,rocVisible:$('roc').checked,scale:$('scale').value,logScale:structuredClone(logScaleState),markers:chartMarkers(interval,current),priceView:activePriceView,priceSeriesType:candles.seriesType(),priceSeriesOrder:candles.seriesOrder(),priceFormatSample:candles.priceFormatter().format(source.at(-1).close/PRICE_SCALE),renderedMarkers:mark.markers(),candles:candles.data(),volumeBars:volume.data(),flatSamples:current.filter(b=>b.close===b.open).map(b=>{const r=$('chart').getBoundingClientRect();return {time:b.time,x:r.x+chart.timeScale().timeToCoordinate(b.time),wickY:r.y+candles.priceToCoordinate((b.high+b.open)/2/PRICE_SCALE),volumeY:r.y+volume.priceToCoordinate(b.volume/2)};}),sma:ma,roc:momentum,common:structuredClone(common),additional:structuredClone(additional),bollingerVisible:$('bollinger').checked,macdVisible:$('macd').checked,bandSegments:bandLines.map(line=>line.data()),macdSegments:macdLines.map(line=>line.data()),signalSegments:signalLines.map(line=>line.data()),histogram:histogram.data(),macdRange:dchart.timeScale().getVisibleLogicalRange(),macdFirstObservedIndex:dchart.timeScale().timeToIndex(current[0].time,false),macdTimeDomainHidden:!macdTimeDomain.options().visible,domainCarriers:[['roc',rocTimeDomain],['rsi',rsiTimeDomain],['macd',macdTimeDomain]].map(([name,line])=>({name,hidden:!line.options().visible,autoscaleExcluded:line.options().autoscaleInfoProvider()===null,points:line.data()})),emaVisible:$('ema').checked,rsiVisible:$('rsi').checked,emaSegments:emaLines.map(line=>line.data()),rsiSegments:rsiLines.map(line=>line.data()),rsiRange:rchart.timeScale().getVisibleLogicalRange(),rsiFirstObservedIndex:rchart.timeScale().timeToIndex(current[0].time,false),rsiFirstValueIndex:common.rsi.find(p=>p.status==='available')?rchart.timeScale().timeToIndex(common.rsi.find(p=>p.status==='available').time,false):null,range:chart.timeScale().getVisibleLogicalRange(),library:L.version(),presentation:currentPresentation(),drawingProjections:structuredClone(projections),anchorRoundTrips:projections.map(d=>({id:d.id,anchors:d.anchors.map((a,i)=>{const point=d.points[i];return {original:a,time:point?timeAtLogical(logicalAtCoordinate(point.x,i=>chart.timeScale().logicalToCoordinate(i)),current,interval,bounds):null,priceUnits:point?candles.coordinateToPrice(point.y)*PRICE_SCALE:null};})}))}),dispose:()=>{disposed=true;for(const c of [chart,mchart,rchart,dchart])c.timeScale().unsubscribeSizeChange(queueGeometry);if(geometryFrame!==null)cancelAnimationFrame(geometryFrame);if(annotationFrame!==null)cancelAnimationFrame(annotationFrame);observer.disconnect();chart.remove();mchart.remove();rchart.remove();dchart.remove();}};
const startupIntent=presentationIntent;initializeAnnotations();await refresh();if(!devicePane&&!project&&startupIntent===presentationIntent)try{const saved=localStorage.getItem(STORAGE_KEY);if(saved!==null)await applyPresentation(parsePresentation(saved,bounds),'Restored same-origin browser presentation.',startupIntent);}catch(error){if(startupIntent===presentationIntent)drawingNotice('Saved presentation unavailable or invalid; current view retained. '+error.message,true);}if(!devicePane&&!project)libraryUI=initializeLibrary({bounds,current:currentPresentation,intent:()=>presentationIntent,invalidate:invalidatePresentation,apply:(value,message,generation)=>{presentationWork=applyPresentation(value,message,generation);return presentationWork;}});if(devicePane){document.body.classList.add('device-pane');$('save-presentation').disabled=true;$('restore-presentation').disabled=true;document.querySelector('.named-library').hidden=true;document.querySelector('.presentation-controls>p').textContent='Workspace pane: use the outer device Save to preserve settings. Export/import below still uses the unchanged single-chart v1–v5 presentation format. No legacy key is written here.';window.chartWorkspacePane=Object.freeze({compact:value=>{if(typeof value!=='boolean')throw Error('EXPLICIT_COMPACT_MODE_REQUIRED');document.body.classList.toggle('workspace-compact',value);resize();schedule();},claim:()=>invalidatePresentation(),read:()=>({text:JSON.stringify(currentPresentation()),intent:presentationIntent}),apply:(text,expectedIntent)=>{if(expectedIntent!==presentationIntent)throw Error('PANE_INTENT_CHANGED');const valid=parsePresentation(text,bounds),mine=invalidatePresentation();presentationWork=applyPresentation(valid,'Workspace presentation applied; legacy saves unchanged.',mine);presentationWork.catch(()=>drawingNotice('Workspace rendering unavailable; inspect the existing settings before continuing.',true));return {text:JSON.stringify(currentPresentation()),intent:mine};},settle:whenSettled,readView:readCurrentView,checkpoint:()=>{const prior=workingView();return expected=>restoreWorkingView(prior,expected);},flushView:()=>{chart.takeScreenshot();},checkView:text=>{const v=validateCurrentView(JSON.parse(text),viewSource,bounds,'single');checkWindow(v.windows);return true;},applyView:(text,expectedIntent)=>{if(expectedIntent!==presentationIntent)throw Error('PANE_INTENT_CHANGED');const mine=invalidatePresentation();presentationWork=beginCurrentView(JSON.parse(text),'Reviewed current view applied; legacy saves unchanged.',mine);presentationWork.catch(()=>drawingNotice('Current view unavailable. Review the retained settings.',true));return {intent:mine};}});}if(!devicePane)viewUI=mountCurrentViews({host:document.querySelector('main'),bounds,source:viewSource,kind:'single',current:readCurrentView,intent:()=>presentationIntent,invalidate:invalidatePresentation,apply:applyCurrentView,prepareCapture:()=>{chart.takeScreenshot();}});window.chartCurrentViews=Object.freeze({get key(){return viewUI?.key??null;},read:readCurrentView,snapshot:()=>viewUI?.snapshot()??null});window.chartStudy.ready=true;clock.markReady();

function invalidatePresentation(){presentationIntent++;if(devicePane||project)window.dispatchEvent(new Event('barkpresentationchange'));libraryUI?.changed();viewUI?.changed();presentationWork=Promise.resolve();return presentationIntent;}
function currentPresentation(){return presentation({interval:Number($('interval').value),scale:$('scale').value,sma:$('sma').checked,roc:$('roc').checked,showAnnotations:$('show-annotations').checked,ema:$('ema').checked,rsi:$('rsi').checked,bollinger:$('bollinger').checked,macd:$('macd').checked,priceView:$('price-view').value},drawingState.drawings,bounds);}
function drawingNotice(text,error=false){$('drawing-status').textContent=text;$('drawing-status').classList.toggle('error',error);}
function editorFields(){const type=$('drawing-type').value;$('second-anchor').hidden=type!=='trend';$('annotation-text-field').hidden=type!=='text';$('anchor-time-2').required=type==='trend';$('anchor-price-2').required=type==='trend';$('annotation-text').required=type==='text';}
function editorTime(t){return new Date(t*1000).toISOString().slice(0,19);}
function readAnchor(index){const text=$('anchor-time-'+index).value;if(!/^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d)?$/.test(text))throw Error('EXPLICIT_UTC_ANCHOR_REQUIRED');const stamp=Date.parse(text+'Z')/1000,raw=$('anchor-price-'+index).value;if(!/^(?:0|[1-9]\d{0,11})(?:\.\d{1,4})?$/.test(raw))throw Error('EXACT_PRICE_WITH_UP_TO_FOUR_DECIMALS_REQUIRED');const [whole,fraction='']=raw.split('.'),units=BigInt(whole)*BigInt(PRICE_SCALE)+BigInt(fraction.padEnd(4,'0'));return {time:stamp,priceUnits:Number(units)};}
function loadEditor(value=null){const first=value?.anchors[0]??{time:source[30].time,priceUnits:source[30].close},second=value?.anchors[1]??{time:source[80].time,priceUnits:source[80].close};$('drawing-type').value=value?.type??'horizontal';$('drawing-tone').value=value?.tone??'accent';for(const [index,a] of [[1,first],[2,second]]){$('anchor-time-'+index).value=editorTime(a.time);$('anchor-price-'+index).value=formatPriceUnits(a.priceUnits);}$('annotation-text').value=value?.text??'';$('apply-drawing').textContent=value?'Update selected drawing':'Add drawing';for(const id of ['drawing-type','drawing-tone','anchor-time-1','anchor-price-1','anchor-time-2','anchor-price-2','annotation-text','pick-anchor-1','pick-anchor-2','apply-drawing'])$(id).disabled=!!value?.locked;editorFields();}
function renderDrawingList(){const list=$('drawing-objects');list.replaceChildren();for(const d of drawingState.drawings){const item=document.createElement('li');item.className=d.id===drawingState.selectedId?'selected':'';const title=document.createElement('button');title.type='button';title.dataset.drawingId=d.id;title.textContent=d.id+' · '+d.type;title.setAttribute('aria-pressed',String(d.id===drawingState.selectedId));title.addEventListener('click',()=>{invalidatePresentation();drawingState=changeDrawing(drawingState,'select',{id:d.id},bounds);loadEditor(d);renderDrawingList();renderAnnotations();if(d.locked){list.querySelector('[aria-label="Unlock drawing edits '+d.id+'"]')?.focus();drawingNotice('Selected '+d.id+'. Drawing edits are locked; use Unlock drawing edits to edit.');}else $('drawing-type').focus();});item.append(title);const description=document.createElement('p');description.textContent=d.anchors.map(a=>new Date(a.time*1000).toISOString()+' / '+formatPriceUnits(a.priceUnits)+' MOCK-Q').join(' → ')+(d.type==='text'?' · '+d.text:'');item.append(description);const status=document.createElement('small');status.id='drawing-projection-'+d.id;item.append(status);const lockStatus=document.createElement('small');lockStatus.textContent=d.locked?' · Drawing edits locked':' · Drawing edits unlocked';item.append(lockStatus);const actions=document.createElement('div');actions.className='annotation-actions';for(const [label,action,payload] of [[d.hidden?'Show':'Hide','visibility',{id:d.id,hidden:!d.hidden}],[d.locked?'Unlock drawing edits':'Lock drawing edits','lock',{id:d.id,locked:!d.locked}],['Duplicate','duplicate',{id:d.id}],['Delete','delete',{id:d.id}]]){const button=document.createElement('button');button.type='button';button.textContent=label;button.setAttribute('aria-label',label+' '+d.id);if(action==='lock')button.setAttribute('aria-pressed',String(!!d.locked));if(action==='delete')button.disabled=!!d.locked;button.addEventListener('click',()=>{const applied=applyDrawingAction(action,payload);if((action==='duplicate'||action==='lock')&&applied)list.querySelector('[data-drawing-id="'+drawingState.selectedId+'"]')?.focus();if(action==='visibility'&&applied)list.querySelector('[aria-label="'+(payload.hidden?'Show':'Hide')+' '+payload.id+'"]')?.focus();if(action==='delete')$('objects-title').focus();});actions.append(button);}item.append(actions);list.append(item);}if(!drawingState.drawings.length){const item=document.createElement('li');item.textContent='No drawings.';list.append(item);}$('drawing-undo').disabled=!drawingState.undo.length;$('drawing-redo').disabled=!drawingState.redo.length;}
function applyDrawingAction(action,payload){invalidatePresentation();try{drawingState=action==='duplicate'?duplicateDrawing(drawingState,payload.id,currentPresentation().controls,bounds):changeDrawing(drawingState,action,payload,bounds);const selected=drawingState.drawings.find(d=>d.id===drawingState.selectedId);if(action!=='visibility')loadEditor(selected??null);renderDrawingList();renderAnnotations();drawingNotice(action==='duplicate'?'Duplicated '+payload.id+' as '+drawingState.selectedId+' at the same coordinates. Copy selected'+(selected?.locked?' and edits locked; unlock the copy before editing.':' for editing.')+' Original and chart data unchanged.':action==='lock'?(payload.locked?'Locked':'Unlocked')+' drawing edits for '+payload.id+'. Viewing and hiding remain available; this is not a security or financial lock.':'Drawing '+action+' applied locally. Chart data and orders are unchanged.');schedule();return true;}catch(error){drawingNotice('Drawing unchanged: '+error.message,true);return false;}}
function projected(a){if(!current?.length)return null;const logical=logicalAtTime(a.time,current,interval),x=coordinateAtLogical(logical,i=>chart.timeScale().logicalToCoordinate(i)),y=candles.priceToCoordinate(a.priceUnits/PRICE_SCALE);return Number.isFinite(x)&&Number.isFinite(y)?{x,y}:null;}
function renderAnnotations(){if(!$('drawing-overlay')||!current)return;const overlay=$('drawing-overlay'),size=chart.paneSize();overlay.setAttribute('viewBox',`0 0 ${size.width} ${size.height}`);overlay.style.width=size.width+'px';overlay.style.height=size.height+'px';overlay.replaceChildren();projections=[];for(const d of drawingState.drawings){const points=d.anchors.map(projected);let status=d.hidden||!$('show-annotations').checked?'Hidden':points.some(p=>p===null)?'Coordinates unavailable':points.some(p=>p.x<0||p.x>size.width||p.y<0||p.y>size.height)?'Outside or partly outside current view':'Visible';projections.push({id:d.id,type:d.type,anchors:structuredClone(d.anchors),points,status});const statusNode=$('drawing-projection-'+d.id);if(statusNode)statusNode.textContent=status;if(d.hidden||!$('show-annotations').checked||points.some(p=>p===null))continue;const color=d.tone==='accent'?'#d6ba89':'#b9b2a8',selected=d.id===drawingState.selectedId;let node;if(d.type==='text'){node=document.createElementNS('http://www.w3.org/2000/svg','text');node.setAttribute('x',points[0].x+5);node.setAttribute('y',points[0].y-5);node.setAttribute('font-size','13');node.setAttribute('paint-order','stroke');node.setAttribute('stroke','#131319');node.setAttribute('stroke-width','3');node.textContent=d.text;node.setAttribute('fill',color);}else{node=document.createElementNS('http://www.w3.org/2000/svg','line');node.setAttribute('x1',d.type==='horizontal'?0:points[0].x);node.setAttribute('x2',d.type==='horizontal'?size.width:points[1].x);node.setAttribute('y1',points[0].y);node.setAttribute('y2',d.type==='horizontal'?points[0].y:points[1].y);node.setAttribute('stroke',color);node.setAttribute('stroke-width',selected?'3':'2');}node.dataset.drawingId=d.id;overlay.append(node);}}
function annotationRepaint(){if(annotationFrame!==null)return;annotationFrame=requestAnimationFrame(()=>{annotationFrame=null;renderAnnotations();});}
function installPresentation(valid,next=restoreDrawings(valid,bounds)){$('interval').value=String(valid.controls.interval);$('scale').value=valid.controls.scale;$('sma').checked=valid.controls.sma;$('roc').checked=valid.controls.roc;$('show-annotations').checked=valid.controls.showAnnotations;$('ema').checked=valid.controls.ema;$('rsi').checked=valid.controls.rsi;$('bollinger').checked=valid.controls.bollinger;$('macd').checked=valid.controls.macd;$('price-view').value=valid.controls.priceView;drawingState=next;pickTarget=null;loadEditor();renderDrawingList();return refresh();}
async function applyPresentation(value,message,intent=presentationIntent){const valid=validatePresentation(value,bounds);await installPresentation(valid);renderAnnotations();if(intent===presentationIntent)drawingNotice(message);}
function initializeAnnotations(){
 loadEditor();renderDrawingList();
 for(const event of ['input','change'])$('drawing-form').addEventListener(event,()=>{invalidatePresentation();});
 $('drawing-type').addEventListener('change',editorFields);
 $('drawing-form').addEventListener('submit',event=>{event.preventDefault();try{const type=$('drawing-type').value,payload={type,anchors:type==='trend'?[readAnchor(1),readAnchor(2)]:[readAnchor(1)],text:type==='text'?$('annotation-text').value:'',tone:$('drawing-tone').value};applyDrawingAction(drawingState.selectedId?'edit':'create',drawingState.selectedId?{id:drawingState.selectedId,...payload}:payload);}catch(error){drawingNotice('Drawing unchanged: '+error.message,true);}});
 $('new-drawing').addEventListener('click',()=>{invalidatePresentation();drawingState=changeDrawing(drawingState,'select',{id:null},bounds);loadEditor();renderDrawingList();renderAnnotations();drawingNotice('New drawing. Existing objects remain unchanged.');});
 $('drawing-undo').addEventListener('click',()=>applyDrawingAction('undo',{}));$('drawing-redo').addEventListener('click',()=>applyDrawingAction('redo',{}));
 $('show-annotations').addEventListener('change',()=>{invalidatePresentation();renderAnnotations();schedule();});
 for(const index of [1,2])$('pick-anchor-'+index).addEventListener('click',()=>{invalidatePresentation();pickTarget=index;drawingNotice('Pick anchor '+index+' on the synthetic chart. This only fills the editable coordinate fields.');$('chart').scrollIntoView({block:'center'});});
 chart.subscribeClick(param=>{if(pickTarget===null||!param.point)return;const time=timeAtLogical(logicalAtCoordinate(param.point.x,i=>chart.timeScale().logicalToCoordinate(i)),current,interval,bounds),p=candles.coordinateToPrice(param.point.y);if(time===null||!Number.isFinite(p)||p<=0){drawingNotice('No valid time/price at that chart point. Existing anchors unchanged.',true);return;}$('anchor-time-'+pickTarget).value=editorTime(time);$('anchor-price-'+pickTarget).value=p.toFixed(4);pickTarget=null;drawingNotice('Chart coordinate copied. Review the exact UTC/price and add or update explicitly.');});
 for(const name of ['pointerdown','wheel'])$('chart').addEventListener(name,()=>{invalidatePresentation();},{passive:true});
 for(const name of ['wheel','pointermove','pointerup','touchmove'])$('chart').addEventListener(name,annotationRepaint,{passive:true});
 if(project){initializeProjectControls({reader:project,current:currentPresentation,intent:()=>presentationIntent,invalidate:invalidatePresentation,apply:(value,message,mine)=>{presentationWork=applyPresentation(value,message,mine);return presentationWork;},notice:drawingNotice});return;}
 $('save-presentation').addEventListener('click',()=>{if(devicePane){drawingNotice('Use the outer workspace Save. Legacy save unchanged.');return;}invalidatePresentation();try{localStorage.setItem(STORAGE_KEY,JSON.stringify(currentPresentation()));drawingNotice('Saved for this browser origin. Export for a restarted server with a new port.');}catch(error){drawingNotice('Local save unavailable; existing view retained. '+error.message,true);}});
 $('restore-presentation').addEventListener('click',()=>{if(devicePane){drawingNotice('Use the outer workspace saved-settings review. Legacy save unchanged.');return;}const intent=invalidatePresentation();presentationWork=(async()=>{try{const text=localStorage.getItem(STORAGE_KEY);if(text===null){drawingNotice('No saved presentation for this origin. Current view retained.');return;}await applyPresentation(parsePresentation(text,bounds),'Restored same-origin browser presentation.',intent);}catch(error){if(intent!==presentationIntent)return;drawingNotice('Restore rejected; current view and saved data retained. '+error.message,true);}})();});
 $('export-presentation').addEventListener('click',()=>{invalidatePresentation();try{const text=JSON.stringify(currentPresentation()),url=URL.createObjectURL(new Blob([text],{type:'application/json'})),link=document.createElement('a');link.href=url;link.download='Bark-SYNTHETIC-chart-presentation.json';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);drawingNotice('Exported controls and annotations only. No chart data, order or financial authority.');}catch(error){drawingNotice('Export rejected: '+error.message,true);}});
 $('import-presentation').addEventListener('change',event=>{const file=event.target.files?.[0];if(!file)return;const intent=invalidatePresentation();presentationWork=(async()=>{try{if(file.size>PRESENTATION_BYTES)throw Error('LOCAL_PRESENTATION_SIZE_LIMIT');const text=await file.text();if(intent!==presentationIntent)return;const valid=parsePresentation(text,bounds);await applyPresentation(valid,'Imported supported presentation. Existing browser save is unchanged until explicit Save.',intent);}catch(error){if(intent!==presentationIntent)return;drawingNotice('Import rejected; current valid view retained. '+error.message,true);}finally{if(event.target.files?.[0]===file)event.target.value='';}})();});
}

// Saved horizontal windows use the native logical scale, with exact source and interval binding.
function readCurrentView(){const p=currentPresentation(),range=chart.timeScale().getVisibleLogicalRange();if(!range)throw Error('CURRENT_VIEW_RANGE_UNAVAILABLE');return currentView(p,{kind:'logical',interval:p.controls.interval,from:range.from,to:range.to},viewSource,bounds);}
function checkWindow(value){validateWindow(value,value.interval);if(value.kind==='fit')return;const width=chart.timeScale().width(),spacing=width/(value.to-value.from+1),options=chart.timeScale().options(),count=aggregate(source,value.interval).length,max=options.maxBarSpacing>0?options.maxBarSpacing:width*.5;if(value.to<1||value.from>count-2||!Number.isFinite(spacing)||spacing<(options.minBarSpacing??.5)||spacing>max)throw Error('CURRENT_VIEW_WINDOW_UNREPRESENTABLE_AT_THIS_SIZE');}
// Converge the same native gutters used by the live renderer before judging exactness.
// This runs within the explicit load handler: no newer input can interleave with staging/rollback.
function flushViewGeometry(){let last=null;for(let n=0;n<8;n++){for(const [c,id]of [[chart,'chart'],[mchart,'momentum'],[rchart,'rsi-chart'],[dchart,'macd-chart']])if(c===chart||$(id).getClientRects().length)c.takeScreenshot();alignPlotGeometry();for(const [c,id]of [[chart,'chart'],[mchart,'momentum'],[rchart,'rsi-chart'],[dchart,'macd-chart']])if(c===chart||$(id).getClientRects().length)c.takeScreenshot();const next=JSON.stringify([chart,mchart,rchart,dchart].map(c=>[c.timeScale().width(),c.priceScale('right').width(),c.priceScale('right').options().minimumWidth]));if(next===last)return;last=next;}throw Error('CURRENT_VIEW_GEOMETRY_UNSETTLED');}
const exactWindow=(wanted,actual)=>wanted.kind==='fit'||actual&&Math.abs(actual.from-wanted.from)<1e-6&&Math.abs(actual.to-wanted.to)<1e-6;
function workingView(){return {presentation:currentPresentation(),drawings:structuredClone(drawingState),pickTarget,range:chart.timeScale().getVisibleLogicalRange(),minimumWidths:[chart,mchart,rchart,dchart].map(c=>c.priceScale('right').options().minimumWidth),editor:[...$('drawing-form').querySelectorAll('input,select')].map(e=>({id:e.id,value:e.value,checked:e.checked,disabled:e.disabled})),notice:$('drawing-status').textContent,noticeError:$('drawing-status').classList.contains('error')};}
function restoreWorkingView(prior,mine){if(mine!==presentationIntent)return;const restored=invalidatePresentation();for(const [i,c]of [chart,mchart,rchart,dchart].entries())c.priceScale('right').applyOptions({minimumWidth:prior.minimumWidths[i]});const work=installPresentation(prior.presentation,prior.drawings);loadEditor(drawingState.drawings.find(d=>d.id===drawingState.selectedId));for(const field of prior.editor){const e=$(field.id);e.value=field.value;e.checked=field.checked;e.disabled=field.disabled;}editorFields();pickTarget=prior.pickTarget;renderDrawingList();flushViewGeometry();if(prior.range)chart.timeScale().setVisibleLogicalRange(prior.range);flushViewGeometry();renderAnnotations();drawingNotice(prior.notice,prior.noticeError);void work.then(()=>{if(restored===presentationIntent){renderAnnotations();drawingNotice(prior.notice,prior.noticeError);}});return {intent:restored,exact:!prior.range||exactWindow({kind:'logical',...prior.range},chart.timeScale().getVisibleLogicalRange())};}
function beginCurrentView(value,message,mine=presentationIntent){const valid=validateCurrentView(value,viewSource,bounds,'single');if(mine!==presentationIntent)throw Error('CURRENT_VIEW_NEWER_INTENT');const prior=workingView();let work;const reject=error=>{if(mine===presentationIntent){const restored=restoreWorkingView(prior,mine);error.currentViewOwnedIntent=restored?.intent;if(restored&&!restored.exact)error.message='CURRENT_VIEW_PRIOR_WINDOW_UNCONFIRMED';}throw error;};try{work=installPresentation(valid.content);flushViewGeometry();checkWindow(valid.windows);if(valid.windows.kind==='logical')chart.timeScale().setVisibleLogicalRange({from:valid.windows.from,to:valid.windows.to});flushViewGeometry();if(!exactWindow(valid.windows,chart.timeScale().getVisibleLogicalRange()))throw Error('CURRENT_VIEW_WINDOW_NOT_EXACT');}catch(error){reject(error);}return (async()=>{try{await work;if(mine!==presentationIntent)return;await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));if(mine!==presentationIntent)return;flushViewGeometry();if(!exactWindow(valid.windows,chart.timeScale().getVisibleLogicalRange()))throw Error('CURRENT_VIEW_WINDOW_NOT_EXACT');renderAnnotations();drawingNotice(message);}catch(error){reject(error);}})();}
async function applyCurrentView(value,message,mine=presentationIntent){await beginCurrentView(value,message,mine);}
