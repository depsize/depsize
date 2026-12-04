/** How a dependency is declared in the project's package.json. */
export type DependencyType = 'prod' | 'dev' | 'optional' | 'peer';

/** The package manager that produced node_modules, detected from lockfiles and layout. */
export type PackageManager = 'npm' | 'pnpm' | 'yarn' | 'bun' | 'unknown';

export interface AnalyzeOptions {
  /** Project directory (the folder with package.json). Defaults to `process.cwd()`. */
  cwd?: string;
  /** Only count what production installs: `dependencies`, `optionalDependencies` and `peerDependencies`. */
  production?: boolean;
}

/** One installed copy of a package. */
export interface InstalledPackage {
  name: string;
  version: string;
  /** Path relative to the project, with forward slashes. */
  path: string;
  /** Bytes on disk of the package's own files (nested node_modules excluded). */
  size: number;
  files: number;
}

/** A dependency listed in the project's package.json. */
export interface DirectDependency {
  name: string;
  /** Installed version, or `null` when it is not installed. */
  version: string | null;
  type: DependencyType;
  /** The package's own files. */
  size: number;
  /** The package plus everything it pulls in (each package counted once). */
  totalSize: number;
  /** Number of packages in `totalSize`. */
  packages: number;
  /** What uninstalling it would free: packages that nothing else depends on. */
  savings: number;
  missing: boolean;
}

/** A package installed more than once. */
export interface Duplicate {
  name: string;
  versions: string[];
  copies: number;
  /** Size of all copies together. */
  size: number;
  /** Everything except the largest copy: what deduplicating could save at best. */
  wasted: number;
}

/** A heavy direct dependency with a known lighter or built-in replacement. */
export interface Alternative {
  name: string;
  /** Size including its dependencies. */
  size: number;
  suggestion: string;
}

export interface Report {
  /** Identifies a depsize snapshot; bumped when the JSON shape changes. */
  schema: 1;
  tool: 'depsize';
  /** Project name from package.json, if any. */
  project: string | null;
  manager: PackageManager;
  production: boolean;
  /** Bytes of every counted package. */
  totalSize: number;
  packageCount: number;
  fileCount: number;
  /** Direct dependencies, heaviest first (by `totalSize`). */
  dependencies: DirectDependency[];
  /** Installed packages no direct dependency leads to (leftovers, extraneous or hoisted extras). */
  unattributedSize: number;
  duplicates: Duplicate[];
  alternatives: Alternative[];
  /** Every counted package copy, heaviest first. Used by `compare`. */
  packages: InstalledPackage[];
}

export interface PackageChange {
  name: string;
  /** Versions before; empty when the package is new. */
  before: string[];
  /** Versions after; empty when the package was removed. */
  after: string[];
  sizeBefore: number;
  sizeAfter: number;
  delta: number;
}

export interface Comparison {
  totalBefore: number;
  totalAfter: number;
  delta: number;
  packagesBefore: number;
  packagesAfter: number;
  added: PackageChange[];
  removed: PackageChange[];
  changed: PackageChange[];
}

export interface WhyResult {
  name: string;
  copies: WhyCopy[];
}

export interface WhyCopy {
  version: string;
  path: string;
  size: number;
  /** Direct dependencies that lead to this copy. */
  requiredBy: { name: string; type: DependencyType }[];
  /** One shortest chain from a direct dependency to this copy, e.g. `['next', 'sharp', 'detect-libc']`. */
  chain: string[];
}
