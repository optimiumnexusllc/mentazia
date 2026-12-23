#!/usr/bin/env bash
# Tests of deploy/lib/backup.sh.
#  - Logic: doubles of docker and restic (deploy/tests/backup-fakes) first in PATH.
#  - Real round trip, when restic, pg_dump/pg_restore and a local PostgreSQL holding elmo_test are
#    available (PGPASSWORD=postgres on localhost): backup → verify → restore → disaster recovery
#    on copies named elmo_backup_*test (and the restore's intermediate names), dropped at the end. Never touches any other database.
# Usage: deploy/tests/backup.test.sh [name filter]
# Variables and function overrides below are read by the sourced modules, hence:
# shellcheck disable=SC2034,SC2317,SC2329,SC2030,SC2031,SC2016
set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
FAKES="$ROOT/deploy/tests/backup-fakes"
FILTER="${1:-}"
PASSED=0 FAILED=0 SKIPPED=0
REAL_RESTIC="$(command -v restic || true)"
FACTS='{"server_version":"16.4","size_bytes":1000,"tables":147,"migrations":"57:1797243485829","rows":{"brands":2,"user":3}}'

fail() {
	printf 'ÉCHEC : %s\n' "$*" >&2
	exit 1
}
assert_contains() { grep -qF -- "$2" "$1" || fail "« $2 » absent de $(basename "$1")"; }
assert_not_contains() { ! grep -qF -- "$2" "$1" || fail "« $2 » présent dans $(basename "$1")"; }
line_of() { grep -nF -- "$2" "$1" | head -n 1 | cut -d: -f1; }

# Builds a throwaway install: app folder, .env, Caddy data, and the doubles in PATH.
sandbox() {
	export T
	T="$(mktemp -d)"
	mkdir -p "$T/app/docker" "$T/app/packages/lib/src/db/migrations/meta" "$T/bin" "$T/caddy/certificates" "$T/s3"
	: >"$T/app/docker-compose.mentazia.yml"
	: >"$T/app/docker/Dockerfile"
	cp "$ROOT/packages/lib/src/db/migrations/meta/_journal.json" "$T/app/packages/lib/src/db/migrations/meta/"
	cat >"$T/app/.env" <<EOF
DOMAIN=example.test
POSTGRES_PASSWORD=pg-password-123
BETTER_AUTH_SECRET=auth-secret-xyz
ELMO_ENCRYPTION_KEY=encryption-key-abc
EOF
	chmod 600 "$T/app/.env"
	echo "certificat" >"$T/caddy/certificates/app.example.test.crt"
	ln -s "$FAKES/docker" "$T/bin/docker"
	ln -s "$FAKES/restic" "$T/bin/restic"
	export PATH="$T/bin:$PATH" FAKE_LOG="$T/calls.log" FAKE_CADDY_DIR="$T/caddy" FAKE_S3_ROOT="$T/s3"
	export FAKE_FACTS="$FACTS" FAKE_PG=fake FAKE_CONTAINERS="$T/containers" XDG_CACHE_HOME="$T/cache"
	: >"$FAKE_LOG"
}

load() {
	set -Eeuo pipefail
	APP_DIR="$T/app"
	ENV_FILE="$APP_DIR/.env"
	ENV_TEMPLATE="$APP_DIR/.env.mentazia.example"
	COMPOSE_FILE="$APP_DIR/docker-compose.mentazia.yml"
	BACKUP_DIR="$T/backups"
	BACKUP_KEEP_DAYS=14
	CRON_FILE="$T/cron-mentazia"
	NONINTERACTIVE="${NONINTERACTIVE:-1}"
	export MENTAZIA_STATE_DIR="$T/state" MENTAZIA_CRON_FILE="$CRON_FILE"
	export BACKUP_PASSWORD_FILE="$T/etc/backup-password"
	export BACKUP_LOG_FILE="$T/backup.log" BACKUP_LOGROTATE_FILE="$T/logrotate"
	local module
	for module in common env host preflight app backup admin release; do
		if [[ -f "$ROOT/deploy/lib/$module.sh" ]]; then
			# shellcheck source=/dev/null
			. "$ROOT/deploy/lib/$module.sh"
		fi
	done
	require_root() { :; }
	notify_operator() { printf '%s | %s\n' "$1" "$2" >>"$T/notifications"; }
	check_dns() { :; }
}

with_remote() {
	cat >>"$T/app/.env" <<'EOF'
BACKUP_S3_ENDPOINT=https://s3.example.test
BACKUP_S3_BUCKET=sauvegardes
BACKUP_S3_ACCESS_KEY_ID=AKIDEXAMPLE
BACKUP_S3_SECRET_ACCESS_KEY=SECRET-NEVER-IN-ARGV-42
EOF
}

run() {
	local name="$1" fn="$2"
	[[ -z "$FILTER" || "$name" == *"$FILTER"* ]] || return 0
	local out rc
	out="$(mktemp)"
	(
		sandbox
		"$fn"
	) >"$out" 2>&1
	rc=$?
	if ((rc == 0)); then
		PASSED=$((PASSED + 1))
		printf '✔ %s\n' "$name"
	elif ((rc == 77)); then
		SKIPPED=$((SKIPPED + 1))
		printf '○ %s (ignoré : %s)\n' "$name" "$(tail -n 1 "$out")"
	else
		FAILED=$((FAILED + 1))
		printf '✖ %s\n' "$name"
		sed 's/^/    /' "$out" | tail -n 40
	fi
	rm -f "$out"
}

# ── Logique (doublures) ─────────────────────────────────────────────────────

t_backup_manifest() {
	load
	local id dir
	id="$(backup_now manuelle 2>"$T/err")" || fail "backup_now a échoué : $(cat "$T/err")"
	[[ "$id" =~ ^[0-9]{8}-[0-9]{6}$ ]] || fail "identifiant inattendu sur stdout : $id"
	dir="$(find "$T/backups/restic/snapshots" -maxdepth 1 -mindepth 1 | head -n 1)/data"
	for f in manifest.json database.dump mentazia.env caddy-data.tar.gz; do
		[[ -f "$dir/$f" ]] || fail "$f absent de la sauvegarde"
	done
	cmp -s "$dir/mentazia.env" "$T/app/.env" || fail ".env sauvegardé différent"
	tar -tzf "$dir/caddy-data.tar.gz" | grep -q app.example.test.crt || fail "certificats absents de l'archive"
	python3 - "$dir" "$id" <<'PY' || fail "manifeste incorrect"
import hashlib, json, os, sys
d, bid = sys.argv[1], sys.argv[2]
m = json.load(open(os.path.join(d, "manifest.json")))
assert m["id"] == bid and m["label"] == "manuelle", m
assert m["mentazia_version"] == "source", m["mentazia_version"]
db = m["database"]
assert db["migrations"] == {"count": 57, "last_created_at": "1797243485829", "last_tag": "0056_pawapay_review"}, db
assert db["rows"] == {"brands": 2, "user": 3} and db["tables"] == 147 and db["consistent_snapshot"] is True
for f in m["files"]:
    p = os.path.join(d, f["name"])
    assert hashlib.sha256(open(p, "rb").read()).hexdigest() == f["sha256"], f
    assert os.path.getsize(p) == f["size"]
assert {f["name"] for f in m["files"]} == {"database.dump", "mentazia.env", "caddy-data.tar.gz"}
PY
	[[ ! -e "$T/backups/staging" ]] || fail "dossier de préparation non supprimé"
	[[ -f "$T/backups/manifests/$id.json" ]] || fail "copie locale du manifeste absente"
	[[ "$(backup_latest_ok)" =~ ^20[0-9]{2}-[0-9]{2}-[0-9]{2}T ]] || fail "backup_latest_ok vide"
	assert_contains "$T/calls.log" "--snapshot=00000003-0000001C-1"
	assert_contains "$T/calls.log" "--no-owner"
	[[ "$(stat -c %a "$BACKUP_PASSWORD_FILE")" == 600 ]] || fail "mot de passe pas en 600"
	[[ "$(stat -c %a "$T/backups")" == 700 ]] || fail "dossier de sauvegarde pas en 700"
}

t_retention() {
	load
	backup_now nocturne >/dev/null 2>&1 || fail "sauvegarde"
	assert_contains "$T/calls.log" "forget --quiet --host mentazia --tag mentazia --group-by host --keep-within 2d --keep-daily 7 --keep-weekly 4 --keep-monthly 12"
	printf 'BACKUP_KEEP_DAILY=3\nBACKUP_KEEP_WEEKLY=2\nBACKUP_KEEP_MONTHLY=6\nBACKUP_KEEP_WITHIN=nimporte quoi\n' >>"$T/app/.env"
	: >"$T/calls.log"
	sleep 1
	backup_now nocturne >/dev/null 2>&1 || fail "sauvegarde 2"
	assert_contains "$T/calls.log" "--keep-within 2d --keep-daily 3 --keep-weekly 2 --keep-monthly 6"
	assert_not_contains "$T/calls.log" "--prune"
	backup_weekly >/dev/null 2>&1 || fail "maintenance hebdomadaire"
	assert_contains "$T/calls.log" "--keep-monthly 6 --prune"
	assert_contains "$T/calls.log" "check --read-data-subset=10%"
}

t_degraded_without_remote() {
	load
	backup_now nocturne >/dev/null 2>"$T/err" || fail "la sauvegarde locale doit réussir sans distant"
	assert_contains "$T/err" "Aucun stockage distant configuré"
	backup_status_report >"$T/status" 2>&1
	assert_contains "$T/status" "AUCUN STOCKAGE DISTANT"
	assert_contains "$T/status" "Dernière sauvegarde réussie"
	python3 -c 'import json,sys; s=json.load(open(sys.argv[1])); assert s["remote_configured"] is False and s["last_ok_at"]' "$T/backups/state/status.json" ||
		fail "status.json incorrect"
}

t_remote_copy_and_secret_handling() {
	with_remote
	load
	local id
	id="$(backup_now nocturne 2>/dev/null)" || fail "sauvegarde avec distant"
	ls "$T/s3"/*/snapshots/0000/data/manifest.json >/dev/null 2>&1 || fail "pas de copie dans le dépôt distant"
	assert_contains "$T/calls.log" "restic[s3:https://s3.example.test/sauvegardes/mentazia] with-aws-env with-password-file backup"
	assert_not_contains "$T/calls.log" "SECRET-NEVER-IN-ARGV-42"
	assert_not_contains "$T/calls.log" "$(cat "$BACKUP_PASSWORD_FILE")"
	backup_list >"$T/list" 2>&1 || fail "list"
	assert_contains "$T/list" "$id"
	grep -F "$id" "$T/list" | grep -q "oui$" || fail "la liste doit indiquer la copie hors site"
}

t_remote_failure_alerts() {
	with_remote
	load
	local id
	id="$(FAKE_REMOTE_FAIL=1 backup_now pre-update 2>/dev/null)" || fail "copie locale faite : backup_now doit réussir"
	[[ "$id" =~ ^[0-9]{8}-[0-9]{6}$ ]] || fail "identifiant attendu en dernière ligne"
	sleep 1
	FAKE_REMOTE_FAIL=1 backup_scheduled >/dev/null 2>&1 && fail "un échec du distant doit être signalé"
	assert_contains "$T/notifications" "copie hors site en échec"
	assert_contains "$T/backups/state/last-result" "partial"
	backup_latest_ok >/dev/null && fail "une sauvegarde partielle n'est pas « réussie »"
	return 0
}

t_dump_failure_alerts() {
	load
	backup_now nocturne >/dev/null 2>&1 || fail "première sauvegarde"
	local before
	before="$(backup_latest_ok)"
	sleep 1
	local rc=0
	FAKE_DUMP_FAIL=1 backup_scheduled >/dev/null 2>&1 || rc=$?
	((rc != 0)) || fail "l'échec de pg_dump doit faire échouer la sauvegarde"
	assert_contains "$T/notifications" "Sauvegarde Mentazia en échec"
	assert_contains "$T/notifications" "Export de la base impossible"
	[[ "$(backup_latest_ok)" == "$before" ]] || fail "la date de dernière réussite ne doit pas bouger"
}

t_alert_never_breaks_without_monitor() {
	load
	unset -f notify_operator
	local rc=0
	FAKE_DUMP_FAIL=1 backup_scheduled >/dev/null 2>"$T/err" || rc=$?
	((rc != 0)) || fail "doit échouer"
	assert_contains "$T/err" "Alerte non envoyée"
}

t_restore_refused_without_confirmation() {
	load
	local id
	id="$(backup_now manuelle 2>/dev/null)" || fail "sauvegarde"
	: >"$T/calls.log"
	(cmd_restore "$id") >"$T/out" 2>&1 && fail "restauration acceptée sans confirmation"
	backup_restore "$id" >>"$T/out" 2>&1 && fail "backup_restore accepté sans confirmation"
	assert_contains "$T/out" "Confirmation requise"
	assert_not_contains "$T/calls.log" "stop web worker"
	assert_not_contains "$T/calls.log" "label:avant-restauration"
	assert_not_contains "$T/calls.log" "pg_restore"
	return 0
}

t_restore_wrong_word_refused() {
	NONINTERACTIVE=0 load
	local id
	id="$(backup_now manuelle 2>/dev/null)" || fail "sauvegarde"
	: >"$T/calls.log"
	# stdin is not a terminal here: even NONINTERACTIVE=0 must not read a confirmation from a pipe.
	(echo RESTAURER | cmd_restore "$id") >"$T/out" 2>&1 && fail "confirmation lue depuis un tube"
	assert_not_contains "$T/calls.log" "stop web worker"
	return 0
}

t_restore_safety_backup_first() {
	load
	local id
	id="$(backup_now manuelle 2>/dev/null)" || fail "sauvegarde"
	sleep 1
	: >"$T/calls.log"
	# --yes is taken by mentazia.sh's option parser and reaches the modules as ASSUME_YES=1.
	(ASSUME_YES=1 backup_restore "$id") >"$T/out" 2>&1 || fail "restauration : $(tail -n 5 "$T/out")"
	local safety stop restore up
	safety="$(line_of "$T/calls.log" "label:avant-restauration")"
	stop="$(line_of "$T/calls.log" "stop web worker")"
	restore="$(line_of "$T/calls.log" "pg_restore")"
	up="$(line_of "$T/calls.log" "up -d")"
	[[ -n "$safety" && -n "$stop" && -n "$restore" && -n "$up" ]] || fail "étapes manquantes"
	((safety < stop && stop < restore && restore < up)) || fail "ordre : sécurité $safety, arrêt $stop, restauration $restore, redémarrage $up"
	assert_contains "$T/calls.log" 'ALTER DATABASE "mentazia_restore" RENAME TO "mentazia";'
	assert_contains "$T/calls.log" "DROP DATABASE IF EXISTS \"mentazia_before_"
	assert_contains "$T/out" "Restauration terminée"
}

t_restore_aborts_when_safety_backup_fails() {
	load
	local id
	id="$(backup_now manuelle 2>/dev/null)" || fail "sauvegarde"
	: >"$T/calls.log"
	(FAKE_DUMP_FAIL=1 cmd_restore "$id" --yes) >"$T/out" 2>&1 && fail "restauration poursuivie sans sauvegarde de sécurité"
	assert_contains "$T/out" "Sauvegarde de sécurité impossible"
	assert_not_contains "$T/calls.log" "stop web worker"
	return 0
}

t_restore_rolls_back_when_unhealthy() {
	load
	local id
	id="$(backup_now manuelle 2>/dev/null)" || fail "sauvegarde"
	: >"$T/calls.log"
	(BACKUP_HEALTH_TIMEOUT=0 FAKE_HEALTH=unhealthy cmd_restore "$id" --yes) >"$T/out" 2>&1 && fail "doit échouer"
	assert_contains "$T/calls.log" 'RENAME TO "mentazia_failed_'
	grep -qE 'ALTER DATABASE "mentazia_before_[0-9]+" RENAME TO "mentazia";' "$T/calls.log" || fail "base précédente non remise"
	assert_contains "$T/notifications" "Restauration Mentazia annulée"
}

# The full report (health_check: DNS, certificates, disk, optional keys) failing says nothing about
# the restored data: only the containers and /api/health decide.
t_restore_ignores_full_health_report() {
	load
	health_check() { return 1; }
	local id
	id="$(backup_now manuelle 2>/dev/null)" || fail "sauvegarde"
	: >"$T/calls.log"
	(BACKUP_HEALTH_TIMEOUT=0 cmd_restore "$id" --yes) >"$T/out" 2>&1 || fail "restauration annulée : $(tail -n 5 "$T/out")"
	assert_not_contains "$T/calls.log" 'RENAME TO "mentazia_failed_'
	assert_contains "$T/out" "Restauration terminée"
}

t_restore_rolls_back_when_api_health_fails() {
	load
	local id
	id="$(backup_now manuelle 2>/dev/null)" || fail "sauvegarde"
	: >"$T/calls.log"
	(BACKUP_HEALTH_TIMEOUT=0 FAKE_APP_HEALTH_RC=1 cmd_restore "$id" --yes) >"$T/out" 2>&1 && fail "doit échouer"
	assert_contains "$T/calls.log" 'RENAME TO "mentazia_failed_'
}

t_restore_with_env_failed_pg_restore_keeps_env() {
	load
	local id
	id="$(backup_now manuelle 2>/dev/null)" || fail "sauvegarde"
	sed -i 's/^ELMO_ENCRYPTION_KEY=.*/ELMO_ENCRYPTION_KEY=rotated-key-current/' "$T/app/.env"
	: >"$T/calls.log"
	(FAKE_RESTORE_RC=1 cmd_restore "$id" --yes --with-env) >"$T/out" 2>&1 && fail "doit échouer"
	assert_contains "$T/app/.env" "ELMO_ENCRYPTION_KEY=rotated-key-current"
	assert_contains "$T/out" "la base en service n'a pas été modifiée"
}

t_restore_with_env_installs_env_after_swap() {
	load
	local id
	id="$(backup_now manuelle 2>/dev/null)" || fail "sauvegarde"
	sed -i 's/^ELMO_ENCRYPTION_KEY=.*/ELMO_ENCRYPTION_KEY=rotated-key-current/' "$T/app/.env"
	(cmd_restore "$id" --yes --with-env) >"$T/out" 2>&1 || fail "restauration : $(tail -n 5 "$T/out")"
	assert_contains "$T/app/.env" "ELMO_ENCRYPTION_KEY=encryption-key-abc"
}

t_restore_failed_pg_restore_keeps_live_db() {
	load
	local id
	id="$(backup_now manuelle 2>/dev/null)" || fail "sauvegarde"
	: >"$T/calls.log"
	(FAKE_RESTORE_RC=1 cmd_restore "$id" --yes) >"$T/out" 2>&1 && fail "doit échouer"
	assert_contains "$T/out" "la base en service n'a pas été modifiée"
	assert_not_contains "$T/calls.log" "RENAME TO"
	assert_contains "$T/calls.log" "up -d"
}

t_verify_detects_tampering() {
	load
	local id
	id="$(backup_now manuelle 2>/dev/null)" || fail "sauvegarde"
	backup_verify "$id" >/dev/null 2>"$T/ok" || fail "vérification d'une sauvegarde saine : $(cat "$T/ok")"
	assert_contains "$T/ok" "vérifiée"
	assert_contains "$T/backups/state/last-verify" "ok"
	echo "altération" >>"$(find "$T/backups/restic/snapshots" -name database.dump | head -n 1)"
	backup_verify "$id" >/dev/null 2>"$T/err" && fail "altération non détectée"
	assert_contains "$T/err" "Fichiers altérés : database.dump"
	assert_contains "$T/backups/state/last-verify" "failed"
	[[ -z "$(ls "$T/backups/tmp")" ]] || fail "fichiers temporaires laissés"
}

t_verify_detects_missing_rows() {
	load
	local id
	id="$(backup_now manuelle 2>/dev/null)" || fail "sauvegarde"
	FAKE_FACTS='{"server_version":"16.4","size_bytes":1000,"tables":147,"migrations":"57:1797243485829","rows":{"brands":1,"user":3}}' \
		backup_verify "$id" >/dev/null 2>"$T/err" && fail "écart de lignes non détecté"
	assert_contains "$T/err" "brands : 1 lignes au lieu de 2"
	return 0
}

t_password_not_shown_without_terminal() {
	load
	backup_setup </dev/null >"$T/out" 2>&1 || fail "setup"
	assert_not_contains "$T/out" "$(cat "$BACKUP_PASSWORD_FILE")"
	assert_contains "$T/out" "jamais affiché"
	[[ ! -f "$BACKUP_PASSWORD_FILE.shown" ]] || fail "marqué comme noté sans affichage"
	[[ "$(cat "$BACKUP_PASSWORD_FILE")" =~ ^([A-HJ-NP-Za-km-z2-9]{5}-){7}[A-HJ-NP-Za-km-z2-9]{5}$ ]] || fail "format du mot de passe"
}

t_password_shown_once_in_terminal() {
	command -v script >/dev/null || {
		echo "commande script absente"
		exit 77
	}
	load
	backup_ensure_password 2>/dev/null
	declare -fx >/dev/null
	export -f backup_show_password_once _bk_password_shown _bk_print_recovery_sheet backup_remote_repo _bk_cfg get_env ok
	export BACKUP_PASSWORD_FILE ENV_FILE BOLD RESET YELLOW GREEN APP_DIR
	printf 'NOTÉ\n' | script -qec "bash -c backup_show_password_once" /dev/null >"$T/tty" 2>&1
	assert_contains "$T/tty" "$(cat "$BACKUP_PASSWORD_FILE")"
	[[ -f "$BACKUP_PASSWORD_FILE.shown" ]] || fail "non marqué comme noté"
	printf 'NOTÉ\n' | script -qec "bash -c backup_show_password_once" /dev/null >"$T/tty2" 2>&1
	assert_not_contains "$T/tty2" "$(cat "$BACKUP_PASSWORD_FILE")"
}

t_schedule() {
	load
	printf '# Mentazia : sauvegarde de la base chaque nuit à 03:17, conservation 14 jours.\nSHELL=/bin/bash\n17 3 * * * root /x/deploy/mentazia.sh backup >> /var/log/mentazia-backup.log 2>&1\n*/5 * * * * root /x/deploy/mentazia.sh health --cron\n' >"$CRON_FILE"
	printf 'BACKUP_SCHEDULE=5 */6 * * *\nBACKUP_VERIFY_SCHEDULE=rm -rf /\n' >>"$T/app/.env"
	backup_install_schedule >/dev/null 2>&1 || fail "planification"
	backup_install_schedule >/dev/null 2>&1 || fail "planification relancée"
	assert_contains "$CRON_FILE" "5 */6 * * * root \"$T/app/deploy/mentazia.sh\" backup --scheduled >> \"$T/backup.log\" 2>&1"
	assert_contains "$CRON_FILE" "43 4 * * 0 root \"$T/app/deploy/mentazia.sh\" backup weekly"
	assert_contains "$CRON_FILE" "health --cron"
	assert_not_contains "$CRON_FILE" "rm -rf"
	assert_not_contains "$CRON_FILE" "/x/deploy/mentazia.sh backup >>"
	[[ "$(grep -c 'backup --scheduled' "$CRON_FILE")" == 1 ]] || fail "bloc dupliqué"
	[[ "$(grep -c '^SHELL=' "$CRON_FILE")" == 1 ]] || fail "SHELL dupliqué"
	assert_contains "$BACKUP_LOGROTATE_FILE" "$T/backup.log"
}

t_schedule_quotes_paths() {
	load
	APP_DIR="$T/mon app"
	backup_install_schedule >/dev/null 2>&1 || fail "planification avec une espace"
	assert_contains "$CRON_FILE" "root \"$T/mon app/deploy/mentazia.sh\" backup --scheduled"
	APP_DIR="$T/app%x"
	backup_install_schedule >/dev/null 2>"$T/err" && fail "« % » accepté dans une ligne cron"
	assert_contains "$T/err" "Chemin inutilisable"
	assert_not_contains "$CRON_FILE" "app%x"
}

t_latest_ok_empty() {
	load
	backup_latest_ok >/dev/null && fail "aucune sauvegarde : doit renvoyer 1"
	return 0
}

t_restic_checksum_enforced() {
	load
	_bk_restic_usable() { return 1; }
	printf '#!/bin/sh\nwhile [ $# -gt 0 ]; do [ "$1" = -o ] && echo junk >"$2"; shift; done\n' >"$T/bin/curl"
	chmod +x "$T/bin/curl"
	backup_install_restic 2>"$T/err" && fail "binaire non vérifié accepté"
	assert_contains "$T/err" "Somme de contrôle de restic invalide"
}

t_disaster_recovery_needs_settings() {
	load
	rm -f "$T/app/.env"
	_bk_restore_parse --from-remote --yes
	(MENTAZIA_SKIP_HOST_SETUP=1 backup_disaster_recovery) >"$T/out" 2>&1 </dev/null && fail "doit demander le stockage distant"
	assert_contains "$T/out" "Paramètres du stockage distant manquants"
	return 0
}

t_disaster_recovery_fake() {
	with_remote
	load
	local id
	id="$(backup_now nocturne 2>/dev/null)" || fail "sauvegarde"
	local password
	password="$(cat "$BACKUP_PASSWORD_FILE")"
	# A new server: no .env, no password file, nothing local.
	rm -rf "${T:?}/app/.env" "${T:?}/etc" "${T:?}/backups"
	# The DNS still points at the old server: the full report fails, the recovery must not.
	health_check() { return 1; }
	_bk_restore_parse --from-remote --yes
	(
		export MENTAZIA_SKIP_HOST_SETUP=1 MENTAZIA_BACKUP_PASSWORD="$password"
		export BACKUP_S3_ENDPOINT=s3.example.test BACKUP_S3_BUCKET=sauvegardes
		export BACKUP_S3_ACCESS_KEY_ID=AKIDEXAMPLE BACKUP_S3_SECRET_ACCESS_KEY=SECRET-NEVER-IN-ARGV-42
		backup_disaster_recovery
	) >"$T/out" 2>&1 </dev/null || fail "reprise : $(tail -n 8 "$T/out")"
	assert_contains "$T/app/.env" "ELMO_ENCRYPTION_KEY=encryption-key-abc"
	[[ "$(stat -c %a "$T/app/.env")" == 600 ]] || fail ".env pas en 600"
	assert_contains "$T/calls.log" 'ALTER DATABASE "mentazia_restore" RENAME TO "mentazia";'
	[[ "$(line_of "$T/calls.log" 'RENAME TO "mentazia";')" -lt "$(grep -n 'compose .* up -d$' "$T/calls.log" | tail -n 1 | cut -d: -f1)" ]] ||
		fail "application non démarrée après la restauration"
	assert_contains "$CRON_FILE" "backup --scheduled"
	assert_not_contains "$T/out" "$password"
	assert_not_contains "$T/calls.log" "SECRET-NEVER-IN-ARGV-42"
	assert_contains "$T/out" "restauré depuis la sauvegarde $id"
}

t_disaster_recovery_schedules_backups_even_if_app_fails() {
	with_remote
	load
	local id password
	id="$(backup_now nocturne 2>/dev/null)" || fail "sauvegarde"
	password="$(cat "$BACKUP_PASSWORD_FILE")"
	rm -rf "${T:?}/app/.env" "${T:?}/etc" "${T:?}/backups" "$CRON_FILE"
	_bk_restore_parse --from-remote --yes
	(
		export MENTAZIA_SKIP_HOST_SETUP=1 MENTAZIA_BACKUP_PASSWORD="$password" BACKUP_HEALTH_TIMEOUT=0 FAKE_APP_HEALTH_RC=1
		export BACKUP_S3_ENDPOINT=s3.example.test BACKUP_S3_BUCKET=sauvegardes
		export BACKUP_S3_ACCESS_KEY_ID=AKIDEXAMPLE BACKUP_S3_SECRET_ACCESS_KEY=SECRET-NEVER-IN-ARGV-42
		backup_disaster_recovery
	) >"$T/out" 2>&1 </dev/null && fail "l'application ne répond pas : la reprise doit le signaler"
	assert_contains "$CRON_FILE" "backup --scheduled"
	assert_contains "$T/out" "ne répond pas"
}

# ── Aller-retour réel (PostgreSQL local + restic) ───────────────────────────
pg() { PGPASSWORD=postgres psql -h localhost -U postgres -tAq "$@"; }

real_available() {
	[[ -n "$REAL_RESTIC" ]] || {
		echo "restic non installé"
		return 1
	}
	if ! command -v pg_dump >/dev/null || ! command -v pg_restore >/dev/null; then
		echo "pg_dump/pg_restore absents"
		return 1
	fi
	[[ "$(pg -d postgres -c 'SELECT 1' 2>/dev/null)" == 1 ]] || {
		echo "PostgreSQL local indisponible (localhost, mot de passe postgres)"
		return 1
	}
}

drop_test_databases() {
	local db
	for db in $(pg -d postgres -c "SELECT datname FROM pg_database WHERE datname LIKE 'elmo\_backup\_%' OR datname LIKE 'mentazia\_verify\_%\_test'"); do
		pg -d postgres -c "DROP DATABASE IF EXISTS \"$db\" WITH (FORCE)" >/dev/null
	done
}

# Applies every Drizzle migration in order and records it as drizzle-kit would.
build_from_migrations() {
	local db="$1" dir="$ROOT/packages/lib/src/db/migrations" tag when
	pg -d "$db" -c "CREATE SCHEMA drizzle; CREATE TABLE drizzle.__drizzle_migrations (id serial PRIMARY KEY, hash text NOT NULL, created_at bigint)" >/dev/null || return 1
	while read -r tag when; do
		PGPASSWORD=postgres psql -h localhost -U postgres -d "$db" -q -v ON_ERROR_STOP=1 -f "$dir/$tag.sql" >/dev/null || return 1
		pg -d "$db" -c "INSERT INTO drizzle.__drizzle_migrations (hash, created_at) VALUES ('$tag', $when)" >/dev/null || return 1
	done < <(python3 -c 'import json, sys
for e in json.load(open(sys.argv[1]))["entries"]: print(e["tag"], e["when"])' "$dir/meta/_journal.json")
	pg -d "$db" -c "INSERT INTO organization (id, name, slug, created_at) VALUES ('org-backup', 'Test', 'test', now())" >/dev/null 2>&1 || true
}

t_real_round_trip() {
	real_available || exit 77
	rm -f "$T/bin/restic"
	ln -s "$REAL_RESTIC" "$T/bin/restic"
	export FAKE_PG=real BACKUP_DB_NAME=elmo_backup_test BACKUP_DB_USER=postgres
	trap drop_test_databases EXIT
	drop_test_databases
	pg -d postgres -c "CREATE DATABASE elmo_backup_test" >/dev/null
	if [[ "$(pg -d elmo_test -c 'SELECT 1' 2>/dev/null)" == 1 ]]; then
		PGPASSWORD=postgres pg_dump -h localhost -U postgres -Fc elmo_test |
			PGPASSWORD=postgres pg_restore -h localhost -U postgres -d elmo_backup_test --no-owner ||
			fail "copie de elmo_test"
	else
		build_from_migrations elmo_backup_test || fail "base créée par les migrations"
	fi
	printf 'BACKUP_RESTIC_REPOSITORY=%s\n' "$T/remote-repo" >>"$T/app/.env"
	load
	local brands migrations tables id
	brands="$(pg -d elmo_backup_test -c 'SELECT count(*) FROM brands')"
	migrations="$(pg -d elmo_backup_test -c 'SELECT count(*) FROM drizzle.__drizzle_migrations')"
	tables="$(pg -d elmo_backup_test -c "SELECT count(*) FROM pg_tables WHERE schemaname = 'public'")"

	echo "1. Sauvegarde réelle (pg_dump + restic local et « distant »)"
	id="$(backup_now manuelle)" || fail "backup_now"
	python3 - "$T/backups/manifests/$id.json" "$brands" "$migrations" "$tables" <<'PY' || fail "manifeste"
import json, sys
m = json.load(open(sys.argv[1]))
db = m["database"]
assert db["consistent_snapshot"] is True, db
assert db["rows"]["brands"] == int(sys.argv[2]), db["rows"]
assert db["migrations"]["count"] == int(sys.argv[3]) and db["migrations"]["last_tag"], db["migrations"]
assert db["tables"] == int(sys.argv[4]), db
print("   manifeste :", db["tables"], "tables,", db["migrations"]["count"], "migrations,", db["migrations"]["last_tag"])
PY
	RESTIC_PASSWORD_FILE="$BACKUP_PASSWORD_FILE" "$REAL_RESTIC" -r "$T/remote-repo" snapshots --tag "id:$id" --json | grep -q "id:$id" ||
		fail "pas de snapshot dans le dépôt distant"
	if grep -rqs "encryption-key-abc" "$T/backups/restic" "$T/remote-repo"; then fail "secret en clair dans un dépôt"; fi

	echo "2. Vérification par restauration dans une base jetable"
	backup_verify "$id" || fail "backup_verify"
	[[ -z "$(pg -d postgres -c "SELECT datname FROM pg_database WHERE datname LIKE 'mentazia\_verify\_%'")" ]] ||
		fail "base de vérification non supprimée"

	echo "3. Modification puis restauration"
	pg -d elmo_backup_test -c "CREATE TABLE public.apres_sauvegarde (x int); TRUNCATE brands CASCADE;" >/dev/null
	sleep 1
	(cmd_restore "$id" --yes) || fail "cmd_restore"
	[[ "$(pg -d elmo_backup_test -c 'SELECT count(*) FROM brands')" == "$brands" ]] || fail "marques non restaurées"
	[[ -z "$(pg -d elmo_backup_test -c "SELECT to_regclass('public.apres_sauvegarde')")" ]] || fail "table postérieure encore présente"
	[[ -z "$(pg -d postgres -c "SELECT datname FROM pg_database WHERE datname LIKE 'elmo\_backup\_test\_%'")" ]] ||
		fail "bases intermédiaires laissées"
	backup_list | grep -q "avant-restauration" || fail "sauvegarde de sécurité absente de la liste"

	echo "4. Reprise après sinistre sur un « serveur neuf »"
	local password
	password="$(cat "$BACKUP_PASSWORD_FILE")"
	mkdir -p "$T/app2/docker" "$T/app2/packages/lib/src/db/migrations/meta"
	cp "$T/app/docker-compose.mentazia.yml" "$T/app2/"
	cp "$T/app/docker/Dockerfile" "$T/app2/docker/"
	cp "$T/app/packages/lib/src/db/migrations/meta/_journal.json" "$T/app2/packages/lib/src/db/migrations/meta/"
	pg -d postgres -c "CREATE DATABASE elmo_backup_dr_test" >/dev/null
	(
		APP_DIR="$T/app2" ENV_FILE="$T/app2/.env" COMPOSE_FILE="$T/app2/docker-compose.mentazia.yml"
		BACKUP_DIR="$T/backups2" BACKUP_PASSWORD_FILE="$T/etc2/backup-password" CRON_FILE="$T/cron2"
		BACKUP_DB_NAME=elmo_backup_dr_test FAKE_CADDY_DIR="$T/caddy2"
		mkdir -p "$FAKE_CADDY_DIR"
		export MENTAZIA_SKIP_HOST_SETUP=1 MENTAZIA_BACKUP_PASSWORD="$password" BACKUP_RESTIC_REPOSITORY="$T/remote-repo"
		# The latest snapshot is the safety one taken before step 3: ask for the first by id.
		_bk_restore_parse "$id" --from-remote --yes
		backup_disaster_recovery </dev/null
	) || fail "reprise après sinistre"
	cmp -s <(grep -v BACKUP_RESTIC_REPOSITORY "$T/app/.env") <(grep -v BACKUP_RESTIC_REPOSITORY "$T/app2/.env") || fail ".env restauré différent"
	[[ "$(pg -d elmo_backup_dr_test -c 'SELECT count(*) FROM brands')" == "$brands" ]] || fail "marques absentes après reprise"
	[[ "$(pg -d elmo_backup_dr_test -c 'SELECT count(*) FROM drizzle.__drizzle_migrations')" == "$migrations" ]] || fail "migrations"
	[[ -f "$T/caddy2/certificates/app.example.test.crt" ]] || fail "certificats non restaurés"
	echo "   aller-retour réel réussi : $brands marque(s), $migrations migrations, $tables tables"
}

run "sauvegarde : manifeste, contenu, sommes SHA-256" t_backup_manifest
run "rétention : valeurs par défaut, réglables, prune hebdomadaire" t_retention
run "mode dégradé sans stockage distant" t_degraded_without_remote
run "copie hors site, secrets jamais en argument" t_remote_copy_and_secret_handling
run "alerte si la copie hors site échoue" t_remote_failure_alerts
run "alerte si pg_dump échoue" t_dump_failure_alerts
run "alerte protégée sans module de supervision" t_alert_never_breaks_without_monitor
run "restauration refusée sans confirmation" t_restore_refused_without_confirmation
run "confirmation jamais lue depuis un tube" t_restore_wrong_word_refused
run "sauvegarde de sécurité avant toute restauration" t_restore_safety_backup_first
run "restauration annulée si la sauvegarde de sécurité échoue" t_restore_aborts_when_safety_backup_fails
run "retour automatique si l'application ne repart pas" t_restore_rolls_back_when_unhealthy
run "restauration : le bilan complet (DNS, disque…) ne décide pas" t_restore_ignores_full_health_report
run "restauration : /api/health en échec, retour à la base précédente" t_restore_rolls_back_when_api_health_fails
run "restauration --with-env : .env intact si pg_restore échoue" t_restore_with_env_failed_pg_restore_keeps_env
run "restauration --with-env : .env installé après l'échange des bases" t_restore_with_env_installs_env_after_swap
run "pg_restore en échec : base en service intacte" t_restore_failed_pg_restore_keeps_live_db
run "vérification : altération détectée" t_verify_detects_tampering
run "vérification : lignes manquantes détectées" t_verify_detects_missing_rows
run "mot de passe jamais affiché hors terminal" t_password_not_shown_without_terminal
run "mot de passe affiché une seule fois dans un terminal" t_password_shown_once_in_terminal
run "planification nocturne et hebdomadaire" t_schedule
run "planification : chemin entre guillemets, « % » refusé" t_schedule_quotes_paths
run "backup_latest_ok sans sauvegarde" t_latest_ok_empty
run "restic : somme de contrôle exigée" t_restic_checksum_enforced
run "reprise : paramètres distants exigés" t_disaster_recovery_needs_settings
run "reprise après sinistre (doublures)" t_disaster_recovery_fake
run "reprise : sauvegardes planifiées même si l'application ne répond pas" t_disaster_recovery_schedules_backups_even_if_app_fails
run "aller-retour réel PostgreSQL + restic" t_real_round_trip

printf '\n%d réussis, %d en échec, %d ignorés\n' "$PASSED" "$FAILED" "$SKIPPED"
((FAILED == 0))
