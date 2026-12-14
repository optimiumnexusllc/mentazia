#!/usr/bin/env bash
# shellcheck shell=bash disable=SC2034
# Display, docker compose wrapper, root/repo checks, confirmations, locking and the .env helpers.
# Part of deploy/mentazia.sh — sourced, never run directly.

# ── Affichage ────────────────────────────────────────────────────────────────
if [[ -t 1 ]]; then
	BOLD=$'\e[1m' GREEN=$'\e[32m' YELLOW=$'\e[33m' RED=$'\e[31m' BLUE=$'\e[34m' DIM=$'\e[2m' RESET=$'\e[0m'
else
	BOLD="" GREEN="" YELLOW="" RED="" BLUE="" DIM="" RESET=""
fi
step() { printf '\n%s==> %s%s\n' "$BLUE$BOLD" "$*" "$RESET"; }
ok() { printf '%s✔ %s%s\n' "$GREEN" "$*" "$RESET"; }
info() { printf '  %s\n' "$*"; }
warn() { printf '%s⚠ %s%s\n' "$YELLOW" "$*" "$RESET" >&2; }
die() {
	printf '%s✖ %s%s\n' "$RED" "$*" "$RESET" >&2
	exit 1
}
trap 'die "Échec à la ligne $LINENO (commande : $BASH_COMMAND)"' ERR

STATE_DIR="${MENTAZIA_STATE_DIR:-/var/lib/mentazia}"
LOCK_FILE="${MENTAZIA_LOCK_FILE:-/run/lock/mentazia.lock}"
ASSUME_YES="${ASSUME_YES:-0}"
CONFIG_FILE="${CONFIG_FILE:-}"

compose() { docker compose --project-directory "$APP_DIR" -f "$COMPOSE_FILE" "$@"; }

has_fn() { declare -F "$1" >/dev/null; }

# Calls an optional function from another module (release, backup, monitor…) when it exists.
call_opt() {
	has_fn "$1" || return 127
	"$@"
}

require_root() { [[ ${MENTAZIA_TEST_EUID:-$EUID} -eq 0 ]] || die "Lancez ce script avec sudo (ou en root)."; }

require_repo() {
	[[ -f "$COMPOSE_FILE" && -f "$APP_DIR/docker/Dockerfile" ]] ||
		die "Fichiers introuvables dans $APP_DIR. Lancez le script depuis le dossier Mentazia décompressé."
}

is_interactive() { [[ "$NONINTERACTIVE" != "1" && -t 0 ]]; }

# Yes/no question. --yes answers yes; without a terminal (or with NONINTERACTIVE=1) the answer is no.
confirm() {
	local question="$1" answer
	[[ "$ASSUME_YES" == "1" ]] && return 0
	is_interactive || return 1
	read -r -p "  $question [o/N] : " answer
	[[ "$answer" =~ ^([oO]|[oO][uU][iI]|[yY]|[yY][eE][sS])$ ]]
}

# For irreversible actions: the owner types a word, or passes --yes.
confirm_word() {
	local word="$1" question="$2" answer
	[[ "$ASSUME_YES" == "1" ]] && return 0
	is_interactive || return 1
	read -r -p "  $question Tapez $word pour confirmer : " answer
	[[ "$answer" == "$word" ]]
}

# One install/update/rollback/harden at a time (the nightly backup can still run).
acquire_lock() {
	mkdir -p "$(dirname "$LOCK_FILE")"
	exec 9>"$LOCK_FILE"
	flock -n 9 || die "Une autre opération Mentazia est en cours (installation, mise à jour ou retour arrière). Réessayez dans quelques minutes."
}

json_escape() {
	local s="$1"
	s="${s//\\/\\\\}"
	s="${s//\"/\\\"}"
	s="${s//$'\n'/\\n}"
	s="${s//$'\r'/}"
	s="${s//$'\t'/ }"
	printf '%s' "$s"
}

# Appends one line to the operations history: date|action|from|to|result.
record_history() {
	mkdir -p "$STATE_DIR"
	chmod 700 "$STATE_DIR"
	printf '%s|%s|%s|%s|%s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$1" "${2:--}" "${3:--}" "${4:--}" >>"$STATE_DIR/history.log"
}

# Secrets must never travel on the command line, where any user can read them with `ps`.
reject_secret_args() {
	local arg
	for arg in "$@"; do
		case "$arg" in
		sk_live_* | sk_test_* | rk_live_* | rk_test_* | re_* | whsec_* | sk-or-* | sk-ant-* | sk-proj-* | GOCSPX-* | AIza* | \
			*KEY=* | *SECRET=* | *PASSWORD=* | *TOKEN=* | *_JSON=* | --*key=* | --*secret=* | --*password=* | --*token=*)
			die "Un secret semble passé en argument : il serait visible par tous dans « ps » et dans l'historique du shell.
  Utilisez plutôt un fichier de réponses (--config fichier, droits 600) ou l'assistant interactif."
			;;
		esac
	done
}

# ── Fichier .env ─────────────────────────────────────────────────────────────
# Values are written bare when they only hold safe characters, single-quoted otherwise, so that
# docker compose never interpolates a `$` inside a password; get_env undoes the quoting.
get_env() {
	[[ -f "$ENV_FILE" ]] || return 0
	local line
	line="$(grep -E "^$1=" "$ENV_FILE" | tail -n 1 | cut -d= -f2- || true)"
	if [[ "$line" == \'*\' && ${#line} -ge 2 ]]; then
		line="${line:1:${#line}-2}"
	fi
	printf '%s' "$line"
}

env_quote() {
	local value="$1"
	if [[ "$value" =~ ^[A-Za-z0-9_./:@+,=\<\>\ -]*$ ]]; then
		printf '%s' "$value"
	else
		printf "'%s'" "$value"
	fi
}

set_env() {
	local key="$1" value="$2" quoted
	[[ "$value" != *$'\n'* && "$value" != *$'\r'* && "$value" != *"'"* ]] ||
		die "Valeur refusée pour $key : retours à la ligne et apostrophes ne sont pas pris en charge."
	quoted="$(env_quote "$value")"
	(
		umask 077
		if grep -qE "^$key=" "$ENV_FILE" 2>/dev/null; then
			KEY="$key" VALUE="$quoted" awk 'BEGIN { k = ENVIRON["KEY"]; v = ENVIRON["VALUE"] }
				index($0, k "=") == 1 { print k "=" v; next } { print }' "$ENV_FILE" >"$ENV_FILE.tmp"
			cat "$ENV_FILE.tmp" >"$ENV_FILE" && rm -f "$ENV_FILE.tmp"
		else
			printf '%s=%s\n' "$key" "$quoted" >>"$ENV_FILE"
		fi
	)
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
