CREATE TABLE "revenue_channel_daily" (
	"brand_id" text NOT NULL,
	"day" date NOT NULL,
	"channel" text NOT NULL,
	"currency" text NOT NULL,
	"revenue" double precision DEFAULT 0 NOT NULL,
	"sessions" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "revenue_channel_daily_pk" PRIMARY KEY("brand_id","day","channel")
);
--> statement-breakpoint
ALTER TABLE "revenue_channel_daily" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "revenue_costs" (
	"brand_id" text NOT NULL,
	"month" text NOT NULL,
	"currency" text NOT NULL,
	"subscription" double precision DEFAULT 0 NOT NULL,
	"services" double precision DEFAULT 0 NOT NULL,
	"content" double precision DEFAULT 0 NOT NULL,
	CONSTRAINT "revenue_costs_pk" PRIMARY KEY("brand_id","month")
);
--> statement-breakpoint
ALTER TABLE "revenue_costs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "revenue_fx_manual" (
	"brand_id" text NOT NULL,
	"day" date NOT NULL,
	"base" text NOT NULL,
	"quote" text NOT NULL,
	"rate" double precision NOT NULL,
	CONSTRAINT "revenue_fx_manual_pk" PRIMARY KEY("brand_id","day","base","quote")
);
--> statement-breakpoint
ALTER TABLE "revenue_fx_manual" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "revenue_fx_rates" (
	"day" date NOT NULL,
	"currency" text NOT NULL,
	"per_eur" double precision NOT NULL,
	"source" text NOT NULL,
	CONSTRAINT "revenue_fx_rates_pk" PRIMARY KEY("day","currency","source")
);
--> statement-breakpoint
ALTER TABLE "revenue_fx_rates" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "revenue_orders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"brand_id" text NOT NULL,
	"source" text NOT NULL,
	"order_key" text NOT NULL,
	"match_keys" text[] DEFAULT '{}' NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	"currency" text NOT NULL,
	"amount" double precision NOT NULL,
	"status" text NOT NULL,
	"last_assistant" text,
	"first_assistant" text,
	"landing_path" text,
	"evidence" text,
	"source_updated_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "revenue_orders" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "revenue_refunds" (
	"brand_id" text NOT NULL,
	"source" text NOT NULL,
	"order_key" text NOT NULL,
	"refund_key" text NOT NULL,
	"amount" double precision NOT NULL,
	"currency" text,
	"occurred_at" timestamp with time zone NOT NULL,
	CONSTRAINT "revenue_refunds_pk" PRIMARY KEY("brand_id","source","order_key","refund_key")
);
--> statement-breakpoint
ALTER TABLE "revenue_refunds" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "revenue_settings" (
	"brand_id" text PRIMARY KEY NOT NULL,
	"webhook_token" text NOT NULL,
	"shopify_secret" text,
	"shopify_secret_hint" text,
	"shopify_shop" text,
	"shopify_last_at" timestamp with time zone,
	"shopify_error" text,
	"woo_last_at" timestamp with time zone,
	"ga4_last_at" timestamp with time zone,
	"ga4_status" text,
	"ga4_error" text,
	"ga4_currency" text,
	"reporting_currency" text DEFAULT 'EUR' NOT NULL,
	"gross_margin_pct" double precision,
	"report_recipients" text[] DEFAULT '{}' NOT NULL,
	"report_locale" text DEFAULT 'fr' NOT NULL,
	"report_last_month" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "revenue_settings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "revenue_channel_daily" ADD CONSTRAINT "revenue_channel_daily_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "revenue_costs" ADD CONSTRAINT "revenue_costs_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "revenue_fx_manual" ADD CONSTRAINT "revenue_fx_manual_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "revenue_orders" ADD CONSTRAINT "revenue_orders_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "revenue_refunds" ADD CONSTRAINT "revenue_refunds_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "revenue_settings" ADD CONSTRAINT "revenue_settings_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "revenue_orders_key_idx" ON "revenue_orders" USING btree ("brand_id","source","order_key");--> statement-breakpoint
CREATE INDEX "revenue_orders_brand_time_idx" ON "revenue_orders" USING btree ("brand_id","occurred_at");--> statement-breakpoint
CREATE UNIQUE INDEX "revenue_settings_webhook_token_idx" ON "revenue_settings" USING btree ("webhook_token");