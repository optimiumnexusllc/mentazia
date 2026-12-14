CREATE TABLE "public_tool_counters" (
	"key" text NOT NULL,
	"window_start" timestamp with time zone NOT NULL,
	"count" integer DEFAULT 0 NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "public_tool_counters_key_window_start_pk" PRIMARY KEY("key","window_start")
);
--> statement-breakpoint
ALTER TABLE "public_tool_counters" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE INDEX "public_tool_counters_expires_idx" ON "public_tool_counters" USING btree ("expires_at");