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

test_case "SSH : sans clé autorisée, rien n'est changé"
sysroot
out="$(mentazia harden --ssh 2>&1)"
assert_contains "$out" "aucune clé SSH" && [[ ! -f "$MENTAZIA_SYSROOT/etc/ssh/sshd_config.d/00-mentazia-hardening.conf" ]] && pass

test_case "SSH : clé root seulement → mot de passe coupé, root garde l'accès par clé ; sshd -t vérifié"
sysroot
mkdir -p "$MENTAZIA_SYSROOT/root/.ssh"
echo "ssh-ed25519 AAAAC3Nza test" >"$MENTAZIA_SYSROOT/root/.ssh/authorized_keys"
out="$(mentazia harden --ssh 2>&1)"
conf="$MENTAZIA_SYSROOT/etc/ssh/sshd_config.d/00-mentazia-hardening.conf"
assert_file_contains "$conf" "PasswordAuthentication no" && assert_file_contains "$conf" "PermitRootLogin prohibit-password" &&
	assert_file_contains "$FAKE_LOG" "sshd -t" && assert_file_contains "$FAKE_LOG" "systemctl reload ssh" &&
	assert_contains "$out" "NOUVELLE connexion SSH" && pass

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
