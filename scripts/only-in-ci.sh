#!/usr/bin/env bash
# Stops a slow check everywhere but in CI, so that nobody waits for it. Such a check runs this first. Forgejo and GitHub set
# GITHUB_ACTIONS in each job. CI says nothing here, because a workspace and omp's shells set it too.
#
#   scripts/only-in-ci.sh "<what to run instead>"
set -euo pipefail
[ "${GITHUB_ACTIONS:-}" != true ] || exit 0
echo "error: this check is slow, so it runs in CI alone. Push, and CI runs it. Here, run what covers your change: $1" >&2
exit 1
