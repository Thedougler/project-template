#!/usr/bin/env bash
# The plan of .forgejo/workflows/ci.yml: which `ci:*` tasks a run has to run, and the tools and system packages they need. A
# task stays out when nothing that it reads or runs with changed since one commit that is green, so a run compares with up
# to two, and runs the tasks that changed since both:
#   pull request   where it left its base branch, which counts as green, and its own newest earlier commit with a green run.
#   push           main's newest earlier commit with a green run, and the head of the pull request that it merges, if green.
#   anything else  none: every task runs.
# Every task also runs when the workflow, this script or a setting that every task reads changed since both, and when
# Forgejo's API fails. It writes to GITHUB_OUTPUT what the workflow's other steps read.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
TASKS='ci:*'
extra=() candidates='[]'

# The selection: begin. repo-template's project-ci.yml and scripts/ci-plan.sh both hold it, because a project on GitHub
# has no script of this to call. `mise run test:plan` fails when the two differ.
# The text that starts no run by itself: the same list as `paths-ignore` in a project's ci.yml.
text=('*.md' '**/README.md' '**/AGENTS.md' '**/CLAUDE.md' 'docs/**' '.agents/**' '.claude/**' '.omp/**'
  .mcp.json '.github/ISSUE_TEMPLATE/**' .github/pull_request_template.md '.impeccable/**' '.vscode/**' LICENSE
  .release-please-manifest.json)
# What mise's config says in a folder, as JSON: each task with its `enable_tools` and `vars.system_packages` (which
# `mise tasks ls` leaves out), the version of each tool, [vars], and `rest`, the tables that every task depends on.
# Context7: /jdx/mise, "tasks ls json", "config get", "task enable_tools", "task vars"
repo=$PWD
config() (
  cd "$1"
  root=$(pwd -P)
  export MISE_TRUSTED_CONFIG_PATHS=$root
  table() { mise config get -f "$1" "$2" 2>/dev/null || true; }
  files=$(git -C "$repo" ls-tree -r --name-only "$2" -- mise.toml .config/mise | sed -n '/\.toml$/p')
  tasks=$(mise tasks ls --hidden --json | jq -c --arg root "$root" '[.[] | select(.source | startswith($root))
    | del(.history, .usage) | .config_sources = [.config_sources[]? | ltrimstr($root + "/")]]' | sed "s|$root|.|g")
  # The files are read side by side, as each value takes a run of mise. A task's last file counts.
  sources=$(jq -r '.[] | .name as $n | .config_sources | to_entries[] | "\(.value) \(.key) \($n)"' <<<"$tasks")
  needs=$({
    while read -r source; do
      while read -r from order name; do
        [ "$from" = "$source" ] || continue
        value=$(table "$source" "tasks.$name.enable_tools")
        [ -z "$value" ] || jq -cn --argjson o "$order" --arg n "$name" --argjson v "$value" '{o: $o, need: {($n): {enable: $v}}}'
        # Set and empty is a task that needs none, so the exit code tells whether it is set.
        ! value=$(mise config get -f "$source" "tasks.$name.vars.system_packages" 2>/dev/null) ||
          jq -cn --argjson o "$order" --arg n "$name" --arg v "$value" \
            '{o: $o, need: {($n): {packages: ($v | [splits(" +") | select(. != "")])}}}'
      done <<<"$sources" &
    done < <(cut -d' ' -f1 <<<"$sources" | sort -u)
    wait
  } | jq -s 'sort_by(.o) | reduce .[].need as $need ({}; . * $need)')
  vars='' rest=''
  for config in $files; do
    vars+=$(table "$config" vars)
    for name in bootstrap env settings min_version alias tool_alias hooks task_config; do rest+="$name:$(table "$config" "$name")"; done
  done
  jq -cn --argjson tasks "$tasks" --argjson needs "$needs" --arg vars "$vars" --arg rest "$rest" \
    --argjson tools "$(mise ls --current --json | jq --arg root "$root" 'map_values([.[]
      | select((.source.path // "") | startswith($root)) | .requested_version]) | with_entries(select(.value != []))')" \
    '{tasks: ($tasks | map({key: .name, value: (. + {enable: $needs[.name].enable, packages: $needs[.name].packages})}) | from_entries),
      tools: $tools, vars: $vars, rest: $rest}'
)
# pick <base>: sets `picked`, each task that TASKS and `extra` name with why it runs, or nothing for why when it doesn't.
# When every task has to run, it sets `why` instead.
head=''
pick() {
  local base=$1 before old tree plan names setup
  why=''
  [ -n "$head" ] || head=$(config . HEAD)
  before=$head
  if ! git diff --quiet "$base" HEAD -- 'mise*.toml' .config/mise .node-version .nvmrc .python-version package.json; then
    old=$(mktemp -d)
    git archive "$base" | tar -x -C "$old"
    before=$(config "$old" "$base") ||
      { why="mise can't read the config of ${base:0:12}" && return; }
  fi
  [ "$(jq .rest <<<"$head")" = "$(jq .rest <<<"$before")" ] ||
    { why="a setting that every task reads changed" && return; }

  # mise compares from the merge base, and a tested merge is often not an ancestor. So it gets this tree as a
  # commit on top of the base.
  # Context7: /jdx/mise, "affected base head merge base"
  tree=$(git -c user.name=ci -c user.email=ci@localhost commit-tree 'HEAD^{tree}' -p "$base" -m affected)
  plan=$(mise run --affected --affected-committed --affected-base "$base" --affected-head "$tree" --affected-json "$TASKS" "${extra[@]}")
  # A change to the config can select a task that mise didn't: every task of that name is a candidate.
  names=$(jq -r '.tasks[] | select(.hide | not) | .name' <<<"$head" | while read -r name; do
    # shellcheck disable=SC2053 # a glob
    [[ $name != $TASKS ]] || echo "$name"
  done | jq -Rn --argjson extra "$candidates" --argjson affected "$(jq '[.tasks[].name]' <<<"$plan")" '([inputs] + $affected + $extra) | unique')
  setup=$(git diff --quiet "$base" HEAD -- mise.setup.toml '.config/mise/*.setup.toml' && echo false || echo true)
  # The plan goes in as stdin: it names every changed file, and Linux takes at most 128 KiB in one argument.
  # Each task with why it runs. A source that starts with a wildcard stops at the folders of the standard layout that
  # hold no code (repo-template's README.md, "The standard layout"), as a shell's stops at dotfiles.
  picked=$(jq --argjson names "$names" --argjson head "$head" --argjson before "$before" \
    --argjson setup "$setup" --argjson text "$(jq -cn '$ARGS.positional' --args "${text[@]}")" '
    def first: split("/")[0];
    # A path pattern as a regular expression: "**/" is any folder or none, "*" stays in one.
    def path: "^" + (gsub("(?<c>[.+^$()|\\[\\]])"; "\\\(.c)") | gsub("[*][*]/"; "<dirs>") | gsub("[*][*]"; "<all>")
      | gsub("[*]"; "[^/]*") | gsub("<dirs>"; "(.*/)?") | gsub("<all>"; ".*")) + "$";
    def apart: . as $p | any($text[], ".github/**", ".devcontainer/**"; path as $re | $p | test($re));
    def reaches($path): any(.[] | select(startswith("!") | not);
      if startswith("*") then ($path | endswith(".md")) and endswith(".md") else first == ($path | first) end);
    def shared: .config_sources | all(startswith(".config/mise/"));
    # The tasks one names, by name, alias or pattern, in the forms mise lists: "a", ["a", "--flag"] and { task = "a" }
    # in `depends`, and { task = "a --flag" } and { tasks = ["a --flag"] } in `run`.
    # Context7: /jdx/mise, "depends", "run task entries"
    def glob: "^" + gsub("(?<c>[.+^$()|\\[\\]])"; "\\\(.c)") + "$"
      | gsub("[*]+"; ".*") | gsub("[?]"; ".") | gsub("[{]"; "(") | gsub("[}]"; ")") | gsub(","; "|");
    def named($all): [.depends[]?, .depends_post[]?,
        (.run | arrays | .[] | objects | .task, .tasks[]? | strings | split(" ")[0])]
      | .[] | (objects | .task), (arrays | .[0]), strings | . as $n
      | [$all[] | select(any(.name, .aliases[]?; test($n | glob)))]
      | if . == [] and ($n | test("[*?{]") | not) then {name: $n, run: ["?"], enable: null} else .[] end;
    # A pattern can match the task that names it, so this collects until nothing new comes.
    def collect: (. + map(named($head.tasks)) | unique_by(.name)) as $all
      | if ($all | length) == length then . else $all | collect end;
    def chain: [.] | collect | map({name, enable, packages, tools: (.tools // {} | keys),
      changed: (. != $before.tasks[.name]), vars: (tostring | contains("vars.")),
      works: (((.run // []) | length > 0 and . != ["true"]) or .file != null)});
    . as $plan
    | ($head.tools | keys + ($before.tools | keys) | unique
      | map(select($head.tools[.] != $before.tools[.]))) as $tools
    | ($head.vars != $before.vars) as $vars
    | [$names[] as $name | $head.tasks[$name] as $task
      | ($task | chain) as $chain
      | ([$plan.tasks[] | select(.name == $name) | .reasons[] | select(.type == "changed-source") | .path]) as $paths
      | ($paths | map(select(. as $p | ($task | shared) or ($p | apart | not) or ($task.sources | reaches($p))))) as $own
      | (first(
            ($chain[] | select(.changed) | "the task \(.name) changed"),
            ($chain[] | select(.works) | . as $t | $tools[]
              | select($t.enable == null or (. as $tool | $t.enable | index([$tool]))) | "the tool \(.) changed"),
            ($chain[] | select($vars and .vars) | "a variable changed"),
            ($chain[] | select($setup and .name == "setup:deps") | "the setup of the dependencies changed"),
            empty) // null) as $config
      | {name: $name, chain: $chain, skipped: $paths[0],
         # What the task runs with changed, so it reads every file. The shared checks see to that themselves.
         full: ($config != null and ($task | shared | not)),
         why: (if ($task.sources | length) == 0 then "always runs (no sources)"
           elif $own != [] then "\($own[0]) changed" else $config end)}]' <<<"$plan")
}
# Sets `tools` and `packages` to what the tasks in `picked` need, as `finish` takes them.
requires() {
  local plain
  # Only what the picked tasks run is installed, when each of them says which of the project's tools it needs.
  tools=$(jq -r '[.[] | select(.why).chain[] | select(.works)]
    | if any(.[]; .enable == null) then "" else [.[] | .enable[], .tools[]] | unique
      | if . == [] then "none" else join(",") end end' <<<"$picked")
  # The same for the system packages. mise forgets the version of a package that the command line names, so all are
  # installed when one has a version of its own, or isn't in [bootstrap.packages].
  # Context7: /jdx/mise, "bootstrap packages apply", "bootstrap packages status json"
  plain=$(mise bootstrap packages status --json | jq -c '[to_entries[] | .key as $manager | .value.packages[]?
    | select(.requested_version == "latest" and .desired_state == "present") | "\($manager):\(.package)"]')
  packages=$(jq -r --argjson plain "$plain" '[.[] | select(.why).chain[] | select(.works) | .packages]
    | if any(.[]; . == null) then "" else add // [] | unique
      | if . == [] then "none" elif . - $plain == [] then join(" ") else "" end end' <<<"$picked")
}
# The selection: end

# The tools to leave out where a check doesn't say which it needs. template.toml has fgj for people and agents, and Go to
# build it: both stay out unless a check names them. A project that uses Go pins it in its own mise.toml.
# Context7: /jdx/mise, "disable_tools", "ls --current --json"
disabled() { # the tasks, as JSON
  mise ls --current --json | jq -r --argjson tasks "$1" '. as $current | [$tasks[] | .enable[]?, .tools[]?] as $named
    | ["go:codeberg.org/romaintb/fgj", "go"] - $named
    | map(select($current[.][0].source.path // "" | endswith("/conf.d/template.toml"))) | join(",")'
}

# The runner that a task needs, when ci.yml's own has too little for it, is its `vars.runner`. A task's last file that sets it
# counts. All tasks of a run share one checkout and its build, so they go to one runner.
# Context7: /jdx/mise, "config get", "task vars"
runner() { # the names of the tasks, one a line
  local found name source value
  found=$(while read -r name; do
    while read -r source; do
      ! value=$(mise config get -f "$source" "tasks.$name.vars.runner" 2>/dev/null) || { echo "$value" && break; }
    done < <(jq -r --arg name "$name" '.tasks[$name].config_sources | reverse[]' <<<"$head")
  done <<<"$1" | sed '/^$/d' | sort -u)
  [ "$(wc -l <<<"$found")" -eq 1 ] ||
    { echo "The checks of this run name more than one runner: ${found//$'\n'/ }." && return 1; }
  asked=$(jq -cn --arg found "$found" '[$found | select(. != "")]')
}

# The tasks (none: nothing runs), their tools and system packages (empty: all of them, "none": none), the tools to leave out
# when all are installed, the commit whose changed files are all that these tasks have to read (empty: every file), the tasks
# that have to read every file all the same, and a list of the runner that the job `heavy` runs them on (empty: the job `ci`
# does).
asked='[]'
finish() {
  printf '%s\n' "run=$([ -n "$1$6" ] && echo true || echo false)" "tasks=$1" "tools=$2" "packages=$3" "disable=$4" "since=$5" \
    "full=$6" "runners=$asked" >>"$GITHUB_OUTPUT"
  exit 0
}
everything() { # why
  echo "Every \`$TASKS\` task runs: $1."
  [ -n "$head" ] || head=$(config . HEAD)
  # shellcheck disable=SC2053 # a glob
  runner "$(jq -r '.tasks[] | select(.hide | not) | .name' <<<"$head" | while read -r name; do [[ $name != $TASKS ]] || echo "$name"; done)"
  finish "$TASKS" "" "" "$(disabled "$(jq '[.tasks[] | {enable, tools: (.tools // {} | keys)}]' <<<"$head")")" "" ""
}

# Whether ci.yml's run for an event on a commit was green: its job `ci`, and `heavy` if there was one. The list of
# runs would take far longer: each has its event in it.
# https://codeberg.org/forgejo/forgejo/src/branch/v15.0/forgejo/services/actions/commit_status.go (the context's form)
green() { # commit, event
  local status
  status=$(curl -fsS -H "Authorization: token $GITHUB_TOKEN" \
    "$GITHUB_SERVER_URL/api/v1/repos/$GITHUB_REPOSITORY/commits/$1/status?limit=50") || everything "Forgejo's API gave no commit status"
  jq -e --arg event "($2)" '[.statuses[]? | select(.context | endswith($event) and (startswith("ci / ci (") or startswith("ci / heavy (")))]
    | any(.[]; .context | startswith("ci / ci (")) and all(.[]; .status == "success")' <<<"$status" >/dev/null
}
bases=()
against() { # commit, what it is
  bases+=("$1")
  echo "Base ${1:0:12}: $2."
}
# Adds the first green one of the commits on stdin. The callers list 20, so that a long red streak costs seconds.
newest() { # event, what it is
  local sha
  while read -r sha; do
    if green "$sha" "$1"; then
      against "$sha" "$2"
      return
    fi
  done
}

case $GITHUB_EVENT_NAME in
  pull_request)
    base=$(git merge-base HEAD "origin/$GITHUB_BASE_REF") || everything "no commit in common with $GITHUB_BASE_REF"
    against "$base" "where this left $GITHUB_BASE_REF"
    newest pull_request "this pull request's last green run" < <(git rev-list --max-count=20 HEAD^ --not "origin/$GITHUB_BASE_REF")
    ;;
  push)
    newest push "$GITHUB_REF_NAME's last green run" < <(git rev-list --first-parent --skip=1 --max-count=20 HEAD)
    [ ${#bases[@]} -gt 0 ] || everything "none of the last 20 commits of $GITHUB_REF_NAME has a green run"
    if [[ $(git log -1 --format=%s) =~ \(#([0-9]+)\)$ ]]; then
      number=${BASH_REMATCH[1]}
      # The checkout keeps no login. The number can also be an issue's, which has no such ref.
      # shellcheck disable=SC2016 # git's shell reads the token
      if git -c credential.helper= -c credential.helper='!f() { echo username=x-access-token; echo "password=$GITHUB_TOKEN"; }; f' \
        fetch -q origin "refs/pull/$number/head"; then
        pr=$(git rev-parse FETCH_HEAD)
        # The pull request took the commit it started from for green. That holds when main's last green run covers it.
        if start=$(git merge-base "$pr" HEAD^) && { git merge-base --is-ancestor "$start" "${bases[0]}" ||
          git diff --quiet "${bases[0]}" "$start" -- . "${text[@]/#/:(exclude,glob)}"; } && green "$pr" pull_request; then
          against "$pr" "the green run of pull request #$number"
        fi
      fi
    fi
    ;;
  *) everything "a $GITHUB_EVENT_NAME run" ;;
esac

picks='[]'
for base in "${bases[@]}"; do
  if git diff --quiet "$base" HEAD -- .forgejo/workflows/ci.yml scripts/ci-plan.sh; then
    pick "$base"
  else
    why="ci.yml or ci-plan.sh changed"
  fi
  if [ -z "$why" ]; then
    picks=$(jq --arg base "$base" '[{base: $base, picked: .}]' <<<"$picked" | jq --slurpfile all <(echo "$picks") '$all[0] + .')
  else
    all=$why
  fi
done
[ "$picks" != '[]' ] || everything "$all"

picked=$(jq 'def runs($name): any(.picked[]; .name == $name and .why);
  . as $picks | .[0].picked | map(select(.name as $name | all($picks[]; runs($name))))' <<<"$picks")
[ "$picked" != '[]' ] || { echo "Nothing to run: no \`$TASKS\` task reads what changed." && finish "" none none "" "" ""; }
jq -r '.[] | "- `\(.name)`: \(.why)"' <<<"$picked"
requires
# A check that reads only what changed can count from any of the bases that its tools and its task are the same at. So the
# base is the first where that holds for all of them. Without one, it is the first, and those it does not hold for read every file.
base=$(jq -c --argjson names "$(jq '[.[].name]' <<<"$picked")" 'map({base, full: [.picked[] | select(.full) | .name | select(IN($names[]))]})
  | first(.[] | select(.full == [])) // .[0]' <<<"$picks")
runner "$(jq -r '.[].name' <<<"$picked")"
finish "$(jq -r --argjson base "$base" '[.[].name] - $base.full | sort | join(" ::: ")' <<<"$picked")" "$tools" "$packages" \
  "$(disabled "$(jq '[.[].chain[] | {enable, tools}]' <<<"$picked")")" "$(jq -r .base <<<"$base")" "$(jq -r '.full | sort | join(" ::: ")' <<<"$base")"
