ALTER TABLE "accuracy_errors" ADD COLUMN "seen_in" text[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
UPDATE "accuracy_errors" e SET "seen_in" = s."seen_in"
FROM (
	SELECT o."error_id", array_agg(DISTINCT r."prompt_id"::text || '|' || o."model") AS "seen_in"
	FROM "accuracy_error_occurrences" o
	JOIN "prompt_runs" r ON r."id" = o."run_id"
	GROUP BY o."error_id"
) s
WHERE s."error_id" = e."id";
