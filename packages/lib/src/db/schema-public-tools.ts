/** Tables of the public site's free tools (audit, AI check, quote form). */

import { index, integer, pgTable, primaryKey, text, timestamp } from "drizzle-orm/pg-core";

/**
 * Rate-limit counters shared by every server instance: one row per key and fixed window
 * (a visitor's address, an e-mail, or a deployment-wide budget), deleted once expired.
 */
export const publicToolCounters = pgTable(
	"public_tool_counters",
	{
		key: text("key").notNull(),
		windowStart: timestamp("window_start", { withTimezone: true }).notNull(),
		count: integer("count").notNull().default(0),
		expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
	},
	(table) => [
		primaryKey({ columns: [table.key, table.windowStart] }),
		index("public_tool_counters_expires_idx").on(table.expiresAt),
	],
).enableRLS();
