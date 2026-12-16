#!/usr/bin/env bash
# Prints the .cpanel.yml for the `deploy` branch (used by .github/workflows/deploy-cpanel.yml).
# cPanel → Git Version Control runs these tasks after "Deploy HEAD Commit" (or the API call in the workflow):
# copy the build into ~/ubos-app without touching .env, storage/ or logs, apply migrations, restart both Node apps.
# The web and console builds (.next) are replaced as a whole: rsync once left old prerendered pages next to a new BUILD_ID (16 Dec).
# touch restart.txt is not enough on this server (the web keeps running as a detached "next-server" process), so the app
# processes are stopped (the pattern [n]ext-server covers the website and the Platform Console); LiteSpeed starts them again on the next request. The [x] in each pattern stops pkill
# from matching the deploy shell's own command line.
# Usage: make-cpanel-yml.sh /home/<cpanel user>
set -euo pipefail
HOME_DIR="${1:?cPanel home folder, e.g. /home/cosmicco}"
HOME_DIR="${HOME_DIR%/}"
cat <<YML
---
deployment:
  tasks:
    - export DEPLOYPATH=${HOME_DIR}/ubos-app
    - export NODEBIN=\$(ls -d ${HOME_DIR}/nodevenv/ubos-app/apps/api/*/bin/node 2>/dev/null | sort -V | tail -1)
    - test -n "\$NODEBIN" || { echo "Node.js app ubos-app/apps/api not found in Setup Node.js App"; exit 1; }
    - test -f \$DEPLOYPATH/.env || { echo "\$DEPLOYPATH/.env missing, create it first (docs/DEPLOY_CPANEL.md)"; exit 1; }
    - mkdir -p \$DEPLOYPATH
    - if command -v rsync >/dev/null 2>&1; then rsync -a --delete --exclude=/.git --exclude=/.cpanel.yml --exclude=/DEPLOY_BRANCH.txt --exclude=/.env --exclude=/storage/ --exclude=stderr.log --exclude=tmp/ --exclude=/apps/api/node_modules --exclude=/web/apps/web/node_modules --exclude=/admin/apps/console/node_modules ./ \$DEPLOYPATH/; else tar --exclude=./.git --exclude=./.cpanel.yml --exclude=./DEPLOY_BRANCH.txt -cf - . | (cd \$DEPLOYPATH && tar xf -); fi
    - rm -rf \$DEPLOYPATH/web/apps/web/.next && cp -a web/apps/web/.next \$DEPLOYPATH/web/apps/web/.next
    - if [ -d admin/apps/console/.next ]; then rm -rf \$DEPLOYPATH/admin/apps/console/.next && cp -a admin/apps/console/.next \$DEPLOYPATH/admin/apps/console/.next; fi
    - cd \$DEPLOYPATH/apps/api && NODE_OPTIONS=--disable-wasm-trap-handler \$NODEBIN ../../setup-db.mjs
    - mkdir -p \$DEPLOYPATH/apps/api/tmp \$DEPLOYPATH/web/apps/web/tmp \$DEPLOYPATH/admin/apps/console/tmp
    - touch \$DEPLOYPATH/apps/api/tmp/restart.txt \$DEPLOYPATH/web/apps/web/tmp/restart.txt \$DEPLOYPATH/admin/apps/console/tmp/restart.txt
    - pkill -u ${HOME_DIR##*/} -f "[n]ext-server" || true
    - pkill -u ${HOME_DIR##*/} -f "[l]snode:\$DEPLOYPATH/apps/api" || true
YML
