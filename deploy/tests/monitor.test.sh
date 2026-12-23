#!/usr/bin/env bash
# Tests of deploy/lib/monitor.sh (doctor, monitoring, notifications) against a fake server.
#   bash deploy/tests/monitor.test.sh
# shellcheck disable=SC2034,SC2317,SC2329 # doubles and settings are read by the sourced modules
set -uo pipefail
# shellcheck source=deploy/tests/monitor-testlib.sh
. "$(dirname "${BASH_SOURCE[0]}")/monitor-testlib.sh"

state_json() { cat "$MONITOR_PUBLIC_DIR/state.json"; }
check_status() { jq -r --arg id "$1" '.checks[] | select(.id == $id) | .status' "$MONITOR_PUBLIC_DIR/state.json"; }

test_healthy_server_passes() {
	local code=0 output
	output="$(health_check)" || code=$?
	check equals "$code" 0
	check has "$output" "Tout va bien"
	check jq -e '.status == "ok" and (.checks | length) > 15' "$MONITOR_PUBLIC_DIR/state.json"
	check jq -e '.certificates | length == 3 and all(.daysLeft >= 59)' "$MONITOR_PUBLIC_DIR/state.json"
	check jq -e '.migrations.applied == 2 and .migrations.pending == 0' "$MONITOR_PUBLIC_DIR/state.json"
	check jq -e '.backup.lastOkAt != null and .disks[0].usedPercent == 45' "$MONITOR_PUBLIC_DIR/state.json"
	check equals "$(stat -c %a "$MONITOR_PUBLIC_DIR/state.json")" 644
	CHECK_MESSAGE="state.json sans secret" check no_secret_in "$MONITOR_PUBLIC_DIR/state.json"
}

test_json_output_is_valid() {
	local code=0
	health_check --json >"$WORK/out.json" || code=$?
	check equals "$code" 0
	check jq -e '.schema == 1 and .domain == "example.test"' "$WORK/out.json"
}

test_down_container_fails() {
	echo "exited|none|137|3|2026-12-01T10:00:00Z" >"$FAKE_DIR/containers/worker"
	rm "$FAKE_DIR/containers/caddy"
	local code=0
	health_check >/dev/null || code=$?
	check equals "$code" 1
	check equals "$(check_status service.worker)" fail
	check equals "$(check_status service.caddy)" fail
	check equals "$(check_status service.web)" ok
}

test_certificate_close_to_expiry() {
	set_cert app.example.test 5
	set_cert www.example.test 15
	rm "$FAKE_DIR/certs/example.test"
	health_check >/dev/null || true
	check equals "$(check_status tls.app.example.test)" fail
	check equals "$(check_status tls.www.example.test)" warn
	check equals "$(check_status tls.example.test)" fail
	check jq -e '.certificates[] | select(.host == "www.example.test") | .daysLeft == 14 or .daysLeft == 15' "$MONITOR_PUBLIC_DIR/state.json"
}

test_full_disk_and_inodes() {
	echo "/dev/vda1 41152736 39000000 2000000 95% /" >"$FAKE_DIR/df"
	local code=0
	health_check >/dev/null || code=$?
	check equals "$code" 1
	check equals "$(check_status disk./)" fail
	echo "/dev/vda1 41152736 18000000 23000000 45% /" >"$FAKE_DIR/df"
	echo "/dev/vda1 2560000 2200000 360000 85% /" >"$FAKE_DIR/df_i"
	health_check >/dev/null || true
	check equals "$(check_status disk./)" warn
}

test_memory_load_and_clock() {
	printf 'MemTotal:       4000000 kB\nMemAvailable:   120000 kB\n' >"$WORK/proc/meminfo"
	echo "9.00 20.00 9.00 1/200 1234" >"$WORK/proc/loadavg"
	echo no >"$FAKE_DIR/ntp"
	health_check >/dev/null || true
	check equals "$(check_status memory)" fail
	check equals "$(check_status load)" fail
	check equals "$(check_status clock)" warn
}

test_pending_migrations_and_idle_worker() {
	echo 1700000000000 >"$FAKE_DIR/sql/migrations_last"
	echo 1 >"$FAKE_DIR/sql/migrations_applied"
	echo 7200 >"$FAKE_DIR/sql/worker_idle"
	health_check >/dev/null || true
	check equals "$(check_status migrations)" fail
	check jq -e '.migrations.pending == 1' "$MONITOR_PUBLIC_DIR/state.json"
	check equals "$(check_status worker)" fail
	echo "exited|none|1|0|2026-12-01T09:59:00Z" >"$FAKE_DIR/containers/migrate"
	echo 1700000001000 >"$FAKE_DIR/sql/migrations_last"
	health_check >/dev/null || true
	check equals "$(check_status migrations)" fail
}

test_database_down() {
	touch "$FAKE_DIR/db_down"
	health_check >/dev/null || true
	check equals "$(check_status database)" fail
	check equals "$(check_status worker)" ""
}

test_missing_keys_and_maintenance() {
	sed -i 's/^CLORO_API_KEY=.*/CLORO_API_KEY=/' "$ENV_FILE"
	echo '{"status":"ok","missingConfig":["TYPESAFE_API_KEY"]}' >"$FAKE_DIR/app_health"
	echo on >"$FAKE_DIR/sql/maintenance"
	health_check >/dev/null || true
	check equals "$(check_status config.keys)" fail
	check jq -e '.checks[] | select(.id == "config.keys") | .detail | contains("CLORO_API_KEY") and contains("TYPESAFE_API_KEY")' "$MONITOR_PUBLIC_DIR/state.json"
	check equals "$(check_status maintenance)" warn
}

test_superuser_application_role_warns() {
	echo '{"status":"ok","missingConfig":[],"databaseSuperuser":true}' >"$FAKE_DIR/app_health"
	health_check >/dev/null || true
	check equals "$(check_status database.role)" warn
	echo '{"status":"ok","missingConfig":[],"databaseSuperuser":false}' >"$FAKE_DIR/app_health"
	health_check >/dev/null || true
	check equals "$(check_status database.role)" ok
	CHECK_MESSAGE="la sonde passe par Node, sans curl dans l'image" check grep -q 'exec -T web node -e' "$FAKE_DIR/docker.log"
}

test_backup_contract_is_used() {
	backup_latest_ok() { date -u -d '-60 hours' +%Y-%m-%dT%H:%M:%SZ; }
	health_check >/dev/null || true
	check equals "$(check_status backup)" fail
	backup_latest_ok() { date -u -d '-30 hours' +%Y-%m-%dT%H:%M:%SZ; }
	health_check >/dev/null || true
	check equals "$(check_status backup)" warn
	backup_latest_ok() { :; }
	health_check >/dev/null || true
	check equals "$(check_status backup)" fail
	backup_latest_ok() { date -u -d '-1 hours' +%s; }
	health_check >/dev/null || true
	check equals "$(check_status backup)" ok
}

test_release_contract_is_used() {
	release_current() { echo v1.2.0; }
	release_target() { echo v1.3.0; }
	health_check >/dev/null || true
	check jq -e '.version.current == "v1.2.0" and .version.available == "v1.3.0"' "$MONITOR_PUBLIC_DIR/state.json"
	check jq -e '.checks[] | select(.id == "version") | .detail | contains("sudo ./deploy/mentazia.sh update")' "$MONITOR_PUBLIC_DIR/state.json"
}

test_one_alert_per_state_change() {
	monitor_run >/dev/null
	check equals "$(resend_calls)" 0
	echo "running|unhealthy|0|0|2026-12-01T10:00:00Z" >"$FAKE_DIR/containers/web"
	monitor_run >/dev/null
	CHECK_MESSAGE="pas d'alerte sur un seul passage" check equals "$(resend_calls)" 0
	monitor_run >/dev/null
	CHECK_MESSAGE="une alerte au deuxième passage" check equals "$(resend_calls)" 1
	monitor_run >/dev/null
	monitor_run >/dev/null
	CHECK_MESSAGE="pas de nouvelle alerte tant que rien ne change" check equals "$(resend_calls)" 1
	check has "$(cat "$FAKE_DIR/curl.bodies.log")" "[ÉCHEC] Service web"
	check jq -e '.monitor.alertingSince != null' "$MONITOR_PUBLIC_DIR/state.json"
	healthy_server
	monitor_run >/dev/null
	monitor_run >/dev/null
	CHECK_MESSAGE="une alerte de retour à la normale" check equals "$(resend_calls)" 2
	check has "$(cat "$FAKE_DIR/curl.bodies.log")" "Retour à la normale"
	check has "$(cat "$FAKE_DIR/curl.bodies.log")" "[RÉSOLU] Service web"
	check jq -e '.monitor.alertingSince == null' "$MONITOR_PUBLIC_DIR/state.json"
}

test_blip_does_not_alert() {
	monitor_run >/dev/null
	echo "running|unhealthy|0|0|2026-12-01T10:00:00Z" >"$FAKE_DIR/containers/web"
	monitor_run >/dev/null
	healthy_server
	monitor_run >/dev/null
	monitor_run >/dev/null
	check equals "$(resend_calls)" 0
}

test_reminder_while_still_failing() {
	MONITOR_CONFIRM_RUNS=1
	rm "$FAKE_DIR/containers/worker"
	monitor_run >/dev/null
	check equals "$(resend_calls)" 1
	sed -i "s/^notified_at=.*/notified_at=$(($(date +%s) - 25 * 3600))/" "$MENTAZIA_STATE_DIR/monitor.state"
	monitor_run >/dev/null
	check equals "$(resend_calls)" 2
	monitor_run >/dev/null
	check equals "$(resend_calls)" 2
}

test_external_ping_success_and_failure() {
	monitor_run >/dev/null
	check grep -q '^>>> https://hc-ping.com/abc$' "$FAKE_DIR/curl.bodies.log"
	check jq -e '.monitor.lastPingCode == 200 and .monitor.pingConfigured' "$MONITOR_PUBLIC_DIR/state.json"
	rm "$FAKE_DIR/containers/web"
	: >"$FAKE_DIR/curl.bodies.log"
	monitor_run >/dev/null
	check grep -q '^>>> https://hc-ping.com/abc/fail$' "$FAKE_DIR/curl.bodies.log"
}

test_uptime_kuma_push_url() {
	sed -i 's#^MONITOR_PING_URL=.*#MONITOR_PING_URL=https://kuma.example.test/api/push/TOKEN?status=up\&msg=OK#' "$ENV_FILE"
	route https://kuma.example.test/api/push/TOKEN 200 '{"ok":true}'
	rm "$FAKE_DIR/containers/web"
	monitor_run >/dev/null
	check grep -q 'https://kuma.example.test/api/push/TOKEN ? status=down msg=' "$FAKE_DIR/curl.params.log"
}

test_secrets_stay_out_of_the_command_line() {
	MONITOR_CONFIRM_RUNS=1
	rm "$FAKE_DIR/containers/web"
	monitor_run >/dev/null
	check equals "$(resend_calls)" 1
	CHECK_MESSAGE="clé Resend absente des arguments de curl" check no_secret_in "$FAKE_DIR/curl.log"
	CHECK_MESSAGE="clé Resend absente des arguments de docker" check no_secret_in "$FAKE_DIR/docker.log"
	check grep -qF "Authorization: Bearer $SECRET_RESEND" "$FAKE_DIR/curl.headers.log"
	CHECK_MESSAGE="e-mail sans secret" check no_secret_in "$FAKE_DIR/curl.bodies.log"
	check grep -qF '"to":["ops@example.test"]' "$FAKE_DIR/curl.bodies.log"
}

test_notify_operator_never_fails() {
	sed -i '/^RESEND_API_KEY=/d; /^MONITOR_PING_URL=/d' "$ENV_FILE"
	notify_operator "Sujet" "Texte" fail >/dev/null
	check equals "$?" 0
	rm -rf "$FAKE_DIR/http"
	mkdir -p "$FAKE_DIR/http"
	echo "RESEND_API_KEY=$SECRET_RESEND" >>"$ENV_FILE"
	echo "MONITOR_PING_URL=https://hc-ping.com/abc" >>"$ENV_FILE"
	notify_operator "Sujet" "Texte" >/dev/null
	check equals "$?" 0
}

test_recipients_fall_back_to_admins() {
	sed -i 's/^OPERATOR_ALERT_EMAIL=.*/OPERATOR_ALERT_EMAIL=/' "$ENV_FILE"
	printf 'boss@example.test\nsecond@example.test\n' >"$FAKE_DIR/sql/admin_email"
	notify_operator "Sujet" "Texte" >/dev/null
	check grep -qF '"to":["boss@example.test","second@example.test"]' "$FAKE_DIR/curl.bodies.log"
}

test_install_schedules_every_five_minutes() {
	# The backup block (deploy/lib/backup.sh) is already there and must survive.
	printf '# >>> sauvegardes\n17 3 * * * root /x/deploy/mentazia.sh backup --scheduled\n# <<< sauvegardes\n' >"$CRON_FILE"
	monitor_install >/dev/null
	check grep -qE '^\*/5 \* \* \* \* root flock -n .*mentazia.sh" monitor run' "$CRON_FILE"
	check grep -qE '^MONITOR_HEALTH_TOKEN=[0-9a-f]{64}$' "$ENV_FILE"
	check equals "$(stat -c %a "$ENV_FILE")" 600
	local token
	token="$(grep '^MONITOR_HEALTH_TOKEN=' "$ENV_FILE")"
	monitor_install >/dev/null
	CHECK_MESSAGE="relancer l'installation garde le même jeton" check equals "$(grep '^MONITOR_HEALTH_TOKEN=' "$ENV_FILE")" "$token"
	monitor_remove >/dev/null
	CHECK_MESSAGE="« monitor remove » retire la ligne" check lacks "$(cat "$CRON_FILE")" "monitor run"
	check grep -q 'mentazia.sh backup' "$CRON_FILE"
	monitor_install >/dev/null
	check grep -q ' monitor run' "$CRON_FILE"
}

echo "monitor.sh"
for test in $(declare -F | awk '{ print $3 }' | grep '^test_'); do
	run_test "$test"
done
finish
