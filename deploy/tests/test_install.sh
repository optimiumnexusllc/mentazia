#!/usr/bin/env bash
# install: the whole sequence with doubles, non-interactive, answers file; refusal on unsafe ownership.
# shellcheck source=/dev/null
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

answers() {
	cat >"$SANDBOX/answers.env" <<'A'
DOMAIN=example.org
ACME_EMAIL=ops@example.org
ADMIN_EMAIL=owner@example.org
RESEND_API_KEY=re_abcdefgh12345
A
	chmod 600 "$SANDBOX/answers.env"
	cat >>"$APP/deploy/lib/backup.sh" <<'B'
backup_now() { echo "backup_now $*" >>"$FAKE_LOG"; echo "backup-$1"; }
backup_setup() { BACKUP_LOGROTATE_FILE="$CRON_FILE.logrotate" backup_install_schedule >/dev/null; }
B
}

test_case "installation complète non interactive : étapes dans l'ordre, admin invité, sauvegarde initiale"
answers
out="$(mentazia install --config "$SANDBOX/answers.env" --no-harden 2>&1)"
rc=$?
assert_rc "$rc" 0 || printf '%s\n' "$out" | tail -n 15
assert_contains "$out" "Contrôles préalables" && assert_contains "$out" "Récapitulatif" &&
	assert_contains "$out" "Invitation envoyée à owner@example.org" &&
	assert_contains "$out" "Sauvegarde initiale : backup-initial" && assert_contains "$out" "go-live" &&
	assert_file_contains "$FAKE_LOG" "create-admin.ts --email owner@example.org --delivery email" &&
	assert_file_contains "$MENTAZIA_CRON_FILE" "deploy/mentazia.sh\" backup --scheduled" &&
	assert_file_contains "$MENTAZIA_STATE_DIR/history.log" "|install|-|source|ok" &&
	assert_not_contains "$out" "re_abcdefgh12345" && pass

test_case "apt-get attend le verrou de dpkg (unattended-upgrades au premier démarrage d'un VPS)"
answers
mentazia install --config "$SANDBOX/answers.env" --no-harden >/dev/null 2>&1
calls="$(grep '^apt-get ' "$FAKE_LOG")"
[[ -n "$calls" ]] && assert_eq "$(grep -cv -- '-o DPkg::Lock::Timeout=300' <<<"$calls")" 0 "appels apt-get sans délai d'attente du verrou" && pass

test_case "droit de créer des schémas retiré au rôle applicatif dès que le worker a installé pg-boss"
answers
FAKE_PSQL_OUT=t mentazia install --config "$SANDBOX/answers.env" --no-harden >"$SANDBOX/out" 2>&1
rc=$?
up="$(grep -n 'up -d --remove-orphans' "$FAKE_LOG" | head -n 1 | cut -d: -f1)"
again="$(grep -n 'run --rm migrate' "$FAKE_LOG" | tail -n 1 | cut -d: -f1)"
assert_rc "$rc" 0 && [[ -n "$up" && -n "$again" ]] && ((again > up)) &&
	assert_file_contains "$SANDBOX/out" "droit de créer des schémas retiré" && pass

test_case "installation par archive sans dépôt des versions connu : refus, jamais de bascule vers source"
answers
echo 0.1.0 >"$APP/VERSION"
out="$(mentazia install --config "$SANDBOX/answers.env" --no-harden 2>&1)"
assert_rc $? 1 && assert_contains "$out" "RELEASE_REPO" && ! grep -q "compose.* build" "$FAKE_LOG" &&
	assert_not_contains "$out" "Construction des images" && pass

test_case "dossier d'installation avec une espace : refus (lignes cron)"
answers
mv "$APP" "$SANDBOX/mon app"
APP="$SANDBOX/mon app"
out="$(mentazia install --config "$SANDBOX/answers.env" --no-harden 2>&1)"
assert_rc $? 1 && assert_contains "$out" "ni espace" && ! grep -q "apt-get" "$FAKE_LOG" && pass

test_case "relancer install ne casse rien (idempotent)"
answers
mentazia install --config "$SANDBOX/answers.env" --no-harden >/dev/null 2>&1
env1="$(sha256sum <"$APP/.env")"
FAKE_PSQL_OUT=1 mentazia install --config "$SANDBOX/answers.env" --no-harden >"$SANDBOX/out2" 2>&1
assert_rc $? 0 && assert_eq "$(sha256sum <"$APP/.env")" "$env1" ".env" &&
	assert_file_contains "$SANDBOX/out2" "déjà en place" && assert_eq "$(wc -l <"$FAKE_STATE/web.list")" 1 "conteneurs web" && pass

test_case "préflight en échec : rien n'est installé"
answers
printf 'MemTotal: 900000 kB\nSwapTotal: 0 kB\n' >"$SANDBOX/meminfo"
out="$(mentazia install --config "$SANDBOX/answers.env" --no-harden 2>&1)"
assert_rc $? 1 && assert_contains "$out" "Contrôles préalables en échec" && ! grep -q "apt-get" "$FAKE_LOG" && [[ ! -f "$APP/.env" ]] && pass

test_case "dossier modifiable par un autre compte : refus (pas d'escalade via la tâche cron root)"
answers
chmod g+w "$APP/deploy/lib/app.sh"
out="$(mentazia install --config "$SANDBOX/answers.env" --no-harden 2>&1)"
assert_rc $? 1 && assert_contains "$out" "chown -R root:root" && ! grep -q "apt-get" "$FAKE_LOG" && pass

finish
