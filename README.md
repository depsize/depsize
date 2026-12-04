<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/depsize/depsize/main/assets/logo-dark.svg">
  <img src="https://raw.githubusercontent.com/depsize/depsize/main/assets/logo.svg" alt="depsize logo" width="96" height="96">
</picture>

# depsize

### Find out what makes your `node_modules` so big

See which packages take up the most space, and how much you'd save by removing them.<br>
Then keep it small with a size limit in CI. Works with npm, pnpm, Yarn and Bun.

[![npm version](https://img.shields.io/npm/v/depsize?color=cb3837&logo=npm)](https://www.npmjs.com/package/depsize)
[![npm downloads](https://img.shields.io/npm/dm/depsize?color=blue)](https://www.npmjs.com/package/depsize)
[![CI](https://github.com/depsize/depsize/actions/workflows/ci.yml/badge.svg)](https://github.com/depsize/depsize/actions/workflows/ci.yml)
![Zero dependencies](https://img.shields.io/badge/dependencies-0-brightgreen)
[![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)

**with deps** · **removing saves** · **duplicates** · **why** · **add** · **CI budgets** · **GitHub Action**

[Quick start](#-quick-start) · [Commands](#-commands) · [CI budgets](#-size-budgets-in-ci) · [GitHub Action](#-github-action) · [How it measures](#-how-it-measures) · [FAQ](#-faq) · [API](#-api)

⭐ **Star this repo** if it helps &nbsp;·&nbsp; 🧩 **[Add an alternative](CONTRIBUTING.md)** &nbsp;·&nbsp; 💖 **[Sponsor](#-sponsors)**

</div>

---

## 💡 What is depsize?

A command that reads your installed `node_modules` and tells you, for every dependency, what it really costs:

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

No dependencies, no config, about a second on a typical project.

## 🎯 Why use it?

Most tools tell you how big one package is. depsize answers the questions you actually have about your project:

|                             | What you learn                                                                                                  |
| --------------------------- | --------------------------------------------------------------------------------------------------------------- |
| 🧮 **With deps**            | What a dependency really costs, with everything it pulls in.                                                    |
| ✂️ **Removing saves**       | What uninstalling it would free. Packages another dependency also needs are not counted, so the number is real. |
| 👯 **Duplicates**           | The same package installed several times, and how much space that wastes.                                       |
| 🪶 **Lighter alternatives** | Well-known replacements for heavy or outdated packages, like `moment` → `dayjs` or `request` → `fetch()`.       |
| 🕵️ **`depsize why`**        | Who pulls a package in, and through which chain.                                                                |
| 🛒 **`depsize add`**        | What a package will add **before** you install it. Compare candidates side by side.                             |
| 🚦 **CI budgets**           | Fail the build when `node_modules` is too big, one dependency is too heavy, or a pull request adds too much.    |

Smaller `node_modules` means faster installs and CI, smaller Docker images, faster serverless cold starts, and fewer packages to trust.

### How it fits with other tools

| Tool                                                                      | Measures                                      | Use it for                                               |
| ------------------------------------------------------------------------- | --------------------------------------------- | -------------------------------------------------------- |
| **depsize**                                                               | Your installed `node_modules`, per dependency | What to remove, what a package will cost, budgets for CI |
| [size-limit](https://github.com/ai/size-limit)                            | Your JavaScript bundle                        | How much code ships to the browser                       |
| [bundlephobia](https://bundlephobia.com)                                  | One package's bundle size (website)           | Picking a frontend library                               |
| [packagephobia](https://packagephobia.com)                                | One package's install size (website)          | A quick look at a single package                         |
| [node-modules-inspector](https://github.com/antfu/node-modules-inspector) | Your `node_modules`, as an interactive UI     | Exploring the dependency tree visually                   |

They work well together: size-limit for what ships to users, depsize for what you install, deploy and wait for in CI.

## 🚀 Quick start

1. **Install your dependencies** as usual (`npm install`, `pnpm install`, `yarn` or `bun install`).
2. **Run depsize** in the project folder:
   ```sh
   npx depsize
   ```
3. **Act on it:** remove what you don't need, swap a heavy package for a lighter one, then add a [budget](#-size-budgets-in-ci) so it stays that way.

Needs Node.js 20 or newer. Works with npm, pnpm (including its symlinked store), Yarn with the node-modules linker, and Bun, in single projects and monorepos. To install it in a project: `npm install --save-dev depsize`.

## 🧰 Commands

```sh
npx depsize                 # heaviest dependencies, duplicates, lighter alternatives
npx depsize --prod          # only what production installs (dependencies + optionalDependencies)
npx depsize why lodash      # why is lodash installed?
npx depsize add axios ky    # what would installing these add?
npx depsize --all           # every row, not just the top 10
npx depsize --markdown      # Markdown, for PR comments and job summaries
npx depsize --json          # machine-readable; also a snapshot for --compare
```

### `depsize why`

```
$ npx depsize why debug
debug · 1 copy

4.4.3   42.8 kB   node_modules/debug
  needed by @babel/core, eslint (dev), express
  via @babel/core → debug
```

### `depsize add`

See the cost before you install. Sizes come from the npm registry and nothing is installed. Dependencies you already have at a matching version count as free, and native binaries for other platforms are skipped.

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

<details>
<summary><b>All options</b></summary>

| Option                  | What it does                                                             |
| ----------------------- | ------------------------------------------------------------------------ |
| `-C, --cwd <dir>`       | Project folder (default: the current folder)                             |
| `-p, --prod`            | Only production dependencies                                             |
| `-n, --top <n>`         | Rows per section (default: 10)                                           |
| `-a, --all`             | Show every row                                                           |
| `--json`                | Machine-readable output; a report saved this way is a snapshot           |
| `--markdown`            | Markdown output                                                          |
| `--fresh`               | With `add`: ignore what is installed                                     |
| `--budget <size>`       | Fail when the total is over `<size>`                                     |
| `--max-dep <size>`      | Fail when any direct dependency, with its dependencies, is over `<size>` |
| `--compare <file>`      | Compare with a snapshot                                                  |
| `--max-increase <size>` | With `--compare`: fail when the total grew by more than `<size>`         |
| `--no-color`            | Plain output (also `NO_COLOR=1`)                                         |

</details>

## 🚦 Size budgets in CI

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

**Exit codes:** `0` ok · `1` a limit was exceeded (or `why` found nothing) · `2` usage or setup error.
Sizes are decimal like npm (`1 MB` = 1,000,000 bytes). `kB`, `MB`, `GB` and binary `KiB`, `MiB`, `GiB` are accepted.

## 🤖 GitHub Action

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

All inputs, outputs and other CI systems: [docs/github-actions.md](docs/github-actions.md).

## 📏 How it measures

- **Own** is the size of the package's files on disk (its nested `node_modules` excluded).
- **With deps** follows `dependencies` and `optionalDependencies` the way Node resolves them, counting each installed copy once. A peer dependency counts only when your project does not install it itself.
- **Removing saves** adds up the packages that only this dependency leads to.
- Each real directory is counted once, so pnpm's symlinks and hard links are not double counted. Packages linked from outside `node_modules` (workspaces, `npm link`) are not measured, but their dependencies are.
- Packages that no dependency leads to are reported as leftovers; a clean install usually removes them.
- `depsize add` uses each version's `unpackedSize` from the registry, or measures the tarball for old packages without one.

## ❓ FAQ

<details>
<summary><b>Why is the total different from <code>du -sh node_modules</code>?</b></summary>

`du` counts disk blocks, so every small file takes at least one block (often 4 kB) and the total depends on your file system. depsize adds up file sizes, like npm's `unpackedSize`, so the numbers are the same on every machine. It also skips `.bin` links and caches such as `node_modules/.cache`.

</details>

<details>
<summary><b>Why does removing a package save less than its "with deps" size?</b></summary>

Because other dependencies need some of the same packages. Uninstalling it only frees the packages nothing else uses, and that is what **Removing saves** shows.

</details>

<details>
<summary><b>Does it count devDependencies?</b></summary>

Yes, by default it measures everything installed. Use `--prod` (or `"production": true` in the config) to count only what a production install gets.

</details>

<details>
<summary><b>Does it send my data anywhere?</b></summary>

No. depsize only reads files in your project. The one exception is `depsize add`, which asks the npm registry about the packages you name.

</details>

<details>
<summary><b>How accurate is <code>depsize add</code>?</b></summary>

It resolves versions the way npm does and uses the registry's published sizes. When we checked it against real npm installs, the numbers matched. Yours can differ slightly if your package manager deduplicates differently, or if a package downloads extra files in an install script.

</details>

<details>
<summary><b>Does it work with monorepos and Yarn Plug'n'Play?</b></summary>

Monorepos yes: run it in the package folder, and hoisted dependencies in the root `node_modules` are found. Yarn Plug'n'Play has no `node_modules` to measure; set `nodeLinker: node-modules` in `.yarnrc.yml`.

</details>

<details>
<summary><b>Does it measure my bundle size?</b></summary>

No. depsize measures what is installed. For the code that ships to the browser, use [size-limit](https://github.com/ai/size-limit) next to it.

</details>

## 🔌 API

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

## 🤝 Contributing

New lighter alternatives, package manager edge cases, CI recipes and corrections are all welcome. The list of alternatives is in [src/alternatives.ts](src/alternatives.ts). See [CONTRIBUTING.md](CONTRIBUTING.md).

### Contributors

<a href="https://github.com/depsize/depsize/graphs/contributors">
  <img src="https://contrib.rocks/image?repo=depsize/depsize" alt="Contributors" />
</a>

## 💖 Sponsors

depsize is free and always will be. Sponsorships pay for new features, fast fixes and keeping up with every package manager.

|                          | Who                                     | You get                                                                          |
| ------------------------ | --------------------------------------- | -------------------------------------------------------------------------------- |
| ☕ **Individuals**       | Any amount, monthly or one-time         | Our thanks, a sponsor badge on your GitHub profile, and your name in this README |
| 🚀 **Companies**         | Teams that ship Node.js apps            | Your logo in this README, with a link to your website                            |
| 🏛️ **Founding sponsors** | The first companies to back the project | A large logo at the top of this README, and a say in the roadmap                 |

**[Become a sponsor →](https://github.com/sponsors/ckgiri)**

## License

[MIT](LICENSE)
