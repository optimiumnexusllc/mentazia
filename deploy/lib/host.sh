#!/usr/bin/env bash
# shellcheck shell=bash disable=SC2034
# Host preparation: OS, packages, Docker, swap, firewall, cron, DNS.
# Part of deploy/mentazia.sh — sourced, never run directly.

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
