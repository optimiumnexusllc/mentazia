// Run by the migrate image after drizzle-kit, as the database owner. Creates or
// updates the role the app connects with (web, worker, tools), so that an SQL
// injection never runs as a superuser (no COPY … TO PROGRAM, no file access):
//   - LOGIN, NOSUPERUSER, NOCREATEDB, NOCREATEROLE, NOREPLICATION;
//   - BYPASSRLS: every table has RLS enabled without policies, which only the
//     owner bypassed so far; this keeps the app's view of the data unchanged;
//   - SELECT, INSERT, UPDATE, DELETE on the tables of "public" and use of their
//     sequences, now and for the tables later migrations create (default privileges);
//   - owner of the "pgboss" schema: pg-boss creates its tables and one
//     partition per queue at run time;
//   - SELECT on drizzle.__drizzle_migrations (read by /admin/instance and the
//     detailed /api/health), nothing else in that schema.
// Idempotent: every run converges to that state (and applies a new password).
// Without MENTAZIA_DB_APP_PASSWORD it does nothing and the app keeps the owner role.
import pg from "pg";

const password = process.env.MENTAZIA_DB_APP_PASSWORD ?? "";
const role = process.env.MENTAZIA_DB_APP_ROLE || "mentazia_app";
const BOSS_SCHEMA = "pgboss";

if (!password) {
	console.log("db-roles: MENTAZIA_DB_APP_PASSWORD is not set, the app keeps connecting as the owner");
	process.exit(0);
}
if (!/^[a-z_][a-z0-9_]{0,62}$/.test(role)) {
	console.error("db-roles: invalid MENTAZIA_DB_APP_ROLE");
	process.exit(1);
}

const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
const ident = (name) => client.escapeIdentifier(name);
const R = ident(role);

async function ensureRole() {
	const { rowCount } = await client.query("SELECT 1 FROM pg_roles WHERE rolname = $1", [role]);
	if (!rowCount) await client.query(`CREATE ROLE ${R}`);
	await client.query(
		`ALTER ROLE ${R} WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION BYPASSRLS INHERIT PASSWORD ${client.escapeLiteral(password)}`,
	);
}

async function grantPublicSchema() {
	const { rows } = await client.query("SELECT current_database() AS db, current_user AS owner");
	const { db, owner } = rows[0];
	await client.query(`GRANT CONNECT, TEMPORARY ON DATABASE ${ident(db)} TO ${R}`);
	await client.query("REVOKE CREATE ON SCHEMA public FROM PUBLIC");
	await client.query(`GRANT USAGE ON SCHEMA public TO ${R}`);
	await client.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${R}`);
	await client.query(`GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA public TO ${R}`);
	await client.query(`GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO ${R}`);
	const forOwner = `ALTER DEFAULT PRIVILEGES FOR ROLE ${ident(owner)} IN SCHEMA public`;
	await client.query(`${forOwner} GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ${R}`);
	await client.query(`${forOwner} GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO ${R}`);
	await client.query(`${forOwner} GRANT EXECUTE ON FUNCTIONS TO ${R}`);
}

const MIGRATIONS_TABLE = "drizzle.__drizzle_migrations";

async function grantMigrationsRead() {
	const { rows } = await client.query("SELECT to_regclass($1) IS NOT NULL AS present", [MIGRATIONS_TABLE]);
	if (!rows[0].present) return;
	await client.query(`GRANT USAGE ON SCHEMA drizzle TO ${R}`);
	await client.query(`GRANT SELECT ON ${MIGRATIONS_TABLE} TO ${R}`);
}

// pg-boss runs `CREATE SCHEMA IF NOT EXISTS` until it is installed, which
// PostgreSQL only allows with CREATE on the database, even when the schema
// exists. The role gets that right only until pg-boss has installed itself
// (first worker start); the next run of this script takes it back. Passing
// createSchema: false to PgBoss in the app would remove the need altogether.
async function bossInstallWindow() {
	const { rows } = await client.query("SELECT current_database() AS db, to_regclass($1) IS NOT NULL AS installed", [
		`${BOSS_SCHEMA}.version`,
	]);
	const { db, installed } = rows[0];
	await client.query(`${installed ? "REVOKE" : "GRANT"} CREATE ON DATABASE ${ident(db)} ${installed ? "FROM" : "TO"} ${R}`);
}

// pg-boss's schema, created earlier by the app as the owner on existing servers,
// is handed over with everything in it; on a new server the role creates it.
async function handOverBossSchema() {
	const S = ident(BOSS_SCHEMA);
	const { rowCount } = await client.query("SELECT 1 FROM pg_namespace WHERE nspname = $1", [BOSS_SCHEMA]);
	if (!rowCount) {
		await client.query(`CREATE SCHEMA ${S} AUTHORIZATION ${R}`);
		return;
	}
	await client.query(`ALTER SCHEMA ${S} OWNER TO ${R}`);
	// Tables (partitions included), views, and sequences not owned by a column (those follow their table).
	const relations = await client.query(
		`SELECT c.relname, c.relkind FROM pg_class c
		 JOIN pg_namespace n ON n.oid = c.relnamespace
		 WHERE n.nspname = $1 AND c.relkind IN ('r', 'p', 'v', 'm', 'S')
		   AND pg_get_userbyid(c.relowner) <> $2
		   AND NOT (c.relkind = 'S' AND EXISTS (
		     SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_class'::regclass AND d.objid = c.oid AND d.deptype IN ('a', 'i')))`,
		[BOSS_SCHEMA, role],
	);
	for (const { relname, relkind } of relations.rows) {
		const kind = { S: "SEQUENCE", v: "VIEW", m: "MATERIALIZED VIEW" }[relkind] ?? "TABLE";
		await client.query(`ALTER ${kind} ${S}.${ident(relname)} OWNER TO ${R}`);
	}
	const routines = await client.query(
		`SELECT p.oid::regprocedure::text AS signature FROM pg_proc p
		 JOIN pg_namespace n ON n.oid = p.pronamespace
		 WHERE n.nspname = $1 AND pg_get_userbyid(p.proowner) <> $2`,
		[BOSS_SCHEMA, role],
	);
	for (const { signature } of routines.rows) {
		await client.query(`ALTER ROUTINE ${signature} OWNER TO ${R}`);
	}
	// Enums and domains; a table's row type follows its table.
	const types = await client.query(
		`SELECT t.typname FROM pg_type t
		 JOIN pg_namespace n ON n.oid = t.typnamespace
		 WHERE n.nspname = $1 AND t.typtype IN ('e', 'd') AND pg_get_userbyid(t.typowner) <> $2`,
		[BOSS_SCHEMA, role],
	);
	for (const { typname } of types.rows) {
		await client.query(`ALTER TYPE ${S}.${ident(typname)} OWNER TO ${R}`);
	}
}

try {
	await client.connect();
	await client.query("BEGIN");
	await client.query("SELECT pg_advisory_xact_lock(hashtext('mentazia-db-roles'))");
	await ensureRole();
	await grantPublicSchema();
	await grantMigrationsRead();
	await handOverBossSchema();
	await bossInstallWindow();
	await client.query("COMMIT");
	console.log(`db-roles: role ${role} ready (no superuser, data access only, owner of ${BOSS_SCHEMA})`);
} catch (error) {
	await client.query("ROLLBACK").catch(() => {});
	console.error(`db-roles: ${error instanceof Error ? error.message : String(error)}`);
	process.exitCode = 1;
} finally {
	await client.end().catch(() => {});
}
