#!/usr/bin/env bash
# The shell scripts a check has to read, NUL-separated: of the files that scripts/changed-files.sh selects, those with a
# shell's shebang line, also without a file extension. A `.ts` file is left out: it can start with a shell header that
# runs Node, and shfmt breaks its TypeScript. `ci:shell`, `ci:shell-format` and `fmt:shell` call it.
#
#   scripts/shell-files.sh [CONFIG...] | xargs -0 -r <check>
set -euo pipefail
shebang='^#!.*[/ ](sh|bash|dash)( |$)'
# Through a file, so that a failed selection fails the check.
files=$(mktemp)
trap 'rm -f "$files"' EXIT
scripts/changed-files.sh "$@" -- . ':!*.ts' >"$files"
# `git grep` exits 1 when no file has a shell's shebang line. It also finds such a line further down, so the first one
# decides.
{ xargs -0 -r git grep --untracked -lzIE "$shebang" -- <"$files" || true; } |
  while IFS= read -r -d '' file; do
    IFS= read -r line <"$file" || true
    [[ ! $line =~ $shebang ]] || printf '%s\0' "$file"
  done
