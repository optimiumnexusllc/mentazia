CREATE TABLE "two_factor" (
	"id" text PRIMARY KEY NOT NULL,
	"secret" text NOT NULL,
	"backup_codes" text NOT NULL,
	"user_id" text NOT NULL,
	"verified" boolean DEFAULT true,
	"failed_verification_count" integer DEFAULT 0,
	"locked_until" timestamp
);
--> statement-breakpoint
CREATE TABLE "api_key_owners" (
	"key_id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"created_by_user_id" text,
	"created_by_email" text,
	"needs_review" boolean DEFAULT false NOT NULL,
	"revoked_at" timestamp with time zone,
	"revoked_reason" text,
	"expiry_reminder_sent_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "api_key_owners" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "mfa_sessions" (
	"session_id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"verified_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "mfa_sessions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "security_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"action" text NOT NULL,
	"outcome" text DEFAULT 'success' NOT NULL,
	"actor_user_id" text,
	"actor_email" text,
	"impersonator_user_id" text,
	"organization_id" text,
	"target_type" text,
	"target_id" text,
	"target_label" text,
	"ip_address" text,
	"user_agent" text,
	"details" jsonb
);
--> statement-breakpoint
ALTER TABLE "security_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "sso_provider" ADD COLUMN "domain_verified" boolean;--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "two_factor_enabled" boolean DEFAULT false;--> statement-breakpoint
ALTER TABLE "two_factor" ADD CONSTRAINT "two_factor_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "api_key_owners" ADD CONSTRAINT "api_key_owners_key_id_apikey_id_fk" FOREIGN KEY ("key_id") REFERENCES "public"."apikey"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "api_key_owners" ADD CONSTRAINT "api_key_owners_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mfa_sessions" ADD CONSTRAINT "mfa_sessions_session_id_session_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."session"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "twoFactor_secret_idx" ON "two_factor" USING btree ("secret");--> statement-breakpoint
CREATE INDEX "twoFactor_userId_idx" ON "two_factor" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "api_key_owners_org_idx" ON "api_key_owners" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "api_key_owners_creator_idx" ON "api_key_owners" USING btree ("created_by_user_id");--> statement-breakpoint
CREATE INDEX "mfa_sessions_user_idx" ON "mfa_sessions" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "security_events_created_idx" ON "security_events" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "security_events_action_idx" ON "security_events" USING btree ("action","created_at");--> statement-breakpoint
CREATE INDEX "security_events_actor_idx" ON "security_events" USING btree ("actor_user_id","created_at");--> statement-breakpoint
CREATE INDEX "security_events_org_idx" ON "security_events" USING btree ("organization_id","created_at");--> statement-breakpoint
-- Keys issued before their issuer was recorded keep working; an admin is asked to review and replace them.
INSERT INTO "api_key_owners" ("key_id", "organization_id", "needs_review", "revoked_at", "revoked_reason")
SELECT "id", "reference_id", true,
	CASE WHEN "enabled" = false THEN now() END,
	CASE WHEN "enabled" = false THEN 'revoked' END
FROM "apikey"
ON CONFLICT ("key_id") DO NOTHING;--> statement-breakpoint
-- No key lives forever any more: a key issued without an expiry gets one a year from now, with a reminder beforehand.
UPDATE "apikey" SET "expires_at" = now() + interval '365 days' WHERE "expires_at" IS NULL AND "enabled" IS NOT false;
