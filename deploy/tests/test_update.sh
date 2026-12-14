#!/usr/bin/env bash
# update / rollback: mandatory backup, zero-downtime switch, automatic rollback when health fails.
# shellcheck source=/dev/null
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

# Stand-ins for the other experts' modules, following the shared contract.
stub_modules() {
	cat >>"$APP/deploy/lib/backup.sh" <<'B'
backup_now() {
	echo "backup_now $*" >>"$FAKE_LOG"
	[[ "${FAKE_BACKUP_FAIL:-0}" == 1 ]] && return 1
	echo "backup-20261214-$1"
}
backup_restore() { echo "backup_restore $*" >>"$FAKE_LOG"; }
backup_latest_ok() { echo "2026-12-14T03:17:00Z"; }
B
	cat >"$APP/deploy/lib/monitor.sh" <<'M'
notify_operator() { echo "notify $1 | $2" >>"$FAKE_LOG"; }
health_check() {
	local last
	last="$(tail -n 1 "$FAKE_STATE/web.list")"
	[[ -n "$last" ]] && ! grep -q "${FAKE_HC_BAD:-none}" "$FAKE_STATE/c_$last"
}
M
}

stub_release() {
	cat >"$APP/deploy/lib/release.sh" <<'R'
release_current() { local v; v="$(get_env MENTAZIA_VERSION)"; echo "${v:-source}"; }
release_target() { echo "${1:-2.0.0}"; }
release_fetch() { echo "release_fetch $*" >>"$FAKE_LOG"; }
release_activate() { set_env MENTAZIA_PREVIOUS_VERSION "$(release_current)"; set_env MENTAZIA_VERSION "$1"; echo "release_activate $*" >>"$FAKE_LOG"; }
release_previous() { get_env MENTAZIA_PREVIOUS_VERSION; }
R
}

running_labels() { local id; while read -r id; do cat "$FAKE_STATE/c_$id"; done <"$FAKE_STATE/web.list" | paste -sd, -; }

prepare() {
	write_env
	stub_modules
	start_web
}

test_case "mise à jour réussie : sauvegarde, bascule sans coupure, un seul conteneur web, notification"
prepare
out="$(mentazia update 2>&1)"
rc=$?
assert_rc "$rc" 0 && assert_file_contains "$FAKE_LOG" "backup_now pre-update" &&
	assert_eq "$(running_labels)" "build1" "conteneurs web" &&
	assert_file_contains "$FAKE_LOG" "--scale web=2" &&
	assert_file_contains "$FAKE_LOG" "notify Mise à jour réussie" &&
	assert_file_contains "$MENTAZIA_STATE_DIR/history.log" "|update|source|source|ok" && pass

test_case "santé en échec : retour arrière automatique vers les images précédentes"
prepare
export FAKE_BROKEN="build*"
out="$(mentazia update 2>&1)"
rc=$?
assert_rc "$rc" 1 && assert_contains "$out" "Retour automatique" &&
	assert_contains "$out" "ne sont PAS annulées automatiquement" &&
	assert_eq "$(running_labels)" "good0" "conteneurs web" &&
	assert_file_contains "$MENTAZIA_STATE_DIR/history.log" "rolled-back" &&
	assert_file_contains "$FAKE_LOG" "notify Mise à jour annulée" &&
	! grep -q "backup_restore" "$FAKE_LOG" && pass
unset FAKE_BROKEN

test_case "restauration de la base seulement sur accord explicite (--restore-db-on-failure)"
prepare
export FAKE_BROKEN="build*"
out="$(mentazia update --restore-db-on-failure 2>&1)"
assert_rc $? 1 && assert_file_contains "$FAKE_LOG" "backup_restore backup-20261214-pre-update" &&
	assert_file_contains "$MENTAZIA_STATE_DIR/history.log" "rolled-back+db-restored" && pass
unset FAKE_BROKEN

test_case "contrôle de santé externe (health_check) en échec après bascule : retour arrière"
prepare
export FAKE_HC_BAD="build"
out="$(mentazia update 2>&1)"
assert_rc $? 1 && assert_contains "$out" "contrôle de santé échoue" && assert_eq "$(running_labels)" "good0" "conteneurs web" && pass
unset FAKE_HC_BAD

test_case "migrations en échec : retour arrière, l'ancien conteneur n'a jamais été arrêté"
prepare
export FAKE_MIGRATE_RC=1
out="$(mentazia update 2>&1)"
assert_rc $? 1 && assert_contains "$out" "migrations de la base ont échoué" && assert_eq "$(cat "$FAKE_STATE/web.list")" "web1" "conteneur" && pass
unset FAKE_MIGRATE_RC

test_case "sauvegarde impossible : mise à jour refusée avant toute modification"
prepare
export FAKE_BACKUP_FAIL=1
out="$(mentazia update 2>&1)"
assert_rc $? 1 && assert_contains "$out" "Sauvegarde impossible" && [[ ! -f "$FAKE_STATE/builds" ]] && pass
unset FAKE_BACKUP_FAIL

test_case "versions publiées : échec de 2.0.0, retour à 1.0.0 enregistré dans .env"
prepare
stub_release
echo "MENTAZIA_VERSION=1.0.0" >>"$APP/.env"
rm -f "$FAKE_STATE/web.list" && start_web
export FAKE_BROKEN="rel-2.0.0"
out="$(mentazia update 2.0.0 2>&1)"
assert_rc $? 1 && assert_file_contains "$FAKE_LOG" "release_fetch 2.0.0" &&
	assert_eq "$(grep '^MENTAZIA_VERSION=' "$APP/.env")" "MENTAZIA_VERSION=1.0.0" "version" &&
	assert_eq "$(running_labels)" "rel-1.0.0" "conteneurs web" && pass
unset FAKE_BROKEN

test_case "rollback explicite et commande version"
prepare
stub_release
echo "MENTAZIA_VERSION=1.0.0" >>"$APP/.env"
rm -f "$FAKE_STATE/web.list" && start_web
mentazia update 2.0.0 >/dev/null 2>&1
assert_eq "$(running_labels)" "rel-2.0.0" "après mise à jour" &&
	out="$(mentazia rollback --yes 2>&1)" && assert_eq "$(running_labels)" "rel-1.0.0" "après retour arrière" &&
	v="$(mentazia version --json)" && assert_eq "$(jq -r .current <<<"$v")" "1.0.0" "version en service" &&
	assert_eq "$(jq -r .last_backup <<<"$v")" "2026-12-14T03:17:00Z" "dernière sauvegarde" && pass

test_case "déjà à jour : rien n'est fait"
prepare
stub_release
echo "MENTAZIA_VERSION=2.0.0" >>"$APP/.env"
out="$(mentazia update 2.0.0 2>&1)"
assert_rc $? 0 && assert_contains "$out" "Déjà à jour" && ! grep -q backup_now "$FAKE_LOG" && pass

test_case "une seule opération à la fois (verrou)"
prepare
mkdir -p "$(dirname "$MENTAZIA_LOCK_FILE")"
exec 8>"$MENTAZIA_LOCK_FILE"
flock 8
out="$(mentazia update 2>&1)"
assert_rc $? 1 && assert_contains "$out" "Une autre opération" && pass
exec 8>&-

finish
