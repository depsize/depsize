/**
 * The subset of semver needed to pick versions from the npm registry: parse, compare, and match ranges
 * (`^`, `~`, x-ranges, comparators, hyphen ranges and `||`), with npm's prerelease rules.
 */

export interface Version {
  major: number;
  minor: number;
  patch: number;
  prerelease: (string | number)[];
}

interface Comparator {
  op: '<' | '<=' | '>' | '>=' | '=';
  version: Version;
  /** Upper bounds like `<2.0.0-0` added while expanding `^`/`~`/x-ranges; they never allow prereleases. */
  implicit?: boolean;
}

type ComparatorSet = Comparator[];

const VERSION = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;
const PARTIAL = /^v?(\d+|[xX*])(?:\.(\d+|[xX*]))?(?:\.(\d+|[xX*]))?(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;

function prerelease(text: string | undefined): (string | number)[] {
  return text ? text.split('.').map((id) => (/^\d+$/.test(id) ? Number(id) : id)) : [];
}

export function parseVersion(text: string): Version | null {
  const match = VERSION.exec(text.trim());
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: prerelease(match[4]),
  };
}

export function compareVersions(a: Version, b: Version): number {
  const core = a.major - b.major || a.minor - b.minor || a.patch - b.patch;
  if (core !== 0) return Math.sign(core);
  if (a.prerelease.length === 0 || b.prerelease.length === 0) {
    return b.prerelease.length - a.prerelease.length === 0 ? 0 : a.prerelease.length === 0 ? 1 : -1;
  }
  for (let i = 0; i < Math.max(a.prerelease.length, b.prerelease.length); i++) {
    const x = a.prerelease[i];
    const y = b.prerelease[i];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    if (x === y) continue;
    if (typeof x === 'number' && typeof y === 'number') return Math.sign(x - y);
    if (typeof x === 'number') return -1;
    if (typeof y === 'number') return 1;
    return x < y ? -1 : 1;
  }
  return 0;
}

const v = (major: number, minor: number, patch: number, pre: (string | number)[] = []): Version => ({
  major,
  minor,
  patch,
  prerelease: pre,
});
const below = (major: number, minor: number, patch: number): Comparator => ({
  op: '<',
  version: v(major, minor, patch, [0]),
  implicit: true,
});

/** Expands one token such as `^1.2`, `>=1.0.0`, `1.x` or `*` into comparators. Returns null if it is not a range. */
function expand(token: string): Comparator[] | null {
  const match = /^(\^|~>?|>=|<=|>|<|=)?\s*(.*)$/.exec(token)!;
  const op = match[1] ?? '';
  const partial = PARTIAL.exec(match[2]!);
  if (!partial) return match[2] === '' && op === '' ? [] : null;
  const wild = (part: string | undefined) => part === undefined || /^[xX*]$/.test(part);
  if (wild(partial[1])) return op === '<' || op === '>' ? [{ op: '<', version: v(0, 0, 0, [0]) }] : [];
  const major = Number(partial[1]);
  const minorWild = wild(partial[2]);
  const minor = minorWild ? 0 : Number(partial[2]);
  const patchWild = minorWild || wild(partial[3]);
  const patch = patchWild ? 0 : Number(partial[3]);
  const pre = patchWild ? [] : prerelease(partial[4]);
  const base = v(major, minor, patch, pre);

  switch (op) {
    case '^':
      if (major > 0 || minorWild) return [{ op: '>=', version: base }, below(major + 1, 0, 0)];
      if (minor > 0 || patchWild) return [{ op: '>=', version: base }, below(0, minor + 1, 0)];
      return [{ op: '>=', version: base }, below(0, 0, patch + 1)];
    case '~':
    case '~>':
      return [{ op: '>=', version: base }, minorWild ? below(major + 1, 0, 0) : below(major, minor + 1, 0)];
    case '>':
      if (minorWild) return [{ op: '>=', version: v(major + 1, 0, 0) }];
      if (patchWild) return [{ op: '>=', version: v(major, minor + 1, 0) }];
      return [{ op: '>', version: base }];
    case '>=':
      return [{ op: '>=', version: base }];
    case '<':
      return [{ op: '<', version: patchWild ? v(major, minor, 0, [0]) : base, implicit: patchWild }];
    case '<=':
      if (minorWild) return [below(major + 1, 0, 0)];
      if (patchWild) return [below(major, minor + 1, 0)];
      return [{ op: '<=', version: base }];
    default:
      if (minorWild) return [{ op: '>=', version: base }, below(major + 1, 0, 0)];
      if (patchWild) return [{ op: '>=', version: base }, below(major, minor + 1, 0)];
      return [{ op: '=', version: base }];
  }
}

/** Parses a range into comparator sets (one per `||` alternative). Returns null for non-semver specs. */
export function parseRange(range: string): ComparatorSet[] | null {
  const sets: ComparatorSet[] = [];
  for (const part of range.split('||')) {
    const text = part.trim().replace(/(\^|~>?|>=|<=|>|<|=)\s+/g, '$1');
    const hyphen = /^(\S+)\s+-\s+(\S+)$/.exec(text);
    if (hyphen) {
      const low = expand(`>=${hyphen[1]}`);
      const high = expand(`<=${hyphen[2]}`);
      if (!low || !high) return null;
      sets.push([...low, ...high]);
      continue;
    }
    const set: ComparatorSet = [];
    for (const token of text.split(/\s+/).filter(Boolean)) {
      const comparators = expand(token);
      if (!comparators) return null;
      set.push(...comparators);
    }
    sets.push(set);
  }
  return sets;
}

function test(version: Version, comparator: Comparator): boolean {
  const order = compareVersions(version, comparator.version);
  switch (comparator.op) {
    case '<':
      return order < 0;
    case '<=':
      return order <= 0;
    case '>':
      return order > 0;
    case '>=':
      return order >= 0;
    default:
      return order === 0;
  }
}

function satisfiesSet(version: Version, set: ComparatorSet): boolean {
  if (!set.every((comparator) => test(version, comparator))) return false;
  if (version.prerelease.length === 0) return true;
  // npm only lets a prerelease match when the range names a prerelease of the same major.minor.patch.
  return set.some(
    (c) =>
      !c.implicit &&
      c.version.prerelease.length > 0 &&
      c.version.major === version.major &&
      c.version.minor === version.minor &&
      c.version.patch === version.patch,
  );
}

export function satisfies(version: string, range: string): boolean {
  const parsed = parseVersion(version);
  const sets = parseRange(range);
  return Boolean(parsed && sets && sets.some((set) => satisfiesSet(parsed, set)));
}

/** The highest version that satisfies the range, or null. */
export function maxSatisfying(versions: string[], range: string): string | null {
  const sets = parseRange(range);
  if (!sets) return null;
  let best: { text: string; version: Version } | null = null;
  for (const text of versions) {
    const version = parseVersion(text);
    if (!version || !sets.some((set) => satisfiesSet(version, set))) continue;
    if (!best || compareVersions(version, best.version) > 0) best = { text, version };
  }
  return best?.text ?? null;
}
