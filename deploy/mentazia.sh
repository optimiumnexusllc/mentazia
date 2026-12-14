#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────────────────────
# Mentazia : déploiement et exploitation tout-en-un sur un VPS Ubuntu / Debian.
#
#   sudo ./deploy/mentazia.sh install        Installe tout (Docker, pare-feu, HTTPS, app)
#   sudo ./deploy/mentazia.sh update         Met à jour le code et redéploie sans perte
#   sudo ./deploy/mentazia.sh status         État des services et santé de l'app
#   sudo ./deploy/mentazia.sh logs [service] Journaux (web, worker, caddy, postgres…)
#   sudo ./deploy/mentazia.sh restart        Redémarre après modification du .env
#   sudo ./deploy/mentazia.sh config         Ouvre le .env dans un éditeur puis redémarre
#   sudo ./deploy/mentazia.sh backup         Sauvegarde la base (automatique chaque nuit)
#   sudo ./deploy/mentazia.sh restore <fich> Restaure une sauvegarde
#   sudo ./deploy/mentazia.sh admin <email>  Donne les droits admin à un compte
#   sudo ./deploy/mentazia.sh stripe-setup [--dry-run|--yes]   Aligne les offres et prix Stripe sur le code
#   sudo ./deploy/mentazia.sh stripe-verify [--wait]
#                                            Vérifie prix, webhook et secret avec la clé de test
#   sudo ./deploy/mentazia.sh check-dns      Vérifie que le domaine pointe sur ce serveur
#   sudo ./deploy/mentazia.sh smoke [--provider nom] [--json] [--free]
#                                            Teste chaque intégration externe avec les vraies clés
#   sudo ./deploy/mentazia.sh indexnow       Envoie les pages du site vitrine à Bing (IndexNow)
#   sudo ./deploy/mentazia.sh maintenance on ["message"] | off | status
#                                            Mode maintenance (aussi dans /admin/maintenance)
#   sudo ./deploy/mentazia.sh doctor [--json]  Bilan de santé complet (services, disque, certificats…)
#   sudo ./deploy/mentazia.sh monitor install | test | status | remove
#                                            Supervision toutes les 5 min, alerte e-mail au changement d'état
#   sudo ./deploy/mentazia.sh go-live [--quick] [--no-email] | --done <étape>
#                                            Mise en service : vérifie chaque étape, rapport dans /var/lib/mentazia
#
# Mode non interactif : définissez les variables avant l'appel, par exemple
#   DOMAIN=mentazia.com ACME_EMAIL=moi@mentazia.com CLORO_API_KEY=... \
#   OPENROUTER_API_KEY=... NONINTERACTIVE=1 sudo -E ./deploy/mentazia.sh install
# ─────────────────────────────────────────────────────────────────────────────
set -Eeuo pipefail

# shellcheck disable=SC2034 # used by the modules in deploy/lib
APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="$APP_DIR/.env"
ENV_TEMPLATE="$APP_DIR/.env.mentazia.example"
COMPOSE_FILE="$APP_DIR/docker-compose.mentazia.yml"
BACKUP_DIR="${BACKUP_DIR:-$APP_DIR/backups}"
BACKUP_KEEP_DAYS="${BACKUP_KEEP_DAYS:-14}"
CRON_FILE="/etc/cron.d/mentazia"
NONINTERACTIVE="${NONINTERACTIVE:-0}"

# Each concern lives in its own file under deploy/lib (sourced in this order).
for _module in common env host app backup admin monitor golive; do
	# shellcheck source=/dev/null
	. "$APP_DIR/deploy/lib/$_module.sh"
done
unset _module

usage() {
	sed -n '2,30p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
}

main() {
	local command="${1:-help}"
	shift || true
	case "$command" in
	install) cmd_install ;;
	update) cmd_update ;;
	status) cmd_status ;;
	logs) cmd_logs "$@" ;;
	restart) cmd_restart ;;
	config) cmd_config ;;
	backup) cmd_backup ;;
	restore) cmd_restore "$@" ;;
	admin) cmd_admin "$@" ;;
	stripe-setup) cmd_stripe_setup "$@" ;;
	stripe-verify) cmd_stripe_verify "$@" ;;
	maintenance) cmd_maintenance "$@" ;;
	indexnow) cmd_indexnow ;;
	check-dns) check_dns ;;
	smoke) cmd_smoke "$@" ;;
	doctor) cmd_doctor "$@" ;;
	monitor) cmd_monitor "$@" ;;
	go-live | golive) cmd_go_live "$@" ;;
	help | -h | --help) usage ;;
	*)
		usage
		die "Commande inconnue : $command"
		;;
	esac
}

main "$@"
