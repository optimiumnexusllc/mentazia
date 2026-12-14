#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────────────────────
# Mentazia : installation et exploitation tout-en-un sur un VPS Ubuntu / Debian.
#
# Installer et mettre en service
#   sudo ./deploy/mentazia.sh preflight [--json]   Vérifie que le serveur convient (rien n'est modifié)
#   sudo ./deploy/mentazia.sh install [--config fichier] [--version X] [--harden [--ssh]]
#                                            Installe tout : Docker, pare-feu, HTTPS, application, compte admin
#   sudo ./deploy/mentazia.sh go-live        Vérifie tout avant l'ouverture au public
#   sudo ./deploy/mentazia.sh harden [--ssh] Durcit le serveur (mises à jour de sécurité, fail2ban, noyau,
#                                            journaux ; --ssh : connexion par clé uniquement)
#
# Mettre à jour
#   sudo ./deploy/mentazia.sh version        Version en service, version disponible, dernière mise à jour
#   sudo ./deploy/mentazia.sh update [X]     Sauvegarde, met à jour, vérifie, revient en arrière si besoin
#   sudo ./deploy/mentazia.sh rollback [X]   Revient à la version précédente (ou à la version X)
#
# Au quotidien
#   sudo ./deploy/mentazia.sh status         État des services et santé de l'app
#   sudo ./deploy/mentazia.sh logs [service] Journaux (web, worker, caddy, postgres…)
#   sudo ./deploy/mentazia.sh restart        Redémarre après modification du .env
#   sudo ./deploy/mentazia.sh config [--config fichier]
#                                            Modifie la configuration puis redémarre
#   sudo ./deploy/mentazia.sh backup [list|verify|status|password|setup|help]
#                                            Sauvegardes chiffrées locales et hors site (chaque nuit)
#   sudo ./deploy/mentazia.sh restore <id> | --from-remote
#                                            Restaure une sauvegarde (ou reprise sur serveur neuf)
#   sudo ./deploy/mentazia.sh admin <email>  Donne les droits admin à un compte existant
#   sudo ./deploy/mentazia.sh admin-invite <email>
#                                            Crée (ou retrouve) le compte admin et envoie un lien d'accès
#   sudo ./deploy/mentazia.sh stripe-setup [--dry-run|--yes]   Aligne les offres et prix Stripe sur le code
#   sudo ./deploy/mentazia.sh stripe-verify [--wait]
#                                            Vérifie prix, webhook et secret avec la clé de test
#   sudo ./deploy/mentazia.sh check-dns      Vérifie que le domaine pointe sur ce serveur (IPv4 et IPv6)
#   sudo ./deploy/mentazia.sh smoke [--provider nom] [--json] [--free]
#                                            Teste chaque intégration externe avec les vraies clés
#   sudo ./deploy/mentazia.sh indexnow       Envoie les pages du site vitrine à Bing (IndexNow)
#   sudo ./deploy/mentazia.sh maintenance on ["message"] | off | status
#                                            Mode maintenance (aussi dans /admin/maintenance)
#   sudo ./deploy/mentazia.sh security [check|reset-2fa <email>|reseal]
#                                            Réglages de sécurité, 2FA perdue d'un admin, rechiffrement
#   sudo ./deploy/mentazia.sh rotate-secret  Change la clé maîtresse (BETTER_AUTH_SECRET) sans perte
#   sudo ./deploy/mentazia.sh doctor [--json]  Bilan de santé complet (services, disque, certificats…)
#   sudo ./deploy/mentazia.sh monitor install | test | status | remove
#                                            Supervision toutes les 5 min, alerte e-mail au changement d'état
#
# Options communes : --yes (confirme d'avance), --non-interactive, --config fichier (réponses CLÉ=valeur,
# droits 600). Ne passez jamais un secret en argument : utilisez --config ou l'assistant.
# ─────────────────────────────────────────────────────────────────────────────
set -Eeuo pipefail

# shellcheck disable=SC2034 # used by the modules in deploy/lib
{
	APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
	ENV_FILE="$APP_DIR/.env"
	ENV_TEMPLATE="$APP_DIR/.env.mentazia.example"
	COMPOSE_FILE="$APP_DIR/docker-compose.mentazia.yml"
	BACKUP_DIR="${BACKUP_DIR:-$APP_DIR/backups}"
	BACKUP_KEEP_DAYS="${BACKUP_KEEP_DAYS:-14}"
	CRON_FILE="${MENTAZIA_CRON_FILE:-/etc/cron.d/mentazia}"
	NONINTERACTIVE="${NONINTERACTIVE:-0}"
}

# Each concern lives in its own file under deploy/lib (sourced in this order). The optional ones
# (versions, supervision, go-live) are loaded when present; their functions are called only if defined.
for _module in common env host preflight app backup admin release monitor golive; do
	if [[ -f "$APP_DIR/deploy/lib/$_module.sh" ]]; then
		# shellcheck source=/dev/null
		. "$APP_DIR/deploy/lib/$_module.sh"
	fi
done
unset _module

usage() {
	# The whole header comment, so new commands never fall outside a fixed line range.
	awk 'NR > 1 && !/^#/ { exit } NR > 1 && !/^# ─/ { sub(/^# ?/, ""); print }' "${BASH_SOURCE[0]}"
}

# shellcheck disable=SC2034 # ASSUME_YES and CONFIG_FILE are read by the modules
main() {
	local args=() command
	reject_secret_args "$@"
	while (($#)); do
		case "$1" in
		-y | --yes) ASSUME_YES=1 ;;
		--non-interactive) NONINTERACTIVE=1 ;;
		--config)
			[[ -n "${2:-}" ]] || die "--config attend un fichier."
			CONFIG_FILE="$2"
			shift
			;;
		--config=*) CONFIG_FILE="${1#--config=}" ;;
		*) args+=("$1") ;;
		esac
		shift
	done
	set -- "${args[@]}"
	command="${1:-help}"
	shift || true
	case "$command" in
	install) cmd_install "$@" ;;
	update) cmd_update "$@" ;;
	rollback) cmd_rollback "$@" ;;
	version) cmd_version "$@" ;;
	preflight) cmd_preflight "$@" || exit 1 ;;
	harden) cmd_harden "$@" ;;
	status) cmd_status ;;
	logs) cmd_logs "$@" ;;
	restart) cmd_restart ;;
	config) cmd_config ;;
	backup) cmd_backup "$@" ;;
	restore) cmd_restore "$@" ;;
	admin) cmd_admin "$@" ;;
	admin-invite) cmd_admin_invite "$@" ;;
	stripe-setup) cmd_stripe_setup "$@" ;;
	stripe-verify) cmd_stripe_verify "$@" ;;
	maintenance) cmd_maintenance "$@" ;;
	indexnow) cmd_indexnow ;;
	check-dns) check_dns ;;
	smoke) cmd_smoke "$@" ;;
	help | -h | --help) usage ;;
	go-live)
		has_fn cmd_go_live || die "La mise en service guidée (deploy/lib/golive.sh) n'est pas encore disponible dans cette version."
		cmd_go_live "$@"
		;;
	*)
		# Commands added by other modules (go-live, health, backup-verify…) follow the cmd_<name> convention.
		local fn="cmd_${command//-/_}"
		if [[ "$command" =~ ^[a-z][a-z0-9-]*$ ]] && has_fn "$fn"; then
			"$fn" "$@"
		else
			usage
			die "Commande inconnue : $command"
		fi
		;;
	esac
}

main "$@"
