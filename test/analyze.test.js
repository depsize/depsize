import assert from 'node:assert/strict';
import { test } from 'node:test';
import { analyze, DepsizeError, why } from 'depsize';
import { npmProject, project } from './helpers.js';

const dep = (report, name) => report.dependencies.find((d) => d.name === name);

test('npm: measures own size, size with dependencies, and what removing each one saves', async () => {
  const { dir, size } = npmProject();
  const report = await analyze({ cwd: dir });

  assert.equal(report.tool, 'depsize');
  assert.equal(report.schema, 1);
  assert.equal(report.project, 'app');
  assert.equal(report.manager, 'npm');
  assert.equal(report.packageCount, 6);
  assert.equal(report.fileCount, 12);
  assert.equal(
    report.totalSize,
    size(
      'node_modules/a',
      'node_modules/b',
      'node_modules/c',
      'node_modules/d',
      'node_modules/e',
      'node_modules/leftover',
    ),
  );

  const a = dep(report, 'a');
  assert.deepEqual(
    { type: a.type, version: a.version, missing: a.missing, packages: a.packages },
    { type: 'prod', version: '1.0.0', missing: false, packages: 2 },
  );
  assert.equal(a.size, size('node_modules/a'));
  assert.equal(a.totalSize, size('node_modules/a', 'node_modules/b'));
  assert.equal(a.savings, size('node_modules/a'), 'b is shared with c, so removing a does not free it');

  const d = dep(report, 'd');
  assert.equal(d.type, 'dev');
  assert.equal(d.savings, size('node_modules/d', 'node_modules/e'));

  const fsevents = dep(report, 'fsevents');
  assert.deepEqual(fsevents, {
    name: 'fsevents',
    version: null,
    type: 'optional',
    size: 0,
    totalSize: 0,
    packages: 0,
    savings: 0,
    missing: true,
  });

  assert.equal(report.unattributedSize, size('node_modules/leftover'));
  assert.deepEqual(
    report.dependencies.map((x) => x.name),
    ['a', 'c', 'd', 'fsevents'].sort((x, y) => dep(report, y).totalSize - dep(report, x).totalSize),
  );
  assert.equal(report.packages[0].name, 'b', 'packages are listed heaviest first');
  assert.equal(report.packages[0].path, 'node_modules/b');
});

test('production: only dependencies and optionalDependencies count', async () => {
  const { dir, size } = npmProject();
  const report = await analyze({ cwd: dir, production: true });
  assert.equal(report.production, true);
  assert.equal(report.totalSize, size('node_modules/a', 'node_modules/b', 'node_modules/c'));
  assert.equal(report.unattributedSize, 0);
  assert.equal(dep(report, 'd'), undefined);
});

test('npm nested: duplicates, resolution to the nearest copy, and why', async () => {
  const { dir, size } = project({
    manifest: { name: 'nested', dependencies: { a: '1', b: '2' } },
    packages: {
      'node_modules/a': { name: 'a', version: '1.0.0', dependencies: { b: '1' }, size: 100 },
      'node_modules/a/node_modules/b': { name: 'b', version: '1.0.0', size: 3000 },
      'node_modules/b': { name: 'b', version: '2.0.0', size: 5000 },
    },
  });
  const report = await analyze({ cwd: dir });
  assert.equal(dep(report, 'a').totalSize, size('node_modules/a', 'node_modules/a/node_modules/b'));
  assert.equal(dep(report, 'a').size, size('node_modules/a'), 'nested node_modules are not part of the own size');
  assert.deepEqual(report.duplicates, [
    {
      name: 'b',
      versions: ['1.0.0', '2.0.0'],
      copies: 2,
      size: size('node_modules/b', 'node_modules/a/node_modules/b'),
      wasted: size('node_modules/a/node_modules/b'),
    },
  ]);

  const result = await why('b', { cwd: dir });
  assert.equal(result.copies.length, 2);
  const [v1, v2] = result.copies;
  assert.equal(v1.version, '1.0.0');
  assert.equal(v1.path, 'node_modules/a/node_modules/b');
  assert.deepEqual(v1.requiredBy, [{ name: 'a', type: 'prod' }]);
  assert.deepEqual(v1.chain, ['a', 'b']);
  assert.deepEqual(v2.chain, ['b']);
  assert.equal(v2.size, size('node_modules/b'));
});

test('pnpm: isolated store with symlinks is measured once per package', async () => {
  const { dir, size } = project({
    manifest: { name: 'pnpm-app', dependencies: { a: '1', '@scope/c': '1' } },
    packages: {
      'node_modules/.pnpm/a@1.0.0/node_modules/a': { name: 'a', version: '1.0.0', dependencies: { b: '1' } },
      'node_modules/.pnpm/b@1.0.0/node_modules/b': { name: 'b', version: '1.0.0', size: 8000 },
      'node_modules/.pnpm/@scope+c@1.0.0/node_modules/@scope/c': {
        name: '@scope/c',
        version: '1.0.0',
        dependencies: { b: '1' },
      },
    },
    links: {
      'node_modules/a': 'node_modules/.pnpm/a@1.0.0/node_modules/a',
      'node_modules/@scope/c': 'node_modules/.pnpm/@scope+c@1.0.0/node_modules/@scope/c',
      'node_modules/.pnpm/a@1.0.0/node_modules/b': 'node_modules/.pnpm/b@1.0.0/node_modules/b',
      'node_modules/.pnpm/@scope+c@1.0.0/node_modules/b': 'node_modules/.pnpm/b@1.0.0/node_modules/b',
    },
  });
  const report = await analyze({ cwd: dir });
  assert.equal(report.manager, 'pnpm');
  assert.equal(report.packageCount, 3);
  assert.deepEqual(report.duplicates, []);
  const b = 'node_modules/.pnpm/b@1.0.0/node_modules/b';
  assert.equal(
    report.totalSize,
    size('node_modules/.pnpm/a@1.0.0/node_modules/a', b, 'node_modules/.pnpm/@scope+c@1.0.0/node_modules/@scope/c'),
  );
  assert.equal(dep(report, 'a').totalSize, size('node_modules/.pnpm/a@1.0.0/node_modules/a', b));
  assert.equal(dep(report, '@scope/c').savings, size('node_modules/.pnpm/@scope+c@1.0.0/node_modules/@scope/c'));
  assert.equal(report.unattributedSize, 0);
});

test('peers: a peer the project installs itself is not counted against the plugin', async () => {
  const { dir, size } = project({
    manifest: { dependencies: { plugin: '1', host: '1', other: '1' } },
    packages: {
      'node_modules/plugin': { name: 'plugin', version: '1.0.0', peerDependencies: { host: '1' }, size: 10 },
      'node_modules/host': { name: 'host', version: '1.0.0', size: 50000 },
      'node_modules/other': { name: 'other', version: '1.0.0', peerDependencies: { helper: '1' }, size: 10 },
      'node_modules/helper': { name: 'helper', version: '1.0.0', size: 700 },
    },
  });
  const report = await analyze({ cwd: dir });
  assert.equal(report.project, null, 'a package.json without a name');
  assert.equal(dep(report, 'plugin').totalSize, size('node_modules/plugin'));
  assert.equal(dep(report, 'host').savings, size('node_modules/host'));
  assert.equal(
    dep(report, 'other').totalSize,
    size('node_modules/other', 'node_modules/helper'),
    'an auto-installed peer nobody else provides belongs to its dependent',
  );
  assert.equal(report.unattributedSize, 0);

  const result = await why('host', { cwd: dir });
  assert.deepEqual(
    result.copies[0].requiredBy.map((r) => r.name),
    ['host', 'plugin'],
  );
});

test('linked packages (workspaces, npm link) are not measured, but their dependencies are', async () => {
  const { dir, size } = project({
    manifest: { name: 'mono', dependencies: { ws: '*' } },
    packages: {
      'packages/ws': { name: 'ws', version: '0.0.0', dependencies: { lib: '1' }, size: 99999 },
      'node_modules/lib': { name: 'lib', version: '1.0.0', size: 1234 },
      'node_modules/noname': { version: '1.0.0' },
    },
    links: { 'node_modules/ws': 'packages/ws' },
    files: { 'node_modules/not-a-package/readme.txt': 'hi', 'yarn.lock': '' },
  });
  const report = await analyze({ cwd: dir });
  assert.equal(report.manager, 'yarn');
  const ws = dep(report, 'ws');
  assert.equal(ws.size, 0);
  assert.equal(ws.totalSize, size('node_modules/lib'));
  assert.ok(report.packages.every((p) => p.name !== 'ws'));
  assert.ok(
    report.packages.some((p) => p.name === 'noname'),
    'a package.json without a name uses its folder name',
  );
});

test('dependencies hoisted above the project (monorepo package) are found', async () => {
  const { dir, size } = project({
    packages: {
      'node_modules/hoisted': { name: 'hoisted', version: '3.0.0', size: 4000 },
    },
    files: {
      'bun.lock': '',
      'apps/web/package.json': JSON.stringify({ name: 'web', dependencies: { hoisted: '3' } }),
    },
  });
  const report = await analyze({ cwd: `${dir}/apps/web` });
  assert.equal(report.manager, 'bun');
  assert.equal(dep(report, 'hoisted').totalSize, size('node_modules/hoisted'));
  assert.equal(report.totalSize, size('node_modules/hoisted'));
});

test('lighter alternatives are suggested for heavy direct dependencies', async () => {
  const { dir } = project({
    manifest: { dependencies: { moment: '2', request: '2' } },
    packages: {
      'node_modules/moment': { name: 'moment', version: '2.30.1', size: 4000 },
    },
  });
  const report = await analyze({ cwd: dir });
  assert.equal(report.alternatives.length, 1, 'only installed dependencies get suggestions');
  assert.equal(report.alternatives[0].name, 'moment');
  assert.match(report.alternatives[0].suggestion, /dayjs/);
});

test('errors: missing folder, empty folder and Yarn PnP', async () => {
  await assert.rejects(analyze({ cwd: 'does/not/exist/anywhere' }), DepsizeError);
  await assert.rejects(analyze({ cwd: project().dir }), /No package.json or node_modules/);
  const pnp = project({ files: { '.pnp.cjs': '' } });
  await assert.rejects(analyze({ cwd: pnp.dir }), /nodeLinker: node-modules/);
  await assert.rejects(why('', { cwd: pnp.dir }), DepsizeError);
});

test('a project whose dependencies are not installed yet reports them as missing', async () => {
  const { dir } = project({ manifest: { dependencies: { a: '1' } }, files: { 'pnpm-lock.yaml': '' } });
  const report = await analyze({ cwd: dir });
  assert.equal(report.manager, 'pnpm');
  assert.equal(report.totalSize, 0);
  assert.equal(dep(report, 'a').missing, true);
  assert.deepEqual((await why('a', { cwd: dir })).copies, []);
});

test('production why ignores dev-only packages', async () => {
  const { dir } = npmProject();
  assert.equal((await why('e', { cwd: dir, production: true })).copies.length, 0);
  const leftover = await why('leftover', { cwd: dir });
  assert.deepEqual(leftover.copies[0].requiredBy, []);
});
