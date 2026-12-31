#!/usr/bin/env bash
# The check `ci:tasks` (repo-template's README.md, "The standard tasks"): every standard task exists, workflows and image builds
# call them instead of spelling out commands, only the setup installs anything, and everything has a version. On a runner
# with an image cache, every image is also on a registry that the cache serves (CI_CACHED_REGISTRIES, which the runner sets).
# A line that has to run a command itself says why in a comment on the line above: `# direct: <reason>`. The reason
# covers the lines the command continues on with a backslash.
# Context7: /jdx/mise, "mise tasks ls json"
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
root=$(pwd -P)
failed=0
problem() {
  echo "$1" >&2
  failed=1
}

# Of this project's own config: a person's global mise tasks are listed too.
tasks=$(mise tasks ls --json | jq --arg root "$root/" '[.[] | select(.source | startswith($root))]')
for name in setup build lint ci fmt; do
  jq -e --arg n "$name" 'any(.name == $n)' <<<"$tasks" >/dev/null || problem "mise.toml: the standard task \`$name\` is missing"
done
# The template brings no `test`, because whether there is something to test is a project's decision.
guide="https://git.nickdavenock.pro/Thedougler/repo-template#define-the-tests"
jq -e 'any(.name == "test" and (.file != null or ([.run, .depends] | flatten | any(. != null))))' <<<"$tasks" >/dev/null ||
  problem "mise.toml: define the task \`test\`, such as \`depends = [\"ci:test\"]\`, or say there that the project has no tests: $guide"
# What a project started with up to version 2.8 of the template. It passes without a test, and an update leaves mise.toml alone.
jq -e 'any(.name == "ci:test" and ([.run] | flatten) == ["echo \"Add the test command to ci:test in mise.toml\""]) | not' \
  <<<"$tasks" >/dev/null ||
  problem "mise.toml: \`ci:test\` only prints the template's old reminder, so it passes without a test. Put your test command there, or say that the project has no tests: $guide"

# Without `sources` a check runs on every change, whatever it is about.
for name in $(jq -r '.[] | select((.name | startswith("ci:")) and (.sources | length) == 0).name' <<<"$tasks"); do
  problem "mise.toml: \`$name\` needs \`sources\`, every file it reads, so that CI runs it only when one changes"
done

# The setup builds, and so does every check that needs the build.
jq -e 'any(.name == "build" and .run != ["true"] and ((.sources | length) == 0 or (.outputs | type != "array" or length == 0))) | not' \
  <<<"$tasks" >/dev/null || problem "mise.toml: \`build\` needs \`sources\` and \`outputs\`, so that it does nothing when nothing changed"

installs='(^|[^[:alnum:]_-])((npm|pnpm) (ci|install|i)|(yarn|bun) install|playwright(@[^ ]*)? install|apt(-get)? ([^|;&]* )?install|apk add|brew install|pip3? install|pipx install|uv (sync|pip install|tool install)|mise (install|use)|(cargo|go|gem) install|dotnet restore)([^[:alnum:]_-]|$)'
outside=$(jq -r --arg re "${installs//\[:alnum:\]/A-Za-z0-9}" '.[] | select(.name | test("^setup(:|$)") | not) | .name as $n
  | [.run] | flatten | .[] | strings | select(test($re)) | $n' <<<"$tasks" | sort -u)
for name in $outside; do
  problem "mise.toml: \`$name\` installs something. Declare it for \`mise run setup\` (https://git.nickdavenock.pro/Thedougler/repo-template#setup) and name setup:deps or setup:project in \`depends\`"
done

# CI installs for a check the system packages it names, and the setup the declared ones: it has to be the same list.
# mise prints an entry with options as a table of its own: ["apt:curl"].
# Context7: /jdx/mise, "config get", "task vars"
declared=$(git ls-files --cached --others --exclude-standard 'mise.toml' '.config/mise/*.toml' | while read -r file; do
  mise config get -f "$file" bootstrap.packages 2>/dev/null | sed -nE 's/^\[?"([^"]*)"(\]$| *=).*/\1/p' || true
done)
while read -r name source; do
  for package in $(mise config get -f "$source" "tasks.$name.vars.system_packages" 2>/dev/null || true); do
    grep -qxF -- "$package" <<<"$declared" ||
      problem "${source#"$root/"}: \`$name\` needs $package. Declare it in [bootstrap.packages], so that \`mise run setup\` installs it too"
  done
done < <(jq -r '.[] | .name as $n | .config_sources[]? | "\($n) \(.)"' <<<"$tasks")

# scan <what>, files on stdin: awk prints each line that breaks a rule, as file:line.
# shellcheck disable=SC2016 # an awk program
scan() {
  tr '\n' '\0' | INSTALLS="$installs" xargs -0 awk -v what="$1" '
    # The registry of an image reference, as Docker reads it. A cluster-internal one needs no cache.
    function uncached(image,   host) {
      host = image ~ /^[^\/]*[.:][^\/]*\// ? substr(image, 1, index(image, "/") - 1) : "docker.io"
      if (host !~ /\.local(:[0-9]+)?$/ && index(" " ENVIRON["CI_CACHED_REGISTRIES"] " ", " " host " ") == 0)
        report(host " has no cache, so every job pulls this image from the internet; add the registry to homelab-ops (docs/services/ci-caches.md)")
    }
    function report(why) { printf "%s:%d: %s: %s\n", FILENAME, FNR, why, line }
    BEGIN {
      word = "(^|[^[:alnum:]_/.-])"
      commands = word "((npm|pnpm|yarn|bun) (run|test|exec|build|lint)|npx|bunx|uv run|go (build|test|vet)|cargo (build|test|clippy)|dotnet (build|test|publish)|pytest)([^[:alnum:]_-]|$)"
    }
    FNR == 1 { direct = 0; continued = 0; section = "" }
    {
      line = $0
      sub(/^[ \t]+/, "", line)
      if (line ~ /^#/) { direct = line ~ /^# direct: *[^ ]/ || (direct && continued); next }
      excused = direct
      continued = line ~ /\\$/
      direct = excused && continued
      if (line == "" || line ~ /^-? *(name|description):/ || line ~ /^description *=/) next
    }
    what == "calls" && !excused {
      image = FILENAME ~ /[Dd]ockerfile/
      if (line ~ commands) { report("call the mise task, or say why not in `# direct: <reason>` above"); next }
      installs = line
      if (image) gsub(/(apt|apt-get|apk) [^|;&]*/, "", installs) # an image names its own system packages
      if (installs ~ ENVIRON["INSTALLS"]) report("declare it for `mise run setup`, or say why not in `# direct: <reason>` above")
    }
    what == "images" {
      if (match(line, /[a-z0-9.-]+\.[a-z]+(:[0-9]+)?\/[^ \t"\047@]+@sha256:/)) uncached(substr(line, RSTART, RLENGTH))
      else if (FILENAME ~ /[Dd]ockerfile/ && toupper(line) ~ /^FROM /) {
        n = split(line, words, /[ \t]+/)
        for (i = 2; i <= n && words[i] ~ /^--/; i++);
        if (words[i] ~ /\// && words[i] !~ /[$]/) uncached(words[i])
      }
    }
    what == "versions" {
      if (line ~ /^\[/) section = line
      if (line ~ /@latest([^[:alnum:]]|$)/) report("name a version instead of latest")
      if (FILENAME !~ /\.(sh|toml)$/ && line ~ /[[:alnum:]]:latest([^[:alnum:]]|$)/) report("name the version of the image instead of latest")
      if (FILENAME ~ /\.toml$/ && section !~ /^\[bootstrap\.packages\]/ && line ~ /= *"latest"/) report("name a version instead of latest")
      if (line ~ /(curl|wget) [^|]*\|[^|]*[ \/][bdz]?a?sh([^[:alnum:]_.-]|$)/) report("download a named version instead of running a script from the web")
      n = split(line, words, /[ \t"\047(]+/)
      for (i = 1; i < n; i++) {
        if (words[i] !~ /^(npx|bunx|uvx)$/ || (words[i] == "npx" && words[i + 1] !~ /^(-y|--yes)$/)) continue
        for (j = i + 1; j <= n && words[j] ~ /^-/; j++);
        if (j <= n && words[j] !~ /.@[0-9$]/ && words[j] !~ /^[$]/) report("name a version of the package")
      }
    }
  '
}
workflows=('.github/workflows/*' '.github/actions/*' '.forgejo/workflows/*' '.forgejo/actions/*')
found=$(
  git ls-files --cached --others --exclude-standard "${workflows[@]}" lefthook.yml Dockerfile '*/Dockerfile' | scan calls
  git ls-files --cached --others --exclude-standard "${workflows[@]}" lefthook.yml Dockerfile '*/Dockerfile' '*.sh' 'mise*.toml' \
    '.config/mise/*' ':!shared/test-tasks.sh' ':!scripts/check-tasks.sh' | scan versions
  [ -z "${CI_CACHED_REGISTRIES:-}" ] ||
    git ls-files --cached --others --exclude-standard "${workflows[@]}" Dockerfile '*/Dockerfile' '*.sh' ':!shared/test-tasks.sh' | scan images
)
[ -z "$found" ] || problem "$found"
exit "$failed"
