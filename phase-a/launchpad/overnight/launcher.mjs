/** One bounded process for the existing local studies. No scheduler, proxy or external service. */
import {isAbsolute, join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {startHarness as startCreator} from './interface/server.mjs';
import {startHarness as startOrders} from './order-study/server.mjs';
import {startChartHarness} from './chart-study/server.mjs';
import {startBeneficiaryHarness} from './beneficiary-study/server.mjs';
import {startStudioHarness} from './creator-studio/server.mjs';
import {startCommunityHarness} from './community-study/server.mjs';
import {startNotificationHarness} from './notification-study/server.mjs';
import {startProgressionHarness} from './progression-study/server.mjs';
import {startWalletHarness} from './wallet-boundary-study/server.mjs';
import {startBoostHarness} from './boost-study/server.mjs';
import {startStatementHarness} from './cash-statement-study/server.mjs';
import {startAssistanceHarness} from './creation-assistance-study/server.mjs';
import {startWorkspaceIndex} from './workspace-index/server.mjs';

export async function startWorkspace({directory, chartBundle, includePreviews = false, includeCompanions = false} = {}) {
  if (typeof directory !== 'string' || !isAbsolute(directory) || resolve(directory) !== directory) {
    throw Error('EXPLICIT_NORMALIZED_ABSOLUTE_STUDY_DIRECTORY_REQUIRED');
  }
  if (chartBundle !== undefined && (typeof chartBundle !== 'string' || !isAbsolute(chartBundle))) {
    throw Error('EXPLICIT_ABSOLUTE_REVIEWED_BUNDLE_PATH_REQUIRED');
  }
  if (typeof includePreviews !== 'boolean') throw Error('EXPLICIT_PREVIEW_BOOLEAN_REQUIRED');
  if (typeof includeCompanions !== 'boolean') throw Error('EXPLICIT_COMPANION_BOOLEAN_REQUIRED');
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
    const beneficiaries = includePreviews ? await startBeneficiaryHarness() : null;
    if (beneficiaries) handles.push(beneficiaries);
    const studio = includePreviews ? await startStudioHarness() : null;
    if (studio) handles.push(studio);
    if (studio) creator.setRelatedStudioStudy({kind:'studio',origin:studio.origin});
    let companions = null;
    if (includeCompanions) {
      companions = {};
      for (const [kind, start, options] of [
        ['community', startCommunityHarness, {directory: join(directory, 'community-study')}],
        ['notifications', startNotificationHarness, {directory: join(directory, 'notification-study')}],
        ['progression', startProgressionHarness, {}],
        ['wallet', startWalletHarness, {directory: join(directory, 'wallet-boundary-study')}],
        ['boost', startBoostHarness, {directory: join(directory, 'boost-study')}],
        ['cash', startStatementHarness, {}],
        ['assistance', startAssistanceHarness, {}]
      ]) {
        const handle = await start(options);
        handles.push(handle);
        companions[kind] = handle;
      }
      creator.setRelatedCommunityStudy({kind:'community',origin:companions.community.origin});
      Object.freeze(companions);
    }
    const charts = chartBundle === undefined ? null : await startChartHarness({bundlePath: chartBundle});
    if (charts) {
      handles.push(charts);
      charts.setRelatedOrdersStudy({kind:'orders',origin:orders.origin});
      creator.setRelatedChartStudy({kind:'chart',origin:charts.origin});
    }
    const origins = {creator: creator.origin, orders: orders.origin, beneficiaries: beneficiaries?.origin ?? null,
      studio: studio?.origin ?? null, charts: charts?.origin ?? null};
    const index = includeCompanions ? await startWorkspaceIndex([
      {kind:'creator',origin:creator.origin}, {kind:'orders',origin:orders.origin},
      ...(beneficiaries ? [{kind:'beneficiaries',origin:beneficiaries.origin}] : []),
      ...(studio ? [{kind:'studio',origin:studio.origin}] : []),
      ...Object.entries(companions).map(([kind,handle])=>({kind,origin:handle.origin})),
      ...(charts ? [{kind:'charts',origin:charts.origin}] : [])
    ]) : null;
    if (index) {
      handles.push(index);
      for (const [kind,handle] of Object.entries(companions)) origins[kind] = handle.origin;
      origins.index = index.origin;
    }
    return {creator, orders, beneficiaries, studio, charts, companions, index, close, origins:Object.freeze(origins)};
  } catch (error) {
    try { await close(); } catch (cleanupError) {
      throw new AggregateError([error, cleanupError], 'LOCAL_STUDY_START_AND_CLEANUP_FAILED');
    }
    throw error;
  }
}

export function parseArguments(args) {
  const usage = () => { throw Error('USAGE: launcher.mjs --directory /absolute/synthetic-data [--chart-bundle /absolute/reviewed-bundle.js] [--include-previews] [--include-companions]'); };
  if (!Array.isArray(args) || args.some(value => typeof value !== 'string') || args.length < 2 || args[0] !== '--directory') usage();
  const result = {directory: args[1]};
  for (let i = 2; i < args.length; i++) {
    if (args[i] === '--include-previews' && result.includePreviews === undefined) result.includePreviews = true;
    else if (args[i] === '--include-companions' && result.includeCompanions === undefined) result.includeCompanions = true;
    else if (args[i] === '--chart-bundle' && result.chartBundle === undefined && i + 1 < args.length && !args[i + 1].startsWith('--')) result.chartBundle = args[++i];
    else usage();
  }
  return result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let workspace;
  try {
    workspace = await startWorkspace(parseArguments(process.argv.slice(2)));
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
    console.log(JSON.stringify({mode: 'LOCAL_SYNTHETIC_STUDIES_NO_SIGNING', ...workspace.origins,
      charts: workspace.origins.charts ?? 'NOT_STARTED_NO_BUNDLE_SUPPLIED', automaticStopMinutes: 60}));
  }
}
