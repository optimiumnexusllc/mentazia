#!/usr/bin/env bash
# shellcheck shell=bash disable=SC2034
# Display, docker compose wrapper, root/repo checks and the .env helpers.
# Part of deploy/mentazia.sh — sourced, never run directly.

# ── Affichage ────────────────────────────────────────────────────────────────
if [[ -t 1 ]]; then
	BOLD=$'\e[1m' GREEN=$'\e[32m' YELLOW=$'\e[33m' RED=$'\e[31m' BLUE=$'\e[34m' RESET=$'\e[0m'
else
	BOLD="" GREEN="" YELLOW="" RED="" BLUE="" RESET=""
fi
step() { printf '\n%s==> %s%s\n' "$BLUE$BOLD" "$*" "$RESET"; }
ok() { printf '%s✔ %s%s\n' "$GREEN" "$*" "$RESET"; }
warn() { printf '%s⚠ %s%s\n' "$YELLOW" "$*" "$RESET" >&2; }
die() {
	printf '%s✖ %s%s\n' "$RED" "$*" "$RESET" >&2
	exit 1
}
trap 'die "Échec à la ligne $LINENO (commande : $BASH_COMMAND)"' ERR

# Release mode (signed images) or source mode (built here): release.sh picks the files.
compose() {
	local files=(-f "$COMPOSE_FILE")
	if declare -F release_compose_files >/dev/null; then
		mapfile -t files < <(release_compose_files)
	fi
	docker compose --project-directory "$APP_DIR" "${files[@]}" "$@"
}

require_root() { [[ $EUID -eq 0 ]] || die "Lancez ce script avec sudo (ou en root)."; }

require_repo() {
	[[ -f "$COMPOSE_FILE" && -f "$APP_DIR/docker/Dockerfile" ]] ||
		die "Fichiers introuvables dans $APP_DIR. Lancez le script depuis le dossier Mentazia décompressé."
}

# ── Fichier .env ─────────────────────────────────────────────────────────────
get_env() {
	[[ -f "$ENV_FILE" ]] || return 0
	grep -E "^$1=" "$ENV_FILE" | tail -n 1 | cut -d= -f2- || true
}

set_env() {
	local key="$1" value="$2"
	if grep -qE "^$key=" "$ENV_FILE"; then
		KEY="$key" VALUE="$value" awk 'BEGIN { k = ENVIRON["KEY"]; v = ENVIRON["VALUE"] }
			index($0, k "=") == 1 { print k "=" v; next } { print }' "$ENV_FILE" >"$ENV_FILE.tmp"
		cat "$ENV_FILE.tmp" >"$ENV_FILE" && rm -f "$ENV_FILE.tmp"
	else
		printf '%s=%s\n' "$key" "$value" >>"$ENV_FILE"
	fi
}

# Asks for a value unless it is already in the environment or the .env file.
ask() {
	local key="$1" prompt="$2" default="${3:-}" secret="${4:-0}" current value
	current="${!key:-$(get_env "$key")}"
	if [[ -n "$current" ]]; then
		set_env "$key" "$current"
		return
	fi
	if [[ "$NONINTERACTIVE" == "1" ]]; then
		set_env "$key" "$default"
		return
	fi
	if [[ "$secret" == "1" ]]; then
		read -r -s -p "  $prompt${default:+ [$default]} : " value
		echo
	else
		read -r -p "  $prompt${default:+ [$default]} : " value
	fi
	set_env "$key" "${value:-$default}"
}

ensure_secret() {
	local key="$1" kind="$2"
	[[ -n "$(get_env "$key")" ]] && return
	if [[ "$kind" == "base64" ]]; then
		set_env "$key" "$(openssl rand -base64 32)"
	else
		set_env "$key" "$(openssl rand -hex 32)"
	fi
}
