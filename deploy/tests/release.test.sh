#!/usr/bin/env bash
# Tests of deploy/lib/release.sh with doubles for docker, cosign and curl
# (deploy/tests/release-doubles): no network, no registry, no root needed.
#   bash deploy/tests/release.test.sh
# shellcheck disable=SC2034 # digests are read indirectly (${!name}), settings by release.sh
set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
DOUBLES="$ROOT/deploy/tests/release-doubles"
PASSED=0
FAILED=0

REPO="Acme/mentazia"
IMAGES="ghcr.io/acme"
API="https://api.github.com"
D_WEB="sha256:$(printf 'a%.0s' {1..64})"
D_WORKER="sha256:$(printf 'b%.0s' {1..64})"
D_MIGRATE="sha256:$(printf 'c%.0s' {1..64})"
D_TOOLS="sha256:$(printf 'd%.0s' {1..64})"
D_PG="sha256:$(printf 'e%.0s' {1..64})"
D_CADDY="sha256:$(printf 'f%.0s' {1..64})"

fail() {
	printf '  ✖ %s\n' "$*" >&2
	CASE_OK=0
}
assert_eq() { [[ "$1" == "$2" ]] || fail "${3:-} attendu « $2 », obtenu « $1 »"; }
assert_ok() { "$@" || fail "échec : $*"; }
assert_fails() { if "$@"; then fail "aurait dû échouer : $*"; fi; }
assert_contains() { grep -qF -- "$2" "$1" 2>/dev/null || fail "« $2 » absent de $(basename "$1")"; }
assert_not_contains() { if grep -qF -- "$2" "$1" 2>/dev/null; then fail "« $2 » ne devrait pas apparaître dans $(basename "$1")"; fi; }

key() { printf '%s' "$1" | tr '/:@' '___'; }
url_key() { printf '%s' "$1" | tr '/:' '__'; }

# A fresh fake server: APP_DIR with a .env, empty registry, doubles first in PATH.
setup() {
	WORK="$(mktemp -d)"
	export FAKE="$WORK/fake"
	mkdir -p "$FAKE/registry" "$FAKE/local" "$FAKE/http" "$WORK/app/docker"
	: >"$FAKE/calls"
	: >"$FAKE/signed"
	APP_DIR="$WORK/app"
	ENV_FILE="$APP_DIR/.env"
	COMPOSE_FILE="$APP_DIR/docker-compose.mentazia.yml"
	NONINTERACTIVE=1
	printf 'DOMAIN=example.com\nPOSTGRES_PASSWORD=x\n' >"$ENV_FILE"
	PATH="$DOUBLES:$ORIGINAL_PATH"
	unset MENTAZIA_ALLOW_UNSIGNED MENTAZIA_RELEASE_REPO MENTAZIA_IMAGE_REPO MENTAZIA_REGISTRY_USER \
		MENTAZIA_REGISTRY_TOKEN MENTAZIA_GITHUB_TOKEN RELEASE_STATE_DIR RELEASE_BIN_DIR STATE_DIR FAKE_NO_BUILDX FAKE_PULL_FAIL FAKE_REGISTRY_DENIED \
		RELEASE_COSIGN_SHA256_amd64 RELEASE_COSIGN_SHA256_arm64
	export MENTAZIA_COSIGN="$DOUBLES/cosign"
	# common.sh defaults STATE_DIR to /var/lib/mentazia: keep every test inside its sandbox.
	export MENTAZIA_STATE_DIR="$WORK/app/.mentazia"
	# shellcheck source=/dev/null
	. "$ROOT/deploy/lib/common.sh"
	trap - ERR
	# shellcheck source=/dev/null
	. "$ROOT/deploy/lib/release.sh"
}

identity() { printf 'https://github.com/%s/.github/workflows/release.yml@refs/tags/v%s' "$REPO" "$1"; }

# Publishes a release in the fake registry; SIGN lists the images that get signed.
publish() {
	local version="$1" sign="${2-web worker migrate tools}" name digest
	for name in web worker migrate tools; do
		digest="D_${name^^}"
		digest="${!digest}"
		[[ "$version" != 1.2.3 ]] && digest="sha256:$(printf '%s%s' "$version" "$name" | sha256sum | cut -d' ' -f1)"
		printf '%s\n' "$digest" >"$FAKE/registry/$(key "$IMAGES/mentazia-$name:$version")"
		if [[ " $sign " == *" $name "* ]]; then
			printf '%s %s\n' "$(identity "$version")" "$IMAGES/mentazia-$name@$digest" >>"$FAKE/signed"
		fi
	done
}

# Release files: images.env, checksums.txt and its bundle, listed in the API answer.
publish_files() {
	local version="$1" pins="${2:-}" bundle="${3:-good}" dir assets="" name
	dir="$WORK/assets-$version"
	mkdir -p "$dir"
	printf '%s' "${pins:-POSTGRES_IMAGE=postgres:16-alpine@$D_PG
CADDY_IMAGE=caddy:2-alpine@$D_CADDY
}" >"$dir/images.env"
	(cd "$dir" && sha256sum images.env >checksums.txt)
	printf '%s' "$bundle" >"$dir/checksums.txt.sigstore.json"
	printf '%s good %s\n' "$(identity "$version")" "$(sha256sum "$dir/checksums.txt" | cut -d' ' -f1)" >>"$FAKE/signed"
	for name in images.env checksums.txt checksums.txt.sigstore.json; do
		cp "$dir/$name" "$FAKE/http/$(url_key "$API/repos/$REPO/releases/assets/$name")"
		assets+="${assets:+,}{\"name\":\"$name\",\"url\":\"$API/repos/$REPO/releases/assets/$name\"}"
	done
	printf '{"tag_name":"v%s","assets":[%s]}' "$version" "$assets" >"$FAKE/http/$(url_key "$API/repos/$REPO/releases/tags/v$version")"
}

run_case() {
	local name="$1"
	CASE_OK=1
	setup
	"$name" >"$WORK/out.log" 2>&1
	if ((CASE_OK)); then
		PASSED=$((PASSED + 1))
		printf '✔ %s\n' "$name"
	else
		FAILED=$((FAILED + 1))
		printf '✖ %s\n' "$name"
		sed 's/^/    /' "$WORK/out.log"
	fi
	rm -rf "$WORK"
}

# ── Cases ────────────────────────────────────────────────────────────────────
test_current_defaults_to_source() {
	assert_eq "$(release_current)" source
	set_env MENTAZIA_VERSION 1.2.3
	assert_eq "$(release_current)" 1.2.3
	assert_fails release_previous
}

test_target_normalizes_and_validates() {
	assert_eq "$(release_target v1.4.0)" 1.4.0
	assert_eq "$(release_target 1.4.0)" 1.4.0
	assert_eq "$(release_target source)" source
	assert_fails release_target latest
	assert_fails release_target "1.4.0;rm -rf /"
}

test_target_without_release_repo_is_source() {
	assert_eq "$(release_target)" source
}

test_repo_is_read_from_the_installed_archive() {
	printf 'Acme/mentazia\n' >"$APP_DIR/RELEASE_REPO"
	assert_eq "$(_release_repo)" "$REPO"
	assert_eq "$(_release_image_repo)" "$IMAGES"
	set_env MENTAZIA_RELEASE_REPO Other/mentazia
	assert_eq "$(_release_repo)" Other/mentazia ".env d'abord"
}

test_archive_install_never_falls_back_to_source() {
	printf '0.1.0\n' >"$APP_DIR/VERSION"
	assert_fails release_target
	assert_contains "$WORK/out.log" "MENTAZIA_RELEASE_REPO"
	printf 'not a repo\n' >"$APP_DIR/RELEASE_REPO"
	assert_fails release_target
}

test_target_reads_latest_release() {
	set_env MENTAZIA_RELEASE_REPO "$REPO"
	printf '{"tag_name":"v2.0.1"}' >"$FAKE/http/$(url_key "$API/repos/$REPO/releases/latest")"
	assert_eq "$(release_target)" 2.0.1
}

test_target_fails_when_github_is_unreachable() {
	set_env MENTAZIA_RELEASE_REPO "$REPO"
	assert_fails release_target
}

test_fetch_verifies_then_pulls_by_digest() {
	set_env MENTAZIA_RELEASE_REPO "$REPO"
	publish 1.2.3
	publish_files 1.2.3
	assert_ok release_fetch v1.2.3
	local state="$APP_DIR/.mentazia/releases/1.2.3.env"
	assert_contains "$state" "MENTAZIA_WEB_DIGEST=$D_WEB"
	assert_contains "$state" "MENTAZIA_TOOLS_DIGEST=$D_TOOLS"
	assert_contains "$state" "MENTAZIA_IMAGE_REPO=$IMAGES"
	assert_contains "$state" "POSTGRES_IMAGE=postgres:16-alpine@$D_PG"
	assert_contains "$state" "CADDY_IMAGE=caddy:2-alpine@$D_CADDY"
	assert_contains "$FAKE/calls" "docker pull -q $IMAGES/mentazia-web@$D_WEB"
	assert_contains "$FAKE/calls" "--certificate-identity $(identity 1.2.3)"
	[[ -f "$FAKE/local/$(key "$IMAGES/mentazia-worker:1.2.3")" ]] || fail "image non étiquetée localement"
	# Verification happens before the download.
	local verify pull
	verify="$(grep -n "cosign verify.*mentazia-web@" "$FAKE/calls" | head -n 1 | cut -d: -f1)"
	pull="$(grep -n "docker pull -q $IMAGES/mentazia-web@" "$FAKE/calls" | head -n 1 | cut -d: -f1)"
	((verify < pull)) || fail "téléchargement avant vérification"
	assert_eq "$(stat -c %a "$state")" 600 "droits du fichier d'état"
}

test_fetch_refuses_an_unsigned_image() {
	set_env MENTAZIA_RELEASE_REPO "$REPO"
	publish 1.2.3 "web migrate tools"
	publish_files 1.2.3
	assert_fails release_fetch 1.2.3
	assert_not_contains "$FAKE/calls" "docker pull -q $IMAGES/mentazia-worker@"
	[[ ! -e "$APP_DIR/.mentazia/releases/1.2.3.env" ]] || fail "version non vérifiée enregistrée"
}

test_fetch_refuses_a_signature_from_another_release() {
	# A signed 1.2.3 image re-tagged as 1.3.0 (downgrade) must not pass as 1.3.0.
	set_env MENTAZIA_RELEASE_REPO "$REPO"
	publish 1.2.3
	local name
	for name in web worker migrate tools; do
		cp "$FAKE/registry/$(key "$IMAGES/mentazia-$name:1.2.3")" "$FAKE/registry/$(key "$IMAGES/mentazia-$name:1.3.0")"
	done
	assert_fails release_fetch 1.3.0
}

test_fetch_refuses_a_signature_from_another_repository() {
	set_env MENTAZIA_RELEASE_REPO "Mallory/mentazia"
	set_env MENTAZIA_IMAGE_REPO "$IMAGES"
	publish 1.2.3
	assert_fails release_fetch 1.2.3
}

test_allow_unsigned_is_an_explicit_escape_hatch() {
	set_env MENTAZIA_RELEASE_REPO "$REPO"
	publish 1.2.3 ""
	export MENTAZIA_ALLOW_UNSIGNED=1
	assert_ok release_fetch 1.2.3
	assert_contains "$WORK/out.log" "SIGNATURE NON VÉRIFIÉE"
	# Never read from .env: a forgotten setting must not disable verification for good.
	unset MENTAZIA_ALLOW_UNSIGNED
	set_env MENTAZIA_ALLOW_UNSIGNED 1
	rm -rf "$APP_DIR/.mentazia"
	assert_fails release_fetch 1.2.3
}

test_fetch_refuses_tampered_release_files() {
	set_env MENTAZIA_RELEASE_REPO "$REPO"
	publish 1.2.3
	publish_files 1.2.3 "" forged
	assert_fails release_fetch 1.2.3
	setup_again_with_bad_checksum
}

setup_again_with_bad_checksum() {
	: >"$FAKE/signed"
	publish 1.2.3
	publish_files 1.2.3
	printf 'POSTGRES_IMAGE=postgres:16-alpine@%s\n' "$D_CADDY" >"$FAKE/http/$(url_key "$API/repos/$REPO/releases/assets/images.env")"
	assert_fails release_fetch 1.2.3
}

test_fetch_without_release_files_keeps_current_database_image() {
	set_env MENTAZIA_RELEASE_REPO "$REPO"
	publish 1.2.3
	assert_ok release_fetch 1.2.3
	assert_not_contains "$APP_DIR/.mentazia/releases/1.2.3.env" POSTGRES_IMAGE
}

test_fetch_never_changes_the_postgres_major_version() {
	set_env MENTAZIA_RELEASE_REPO "$REPO"
	publish 1.2.3
	publish_files 1.2.3 "POSTGRES_IMAGE=postgres:18-alpine@$D_PG
CADDY_IMAGE=caddy:2-alpine@$D_CADDY
EVIL=1
"
	assert_ok release_fetch 1.2.3
	local state="$APP_DIR/.mentazia/releases/1.2.3.env"
	assert_not_contains "$state" POSTGRES_IMAGE
	assert_not_contains "$state" EVIL
	assert_contains "$state" "CADDY_IMAGE=caddy:2-alpine@$D_CADDY"
}

test_fetch_needs_a_release_repository() {
	publish 1.2.3
	assert_fails release_fetch 1.2.3
	assert_ok release_fetch source
}

test_activate_records_version_digests_and_previous() {
	set_env MENTAZIA_RELEASE_REPO "$REPO"
	assert_fails release_activate 1.2.3
	publish 1.2.3
	publish_files 1.2.3
	release_fetch 1.2.3 >/dev/null 2>&1
	assert_ok release_activate 1.2.3
	assert_eq "$(get_env MENTAZIA_VERSION)" 1.2.3
	assert_eq "$(get_env MENTAZIA_WEB_DIGEST)" "$D_WEB"
	assert_eq "$(get_env MENTAZIA_IMAGE_REPO)" "$IMAGES"
	assert_eq "$(get_env POSTGRES_IMAGE)" "postgres:16-alpine@$D_PG"
	assert_eq "$(release_previous)" source
	# Update to 1.3.0, then roll back to 1.2.3 with the images kept on the server.
	publish 1.3.0
	assert_ok release_fetch 1.3.0
	assert_ok release_activate 1.3.0
	assert_eq "$(release_previous)" 1.2.3
	assert_ok release_activate "$(release_previous)"
	assert_eq "$(release_current)" 1.2.3
	assert_eq "$(get_env MENTAZIA_WEB_DIGEST)" "$D_WEB"
	assert_eq "$(release_previous)" 1.3.0
}

test_activate_refuses_images_no_longer_on_the_server() {
	set_env MENTAZIA_RELEASE_REPO "$REPO"
	publish 1.2.3
	release_fetch 1.2.3 >/dev/null 2>&1
	rm -f "$FAKE/local/"*
	assert_fails release_activate 1.2.3
	assert_eq "$(release_current)" source
}

test_activate_source_clears_digests() {
	set_env MENTAZIA_RELEASE_REPO "$REPO"
	publish 1.2.3
	release_fetch 1.2.3 >/dev/null 2>&1
	release_activate 1.2.3 >/dev/null 2>&1
	assert_ok release_activate source
	assert_eq "$(get_env MENTAZIA_VERSION)" source
	assert_eq "$(get_env MENTAZIA_WEB_DIGEST)" ""
	assert_eq "$(release_previous)" 1.2.3
}

test_compose_files_follow_the_mode() {
	assert_eq "$(release_compose_files | tr '\n' ' ')" "-f $COMPOSE_FILE -f $APP_DIR/docker/compose.source.yml "
	set_env MENTAZIA_VERSION 1.2.3
	assert_eq "$(release_compose_files | tr '\n' ' ')" "-f $COMPOSE_FILE "
}

test_prune_keeps_current_and_previous() {
	set_env MENTAZIA_RELEASE_REPO "$REPO"
	local v
	for v in 1.2.3 1.3.0 1.4.0; do
		publish "$v"
		release_fetch "$v" >/dev/null 2>&1
		release_activate "$v" >/dev/null 2>&1
	done
	release_prune
	[[ ! -e "$APP_DIR/.mentazia/releases/1.2.3.env" ]] || fail "1.2.3 aurait dû être supprimée"
	[[ -e "$APP_DIR/.mentazia/releases/1.3.0.env" && -e "$APP_DIR/.mentazia/releases/1.4.0.env" ]] || fail "version courante ou précédente supprimée"
	[[ ! -e "$FAKE/local/$(key "$IMAGES/mentazia-web:1.2.3")" ]] || fail "image 1.2.3 conservée"
	[[ -e "$FAKE/local/$(key "$IMAGES/mentazia-web:1.3.0")" ]] || fail "image précédente supprimée"
}

test_secrets_never_reach_the_command_line() {
	set_env MENTAZIA_RELEASE_REPO "$REPO"
	set_env MENTAZIA_REGISTRY_USER robot
	set_env MENTAZIA_REGISTRY_TOKEN ghp_registrysecret123
	set_env MENTAZIA_GITHUB_TOKEN ghp_apisecret456
	publish 1.2.3
	publish_files 1.2.3
	assert_ok release_fetch 1.2.3
	assert_not_contains "$FAKE/calls" ghp_registrysecret123
	assert_not_contains "$FAKE/calls" ghp_apisecret456
	assert_eq "$(cat "$FAKE/login_stdin")" ghp_registrysecret123 "jeton transmis par stdin"
	assert_contains "$FAKE/curl_headers" "Authorization: Bearer ghp_apisecret456"
	assert_not_contains "$WORK/out.log" ghp_
}

test_fetch_explains_private_packages() {
	set_env MENTAZIA_RELEASE_REPO "$REPO"
	publish 1.2.3
	export FAKE_REGISTRY_DENIED=1
	assert_fails release_fetch 1.2.3
	assert_contains "$WORK/out.log" "Change visibility"
	assert_contains "$WORK/out.log" "MENTAZIA_REGISTRY_TOKEN"
	assert_not_contains "$FAKE/calls" "docker pull"
}

test_fetch_fails_cleanly_without_buildx() {
	set_env MENTAZIA_RELEASE_REPO "$REPO"
	publish 1.2.3
	export FAKE_NO_BUILDX=1
	assert_fails release_fetch 1.2.3
	assert_not_contains "$FAKE/calls" "docker pull"
}

test_cosign_is_downloaded_and_checked() {
	unset MENTAZIA_COSIGN
	local arch
	case "$(uname -m)" in aarch64 | arm64) arch=arm64 ;; *) arch=amd64 ;; esac
	local url="https://github.com/sigstore/cosign/releases/download/$RELEASE_COSIGN_VERSION/cosign-linux-$arch"
	printf 'not the real cosign' >"$FAKE/http/$(url_key "$url")"
	# The pinned checksum does not match this file: it must be thrown away.
	assert_fails _release_cosign
	[[ -z "$(ls -A "$APP_DIR/.mentazia/bin" 2>/dev/null)" ]] || fail "binaire non vérifié laissé sur le disque"
	# Without cosign, a release is refused.
	set_env MENTAZIA_RELEASE_REPO "$REPO"
	publish 1.2.3
	assert_fails release_fetch 1.2.3
	# With a matching checksum it is installed once, then reused without downloading.
	export "RELEASE_COSIGN_SHA256_$arch=$(printf 'not the real cosign' | sha256sum | cut -d' ' -f1)"
	. "$ROOT/deploy/lib/release.sh"
	local bin
	bin="$(_release_cosign)" || fail "cosign vérifié refusé"
	[[ -x "$bin" ]] || fail "cosign non installé"
	: >"$FAKE/calls"
	assert_eq "$(_release_cosign)" "$bin"
	assert_not_contains "$FAKE/calls" "curl"
}

# create-release.yml: which runs of a commit decide whether it can be published.
failing_runs() { jq -r -f "$ROOT/.github/scripts/failing-runs.jq"; }
run_json() { printf '{"workflow_id":%s,"run_number":%s,"name":"%s","status":"%s","conclusion":"%s"}' "$@"; }

test_create_release_ignores_an_earlier_failed_release() {
	# The API is queried with event=push&branch=main: a failed Release of the same commit is not in the list.
	local runs
	runs="$(run_json 1 7 Build completed success),$(run_json 2 3 E2E completed success),$(run_json 3 2 "Mode compatibility" completed skipped)"
	assert_eq "$(printf '{"workflow_runs":[%s]}' "$runs" | failing_runs)" ""
}

test_create_release_judges_the_latest_run_of_each_workflow() {
	local runs
	runs="$(run_json 1 7 Build completed failure),$(run_json 1 8 Build completed success),$(run_json 2 3 E2E in_progress null)"
	assert_eq "$(printf '{"workflow_runs":[%s]}' "$runs" | failing_runs)" "E2E: in_progress null"
	runs="$(run_json 1 9 Build completed cancelled)"
	assert_eq "$(printf '{"workflow_runs":[%s]}' "$runs" | failing_runs)" "Build: completed cancelled"
}

test_create_release_refuses_a_commit_without_runs() {
	[[ -n "$(printf '{"workflow_runs":[]}' | failing_runs)" ]] || fail "un commit sans exécution passerait"
}

ORIGINAL_PATH="$PATH"
for case_name in $(declare -F | awk '{ print $3 }' | grep '^test_'); do
	run_case "$case_name"
done
printf '\n%d réussi(s), %d échec(s)\n' "$PASSED" "$FAILED"
((FAILED == 0))
