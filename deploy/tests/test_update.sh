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
backup_restore() { echo "backup_restore $*" >>"$FAKE_LOG"; [[ "${FAKE_RESTORE_FAIL:-0}" != 1 ]]; }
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
release_target() {
	[[ -n "${1:-}" ]] && { echo "$1"; return 0; }
	[[ "${FAKE_TARGET_FAIL:-0}" == 1 ]] && return 1
	echo 2.0.0
}
release_fetch() { echo "release_fetch $*" >>"$FAKE_LOG"; }
release_activate() {
	[[ "$1" == "${FAKE_ACTIVATE_FAIL:-none}" ]] && return 1
	[[ "$(release_current)" == "$1" ]] || set_env MENTAZIA_PREVIOUS_VERSION "$(release_current)"
	set_env MENTAZIA_VERSION "$1"; echo "release_activate $*" >>"$FAKE_LOG"
}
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

# An install from a release archive: no .git, VERSION written by get.sh, and a release of the next
# version whose archive holds these same scripts (with the doubles) and a recognisable compose file.
archive_install() {
	local from="$1" next="$2" src
	prepare
	stub_release
	printf 'MENTAZIA_VERSION=%s\nMENTAZIA_RELEASE_REPO=owner/mentazia\n' "$from" >>"$APP/.env"
	echo "v$from" >"$APP/VERSION"
	rm -f "$FAKE_STATE/web.list" && start_web
	src="$SANDBOX/src/mentazia-$next"
	mkdir -p "$src" "$SANDBOX/release"
	cp -a "$APP/." "$src/"
	rm -f "$src/.env" "$src/.env.app"
	echo "# version $next" >>"$src/docker-compose.mentazia.yml"
	echo "$next" >"$src/VERSION"
	tar -czf "$SANDBOX/release/mentazia-v$next.tar.gz" -C "$SANDBOX/src" "mentazia-$next"
	(cd "$SANDBOX/release" && sha256sum "mentazia-v$next.tar.gz" >checksums.txt)
	echo '{}' >"$SANDBOX/release/checksums.txt.sigstore.json"
	export FAKE_RELEASE_DIR="$SANDBOX/release" MENTAZIA_COSIGN="$TESTS_DIR/bin-cosign/cosign"
}

test_case "archive sans git : update récupère les fichiers de la version (dépôt lu dans .env) puis s'arrête si déjà à jour"
archive_install 1.0.0 2.0.0
out="$(mentazia update 2.0.0 2>&1)"
rc=$?
assert_rc "$rc" 0 || printf '%s\n' "$out" | tail -n 8
assert_eq "$(cat "$APP/VERSION")" 2.0.0 "VERSION" && assert_file_contains "$APP/docker-compose.mentazia.yml" "# version 2.0.0" &&
	assert_file_contains "$FAKE_LOG" "certificate-identity https://github.com/owner/mentazia/" &&
	assert_eq "$(running_labels)" "rel-2.0.0" "conteneurs web" && : >"$FAKE_LOG" &&
	out="$(FAKE_UNREACHABLE=releases/download mentazia update 2.0.0 2>&1)" && assert_contains "$out" "Déjà à jour" &&
	! grep -q "releases/download" "$FAKE_LOG" && pass
unset FAKE_RELEASE_DIR MENTAZIA_COSIGN

test_case "migrations en échec : fichiers de déploiement et .env d'avant remis, un redémarrage relance l'ancienne version"
archive_install 1.0.0 2.0.0
env_before="$(grep -v '^MENTAZIA_APP_ENV_FILE=' "$APP/.env")"
out="$(MENTAZIA_REPO=owner/mentazia FAKE_MIGRATE_RC=1 mentazia update 2.0.0 2>&1)"
assert_rc $? 1 && assert_eq "$(cat "$APP/VERSION")" v1.0.0 "VERSION" &&
	! grep -q "# version 2.0.0" "$APP/docker-compose.mentazia.yml" &&
	assert_eq "$(grep -v '^MENTAZIA_APP_ENV_FILE=' "$APP/.env")" "$env_before" ".env" &&
	! grep -q '^POSTGRES_APP_PASSWORD=' "$APP/.env" &&
	mentazia restart >/dev/null 2>&1 && assert_eq "$(running_labels)" "rel-1.0.0" "conteneurs web après restart" && pass
unset FAKE_RELEASE_DIR MENTAZIA_COSIGN

test_case "version publiée inconnue (GitHub injoignable) : arrêt sans rien changer, jamais de repli vers « source »"
prepare
stub_release
echo "MENTAZIA_VERSION=1.0.0" >>"$APP/.env"
env_before="$(cat "$APP/.env")"
out="$(FAKE_TARGET_FAIL=1 mentazia update 2>&1)"
assert_rc $? 1 && assert_contains "$out" "Version publiée inconnue" && assert_not_contains "$out" "→ source" &&
	assert_eq "$(cat "$APP/.env")" "$env_before" ".env" && ! grep -q backup_now "$FAKE_LOG" && [[ ! -f "$FAKE_STATE/builds" ]] &&
	v="$(FAKE_TARGET_FAIL=1 mentazia version 2>&1)" && assert_contains "$v" "inconnue" && pass

test_case "changement de mode (version publiée → source) refusé sans --force"
prepare
stub_release
echo "MENTAZIA_VERSION=1.0.0" >>"$APP/.env"
out="$(mentazia update source 2>&1)"
assert_rc $? 1 && assert_contains "$out" "--force" && ! grep -q backup_now "$FAKE_LOG" && [[ ! -f "$FAKE_STATE/builds" ]] && pass

test_case "rollback en échec : le .env désigne toujours la version en service"
prepare
stub_release
echo "MENTAZIA_VERSION=1.0.0" >>"$APP/.env"
rm -f "$FAKE_STATE/web.list" && start_web
mentazia update 2.0.0 >/dev/null 2>&1
out="$(FAKE_BROKEN="rel-1.0.0" mentazia rollback --yes 2>&1)"
assert_rc $? 1 && assert_eq "$(grep '^MENTAZIA_VERSION=' "$APP/.env")" "MENTAZIA_VERSION=2.0.0" "version" &&
	assert_eq "$(running_labels)" "rel-2.0.0" "conteneurs web" && pass

lock_holders() {
	local fd
	for fd in /proc/[0-9]*/fd/*; do
		[[ "$(readlink "$fd" 2>/dev/null)" == "$MENTAZIA_LOCK_FILE" ]] && echo "${fd#/proc/}" | cut -d/ -f1
	done | sort -u
}

test_case "échec pendant la mesure de coupure : la sonde s'arrête et libère le verrou"
prepare
stub_release
echo "MENTAZIA_VERSION=1.0.0" >>"$APP/.env"
out="$(FAKE_PROBE_RC=0 FAKE_ACTIVATE_FAIL=2.0.0 mentazia update 2.0.0 2>&1)"
rc=$?
sleep 0.3
mapfile -t holders < <(lock_holders)
((${#holders[@]} == 0)) || kill "${holders[@]}" 2>/dev/null
assert_rc "$rc" 1 && assert_eq "${holders[*]}" "" "processus gardant le verrou" && flock -n "$MENTAZIA_LOCK_FILE" true && pass

test_case "restauration de la base en échec pendant le retour arrière : enregistrée comme telle"
prepare
out="$(FAKE_BROKEN="build*" FAKE_RESTORE_FAIL=1 mentazia update --restore-db-on-failure 2>&1)"
assert_rc $? 1 && assert_file_contains "$MENTAZIA_STATE_DIR/history.log" "rolled-back+db-restore-failed" &&
	! grep -q "|rolled-back+db-restored$" "$MENTAZIA_STATE_DIR/history.log" && pass

test_case "worker qui ne démarre pas ou reste en mauvaise santé : retour arrière"
prepare
out="$(FAKE_WORKER_UP_RC=1 mentazia update 2>&1)"
rc1=$?
out2="$(FAKE_WORKER_HEALTH=unhealthy mentazia update 2>&1)"
rc2=$?
assert_rc "$rc1" 1 && assert_contains "$out" "Retour automatique" && assert_rc "$rc2" 1 && assert_contains "$out2" "worker" &&
	assert_eq "$(grep -c '|rolled-back$' "$MENTAZIA_STATE_DIR/history.log")" 2 "retours arrière" && pass

test_case "une seule opération à la fois (verrou)"
prepare
mkdir -p "$(dirname "$MENTAZIA_LOCK_FILE")"
exec 8>"$MENTAZIA_LOCK_FILE"
flock 8
out="$(mentazia update 2>&1)"
assert_rc $? 1 && assert_contains "$out" "Une autre opération" && pass
exec 8>&-

finish
