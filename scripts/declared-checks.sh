#!/usr/bin/env bash
# Runs the linters and formatters a project declares, in every package root, with the binaries `setup:deps` installed:
# `ci:python`, `ci:web` and their `fmt:` tasks. A tool runs where the package's manifest names it, so one that came along
# with another dependency stays out, and one formatter works at a time: Black before Ruff, Prettier before Biome.
#
#   scripts/declared-checks.sh python|web check|fix
# shellcheck disable=SC2329 # python() and web() are called by name
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
top=$PWD stack=$1 mode=$2 failed=0
# The template's files in these languages: a project's style is not their style. Those that only some projects get end in `.*`.
shared=(.omp/extensions/vale.js .omp/hooks/pre/session-start.js .omp/hooks/pre/skills.js 'scripts/close-parents.*' 'scripts/godot.*' 'scripts/hide-skills.*' 'scripts/playtest.*')

case $stack in
  python)
    bin=.venv/bin manifests=(pyproject.toml requirements.txt requirements-dev.txt)
    own=('*.py' '*.pyi' '*.ipynb')
    ;;
  web)
    bin=node_modules/.bin manifests=(package.json)
    own=('*.js' '*.jsx' '*.ts' '*.tsx' '*.cjs' '*.mjs' '*.cts' '*.mts' '*.css')
    components=('*.svelte' '*.vue' '*.astro')
    ;;
  *) echo "usage: $0 python|web check|fix" >&2 && exit 2 ;;
esac

# declares <tool> [its package]: the manifest here names it, and it is installed here or, in a package manager's
# workspace, further up. Sets `tool` to its path.
declares() {
  local name=${2:-$1} dir=$PWD file
  for file in "${manifests[@]}"; do
    if [ ! -f "$file" ] || ! grep -Eq "(^|[\"' .[])$name([]\"' =<>~!;[]|\$)" "$file"; then continue; fi
    while tool=$dir/$bin/$1 && [ ! -x "$tool" ]; do
      [ "$dir" != "$top" ] || return 1
      dir=${dir%/*}
    done
    return 0
  done
  return 1
}
run() {
  echo "${PWD#"$top"}/: ${tool##*/} $*"
  "$tool" "$@" || failed=1
}
# The same over the package's own files in the stack's languages, not the files the template brings.
run_files() {
  local files=()
  while IFS= read -r -d '' file; do [ ! -f "$file" ] || files+=("$file"); done < <(git ls-files --cached --others --exclude-standard -z -- "${own[@]}" "${shared[@]/#/:(top,exclude)}")
  [ ${#files[@]} -eq 0 ] || run "$@" "${files[@]}"
}
# pick <when checking> <when fixing>
pick() { if [ "$mode" = fix ]; then echo "$2"; else echo "$1"; fi; }

python() {
  # shellcheck disable=SC2046 # no word, or one
  ! declares ruff || run check $(pick "" --fix) .
  if declares black; then
    # shellcheck disable=SC2046
    run $(pick --check "") .
  elif declares ruff; then
    # Over `.`, Ruff also formats the Python in Markdown, which `sources` leaves out: docs would need the setup.
    # Context7: /astral-sh/ruff, "force-exclude" and "Markdown code formatting"
    # shellcheck disable=SC2046
    run_files format $(pick --check "") --force-exclude
  fi
}
web() {
  # shellcheck disable=SC2046
  ! declares eslint || run $(pick "" --fix) "${shared[@]/#/--ignore-pattern=}" .
  if declares prettier; then
    # Component files only here: Prettier skips the ones it has no plugin for, and ESLint's own config selects them.
    # Context7: /prettier/prettier, "ignore-unknown"
    local scripts=("${own[@]}")
    own+=("${components[@]}")
    run_files "$(pick --check --write)" --ignore-unknown
    own=("${scripts[@]}")
    # shellcheck disable=SC2046
    ! declares biome @biomejs/biome || run_files lint $(pick "" --write) --no-errors-on-unmatched
  elif declares biome @biomejs/biome; then
    # shellcheck disable=SC2046
    run_files check $(pick "" --write) --no-errors-on-unmatched
  fi
}

# A variable, because a loop over `< <(...)` would pass without a check when the list fails.
roots=$(CI_BASE='' scripts/changed-files.sh -- "${manifests[@]/#/:(glob)**/}" | xargs -0 -r -n1 dirname | sort -u)
while IFS= read -r root; do
  [ -n "$root" ] || continue
  cd "$top/$root"
  "$stack"
done <<<"$roots"
exit "$failed"
