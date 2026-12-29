#!/usr/bin/env bash
# Signs fgj in to the Forgejo server of this checkout's `origin`, for this user (the task `setup:fgj`). The config holds no
# token: fgj asks git for one each time, and takes the variable FORGEJO_TOKEN where git has none. So it works wherever git
# can push: with the Mac's credential helper, in a Coder or Paseo workspace, and in a dev container, to which VS Code lends
# the login of your machine. Git goes first, because a variable keeps the old token after a rotation. A server that the
# config already names stays as it is.
# https://codeberg.org/romaintb/fgj/src/commit/d7de32aba82c/docs/configuration.md
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."

host=$({ git remote get-url origin 2>/dev/null || true; } | sed -nE 's#^((https|ssh)://([^@/]*@)?|[^@/:]+@)([^/:]+).*#\4#p')
case $host in '' | github.com) exit 0 ;; esac

config=${XDG_CONFIG_HOME:-$HOME/.config}/fgj/config.yaml
grep -qsF "hostname: $host" "$config" && exit 0
mkdir -p "$(dirname "$config")"
login=$(
  cat <<YAML
  $host:
    hostname: $host
    git_protocol: https
    token_cmd: login=\$(printf 'protocol=https\nhost=$host\n\n' | GIT_TERMINAL_PROMPT=0 git credential fill 2>/dev/null | sed -n 's/^password=//p'); echo "\${login:-\$FORGEJO_TOKEN}"
YAML
)
others=$(sed '/^hosts:/d' "$config" 2>/dev/null || true)
(umask 077 && printf 'hosts:\n%s\n%s' "$login" "${others:+$others$'\n'}" >"$config.new")
mv "$config.new" "$config"
