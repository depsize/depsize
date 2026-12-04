import { formatSize } from './size.js';
import type { Estimate } from './estimate.js';
import type { Comparison, PackageChange, Report, WhyResult } from './types.js';

/** A limit checked by the CLI: `--budget`, `--max-increase` or `--max-dep`. */
export interface Check {
  name: 'budget' | 'maxIncrease' | 'maxDep';
  limit: number;
  /** The measured value; for `maxDep`, the heaviest direct dependency. */
  actual: number;
  ok: boolean;
  /** For `maxDep`: the dependencies over the limit (or the heaviest one when all pass). */
  subjects?: string[];
}

const CHECK_LABELS: Record<Check['name'], string> = {
  budget: 'Budget',
  maxIncrease: 'Max increase',
  maxDep: 'Max per dependency',
};

export interface FormatOptions {
  /** Rows per section. Defaults to 10; `Infinity` shows everything. */
  top?: number;
  color?: boolean;
  checks?: Check[];
}

type Paint = (text: string) => string;

function palette(enabled: boolean) {
  const wrap =
    (open: number, close: number): Paint =>
    (text) =>
      enabled ? `\u001b[${open}m${text}\u001b[${close}m` : text;
  return {
    bold: wrap(1, 22),
    dim: wrap(2, 22),
    red: wrap(31, 39),
    green: wrap(32, 39),
    yellow: wrap(33, 39),
    cyan: wrap(36, 39),
  };
}

// eslint-disable-next-line no-control-regex
const visible = (text: string) => text.replace(/\u001b\[\d+m/g, '').length;

/** Aligns columns; `right` lists the indexes of right-aligned (numeric) columns. */
function table(rows: string[][], right: number[] = []): string[] {
  const widths: number[] = [];
  for (const row of rows) row.forEach((cell, i) => (widths[i] = Math.max(widths[i] ?? 0, visible(cell))));
  return rows.map((row) =>
    row
      .map((cell, i) => {
        const pad = ' '.repeat(widths[i]! - visible(cell));
        return right.includes(i) ? pad + cell : i === row.length - 1 ? cell : cell + pad;
      })
      .join('   ')
      .trimEnd(),
  );
}

const plural = (count: number, word: string, many = `${word}s`) => `${count} ${count === 1 ? word : many}`;

function checkLine(check: Check, markdown: boolean): string {
  const label = CHECK_LABELS[check.name];
  let actual = formatSize(check.actual, { signed: check.name === 'maxIncrease' });
  if (check.subjects?.length) {
    const names =
      check.subjects.length > 3 ? [...check.subjects.slice(0, 3), `${check.subjects.length - 3} more`] : check.subjects;
    actual = `${names.join(', ')} (${actual}${check.ok ? '' : ' for the heaviest'})`;
  }
  const limit = formatSize(check.limit);
  if (markdown) {
    return check.ok
      ? `✅ **${label}:** ${actual} (limit ${limit})`
      : `❌ **${label}:** ${actual} is over the ${limit} limit by ${formatSize(check.actual - check.limit)}`;
  }
  return check.ok
    ? `✔ ${label}: ${actual} (limit ${limit})`
    : `✖ ${label}: ${actual} is over the ${limit} limit by ${formatSize(check.actual - check.limit)}`;
}

function more(total: number, shown: number, word: string, many = `${word}s`): string[] {
  const hidden = total - shown;
  return hidden > 0 ? [`… ${hidden} more ${hidden === 1 ? word : many}, show all with --all`] : [];
}

/** The default terminal report. */
export function formatReport(report: Report, options: FormatOptions = {}): string {
  const top = options.top ?? 10;
  const c = palette(options.color ?? false);
  const lines: string[] = [];

  const title = [
    report.project,
    report.manager !== 'unknown' ? report.manager : null,
    report.production ? 'production' : null,
  ]
    .filter(Boolean)
    .join(' · ');
  lines.push(
    `${c.bold('depsize')}${title ? c.dim(` · ${title}`) : ''}`,
    `${c.bold(formatSize(report.totalSize))} in ${plural(report.packageCount, 'package')} (${plural(report.fileCount, 'file')})`,
    '',
  );

  const installed = report.dependencies.filter((dep) => !dep.missing);
  const missing = report.dependencies.filter((dep) => dep.missing);
  if (installed.length > 0) {
    const shown = installed.slice(0, top);
    const rows = [
      ['Dependency', 'Type', 'Own', 'With deps', 'Removing saves'].map(c.dim),
      ...shown.map((dep) => [
        `${c.bold(dep.name)}${c.dim(`@${dep.version}`)}`,
        dep.type === 'prod' ? dep.type : c.dim(dep.type),
        formatSize(dep.size),
        c.cyan(formatSize(dep.totalSize)),
        dep.savings > 0 ? c.green(formatSize(dep.savings)) : c.dim('0 B'),
      ]),
    ];
    lines.push(
      ...table(rows, [2, 3, 4]),
      ...more(installed.length, shown.length, 'dependency', 'dependencies').map(c.dim),
    );
  } else {
    lines.push(c.dim('No installed dependencies.'));
  }
  if (missing.length > 0) {
    lines.push(c.yellow(`Not installed: ${missing.map((dep) => dep.name).join(', ')}`));
  }
  if (report.unattributedSize > 0) {
    lines.push(
      c.dim(`${formatSize(report.unattributedSize)} is not needed by any dependency (leftovers; try a clean install)`),
    );
  }

  if (report.duplicates.length > 0) {
    const wasted = report.duplicates.reduce((sum, dup) => sum + dup.wasted, 0);
    const shown = report.duplicates.slice(0, top);
    lines.push(
      '',
      `${c.bold('Duplicates')} ${c.dim(`· ${plural(report.duplicates.length, 'package')}, up to ${formatSize(wasted)} wasted`)}`,
      ...table(
        shown.map((dup) => [
          dup.name,
          c.dim(dup.versions.join(', ')),
          `${dup.copies} copies`,
          c.yellow(`${formatSize(dup.wasted)} wasted`),
        ]),
        [3],
      ),
      ...more(report.duplicates.length, shown.length, 'duplicate').map(c.dim),
    );
  }

  if (report.alternatives.length > 0) {
    lines.push(
      '',
      c.bold('Lighter alternatives'),
      ...table(
        report.alternatives.map((alt) => [alt.name, formatSize(alt.size), `→ ${alt.suggestion}`]),
        [1],
      ),
    );
  }

  return withChecks(lines, options, c);
}

function withChecks(lines: string[], options: FormatOptions, c: ReturnType<typeof palette>): string {
  if (options.checks?.length) {
    lines.push('', ...options.checks.map((check) => (check.ok ? c.green : c.red)(checkLine(check, false))));
  }
  return lines.join('\n') + '\n';
}

const md = (text: string) => text.replace(/[|\\`*_<>]/g, (ch) => `\\${ch}`);

/** A Markdown report, for PR comments and job summaries. */
export function formatReportMarkdown(report: Report, options: FormatOptions = {}): string {
  const top = options.top ?? 10;
  const installed = report.dependencies.filter((dep) => !dep.missing);
  const lines = [
    '<!-- depsize -->',
    `### 📦 depsize: ${formatSize(report.totalSize)} in ${plural(report.packageCount, 'package')}${report.production ? ' (production)' : ''}`,
    '',
  ];
  if (installed.length > 0) {
    lines.push('| Dependency | Type | Own | With deps | Removing saves |', '| --- | --- | ---: | ---: | ---: |');
    for (const dep of installed.slice(0, top)) {
      lines.push(
        `| ${md(dep.name)} ${md(dep.version ?? '')} | ${dep.type} | ${formatSize(dep.size)} | ${formatSize(dep.totalSize)} | ${formatSize(dep.savings)} |`,
      );
    }
    if (installed.length > top) lines.push('', `<sub>${installed.length - top} more not shown.</sub>`);
  }
  if (report.duplicates.length > 0) {
    const wasted = report.duplicates.reduce((sum, dup) => sum + dup.wasted, 0);
    lines.push(
      '',
      `<details><summary>${plural(report.duplicates.length, 'duplicate package')}, up to ${formatSize(wasted)} wasted</summary>`,
      '',
      '| Package | Versions | Copies | Wasted |',
      '| --- | --- | ---: | ---: |',
      ...report.duplicates
        .slice(0, top)
        .map(
          (dup) => `| ${md(dup.name)} | ${md(dup.versions.join(', '))} | ${dup.copies} | ${formatSize(dup.wasted)} |`,
        ),
      '',
      '</details>',
    );
  }
  if (report.alternatives.length > 0) {
    lines.push(
      '',
      '**Lighter alternatives**',
      '',
      ...report.alternatives.map((alt) => `- **${md(alt.name)}** (${formatSize(alt.size)}) → ${md(alt.suggestion)}`),
    );
  }
  if (options.checks?.length) lines.push('', ...options.checks.map((check) => checkLine(check, true)));
  return lines.join('\n') + '\n';
}

function changeLabel(change: PackageChange): string {
  if (change.before.length === 0) return change.after.join(', ');
  if (change.after.length === 0) return change.before.join(', ');
  return `${change.before.join(', ')} → ${change.after.join(', ')}`;
}

function changes(comparison: Comparison) {
  return [
    ...comparison.added.map((change) => ({ kind: 'added', change })),
    ...comparison.removed.map((change) => ({ kind: 'removed', change })),
    ...comparison.changed.map((change) => ({ kind: 'updated', change })),
  ].sort((a, b) => Math.abs(b.change.delta) - Math.abs(a.change.delta) || a.change.name.localeCompare(b.change.name));
}

/** Terminal output for `--compare`. */
export function formatComparison(comparison: Comparison, options: FormatOptions = {}): string {
  const top = options.top ?? 10;
  const c = palette(options.color ?? false);
  const delta = formatSize(comparison.delta, { signed: true });
  const lines = [
    `${c.bold('depsize')} ${(comparison.delta > 0 ? c.red : c.green)(c.bold(delta))}`,
    c.dim(
      `${formatSize(comparison.totalBefore)} → ${formatSize(comparison.totalAfter)} · ${comparison.packagesBefore} → ${comparison.packagesAfter} packages`,
    ),
    '',
  ];
  const all = changes(comparison);
  if (all.length === 0) {
    lines.push(c.dim('No dependency changes.'));
  } else {
    const color = { added: c.red, removed: c.green, updated: c.yellow } as Record<string, Paint>;
    lines.push(
      ...table(
        all
          .slice(0, top)
          .map(({ kind, change }) => [
            color[kind]!(kind),
            change.name,
            c.dim(changeLabel(change)),
            formatSize(change.delta, { signed: true }),
          ]),
        [3],
      ),
      ...more(all.length, Math.min(all.length, top), 'change').map(c.dim),
    );
  }
  return withChecks(lines, options, c);
}

/** Markdown for `--compare --markdown`: the PR comment. */
export function formatComparisonMarkdown(comparison: Comparison, options: FormatOptions = {}): string {
  const top = options.top ?? 10;
  const icon = comparison.delta > 0 ? '📈' : comparison.delta < 0 ? '📉' : '📦';
  const lines = [
    '<!-- depsize -->',
    `### ${icon} depsize: ${formatSize(comparison.delta, { signed: true })}`,
    '',
    `${formatSize(comparison.totalBefore)} → **${formatSize(comparison.totalAfter)}** · ${comparison.packagesBefore} → ${comparison.packagesAfter} packages`,
  ];
  const all = changes(comparison);
  if (all.length === 0) {
    lines.push('', 'No dependency changes.');
  } else {
    lines.push('', '| | Package | Version | Size |', '| --- | --- | --- | ---: |');
    for (const { kind, change } of all.slice(0, top)) {
      lines.push(
        `| ${kind} | ${md(change.name)} | ${md(changeLabel(change))} | ${formatSize(change.delta, { signed: true })} |`,
      );
    }
    if (all.length > top) lines.push('', `<sub>${all.length - top} smaller changes not shown.</sub>`);
  }
  if (options.checks?.length) lines.push('', ...options.checks.map((check) => checkLine(check, true)));
  return lines.join('\n') + '\n';
}

/** Terminal output for `depsize why <name>`. */
export function formatWhy(result: WhyResult, options: FormatOptions = {}): string {
  const c = palette(options.color ?? false);
  if (result.copies.length === 0) return `${c.bold(result.name)} is not installed.\n`;
  const lines = [`${c.bold(result.name)} ${c.dim(`· ${plural(result.copies.length, 'copy', 'copies')}`)}`];
  for (const copy of result.copies) {
    lines.push(
      '',
      `${c.bold(copy.version)}   ${formatSize(copy.size)}   ${c.dim(copy.path)}`,
      copy.requiredBy.length > 0
        ? `  needed by ${copy.requiredBy.map((root) => `${root.name}${root.type === 'prod' ? '' : c.dim(` (${root.type})`)}`).join(', ')}`
        : c.dim('  not needed by any dependency (a leftover)'),
    );
    if (copy.chain.length > 1) lines.push(`  ${c.dim('via')} ${copy.chain.join(c.dim(' → '))}`);
  }
  return lines.join('\n') + '\n';
}

/** Terminal output for `depsize add`. */
export function formatEstimate(estimate: Estimate, options: FormatOptions = {}): string {
  const c = palette(options.color ?? false);
  const lines = [`${c.bold('depsize add')} ${c.dim('· sizes from the npm registry, nothing installed')}`, ''];
  const rows = [
    ['Package', 'Own', 'Adds', 'New packages'].map(c.dim),
    ...estimate.packages.map((pkg) => [
      `${c.bold(pkg.name)}${c.dim(`@${pkg.version}`)}`,
      formatSize(pkg.size),
      pkg.installed ? c.green('installed') : c.cyan(formatSize(pkg.addedSize)),
      pkg.installed
        ? c.dim('0')
        : `${pkg.addedPackages}${pkg.reusedPackages > 0 ? c.dim(` (+${pkg.reusedPackages} already installed)`) : ''}`,
    ]),
  ];
  lines.push(...table(rows, [1, 2]));
  if (estimate.packages.length > 1) {
    lines.push(
      '',
      `All together: ${c.bold(formatSize(estimate.addedSize))} in ${plural(estimate.addedPackages, 'new package')}`,
    );
  }
  for (const pkg of estimate.packages) {
    if (pkg.deprecated) lines.push(c.yellow(`⚠ ${pkg.name}@${pkg.version} is deprecated: ${pkg.deprecated}`));
  }
  const unknown = Math.max(estimate.unknownSizes, ...estimate.packages.map((pkg) => pkg.unknownSizes));
  if (unknown > 0) {
    lines.push(
      c.dim(
        `${plural(unknown, 'package has', 'packages have')} no size on the registry, so the real size is a bit higher.`,
      ),
    );
  }
  return lines.join('\n') + '\n';
}
