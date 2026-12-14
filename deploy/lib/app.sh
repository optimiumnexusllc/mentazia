#!/usr/bin/env bash
# shellcheck shell=bash disable=SC2034
# Build, start, health, install/update and day-to-day commands.
# Part of deploy/mentazia.sh — sourced, never run directly.

# ── Application ──────────────────────────────────────────────────────────────
build_and_start() {
	step "Construction des images (5 à 15 minutes la première fois)"
	compose build --pull
	step "Démarrage"
	compose up -d --remove-orphans
	wait_healthy
}

wait_healthy() {
	local status
	printf '%s' "  Attente de l'application"
	for _ in $(seq 1 60); do
		status="$(docker inspect -f '{{.State.Health.Status}}' "$(compose ps -q web)" 2>/dev/null || echo starting)"
		if [[ "$status" == "healthy" ]]; then
			echo
			ok "Application en ligne et base de données joignable"
			return
		fi
		printf '.'
		sleep 5
	done
	echo
	compose logs --tail 60 web migrate || true
	die "L'application ne répond pas après 5 minutes. Journaux ci-dessus ; « sudo ./deploy/mentazia.sh logs web » pour suivre."
}

print_summary() {
	local domain ip
	domain="$(get_env DOMAIN)"
	ip="$(public_ip)"
	cat <<EOF

${GREEN}${BOLD}Mentazia est déployé.${RESET}

  Site vitrine     https://www.$domain   (FR) · https://www.$domain/en (EN)
  Application      https://app.$domain
  Test IA gratuit  https://www.$domain/test-ia
  Audit gratuit    https://www.$domain/audit

${BOLD}Étapes restantes${RESET}
  1. DNS chez votre registrar : enregistrements A pour @, www et app → ${ip:-IP du serveur}
  2. Créez votre compte sur https://app.$domain/auth/register, puis :
       sudo $APP_DIR/deploy/mentazia.sh admin votre@email.com
  3. Stripe : sudo $APP_DIR/deploy/mentazia.sh stripe-setup
     Webhook : https://app.$domain/api/auth/stripe/webhook
  4. Google OAuth, URI de redirection : https://app.$domain/api/auth/callback/google
  5. Resend : ajoutez le domaine mail.$domain et ses enregistrements DNS (SPF, DKIM)

  État : sudo $APP_DIR/deploy/mentazia.sh status
EOF
}

# ── Commandes ────────────────────────────────────────────────────────────────
cmd_install() {
	require_root
	require_repo
	step "Installation de Mentazia dans $APP_DIR"
	check_os
	install_packages
	install_docker
	ensure_swap
	configure_firewall
	configure_env
	check_dns
	build_and_start
	install_cron
	print_summary
}

cmd_update() {
	require_root
	require_repo
	[[ -f "$ENV_FILE" ]] || die "Pas de .env : lancez d'abord « install »."
	if [[ -d "$APP_DIR/.git" ]] && git -C "$APP_DIR" remote get-url origin >/dev/null 2>&1; then
		step "Récupération du code (git pull)"
		git -C "$APP_DIR" pull --ff-only
	else
		step "Code local utilisé (pas de dépôt git distant : remplacez les fichiers puis relancez « update »)"
	fi
	# Settings introduced by later releases get their defaults on the way through.
	if [[ -z "$(get_env PUBLIC_SITE_URL)" && -n "$(get_env DOMAIN)" ]]; then
		set_env PUBLIC_SITE_URL "https://www.$(get_env DOMAIN)"
		ok "Site vitrine activé sur https://www.$(get_env DOMAIN)"
	fi
	step "Sauvegarde avant mise à jour"
	cmd_backup
	if [[ -z "$(get_env INDEXNOW_KEY)" ]]; then
		ensure_secret INDEXNOW_KEY hex
		ok "Clé IndexNow créée pour le site vitrine"
	fi
	# Rebuilding then `up` re-runs the migrate service before web and worker restart.
	build_and_start
	docker image prune -f >/dev/null
	notify_indexnow || true
	ok "Mise à jour terminée"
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
	"${EDITOR:-nano}" "$ENV_FILE"
	chmod 600 "$ENV_FILE"
	report_missing_keys
	cmd_restart
}
