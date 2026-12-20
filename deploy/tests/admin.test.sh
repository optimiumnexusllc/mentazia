#!/usr/bin/env bash
# Administrator accounts against a real PostgreSQL holding the whole schema (every Drizzle migration),
# in a throwaway database mentazia_admin_test dropped at the end:
#   - packages/deployment/scripts/create-admin.ts (tsx): creates the account, promotes a confirmed one,
#     never one whose address was not confirmed;
#   - « mentazia.sh admin » and « admin-invite » refuse the same unconfirmed account.
#   PGPASSWORD=postgres bash deploy/tests/admin.test.sh
# Skipped (exit 0) without a local PostgreSQL (localhost, postgres/postgres) or the workspace's tsx.
# shellcheck disable=SC2329 # cleanup runs from the EXIT trap
# shellcheck source=/dev/null
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

DB=mentazia_admin_test
export PGPASSWORD="${PGPASSWORD:-postgres}"
pg() { psql -h localhost -U postgres -v ON_ERROR_STOP=1 -tAq "$@"; }
if ! command -v psql >/dev/null || [[ "$(pg -d postgres -c 'SELECT 1' 2>/dev/null)" != 1 ]]; then
	echo "PostgreSQL local injoignable : test des comptes administrateur ignoré"
	exit 0
fi
if [[ ! -x "$REPO_DIR/node_modules/.bin/tsx" && ! -x "$REPO_DIR/packages/deployment/node_modules/.bin/tsx" ]]; then
	echo "dépendances du dépôt absentes (pnpm install) : test des comptes administrateur ignoré"
	exit 0
fi

cleanup() {
	pg -d postgres -c "DROP DATABASE IF EXISTS $DB WITH (FORCE)" >/dev/null 2>&1 || true
	teardown_sandbox
}
trap cleanup EXIT

migrations="$REPO_DIR/packages/lib/src/db/migrations"
pg -d postgres -c "DROP DATABASE IF EXISTS $DB WITH (FORCE)" >/dev/null
pg -d postgres -c "CREATE DATABASE $DB" >/dev/null
pg -d "$DB" -c "CREATE SCHEMA drizzle; CREATE TABLE drizzle.__drizzle_migrations (id serial PRIMARY KEY, hash text NOT NULL, created_at bigint)" >/dev/null
while read -r tag; do
	psql -h localhost -U postgres -d "$DB" -q -v ON_ERROR_STOP=1 -f "$migrations/$tag.sql" >/dev/null 2>&1 || {
		echo "migration $tag en échec"
		exit 1
	}
done < <(python3 -c 'import json, sys
for e in json.load(open(sys.argv[1]))["entries"]: print(e["tag"])' "$migrations/meta/_journal.json")

add_user() { pg -d "$DB" -c "INSERT INTO \"user\" (id, name, email, email_verified, created_at, updated_at) VALUES ('$1', '$1', '$2', $3, now(), now())" >/dev/null; }
role_of() { pg -d "$DB" -c "SELECT coalesce(role, '-') FROM \"user\" WHERE email = '$1'"; }

APP_ENV=(DATABASE_URL="postgres://postgres:$PGPASSWORD@localhost:5432/$DB" DEPLOYMENT_MODE=cloud APP_URL=https://app.example.test
	BETTER_AUTH_SECRET=0123456789abcdef0123456789abcdef STRIPE_SECRET_KEY=sk_test_placeholder STRIPE_WEBHOOK_SECRET=whsec_placeholder
	CLOUD_SIGNUP_ALLOWLIST=@example.test DISABLE_TELEMETRY=1)
# The environment the tools image sets itself (docker/Dockerfile, « tools » stage), as in the container.
while read -r var; do APP_ENV+=("$var"); done < <(awk '/^FROM .* AS tools/ { t = 1; next } /^FROM / { t = 0 }
	t && /^ENV / { sub(/^ENV /, ""); print }' "$REPO_DIR/docker/Dockerfile")
create_admin() {
	(cd "$REPO_DIR" && env -i PATH="$ORIGINAL_PATH" HOME="$HOME" "${APP_ENV[@]}" \
		pnpm --silent -C packages/deployment exec tsx scripts/create-admin.ts --email "$1" --delivery link 2>&1)
}

test_case "create-admin : compte créé administrateur s'il n'existe pas"
out="$(create_admin new@example.test)"
rc=$?
assert_rc "$rc" 0 && assert_contains "$out" "ACCOUNT=created" && assert_contains "$out" "RESET_URL=https://app.example.test/" && assert_eq "$(role_of new@example.test)" admin "rôle" && pass

test_case "create-admin : compte existant non confirmé (pré-enregistré par un tiers) jamais promu"
add_user squat squat@example.test false
out="$(create_admin squat@example.test)"
rc=$?
assert_rc "$rc" 3 && assert_contains "$out" "ACCOUNT=unverified" && assert_not_contains "$out" "RESET_URL" &&
	assert_eq "$(role_of squat@example.test)" - "rôle" && pass

test_case "create-admin : compte existant confirmé promu, lien de réinitialisation remis"
add_user owner owner@example.test true
out="$(create_admin owner@example.test)"
rc=$?
assert_rc "$rc" 0 && assert_contains "$out" "ACCOUNT=existing" && assert_contains "$out" "RESET_URL=" &&
	assert_eq "$(role_of owner@example.test)" admin "rôle" && pass

# mentazia.sh in a sandbox, with a docker double that sends psql and the tools container to the local
# test database and to this checkout.
setup_mentazia() {
	local doubles="$SANDBOX/doubles"
	mkdir -p "$doubles"
	cat >"$doubles/docker" <<EOF
#!/usr/bin/env bash
[[ "\$1" == compose ]] || exit 0
shift
while [[ "\$1" == --* || "\$1" == -f ]]; do shift 2; done
[[ "\$1" == --profile ]] && shift 2
case "\$1" in
exec)
	shift
	[[ "\$1" == -T ]] && shift
	[[ "\$1" == postgres ]] || exit 0
	shift
	args=()
	while ((\$#)); do
		case "\$1" in -U | -d) shift ;; *) args+=("\$1") ;; esac
		shift
	done
	exec psql -h localhost -U postgres -d $DB "\${args[@]:1}"
	;;
run)
	while [[ "\$1" != tools ]]; do shift; done
	shift
	cd "$REPO_DIR" && exec env -i PATH="$ORIGINAL_PATH" HOME="$HOME" ${APP_ENV[*]} "\$@"
	;;
esac
exit 0
EOF
	chmod +x "$doubles/docker"
	export PATH="$doubles:$PATH"
	write_env
	printf 'RESEND_API_KEY=re_placeholder\n' >>"$APP/.env"
}

test_case "mentazia.sh admin : compte non confirmé refusé, compte confirmé promu"
setup_mentazia
add_user squat2 squat2@example.test false
add_user owner2 owner2@example.test true
out="$(mentazia admin squat2@example.test 2>&1)"
rc=$?
out2="$(mentazia admin owner2@example.test 2>&1)"
rc2=$?
assert_rc "$rc" 1 && assert_contains "$out" "jamais été confirmée" && assert_eq "$(role_of squat2@example.test)" - "rôle du compte non confirmé" &&
	assert_rc "$rc2" 0 && assert_contains "$out2" "est administrateur" && assert_eq "$(role_of owner2@example.test)" admin "rôle du compte confirmé" && pass

test_case "mentazia.sh admin-invite : compte non confirmé refusé avec la marche à suivre"
setup_mentazia
add_user squat3 squat3@example.test false
out="$(mentazia admin-invite squat3@example.test 2>&1)"
rc=$?
assert_rc "$rc" 1 && assert_contains "$out" "PAS été rendu administrateur" && assert_contains "$out" "/auth/login" &&
	assert_eq "$(role_of squat3@example.test)" - "rôle" && pass

finish
