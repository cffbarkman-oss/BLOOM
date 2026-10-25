/** Deterministic private staging for the reviewed grid experiment; no install hooks. */
import { readFile, writeFile, mkdir, chmod } from 'node:fs/promises';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
const hash = data => createHash('sha256').update(data).digest('hex');
export async function buildGridBundle({ sourceRoot, packageRoot, kernelPath, buildRoot }) {
  await mkdir(buildRoot); // Fresh private directory required, never overwrite supplied inputs.
  const review = JSON.parse(await readFile(path.join(sourceRoot, 'GRID-PACKAGE-REVIEW.json'), 'utf8'));
  const sourceHashes = {};
  async function stage(label, data, expectedHash) {
    assert(!path.isAbsolute(label) && !label.split('/').includes('..'));
    const digest = hash(data);
    if (expectedHash) assert.equal(digest, expectedHash, `Reviewed package drift: ${label}`);
    const target = path.join(buildRoot, label);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, data);
    assert.equal(hash(await readFile(target)), digest, `Private copy drift: ${label}`);
    sourceHashes[label] = digest;
    return target;
  }
  for (const name of ['grid-fixture.jsx', 'receipt-display.jsx', 'synthetic-feed-cases.js']) await stage('src/' + name, await readFile(path.join(sourceRoot, name)));
  await stage('src/kernel.ts', await readFile(kernelPath));
  for (const pkg of review.packages.filter(item => item.role === 'runtime')) {
    for (const member of pkg.members) await stage(member.path, await readFile(path.join(packageRoot, member.path)), member.sha256);
  }
  const native = review.packages.find(item => item.name === '@esbuild/linux-x64');
  const member = native.members.find(item => item.path.endsWith('/bin/esbuild'));
  const binary = await stage('tools/esbuild', await readFile(path.join(packageRoot, member.path)), member.sha256);
  await chmod(binary, 0o700); // Only this private copy is made executable.
  assert.equal(execFileSync(binary, ['--version'], { encoding: 'utf8' }).trim(), '0.28.2');
  const started = performance.now();
  execFileSync(binary, ['src/grid-fixture.jsx', '--bundle', '--platform=browser', '--format=iife', '--target=es2022', '--define:process.env.NODE_ENV="production"', '--alias:bark-kernel=./src/kernel.ts', '--legal-comments=linked', '--log-level=error', '--outfile=out/grid.js', '--metafile=out/build.json'], { cwd: buildRoot, env: { ...process.env, NODE_PATH: '' }, encoding: 'utf8' });
  const milliseconds = performance.now() - started;
  const bundle = await readFile(path.join(buildRoot, 'out/grid.js'));
  const legal = await readFile(path.join(buildRoot, 'out/grid.js.LEGAL.txt'));
  const metadata = JSON.parse(await readFile(path.join(buildRoot, 'out/build.json'), 'utf8'));
  assert(Object.keys(metadata.inputs).every(name => !path.isAbsolute(name) && !name.startsWith('..')), 'Only stable relative source labels allowed');
  return { bundle, legal, metadata, milliseconds, sourceHashes: Object.fromEntries(Object.entries(sourceHashes).sort()) };
}
