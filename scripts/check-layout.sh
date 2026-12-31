#!/usr/bin/env bash
# The check `ci:layout`: every file is where the standard layout has its kind (repo-template's README.md, "The standard
# layout"). CI relies on it: a change to documents or agent files runs no check of the code. It reads names only.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
CI_BASE='' scripts/changed-files.sh -- . | tr '\0' '\n' | awk -F/ '
  function misplaced(path, place) {
    if (path in seen) return
    seen[path] = 1
    printf "%s: move it to %s\n", path, place
    failed = 1
  }
  function addon(path, folder) { # `folder` is a local variable
    for (folder in game) if (index(path, folder "addons/") == 1) return 1
    return 0
  }
  BEGIN {
    split("doc documentation adr adrs decisions runbooks reports", names, " ")
    for (i in names) folder[names[i]] = "docs/"
    split("test __tests__ spec specs", names, " ")
    for (i in names) folder[names[i]] = "tests/"
    folder["e2e"] = "tests/e2e/"
    folder["integration"] = "tests/integration/"
    split("tools tool ci bin hack script", names, " ")
    for (i in names) folder[names[i]] = "scripts/"
    # Where Markdown is content of the product, or a fixture, and where code needs no manifest. A platform fixes some of
    # these names: a website serves public/, static/ or web/, and OpenWrt installs htdocs/, ucode/ and root/.
    split("src packages apps tests skills", names, " ")
    for (i in names) content[names[i]] = 1
    split("docs scripts cmd internal public static assets web htdocs ucode root", names, " ")
    for (i in names) home[names[i]] = 1
    manifest = "^(package\\.json|pyproject\\.toml|go\\.mod|Cargo\\.toml|project\\.godot|.*\\.csproj|composer\\.json|Gemfile|CMakeLists\\.txt|Makefile)$"
    code = "\\.(py|[cm]?[jt]sx?|go|rs|cs|gd|rb|php|java|kt|swift|c|cc|cpp|h|hpp)$"
    rootfile = "^\\.|\\.config\\.[cm]?[jt]s$|^lighthouserc\\.[cm]?js$|^([Gg]ulp|[Gg]runt)file(\\.babel|\\.esm)?\\.[cm]?[jt]s$|\\.d\\.ts$|^vitest\\.workspace\\.ts$|^(setup|conftest|noxfile)\\.py$|^build\\.rs$"
  }
  { paths[NR] = $0 }
  NF == 1 && $1 == "go.mod" { go = 1 }
  NF == 1 && $1 == "project.godot" { godot = 1 }
  $NF == "project.godot" { game[substr($0, 1, length($0) - length($NF))] = 1 }
  NF == 2 && $2 ~ manifest { package[$1] = 1 }
  END {
    for (n = 1; n <= NR; n++) {
      path = paths[n]
      parts = split(path, part, "/")
      name = part[parts]
      top = part[1]
      if (name == "SKILL.md") {
        if (path !~ /^(\.agents\/)?skills\/[^\/]+\/SKILL\.md$/) misplaced(path, ".agents/skills/<name>/")
        continue
      }
      if (parts == 1) {
        if (name ~ /\.md$/ && name !~ /^[A-Z_-]+\.md$/) misplaced(path, "docs/")
        # A tool reads its configuration from the root. Go keeps its packages where Go has them.
        if (name ~ code && name !~ rootfile && name !~ /\.go$/ && !(godot && name ~ /\.(gd|cs)$/))
          misplaced(path, "src/")
        continue
      }
      if (top ~ /^\./ || top in content) continue
      # A Godot addon keeps the files of its release.
      if (addon(path)) continue
      if (top in folder && !(top in package)) {
        misplaced(top "/", folder[top])
        continue
      }
      # An agent definition of omp is code in Markdown, where a repository shares its own.
      if (name ~ /\.md$/ && name !~ /^(README|AGENTS|CLAUDE|RULES)\.md$/ && top != "docs" && path !~ /\/omp\/agents\/[^\/]+$/)
        misplaced(path, "docs/")
      if (name ~ code && !(top in home) && !(top in package) && !(go && name ~ /\.go$/) && !(godot && name ~ /\.(gd|cs)$/))
        misplaced(top "/", "src/, or give the folder its own manifest, such as package.json")
    }
    exit failed
  }
'
