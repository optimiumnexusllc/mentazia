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

echo "== Valeurs manquantes refusées"
if config $'DOMAIN=example.com\nACME_EMAIL=ops@example.com\n' -f docker-compose.mentazia.yml >/dev/null 2>&1; then
	echo "  ✖ POSTGRES_PASSWORD manquant accepté"
	failed=1
else
	echo "✔ POSTGRES_PASSWORD obligatoire"
fi
exit "$failed"
