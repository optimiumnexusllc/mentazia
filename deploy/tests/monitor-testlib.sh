#!/usr/bin/env bash
# shellcheck disable=SC2034,SC2317,SC2329
# Shared setup for monitor.test.sh and golive.test.sh: a fake server (containers, database answers,
# HTTP routes, certificates, DNS, disks) driven by files, with docker, curl, openssl, dig and df
# replaced by the doubles in monitor-fakes/ at the head of PATH.

TESTS_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(cd "$TESTS_DIR/../.." && pwd)"
REAL_OPENSSL="$(command -v openssl)"
export REAL_OPENSSL

PASSED=0
FAILED=0
FAILURES=()

SECRET_RESEND="re_test_SECRET_resend_0123456789"
SECRET_STRIPE="rk_live_SECRET_stripe_0123456789"
SECRET_DB="SECRETpostgrespassword0123456789"
SECRET_AUTH="SECRETbetterauth0123456789abcdef"

fake_server() {
	WORK="$(mktemp -d)"
	export FAKE_DIR="$WORK/fake"
	mkdir -p "$FAKE_DIR"/{containers,sql,http,certs,dns,tools} "$WORK/app/docker" "$WORK/state" "$WORK/backups" "$WORK/proc" \
		"$WORK/app/packages/lib/src/db/migrations/meta"
	touch "$WORK/app/docker-compose.mentazia.yml" "$WORK/app/docker/Dockerfile"
	cat >"$WORK/app/packages/lib/src/db/migrations/meta/_journal.json" <<'EOF'
{ "entries": [
  { "idx": 0, "when": 1700000000000, "tag": "0000_init" },
  { "idx": 1, "when": 1700000001000, "tag": "0001_next" }
] }
EOF
	cat >"$WORK/app/.env" <<EOF
DOMAIN=example.test
POSTGRES_PASSWORD=$SECRET_DB
BETTER_AUTH_SECRET=$SECRET_AUTH
ELMO_ENCRYPTION_KEY=SECRETencryptionkey
CLORO_API_KEY=SECRETcloro
OPENROUTER_API_KEY=SECRETopenrouter
STRIPE_SECRET_KEY=$SECRET_STRIPE
RESEND_API_KEY=$SECRET_RESEND
RESEND_FROM_EMAIL=Mentazia <notifications@mail.example.test>
GOOGLE_CLIENT_ID=client-id
GOOGLE_CLIENT_SECRET=SECRETgoogle
OPERATOR_ALERT_EMAIL=ops@example.test
MONITOR_PING_URL=https://hc-ping.com/abc
INDEXNOW_KEY=0123456789abcdef
EOF
	chmod 600 "$WORK/app/.env"
	healthy_server
}

# Everything fine: four running containers, a successful migration, a busy worker, valid certificates.
healthy_server() {
	local service
	for service in postgres web worker caddy; do
		echo "running|$([[ $service == web || $service == postgres ]] && echo healthy || echo none)|0|0|2026-12-01T10:00:00Z" >"$FAKE_DIR/containers/$service"
	done
	echo "exited|none|0|0|2026-12-01T09:59:00Z" >"$FAKE_DIR/containers/migrate"
	echo ok >"$FAKE_DIR/sql/db"
	echo 1700000001000 >"$FAKE_DIR/sql/migrations_last"
	echo 2 >"$FAKE_DIR/sql/migrations_applied"
	echo 120 >"$FAKE_DIR/sql/worker_idle"
	echo off >"$FAKE_DIR/sql/maintenance"
	echo '{"status":"ok","version":"1.0.0","missingConfig":[]}' >"$FAKE_DIR/app_health"
	route "https://app.example.test/api/health" 200 '{"status":"ok"}'
	route "https://api.resend.com/emails" 200 '{"id":"email-1"}'
	route "https://hc-ping.com/abc" 200 OK
	route "https://hc-ping.com/abc/fail" 200 OK
	route "https://hc-ping.com/abc/log" 200 OK
	set_cert app.example.test 60
	set_cert www.example.test 60
	set_cert example.test 60
	echo "/dev/vda1 41152736 18000000 23000000 45% /" >"$FAKE_DIR/df"
	echo "/dev/vda1 2560000 100000 2460000 4% /" >"$FAKE_DIR/df_i"
	printf 'MemTotal:       4000000 kB\nMemAvailable:   2000000 kB\n' >"$WORK/proc/meminfo"
	echo "0.30 0.40 0.50 1/200 1234" >"$WORK/proc/loadavg"
	echo yes >"$FAKE_DIR/ntp"
	touch -d '-2 hours' "$WORK/backups/mentazia-20261214-031700.dump"
	# What deploy/lib/backup.sh records after a successful backup (read by backup_latest_ok).
	mkdir -p "$WORK/backups/state"
	echo "$(date -u -d '-2 hours' +%Y-%m-%dT%H:%M:%SZ) 20261214-031700" >"$WORK/backups/state/last-ok"
}

# route <url> <code> [body] [headers (one per line)] [redirect]
route() {
	local key
	key="$(printf '%s' "$1" | sed 's/[^A-Za-z0-9]/_/g')"
	echo "$2" >"$FAKE_DIR/http/$key.code"
	printf '%s' "${3:-}" >"$FAKE_DIR/http/$key.body"
	printf '%s' "${4:-}" >"$FAKE_DIR/http/$key.headers"
	printf '%s' "${5:-}" >"$FAKE_DIR/http/$key.redirect"
}

unroute() { rm -f "$FAKE_DIR/http/$(printf '%s' "$1" | sed 's/[^A-Za-z0-9]/_/g')".*; }

set_cert() { date -u -d "+$2 days" '+%b %e %H:%M:%S %Y GMT' >"$FAKE_DIR/certs/$1"; }

# Sources the deployment modules into the current (sub)shell, as deploy/mentazia.sh does.
load_modules() {
	APP_DIR="$WORK/app"
	ENV_FILE="$APP_DIR/.env"
	ENV_TEMPLATE="$APP_DIR/.env.mentazia.example"
	COMPOSE_FILE="$APP_DIR/docker-compose.mentazia.yml"
	BACKUP_DIR="$WORK/backups"
	BACKUP_KEEP_DAYS=14
	CRON_FILE="$WORK/cron-mentazia"
	NONINTERACTIVE=1
	MENTAZIA_STATE_DIR="$WORK/state"
	MONITOR_PUBLIC_DIR="$WORK/state/public"
	STATE_DIR="$WORK/state"
	MONITOR_LOGROTATE_FILE="$WORK/logrotate-monitor"
	MONITOR_LOG_FILE="$WORK/monitor.log"
	MONITOR_PROC_DIR="$WORK/proc"
	PATH="$TESTS_DIR/monitor-fakes:$PATH"
	local module
	for module in common env host preflight app backup admin release monitor golive; do
		# shellcheck source=/dev/null
		. "$REPO_DIR/deploy/lib/$module.sh"
	done
	require_root() { :; }
}

resend_calls() { grep -c 'https://api.resend.com/emails' "$FAKE_DIR/curl.log" 2>/dev/null || true; }

# ── Assertions ───────────────────────────────────────────────────────────────
pass() { PASSED=$((PASSED + 1)); }
fail() {
	FAILED=$((FAILED + 1))
	FAILURES+=("$CURRENT_TEST: $*")
	printf '    ✖ %s\n' "$*"
}
run_test() {
	CURRENT_TEST="$1"
	printf '  • %s\n' "$1"
	local before=$FAILED
	fake_server
	# Each test runs in a subshell with the script's own options and ERR trap, like production.
	if ! (set -Eeuo pipefail && load_modules && "$1") >"$WORK/output.log" 2>&1; then
		fail "le test s'est arrêté en erreur : $(tail -n 5 "$WORK/output.log")"
	fi
	if [[ -f "$WORK/assertions" ]]; then
		while IFS= read -r line; do fail "$line"; done <"$WORK/assertions"
	fi
	PASSED=$((PASSED + $(cat "$WORK/passed" 2>/dev/null || echo 0)))
	((FAILED == before)) || sed 's/^/      | /' "$WORK/output.log" | tail -n 20
	rm -rf "$WORK"
}

# Inside a test (a subshell), assertions are written to files the parent reads back.
check() {
	if "$@"; then
		echo $(($(cat "$WORK/passed" 2>/dev/null || echo 0) + 1)) >"$WORK/passed"
	else
		echo "$CURRENT_TEST: ${CHECK_MESSAGE:-$*}" >>"$WORK/assertions"
	fi
	CHECK_MESSAGE=""
	return 0
}
has() { [[ "$1" == *"$2"* ]]; }
lacks() { [[ "$1" != *"$2"* ]]; }
equals() { [[ "$1" == "$2" ]]; }
no_secret_in() {
	local file="$1" secret
	for secret in "$SECRET_RESEND" "$SECRET_STRIPE" "$SECRET_DB" "$SECRET_AUTH" SECRETencryptionkey SECRETcloro SECRETopenrouter SECRETgoogle; do
		grep -qF "$secret" "$file" && return 1
	done
	return 0
}

finish() {
	echo
	if ((FAILED)); then
		printf '%s réussi(s), %s échec(s)\n' "$PASSED" "$FAILED"
		exit 1
	fi
	printf '%s vérification(s), toutes réussies\n' "$PASSED"
}
