#!/usr/bin/env bash
# Runs the checks of `mise run lint` that the changes since the default branch touch, over the changed files alone where a
# check judges each file by itself (scripts/changed-files.sh). Without origin/HEAD there is nothing to compare with, so
# every check reads every file. `mise run ci` calls it, and so does the pre-push hook, which adds mise's options for a commit.
# Context7: /jdx/mise, "run --affected"
#
#   scripts/lint-changes.sh [OPTION OF MISE RUN]...
set -euo pipefail
base=$(git merge-base HEAD origin/HEAD 2>/dev/null) || exec mise run --continue-on-error lint
checks=$(mise tasks info lint --json | jq -r '.depends | join(" ::: ")')
export CI_BASE=$base
set -f # the names hold a glob; --affected takes `lint` itself as one task
# shellcheck disable=SC2086 # one word for each name and separator
exec mise run --continue-on-error --affected --affected-base "$base" "$@" $checks
