/** Prove equal package/source bytes give equal bundles across unrelated absolute roots. */
import { readFile, writeFile, mkdir, mkdtemp, rm, chmod, stat } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { buildGridBundle } from './grid-build.mjs';
const here = path.dirname(fileURLToPath(import.meta.url));
const [packageRootArg, kernelArg, mode] = process.argv.slice(2);
assert(packageRootArg && kernelArg && ['--verify', '--write'].includes(mode), 'Usage: test-build-determinism.mjs GRID_PACKAGES KERNEL_TS --verify|--write');
const packageRoot = path.resolve(packageRootArg), kernelPath = path.resolve(kernelArg);
execFileSync('python3', [path.join(here, 'prepare-grid-package.py'), '--root', packageRoot, '--verify'], { stdio: 'inherit' });
const a = await mkdtemp(path.join(tmpdir(), 'bark-grid-proof-a-'));
const b = await mkdtemp(path.join(tmpdir(), 'bark-grid-proof-b-longer-'));
const hash = data => createHash('sha256').update(data).digest('hex');
const start = new Date().toISOString();
try {
  const cases = [{ label: 'actual source worktree with external kernel source', sourceRoot: here, kernelPath, buildRoot: path.join(a, 'actual-worktree-build') }];
  for (const [prefix, suffix] of [[a, 'independent-source-one'], [b, 'deep/different-prefix/independent-source-two']]) {
    const sourceRoot = path.join(prefix, suffix), copiedKernel = path.join(prefix, suffix, 'kernel-source-in-another-location.ts');
    await mkdir(sourceRoot, { recursive: true });
    for (const name of ['grid-fixture.jsx', 'receipt-display.jsx', 'synthetic-feed-cases.js', 'GRID-PACKAGE-REVIEW.json']) await writeFile(path.join(sourceRoot, name), await readFile(path.join(here, name)));
    await writeFile(copiedKernel, await readFile(kernelPath));
    cases.push({ label: suffix, sourceRoot, kernelPath: copiedKernel, buildRoot: path.join(sourceRoot, 'private-build') });
  }
  // Include an independently copied read-only package input tree, not only source paths.
  const copiedPackages = path.join(b, 'read-only-package-input');
  const review = JSON.parse(await readFile(path.join(here, 'GRID-PACKAGE-REVIEW.json'), 'utf8'));
  for (const pkg of review.packages) for (const member of pkg.members) {
    const target = path.join(copiedPackages, member.path);
    await mkdir(path.dirname(target), { recursive: true });
    const data = await readFile(path.join(packageRoot, member.path));
    assert.equal(hash(data), member.sha256);
    await writeFile(target, data); await chmod(target, 0o444);
  }
  cases[1].packageRoot = copiedPackages;
  async function inputSnapshot(item) {
    const inputs = [path.join(item.sourceRoot, 'grid-fixture.jsx'), path.join(item.sourceRoot, 'receipt-display.jsx'), path.join(item.sourceRoot, 'synthetic-feed-cases.js'), path.join(item.sourceRoot, 'GRID-PACKAGE-REVIEW.json'), item.kernelPath, ...review.packages.flatMap(pkg => pkg.members.map(member => path.join(item.packageRoot || packageRoot, member.path)))];
    const result = {};
    for (const file of inputs) { const info = await stat(file); result[file] = { mode: info.mode, mtimeMs: info.mtimeMs, sha256: hash(await readFile(file)) }; }
    return result;
  }
  const builds = [];
  for (const item of cases) {
    const before = await inputSnapshot(item);
    const result = await buildGridBundle({ packageRoot, ...item });
    assert.deepEqual(await inputSnapshot(item), before, 'Supplied source/package inputs mutated');
    builds.push({ label: item.label, source_root: item.sourceRoot, kernel_path: item.kernelPath, build_root: item.buildRoot, package_root: item.packageRoot || packageRoot, supplied_inputs_unchanged: true, bundle_sha256: hash(result.bundle), legal_sha256: hash(result.legal), metadata_sha256: hash(JSON.stringify(result.metadata)), staged_inputs_sha256: hash(JSON.stringify(result.sourceHashes)), bytes: result.bundle.length, input_count: Object.keys(result.metadata.inputs).length, milliseconds: result.milliseconds });
  }
  for (const item of builds.slice(1)) for (const key of ['bundle_sha256', 'legal_sha256', 'metadata_sha256', 'staged_inputs_sha256', 'bytes', 'input_count']) assert.deepEqual(item[key], builds[0][key], `Cross-root drift: ${key}`);
  const fixed = { status: 'pass', builds_compared: 3, supplied_inputs_unchanged: true, bundle_sha256: builds[0].bundle_sha256, legal_sha256: builds[0].legal_sha256, metadata_sha256: builds[0].metadata_sha256, staged_inputs_sha256: builds[0].staged_inputs_sha256, build_helper_sha256: hash(await readFile(path.join(here, 'grid-build.mjs'))), test_harness_sha256: hash(await readFile(fileURLToPath(import.meta.url))) };
  const target = path.join(here, 'BUILD-DETERMINISM.json');
  if (mode === '--write') await writeFile(target, JSON.stringify({ ...fixed, start_utc: start, end_utc: new Date().toISOString(), builds, method: 'Same hash-checked content staged under stable relative src/node_modules/tools/out labels. Two fresh different absolute prefixes, three source locations and independent kernel paths. One independently copied package input tree has read-only files. Source/package content, modes and mtimes checked unchanged before/after each build. Private copied binary only; supplied input roots unchanged. No dropped or ignored bundle hash.' }, null, 2) + '\n');
  else { const previous = JSON.parse(await readFile(target, 'utf8')); for (const [key, value] of Object.entries(fixed)) assert.deepEqual(previous[key], value, 'Proof drift: ' + key + '; inspect before --write'); }
  console.log(JSON.stringify({ mode, ...fixed, scope: 'Build reproducibility for this pinned synthetic slice; not application/framework/performance qualification.' }, null, 2));
} finally {
  await rm(a, { recursive: true, force: true }); await rm(b, { recursive: true, force: true });
}
