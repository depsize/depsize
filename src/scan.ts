import { lstat, readdir, readFile, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import type { DependencyType, PackageManager } from './types.js';

/** A user-facing problem (bad input, nothing installed…). The CLI prints the message without a stack trace. */
export class DepsizeError extends Error {
  override name = 'DepsizeError';
}

export interface Manifest {
  name?: unknown;
  version?: unknown;
  dependencies?: unknown;
  devDependencies?: unknown;
  optionalDependencies?: unknown;
  peerDependencies?: unknown;
  depsize?: unknown;
}

export interface PackageNode {
  /** Real path of the package directory; unique per installed copy. */
  key: string;
  name: string;
  version: string;
  /** True when the real path is outside every node_modules folder (workspaces, `npm link`, `file:`). Not measured. */
  linked: boolean;
  size: number;
  files: number;
  /** Keys of the packages this one resolves its `dependencies` and `optionalDependencies` to. */
  deps: string[];
  /** Keys of its resolved `peerDependencies`: provided by whoever installs it, so not always counted as its weight. */
  peers: string[];
  manifest: Manifest;
}

export interface Root {
  name: string;
  type: DependencyType;
  /** Key of the installed package, or null when it is not installed. */
  key: string | null;
}

export interface Graph {
  root: string;
  project: Manifest | null;
  manager: PackageManager;
  packages: Map<string, PackageNode>;
  /** Packages found by walking the project's own node_modules folder. */
  discovered: Set<string>;
  roots: Root[];
}

const ZERO = { size: 0, files: 0 };

/** Fields of the project's package.json, in priority order when a name is listed twice. */
const ROOT_FIELDS: [keyof Manifest, DependencyType][] = [
  ['dependencies', 'prod'],
  ['optionalDependencies', 'optional'],
  ['devDependencies', 'dev'],
  ['peerDependencies', 'peer'],
];

export function dependencyNames(value: unknown): string[] {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? Object.keys(value) : [];
}

export async function readManifest(dir: string): Promise<Manifest | null> {
  try {
    const parsed: unknown = JSON.parse(await readFile(path.join(dir, 'package.json'), 'utf8'));
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Manifest) : null;
  } catch {
    return null;
  }
}

async function exists(file: string): Promise<boolean> {
  try {
    await lstat(file);
    return true;
  } catch {
    return false;
  }
}

async function safeReaddir(dir: string) {
  try {
    return await readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }
}

/** Sums the files of a package directory, skipping its own nested node_modules (those are separate packages). */
async function measure(dir: string, top = true): Promise<{ size: number; files: number }> {
  const entries = await safeReaddir(dir);
  const parts = await Promise.all(
    entries.map(async (entry) => {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) return top && entry.name === 'node_modules' ? ZERO : measure(full, false);
      if (!entry.isFile()) return ZERO; // symlinks (e.g. .bin) belong to their targets
      try {
        return { size: (await lstat(full)).size, files: 1 };
      } catch {
        return ZERO;
      }
    }),
  );
  return parts.reduce((sum, part) => ({ size: sum.size + part.size, files: sum.files + part.files }), ZERO);
}

function isInsideNodeModules(dir: string): boolean {
  return dir.split(path.sep).includes('node_modules');
}

/** Folder name → package name, for the rare package.json without a name. */
function nameFromPath(dir: string): string {
  const base = path.basename(dir);
  const scope = path.basename(path.dirname(dir));
  return scope.startsWith('@') ? `${scope}/${base}` : base;
}

async function detectManager(root: string): Promise<PackageManager> {
  const nodeModules = path.join(root, 'node_modules');
  if (await exists(path.join(nodeModules, '.pnpm'))) return 'pnpm';
  if (await exists(path.join(nodeModules, '.yarn-state.yml'))) return 'yarn';
  if (await exists(path.join(nodeModules, '.package-lock.json'))) return 'npm';
  for (let dir = root; ; dir = path.dirname(dir)) {
    if (await exists(path.join(dir, 'pnpm-lock.yaml'))) return 'pnpm';
    if ((await exists(path.join(dir, 'bun.lock'))) || (await exists(path.join(dir, 'bun.lockb')))) return 'bun';
    if (await exists(path.join(dir, 'yarn.lock'))) return 'yarn';
    if ((await exists(path.join(dir, 'package-lock.json'))) || (await exists(path.join(dir, 'npm-shrinkwrap.json')))) {
      return 'npm';
    }
    if (path.dirname(dir) === dir) return 'unknown';
  }
}

/**
 * Builds the installed dependency graph of a project: every package in its node_modules (any layout: npm and Yarn
 * hoisted trees, pnpm and Bun isolated stores), measured once per real directory, with each dependency resolved the
 * way Node resolves it.
 */
export async function buildGraph(cwd: string): Promise<Graph> {
  let root: string;
  try {
    root = await realpath(path.resolve(cwd));
  } catch {
    throw new DepsizeError(`Directory not found: ${cwd}`);
  }

  const project = await readManifest(root);
  const hasNodeModules = (await safeReaddir(path.join(root, 'node_modules'))).length > 0;
  if (!hasNodeModules && ((await exists(path.join(root, '.pnp.cjs'))) || (await exists(path.join(root, '.pnp.js'))))) {
    throw new DepsizeError(
      "Yarn Plug'n'Play has no node_modules to measure. Add `nodeLinker: node-modules` to .yarnrc.yml and run `yarn install`.",
    );
  }
  if (!project && !hasNodeModules) {
    throw new DepsizeError(`No package.json or node_modules found in ${root}.`);
  }

  const packages = new Map<string, PackageNode>();
  const discovered = new Set<string>();
  const loading = new Map<string, Promise<PackageNode | null>>();
  const realDirs = new Map<string, Promise<string | null>>();
  const resolved = new Map<string, Promise<PackageNode | null>>();
  const walked = new Set<string>();

  const realDir = (dir: string): Promise<string | null> => {
    let result = realDirs.get(dir);
    if (!result) {
      result = (async () => {
        try {
          const real = await realpath(dir);
          return (await stat(real)).isDirectory() ? real : null;
        } catch {
          return null;
        }
      })();
      realDirs.set(dir, result);
    }
    return result;
  };

  const load = (dir: string): Promise<PackageNode | null> => {
    let result = loading.get(dir);
    if (!result) {
      result = (async () => {
        const manifest = await readManifest(dir);
        if (!manifest) return null;
        const linked = !isInsideNodeModules(dir);
        const { size, files } = linked ? ZERO : await measure(dir);
        const node: PackageNode = {
          key: dir,
          name: typeof manifest.name === 'string' && manifest.name ? manifest.name : nameFromPath(dir),
          version: typeof manifest.version === 'string' ? manifest.version : '0.0.0',
          linked,
          size,
          files,
          deps: [],
          peers: [],
          manifest,
        };
        packages.set(dir, node);
        return node;
      })();
      loading.set(dir, result);
    }
    return result;
  };

  /** Node's lookup: `<dir>/node_modules/<name>`, then the same in every parent directory. */
  const resolveFrom = (fromDir: string, name: string): Promise<PackageNode | null> => {
    const cacheKey = `${fromDir}\0${name}`;
    let result = resolved.get(cacheKey);
    if (!result) {
      result = (async () => {
        for (let dir = fromDir; ; dir = path.dirname(dir)) {
          if (path.basename(dir) !== 'node_modules') {
            const real = await realDir(path.join(dir, 'node_modules', name));
            const node = real ? await load(real) : null;
            if (node) return node;
          }
          if (path.dirname(dir) === dir) return null;
        }
      })();
      resolved.set(cacheKey, result);
    }
    return result;
  };

  const visitCandidate = async (dir: string): Promise<void> => {
    const real = await realDir(dir);
    if (!real) return;
    const node = await load(real);
    if (node) discovered.add(real);
    // Nested node_modules of linked packages live outside node_modules trees (often outside the project): skip.
    if (!node?.linked) await walkNodeModules(path.join(real, 'node_modules'));
  };

  const walkNodeModules = async (dir: string): Promise<void> => {
    const real = await realDir(dir);
    if (!real || walked.has(real)) return;
    walked.add(real);
    const entries = await safeReaddir(real);
    await Promise.all(
      entries.map(async (entry) => {
        const full = path.join(real, entry.name);
        if (entry.name === '.pnpm' || entry.name === '.bun') {
          // Isolated stores: .pnpm/<name>@<version>/node_modules/<name>
          const stores = await safeReaddir(full);
          await Promise.all(stores.map((store) => walkNodeModules(path.join(full, store.name, 'node_modules'))));
        } else if (entry.name.startsWith('.')) {
          // .bin, .cache, .package-lock.json, .modules.yaml…
        } else if (entry.name.startsWith('@')) {
          const scoped = await safeReaddir(full);
          await Promise.all(scoped.map((child) => visitCandidate(path.join(full, child.name))));
        } else {
          await visitCandidate(full);
        }
      }),
    );
  };

  await walkNodeModules(path.join(root, 'node_modules'));

  const roots: Root[] = [];
  const rootNames = new Set<string>();
  for (const [field, type] of ROOT_FIELDS) {
    for (const name of dependencyNames(project?.[field])) {
      if (rootNames.has(name)) continue;
      rootNames.add(name);
      roots.push({ name, type, key: null });
    }
  }
  await Promise.all(
    roots.map(async (entry) => {
      entry.key = (await resolveFrom(root, entry.name))?.key ?? null;
    }),
  );

  // Resolve edges until no new packages appear (resolution can reach packages the walk did not, e.g. hoisted to a
  // monorepo root above the project).
  const done = new Set<string>();
  for (;;) {
    const batch = [...packages.values()].filter((node) => !done.has(node.key));
    if (batch.length === 0) break;
    await Promise.all(
      batch.map(async (node) => {
        done.add(node.key);
        const resolveAll = async (names: string[]) => {
          const targets = await Promise.all(names.map((name) => resolveFrom(node.key, name)));
          return [...new Set(targets.flatMap((target) => (target && target.key !== node.key ? [target.key] : [])))];
        };
        node.deps = await resolveAll([
          ...dependencyNames(node.manifest.dependencies),
          ...dependencyNames(node.manifest.optionalDependencies),
        ]);
        node.peers = (await resolveAll(dependencyNames(node.manifest.peerDependencies))).filter(
          (key) => !node.deps.includes(key),
        );
      }),
    );
  }

  roots.sort((a, b) => a.name.localeCompare(b.name));
  return { root, project, manager: await detectManager(root), packages, discovered, roots };
}

/**
 * Every package reachable from `start`, including itself. Peer dependencies are followed only when they are not in
 * `provided` (the project's own direct dependencies): a peer the project installs itself is the project's weight.
 */
export function closure(graph: Graph, start: string, provided: ReadonlySet<string> = new Set()): Set<string> {
  const seen = new Set<string>([start]);
  const queue = [start];
  while (queue.length > 0) {
    const node = graph.packages.get(queue.pop()!);
    const peers = node?.peers.filter((key) => !provided.has(key)) ?? [];
    for (const dep of [...(node?.deps ?? []), ...peers]) {
      if (!seen.has(dep)) {
        seen.add(dep);
        queue.push(dep);
      }
    }
  }
  return seen;
}

export function relativePath(graph: Graph, key: string): string {
  return path.relative(graph.root, key).split(path.sep).join('/') || '.';
}
