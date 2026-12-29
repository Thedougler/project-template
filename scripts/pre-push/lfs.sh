#!/usr/bin/env bash
# Uploads the pushed files that the project keeps in Git LFS, and stops the push when that fails. It is the only upload:
# lefthook's own looks for a git-lfs on the PATH, and lets a failed upload pass, so `skip_lfs` turns that off. This one
# runs the git-lfs that Git's filter names: the pinned one, from the setup of a Godot project, or a person's own.
# Git passes the remote as arguments, and what it pushes on stdin.
# Context7: /evilmartians/lefthook, "skip_lfs"; /git-lfs/git-lfs, "git-lfs-pre-push"
set -euo pipefail
filter=$(git config filter.lfs.process) || exit 0
read -ra tool <<<"${filter%% filter-process*}"
# A person's filter is there in every repository, also where nothing needs a git-lfs that works.
if ! "${tool[@]}" version >/dev/null 2>&1 </dev/null && ! git grep -qE '^[^#]*filter=lfs' -- '*.gitattributes'; then
  exit 0
fi
exec "${tool[@]}" pre-push "$@"
