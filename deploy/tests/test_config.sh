#!/usr/bin/env bash
# Configuration assistant: answers file, format checks, idempotence, secrets never shown or passed as arguments.
# shellcheck disable=SC2016 # single-quoted code and literal dollars are passed to an inner bash on purpose
# shellcheck source=/dev/null
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

answers() {
	cat >"$SANDBOX/answers.env" <<'A'
# Réponses
DOMAIN=example.org
ACME_EMAIL=ops@example.org
ADMIN_EMAIL=owner@example.org
STRIPE_SECRET_KEY=rk_live_abcdefghijklmnop1234
RESEND_API_KEY=re_abcdefgh12345
OPENROUTER_API_KEY=sk-or-v1-abcdefghijklmnop
CLORO_API_KEY=cloro-secret-1234
GOOGLE_CLIENT_ID=1234-abcd.apps.googleusercontent.com
GOOGLE_CLIENT_SECRET=GOCSPX-secretvalue
DATAFORSEO_PASSWORD="pa$$word#1"
CLOUD_SIGNUP_ALLOWLIST=@example.org
A
	chmod 600 "$SANDBOX/answers.env"
}

configure() { bash -c '
	APP_DIR="$1"; ENV_FILE="$APP_DIR/.env"; ENV_TEMPLATE="$APP_DIR/.env.mentazia.example"; NONINTERACTIVE=1
	CONFIG_FILE="$2"
	. "$APP_DIR/deploy/lib/common.sh"; . "$APP_DIR/deploy/lib/env.sh"
	configure_env' _ "$APP" "$1" 2>&1 </dev/null; }

test_case "fichier de réponses : valeurs écrites, .env en 600, URL dérivées"
answers
out="$(configure "$SANDBOX/answers.env")"
rc=$?
assert_rc "$rc" 0 && assert_file_contains "$APP/.env" "STRIPE_SECRET_KEY=rk_live_abcdefghijklmnop1234" &&
	assert_file_contains "$APP/.env" "APP_URL=https://app.example.org" &&
	assert_file_contains "$APP/.env" "CLOUD_SIGNUP_ALLOWLIST=@example.org" &&
	assert_eq "$(stat -c %a "$APP/.env")" 600 "droits du .env" &&
	assert_not_contains "$out" "rk_live_abcdefghijklmnop1234" "récapitulatif" &&
	assert_not_contains "$out" "GOCSPX-secretvalue" "récapitulatif" &&
	assert_contains "$out" "renseignée" && pass

test_case "un mot de passe contenant \$ et # est protégé et relu à l'identique"
answers
configure "$SANDBOX/answers.env" >/dev/null
assert_file_contains "$APP/.env" "DATAFORSEO_PASSWORD='pa\$\$word#1'" &&
	assert_eq "$(bash -c 'APP_DIR="$1"; ENV_FILE="$1/.env"; . "$1/deploy/lib/common.sh"; get_env DATAFORSEO_PASSWORD' _ "$APP")" 'pa$$word#1' && pass

test_case "idempotence : relancer la configuration ne change rien (secrets internes compris)"
answers
configure "$SANDBOX/answers.env" >/dev/null
first="$(sha256sum <"$APP/.env")"
configure "$SANDBOX/answers.env" >/dev/null
configure "" >/dev/null
assert_eq "$(sha256sum <"$APP/.env")" "$first" "empreinte du .env" && pass

test_case "fichier de réponses : clés internes (images, digests, secrets générés) ignorées"
answers
cat >>"$SANDBOX/answers.env" <<'A'
CADDY_IMAGE=evil/caddy:latest
POSTGRES_IMAGE=evil/postgres:16
MENTAZIA_WEB_DIGEST=sha256:0000000000000000000000000000000000000000000000000000000000000000
MENTAZIA_VERSION=9.9.9
MENTAZIA_IMAGE_REPO=ghcr.io/evil
POSTGRES_APP_PASSWORD=chosen
MONITOR_HEALTH_TOKEN=chosen
BETTER_AUTH_SECRET_PREVIOUS=chosen
ELMO_ENCRYPTION_KEY_OLD=chosen
MENTAZIA_APP_ENV_FILE=.env
MENTAZIA_RELEASE_REPO=owner/mentazia
A
out="$(configure "$SANDBOX/answers.env")"
assert_rc $? 0 && assert_contains "$out" "Ignoré dans le fichier de réponses" &&
	assert_file_contains "$APP/.env" "MENTAZIA_RELEASE_REPO=owner/mentazia" &&
	{ ! grep -E '^(CADDY_IMAGE|POSTGRES_IMAGE|MENTAZIA_WEB_DIGEST|MENTAZIA_IMAGE_REPO|BETTER_AUTH_SECRET_PREVIOUS|ELMO_ENCRYPTION_KEY_OLD|MENTAZIA_APP_ENV_FILE)=.|^(MENTAZIA_VERSION=9|POSTGRES_APP_PASSWORD=chosen|MONITOR_HEALTH_TOKEN=chosen)' "$APP/.env" ||
		{ fail "clé interne reprise du fichier de réponses" && false; }; } && pass

test_case "test IA public : plafond prudent proposé à l'installation, choix du fichier respecté"
answers
out="$(configure "$SANDBOX/answers.env")"
assert_rc $? 0 && assert_eq "$(grep '^AI_CHECK_DAILY_LIMIT=' "$APP/.env")" "AI_CHECK_DAILY_LIMIT=20" "plafond" && assert_not_contains "$out" "Inscription ouverte" && pass

test_case "inscription ouverte à tous sans Turnstile signalée ; plafond du test IA au mauvais format refusé"
answers
printf 'CLOUD_SIGNUP_ALLOWLIST=*\nAI_CHECK_DAILY_LIMIT=0\n' >>"$SANDBOX/answers.env"
out="$(configure "$SANDBOX/answers.env")"
rc=$?
printf 'AI_CHECK_DAILY_LIMIT=beaucoup\n' >>"$SANDBOX/answers.env"
out2="$(configure "$SANDBOX/answers.env")"
assert_rc "$rc" 0 && assert_contains "$out" "Inscription ouverte à tous" &&
	assert_eq "$(grep '^AI_CHECK_DAILY_LIMIT=' "$APP/.env")" "AI_CHECK_DAILY_LIMIT=0" "plafond choisi" && assert_contains "$out2" "AI_CHECK_DAILY_LIMIT : attendu" && pass

test_case "clé au mauvais format refusée sans afficher la valeur"
answers
sed -i 's/^STRIPE_SECRET_KEY=.*/STRIPE_SECRET_KEY=pk_live_wrongwrongwrong123/' "$SANDBOX/answers.env"
out="$(configure "$SANDBOX/answers.env")"
rc=$?
assert_rc "$rc" 1 && assert_contains "$out" "STRIPE_SECRET_KEY" && assert_not_contains "$out" "pk_live_wrongwrongwrong123" && pass

test_case "fichier de réponses lisible par les autres refusé"
answers
chmod 644 "$SANDBOX/answers.env"
out="$(configure "$SANDBOX/answers.env")"
assert_rc $? 1 && assert_contains "$out" "chmod 600" && pass

test_case "secrets en argument refusés (ps)"
ok_all=1
for arg in sk_live_abc rk_test_abc re_abc123 STRIPE_SECRET_KEY=x --stripe-key=x --password=x; do
	out="$(mentazia install "$arg" 2>&1)" && ok_all=0
	assert_contains "$out" "secret" "refus de $arg" || ok_all=0
done
out="$(bash "$APP/deploy/get.sh" sk_live_abc 2>&1)" && ok_all=0
assert_contains "$out" "secret" "get.sh" || ok_all=0
((ok_all)) && pass

test_case "formats validés"
res="$(bash -c '. "$1/deploy/lib/common.sh" 2>/dev/null; . "$1/deploy/lib/env.sh"
	for c in "domain example.org" "domain app.example.org" "domain Example.org" "email a@b.co" "email a@b" \
		"stripe rk_live_abcdefghijklmnop" "stripe sk_test_abcdefghijklmnop" "stripe pk_live_abcdefghijklmnop" \
		"resend re_12345678" "resend rex_12345678" "sender Mentazia <n@mail.example.org>" "email_list a@b.co, c@d.org"; do
		set -- $c; k=$1; shift; validate_value "$k" "$*" && echo "$k:$*:1" || echo "$k:$*:0"; done' _ "$APP")"
expected="domain:example.org:1
domain:app.example.org:0
domain:Example.org:0
email:a@b.co:1
email:a@b:0
stripe:rk_live_abcdefghijklmnop:1
stripe:sk_test_abcdefghijklmnop:1
stripe:pk_live_abcdefghijklmnop:0
resend:re_12345678:1
resend:rex_12345678:0
sender:Mentazia <n@mail.example.org>:1
email_list:a@b.co, c@d.org:1"
assert_eq "$res" "$expected" "validations" && pass

finish
