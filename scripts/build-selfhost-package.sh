#!/usr/bin/env bash
# Builds the self-hosted package (slice 7.7): the source UBOS needs plus infra/selfhost, as one .tar.gz that the
# customer's server builds and runs with infra/selfhost/ubos.sh. Output: dist-selfhost/ubos-selfhost-<version>.tar.gz
# Usage: bash scripts/build-selfhost-package.sh      (from the repository root, on a clean commit)
set -euo pipefail
cd "$(dirname "$0")/.."
V=$(bash scripts/release-version.sh)
OUT=dist-selfhost; NAME="ubos-$V"
rm -rf "$OUT" && mkdir -p "$OUT/$NAME"
git archive --format=tar HEAD package.json yarn.lock .yarnrc.yml tsconfig.base.json packages apps/api apps/web apps/console apps/extension \
  scripts/build-extension.mjs infra/selfhost docs/SELF_HOSTED.md | tar -x -C "$OUT/$NAME"
echo "$V" > "$OUT/$NAME/VERSION"
cp infra/selfhost/README.txt "$OUT/$NAME/README.txt"
tar -czf "$OUT/ubos-selfhost-$V.tar.gz" -C "$OUT" "$NAME"
rm -rf "$OUT/$NAME"
sha256sum "$OUT/ubos-selfhost-$V.tar.gz" | tee "$OUT/ubos-selfhost-$V.tar.gz.sha256"
