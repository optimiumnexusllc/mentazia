#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────────────────────
# Mentazia : installation en une ligne depuis une version publiée (GitHub Releases).
#
#   curl -fsSL https://github.com/__MENTAZIA_REPO__/releases/latest/download/get.sh | sudo bash
#
# Plus sûr : télécharger, lire, puis exécuter
#   curl -fsSLO https://github.com/__MENTAZIA_REPO__/releases/latest/download/get.sh
#   less get.sh
#   sudo bash get.sh
#
# Ce que fait ce script : vérifie le système, télécharge l'archive de la version, vérifie sa somme
# SHA-256 et la signature cosign du fichier de sommes (cosign est téléchargé et vérifié par sa somme
# s'il n'est pas installé), la décompresse dans /opt/mentazia, puis lance « deploy/mentazia.sh install ».
#
# Options :
#   --version vX.Y.Z      Version à installer (défaut : la dernière publiée)
#   --repo proprio/depot  Dépôt GitHub des versions (ou MENTAZIA_REPO ; avec --update, celui du .env)
#   --dir /opt/mentazia   Dossier d'installation (ou MENTAZIA_DIR)
#   --update              Remplace les fichiers d'une installation existante puis lance « update »
#   --no-run              Télécharge et vérifie seulement
#   --allow-unsigned      Accepte une version dont la signature ne peut pas être vérifiée (déconseillé)
#   --force               Accepte un système non pris en charge (à vos risques)
#   Les autres options (--config fichier, --yes, --non-interactive, --harden, --ssh) sont transmises
#   à « mentazia.sh install ».
# ─────────────────────────────────────────────────────────────────────────────
# Everything lives in functions called on the last line, so a download cut short never runs half a script.
set -Eeuo pipefail

REPO_PLACEHOLDER="__MENTAZIA_REPO__"
# Same files as deploy/lib/release.sh: checksums.txt and its cosign bundle checksums.txt.sigstore.json.
SUMS="checksums.txt"
# Same cosign release and SHA-256 sums as deploy/lib/release.sh (cosign_checksums.txt of that release).
COSIGN_VERSION="v3.1.6"
cosign_sha256() {
	case "$1" in
	amd64) echo 318a99ade4156a0c4113aa983b46c0a0830fa7896a096c63121ee47b610a94c6 ;;
	arm64) echo bbb2ebc765f483cf9fac42da8763dddc2b55b350ee12ea0c44a520a6d6d52334 ;;
	*) return 1 ;;
	esac
}

say() { printf '\033[34m==>\033[0m %s\n' "$*"; }
ok() { printf '\033[32m✔\033[0m %s\n' "$*"; }
warn() { printf '\033[33m⚠ %s\033[0m\n' "$*" >&2; }
die() {
	printf '\033[31m✖ %s\033[0m\n' "$*" >&2
	exit 1
}

get_usage() { awk 'NR > 2 && /^# ─/ { exit } NR > 2 { sub(/^# ?/, ""); print }' "${BASH_SOURCE[0]:-get.sh}" 2>/dev/null; }

check_os() {
	local force="$1" os_release="${MENTAZIA_OS_RELEASE:-/etc/os-release}" ID="" VERSION_ID="" PRETTY_NAME=""
	[[ -f "$os_release" ]] || die "Système non reconnu (pas de /etc/os-release)."
	# shellcheck disable=SC1090
	. "$os_release"
	case "$ID:$VERSION_ID" in
	ubuntu:22.04 | ubuntu:24.04 | debian:12) ok "Système : $PRETTY_NAME" ;;
	*)
		[[ "$force" == 1 ]] || die "Système ${PRETTY_NAME:-inconnu} non pris en charge : Ubuntu 22.04/24.04 ou Debian 12 attendus (--force pour passer outre, à vos risques)."
		warn "Système ${PRETTY_NAME:-inconnu} non pris en charge : vous continuez à vos risques (--force)."
		;;
	esac
}

# The value of one key of an installed .env, read as data (never sourced).
installed_setting() {
	local value
	value="$(grep -E "^$2=" "$1/.env" 2>/dev/null | tail -n 1 | cut -d= -f2-)" || true
	value="${value#\'}"
	printf '%s' "${value%\'}"
}

resolve_repo() {
	local repo="$1" remote
	if [[ -z "$repo" && "$UPDATE" == 1 ]]; then
		repo="$(installed_setting "$DIR" MENTAZIA_RELEASE_REPO)"
	fi
	if [[ -z "$repo" && "$REPO_PLACEHOLDER" != "__MENTAZIA_""REPO__" ]]; then
		repo="$REPO_PLACEHOLDER"
	fi
	# Run from a checkout: the repository it was cloned from.
	if [[ -z "$repo" && -n "${BASH_SOURCE[0]:-}" && -f "${BASH_SOURCE[0]}" ]]; then
		remote="$(git -C "$(dirname "${BASH_SOURCE[0]}")" remote get-url origin 2>/dev/null || true)"
		[[ "$remote" =~ github\.com[:/]([A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+)$ ]] && repo="${BASH_REMATCH[1]%.git}"
	fi
	[[ -n "$repo" ]] || die "Dépôt des versions inconnu : précisez --repo proprietaire/depot (ou MENTAZIA_REPO=proprietaire/depot)."
	[[ "$repo" =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ ]] || die "Nom de dépôt invalide : $repo"
	printf '%s' "$repo"
}

latest_version() {
	local repo="$1" json tag
	json="$(curl -fsSL --retry 3 -H 'Accept: application/vnd.github+json' "https://api.github.com/repos/$repo/releases/latest")" ||
		die "Impossible de connaître la dernière version (accès à api.github.com ?). Précisez --version."
	tag="$(printf '%s' "$json" | sed -n 's/.*"tag_name"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' | head -n 1)"
	[[ -n "$tag" ]] || die "Aucune version publiée trouvée pour $repo."
	printf '%s' "$tag"
}

download() {
	local url="$1" out="$2"
	curl -fsSL --retry 3 --proto '=https' --tlsv1.2 -o "$out" "$url"
}

# cosign to check the signature: MENTAZIA_COSIGN (deploy/mentazia.sh passes its own verified copy),
# the installed one, or the pinned release downloaded into the work folder and checked by its SHA-256.
find_cosign() {
	local dir="$1" arch expected bin
	if [[ -n "${MENTAZIA_COSIGN:-}" ]]; then
		printf '%s' "$MENTAZIA_COSIGN"
		return 0
	fi
	if command -v cosign >/dev/null 2>&1; then
		command -v cosign
		return 0
	fi
	case "$(uname -m)" in
	x86_64 | amd64) arch=amd64 ;;
	aarch64 | arm64) arch=arm64 ;;
	*) return 1 ;;
	esac
	expected="$(cosign_sha256 "$arch")"
	bin="$dir/cosign"
	download "https://github.com/sigstore/cosign/releases/download/$COSIGN_VERSION/cosign-linux-$arch" "$bin" 2>/dev/null || return 1
	if [[ "$(sha256sum "$bin" | cut -d' ' -f1)" != "$expected" ]]; then
		rm -f "$bin"
		warn "cosign téléchargé ne correspond pas à la somme de contrôle attendue : fichier supprimé."
		return 1
	fi
	chmod 700 "$bin"
	printf '%s' "$bin"
}

# SHA-256 of the archive against checksums.txt, then the keyless signature of checksums.txt, bound to
# this repository's release workflow and this tag. The sum alone proves nothing (it comes from the
# same release): without a verified signature, nothing is installed unless --allow-unsigned.
verify_download() {
	local dir="$1" asset="$2" repo="$3" base="$4" allow_unsigned="$5" tag="$6" line cosign
	line="$(grep -E "^[0-9a-f]{64}[[:space:]]+\*?${asset//./\\.}\$" "$dir/$SUMS" || true)"
	[[ -n "$line" ]] || die "$asset absent du fichier $SUMS : version incomplète, rien n'a été installé."
	(cd "$dir" && printf '%s\n' "$line" | sha256sum -c --status -) ||
		die "Somme de contrôle INCORRECTE pour $asset : archive corrompue ou modifiée. Rien n'a été installé."
	ok "Somme de contrôle SHA-256 vérifiée"

	if ! cosign="$(find_cosign "$dir")"; then
		[[ "$allow_unsigned" == 1 ]] || die "cosign indisponible (ni installé, ni téléchargeable) : signature non vérifiable, rien n'a été installé (--allow-unsigned pour passer outre, déconseillé)."
		warn "SIGNATURE NON VÉRIFIÉE (cosign indisponible) : acceptée car --allow-unsigned."
		return 0
	fi
	if ! download "$base/$SUMS.sigstore.json" "$dir/$SUMS.sigstore.json" 2>/dev/null; then
		[[ "$allow_unsigned" == 1 ]] || die "Signature $SUMS.sigstore.json introuvable pour $tag : version refusée, rien n'a été installé (--allow-unsigned pour passer outre, déconseillé)."
		warn "SIGNATURE NON VÉRIFIÉE (aucune signature publiée) : acceptée car --allow-unsigned."
		return 0
	fi
	"$cosign" verify-blob --bundle "$dir/$SUMS.sigstore.json" \
		--certificate-identity "https://github.com/$repo/.github/workflows/release.yml@refs/tags/$tag" \
		--certificate-oidc-issuer https://token.actions.githubusercontent.com \
		"$dir/$SUMS" >/dev/null 2>&1 ||
		die "Signature cosign INVALIDE pour $SUMS : ne pas installer. Rien n'a été modifié."
	ok "Signature cosign vérifiée (publiée par le workflow release.yml de $repo pour $tag)"
}

# Refuses archives with absolute paths or `..`; prints how many leading components to strip.
archive_layout() {
	local archive="$1" entries top
	entries="$(tar -tzf "$archive")" || die "Archive illisible."
	if grep -qE '(^/|(^|/)\.\.(/|$))' <<<"$entries"; then
		die "Archive refusée : elle contient des chemins dangereux."
	fi
	top="$(cut -d/ -f1 <<<"$entries" | sort -u)"
	if [[ "$(wc -l <<<"$top")" == 1 ]] && grep -q '/' <<<"$entries"; then
		echo 1
	else
		echo 0
	fi
}

installed_here() { [[ -f "$1/.env" || -f "$1/deploy/mentazia.sh" ]]; }

# install records the version in service before the first start; without it an earlier run stopped
# on the way (preflight, apt lock, private images…) and simply starts again. A git checkout is never
# overwritten by an archive.
install_done() { [[ -d "$1/.git" || -n "$(installed_setting "$1" MENTAZIA_VERSION)" ]]; }

# Code files are replaced; .env, backups and local state are kept. The previous files are archived
# in .bundles/ so that « rollback » can put them back.
replace_files() {
	local dir="$1" staging="$2" old
	old="$(cat "$dir/VERSION" 2>/dev/null || echo source)"
	old="${old#v}"
	mkdir -p "$dir/.bundles"
	chmod 700 "$dir/.bundles"
	tar -czf "$dir/.bundles/$old.tar.gz" -C "$dir" --exclude=./.env --exclude=./.env.app \
		--exclude='./.env.avant-restauration-*' --exclude=./backups --exclude=./.bundles \
		--exclude='./.staging-*' . 2>/dev/null || warn "Copie des fichiers précédents incomplète."
	rm -f "$staging/.env"
	cp -a "$staging/." "$dir/"
}

parse_args() {
	VERSION="" REPO="${MENTAZIA_REPO:-}" DIR="${MENTAZIA_DIR:-/opt/mentazia}" UPDATE=0 NO_RUN=0 FORCE=0 ALLOW_UNSIGNED=0
	PASS=()
	while (($#)); do
		case "$1" in
		--version)
			VERSION="${2:-}"
			shift
			;;
		--repo)
			REPO="${2:-}"
			shift
			;;
		--dir)
			DIR="${2:-}"
			shift
			;;
		--update | update) UPDATE=1 ;;
		--no-run) NO_RUN=1 ;;
		--force) FORCE=1 PASS+=("$1") ;;
		# Kept for older instructions: the signature is always required now.
		--require-signature) ;;
		--allow-unsigned) ALLOW_UNSIGNED=1 ;;
		-h | --help)
			get_usage
			exit 0
			;;
		sk_* | rk_* | re_* | whsec_* | *KEY=* | *SECRET=* | *PASSWORD=* | *TOKEN=*)
			die "Un secret semble passé en argument (visible dans « ps ») : utilisez --config fichier."
			;;
		--config)
			PASS+=("$1" "${2:-}")
			shift
			;;
		*) PASS+=("$1") ;;
		esac
		shift
	done
}

main() {
	parse_args "$@"
	[[ ${MENTAZIA_TEST_EUID:-$EUID} -eq 0 ]] || die "Lancez ce script en root : curl … | sudo bash (ou sudo bash get.sh)."
	check_os "$FORCE"
	local tool
	for tool in curl tar sha256sum; do
		command -v "$tool" >/dev/null 2>&1 || die "Outil manquant : $tool (apt-get install -y $tool)."
	done
	[[ "$DIR" == /* ]] || die "--dir doit être un chemin absolu."

	if installed_here "$DIR" && [[ "$UPDATE" != 1 ]]; then
		install_done "$DIR" &&
			die "Mentazia est déjà installé dans $DIR. Pour mettre à jour : sudo $DIR/deploy/mentazia.sh update ; pour reprendre une installation arrêtée après le premier démarrage : sudo $DIR/deploy/mentazia.sh install (rien n'a été modifié)."
		warn "Installation précédente inachevée dans $DIR : reprise (le .env existant est conservé)."
	fi
	if [[ "$UPDATE" == 1 ]] && ! installed_here "$DIR"; then
		die "Aucune installation dans $DIR à mettre à jour : relancez sans --update."
	fi

	local repo tag asset base layout work
	WORK_DIR=""
	repo="$(resolve_repo "$REPO")"
	tag="${VERSION:-$(latest_version "$repo")}"
	[[ "$tag" =~ ^v?[0-9]+\.[0-9]+\.[0-9]+([.-][A-Za-z0-9.]+)?$ ]] || die "Numéro de version invalide : $tag"
	[[ "$tag" == v* ]] || tag="v$tag"
	base="${MENTAZIA_DOWNLOAD_BASE:-https://github.com/$repo/releases/download}/$tag"
	say "Mentazia $tag depuis $repo"

	work="$(mktemp -d)"
	WORK_DIR="$work"
	trap 'rm -rf "${WORK_DIR:-}"' EXIT
	download "$base/$SUMS" "$work/$SUMS" || die "Fichier $SUMS introuvable pour $tag : installation refusée."
	# The archive is named after the version with or without its « v ».
	asset="mentazia-$tag.tar.gz"
	grep -qE "[[:space:]]\*?mentazia-$tag\.tar\.gz\$" "$work/$SUMS" || asset="mentazia-${tag#v}.tar.gz"
	download "$base/$asset" "$work/$asset" || die "Téléchargement de $asset impossible (version inexistante ou réseau)."
	verify_download "$work" "$asset" "$repo" "$base" "$ALLOW_UNSIGNED" "$tag"
	layout="$(archive_layout "$work/$asset")"

	local target="$DIR"
	[[ "$UPDATE" == 1 ]] && target="$DIR/.staging-$tag"
	rm -rf "${target:?}.partial"
	mkdir -p "$target.partial"
	tar -xzf "$work/$asset" -C "$target.partial" --strip-components="$layout" --no-same-owner
	# Same form as the release's own VERSION and as MENTAZIA_VERSION: no « v ».
	printf '%s\n' "${tag#v}" >"$target.partial/VERSION"
	# Where the signed images come from, for deploy/mentazia.sh run without get.sh (deploy/lib/release.sh).
	printf '%s\n' "$repo" >"$target.partial/RELEASE_REPO"
	if [[ "$UPDATE" == 1 ]]; then
		rm -rf "$target"
		mv "$target.partial" "$target"
		replace_files "$DIR" "$target"
		rm -rf "$target"
	else
		install -d -m 0755 "$DIR"
		cp -a "$target.partial/." "$DIR/"
		rm -rf "$target.partial"
	fi
	# Root runs these files (and the nightly cron): nobody else may change them.
	chown -R 0:0 "$DIR" 2>/dev/null || true
	chmod -R go-w "$DIR"
	chmod 755 "$DIR" "$DIR/deploy/mentazia.sh" 2>/dev/null || true
	ok "Fichiers de la version $tag en place dans $DIR"

	[[ "$NO_RUN" == 1 ]] && return 0
	[[ -f "$DIR/deploy/mentazia.sh" ]] || die "Archive sans deploy/mentazia.sh : version incomplète."
	local cmd=(install --version "${tag#v}")
	[[ "$UPDATE" == 1 ]] && cmd=(update "${tag#v}")
	export MENTAZIA_RELEASE_REPO="$repo"
	rm -rf "$WORK_DIR"
	# Piped through `curl | sudo bash`, stdin is this script: questions are read from the terminal.
	if { : </dev/tty; } 2>/dev/null; then
		exec "$DIR/deploy/mentazia.sh" "${cmd[@]}" "${PASS[@]}" </dev/tty
	fi
	exec "$DIR/deploy/mentazia.sh" "${cmd[@]}" "${PASS[@]}"
}

main "$@"
