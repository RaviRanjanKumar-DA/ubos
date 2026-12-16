#!/usr/bin/env bash
# UBOS release version, from the time of the current commit (UTC): YYYY.MMDD.HHMM, always increasing.
# Used by the cPanel package and the self-hosted package, so ubos.in reports the same version a package carries.
set -euo pipefail
date -u -d "@$(git log -1 --format=%ct)" +%Y.%m%d.%H%M
