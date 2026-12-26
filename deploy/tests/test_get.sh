#!/usr/bin/env bash
# get.sh: one-line installer refuses a wrong checksum, a bad signature, an existing install, non-root, unknown OS.
# shellcheck source=/dev/null
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

make_release() {
	local tag="${1:-v1.2.3}" src
	src="$SANDBOX/src/mentazia-$tag"
	mkdir -p "$src/deploy" "$SANDBOX/release"
	printf '#!/usr/bin/env bash\necho installed "$@"\n' >"$src/deploy/mentazia.sh"
	echo "compose" >"$src/docker-compose.mentazia.yml"
	tar -czf "$SANDBOX/release/mentazia-$tag.tar.gz" -C "$SANDBOX/src" "mentazia-$tag"
	(cd "$SANDBOX/release" && sha256sum "mentazia-$tag.tar.gz" >checksums.txt)
	echo '{}' >"$SANDBOX/release/checksums.txt.sigstore.json"
	export FAKE_RELEASE_DIR="$SANDBOX/release" FAKE_LATEST="$tag" MENTAZIA_DIR="$SANDBOX/opt/mentazia"
	export MENTAZIA_COSIGN="$TESTS_DIR/bin-cosign/cosign"
}

get() { bash "$REPO_DIR/deploy/get.sh" --repo owner/mentazia "$@" </dev/null 2>&1; }

test_case "version publiée : téléchargée, vérifiée, décompressée dans le dossier, droits protégés"
make_release
out="$(get --no-run)"
rc=$?
assert_rc "$rc" 0 && assert_contains "$out" "Somme de contrôle SHA-256 vérifiée" &&
	assert_contains "$out" "Signature cosign vérifiée" &&
	assert_eq "$(cat "$MENTAZIA_DIR/VERSION")" 1.2.3 "VERSION" && [[ -f "$MENTAZIA_DIR/deploy/mentazia.sh" ]] &&
	assert_eq "$(find "$MENTAZIA_DIR" -perm /022 | wc -l)" 0 "fichiers modifiables par d'autres" && pass

test_case "somme de contrôle fausse : refus, rien n'est installé"
make_release
echo "tampered" >>"$SANDBOX/release/mentazia-v1.2.3.tar.gz"
out="$(get --no-run)"
assert_rc $? 1 && assert_contains "$out" "INCORRECTE" && [[ ! -e "$MENTAZIA_DIR" ]] && pass

test_case "archive absente du fichier de sommes : refus"
make_release
: >"$SANDBOX/release/checksums.txt"
out="$(get --no-run)"
assert_rc $? 1 && [[ ! -e "$MENTAZIA_DIR" ]] && pass

test_case "signature cosign invalide : refus ; identité liée au workflow et au tag"
make_release
out="$(FAKE_COSIGN_RC=1 get --no-run)"
rc=$?
assert_rc "$rc" 1 && assert_contains "$out" "Signature cosign INVALIDE" && [[ ! -e "$MENTAZIA_DIR" ]] &&
	out="$(get --no-run)" && assert_contains "$out" "Signature cosign vérifiée" &&
	grep -q "certificate-identity https://github.com/owner/mentazia/.github/workflows/release.yml@refs/tags/v1.2.3" "$FAKE_LOG" && pass

test_case "signature retirée de la version : refus, même avec cosign installé"
make_release
rm -f "$SANDBOX/release/checksums.txt.sigstore.json"
out="$(get --no-run)"
assert_rc $? 1 && assert_contains "$out" "introuvable" && [[ ! -e "$MENTAZIA_DIR" ]] &&
	out="$(get --no-run --allow-unsigned)" && assert_contains "$out" "SIGNATURE NON VÉRIFIÉE" && pass

test_case "cosign absent et non téléchargeable : refus, sauf --allow-unsigned"
make_release
unset MENTAZIA_COSIGN
out="$(get --no-run)"
assert_rc $? 1 && assert_contains "$out" "cosign indisponible" && [[ ! -e "$MENTAZIA_DIR" ]] &&
	out="$(get --no-run --require-signature)"; assert_rc $? 1 && pass

test_case "cosign téléchargé : refusé s'il ne correspond pas à la somme épinglée"
make_release
unset MENTAZIA_COSIGN
printf '#!/bin/sh\nexit 0\n' >"$SANDBOX/release/cosign-linux-amd64"
out="$(MENTAZIA_ARCH=x86_64 get --no-run)"
assert_rc $? 1 && assert_contains "$out" "somme de contrôle attendue" && [[ ! -e "$MENTAZIA_DIR" ]] && pass

test_case "get.sh et deploy/lib/release.sh épinglent le même cosign"
version_of() { grep -oE 'COSIGN_VERSION[^v]*v[0-9]+\.[0-9]+\.[0-9]+' "$1" | grep -oE 'v[0-9.]+$' | head -n 1; }
sums_of() { grep -oE '\b[0-9a-f]{64}\b' "$1" | sort | paste -sd' ' -; }
assert_eq "$(version_of "$REPO_DIR/deploy/get.sh")" "$(version_of "$REPO_DIR/deploy/lib/release.sh")" "version de cosign" &&
	assert_eq "$(sums_of "$REPO_DIR/deploy/get.sh")" "$(sums_of "$REPO_DIR/deploy/lib/release.sh")" "sommes de cosign" && pass

test_case "installation existante : refus sans --update"
make_release
mkdir -p "$MENTAZIA_DIR" && printf 'DOMAIN=x\nMENTAZIA_VERSION=1.2.3\n' >"$MENTAZIA_DIR/.env"
out="$(get --no-run)"
assert_rc $? 1 && assert_contains "$out" "déjà installé" && pass

test_case "installation inachevée (pas de version en service) : reprise, .env conservé"
make_release
mkdir -p "$MENTAZIA_DIR/deploy" && echo old >"$MENTAZIA_DIR/deploy/mentazia.sh" && echo "DOMAIN=keep" >"$MENTAZIA_DIR/.env"
out="$(get --yes)"
rc=$?
assert_rc "$rc" 0 && assert_contains "$out" "inachevée" && assert_contains "$out" "installed install --version 1.2.3 --yes" &&
	assert_eq "$(cat "$MENTAZIA_DIR/.env")" "DOMAIN=keep" ".env" && pass

test_case "clone git sans version en service : jamais écrasé par l'archive"
make_release
mkdir -p "$MENTAZIA_DIR/.git" "$MENTAZIA_DIR/deploy" && echo mine >"$MENTAZIA_DIR/deploy/mentazia.sh"
out="$(get --no-run)"
assert_rc $? 1 && assert_contains "$out" "déjà installé" && assert_eq "$(cat "$MENTAZIA_DIR/deploy/mentazia.sh")" mine "mentazia.sh" && pass

test_case "dépôt des versions mémorisé à côté de VERSION"
make_release
out="$(get --no-run)"
assert_rc $? 0 && assert_eq "$(cat "$MENTAZIA_DIR/RELEASE_REPO" 2>/dev/null)" owner/mentazia "RELEASE_REPO" && pass

test_case "--update : fichiers remplacés, .env conservé, anciens fichiers archivés"
make_release v1.2.3
get --no-run >/dev/null
echo "DOMAIN=keep" >"$MENTAZIA_DIR/.env"
make_release v1.3.0
out="$(get --no-run --update --version v1.3.0)"
assert_rc $? 0 && assert_eq "$(cat "$MENTAZIA_DIR/VERSION")" 1.3.0 "VERSION" &&
	assert_eq "$(cat "$MENTAZIA_DIR/.env")" "DOMAIN=keep" ".env" && [[ -f "$MENTAZIA_DIR/.bundles/1.2.3.tar.gz" ]] && pass

test_case "--update sans --repo : dépôt lu dans le .env installé (archive sans git ni nom de dépôt)"
make_release v1.2.3
get --no-run >/dev/null
printf "DOMAIN=keep\nMENTAZIA_RELEASE_REPO='owner/mentazia'\n" >"$MENTAZIA_DIR/.env"
make_release v1.3.0
out="$(bash "$REPO_DIR/deploy/get.sh" --update --no-run --version 1.3.0 </dev/null 2>&1)"
assert_contains "$out" "depuis owner/mentazia" && assert_eq "$(cat "$MENTAZIA_DIR/VERSION")" 1.3.0 "VERSION" && pass

test_case "lancement : install reçoit la version et le dépôt"
make_release
out="$(get --yes)"
assert_contains "$out" "installed install --version 1.2.3 --yes" && pass

test_case "sans root : refus"
make_release
out="$(MENTAZIA_TEST_EUID=1000 get --no-run)"
assert_rc $? 1 && assert_contains "$out" "root" && pass

test_case "système non pris en charge : refus, sauf --force"
make_release
printf 'ID=fedora\nVERSION_ID="40"\nPRETTY_NAME="Fedora 40"\n' >"$SANDBOX/os-release"
out="$(get --no-run)"
assert_rc $? 1 && assert_contains "$out" "non pris en charge" && out="$(get --no-run --force)" && pass

test_case "archive avec chemin dangereux (..) : refus"
make_release
mkdir -p "$SANDBOX/evil/x"
echo bad >"$SANDBOX/evil/x/f"
tar -czf "$SANDBOX/release/mentazia-v1.2.3.tar.gz" -C "$SANDBOX/evil" --transform 's,^x,../../etc,' x
(cd "$SANDBOX/release" && sha256sum mentazia-v1.2.3.tar.gz >checksums.txt)
out="$(get --no-run)"
assert_rc $? 1 && assert_contains "$out" "chemins dangereux" && pass

finish
