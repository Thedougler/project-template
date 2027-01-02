#!/usr/bin/env bash
# Installs Nick's skills, Matt Pocock's, the game development ones, and the two of other makers that the agent `skill-writer`
# loads (.omp/agents/), for this user when they are missing: into ~/.agents/skills, linked into ~/.claude/skills. What is
# already there is left as it is. A failure never fails the setup. Where omp is installed, it also gets Vale's plugin, whose commands and hooks
# .omp/extensions/vale.js adds to omp.
#
# With --update it brings the skills that are there to their latest instead, adds Nick's new ones, and removes those that
# are gone from his repositories: what update-skills.sh runs when a session starts.
set -euo pipefail

# Nick's own, in his private repositories: git signs in to them with your login for Forgejo. A skill that both have comes
# from the last one.
nick=https://git.nickdavenock.pro/Thedougler
sources=("$nick/skills-src.git" "$nick/factory.git")
lock=$HOME/.agents/.skill-lock.json

has_vale_plugin() { grep -qs '"vale@agent-tools"' "$HOME/.omp/plugins/installed_plugins.json"; }

missing() { ! grep -qs "\"source\": \"$1\"" "$lock"; }
# The task `setup:skills` brings the skills CLI and its Node.js.
add() { skills add "$@" --global --agent universal claude-code --yes --no-telemetry; }

add_missing_sources() {
  local source
  for source in "${sources[@]}"; do
    ! missing "$source" || add "$source" --skill '*' ||
      echo "setup:skills: could not install the agent skills from $source; setup continues without them" >&2
  done
}

# An executable file `scripts/<command>.ts` in a skill of Nick's is a command. homelab-ops' vendor-skills.sh has the same rule
# for the workspaces. The skills of other makers bring none, because they could replace a command of yours.
link_commands() {
  local skills=$HOME/.agents/skills bin=$HOME/.local/bin link name script
  [ -f "$lock" ] && mkdir -p "$bin" || return 0
  for link in "$bin"/*; do
    if [ -L "$link" ] && [ ! -e "$link" ] && [[ $(readlink "$link") == "$skills"/* ]]; then rm "$link"; fi
  done
  # shellcheck disable=SC2016 # JavaScript
  node -p 'Object.entries(JSON.parse(fs.readFileSync(process.argv[1])).skills).filter(([, skill]) => skill.source.startsWith(process.argv[2])).map(([name]) => name).join("\n")' \
    "$lock" "$nick/" |
    while read -r name; do
      for script in "$skills/$name"/scripts/*.ts; do
        [ ! -x "$script" ] || ln -sf "$script" "$bin/$(basename "$script" .ts)"
      done
    done || echo "setup:skills: could not link the commands of the skills; setup continues without them" >&2
}

# The CLI itself only reports a skill that is gone: its --prune is for the skills of a project.
# Context7: /vercel-labs/skills, "update --json status skipped reason"
update_source() {
  local gone
  gone=$(skills update --global --yes --no-telemetry --source "$1" --discover --json |
    node -p 'JSON.parse(fs.readFileSync(0)).filter((skill) => skill.reason === "Deleted upstream").map((skill) => skill.name).join(" ")') || return
  # shellcheck disable=SC2086 # one argument per name
  [ -z "$gone" ] || skills remove $gone --global --yes
}

# Asked for, so also where CI is set: omp sets it for the commands an agent runs.
if [ "${1:-}" = --update ]; then
  skills update --global --yes --no-telemetry
  # Only his repositories' new skills: the others also hold drafts, or many skills he didn't choose.
  # Context7: /vercel-labs/skills, "update --discover --source"
  for source in "${sources[@]}"; do
    missing "$source" || update_source "$source" || echo "setup:skills: could not update the agent skills from $source" >&2
  done
  add_missing_sources
  link_commands
  # omp://marketplace.md, "Updates, removal, and scope"
  if has_vale_plugin; then omp plugin marketplace update agent-tools && omp plugin upgrade vale@agent-tools; fi
  exit
fi

# CI and the software factory's runs load no skill of the user's.
[ "${CI:-}" != true ] || exit 0

# A Coder workspace installs them itself at each start, onto its volume (homelab-ops docs/services/coder.md, "Skills").
[ "${ENVBUILDER:-}" != true ] || exit 0

add_missing_sources
link_commands

# The skills that a repository's plugin manifest lists: add_listed REPOSITORY MANIFEST PATHS, where PATHS is JavaScript that
# takes the skills' paths from the manifest `m`. One that is there already stays: Nick has his own version of some, under
# the same name.
add_listed() {
  local names
  # shellcheck disable=SC2016 # JavaScript
  names=$(
    curl -fsSL "https://raw.githubusercontent.com/$1/main/.claude-plugin/$2" |
      node -p "const m = JSON.parse(fs.readFileSync(0)); ($3)"'.map((p) => p.split("/").pop()).filter((name) => !fs.existsSync(`${process.env.HOME}/.agents/skills/${name}`)).join(" ")'
  ) || return
  # shellcheck disable=SC2086 # one argument per name
  [ -z "$names" ] || add "$1" --skill $names
}

if missing mattpocock/skills; then
  # The skills his plugin publishes; the repository also holds drafts.
  add_listed mattpocock/skills plugin.json m.skills ||
    echo "setup:skills: could not install the agent skills from mattpocock/skills; setup continues without them" >&2
fi

# Game development, which the agent `game-developer` works from: Godot, the web engines and what no engine owns. Unity,
# Unreal and the other engines stay out (Nick, 2026-12-22), as in homelab-ops' vendor-skills.sh.
if missing gamedev-skills/awesome-gamedev-agent-skills; then
  add_listed gamedev-skills/awesome-gamedev-agent-skills marketplace.json \
    'm.plugins.filter((p) => ["router", "godot", "web-engines", "disciplines", "genres", "workflows"].includes(p.name)).flatMap((p) => p.skills)' ||
    echo "setup:skills: could not install the game development skills; setup continues without them" >&2
fi

if command -v omp >/dev/null && ! has_vale_plugin; then
  # Adding a marketplace that is there already fails, and the install then finds it.
  omp plugin marketplace add vale-cli/agent-tools || true
  omp plugin install vale@agent-tools ||
    echo "setup:skills: could not install Vale's plugin for omp; setup continues without it" >&2
fi

# Each is one skill of a source that holds many, so the skill itself is looked for.
for skill in cursor/plugins:cli-for-agents upstash/context7:find-docs; do
  [ -e "$HOME/.agents/skills/${skill#*:}" ] || add "${skill%:*}" --skill "${skill#*:}" ||
    echo "setup:skills: could not install the agent skill ${skill#*:} from ${skill%:*}; setup continues without it" >&2
done
