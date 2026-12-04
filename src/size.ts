const UNITS = ['B', 'kB', 'MB', 'GB', 'TB'] as const;

/**
 * Formats bytes the way npm does, with decimal units: `1234567` → `"1.2 MB"`.
 * Pass `signed: true` to always show the sign: `"+1.2 MB"`, `"-300 B"`.
 */
export function formatSize(bytes: number, options: { signed?: boolean } = {}): string {
  const sign = bytes < 0 ? '-' : options.signed && bytes > 0 ? '+' : '';
  let value = Math.abs(bytes);
  let unit = 0;
  while (value >= 1000 && unit < UNITS.length - 1) {
    value /= 1000;
    unit++;
  }
  const text = unit === 0 ? String(Math.round(value)) : value.toFixed(1);
  return `${sign}${text} ${UNITS[unit]}`;
}

const MULTIPLIERS: Record<string, number> = {
  b: 1,
  k: 1e3,
  kb: 1e3,
  m: 1e6,
  mb: 1e6,
  g: 1e9,
  gb: 1e9,
  kib: 1024,
  mib: 1024 ** 2,
  gib: 1024 ** 3,
};

/**
 * Parses a size such as `"150MB"`, `"1.5 GB"`, `"500kB"`, `"200MiB"` or `"1048576"` into bytes.
 * Units are decimal (MB = 1,000,000 bytes) like npm; use MiB/GiB for binary. Throws on anything else.
 */
export function parseSize(input: string | number): number {
  if (typeof input === 'number') {
    if (Number.isFinite(input) && input >= 0) return Math.round(input);
    throw new TypeError(`Invalid size: ${input}`);
  }
  const match = /^\s*(\d+(?:\.\d+)?)\s*([a-z]*)\s*$/i.exec(input);
  const multiplier = match ? MULTIPLIERS[(match[2] || 'b').toLowerCase()] : undefined;
  if (!match || multiplier === undefined) {
    throw new TypeError(`Invalid size "${input}". Use a number with a unit, like 150MB, 1.5GB or 500kB.`);
  }
  return Math.round(Number(match[1]) * multiplier);
}
