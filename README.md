# depsize

**See what makes `node_modules` heavy, what removing each dependency would save, and stop it growing in CI.**

[![npm version](https://img.shields.io/npm/v/depsize?color=cb3837&logo=npm)](https://www.npmjs.com/package/depsize)
[![CI](https://github.com/depsize/depsize/actions/workflows/ci.yml/badge.svg)](https://github.com/depsize/depsize/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](LICENSE)
![Zero dependencies](https://img.shields.io/badge/dependencies-0-brightgreen)

```sh
npx depsize
```

```
depsize · my-app · npm
28.1 MB in 187 packages (4198 files)

Dependency            Type        Own   With deps   Removing saves
eslint@9.39.5         dev      3.0 MB     11.3 MB          11.2 MB
@babel/core@7.29.17   prod   811.3 kB     10.1 MB          10.0 MB
moment@2.31.0         prod     4.5 MB      4.5 MB           4.5 MB
express@5.3.0         prod    76.6 kB      2.3 MB           2.2 MB

Duplicates · 1 package, up to 32.3 kB wasted
eslint-visitor-keys   3.4.3, 4.2.1   2 copies   32.3 kB wasted

Lighter alternatives
moment   4.5 MB   → dayjs or date-fns, or the built-in Intl.DateTimeFormat
```

## Why depsize

Most tools tell you how big a package is. depsize answers the questions you actually have:

- **"With deps"**: what a dependency really costs, with everything it pulls in.
- **"Removing saves"**: what uninstalling it would free. Packages that another dependency also needs are not counted, so the number is real.
- **Duplicates**: the same package installed several times, and how much space that wastes.
- **`depsize why <package>`**: who pulls a package in, and through which chain.
- **`depsize add <package>`**: what installing a package would add, before you install it. Compare candidates side by side.
- **A size budget for CI**: fail the build when `node_modules` grows past a limit, when one dependency is too heavy, or when a pull request adds too much. Like [size-limit](https://github.com/ai/size-limit), but for dependencies. There is a [GitHub Action](#github-action) too.

It reads what is installed on disk, so the numbers match your machine, your Docker image and your serverless bundle. No dependencies, no network (except `depsize add`), about a second on a typical project.

Works with **npm, pnpm, Yarn (node-modules linker) and Bun**, including pnpm's symlinked store and monorepos. Needs Node.js 20 or newer.

### How it fits with other tools

| Tool                                                                      | Measures                                      | Use it for                                               |
| ------------------------------------------------------------------------- | --------------------------------------------- | -------------------------------------------------------- |
| **depsize**                                                               | Your installed `node_modules`, per dependency | What to remove, what a package will cost, budgets for CI |
| [size-limit](https://github.com/ai/size-limit)                            | Your JavaScript bundle                        | How much code ships to the browser                       |
| [bundlephobia](https://bundlephobia.com)                                  | One package's bundle size (website)           | Picking a frontend library                               |
| [packagephobia](https://packagephobia.com)                                | One package's install size (website)          | A quick look at a single package                         |
| [node-modules-inspector](https://github.com/antfu/node-modules-inspector) | Your `node_modules`, as an interactive UI     | Exploring the dependency tree visually                   |

They work well together: size-limit for what ships to users, depsize for what you install, deploy and wait for in CI.

## Use it

```sh
npx depsize                 # heaviest dependencies, duplicates, lighter alternatives
npx depsize --prod          # only what production installs (dependencies + optionalDependencies)
npx depsize why lodash      # why is lodash installed?
npx depsize add axios ky    # what would installing these add?
npx depsize --all           # every row, not just the top 10
npx depsize --markdown      # Markdown, for PR comments and job summaries
npx depsize --json          # machine-readable; also a snapshot for --compare
```

Or install it: `npm install --save-dev depsize`.

### `depsize why`

```
$ npx depsize why debug
debug · 1 copy

4.4.3   42.8 kB   node_modules/debug
  needed by @babel/core, eslint (dev), express
  via @babel/core → debug
```

### `depsize add`

See the cost before you install. Sizes come from the npm registry; nothing is downloaded into your project. Dependencies you already have at a matching version count as free, and native binaries for other platforms are skipped.

```
$ npx depsize add axios ky ofetch
depsize add · sizes from the npm registry, nothing installed

Package             Own       Adds   New packages
axios@1.22.0     2.3 MB     3.0 MB   24 (+2 already installed)
ky@2.2.0       603.0 kB   603.0 kB   1
ofetch@1.5.1    63.9 kB   926.0 kB   4

All together: 4.5 MB in 29 new packages
```

Use `--fresh` to ignore what is installed, `--json` for scripts, and `name@range` or `name@tag` for a specific version. Deprecated packages are flagged. Set `npm_config_registry` to use another registry.

## Size budgets in CI

Fail when the total is over a limit:

```sh
npx depsize --prod --budget 10MB
```

```
✖ Budget: 17.5 MB is over the 10.0 MB limit by 7.5 MB
```

Fail when any single dependency (with everything it pulls in) is too heavy:

```sh
npx depsize --prod --max-dep 20MB
```

Fail when a branch grows `node_modules` by more than a limit, compared with a snapshot from your main branch:

```sh
npx depsize --json > base.json                        # on main
npx depsize --compare base.json --max-increase 1MB    # on your branch
```

```
depsize +5.2 MB
23.6 MB → 28.8 MB · 186 → 188 packages

added   moment   2.31.0      +4.5 MB
added   dayjs    1.11.23   +681.7 kB

✖ Max increase: +5.2 MB is over the 1.0 MB limit by 4.2 MB
```

Add `--markdown` and the same comparison becomes a pull request comment.

Limits can also live in `package.json`, so a plain `npx depsize` checks them:

```json
{
  "depsize": {
    "budget": "150MB",
    "maxDep": "20MB",
    "maxIncrease": "5MB",
    "production": true
  }
}
```

### GitHub Action

One step comments on every pull request with what changed, keeps a single comment up to date, and fails when a limit is exceeded:

```yaml
on: pull_request
permissions:
  contents: read
  pull-requests: write
jobs:
  depsize:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
      - uses: depsize/depsize@v1
        with:
          max-increase: 5MB
          budget: 150MB
```

The action installs your dependencies (npm, pnpm, Yarn or Bun, detected from the lockfile), measures the base branch in a separate worktree, and compares. The comment looks like this:

> ### 📈 depsize: +4.5 MB
>
> 2.3 MB → **6.8 MB** · 65 → 66 packages
>
> |       | Package | Version |    Size |
> | ----- | ------- | ------- | ------: |
> | added | moment  | 2.31.0  | +4.5 MB |
>
> ❌ **Max increase:** +4.5 MB is over the 1.0 MB limit by 3.5 MB

All inputs and other CI systems: [docs/github-actions.md](docs/github-actions.md).

**Exit codes:** `0` ok · `1` a limit was exceeded (or `why` found nothing) · `2` usage or setup error.

Sizes are decimal like npm (`1 MB` = 1,000,000 bytes). `kB`, `MB`, `GB` and binary `KiB`, `MiB`, `GiB` are accepted.

## How it measures

- **Own** is the size of the package's files on disk (its nested `node_modules` excluded).
- **With deps** follows `dependencies` and `optionalDependencies` the way Node resolves them, counting each installed copy once. A peer dependency counts only when your project does not install it itself.
- **Removing saves** adds up the packages that only this dependency leads to.
- Each real directory is counted once, so pnpm's symlinks and hard links are not double counted. Packages linked from outside `node_modules` (workspaces, `npm link`) are not measured, but their dependencies are.
- Packages that no dependency leads to are reported as leftovers; a clean install usually removes them.

Yarn Plug'n'Play has no `node_modules` to measure; set `nodeLinker: node-modules` to use depsize.

## API

```js
import { analyze, why, compare, estimateAdd, formatSize } from 'depsize';

const report = await analyze({ cwd: '.', production: true });
console.log(formatSize(report.totalSize));
for (const dep of report.dependencies) console.log(dep.name, dep.totalSize, dep.savings);

const result = await why('lodash', { cwd: '.' });
const diff = compare(baseReport, report); // e.g. baseReport = JSON.parse(await readFile('base.json', 'utf8'))
const estimate = await estimateAdd(['axios', 'ky'], { cwd: '.' });
```

Everything is typed. The formatters (`formatReport`, `formatReportMarkdown`, `formatComparison`, `formatEstimate`…) and `parseSize` are exported too.

## Lighter alternatives

depsize suggests a replacement when a direct dependency has a well-known lighter or built-in one, for example `moment` → `dayjs`, `node-fetch` → built-in `fetch()`, `rimraf` → `fs.rm()`, `aws-sdk` → the modular v3 clients. The list is in [src/alternatives.ts](src/alternatives.ts); additions are welcome.

## Contributing

Bug reports, new alternatives and package manager edge cases are all welcome. See [CONTRIBUTING.md](CONTRIBUTING.md).

## Support

If depsize saved you space, CI minutes or a heavy dependency, ⭐ [star the repo](https://github.com/depsize/depsize) so others find it, or [sponsor the work](https://github.com/sponsors/ckgiri). Questions and ideas: [open an issue](https://github.com/depsize/depsize/issues).

## License

[MIT](LICENSE)
