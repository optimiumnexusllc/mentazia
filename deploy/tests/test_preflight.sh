#!/usr/bin/env bash
# Pre-flight checks: blocking failures, warnings, JSON output and exit codes.
# shellcheck source=/dev/null
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

good_dns() {
	printf 'A app.example.org 203.0.113.10\nA www.example.org 203.0.113.10\nA example.org 203.0.113.10\n' >"$SANDBOX/dns"
	export FAKE_DNS="$SANDBOX/dns"
}

test_case "serveur conforme : code 0 et JSON valide"
write_env
good_dns
out="$(mentazia preflight --json)"
rc=$?
assert_rc "$rc" 0 && assert_eq "$(jq -r .ok <<<"$out")" true "ok" && assert_eq "$(jq -r .summary.fail <<<"$out")" 0 "échecs" && pass

test_case "système non pris en charge : échec, sauf --force"
printf 'ID=centos\nVERSION_ID="9"\nPRETTY_NAME="CentOS 9"\n' >"$SANDBOX/os-release"
out="$(mentazia preflight --json)"
rc=$?
assert_rc "$rc" 1 && assert_eq "$(jq -r '.checks[] | select(.name=="os") | .status' <<<"$out")" fail "os" &&
	assert_eq "$(mentazia preflight --json --force | jq -r '.checks[] | select(.name=="os") | .status')" warn "os forcé" && pass

test_case "mémoire, disque, port 80 occupé, horloge décalée : chaque point bloque"
printf 'MemTotal: 1000000 kB\nSwapTotal: 0 kB\n' >"$SANDBOX/meminfo"
export FAKE_DF_KB=$((5 * 1048576))
printf 't 80 apache2\n' >"$SANDBOX/listeners"
export FAKE_LISTENERS="$SANDBOX/listeners"
export FAKE_REMOTE_DATE="Mon, 01 Jan 2024 00:00:00 GMT"
out="$(mentazia preflight --json --mode install)"
rc=$?
fails="$(jq -r '[.checks[] | select(.status=="fail") | .name] | join(",")' <<<"$out")"
assert_rc "$rc" 1 && assert_eq "$fails" "ram,disk,ports,clock" "points bloquants" &&
	assert_contains "$(jq -r '.checks[] | select(.name=="ports") | .message' <<<"$out")" "apache2" && pass

test_case "ports tenus par le Caddy de Mentazia : pas d'échec"
printf 't 80 docker-proxy\nt 443 docker-proxy\nu 443 docker-proxy\n' >"$SANDBOX/listeners"
export FAKE_LISTENERS="$SANDBOX/listeners"
assert_eq "$(mentazia preflight --json --mode install | jq -r '.checks[] | select(.name=="ports") | .status')" ok "ports" && pass

test_case "Let's Encrypt injoignable : bloquant ; Stripe injoignable : avertissement"
export FAKE_UNREACHABLE="letsencrypt.org api.stripe.com"
out="$(mentazia preflight --json)"
assert_rc $? 1 && assert_contains "$(jq -r '.checks[] | select(.name=="outbound") | .message' <<<"$out")" "Let's Encrypt" &&
	assert_contains "$(jq -r '.checks[] | select(.name=="outbound") | .message' <<<"$out")" "Stripe" && pass

test_case "DNS : AAAA vers une autre machine signalé (Let's Encrypt essaierait l'IPv6)"
write_env
good_dns
echo "AAAA app.example.org 2001:db8::99" >>"$SANDBOX/dns"
out="$(mentazia preflight --json)"
dns="$(jq -r '.checks[] | select(.name=="dns") | .status + " " + .message' <<<"$out")"
assert_contains "$dns" "warn" && assert_contains "$dns" "AAAA" && assert_contains "$dns" "2001:db8::99" && pass

test_case "Docker trop ancien sur une mise à jour : bloquant"
write_env
export FAKE_DOCKER_VERSION=20.10.0
out="$(mentazia preflight --json --mode update)"
assert_rc $? 1 && assert_eq "$(jq -r '.checks[] | select(.name=="docker") | .status' <<<"$out")" fail "docker" && pass
unset FAKE_DOCKER_VERSION

test_case "sortie lisible : points et conseils"
write_env
export FAKE_NTP=no
out="$(mentazia preflight 2>&1)"
assert_contains "$out" "Horloge non synchronisée" && assert_contains "$out" "timedatectl set-ntp true" && pass

finish
