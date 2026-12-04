#!/usr/bin/env bash
# The depsize GitHub Action. Measures the pull request, measures the base branch in a separate git worktree,
# compares them, writes the job summary, updates one pull request comment, and exits 1 when a limit is exceeded.
set -euo pipefail

# DEPSIZE_BIN lets tests run a local build instead of the published package.
read -r -a DEPSIZE <<< "${DEPSIZE_BIN:-npx --yes depsize@${INPUT_VERSION:-0}}"

cd "${INPUT_WORKING_DIRECTORY:-.}"
REPO_ROOT=$(git rev-parse --show-toplevel)
SUBDIR=$(git rev-parse --show-prefix)
OUT="${RUNNER_TEMP:-/tmp}/depsize-$$"
mkdir -p "$OUT"

install_command() {
  if [ -n "${INPUT_INSTALL_COMMAND:-}" ]; then
    echo "$INPUT_INSTALL_COMMAND"
    return
  fi
  local dir
  for dir in "$1" "$2"; do
    if [ -f "$dir/pnpm-lock.yaml" ]; then echo "pnpm install --frozen-lockfile"; return; fi
    if [ -f "$dir/bun.lock" ] || [ -f "$dir/bun.lockb" ]; then echo "bun install --frozen-lockfile"; return; fi
    if [ -f "$dir/yarn.lock" ]; then
      if [ -f "$dir/.yarnrc.yml" ]; then echo "yarn install --immutable"; else echo "yarn install --frozen-lockfile"; fi
      return
    fi
    if [ -f "$dir/package-lock.json" ] || [ -f "$dir/npm-shrinkwrap.json" ]; then echo "npm ci"; return; fi
  done
  echo "npm install"
}

PROD=()
if [ "${INPUT_PRODUCTION:-true}" = "true" ]; then PROD=(--prod); fi
ARGS=(${PROD[@]+"${PROD[@]}"})
if [ -n "${INPUT_BUDGET:-}" ]; then ARGS+=(--budget "$INPUT_BUDGET"); fi
if [ -n "${INPUT_MAX_DEP:-}" ]; then ARGS+=(--max-dep "$INPUT_MAX_DEP"); fi

if [ ! -d node_modules ] && [ ! -d "$REPO_ROOT/node_modules" ]; then
  INSTALL=$(install_command "$PWD" "$REPO_ROOT")
  echo "::group::Install dependencies ($INSTALL)"
  bash -c "$INSTALL"
  echo "::endgroup::"
fi

if [ -n "${GITHUB_BASE_REF:-}" ]; then
  echo "::group::Measure the base branch ($GITHUB_BASE_REF)"
  BASE="$OUT/base"
  if git -C "$REPO_ROOT" fetch --no-tags --depth=1 origin "$GITHUB_BASE_REF" &&
    git -C "$REPO_ROOT" worktree add --detach "$BASE" FETCH_HEAD &&
    (
      cd "$BASE/$SUBDIR" &&
        bash -c "$(install_command "$BASE/$SUBDIR" "$BASE")" &&
        "${DEPSIZE[@]}" ${PROD[@]+"${PROD[@]}"} --json > "$OUT/base.json"
    ); then
    ARGS+=(--compare "$OUT/base.json")
    if [ -n "${INPUT_MAX_INCREASE:-}" ]; then ARGS+=(--max-increase "$INPUT_MAX_INCREASE"); fi
  else
    echo "::warning::depsize could not measure $GITHUB_BASE_REF, so only the current size is reported."
  fi
  git -C "$REPO_ROOT" worktree remove --force "$BASE" > /dev/null 2>&1 || true
  echo "::endgroup::"
fi

STATUS=0
"${DEPSIZE[@]}" ${ARGS[@]+"${ARGS[@]}"} --markdown > "$OUT/depsize.md" || STATUS=$?
if [ "$STATUS" -ge 2 ]; then exit "$STATUS"; fi
cat "$OUT/depsize.md"
if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then cat "$OUT/depsize.md" >> "$GITHUB_STEP_SUMMARY"; fi
if [ -n "${GITHUB_OUTPUT:-}" ]; then
  echo "markdown=$OUT/depsize.md" >> "$GITHUB_OUTPUT"
  if [ "$STATUS" -eq 1 ]; then echo "exceeded=true" >> "$GITHUB_OUTPUT"; else echo "exceeded=false" >> "$GITHUB_OUTPUT"; fi
fi

if [ "${INPUT_COMMENT:-true}" = "true" ] && [ -n "${GITHUB_BASE_REF:-}" ] && [ -n "${GITHUB_EVENT_PATH:-}" ]; then
  PR=$(jq -r '.pull_request.number // empty' "$GITHUB_EVENT_PATH")
  if [ -n "$PR" ]; then
    export GH_TOKEN="${INPUT_GITHUB_TOKEN:-}"
    ID=$(gh api "repos/$GITHUB_REPOSITORY/issues/$PR/comments" --paginate \
      --jq '.[] | select(.body | startswith("<!-- depsize -->")) | .id' 2> /dev/null | head -n 1 || true)
    if [ -n "$ID" ]; then
      gh api -X PATCH "repos/$GITHUB_REPOSITORY/issues/comments/$ID" -F "body=@$OUT/depsize.md" > /dev/null ||
        echo "::warning::depsize could not update its comment (pull requests from forks have a read-only token)."
    else
      gh api -X POST "repos/$GITHUB_REPOSITORY/issues/$PR/comments" -F "body=@$OUT/depsize.md" > /dev/null ||
        echo "::warning::depsize could not comment (pull requests from forks have a read-only token)."
    fi
  fi
fi

if [ "$STATUS" -eq 1 ]; then
  echo "::error::A depsize limit was exceeded. See the report above."
fi
exit "$STATUS"
