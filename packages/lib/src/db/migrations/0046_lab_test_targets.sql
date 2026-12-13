ALTER TABLE "lab_tests" ADD COLUMN "targets" jsonb;--> statement-breakpoint
ALTER TABLE "lab_tests" ADD COLUMN "calls_made" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "lab_tests" ADD COLUMN "started_at" timestamp with time zone;