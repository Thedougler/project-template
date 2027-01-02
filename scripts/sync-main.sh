#!/usr/bin/env bash
# Puts the checkout on the latest main when a session starts: both agents' session-start hooks run this before
# scripts/setup.sh. It moves only a checkout where nothing can be lost.
set -uo pipefail

usage() {
  cat <<'HELP'
Usage: scripts/sync-main.sh [--help]

Switches to main and fast-forwards it to origin/main. Leaves the checkout on its commit, silently, in CI, in a Claude
Code cloud session, in a linked worktree, on a detached HEAD, with uncommitted changes or untracked files, or when the
remote doesn't answer in 15 seconds. Changes that scripts/hide-skills.mjs made don't count: it makes them again. Prints
one line when it moved the checkout or could not. Always exits 0.

Example:
  scripts/sync-main.sh
HELP
}
case "${1:-}" in
  "") ;;
  -h | --help) usage && exit 0 ;;
  *) echo "Error: unknown argument '$1'. Run it without any: scripts/sync-main.sh" >&2 && exit 2 ;;
esac

# Those start on the commit they are there to work on.
[ "${CI:-}" != true ] && [ "${CLAUDE_CODE_REMOTE:-}" != true ] || exit 0
cd "$(dirname "${BASH_SOURCE[0]}")/.." || exit 0
# A linked worktree belongs to its branch, and main is checked out elsewhere.
[ "$(git rev-parse --git-dir 2>/dev/null)" = "$(git rev-parse --git-common-dir 2>/dev/null)" ] || exit 0
# Whether the only change is to the lines of scripts/hide-skills.mjs, which puts them back from the scores it keeps.
only_hidden_skills() {
  [ "$1" = " M .omp/config.yml" ] && git diff --unified=0 -- .omp/config.yml |
    awk 'NR > 4 && /^[-+]/ && !/ # hide-skills$/ { other = 1 } END { exit other }'
}
# The branch to move from, if the checkout is on one and holds nothing that a switch would take along.
movable() {
  local status
  branch=$(git symbolic-ref --quiet --short HEAD) && status=$(git status --porcelain) &&
    { [ -z "$status" ] || only_hidden_skills "$status"; }
}
movable || exit 0

export GIT_TERMINAL_PROMPT=0
# omp's first prompt waits at most 30 seconds for its hook (omp://extensions.md), so the switch must come before then or
# not at all. Perl's alarm, because macOS has no `timeout`.
perl -e 'alarm 15; exec @ARGV' git fetch --quiet origin main >/dev/null 2>&1 || exit 0
# The fetch took a while: check again.
movable || exit 0
[ -z "$(git status --porcelain)" ] || git restore .omp/config.yml
before=$(git rev-parse HEAD)
if ! error=$(git switch --quiet main 2>&1); then
  echo "Could not switch from $branch to main: ${error%%$'\n'*}"
elif ! git merge --quiet --ff-only origin/main >/dev/null 2>&1; then
  echo "On main (was $branch), which could not be fast-forwarded to origin/main."
elif [ "$branch" != main ] || [ "$(git rev-parse HEAD)" != "$before" ]; then
  echo "Switched to the latest main, $(git rev-parse --short HEAD) (was $branch)."
fi
exit 0
