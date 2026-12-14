#!/usr/bin/env bash
# shellcheck shell=bash disable=SC2034
# Health checks (doctor), continuous monitoring with alerts on state change, operator notifications.
# Part of deploy/mentazia.sh — sourced, never run directly.
#
# Contract shared with the other modules:
#   health_check [--json]              0 when nothing is failing (warnings allowed), 1 otherwise
#   notify_operator <sujet> <texte> [info|ok|fail]
#                                      e-mail (Resend) + external ping; never fails its caller
#
# health_check also writes $MONITOR_PUBLIC_DIR/state.json (no secret in it), which the web container reads
# for /admin/instance: only that subdirectory is mounted, read-only; the rest of the state stays root-only.

MENTAZIA_STATE_DIR="${STATE_DIR:-${MENTAZIA_STATE_DIR:-/var/lib/mentazia}}"
MONITOR_PUBLIC_DIR="${MONITOR_PUBLIC_DIR:-$MENTAZIA_STATE_DIR/public}"
MONITOR_LOGROTATE_FILE="${MONITOR_LOGROTATE_FILE:-/etc/logrotate.d/mentazia-monitor}"
MONITOR_LOG_FILE="${MONITOR_LOG_FILE:-/var/log/mentazia-monitor.log}"
MONITOR_PROC_DIR="${MONITOR_PROC_DIR:-/proc}"
MONITOR_DISK_WARN="${MONITOR_DISK_WARN:-80}"
MONITOR_DISK_FAIL="${MONITOR_DISK_FAIL:-90}"
MONITOR_CERT_WARN_DAYS="${MONITOR_CERT_WARN_DAYS:-21}"
MONITOR_CERT_FAIL_DAYS="${MONITOR_CERT_FAIL_DAYS:-7}"
MONITOR_BACKUP_WARN_HOURS="${MONITOR_BACKUP_WARN_HOURS:-26}"
MONITOR_BACKUP_FAIL_HOURS="${MONITOR_BACKUP_FAIL_HOURS:-50}"
MONITOR_WORKER_MAX_IDLE_MIN="${MONITOR_WORKER_MAX_IDLE_MIN:-30}"
# A new state must be seen this many runs in a row before anyone is alerted (no alert on a blip).
MONITOR_CONFIRM_RUNS="${MONITOR_CONFIRM_RUNS:-2}"
# While something is failing, a reminder goes out this often.
MONITOR_REMIND_HOURS="${MONITOR_REMIND_HOURS:-24}"
MONITOR_VERSION_CACHE_MIN="${MONITOR_VERSION_CACHE_MIN:-360}"
MONITOR_REQUIRED_KEYS=(DOMAIN POSTGRES_PASSWORD BETTER_AUTH_SECRET ELMO_ENCRYPTION_KEY
	CLORO_API_KEY OPENROUTER_API_KEY STRIPE_SECRET_KEY RESEND_API_KEY GOOGLE_CLIENT_ID GOOGLE_CLIENT_SECRET)

# ── Petits outils ────────────────────────────────────────────────────────────
now_epoch() { date -u +%s; }
iso_from_epoch() { date -u -d "@$1" +%Y-%m-%dT%H:%M:%SZ 2>/dev/null || true; }

# Epoch seconds from an epoch, an ISO date or anything `date -d` reads; empty when unreadable.
epoch_of() {
	local value="$1"
	[[ -n "$value" ]] || return 0
	if [[ "$value" =~ ^[0-9]{9,}$ ]]; then
		printf '%s' "$value"
	else
		date -u -d "$value" +%s 2>/dev/null || true
	fi
}

json_str() {
	local s
	s="$(printf '%s' "${1:-}" | tr -d '\000-\010\013-\037\177')"
	s="${s//\\/\\\\}"
	s="${s//\"/\\\"}"
	s="${s//$'\t'/ }"
	s="${s//$'\n'/\\n}"
	printf '"%s"' "$s"
}

json_num_or_null() { if [[ "${1:-}" =~ ^-?[0-9]+$ ]]; then printf '%s' "$1"; else printf 'null'; fi; }
json_str_or_null() { if [[ -n "${1:-}" ]]; then json_str "$1"; else printf 'null'; fi; }

# Rows "key|value" from one psql run; a statement on a table that does not exist yet just prints nothing.
monitor_sql() { compose exec -T postgres psql -U mentazia -d mentazia -tAq 2>/dev/null || true; }

sql_value() { printf '%s\n' "$1" | sed -n "s/^$2|//p" | head -n 1; }

monitor_operator_emails() {
	local configured
	configured="$(get_env OPERATOR_ALERT_EMAIL | tr -d ' ')"
	if [[ -n "$configured" ]]; then
		printf '%s\n' "${configured//,/$'\n'}" | grep -E '^[^@[:space:]]+@[^@[:space:]]+$' || true
		return 0
	fi
	echo "SELECT 'admin_email|' || email FROM \"user\" WHERE role = 'admin' ORDER BY email LIMIT 5;" |
		monitor_sql | sed -n 's/^admin_email|//p' || true
}

# ── Résultats ────────────────────────────────────────────────────────────────
HC_IDS=() HC_STATUS=() HC_LABELS=() HC_DETAILS=()
HC_CERTS=() HC_DISKS=()
HC_FACTS_VERSION="" HC_FACTS_AVAILABLE="" HC_FACTS_SINCE="" HC_FACTS_BACKUP="" HC_FACTS_VERIFIED=""
HC_FACTS_VERIFY_OK="" HC_FACTS_MIGRATIONS_APPLIED="" HC_FACTS_MIGRATIONS_PENDING=""

hc_reset() {
	HC_IDS=() HC_STATUS=() HC_LABELS=() HC_DETAILS=() HC_CERTS=() HC_DISKS=()
	HC_FACTS_VERSION="" HC_FACTS_AVAILABLE="" HC_FACTS_SINCE="" HC_FACTS_BACKUP="" HC_FACTS_VERIFIED=""
	HC_FACTS_VERIFY_OK="" HC_FACTS_MIGRATIONS_APPLIED="" HC_FACTS_MIGRATIONS_PENDING=""
}

# hc_add <id> <ok|warn|fail|skip> <libellé> <détail>
hc_add() {
	HC_IDS+=("$1")
	HC_STATUS+=("$2")
	HC_LABELS+=("$3")
	HC_DETAILS+=("$4")
}

hc_overall() {
	local status overall=ok
	for status in "${HC_STATUS[@]}"; do
		[[ "$status" == fail ]] && overall=fail
		[[ "$status" == warn && "$overall" == ok ]] && overall=warn
	done
	printf '%s' "$overall"
}

# Every check that is not fine, as "id=status" sorted: two runs with the same problems give the same text.
hc_fingerprint() {
	local i
	for i in "${!HC_IDS[@]}"; do
		case "${HC_STATUS[$i]}" in
		warn | fail) printf '%s=%s\n' "${HC_IDS[$i]}" "${HC_STATUS[$i]}" ;;
		esac
	done | sort | paste -sd, -
}

# ── Vérifications ────────────────────────────────────────────────────────────
container_info() {
	local service="$1" id flags=(-q)
	[[ "${2:-}" == -a ]] && flags=(-a -q)
	id="$(compose ps "${flags[@]}" "$service" 2>/dev/null | head -n 1 || true)"
	[[ -n "$id" ]] || return 0
	docker inspect -f '{{.State.Status}}|{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}|{{.State.ExitCode}}|{{.RestartCount}}|{{.Created}}' \
		"$id" 2>/dev/null || true
}

hc_services() {
	local service info state health code restarts created label
	for service in postgres web worker caddy; do
		label="Service $service"
		info="$(container_info "$service")"
		if [[ -z "$info" ]]; then
			hc_add "service.$service" fail "$label" "arrêté : sudo ./deploy/mentazia.sh restart, puis « logs $service »"
			continue
		fi
		IFS='|' read -r state health code restarts created <<<"$info"
		[[ "$service" == web ]] && HC_FACTS_SINCE="$created"
		if [[ "$state" != running ]]; then
			hc_add "service.$service" fail "$label" "état « $state » : sudo ./deploy/mentazia.sh logs $service"
		elif [[ "$health" == unhealthy ]]; then
			hc_add "service.$service" fail "$label" "en marche mais en mauvaise santé : sudo ./deploy/mentazia.sh logs $service"
		elif [[ "$health" == starting ]]; then
			hc_add "service.$service" warn "$label" "en cours de démarrage"
		else
			[[ "$restarts" =~ ^[1-9][0-9]*$ ]] || restarts=""
			hc_add "service.$service" ok "$label" "en marche${restarts:+, redémarré $restarts fois}"
		fi
	done
}

APP_HEALTH_PROBE='fetch("http://127.0.0.1:" + (process.env.PORT || "3000") + "/api/health", {
	headers: { Authorization: "Bearer " + (process.env.MONITOR_HEALTH_TOKEN || "none") },
	signal: AbortSignal.timeout(8000),
}).then(async (response) => process.stdout.write(await response.text()), () => process.exit(1));'

hc_app() {
	local body domain code
	# The images carry no curl: Node asks. The token is read inside the container, never on the host's command line.
	body="$(compose exec -T web node -e "$APP_HEALTH_PROBE" 2>/dev/null || true)"
	if [[ "$body" == *'"status":"ok"'* ]]; then
		hc_add app.health ok "Application (/api/health)" "répond, base de données joignable"
		APP_HEALTH_BODY="$body"
	else
		hc_add app.health fail "Application (/api/health)" "ne répond pas : sudo ./deploy/mentazia.sh logs web"
		APP_HEALTH_BODY=""
	fi
	domain="$(get_env DOMAIN)"
	if [[ -z "$domain" ]]; then
		hc_add app.public skip "Accès public HTTPS" "DOMAIN absent du .env"
		return 0
	fi
	code="$(curl -sS -o /dev/null --max-time 10 -w '%{http_code}' "https://app.$domain/api/health" 2>/dev/null || true)"
	if [[ "$code" == 200 ]]; then
		hc_add app.public ok "Accès public HTTPS" "https://app.$domain répond"
	else
		hc_add app.public fail "Accès public HTTPS" "https://app.$domain/api/health ne répond pas (HTTP ${code:-000}) : DNS, certificat ou Caddy"
	fi
}

hc_config() {
	local missing=() key app_missing
	for key in "${MONITOR_REQUIRED_KEYS[@]}"; do
		[[ -n "$(get_env "$key")" ]] || missing+=("$key")
	done
	app_missing="$(printf '%s' "${APP_HEALTH_BODY:-}" | sed -n 's/.*"missingConfig":\[\([^]]*\)\].*/\1/p' | tr -d '"' | tr ',' ' ')"
	for key in $app_missing; do
		[[ " ${missing[*]} " == *" $key "* ]] || missing+=("$key")
	done
	if [[ "${APP_HEALTH_BODY:-}" == *'"databaseSuperuser":true'* ]]; then
		hc_add database.role warn "Rôle de l'application en base" \
			"l'application se connecte en superutilisateur PostgreSQL : définissez POSTGRES_APP_PASSWORD (sudo ./deploy/mentazia.sh config), puis « restart »"
	elif [[ "${APP_HEALTH_BODY:-}" == *'"databaseSuperuser":false'* ]]; then
		hc_add database.role ok "Rôle de l'application en base" "rôle sans privilège de superutilisateur"
	fi
	if ((${#missing[@]})); then
		hc_add config.keys fail "Clés obligatoires" "vides : ${missing[*]} (sudo ./deploy/mentazia.sh config)"
	else
		hc_add config.keys ok "Clés obligatoires" "toutes renseignées"
	fi
}

journal_last_when() {
	local journal="$APP_DIR/packages/lib/src/db/migrations/meta/_journal.json"
	[[ -f "$journal" ]] || return 0
	grep -oE '"when": *[0-9]+' "$journal" | grep -oE '[0-9]+' | sort -n | tail -n 1 || true
}

journal_count() {
	local journal="$APP_DIR/packages/lib/src/db/migrations/meta/_journal.json"
	[[ -f "$journal" ]] || return 0
	grep -cE '"tag":' "$journal" || true
}

hc_database() {
	local rows last applied expected idle maintenance migrate state code
	rows="$(monitor_sql <<'SQL'
SELECT 'db|ok';
SELECT 'migrations_last|' || coalesce(max(created_at), 0) FROM drizzle.__drizzle_migrations;
SELECT 'migrations_applied|' || count(*) FROM drizzle.__drizzle_migrations;
SELECT 'worker_idle|' || coalesce(floor(extract(epoch FROM now() - max(completed_on)))::bigint::text, '') FROM pgboss.job WHERE state IN ('completed', 'failed');
SELECT 'maintenance|' || CASE WHEN enabled OR (starts_at <= now() AND (ends_at IS NULL OR ends_at > now())) THEN 'on' ELSE 'off' END FROM site_maintenance WHERE id = 'global';
SQL
	)"
	if [[ "$(sql_value "$rows" db)" != ok ]]; then
		hc_add database fail "Base de données" "injoignable : sudo ./deploy/mentazia.sh logs postgres"
		return 0
	fi
	hc_add database ok "Base de données" "joignable"

	last="$(sql_value "$rows" migrations_last)"
	applied="$(sql_value "$rows" migrations_applied)"
	expected="$(journal_last_when)"
	HC_FACTS_MIGRATIONS_APPLIED="$applied"
	migrate="$(container_info migrate -a)"
	IFS='|' read -r state _ code _ _ <<<"${migrate:-||||}"
	if [[ "$state" == exited && "$code" != 0 ]]; then
		hc_add migrations fail "Migrations" "la dernière migration a échoué : sudo ./deploy/mentazia.sh logs migrate"
	elif [[ "$expected" =~ ^[0-9]+$ && "${last:-0}" =~ ^[0-9]+$ ]] && ((${last:-0} < expected)); then
		local total
		total="$(journal_count)"
		[[ "$total" =~ ^[0-9]+$ && "$applied" =~ ^[0-9]+$ ]] && HC_FACTS_MIGRATIONS_PENDING=$((total - applied))
		hc_add migrations fail "Migrations" "en retard sur le code ($applied appliquées) : sudo ./deploy/mentazia.sh update"
	else
		HC_FACTS_MIGRATIONS_PENDING=0
		hc_add migrations ok "Migrations" "à jour (${applied:-?} appliquées)"
	fi

	idle="$(sql_value "$rows" worker_idle)"
	if [[ ! "$idle" =~ ^[0-9]+$ ]]; then
		hc_add worker warn "Tâches de fond (worker)" "aucune tâche traitée pour l'instant"
	elif ((idle > MONITOR_WORKER_MAX_IDLE_MIN * 60)); then
		hc_add worker fail "Tâches de fond (worker)" "aucune tâche traitée depuis $((idle / 60)) min : sudo ./deploy/mentazia.sh logs worker"
	else
		hc_add worker ok "Tâches de fond (worker)" "dernière tâche traitée il y a $((idle / 60)) min"
	fi

	maintenance="$(sql_value "$rows" maintenance)"
	if [[ "$maintenance" == on ]]; then
		hc_add maintenance warn "Mode maintenance" "activé : les clients voient la page de maintenance (sudo ./deploy/mentazia.sh maintenance off)"
	else
		hc_add maintenance ok "Mode maintenance" "désactivé"
	fi
}

hc_disk() {
	local path seen="" line device pct mount ipct status worst hint
	for path in / /var/lib/docker "$APP_DIR" "$BACKUP_DIR"; do
		[[ -e "$path" ]] || continue
		line="$(df -P "$path" 2>/dev/null | awk 'NR == 2 { print $1, $5, $6 }' || true)"
		[[ -n "$line" ]] || continue
		read -r device pct mount <<<"$line"
		[[ " $seen " == *" $device "* ]] && continue
		seen="$seen $device"
		pct="${pct%\%}"
		ipct="$(df -Pi "$path" 2>/dev/null | awk 'NR == 2 { print $5 }' | tr -d '%' || true)"
		[[ "$ipct" =~ ^[0-9]+$ ]] || ipct=0
		HC_DISKS+=("$mount|$pct|$ipct")
		[[ "$pct" =~ ^[0-9]+$ ]] || continue
		worst=$((pct > ipct ? pct : ipct))
		status=ok hint=""
		((worst >= MONITOR_DISK_WARN)) && status=warn
		((worst >= MONITOR_DISK_FAIL)) && status=fail
		[[ "$status" == ok ]] || hint=" : libérez de la place (docker image prune, anciennes sauvegardes)"
		hc_add "disk.$mount" "$status" "Disque $mount" "espace utilisé $pct %, inodes $ipct %$hint"
	done
}

hc_memory() {
	local total available pct load cpus status
	total="$(awk '/^MemTotal:/ { print $2 }' "$MONITOR_PROC_DIR/meminfo" 2>/dev/null || true)"
	available="$(awk '/^MemAvailable:/ { print $2 }' "$MONITOR_PROC_DIR/meminfo" 2>/dev/null || true)"
	if [[ "$total" =~ ^[0-9]+$ && "$available" =~ ^[0-9]+$ && "$total" -gt 0 ]]; then
		pct=$((available * 100 / total))
		status=ok
		((pct < 10)) && status=warn
		((pct < 5)) && status=fail
		hc_add memory "$status" "Mémoire" "$pct % disponible ($((available / 1024)) Mo sur $((total / 1024)) Mo)"
	fi
	load="$(awk '{ print $2 }' "$MONITOR_PROC_DIR/loadavg" 2>/dev/null || true)"
	cpus="$(nproc 2>/dev/null || echo 1)"
	if [[ -n "$load" ]]; then
		status="$(awk -v l="$load" -v c="$cpus" 'BEGIN { r = l / c; print (r > 4 ? "fail" : (r > 2 ? "warn" : "ok")) }')"
		hc_add load "$status" "Charge" "moyenne sur 5 min : $load pour $cpus cœur(s)"
	fi
}

hc_clock() {
	local synced
	command -v timedatectl >/dev/null 2>&1 || return 0
	synced="$(timedatectl show -p NTPSynchronized --value 2>/dev/null || true)"
	case "$synced" in
	yes) hc_add clock ok "Horloge" "synchronisée (NTP)" ;;
	no) hc_add clock warn "Horloge" "non synchronisée : sudo timedatectl set-ntp true" ;;
	esac
}

# Expiry (epoch) of the certificate a host serves on 443; empty when none could be read.
cert_end_epoch() {
	local host="$1" end
	end="$(timeout 15 openssl s_client -connect "$host:443" -servername "$host" </dev/null 2>/dev/null |
		openssl x509 -noout -enddate 2>/dev/null | cut -d= -f2- || true)"
	[[ -n "$end" ]] || return 0
	epoch_of "$end"
}

hc_certificates() {
	local domain host end days status
	domain="$(get_env DOMAIN)"
	[[ -n "$domain" ]] || return 0
	for host in "app.$domain" "www.$domain" "$domain"; do
		end="$(cert_end_epoch "$host")"
		if [[ -z "$end" ]]; then
			HC_CERTS+=("$host||")
			hc_add "tls.$host" fail "Certificat $host" "illisible ou absent : DNS, port 443 ou Caddy (sudo ./deploy/mentazia.sh logs caddy)"
			continue
		fi
		days=$(((end - $(now_epoch)) / 86400))
		HC_CERTS+=("$host|$(iso_from_epoch "$end")|$days")
		status=ok
		((days < MONITOR_CERT_WARN_DAYS)) && status=warn
		((days < MONITOR_CERT_FAIL_DAYS)) && status=fail
		if [[ "$status" == ok ]]; then
			hc_add "tls.$host" ok "Certificat $host" "valable encore $days jours"
		else
			hc_add "tls.$host" "$status" "Certificat $host" "expire dans $days jours : le renouvellement automatique échoue (sudo ./deploy/mentazia.sh logs caddy)"
		fi
	done
}

newest_backup_file() {
	find "$BACKUP_DIR" -maxdepth 1 -name 'mentazia-*.dump' -printf '%T@\n' 2>/dev/null | sort -n | tail -n 1 | cut -d. -f1 || true
}

hc_backup() {
	local last epoch age verified
	if declare -F backup_latest_ok >/dev/null; then
		last="$(backup_latest_ok 2>/dev/null || true)"
	else
		last="$(newest_backup_file)"
	fi
	epoch="$(epoch_of "$last")"
	if declare -F backup_last_verify >/dev/null; then
		verified="$(backup_last_verify 2>/dev/null || true)"
		HC_FACTS_VERIFIED="$(iso_from_epoch "$(epoch_of "${verified%%|*}")")"
		[[ "$verified" == *"|"* ]] && HC_FACTS_VERIFY_OK="${verified##*|}"
	fi
	if [[ -z "$epoch" ]]; then
		hc_add backup fail "Sauvegarde" "aucune sauvegarde réussie : sudo ./deploy/mentazia.sh backup"
		return 0
	fi
	HC_FACTS_BACKUP="$(iso_from_epoch "$epoch")"
	age=$((($(now_epoch) - epoch) / 3600))
	if ((age >= MONITOR_BACKUP_FAIL_HOURS)); then
		hc_add backup fail "Sauvegarde" "la dernière sauvegarde réussie date de $age h : sudo ./deploy/mentazia.sh backup"
	elif ((age >= MONITOR_BACKUP_WARN_HOURS)); then
		hc_add backup warn "Sauvegarde" "la dernière sauvegarde réussie date de $age h (une par nuit attendue)"
	else
		hc_add backup ok "Sauvegarde" "dernière sauvegarde réussie il y a $age h"
	fi
}

available_version() {
	local cache="$MENTAZIA_STATE_DIR/available-version" value
	if [[ -f "$cache" && -z "$(find "$cache" -mmin +"$MONITOR_VERSION_CACHE_MIN" 2>/dev/null)" ]]; then
		cat "$cache"
		return 0
	fi
	declare -F release_target >/dev/null || return 0
	value="$(release_target 2>/dev/null | tail -n 1 || true)"
	[[ -n "$value" && "$value" != source ]] || return 0
	[[ -d "$MENTAZIA_STATE_DIR" && -w "$MENTAZIA_STATE_DIR" ]] && printf '%s\n' "$value" >"$cache"
	printf '%s' "$value"
}

hc_version() {
	local current available
	if declare -F release_current >/dev/null; then
		current="$(release_current 2>/dev/null || true)"
	fi
	current="${current:-$(get_env MENTAZIA_VERSION)}"
	current="${current:-source}"
	if [[ "$current" == source ]] && git -C "$APP_DIR" rev-parse --short HEAD >/dev/null 2>&1; then
		current="source ($(git -C "$APP_DIR" rev-parse --short HEAD))"
	fi
	available="$(available_version)"
	HC_FACTS_VERSION="$current"
	HC_FACTS_AVAILABLE="$available"
	if [[ -n "$available" && "$current" != "$available" && "$current" != source* ]]; then
		hc_add version ok "Version" "$current en service, $available disponible : sudo ./deploy/mentazia.sh update"
	else
		hc_add version ok "Version" "$current en service"
	fi
}

monitor_collect() {
	hc_reset
	APP_HEALTH_BODY=""
	hc_services
	hc_app
	hc_database
	hc_config
	hc_disk
	hc_memory
	hc_clock
	hc_certificates
	hc_backup
	hc_version
}

# ── Rendu ────────────────────────────────────────────────────────────────────
monitor_json() {
	local i sep="" overall host expires days mount pct ipct item
	overall="$(hc_overall)"
	printf '{"schema":1,"generatedAt":%s,"status":%s,' "$(json_str "$(iso_from_epoch "$(now_epoch)")")" "$(json_str "$overall")"
	printf '"domain":%s,' "$(json_str_or_null "$(get_env DOMAIN)")"
	printf '"version":{"current":%s,"available":%s,"runningSince":%s},' \
		"$(json_str_or_null "$HC_FACTS_VERSION")" "$(json_str_or_null "$HC_FACTS_AVAILABLE")" "$(json_str_or_null "$HC_FACTS_SINCE")"
	printf '"migrations":{"applied":%s,"pending":%s},' \
		"$(json_num_or_null "$HC_FACTS_MIGRATIONS_APPLIED")" "$(json_num_or_null "$HC_FACTS_MIGRATIONS_PENDING")"
	printf '"backup":{"lastOkAt":%s,"verifiedAt":%s,"verifyOk":%s},' "$(json_str_or_null "$HC_FACTS_BACKUP")" \
		"$(json_str_or_null "$HC_FACTS_VERIFIED")" \
		"$(case "$HC_FACTS_VERIFY_OK" in ok | 0 | true) echo true ;; "") echo null ;; *) echo false ;; esac)"
	printf '"certificates":['
	for item in "${HC_CERTS[@]}"; do
		IFS='|' read -r host expires days <<<"$item"
		printf '%s{"host":%s,"expiresAt":%s,"daysLeft":%s}' "$sep" "$(json_str "$host")" "$(json_str_or_null "$expires")" "$(json_num_or_null "$days")"
		sep=","
	done
	sep=""
	printf '],"disks":['
	for item in "${HC_DISKS[@]}"; do
		IFS='|' read -r mount pct ipct <<<"$item"
		printf '%s{"mount":%s,"usedPercent":%s,"inodesPercent":%s}' "$sep" "$(json_str "$mount")" "$(json_num_or_null "$pct")" "$(json_num_or_null "$ipct")"
		sep=","
	done
	sep=""
	printf '],"checks":['
	for i in "${!HC_IDS[@]}"; do
		printf '%s{"id":%s,"status":%s,"label":%s,"detail":%s}' "$sep" "$(json_str "${HC_IDS[$i]}")" \
			"$(json_str "${HC_STATUS[$i]}")" "$(json_str "${HC_LABELS[$i]}")" "$(json_str "${HC_DETAILS[$i]}")"
		sep=","
	done
	printf '],"monitor":%s}\n' "$(monitor_state_json)"
}

status_mark() {
	case "$1" in
	ok) printf '%s✔%s' "$GREEN" "$RESET" ;;
	warn) printf '%s⚠%s' "$YELLOW" "$RESET" ;;
	fail) printf '%s✖%s' "$RED" "$RESET" ;;
	*) printf '·' ;;
	esac
}

monitor_print() {
	local i overall label
	for i in "${!HC_IDS[@]}"; do
		label="${HC_LABELS[$i]}"
		printf '  %s %s%*s %s\n' "$(status_mark "${HC_STATUS[$i]}")" "$label" "$((${#label} < 30 ? 30 - ${#label} : 0))" "" "${HC_DETAILS[$i]}"
	done
	overall="$(hc_overall)"
	echo
	case "$overall" in
	ok) ok "Tout va bien." ;;
	warn) warn "Rien de bloquant, mais des points sont à surveiller (⚠ ci-dessus)." ;;
	fail) warn "Au moins un point est en échec (✖ ci-dessus) : suivez la commande indiquée sur sa ligne." ;;
	esac
}

# The directory the web container reads (its own read-only mount, so it never sees the root-only state).
monitor_public_dir() {
	mkdir -p "$MONITOR_PUBLIC_DIR" 2>/dev/null || return 1
	chmod 755 "$MONITOR_PUBLIC_DIR" 2>/dev/null || true
	[[ -w "$MONITOR_PUBLIC_DIR" ]]
}

# Writes state.json atomically: a reader never sees half a file (the mount is of the directory, not the file).
monitor_write_state() {
	local tmp
	monitor_public_dir || return 0
	tmp="$(mktemp "$MONITOR_PUBLIC_DIR/.state.XXXXXX")" || return 0
	monitor_json >"$tmp"
	chmod 644 "$tmp"
	mv -f "$tmp" "$MONITOR_PUBLIC_DIR/state.json"
}

health_check() {
	local json=0
	[[ "${1:-}" == --json ]] && json=1
	monitor_collect
	monitor_write_state || true
	if ((json)); then
		monitor_json
	else
		step "État de Mentazia"
		monitor_print
	fi
	[[ "$(hc_overall)" != fail ]]
}

# ── Notifications ────────────────────────────────────────────────────────────
email_address_of() {
	local from="$1"
	from="${from##*<}"
	printf '%s' "${from%%>*}"
}

# Sends one e-mail through Resend. The key goes in a header read from a file descriptor, never on the command line.
resend_send() {
	local subject="$1" text="$2" key from to_json="" address sep="" code
	key="$(get_env RESEND_API_KEY)"
	from="$(get_env RESEND_FROM_EMAIL)"
	[[ -n "$key" && -n "$from" ]] || return 1
	while IFS= read -r address; do
		[[ -n "$address" ]] || continue
		to_json="$to_json$sep$(json_str "$address")"
		sep=","
	done < <(monitor_operator_emails)
	[[ -n "$to_json" ]] || return 1
	code="$(printf '{"from":%s,"to":[%s],"subject":%s,"text":%s}' "$(json_str "$from")" "$to_json" "$(json_str "$subject")" "$(json_str "$text")" |
		curl -sS -o /dev/null -w '%{http_code}' --max-time 20 -X POST https://api.resend.com/emails \
			-H @<(printf 'Authorization: Bearer %s\n' "$key") -H 'Content-Type: application/json' \
			-H 'User-Agent: mentazia-monitor' --data-binary @- 2>/dev/null || true)"
	[[ "$code" == 2?? ]]
}

# ping_url <ok|fail|log> <texte> — echoes the HTTP status; healthchecks.io, Better Stack and Uptime Kuma push URLs.
monitor_ping() {
	local level="$1" text="${2:-}" url target status
	url="$(get_env MONITOR_PING_URL)"
	[[ -n "$url" ]] || return 1
	if [[ "$url" == */api/push/* ]]; then
		[[ "$level" == log ]] && return 1
		status=up
		[[ "$level" == fail ]] && status=down
		curl -sS -o /dev/null -w '%{http_code}' --max-time 10 --retry 2 -G "${url%%\?*}" \
			--data-urlencode "status=$status" --data-urlencode "msg=${text:0:200}" 2>/dev/null || true
		return 0
	fi
	target="${url%/}"
	case "$level" in
	fail) target="$target/fail" ;;
	log)
		# Only healthchecks.io has an endpoint that records an event without changing the check's state.
		[[ "$url" == *hc-ping* || "$url" == */ping/* ]] || return 1
		target="$target/log"
		;;
	esac
	printf '%s' "${text:0:9000}" |
		curl -sS -o /dev/null -w '%{http_code}' --max-time 10 --retry 2 --data-binary @- "$target" 2>/dev/null || true
}

monitor_log() {
	local line
	line="$(date -u +%Y-%m-%dT%H:%M:%SZ) $*"
	printf '%s\n' "$line"
	command -v logger >/dev/null 2>&1 && logger -t mentazia-monitor -- "$*" 2>/dev/null
	return 0
}

notify_operator() {
	local subject="${1:-Mentazia}" text="${2:-}" level="${3:-info}" ping_level
	{
		if resend_send "$subject" "$text"; then
			monitor_log "notification envoyée par e-mail : $subject"
		else
			monitor_log "notification sans e-mail (RESEND_API_KEY, RESEND_FROM_EMAIL ou OPERATOR_ALERT_EMAIL manquant, ou Resend injoignable) : $subject"
		fi
		case "$level" in
		fail) ping_level=fail ;;
		ok) ping_level=ok ;;
		*) ping_level=log ;;
		esac
		monitor_ping "$ping_level" "$subject"$'\n'"$text" >/dev/null || true
	} 2>/dev/null || true
	return 0
}

# ── Supervision continue ─────────────────────────────────────────────────────
monitor_scheduled() { grep -qs ' monitor run' "$CRON_FILE"; }

# The line install_monitor_cron (host.sh) adds to the instance's cron file, unless the operator turned monitoring off.
monitor_cron_line() {
	[[ -f "$MENTAZIA_STATE_DIR/monitor.disabled" ]] && return 0
	printf '*/5 * * * * root flock -n /run/mentazia-monitor.lock "%s/deploy/mentazia.sh" monitor run >> "%s" 2>&1\n' \
		"$APP_DIR" "$MONITOR_LOG_FILE"
}

monitor_state_file() { printf '%s/monitor.state' "$MENTAZIA_STATE_DIR"; }

# The alerting memory: what was last reported, what is waiting for confirmation, and the last ping.
declare -gA MON=()

monitor_state_load() {
	local key value file
	MON=([confirmed]="" [confirmed_since]="" [notified_at]="" [pending]="" [pending_count]=0 [ping_at]="" [ping_code]="")
	file="$(monitor_state_file)"
	[[ -f "$file" ]] || return 0
	while IFS='=' read -r key value; do
		[[ -n "$key" && -v "MON[$key]" ]] && MON[$key]="$value"
	done <"$file"
	return 0
}

monitor_state_save() {
	local file key
	file="$(monitor_state_file)"
	mkdir -p "$MENTAZIA_STATE_DIR" 2>/dev/null || return 0
	for key in confirmed confirmed_since notified_at pending pending_count ping_at ping_code; do
		printf '%s=%s\n' "$key" "${MON[$key]:-}"
	done >"$file.tmp" && mv -f "$file.tmp" "$file"
}

monitor_state_json() {
	local cron=false ping=false
	monitor_scheduled && cron=true
	[[ -n "$(get_env MONITOR_PING_URL)" ]] && ping=true
	printf '{"scheduled":%s,"pingConfigured":%s,"lastPingAt":%s,"lastPingCode":%s,"alertingSince":%s,"notifiedAt":%s}' \
		"$cron" "$ping" "$(json_str_or_null "$(iso_from_epoch "${MON[ping_at]:-}")")" "$(json_num_or_null "${MON[ping_code]:-}")" \
		"$(json_str_or_null "$([[ -n "${MON[confirmed]:-}" ]] && iso_from_epoch "${MON[confirmed_since]:-}")")" \
		"$(json_str_or_null "$(iso_from_epoch "${MON[notified_at]:-}")")"
}

label_of() {
	local id="$1" i
	for i in "${!HC_IDS[@]}"; do
		[[ "${HC_IDS[$i]}" == "$id" ]] && printf '%s' "${HC_LABELS[$i]}" && return 0
	done
	printf '%s' "$id"
}

# The e-mail body for a state change: what is wrong now, and what got fixed since the last alert.
monitor_report_text() {
	local previous="$1" i entry domain
	domain="$(get_env DOMAIN)"
	printf 'Serveur : %s\nÉtat global : %s\n\n' "${domain:-$(hostname)}" "$(hc_overall)"
	if [[ -n "$(hc_fingerprint)" ]]; then
		printf 'Points à traiter :\n'
		for i in "${!HC_IDS[@]}"; do
			case "${HC_STATUS[$i]}" in
			fail) printf '  [ÉCHEC] %s : %s\n' "${HC_LABELS[$i]}" "${HC_DETAILS[$i]}" ;;
			warn) printf '  [ATTENTION] %s : %s\n' "${HC_LABELS[$i]}" "${HC_DETAILS[$i]}" ;;
			esac
		done
	fi
	local resolved=""
	for entry in ${previous//,/ }; do
		[[ ",$(hc_fingerprint)," == *",${entry%%=*}="* ]] || resolved="$resolved  [RÉSOLU] $(label_of "${entry%%=*}")"$'\n'
	done
	[[ -n "$resolved" ]] && printf '\nRevenu à la normale :\n%s' "$resolved"
	printf '\nDétail : sudo %s/deploy/mentazia.sh doctor\n' "$APP_DIR"
	[[ -n "$domain" ]] && printf 'Console : https://app.%s/admin/instance\n' "$domain"
	return 0
}

monitor_subject() {
	local domain overall count
	domain="$(get_env DOMAIN)"
	domain="${domain:-$(hostname)}"
	overall="$(hc_overall)"
	count="$(hc_fingerprint | tr ',' '\n' | grep -c . || true)"
	case "$overall" in
	ok) printf '[Mentazia] Retour à la normale sur %s' "$domain" ;;
	warn) printf '[Mentazia] %s point(s) à surveiller sur %s' "$count" "$domain" ;;
	fail) printf '[Mentazia] Problème sur %s : %s point(s) à traiter' "$domain" "$count" ;;
	esac
}

# Decides whether this run must alert: a new state seen MONITOR_CONFIRM_RUNS times in a row, or a reminder.
monitor_should_notify() {
	local fingerprint="$1" now="$2"
	if [[ "$fingerprint" == "${MON[confirmed]}" ]]; then
		MON[pending]=""
		MON[pending_count]=0
		[[ "$(hc_overall)" == fail && -n "${MON[notified_at]}" ]] &&
			((now - MON[notified_at] >= MONITOR_REMIND_HOURS * 3600)) && return 0
		return 1
	fi
	if [[ "$fingerprint" == "${MON[pending]}" ]]; then
		MON[pending_count]=$((MON[pending_count] + 1))
	else
		MON[pending]="$fingerprint"
		MON[pending_count]=1
	fi
	((MON[pending_count] >= MONITOR_CONFIRM_RUNS))
}

monitor_run() {
	local fingerprint now previous overall code level
	require_repo
	monitor_state_load
	monitor_collect
	fingerprint="$(hc_fingerprint)"
	overall="$(hc_overall)"
	now="$(now_epoch)"
	previous="${MON[confirmed]}"
	if monitor_should_notify "$fingerprint" "$now"; then
		level=info
		[[ "$overall" == fail ]] && level=fail
		[[ "$overall" == ok ]] && level=ok
		notify_operator "$(monitor_subject)" "$(monitor_report_text "$previous")" "$level"
		[[ "$fingerprint" != "$previous" ]] && MON[confirmed_since]="$now"
		MON[confirmed]="$fingerprint"
		MON[notified_at]="$now"
		MON[pending]=""
		MON[pending_count]=0
		monitor_log "état : $overall ${fingerprint:-(tout va bien)}"
	fi
	code="$(monitor_ping "$([[ "$overall" == fail ]] && echo fail || echo ok)" "$(monitor_subject)"$'\n'"$(monitor_report_text "")" || true)"
	if [[ -n "$code" ]]; then
		MON[ping_at]="$now"
		MON[ping_code]="$code"
	fi
	monitor_state_save || true
	monitor_write_state || true
	return 0
}

monitor_install() {
	require_root
	require_repo
	[[ -f "$ENV_FILE" ]] || die "Pas de .env : lancez d'abord « install »."
	step "Supervision (toutes les 5 minutes, alerte au changement d'état)"
	echo "  Adresse(s) qui reçoivent les alertes, séparées par des virgules (vide : les administrateurs)."
	ask OPERATOR_ALERT_EMAIL "E-mail d'alerte" ""
	echo "  URL de ping d'un service externe (healthchecks.io, Better Stack, Uptime Kuma) : il vous"
	echo "  prévient si le serveur entier tombe et n'envoie plus rien. Laissez vide pour plus tard."
	ask MONITOR_PING_URL "URL de ping" ""
	ensure_secret MONITOR_HEALTH_TOKEN hex
	chmod 600 "$ENV_FILE"
	mkdir -p "$MENTAZIA_STATE_DIR"
	rm -f "$MENTAZIA_STATE_DIR/monitor.disabled"
	monitor_public_dir || true
	install_monitor_cron
	cat >"$MONITOR_LOGROTATE_FILE" <<EOF
$MONITOR_LOG_FILE {
	weekly
	rotate 8
	compress
	missingok
	notifempty
}
EOF
	ok "Supervision programmée toutes les 5 minutes ($CRON_FILE), journal : $MONITOR_LOG_FILE"
	[[ -n "$(get_env MONITOR_PING_URL)" ]] || warn "Pas d'URL de ping : personne ne sera prévenu si le serveur entier s'arrête (voir docs/exploitation/supervision.md)."
	echo "  Le détail complet de /api/health pour la supervision sera actif au prochain « restart » ou « update »."
	echo "  Testez l'envoi : sudo $APP_DIR/deploy/mentazia.sh monitor test"
}

monitor_test() {
	local domain code
	require_root
	require_repo
	domain="$(get_env DOMAIN)"
	if resend_send "[Mentazia] Test de la supervision" "Ceci est un essai de la supervision de ${domain:-ce serveur}. Si vous lisez ce message, les alertes vous parviendront."; then
		ok "E-mail de test envoyé à : $(monitor_operator_emails | paste -sd, -)"
	else
		warn "E-mail non envoyé : vérifiez RESEND_API_KEY, RESEND_FROM_EMAIL (domaine vérifié chez Resend) et OPERATOR_ALERT_EMAIL."
	fi
	code="$(monitor_ping ok "Test de la supervision Mentazia" || true)"
	if [[ -z "$(get_env MONITOR_PING_URL)" ]]; then
		warn "MONITOR_PING_URL vide : aucun ping externe."
	elif [[ "$code" == 2?? ]]; then
		ok "Ping externe reçu (HTTP $code)"
	else
		warn "Ping externe refusé ou impossible (HTTP ${code:-000}) : vérifiez MONITOR_PING_URL."
	fi
}

monitor_status() {
	local file="$MONITOR_PUBLIC_DIR/state.json"
	monitor_state_load
	if monitor_scheduled; then ok "Supervision programmée toutes les 5 minutes"; else warn "Supervision non programmée : sudo ./deploy/mentazia.sh monitor install"; fi
	[[ -f "$file" ]] && echo "  Dernier passage : $(sed -n 's/.*"generatedAt":"\([^"]*\)".*/\1/p' "$file")"
	if [[ -n "${MON[confirmed]}" ]]; then
		warn "Alerte en cours depuis $(iso_from_epoch "${MON[confirmed_since]}") : ${MON[confirmed]}"
	else
		ok "Aucune alerte en cours"
	fi
	[[ -n "${MON[ping_at]}" ]] && echo "  Dernier ping externe : $(iso_from_epoch "${MON[ping_at]}") (HTTP ${MON[ping_code]})"
	return 0
}

monitor_remove() {
	require_root
	mkdir -p "$MENTAZIA_STATE_DIR"
	touch "$MENTAZIA_STATE_DIR/monitor.disabled"
	install_monitor_cron
	ok "Supervision désactivée (l'état reste dans $MENTAZIA_STATE_DIR)"
}

cmd_doctor() {
	require_root
	require_repo
	[[ -f "$ENV_FILE" ]] || die "Pas de .env : lancez d'abord « install »."
	monitor_state_load
	local code=0
	health_check "$@" || code=$?
	exit "$code"
}

cmd_monitor() {
	local action="${1:-status}"
	case "$action" in
	install) monitor_install ;;
	run)
		require_root
		monitor_run
		;;
	test) monitor_test ;;
	status) monitor_status ;;
	remove) monitor_remove ;;
	*) die "Usage : sudo ./deploy/mentazia.sh monitor install | run | test | status | remove" ;;
	esac
}
