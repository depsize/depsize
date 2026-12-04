# Contributing to depsize

Thanks for helping. Small, focused pull requests are the easiest to review.

## Good first contributions

- **A lighter alternative.** Add an entry to [src/alternatives.ts](src/alternatives.ts). The replacement must do the same job for most users, and the reason should fit in one line. Link a source in the pull request.
- **A package manager edge case.** If depsize measures something wrong for your setup (a pnpm or Bun layout, a monorepo, a strange `node_modules`), open an issue with the output of `npx depsize --json` and your package manager version. A failing test is even better.
- **Docs.** Recipes for other CI systems (GitLab, CircleCI, Bitbucket) are welcome in `docs/`.

## Project layout

- `src/scan.ts` walks `node_modules` and resolves the dependency graph; `src/analyze.ts` turns it into a report.
- `src/estimate.ts` and `src/semver.ts` power `depsize add` (registry lookups and npm-style version ranges).
- `src/format.ts` renders text and Markdown; `src/cli-run.ts` is the command line.
- `action.yml` and `action/run.sh` are the GitHub Action. They are not part of the npm package.

## Setup

```sh
git clone https://github.com/depsize/depsize.git
cd depsize
npm install
npm test
```

Node 22 or newer is recommended for development. The package itself supports Node 20+.

## Checks

`npm run check` runs everything CI runs: lint, formatting, types, tests with coverage, and package checks. Run `npm run format` to fix formatting.

Tests live in `test/` and run against the built `dist/` through the package's own exports. `test/helpers.js` builds throwaway projects with fake `node_modules` trees (including pnpm-style symlinks), so new layouts are quick to test.

## Rules of thumb

- No runtime dependencies.
- Numbers must be explainable: if a size is shown, the README should say how it is computed.
- User-facing errors throw `DepsizeError` with a message that says what to do next.

## Releasing

Maintainers: bump the version in `package.json`, add a CHANGELOG entry, commit, then push a tag `vX.Y.Z`. The release workflow checks, publishes to npm and creates the GitHub release. Then move the action tag: `git tag -f v1 && git push -f origin v1`, so `uses: depsize/depsize@v1` gets the new version.
