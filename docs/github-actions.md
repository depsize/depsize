# depsize in CI

## GitHub Action

```yaml
name: Dependency size

on:
  pull_request:
  push:
    branches: [main]

permissions:
  contents: read
  pull-requests: write # for the comment

jobs:
  depsize:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
      # For pnpm, add pnpm/action-setup before this step. For Bun, oven-sh/setup-bun.
      - uses: depsize/depsize@v1
        with:
          budget: 150MB
          max-dep: 20MB
          max-increase: 5MB
```

On a pull request the action:

1. installs dependencies if `node_modules` is missing (the command is detected from the lockfile),
2. checks out the base branch into a separate git worktree, installs it and saves a snapshot,
3. compares the two, writes the result to the job summary and to one pull request comment that is updated on every push,
4. fails when a limit is exceeded.

On a push it reports the current size and checks `budget` and `max-dep`.

### Inputs

| Input               | Default               | What it does                                                                                                                |
| ------------------- | --------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `budget`            |                       | Fail when the total is over this size, e.g. `150MB`.                                                                        |
| `max-dep`           |                       | Fail when any direct dependency, with its dependencies, is over this size.                                                  |
| `max-increase`      |                       | On pull requests, fail when the total grows by more than this size.                                                         |
| `production`        | `true`                | Count only `dependencies` and `optionalDependencies`.                                                                       |
| `working-directory` | `.`                   | Folder with the `package.json` to measure (for monorepos, one job per package).                                             |
| `install-command`   | detected              | How to install dependencies: `npm ci`, `pnpm install --frozen-lockfile`, `yarn install …`, `bun install --frozen-lockfile`. |
| `comment`           | `true`                | Post the result as a pull request comment.                                                                                  |
| `github-token`      | `${{ github.token }}` | Token used for the comment.                                                                                                 |
| `version`           | `1`                   | depsize version from npm.                                                                                                   |

### Outputs

| Output     | Value                                   |
| ---------- | --------------------------------------- |
| `exceeded` | `"true"` when a limit was exceeded.     |
| `markdown` | Path of the Markdown report, for reuse. |

### Pull requests from forks

GitHub gives pull requests from forks a read-only token, so the comment cannot be posted there. The action prints a warning and the result is still in the job summary. The limits are still enforced.

## Without the action

The same thing with plain commands, for any CI system:

```sh
# on the base branch
npm ci
npx depsize --prod --json > base.json

# on the pull request
npm ci
npx depsize --prod --compare base.json --max-increase 5MB --markdown > depsize.md
```

Exit code `1` means a limit was exceeded. Post `depsize.md` as a comment with your CI's tools.

To avoid installing twice, save the snapshot as a build artifact on every push to `main`, and download the latest one in pull request builds.

Notes:

- Running depsize through `npx` keeps it out of the project's own `node_modules`. If it is a devDependency, use `--prod` so it does not measure itself.
- Install with lifecycle scripts enabled (the default) so packages that download binaries on install are measured as they really are.
