UBOS self-hosted package
========================

Needs: a Linux server (Ubuntu 22.04/24.04 or similar) with 4 GB memory or more, Docker with the compose plugin,
ports 80 and 443 open, and two DNS names pointing at the server (for example crm.yourcompany.com and
api.crm.yourcompany.com).

First install (as root):
    tar xzf ubos-selfhost-<version>.tar.gz
    cd ubos-<version>
    ./infra/selfhost/ubos.sh install

Update to a newer package:
    /opt/ubos/current/infra/selfhost/ubos.sh update /path/to/ubos-selfhost-<new version>.tar.gz

Backups:   /opt/ubos/current/infra/selfhost/ubos.sh backup     (add it to cron, e.g. every night)
Restore:   /opt/ubos/current/infra/selfhost/ubos.sh restore /opt/ubos/backups/<folder>

Full guide: docs/SELF_HOSTED.md
