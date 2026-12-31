#!/usr/bin/env bash
# The files a check has to read, NUL-separated: with CI_BASE (CI and the pre-push hook set it), only those that changed
# since that commit, and every file when a config of the check changed too. With CHECK_STAGED=true (the pre-commit hook
# sets it), only the staged files. Every file includes a new one that Git doesn't track yet, and leaves out those it
# ignores, so a check fails before the commit and not after it. For checks that judge each file alone.
#
#   scripts/changed-files.sh [CONFIG...] -- PATHSPEC... | xargs -0 -r <check>
set -euo pipefail
configs=()
while [ $# -gt 0 ] && [ "$1" != -- ]; do
  configs+=("$1")
  shift
done
shift
if [ "${CHECK_STAGED:-}" = true ]; then
  git diff --cached --name-only -z --no-renames --diff-filter=d -- "$@"
  exit
fi
base=${CI_BASE:-}
if [ -z "$base" ] || ! git rev-parse -q --verify "$base^{commit}" >/dev/null ||
  { [ ${#configs[@]} -gt 0 ] && ! git diff --quiet "$base" -- "${configs[@]}"; }; then
  git ls-files --cached --others --exclude-standard -z -- "$@"
else
  git diff --name-only -z --no-renames --diff-filter=d "$base" -- "$@"
fi
