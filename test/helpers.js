import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after } from 'node:test';

const created = [];
after(() => {
  for (const dir of created) rmSync(dir, { recursive: true, force: true });
});

/**
 * Creates a throwaway project.
 *
 * - `manifest`: the project's package.json (omit for none)
 * - `packages`: { 'node_modules/a': { name, version, dependencies, peerDependencies, size } }
 *   Each package gets a package.json plus an index.js of `size` bytes (default 1000).
 * - `links`: { 'node_modules/a': 'node_modules/.pnpm/a@1.0.0/node_modules/a' } (directory junctions/symlinks)
 * - `files`: { 'relative/path': 'content' }
 *
 * Returns `dir` and `size(rel)`: the bytes depsize should measure for that package.
 */
export function project({ manifest, packages = {}, links = {}, files = {} } = {}) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'depsize-test-'));
  created.push(dir);
  const sizes = {};
  if (manifest) writeFileSync(path.join(dir, 'package.json'), JSON.stringify(manifest));
  for (const [rel, spec] of Object.entries(packages)) {
    const { size = 1000, ...pkg } = spec;
    const pkgDir = path.join(dir, rel);
    mkdirSync(pkgDir, { recursive: true });
    const json = JSON.stringify(pkg);
    writeFileSync(path.join(pkgDir, 'package.json'), json);
    writeFileSync(path.join(pkgDir, 'index.js'), Buffer.alloc(size));
    sizes[rel] = Buffer.byteLength(json) + size;
  }
  for (const [rel, content] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    writeFileSync(path.join(dir, rel), content);
  }
  for (const [rel, target] of Object.entries(links)) {
    mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    // Junctions work on Windows without admin rights; elsewhere the type is ignored.
    symlinkSync(path.join(dir, target), path.join(dir, rel), 'junction');
  }
  return {
    dir,
    size: (...rels) =>
      rels.reduce((sum, rel) => {
        if (!(rel in sizes)) throw new Error(`No package at ${rel}`);
        return sum + sizes[rel];
      }, 0),
  };
}

/** Captures CLI output. */
export function io(extra = {}) {
  const out = { stdout: '', stderr: '' };
  return {
    out,
    io: {
      stdout: (text) => (out.stdout += text),
      stderr: (text) => (out.stderr += text),
      env: {},
      isTTY: false,
      ...extra,
    },
  };
}

/** A typical npm project: two prod deps sharing `b`, a dev dep with its own dep, a leftover and a missing optional. */
export function npmProject() {
  return project({
    manifest: {
      name: 'app',
      dependencies: { a: '^1.0.0', c: '^1.0.0' },
      devDependencies: { d: '^1.0.0' },
      optionalDependencies: { fsevents: '^2.0.0' },
    },
    packages: {
      'node_modules/a': { name: 'a', version: '1.0.0', dependencies: { b: '^1.0.0' }, size: 5000 },
      'node_modules/b': { name: 'b', version: '1.0.0', size: 20000 },
      'node_modules/c': { name: 'c', version: '1.0.0', dependencies: { b: '^1.0.0' }, size: 3000 },
      'node_modules/d': { name: 'd', version: '1.0.0', dependencies: { e: '^1.0.0' }, size: 7000 },
      'node_modules/e': { name: 'e', version: '1.0.0', size: 9000 },
      'node_modules/leftover': { name: 'leftover', version: '0.1.0', size: 400 },
    },
    files: { 'node_modules/.package-lock.json': '{}', 'node_modules/.bin/a': 'x' },
  });
}
