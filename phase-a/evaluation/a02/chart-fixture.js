/* Newly authored synthetic-only library fixture; no financial state or external source. */
window.probe = { ready: false, timings: [] };
const container = document.querySelector('#chart');
const nextPaint = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
const points = Array.from({ length: 200 }, (_, index) => ({
  time: 1792886400 + index * 60,
  open: 100 + index / 10,
  high: 101 + index / 10,
  low: 99 + index / 10,
  close: 100.5 + index / 10,
}));
async function run() {
  const started = performance.now();
  const chart = LightweightCharts.createChart(container, { width: container.clientWidth, height: 300,
    layout: { attributionLogo: true }, timeScale: { timeVisible: true, secondsVisible: false } });
  const series = chart.addSeries(LightweightCharts.CandlestickSeries);
  series.setData([]);
  window.probe.emptyCount = series.data().length;
  series.setData(points);
  series.update({ ...points.at(-1), close: 120.5 });
  series.update({ time: points.at(-1).time + 60, open: 120, high: 122, low: 119, close: 121 });
  chart.timeScale().fitContent();
  await nextPaint();
  window.probe.timings.push({ operation: 'create_data_update_first_two_frames', milliseconds: performance.now() - started });
  window.probe.chart = chart;
  window.probe.series = series;
  window.probe.ready = true;
}
window.probe.resize = async () => {
  const started = performance.now();
  window.probe.chart.resize(container.clientWidth, 300);
  window.probe.chart.timeScale().fitContent();
  await nextPaint();
  window.probe.timings.push({ operation: 'resize_two_frames', milliseconds: performance.now() - started });
  return { container: container.clientWidth, canvas: window.probe.chart.takeScreenshot().width,
    overflow: document.documentElement.scrollWidth > innerWidth,
    timeCoordinate: window.probe.chart.timeScale().timeToCoordinate(points[100].time),
    priceCoordinate: window.probe.series.priceToCoordinate(110) };
};
window.probe.dispose = () => {
  const before = container.querySelectorAll('canvas').length;
  window.probe.chart.remove();
  return { before, after: container.querySelectorAll('canvas').length };
};
run().catch(error => { window.probe.error = error.message; throw error; });
