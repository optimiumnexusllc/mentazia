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
# SHA-256 (et la signature cosign du fichier de sommes si cosign est installé), la décompresse dans
# /opt/mentazia, puis lance « deploy/mentazia.sh install ».
#
# Options :
#   --version vX.Y.Z      Version à installer (défaut : la dernière publiée)
#   --repo proprio/depot  Dépôt GitHub des versions (ou MENTAZIA_REPO)
#   --dir /opt/mentazia   Dossier d'installation (ou MENTAZIA_DIR)
#   --update              Remplace les fichiers d'une installation existante puis lance « update »
#   --no-run              Télécharge et vérifie seulement
#   --require-signature   Refuse de continuer si la signature cosign ne peut pas être vérifiée
#   --force               Accepte un système non pris en charge (à vos risques)
#   Les autres options (--config fichier, --yes, --non-interactive, --harden, --ssh) sont transmises
#   à « mentazia.sh install ».
# ─────────────────────────────────────────────────────────────────────────────
# Everything lives in functions called on the last line, so a download cut short never runs half a script.
set -Eeuo pipefail

REPO_PLACEHOLDER="__MENTAZIA_REPO__"
# Same files as deploy/lib/release.sh: checksums.txt and its cosign bundle checksums.txt.sigstore.json.
SUMS="checksums.txt"

say() { printf '\033[34m==>\033[0m %s\n' "$*"; }
ok() { printf '\033[32m✔\033[0m %s\n' "$*"; }
warn() { printf '\033[33m⚠ %s\033[0m\n' "$*" >&2; }
die() {
	printf '\033[31m✖ %s\033[0m\n' "$*" >&2
	exit 1
}

get_usage() { sed -n '2,27p' "${BASH_SOURCE[0]:-get.sh}" 2>/dev/null | sed 's/^# \{0,1\}//'; }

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

resolve_repo() {
	local repo="$1" remote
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

# SHA-256 of the archive against checksums.txt, then (if cosign is here) the keyless signature of
# checksums.txt, bound to this repository's release workflow and this tag.
verify_download() {
	local dir="$1" asset="$2" repo="$3" base="$4" require_sig="$5" tag="$6" line
	line="$(grep -E "^[0-9a-f]{64}[[:space:]]+\*?${asset//./\\.}\$" "$dir/$SUMS" || true)"
	[[ -n "$line" ]] || die "$asset absent du fichier $SUMS : version incomplète, rien n'a été installé."
	(cd "$dir" && printf '%s\n' "$line" | sha256sum -c --status -) ||
		die "Somme de contrôle INCORRECTE pour $asset : archive corrompue ou modifiée. Rien n'a été installé."
	ok "Somme de contrôle SHA-256 vérifiée"

	if ! command -v cosign >/dev/null 2>&1; then
		[[ "$require_sig" == 1 ]] && die "cosign est absent : signature non vérifiable (--require-signature)."
		warn "cosign absent : la signature du fichier de sommes n'est pas vérifiée (la somme de contrôle l'est)."
		return 0
	fi
	local sig_args=()
	if download "$base/$SUMS.sigstore.json" "$dir/$SUMS.sigstore.json" 2>/dev/null; then
		sig_args=(--bundle "$dir/$SUMS.sigstore.json")
	else
		[[ "$require_sig" == 1 ]] && die "Aucune signature publiée pour cette version (--require-signature)."
		warn "Aucune signature publiée avec cette version : seule la somme de contrôle est vérifiée."
		return 0
	fi
	cosign verify-blob "${sig_args[@]}" \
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

# Code files are replaced; .env, backups and local state are kept. The previous files are archived
# in .bundles/ so that « rollback » can put them back.
replace_files() {
	local dir="$1" staging="$2" old
	old="$(cat "$dir/VERSION" 2>/dev/null || echo source)"
	mkdir -p "$dir/.bundles"
	chmod 700 "$dir/.bundles"
	tar -czf "$dir/.bundles/$old.tar.gz" -C "$dir" --exclude=./.env --exclude=./backups --exclude=./.bundles \
		--exclude='./.staging-*' . 2>/dev/null || warn "Copie des fichiers précédents incomplète."
	rm -f "$staging/.env"
	cp -a "$staging/." "$dir/"
}

parse_args() {
	VERSION="" REPO="${MENTAZIA_REPO:-}" DIR="${MENTAZIA_DIR:-/opt/mentazia}" UPDATE=0 NO_RUN=0 FORCE=0 REQUIRE_SIG=0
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
		--require-signature) REQUIRE_SIG=1 ;;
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
		die "Mentazia est déjà installé dans $DIR. Pour mettre à jour : sudo $DIR/deploy/mentazia.sh update (rien n'a été modifié)."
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
	verify_download "$work" "$asset" "$repo" "$base" "$REQUIRE_SIG" "$tag"
	layout="$(archive_layout "$work/$asset")"

	local target="$DIR"
	[[ "$UPDATE" == 1 ]] && target="$DIR/.staging-$tag"
	rm -rf "${target:?}.partial"
	mkdir -p "$target.partial"
	tar -xzf "$work/$asset" -C "$target.partial" --strip-components="$layout" --no-same-owner
	printf '%s\n' "$tag" >"$target.partial/VERSION"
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
