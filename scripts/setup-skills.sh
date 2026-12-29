#!/usr/bin/env bash
# Installs Nick's skills, Matt Pocock's, and the two of other makers that the agent `skill-writer` loads (.omp/agents/),
# for this user when they are missing: into ~/.agents/skills, linked into ~/.claude/skills. What is already there is left
# as it is. A failure never fails the setup. Where omp is installed, it also gets Vale's plugin, whose commands and hooks
# .omp/extensions/vale.js adds to omp.
#
# With --update it brings the skills that are there to their latest instead, and adds Nick's new ones: what
# update-skills.sh runs when a session starts.
set -euo pipefail

# Nick's own, in his private repository: git signs in to it with your login for Forgejo.
nick=https://git.nickdavenock.pro/Thedougler/skills-src.git

has_vale_plugin() { grep -qs '"vale@agent-tools"' "$HOME/.omp/plugins/installed_plugins.json"; }

# Asked for, so also where CI is set: omp sets it for the commands an agent runs.
if [ "${1:-}" = --update ]; then
  # Only his repository's new skills: the others also hold drafts, or many skills he didn't choose.
  # Context7: /vercel-labs/skills, "update --discover --source"
  skills update --global --yes --no-telemetry
  skills update --global --yes --no-telemetry --source "$nick" --discover
  # omp://marketplace.md, "Updates, removal, and scope"
  if has_vale_plugin; then omp plugin marketplace update agent-tools && omp plugin upgrade vale@agent-tools; fi
  exit
fi

# CI and the software factory's runs load no skill of the user's.
[ "${CI:-}" != true ] || exit 0

# A Coder workspace installs them itself at each start, onto its volume (homelab-ops docs/services/coder.md, "Skills").
[ "${ENVBUILDER:-}" != true ] || exit 0

missing() { ! grep -qs "\"source\": \"$1\"" "$HOME/.agents/.skill-lock.json"; }
# The task `setup:skills` brings the skills CLI and its Node.js.
add() { skills add "$@" --global --agent universal claude-code --yes --no-telemetry; }

if missing "$nick"; then
  add "$nick" --skill '*' || echo "setup:skills: could not install the agent skills from $nick; setup continues without them" >&2
fi

# The command of the skill `ci-events`.
ci_events=$HOME/.agents/skills/ci-events/scripts/ci-events.ts
if [ -f "$ci_events" ]; then
  mkdir -p "$HOME/.local/bin" && ln -sf "$ci_events" "$HOME/.local/bin/ci-events" ||
    echo "setup:skills: could not link the command ci-events; setup continues without it" >&2
fi

if missing mattpocock/skills; then
  # The skills his plugin publishes; the repository also holds drafts.
  # shellcheck disable=SC2016,SC2046 # JavaScript, and one argument per name
  add mattpocock/skills --skill $(
    curl -fsSL https://raw.githubusercontent.com/mattpocock/skills/main/.claude-plugin/plugin.json |
      node -p 'JSON.parse(fs.readFileSync(0)).skills.map((p) => p.split("/").pop()).join(" ")'
  ) || echo "setup:skills: could not install the agent skills from mattpocock/skills; setup continues without them" >&2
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
