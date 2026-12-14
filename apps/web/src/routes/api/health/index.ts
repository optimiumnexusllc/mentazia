import { createFileRoute } from "@tanstack/react-router";
import { db, pool } from "@workspace/lib/db/db";
import { readMaintenance } from "@workspace/lib/maintenance/store";
import { sql } from "drizzle-orm";
import { collectInstanceFacts, detailedHealthResponse, hasHealthDetailsAccess } from "@/lib/health-details";
import { readinessResponse } from "@/lib/readiness";

const ping = () => db.execute(sql`select 1`);

export const Route = createFileRoute("/api/health/")({
	server: {
		handlers: {
			GET: ({ request }) =>
				hasHealthDetailsAccess(request)
					? detailedHealthResponse({
							ping,
							facts: () => collectInstanceFacts((text) => pool.query(text), readMaintenance),
							version: __APP_VERSION__,
						})
					: readinessResponse(ping),
		},
	},
});
