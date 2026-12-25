#!/usr/bin/env bash
# Tests npm-publish.sh with a stand-in for npm that prints its arguments and publishes nothing.
# A shell script and not a vitest file, because n8n's lint rules forbid starting processes from TypeScript.
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
dir="$(mktemp -d)"
trap 'rm -rf "$dir"' EXIT
mkdir "$dir/bin"
printf '#!/bin/sh\necho "$@"\nexit "${NPM_EXIT:-0}"\n' > "$dir/bin/npm"
chmod +x "$dir/bin/npm"
export PATH="$dir/bin:$PATH"
cd "$dir"

failed=0
check() { # description, expected, actual
  if [ "$2" = "$3" ]; then
    echo "ok: $1"
  else
    echo "FAILED: $1: expected '$2', got '$3'"
    failed=1
  fi
}

publish() { # version
  printf '{"name":"example","version":"%s"}\n' "$1" > package.json
  "$root/scripts/npm-publish.sh"
}

stable='publish --provenance --access public'
for version in 0.2.0-beta.1 1.0.0-0 1.0.0-rc.1+build.5; do
  check "prerelease $version goes to next" "$stable --tag next" "$(publish "$version")"
done
for version in 0.2.0 1.0.0+build-5; do
  check "stable $version keeps the default dist-tag" "$stable" "$(publish "$version")"
done

status=0
NPM_EXIT=7 publish 0.2.0 > /dev/null || status=$?
check "an npm failure fails the publish" 7 "$status"

# The workflow must publish through the script, and only through it.
commands="$(grep -vE '^[[:space:]]*#' "$root/.github/workflows/publish.yml")"
check "publish.yml runs the script once" 1 "$(grep -c 'run: ./scripts/npm-publish.sh$' <<< "$commands" || true)"
check "publish.yml never calls npm publish itself" 0 "$(grep -cw 'npm publish' <<< "$commands" || true)"

exit "$failed"
