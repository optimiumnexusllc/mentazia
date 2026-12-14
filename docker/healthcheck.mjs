// Container health probe, used by the image HEALTHCHECK (no curl in the images).
//   node /app/healthcheck.mjs web     GET /api/health on the local server (checks the database too)
//   node /app/healthcheck.mjs worker  opens and closes one database connection
const mode = process.argv[2] ?? "web";
const timeoutMs = 4000;

async function web() {
	const port = process.env.PORT || "3000";
	const response = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(timeoutMs) });
	if (!response.ok) throw new Error(`HTTP ${response.status}`);
}

async function worker() {
	const { default: pg } = await import("pg");
	const client = new pg.Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: timeoutMs });
	await client.connect();
	try {
		await client.query("select 1");
	} finally {
		await client.end();
	}
}

try {
	await (mode === "worker" ? worker() : web());
	process.exit(0);
} catch (error) {
	console.error(`unhealthy: ${error instanceof Error ? error.message : String(error)}`);
	process.exit(1);
}
