import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { analyze, why } from './analyze.js';
import { compare, parseReport } from './compare.js';
import {
  formatComparison,
  formatComparisonMarkdown,
  formatEstimate,
  formatReport,
  formatReportMarkdown,
  formatWhy,
  type Check,
} from './format.js';
import { estimateAdd } from './estimate.js';
import { DepsizeError, readManifest } from './scan.js';
import { parseSize } from './size.js';

const HELP = `depsize: see what makes node_modules heavy

Usage
  depsize [options]            Heaviest dependencies, duplicates and lighter alternatives
  depsize why <package>        Why a package is installed, and which dependencies need it
  depsize add <package...>     What installing packages would add, before you install them
                               (sizes from the npm registry; compare candidates: depsize add axios ky)

Options
  -C, --cwd <dir>              Project folder (default: current folder)
  -p, --prod                   Only production dependencies (what a deploy installs)
  -n, --top <n>                Rows per section (default: 10)
  -a, --all                    Show every row
      --json                   Machine-readable report; save it as a snapshot for --compare
      --markdown               Markdown, for PR comments and job summaries
      --fresh                  With add: ignore what is installed (estimate a clean install)

CI checks (exit code 1 when a limit is exceeded)
      --budget <size>          Fail when the total is over <size>, e.g. 150MB
      --max-dep <size>         Fail when any direct dependency (with its deps) is over <size>
      --compare <file>         Compare with a snapshot saved by --json
      --max-increase <size>    With --compare: fail when the total grew by more than <size>

  -h, --help                   Show this help
  -v, --version                Show the version

Limits can also live in package.json:
  { "depsize": { "budget": "150MB", "maxDep": "20MB", "maxIncrease": "5MB" } }

Exit codes: 0 ok · 1 a limit was exceeded, or "why" found nothing · 2 usage or setup error
Docs: https://github.com/depsize/depsize#readme
`;

export interface CliIO {
  stdout: (text: string) => void;
  stderr: (text: string) => void;
  env: Record<string, string | undefined>;
  /** Whether stdout is a terminal (enables colour). */
  isTTY: boolean;
  /** Used by `add` to reach the registry. */
  fetch?: typeof fetch;
}

interface Config {
  budget?: string | number;
  maxDep?: string | number;
  maxIncrease?: string | number;
  production?: boolean;
}

function version(): string {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };
  return pkg.version;
}

function useColor(io: CliIO, disabled: boolean): boolean {
  if (disabled || io.env.NO_COLOR) return false;
  if (io.env.FORCE_COLOR !== undefined) return io.env.FORCE_COLOR !== '0';
  return io.isTTY;
}

async function readConfig(cwd: string): Promise<Config> {
  const config = (await readManifest(cwd))?.depsize;
  return config !== null && typeof config === 'object' && !Array.isArray(config) ? (config as Config) : {};
}

function parseTop(value: string | undefined, all: boolean | undefined): number {
  if (all) return Infinity;
  if (value === undefined) return 10;
  const top = Number(value);
  if (!Number.isInteger(top) || top < 1)
    throw new DepsizeError(`--top must be a whole number of at least 1, got "${value}"`);
  return top;
}

async function readSnapshot(file: string) {
  let bytes: Buffer;
  try {
    bytes = await readFile(file);
  } catch {
    throw new DepsizeError(`Cannot read snapshot ${file}. Create one with: depsize --json > ${file}`);
  }
  // Windows PowerShell's `>` writes UTF-16 LE with a byte order mark; other shells write UTF-8.
  const text = bytes[0] === 0xff && bytes[1] === 0xfe ? bytes.toString('utf16le') : bytes.toString('utf8');
  try {
    return parseReport(JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text));
  } catch (error) {
    if (error instanceof DepsizeError) throw error;
    throw new DepsizeError(`${file} is not valid JSON. Create a snapshot with: depsize --json > ${file}`);
  }
}

/** Runs the CLI and returns the exit code. Separate from cli.ts so it can be tested in-process. */
export async function run(argv: string[], partialIO: Partial<CliIO> = {}): Promise<number> {
  const io: CliIO = {
    stdout: (text) => process.stdout.write(text),
    stderr: (text) => process.stderr.write(text),
    env: process.env,
    isTTY: Boolean(process.stdout.isTTY),
    ...partialIO,
  };

  try {
    const { values, positionals } = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        cwd: { type: 'string', short: 'C' },
        prod: { type: 'boolean', short: 'p' },
        production: { type: 'boolean' },
        top: { type: 'string', short: 'n' },
        all: { type: 'boolean', short: 'a' },
        json: { type: 'boolean' },
        markdown: { type: 'boolean' },
        budget: { type: 'string' },
        compare: { type: 'string' },
        'max-increase': { type: 'string' },
        'max-dep': { type: 'string' },
        fresh: { type: 'boolean' },
        'no-color': { type: 'boolean' },
        help: { type: 'boolean', short: 'h' },
        version: { type: 'boolean', short: 'v' },
      },
    });

    if (values.help) {
      io.stdout(HELP);
      return 0;
    }
    if (values.version) {
      io.stdout(`${version()}\n`);
      return 0;
    }

    const cwd = path.resolve(values.cwd ?? '.');
    const config = await readConfig(cwd);
    const production = Boolean(values.prod || values.production || config.production === true);
    const options = { top: parseTop(values.top, values.all), color: useColor(io, Boolean(values['no-color'])) };
    const [command, ...rest] = positionals;

    if (command === 'why') {
      if (rest.length !== 1) throw new DepsizeError('Usage: depsize why <package>');
      const result = await why(rest[0]!, { cwd, production });
      io.stdout(values.json ? `${JSON.stringify(result, null, 2)}\n` : formatWhy(result, options));
      return result.copies.length > 0 ? 0 : 1;
    }
    if (command === 'add') {
      const estimate = await estimateAdd(rest, {
        cwd,
        fresh: Boolean(values.fresh),
        ...(io.fetch ? { fetch: io.fetch } : {}),
      });
      io.stdout(values.json ? `${JSON.stringify(estimate, null, 2)}\n` : formatEstimate(estimate, options));
      return 0;
    }
    if (command !== undefined) {
      throw new DepsizeError(`Unknown command "${command}". Run depsize --help to see what it can do.`);
    }

    const budget = values.budget ?? config.budget;
    const maxIncrease = values['max-increase'] ?? config.maxIncrease;
    if (values['max-increase'] !== undefined && values.compare === undefined) {
      throw new DepsizeError('--max-increase needs a snapshot to compare with: --compare base.json');
    }

    const report = await analyze({ cwd, production });
    const checks: Check[] = [];
    if (budget !== undefined) {
      const limit = parseSize(budget);
      checks.push({ name: 'budget', limit, actual: report.totalSize, ok: report.totalSize <= limit });
    }
    const maxDep = values['max-dep'] ?? config.maxDep;
    if (maxDep !== undefined) {
      const limit = parseSize(maxDep);
      const installed = report.dependencies.filter((dep) => !dep.missing); // sorted heaviest first
      const over = installed.filter((dep) => dep.totalSize > limit);
      const heaviest = installed[0];
      checks.push({
        name: 'maxDep',
        limit,
        actual: heaviest?.totalSize ?? 0,
        ok: over.length === 0,
        subjects: (over.length > 0 ? over : installed.slice(0, 1)).map((dep) => dep.name),
      });
    }

    if (values.compare !== undefined) {
      const comparison = compare(await readSnapshot(values.compare), report);
      if (maxIncrease !== undefined) {
        const limit = parseSize(maxIncrease);
        checks.push({ name: 'maxIncrease', limit, actual: comparison.delta, ok: comparison.delta <= limit });
      }
      io.stdout(
        values.json
          ? `${JSON.stringify({ ...comparison, checks }, null, 2)}\n`
          : values.markdown
            ? formatComparisonMarkdown(comparison, { ...options, checks })
            : formatComparison(comparison, { ...options, checks }),
      );
    } else {
      io.stdout(
        values.json
          ? `${JSON.stringify(checks.length > 0 ? { ...report, checks } : report, null, 2)}\n`
          : values.markdown
            ? formatReportMarkdown(report, { ...options, checks })
            : formatReport(report, { ...options, checks }),
      );
    }
    return checks.every((check) => check.ok) ? 0 : 1;
  } catch (error) {
    const known =
      error instanceof DepsizeError ||
      error instanceof TypeError ||
      (error as { code?: string }).code?.startsWith('ERR_PARSE_ARGS');
    io.stderr(`depsize: ${known ? (error as Error).message : String((error as Error).stack ?? error)}\n`);
    return 2;
  }
}
