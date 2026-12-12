/* All values are deterministic display fixtures, never live observations or policy selection. */
export const frozenNow = '2026-10-25T12:00:00.000Z';
export const assets = [
 {symbol:'ORBIT',name:'Orbit collective',price:'2.2480',change:'+12.4%',positive:true,state:'mock',tag:'SOLANA'},
 {symbol:'MOSS',name:'Moss protocol',price:'Unavailable',change:'—',state:'unavailable',tag:'SOLANA'},
 {symbol:'LUMA',name:'Luma studio',price:'1.6200',change:'Stale',state:'stale',tag:'ROBINHOOD'},
 {symbol:'TIDE',name:'Tide network',price:'0.8400',change:'−3.8%',state:'mock',tag:'BASE'},
 {symbol:'ECHO',name:'Echo lab',price:'Conflicting',change:'—',state:'conflicting',tag:'ETHEREUM'},
];
export const candles = Array.from({length:60},(_,i)=>{
 const mid=2+i*.0038+Math.sin(i*.53)*.027;
 const open=+(mid+Math.sin(i*.91)*.012).toFixed(4);
 const close=i===59?2.2480:+(mid+Math.cos(i*.72)*.014).toFixed(4);
 return {time:1792926060+i*60,open,close,high:+(Math.max(open,close)+.015).toFixed(4),low:+(Math.min(open,close)-.012).toFixed(4)};
});
export const positions=[{symbol:'ORBIT',quantity:'120',mark:'2.2480 TEST',pnl:'+24.80 TEST',positive:true,context:'Synthetic marked position'},{symbol:'TIDE',quantity:'80',mark:'0.8400 TEST',pnl:'−2.66 TEST',positive:false,context:'Synthetic marked position'}];
export const defaultLayout=[{i:'watchlist',x:0,y:0,w:2,h:17},{i:'chart',x:2,y:0,w:7,h:11},{i:'ticket',x:9,y:0,w:3,h:17},{i:'evidence',x:2,y:11,w:7,h:6},{i:'positions',x:0,y:17,w:8,h:7},{i:'planning',x:8,y:17,w:4,h:8}];
export const focusLayout=[{i:'chart',x:0,y:0,w:9,h:11},{i:'ticket',x:9,y:0,w:3,h:17},{i:'watchlist',x:0,y:11,w:3,h:6},{i:'evidence',x:3,y:11,w:6,h:6},{i:'positions',x:0,y:17,w:8,h:7},{i:'planning',x:8,y:17,w:4,h:8}];
// Presentation-only sign classification: no accounting, valuation or policy arithmetic.
export function financialTone(value){
 const match=String(value).trim().match(/^([+−-]?)(\d+(?:\.\d+)?)(?:%| TEST)?$/);
 if(!match||!/[1-9]/.test(match[2]))return 'neutral';
 return match[1]==='-'||match[1]==='−'?'negative':'positive';
}
export const financialClass=value=>financialTone(value)==='positive'?'financial-positive':financialTone(value)==='negative'?'financial-loss':'';
