#!/usr/bin/env bash
# harden: idempotent, firewall keeps the real SSH port, SSH only with an existing key and a passing sshd -t.
# shellcheck source=/dev/null
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

sysroot() {
	export MENTAZIA_SYSROOT="$SANDBOX/root"
	mkdir -p "$MENTAZIA_SYSROOT/etc/ssh/sshd_config.d" "$MENTAZIA_SYSROOT/root" "$MENTAZIA_SYSROOT/etc/docker"
	echo "Include /etc/ssh/sshd_config.d/*.conf" >"$MENTAZIA_SYSROOT/etc/ssh/sshd_config"
	echo '{"data-root": "/srv/docker"}' >"$MENTAZIA_SYSROOT/etc/docker/daemon.json"
}
# SUDO_USER as sudo sets it; root when the owner logged in as root.
export SUDO_USER=root
add_key() {
	local home="$MENTAZIA_SYSROOT/$1"
	mkdir -p "$home/.ssh"
	echo "ssh-ed25519 AAAAC3Nza $1" >"$home/.ssh/authorized_keys"
	chmod 700 "$home/.ssh"
	chmod 600 "$home/.ssh/authorized_keys"
}
CONF_NAME="etc/ssh/sshd_config.d/00-mentazia-hardening.conf"
snapshot() { find "$MENTAZIA_SYSROOT" -type f ! -name '*.bak-*' -exec sha256sum {} + | sort; }

test_case "durcissement idempotent, réglages écrits, daemon.json fusionné"
sysroot
out1="$(mentazia harden 2>&1)"
rc=$?
first="$(snapshot)"
out2="$(mentazia harden 2>&1)"
assert_rc "$rc" 0 && assert_eq "$(snapshot)" "$first" "fichiers après 2e passage" &&
	assert_contains "$out2" "déjà" &&
	assert_file_contains "$MENTAZIA_SYSROOT/etc/apt/apt.conf.d/20auto-upgrades" 'Unattended-Upgrade "1"' &&
	assert_file_contains "$MENTAZIA_SYSROOT/etc/fail2ban/jail.d/mentazia.local" "[sshd]" &&
	assert_file_contains "$MENTAZIA_SYSROOT/etc/sysctl.d/90-mentazia.conf" "tcp_syncookies = 1" &&
	assert_eq "$(jq -r '."data-root" + " " + ."log-opts"."max-size"' "$MENTAZIA_SYSROOT/etc/docker/daemon.json")" "/srv/docker 10m" "daemon.json" &&
	assert_not_contains "$out1" "SSH durci" && pass

test_case "pare-feu : 80, 443 tcp/udp et le vrai port SSH (2222)"
sysroot
FAKE_SSH_PORT=2222 mentazia harden >/dev/null 2>&1
for rule in "ufw allow 2222/tcp" "ufw allow 80/tcp" "ufw allow 443/tcp" "ufw allow 443/udp" "ufw --force enable"; do
	assert_file_contains "$FAKE_LOG" "$rule" || break
done && ! grep -q "ufw allow 22/tcp" "$FAKE_LOG" && assert_file_contains "$MENTAZIA_SYSROOT/etc/fail2ban/jail.d/mentazia.local" "port = 2222" && pass

test_case "pare-feu : ports de ListenAddress et de ssh.socket ouverts aussi"
sysroot
FAKE_SSH_LISTEN="0.0.0.0:2222 [::]:2222" FAKE_SSH_SOCKET_LISTEN="[::]:2200 (Stream)" mentazia harden >/dev/null 2>&1
assert_file_contains "$FAKE_LOG" "ufw allow 2222/tcp" && assert_file_contains "$FAKE_LOG" "ufw allow 2200/tcp" &&
	assert_file_contains "$FAKE_LOG" "ufw allow 22/tcp" && pass

test_case "pare-feu : sshd -T illisible → 22 reste ouvert"
sysroot
FAKE_SSHD_T_FAIL=1 mentazia harden >/dev/null 2>&1
assert_file_contains "$FAKE_LOG" "ufw allow 22/tcp" && pass

test_case "SSH : sans clé autorisée, rien n'est changé"
sysroot
out="$(mentazia harden --ssh 2>&1)"
assert_contains "$out" "pas de clé SSH" && [[ ! -f "$MENTAZIA_SYSROOT/etc/ssh/sshd_config.d/00-mentazia-hardening.conf" ]] && pass

test_case "SSH : clé root seulement → mot de passe coupé, root garde l'accès par clé ; sshd -t vérifié"
sysroot
mkdir -p "$MENTAZIA_SYSROOT/root/.ssh"
echo "ssh-ed25519 AAAAC3Nza test" >"$MENTAZIA_SYSROOT/root/.ssh/authorized_keys"
out="$(mentazia harden --ssh 2>&1)"
conf="$MENTAZIA_SYSROOT/etc/ssh/sshd_config.d/00-mentazia-hardening.conf"
assert_file_contains "$conf" "PasswordAuthentication no" && assert_file_contains "$conf" "PermitRootLogin prohibit-password" &&
	assert_file_contains "$FAKE_LOG" "sshd -t" && assert_file_contains "$FAKE_LOG" "systemctl reload ssh" &&
	assert_contains "$out" "NOUVELLE connexion SSH" && pass

test_case "SSH : la clé d'un autre compte sudo ne retire pas l'accès root au propriétaire connecté en root"
sysroot
add_key root
add_key home/deploy
out="$(FAKE_SUDO_USERS=deploy mentazia harden --ssh 2>&1)"
assert_file_contains "$MENTAZIA_SYSROOT/$CONF_NAME" "PermitRootLogin prohibit-password" && pass

test_case "SSH : lancé par un compte sudo avec clé → connexion root coupée"
sysroot
add_key home/deploy
out="$(SUDO_USER=deploy FAKE_SUDO_USERS=deploy mentazia harden --ssh 2>&1)"
assert_file_contains "$MENTAZIA_SYSROOT/$CONF_NAME" "PermitRootLogin no" && assert_contains "$out" "deploy" && pass

test_case "SSH : lancé par un compte sans clé → refus, même si root en a une"
sysroot
add_key root
mkdir -p "$MENTAZIA_SYSROOT/home/alice"
out="$(SUDO_USER=alice FAKE_SUDO_USERS=alice mentazia harden --ssh 2>&1)"
assert_contains "$out" "alice" && [[ ! -f "$MENTAZIA_SYSROOT/$CONF_NAME" ]] && pass

test_case "SSH : clé que StrictModes refuserait (authorized_keys en 664) → refus ; StrictModes no → accepté"
sysroot
add_key root
chmod 664 "$MENTAZIA_SYSROOT/root/.ssh/authorized_keys"
out="$(mentazia harden --ssh 2>&1)"
assert_contains "$out" "modifiable par d'autres comptes" && [[ ! -f "$MENTAZIA_SYSROOT/$CONF_NAME" ]] &&
	FAKE_STRICTMODES=no mentazia harden --ssh >/dev/null 2>&1 && [[ -f "$MENTAZIA_SYSROOT/$CONF_NAME" ]] && pass

test_case "SSH : copie de sauvegarde prise avant l'écriture"
sysroot
add_key root
echo "Port 22" >"$MENTAZIA_SYSROOT/etc/ssh/sshd_config.d/10-owner.conf"
mentazia harden --ssh >/dev/null 2>&1
archive="$(find "$MENTAZIA_STATE_DIR/ssh-backup" -name 'sshd_config-*.tgz' | head -n 1)"
[[ -n "$archive" ]] && listing="$(tar -tzf "$archive")" && assert_contains "$listing" "10-owner.conf" &&
	assert_not_contains "$listing" "00-mentazia-hardening.conf" && pass

test_case "SSH en terminal : retour automatique programmé, annulé si la nouvelle connexion échoue"
if ! command -v script >/dev/null; then
	pass
else
	sysroot
	add_key root
	printf 'n\n' | NONINTERACTIVE=0 script -qec "bash '$APP/deploy/mentazia.sh' harden --ssh" /dev/null >"$SANDBOX/tty" 2>&1
	assert_file_contains "$FAKE_LOG" "systemd-run --quiet --unit mentazia-ssh-revert --on-active=10min" &&
		[[ ! -f "$MENTAZIA_SYSROOT/$CONF_NAME" ]] && assert_file_contains "$SANDBOX/tty" "précédente remise en place" && pass
fi

test_case "SSH : configuration refusée par sshd -t → retirée, rien n'est rechargé"
sysroot
mkdir -p "$MENTAZIA_SYSROOT/root/.ssh"
echo "ssh-ed25519 AAAAC3Nza test" >"$MENTAZIA_SYSROOT/root/.ssh/authorized_keys"
out="$(FAKE_SSHD_T_RC=1 mentazia harden --ssh 2>&1)"
assert_contains "$out" "sshd -t" && [[ ! -f "$MENTAZIA_SYSROOT/etc/ssh/sshd_config.d/00-mentazia-hardening.conf" ]] &&
	! grep -q "systemctl reload ssh" "$FAKE_LOG" && pass

test_case "option inconnue refusée"
sysroot
out="$(mentazia harden --everything 2>&1)"
assert_rc $? 1 && pass

finish
