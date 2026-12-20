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
# Line and function only: the failing command itself may hold a secret.
trap 'die "Échec à la ligne $LINENO (fonction ${FUNCNAME[0]:-principale})"' ERR

STATE_DIR="${MENTAZIA_STATE_DIR:-/var/lib/mentazia}"
LOCK_FILE="${MENTAZIA_LOCK_FILE:-/run/lock/mentazia.lock}"
ASSUME_YES="${ASSUME_YES:-0}"
CONFIG_FILE="${CONFIG_FILE:-}"

# Release mode (signed images) or source mode (built here): release.sh picks the files.
compose() {
	local files=(-f "$COMPOSE_FILE")
	if declare -F release_compose_files >/dev/null; then
		mapfile -t files < <(release_compose_files)
	fi
	write_app_env || die "Impossible d'écrire $APP_DIR/.env.app (environnement des conteneurs)."
	MENTAZIA_APP_ENV_FILE=.env.app docker compose --project-directory "$APP_DIR" "${files[@]}" "$@"
}

# ── Environnement des conteneurs ─────────────────────────────────────────────
# web, worker, migrate and tools read .env.app, never .env: the host's own secrets (off-site backup
# keys, registry and GitHub tokens, raw database passwords) must not reach a container exposed to the
# Internet. Rewritten from .env before every docker compose call, so it can never lag behind.
# Prefixes kept on the host, and the few keys under them that the application does read.
APP_ENV_HOST_PREFIXES="BACKUP_ POSTGRES_ MENTAZIA_ MONITOR_ RESTIC_ AWS_"
APP_ENV_APP_KEYS="MENTAZIA_LAUNCH_DATE MONITOR_HEALTH_TOKEN"

app_env_filter() {
	HOST_PREFIXES="$APP_ENV_HOST_PREFIXES" APP_KEYS="$APP_ENV_APP_KEYS" awk '
		BEGIN { n = split(ENVIRON["HOST_PREFIXES"], prefixes, " "); split(ENVIRON["APP_KEYS"], list, " "); for (i in list) keep[list[i]] = 1 }
		/^[[:space:]]*(#|$)/ { next }
		{
			line = $0
			sub(/^[[:space:]]+/, "", line)
			sub(/^export[[:space:]]+/, "", line)
			key = line
			sub(/[[:space:]]*=.*/, "", key)
			if (!(key in keep)) for (i = 1; i <= n; i++) if (index(key, prefixes[i]) == 1) next
			print line
		}' "$1"
}

write_app_env() {
	[[ -f "$ENV_FILE" ]] || return 0
	# Read by compose itself, so that a hand-run « docker compose » also uses .env.app; a .env that
	# lacks it (scripts older than this file) falls back to the whole .env.
	[[ -n "$(get_env MENTAZIA_APP_ENV_FILE)" ]] || set_env MENTAZIA_APP_ENV_FILE .env.app || return 1
	local target="$APP_DIR/.env.app"
	(
		umask 077
		local tmp
		tmp="$(mktemp "$target.XXXXXX")" || exit 1
		if ! app_env_filter "$ENV_FILE" >"$tmp"; then
			rm -f "$tmp"
			exit 1
		fi
		chmod 600 "$tmp" && mv -f "$tmp" "$target"
	)
}

has_fn() { declare -F "$1" >/dev/null; }

# Calls an optional function from another module (release, backup, monitor…) when it exists.
call_opt() {
	has_fn "$1" || return 127
	"$@"
}

require_root() {
	[[ ${MENTAZIA_TEST_EUID:-$EUID} -eq 0 ]] || die "Lancez ce script avec sudo (ou en root)."
	check_install_ownership
}

# Root runs these files (and the nightly cron runs mentazia.sh): if another account could modify them,
# or rename a parent folder, it could make root run its own code. Prints the first unsafe path.
# Owned by root (or the test runner) and not writable by group/others, unless sticky like /tmp:
# then others cannot rename or remove what they do not own.
path_safe() {
	local path="$1" owner="$2" uid mode
	uid="$(stat -c '%u' "$path")"
	mode="$(stat -c '%a' "$path")"
	[[ "$uid" == 0 || "$uid" == "$owner" ]] || return 1
	(((8#$mode & 8#022) == 0)) && return 0
	[[ -d "$path" && -k "$path" ]]
}

unsafe_install_path() {
	local owner=0 dir="$APP_DIR"
	[[ -n "${MENTAZIA_TEST_EUID:-}" ]] && owner="$(id -u)"
	while [[ "$dir" != / ]]; do
		dir="$(dirname "$dir")"
		path_safe "$dir" "$owner" || {
			printf '%s' "$dir"
			return 0
		}
	done
	find "$APP_DIR" -path "$APP_DIR/backups" -prune -o -path "$APP_DIR/node_modules" -prune -o \( -type f -o -type d \) \
		\( ! -uid "$owner" -o -perm /022 \) -print -quit 2>/dev/null
}

check_install_ownership() {
	local bad
	bad="$(unsafe_install_path)"
	[[ -z "$bad" ]] && return 0
	warn "$bad peut être modifié par un autre compte que root : ce serait une porte d'entrée vers root."
	if [[ "${FIX_OWNERSHIP:-0}" == 1 ]] && confirm "Rendre $APP_DIR propriété de root, non modifiable par les autres comptes ?"; then
		chown -R root:root "$APP_DIR"
		chmod -R go-w "$APP_DIR"
		bad="$(unsafe_install_path)"
		[[ -z "$bad" ]] && { ok "Droits corrigés sur $APP_DIR"; return 0; }
	fi
	die "Installation refusée tant que $bad n'est pas protégé. Installez dans /opt/mentazia, ou :
  sudo chown -R root:root $APP_DIR && sudo chmod -R go-w $APP_DIR"
}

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
			local tmp
			tmp="$(mktemp "$ENV_FILE.XXXXXX")"
			KEY="$key" VALUE="$quoted" awk 'BEGIN { k = ENVIRON["KEY"]; v = ENVIRON["VALUE"] }
				index($0, k "=") == 1 { print k "=" v; next } { print }' "$ENV_FILE" >"$tmp"
			# Atomic: readers see the old file or the new one, never half of it.
			mv -f "$tmp" "$ENV_FILE"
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
