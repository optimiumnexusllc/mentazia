/// <reference types="vite/client" />

// Every var here must have an entry in packages/config/src/env-registry.ts
// (enforced by env-registry.test.ts).

interface ImportMetaEnv {
	// Branding (whitelabel only - local/demo use server-side defaults)
	readonly VITE_APP_NAME?: string;
	readonly VITE_APP_ICON?: string;
	readonly VITE_APP_URL?: string;
	readonly VITE_APP_PARENT_NAME?: string;
	readonly VITE_APP_PARENT_URL?: string;
	readonly VITE_OPTIMIZATION_URL_TEMPLATE?: string;
	readonly VITE_ONBOARDING_REDIRECT_URL_TEMPLATE?: string;
	readonly VITE_CHART_COLORS?: string;

	// Auth0 (whitelabel)
	readonly VITE_AUTH0_DOMAIN?: string;
	readonly VITE_AUTH0_CLIENT_ID?: string;

	readonly VITE_PLAUSIBLE_DOMAIN?: string;
	readonly VITE_CLARITY_PROJECT_ID?: string;
	readonly VITE_POSTHOG_KEY?: string;
	readonly VITE_TURNSTILE_SITE_KEY?: string;
	readonly VITE_SENTRY_DSN?: string;
	readonly VITE_CRISP_WEBSITE_ID?: string;
	readonly VITE_POSTHOG_HOST?: string;
	// Set by Vite `define` from the server's ENVIRONMENT and SENTRY_TRACES_SAMPLE_RATE.
	readonly VITE_SENTRY_ENVIRONMENT?: string;
	readonly VITE_SENTRY_TRACES_SAMPLE_RATE?: number;
}

interface ImportMeta {
	readonly env: ImportMetaEnv;
}

declare global {
	// Injected by Vite `define`.
	const __APP_VERSION__: string;
	namespace NodeJS {
		interface ProcessEnv {
			readonly DEPLOYMENT_MODE: string;
			readonly DATABASE_URL: string;
			readonly DATABASE_POOL_MAX?: string;
			readonly APP_URL?: string;
			readonly SCRAPE_TARGETS?: string;
			readonly OPENAI_API_KEY: string;
			readonly ANTHROPIC_API_KEY: string;
			readonly MISTRAL_API_KEY?: string;
			readonly OPENROUTER_API_KEY?: string;
			readonly SEARCHAPI_API_KEY?: string;
			readonly OLOSTEP_API_KEY?: string;
			readonly BRIGHTDATA_API_TOKEN?: string;
			readonly OXYLABS_USERNAME?: string;
			readonly OXYLABS_PASSWORD?: string;
			readonly CLORO_API_KEY?: string;
			readonly CLORO_CHATGPT_SHOPPING?: string;
			readonly TYPESAFE_API_KEY?: string;
			readonly REPROCESS_DAYS?: string;
			readonly JINA_API_KEY?: string;
			readonly TRUSTED_PROXY_HOPS?: string;
			readonly REVENUE_FX_SOURCE?: string;
			readonly LOOKER_STUDIO_CONNECTOR_ID?: string;
			readonly DEMAND_MONTHLY_BUDGET_USD?: string;
			readonly MONITOR_HEALTH_TOKEN?: string;
			readonly MENTAZIA_STATE_DIR?: string;
			readonly TRUST_CLOUDFLARE?: string;
			readonly ONBOARDING_LLM_TARGET?: string;
			readonly ELMO_ENCRYPTION_KEY?: string;
			readonly ELMO_ENCRYPTION_KEY_OLD?: string;
			readonly DATAFORSEO_LOGIN: string;
			readonly DATAFORSEO_PASSWORD: string;
			readonly BETTER_AUTH_SECRET?: string;
			readonly AUTH0_DOMAIN?: string;
			readonly AUTH0_AUDIENCE?: string;
			readonly AUTH0_SCOPE?: string;
			readonly AUTH0_MGMT_API_DOMAIN?: string;
			readonly AUTH0_CLIENT_ID?: string;
			readonly AUTH0_CLIENT_SECRET?: string;
			readonly ADMIN_AUTH0_SUB?: string;
			readonly ADMIN_API_KEYS?: string;
			readonly BETTER_AUTH_SECRET_PREVIOUS?: string;
			readonly ADMIN_TWO_FACTOR?: string;
			readonly SECURITY_EVENTS_RETENTION_DAYS?: string;
			readonly RETENTION_WEBHOOK_DAYS?: string;
			readonly RETENTION_USAGE_EVENTS_DAYS?: string;
			readonly RETENTION_LOG_DAYS?: string;
			readonly DEFAULT_BRAND_DOMAINS?: string;
			readonly CLOUD_SIGNUP_ALLOWLIST?: string;
			readonly ENVIRONMENT?: string;
			readonly SENTRY_DSN?: string;
			readonly SENTRY_ORG?: string;
			readonly SENTRY_PROJECT?: string;
			readonly SENTRY_AUTH_TOKEN?: string;
			readonly SENTRY_TRACES_SAMPLE_RATE?: string;
			readonly DISABLE_TELEMETRY?: string;
			readonly STRIPE_SECRET_KEY?: string;
			readonly STRIPE_WEBHOOK_SECRET?: string;
			readonly RESEND_API_KEY?: string;
			readonly GOOGLE_CLIENT_ID?: string;
			readonly GOOGLE_CLIENT_SECRET?: string;
			readonly SHOPIFY_API_KEY?: string;
			readonly SHOPIFY_API_SECRET?: string;
			readonly RESEND_FROM_EMAIL?: string;
			readonly LEGAL_PUBLICATION_DIRECTOR?: string;
			readonly LEGAL_POSTAL_ADDRESS?: string;
			readonly LEGAL_HOST_NAME?: string;
			readonly LEGAL_HOST_ADDRESS?: string;
			readonly LEGAL_HOST_PHONE?: string;
			readonly LEGAL_EU_REPRESENTATIVE?: string;
			readonly TURNSTILE_SECRET_KEY?: string;
			readonly APP_NAME?: string;
			readonly APP_ICON?: string;
			readonly APP_PARENT_NAME?: string;
			readonly APP_PARENT_URL?: string;
			readonly READ_ONLY?: string;
			readonly PUBLIC_SITE_URL?: string;
			readonly INDEXNOW_KEY?: string;
			readonly OPERATOR_ALERT_EMAIL?: string;
			readonly GEO_SERVICES_EMAIL?: string;
			readonly GOOGLE_SERVICE_ACCOUNT_JSON?: string;
			readonly PAGESPEED_API_KEY?: string;
			readonly BING_WEBMASTER_API_KEY?: string;
			readonly AI_CHECK_DAILY_LIMIT?: string;
			readonly PUBLIC_AUDIT_HOURLY_LIMIT?: string;
			readonly PUBLIC_AUDIT_DAILY_LIMIT?: string;
			readonly QUOTE_CONFIRMATION_DAILY_LIMIT?: string;
			readonly BAROMETER_ENABLED?: string;
			readonly BAROMETER_TARGETS?: string;
			readonly BAROMETER_MAX_CALLS_PER_MONTH?: string;
			readonly WEEKLY_DIGEST?: string;
			readonly CLIENT_REPORTS?: string;
			readonly INTEGRATION_CHECKS_DISABLED?: string;
			readonly BILLING_WATCH_DISABLED?: string;
			readonly BILLING_FAILED_BURST_HOURS?: string;
			readonly BILLING_FAILED_BURST_THRESHOLD?: string;
			readonly MENTAZIA_LAUNCH_DATE?: string;
			readonly PRESS_CONTACT_EMAIL?: string;
			readonly BRAND_SAME_AS?: string;
			readonly RUNS_PER_PROMPT?: string;
			readonly DEFAULT_DELAY_HOURS?: string;
			readonly BRIGHTDATA_SERP_ZONE?: string;
			readonly DEPLOYMENT_ID?: string;
			readonly SENTRY_RELEASE?: string;
		}
	}
}

export {};
