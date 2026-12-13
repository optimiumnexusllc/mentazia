ALTER TABLE "revenue_settings" ADD COLUMN "previous_webhook_token" text;--> statement-breakpoint
ALTER TABLE "revenue_settings" ADD COLUMN "previous_token_until" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "prospect_audits" ADD COLUMN "deleted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "barometer_answers" ADD COLUMN "attempts" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
CREATE INDEX "revenue_settings_previous_token_idx" ON "revenue_settings" USING btree ("previous_webhook_token");--> statement-breakpoint
WITH ranked AS (
	SELECT "id",
		row_number() OVER (
			PARTITION BY "panel_id", "month", "provider", "model", "prompt"
			ORDER BY ("error" IS NULL AND "text" IS NOT NULL) DESC, "created_at" DESC
		) AS "rank",
		count(*) OVER (PARTITION BY "panel_id", "month", "provider", "model", "prompt") AS "total"
	FROM "barometer_answers"
)
UPDATE "barometer_answers" SET "attempts" = ranked."total"
FROM ranked WHERE ranked."id" = "barometer_answers"."id" AND ranked."rank" = 1 AND ranked."total" > 1;--> statement-breakpoint
DELETE FROM "barometer_answers" WHERE "id" IN (
	SELECT "id" FROM (
		SELECT "id",
			row_number() OVER (
				PARTITION BY "panel_id", "month", "provider", "model", "prompt"
				ORDER BY ("error" IS NULL AND "text" IS NOT NULL) DESC, "created_at" DESC
			) AS "rank"
		FROM "barometer_answers"
	) AS ranked WHERE ranked."rank" > 1
);--> statement-breakpoint
CREATE UNIQUE INDEX "barometer_answers_read_idx" ON "barometer_answers" USING btree ("panel_id","month","provider","model","prompt");