#!/usr/bin/env bash
# shellcheck shell=bash disable=SC2034
# Signed releases: which version runs, fetching and verifying its images, rollback.
# Part of deploy/mentazia.sh — sourced, never run directly. Needs common.sh (get_env, set_env, ok, warn, step).
#
# Contract (used by app.sh for install, update and rollback):
#   release_current          version in service ("source" when the images are built here)
#   release_target [version] the requested version, or the latest stable release
#   release_fetch <version>  pulls the images, checks their cosign signatures; 0 if usable, 1 otherwise
#   release_activate <ver>   records the version (and the verified digests) in .env
#   release_previous         the version that ran before, for a rollback
# Also: release_compose_files (compose -f arguments for the current mode), release_prune.
#
# Settings (.env, or the environment):
#   MENTAZIA_RELEASE_REPO     GitHub owner/repo that publishes the releases (required outside source mode;
#                             archive installs fall back to the RELEASE_REPO file written by get.sh)
#   MENTAZIA_IMAGE_REPO       image prefix, default ghcr.io/<owner>
#   MENTAZIA_REGISTRY_USER / MENTAZIA_REGISTRY_TOKEN   read access to private images (GHCR: read:packages)
#   MENTAZIA_GITHUB_TOKEN     read access to the release files of a private repository
#   MENTAZIA_ALLOW_UNSIGNED=1 environment only, never in .env: accept images whose signature cannot be checked

# STATE_DIR (common.sh, /var/lib/mentazia) when defined, else next to the app.
RELEASE_STATE_DIR="${RELEASE_STATE_DIR:-${STATE_DIR:-$APP_DIR/.mentazia}/releases}"
RELEASE_BIN_DIR="${RELEASE_BIN_DIR:-${STATE_DIR:-$APP_DIR/.mentazia}/bin}"
RELEASE_WORKFLOW_PATH=".github/workflows/release.yml"
RELEASE_OIDC_ISSUER="https://token.actions.githubusercontent.com"
RELEASE_GITHUB_API="${RELEASE_GITHUB_API:-https://api.github.com}"
RELEASE_IMAGES=(web worker migrate tools)

# cosign, downloaded on first use from its GitHub release and checked against
# these SHA-256 sums (from cosign_checksums.txt of the same release). To move to
# a newer cosign, update the version and both sums together, from that file.
RELEASE_COSIGN_VERSION="${RELEASE_COSIGN_VERSION:-v3.1.6}"
RELEASE_COSIGN_SHA256_amd64="${RELEASE_COSIGN_SHA256_amd64:-318a99ade4156a0c4113aa983b46c0a0830fa7896a096c63121ee47b610a94c6}"
RELEASE_COSIGN_SHA256_arm64="${RELEASE_COSIGN_SHA256_arm64:-bbb2ebc765f483cf9fac42da8763dddc2b55b350ee12ea0c44a520a6d6d52334}"

# ── Settings ─────────────────────────────────────────────────────────────────
_release_setting() {
	local key="$1"
	if [[ -n "${!key:-}" ]]; then
		printf '%s' "${!key}"
	else
		get_env "$key"
	fi
}

# Last resort: the RELEASE_REPO file that get.sh puts next to VERSION in an archive install.
_release_repo() {
	local repo
	repo="$(_release_setting MENTAZIA_RELEASE_REPO)"
	[[ -n "$repo" ]] || repo="$(head -n 1 "$APP_DIR/RELEASE_REPO" 2>/dev/null || true)"
	[[ "$repo" =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ ]] && printf '%s' "$repo"
	return 0
}

_release_image_repo() {
	local repo owner
	repo="$(_release_setting MENTAZIA_IMAGE_REPO)"
	if [[ -z "$repo" ]]; then
		owner="$(_release_repo)"
		owner="${owner%%/*}"
		[[ -n "$owner" ]] && repo="ghcr.io/${owner,,}"
	fi
	printf '%s' "${repo%/}"
}

# "v1.4.0" and "1.4.0" are the same release; anything else but "source" is refused.
_release_normalize() {
	local version="${1#v}"
	if [[ "$version" == "source" || "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
		printf '%s' "$version"
	else
		return 1
	fi
}

_release_identity() { printf 'https://github.com/%s/%s@refs/tags/v%s' "$(_release_repo)" "$RELEASE_WORKFLOW_PATH" "$1"; }

_release_allow_unsigned() { [[ "${MENTAZIA_ALLOW_UNSIGNED:-0}" == "1" ]]; }

# ── Contract ─────────────────────────────────────────────────────────────────
release_current() {
	local version
	version="$(get_env MENTAZIA_VERSION)"
	printf '%s\n' "${version:-source}"
}

release_previous() {
	local version
	version="$(get_env MENTAZIA_PREVIOUS_VERSION)"
	[[ -n "$version" ]] || return 1
	printf '%s\n' "$version"
}

release_target() {
	local requested="${1:-}" version
	if [[ -n "$requested" ]]; then
		version="$(_release_normalize "$requested")" || {
			warn "Version invalide : $requested (attendu : 1.4.0, v1.4.0 ou source)"
			return 1
		}
		printf '%s\n' "$version"
		return 0
	fi
	if [[ -z "$(_release_repo)" ]]; then
		# Files from a release archive run signed images only: building here would drop that policy.
		if [[ "$(cat "$APP_DIR/VERSION" 2>/dev/null)" =~ ^v?[0-9]+\.[0-9]+\.[0-9]+ ]]; then
			warn "Dépôt des versions inconnu pour cette installation par archive : relancez get.sh, ou précisez-le : sudo MENTAZIA_RELEASE_REPO=propriétaire/dépôt $APP_DIR/deploy/mentazia.sh … (rien n'a été changé)."
			return 1
		fi
		printf 'source\n'
		return 0
	fi
	version="$(_release_latest_tag)" || return 1
	printf '%s\n' "$version"
}

release_fetch() {
	local version
	version="$(_release_normalize "${1:-}")" || {
		warn "Version invalide : ${1:-(vide)}"
		return 1
	}
	if [[ "$version" == "source" ]]; then
		ok "Mode source : les images seront construites sur ce serveur"
		return 0
	fi
	local repo image_repo
	repo="$(_release_repo)"
	image_repo="$(_release_image_repo)"
	if [[ -z "$repo" || -z "$image_repo" ]]; then
		warn "MENTAZIA_RELEASE_REPO (propriétaire/dépôt GitHub) est vide : impossible de récupérer une version publiée."
		return 1
	fi
	if ! docker buildx version >/dev/null 2>&1; then
		warn "Le module « docker buildx » est requis pour lire les images publiées (paquet docker-buildx-plugin)."
		return 1
	fi
	step "Récupération de Mentazia $version ($image_repo)"
	_release_registry_login "$image_repo" || return 1
	local cosign="" state name digest
	cosign="$(_release_cosign)" || cosign=""
	if [[ -z "$cosign" ]] && ! _release_allow_unsigned; then
		warn "cosign indisponible : impossible de vérifier les signatures, version $version refusée."
		return 1
	fi
	state="$(mktemp)"
	printf 'MENTAZIA_RELEASE_VERSION=%s\nMENTAZIA_IMAGE_REPO=%s\n' "$version" "$image_repo" >"$state"
	for name in "${RELEASE_IMAGES[@]}"; do
		digest="$(_release_fetch_image "$cosign" "$image_repo/mentazia-$name" "$version")" || {
			rm -f "$state"
			return 1
		}
		printf 'MENTAZIA_%s_DIGEST=%s\n' "${name^^}" "$digest" >>"$state"
	done
	_release_fetch_pins "$cosign" "$repo" "$version" "$state" || {
		rm -f "$state"
		return 1
	}
	mkdir -p "$RELEASE_STATE_DIR"
	chmod 700 "$RELEASE_STATE_DIR" "$(dirname "$RELEASE_STATE_DIR")" 2>/dev/null || true
	mv "$state" "$RELEASE_STATE_DIR/$version.env"
	chmod 600 "$RELEASE_STATE_DIR/$version.env"
	ok "Mentazia $version récupéré et vérifié"
}

release_activate() {
	local version current
	version="$(_release_normalize "${1:-}")" || {
		warn "Version invalide : ${1:-(vide)}"
		return 1
	}
	current="$(release_current)"
	if [[ "$version" != "source" ]]; then
		_release_activate_images "$version" || return 1
	else
		set_env MENTAZIA_VERSION source
		local name
		for name in "${RELEASE_IMAGES[@]}"; do
			set_env "MENTAZIA_${name^^}_DIGEST" ""
		done
	fi
	if [[ "$current" != "$version" ]]; then
		set_env MENTAZIA_PREVIOUS_VERSION "$current"
		ok "Version en service : $version (précédente : $current)"
	else
		ok "Version en service : $version"
	fi
}

# compose -f arguments, one per line: the build: sections only in source mode.
release_compose_files() {
	printf '%s\n' -f "$COMPOSE_FILE"
	if [[ "$(release_current)" == "source" ]]; then
		printf '%s\n' -f "$APP_DIR/docker/compose.source.yml"
	fi
}

# Removes the images and records of releases other than the current and previous ones.
release_prune() {
	local keep_current keep_previous file version
	keep_current="$(release_current)"
	keep_previous="$(release_previous || true)"
	[[ -d "$RELEASE_STATE_DIR" ]] || return 0
	for file in "$RELEASE_STATE_DIR"/*.env; do
		[[ -e "$file" ]] || continue
		version="$(basename "$file" .env)"
		[[ "$version" == "$keep_current" || "$version" == "$keep_previous" ]] && continue
		_release_remove_images "$file"
		rm -f "$file"
		ok "Ancienne version $version supprimée du serveur"
	done
}

# ── Images ───────────────────────────────────────────────────────────────────
# Prints the verified digest of image:version, pulled and tagged locally (messages on stderr).
_release_fetch_image() {
	local cosign="$1" image="$2" version="$3" digest
	digest="$(_release_resolve_digest "$image:$version")" || {
		warn "Image introuvable : $image:$version (registre indisponible, version inexistante ou accès refusé)"
		return 1
	}
	if ! _release_verify_image "$cosign" "$image@$digest" "$version"; then
		return 1
	fi
	docker pull -q "$image@$digest" >/dev/null || {
		warn "Téléchargement impossible : $image@$digest"
		return 1
	}
	# A tag keeps the image through "docker image prune" (rollback needs it).
	docker tag "$image@$digest" "$image:$version" >/dev/null || return 1
	printf '%s\n' "$digest"
}

# The registry's digest for a tag, without pulling: what gets verified is what gets pulled.
_release_resolve_digest() {
	local digest errors
	errors="$(mktemp)"
	digest="$(docker buildx imagetools inspect "$1" --format '{{.Manifest.Digest}}' 2>"$errors")" || {
		grep -Eqi 'unauthori[sz]ed|denied|forbidden|\b40[13]\b' "$errors" && _release_explain_denied
		rm -f "$errors"
		return 1
	}
	rm -f "$errors"
	digest="${digest//[[:space:]]/}"
	[[ "$digest" =~ ^sha256:[a-f0-9]{64}$ ]] || return 1
	printf '%s\n' "$digest"
}

# GHCR creates every new package as private, and GitHub has no API to change that.
_release_explain_denied() {
	warn "Accès refusé par le registre : les paquets mentazia-web, -worker, -migrate et -tools sont privés."
	warn "Rendez-les publics une fois pour toutes (GitHub → Packages → chaque paquet → Package settings → Change visibility → Public),"
	warn "ou renseignez MENTAZIA_REGISTRY_USER et MENTAZIA_REGISTRY_TOKEN (jeton classic read:packages) dans l'environnement ou le .env,"
	warn "puis relancez la même commande. Détails : docs/exploitation/livraison.md, « Une seule fois : rendre les images accessibles au serveur »."
}

_release_verify_image() {
	local cosign="$1" ref="$2" version="$3" output=""
	if [[ -n "$cosign" ]] && output="$("$cosign" verify \
		--certificate-identity "$(_release_identity "$version")" \
		--certificate-oidc-issuer "$RELEASE_OIDC_ISSUER" \
		"$ref" 2>&1 >/dev/null)"; then
		ok "Signature vérifiée : ${ref%%@*}" >&2
		return 0
	fi
	[[ -n "$output" ]] && warn "cosign : ${output##*$'\n'}"
	if _release_allow_unsigned; then
		warn "SIGNATURE NON VÉRIFIÉE pour $ref : acceptée car MENTAZIA_ALLOW_UNSIGNED=1."
		return 0
	fi
	warn "Signature absente ou invalide pour $ref : image refusée."
	warn "Elle doit être signée par $(_release_identity "$version")."
	return 1
}

_release_activate_images() {
	local version="$1" file key value name
	file="$RELEASE_STATE_DIR/$version.env"
	if [[ ! -f "$file" ]]; then
		warn "Mentazia $version n'a pas été récupéré sur ce serveur (release_fetch $version d'abord)."
		return 1
	fi
	local repo
	repo="$(_release_state "$file" MENTAZIA_IMAGE_REPO)"
	for name in "${RELEASE_IMAGES[@]}"; do
		value="$(_release_state "$file" "MENTAZIA_${name^^}_DIGEST")"
		if [[ ! "$value" =~ ^sha256:[a-f0-9]{64}$ ]] || ! docker image inspect "$repo/mentazia-$name@$value" >/dev/null 2>&1; then
			warn "Image $name de la version $version absente de ce serveur : relancez la récupération."
			return 1
		fi
	done
	while IFS='=' read -r key value; do
		case "$key" in
		MENTAZIA_IMAGE_REPO | MENTAZIA_*_DIGEST | POSTGRES_IMAGE | CADDY_IMAGE) set_env "$key" "$value" ;;
		esac
	done <"$file"
	set_env MENTAZIA_VERSION "$version"
}

_release_state() { grep -E "^$2=" "$1" | tail -n 1 | cut -d= -f2-; }

_release_remove_images() {
	local file="$1" repo version name digest
	repo="$(_release_state "$file" MENTAZIA_IMAGE_REPO)"
	version="$(_release_state "$file" MENTAZIA_RELEASE_VERSION)"
	for name in "${RELEASE_IMAGES[@]}"; do
		digest="$(_release_state "$file" "MENTAZIA_${name^^}_DIGEST")"
		docker image rm "$repo/mentazia-$name:$version" "$repo/mentazia-$name@$digest" >/dev/null 2>&1 || true
	done
}

# Logs in once with a read-only token when one is configured; the token goes through stdin only.
_release_registry_login() {
	local registry="${1%%/*}" user token
	user="$(_release_setting MENTAZIA_REGISTRY_USER)"
	token="$(_release_setting MENTAZIA_REGISTRY_TOKEN)"
	[[ -n "$user" && -n "$token" ]] || return 0
	if printf '%s' "$token" | docker login "$registry" -u "$user" --password-stdin >/dev/null 2>&1; then
		ok "Connecté au registre $registry (lecture)"
	else
		warn "Connexion refusée par $registry : vérifiez MENTAZIA_REGISTRY_USER et MENTAZIA_REGISTRY_TOKEN."
		return 1
	fi
}

# ── Release files (pins of the PostgreSQL and Caddy images) ──────────────────
# images.env lists the digests of postgres and caddy tested with the release.
# It is covered by checksums.txt, whose signature is checked like the images'.
# A release without these files keeps the current images, with a warning.
_release_fetch_pins() {
	local cosign="$1" repo="$2" version="$3" state="$4" dir
	dir="$(mktemp -d)"
	if ! _release_download_asset "$repo" "$version" checksums.txt "$dir" ||
		! _release_download_asset "$repo" "$version" checksums.txt.sigstore.json "$dir" ||
		! _release_download_asset "$repo" "$version" images.env "$dir"; then
		rm -rf "$dir"
		warn "Fichiers de version absents ou injoignables : PostgreSQL et Caddy gardent leur image actuelle."
		return 0
	fi
	if ! _release_verify_checksums "$cosign" "$dir" "$version"; then
		rm -rf "$dir"
		return 1
	fi
	local code=0
	_release_apply_pins "$dir/images.env" "$state" || code=1
	rm -rf "$dir"
	return "$code"
}

_release_verify_checksums() {
	local cosign="$1" dir="$2" version="$3" expected actual
	if [[ -n "$cosign" ]] && "$cosign" verify-blob \
		--bundle "$dir/checksums.txt.sigstore.json" \
		--certificate-identity "$(_release_identity "$version")" \
		--certificate-oidc-issuer "$RELEASE_OIDC_ISSUER" \
		"$dir/checksums.txt" >/dev/null 2>&1; then
		:
	elif _release_allow_unsigned; then
		warn "SIGNATURE NON VÉRIFIÉE pour checksums.txt : acceptée car MENTAZIA_ALLOW_UNSIGNED=1."
	else
		warn "Signature invalide pour checksums.txt de la version $version : version refusée."
		return 1
	fi
	expected="$(awk '$2 == "images.env" || $2 == "*images.env" { print $1 }' "$dir/checksums.txt")"
	actual="$(sha256sum "$dir/images.env" | cut -d' ' -f1)"
	if [[ -z "$expected" || "$expected" != "$actual" ]]; then
		warn "images.env ne correspond pas à checksums.txt : version refusée."
		return 1
	fi
}

# Keeps only well-formed digests, and never changes PostgreSQL's tag (a major
# upgrade needs a dump and restore, not a new image).
_release_apply_pins() {
	local file="$1" state="$2" key value current
	while IFS='=' read -r key value; do
		case "$key" in
		POSTGRES_IMAGE | CADDY_IMAGE) ;;
		*) continue ;;
		esac
		if [[ ! "$value" =~ ^(postgres|caddy):[A-Za-z0-9._-]+@sha256:[a-f0-9]{64}$ ]]; then
			warn "Valeur ignorée dans images.env : $key"
			continue
		fi
		current="$(_release_setting "$key")"
		current="${current:-$([[ "$key" == POSTGRES_IMAGE ]] && echo postgres:16-alpine || echo caddy:2-alpine)}"
		if [[ "$key" == POSTGRES_IMAGE && "${value%%@*}" != "${current%%@*}" ]]; then
			warn "La version propose ${value%%@*} au lieu de ${current%%@*} : changement de version majeure de PostgreSQL ignoré."
			continue
		fi
		docker pull -q "$value" >/dev/null || {
			warn "Téléchargement impossible : $value"
			return 1
		}
		printf '%s=%s\n' "$key" "$value" >>"$state"
	done <"$file"
}

_release_curl_auth() {
	local token
	token="$(_release_setting MENTAZIA_GITHUB_TOKEN)"
	[[ -n "$token" ]] || return 0
	printf 'Authorization: Bearer %s\n' "$token"
}

# Fetches a GitHub API document; the token, if any, is read by curl from a pipe, never from argv.
_release_api_get() {
	curl -fsSL --max-time 30 -H 'Accept: application/vnd.github+json' -H @<(_release_curl_auth) "$RELEASE_GITHUB_API/$1"
}

_release_latest_tag() {
	local json tag
	json="$(_release_api_get "repos/$(_release_repo)/releases/latest")" || {
		warn "Impossible de connaître la dernière version publiée ($(_release_repo)) : GitHub injoignable, dépôt privé sans MENTAZIA_GITHUB_TOKEN, ou aucune version."
		return 1
	}
	tag="$(printf '%s' "$json" | python3 -c 'import json, sys; print(json.load(sys.stdin).get("tag_name", ""))' 2>/dev/null)"
	_release_normalize "$tag" || {
		warn "Dernière version publiée illisible : ${tag:-(vide)}"
		return 1
	}
}

_release_download_asset() {
	local repo="$1" version="$2" name="$3" dir="$4" json url
	json="$(_release_api_get "repos/$repo/releases/tags/v$version")" || return 1
	url="$(printf '%s' "$json" | NAME="$name" python3 -c '
import json, os, sys
for asset in json.load(sys.stdin).get("assets", []):
    if asset.get("name") == os.environ["NAME"]:
        print(asset.get("url", ""))
        break
' 2>/dev/null)"
	[[ "$url" == "$RELEASE_GITHUB_API/"* ]] || return 1
	curl -fsSL --max-time 120 -H 'Accept: application/octet-stream' -H @<(_release_curl_auth) -o "$dir/$name" "$url"
}

# ── cosign ───────────────────────────────────────────────────────────────────
# Prints the path of a cosign binary checked against the pinned checksum.
# MENTAZIA_COSIGN points at another binary (tests, air-gapped servers).
_release_cosign() {
	if [[ -n "${MENTAZIA_COSIGN:-}" ]]; then
		printf '%s\n' "$MENTAZIA_COSIGN"
		return 0
	fi
	local arch expected bin tmp
	case "$(uname -m)" in
	x86_64 | amd64) arch=amd64 ;;
	aarch64 | arm64) arch=arm64 ;;
	*)
		warn "Architecture $(uname -m) non prise en charge par la vérification cosign."
		return 1
		;;
	esac
	expected="RELEASE_COSIGN_SHA256_$arch"
	expected="${!expected}"
	bin="$RELEASE_BIN_DIR/cosign-$RELEASE_COSIGN_VERSION-$arch"
	if [[ -x "$bin" ]] && _release_sha256_is "$bin" "$expected"; then
		printf '%s\n' "$bin"
		return 0
	fi
	mkdir -p "$RELEASE_BIN_DIR"
	tmp="$(mktemp "$RELEASE_BIN_DIR/.cosign.XXXXXX")"
	if ! curl -fsSL --max-time 300 -o "$tmp" \
		"https://github.com/sigstore/cosign/releases/download/$RELEASE_COSIGN_VERSION/cosign-linux-$arch"; then
		rm -f "$tmp"
		warn "Téléchargement de cosign impossible (github.com injoignable ?)."
		return 1
	fi
	if ! _release_sha256_is "$tmp" "$expected"; then
		rm -f "$tmp"
		warn "cosign téléchargé ne correspond pas à la somme de contrôle attendue : fichier supprimé."
		return 1
	fi
	chmod 755 "$tmp"
	mv "$tmp" "$bin"
	printf '%s\n' "$bin"
}

_release_sha256_is() { [[ "$(sha256sum "$1" | cut -d' ' -f1)" == "$2" ]]; }
