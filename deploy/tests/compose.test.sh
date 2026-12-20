#!/usr/bin/env bash
# Offline checks of docker-compose.mentazia.yml (docker compose config, no
# registry, no container) in source mode and in release mode:
#   bash deploy/tests/compose.test.sh
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
mkdir -p "$WORK/docker" "$WORK/deploy"
cp "$ROOT/docker-compose.mentazia.yml" "$WORK/"
cp "$ROOT/docker/compose.source.yml" "$WORK/docker/"
cp "$ROOT/deploy/Caddyfile" "$WORK/deploy/"
BASE_ENV=$'DOMAIN=example.com\nACME_EMAIL=ops@example.com\nPOSTGRES_PASSWORD=ownerpw\nPOSTGRES_APP_PASSWORD=apppw\n'
DIGEST="sha256:$(printf '1%.0s' {1..64})"

config() {
	local env="$1"
	shift
	printf '%s' "$env" >"$WORK/.env"
	(cd "$WORK" && docker compose --profile tools "$@" config --format json)
}

check() {
	MODE="$1" python3 -c '
import json, os, sys
mode = os.environ["MODE"]
c = json.load(sys.stdin)
s = c["services"]
errors = []
def need(cond, msg):
    if not cond:
        errors.append(msg)
need(not s["postgres"].get("ports"), "postgres must not publish a port")
need(list(s["postgres"]["networks"]) == ["db"], "postgres must only be on the db network")
need(c["networks"]["db"].get("internal") is True, "the db network must be internal")
need(set(s["caddy"]["networks"]) == {"edge"}, "caddy must only reach web")
need(not any(s[n].get("ports") for n in s if n != "caddy"), "only caddy publishes ports")
for name, svc in s.items():
    need("no-new-privileges:true" in svc.get("security_opt", []), f"{name}: no-new-privileges")
    need(svc.get("cap_drop") == ["ALL"], f"{name}: cap_drop ALL")
    need(svc.get("mem_limit"), f"{name}: memory limit")
    need(svc.get("logging", {}).get("options", {}).get("max-size"), f"{name}: bounded logs")
for name in ("postgres", "web", "worker", "migrate", "caddy"):
    need(str(s[name].get("read_only")).lower() == "true", f"{name}: read-only root filesystem")
need(s["web"]["environment"]["DATABASE_URL"].startswith("postgres://mentazia_app:apppw@"), "web uses the app role")
need(s["worker"]["environment"]["DATABASE_URL"].startswith("postgres://mentazia_app:"), "worker uses the app role")
need(s["migrate"]["environment"]["DATABASE_URL"].startswith("postgres://mentazia:ownerpw@"), "migrate uses the owner")
need(s["web"]["environment"].get("POSTGRES_PASSWORD") == "", "web must not receive the owner password")
for name in ("web", "worker", "migrate", "tools"):
    need(s[name].get("pull_policy") == "never", f"{name}: compose must never pull app images itself")
    if mode == "source":
        need(s[name].get("build", {}).get("target") == name, f"{name}: built from source")
        need(s[name]["image"] == f"mentazia-{name}:latest", f"{name}: local image name")
    else:
        need("build" not in s[name], f"{name}: no build in release mode")
        need(s[name]["image"].startswith(f"ghcr.io/acme/mentazia-{name}:1.4.0"), f"{name}: release image")
if mode == "release":
    need(s["web"]["image"].endswith("@" + os.environ["DIGEST"]), "web pinned to its verified digest")
if errors:
    print("\n".join("  ✖ " + e for e in errors))
    sys.exit(1)
'
}

failed=0
echo "== Mode source"
if config "$BASE_ENV" -f docker-compose.mentazia.yml -f docker/compose.source.yml | DIGEST="$DIGEST" check source; then echo "✔ source"; else failed=1; fi

echo "== Mode version publiée"
RELEASE_ENV="${BASE_ENV}MENTAZIA_VERSION=1.4.0
MENTAZIA_IMAGE_REPO=ghcr.io/acme
MENTAZIA_WEB_DIGEST=$DIGEST
"
if config "$RELEASE_ENV" -f docker-compose.mentazia.yml | DIGEST="$DIGEST" check release; then echo "✔ version publiée"; else failed=1; fi

echo "== Ancien .env sans POSTGRES_APP_PASSWORD : l'application garde le rôle propriétaire"
if config $'DOMAIN=example.com\nACME_EMAIL=ops@example.com\nPOSTGRES_PASSWORD=ownerpw\n' -f docker-compose.mentazia.yml |
	python3 -c 'import json,sys; u=json.load(sys.stdin)["services"]["web"]["environment"]["DATABASE_URL"]; sys.exit(0 if u.startswith("postgres://mentazia:ownerpw@") else 1)'; then
	echo "✔ compatibilité"
else
	echo "  ✖ DATABASE_URL inattendu"
	failed=1
fi

echo "== Secrets de l'hôte absents des conteneurs applicatifs (.env.app)"
SECRETS_ENV="${BASE_ENV}BACKUP_S3_ACCESS_KEY_ID=AKIDHOSTONLY
BACKUP_S3_SECRET_ACCESS_KEY=s3-host-only
BACKUP_RESTIC_REPOSITORY=s3:https://s3.example.com/bucket
MENTAZIA_REGISTRY_TOKEN=ghp_registryhostonly
MENTAZIA_GITHUB_TOKEN=ghp_githubhostonly
MONITOR_PING_URL=https://ping.example.com/hostonly
export RESTIC_PASSWORD=restic-host-only
RESEND_API_KEY=re_appvalue
MONITOR_HEALTH_TOKEN=apphealthtoken
MENTAZIA_LAUNCH_DATE=2026-01-15
BETTER_AUTH_SECRET='a\$b'
  BACKUP_S3_SECRET_ACCESS_KEY=indented-host-only
  OPENROUTER_API_KEY=sk-or-indented
"
# Hand edits (nano, « mentazia.sh config ») can leave indented keys: they must be filtered the same way.
SECRETS_ENV+=$'\texport RESTIC_REPOSITORY=s3:https://tabbed-host-only\n'
printf '%s' "$SECRETS_ENV" >"$WORK/.env"
# APP_DIR and ENV_FILE are read by common.sh.
# shellcheck disable=SC2034
(
	APP_DIR="$WORK" ENV_FILE="$WORK/.env"
	# shellcheck source=/dev/null
	. "$ROOT/deploy/lib/common.sh"
	write_app_env
)
if [[ "$(stat -c %a "$WORK/.env.app")" != 600 ]]; then
	echo "  ✖ .env.app doit être en 600"
	failed=1
fi
# shellcheck disable=SC2016 # Python code
if (cd "$WORK" && MENTAZIA_APP_ENV_FILE=.env.app docker compose --profile tools -f docker-compose.mentazia.yml config --format json) | python3 -c '
import json, sys
s = json.load(sys.stdin)["services"]
errors = []
for name in ("web", "worker", "migrate", "tools"):
    env = s[name]["environment"]
    for key, value in env.items():
        if "hostonly" in str(value).lower() or "host-only" in str(value) or key.startswith(("BACKUP_", "MENTAZIA_REGISTRY", "MENTAZIA_GITHUB", "RESTIC_")):
            errors.append(f"{name}: {key} must stay on the host")
    if name != "migrate":
        for key, value in {"RESEND_API_KEY": "re_appvalue", "MONITOR_HEALTH_TOKEN": "apphealthtoken", "MENTAZIA_LAUNCH_DATE": "2026-01-15", "BETTER_AUTH_SECRET": "a$b", "OPENROUTER_API_KEY": "sk-or-indented"}.items():
            # config escapes a literal "$" as "$$".
            if str(env.get(key)).replace("$$", "$") != value:
                errors.append(f"{name}: {key} = {env.get(key)!r}, expected {value!r}")
if errors:
    print("\n".join("  ✖ " + e for e in errors))
    sys.exit(1)
'; then
	echo "✔ identifiants hors site, registre et GitHub réservés à l'hôte"
else
	failed=1
fi
if grep -q '^MENTAZIA_APP_ENV_FILE=.env.app$' "$WORK/.env"; then echo "✔ .env désigne .env.app pour docker compose lancé à la main"; else
	echo "  ✖ MENTAZIA_APP_ENV_FILE absent du .env"
	failed=1
fi

echo "== Valeurs manquantes refusées"
if config $'DOMAIN=example.com\nACME_EMAIL=ops@example.com\n' -f docker-compose.mentazia.yml >/dev/null 2>&1; then
	echo "  ✖ POSTGRES_PASSWORD manquant accepté"
	failed=1
else
	echo "✔ POSTGRES_PASSWORD obligatoire"
fi
exit "$failed"
