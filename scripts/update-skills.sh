#!/usr/bin/env bash
# Updates your agent skills in the background when a session starts: Claude Code runs it from
# .claude/hooks/session-start.sh, omp from .omp/hooks/pre/session-start.js. It returns at once, prints nothing and never
# fails. A session that is already running reads the new text the next time it opens a skill, and lists new skills from
# its next start. What the last update did is in ~/.agents/.update.log.
set -uo pipefail

case "${1:-}" in
  "") ;;
  -h | --help)
    cat <<'HELP'
Usage: scripts/update-skills.sh [--help]

Starts an update of your agent skills in the background, at most once an hour. Prints nothing, always exits with 0.

Examples:
  scripts/update-skills.sh              start it, as a session does
  mise run setup:skills --update        update now, and see what happens
  cat ~/.agents/.update.log             what the last one in the background did
HELP
    exit 0
    ;;
  *) echo "Error: unknown argument '$1'. To update now: mise run setup:skills --update" >&2 && exit 2 ;;
esac

# CI and the software factory's runs load no skill of the user's.
[ "${CI:-}" != true ] || exit 0
state=$HOME/.agents
# No skill of the user's to update: `mise run setup` installs them.
[ -f "$state/.skill-lock.json" ] || exit 0

# One update an hour, however many sessions start: only the one that creates the stamp goes on.
stamp=$state/.update-stamp
find "$stamp" -mmin +59 -delete 2>/dev/null
(set -C && : >"$stamp") 2>/dev/null || exit 0

cd "$(dirname "$0")/.." || exit 0
nohup mise run --quiet setup:skills --update >"$state/.update.log" 2>&1 </dev/null &
exit 0
