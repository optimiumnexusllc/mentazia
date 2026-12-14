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
#
# Mode non interactif : définissez les variables avant l'appel, par exemple
#   DOMAIN=mentazia.com ACME_EMAIL=moi@mentazia.com CLORO_API_KEY=... \
#   OPENROUTER_API_KEY=... NONINTERACTIVE=1 sudo -E ./deploy/mentazia.sh install
# ─────────────────────────────────────────────────────────────────────────────
set -Eeuo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="$APP_DIR/.env"
ENV_TEMPLATE="$APP_DIR/.env.mentazia.example"
COMPOSE_FILE="$APP_DIR/docker-compose.mentazia.yml"
BACKUP_DIR="${BACKUP_DIR:-$APP_DIR/backups}"
BACKUP_KEEP_DAYS="${BACKUP_KEEP_DAYS:-14}"
CRON_FILE="/etc/cron.d/mentazia"
NONINTERACTIVE="${NONINTERACTIVE:-0}"

# ── Affichage ────────────────────────────────────────────────────────────────
if [[ -t 1 ]]; then
	BOLD=$'\e[1m' GREEN=$'\e[32m' YELLOW=$'\e[33m' RED=$'\e[31m' BLUE=$'\e[34m' RESET=$'\e[0m'
else
	BOLD="" GREEN="" YELLOW="" RED="" BLUE="" RESET=""
fi
step() { printf '\n%s==> %s%s\n' "$BLUE$BOLD" "$*" "$RESET"; }
ok() { printf '%s✔ %s%s\n' "$GREEN" "$*" "$RESET"; }
warn() { printf '%s⚠ %s%s\n' "$YELLOW" "$*" "$RESET" >&2; }
die() {
	printf '%s✖ %s%s\n' "$RED" "$*" "$RESET" >&2
	exit 1
}
trap 'die "Échec à la ligne $LINENO (commande : $BASH_COMMAND)"' ERR

compose() { docker compose --project-directory "$APP_DIR" -f "$COMPOSE_FILE" "$@"; }

require_root() { [[ $EUID -eq 0 ]] || die "Lancez ce script avec sudo (ou en root)."; }

require_repo() {
	[[ -f "$COMPOSE_FILE" && -f "$APP_DIR/docker/Dockerfile" ]] ||
		die "Fichiers introuvables dans $APP_DIR. Lancez le script depuis le dossier Mentazia décompressé."
}

# ── Fichier .env ─────────────────────────────────────────────────────────────
get_env() {
	[[ -f "$ENV_FILE" ]] || return 0
	grep -E "^$1=" "$ENV_FILE" | tail -n 1 | cut -d= -f2- || true
}

set_env() {
	local key="$1" value="$2"
	if grep -qE "^$key=" "$ENV_FILE"; then
		KEY="$key" VALUE="$value" awk 'BEGIN { k = ENVIRON["KEY"]; v = ENVIRON["VALUE"] }
			index($0, k "=") == 1 { print k "=" v; next } { print }' "$ENV_FILE" >"$ENV_FILE.tmp"
		cat "$ENV_FILE.tmp" >"$ENV_FILE" && rm -f "$ENV_FILE.tmp"
	else
		printf '%s=%s\n' "$key" "$value" >>"$ENV_FILE"
	fi
}

# Asks for a value unless it is already in the environment or the .env file.
ask() {
	local key="$1" prompt="$2" default="${3:-}" secret="${4:-0}" current value
	current="${!key:-$(get_env "$key")}"
	if [[ -n "$current" ]]; then
		set_env "$key" "$current"
		return
	fi
	if [[ "$NONINTERACTIVE" == "1" ]]; then
		set_env "$key" "$default"
		return
	fi
	if [[ "$secret" == "1" ]]; then
		read -r -s -p "  $prompt${default:+ [$default]} : " value
		echo
	else
		read -r -p "  $prompt${default:+ [$default]} : " value
	fi
	set_env "$key" "${value:-$default}"
}

ensure_secret() {
	local key="$1" kind="$2"
	[[ -n "$(get_env "$key")" ]] && return
	if [[ "$kind" == "base64" ]]; then
		set_env "$key" "$(openssl rand -base64 32)"
	else
		set_env "$key" "$(openssl rand -hex 32)"
	fi
}

configure_env() {
	step "Configuration (.env)"
	if [[ ! -f "$ENV_FILE" ]]; then
		cp "$ENV_TEMPLATE" "$ENV_FILE"
		ok "Fichier .env créé à partir du modèle"
	else
		ok "Fichier .env existant conservé (seules les valeurs manquantes sont demandées)"
	fi
	chmod 600 "$ENV_FILE"

	echo "  Laissez vide ce que vous n'avez pas encore : vous pourrez compléter plus tard"
	echo "  avec « sudo ./deploy/mentazia.sh config »."
	ask DOMAIN "Domaine principal" "mentazia.com"
	local domain
	domain="$(get_env DOMAIN)"
	ask ACME_EMAIL "E-mail pour les certificats HTTPS" "contact@$domain"
	set_env DEPLOYMENT_MODE "$(get_env DEPLOYMENT_MODE | grep . || echo cloud)"
	set_env APP_URL "https://app.$domain"
	set_env VITE_APP_URL "https://app.$domain"
	set_env PUBLIC_SITE_URL "https://www.$domain"

	ensure_secret POSTGRES_PASSWORD hex
	ensure_secret BETTER_AUTH_SECRET hex
	ensure_secret ELMO_ENCRYPTION_KEY base64
	ensure_secret INDEXNOW_KEY hex
	ok "Secrets générés (base de données, sessions, chiffrement, clé IndexNow)"

	echo
	echo "  ${BOLD}Données IA${RESET}"
	ask CLORO_API_KEY "Clé API cloro (https://cloro.dev)" "" 1
	ask OPENROUTER_API_KEY "Clé API OpenRouter (https://openrouter.ai)" "" 1
	echo "  ${BOLD}Paiement Stripe${RESET}"
	ask STRIPE_SECRET_KEY "Clé restreinte Stripe (rk_live_… ; permissions listées sur /admin/billing)" "" 1
	echo "  Le webhook se crée ensuite en un clic sur https://app.$domain/admin/billing."
	echo "  ${BOLD}E-mails (Resend)${RESET}"
	ask RESEND_API_KEY "Clé API Resend" "" 1
	ask RESEND_FROM_EMAIL "Expéditeur des e-mails" "Mentazia <notifications@mail.$domain>"
	echo "  ${BOLD}Connexion Google${RESET}"
	ask GOOGLE_CLIENT_ID "Google Client ID" ""
	ask GOOGLE_CLIENT_SECRET "Google Client Secret" "" 1
	echo "  ${BOLD}Référencement (facultatif)${RESET}"
	ask PAGESPEED_API_KEY "Clé API PageSpeed Insights (vitesse dans l'audit)" "" 1
	echo "  Compte de service Google pour Search Console : collez le fichier JSON encodé"
	echo "  en base64 (commande : base64 -w0 cle.json), ou laissez vide."
	ask GOOGLE_SERVICE_ACCOUNT_JSON "Compte de service (base64)" "" 1
	echo "  DataForSEO (positions sur mots-clés, AI Overviews, liens entrants) : laissez vide pour plus tard."
	ask DATAFORSEO_LOGIN "Identifiant DataForSEO (e-mail)" ""
	ask DATAFORSEO_PASSWORD "Mot de passe API DataForSEO" "" 1
	chmod 600 "$ENV_FILE"
	report_missing_keys
}

report_missing_keys() {
	local missing=() key
	for key in CLORO_API_KEY OPENROUTER_API_KEY STRIPE_SECRET_KEY RESEND_API_KEY GOOGLE_CLIENT_ID GOOGLE_CLIENT_SECRET; do
		[[ -n "$(get_env "$key")" ]] || missing+=("$key")
	done
	if ((${#missing[@]})); then
		warn "Clés encore vides : ${missing[*]}"
		warn "L'application affichera une page « configuration manquante » tant qu'elles ne sont pas renseignées."
	else
		ok "Toutes les clés obligatoires sont renseignées"
	fi
}

# ── Système ──────────────────────────────────────────────────────────────────
check_os() {
	[[ -f /etc/os-release ]] || die "Système non reconnu."
	# shellcheck disable=SC1091
	. /etc/os-release
	case "${ID:-}" in
	ubuntu | debian) ok "Système : ${PRETTY_NAME:-$ID}" ;;
	*) warn "Système ${PRETTY_NAME:-inconnu} non testé (Ubuntu 22.04/24.04 ou Debian 12 recommandés)." ;;
	esac
}

install_packages() {
	step "Paquets système"
	export DEBIAN_FRONTEND=noninteractive
	apt-get update -qq
	apt-get install -y -qq ca-certificates curl git openssl ufw fail2ban cron dnsutils nano >/dev/null
	systemctl enable --now cron >/dev/null 2>&1 || true
	systemctl enable --now fail2ban >/dev/null 2>&1 || true
	ok "curl, git, openssl, ufw, fail2ban, cron installés"
}

install_docker() {
	step "Docker"
	if command -v docker >/dev/null 2>&1 && docker compose version >/dev/null 2>&1; then
		ok "Docker déjà présent : $(docker --version)"
	else
		curl -fsSL https://get.docker.com | sh
		ok "Docker installé : $(docker --version)"
	fi
	systemctl enable --now docker >/dev/null 2>&1 || true
}

ensure_swap() {
	step "Mémoire"
	local mem_mb swap_mb
	mem_mb=$(awk '/MemTotal/ { print int($2 / 1024) }' /proc/meminfo)
	swap_mb=$(awk '/SwapTotal/ { print int($2 / 1024) }' /proc/meminfo)
	# The web bundle build needs ~3 GB; small VPS get a swap file instead of an out-of-memory kill.
	if ((mem_mb < 4000 && swap_mb < 2000)); then
		fallocate -l 4G /swapfile 2>/dev/null || dd if=/dev/zero of=/swapfile bs=1M count=4096 status=none
		chmod 600 /swapfile
		mkswap /swapfile >/dev/null
		swapon /swapfile
		grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >>/etc/fstab
		ok "Fichier d'échange de 4 Go ajouté (RAM : ${mem_mb} Mo)"
	else
		ok "RAM : ${mem_mb} Mo, swap : ${swap_mb} Mo"
	fi
}

configure_firewall() {
	step "Pare-feu"
	ufw allow OpenSSH >/dev/null
	ufw allow 80/tcp >/dev/null
	ufw allow 443/tcp >/dev/null
	ufw allow 443/udp >/dev/null
	ufw --force enable >/dev/null
	ok "Ports ouverts : SSH, 80, 443 (tout le reste est fermé, la base n'est pas exposée)"
}

install_cron() {
	step "Sauvegardes automatiques"
	cat >"$CRON_FILE" <<EOF
# Mentazia : sauvegarde de la base chaque nuit à 03:17, conservation $BACKUP_KEEP_DAYS jours.
SHELL=/bin/bash
PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
17 3 * * * root $APP_DIR/deploy/mentazia.sh backup >> /var/log/mentazia-backup.log 2>&1
EOF
	chmod 644 "$CRON_FILE"
	ok "Sauvegarde quotidienne programmée dans $BACKUP_DIR"
}

# ── DNS ──────────────────────────────────────────────────────────────────────
public_ip() { curl -4 -fsS --max-time 5 https://api.ipify.org 2>/dev/null || curl -4 -fsS --max-time 5 https://ifconfig.me 2>/dev/null || true; }

check_dns() {
	local domain ip host resolved all_ok=1
	domain="$(get_env DOMAIN)"
	[[ -n "$domain" ]] || die "DOMAIN absent du .env"
	ip="$(public_ip)"
	step "DNS (adresse publique de ce serveur : ${ip:-inconnue})"
	for host in "app.$domain" "$domain" "www.$domain"; do
		resolved="$(dig +short A "$host" | tail -n 1)"
		if [[ -n "$ip" && "$resolved" == "$ip" ]]; then
			ok "$host → $resolved"
		else
			warn "$host → ${resolved:-aucun enregistrement} (attendu : ${ip:-IP du serveur})"
			all_ok=0
		fi
	done
	if ((all_ok == 0)); then
		warn "Créez des enregistrements A vers ${ip:-<IP du serveur>} chez votre registrar : @, www et app."
		warn "Le HTTPS s'activera tout seul dès que le DNS sera propagé (quelques minutes à quelques heures)."
	fi
}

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

cmd_backup() {
	require_root
	require_repo
	mkdir -p "$BACKUP_DIR"
	chmod 700 "$BACKUP_DIR"
	local file
	file="$BACKUP_DIR/mentazia-$(date +%Y%m%d-%H%M%S).dump"
	compose exec -T postgres pg_dump -U mentazia -d mentazia -Fc >"$file"
	[[ -s "$file" ]] || die "Sauvegarde vide : $file"
	find "$BACKUP_DIR" -name 'mentazia-*.dump' -mtime +"$BACKUP_KEEP_DAYS" -delete
	ok "Sauvegarde : $file ($(du -h "$file" | cut -f1))"
}

cmd_restore() {
	require_root
	require_repo
	local file="${1:-}"
	[[ -n "$file" && -f "$file" ]] || die "Usage : sudo ./deploy/mentazia.sh restore backups/mentazia-AAAAMMJJ-HHMMSS.dump"
	warn "Toutes les données actuelles seront remplacées par $file."
	if [[ "$NONINTERACTIVE" != "1" ]]; then
		local answer
		read -r -p "  Tapez RESTAURER pour confirmer : " answer
		[[ "$answer" == "RESTAURER" ]] || die "Restauration annulée."
	fi
	cmd_backup
	compose stop web worker
	compose exec -T postgres pg_restore -U mentazia -d mentazia --clean --if-exists --no-owner <"$file"
	compose up -d web worker
	wait_healthy
	ok "Base restaurée depuis $file"
}

cmd_admin() {
	require_root
	require_repo
	local email="${1:-}"
	[[ "$email" =~ ^[^@[:space:]]+@[^@[:space:]]+$ ]] || die "Usage : sudo ./deploy/mentazia.sh admin votre@email.com"
	local updated
	# psql substitutes :'email' (safely quoted) only in SQL read from stdin, not in -c.
	updated="$(echo "UPDATE \"user\" SET role = 'admin' WHERE lower(email) = lower(:'email') RETURNING id;" |
		compose exec -T postgres psql -U mentazia -d mentazia -tAq -v email="$email" | grep -c . || true)"
	((updated > 0)) || die "Aucun compte pour $email. Inscrivez-vous d'abord sur l'application."
	ok "$email est administrateur (pages /admin : utilisateurs, leads, files de tâches)"
}

sql() { compose exec -T postgres psql -U mentazia -d mentazia -tAq "$@"; }

# Also available in the app: /admin/maintenance (message in two languages, scheduling).
cmd_maintenance() {
	require_root
	require_repo
	local action="${1:-status}" message="${2:-}"
	case "$action" in
	on)
		echo "INSERT INTO site_maintenance (id, enabled, message_fr, updated_by, updated_at)
			VALUES ('global', true, :'message', 'mentazia.sh', now())
			ON CONFLICT (id) DO UPDATE SET enabled = true,
				message_fr = CASE WHEN :'message' = '' THEN site_maintenance.message_fr ELSE :'message' END,
				updated_by = 'mentazia.sh', updated_at = now();" | sql -v message="$message" >/dev/null
		ok "Maintenance activée (effective sous 5 secondes). Les administrateurs gardent l'accès."
		;;
	off)
		echo "UPDATE site_maintenance SET enabled = false, starts_at = NULL, ends_at = NULL,
			updated_by = 'mentazia.sh', updated_at = now();" | sql >/dev/null
		ok "Maintenance désactivée : la plateforme est ouverte."
		;;
	status)
		local row
		row="$(echo "SELECT enabled, scope, coalesce(nullif(regexp_replace(message_fr, '[|\r\n]+', ' ', 'g'), ''), '(message par défaut)'),
			coalesce(to_char(starts_at, 'YYYY-MM-DD HH24:MI TZ'), '-'), coalesce(to_char(ends_at, 'YYYY-MM-DD HH24:MI TZ'), '-')
			FROM site_maintenance WHERE id = 'global';" | sql -F '|')"
		if [[ -z "$row" ]]; then
			ok "Maintenance : jamais activée"
			return
		fi
		IFS='|' read -r enabled scope msg start end <<<"$row"
		printf '  Activée à la main : %s\n  Portée : %s\n  Message : %s\n  Programmée : %s → %s\n' \
			"$([[ "$enabled" == t ]] && echo oui || echo non)" \
			"$([[ "$scope" == all ]] && echo "toute la plateforme" || echo "application seulement")" "$msg" "$start" "$end"
		;;
	*) die "Usage : sudo ./deploy/mentazia.sh maintenance on [\"message\"] | off | status" ;;
	esac
}

# Prints what would change, then applies it; in live mode it asks to type LIVE (or takes --yes). Audited.
cmd_stripe_setup() {
	require_root
	require_repo
	[[ -n "$(get_env STRIPE_SECRET_KEY)" ]] || die "STRIPE_SECRET_KEY est vide : « sudo ./deploy/mentazia.sh config »."
	local tty=()
	[[ -t 0 && -t 1 ]] || tty=(-T)
	step "Synchronisation des offres Stripe avec le code (aperçu, puis confirmation en mode live)"
	compose --profile tools build tools
	compose --profile tools run --rm --no-deps "${tty[@]}" tools pnpm -C packages/deployment exec tsx scripts/bootstrap-stripe.ts "$@" ||
		die "Catalogue Stripe non synchronisé (voir ci-dessus) ; relancez une fois corrigé : seules les étapes restantes seront faites."
	ok "Catalogue Stripe à jour"
}

# End-to-end check of the Stripe setup (prices, webhook, stored secret), with the app's own test key.
cmd_stripe_verify() {
	require_root
	require_repo
	[[ "$(get_env STRIPE_SECRET_KEY)" == ?k_test_* ]] || die "stripe-verify demande une clé de test dans STRIPE_SECRET_KEY (avant le passage en live)."
	local tty=()
	[[ -t 1 ]] || tty=(-T)
	step "Vérification de Stripe : prix, webhook, secret (mode test)"
	compose --profile tools build tools >/dev/null
	compose --profile tools run --rm --no-deps "${tty[@]}" -e "APP_URL=https://app.$(get_env DOMAIN)" tools pnpm --silent -C packages/deployment run stripe:verify "$@"
}

# Read-only probes of every external service with the production keys; history in /admin/integrations.
cmd_smoke() {
	require_root
	require_repo
	[[ -f "$ENV_FILE" ]] || die "Pas de .env : lancez d'abord « install »."
	local json=0 tty=() code=0
	[[ " $* " == *" --json "* ]] && json=1
	[[ -t 1 ]] || tty=(-T)
	((json)) || step "Banc d'essai des intégrations (lecture seule : aucun e-mail envoyé, aucun paiement)"
	compose --profile tools build tools >/dev/null
	compose --profile tools run --rm --no-deps "${tty[@]}" tools pnpm --silent -C packages/deployment run smoke "$@" || code=$?
	if ((!json)); then
		case "$code" in
		0) ok "Aucune intégration configurée en échec (historique : https://app.$(get_env DOMAIN)/admin/integrations)" ;;
		1) warn "Au moins une intégration est en échec : lisez le message de chaque ligne KO, corrigez le .env (« config »), puis relancez « smoke »." ;;
		esac
	fi
	exit "$code"
}

usage() {
	sed -n '2,25p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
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
	help | -h | --help) usage ;;
	*)
		usage
		die "Commande inconnue : $command"
		;;
	esac
}

main "$@"
