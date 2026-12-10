#!/usr/bin/env bash
# Prints the .cpanel.yml for the `deploy` branch (used by .github/workflows/deploy-cpanel.yml).
# cPanel → Git Version Control runs these tasks after "Deploy HEAD Commit" (or the API call in the workflow):
# copy the build into ~/ubos-app without touching .env, storage/ or logs, apply migrations, restart both Node apps.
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
    - if command -v rsync >/dev/null 2>&1; then rsync -a --delete --exclude=/.git --exclude=/.cpanel.yml --exclude=/DEPLOY_BRANCH.txt --exclude=/.env --exclude=/storage/ --exclude=stderr.log --exclude=tmp/ --exclude=/apps/api/node_modules --exclude=/web/apps/web/node_modules ./ \$DEPLOYPATH/; else tar --exclude=./.git --exclude=./.cpanel.yml --exclude=./DEPLOY_BRANCH.txt -cf - . | (cd \$DEPLOYPATH && tar xf -); fi
    - cd \$DEPLOYPATH/apps/api && NODE_OPTIONS=--disable-wasm-trap-handler \$NODEBIN ../../setup-db.mjs
    - mkdir -p \$DEPLOYPATH/apps/api/tmp \$DEPLOYPATH/web/apps/web/tmp
    - touch \$DEPLOYPATH/apps/api/tmp/restart.txt \$DEPLOYPATH/web/apps/web/tmp/restart.txt
YML
