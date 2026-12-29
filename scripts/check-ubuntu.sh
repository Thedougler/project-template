#!/usr/bin/env bash
# The check `ci:ubuntu`: the dev container's image has the Ubuntu release of the machine this runs on, CI's runner. The
# release decides the version of every system package. An argument names another file than /etc/os-release.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
dockerfile=.devcontainer/Dockerfile
[ -f "$dockerfile" ] || exit 0
# The last stage is the container. Its tag names the release, as in ubuntu:24.04 or base:3.0.14-ubuntu24.04.
image=$(awk 'toupper($1) == "FROM" { for (i = 2; $i ~ /^--/; i++); image = $i } END { sub(/@.*/, "", image); print image }' "$dockerfile")
# shellcheck source=/dev/null
runner=$(. "${1:-/etc/os-release}" && echo "$ID$VERSION_ID")
[[ ${image//[:-]/} != *"$runner"* ]] || exit 0
echo "$dockerfile: the dev container is $image, and this runner is $runner. Name the image of the runner's release, so that" \
  "a workspace and CI get the same system packages." >&2
exit 1
