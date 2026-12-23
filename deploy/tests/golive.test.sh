#!/usr/bin/env bash
# Tests of deploy/lib/golive.sh (go-live assistant) against a fake server.
#   bash deploy/tests/golive.test.sh
# shellcheck disable=SC2034,SC2317,SC2329 # doubles and settings are read by the sourced modules
set -uo pipefail
# shellcheck source=deploy/tests/monitor-testlib.sh
. "$(dirname "${BASH_SOURCE[0]}")/monitor-testlib.sh"

SECURITY_HEADERS="strict-transport-security: max-age=63072000; includeSubDomains
content-security-policy: default-src 'self'; frame-ancestors 'none'
x-frame-options: DENY
x-content-type-options: nosniff
referrer-policy: strict-origin-when-cross-origin"

# A server where every go-live step is done.
ready_for_launch() {
	local host
	route https://api.ipify.org 200 203.0.113.10
	for host in example.test www.example.test app.example.test; do
		echo 203.0.113.10 >"$FAKE_DIR/dns/A_$host"
		route "https://$host/" 200 "<html></html>" "$SECURITY_HEADERS"
	done
	route https://www.example.test/ 200 '<html><head><meta name="robots" content="index, follow"></head></html>' "$SECURITY_HEADERS"
	route https://app.example.test/auth/login 200 "<html></html>" "$SECURITY_HEADERS"
	route http://www.example.test/ 308 "" "" https://www.example.test/
	route http://app.example.test/ 308 "" "" https://app.example.test/
	route "https://example.test/geo?golive=1" 301 "" "" "https://www.example.test/geo?golive=1"
	echo 1 >"$FAKE_DIR/sql/admins"
	echo 'https://app.example.test/api/auth/stripe/webhook|2026-12-13 10:00:00.123+00' >"$FAKE_DIR/sql/webhook"
	echo 'pawapay|live|t|t|t' >"$FAKE_DIR/sql/mm"
	echo 0 >"$FAKE_DIR/tools/smoke.code"
	printf '%s\n' '= every catalog price is already in Stripe' '= the customer portal invoices plan changes at once' >"$FAKE_DIR/tools/stripe-setup.out"
	route https://api.resend.com/domains 200 '{"data":[{"id":"d0","name":"other.test","status":"pending"},{"id":"d1","name":"mail.example.test","status":"verified","region":"eu-west-1"}]}'
	echo "*/5 * * * * root x/deploy/mentazia.sh monitor run" >"$CRON_FILE"
	route https://www.example.test/sitemap.xml 200 '<?xml version="1.0"?><urlset><url><loc>https://www.example.test/</loc></url><url><loc>https://www.example.test/geo</loc></url></urlset>'
	route https://www.example.test/robots.txt 200 $'User-agent: *\nAllow: /\n\nUser-agent: GPTBot\nAllow: /\n'
	route https://www.example.test/0123456789abcdef.txt 200 0123456789abcdef
	route https://api.indexnow.org/indexnow 202 ""
	backup_remote_configured() { return 0; }
	backup_verify() { return 0; }
	security_tool() { echo "[warning] Cache de session"; return 0; }
	local id
	for id in "${GOLIVE_MANUAL_IDS[@]}"; do echo "$id 2026-12-01" >>"$MENTAZIA_STATE_DIR/go-live-confirmed"; done
	GOLIVE_QUICK=0 GOLIVE_NO_EMAIL=0
}

status_of() { jq -r --arg id "$1" '.items[] | select(.id == $id) | .status' "$MONITOR_PUBLIC_DIR/go-live-latest.json"; }
action_of() { jq -r --arg id "$1" '.items[] | select(.id == $id) | .action' "$MONITOR_PUBLIC_DIR/go-live-latest.json"; }
count_of() { jq -r ".counts.$1" "$MONITOR_PUBLIC_DIR/go-live-latest.json"; }

test_ready_server_has_nothing_left() {
	ready_for_launch
	local code=0 output
	output="$(golive_run)" || code=$?
	check equals "$code" 0
	CHECK_MESSAGE="aucun bloquant : $(jq -c '[.items[] | select(.status != "ok") | .id]' "$MONITOR_PUBLIC_DIR/go-live-latest.json")" check equals "$(count_of blocker)" 0
	check equals "$(count_of todo)" 0
	check has "$output" "Tout est prêt"
	check jq -e '.counts.ok > 25' "$MONITOR_PUBLIC_DIR/go-live-latest.json"
	local report
	report="$(ls "$MONITOR_PUBLIC_DIR"/go-live-*.md)"
	check test -f "$report"
	check grep -q '^# Mise en service de Mentazia' "$report"
	check grep -q '0 à faire, 0 bloquant' "$report"
	CHECK_MESSAGE="rapport Markdown sans secret" check no_secret_in "$report"
	CHECK_MESSAGE="rapport JSON sans secret" check no_secret_in "$MONITOR_PUBLIC_DIR/go-live-latest.json"
	check equals "$(stat -c %a "$report")" 644
	check grep -qF '"to":["ops@example.test"]' "$FAKE_DIR/curl.bodies.log"
	check grep -qF 'https://api.indexnow.org/indexnow' "$FAKE_DIR/curl.log"
	CHECK_MESSAGE="clés absentes des arguments" check no_secret_in "$FAKE_DIR/curl.log"
}

test_blockers_make_the_command_fail() {
	ready_for_launch
	echo 198.51.100.7 >"$FAKE_DIR/dns/A_app.example.test"
	echo 0 >"$FAKE_DIR/sql/admins"
	echo on >"$FAKE_DIR/sql/maintenance"
	local code=0
	(cmd_go_live --no-email) >"$WORK/out.txt" 2>&1 || code=$?
	check equals "$code" 1
	check equals "$(status_of dns.app.example.test)" blocker
	check has "$(action_of dns.app.example.test)" "enregistrement A « app » → 203.0.113.10"
	check equals "$(status_of dns.example.test)" ok
	check equals "$(status_of admin)" blocker
	check has "$(action_of admin)" "deploy/mentazia.sh admin"
	check equals "$(status_of maintenance)" blocker
	check has "$(action_of maintenance)" "maintenance off"
	check grep -q '⛔ Bloquant | DNS app.example.test' "$(ls "$MONITOR_PUBLIC_DIR"/go-live-*.md)"
	check has "$(cat "$WORK/out.txt")" "traitez les points bloquants"
}

test_stray_aaaa_record_blocks() {
	ready_for_launch
	echo 2001:db8::1 >"$FAKE_DIR/dns/AAAA_www.example.test"
	golive_run >/dev/null || true
	check equals "$(status_of dns.www.example.test)" blocker
	check has "$(action_of dns.www.example.test)" "supprimez l'enregistrement AAAA"
}

test_tls_headers_and_redirects() {
	ready_for_launch
	set_cert app.example.test 3
	route https://www.example.test/ 200 '<html></html>' "x-content-type-options: nosniff"
	route "https://example.test/geo?golive=1" 200 "<html></html>"
	route http://app.example.test/ 302 "" "" https://app.example.test/
	golive_run >/dev/null || true
	check equals "$(status_of tls.app.example.test)" blocker
	check equals "$(status_of headers.www)" blocker
	check equals "$(status_of headers.app)" ok
	check equals "$(status_of redirect.apex)" blocker
	check equals "$(status_of redirect.http-app)" blocker
	check equals "$(status_of redirect.http)" ok
}

test_stripe_test_mode_is_left_to_do() {
	ready_for_launch
	sed -i 's/^STRIPE_SECRET_KEY=.*/STRIPE_SECRET_KEY=rk_test_abc/' "$ENV_FILE"
	echo 0 >"$FAKE_DIR/tools/stripe-verify.code"
	golive_run >/dev/null || true
	check equals "$(status_of stripe.verify)" ok
	check equals "$(status_of stripe.live)" todo
	check has "$(action_of stripe.live)" "/admin/billing"
	echo 1 >"$FAKE_DIR/tools/stripe-verify.code"
	echo 'Stripe catalog: 2 steps' >"$FAKE_DIR/tools/stripe-setup.out"
	: >"$FAKE_DIR/sql/webhook"
	echo "STRIPE_WEBHOOK_SECRET=whsec_old" >>"$ENV_FILE"
	golive_run >/dev/null || true
	check equals "$(status_of stripe.verify)" blocker
	check equals "$(status_of stripe.prices)" blocker
	check equals "$(status_of stripe.portal)" blocker
	check equals "$(status_of stripe.webhook)" blocker
	check has "$(action_of stripe.webhook)" "Créer le webhook"
	check equals "$(status_of stripe.legacy-secret)" ""
}

test_stripe_live_reminders() {
	ready_for_launch
	echo "STRIPE_WEBHOOK_SECRET=whsec_old" >>"$ENV_FILE"
	echo 'https://old.example.test/api/auth/stripe/webhook|' >"$FAKE_DIR/sql/webhook"
	golive_run >/dev/null || true
	check equals "$(status_of stripe.live)" ok
	check equals "$(status_of stripe.webhook)" blocker
	check has "$(action_of stripe.webhook)" "Réparer"
	check equals "$(status_of stripe.legacy-secret)" todo
	CHECK_MESSAGE="secret de webhook absent du rapport" check lacks "$(cat "$MONITOR_PUBLIC_DIR"/go-live-*.md)" whsec_old
}

test_missing_stripe_key_blocks() {
	ready_for_launch
	sed -i 's/^STRIPE_SECRET_KEY=.*/STRIPE_SECRET_KEY=/' "$ENV_FILE"
	golive_run >/dev/null || true
	check equals "$(status_of stripe.key)" blocker
}

test_mobile_money_states() {
	ready_for_launch
	echo 'pawapay|test|f|t|f' >"$FAKE_DIR/sql/mm"
	golive_run >/dev/null || true
	check equals "$(status_of mobile-money.pawapay)" todo
	check has "$(action_of mobile-money.pawapay)" "étape 8"
	: >"$FAKE_DIR/sql/mm"
	golive_run >/dev/null || true
	check equals "$(status_of mobile-money.pawapay)" todo
	check jq -e '.items[] | select(.id == "mobile-money.pawapay") | .title | contains("facultatif")' "$MONITOR_PUBLIC_DIR/go-live-latest.json"
	echo 'pawapay|live|f|t|t' >"$FAKE_DIR/sql/mm"
	golive_run >/dev/null || true
	check has "$(action_of mobile-money.pawapay)" "LIVE pawapay"
}

test_email_checks() {
	ready_for_launch
	route https://api.resend.com/domains 200 '{"data":[{"id":"d1","name":"mail.example.test","status":"pending"}]}'
	GOLIVE_NO_EMAIL=1
	golive_run >/dev/null || true
	check equals "$(status_of email.domain)" blocker
	check equals "$(status_of email.test)" todo
	check equals "$(resend_calls)" 0
	route https://api.resend.com/domains 401 '{"name":"restricted_api_key"}'
	GOLIVE_NO_EMAIL=0
	golive_run >/dev/null || true
	check equals "$(status_of email.domain)" todo
	check equals "$(status_of email.test)" ok
	check equals "$(resend_calls)" 1
	route https://api.resend.com/emails 422 '{"message":"domain not verified"}'
	golive_run >/dev/null || true
	check equals "$(status_of email.test)" blocker
}

test_backup_and_monitoring() {
	ready_for_launch
	unset -f backup_remote_configured backup_verify
	rm "$CRON_FILE"
	route https://hc-ping.com/abc 404 "not found"
	golive_run >/dev/null || true
	check equals "$(status_of backup.remote)" blocker
	check equals "$(status_of backup.verify)" todo
	check equals "$(status_of monitor.cron)" blocker
	check has "$(action_of monitor.cron)" "monitor install"
	check equals "$(status_of monitor.ping)" blocker
	sed -i '/^MONITOR_PING_URL=/d' "$ENV_FILE"
	echo "BACKUP_REMOTE=s3:bucket" >>"$ENV_FILE"
	backup_verify() { return 3; }
	golive_run >/dev/null || true
	check equals "$(status_of backup.remote)" ok
	check equals "$(status_of backup.verify)" blocker
	check equals "$(status_of monitor.ping)" todo
}

test_seo_blockers() {
	ready_for_launch
	route https://www.example.test/robots.txt 200 $'User-agent: GPTBot\nUser-agent: *\nDisallow: /\n'
	route https://www.example.test/ 200 '<html></html>' "$SECURITY_HEADERS"$'\nx-robots-tag: noindex, nofollow'
	unroute https://www.example.test/sitemap.xml
	golive_run >/dev/null || true
	check equals "$(status_of seo.robots)" blocker
	check equals "$(status_of seo.noindex)" blocker
	check equals "$(status_of seo.sitemap)" blocker
	route https://www.example.test/robots.txt 200 $'User-agent: *\nDisallow: /admin\n'
	route https://www.example.test/ 200 '<html><meta name="robots" content="noindex"></html>' "$SECURITY_HEADERS"
	golive_run >/dev/null || true
	check equals "$(status_of seo.robots)" ok
	check equals "$(status_of seo.noindex)" blocker
}

test_rerun_keeps_reports_and_sends_indexnow_once() {
	ready_for_launch
	golive_run >/dev/null || true
	sleep 1
	golive_run >/dev/null || true
	check equals "$(find "$MONITOR_PUBLIC_DIR" -name 'go-live-*.md' | wc -l)" 2
	check equals "$(grep -c 'https://api.indexnow.org/indexnow' "$FAKE_DIR/curl.log")" 1
	check equals "$(status_of seo.indexnow)" ok
}

test_manual_steps_are_confirmed_by_the_operator() {
	ready_for_launch
	rm "$MENTAZIA_STATE_DIR/go-live-confirmed"
	golive_run >/dev/null || true
	check equals "$(status_of manual.search-console)" todo
	check has "$(action_of manual.search-console)" "go-live --done search-console"
	(cmd_go_live --done search-console) >/dev/null
	golive_run >/dev/null || true
	check equals "$(status_of manual.search-console)" ok
	check equals "$(status_of manual.bing-webmaster)" todo
	(cmd_go_live --undo search-console) >/dev/null
	golive_run >/dev/null || true
	check equals "$(status_of manual.search-console)" todo
	local code=0
	(cmd_go_live --done nimporte-quoi) >/dev/null 2>&1 || code=$?
	check equals "$code" 1
}

test_quick_mode_skips_slow_checks() {
	ready_for_launch
	local code=0
	(cmd_go_live --quick --no-email) >/dev/null 2>&1 || code=$?
	check test ! -f "$FAKE_DIR/tools.log"
	check equals "$(status_of smoke)" todo
	check equals "$(status_of stripe.prices)" todo
	check equals "$(status_of backup.verify)" todo
	check equals "$code" 0
}

test_failing_smoke_blocks() {
	ready_for_launch
	echo 1 >"$FAKE_DIR/tools/smoke.code"
	golive_run >/dev/null || true
	check equals "$(status_of smoke)" blocker
	check grep -q -- '--free --json' "$FAKE_DIR/docker.log"
}

test_security_settings_block_or_pass() {
	ready_for_launch
	golive_run >/dev/null || true
	check equals "$(status_of security)" ok
	security_tool() { echo "[blocking] Turnstile absent alors que l'inscription est ouverte à tous"; return 1; }
	golive_run >/dev/null || true
	check equals "$(status_of security)" blocker
	check grep -q 'Turnstile absent' "$MONITOR_PUBLIC_DIR/go-live-latest.json"
}

# security check (tools container) is skipped by --quick and may fail to run: the .env alone still
# shows sign-up open to everyone without Turnstile, which must keep blocking the launch.
test_open_signup_without_turnstile_blocks_even_unchecked() {
	ready_for_launch
	printf 'DEPLOYMENT_MODE=cloud\nCLOUD_SIGNUP_ALLOWLIST=*\n' >>"$ENV_FILE"
	local code=0
	(cmd_go_live --quick --no-email) >/dev/null 2>&1 || code=$?
	check equals "$code" 1
	check equals "$(status_of security)" blocker
	check grep -q 'CLOUD_SIGNUP_ALLOWLIST' "$MONITOR_PUBLIC_DIR/go-live-latest.json"
	security_tool() { return 2; }
	golive_run >/dev/null || true
	check equals "$(status_of security)" blocker
	printf 'TURNSTILE_SECRET_KEY=0x4AAAAsecretsecret\nVITE_TURNSTILE_SITE_KEY=0x4AAAAsitekeysite\n' >>"$ENV_FILE"
	golive_run >/dev/null || true
	check equals "$(status_of security)" todo
	set_env TURNSTILE_SECRET_KEY ""
	set_env CLOUD_SIGNUP_ALLOWLIST "@example.test"
	GOLIVE_QUICK=1
	golive_run >/dev/null || true
	check equals "$(status_of security)" todo
}

echo "golive.sh"
for test in $(declare -F | awk '{ print $3 }' | grep '^test_'); do
	run_test "$test"
done
finish
