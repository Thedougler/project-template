#!/usr/bin/env bash
# Tells an agent about a repo-template update that waits for someone to resolve its conflicts. Renovate opens a pull
# request for each release and it merges by itself, unless the project changed the same lines: then the branch holds
# conflict markers. Both agents' session-start hooks run this.
set -uo pipefail

usage() {
  cat <<'HELP'
Usage: scripts/template-conflicts.sh [--help]

Looks for conflict markers on the branch of Renovate's repo-template update. Changes nothing.

Exit codes:
  0  no conflicts, no update, or no answer from the remote; prints nothing
  1  conflicts; prints the files and the commands that resolve them
  2  wrong arguments

Examples:
  scripts/template-conflicts.sh
  scripts/template-conflicts.sh || echo "resolve them first"
HELP
}
case "${1:-}" in
  "") ;;
  -h | --help) usage && exit 0 ;;
  *) echo "Error: unknown argument '$1'. Run it without any: scripts/template-conflicts.sh" >&2 && exit 2 ;;
esac

cd "$(dirname "${BASH_SOURCE[0]}")/.." || exit 0
[ -f .copier-answers.yml ] || exit 0

export GIT_TERMINAL_PROMPT=0
# A private server that can't be reached doesn't refuse, and the session waits for this script. Perl's alarm, because
# macOS has no `timeout`: with sync-main.sh's 15 seconds, it stays within omp's 30 for a hook (omp://extensions.md).
read -r commit ref < <(perl -e 'alarm 8; exec @ARGV' git ls-remote --heads origin 'renovate/*repo-template*' 2>/dev/null)
[ -n "${ref:-}" ] || exit 0
branch=${ref#refs/heads/}
# By commit, so that no ref moves under another fetch.
git fetch --quiet --no-write-fetch-head origin "$commit" 2>/dev/null || exit 0
# Copier's own label, so a document that shows a conflict marker doesn't count.
# Context7: /copier-org/copier, "update --conflict inline markers"
files=$(git grep -l '^<<<<<<< before updating' "$commit" -- | sed "s/^$commit:/  /")
[ -n "$files" ] || exit 0

version=$(git show "$commit:.copier-answers.yml" | sed -n 's/^_commit: *//p')
main=$(git worktree list --porcelain | sed -n '1s/^worktree //p')
dir=$main-template-update
cat <<EOM
TEMPLATE UPDATE BLOCKED: repo-template $version changes the same lines as this project, so its pull request can't merge.
Resolve it now, in a worktree of its own, then do what the user asked.

Files with conflict markers:
$files

1. Check the update out. If the folder exists, another session is on it: leave it to that one and tell the user.
     git fetch origin $branch
     git worktree add --detach "$dir" origin/$branch
2. In that folder, edit each file until no marker is left. This project's needs come first: keep what it changed on
   purpose ("before updating"), and take from the template ("after updating") what still helps it.
3. Run the checks for the files you changed, then push:
     git -C "$dir" commit -am "fix: resolve the template update's conflicts"
     git -C "$dir" push origin HEAD:$branch
     git worktree remove "$dir"
4. The pull request merges by itself when its CI is green. Tell the user what you kept and what you took.
EOM
exit 1
