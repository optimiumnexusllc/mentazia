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
	export FAKE_RELEASE_DIR="$SANDBOX/release" FAKE_LATEST="$tag" MENTAZIA_DIR="$SANDBOX/opt/mentazia"
}

get() { bash "$REPO_DIR/deploy/get.sh" --repo owner/mentazia "$@" </dev/null 2>&1; }

test_case "version publiée : téléchargée, vérifiée, décompressée dans le dossier, droits protégés"
make_release
out="$(get --no-run)"
rc=$?
assert_rc "$rc" 0 && assert_contains "$out" "Somme de contrôle SHA-256 vérifiée" &&
	assert_eq "$(cat "$MENTAZIA_DIR/VERSION")" v1.2.3 "VERSION" && [[ -f "$MENTAZIA_DIR/deploy/mentazia.sh" ]] &&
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

test_case "signature cosign invalide : refus ; --require-signature sans cosign : refus"
make_release
echo '{}' >"$SANDBOX/release/checksums.txt.sigstore.json"
out="$(PATH="$TESTS_DIR/bin-cosign:$PATH" FAKE_COSIGN_RC=1 get --no-run)"
rc=$?
assert_rc "$rc" 1 && assert_contains "$out" "Signature cosign INVALIDE" && [[ ! -e "$MENTAZIA_DIR" ]] &&
	out="$(PATH="$TESTS_DIR/bin-cosign:$PATH" get --no-run)" && assert_contains "$out" "Signature cosign vérifiée" &&
	grep -q "certificate-identity https://github.com/owner/mentazia/.github/workflows/release.yml@refs/tags/v1.2.3" "$FAKE_LOG" &&
	rm -rf "$MENTAZIA_DIR" && out="$(get --no-run --require-signature)"; assert_rc $? 1 && pass

test_case "installation existante : refus sans --update"
make_release
mkdir -p "$MENTAZIA_DIR" && echo "DOMAIN=x" >"$MENTAZIA_DIR/.env"
out="$(get --no-run)"
assert_rc $? 1 && assert_contains "$out" "déjà installé" && pass

test_case "--update : fichiers remplacés, .env conservé, anciens fichiers archivés"
make_release v1.2.3
get --no-run >/dev/null
echo "DOMAIN=keep" >"$MENTAZIA_DIR/.env"
make_release v1.3.0
out="$(get --no-run --update --version v1.3.0)"
assert_rc $? 0 && assert_eq "$(cat "$MENTAZIA_DIR/VERSION")" v1.3.0 "VERSION" &&
	assert_eq "$(cat "$MENTAZIA_DIR/.env")" "DOMAIN=keep" ".env" && [[ -f "$MENTAZIA_DIR/.bundles/v1.2.3.tar.gz" ]] && pass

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
