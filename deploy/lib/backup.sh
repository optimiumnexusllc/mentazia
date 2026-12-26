#!/usr/bin/env bash
# shellcheck shell=bash disable=SC2034
# Backups: a consistent PostgreSQL dump, the .env file and the Caddy certificates, encrypted
# by restic into a local repository and an S3-compatible bucket; verify, restore and disaster
# recovery on a new server.
# Part of deploy/mentazia.sh — sourced, never run directly.
#
# Contract for the other modules:
#   backup_now <label>   full backup; prints its id (YYYYMMDD-HHMMSS, UTC) as the last line of
#                        stdout; 0 once the local copy is written (the off-site copy failing is
#                        recorded in the state and alerted by the nightly run), 1 otherwise
#   backup_restore <id>  cmd_restore without exiting the caller (honours ASSUME_YES / NONINTERACTIVE)
#   backup_latest_ok     date (ISO 8601, UTC) of the last fully successful backup, 1 if none
#   backup_verify [id]   restores the backup into a throwaway PostgreSQL and checks it, 0/1
#
# Every function checks its own failures explicitly: callers use `|| …`, which turns errexit off.

RESTIC_PINNED_VERSION="0.19.0"
RESTIC_MIN_VERSION="0.16.0"
BACKUP_PASSWORD_FILE="${BACKUP_PASSWORD_FILE:-/etc/mentazia/backup-password}"
BACKUP_LOG_FILE="${BACKUP_LOG_FILE:-/var/log/mentazia-backup.log}"
BACKUP_LOGROTATE_FILE="${BACKUP_LOGROTATE_FILE:-/etc/logrotate.d/mentazia-backup}"
BACKUP_DB_NAME="${BACKUP_DB_NAME:-mentazia}"
BACKUP_DB_USER="${BACKUP_DB_USER:-mentazia}"
BACKUP_HEALTH_TIMEOUT="${BACKUP_HEALTH_TIMEOUT:-300}"
BACKUP_KEY_TABLES="user organization member brands prompts prompt_runs citations reports subscription secrets"

_bk_ok() { ok "$@" >&2; }
_bk_step() { step "$@" >&2; }
_bk_err() { printf '%s✖ %s%s\n' "$RED" "$*" "$RESET" >&2; }

# Settings come from the environment first (disaster recovery, automation), then from the .env.
_bk_cfg() {
	local value="${!1:-}"
	[[ -n "$value" ]] || value="$(get_env "$1")"
	printf '%s' "${value:-${2:-}}"
}

_bk_state() { printf '%s/state/%s' "$BACKUP_DIR" "$1"; }

_bk_dirs() {
	install -d -m 700 "$BACKUP_DIR" "$BACKUP_DIR/state" "$BACKUP_DIR/manifests" "$BACKUP_DIR/tmp" || return 1
}

_restic_sha256() {
	case "$1" in
	amd64) echo 13176fe6d89d4357947a2cd107218ab2873a5f9d8e1ac2d4cd1c8e07e6839c21 ;;
	arm64) echo e522ce6bf748d753fee8093e8ec59359972cf5b6bc65fc7c7cf38ae952351d91 ;;
	*) return 1 ;;
	esac
}

_bk_restic_usable() {
	local version
	version="$(restic version 2>/dev/null | awk '{ print $2 }')" || return 1
	[[ -n "$version" ]] || return 1
	[[ "$(printf '%s\n%s\n' "$RESTIC_MIN_VERSION" "$version" | sort -V | head -n 1)" == "$RESTIC_MIN_VERSION" ]]
}

# Installs the pinned restic release; the download is checked against the SHA-256 kept in this file.
backup_install_restic() {
	if _bk_restic_usable; then
		return 0
	fi
	local arch sha tmp url
	case "$(uname -m)" in
	x86_64 | amd64) arch=amd64 ;;
	aarch64 | arm64) arch=arm64 ;;
	*) arch="$(uname -m)" ;;
	esac
	sha="$(_restic_sha256 "$arch")" || {
		_bk_err "Architecture $arch non prise en charge : installez restic $RESTIC_MIN_VERSION ou plus récent à la main."
		return 1
	}
	command -v bunzip2 >/dev/null 2>&1 || apt-get -o DPkg::Lock::Timeout=300 install -y -qq bzip2 >/dev/null 2>&1 || true
	tmp="$(mktemp -d)" || return 1
	url="https://github.com/restic/restic/releases/download/v$RESTIC_PINNED_VERSION/restic_${RESTIC_PINNED_VERSION}_linux_$arch.bz2"
	if ! curl -fsSL --max-time 300 -o "$tmp/restic.bz2" "$url"; then
		rm -rf "$tmp"
		_bk_err "Téléchargement de restic impossible ($url)."
		return 1
	fi
	if ! printf '%s  %s\n' "$sha" "$tmp/restic.bz2" | sha256sum -c --quiet >/dev/null 2>&1; then
		rm -rf "$tmp"
		_bk_err "Somme de contrôle de restic invalide : fichier refusé (téléchargement altéré ?)."
		return 1
	fi
	if ! { bunzip2 "$tmp/restic.bz2" && install -m 755 "$tmp/restic" /usr/local/bin/restic; }; then
		rm -rf "$tmp"
		_bk_err "Installation de restic impossible."
		return 1
	fi
	rm -rf "$tmp"
	_bk_ok "restic $RESTIC_PINNED_VERSION installé (somme SHA-256 vérifiée)"
}

# ── Mot de passe du dépôt ───────────────────────────────────────────────────
# 40 characters from an alphabet without look-alikes, in groups of five: easy to copy on paper.
_bk_new_password() {
	local chars=""
	while ((${#chars} < 40)); do
		chars+="$(openssl rand 512 | LC_ALL=C tr -dc 'A-HJ-NP-Za-km-z2-9')"
	done
	printf '%s' "${chars:0:40}" | sed 's/.\{5\}/&-/g; s/-$//'
}

backup_ensure_password() {
	[[ -s "$BACKUP_PASSWORD_FILE" ]] && return 0
	install -d -m 700 "$(dirname "$BACKUP_PASSWORD_FILE")" || return 1
	(
		umask 077
		_bk_new_password >"$BACKUP_PASSWORD_FILE"
	) || return 1
	chmod 600 "$BACKUP_PASSWORD_FILE"
	_bk_ok "Mot de passe des sauvegardes généré ($BACKUP_PASSWORD_FILE, lisible par root seulement)"
}

_bk_password_shown() { [[ -f "$BACKUP_PASSWORD_FILE.shown" ]]; }

_bk_print_recovery_sheet() {
	local remote
	remote="$(backup_remote_repo 2>/dev/null || echo "(aucun : configurez-en un, voir docs/exploitation/sauvegardes.md)")"
	cat <<EOF

${BOLD}══════════════ FICHE DE SECOURS MENTAZIA : À CONSERVER HORS DU SERVEUR ══════════════${RESET}

  Mot de passe des sauvegardes :

      ${BOLD}$(cat "$BACKUP_PASSWORD_FILE")${RESET}

  Stockage distant : $remote
  Région           : $(_bk_cfg BACKUP_S3_REGION "(par défaut)")
  Identifiant clé  : $(_bk_cfg BACKUP_S3_ACCESS_KEY_ID "(aucun)")

  ${YELLOW}Sans ce mot de passe, les sauvegardes sont illisibles, par vous comme par nous :
  personne ne peut le retrouver. Notez-le dans un gestionnaire de mots de passe ou sur
  papier, avec l'accès à votre compte de stockage (B2, R2, Scaleway…).${RESET}

  Reprise sur un serveur neuf : sudo ./deploy/mentazia.sh restore --from-remote
${BOLD}═══════════════════════════════════════════════════════════════════════════════════════${RESET}

EOF
}

# Shown once, in a terminal only: never written to a log by the nightly job or a piped install.
backup_show_password_once() {
	_bk_password_shown && return 0
	if [[ ! -t 0 || ! -t 1 ]]; then
		warn "Mot de passe des sauvegardes jamais affiché : dans un terminal, lancez « sudo $APP_DIR/deploy/mentazia.sh backup password » et notez-le hors du serveur."
		return 0
	fi
	_bk_print_recovery_sheet
	local answer=""
	while [[ "$answer" != "NOTÉ" && "$answer" != "NOTE" ]]; do
		read -r -p "  Tapez NOTÉ quand le mot de passe est conservé hors du serveur : " answer || return 1
	done
	touch "$BACKUP_PASSWORD_FILE.shown"
	chmod 600 "$BACKUP_PASSWORD_FILE.shown"
	# Clears the screen and the scrollback so the password does not linger in the terminal.
	printf '\033[3J\033[H\033[2J'
	ok "Fiche de secours notée : elle ne sera plus affichée automatiquement."
}

backup_password_cmd() {
	require_root
	[[ -s "$BACKUP_PASSWORD_FILE" ]] || die "Aucun mot de passe de sauvegarde : lancez « sudo ./deploy/mentazia.sh backup setup »."
	[[ -t 0 && -t 1 ]] || die "À lancer dans un terminal interactif (le mot de passe n'est jamais écrit dans un journal)."
	if _bk_password_shown; then
		warn "Le mot de passe a déjà été affiché une fois. Ne l'affichez à nouveau que si vous l'avez perdu."
		local answer
		read -r -p "  Tapez AFFICHER pour l'afficher à nouveau : " answer
		[[ "$answer" == "AFFICHER" ]] || die "Annulé."
		rm -f "$BACKUP_PASSWORD_FILE.shown"
	fi
	backup_show_password_once
}

# ── Dépôts restic ───────────────────────────────────────────────────────────
backup_remote_repo() {
	local raw bucket endpoint prefix
	raw="$(_bk_cfg BACKUP_RESTIC_REPOSITORY)"
	if [[ -n "$raw" ]]; then
		printf '%s' "$raw"
		return 0
	fi
	bucket="$(_bk_cfg BACKUP_S3_BUCKET)"
	[[ -n "$bucket" ]] || return 1
	endpoint="$(_bk_cfg BACKUP_S3_ENDPOINT s3.amazonaws.com)"
	endpoint="${endpoint#https://}"
	endpoint="${endpoint%/}"
	prefix="$(_bk_cfg BACKUP_S3_PREFIX mentazia)"
	printf 's3:https://%s/%s/%s' "$endpoint" "$bucket" "${prefix#/}"
}

backup_remote_configured() { backup_remote_repo >/dev/null 2>&1; }

# Secrets reach restic through its environment, never its command line (visible in ps).
_restic() {
	local where="$1"
	shift
	(
		unset RESTIC_PASSWORD RESTIC_PASSWORD_COMMAND
		export RESTIC_PASSWORD_FILE="$BACKUP_PASSWORD_FILE"
		if [[ "$where" == local ]]; then
			export RESTIC_REPOSITORY="$BACKUP_DIR/restic"
		else
			RESTIC_REPOSITORY="$(backup_remote_repo)" || exit 2
			AWS_ACCESS_KEY_ID="$(_bk_cfg BACKUP_S3_ACCESS_KEY_ID)"
			AWS_SECRET_ACCESS_KEY="$(_bk_cfg BACKUP_S3_SECRET_ACCESS_KEY)"
			AWS_DEFAULT_REGION="$(_bk_cfg BACKUP_S3_REGION)"
			export RESTIC_REPOSITORY AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY
			if [[ -n "$AWS_DEFAULT_REGION" ]]; then export AWS_DEFAULT_REGION; else unset AWS_DEFAULT_REGION; fi
		fi
		exec restic "$@"
	)
}

_bk_where_name() { [[ "$1" == local ]] && echo "local" || echo "distant"; }

_bk_init_repo() {
	local where="$1" out
	if _restic "$where" cat config >/dev/null 2>&1; then
		return 0
	fi
	if out="$(_restic "$where" init 2>&1)"; then
		_bk_ok "Dépôt de sauvegarde $(_bk_where_name "$where") initialisé (chiffrement AES-256)"
		return 0
	fi
	_bk_err "Dépôt $(_bk_where_name "$where") inaccessible : $(printf '%s' "$out" | tail -n 3)"
	return 1
}

# Restic, password and repositories ready; the first run on an older install sets everything up.
_bk_prepare() {
	_bk_dirs || return 1
	backup_install_restic || return 1
	backup_ensure_password || return 1
	_bk_init_repo local || return 1
	if ! grep -qs '^# >>> sauvegardes' "${CRON_FILE:-/etc/cron.d/mentazia}" && [[ $EUID -eq 0 ]]; then
		backup_install_schedule >&2 || true
	fi
}

# ── Contenu d'une sauvegarde ────────────────────────────────────────────────
_bk_psql() { compose exec -T postgres psql -U "$BACKUP_DB_USER" -d "${1:-$BACKUP_DB_NAME}" -tAq -v ON_ERROR_STOP=1; }

# One JSON line: server version, table count, Drizzle migrations and row counts of key tables.
_bk_facts_sql() {
	local tables names
	read -ra names <<<"$BACKUP_KEY_TABLES"
	tables="$(printf "'%s'," "${names[@]}")"
	cat <<SQL
SELECT json_build_object(
  'server_version', current_setting('server_version'),
  'size_bytes', pg_database_size(current_database()),
  'tables', (SELECT count(*) FROM pg_tables WHERE schemaname = 'public'),
  'migrations', CASE WHEN to_regclass('drizzle.__drizzle_migrations') IS NULL THEN '0:'
    ELSE (xpath('/row/c/text()', query_to_xml('SELECT count(*) || '':'' || coalesce(max(created_at)::text, '''') AS c FROM drizzle.__drizzle_migrations', false, true, '')))[1]::text END,
  'rows', (SELECT coalesce(json_object_agg(t, (xpath('/row/c/text()', query_to_xml(format('SELECT count(*) AS c FROM public.%I', t), false, true, '')))[1]::text::bigint), '{}'::json)
    FROM unnest(ARRAY[${tables%,}]) AS t WHERE to_regclass(format('public.%I', t)) IS NOT NULL)
)::text;
SQL
}

_bk_pg_dump() {
	compose exec -T postgres pg_dump -U "$BACKUP_DB_USER" -d "$BACKUP_DB_NAME" \
		--format=custom --compress=0 --no-owner --no-privileges "$@"
}

# The facts and the dump read the same exported snapshot, so the row counts in the manifest are
# exactly those of the dump. The dump is left uncompressed on purpose: restic compresses it (zstd)
# and deduplicates it against the previous nights, which a pre-compressed dump would defeat.
_bk_dump_database() {
	local dir="$1" snapshot="" facts="" rc=0 pid wfd rfd
	# A psql session kept open on two FIFOs holds the exported snapshot while pg_dump reads it.
	mkfifo -m 600 "$dir/.psql-in" "$dir/.psql-out" || return 1
	_bk_psql <"$dir/.psql-in" >"$dir/.psql-out" 2>&1 &
	pid=$!
	exec {wfd}>"$dir/.psql-in" {rfd}<"$dir/.psql-out"
	printf 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;\nSELECT pg_export_snapshot();\n' >&"$wfd"
	read -r -t 60 snapshot <&"$rfd" || snapshot=""
	if [[ "$snapshot" =~ ^[0-9A-Fa-f-]+$ ]]; then
		{
			_bk_facts_sql | tr '\n' ' '
			printf '\n'
		} >&"$wfd"
		read -r -t 900 facts <&"$rfd" || facts=""
		_bk_pg_dump --snapshot="$snapshot" >"$dir/database.dump" {wfd}>&- {rfd}<&- || rc=1
		printf 'COMMIT;\n' >&"$wfd"
	else
		rc=2
	fi
	exec {wfd}>&- {rfd}<&-
	wait "$pid" 2>/dev/null || true
	rm -f "$dir/.psql-in" "$dir/.psql-out"
	if ((rc == 2)); then
		warn "Instantané PostgreSQL indisponible : sauvegarde sans instantané partagé (comptes approximatifs)."
		_bk_pg_dump >"$dir/database.dump" || rc=1
		[[ "$rc" == 1 ]] || { facts="$(_bk_facts_sql | _bk_psql)" && rc=3; }
	fi
	if [[ "$rc" == 1 || ! -s "$dir/database.dump" || "$facts" != "{"* ]]; then
		_bk_err "Export de la base impossible (pg_dump)."
		return 1
	fi
	printf '{"consistent": %s, "facts": %s}\n' "$([[ "$rc" == 0 ]] && echo true || echo false)" "$facts" >"$dir/database.json"
}

_bk_copy_env() {
	[[ -f "$ENV_FILE" ]] || {
		_bk_err "Fichier .env introuvable ($ENV_FILE)."
		return 1
	}
	install -m 600 "$ENV_FILE" "$1/mentazia.env"
}

# Certificates can be issued again, so a failure here only warns (and the manifest says so).
_bk_dump_caddy() {
	if compose run --rm --no-deps -T --entrypoint tar caddy -czf - -C /data . >"$1/caddy-data.tar.gz" 2>/dev/null &&
		[[ -s "$1/caddy-data.tar.gz" ]]; then
		return 0
	fi
	rm -f "$1/caddy-data.tar.gz"
	warn "Certificats HTTPS (Caddy) non sauvegardés : ils seront redemandés à Let's Encrypt en cas de reprise."
	return 0
}

_bk_app_version() {
	if declare -F release_current >/dev/null; then
		release_current 2>/dev/null && return 0
	fi
	local version
	version="$(get_env MENTAZIA_VERSION)"
	if [[ -z "$version" || "$version" == source ]] && [[ -d "$APP_DIR/.git" ]]; then
		version="source@$(git -C "$APP_DIR" rev-parse --short HEAD 2>/dev/null || echo inconnu)"
	fi
	printf '%s' "${version:-source}"
}

_bk_write_manifest() {
	local dir="$1" id="$2" label="$3"
	python3 - "$dir" "$id" "$label" "$(_bk_app_version)" "$APP_DIR/packages/lib/src/db/migrations/meta/_journal.json" "$(hostname)" <<'PY' || return 1
import datetime, hashlib, json, os, sys

directory, backup_id, label, version, journal_path, host = sys.argv[1:7]
db = json.load(open(os.path.join(directory, "database.json")))
facts = db["facts"]
count, _, last = str(facts.get("migrations", "0:")).partition(":")
tag = None
try:
    for entry in json.load(open(journal_path))["entries"]:
        if last and str(entry["when"]) == last:
            tag = entry["tag"]
except (OSError, ValueError, KeyError):
    pass

def digest(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()

files = []
for name in sorted(os.listdir(directory)):
    if name in ("manifest.json", "database.json"):
        continue
    path = os.path.join(directory, name)
    files.append({"name": name, "size": os.path.getsize(path), "sha256": digest(path)})
os.remove(os.path.join(directory, "database.json"))
manifest = {
    "format": 1,
    "id": backup_id,
    "label": label,
    "created_at": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
    "host": host,
    "mentazia_version": version,
    "database": {
        "server_version": facts.get("server_version"),
        "size_bytes": facts.get("size_bytes"),
        "tables": facts.get("tables"),
        "migrations": {"count": int(count or 0), "last_created_at": last or None, "last_tag": tag},
        "rows": facts.get("rows", {}),
        "consistent_snapshot": db["consistent"],
    },
    "files": files,
}
with open(os.path.join(directory, "manifest.json"), "w") as f:
    json.dump(manifest, f, indent=2)
PY
}

# Checks every file of a restored backup against the SHA-256 in its manifest.
_bk_check_files() {
	python3 - "$1" <<'PY'
import hashlib, json, os, sys

directory = sys.argv[1]
manifest = json.load(open(os.path.join(directory, "manifest.json")))
bad = []
for f in manifest["files"]:
    path = os.path.join(directory, f["name"])
    h = hashlib.sha256()
    try:
        with open(path, "rb") as fh:
            for chunk in iter(lambda: fh.read(1 << 20), b""):
                h.update(chunk)
    except OSError:
        bad.append(f["name"] + " (absent)")
        continue
    if h.hexdigest() != f["sha256"] or os.path.getsize(path) != f["size"]:
        bad.append(f["name"])
if bad:
    print("Fichiers altérés : " + ", ".join(bad), file=sys.stderr)
    sys.exit(1)
if "database.dump" not in {f["name"] for f in manifest["files"]}:
    print("La sauvegarde ne contient pas la base de données", file=sys.stderr)
    sys.exit(1)
PY
}

_bk_manifest_field() {
	python3 -c 'import json, sys
m = json.load(open(sys.argv[1]))
for key in sys.argv[2].split("."):
    m = m.get(key) if isinstance(m, dict) else None
print("" if m is None else m)' "$1" "$2"
}

_bk_check_space() {
	local size avail
	size="$(echo "SELECT pg_database_size(current_database());" | _bk_psql 2>/dev/null)" || size=0
	[[ "$size" =~ ^[0-9]+$ ]] || size=0
	avail="$(df -Pk "$BACKUP_DIR" | awk 'NR == 2 { printf "%.0f", $4 * 1024 }')"
	if [[ "$avail" =~ ^[0-9]+$ ]] && ((avail < size * 2 + 104857600)); then
		_bk_err "Espace disque insuffisant dans $BACKUP_DIR : $((avail / 1048576)) Mo libres, $((size * 2 / 1048576 + 100)) Mo nécessaires."
		return 1
	fi
}

# ── Sauvegarde ──────────────────────────────────────────────────────────────
_bk_lock() {
	[[ -n "${BK_LOCK_FD:-}" ]] && return 0
	exec {BK_LOCK_FD}>"$BACKUP_DIR/.lock" || return 1
	flock -w 3600 "$BK_LOCK_FD" || {
		_bk_err "Une autre sauvegarde ou restauration est en cours."
		return 1
	}
}

_bk_keep() {
	local key="$1" default="$2" value
	value="$(_bk_cfg "$key" "$default")"
	[[ "$value" =~ ^[0-9]+[a-z]*$ ]] || value="$default"
	printf '%s' "$value"
}

backup_forget() {
	local where="$1"
	shift
	_restic "$where" forget --quiet --host mentazia --tag mentazia --group-by host \
		--keep-within "$(_bk_keep BACKUP_KEEP_WITHIN 2d)" \
		--keep-daily "$(_bk_keep BACKUP_KEEP_DAILY 7)" \
		--keep-weekly "$(_bk_keep BACKUP_KEEP_WEEKLY 4)" \
		--keep-monthly "$(_bk_keep BACKUP_KEEP_MONTHLY 12)" "$@" >/dev/null
}

_bk_restic_backup() {
	local where="$1" staging="$2" id="$3" label="$4" limit=()
	if [[ "$where" == remote && "$(_bk_cfg BACKUP_UPLOAD_LIMIT_KIB)" =~ ^[0-9]+$ ]]; then
		limit=(--limit-upload "$(_bk_cfg BACKUP_UPLOAD_LIMIT_KIB)")
	fi
	(cd "$staging" && _restic "$where" backup --quiet "${limit[@]}" --host mentazia \
		--tag mentazia --tag "id:$id" --tag "label:$label" .) >/dev/null
}

_bk_record() {
	local name="$1"
	shift
	printf '%s\n' "$*" >"$(_bk_state "$name")"
}

_bk_now_iso() { date -u +%Y-%m-%dT%H:%M:%SZ; }

backup_now() {
	local label="${1:-manuelle}" id staging remote_ok=0
	label="$(printf '%s' "$label" | LC_ALL=C tr -c 'a-zA-Z0-9-' '-')"
	_bk_prepare || return 1
	_bk_lock || return 1
	id="$(date -u +%Y%m%d-%H%M%S)"
	staging="$BACKUP_DIR/staging"
	rm -rf "$staging"
	install -d -m 700 "$staging" || return 1
	_bk_step "Sauvegarde $id ($label)"
	if ! { _bk_check_space && _bk_dump_database "$staging" && _bk_copy_env "$staging" &&
		_bk_dump_caddy "$staging" && _bk_write_manifest "$staging" "$id" "$label"; }; then
		rm -rf "$staging"
		_bk_record last-result "failed $(_bk_now_iso) $id préparation"
		return 1
	fi
	if ! _bk_restic_backup local "$staging" "$id" "$label"; then
		rm -rf "$staging"
		_bk_err "Écriture dans le dépôt local impossible."
		_bk_record last-result "failed $(_bk_now_iso) $id dépôt local"
		return 1
	fi
	cp "$staging/manifest.json" "$BACKUP_DIR/manifests/$id.json"
	_bk_record last-local-ok "$(_bk_now_iso) $id"
	_bk_ok "Sauvegarde chiffrée dans le dépôt local ($(du -sh "$staging" | cut -f1) avant déduplication)"
	if backup_remote_configured; then
		if _bk_init_repo remote && _bk_restic_backup remote "$staging" "$id" "$label"; then
			remote_ok=1
			_bk_record last-remote-ok "$(_bk_now_iso) $id"
			_bk_ok "Copie hors site envoyée ($(backup_remote_repo | sed 's#^s3:https://##'))"
		else
			_bk_err "Copie hors site en échec : la sauvegarde n'existe que sur ce serveur."
		fi
	else
		warn "Aucun stockage distant configuré : sauvegarde conservée sur ce serveur uniquement."
		remote_ok=2
	fi
	rm -rf "$staging"
	backup_forget local || warn "Rotation du dépôt local en échec (sera retentée)."
	((remote_ok == 1)) && { backup_forget remote || warn "Rotation du dépôt distant en échec (sera retentée)."; }
	if ((remote_ok == 0)); then
		_bk_record last-result "partial $(_bk_now_iso) $id copie hors site en échec"
		_bk_write_status
		printf '%s\n' "$id"
		return 0
	fi
	_bk_record last-ok "$(_bk_now_iso) $id"
	_bk_record last-result "ok $(_bk_now_iso) $id"
	_bk_write_status
	printf '%s\n' "$id"
}

backup_latest_ok() {
	local file
	file="$(_bk_state last-ok)"
	[[ -s "$file" ]] || return 1
	cut -d' ' -f1 "$file"
}

# Last restore test, as "<ISO date>|ok" or "<ISO date>|failed" (read by monitor.sh and /admin/instance).
backup_last_verify() {
	local status date _
	read -r status date _ <"$(_bk_state last-verify)" 2>/dev/null || return 1
	[[ -n "$date" ]] || return 1
	printf '%s|%s\n' "$date" "$status"
}

# Machine-readable summary (no secret) for the supervision module and the admin console.
_bk_write_status() {
	python3 - "$BACKUP_DIR/state" "$(backup_remote_configured && echo 1 || echo 0)" "$(_bk_password_shown && echo 1 || echo 0)" <<'PY' || true
import json, os, sys

state, remote, shown = sys.argv[1], sys.argv[2] == "1", sys.argv[3] == "1"
def read(name):
    try:
        parts = open(os.path.join(state, name)).read().split()
    except OSError:
        return None
    return parts or None
def at(parts, index):
    return parts[index] if parts and len(parts) > index else None
last_ok, local_ok, remote_ok = read("last-ok"), read("last-local-ok"), read("last-remote-ok")
result, verify = read("last-result"), read("last-verify")
status = {
    "last_ok_at": at(last_ok, 0), "last_ok_id": at(last_ok, 1),
    "last_local_at": at(local_ok, 0), "last_remote_at": at(remote_ok, 0),
    "last_result": at(result, 0), "last_result_at": at(result, 1),
    "last_verify": at(verify, 0), "last_verify_at": at(verify, 1),
    "remote_configured": remote, "password_acknowledged": shown,
}
tmp = os.path.join(state, "status.json.tmp")
with open(tmp, "w") as f:
    json.dump(status, f, indent=2)
os.replace(tmp, os.path.join(state, "status.json"))
PY
}

# ── Lecture d'une sauvegarde ────────────────────────────────────────────────
# Restores backup <id> (or the latest) from a repository into <target>; prints the folder holding
# manifest.json after checking every file against its SHA-256.
_bk_fetch() {
	local where="$1" id="$2" target="$3" filter="mentazia" dir
	[[ -n "$id" && "$id" != latest ]] && filter="mentazia,id:$id"
	if ! _restic "$where" restore latest --host mentazia --tag "$filter" --target "$target" >/dev/null 2>&1; then
		_bk_err "Sauvegarde ${id:-la plus récente} introuvable ou illisible dans le dépôt $(_bk_where_name "$where") (mot de passe, accès ou identifiant ?)."
		return 1
	fi
	dir="$(find "$target" -name manifest.json -print -quit)"
	dir="${dir%/manifest.json}"
	[[ -n "$dir" && -f "$dir/manifest.json" ]] || {
		_bk_err "Sauvegarde sans manifeste : format inconnu."
		return 1
	}
	_bk_check_files "$dir" || return 1
	printf '%s\n' "$dir"
}

_bk_tmpdir() { mktemp -d "$BACKUP_DIR/tmp/$1.XXXXXX"; }

backup_list() {
	local where=local
	[[ "${1:-}" == --remote ]] && where=remote
	[[ "$where" == local ]] || backup_remote_configured || die "Aucun stockage distant configuré."
	local local_json remote_json="null"
	local_json="$(_restic "$where" snapshots --json --host mentazia --tag mentazia 2>/dev/null)" ||
		die "Dépôt $(_bk_where_name "$where") illisible."
	if [[ "$where" == local ]] && backup_remote_configured; then
		remote_json="$(_restic remote snapshots --json --no-lock --host mentazia --tag mentazia 2>/dev/null)" || remote_json="null"
	fi
	LOCAL_JSON="$local_json" REMOTE_JSON="$remote_json" python3 - "$BACKUP_DIR/manifests" "$where" <<'PY'
import json, os, sys

manifests, where = sys.argv[1], sys.argv[2]
snaps = json.loads(os.environ["LOCAL_JSON"] or "[]") or []
remote = json.loads(os.environ["REMOTE_JSON"] or "null")
def tag(s, prefix):
    return next((t[len(prefix):] for t in s.get("tags") or [] if t.startswith(prefix)), "")
remote_ids = None if remote is None else {tag(s, "id:") for s in remote}
if not snaps:
    print("  Aucune sauvegarde.")
    sys.exit(0)
header = f"  {'Identifiant':<17} {'Date (UTC)':<17} {'Type':<20} {'Version':<22} {'Taille':>9}"
if where == "local":
    header += "  Hors site"
print(header)
for s in sorted(snaps, key=lambda s: s["time"]):
    bid = tag(s, "id:")
    size, version = "", ""
    try:
        m = json.load(open(os.path.join(manifests, bid + ".json")))
        size = f"{sum(f['size'] for f in m['files']) / 1048576:.1f} Mo"
        version = m.get("mentazia_version", "")
    except (OSError, ValueError):
        pass
    line = f"  {bid:<17} {s['time'][:16].replace('T', ' '):<17} {tag(s, 'label:'):<20} {version[:22]:<22} {size:>9}"
    if where == "local":
        line += "  " + ("?" if remote_ids is None else ("oui" if bid in remote_ids else "non"))
    print(line)
PY
}

# ── Vérification par restauration réelle ───────────────────────────────────
_bk_pg_image() {
	local image
	image="$(compose config --format json 2>/dev/null |
		python3 -c 'import json, sys; print(json.load(sys.stdin)["services"]["postgres"]["image"])' 2>/dev/null)" || image=""
	printf '%s' "${image:-postgres:16-alpine}"
}

_bk_compare_facts() {
	python3 - "$1" "$2" <<'PY'
import json, sys

manifest = json.load(open(sys.argv[1]))
got = json.loads(sys.argv[2])
want = manifest["database"]
errors = []
if got.get("tables") != want.get("tables"):
    errors.append(f"tables : {got.get('tables')} au lieu de {want.get('tables')}")
count, _, last = str(got.get("migrations", "0:")).partition(":")
mig = want.get("migrations", {})
if int(count or 0) != mig.get("count") or (last or None) != mig.get("last_created_at"):
    errors.append(f"migrations : {count} au lieu de {mig.get('count')}")
exact = want.get("consistent_snapshot", False)
for table, expected in (want.get("rows") or {}).items():
    actual = (got.get("rows") or {}).get(table)
    if actual != expected:
        message = f"{table} : {actual} lignes au lieu de {expected}"
        if exact:
            errors.append(message)
        else:
            print("  ⚠ " + message + " (sauvegarde sans instantané partagé)")
rows = ", ".join(f"{t} {n}" for t, n in sorted((want.get("rows") or {}).items()))
if errors:
    for e in errors:
        print("  ✖ " + e)
    sys.exit(1)
print(f"  ✔ {want.get('tables')} tables, {mig.get('count')} migrations ({mig.get('last_tag') or mig.get('last_created_at')})")
print(f"  ✔ lignes : {rows}")
PY
}

_bk_check_env_file() {
	local file="$1" key
	for key in POSTGRES_PASSWORD BETTER_AUTH_SECRET ELMO_ENCRYPTION_KEY; do
		grep -qE "^$key=.+" "$file" || {
			_bk_err ".env de la sauvegarde incomplet : $key absent."
			return 1
		}
	done
}

# Restores into a throwaway PostgreSQL (same image, no network) and compares with the manifest.
_bk_verify_in_container() {
	local dir="$1" ctr="$2" image facts ready=0
	image="$(_bk_pg_image)"
	if ! docker run -d --rm --name "$ctr" --network none -e POSTGRES_USER=mentazia -e POSTGRES_DB=mentazia \
		-e POSTGRES_HOST_AUTH_METHOD=trust "$image" >/dev/null; then
		_bk_err "PostgreSQL temporaire impossible à démarrer ($image)."
		return 1
	fi
	# TCP on 127.0.0.1 only answers once the image's init phase is over.
	for _ in $(seq 1 90); do
		if docker exec "$ctr" pg_isready -h 127.0.0.1 -U mentazia -d mentazia -q >/dev/null 2>&1; then
			ready=1
			break
		fi
		sleep 1
	done
	((ready)) || {
		_bk_err "PostgreSQL temporaire pas prêt après 90 secondes."
		return 1
	}
	if ! docker exec -i "$ctr" pg_restore -h 127.0.0.1 -U mentazia -d mentazia --no-owner --no-privileges \
		--exit-on-error <"$dir/database.dump" >/dev/null; then
		_bk_err "pg_restore a échoué : la sauvegarde de la base n'est pas restaurable."
		return 1
	fi
	_bk_ok "Base restaurée dans un PostgreSQL temporaire"
	facts="$(_bk_facts_sql | docker exec -i "$ctr" psql -h 127.0.0.1 -U mentazia -d mentazia -tAq -v ON_ERROR_STOP=1)" || {
		_bk_err "Lecture de la base restaurée impossible."
		return 1
	}
	_bk_compare_facts "$dir/manifest.json" "$facts" >&2
}

backup_verify() {
	local id="${1:-latest}" where="${2:-local}" tmp dir ctr rc=0
	_bk_dirs || return 1
	_bk_restic_usable || backup_install_restic || return 1
	tmp="$(_bk_tmpdir verify)" || return 1
	ctr="mentazia_verify_$(date +%s)_$$"
	_bk_step "Vérification de la sauvegarde ${id/latest/la plus récente} (dépôt $(_bk_where_name "$where"))"
	if dir="$(_bk_fetch "$where" "$id" "$tmp")"; then
		id="$(_bk_manifest_field "$dir/manifest.json" id)"
		_bk_ok "Sauvegarde $id lue et déchiffrée, sommes SHA-256 conformes"
		_bk_check_env_file "$dir/mentazia.env" || rc=1
		if [[ -f "$dir/caddy-data.tar.gz" ]] && ! tar -tzf "$dir/caddy-data.tar.gz" >/dev/null 2>&1; then
			_bk_err "Archive des certificats illisible."
			rc=1
		fi
		_bk_verify_in_container "$dir" "$ctr" || rc=1
	else
		rc=1
	fi
	docker rm -f "$ctr" >/dev/null 2>&1 || true
	rm -rf "$tmp"
	if ((rc == 0)); then
		_bk_record last-verify "ok $(_bk_now_iso) $id"
		_bk_ok "Sauvegarde $id vérifiée : restaurable et complète"
	else
		_bk_record last-verify "failed $(_bk_now_iso) $id"
		_bk_err "Vérification de la sauvegarde $id en échec."
	fi
	_bk_write_status
	return "$rc"
}

# ── Restauration ────────────────────────────────────────────────────────────
_bk_confirm() {
	local yes="$1" word="$2" answer
	[[ "$yes" == 1 || "${ASSUME_YES:-0}" == 1 ]] && return 0
	if [[ "$NONINTERACTIVE" == 1 || ! -t 0 ]]; then
		_bk_err "Confirmation requise : relancez avec --yes pour confirmer sans question."
		return 1
	fi
	read -r -p "  Tapez $word pour confirmer : " answer || return 1
	[[ "$answer" == "$word" ]] || {
		_bk_err "Restauration annulée : rien n'a été modifié."
		return 1
	}
}

_bk_wait_postgres() {
	for _ in $(seq 1 60); do
		# Over TCP: the image's first-start initialisation answers on the socket only.
		compose exec -T postgres pg_isready -h 127.0.0.1 -U "$BACKUP_DB_USER" -d postgres -q >/dev/null 2>&1 && return 0
		sleep 2
	done
	_bk_err "PostgreSQL ne répond pas."
	return 1
}

# Restores into a new database, then swaps names: a failed pg_restore never touches the live data,
# and the previous database stays available for an automatic return if the app does not come back.
_bk_restore_database() {
	local dump="$1" suffix="$2" db="$BACKUP_DB_NAME"
	_bk_wait_postgres || return 1
	if ! printf 'SET client_min_messages = warning;\nDROP DATABASE IF EXISTS "%s_restore";\nCREATE DATABASE "%s_restore" TEMPLATE template0 OWNER "%s";\n' \
		"$db" "$db" "$BACKUP_DB_USER" | _bk_psql postgres >/dev/null; then
		_bk_err "Création de la base de restauration impossible."
		return 1
	fi
	if ! compose exec -T postgres pg_restore -U "$BACKUP_DB_USER" -d "${db}_restore" --no-owner --no-privileges \
		--exit-on-error <"$dump" >/dev/null; then
		printf 'DROP DATABASE IF EXISTS "%s_restore";\n' "$db" | _bk_psql postgres >/dev/null 2>&1 || true
		_bk_err "pg_restore a échoué : la base en service n'a pas été modifiée."
		return 1
	fi
	_bk_swap_databases "$db" "${db}_before_$suffix" "${db}_restore" || return 1
	_bk_ok "Base restaurée (ancienne base gardée sous ${db}_before_$suffix jusqu'au contrôle de santé)"
}

# Renames live → parked and incoming → live in one transaction-free sequence, closing connections first.
_bk_swap_databases() {
	local live="$1" parked="$2" incoming="$3"
	printf '%s\n' \
		"SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname IN ('$live', '$incoming') AND pid <> pg_backend_pid();" \
		"SELECT pg_sleep(1);" \
		"DO \$\$ BEGIN IF EXISTS (SELECT 1 FROM pg_database WHERE datname = '$live') THEN EXECUTE 'ALTER DATABASE \"$live\" RENAME TO \"$parked\"'; END IF; END \$\$;" \
		"ALTER DATABASE \"$incoming\" RENAME TO \"$live\";" | _bk_psql postgres >/dev/null || {
		_bk_err "Échange des bases impossible."
		return 1
	}
}

_bk_drop_database() { printf 'DROP DATABASE IF EXISTS "%s" WITH (FORCE);\n' "$1" | _bk_psql postgres >/dev/null 2>&1; }

# Containers healthy and /api/health answering inside the web container (app_ready, app.sh). Never
# the full report (health_check): public access, certificates, disk or an optional key have nothing to
# do with whether the restored data works, and on a new server the DNS still points at the old one.
_bk_app_healthy() {
	if declare -F app_ready >/dev/null; then
		app_ready
		return
	fi
	local container
	container="$(compose ps -q web 2>/dev/null)" || return 1
	[[ -n "$container" && "$(docker inspect -f '{{.State.Health.Status}}' "$container" 2>/dev/null)" == healthy ]]
}

# Re-applies the schema and the database roles (pg_restore --no-owner leaves them to migrate).
_bk_run_migrations() {
	compose run --rm migrate >/dev/null 2>&1 || {
		_bk_err "Les migrations ont échoué sur la base restaurée."
		return 1
	}
}

_bk_wait_app() {
	local deadline=$((SECONDS + BACKUP_HEALTH_TIMEOUT))
	while :; do
		_bk_app_healthy && return 0
		((SECONDS < deadline)) || return 1
		sleep 5
	done
}

_bk_env_key_digest() {
	local value
	value="$(grep -E "^$2=" "$1" 2>/dev/null | tail -n 1 | cut -d= -f2-)"
	printf '%s' "$value" | sha256sum | cut -c1-16
}

# The current .env stays (newer settings, same keys) unless --with-env; the database password of an
# existing PostgreSQL volume is kept either way, since the volume only knows that one.
_bk_install_env() {
	local file="$1" suffix="$2" keep_pg_password="${3:-1}" current_pw=""
	if [[ -f "$ENV_FILE" ]]; then
		current_pw="$(get_env POSTGRES_PASSWORD)"
		install -m 600 "$ENV_FILE" "$ENV_FILE.avant-restauration-$suffix" || return 1
	fi
	install -m 600 "$file" "$ENV_FILE" || return 1
	if [[ "$keep_pg_password" == 1 && -n "$current_pw" ]]; then
		set_env POSTGRES_PASSWORD "$current_pw"
	fi
	chmod 600 "$ENV_FILE"
}

_bk_restore_caddy() {
	local archive="$1"
	[[ -f "$archive" ]] || return 0
	compose stop caddy >/dev/null 2>&1 || true
	if compose run --rm --no-deps -T --entrypoint tar caddy -xzf - -C /data <"$archive" >/dev/null 2>&1; then
		_bk_ok "Certificats HTTPS restaurés"
	else
		warn "Certificats non restaurés : Caddy en demandera de nouveaux."
	fi
}

_bk_print_summary() {
	local m="$1/manifest.json"
	printf '  Sauvegarde      %s (%s)\n' "$(_bk_manifest_field "$m" id)" "$(_bk_manifest_field "$m" label)" >&2
	printf '  Date (UTC)      %s\n' "$(_bk_manifest_field "$m" created_at)" >&2
	printf '  Version         %s\n' "$(_bk_manifest_field "$m" mentazia_version)" >&2
	printf '  Migration       %s\n' "$(_bk_manifest_field "$m" database.migrations.last_tag)" >&2
	printf '  Serveur         %s\n' "$(_bk_manifest_field "$m" host)" >&2
}

# Warns when the backup comes from a newer schema than this code knows.
_bk_check_schema_known() {
	local tag journal="$APP_DIR/packages/lib/src/db/migrations/meta/_journal.json"
	# With published images the code in this folder is not what runs: release.sh handles versions.
	[[ "$(_bk_app_version)" == source* ]] || return 0
	tag="$(_bk_manifest_field "$1/manifest.json" database.migrations.last_tag)"
	[[ -n "$tag" && -f "$journal" ]] || return 0
	grep -q "\"$tag\"" "$journal" && return 0
	warn "La sauvegarde vient d'une version plus récente de Mentazia (migration $tag inconnue de ce code)."
	warn "Mettez d'abord l'application à la version $(_bk_manifest_field "$1/manifest.json" mentazia_version), puis restaurez."
	return 1
}

_bk_rollback_restore() {
	local suffix="$1" with_env="$2" db="$BACKUP_DB_NAME"
	warn "L'application ne répond pas après la restauration : retour à la base précédente."
	compose stop web worker >/dev/null 2>&1 || true
	_bk_swap_databases "$db" "${db}_failed_$suffix" "${db}_before_$suffix" || return 1
	if [[ "$with_env" == 1 && -f "$ENV_FILE.avant-restauration-$suffix" ]]; then
		install -m 600 "$ENV_FILE.avant-restauration-$suffix" "$ENV_FILE"
	fi
	compose up -d >/dev/null 2>&1 || true
}

_bk_restore_parse() {
	RS_ID="" RS_YES=0 RS_WITH_ENV=0 RS_WITH_CERTS=0 RS_WHERE=local RS_FROM_REMOTE=0
	while (($#)); do
		case "$1" in
		--yes | -y) RS_YES=1 ;;
		--with-env) RS_WITH_ENV=1 ;;
		--with-certs) RS_WITH_CERTS=1 ;;
		--remote) RS_WHERE=remote ;;
		--from-remote) RS_FROM_REMOTE=1 RS_WHERE=remote ;;
		-*) die "Option inconnue : $1" ;;
		*) RS_ID="$1" ;;
		esac
		shift
	done
}

backup_restore() { (cmd_restore "$@"); }

cmd_restore() {
	require_root
	require_repo
	_bk_restore_parse "$@"
	if ((RS_FROM_REMOTE)); then
		backup_disaster_recovery
		return
	fi
	[[ -n "$RS_ID" ]] || die "Usage : sudo ./deploy/mentazia.sh restore <identifiant> [--yes] [--with-env] [--with-certs] (identifiants : « backup list »)"
	_bk_dirs || die "Dossier de sauvegarde inaccessible : $BACKUP_DIR"
	if [[ -f "$RS_ID" ]]; then
		_bk_restore_legacy_dump "$RS_ID"
		return
	fi
	[[ -s "$BACKUP_PASSWORD_FILE" ]] || die "Mot de passe des sauvegardes absent ($BACKUP_PASSWORD_FILE)."
	_bk_restic_usable || backup_install_restic || die "restic indisponible."
	local tmp dir
	tmp="$(_bk_tmpdir restore)" || die "Dossier temporaire impossible."
	dir="$(_bk_fetch "$RS_WHERE" "$RS_ID" "$tmp")" || {
		rm -rf "$tmp"
		die "Restauration annulée : rien n'a été modifié."
	}
	_bk_restore_from_dir "$dir" || {
		rm -rf "$tmp"
		die "Restauration en échec (détails ci-dessus)."
	}
	rm -rf "$tmp"
}

_bk_restore_from_dir() {
	local dir="$1" suffix safety
	suffix="$(date -u +%Y%m%d%H%M%S)"
	_bk_step "Restauration"
	_bk_print_summary "$dir"
	_bk_check_schema_known "$dir" || return 1
	if [[ "$RS_WITH_ENV" != 1 ]] &&
		[[ "$(_bk_env_key_digest "$dir/mentazia.env" ELMO_ENCRYPTION_KEY)" != "$(_bk_env_key_digest "$ENV_FILE" ELMO_ENCRYPTION_KEY)" ]]; then
		warn "La clé de chiffrement (ELMO_ENCRYPTION_KEY) de la sauvegarde diffère de celle du .env actuel :"
		warn "les clés API enregistrées dans la base seraient illisibles. Ajoutez --with-env pour restaurer aussi le .env."
	fi
	warn "Toutes les données actuelles seront remplacées par cette sauvegarde (l'application sera arrêtée quelques minutes)."
	_bk_confirm "$RS_YES" RESTAURER || return 1
	_bk_step "Sauvegarde de sécurité de l'état actuel"
	local rc=0
	safety="$(backup_now avant-restauration)" || rc=$?
	case "$rc" in
	0 | 3) _bk_ok "Sauvegarde de sécurité : $safety (pour revenir en arrière : restore $safety)" ;;
	*)
		_bk_err "Sauvegarde de sécurité impossible : restauration annulée, rien n'a été modifié."
		return 1
		;;
	esac
	_bk_apply_restore "$dir" "$suffix" "$safety"
}

_bk_apply_restore() {
	local dir="$1" suffix="$2" safety="$3"
	_bk_step "Arrêt de l'application"
	compose stop web worker >/dev/null || {
		_bk_err "Arrêt de l'application impossible."
		return 1
	}
	if ! _bk_restore_database "$dir/database.dump" "$suffix"; then
		compose up -d >/dev/null 2>&1 || true
		return 1
	fi
	# Only once the restored database is in place: its keys (BETTER_AUTH_SECRET, ELMO_ENCRYPTION_KEY)
	# would make the current database unreadable.
	if [[ "$RS_WITH_ENV" == 1 ]]; then
		_bk_install_env "$dir/mentazia.env" "$suffix" || {
			_bk_rollback_restore "$suffix" 0
			_bk_err ".env de la sauvegarde non installé : base précédente remise en service."
			return 1
		}
		_bk_ok ".env restauré (l'ancien : .env.avant-restauration-$suffix)"
	fi
	[[ "$RS_WITH_CERTS" == 1 ]] && _bk_restore_caddy "$dir/caddy-data.tar.gz"
	_bk_step "Migrations et redémarrage"
	if ! { _bk_run_migrations && compose up -d >/dev/null && _bk_wait_app; }; then
		_bk_rollback_restore "$suffix" "$RS_WITH_ENV"
		_bk_alert "Restauration Mentazia annulée" "La restauration de $(_bk_manifest_field "$dir/manifest.json" id) a été annulée : l'application ne répondait pas. Base précédente remise en service. Sauvegarde de sécurité : $safety."
		_bk_err "Base précédente remise en service. La base restaurée est gardée sous ${BACKUP_DB_NAME}_failed_$suffix pour analyse."
		return 1
	fi
	_bk_drop_database "${BACKUP_DB_NAME}_before_$suffix" || true
	ok "Restauration terminée : $(_bk_manifest_field "$dir/manifest.json" id) en service, application en bonne santé."
	ok "Pour annuler : sudo ./deploy/mentazia.sh restore $safety"
}

# Dumps made by earlier versions of this script (backups/mentazia-*.dump): database only.
_bk_restore_legacy_dump() {
	local file="$1" suffix safety
	suffix="$(date -u +%Y%m%d%H%M%S)"
	warn "Toutes les données actuelles seront remplacées par $file (ancien format : base seule)."
	_bk_confirm "$RS_YES" RESTAURER || die "Restauration annulée : rien n'a été modifié."
	local rc=0
	safety="$(backup_now avant-restauration)" || rc=$?
	case "$rc" in
	0 | 3) ok "Sauvegarde de sécurité : $safety" ;;
	*) die "Sauvegarde de sécurité impossible : restauration annulée, rien n'a été modifié." ;;
	esac
	compose stop web worker >/dev/null || die "Arrêt de l'application impossible."
	_bk_restore_database "$file" "$suffix" || {
		compose up -d >/dev/null 2>&1 || true
		die "Restauration en échec : base en service inchangée."
	}
	if ! { _bk_run_migrations && compose up -d >/dev/null && _bk_wait_app; }; then
		_bk_rollback_restore "$suffix" 0
		die "L'application ne répondait pas : base précédente remise en service."
	fi
	_bk_drop_database "${BACKUP_DB_NAME}_before_$suffix" || true
	ok "Base restaurée depuis $file"
}

# ── Reprise après sinistre (serveur neuf) ───────────────────────────────────
_bk_ask_remote() {
	local key prompt secret value missing=()
	[[ -z "$(_bk_cfg BACKUP_RESTIC_REPOSITORY)" ]] || return 0
	while IFS='|' read -r key secret prompt; do
		value="$(_bk_cfg "$key")"
		if [[ -z "$value" && "$NONINTERACTIVE" != 1 && -t 0 ]]; then
			if [[ "$secret" == 1 ]]; then
				read -r -s -p "  $prompt : " value
				echo >&2
			else
				read -r -p "  $prompt : " value
			fi
		fi
		printf -v "$key" '%s' "$value"
		export "${key?}"
		[[ -n "$value" || "$key" == BACKUP_S3_REGION || "$key" == BACKUP_S3_PREFIX ]] || missing+=("$key")
	done <<'EOF'
BACKUP_S3_ENDPOINT|0|Point d'accès S3 (ex. s3.eu-central-003.backblazeb2.com)
BACKUP_S3_BUCKET|0|Nom du bucket
BACKUP_S3_PREFIX|0|Dossier dans le bucket [mentazia]
BACKUP_S3_REGION|0|Région (vide si inutile ; « auto » pour Cloudflare R2)
BACKUP_S3_ACCESS_KEY_ID|0|Identifiant de la clé d'accès
BACKUP_S3_SECRET_ACCESS_KEY|1|Clé secrète (saisie masquée)
EOF
	((${#missing[@]} == 0)) || {
		_bk_err "Paramètres du stockage distant manquants : ${missing[*]}"
		return 1
	}
}

_bk_ask_password() {
	local value="${MENTAZIA_BACKUP_PASSWORD:-}"
	if [[ -z "$value" && -s "$BACKUP_PASSWORD_FILE" ]]; then
		return 0
	fi
	if [[ -z "$value" && "$NONINTERACTIVE" != 1 && -t 0 ]]; then
		read -r -s -p "  Mot de passe des sauvegardes (fiche de secours, saisie masquée) : " value
		echo >&2
	fi
	[[ -n "$value" ]] || {
		_bk_err "Mot de passe des sauvegardes manquant (MENTAZIA_BACKUP_PASSWORD ou saisie)."
		return 1
	}
	install -d -m 700 "$(dirname "$BACKUP_PASSWORD_FILE")" || return 1
	(
		umask 077
		printf '%s' "$value" >"$BACKUP_PASSWORD_FILE"
	) || return 1
	# The owner typed it from the recovery sheet: no need to show it again.
	touch "$BACKUP_PASSWORD_FILE.shown"
}

_bk_prepare_host() {
	if [[ "${MENTAZIA_SKIP_HOST_SETUP:-0}" == 1 ]]; then
		return 0
	fi
	local fn
	for fn in check_os install_packages install_docker ensure_swap configure_firewall; do
		if declare -F "$fn" >/dev/null; then
			"$fn" >&2
		fi
	done
}

_bk_existing_data() {
	[[ -f "$ENV_FILE" ]] && return 0
	docker volume inspect mentazia_pgdata >/dev/null 2>&1
}

_bk_start_application() {
	compose up -d >/dev/null || {
		_bk_err "Démarrage de l'application impossible."
		return 1
	}
	_bk_wait_app || {
		_bk_err "L'application ne répond pas après $((BACKUP_HEALTH_TIMEOUT / 60)) minutes : « sudo ./deploy/mentazia.sh logs web »."
		return 1
	}
}

backup_disaster_recovery() {
	_bk_step "Reprise après sinistre : installation et restauration depuis le stockage distant"
	_bk_prepare_host
	_bk_dirs || die "Dossier de sauvegarde inaccessible : $BACKUP_DIR"
	_bk_ask_remote || die "Reprise annulée."
	_bk_ask_password || die "Reprise annulée."
	backup_install_restic || die "restic indisponible."
	local tmp dir suffix
	suffix="$(date -u +%Y%m%d%H%M%S)"
	tmp="$(_bk_tmpdir recovery)" || die "Dossier temporaire impossible."
	dir="$(_bk_fetch remote "${RS_ID:-latest}" "$tmp")" || {
		rm -rf "$tmp"
		die "Reprise annulée : sauvegarde distante illisible (vérifiez le mot de passe et la clé d'accès)."
	}
	_bk_print_summary "$dir"
	_bk_check_schema_known "$dir" || warn "Poursuite : les images de la version de la sauvegarde seront utilisées si elles sont publiées."
	if _bk_existing_data; then
		warn "Ce serveur contient déjà une installation : elle sera remplacée (le .env actuel est gardé à côté)."
	fi
	_bk_confirm "$RS_YES" RESTAURER || {
		rm -rf "$tmp"
		die "Reprise annulée : rien n'a été modifié."
	}
	_bk_recover_from_dir "$dir" "$suffix" || {
		rm -rf "$tmp"
		die "Reprise en échec (détails ci-dessus). Relancez la même commande une fois corrigé."
	}
	rm -rf "$tmp"
}

_bk_recover_from_dir() {
	local dir="$1" suffix="$2" key version
	_bk_install_env "$dir/mentazia.env" "$suffix" "$(docker volume inspect mentazia_pgdata >/dev/null 2>&1 && echo 1 || echo 0)" || return 1
	for key in BACKUP_S3_ENDPOINT BACKUP_S3_BUCKET BACKUP_S3_PREFIX BACKUP_S3_REGION BACKUP_S3_ACCESS_KEY_ID BACKUP_S3_SECRET_ACCESS_KEY BACKUP_RESTIC_REPOSITORY; do
		[[ -n "${!key:-}" ]] && set_env "$key" "${!key}"
	done
	_bk_ok ".env de la sauvegarde installé"
	version="$(get_env MENTAZIA_VERSION)"
	if [[ -n "$version" && "$version" != source ]] && declare -F release_fetch >/dev/null; then
		release_fetch "$version" || {
			_bk_err "Images de la version $version introuvables."
			return 1
		}
	fi
	_bk_restore_caddy "$dir/caddy-data.tar.gz"
	compose up -d postgres >/dev/null || {
		_bk_err "Démarrage de PostgreSQL impossible."
		return 1
	}
	_bk_restore_database "$dir/database.dump" "$suffix" || return 1
	_bk_drop_database "${BACKUP_DB_NAME}_before_$suffix" || true
	local started=0
	_bk_start_application && started=1
	# The data is back either way: the new server must not stay without nightly backups.
	backup_setup || warn "Planification des sauvegardes à reprendre : « sudo ./deploy/mentazia.sh backup setup »."
	((started)) || return 1
	declare -F check_dns >/dev/null && { check_dns || true; }
	ok "Mentazia restauré depuis la sauvegarde $(_bk_manifest_field "$dir/manifest.json" id) du $(_bk_manifest_field "$dir/manifest.json" created_at)."
	ok "Pointez maintenant le DNS (app, www, @) vers ce serveur si ce n'est pas déjà fait."
}

# ── Planification, maintenance, alertes ─────────────────────────────────────
_bk_cron_spec() {
	local value
	value="$(_bk_cfg "$1" "$2")"
	[[ "$value" =~ ^[0-9*/,-]+([[:space:]]+[0-9*/,-]+){4}$ ]] || value="$2"
	printf '%s' "$value"
}

# The backup lines live in a marked block of the general cron file (install_cron), so other
# modules keep their own lines and rerunning replaces the block instead of adding to it.
backup_install_schedule() {
	local nightly weekly cron="${CRON_FILE:-/etc/cron.d/mentazia}" kept=""
	# cron turns « % » into a line break, and a quote would end the quoted path.
	if [[ "$APP_DIR$BACKUP_LOG_FILE" == *[%\"]* ]]; then
		_bk_err "Chemin inutilisable dans une tâche cron (« % » ou guillemet) : $APP_DIR"
		return 1
	fi
	nightly="$(_bk_cron_spec BACKUP_SCHEDULE "17 3 * * *")"
	weekly="$(_bk_cron_spec BACKUP_VERIFY_SCHEDULE "43 4 * * 0")"
	if [[ -f "$cron" ]]; then
		# Drops the previous block and the single nightly line written by earlier versions.
		kept="$(awk '/^# >>> sauvegardes/ { skip = 1 } !skip && !/mentazia\.sh"? backup/ && !/sauvegarde de la base chaque nuit/ { print }
			/^# <<< sauvegardes/ { skip = 0 }' "$cron")"
	fi
	{
		grep -q '^SHELL=' <<<"$kept" || echo "SHELL=/bin/bash"
		grep -q '^PATH=' <<<"$kept" || echo "PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"
		[[ -z "$kept" ]] || printf '%s\n' "$kept"
		echo "# >>> sauvegardes (deploy/lib/backup.sh) : chaque nuit, et vérification par restauration chaque semaine"
		printf '%s root "%s/deploy/mentazia.sh" backup --scheduled >> "%s" 2>&1\n' "$nightly" "$APP_DIR" "$BACKUP_LOG_FILE"
		printf '%s root "%s/deploy/mentazia.sh" backup weekly >> "%s" 2>&1\n' "$weekly" "$APP_DIR" "$BACKUP_LOG_FILE"
		echo "# <<< sauvegardes"
	} >"$cron.tmp" || return 1
	mv "$cron.tmp" "$cron" && chmod 644 "$cron" || return 1
	if [[ -d "$(dirname "$BACKUP_LOGROTATE_FILE")" ]]; then
		printf '%s {\n\tweekly\n\trotate 8\n\tcompress\n\tmissingok\n\tnotifempty\n}\n' "$BACKUP_LOG_FILE" >"$BACKUP_LOGROTATE_FILE"
	fi
	ok "Sauvegarde planifiée ($nightly) et vérification hebdomadaire ($weekly)"
}

backup_setup() {
	step "Sauvegardes chiffrées"
	_bk_dirs || return 1
	backup_install_restic || return 1
	backup_ensure_password || return 1
	_bk_init_repo local || return 1
	if backup_remote_configured; then
		_bk_init_repo remote || warn "Stockage distant inaccessible : vérifiez BACKUP_S3_* dans le .env, puis « backup setup »."
	else
		warn "Aucun stockage distant : les sauvegardes restent sur ce serveur (voir docs/exploitation/sauvegardes.md)."
	fi
	backup_install_schedule || return 1
	backup_show_password_once
}

_bk_alert() {
	if declare -F notify_operator >/dev/null; then
		notify_operator "$1" "$2" || true
	else
		warn "Alerte non envoyée (supervision non configurée) : $1"
	fi
}

# Runs a step in a child shell (an exit cannot skip the alert), its stderr kept for the alert.
_bk_run_logged() {
	local log="$1"
	shift
	("$@") 2> >(tee -a "$log" >&2)
}

backup_scheduled() {
	local log rc
	_bk_dirs || die "Dossier de sauvegarde inaccessible : $BACKUP_DIR"
	log="$(mktemp)"
	printf '\n── %s ──\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" >&2
	rc=0
	_bk_run_logged "$log" backup_now nocturne >/dev/null || rc=$?
	sleep 0.2
	if ((rc == 0)) && grep -q '^partial' "$(_bk_state last-result)" 2>/dev/null; then
		rc=3
	fi
	case "$rc" in
	0) ;;
	3) _bk_alert "Sauvegarde Mentazia : copie hors site en échec" "La sauvegarde de cette nuit n'existe que sur le serveur. $(tail -n 12 "$log")" ;;
	*) _bk_alert "Sauvegarde Mentazia en échec" "La sauvegarde de cette nuit a échoué. $(tail -n 12 "$log")" ;;
	esac
	rm -f "$log"
	return "$rc"
}

_bk_check_repo() {
	local where="$1" subset
	subset="$(_bk_cfg BACKUP_CHECK_SUBSET 10%)"
	[[ "$subset" =~ ^[0-9]+(\.[0-9]+)?%$ ]] || subset="10%"
	_restic "$where" check --read-data-subset="$subset" >/dev/null 2>&1
}

# Weekly: prune old data, check repository integrity, then restore the latest backup for real.
backup_weekly() {
	local problems=() log
	_bk_dirs || die "Dossier de sauvegarde inaccessible : $BACKUP_DIR"
	_bk_lock || die "Une autre opération de sauvegarde est en cours."
	log="$(mktemp)"
	backup_forget local --prune 2>>"$log" || problems+=("nettoyage du dépôt local")
	_bk_check_repo local 2>>"$log" || problems+=("intégrité du dépôt local")
	if backup_remote_configured; then
		backup_forget remote --prune 2>>"$log" || problems+=("nettoyage du dépôt distant")
		_bk_check_repo remote 2>>"$log" || problems+=("intégrité du dépôt distant")
	fi
	_bk_run_logged "$log" backup_verify latest local || problems+=("restauration d'essai")
	sleep 0.2
	_bk_record last-maintenance "$(_bk_now_iso) ${#problems[@]}"
	if ((${#problems[@]})); then
		_bk_alert "Vérification des sauvegardes Mentazia en échec" "Problèmes : ${problems[*]}. $(tail -n 12 "$log")"
		rm -f "$log"
		die "Vérification hebdomadaire : ${problems[*]}"
	fi
	rm -f "$log"
	ok "Vérification hebdomadaire réussie (nettoyage, intégrité, restauration d'essai)"
}

# ── État ────────────────────────────────────────────────────────────────────
_bk_age_hours() {
	local since
	since="$(date -u -d "$1" +%s 2>/dev/null)" || return 1
	echo $((($(date -u +%s) - since) / 3600))
}

backup_status_report() {
	local last age verify result
	if last="$(backup_latest_ok)"; then
		age="$(_bk_age_hours "$last" || echo 0)"
		if ((age > 26)); then
			warn "Dernière sauvegarde réussie : $last (il y a $age h : la sauvegarde nocturne ne passe plus)"
		else
			ok "Dernière sauvegarde réussie : $last (il y a $age h)"
		fi
	else
		warn "Aucune sauvegarde réussie pour l'instant : « sudo ./deploy/mentazia.sh backup »"
	fi
	result="$(cat "$(_bk_state last-result)" 2>/dev/null || true)"
	[[ "$result" == ok* || -z "$result" ]] || warn "Dernière tentative : $result"
	if backup_remote_configured; then
		ok "Copie hors site : $(backup_remote_repo | sed 's#^s3:https://##') (dernière : $(cut -d' ' -f1 "$(_bk_state last-remote-ok)" 2>/dev/null || echo jamais))"
	else
		warn "AUCUN STOCKAGE DISTANT : vos sauvegardes sont sur ce seul serveur. Si le disque ou le serveur est perdu,"
		warn "elles sont perdues avec lui. Renseignez BACKUP_S3_* dans le .env (docs/exploitation/sauvegardes.md)."
	fi
	verify="$(cat "$(_bk_state last-verify)" 2>/dev/null || true)"
	case "$verify" in
	ok*) ok "Dernière restauration d'essai réussie : $(cut -d' ' -f2 <<<"$verify")" ;;
	failed*) warn "Dernière restauration d'essai en ÉCHEC : $(cut -d' ' -f2 <<<"$verify") (« backup verify » pour le détail)" ;;
	*) warn "Aucune restauration d'essai : « sudo ./deploy/mentazia.sh backup verify »" ;;
	esac
	[[ -s "$BACKUP_PASSWORD_FILE" ]] && ! _bk_password_shown &&
		warn "Mot de passe des sauvegardes jamais noté : « sudo ./deploy/mentazia.sh backup password » (dans un terminal)."
	grep -qs '^# >>> sauvegardes' "${CRON_FILE:-/etc/cron.d/mentazia}" || warn "Sauvegardes automatiques non planifiées : « sudo ./deploy/mentazia.sh backup setup »."
	return 0
}

# ── Commande ────────────────────────────────────────────────────────────────
backup_usage() {
	cat <<'EOF'
Sauvegardes :
  backup                 Sauvegarde complète maintenant (base, .env, certificats), chiffrée, locale et hors site
  backup list [--remote] Liste les sauvegardes (identifiant, date, version, présence hors site)
  backup verify [id] [--remote]
                         Restaure réellement la sauvegarde dans une base jetable et la contrôle
  backup status          État : dernière sauvegarde, copie hors site, dernière vérification
  backup password        Affiche la fiche de secours (mot de passe des sauvegardes)
  backup setup           Prépare restic, les dépôts et la planification (relançable)
  restore <id> [--yes] [--with-env] [--with-certs] [--remote]
                         Restaure une sauvegarde sur ce serveur (sauvegarde de sécurité d'abord)
  restore --from-remote [id] [--yes]
                         Serveur neuf : installe et restaure .env, base et certificats depuis le stockage distant
EOF
}

cmd_backup() {
	local sub="${1:-now}"
	shift || true
	case "$sub" in
	now)
		require_root
		require_repo
		local id rc=0
		id="$(backup_now manuelle)" || rc=$?
		((rc == 0)) && grep -q '^partial' "$(_bk_state last-result)" 2>/dev/null && rc=3
		case "$rc" in
		0) ok "Sauvegarde $id terminée" ;;
		3) warn "Sauvegarde $id faite localement, mais la copie hors site a échoué." ;;
		*) die "Sauvegarde en échec (détails ci-dessus)." ;;
		esac
		backup_show_password_once
		;;
	--scheduled)
		require_root
		require_repo
		backup_scheduled || exit $?
		;;
	list) require_root && backup_list "$@" ;;
	verify)
		require_root
		local id=latest where=local arg
		for arg in "$@"; do
			if [[ "$arg" == --remote ]]; then where=remote; else id="$arg"; fi
		done
		backup_verify "$id" "$where" || die "La sauvegarde n'a pas passé la vérification."
		;;
	status) backup_status_report ;;
	password) backup_password_cmd ;;
	setup) require_root && require_repo && { backup_setup || die "Préparation des sauvegardes incomplète."; } ;;
	weekly)
		require_root
		require_repo
		backup_weekly
		;;
	help | -h | --help) backup_usage ;;
	*)
		backup_usage
		die "Sous-commande inconnue : backup $sub"
		;;
	esac
}
