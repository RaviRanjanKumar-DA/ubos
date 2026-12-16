#!/usr/bin/env bash
# UBOS self-hosted control script (slice 7.7). Needs Docker with the compose plugin, run as root (or a docker user).
#
#   ./ubos.sh install                 first install from this unpacked package (asks for domains, makes secrets)
#   ./ubos.sh update <package.tar.gz> back up, build the new version, migrate, switch; rolls back if it does not start
#   ./ubos.sh backup                  database + uploaded files into $UBOS_HOME/backups
#   ./ubos.sh restore <backup-dir>    put a backup back (stops the app while it runs)
#   ./ubos.sh status | logs [service] | stop | start
#
# Layout: $UBOS_HOME (default /opt/ubos) holds .env, releases/<version>/, current -> releases/<version>, backups/.
set -euo pipefail
UBOS_HOME=${UBOS_HOME:-/opt/ubos}
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
ENV="$UBOS_HOME/.env"
say() { printf '\033[1m%s\033[0m\n' "$*"; }
die() { printf 'Error: %s\n' "$*" >&2; exit 1; }
need() { command -v "$1" >/dev/null || die "$1 is not installed"; }
envval() { grep -E "^$1=" "$ENV" | tail -1 | cut -d= -f2- | sed -e 's/^"//' -e 's/"$//'; }
setenv() { # setenv KEY VALUE (replaces or appends; value written as-is)
  if grep -qE "^$1=" "$ENV"; then local tmp; tmp=$(mktemp); awk -v k="$1" -v v="$2" 'BEGIN{FS=OFS="="} $1==k{print k "=" v; next} {print}' "$ENV" > "$tmp" && cat "$tmp" > "$ENV" && rm "$tmp"; else echo "$1=$2" >> "$ENV"; fi
}
compose() { local rel; rel=$(readlink -f "$UBOS_HOME/current"); docker compose -p ubos -f "$rel/infra/selfhost/docker-compose.yml" --env-file "$ENV" "$@"; }
version_of() { cat "$1/VERSION" 2>/dev/null || die "No VERSION file in $1"; }

build() { # build <release dir>
  local rel=$1 v; v=$(version_of "$rel")
  if [ "${UBOS_REBUILD:-0}" != 1 ] && docker image inspect "ubos:$v" >/dev/null 2>&1; then say "Image ubos:$v already built."; return 0; fi
  say "Building UBOS $v (takes several minutes, needs about 4 GB of memory)…"
  docker build -f "$rel/infra/selfhost/Dockerfile" -t "ubos:$v" \
    --build-arg "APP_VERSION=$v" --build-arg "NEXT_PUBLIC_API_URL=https://$(envval API_DOMAIN)" --build-arg "NEXT_PUBLIC_SITE_URL=https://$(envval APP_DOMAIN)" "$rel"
}

healthy() { # waits for the API and web to answer
  for _ in $(seq 1 60); do
    if compose ps --format '{{.Service}} {{.Health}} {{.State}}' 2>/dev/null | awk '$1=="api" && $2=="healthy"{a=1} $1=="web" && $3=="running"{w=1} END{exit !(a&&w)}'; then return 0; fi
    sleep 5
  done
  return 1
}

link_release() { # link_release <release dir>
  ln -sf "$ENV" "$1/infra/selfhost/.env"
  ln -sfn "$1" "$UBOS_HOME/current.new" && mv -T "$UBOS_HOME/current.new" "$UBOS_HOME/current"
}

cmd_install() {
  need docker; need openssl; docker compose version >/dev/null 2>&1 || die "the docker compose plugin is missing"
  local src; src=$(cd "$HERE/../.." && pwd); local v; v=$(version_of "$src")
  mkdir -p "$UBOS_HOME/releases" "$UBOS_HOME/backups"; chmod 700 "$UBOS_HOME"
  [ -e "$UBOS_HOME/current" ] && die "UBOS is already installed in $UBOS_HOME. Use: ./ubos.sh update <package>"
  if [ ! -f "$ENV" ]; then
    cp "$HERE/env.example" "$ENV"; chmod 600 "$ENV"
    read -rp "Web address people will open (e.g. crm.yourcompany.com): " app
    read -rp "API address [api.$app]: " api; api=${api:-api.$app}
    read -rp "Email for HTTPS certificate notices: " acme
    read -rp "Platform Owner sign-in email: " owner
    read -rp "Licence (UBOS_LICENCE, can be added later): " lic
    read -rp "Licence public key (LICENCE_PUBLIC_KEY): " pub
    setenv APP_DOMAIN "$app"; setenv API_DOMAIN "$api"; setenv ACME_EMAIL "$acme"; setenv SEED_OWNER_EMAIL "$owner"
    setenv UBOS_LICENCE "$lic"; setenv LICENCE_PUBLIC_KEY "$pub"
    for k in POSTGRES_PASSWORD APP_DB_PASSWORD PLATFORM_DB_PASSWORD; do setenv "$k" "$(openssl rand -hex 24)"; done
    setenv JWT_ACCESS_SECRET "$(openssl rand -hex 48)"; setenv JWT_PLATFORM_SECRET "$(openssl rand -hex 48)"
    setenv ENCRYPTION_KEY "$(openssl rand -hex 32)"; setenv SEED_PASSWORD "Ub$(openssl rand -hex 10)9"
    say "Settings saved in $ENV (mode 600). Keep a copy of it somewhere safe."
  fi
  local rel="$UBOS_HOME/releases/$v"
  rm -rf "$rel"; mkdir -p "$rel"; cp -a "$src/." "$rel/"
  setenv APP_VERSION "$v"
  build "$rel"
  link_release "$rel"
  compose up -d
  healthy || die "UBOS did not start. See: ./ubos.sh logs"
  say "UBOS $v is running at https://$(envval APP_DOMAIN)"
  say "Platform Console: https://$(envval APP_DOMAIN)/console  sign in as $(envval SEED_OWNER_EMAIL) with password: $(envval SEED_PASSWORD)"
  say "Change that password and turn on two-step sign-in right away."
}

cmd_backup() {
  local dir; dir="$UBOS_HOME/backups/$(date +%Y%m%d-%H%M%S)-$(envval APP_VERSION)"
  mkdir -p "$dir"; chmod 700 "$dir"
  say "Backing up to $dir"
  compose exec -T postgres pg_dump -U ubos -d ubos -Fc > "$dir/db.dump"
  docker run --rm -v ubos_storage:/data/storage:ro -v "$dir":/backup alpine tar czf /backup/storage.tgz -C /data storage
  cp "$ENV" "$dir/env"; chmod 600 "$dir/env"
  echo "$dir"
}

cmd_restore() {
  local dir=${1:-}; [ -f "$dir/db.dump" ] || die "Give a backup folder that has db.dump"
  say "Restoring $dir (the app stops meanwhile)"
  compose stop api web
  compose exec -T postgres pg_restore -U ubos -d ubos --clean --if-exists --no-owner < "$dir/db.dump"
  [ -f "$dir/storage.tgz" ] && docker run --rm -v ubos_storage:/data/storage -v "$dir":/backup alpine sh -c 'rm -rf /data/storage/* && tar xzf /backup/storage.tgz -C /data'
  compose up -d
  healthy && say "Restored." || die "Restored, but UBOS did not come back. See: ./ubos.sh logs"
}

cmd_update() {
  local pkg=${1:-}; [ -f "$pkg" ] || die "Give the new package file: ./ubos.sh update ubos-selfhost-<version>.tar.gz"
  local tmp; tmp=$(mktemp -d); tar xzf "$pkg" -C "$tmp"
  local src; src=$(find "$tmp" -maxdepth 2 -name VERSION -printf '%h\n' | head -1); [ -n "$src" ] || die "Not a UBOS package"
  local v old; v=$(version_of "$src"); old=$(envval APP_VERSION)
  [ "$v" = "$old" ] && die "UBOS $v is already installed"
  local prev; prev=$(readlink -f "$UBOS_HOME/current")
  local rel="$UBOS_HOME/releases/$v"; rm -rf "$rel"; mkdir -p "$rel"; cp -a "$src/." "$rel/"; rm -rf "$tmp"
  build "$rel"
  local bk; bk=$(cmd_backup | tail -1)
  link_release "$rel"; setenv APP_VERSION "$v"
  say "Starting UBOS $v (migrations run first)…"
  if compose up -d --remove-orphans && healthy; then
    say "Updated $old → $v. Backup kept in $bk"
    docker image prune -f >/dev/null || true
    return 0
  fi
  say "UBOS $v did not start: going back to $old and the backup taken just before."
  compose logs --tail 80 setup api || true
  link_release "$prev"; setenv APP_VERSION "$old"
  compose up -d --remove-orphans
  cmd_restore "$bk"
  die "Update failed and was rolled back. Send the log above to your UBOS provider."
}

case "${1:-}" in
  install) cmd_install ;;
  update) cmd_update "${2:-}" ;;
  backup) cmd_backup ;;
  restore) cmd_restore "${2:-}" ;;
  status) compose ps; echo "Version: $(envval APP_VERSION)" ;;
  logs) compose logs --tail 200 -f "${@:2}" ;;
  stop) compose stop ;;
  start) compose up -d ;;
  *) sed -n '2,10p' "$0"; exit 1 ;;
esac
