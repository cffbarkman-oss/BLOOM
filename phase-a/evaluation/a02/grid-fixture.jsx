/* Newly authored generic synthetic comparison slice. No upstream application code. */
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import GridLayout from 'react-grid-layout';
import { syntheticFeedCases } from './synthetic-feed-cases.js';
import { ReceiptDisplay, assertReceiptObservation } from './receipt-display.jsx';
import { initial, reserve, simulateReceipt, resume, spendable, evidence } from 'bark-kernel';
const defaultLayout = [{ i: 'table', x: 0, y: 0, w: 5, h: 8 }, { i: 'chart', x: 5, y: 0, w: 7, h: 10 }, { i: 'evidence', x: 0, y: 10, w: 12, h: 8 }];
const feedProbeEnabled = document.body.dataset.syntheticFeed === 'enabled';
const fixtureAmount = document.body.dataset.syntheticAmount || '1000000';
const fixtureFee = document.body.dataset.syntheticFee || '1';
const fixtureId = document.body.dataset.syntheticId || 'grid-order';
const frozenNow = '2026-10-25T12:00:00.000Z';
const safeClone = value => JSON.parse(JSON.stringify(value));
const validLayout = value => Array.isArray(value) && value.length === 3 && new Set(value.map(x => x.i)).size === 3 && value.every(x => ['table', 'chart', 'evidence'].includes(x.i) && ['x', 'y', 'w', 'h'].every(k => Number.isInteger(x[k]) && x[k] >= 0) && x.w >= 2 && x.h >= 4 && x.x + x.w <= 12);
function Chart({ feed }) {
  const holder = useRef();
  const chartApi = useRef();
  const previous = useRef([]);
  useEffect(() => {
    const chart = LightweightCharts.createChart(holder.current, { width: holder.current.clientWidth, height: holder.current.clientHeight, layout: { attributionLogo: true } });
    const series = chart.addSeries(LightweightCharts.CandlestickSeries);
    series.setData(feed ? feed.bars.map(bar => ({ ...bar })) : Array.from({ length: 30 }, (_, n) => ({ time: 1792886400 + n * 60, open: 100 + n, high: 102 + n, low: 99 + n, close: 101 + n })));
    chart.timeScale().fitContent();
    const observer = new ResizeObserver(() => { chart.resize(holder.current.clientWidth, holder.current.clientHeight); chart.timeScale().fitContent(); });
    observer.observe(holder.current);
    chartApi.current = { chart, series };
    window.gridProbe.chart = { version: LightweightCharts.version(), records: series.data().length };
    return () => { observer.disconnect(); chart.remove(); chartApi.current = null; };
  }, []);
  useEffect(() => {
    if (!feed || !chartApi.current) return;
    const { chart, series } = chartApi.current;
    const append = feed.bars.length === previous.current.length + 1 && JSON.stringify(feed.bars.slice(0, -1)) === JSON.stringify(previous.current);
    if (append) series.update({ ...feed.bars.at(-1) }); else series.setData(feed.bars.map(bar => ({ ...bar })));
    previous.current = [...feed.bars];
    chart.timeScale().fitContent();
    window.gridProbe.feedSnapshot = () => ({ id: feed.id, state: feed.state, source: feed.source, observedAt: feed.observedAt, chartData: series.data(), operation: append ? 'append' : 'replace' });
  }, [feed]);
  return <div ref={holder} className="chart-holder" aria-label="Synthetic OHLC display" />;
}
function App() {
  const [owner, setOwner] = useState('synthetic-alex');
  const [mode, setMode] = useState('demo');
  const [account, setAccount] = useState(() => initial('demo', 'synthetic-alex'));
  const [layout, setLayout] = useState(defaultLayout);
  const [feedIndex, setFeedIndex] = useState(0);
  const [expired, setExpired] = useState(false);
  const [receiptView, setReceiptView] = useState('actual');
  const [notice, setNotice] = useState('Synthetic study. No live account or provider.');
  const [width, setWidth] = useState(960);
  const container = useRef();
  const mobile = width < 600;
  const stateKey = (o = owner, m = mode) => `bark-grid-probe:v1:${o}:${m}`;
  const layoutKey = (o = owner, m = mode) => `bark-grid-probe:layout:v1:${o}:${m}`;
  useLayoutEffect(() => {
    const resize = () => setWidth(container.current.clientWidth);
    resize(); window.addEventListener('resize', resize);
    return () => window.removeEventListener('resize', resize);
  }, []);
  function changeContext(nextOwner, nextMode) {
    let nextAccount, nextLayout, nextNotice;
    try {
      const saved = localStorage.getItem(stateKey(nextOwner, nextMode));
      nextAccount = saved ? resume(saved) : initial(nextMode, nextOwner);
      if (nextAccount.account.owner !== nextOwner || nextAccount.account.mode !== nextMode) throw new Error('Foreign synthetic state');
      const savedLayout = localStorage.getItem(layoutKey(nextOwner, nextMode));
      nextLayout = savedLayout ? JSON.parse(savedLayout) : safeClone(defaultLayout);
      if (!validLayout(nextLayout)) throw new Error('Invalid local layout');
      nextNotice = 'Synthetic profile/mode restored. Local storage is user-modifiable, not authentication.';
    } catch (error) {
      nextAccount = initial(nextMode, nextOwner); nextLayout = safeClone(defaultLayout);
      nextNotice = `Local study state rejected: ${error.message}`;
    }
    // Commit identity, mode and their displayed fixture together; never render old account under a new label.
    setOwner(nextOwner); setMode(nextMode); setAccount(nextAccount); setLayout(nextLayout); setNotice(nextNotice); setReceiptView('actual'); setExpired(false);
  }
  useEffect(() => { changeContext(owner, mode); }, []);
  useEffect(() => {
    window.gridProbe.snapshot = () => ({ owner, mode, accountOwner: account.account.owner, accountMode: account.account.mode, balance: spendable(account).toString(), entries: account.entries.length, receipt: account.entries.at(-1)?.receipt || null, layout: layout.map(({ i, x, y, w, h }) => ({ i, x, y, w, h })), mobile, serializedJournal: JSON.stringify(account) });
    window.gridProbe.assertReceiptObservation = assertReceiptObservation;
    window.gridProbe.feedFixtureJson = () => JSON.stringify(syntheticFeedCases);
    window.gridProbe.ready = true;
  });
  function act(receipt = false) {
    try {
      if (account.account.owner !== owner || account.account.mode !== mode) throw new Error('Profile/mode switch still restoring');
      const next = receipt ? simulateReceipt(account, fixtureId) : reserve(account, { id: fixtureId, actor: owner, account: account.account.id, mode, amount: fixtureAmount, fee: fixtureFee, quoteExpires: expired ? '2026-10-25T11:59:00.000Z' : '2026-10-25T12:01:00.000Z', policyVersion: 1 }, frozenNow);
      localStorage.setItem(stateKey(), JSON.stringify(next));
      setAccount(next); setNotice('Synthetic action saved; no provider or financial side effect.');
    } catch (error) { setNotice(`Denied: ${error.message}`); }
  }
  function saveLayout() {
    try { localStorage.setItem(layoutKey(), JSON.stringify(layout)); setNotice('Desktop layout saved for this synthetic profile/mode.'); }
    catch (error) { setNotice(`Layout not saved: ${error.message}`); }
  }
  function wider() {
    setLayout(previous => previous.map(item => item.i === 'chart' ? { ...item, x: 0, y: 8, w: Math.min(item.w + 1, 12) } : item.i === 'evidence' ? { ...item, y: 18 } : item));
  }
  const desktopLayout = feedProbeEnabled ? layout.map(item => item.i === 'chart' ? { ...item, h: 18 } : item.i === 'evidence' ? { ...item, y: Math.max(item.y, 18) } : item) : layout;
  let nextMobileRow = 0;
  const shownLayout = mobile ? [...desktopLayout].sort((a, b) => a.y - b.y || a.x - b.x).map(item => {
    const h = feedProbeEnabled && item.i === 'chart' ? 18 : 10;
    const next = { ...item, x: 0, y: nextMobileRow, w: 1, h }; nextMobileRow += h; return next;
  }) : desktopLayout;
  const order = [...shownLayout].sort((a, b) => a.y - b.y || a.x - b.x).map(item => item.i);
  const latest = account.entries.at(-1);
  const receiptStatus = receiptView !== 'actual' ? receiptView : latest?.status === 'simulated' ? 'simulated' : latest ? 'reserved' : 'not_submitted';
  const receiptObservation = { profile: owner, mode, correlationId: fixtureId, status: receiptStatus, receiptId: receiptStatus === 'simulated' ? latest.receipt : null, source: 'synthetic-receipt-fixture', observedAt: latest ? frozenNow : null, detail: receiptView !== 'actual' ? 'Manual display-only uncertainty/denial example; the synthetic ledger is unchanged and no provider was queried.' : 'Read-only presentation of the local synthetic kernel result; no external transaction was submitted.' };
  const feed = feedProbeEnabled ? syntheticFeedCases[feedIndex] : null;
  const panels = {
    table: <><h2>Table / simulated action</h2><p>TEST base units: <output id="balance" data-owner={account.account.owner} data-mode={account.account.mode}>{spendable(account).toString()}</output></p><p>One TEST = 1,000,000 fixture units. Reservation amount: {fixtureAmount} TEST base units. Cost: {fixtureFee} TEST base units; no product fee selected.</p><label><input id="expired" type="checkbox" checked={expired} onChange={e => setExpired(e.target.checked)} /> Use expired quote fixture</label><button id="reserve" onClick={() => act()}>Reserve fixture amount</button><button id="receipt" onClick={() => act(true)}>Simulate receipt</button><p id="outcome">{account.entries.at(-1)?.receipt || 'No simulated receipt'}</p><label>Display-only example <select id="receipt-view" value={receiptView} onChange={e => setReceiptView(e.target.value)}><option value="actual">Current synthetic kernel result</option><option value="unknown">Manual unknown example</option><option value="denied">Manual denial example</option></select></label><ReceiptDisplay observation={receiptObservation} /><table><caption>Synthetic assets</caption><tbody><tr><th>Asset</th><th>Display price</th></tr><tr><td>TEST</td><td>100 display units</td></tr></tbody></table></>,
    chart: <><h2>Chart / synthetic display</h2>{feed && <div><p id="feed-state">SYNTHETIC FEED FIXTURE — {feed.state.toUpperCase()}</p><p id="feed-value">{feed.bars.length ? `Last mock display value: ${feed.bars.at(-1).close}` : 'Price unavailable; no observation'}</p><details id="feed-evidence"><summary>Inspect synthetic source and freshness</summary><p>{feed.reason}</p><p>Source: {feed.source}; observed: {feed.observedAt || 'unavailable'}. No live source or trading inference.</p></details><button id="feed-next" disabled={feedIndex === syntheticFeedCases.length - 1} onClick={() => setFeedIndex(index => Math.min(index + 1, syntheticFeedCases.length - 1))}>Advance one finite fixture event</button></div>}<Chart feed={feed} /></>,
    evidence: <><h2>Evidence</h2>{evidence.map(item => <details key={item.area}><summary>{item.area}: {item.state}</summary><p>{item.value}; source {item.source}; observed {item.observedAt || 'unavailable'}</p></details>)}<p>Missing evidence does not imply safety. Risk is separate from profitability.</p></>,
  };
  return <><h1>Generic synthetic grid comparison</h1><p>This technical slice is not a Bark art direction, a live interface or production authentication.</p><label>Profile <select id="profile" value={owner} onChange={e => changeContext(e.target.value, mode)}><option>synthetic-alex</option><option>synthetic-jamie</option></select></label><label>Mode <select id="mode" value={mode} onChange={e => changeContext(owner, e.target.value)}><option>demo</option><option>practice</option><option>event_paper</option></select></label><button id="wider" onClick={wider} disabled={mobile}>Widen chart (keyboard alternative)</button><button id="save-layout" onClick={saveLayout}>Save desktop layout</button><p id="notice" role="status">{notice}</p><div ref={container} className="grid-container"><GridLayout width={width} cols={mobile ? 1 : 12} rowHeight={30} margin={[10, 10]} layout={shownLayout} draggableHandle=".panel-handle" isDraggable={!mobile} isResizable={!mobile} onLayoutChange={next => { if (!mobile) setLayout(next.map(({ i, x, y, w, h }) => ({ i, x, y, w, h }))); }}>{order.map(id => <section key={id} data-panel={id} className={id === 'chart' ? 'chart-panel' : undefined}><div className="panel-handle">{id} panel — drag handle</div>{panels[id]}</section>)}</GridLayout></div><pre>TradingView Lightweight Charts™{`\n`}Copyright (с) 2025 TradingView, Inc. https://www.tradingview.com/</pre><p><a href="https://www.tradingview.com/" rel="noopener noreferrer">Charting by TradingView</a>; Apache-2.0. Grid/React dependency MIT texts retained with package review. No production distribution clearance claimed.</p></>;
}
window.gridProbe = { ready: false };
createRoot(document.getElementById('app')).render(<App />);
