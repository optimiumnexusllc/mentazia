#!/usr/bin/env bash
# shellcheck shell=bash disable=SC2034
# Application life cycle: install, update (with automatic rollback), rollback, version, status,
# administrator account, and the day-to-day commands.
# Part of deploy/mentazia.sh — sourced, never run directly.

APP_SERVICES=(web worker migrate)
UPDATE_HEALTH_TIMEOUT="${UPDATE_HEALTH_TIMEOUT:-180}"
WEB_READY_TIMEOUT="${WEB_READY_TIMEOUT:-300}"
HEALTH_POLL_INTERVAL="${HEALTH_POLL_INTERVAL:-5}"

# ── Versions (deploy/lib/release.sh when present, else build from source) ────
current_version() {
	local version=""
	has_fn release_current && version="$(release_current 2>/dev/null || true)"
	printf '%s' "${version:-source}"
}

target_version() {
	local version=""
	has_fn release_target && version="$(release_target "$@" 2>/dev/null || true)"
	printf '%s' "${version:-${1:-source}}"
}

# Version of the deployment files themselves (scripts, compose file) when installed from an archive.
bundle_version() { cat "$APP_DIR/VERSION" 2>/dev/null || echo source; }

# Keeps the running images as :previous so a source build can be rolled back.
tag_previous_images() {
	local service
	for service in "${APP_SERVICES[@]}"; do
		docker image inspect "mentazia-$service:latest" >/dev/null 2>&1 &&
			docker image tag "mentazia-$service:latest" "mentazia-$service:previous"
	done
	return 0
}

restore_previous_images() {
	local service
	for service in "${APP_SERVICES[@]}"; do
		docker image inspect "mentazia-$service:previous" >/dev/null 2>&1 || return 1
	done
	for service in "${APP_SERVICES[@]}"; do
		docker image tag "mentazia-$service:previous" "mentazia-$service:latest"
	done
}

# Gets the images of a version ready without touching what is running.
prepare_version() {
	local version="$1"
	if [[ "$version" == source ]]; then
		step "Construction des images depuis le code (5 à 15 minutes la première fois)"
		tag_previous_images
		compose build --pull "${APP_SERVICES[@]}"
		return
	fi
	step "Récupération de la version $version (images signées)"
	has_fn release_fetch || die "Module de versions (deploy/lib/release.sh) absent : impossible d'installer la version $version."
	release_fetch "$version" || die "La version $version n'a pas pu être récupérée ou vérifiée : rien n'a été changé."
	ok "Version $version récupérée et vérifiée"
}

activate_version() {
	local version="$1"
	[[ "$version" == source ]] && ! has_fn release_activate && return 0
	if has_fn release_activate; then
		release_activate "$version" || die "Impossible d'enregistrer la version $version dans .env."
	fi
}

# ── Santé ────────────────────────────────────────────────────────────────────
container_health() { docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$1" 2>/dev/null || echo missing; }

# Waits until every given container reports healthy; returns 1 on timeout or when one turns unhealthy.
wait_containers_healthy() {
	local timeout="$1" deadline id status all
	shift
	deadline=$((SECONDS + timeout))
	while ((SECONDS < deadline)); do
		all=1
		for id in "$@"; do
			status="$(container_health "$id")"
			case "$status" in
			healthy) ;;
			unhealthy | exited | dead | missing) return 1 ;;
			*) all=0 ;;
			esac
		done
		((all)) && return 0
		sleep "$HEALTH_POLL_INTERVAL"
	done
	return 1
}

# The external check (deploy/lib/monitor.sh) when it worked before the change, else the containers' own
# /api/health probe: a site whose DNS or certificate is not ready yet must not look like a broken release.
app_healthy() {
	local use_external="${1:-0}" id ids
	ids="$(compose ps -q web 2>/dev/null)"
	[[ -n "$ids" ]] || return 1
	for id in $ids; do
		[[ "$(container_health "$id")" == healthy ]] || return 1
	done
	if [[ "$use_external" == 1 ]] && has_fn health_check; then
		health_check >/dev/null 2>&1 || return 1
	fi
	return 0
}

wait_app_healthy() {
	local timeout="$1" use_external="${2:-0}" deadline
	deadline=$((SECONDS + timeout))
	while ((SECONDS < deadline)); do
		app_healthy "$use_external" && return 0
		sleep "$HEALTH_POLL_INTERVAL"
	done
	return 1
}

external_baseline() {
	has_fn health_check && health_check >/dev/null 2>&1 && echo 1 && return
	echo 0
}

wait_healthy() {
	printf '%s\n' "  Attente de l'application (jusqu'à $((WEB_READY_TIMEOUT / 60)) minutes)"
	if wait_app_healthy "$WEB_READY_TIMEOUT" 0; then
		ok "Application en ligne et base de données joignable"
		return 0
	fi
	compose logs --tail 60 web migrate || true
	die "L'application ne répond pas après $((WEB_READY_TIMEOUT / 60)) minutes. Journaux ci-dessus ; « sudo $APP_DIR/deploy/mentazia.sh logs web » pour suivre."
}

# ── Bascule sans coupure ─────────────────────────────────────────────────────
# Starts the new web container next to the old one, waits for it to be healthy, then retires the old
# one; Caddy sends traffic to whichever answers (Docker DNS lists both, lb_try_duration retries).
# On failure the new container is removed and the old one keeps serving: returns 1.
rollout_web() {
	local old_ids new_ids=() id count
	old_ids="$(compose ps -q web 2>/dev/null)"
	if [[ -z "$old_ids" ]]; then
		compose up -d --no-deps web
		read -r -a new_ids <<<"$(compose ps -q web | paste -sd' ' -)"
		wait_containers_healthy "$WEB_READY_TIMEOUT" "${new_ids[@]}"
		return
	fi
	count=$(wc -w <<<"$old_ids")
	compose up -d --no-deps --no-recreate --scale "web=$((count + 1))" web
	for id in $(compose ps -q web); do
		grep -qx "$id" <<<"$old_ids" || new_ids+=("$id")
	done
	((${#new_ids[@]})) || return 1
	if ! wait_containers_healthy "$WEB_READY_TIMEOUT" "${new_ids[@]}"; then
		warn "Le nouveau conteneur web ne démarre pas correctement ; l'ancien continue de servir."
		docker logs --tail 40 "${new_ids[0]}" 2>&1 | sed 's/^/    /' >&2 || true
		docker rm -f "${new_ids[@]}" >/dev/null 2>&1 || true
		return 1
	fi
	# Graceful stop: in-flight requests finish, new ones are retried by Caddy on the new container.
	for id in $old_ids; do
		docker stop -t 30 "$id" >/dev/null && docker rm "$id" >/dev/null
	done
	compose up -d --no-deps --no-recreate --scale web=1 web >/dev/null 2>&1 || true
	return 0
}

run_migrations() {
	step "Migrations de la base"
	compose up -d postgres >/dev/null
	compose run --rm migrate
}

switch_to_current_images() {
	rollout_web || return 1
	compose up -d --no-deps worker
	compose up -d --no-deps caddy
	compose exec -T caddy caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null 2>&1 || true
}

# ── Mesure de la coupure ─────────────────────────────────────────────────────
# Probes https://app.<domain>/api/health through the local Caddy twice a second during the switch.
PROBE_PID=""
PROBE_FILE=""
probe_url() { printf 'https://app.%s/api/health' "$(get_env DOMAIN)"; }
probe_once() { curl -ksf -o /dev/null --max-time 2 --resolve "app.$(get_env DOMAIN):443:127.0.0.1" "$(probe_url)"; }

start_probe() {
	PROBE_FILE=""
	[[ -n "$(get_env DOMAIN)" ]] && probe_once || return 0
	PROBE_FILE="$(mktemp)"
	(
		trap - ERR
		while :; do
			if probe_once; then echo "1 $(date +%s.%N)"; else echo "0 $(date +%s.%N)"; fi
			sleep 0.5
		done
	) >"$PROBE_FILE" 2>/dev/null &
	PROBE_PID=$!
}

stop_probe() {
	[[ -n "$PROBE_PID" ]] || return 0
	kill "$PROBE_PID" 2>/dev/null || true
	wait "$PROBE_PID" 2>/dev/null || true
	PROBE_PID=""
	local result
	result="$(awk '
		$1 == 0 { if (!start) start = $2; next }
		$1 == 1 { if (start) { gap = $2 - start; if (gap > longest) longest = gap; total += gap; start = 0 } }
		END { printf "%.1f %.1f %d", longest, total, NR }' "$PROBE_FILE")"
	rm -f "$PROBE_FILE"
	local longest total samples
	read -r longest total samples <<<"$result"
	if [[ "$total" == "0.0" ]]; then
		ok "Coupure mesurée pendant la bascule : aucune ($samples sondages)"
	else
		warn "Coupure mesurée pendant la bascule : ${longest} s au plus long, ${total} s au total ($samples sondages)"
	fi
	record_history downtime - - "${longest}s"
}

# ── Sauvegarde avant changement ──────────────────────────────────────────────
# Prints the backup identifier. Uses deploy/lib/backup.sh's backup_now when present.
backup_before() {
	local label="$1" id
	if has_fn backup_now; then
		id="$(backup_now "$label" | tail -n 1)" || return 1
		[[ -n "$id" ]] || return 1
		printf '%s' "$id"
		return 0
	fi
	cmd_backup >&2 || return 1
	find "$BACKUP_DIR" -maxdepth 1 -name 'mentazia-*.dump' | sort | tail -n 1
}

restore_backup() {
	local id="$1"
	if has_fn backup_restore; then
		backup_restore "$id"
	else
		NONINTERACTIVE=1 cmd_restore "$id"
	fi
}

has_tty() { { : >/dev/tty; } 2>/dev/null; }

# Two PostgreSQL roles: the owner runs the migrations, web/worker/tools connect as the non-superuser
# role « mentazia_app ». The role is created (idempotently) by docker/db-roles.mjs in the migrate
# service as soon as POSTGRES_APP_PASSWORD exists, so converting an existing server only needs it.
ensure_db_roles() {
	[[ -n "$(get_env POSTGRES_APP_PASSWORD)" ]] && return 0
	step "Rôles de la base de données"
	ensure_secret POSTGRES_APP_PASSWORD hex
	ok "Rôle applicatif « mentazia_app » préparé (créé par les migrations)"
}

notify() { has_fn notify_operator && { notify_operator "$1" "$2" >/dev/null 2>&1 || true; }; return 0; }

# ── Compte administrateur ────────────────────────────────────────────────────
tools_run() {
	local tty=()
	[[ -t 0 && -t 1 ]] || tty=(-T)
	[[ "$(current_version)" == source ]] && compose --profile tools build tools >/dev/null
	compose --profile tools run --rm --no-deps "${tty[@]}" tools "$@"
}

is_admin() {
	local count
	count="$(echo "SELECT count(*) FROM \"user\" WHERE lower(email) = lower(:'email') AND role = 'admin';" |
		compose exec -T postgres psql -U mentazia -d mentazia -tAq -v email="$1" 2>/dev/null || echo 0)"
	[[ "${count//[[:space:]]/}" =~ ^[1-9] ]]
}

# The account gets a random password nobody knows; the owner chooses theirs through a one-time reset
# link (Better Auth, valid 1 h), sent by e-mail or shown once on this terminal — never written to a log.
invite_admin() {
	local email="$1" force="${2:-0}" delivery=link output url
	[[ -n "$(get_env RESEND_API_KEY)" ]] && delivery=email
	if [[ "$force" != 1 ]] && is_admin "$email"; then
		ok "Compte administrateur $email : déjà en place"
		return 0
	fi
	if [[ "$delivery" == link ]] && ! has_tty; then
		warn "Compte administrateur non créé : sans Resend ni terminal, le lien d'accès ne peut pas être remis."
		info "Plus tard : sudo $APP_DIR/deploy/mentazia.sh admin-invite $email"
		return 0
	fi
	step "Compte administrateur ($email)"
	if ! output="$(tools_run pnpm --silent -C packages/deployment exec tsx scripts/create-admin.ts --email "$email" --delivery "$delivery")"; then
		warn "Création du compte administrateur impossible (voir ci-dessus)."
		info "Solution de repli : créez votre compte sur https://app.$(get_env DOMAIN)/auth/register puis « sudo $APP_DIR/deploy/mentazia.sh admin $email »."
		return 0
	fi
	grep -q '^ACCOUNT=created' <<<"$output" && ok "Compte $email créé avec les droits administrateur"
	grep -q '^ACCOUNT=existing' <<<"$output" && ok "Compte $email existant : droits administrateur accordés"
	if grep -q '^DELIVERY=email' <<<"$output"; then
		ok "Invitation envoyée à $email : cliquez sur le lien du message (valable 1 heure) pour choisir votre mot de passe."
		return 0
	fi
	url="$(sed -n 's/^RESET_URL=//p' <<<"$output")"
	grep -q '^EMAIL_FAILED=1' <<<"$output" && warn "L'e-mail n'est pas parti (domaine pas encore vérifié chez Resend ?) : voici le lien à la place."
	if [[ -n "$url" ]] && has_tty; then
		{
			printf '\n  %sLien personnel pour choisir votre mot de passe (affiché une seule fois, valable 1 heure) :%s\n' "$BOLD" "$RESET"
			printf '  %s\n\n' "$url"
			printf '  Ne le partagez pas. Expiré ? « sudo %s/deploy/mentazia.sh admin-invite %s » en donne un nouveau.\n' "$APP_DIR" "$email"
		} >/dev/tty
	fi
}

cmd_admin_invite() {
	require_root
	require_repo
	local email="${1:-$(get_env ADMIN_EMAIL)}"
	validate_value email "$email" || die "Usage : sudo $APP_DIR/deploy/mentazia.sh admin-invite votre@email.com"
	invite_admin "$email" 1
}

# ── Résumé ───────────────────────────────────────────────────────────────────
print_summary() {
	local domain ip
	domain="$(get_env DOMAIN)"
	ip="$(public_ip)"
	cat <<EOF

${GREEN}${BOLD}Mentazia est installé (version $(current_version)).${RESET}

  Site vitrine     https://www.$domain   (FR) · https://www.$domain/en (EN)
  Application      https://app.$domain
  Administration   https://app.$domain/admin

${BOLD}Étapes restantes${RESET}
  1. DNS chez votre registrar : enregistrements A pour @, www et app → ${ip:-IP du serveur}
  2. Connectez-vous avec le lien reçu pour ${BOLD}$(get_env ADMIN_EMAIL)${RESET} (nouveau lien : « admin-invite »)
  3. Google OAuth, URI de redirection : https://app.$domain/api/auth/callback/google
  4. Resend : ajoutez le domaine mail.$domain et ses enregistrements DNS (SPF, DKIM)

${BOLD}Prochaine étape : la mise en service${RESET}
  sudo $APP_DIR/deploy/mentazia.sh go-live
  (vérifie Stripe, webhooks, e-mails, supervision et sauvegardes avant d'ouvrir au public)

  État : sudo $APP_DIR/deploy/mentazia.sh status · Version : sudo $APP_DIR/deploy/mentazia.sh version
EOF
}

# ── Commandes ────────────────────────────────────────────────────────────────
# install [--config fichier] [--version X] [--harden] [--ssh] [--no-harden] [--force]
cmd_install() {
	local version="" harden=ask ssh=0 force=0
	while (($#)); do
		case "$1" in
		--version)
			version="${2:-}"
			shift
			;;
		--harden) harden=1 ;;
		--no-harden) harden=0 ;;
		--ssh) ssh=1 ;;
		--force) force=1 ;;
		*) die "Option inconnue pour install : $1" ;;
		esac
		shift
	done
	FIX_OWNERSHIP=1 require_root
	require_repo
	acquire_lock
	step "Installation de Mentazia dans $APP_DIR"
	PREFLIGHT_FORCE="$force" preflight_gate install
	install_packages
	install_docker
	ensure_swap
	configure_firewall
	if [[ "$harden" == ask ]]; then
		harden=0
		confirm "Durcir le serveur maintenant (mises à jour de sécurité automatiques, fail2ban, réglages noyau, journaux limités) ? Recommandé." && harden=1
	fi
	if ((harden)); then
		harden_unattended_upgrades
		harden_fail2ban
		harden_sysctl
		harden_logs
		((ssh)) && harden_ssh
	fi
	configure_env
	check_dns

	local target
	target="$(target_version "$version")"
	prepare_version "$target"
	activate_version "$target"
	# Supervision before the first start, so the web container already gets MONITOR_HEALTH_TOKEN.
	has_fn monitor_install && monitor_install
	step "Démarrage"
	compose up -d postgres
	ensure_db_roles
	compose up -d --remove-orphans
	wait_healthy
	install_cron
	invite_admin "$(get_env ADMIN_EMAIL)"
	step "Sauvegarde initiale"
	local backup_id
	if backup_id="$(backup_before initial)"; then
		ok "Sauvegarde initiale : $backup_id"
	else
		warn "Sauvegarde initiale impossible : lancez « sudo $APP_DIR/deploy/mentazia.sh backup » et lisez l'erreur."
	fi
	record_history install - "$target" ok
	notify "Mentazia installé" "Installation terminée sur $(hostname) (version $target)."
	print_summary
}

update_code_from_git() {
	if [[ -d "$APP_DIR/.git" ]] && git -C "$APP_DIR" remote get-url origin >/dev/null 2>&1; then
		step "Récupération du code (git pull)"
		git -C "$APP_DIR" pull --ff-only
	fi
}

# In archive installs the scripts update themselves first (get.sh --update), then hand over to the
# new ones so the new version's own update logic runs.
refresh_bundle() {
	local target="$1"
	shift
	[[ "$target" != source && "$(bundle_version)" != source && "$(bundle_version)" != "$target" ]] || return 0
	[[ -x "$APP_DIR/deploy/get.sh" ]] || return 0
	step "Fichiers de déploiement de la version $target"
	MENTAZIA_DIR="$APP_DIR" bash "$APP_DIR/deploy/get.sh" --update --no-run --version "$target" ||
		die "Archive de la version $target non récupérée ou non vérifiée : rien n'a été changé."
	exec "$APP_DIR/deploy/mentazia.sh" update "$target" --resumed "$@"
}

apply_env_defaults() {
	# Settings introduced by later releases get their defaults on the way through.
	if [[ -z "$(get_env PUBLIC_SITE_URL)" && -n "$(get_env DOMAIN)" ]]; then
		set_env PUBLIC_SITE_URL "https://www.$(get_env DOMAIN)"
		ok "Site vitrine activé sur https://www.$(get_env DOMAIN)"
	fi
	[[ -n "$(get_env MONITOR_HEALTH_TOKEN)" ]] || ensure_secret MONITOR_HEALTH_TOKEN hex
	if [[ -z "$(get_env INDEXNOW_KEY)" ]]; then
		ensure_secret INDEXNOW_KEY hex
		ok "Clé IndexNow créée pour le site vitrine"
	fi
}

# update [version] [--force] [--restore-db-on-failure]
cmd_update() {
	local version="" force=0 resumed=0 restore_db="${ROLLBACK_RESTORE_DB:-0}" passthrough=()
	while (($#)); do
		case "$1" in
		--force) force=1 passthrough+=("$1") ;;
		--resumed) resumed=1 ;;
		--restore-db-on-failure) restore_db=1 passthrough+=("$1") ;;
		-*) die "Option inconnue pour update : $1" ;;
		*) version="$1" ;;
		esac
		shift
	done
	require_root
	require_repo
	[[ -f "$ENV_FILE" ]] || die "Pas de .env : lancez d'abord « install »."
	acquire_lock
	((resumed)) || preflight_gate update

	local from target
	from="$(current_version)"
	[[ "$from" == source ]] && update_code_from_git
	target="$(target_version "$version")"
	((resumed)) || refresh_bundle "$target" "${passthrough[@]}"
	if [[ "$target" == "$from" && "$target" != source && "$force" != 1 ]]; then
		ok "Déjà à jour : version $from en service (--force pour réinstaller la même version)."
		return 0
	fi
	step "Mise à jour : $from → $target"
	apply_env_defaults

	step "Sauvegarde avant mise à jour (obligatoire)"
	local backup_id
	backup_id="$(backup_before pre-update)" || die "Sauvegarde impossible : mise à jour annulée, rien n'a été changé."
	ok "Sauvegarde pré-mise-à-jour : $backup_id"

	ensure_db_roles
	prepare_version "$target"
	local external
	external="$(external_baseline)"
	start_probe
	activate_version "$target"
	if ! run_migrations; then
		stop_probe
		auto_rollback "$from" "$target" "$backup_id" "$restore_db" "les migrations de la base ont échoué" 0
	fi
	step "Bascule vers la nouvelle version"
	if ! switch_to_current_images; then
		stop_probe
		auto_rollback "$from" "$target" "$backup_id" "$restore_db" "le nouveau conteneur web ne devient pas sain" 0
	fi
	step "Contrôle de santé (jusqu'à $UPDATE_HEALTH_TIMEOUT s)"
	if ! wait_app_healthy "$UPDATE_HEALTH_TIMEOUT" "$external"; then
		stop_probe
		auto_rollback "$from" "$target" "$backup_id" "$restore_db" "le contrôle de santé échoue après la bascule" 1
	fi
	stop_probe
	ok "Version $target en service et en bonne santé"
	docker image prune -f >/dev/null 2>&1 || true
	has_fn release_prune && { release_prune || true; }
	record_history update "$from" "$target" ok
	notify "Mise à jour réussie" "Mentazia est passé de $from à $target sur $(hostname). Sauvegarde préalable : $backup_id."
	notify_indexnow || true
	ok "Mise à jour terminée"
}

# Puts the previous images back (always), and the database only with explicit consent: migrations
# cannot be undone automatically, and restoring loses what was written since the backup.
auto_rollback() {
	local from="$1" target="$2" backup_id="$3" restore_db="$4" reason="$5" switched="$6"
	warn "Échec de la mise à jour : $reason. Retour automatique à la version $from."
	if [[ "$from" == source || -z "$from" ]]; then
		restore_previous_images || warn "Aucune image précédente conservée : reconstruction nécessaire."
	fi
	activate_version "$from"
	# Before the switch the old containers never stopped serving: only the records go back.
	if [[ "$switched" == 0 ]]; then
		ok "Version $from toujours en service (elle n'a pas été arrêtée)."
	elif switch_to_current_images && wait_app_healthy "$UPDATE_HEALTH_TIMEOUT" 0; then
		ok "Version $from remise en service."
	else
		warn "La version $from ne répond pas non plus correctement."
	fi
	warn "Les migrations de base de données déjà appliquées ne sont PAS annulées automatiquement."
	info "Si l'ancienne version fonctionne mal avec la base, restaurez la sauvegarde d'avant la mise à jour :"
	info "  $backup_id (les données écrites depuis seraient perdues)."
	if [[ "$restore_db" == 1 ]] || confirm_word RESTAURER "Restaurer maintenant la base depuis $backup_id ?"; then
		ASSUME_YES=1 restore_backup "$backup_id" && ok "Base restaurée depuis $backup_id"
		record_history update "$from" "$target" "rolled-back+db-restored"
	else
		info "Base laissée telle quelle. Plus tard : sudo $APP_DIR/deploy/mentazia.sh restore $backup_id"
		record_history update "$from" "$target" rolled-back
	fi
	notify "Mise à jour annulée" "La mise à jour $from → $target a échoué ($reason) sur $(hostname) ; la version $from a été remise en service. Sauvegarde : $backup_id."
	die "Mise à jour annulée ($reason). Journaux : sudo $APP_DIR/deploy/mentazia.sh logs web"
}

# rollback [version]: back to the previous (or given) version, images only; the database is offered.
cmd_rollback() {
	local version="${1:-}" from target
	require_root
	require_repo
	acquire_lock
	from="$(current_version)"
	if [[ -n "$version" ]]; then
		target="$version"
	elif has_fn release_previous; then
		target="$(release_previous 2>/dev/null || true)"
	fi
	target="${target:-source}"
	[[ "$target" != "$from" || "$from" == source ]] || die "La version $target est déjà en service."
	if ! confirm "Revenir de $from à $target ? (la base de données n'est pas modifiée)"; then
		[[ "$NONINTERACTIVE" == 1 ]] || die "Retour arrière annulé."
	fi
	if [[ "$target" == source && "$from" == source ]]; then
		step "Retour aux images construites avant la dernière mise à jour"
		restore_previous_images || die "Aucune image précédente conservée sur ce serveur."
	else
		step "Retour arrière : $from → $target"
		prepare_version "$target"
		activate_version "$target"
	fi
	start_probe
	switch_to_current_images || {
		stop_probe
		die "La version $target ne démarre pas : l'ancienne reste en service."
	}
	stop_probe
	wait_app_healthy "$UPDATE_HEALTH_TIMEOUT" 0 || die "La version $target ne répond pas correctement : « logs web »."
	record_history rollback "$from" "$target" ok
	notify "Retour arrière effectué" "Mentazia est revenu de $from à $target sur $(hostname)."
	ok "Version $target en service."
	info "La base n'a pas été touchée. Si besoin : « sudo $APP_DIR/deploy/mentazia.sh restore <sauvegarde> »."
}

last_history() { grep "|$1|" "$STATE_DIR/history.log" 2>/dev/null | grep -E '\|ok$' | tail -n 1 | cut -d'|' -f1; }

cmd_version() {
	local json=0 current available last_update last_backup=""
	[[ "${1:-}" == --json ]] && json=1
	current="$(current_version)"
	available="$(target_version 2>/dev/null)"
	[[ "$current" == source && -d "$APP_DIR/.git" ]] && current="source ($(git -C "$APP_DIR" log -1 --format='%h du %cs' 2>/dev/null || echo '?'))"
	last_update="$(last_history update)"
	[[ -n "$last_update" ]] || last_update="$(last_history install)"
	has_fn backup_latest_ok && last_backup="$(backup_latest_ok 2>/dev/null || true)"
	if ((json)); then
		printf '{"current":"%s","available":"%s","bundle":"%s","last_update":"%s","last_backup":"%s"}\n' \
			"$(json_escape "$current")" "$(json_escape "$available")" "$(json_escape "$(bundle_version)")" "$last_update" "$(json_escape "$last_backup")"
		return 0
	fi
	printf '  %-26s %s\n' "Version en service" "$current"
	printf '  %-26s %s\n' "Dernière version publiée" "${available:-inconnue}"
	printf '  %-26s %s\n' "Fichiers de déploiement" "$(bundle_version)"
	printf '  %-26s %s\n' "Dernière mise à jour" "${last_update:-jamais}"
	[[ -n "$last_backup" ]] && printf '  %-26s %s\n' "Dernière sauvegarde réussie" "$last_backup"
	if [[ -n "$available" && "$available" != source && "$available" != "${current%% *}" ]]; then
		info "Mettre à jour : sudo $APP_DIR/deploy/mentazia.sh update $available"
	fi
	return 0
}

# Sends the public site's pages to IndexNow (Bing, Yandex, Seznam, Naver) after an update,
# so new and changed pages are crawled within hours rather than weeks.
notify_indexnow() {
	local domain key site
	domain="$(get_env DOMAIN)"
	key="$(get_env INDEXNOW_KEY)"
	[[ -n "$domain" && -n "$key" ]] || return 0
	site="https://www.$domain"
	if ! curl -fsS --max-time 15 "$site/$key.txt" 2>/dev/null | grep -qx "$key"; then
		warn "IndexNow : $site/$key.txt n'est pas encore accessible, envoi reporté à la prochaine mise à jour"
		return 0
	fi
	local status
	status="$(
		curl -fsS --max-time 30 "$site/sitemap.xml" |
			python3 -c '
import json, re, sys
key, host = sys.argv[1], sys.argv[2]
urls = [u for u in re.findall(r"<loc>\s*([^<\s]+)\s*</loc>", sys.stdin.read()) if u.startswith("https://" + host + "/") or u == "https://" + host]
print(json.dumps({"host": host, "key": key, "keyLocation": "https://" + host + "/" + key + ".txt", "urlList": urls[:10000]}))
' "$key" "www.$domain" |
			curl -sS -o /dev/null -w '%{http_code}' --max-time 30 -H 'Content-Type: application/json; charset=utf-8' \
				--data-binary @- https://api.indexnow.org/indexnow
	)" || status="000"
	case "$status" in
	200 | 202) ok "IndexNow : pages du site vitrine envoyées à Bing (HTTP $status)" ;;
	*) warn "IndexNow : envoi refusé ou impossible (HTTP $status), sans conséquence pour le site" ;;
	esac
}

cmd_indexnow() {
	require_root
	require_repo
	notify_indexnow
}

cmd_status() {
	require_repo
	compose ps
	local domain
	domain="$(get_env DOMAIN)"
	if [[ -n "$domain" ]] && curl -fsS --max-time 10 "https://app.$domain/api/health" >/dev/null 2>&1; then
		ok "https://app.$domain répond (HTTPS et base de données OK)"
	else
		warn "https://app.${domain:-?} ne répond pas encore depuis Internet (DNS ou certificat en cours ?)"
	fi
	report_missing_keys
	cmd_version
	if has_fn backup_status_report; then
		backup_status_report
		return 0
	fi
	local last
	# Backup names embed a sortable timestamp, so the last name in order is the newest.
	last="$(find "$BACKUP_DIR" -maxdepth 1 -name 'mentazia-*.dump' 2>/dev/null | sort | tail -n 1)"
	if [[ -n "$last" ]]; then
		ok "Dernière sauvegarde : $(basename "$last")"
	else
		warn "Aucune sauvegarde pour l'instant"
	fi
}

cmd_logs() {
	require_repo
	compose logs -f --tail 200 "$@"
}

cmd_restart() {
	require_root
	require_repo
	compose up -d --force-recreate web worker caddy
	wait_healthy
}

cmd_config() {
	require_root
	require_repo
	if [[ -n "$CONFIG_FILE" || "$NONINTERACTIVE" == 1 ]]; then
		configure_env
	else
		"${EDITOR:-nano}" "$ENV_FILE"
		chmod 600 "$ENV_FILE"
		report_missing_keys
	fi
	cmd_restart
}
