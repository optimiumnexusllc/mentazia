CREATE TABLE "brand_connectors" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"brand_id" text NOT NULL,
	"platform" text NOT NULL,
	"auth" text DEFAULT 'token' NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"credentials_sealed" text NOT NULL,
	"credentials_hint" text NOT NULL,
	"access_expires_at" timestamp with time zone,
	"settings" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"capabilities" jsonb,
	"last_error" text,
	"checked_at" timestamp with time zone,
	"rotated_at" timestamp with time zone,
	"created_by_user_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "brand_connectors" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "connector_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"brand_id" text NOT NULL,
	"platform" text NOT NULL,
	"action" text NOT NULL,
	"outcome" text NOT NULL,
	"actor_user_id" text,
	"detail" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "connector_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "connector_oauth_states" (
	"state_hash" text PRIMARY KEY NOT NULL,
	"brand_id" text NOT NULL,
	"platform" text NOT NULL,
	"shop" text NOT NULL,
	"actor_user_id" text NOT NULL,
	"return_path" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "connector_oauth_states" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "brand_connectors" ADD CONSTRAINT "brand_connectors_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connector_events" ADD CONSTRAINT "connector_events_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connector_oauth_states" ADD CONSTRAINT "connector_oauth_states_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "brand_connectors_platform_idx" ON "brand_connectors" USING btree ("brand_id","platform");--> statement-breakpoint
CREATE INDEX "connector_events_brand_idx" ON "connector_events" USING btree ("brand_id","created_at");