#!/usr/bin/env bash
# shellcheck shell=bash disable=SC2034
# Helpers for the deploy script tests: a throw-away copy of the deployment files, test doubles first
# in PATH, and a few assertions. Sourced by each test_*.sh.
set -uo pipefail

TESTS_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(cd "$TESTS_DIR/../.." && pwd)"
FAILURES=0
CURRENT=""

# Fresh sandbox: $SANDBOX/app is APP_DIR, $SANDBOX/state the doubles' state.
setup_sandbox() {
	SANDBOX="$(mktemp -d)"
	APP="$SANDBOX/app"
	mkdir -p "$APP/docker" "$SANDBOX/state" "$SANDBOX/var"
	cp -a "$REPO_DIR/deploy" "$APP/deploy"
	rm -rf "$APP/deploy/tests"
	cp "$REPO_DIR/docker-compose.mentazia.yml" "$REPO_DIR/.env.mentazia.example" "$APP/"
	cp "$REPO_DIR/docker/Dockerfile" "$REPO_DIR/docker/compose.source.yml" "$APP/docker/"
	cat >"$SANDBOX/os-release" <<'OS'
ID=ubuntu
VERSION_ID="24.04"
PRETTY_NAME="Ubuntu 24.04 LTS"
OS
	printf 'MemTotal:       8000000 kB\nSwapTotal:      2000000 kB\n' >"$SANDBOX/meminfo"
	for svc in web worker migrate; do echo good0 >"$SANDBOX/state/img_mentazia-${svc}_latest"; done
	export PATH="$TESTS_DIR/bin:$ORIGINAL_PATH"
	export FAKE_STATE="$SANDBOX/state" FAKE_LOG="$SANDBOX/calls.log"
	export MENTAZIA_TEST_EUID=0 NONINTERACTIVE=1 MENTAZIA_STATE_DIR="$SANDBOX/var/lib" MENTAZIA_LOCK_FILE="$SANDBOX/var/lock"
	export MENTAZIA_CRON_FILE="$SANDBOX/var/cron" BACKUP_DIR="$SANDBOX/var/backups"
	export MONITOR_LOGROTATE_FILE="$SANDBOX/var/logrotate-monitor" MONITOR_LOG_FILE="$SANDBOX/var/monitor.log"
	export MENTAZIA_OS_RELEASE="$SANDBOX/os-release" MENTAZIA_PROC_MEMINFO="$SANDBOX/meminfo" MENTAZIA_ARCH=x86_64
	export HEALTH_POLL_INTERVAL=0.05 UPDATE_HEALTH_TIMEOUT=2 WEB_READY_TIMEOUT=2
	unset FAKE_BROKEN FAKE_MIGRATE_RC FAKE_UNREACHABLE FAKE_DNS FAKE_LISTENERS FAKE_NTP FAKE_REMOTE_DATE FAKE_IP6 FAKE_DF_KB
	: >"$FAKE_LOG"
}
ORIGINAL_PATH="${ORIGINAL_PATH:-$PATH}"
export ORIGINAL_PATH

teardown_sandbox() {
	[[ -n "${SANDBOX:-}" && -d "$SANDBOX" ]] && rm -rf "$SANDBOX"
	return 0
}

mentazia() { bash "$APP/deploy/mentazia.sh" "$@" </dev/null; }

# Writes a minimal valid .env so commands that need an installed app can run.
write_env() {
	cat >"$APP/.env" <<'ENV'
DOMAIN=example.org
ACME_EMAIL=ops@example.org
POSTGRES_PASSWORD=abc
DEPLOYMENT_MODE=cloud
ENV
	chmod 600 "$APP/.env"
}

# A web container already running the current images.
start_web() { mentazia_compose_up_once; }
mentazia_compose_up_once() { FAKE_STATE="$FAKE_STATE" docker compose --project-directory "$APP" -f x up -d --remove-orphans >/dev/null; }

test_case() {
	teardown_sandbox
	CURRENT="$1"
	setup_sandbox
}

pass() { printf '  ok   %s\n' "$CURRENT"; }
fail() {
	printf '  FAIL %s : %s\n' "$CURRENT" "$*"
	FAILURES=$((FAILURES + 1))
}

assert_eq() { [[ "$1" == "$2" ]] || { fail "${3:-valeur} : attendu « $2 », obtenu « $1 »"; return 1; }; }
assert_contains() { grep -qF -- "$2" <<<"$1" || { fail "${3:-sortie} ne contient pas « $2 »"; return 1; }; }
assert_not_contains() { ! grep -qF -- "$2" <<<"$1" || { fail "${3:-sortie} contient « $2 »"; return 1; }; }
assert_file_contains() { grep -qF -- "$2" "$1" 2>/dev/null || { fail "$1 ne contient pas « $2 »"; return 1; }; }
assert_rc() { [[ "$1" == "$2" ]] || { fail "code de retour $1, attendu $2"; return 1; }; }

finish() {
	teardown_sandbox
	exit $((FAILURES > 0))
}
