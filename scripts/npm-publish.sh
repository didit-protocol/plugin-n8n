#!/usr/bin/env bash
# Publishes the package in the current directory to npm. Run by .github/workflows/publish.yml.
#
# A prerelease (for example 0.2.0-beta.1) goes to the "next" dist-tag: npm 11 refuses to publish one
# without an explicit tag, and it must not become the version that n8n installs by default.
# A stable version keeps npm's default dist-tag, "latest".
set -euo pipefail

version="$(node -p "require('./package.json').version")"
args=(--provenance --access public)

# Build metadata (after "+") may contain a hyphen but does not make a version a prerelease.
if [[ "${version%%+*}" == *-* ]]; then
  args+=(--tag next)
fi

npm publish "${args[@]}"
