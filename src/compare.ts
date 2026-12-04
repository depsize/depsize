import { DepsizeError } from './scan.js';
import type { Comparison, PackageChange, Report } from './types.js';

interface Group {
  versions: Set<string>;
  size: number;
}

function group(report: Report): Map<string, Group> {
  const groups = new Map<string, Group>();
  for (const pkg of report.packages) {
    const entry = groups.get(pkg.name) ?? { versions: new Set<string>(), size: 0 };
    entry.versions.add(pkg.version);
    entry.size += pkg.size;
    groups.set(pkg.name, entry);
  }
  return groups;
}

const sorted = (versions: Set<string> | undefined) =>
  [...(versions ?? [])].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));

/**
 * Compares two reports, e.g. a snapshot saved on the main branch with the current branch.
 * Packages are grouped by name, so an upgrade shows as one change rather than a removal plus an addition.
 */
export function compare(before: Report, after: Report): Comparison {
  const old = group(before);
  const now = group(after);
  const added: PackageChange[] = [];
  const removed: PackageChange[] = [];
  const changed: PackageChange[] = [];

  for (const name of new Set([...old.keys(), ...now.keys()])) {
    const a = old.get(name);
    const b = now.get(name);
    const change: PackageChange = {
      name,
      before: sorted(a?.versions),
      after: sorted(b?.versions),
      sizeBefore: a?.size ?? 0,
      sizeAfter: b?.size ?? 0,
      delta: (b?.size ?? 0) - (a?.size ?? 0),
    };
    if (!a) added.push(change);
    else if (!b) removed.push(change);
    else if (change.delta !== 0 || change.before.join() !== change.after.join()) changed.push(change);
  }

  const bySize = (x: PackageChange, y: PackageChange) =>
    Math.abs(y.delta) - Math.abs(x.delta) || x.name.localeCompare(y.name);
  return {
    totalBefore: before.totalSize,
    totalAfter: after.totalSize,
    delta: after.totalSize - before.totalSize,
    packagesBefore: before.packageCount,
    packagesAfter: after.packageCount,
    added: added.sort(bySize),
    removed: removed.sort(bySize),
    changed: changed.sort(bySize),
  };
}

/** Validates parsed JSON as a depsize report (as written by `depsize --json`). */
export function parseReport(value: unknown): Report {
  const report = value as Partial<Report> | null;
  if (
    !report ||
    typeof report !== 'object' ||
    report.tool !== 'depsize' ||
    report.schema !== 1 ||
    !Array.isArray(report.packages) ||
    typeof report.totalSize !== 'number'
  ) {
    throw new DepsizeError('Not a depsize snapshot. Create one with: depsize --json > base.json');
  }
  return report as Report;
}
