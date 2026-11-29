CREATE TABLE "audit_leads" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" text NOT NULL,
	"url" text NOT NULL,
	"score" integer NOT NULL,
	"grade" text NOT NULL,
	"locale" text NOT NULL,
	"result" json NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "audit_leads_created_at_idx" ON "audit_leads" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "audit_leads_email_idx" ON "audit_leads" USING btree ("email");