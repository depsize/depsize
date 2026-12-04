import { gunzipSync } from 'node:zlib';
import { buildGraph, DepsizeError } from './scan.js';
import { maxSatisfying, parseRange, satisfies } from './semver.js';

export interface EstimateOptions {
  /** Project whose installed packages count as already there. Defaults to `process.cwd()`. */
  cwd?: string;
  /** Ignore what is installed: estimate a clean install. */
  fresh?: boolean;
  /** Registry URL. Defaults to `npm_config_registry` or https://registry.npmjs.org. */
  registry?: string;
  /** Custom fetch (for tests, proxies or auth). */
  fetch?: typeof fetch;
}

export interface EstimatedPackage {
  /** What was asked for, e.g. `axios` or `react@^18`. */
  spec: string;
  name: string;
  /** The version that would be installed. */
  version: string;
  /** The package's own unpacked size. */
  size: number;
  /** What installing it would add to the project. */
  addedSize: number;
  /** New packages it would install, itself included. */
  addedPackages: number;
  /** Dependencies already installed in the project at a matching version. */
  reusedPackages: number;
  /** Whether the project already has this version installed. */
  installed: boolean;
  /** Packages whose size could not be found (git, file or unreachable dependencies): the real size is a bit higher. */
  unknownSizes: number;
  deprecated: string | null;
}

export interface Estimate {
  registry: string;
  packages: EstimatedPackage[];
  /** Everything together, with shared dependencies counted once. */
  addedSize: number;
  addedPackages: number;
  unknownSizes: number;
}

interface PackageVersion {
  name?: string;
  version?: string;
  dependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  peerDependenciesMeta?: Record<string, { optional?: boolean }>;
  os?: string[];
  cpu?: string[];
  deprecated?: string;
  dist?: { unpackedSize?: number; tarball?: string };
}

interface Packument {
  'dist-tags'?: Record<string, string>;
  versions?: Record<string, PackageVersion>;
}

interface Wanted {
  name: string;
  range: string;
  optional: boolean;
}

const MAX_CONCURRENT_REQUESTS = 16;

/** Splits `name`, `name@range` and `@scope/name@range` specs. */
export function parseSpec(spec: string): { name: string; range: string } {
  const at = spec.indexOf('@', 1);
  const name = at === -1 ? spec : spec.slice(0, at);
  const range = at === -1 ? 'latest' : spec.slice(at + 1) || 'latest';
  if (!/^(@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*$/i.test(name)) {
    throw new DepsizeError(`"${spec}" is not a package name. Use a name like axios, @scope/name or react@^18.`);
  }
  return { name, range };
}

/** Whether a package's `os`/`cpu` field allows this machine (`!` entries exclude). */
function platformAllowed(list: string[] | undefined, current: string): boolean {
  if (!Array.isArray(list) || list.length === 0) return true;
  if (list.includes(`!${current}`)) return false;
  const allowed = list.filter((entry) => !entry.startsWith('!'));
  return allowed.length === 0 || allowed.includes(current);
}

function registryFrom(options: EstimateOptions): string {
  const registry = options.registry ?? process.env.npm_config_registry ?? process.env.NPM_CONFIG_REGISTRY;
  return (registry || 'https://registry.npmjs.org').replace(/\/+$/, '');
}

/** Sums the file sizes inside a package tarball (.tgz). Returns null when it cannot be downloaded or read. */
export async function tarballSize(url: string, fetchImpl: typeof fetch = fetch): Promise<number | null> {
  try {
    const response = await fetchImpl(url, { signal: AbortSignal.timeout(60_000) });
    if (!response.ok) return null;
    const tar = gunzipSync(Buffer.from(await response.arrayBuffer()));
    let size = 0;
    for (let offset = 0; offset + 512 <= tar.length;) {
      const header = tar.subarray(offset, offset + 512);
      if (header.every((byte) => byte === 0)) break;
      const field = header.subarray(124, 136).toString('latin1');
      const end = field.indexOf('\0');
      const length = parseInt(field.slice(0, end === -1 ? 12 : end).trim() || '0', 8);
      const type = header[156];
      if (type === 0x30 || type === 0) size += length; // regular files ("0", or NUL in old tarballs)
      offset += 512 + Math.ceil(length / 512) * 512;
    }
    return size;
  } catch {
    return null;
  }
}

/**
 * Estimates what installing packages would add, using the npm registry: nothing is installed. Sizes come from the
 * registry's `unpackedSize`, or from the tarball for old packages that lack it. Dependencies already installed in the
 * project at a matching version count as free, and optional dependencies for other platforms are skipped.
 *
 * ```js
 * const estimate = await estimateAdd(['axios', 'ky']);
 * for (const pkg of estimate.packages) console.log(pkg.name, pkg.addedSize);
 * ```
 */
export async function estimateAdd(specs: string[], options: EstimateOptions = {}): Promise<Estimate> {
  if (specs.length === 0) throw new DepsizeError('Tell me what to estimate, for example: depsize add axios');
  const wanted = specs.map((spec) => ({ spec, ...parseSpec(spec) }));
  const registry = registryFrom(options);
  const fetchImpl = options.fetch ?? fetch;

  const installed = new Map<string, string[]>();
  if (!options.fresh) {
    try {
      const graph = await buildGraph(options.cwd ?? process.cwd());
      for (const node of graph.packages.values()) {
        if (!node.linked) installed.set(node.name, [...(installed.get(node.name) ?? []), node.version]);
      }
    } catch (error) {
      if (!(error instanceof DepsizeError)) throw error;
      // No project here: estimate a clean install.
    }
  }

  let active = 0;
  const waiting: (() => void)[] = [];
  /** Runs registry requests at most MAX_CONCURRENT_REQUESTS at a time. */
  const limited = async <T>(task: () => Promise<T>): Promise<T> => {
    if (active >= MAX_CONCURRENT_REQUESTS) await new Promise<void>((resolve) => waiting.push(resolve));
    active++;
    try {
      return await task();
    } finally {
      active--;
      waiting.shift()?.();
    }
  };

  const packuments = new Map<string, Promise<Packument>>();
  const getPackument = (name: string): Promise<Packument> => {
    let result = packuments.get(name);
    if (!result) {
      result = limited(async () => {
        let response: Response;
        try {
          response = await fetchImpl(`${registry}/${name.replace('/', '%2f')}`, {
            headers: { accept: 'application/vnd.npm.install-v1+json; q=1.0, application/json; q=0.8' },
            signal: AbortSignal.timeout(30_000),
          });
        } catch (error) {
          throw new DepsizeError(`Cannot reach the registry at ${registry}: ${(error as Error).message}`);
        }
        if (response.status === 404) throw new DepsizeError(`${name} is not on the registry (${registry}).`);
        if (!response.ok) throw new DepsizeError(`The registry answered ${response.status} for ${name}.`);
        return (await response.json()) as Packument;
      });
      packuments.set(name, result);
    }
    return result;
  };

  const sizes = new Map<PackageVersion, Promise<number | null>>();
  const sizeOf = (manifest: PackageVersion): Promise<number | null> => {
    let result = sizes.get(manifest);
    if (!result) {
      const known = manifest.dist?.unpackedSize;
      const tarball = manifest.dist?.tarball;
      result =
        typeof known === 'number'
          ? Promise.resolve(known)
          : tarball
            ? limited(() => tarballSize(tarball, fetchImpl))
            : Promise.resolve(null);
      sizes.set(manifest, result);
    }
    return result;
  };

  const pick = (packument: Packument, name: string, range: string): string => {
    const tagged = packument['dist-tags']?.[range];
    if (tagged && packument.versions?.[tagged]) return tagged;
    const latest = packument['dist-tags']?.latest;
    // Like npm: prefer the `latest` tag when it satisfies the range.
    const version =
      latest && satisfies(latest, range) ? latest : maxSatisfying(Object.keys(packument.versions ?? {}), range);
    if (!version) throw new DepsizeError(`No version of ${name} matches "${range}".`);
    return version;
  };

  /** Resolves a set of roots together; shared dependencies are counted once. */
  const resolve = async (roots: Wanted[]) => {
    const added = new Map<string, PackageVersion>(); // name@version → manifest
    const versionsByName = new Map<string, string[]>();
    let reused = 0;
    let unknown = 0;
    const has = (map: Map<string, string[]>, name: string, range: string) =>
      (map.get(name) ?? []).some((version) => satisfies(version, range));

    let queue = roots;
    while (queue.length > 0) {
      const next: Wanted[] = [];
      await Promise.all(
        queue.map(async ({ name, range, optional }) => {
          if (has(installed, name, range)) {
            reused++;
            return;
          }
          if (has(versionsByName, name, range)) return;
          let packument: Packument;
          let version: string;
          try {
            packument = await getPackument(name);
            version = pick(packument, name, range);
          } catch (error) {
            if (roots.some((root) => root.name === name && root.range === range)) throw error;
            if (!optional) unknown++;
            return;
          }
          const manifest = packument.versions![version]!;
          const fits = platformAllowed(manifest.os, process.platform) && platformAllowed(manifest.cpu, process.arch);
          if (optional && !fits) return; // a native binary for another platform
          if (added.has(`${name}@${version}`)) return;
          added.set(`${name}@${version}`, manifest);
          versionsByName.set(name, [...(versionsByName.get(name) ?? []), version]);

          const optionalDeps = manifest.optionalDependencies ?? {};
          const optionalPeers = manifest.peerDependenciesMeta ?? {};
          const deps: Wanted[] = [
            // npm also lists optional dependencies under `dependencies`; the optional entry wins.
            ...Object.entries(manifest.dependencies ?? {})
              .filter(([dep]) => !(dep in optionalDeps))
              .map(([dep, depRange]) => ({ name: dep, range: depRange, optional: false })),
            ...Object.entries(optionalDeps).map(([dep, depRange]) => ({ name: dep, range: depRange, optional: true })),
            ...Object.entries(manifest.peerDependencies ?? {})
              .filter(([dep]) => !optionalPeers[dep]?.optional)
              .map(([dep, depRange]) => ({ name: dep, range: depRange, optional: false })),
          ];
          for (const dep of deps) {
            const alias = /^npm:((?:@[^/@]+\/)?[^@]+)(?:@(.*))?$/.exec(dep.range);
            const target = alias ? { ...dep, name: alias[1]!, range: alias[2] || 'latest' } : dep;
            if (!parseRange(target.range) && !/^[\w.-]+$/.test(target.range)) {
              unknown++; // git, file, link, http or workspace dependency
              continue;
            }
            next.push(target);
          }
        }),
      );
      queue = next;
    }

    let size = 0;
    for (const measured of await Promise.all([...added.values()].map(sizeOf))) {
      if (measured === null) unknown++;
      else size += measured;
    }
    return { added, size, reused, unknown };
  };

  const packages = await Promise.all(
    wanted.map(async ({ spec, name, range }): Promise<EstimatedPackage> => {
      const packument = await getPackument(name);
      const version = pick(packument, name, range);
      const manifest = packument.versions![version]!;
      const alreadyInstalled = (installed.get(name) ?? []).includes(version);
      const result = alreadyInstalled
        ? { added: new Map(), size: 0, reused: 0, unknown: 0 }
        : await resolve([{ name, range: version, optional: false }]);
      return {
        spec,
        name,
        version,
        size: (await sizeOf(manifest)) ?? 0,
        addedSize: result.size,
        addedPackages: result.added.size,
        reusedPackages: result.reused,
        installed: alreadyInstalled,
        unknownSizes: result.unknown,
        deprecated: typeof manifest.deprecated === 'string' && manifest.deprecated ? manifest.deprecated : null,
      };
    }),
  );

  const together = await resolve(
    packages.filter((pkg) => !pkg.installed).map((pkg) => ({ name: pkg.name, range: pkg.version, optional: false })),
  );
  return {
    registry,
    packages,
    addedSize: together.size,
    addedPackages: together.added.size,
    unknownSizes: together.unknown,
  };
}
