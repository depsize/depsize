import assert from 'node:assert/strict';
import { test } from 'node:test';
import { gzipSync } from 'node:zlib';
import { DepsizeError, estimateAdd } from 'depsize';
import { maxSatisfying, parseRange, satisfies } from '../dist/semver.js';
import { parseSpec, tarballSize } from '../dist/estimate.js';
import { run } from '../dist/cli-run.js';
import { io, project } from './helpers.js';

test('satisfies: npm range syntax', () => {
  const cases = [
    ['1.2.3', '^1.0.0', true],
    ['2.0.0', '^1.0.0', false],
    ['0.2.5', '^0.2.3', true],
    ['0.3.0', '^0.2.3', false],
    ['0.0.3', '^0.0.3', true],
    ['0.0.4', '^0.0.3', false],
    ['0.0.9', '^0.0', true],
    ['0.1.0', '^0.0', false],
    ['1.9.9', '^1', true],
    ['0.9.0', '^0', true],
    ['1.5.0', '^1.2', true],
    ['1.2.9', '~1.2.3', true],
    ['1.3.0', '~1.2.3', false],
    ['1.3.0', '~1.2', false],
    ['1.9.0', '~1', true],
    ['1.2.9', '~>1.2.3', true],
    ['1.4.0', '1.x', true],
    ['1.2.7', '1.2.x', true],
    ['1.3.0', '1.2', false],
    ['1.0.0', '1', true],
    ['5.0.0', '*', true],
    ['5.0.0', '', true],
    ['5.0.0', 'x', true],
    ['1.2.3', '=1.2.3', true],
    ['1.2.3', 'v1.2.3', true],
    ['1.2.4', '1.2.3', false],
    ['2.0.0', '>1.2.3', true],
    ['1.2.3', '>1.2.3', false],
    ['1.3.0', '>1.2', true],
    ['1.2.9', '>1.2', false],
    ['2.0.0', '>1', true],
    ['1.9.0', '>1', false],
    ['1.2.0', '>=1.2', true],
    ['1.1.9', '<1.2', true],
    ['1.2.0', '<1.2', false],
    ['0.9.0', '<1', true],
    ['1.2.3', '<=1.2.3', true],
    ['1.2.9', '<=1.2', true],
    ['1.3.0', '<=1.2', false],
    ['1.9.0', '<=1', true],
    ['1.2.2', '<1.2.3', true],
    ['1.5.0', '>=1.2.3 <2.0.0', true],
    ['1.5.0', '>= 1.2.3 < 2', true],
    ['2.0.0', '>=1.2.3 <2.0.0', false],
    ['3.0.0', '^1.0.0 || ^3.0.0', true],
    ['2.0.0', '^1.0.0 || ^3.0.0', false],
    ['1.5.0', '1.2.3 - 2.3.4', true],
    ['2.3.5', '1.2.3 - 2.3.4', false],
    ['2.9.0', '1.2 - 2', true],
    ['3.0.0', '1.2 - 2', false],
    ['1.0.0', '<*', false],
    // prereleases only match a range that names one for the same version
    ['2.0.0-beta.1', '^1.0.0', false],
    ['1.3.0-beta.1', '^1.2.0', false],
    ['1.2.3-beta.3', '^1.2.3-beta.2', true],
    ['1.2.4-beta.1', '^1.2.3-beta.2', false],
    ['1.2.3-beta.1', '^1.2.3-beta.2', false],
    ['1.2.3', '^1.2.3-beta.2', true],
    ['1.0.0-rc.1', '1.0.0-rc.1', true],
    ['1.0.0-alpha', '>=1.0.0-0', true],
    // not versions or ranges
    ['banana', '^1.0.0', false],
    ['1.0.0', 'latest', false],
    ['1.0.0', 'github:user/repo', false],
    ['1.0.0', '^1.0.0 - 2', false],
  ];
  for (const [version, range, expected] of cases) {
    assert.equal(satisfies(version, range), expected, `${version} ${range}`);
  }
  assert.equal(parseRange('latest'), null);
  assert.equal(parseRange('file:../x'), null);
});

test('maxSatisfying orders numerically and by prerelease', () => {
  const versions = ['1.2.0', '1.10.0', '1.9.0', '2.0.0-rc.1', '2.0.0-rc.10', '2.0.0-rc.2', 'not-a-version'];
  assert.equal(maxSatisfying(versions, '^1.0.0'), '1.10.0');
  assert.equal(maxSatisfying(versions, '>=2.0.0-rc.1'), '2.0.0-rc.10');
  assert.equal(maxSatisfying(['1.0.0-alpha', '1.0.0-alpha.1', '1.0.0-1', '1.0.0-beta'], '>=1.0.0-0'), '1.0.0-beta');
  assert.equal(maxSatisfying(['1.0.0-1', '1.0.0-alpha'], '>=1.0.0-0 <1.0.0-b'), '1.0.0-alpha');
  assert.equal(maxSatisfying(versions, '^3'), null);
  assert.equal(maxSatisfying(versions, 'latest'), null);
});

test('parseSpec', () => {
  assert.deepEqual(parseSpec('axios'), { name: 'axios', range: 'latest' });
  assert.deepEqual(parseSpec('react@^18'), { name: 'react', range: '^18' });
  assert.deepEqual(parseSpec('@types/node'), { name: '@types/node', range: 'latest' });
  assert.deepEqual(parseSpec('@types/node@22'), { name: '@types/node', range: '22' });
  assert.deepEqual(parseSpec('x@'), { name: 'x', range: 'latest' });
  assert.throws(() => parseSpec('../evil'), DepsizeError);
  assert.throws(() => parseSpec('https://example.com/x.tgz'), DepsizeError);
});

/** Builds a tarball with the given files. */
function tgz(files, { oldStyle = false } = {}) {
  const blocks = [];
  for (const [name, size] of Object.entries(files)) {
    const header = Buffer.alloc(512);
    header.write(name, 0);
    header.write(size.toString(8).padStart(11, '0') + (oldStyle ? ' ' : '\0'), 124);
    header[156] = oldStyle ? 0 : 0x30;
    blocks.push(header, Buffer.alloc(Math.ceil(size / 512) * 512));
  }
  const dir = Buffer.alloc(512);
  dir.write('package/lib/', 0);
  dir.write('00000000000\0', 124);
  dir[156] = 0x35; // a directory entry has no size of its own
  blocks.push(dir, Buffer.alloc(1024));
  return gzipSync(Buffer.concat(blocks));
}

/** A fake registry. `packages` maps name → { versions: { '1.0.0': manifest }, tags }. */
function registry(packages, tarballs = {}) {
  const requests = [];
  const fetch = async (url, init) => {
    requests.push(url);
    const path = new URL(url).pathname.slice(1);
    if (path.startsWith('tarballs/')) {
      const body = tarballs[path.slice('tarballs/'.length)];
      return body ? new Response(body) : new Response('missing', { status: 404 });
    }
    assert.match(init.headers.accept, /application\/vnd\.npm\.install-v1\+json/);
    const name = decodeURIComponent(path);
    if (name === 'broken') return new Response('oops', { status: 500 });
    if (name === 'offline') throw new Error('getaddrinfo ENOTFOUND');
    const pkg = packages[name];
    if (!pkg) return new Response('{}', { status: 404 });
    const versions = Object.fromEntries(
      Object.entries(pkg.versions).map(([version, manifest]) => [
        version,
        { name, version, ...manifest, dist: manifest.dist ?? { unpackedSize: manifest.size ?? 1000 } },
      ]),
    );
    const latest = pkg.tags?.latest ?? Object.keys(versions).at(-1);
    return Response.json({ 'dist-tags': { latest, ...pkg.tags }, versions });
  };
  return { fetch, requests };
}

const otherOs = process.platform === 'win32' ? 'linux' : 'win32';

const REGISTRY = {
  app: {
    versions: {
      '1.0.0': { size: 100, dependencies: { shared: '^1.0.0' } },
      '2.0.0': {
        size: 200,
        dependencies: { shared: '^1.0.0', helper: '~2.1.0', native: '1.0.0' },
        optionalDependencies: { native: '1.0.0', 'native-other': '1.0.0', missing: '1.0.0' },
        peerDependencies: { host: '>=1', optionalhost: '1' },
        peerDependenciesMeta: { optionalhost: { optional: true } },
      },
      '3.0.0-beta.1': { size: 300 },
    },
    tags: { latest: '2.0.0', next: '3.0.0-beta.1' },
  },
  shared: {
    versions: { '1.0.0': { size: 10 }, '1.5.0': { size: 15 }, '2.0.0': { size: 20 } },
    tags: { latest: '2.0.0' },
  },
  helper: {
    versions: {
      '2.1.0': { size: 30 },
      '2.1.4': { size: 34, dependencies: { git: 'github:u/r', alias: 'npm:shared@^2' } },
    },
  },
  native: { versions: { '1.0.0': { size: 5000, os: [process.platform] } } },
  'native-other': { versions: { '1.0.0': { size: 9000, os: [otherOs] } } },
  host: { versions: { '1.0.0': { size: 40 } } },
  optionalhost: { versions: { '1.0.0': { size: 99999 } } },
  old: {
    versions: { '0.1.0': { dist: { tarball: 'https://registry.example/tarballs/old.tgz' }, deprecated: 'use new' } },
  },
  gone: { versions: { '0.1.0': { dist: { tarball: 'https://registry.example/tarballs/gone.tgz' } } } },
  nodist: { versions: { '0.1.0': { dist: {} } } },
  '@scope/pkg': { versions: { '1.0.0': { size: 7, dependencies: { 'does-not-exist': '1' } } } },
};

test('estimateAdd: resolution, platforms, peers, aliases and sharing', async () => {
  const { fetch, requests } = registry(REGISTRY);
  const estimate = await estimateAdd(['app', 'shared@^1'], {
    fresh: true,
    fetch,
    registry: 'https://registry.example/',
  });
  assert.equal(estimate.registry, 'https://registry.example');

  const [app, shared] = estimate.packages;
  assert.deepEqual(
    { name: app.name, version: app.version, size: app.size, installed: app.installed, deprecated: app.deprecated },
    { name: 'app', version: '2.0.0', size: 200, installed: false, deprecated: null },
  );
  // app 200 + shared@1.5.0 15 + helper@2.1.4 34 + shared@2.0.0 (alias) 20 + native 5000 + host 40
  assert.equal(app.addedSize, 200 + 15 + 34 + 20 + 5000 + 40);
  assert.equal(app.addedPackages, 6);
  assert.equal(app.unknownSizes, 1, 'the git dependency has no size');
  assert.equal(shared.version, '1.5.0', 'the highest match when latest does not satisfy the range');
  assert.equal(estimate.addedSize, app.addedSize, 'shared@1.5.0 is counted once');
  assert.equal(estimate.addedPackages, 6);
  assert.ok(requests.filter((url) => url.endsWith('/shared')).length === 1, 'each package is fetched once');
});

test('estimateAdd: tags, scoped names, old tarballs and deprecations', async () => {
  const tarballs = { 'old.tgz': tgz({ 'package/index.js': 1234, 'package/package.json': 100 }) };
  const { fetch, requests } = registry(REGISTRY, tarballs);
  const options = { fresh: true, fetch, registry: 'https://registry.example' };

  const next = await estimateAdd(['app@next'], options);
  assert.equal(next.packages[0].version, '3.0.0-beta.1');

  const scoped = await estimateAdd(['@scope/pkg'], options);
  assert.equal(scoped.packages[0].addedSize, 7);
  assert.equal(scoped.packages[0].unknownSizes, 1, 'a dependency missing from the registry');
  assert.ok(requests.some((url) => url.endsWith('/@scope%2fpkg')));

  const old = await estimateAdd(['old', 'gone', 'nodist'], options);
  assert.equal(old.packages[0].size, 1334, 'measured from the tarball');
  assert.equal(old.packages[0].deprecated, 'use new');
  assert.equal(old.packages[1].size, 0);
  assert.equal(old.packages[1].unknownSizes, 1);
  assert.equal(old.packages[2].unknownSizes, 1);
  assert.equal(old.unknownSizes, 2);
});

test('tarballSize reads old-style headers and fails softly', async () => {
  const old = tgz({ 'package/a.js': 600, 'package/b.js': 10 }, { oldStyle: true });
  assert.equal(await tarballSize('https://x/a.tgz', async () => new Response(old)), 610);
  assert.equal(await tarballSize('https://x/a.tgz', async () => new Response('not gzip')), null);
  assert.equal(await tarballSize('https://x/a.tgz', async () => new Response('', { status: 404 })), null);
});

test('estimateAdd: packages already installed are free', async () => {
  const { dir } = project({
    manifest: { name: 'proj', dependencies: { shared: '^1', app: '^1' } },
    packages: {
      'node_modules/shared': { name: 'shared', version: '1.0.0' },
      'node_modules/app': { name: 'app', version: '1.0.0', dependencies: { shared: '^1' } },
      'node_modules/linked': { name: 'linked', version: '1.0.0' },
    },
  });
  const { fetch } = registry(REGISTRY);
  const estimate = await estimateAdd(['app@2', 'app@1'], { cwd: dir, fetch, registry: 'https://registry.example' });
  const [v2, v1] = estimate.packages;
  assert.equal(v2.reusedPackages, 1, 'shared@^1 is already installed');
  assert.equal(v2.addedSize, 200 + 34 + 20 + 5000 + 40);
  assert.equal(v1.installed, true);
  assert.equal(v1.addedSize, 0);
  assert.equal(estimate.addedPackages, 5, 'the installed version is not counted in the total');

  const elsewhere = await estimateAdd(['host'], { cwd: project().dir, fetch, registry: 'https://registry.example' });
  assert.equal(elsewhere.packages[0].addedSize, 40, 'an empty folder means a clean install');
});

test('estimateAdd errors', async () => {
  const { fetch } = registry(REGISTRY);
  const options = { fresh: true, fetch, registry: 'https://registry.example' };
  await assert.rejects(estimateAdd([], options), /Tell me what to estimate/);
  await assert.rejects(estimateAdd(['nope'], options), /nope is not on the registry/);
  await assert.rejects(estimateAdd(['broken'], options), /answered 500 for broken/);
  await assert.rejects(estimateAdd(['offline'], options), /Cannot reach the registry/);
  await assert.rejects(estimateAdd(['app@^9'], options), /No version of app matches "\^9"/);
});

test('estimateAdd uses npm_config_registry', async () => {
  const { fetch, requests } = registry(REGISTRY);
  const saved = process.env.npm_config_registry;
  process.env.npm_config_registry = 'https://registry.example/custom/';
  try {
    await assert.rejects(
      estimateAdd(['host'], { fresh: true, fetch }),
      /not on the registry \(https:\/\/registry\.example\/custom\)/,
    );
  } finally {
    if (saved === undefined) delete process.env.npm_config_registry;
    else process.env.npm_config_registry = saved;
  }
  assert.equal(requests[0], 'https://registry.example/custom/host');
});

test('cli: depsize add', async () => {
  const { fetch } = registry(REGISTRY, { 'old.tgz': tgz({ 'package/index.js': 1234 }) });
  const capture = io({ fetch, env: {} });
  const saved = process.env.npm_config_registry;
  process.env.npm_config_registry = 'https://registry.example';
  try {
    const dir = project({ manifest: { name: 'p' } }).dir;
    assert.equal(await run(['add', 'app', 'old', 'gone', '-C', dir], capture.io), 0);
    assert.match(capture.out.stdout, /^depsize add · sizes from the npm registry, nothing installed\n/);
    assert.match(capture.out.stdout, /app@2\.0\.0\s+200 B\s+5\.3 kB\s+6\n/);
    assert.match(capture.out.stdout, /All together: .* in 8 new packages/);
    assert.match(capture.out.stdout, /⚠ old@0\.1\.0 is deprecated: use new/);
    assert.match(capture.out.stdout, /2 packages have no size on the registry/);

    const json = io({ fetch, env: {} });
    assert.equal(await run(['add', 'host', '--json', '--fresh'], json.io), 0);
    const parsed = JSON.parse(json.out.stdout);
    assert.equal(parsed.packages[0].addedSize, 40);
    assert.equal(parsed.addedPackages, 1);

    const installed = project({
      manifest: { name: 'p' },
      packages: { 'node_modules/host': { name: 'host', version: '1.0.0' } },
    }).dir;
    const one = io({ fetch, env: {} });
    await run(['add', 'host', 'nodist', '-C', installed], one.io);
    assert.match(one.out.stdout, /host@1\.0\.0\s+40 B\s+installed\s+0/);
    assert.match(one.out.stdout, /1 package has no size/);

    const none = io({ fetch, env: {} });
    assert.equal(await run(['add'], none.io), 2);
    assert.match(none.out.stderr, /Tell me what to estimate/);
  } finally {
    if (saved === undefined) delete process.env.npm_config_registry;
    else process.env.npm_config_registry = saved;
  }
});
