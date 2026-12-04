import { ALTERNATIVES } from './alternatives.js';
import { buildGraph, closure, DepsizeError, relativePath, type Graph, type Root } from './scan.js';
import type {
  AnalyzeOptions,
  Alternative,
  DirectDependency,
  Duplicate,
  InstalledPackage,
  Report,
  WhyCopy,
  WhyResult,
} from './types.js';

function rootsFor(graph: Graph, production: boolean): Root[] {
  return graph.roots.filter((root) => !production || root.type === 'prod' || root.type === 'optional');
}

function measured(graph: Graph, keys: Iterable<string>): { size: number; files: number; count: number } {
  let size = 0;
  let files = 0;
  let count = 0;
  for (const key of keys) {
    const node = graph.packages.get(key);
    if (!node || node.linked) continue;
    size += node.size;
    files += node.files;
    count++;
  }
  return { size, files, count };
}

/** Turns a dependency graph into a report. Exposed for tools that already hold a graph. */
export function buildReport(graph: Graph, production = false): Report {
  const roots = rootsFor(graph, production);
  const provided = new Set(roots.flatMap((root) => (root.key ? [root.key] : [])));
  const closures = new Map(
    roots.map((root) => [root.name, root.key ? closure(graph, root.key, provided) : new Set<string>()]),
  );

  // How many direct dependencies lead to each package: 1 means removing that dependency removes the package.
  const reachedBy = new Map<string, number>();
  for (const keys of closures.values()) {
    for (const key of keys) reachedBy.set(key, (reachedBy.get(key) ?? 0) + 1);
  }

  const counted = new Set(reachedBy.keys());
  if (!production) for (const key of graph.discovered) counted.add(key);
  const countedNodes = [...counted].map((key) => graph.packages.get(key)!).filter((node) => !node.linked);

  const dependencies: DirectDependency[] = roots.map((root) => {
    const node = root.key ? graph.packages.get(root.key) : undefined;
    const keys = closures.get(root.name)!;
    const total = measured(graph, keys);
    const exclusive = measured(
      graph,
      [...keys].filter((key) => reachedBy.get(key) === 1),
    );
    return {
      name: root.name,
      version: node?.version ?? null,
      type: root.type,
      size: node && !node.linked ? node.size : 0,
      totalSize: total.size,
      packages: total.count,
      savings: exclusive.size,
      missing: !node,
    };
  });
  dependencies.sort((a, b) => b.totalSize - a.totalSize || a.name.localeCompare(b.name));

  const byName = new Map<string, typeof countedNodes>();
  for (const node of countedNodes) byName.set(node.name, [...(byName.get(node.name) ?? []), node]);
  const duplicates: Duplicate[] = [];
  for (const [name, copies] of byName) {
    if (copies.length < 2) continue;
    const sizes = copies.map((copy) => copy.size);
    const size = sizes.reduce((a, b) => a + b, 0);
    duplicates.push({
      name,
      versions: [...new Set(copies.map((copy) => copy.version))].sort(compareVersions),
      copies: copies.length,
      size,
      wasted: size - Math.max(...sizes),
    });
  }
  duplicates.sort((a, b) => b.wasted - a.wasted || a.name.localeCompare(b.name));

  const alternatives: Alternative[] = dependencies
    .filter((dep) => !dep.missing && Object.hasOwn(ALTERNATIVES, dep.name))
    .map((dep) => ({ name: dep.name, size: dep.totalSize, suggestion: ALTERNATIVES[dep.name]! }));

  const packages: InstalledPackage[] = countedNodes
    .map((node) => ({
      name: node.name,
      version: node.version,
      path: relativePath(graph, node.key),
      size: node.size,
      files: node.files,
    }))
    .sort((a, b) => b.size - a.size || a.path.localeCompare(b.path));

  const total = measured(graph, counted);
  const attributed = measured(graph, reachedBy.keys());
  const name = graph.project?.name;

  return {
    schema: 1,
    tool: 'depsize',
    project: typeof name === 'string' ? name : null,
    manager: graph.manager,
    production,
    totalSize: total.size,
    packageCount: total.count,
    fileCount: total.files,
    dependencies,
    unattributedSize: total.size - attributed.size,
    duplicates,
    alternatives,
    packages,
  };
}

/** Sorts versions numerically where possible ("1.10.0" after "1.9.0"). */
function compareVersions(a: string, b: string): number {
  return a.localeCompare(b, 'en', { numeric: true });
}

/**
 * Measures a project's installed dependencies.
 *
 * ```js
 * const report = await analyze({ cwd: '.', production: true });
 * console.log(report.totalSize, report.dependencies[0]);
 * ```
 */
export async function analyze(options: AnalyzeOptions = {}): Promise<Report> {
  const graph = await buildGraph(options.cwd ?? process.cwd());
  return buildReport(graph, options.production ?? false);
}

/** Explains why a package is installed: every copy, which direct dependencies need it, and one shortest chain. */
export async function why(name: string, options: AnalyzeOptions = {}): Promise<WhyResult> {
  if (!name) throw new DepsizeError('Tell me which package to explain, for example: depsize why lodash');
  const graph = await buildGraph(options.cwd ?? process.cwd());
  const roots = rootsFor(graph, options.production ?? false).filter((root) => root.key);
  const counted = new Set(options.production ? [] : graph.discovered);
  const parents = new Map<string, Map<string, string | null>>();

  for (const root of roots) {
    // Breadth-first so the recorded parent gives a shortest chain.
    const parent = new Map<string, string | null>([[root.key!, null]]);
    const queue = [root.key!];
    for (let i = 0; i < queue.length; i++) {
      const node = graph.packages.get(queue[i]!)!;
      for (const dep of [...node.deps, ...node.peers]) {
        if (!parent.has(dep)) {
          parent.set(dep, queue[i]!);
          queue.push(dep);
        }
      }
    }
    parents.set(root.name, parent);
    for (const key of parent.keys()) counted.add(key);
  }

  const copies: WhyCopy[] = [];
  for (const key of counted) {
    const node = graph.packages.get(key)!;
    if (node.name !== name) continue;
    const requiredBy: WhyCopy['requiredBy'] = [];
    let chain: string[] = [];
    for (const root of roots) {
      const parent = parents.get(root.name)!;
      if (!parent.has(key)) continue;
      requiredBy.push({ name: root.name, type: root.type });
      const path: string[] = [];
      for (let at: string | null | undefined = key; at; at = parent.get(at)) path.unshift(graph.packages.get(at)!.name);
      if (chain.length === 0 || path.length < chain.length) chain = path;
    }
    copies.push({
      version: node.version,
      path: relativePath(graph, key),
      size: node.linked ? 0 : node.size,
      requiredBy,
      chain,
    });
  }
  copies.sort((a, b) => compareVersions(a.version, b.version) || a.path.localeCompare(b.path));
  return { name, copies };
}
