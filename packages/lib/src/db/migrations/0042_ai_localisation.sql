ALTER TABLE "brands" ADD COLUMN "ai_country" text;--> statement-breakpoint
ALTER TABLE "brands" ADD COLUMN "ai_language" text;--> statement-breakpoint
ALTER TABLE "prompt_runs" ADD COLUMN "ai_country" text;--> statement-breakpoint
ALTER TABLE "prompt_runs" ADD COLUMN "ai_language" text;--> statement-breakpoint
ALTER TABLE "prompt_runs" ADD COLUMN "ai_localization" text;