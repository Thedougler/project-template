#!/usr/bin/env bash
# The pre-push hook (lefthook.yml): the checks of `mise run lint` that each pushed commit touches. CI runs the rest.
# Git writes one "<local ref> <local sha> <remote ref> <remote sha>" line per pushed ref to stdin. The checked-out commit
# is linted where it is when nothing there is uncommitted; any other commit in a temporary worktree of its own.
set -euo pipefail
repo=$(git rev-parse --show-toplevel)
# Git's hook variables (GIT_DIR and the rest) would point every later git command at this checkout.
# shellcheck disable=SC2046
unset $(git rev-parse --local-env-vars)
cd "$repo"
tmp=$(mktemp -d)
trap 'git -C "$repo" worktree remove --force "$tmp/tree" >/dev/null 2>&1 || true; rm -rf "$tmp"' EXIT

lint() {
  local base
  base=$(git merge-base HEAD origin/HEAD 2>/dev/null) || {
    mise run lint
    return
  }
  set -f # the names hold a glob; --affected takes `lint` itself as one task
  # shellcheck disable=SC2046
  CI_BASE=$base mise run --affected --affected-committed --affected-base "$base" --affected-head HEAD \
    $(mise tasks info lint --json | jq -r '.depends | join(" ::: ")')
  set +f
}

head=$(git rev-parse HEAD)
done_commits=" "
while read -r _ sha _ _; do
  # A deleted ref has no commit, and a tag of a file or folder none either.
  commit=$(git rev-parse -q --verify "$sha^{commit}" 2>/dev/null) || continue
  [[ $done_commits == *" $commit "* ]] && continue
  done_commits+="$commit "
  if [ "$commit" = "$head" ] && [ -z "$(git status --porcelain)" ]; then
    lint </dev/null
  else
    git worktree add -q --detach "$tmp/tree" "$commit"
    (cd "$tmp/tree" && MISE_TRUSTED_CONFIG_PATHS=$tmp/tree lint) </dev/null
    git worktree remove --force "$tmp/tree"
  fi
done
