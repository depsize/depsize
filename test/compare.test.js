import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compare, DepsizeError, formatSize, parseReport, parseSize } from 'depsize';

const report = (packages) => ({
  schema: 1,
  tool: 'depsize',
  totalSize: packages.reduce((sum, p) => sum + p.size, 0),
  packageCount: packages.length,
  packages,
});

test('formatSize uses decimal units like npm', () => {
  assert.equal(formatSize(0), '0 B');
  assert.equal(formatSize(999), '999 B');
  assert.equal(formatSize(1000), '1.0 kB');
  assert.equal(formatSize(1_234_567), '1.2 MB');
  assert.equal(formatSize(3.5e9), '3.5 GB');
  assert.equal(formatSize(2e15), '2000.0 TB');
  assert.equal(formatSize(-1500), '-1.5 kB');
  assert.equal(formatSize(1500, { signed: true }), '+1.5 kB');
  assert.equal(formatSize(0, { signed: true }), '0 B');
});

test('parseSize accepts common spellings', () => {
  assert.equal(parseSize('150MB'), 150e6);
  assert.equal(parseSize('1.5 GB'), 1.5e9);
  assert.equal(parseSize('500kb'), 500e3);
  assert.equal(parseSize('500k'), 500e3);
  assert.equal(parseSize('2m'), 2e6);
  assert.equal(parseSize('1g'), 1e9);
  assert.equal(parseSize('200MiB'), 200 * 1024 ** 2);
  assert.equal(parseSize('1KiB'), 1024);
  assert.equal(parseSize('1GiB'), 1024 ** 3);
  assert.equal(parseSize('1048576'), 1048576);
  assert.equal(parseSize('10 b'), 10);
  assert.equal(parseSize(42.4), 42);
  for (const bad of ['', 'MB', '-1MB', '5 parsecs', '1.2.3', 'ten'])
    assert.throws(() => parseSize(bad), TypeError, bad);
  assert.throws(() => parseSize(-1), TypeError);
  assert.throws(() => parseSize(Number.NaN), TypeError);
});

test('compare groups by package name: added, removed and updated', () => {
  const before = report([
    { name: 'next', version: '15.0.0', size: 1000 },
    { name: 'dayjs', version: '1.11.0', size: 300 },
    { name: 'same', version: '1.0.0', size: 50 },
    { name: 'lodash', version: '4.17.20', size: 500 },
  ]);
  const after = report([
    { name: 'next', version: '15.1.0', size: 1100 },
    { name: 'moment', version: '2.30.1', size: 4000 },
    { name: 'same', version: '1.0.0', size: 50 },
    { name: 'lodash', version: '4.17.20', size: 500 },
    { name: 'lodash', version: '4.17.21', size: 510 },
  ]);
  const result = compare(before, after);
  assert.equal(result.delta, after.totalSize - before.totalSize);
  assert.equal(result.packagesBefore, 4);
  assert.equal(result.packagesAfter, 5);
  assert.deepEqual(result.added, [
    { name: 'moment', before: [], after: ['2.30.1'], sizeBefore: 0, sizeAfter: 4000, delta: 4000 },
  ]);
  assert.deepEqual(result.removed, [
    { name: 'dayjs', before: ['1.11.0'], after: [], sizeBefore: 300, sizeAfter: 0, delta: -300 },
  ]);
  assert.deepEqual(
    result.changed.map((c) => [c.name, c.before, c.after, c.delta]),
    [
      ['lodash', ['4.17.20'], ['4.17.20', '4.17.21'], 510],
      ['next', ['15.0.0'], ['15.1.0'], 100],
    ],
  );
});

test('compare: a version change with the same size still counts as updated', () => {
  const result = compare(
    report([{ name: 'x', version: '1.0.0', size: 10 }]),
    report([{ name: 'x', version: '1.0.1', size: 10 }]),
  );
  assert.equal(result.changed.length, 1);
  assert.equal(result.delta, 0);
});

test('parseReport rejects anything that is not a depsize snapshot', () => {
  const valid = report([]);
  assert.equal(parseReport(valid), valid);
  for (const bad of [
    null,
    42,
    [],
    {},
    { ...valid, tool: 'other' },
    { ...valid, schema: 2 },
    { ...valid, packages: {} },
  ]) {
    assert.throws(() => parseReport(bad), DepsizeError);
  }
});
