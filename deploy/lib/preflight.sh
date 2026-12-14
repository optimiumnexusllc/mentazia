#!/usr/bin/env bash
# shellcheck shell=bash disable=SC2034
# Pre-flight checks before install/update: OS, CPU architecture, memory, disk, ports, clock,
# outbound access, DNS (IPv4 and IPv6), Docker. Readable output or --json, exit code 1 on failure.
# Part of deploy/mentazia.sh — sourced, never run directly.

PF_NAMES=() PF_STATUS=() PF_MSG=() PF_HINT=()
PF_MIN_RAM_MB="${PF_MIN_RAM_MB:-1900}"
PF_GOOD_RAM_MB="${PF_GOOD_RAM_MB:-3800}"
PF_MIN_DISK_GB="${PF_MIN_DISK_GB:-10}"
PF_GOOD_DISK_GB="${PF_GOOD_DISK_GB:-20}"
PF_MAX_CLOCK_DRIFT="${PF_MAX_CLOCK_DRIFT:-30}"
PF_MIN_DOCKER_MAJOR=24
PF_MIN_COMPOSE="2.20"

pf_add() {
	PF_NAMES+=("$1")
	PF_STATUS+=("$2")
	PF_MSG+=("$3")
	PF_HINT+=("${4:-}")
}

version_ge() { [[ "$(printf '%s\n%s\n' "$2" "$1" | sort -V | head -n 1)" == "$2" ]]; }

pf_os() {
	local force="$1" os_release="${MENTAZIA_OS_RELEASE:-/etc/os-release}" ID="" VERSION_ID="" PRETTY_NAME=""
	if [[ ! -f "$os_release" ]]; then
		pf_add os fail "Système non reconnu (pas de /etc/os-release)" "Utilisez Ubuntu 22.04/24.04 ou Debian 12."
		return
	fi
	# shellcheck disable=SC1090
	. "$os_release"
	case "$ID:$VERSION_ID" in
	ubuntu:22.04 | ubuntu:24.04 | debian:12) pf_add os ok "$PRETTY_NAME" ;;
	ubuntu:* | debian:*) pf_add os warn "$PRETTY_NAME : version non testée" "Ubuntu 22.04/24.04 ou Debian 12 sont recommandés." ;;
	*)
		if [[ "$force" == "1" ]]; then
			pf_add os warn "${PRETTY_NAME:-$ID} : non pris en charge (--force)" "Vous continuez à vos risques : apt-get et ufw sont attendus."
		else
			pf_add os fail "${PRETTY_NAME:-$ID} : système non pris en charge" "Utilisez Ubuntu 22.04/24.04 ou Debian 12 (ou ajoutez --force à vos risques)."
		fi
		;;
	esac
}

pf_arch() {
	local arch="${MENTAZIA_ARCH:-$(uname -m)}"
	case "$arch" in
	x86_64 | amd64 | aarch64 | arm64) pf_add arch ok "Architecture $arch" ;;
	*) pf_add arch fail "Architecture $arch non prise en charge" "Les images Mentazia existent pour x86_64 (amd64) et ARM 64 bits (arm64)." ;;
	esac
}

pf_ram() {
	local meminfo="${MENTAZIA_PROC_MEMINFO:-/proc/meminfo}" mem swap
	mem=$(awk '/MemTotal/ { print int($2 / 1024) }' "$meminfo")
	swap=$(awk '/SwapTotal/ { print int($2 / 1024) }' "$meminfo")
	if ((mem < PF_MIN_RAM_MB)); then
		pf_add ram fail "Mémoire : $mem Mo (minimum 2 Go)" "Choisissez un serveur avec au moins 2 Go de RAM (4 Go conseillés)."
	elif ((mem < PF_GOOD_RAM_MB)); then
		pf_add ram warn "Mémoire : $mem Mo, swap $swap Mo (4 Go conseillés)" "Ça fonctionne ; l'installation ajoute 4 Go de swap si besoin, la construction depuis les sources sera lente."
	else
		pf_add ram ok "Mémoire : $mem Mo"
	fi
}

pf_disk() {
	local path free_gb
	path=/
	[[ -d /var/lib/docker ]] && path=/var/lib/docker
	free_gb=$(df -Pk "$path" 2>/dev/null | awk 'NR == 2 { print int($4 / 1048576) }' || true)
	free_gb="${free_gb:-0}"
	if ((free_gb < PF_MIN_DISK_GB)); then
		pf_add disk fail "Disque : $free_gb Go libres sur $path (minimum $PF_MIN_DISK_GB Go)" "Libérez de la place (« docker image prune », anciens journaux) ou agrandissez le disque."
	elif ((free_gb < PF_GOOD_DISK_GB)); then
		pf_add disk warn "Disque : $free_gb Go libres sur $path ($PF_GOOD_DISK_GB Go conseillés)" "Images, base et sauvegardes locales grossissent avec le temps : surveillez l'espace."
	else
		pf_add disk ok "Disque : $free_gb Go libres sur $path"
	fi
}

# Ports 80/443 must be free, or already held by Mentazia's own Caddy (docker-proxy) on an update.
pf_ports() {
	local port proto line owner busy=()
	for port in 80 443; do
		for proto in t u; do
			[[ "$proto" == u && "$port" == 80 ]] && continue
			line="$(ss -H -l"$proto"np "sport = :$port" 2>/dev/null | head -n 1 || true)"
			[[ -n "$line" ]] || continue
			owner="$(grep -oE 'users:\(\("[^"]+"' <<<"$line" | cut -d'"' -f2 || true)"
			case "$owner" in
			docker-proxy | caddy | dockerd | rootlesskit) ;;
			*) busy+=("$port/$([[ $proto == t ]] && echo tcp || echo udp) (${owner:-processus inconnu})") ;;
			esac
		done
	done
	if ((${#busy[@]})); then
		pf_add ports fail "Ports occupés : ${busy[*]}" "Arrêtez le service qui les occupe (ex. « systemctl disable --now apache2 nginx »), Caddy en a besoin pour le HTTPS."
	else
		pf_add ports ok "Ports 80 et 443 disponibles"
	fi
}

pf_clock() {
	local synced remote_date remote now drift
	synced="$(timedatectl show -p NTPSynchronized --value 2>/dev/null || true)"
	remote_date="$(curl -sSI --max-time 6 https://api.stripe.com 2>/dev/null | tr -d '\r' | awk -F': ' 'tolower($1) == "date" { print $2 }' | head -n 1 || true)"
	if [[ -n "$remote_date" ]] && remote=$(date -d "$remote_date" +%s 2>/dev/null); then
		now=$(date +%s)
		drift=$((now > remote ? now - remote : remote - now))
		if ((drift > PF_MAX_CLOCK_DRIFT)); then
			pf_add clock fail "Horloge décalée de $drift s" "Les signatures Stripe et pawaPay seraient refusées : « sudo timedatectl set-ntp true » puis attendez une minute."
			return
		fi
	fi
	if [[ "$synced" == "yes" ]]; then
		pf_add clock ok "Horloge synchronisée (NTP)${drift:+, écart $drift s}"
	else
		pf_add clock warn "Horloge non synchronisée par NTP${drift:+ (écart actuel $drift s)}" "Activez-la : « sudo timedatectl set-ntp true » (l'installation le fait)."
	fi
}

# name|url|required — any HTTP answer (even 401/404) proves the service is reachable.
PF_OUTBOUND=(
	"Let's Encrypt (certificats HTTPS)|https://acme-v02.api.letsencrypt.org/directory|1"
	"Docker Hub (images de base)|https://registry-1.docker.io/v2/|1"
	"GitHub (versions publiées)|https://api.github.com|1"
	"Dépôt APT de Docker|https://download.docker.com/linux/|1"
	"Registre GHCR (images Mentazia)|https://ghcr.io/v2/|0"
	"Stripe|https://api.stripe.com|0"
	"Resend (e-mails)|https://api.resend.com|0"
	"OpenRouter|https://openrouter.ai/api/v1/models|0"
	"cloro|https://api.cloro.dev|0"
	"pawaPay|https://api.pawapay.io|0"
)

pf_outbound() {
	local tmp entry name url required i=0 code failed=() warned=()
	tmp="$(mktemp -d)"
	for entry in "${PF_OUTBOUND[@]}"; do
		IFS='|' read -r name url required <<<"$entry"
		(curl -sS -o /dev/null --max-time 8 -w '%{http_code}' "$url" 2>/dev/null || true) >"$tmp/$i" &
		i=$((i + 1))
	done
	wait
	i=0
	for entry in "${PF_OUTBOUND[@]}"; do
		IFS='|' read -r name url required <<<"$entry"
		code="$(cat "$tmp/$i" 2>/dev/null)"
		i=$((i + 1))
		[[ -n "$code" && "$code" != "000" ]] && continue
		if [[ "$required" == "1" ]]; then failed+=("$name"); else warned+=("$name"); fi
	done
	rm -rf "$tmp"
	if ((${#failed[@]})); then
		pf_add outbound fail "Injoignables : ${failed[*]}${warned:+ ; aussi : ${warned[*]}}" "Vérifiez le pare-feu sortant de l'hébergeur et le DNS du serveur (/etc/resolv.conf)."
	elif ((${#warned[@]})); then
		pf_add outbound warn "Injoignables : ${warned[*]}" "Ces services ne fonctionneront pas tant qu'ils restent injoignables depuis le serveur."
	else
		pf_add outbound ok "Accès sortant : Let's Encrypt, Docker Hub, GitHub, dépôt Docker, GHCR, Stripe, Resend, OpenRouter, cloro, pawaPay"
	fi
}

resolve() {
	local type="$1" host="$2"
	if command -v dig >/dev/null 2>&1; then
		dig +short "$type" "$host" 2>/dev/null | grep -E '^[0-9a-fA-F:.]+$' || true
	elif [[ "$type" == A ]]; then
		getent ahostsv4 "$host" 2>/dev/null | awk '{ print $1 }' | sort -u || true
	else
		getent ahostsv6 "$host" 2>/dev/null | awk '{ print $1 }' | sort -u || true
	fi
}

pf_dns() {
	local domain ip4 ip6 host a aaaa problems=() hint=""
	domain="${PF_DOMAIN:-$(get_env DOMAIN)}"
	if [[ -z "$domain" ]]; then
		pf_add dns warn "Domaine pas encore configuré" "Il sera demandé pendant l'installation."
		return
	fi
	ip4="$(public_ip)"
	ip6="$(public_ip6)"
	local server_v6="n'a pas d'IPv6 publique"
	[[ -n "$ip6" ]] && server_v6="a l'IPv6 $ip6"
	for host in "app.$domain" "www.$domain" "$domain"; do
		a="$(resolve A "$host")"
		aaaa="$(resolve AAAA "$host")"
		if [[ -z "$a" ]]; then
			problems+=("$host : aucun enregistrement A")
		elif [[ -n "$ip4" ]] && ! grep -qxF "$ip4" <<<"$a"; then
			problems+=("$host : A → $(echo "$a" | paste -sd, -) au lieu de $ip4")
		fi
		if [[ -n "$aaaa" ]] && { [[ -z "$ip6" ]] || ! grep -qixF "$ip6" <<<"$aaaa"; }; then
			problems+=("$host : AAAA → $(echo "$aaaa" | paste -sd, -) alors que ce serveur $server_v6")
		fi
	done
	if ((${#problems[@]} == 0)); then
		pf_add dns ok "DNS : app.$domain, www.$domain et $domain pointent sur ce serveur (${ip4:-?}${ip6:+ / $ip6})"
		return
	fi
	hint="Chez votre registrar : enregistrements A pour @, www et app → ${ip4:-<IPv4 du serveur>}"
	[[ -n "$ip6" ]] && hint+=" ; AAAA → $ip6 (ou aucun AAAA)"
	[[ -z "$ip6" ]] && hint+=" ; supprimez tout AAAA (Let’s Encrypt essaie l’IPv6 d’abord et échouerait)"
	[[ "$(get_env TRUST_CLOUDFLARE)" == "1" ]] && hint+=". Derrière le proxy Cloudflare, des adresses Cloudflare sont normales."
	pf_add dns warn "DNS : $(printf '%s ; ' "${problems[@]}" | sed 's/ ; $//')" "$hint. Le HTTPS s'activera tout seul après propagation."
}

pf_docker() {
	local mode="$1" server compose_version
	if ! command -v docker >/dev/null 2>&1; then
		if [[ "$mode" == install ]]; then
			pf_add docker ok "Docker absent : il sera installé (version officielle)"
		else
			pf_add docker fail "Docker absent" "Relancez « install » pour le réinstaller."
		fi
		return
	fi
	server="$(docker version --format '{{.Server.Version}}' 2>/dev/null || true)"
	compose_version="$(docker compose version --short 2>/dev/null || true)"
	compose_version="${compose_version#v}"
	if [[ -z "$server" ]]; then
		pf_add docker fail "Le démon Docker ne répond pas" "« sudo systemctl start docker » puis « journalctl -u docker » si ça échoue."
	elif ((${server%%.*} < PF_MIN_DOCKER_MAJOR)); then
		pf_add docker fail "Docker $server trop ancien (minimum $PF_MIN_DOCKER_MAJOR)" "Mettez Docker à jour : https://docs.docker.com/engine/install/"
	elif [[ -z "$compose_version" ]] || ! version_ge "$compose_version" "$PF_MIN_COMPOSE"; then
		pf_add docker fail "Docker Compose ${compose_version:-absent} (minimum $PF_MIN_COMPOSE)" "Installez le paquet docker-compose-plugin à jour."
	else
		pf_add docker ok "Docker $server, Compose $compose_version"
	fi
}

pf_print() {
	local i status icon color fails=0 warns=0
	for i in "${!PF_NAMES[@]}"; do
		status="${PF_STATUS[$i]}"
		case "$status" in
		ok) icon="✔" color="$GREEN" ;;
		warn) icon="⚠" color="$YELLOW" warns=$((warns + 1)) ;;
		*) icon="✖" color="$RED" fails=$((fails + 1)) ;;
		esac
		printf '%s%s %s%s\n' "$color" "$icon" "${PF_MSG[$i]}" "$RESET"
		[[ "$status" == ok || -z "${PF_HINT[$i]}" ]] || printf '    → %s\n' "${PF_HINT[$i]}"
	done
	if ((fails)); then
		printf '\n%s%s point(s) bloquant(s), %s avertissement(s).%s\n' "$RED$BOLD" "$fails" "$warns" "$RESET"
	else
		printf '\n%sAucun point bloquant%s.%s\n' "$GREEN$BOLD" "${warns:+ ($warns avertissement(s))}" "$RESET"
	fi
}

pf_json() {
	local i sep="" fails=0 warns=0 oks=0
	printf '{"checks":['
	for i in "${!PF_NAMES[@]}"; do
		case "${PF_STATUS[$i]}" in ok) oks=$((oks + 1)) ;; warn) warns=$((warns + 1)) ;; *) fails=$((fails + 1)) ;; esac
		printf '%s{"name":"%s","status":"%s","message":"%s","hint":"%s"}' "$sep" "${PF_NAMES[$i]}" "${PF_STATUS[$i]}" \
			"$(json_escape "${PF_MSG[$i]}")" "$(json_escape "${PF_HINT[$i]}")"
		sep=","
	done
	printf '],"summary":{"ok":%d,"warn":%d,"fail":%d},"ok":%s}\n' "$oks" "$warns" "$fails" "$([[ $fails == 0 ]] && echo true || echo false)"
}

# Usage: preflight [--json] [--force] [--mode install|update]. PREFLIGHT_ONLY="dns clock" limits the checks.
cmd_preflight() {
	local json=0 force="${PREFLIGHT_FORCE:-0}" mode="" check
	while (($#)); do
		case "$1" in
		--json) json=1 ;;
		--force) force=1 ;;
		--mode)
			mode="${2:-}"
			shift
			;;
		*) die "Option inconnue pour preflight : $1" ;;
		esac
		shift
	done
	[[ -n "$mode" ]] || mode="$([[ -f "$ENV_FILE" ]] && echo update || echo install)"
	PF_NAMES=() PF_STATUS=() PF_MSG=() PF_HINT=()
	((json)) || step "Contrôles préalables"
	for check in ${PREFLIGHT_ONLY:-os arch ram disk ports clock outbound dns docker}; do
		case "$check" in
		os) pf_os "$force" ;;
		ports) [[ "$mode" == install ]] && pf_ports ;;
		docker) pf_docker "$mode" ;;
		*) "pf_$check" ;;
		esac
	done
	if ((json)); then pf_json; else pf_print; fi
	local status
	for status in "${PF_STATUS[@]}"; do
		[[ "$status" == fail ]] && return 1
	done
	return 0
}

# Run at the start of install/update: blocking failures stop everything before any change.
preflight_gate() {
	local mode="$1"
	if ! cmd_preflight --mode "$mode"; then
		die "Contrôles préalables en échec : corrigez les points ✖ ci-dessus puis relancez (« sudo $APP_DIR/deploy/mentazia.sh preflight » pour revérifier)."
	fi
}
