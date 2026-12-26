#!/usr/bin/env bash
# shellcheck shell=bash disable=SC2034
# Host preparation and hardening: packages, Docker, swap, firewall, cron, unattended-upgrades,
# fail2ban, sysctl, log limits and (on explicit request) SSH.
# Part of deploy/mentazia.sh — sourced, never run directly.

# Every system path written here goes through SYSROOT so the tests can run in a sandbox.
SYSROOT="${MENTAZIA_SYSROOT:-}"

# ── Système ──────────────────────────────────────────────────────────────────
check_os() {
	local os_release="${MENTAZIA_OS_RELEASE:-/etc/os-release}"
	[[ -f "$os_release" ]] || die "Système non reconnu."
	local ID="" PRETTY_NAME=""
	# shellcheck disable=SC1090
	. "$os_release"
	case "${ID:-}" in
	ubuntu | debian) ok "Système : ${PRETTY_NAME:-$ID}" ;;
	*) warn "Système ${PRETTY_NAME:-inconnu} non testé (Ubuntu 22.04/24.04 ou Debian 12 recommandés)." ;;
	esac
}

install_packages() {
	step "Paquets système"
	export DEBIAN_FRONTEND=noninteractive
	apt-get -o DPkg::Lock::Timeout=300 update -qq
	apt-get -o DPkg::Lock::Timeout=300 install -y -qq ca-certificates curl gnupg git openssl ufw fail2ban cron dnsutils nano jq \
		unattended-upgrades iproute2 >/dev/null
	# A time source is required: payment signatures (Stripe, pawaPay) are refused when the clock drifts.
	if ! systemctl is-active --quiet systemd-timesyncd && ! systemctl is-active --quiet chrony && ! systemctl is-active --quiet ntp; then
		apt-get -o DPkg::Lock::Timeout=300 install -y -qq systemd-timesyncd >/dev/null || true
		systemctl enable --now systemd-timesyncd >/dev/null 2>&1 || true
	fi
	timedatectl set-ntp true >/dev/null 2>&1 || true
	systemctl enable --now cron >/dev/null 2>&1 || true
	ok "curl, git, openssl, ufw, fail2ban, cron, jq, synchronisation de l'heure installés"
}

# Fingerprint of Docker's release signing key, as published on docs.docker.com/engine/install.
DOCKER_GPG_FINGERPRINT="9DC858229FC7DD38854AE2D88D81803C0EBFCD88"

# Docker's official APT repository with its signing key (the procedure on docs.docker.com), rather than
# piping a script into a shell: every package is then checked by APT against that key.
install_docker() {
	step "Docker"
	if command -v docker >/dev/null 2>&1 && docker compose version >/dev/null 2>&1; then
		ok "Docker déjà présent : $(docker --version)"
		systemctl enable --now docker >/dev/null 2>&1 || true
		return 0
	fi
	local os_release="${MENTAZIA_OS_RELEASE:-/etc/os-release}" ID="" VERSION_CODENAME="" UBUNTU_CODENAME="" key="$SYSROOT/etc/apt/keyrings/docker.asc" fingerprint
	# shellcheck disable=SC1090
	. "$os_release"
	[[ "$ID" == ubuntu || "$ID" == debian ]] || die "Installation automatique de Docker prévue pour Ubuntu et Debian seulement : installez Docker vous-même puis relancez."
	install -m 0755 -d "$(dirname "$key")"
	curl -fsSL --retry 3 "https://download.docker.com/linux/$ID/gpg" -o "$key.tmp" ||
		die "Clé de signature Docker non téléchargée (accès à download.docker.com ?)."
	fingerprint="$(gpg --show-keys --with-colons "$key.tmp" 2>/dev/null | awk -F: '$1 == "fpr" { print $10; exit }')"
	if [[ "$fingerprint" != "$DOCKER_GPG_FINGERPRINT" ]]; then
		rm -f "$key.tmp"
		die "La clé téléchargée depuis download.docker.com n'est pas la clé officielle de Docker : installation arrêtée."
	fi
	mv "$key.tmp" "$key"
	chmod a+r "$key"
	local suite="${UBUNTU_CODENAME:-$VERSION_CODENAME}"
	rm -f "$SYSROOT/etc/apt/sources.list.d/docker.list"
	cat >"$SYSROOT/etc/apt/sources.list.d/docker.sources" <<EOF
Types: deb
URIs: https://download.docker.com/linux/$ID
Suites: $suite
Components: stable
Architectures: $(dpkg --print-architecture)
Signed-By: /etc/apt/keyrings/docker.asc
EOF
	apt-get -o DPkg::Lock::Timeout=300 update -qq
	apt-get -o DPkg::Lock::Timeout=300 install -y -qq docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin >/dev/null
	systemctl enable --now docker >/dev/null 2>&1 || true
	ok "Docker installé depuis le dépôt officiel signé : $(docker --version)"
}

ensure_swap() {
	step "Mémoire"
	local mem_mb swap_mb meminfo="${MENTAZIA_PROC_MEMINFO:-/proc/meminfo}"
	mem_mb=$(awk '/MemTotal/ { print int($2 / 1024) }' "$meminfo")
	swap_mb=$(awk '/SwapTotal/ { print int($2 / 1024) }' "$meminfo")
	# The web bundle build needs ~3 GB; small VPS get a swap file instead of an out-of-memory kill.
	if ((mem_mb < 4000 && swap_mb < 2000)) && [[ ! -f /swapfile ]]; then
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

# Ports SSH really listens on (a VPS may use another port than 22: closing it would lock the owner out):
# sshd's Port and ListenAddress lines, and the ssh.socket unit that holds the socket on recent Ubuntu
# (its ListenStream wins over sshd_config there). Without sshd -T, 22 stays open as well.
ssh_ports() {
	local config ports="" socket
	if config="$(sshd -T 2>/dev/null)" && [[ -n "$config" ]]; then
		ports="$(awk '$1 == "port" { print $2 }
			$1 == "listenaddress" { n = split($2, a, ":"); if (n > 1) print a[n] }' <<<"$config")"
	else
		ports="$(ss -ltnpH 2>/dev/null | awk '/"sshd"/ { n = split($4, a, ":"); print a[n] }')"$'\n'22
	fi
	socket="$(systemctl show ssh.socket -p Listen --value 2>/dev/null || true)"
	ports+=$'\n'"$(grep -oE '[0-9]+ \(Stream\)' <<<"$socket" | cut -d' ' -f1 || true)"
	ports="$(grep -E '^[0-9]+$' <<<"$ports" | sort -un || true)"
	printf '%s\n' "${ports:-22}"
}

configure_firewall() {
	step "Pare-feu"
	local port
	for port in $(ssh_ports); do
		ufw allow "$port/tcp" comment 'SSH' >/dev/null
	done
	ufw allow 80/tcp comment 'HTTP (Caddy)' >/dev/null
	ufw allow 443/tcp comment 'HTTPS (Caddy)' >/dev/null
	ufw allow 443/udp comment 'HTTP/3 (Caddy)' >/dev/null
	ufw default deny incoming >/dev/null
	ufw default allow outgoing >/dev/null
	ufw --force enable >/dev/null
	ok "Ports ouverts : SSH ($(ssh_ports | paste -sd, -)), 80, 443 tcp/udp ; tout le reste est fermé (la base n'est pas exposée)"
}

# The monitoring line lives in its own marked block of the cron file; backup.sh manages its block
# the same way, so each module rewrites only its own lines.
install_monitor_cron() {
	local kept="" line=""
	has_fn monitor_cron_line && line="$(monitor_cron_line)"
	[[ -f "$CRON_FILE" ]] && kept="$(awk '/^# >>> supervision/ { skip = 1 } !skip && !/ monitor run/ { print }
		/^# <<< supervision/ { skip = 0 }' "$CRON_FILE")"
	{
		grep -q '^SHELL=' <<<"$kept" || echo "SHELL=/bin/bash"
		grep -q '^PATH=' <<<"$kept" || echo "PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"
		[[ -z "$kept" ]] || printf '%s\n' "$kept"
		if [[ -n "$line" ]]; then
			echo "# >>> supervision (deploy/lib/monitor.sh) : toutes les 5 minutes"
			printf '%s\n' "$line"
			echo "# <<< supervision"
		fi
	} >"$CRON_FILE.tmp" && mv "$CRON_FILE.tmp" "$CRON_FILE" && chmod 644 "$CRON_FILE"
}

install_cron() {
	install_monitor_cron
	backup_setup || warn "Sauvegardes à finaliser : « sudo $APP_DIR/deploy/mentazia.sh backup setup »."
}

# ── DNS ──────────────────────────────────────────────────────────────────────
public_ip() { curl -4 -fsS --max-time 5 https://api.ipify.org 2>/dev/null || curl -4 -fsS --max-time 5 https://ifconfig.me 2>/dev/null || true; }
public_ip6() { curl -6 -fsS --max-time 5 https://api64.ipify.org 2>/dev/null || true; }

check_dns() {
	[[ -n "$(get_env DOMAIN)" ]] || die "DOMAIN absent du .env"
	PREFLIGHT_ONLY="dns" cmd_preflight || true
}

# ── Durcissement ─────────────────────────────────────────────────────────────
# Writes a file only when its content changes; prints "changed" for the caller.
write_if_changed() {
	local path="$1" mode="$2" content
	content="$(cat)"
	if [[ -f "$path" ]] && [[ "$(cat "$path")" == "$content" ]]; then
		return 1
	fi
	mkdir -p "$(dirname "$path")"
	printf '%s\n' "$content" >"$path"
	chmod "$mode" "$path"
	return 0
}

harden_unattended_upgrades() {
	# The distributions' default origins (50unattended-upgrades) are security-only; we only switch them on.
	if write_if_changed "$SYSROOT/etc/apt/apt.conf.d/20auto-upgrades" 644 <<'EOF'; then
// Mentazia : mises à jour de sécurité automatiques (origines « -security » du système uniquement).
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
APT::Periodic::AutocleanInterval "7";
EOF
		ok "Mises à jour de sécurité automatiques activées"
	else
		ok "Mises à jour de sécurité automatiques : déjà actives"
	fi
	write_if_changed "$SYSROOT/etc/apt/apt.conf.d/52mentazia-unattended" 644 <<'EOF' || true
// Mentazia : pas de redémarrage automatique (le propriétaire choisit le moment) ; Docker n'est pas
// mis à jour ici (paquets hors origine sécurité), pour ne jamais redémarrer l'application à l'improviste.
Unattended-Upgrade::Automatic-Reboot "false";
Unattended-Upgrade::Remove-Unused-Kernel-Packages "true";
Unattended-Upgrade::Remove-Unused-Dependencies "true";
EOF
}

harden_fail2ban() {
	local ports
	ports="$(ssh_ports | paste -sd, -)"
	if write_if_changed "$SYSROOT/etc/fail2ban/jail.d/mentazia.local" 644 <<EOF; then
# Mentazia : bannit 1 h une adresse après 5 échecs de connexion SSH en 10 minutes.
[sshd]
enabled = true
port = $ports
backend = systemd
maxretry = 5
findtime = 10m
bantime = 1h
EOF
		systemctl enable fail2ban >/dev/null 2>&1 || true
		systemctl restart fail2ban >/dev/null 2>&1 || warn "fail2ban n'a pas redémarré : « journalctl -u fail2ban » pour voir pourquoi."
		ok "fail2ban : protection SSH active (port $ports)"
	else
		systemctl enable --now fail2ban >/dev/null 2>&1 || true
		ok "fail2ban : déjà configuré"
	fi
}

harden_sysctl() {
	# Docker needs ip_forward: it is left alone. rp_filter=2 (loose) keeps Docker's bridges working.
	if write_if_changed "$SYSROOT/etc/sysctl.d/90-mentazia.conf" 644 <<'EOF'; then
# Mentazia : réglages réseau et noyau prudents.
net.ipv4.tcp_syncookies = 1
net.ipv4.conf.all.rp_filter = 2
net.ipv4.conf.default.rp_filter = 2
net.ipv4.conf.all.accept_redirects = 0
net.ipv4.conf.default.accept_redirects = 0
net.ipv6.conf.all.accept_redirects = 0
net.ipv6.conf.default.accept_redirects = 0
net.ipv4.conf.all.send_redirects = 0
net.ipv4.conf.all.accept_source_route = 0
net.ipv6.conf.all.accept_source_route = 0
net.ipv4.conf.all.log_martians = 1
net.ipv4.icmp_echo_ignore_broadcasts = 1
kernel.dmesg_restrict = 1
kernel.kptr_restrict = 2
fs.protected_hardlinks = 1
fs.protected_symlinks = 1
vm.swappiness = 10
net.core.somaxconn = 4096
EOF
		sysctl --system >/dev/null 2>&1 || warn "Certains réglages sysctl n'ont pas pu être appliqués (conteneur ou noyau ancien) : sans gravité."
		ok "Réglages noyau appliqués (/etc/sysctl.d/90-mentazia.conf)"
	else
		ok "Réglages noyau : déjà appliqués"
	fi
}

harden_logs() {
	if write_if_changed "$SYSROOT/etc/systemd/journald.conf.d/mentazia.conf" 644 <<'EOF'; then
# Mentazia : le journal système ne dépasse pas 500 Mo.
[Journal]
SystemMaxUse=500M
MaxRetentionSec=1month
EOF
		systemctl restart systemd-journald >/dev/null 2>&1 || true
	fi
	local daemon="$SYSROOT/etc/docker/daemon.json" merged
	mkdir -p "$(dirname "$daemon")"
	[[ -s "$daemon" ]] || echo '{}' >"$daemon"
	# Merged with jq so that settings the owner added to daemon.json are kept.
	merged="$(jq '. + {"log-driver": (."log-driver" // "json-file"), "log-opts": ({"max-size": "10m", "max-file": "5"} + (."log-opts" // {}))}' "$daemon")" ||
		{
			warn "$daemon n'est pas un JSON valide : limites des journaux Docker non appliquées."
			return 0
		}
	if [[ "$merged" != "$(jq . "$daemon")" ]]; then
		cp "$daemon" "$daemon.bak-$(date +%Y%m%d%H%M%S)"
		printf '%s\n' "$merged" >"$daemon"
		# Takes effect for new containers; restarting the daemon now would stop the application.
		ok "Journaux Docker limités (10 Mo × 5 par conteneur) : effectif au prochain redémarrage de Docker"
	else
		ok "Journaux Docker et journald : déjà limités"
	fi
}

# The account running this command: the one that must still get in once passwords are refused.
ssh_operator() {
	local user="${SUDO_USER:-}"
	[[ -n "$user" ]] || user="$(logname 2>/dev/null || true)"
	printf '%s' "${user:-root}"
}

ssh_home_of() {
	local user="$1" home=""
	if [[ "$user" == root ]]; then
		home=/root
	elif [[ -z "$SYSROOT" ]]; then
		home="$(getent passwd "$user" | cut -d: -f6)"
	fi
	printf '%s%s' "$SYSROOT" "${home:-/home/$user}"
}

# What sshd's StrictModes checks: owned by root or the account, not writable by group or others.
ssh_path_strict_ok() {
	local path="$1" uid="$2" owner mode
	owner="$(stat -c %u "$path" 2>/dev/null)" || return 1
	mode="$(stat -c %a "$path")"
	[[ "$owner" == 0 || "$owner" == "$uid" ]] && (((8#$mode & 8#022) == 0))
}

# 0 when sshd would accept a key for this account: a key line in ~/.ssh/authorized_keys and, unless
# StrictModes is off, the file, ~/.ssh and the home directory safe from other accounts.
ssh_key_usable() {
	local user="$1" home keys uid path
	home="$(ssh_home_of "$user")"
	keys="$home/.ssh/authorized_keys"
	[[ -s "$keys" ]] || return 1
	grep -qE '(^|[[:space:]])(ssh-(ed25519|rsa|dss)|ecdsa-sha2-[a-z0-9]+|sk-[a-z0-9@.-]+)[[:space:]]' "$keys" || return 1
	[[ "$(sshd -T 2>/dev/null | awk '$1 == "strictmodes" { print $2 }')" == no ]] && return 0
	uid="$(id -u "$user" 2>/dev/null || stat -c %u "$home")"
	for path in "$keys" "$home/.ssh" "$home"; do
		ssh_path_strict_ok "$path" "$uid" || return 1
	done
}

ssh_is_sudoer() { id -nG "$1" 2>/dev/null | grep -qwE 'sudo|wheel|admin'; }

ssh_reload() { systemctl reload ssh >/dev/null 2>&1 || systemctl reload sshd >/dev/null 2>&1; }

# Interactive runs only: the drop-in goes back by itself after 10 minutes unless the owner confirms a
# new connection works. Unattended runs (--yes, no terminal) asked for the change explicitly.
ssh_guard_new_login() {
	local dropin="$1" previous="$2" revert answer
	is_interactive && command -v systemd-run >/dev/null 2>&1 || return 0
	if [[ -n "$previous" ]]; then
		revert="cp '$previous' '$dropin'"
	else
		revert="rm -f '$dropin'"
	fi
	revert="$revert && (systemctl reload ssh || systemctl reload sshd)"
	systemctl stop mentazia-ssh-revert.timer >/dev/null 2>&1 || true
	systemd-run --quiet --unit mentazia-ssh-revert --on-active=10min /bin/sh -c "$revert" >/dev/null 2>&1 || {
		warn "Retour arrière automatique non programmé : testez une nouvelle connexion avant de fermer cette session."
		return 0
	}
	info "Retour automatique à l'ancienne configuration SSH dans 10 minutes, sauf confirmation."
	read -r -p "  Ouvrez une NOUVELLE connexion SSH dans un autre terminal. Fonctionne-t-elle ? [o/N] : " answer
	if [[ "$answer" =~ ^([oO]|[oO][uU][iI]|[yY]|[yY][eE][sS])$ ]]; then
		systemctl stop mentazia-ssh-revert.timer >/dev/null 2>&1 || true
		ok "Configuration SSH confirmée"
		return 0
	fi
	systemctl stop mentazia-ssh-revert.timer >/dev/null 2>&1 || true
	if [[ -n "$previous" ]]; then cp "$previous" "$dropin"; else rm -f "$dropin"; fi
	ssh_reload || true
	warn "Configuration SSH précédente remise en place."
	return 1
}

# Only on explicit request, and only when the account running it can log in with a key sshd accepts.
# Backed up before any change, checked with `sshd -t` before reload, rolled back on any failure.
harden_ssh() {
	local conf_dir="$SYSROOT/etc/ssh/sshd_config.d" dropin root_login="prohibit-password" operator content
	operator="$(ssh_operator)"
	if ! ssh_key_usable "$operator"; then
		warn "SSH non durci : votre compte ($operator) n'a pas de clé SSH que sshd accepterait ($(ssh_home_of "$operator")/.ssh/authorized_keys absent, vide ou modifiable par d'autres comptes). Ajoutez votre clé d'abord, sinon vous seriez enfermé dehors."
		return 0
	fi
	grep -qsE '^[[:space:]]*Include[[:space:]]+/etc/ssh/sshd_config.d/' "$SYSROOT/etc/ssh/sshd_config" || {
		warn "SSH non durci : /etc/ssh/sshd_config n'inclut pas sshd_config.d (système trop ancien), modification manuelle conseillée."
		return 0
	}
	# Root logins stop only when the person running this is a sudo user who has a working key:
	# another account's key (a CI user, say) says nothing about the owner's own access.
	[[ "$operator" != root ]] && ssh_is_sudoer "$operator" && root_login="no"
	# 00- sorts before cloud-init's 50-cloud-init.conf: sshd keeps the first value it reads.
	dropin="$conf_dir/00-mentazia-hardening.conf"
	content="# Mentazia : connexion SSH par clé uniquement (sauvegarde : $STATE_DIR/ssh-backup).
PasswordAuthentication no
KbdInteractiveAuthentication no
ChallengeResponseAuthentication no
PermitRootLogin $root_login
PubkeyAuthentication yes
MaxAuthTries 4
X11Forwarding no"
	if [[ -f "$dropin" && "$(cat "$dropin")" == "$content" ]]; then
		ok "SSH : déjà durci (clé uniquement, PermitRootLogin $root_login)"
		return 0
	fi
	local stamp previous=""
	stamp="$(date +%Y%m%d%H%M%S)"
	install -d -m 700 "$STATE_DIR" "$STATE_DIR/ssh-backup"
	tar -czf "$STATE_DIR/ssh-backup/sshd_config-$stamp.tgz" -C "$SYSROOT/etc/ssh" sshd_config sshd_config.d 2>/dev/null || true
	if [[ -f "$dropin" ]]; then
		previous="$STATE_DIR/ssh-backup/00-mentazia-hardening.conf-$stamp"
		cp -p "$dropin" "$previous"
	fi
	restore_previous() { if [[ -n "$previous" ]]; then cp -p "$previous" "$dropin"; else rm -f "$dropin"; fi; }
	printf '%s\n' "$content" | write_if_changed "$dropin" 600 || true
	if ! sshd -t >/dev/null 2>&1; then
		restore_previous
		warn "SSH non durci : la configuration résultante est refusée par « sshd -t » ; rien n'a été changé."
		return 0
	fi
	ssh_reload || {
		restore_previous
		warn "SSH non rechargé ; configuration précédente remise en place."
		return 0
	}
	ok "SSH durci : mot de passe désactivé, connexion par clé uniquement (vérifié pour votre compte : $operator)"
	[[ "$root_login" == "no" ]] && ok "Connexion directe en root désactivée (utilisez votre compte sudo $operator)"
	[[ "$root_login" == "prohibit-password" ]] && info "Root garde l'accès par clé (la commande n'a pas été lancée par un compte sudo avec clé)."
	warn "Gardez cette session ouverte et testez une NOUVELLE connexion SSH avant de vous déconnecter."
	ssh_guard_new_login "$dropin" "$previous" || return 0
	info "Annuler : sudo rm $dropin && sudo systemctl reload ssh"
}

cmd_harden() {
	require_root
	local ssh=0 arg
	for arg in "$@"; do
		case "$arg" in
		--ssh) ssh=1 ;;
		*) die "Option inconnue pour harden : $arg (seule --ssh est acceptée)" ;;
		esac
	done
	acquire_lock
	step "Durcissement du serveur"
	configure_firewall
	harden_unattended_upgrades
	harden_fail2ban
	harden_sysctl
	harden_logs
	if ((ssh)); then
		harden_ssh
	else
		info "SSH inchangé. Pour n'autoriser que les clés : sudo $APP_DIR/deploy/mentazia.sh harden --ssh"
	fi
	record_history harden - - ok
}
