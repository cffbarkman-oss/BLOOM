/** One bounded process for the existing local studies. No scheduler, proxy or external service. */
import {isAbsolute, join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {startHarness as startCreator} from './interface/server.mjs';
import {startHarness as startOrders} from './order-study/server.mjs';
import {startChartHarness} from './chart-study/server.mjs';

export async function startWorkspace({directory, chartBundle} = {}) {
  if (typeof directory !== 'string' || !isAbsolute(directory) || resolve(directory) !== directory) {
    throw Error('EXPLICIT_NORMALIZED_ABSOLUTE_STUDY_DIRECTORY_REQUIRED');
  }
  if (chartBundle !== undefined && (typeof chartBundle !== 'string' || !isAbsolute(chartBundle))) {
    throw Error('EXPLICIT_ABSOLUTE_REVIEWED_BUNDLE_PATH_REQUIRED');
  }
  const handles = [];
  let closePromise;
  const close = () => closePromise ??= (async () => {
    const results = await Promise.allSettled(handles.map(handle => handle.close()));
    const failures = results.filter(result => result.status === 'rejected').map(result => result.reason);
    if (failures.length) throw new AggregateError(failures, 'LOCAL_STUDY_CLEANUP_FAILED');
  })();
  try {
    const creator = await startCreator({directory: join(directory, 'creator-study')});
    handles.push(creator);
    const orders = await startOrders({directory: join(directory, 'order-study')});
    handles.push(orders);
    creator.setNavigation({kind:'orders',origin:orders.origin});
    orders.setNavigation({kind:'creator',origin:creator.origin});
    const charts = chartBundle === undefined ? null : await startChartHarness({bundlePath: chartBundle});
    if (charts) handles.push(charts);
    return {creator, orders, charts, close,
      origins: Object.freeze({creator: creator.origin, orders: orders.origin, charts: charts?.origin ?? null})};
  } catch (error) {
    try { await close(); } catch (cleanupError) {
      throw new AggregateError([error, cleanupError], 'LOCAL_STUDY_START_AND_CLEANUP_FAILED');
    }
    throw error;
  }
}

export function parseArguments(args) {
  if (![2, 4].includes(args.length) || args[0] !== '--directory' ||
      (args.length === 4 && args[2] !== '--chart-bundle')) {
    throw Error('USAGE: launcher.mjs --directory /absolute/synthetic-data [--chart-bundle /absolute/reviewed-bundle.js]');
  }
  return {directory: args[1], ...(args.length === 4 ? {chartBundle: args[3]} : {})};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let workspace;
  try {
    workspace = await startWorkspace(parseArguments(process.argv.slice(2)));
    console.log(JSON.stringify({mode: 'LOCAL_SYNTHETIC_STUDIES_NO_SIGNING', ...workspace.origins,
      charts: workspace.origins.charts ?? 'NOT_STARTED_NO_BUNDLE_SUPPLIED', automaticStopMinutes: 60}));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
  if (workspace) {
    let stopping = false;
    const stop = async () => {
      if (stopping) return;
      stopping = true;
      clearTimeout(timer);
      try { await workspace.close(); } catch (error) { console.error(error.message); process.exitCode = 1; }
    };
    const timer = setTimeout(stop, 60 * 60 * 1000);
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
  }
}
