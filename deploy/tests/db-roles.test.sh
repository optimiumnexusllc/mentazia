#!/usr/bin/env bash
# Integration test of docker/db-roles.mjs against a real PostgreSQL, with the
# pg-boss version the worker uses. Needs an administrator connection:
#   MENTAZIA_TEST_PG_ADMIN_URL=postgres://postgres:postgres@localhost:5432/postgres bash deploy/tests/db-roles.test.sh
# Skipped (exit 0) when that server is unreachable. Creates and drops its own
# roles (mentazia_rt_owner, mentazia_rt_app) and databases (mentazia_rt_*_test).
# shellcheck disable=SC2317,SC2329 # helpers run through check/refuse
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
ADMIN_URL="${MENTAZIA_TEST_PG_ADMIN_URL:-postgres://postgres:postgres@localhost:5432/postgres}"
OWNER=mentazia_rt_owner
APP=mentazia_rt_app
OWNER_PW="owner-$RANDOM$RANDOM"
APP_PW="app-$RANDOM$RANDOM"
HOSTPART="${ADMIN_URL#*@}"
HOSTPART="${HOSTPART%%/*}"
FAILED=0

admin() { psql "$ADMIN_URL" -v ON_ERROR_STOP=1 -qtA "$@"; }
if ! command -v psql >/dev/null || ! admin -c 'select 1' >/dev/null 2>&1; then
	echo "PostgreSQL injoignable ($HOSTPART) : test des rôles ignoré"
	exit 0
fi

# The script must resolve "pg" and "pg-boss" from the worker's dependencies.
RUNDIR="$ROOT/apps/worker/.db-roles-test"
cleanup() {
	rm -rf "$RUNDIR"
	for db in mentazia_rt_existing_test mentazia_rt_fresh_test; do admin -c "DROP DATABASE IF EXISTS $db WITH (FORCE)" >/dev/null 2>&1 || true; done
	admin -c "DROP ROLE IF EXISTS $APP" -c "DROP ROLE IF EXISTS $OWNER" >/dev/null 2>&1 || true
}
trap cleanup EXIT
[[ -n "${DEBUG_DB_ROLES:-}" ]] && trap - EXIT
cleanup
mkdir -p "$RUNDIR"
cp "$ROOT/docker/db-roles.mjs" "$RUNDIR/db-roles.mjs"
cat >"$RUNDIR/boss.mjs" <<'EOF'
// node boss.mjs <url> <queue>: starts pg-boss, creates the queue (a partition), sends and fetches a job.
import { PgBoss } from "pg-boss";
const [url, queue] = process.argv.slice(2);
const boss = new PgBoss({ connectionString: url, schema: "pgboss", supervise: false, schedule: false });
boss.on("error", (e) => console.error(e));
await boss.start();
await boss.createQueue(queue);
const id = await boss.send(queue, { ok: true });
const [job] = await boss.fetch(queue);
if (!id || job?.id !== id) throw new Error("job not fetched");
await boss.complete(queue, job.id);
await boss.stop({ graceful: false });
console.log("boss ok");
EOF

owner_url() { printf 'postgres://%s:%s@%s/%s' "$OWNER" "$OWNER_PW" "$HOSTPART" "$1"; }
app_url() { printf 'postgres://%s:%s@%s/%s' "$APP" "$APP_PW" "$HOSTPART" "$1"; }
as_owner() { psql "$(owner_url "$1")" -v ON_ERROR_STOP=1 -qtA -c "$2"; }
as_app() { psql "$(app_url "$1")" -v ON_ERROR_STOP=1 -qtA -c "$2"; }
roles() { (cd "$RUNDIR" && DATABASE_URL="$(owner_url "$1")" MENTAZIA_DB_APP_ROLE=$APP MENTAZIA_DB_APP_PASSWORD="$APP_PW" node db-roles.mjs); }
boss() { (cd "$RUNDIR" && node boss.mjs "$1" "$2"); }
check() {
	local label="$1"
	shift
	if "$@" >/dev/null 2>&1; then echo "✔ $label"; else
		echo "✖ $label"
		FAILED=1
	fi
}
refuse() {
	local label="$1"
	shift
	if "$@" >/dev/null 2>&1; then
		echo "✖ $label"
		FAILED=1
	else echo "✔ $label"; fi
}

# The owner is a superuser, like POSTGRES_USER in the postgres image.
admin -c "CREATE ROLE $OWNER LOGIN SUPERUSER PASSWORD '$OWNER_PW'" >/dev/null
SCHEMA_SQL="CREATE TABLE brand (id serial PRIMARY KEY, name text); ALTER TABLE brand ENABLE ROW LEVEL SECURITY; INSERT INTO brand (name) VALUES ('a');"

echo "== Serveur existant : tables et pg-boss créés par le propriétaire"
admin -c "CREATE DATABASE mentazia_rt_existing_test OWNER $OWNER" >/dev/null
as_owner mentazia_rt_existing_test "$SCHEMA_SQL"
as_owner mentazia_rt_existing_test "CREATE SCHEMA drizzle; CREATE TABLE drizzle.__drizzle_migrations (id serial PRIMARY KEY, hash text NOT NULL, created_at bigint); INSERT INTO drizzle.__drizzle_migrations (hash, created_at) VALUES ('h', 1); CREATE TABLE drizzle.other (id int)"
check "pg-boss installé par le propriétaire" boss "$(owner_url mentazia_rt_existing_test)" before
check "db-roles.mjs" roles mentazia_rt_existing_test
check "db-roles.mjs relancé (idempotent)" roles mentazia_rt_existing_test
check "lecture malgré RLS" test "$(as_app mentazia_rt_existing_test 'SELECT count(*) FROM brand')" = 1
check "écriture et séquence" as_app mentazia_rt_existing_test "INSERT INTO brand (name) VALUES ('b'); UPDATE brand SET name = 'c'; DELETE FROM brand WHERE name = 'x'"
check "pg-boss avec le rôle applicatif (nouvelle file = nouvelle partition)" boss "$(app_url mentazia_rt_existing_test)" after
check "ancienne file toujours utilisable" boss "$(app_url mentazia_rt_existing_test)" before
# /admin/instance and the detailed /api/health read the migrations (apps/web/src/lib/health-details.ts).
check "lecture des migrations appliquées (drizzle)" test "$(as_app mentazia_rt_existing_test "SELECT count(*) FROM drizzle.__drizzle_migrations WHERE to_regclass('drizzle.__drizzle_migrations') IS NOT NULL")" = 1
refuse "pas d'écriture dans le journal des migrations" as_app mentazia_rt_existing_test "DELETE FROM drizzle.__drizzle_migrations"
refuse "rien d'autre dans le schéma drizzle" as_app mentazia_rt_existing_test "SELECT * FROM drizzle.other"
refuse "pas de COPY … TO PROGRAM" as_app mentazia_rt_existing_test "COPY (SELECT 1) TO PROGRAM 'id'"
refuse "pas de lecture de fichier serveur" as_app mentazia_rt_existing_test "SELECT pg_read_file('/etc/passwd')"
refuse "pas de CREATE TABLE dans public" as_app mentazia_rt_existing_test "CREATE TABLE evil (id int)"
refuse "pas de DROP TABLE" as_app mentazia_rt_existing_test "DROP TABLE brand"
refuse "pas de création de rôle" as_app mentazia_rt_existing_test "CREATE ROLE evil"
check "rôle sans superutilisateur ni CREATEDB/CREATEROLE" test "$(admin -c "SELECT rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication FROM pg_roles WHERE rolname = '$APP'")" = f
as_owner mentazia_rt_existing_test "CREATE TABLE later (id bigserial PRIMARY KEY, v text)"
check "privilèges par défaut sur une table créée plus tard" as_app mentazia_rt_existing_test "INSERT INTO later (v) VALUES ('x'); SELECT * FROM later"

echo "== Nouveau serveur : db-roles avant le premier démarrage de pg-boss"
admin -c "CREATE DATABASE mentazia_rt_fresh_test OWNER $OWNER" >/dev/null
as_owner mentazia_rt_fresh_test "$SCHEMA_SQL"
check "db-roles.mjs" roles mentazia_rt_fresh_test
check "pg-boss installé par le rôle applicatif" boss "$(app_url mentazia_rt_fresh_test)" first
check "relance après installation de pg-boss" roles mentazia_rt_fresh_test
refuse "CREATE sur la base repris une fois pg-boss installé" as_app mentazia_rt_fresh_test "CREATE SCHEMA evil"
check "pg-boss redémarre sans ce droit" boss "$(app_url mentazia_rt_fresh_test)" second
check "schéma pgboss possédé par le rôle applicatif" test "$(as_owner mentazia_rt_fresh_test "SELECT pg_get_userbyid(nspowner) FROM pg_namespace WHERE nspname = 'pgboss'")" = "$APP"

echo "== Sans mot de passe applicatif : rien ne change"
check "db-roles.mjs sans MENTAZIA_DB_APP_PASSWORD" bash -c "cd '$RUNDIR' && DATABASE_URL='$(owner_url mentazia_rt_fresh_test)' node db-roles.mjs"

exit "$FAILED"
