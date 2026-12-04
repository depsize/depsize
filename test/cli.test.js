import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { run } from '../dist/cli-run.js';
import { io, npmProject, project } from './helpers.js';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));

async function cli(args, extra) {
  const capture = io(extra);
  const code = await run(args, capture.io);
  return { code, ...capture.out };
}

test('--version and --help', async () => {
  assert.deepEqual(await cli(['--version']), { code: 0, stdout: `${pkg.version}\n`, stderr: '' });
  const help = await cli(['-h']);
  assert.equal(help.code, 0);
  assert.match(help.stdout, /depsize why <package>/);
  assert.match(help.stdout, /--max-increase/);
});

test('default report', async () => {
  const { dir } = npmProject();
  const { code, stdout, stderr } = await cli(['-C', dir]);
  assert.equal(code, 0);
  assert.equal(stderr, '');
  assert.match(stdout, /^depsize · app · npm\n/);
  assert.match(stdout, /in 6 packages \(12 files\)/);
  assert.match(stdout, /Dependency\s+Type\s+Own\s+With deps\s+Removing saves/);
  assert.match(stdout, /a@1\.0\.0\s+prod/);
  assert.match(stdout, /Not installed: fsevents/);
  assert.match(stdout, /is not needed by any dependency/);
  assert.doesNotMatch(stdout, /\u001b\[/, 'no colour when not a terminal');
});

test('--prod, --top and --all', async () => {
  const { dir } = npmProject();
  const prod = await cli(['-C', dir, '--prod']);
  assert.match(prod.stdout, /depsize · app · npm · production/);
  assert.doesNotMatch(prod.stdout, /\bd@1\.0\.0/);

  const top = await cli(['-C', dir, '-n', '1']);
  assert.match(top.stdout, /… 2 more dependencies, show all with --all/);
  const all = await cli(['-C', dir, '-n', '1', '--all']);
  assert.doesNotMatch(all.stdout, /more dependencies/);

  assert.equal((await cli(['-C', dir, '--top', '0'])).code, 2);
  assert.equal((await cli(['-C', dir, '--top', 'x'])).code, 2);
});

test('colour follows FORCE_COLOR, NO_COLOR and --no-color', async () => {
  const { dir } = npmProject();
  assert.match((await cli(['-C', dir], { isTTY: true })).stdout, /\u001b\[1m/);
  assert.match((await cli(['-C', dir], { env: { FORCE_COLOR: '1' } })).stdout, /\u001b\[/);
  assert.doesNotMatch((await cli(['-C', dir], { env: { FORCE_COLOR: '0' }, isTTY: true })).stdout, /\u001b\[/);
  assert.doesNotMatch((await cli(['-C', dir], { env: { NO_COLOR: '1' }, isTTY: true })).stdout, /\u001b\[/);
  assert.doesNotMatch((await cli(['-C', dir, '--no-color'], { isTTY: true })).stdout, /\u001b\[/);
});

test('--budget passes, fails with exit code 1, and rejects bad sizes', async () => {
  const { dir } = npmProject();
  const pass = await cli(['-C', dir, '--budget', '1GB']);
  assert.equal(pass.code, 0);
  assert.match(pass.stdout, /✔ Budget: .* \(limit 1\.0 GB\)/);

  const fail = await cli(['-C', dir, '--budget', '1kB']);
  assert.equal(fail.code, 1);
  assert.match(fail.stdout, /✖ Budget: .* is over the 1\.0 kB limit by /);

  const bad = await cli(['-C', dir, '--budget', 'lots']);
  assert.equal(bad.code, 2);
  assert.match(bad.stderr, /^depsize: Invalid size "lots"/);
});

test('limits from package.json', async () => {
  const { dir } = project({
    manifest: { name: 'cfg', dependencies: { a: '1' }, depsize: { budget: '10B', production: true } },
    packages: { 'node_modules/a': { name: 'a', version: '1.0.0' } },
  });
  const result = await cli(['-C', dir]);
  assert.equal(result.code, 1);
  assert.match(result.stdout, /production/);
  assert.equal((await cli(['-C', dir, '--budget', '1MB'])).code, 0, 'the command line wins over package.json');

  const odd = project({ manifest: { depsize: ['not', 'an', 'object'] } });
  assert.equal((await cli(['-C', odd.dir])).code, 0);
});

test('--json writes a snapshot; --compare and --max-increase check growth', async () => {
  const { dir } = npmProject();
  const json = await cli(['-C', dir, '--json']);
  assert.equal(json.code, 0);
  const snapshot = JSON.parse(json.stdout);
  assert.equal(snapshot.tool, 'depsize');
  assert.equal(snapshot.checks, undefined, 'a plain snapshot has no checks');
  const withChecks = JSON.parse((await cli(['-C', dir, '--json', '--budget', '1GB'])).stdout);
  assert.equal(withChecks.checks[0].ok, true);

  // Pretend the base branch had no `e` and a smaller `b`.
  const base = {
    ...snapshot,
    packages: snapshot.packages.filter((p) => p.name !== 'e').map((p) => (p.name === 'b' ? { ...p, size: 100 } : p)),
  };
  base.totalSize = base.packages.reduce((sum, p) => sum + p.size, 0);
  const file = path.join(dir, 'base.json');
  writeFileSync(file, JSON.stringify(base));

  const text = await cli(['-C', dir, '--compare', file]);
  assert.equal(text.code, 0);
  assert.match(text.stdout, /^depsize \+/);
  assert.match(text.stdout, /added\s+e\s+1\.0\.0\s+\+9\.\d kB/);
  assert.match(text.stdout, /updated\s+b/);

  const md = await cli(['-C', dir, '--compare', file, '--markdown', '--max-increase', '1kB']);
  assert.equal(md.code, 1);
  assert.match(md.stdout, /^<!-- depsize -->\n### 📈 depsize: \+/);
  assert.match(md.stdout, /\| added \| e \| 1\.0\.0 \| \+9\.\d kB \|/);
  assert.match(md.stdout, /❌ \*\*Max increase:\*\*/);

  const ok = await cli(['-C', dir, '--compare', file, '--json', '--max-increase', '1MB']);
  assert.equal(ok.code, 0);
  const comparison = JSON.parse(ok.stdout);
  assert.equal(comparison.added[0].name, 'e');
  assert.equal(comparison.checks[0].name, 'maxIncrease');

  // Same tree: no changes.
  writeFileSync(file, json.stdout);
  assert.match((await cli(['-C', dir, '--compare', file])).stdout, /No dependency changes/);
  assert.match((await cli(['-C', dir, '--compare', file, '--markdown'])).stdout, /No dependency changes/);
});

test('--compare reads snapshots saved by Windows PowerShell (UTF-16 with BOM)', async () => {
  const { dir } = npmProject();
  const { stdout } = await cli(['-C', dir, '--json']);
  const file = path.join(dir, 'utf16.json');
  writeFileSync(file, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(stdout, 'utf16le')]));
  assert.equal((await cli(['-C', dir, '--compare', file])).code, 0);
});

test('--compare errors', async () => {
  const { dir } = npmProject();
  const missing = await cli(['-C', dir, '--compare', path.join(dir, 'nope.json')]);
  assert.equal(missing.code, 2);
  assert.match(missing.stderr, /Cannot read snapshot/);

  writeFileSync(path.join(dir, 'broken.json'), '{');
  assert.match((await cli(['-C', dir, '--compare', path.join(dir, 'broken.json')])).stderr, /not valid JSON/);
  writeFileSync(path.join(dir, 'other.json'), '{"a":1}');
  assert.match((await cli(['-C', dir, '--compare', path.join(dir, 'other.json')])).stderr, /Not a depsize snapshot/);

  const noBase = await cli(['-C', dir, '--max-increase', '1MB']);
  assert.equal(noBase.code, 2);
  assert.match(noBase.stderr, /needs a snapshot/);
});

test('--markdown report, with table characters escaped', async () => {
  const { dir } = project({
    manifest: { name: 'md', dependencies: { moment: '2', x: '1' } },
    packages: {
      'node_modules/moment': { name: 'moment', version: '2.30.1|evil', size: 5000 },
      'node_modules/x': { name: 'x', version: '1.0.0', dependencies: { y: '1' } },
      'node_modules/x/node_modules/y': { name: 'y', version: '1.0.0' },
      'node_modules/y': { name: 'y', version: '2.0.0' },
    },
  });
  const { code, stdout } = await cli(['-C', dir, '--markdown', '-n', '1', '--budget', '1GB']);
  assert.equal(code, 0);
  assert.match(stdout, /^<!-- depsize -->\n### 📦 depsize: .* in 4 packages\n/);
  assert.match(stdout, /✅ \*\*Budget:\*\*/);
  assert.match(stdout, /2\.30\.1\\\|evil/);
  assert.match(stdout, /<sub>1 more not shown\.<\/sub>/);
  assert.match(stdout, /1 duplicate package, up to/);
  assert.match(stdout, /- \*\*moment\*\*/);
});

test('why', async () => {
  const { dir } = npmProject();
  const found = await cli(['-C', dir, 'why', 'b']);
  assert.equal(found.code, 0);
  assert.match(found.stdout, /^b · 1 copy\n/);
  assert.match(found.stdout, /needed by a, c\n/);
  assert.match(found.stdout, /via a → b/);

  const dev = await cli(['-C', dir, 'why', 'e']);
  assert.match(dev.stdout, /needed by d \(dev\)/);

  const leftover = await cli(['-C', dir, 'why', 'leftover']);
  assert.match(leftover.stdout, /not needed by any dependency/);

  const json = JSON.parse((await cli(['-C', dir, 'why', 'b', '--json'])).stdout);
  assert.equal(json.copies[0].version, '1.0.0');

  const none = await cli(['-C', dir, 'why', 'nothing-here']);
  assert.equal(none.code, 1);
  assert.equal(none.stdout, 'nothing-here is not installed.\n');

  assert.equal((await cli(['-C', dir, 'why'])).code, 2);
  assert.equal((await cli(['-C', dir, 'why', 'a', 'b'])).code, 2);
});

test('usage and setup errors exit with 2', async () => {
  const unknownCommand = await cli(['size']);
  assert.equal(unknownCommand.code, 2);
  assert.match(unknownCommand.stderr, /Unknown command "size"/);

  const unknownOption = await cli(['--fast']);
  assert.equal(unknownOption.code, 2);
  assert.match(unknownOption.stderr, /^depsize: Unknown option '--fast'/);

  const empty = await cli(['-C', project().dir]);
  assert.equal(empty.code, 2);
  assert.match(empty.stderr, /No package.json or node_modules/);
});

test('the installed bin runs', () => {
  const result = spawnSync(process.execPath, [path.join(root, 'dist/cli.js'), '--version'], { encoding: 'utf8' });
  assert.equal(result.status, 0);
  assert.equal(result.stdout.trim(), pkg.version);
});

test('runs on a real install: this repository', async () => {
  const { code, stdout } = await cli(['-C', root, '--json']);
  assert.equal(code, 0);
  const report = JSON.parse(stdout);
  assert.equal(report.project, 'depsize');
  assert.ok(report.totalSize > 1e6);
  assert.ok(report.dependencies.some((d) => d.name === 'typescript' && d.totalSize > 1e6));
});

test('text report: duplicates, lighter alternatives and empty projects', async () => {
  const { dir } = project({
    manifest: { name: 'txt', dependencies: { moment: '2', x: '1', z: '1' } },
    packages: {
      'node_modules/moment': { name: 'moment', version: '2.30.1', size: 5000 },
      'node_modules/x': { name: 'x', version: '1.0.0', dependencies: { y: '1' } },
      'node_modules/x/node_modules/y': { name: 'y', version: '1.0.0' },
      'node_modules/z': { name: 'z', version: '1.0.0', dependencies: { w: '1' } },
      'node_modules/z/node_modules/w': { name: 'w', version: '1.0.0' },
      'node_modules/y': { name: 'y', version: '2.0.0' },
      'node_modules/w': { name: 'w', version: '2.0.0' },
    },
  });
  const { stdout } = await cli(['-C', dir, '-n', '1']);
  assert.match(stdout, /Duplicates · 2 packages, up to 2\.\d kB wasted/);
  assert.match(stdout, /w\s+1\.0\.0, 2\.0\.0\s+2 copies\s+1\.\d kB wasted/);
  assert.match(stdout, /… 1 more duplicate, show all with --all/);
  assert.match(stdout, /Lighter alternatives\nmoment\s+5\.\d kB\s+→ dayjs/);

  const empty = project({ manifest: { name: 'empty' } });
  const result = await cli(['-C', empty.dir]);
  assert.equal(result.code, 0);
  assert.match(result.stdout, /0 B in 0 packages \(0 files\)\n\nNo installed dependencies\.\n$/);
});

test('--max-dep checks each direct dependency with its dependencies', async () => {
  const { dir, size } = npmProject();
  const pass = await cli(['-C', dir, '--max-dep', '1MB']);
  assert.equal(pass.code, 0);
  assert.match(pass.stdout, /✔ Max per dependency: a \(25\.\d kB\) \(limit 1\.0 MB\)/);

  const limit = size('node_modules/d', 'node_modules/e') - 1; // a and c (each with b) and d (with e) are over
  const fail = await cli(['-C', dir, '--max-dep', String(limit), '--markdown']);
  assert.equal(fail.code, 1);
  assert.match(fail.stdout, /❌ \*\*Max per dependency:\*\* a, c, d \(25\.\d kB for the heaviest\) is over the/);

  const many = project({
    manifest: { dependencies: { a: '1', b: '1', c: '1', d: '1', e: '1' } },
    packages: Object.fromEntries(
      ['a', 'b', 'c', 'd', 'e'].map((n) => [`node_modules/${n}`, { name: n, version: '1.0.0' }]),
    ),
  });
  const five = await cli(['-C', many.dir, '--max-dep', '10B']);
  assert.match(five.stdout, /✖ Max per dependency: a, b, c, 2 more \(/);

  const config = project({
    manifest: { dependencies: { a: '1' }, depsize: { maxDep: '10B' } },
    packages: { 'node_modules/a': { name: 'a', version: '1.0.0' } },
  });
  assert.equal((await cli(['-C', config.dir])).code, 1);

  const empty = await cli(['-C', project({ manifest: { name: 'e' } }).dir, '--max-dep', '1MB']);
  assert.match(empty.stdout, /✔ Max per dependency: 0 B/);
});
