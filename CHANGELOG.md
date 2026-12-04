# Changelog

All notable changes to depsize are listed here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [semantic versioning](https://semver.org/).

## [1.0.0] - 2026-12-05

First public release.

### Added

- `depsize`: total size of `node_modules`, and for each direct dependency its own size, its size with dependencies, and what removing it would save.
- Duplicate packages (installed more than once) with the space they waste.
- Lighter alternatives for 38 well-known heavy or outdated dependencies.
- `depsize why <package>`: every installed copy, which direct dependencies need it, and one shortest chain.
- `depsize add <package...>`: what installing packages would add, before installing them. Uses sizes from the npm registry (or measures the tarball for old packages), counts dependencies you already have as free, skips native binaries for other platforms, and flags deprecated packages. Compare candidates with `depsize add axios ky ofetch`; `--fresh` estimates a clean install.
- `--prod` to count only production dependencies.
- CI checks: `--budget`, `--max-dep`, `--compare <snapshot>` and `--max-increase`, also configurable in `package.json`. Exit code 1 when a limit is exceeded.
- A GitHub Action (`uses: depsize/depsize@v1`): measures the base branch in a separate worktree, comments on the pull request with what changed, writes the job summary, and fails on limits.
- Output as a terminal table, `--markdown` (for PR comments) or `--json` (also a snapshot for `--compare`).
- Works with npm, pnpm (symlinked store), Yarn (node-modules linker) and Bun, including monorepos.
- Typed API: `analyze`, `why`, `compare`, `estimateAdd`, formatters and size helpers.
- Zero runtime dependencies.

[1.0.0]: https://github.com/depsize/depsize/releases/tag/v1.0.0
