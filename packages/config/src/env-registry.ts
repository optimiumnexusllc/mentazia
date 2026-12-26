import type { DeploymentMode } from "./types";

/**
 * Every env var the apps read. env-registry.test.ts checks the code reads none
 * that is missing here, and keeps turbo.json `globalEnv` and apps/web/src/env.d.ts
 * in sync with it.
 */

/** Where an env var is consumed. Client vars are baked into the browser bundle by Vite. */
type EnvVarScope = "server" | "client";

export interface EnvVarSpec {
	/** `client` scope names must be VITE_-prefixed. */
	name: string;
	scope: EnvVarScope;
	/** "dynamic-scrape-targets": required only when SCRAPE_TARGETS references `provider`. */
	requiredBy: DeploymentMode[] | "dynamic-scrape-targets" | "optional";
	/** For requiredBy: "dynamic-scrape-targets". */
	provider?: string;
	/** Read only by apps/www: in turbo.json, but never in apps/web's env.d.ts or required by the product. */
	wwwOnly?: boolean;
	description: string;
}

const VALIDATED_MODES: DeploymentMode[] = ["local", "demo", "whitelabel", "cloud"];

export const ENV_REGISTRY: EnvVarSpec[] = [
	{
		name: "DATABASE_URL",
		scope: "server",
		requiredBy: VALIDATED_MODES,
		description: "PostgreSQL connection string.",
	},
	{
		name: "DATABASE_POOL_MAX",
		scope: "server",
		requiredBy: "optional",
		description:
			"Most PostgreSQL connections each web or worker process holds open. Defaults to 10, or 5 on Vercel, AWS Lambda, and Google Cloud Run, where every instance has its own pool.",
	},
	{
		name: "APP_URL",
		scope: "server",
		requiredBy: ["cloud"],
		description:
			"Public base URL of the web app. Required in cloud (used for auth, email links, and Stripe redirects); written by `elmo init` for local.",
	},
	{
		name: "BETTER_AUTH_SECRET",
		scope: "server",
		requiredBy: VALIDATED_MODES,
		description: "Session cookie encryption secret.",
	},
	{
		name: "BETTER_AUTH_SECRET_PREVIOUS",
		scope: "server",
		requiredBy: "optional",
		description:
			"Comma-separated secrets BETTER_AUTH_SECRET replaced, newest first: still decrypt stored secrets until `pnpm -C packages/lib run security reseal` has run.",
	},
	{
		name: "ADMIN_TWO_FACTOR",
		scope: "server",
		requiredBy: "optional",
		description: "required (default outside white-label) or off: whether instance admins need a second factor.",
	},
	{
		name: "SECURITY_EVENTS_RETENTION_DAYS",
		scope: "server",
		requiredBy: "optional",
		description: "Days the security log is kept (default 365, at least 30).",
	},
	{
		name: "RETENTION_WEBHOOK_DAYS",
		scope: "server",
		requiredBy: "optional",
		description: "Days finished organization webhook deliveries and their events are kept (default 90, at least 30).",
	},
	{
		name: "RETENTION_USAGE_EVENTS_DAYS",
		scope: "server",
		requiredBy: "optional",
		description: "Days metered AI calls (usage_events) are kept (default 400, at least 100).",
	},
	{
		name: "RETENTION_LOG_DAYS",
		scope: "server",
		requiredBy: "optional",
		description: "Days connector, apply and client report delivery logs are kept (default 365, at least 90).",
	},
	{
		name: "AUTH0_DOMAIN",
		scope: "server",
		requiredBy: ["whitelabel"],
		description: "Auth0 tenant domain, used for whitelabel SSO and logout redirects.",
	},
	{
		name: "AUTH0_CLIENT_ID",
		scope: "server",
		requiredBy: ["whitelabel"],
		description: "Auth0 client ID.",
	},
	{
		name: "AUTH0_CLIENT_SECRET",
		scope: "server",
		requiredBy: ["whitelabel"],
		description: "Auth0 client secret.",
	},
	{
		name: "AUTH0_AUDIENCE",
		scope: "server",
		requiredBy: "optional",
		description: "Auth0 API audience.",
	},
	{
		name: "AUTH0_SCOPE",
		scope: "server",
		requiredBy: "optional",
		description: "Auth0 OAuth scopes.",
	},
	{
		name: "AUTH0_MGMT_API_DOMAIN",
		scope: "server",
		requiredBy: ["whitelabel"],
		description: "Auth0 Management API domain as a bare hostname (e.g. tenant.us.auth0.com).",
	},
	{
		name: "UPSTASH_REDIS_REST_URL",
		scope: "server",
		requiredBy: "optional",
		wwwOnly: true,
		description: "Upstash Redis REST URL (www caching: status, GitHub stars/releases).",
	},
	{
		name: "UPSTASH_REDIS_REST_TOKEN",
		scope: "server",
		requiredBy: "optional",
		wwwOnly: true,
		description: "Upstash Redis REST token.",
	},
	{
		name: "UPSTASH_REDIS_ENDPOINT",
		scope: "server",
		requiredBy: "optional",
		wwwOnly: true,
		description: "Upstash Redis endpoint.",
	},
	{
		name: "DATAFORSEO_LOGIN",
		scope: "server",
		requiredBy: "dynamic-scrape-targets",
		provider: "dataforseo",
		description: "DataForSEO account login.",
	},
	{
		name: "DATAFORSEO_PASSWORD",
		scope: "server",
		requiredBy: "dynamic-scrape-targets",
		provider: "dataforseo",
		description: "DataForSEO account password.",
	},
	{
		name: "OPENAI_API_KEY",
		scope: "server",
		requiredBy: "dynamic-scrape-targets",
		provider: "openai-api",
		description: "OpenAI API key.",
	},
	{
		name: "ANTHROPIC_API_KEY",
		scope: "server",
		requiredBy: "dynamic-scrape-targets",
		provider: "anthropic-api",
		description: "Anthropic API key.",
	},
	{
		name: "MISTRAL_API_KEY",
		scope: "server",
		requiredBy: "dynamic-scrape-targets",
		provider: "mistral-api",
		description: "Mistral API key.",
	},
	{
		name: "SCRAPE_TARGETS",
		scope: "server",
		requiredBy: VALIDATED_MODES,
		description:
			"Comma-separated model:provider[:version][:online] entries. Example: chatgpt:olostep:online,google-ai-mode:olostep:online,gemini:olostep:online",
	},
	{
		name: "SEARCHAPI_API_KEY",
		scope: "server",
		requiredBy: "dynamic-scrape-targets",
		provider: "searchapi",
		description: "SearchApi.io API key.",
	},
	{
		name: "OLOSTEP_API_KEY",
		scope: "server",
		requiredBy: "dynamic-scrape-targets",
		provider: "olostep",
		description: "Olostep API key.",
	},
	{
		name: "BRIGHTDATA_API_TOKEN",
		scope: "server",
		requiredBy: "dynamic-scrape-targets",
		provider: "brightdata",
		description: "BrightData API token.",
	},
	{
		name: "OXYLABS_USERNAME",
		scope: "server",
		requiredBy: "dynamic-scrape-targets",
		provider: "oxylabs",
		description: "Oxylabs Web Scraper API username.",
	},
	{
		name: "OXYLABS_PASSWORD",
		scope: "server",
		requiredBy: "dynamic-scrape-targets",
		provider: "oxylabs",
		description: "Oxylabs Web Scraper API password.",
	},
	{
		name: "CLORO_API_KEY",
		scope: "server",
		requiredBy: "dynamic-scrape-targets",
		provider: "cloro",
		description: "Cloro API key.",
	},
	{
		name: "CLORO_CHATGPT_SHOPPING",
		scope: "server",
		requiredBy: "optional",
		description:
			"Set to 1 to ask Cloro for ChatGPT's shopping cards (a paid Cloro add-on), so the AI shopping page reads products with their prices and merchants instead of guessing them from the answer text.",
	},
	{
		name: "OPENROUTER_API_KEY",
		scope: "server",
		requiredBy: "dynamic-scrape-targets",
		provider: "openrouter",
		description:
			"OpenRouter API key. Without TYPESAFE_API_KEY, the worker also calls Jev through OpenRouter with it to judge mentions and sentiment.",
	},
	{
		name: "ONBOARDING_LLM_TARGET",
		scope: "server",
		requiredBy: "optional",
		description:
			"model:provider override for the LLM behind brand onboarding and the Opportunities report (e.g., 'claude:anthropic-api'). Defaults to the first configured provider in RESEARCH_PROVIDER_PREFERENCE.",
	},
	{
		name: "TYPESAFE_API_KEY",
		scope: "server",
		// The worker refuses to start without it or OPENROUTER_API_KEY; the web app never uses it.
		requiredBy: "optional",
		description:
			"API key for Jev (typesafe.ai), which judges which answers mention a brand or competitor, and the sentiment toward each. The worker needs this or OPENROUTER_API_KEY, and calls TypeSafe directly when both are set.",
	},
	{
		name: "REPROCESS_DAYS",
		scope: "server",
		requiredBy: "optional",
		description:
			"How far back the worker reprocesses history (re-extracting and re-judging answers) after the extractor, the judge, or a brand's names or competitors change, in days (default 90), or 'all'. Only enabled prompts of enabled brands are reprocessed.",
	},
	{
		name: "TRUSTED_PROXY_HOPS",
		scope: "server",
		requiredBy: "optional",
		description:
			"How many reverse proxies we run in front of the app (default 1, the bundled Caddy). The visitor's address used for rate limits is read that many entries from the right of X-Forwarded-For; entries further left are written by the client and ignored. 0 trusts no forwarding header.",
	},
	{
		name: "REVENUE_FX_SOURCE",
		scope: "server",
		requiredBy: "optional",
		description:
			"Set to ecb to fetch the European Central Bank's daily reference rates each night, so AI revenue in USD, GBP, CHF… can be converted to a brand's reporting currency. Without it, only the fixed euro parities (CFA francs, KMF, CVE) and rates a brand enters are used, and other currencies stay apart.",
	},
	{
		name: "TRUST_CLOUDFLARE",
		scope: "server",
		requiredBy: "optional",
		description:
			"Set to 1 only when the app is reachable solely through Cloudflare: the visitor's address is then read from CF-Connecting-IP. Otherwise anyone can set that header.",
	},
	{
		name: "JINA_API_KEY",
		scope: "server",
		requiredBy: "optional",
		description:
			"Optional Jina Reader API key for website-excerpt fetching. When set, requests are authenticated (tracked by key, not IP), which raises the rate limit and avoids the anonymous 'bad network reputation' 401 block.",
	},
	{
		name: "ELMO_ENCRYPTION_KEY",
		scope: "server",
		// Local only: the CLI generates it on init and backfills it on upgrade. The
		// hosted modes store no credentials of their own.
		requiredBy: ["local"],
		description:
			"Base64-encoded 32-byte key used to encrypt provider credentials stored in the database. Generate one with: openssl rand -base64 32",
	},
	{
		name: "ELMO_ENCRYPTION_KEY_OLD",
		scope: "server",
		requiredBy: "optional",
		description:
			"Previous ELMO_ENCRYPTION_KEY values, comma-separated, kept readable while rotating. Set only during a rotation.",
	},
	{
		name: "DEPLOYMENT_MODE",
		scope: "server",
		requiredBy: VALIDATED_MODES,
		description: "Deployment mode: local, demo, whitelabel, or cloud.",
	},
	{
		name: "ADMIN_AUTH0_SUB",
		scope: "server",
		requiredBy: "optional",
		description: "Auth0 subject claim granted admin access.",
	},
	{
		name: "ADMIN_API_KEYS",
		scope: "server",
		requiredBy: "optional",
		description:
			"Comma-separated bearer tokens accepted by the admin API, each at least 32 characters; `read:<key>` reads only. Every use is logged.",
	},
	{
		name: "DEFAULT_BRAND_DOMAINS",
		scope: "server",
		requiredBy: "optional",
		description: "Comma-separated domains added as default brands.",
	},
	{
		name: "CLOUD_SIGNUP_ALLOWLIST",
		scope: "server",
		requiredBy: "optional",
		description:
			"Comma-separated allowlist gating cloud self-serve signup. Entries are exact emails or '@domain' suffixes; '*' opens it to everyone. Empty denies all signups (cloud fails closed).",
	},
	{
		name: "ENVIRONMENT",
		scope: "server",
		requiredBy: "optional",
		description:
			"Environment name reported to Sentry (e.g. production). Defaults to NODE_ENV. The web app also reads it at build time for the browser.",
	},
	{
		name: "VITE_APP_NAME",
		scope: "client",
		requiredBy: ["whitelabel"],
		description: "Application display name (e.g., 'Acme AI Search').",
	},
	{
		name: "VITE_APP_ICON",
		scope: "client",
		requiredBy: ["whitelabel"],
		description: "Application icon URL (must be an external URL, e.g., 'https://cdn.example.com/icon.png').",
	},
	{
		name: "VITE_APP_URL",
		scope: "client",
		requiredBy: ["whitelabel"],
		description: "Application URL (e.g., 'https://ai.example.com/').",
	},
	{
		name: "VITE_APP_PARENT_NAME",
		scope: "client",
		requiredBy: "optional",
		description:
			"Parent application name (e.g., 'Acme'). The nav links back to the parent app only when this and VITE_APP_PARENT_URL are both set.",
	},
	{
		name: "VITE_APP_PARENT_URL",
		scope: "client",
		requiredBy: "optional",
		description: "Parent application URL (e.g., 'https://app.example.com/').",
	},
	{
		name: "VITE_OPTIMIZATION_URL_TEMPLATE",
		scope: "client",
		requiredBy: ["whitelabel"],
		description:
			"URL template for optimization with placeholders {brandId}, {prompt}, {webQuery} (e.g., 'https://app.example.com/optimize?org_id={brandId}&prompt={prompt}&web_query={webQuery}').",
	},
	{
		name: "VITE_PLAUSIBLE_DOMAIN",
		scope: "client",
		requiredBy: "optional",
		description: "Plausible analytics domain.",
	},
	{
		name: "VITE_CLARITY_PROJECT_ID",
		scope: "client",
		requiredBy: "optional",
		description: "Microsoft Clarity project ID.",
	},
	{
		name: "VITE_ONBOARDING_REDIRECT_URL_TEMPLATE",
		scope: "client",
		requiredBy: "optional",
		description:
			"Redirect URL template (with {brandId} placeholder) for sending users back to the parent app after onboarding.",
	},
	{
		name: "VITE_AUTH0_DOMAIN",
		scope: "client",
		requiredBy: "optional",
		description: "Auth0 domain exposed to the client.",
	},
	{
		name: "VITE_AUTH0_CLIENT_ID",
		scope: "client",
		requiredBy: "optional",
		description: "Auth0 client ID exposed to the client.",
	},
	{
		name: "BLOB_READ_WRITE_TOKEN",
		scope: "server",
		requiredBy: "optional",
		wwwOnly: true,
		description: "Vercel Blob token (www competitor screenshots).",
	},
	{
		name: "SENTRY_DSN",
		scope: "server",
		requiredBy: "optional",
		description: "Sentry DSN for server-side error reporting.",
	},
	{
		name: "SENTRY_TRACES_SAMPLE_RATE",
		scope: "server",
		requiredBy: "optional",
		description:
			"Scales how much is traced in Sentry, from 0 to 1 (default 1). The web app traces this share of requests; the worker multiplies its per-queue rates by it. The web app also reads it at build time for the browser.",
	},
	{
		name: "SENTRY_ORG",
		scope: "server",
		requiredBy: "optional",
		description: "Sentry org slug for sourcemap upload at build time.",
	},
	{
		name: "SENTRY_PROJECT",
		scope: "server",
		requiredBy: "optional",
		description: "Sentry project slug for sourcemap upload at build time.",
	},
	{
		name: "SENTRY_AUTH_TOKEN",
		scope: "server",
		requiredBy: "optional",
		description: "Sentry auth token for sourcemap upload at build time.",
	},
	{
		name: "VITE_SENTRY_DSN",
		scope: "client",
		requiredBy: "optional",
		description: "Sentry DSN for browser error reporting.",
	},
	{
		name: "VITE_POSTHOG_KEY",
		scope: "client",
		requiredBy: "optional",
		description: "PostHog project API key for the web app and the worker; without it no usage events are sent.",
	},
	{
		name: "VITE_CHART_COLORS",
		scope: "client",
		requiredBy: "optional",
		description: "Comma-separated chart color palette override.",
	},
	{
		name: "DISABLE_TELEMETRY",
		scope: "server",
		requiredBy: "optional",
		description: "Set to any value to disable telemetry.",
	},
	// Required so a cloud deployment fails startup validation without its Stripe
	// and Resend credentials.
	{
		name: "STRIPE_SECRET_KEY",
		scope: "server",
		requiredBy: ["cloud"],
		description: "Stripe server key for subscription billing; a restricted key (rk_...) is recommended.",
	},
	// The webhook created from /admin/billing stores its own secret (sealed) and is tried first.
	{
		name: "STRIPE_WEBHOOK_SECRET",
		scope: "server",
		requiredBy: "optional",
		description:
			"Signing secret (whsec_...) of a Stripe webhook created by hand; the one created from /admin/billing takes priority.",
	},
	{
		name: "RESEND_API_KEY",
		scope: "server",
		requiredBy: ["cloud"],
		description: "Resend API key for transactional email.",
	},
	{
		name: "GOOGLE_CLIENT_ID",
		scope: "server",
		requiredBy: ["cloud"],
		description: "Google OAuth client ID for cloud social sign-in.",
	},
	{
		name: "GOOGLE_CLIENT_SECRET",
		scope: "server",
		requiredBy: ["cloud"],
		description: "Google OAuth client secret.",
	},
	{
		name: "SHOPIFY_API_KEY",
		scope: "server",
		requiredBy: "optional",
		description:
			"Client ID of Mentazia's public Shopify app, for the one-click store connection (OAuth). Without it, stores connect with their own app's credentials.",
	},
	{
		name: "SHOPIFY_API_SECRET",
		scope: "server",
		requiredBy: "optional",
		description: "Client secret of Mentazia's public Shopify app: signs and verifies the OAuth callback (HMAC).",
	},
	{
		name: "RESEND_FROM_EMAIL",
		scope: "server",
		requiredBy: ["cloud"],
		description:
			"Sender address for transactional email, in the form: Mentazia <notifications@updates.example.com>. The domain must be verified in Resend.",
	},
	{
		name: "LOOKER_STUDIO_CONNECTOR_ID",
		scope: "server",
		requiredBy: "optional",
		description:
			"Deployment ID of the published Mentazia Looker Studio connector (integrations/looker-studio). When set, the Looker Studio settings page links straight to it.",
	},
	{
		name: "LEGAL_PUBLICATION_DIRECTOR",
		scope: "server",
		requiredBy: "optional",
		description: "Publication director named in the legal notice (French LCEN). Shown only when set.",
	},
	{
		name: "LEGAL_POSTAL_ADDRESS",
		scope: "server",
		requiredBy: "optional",
		description:
			"The publisher's postal address for the legal notice, when it differs from the registered address. Shown only when set.",
	},
	{
		name: "LEGAL_HOST_NAME",
		scope: "server",
		requiredBy: "optional",
		description:
			"Name of the company hosting the server, for the legal notice and the subprocessors page. Shown only when set.",
	},
	{
		name: "LEGAL_HOST_ADDRESS",
		scope: "server",
		requiredBy: "optional",
		description: "Postal address of the hosting company, for the legal notice. Shown only when set.",
	},
	{
		name: "LEGAL_HOST_PHONE",
		scope: "server",
		requiredBy: "optional",
		description: "Phone number of the hosting company, for the legal notice. Shown only when set.",
	},
	{
		name: "LEGAL_EU_REPRESENTATIVE",
		scope: "server",
		requiredBy: "optional",
		description:
			"Name and contact of the GDPR Article 27 representative in the EU, shown in the legal notice and the privacy policy when set.",
	},
	{
		name: "TURNSTILE_SECRET_KEY",
		scope: "server",
		requiredBy: "optional",
		description:
			"Cloudflare Turnstile secret key. In cloud mode, email sign-up, sign-in, password reset, and verification resend require a Turnstile token; in every mode, with VITE_TURNSTILE_SITE_KEY, so do the public site's free audit, AI check, and quote forms.",
	},
	{
		name: "VITE_TURNSTILE_SITE_KEY",
		scope: "client",
		requiredBy: "optional",
		description:
			"Cloudflare Turnstile site key for the widget on the email auth forms (cloud only) and on the public site's forms.",
	},
	{
		name: "DEMAND_MONTHLY_BUDGET_USD",
		scope: "server",
		requiredBy: "optional",
		description:
			"DataForSEO spend allowed per brand and month for the AI demand page when no plan applies (self-hosted). Default 5; 0 turns paid calls off.",
	},
	{
		name: "MONITOR_HEALTH_TOKEN",
		scope: "server",
		requiredBy: "optional",
		description:
			"Bearer token that unlocks the detailed /api/health answer (version, migrations, worker, maintenance, missing settings) for the server's own monitoring. Written by `mentazia.sh monitor install`; without it /api/health only ever says ok or unavailable.",
	},
	{
		name: "MENTAZIA_STATE_DIR",
		scope: "server",
		requiredBy: "optional",
		description:
			"Directory holding the host's state.json and go-live reports, mounted read-only into the web container, read by /admin/instance. Default /var/lib/mentazia.",
	},
	{
		name: "APP_NAME",
		scope: "server",
		requiredBy: "optional",
		description: "Product name shown in local and demo mode (whitelabel uses VITE_APP_NAME). Defaults to Mentazia.",
	},
	{
		name: "APP_ICON",
		scope: "server",
		requiredBy: "optional",
		description: "Product icon URL in local and demo mode.",
	},
	{
		name: "APP_PARENT_NAME",
		scope: "server",
		requiredBy: "optional",
		description: "Name of the parent site linked from the app in local and demo mode.",
	},
	{
		name: "APP_PARENT_URL",
		scope: "server",
		requiredBy: "optional",
		description: "URL of the parent site linked from the app in local and demo mode.",
	},
	{
		name: "READ_ONLY",
		scope: "server",
		requiredBy: "optional",
		description: "true turns a local deployment into the read-only demo mode.",
	},
	{
		name: "PUBLIC_SITE_URL",
		scope: "server",
		requiredBy: "optional",
		description:
			"Public site's base URL when it is served on its own host (www), apart from the app; canonical tags, hreflang and the sitemap name it.",
	},
	{
		name: "INDEXNOW_KEY",
		scope: "server",
		requiredBy: "optional",
		description:
			"The instance's own IndexNow key, served at /{key}.txt so Bing accepts the pages `mentazia.sh indexnow` submits. Generated by mentazia.sh.",
	},
	{
		name: "OPERATOR_ALERT_EMAIL",
		scope: "server",
		requiredBy: "optional",
		description:
			"Comma-separated addresses for operator alerts (daily integration checks, billing failures). Defaults to every instance administrator.",
	},
	{
		name: "GEO_SERVICES_EMAIL",
		scope: "server",
		requiredBy: "optional",
		description:
			"Comma-separated addresses that receive GEO services quote requests and customer answers. Defaults to every instance administrator.",
	},
	{
		name: "GOOGLE_SERVICE_ACCOUNT_JSON",
		scope: "server",
		requiredBy: "optional",
		description:
			"Base64 of a Google service account JSON key with the Search Console API enabled; customers add its client_email to their property. Off when unset.",
	},
	{
		name: "PAGESPEED_API_KEY",
		scope: "server",
		requiredBy: "optional",
		description:
			"PageSpeed Insights API key; without it, site audits skip the speed measurement (Google refuses nearly all keyless calls).",
	},
	{
		name: "BING_WEBMASTER_API_KEY",
		scope: "server",
		requiredBy: "optional",
		description:
			"The operator's own Bing Webmaster API key, only used by the integration checks (customers bring theirs).",
	},
	{
		name: "AI_CHECK_DAILY_LIMIT",
		scope: "server",
		requiredBy: "optional",
		description:
			"Most public AI checks (/test-ia) per day, each calling three AI engines. Default 200; 0 turns the check off.",
	},
	{
		name: "PUBLIC_AUDIT_HOURLY_LIMIT",
		scope: "server",
		requiredBy: "optional",
		description: "Most public site audits per hour. Default 60; 0 turns them off.",
	},
	{
		name: "PUBLIC_AUDIT_DAILY_LIMIT",
		scope: "server",
		requiredBy: "optional",
		description: "Most public site audits per day. Default 300; 0 turns them off.",
	},
	{
		name: "QUOTE_CONFIRMATION_DAILY_LIMIT",
		scope: "server",
		requiredBy: "optional",
		description: "Most confirmation e-mails sent per day to the unverified addresses of quote requests. Default 50.",
	},
	{
		name: "BAROMETER_ENABLED",
		scope: "server",
		requiredBy: "optional",
		description: "1 turns on the public AI barometer panels (/admin/barometer).",
	},
	{
		name: "BAROMETER_TARGETS",
		scope: "server",
		requiredBy: "optional",
		description: "Engines the barometer queries, in SCRAPE_TARGETS format. Defaults to SCRAPE_TARGETS.",
	},
	{
		name: "BAROMETER_MAX_CALLS_PER_MONTH",
		scope: "server",
		requiredBy: "optional",
		description: "Monthly cap on the barometer's AI calls across all panels. Default 300.",
	},
	{
		name: "WEEKLY_DIGEST",
		scope: "server",
		requiredBy: "optional",
		description: "off stops the Monday weekly digest e-mail (sent once Resend is configured).",
	},
	{
		name: "CLIENT_REPORTS",
		scope: "server",
		requiredBy: "optional",
		description: "off stops scheduled client reports (sent once Resend is configured).",
	},
	{
		name: "INTEGRATION_CHECKS_DISABLED",
		scope: "server",
		requiredBy: "optional",
		description: "1 stops the worker's daily integration checks (not recommended).",
	},
	{
		name: "BILLING_WATCH_DISABLED",
		scope: "server",
		requiredBy: "optional",
		description: "1 stops the worker's billing watch (failed payment bursts).",
	},
	{
		name: "BILLING_FAILED_BURST_HOURS",
		scope: "server",
		requiredBy: "optional",
		description: "Window, in hours, over which failed payments count as a burst. Default 24.",
	},
	{
		name: "BILLING_FAILED_BURST_THRESHOLD",
		scope: "server",
		requiredBy: "optional",
		description: "Failed payments within the window that alert the operator. Default 3.",
	},
	{
		name: "MENTAZIA_LAUNCH_DATE",
		scope: "server",
		requiredBy: "optional",
		description: "Public launch date (YYYY-MM-DD) shown on the press page and in structured data once set.",
	},
	{
		name: "PRESS_CONTACT_EMAIL",
		scope: "server",
		requiredBy: "optional",
		description: "Press contact address shown on /presse. Defaults to the support address.",
	},
	{
		name: "BRAND_SAME_AS",
		scope: "server",
		requiredBy: "optional",
		description:
			"Comma-separated https URLs of the brand's official profiles, for structured data sameAs and the press page.",
	},
	{
		name: "RUNS_PER_PROMPT",
		scope: "server",
		requiredBy: "optional",
		description: "Runs per prompt outside cloud mode (cloud takes it from the plan). Default 5.",
	},
	{
		name: "DEFAULT_DELAY_HOURS",
		scope: "server",
		requiredBy: "optional",
		description: "Hours between prompt runs when a brand has no override. Default 24.",
	},
	{
		name: "BRIGHTDATA_SERP_ZONE",
		scope: "server",
		requiredBy: "optional",
		description: "Bright Data SERP zone used for Google AI Overviews. Default sdk_serp.",
	},
	{
		name: "DEPLOYMENT_ID",
		scope: "server",
		requiredBy: "optional",
		description:
			"Anonymous deployment identifier written by the development CLI; the worker sends usage telemetry to VITE_POSTHOG_KEY's project only when both are set (and DISABLE_TELEMETRY is not).",
	},
	{
		name: "SENTRY_RELEASE",
		scope: "server",
		requiredBy: "optional",
		description: "Release name the worker reports to Sentry. Defaults to the package version.",
	},
	{
		name: "VITE_CRISP_WEBSITE_ID",
		scope: "client",
		requiredBy: "optional",
		description: "Crisp support chat website ID (cloud and demo only), read by the server at runtime.",
	},
	{
		name: "VITE_POSTHOG_HOST",
		scope: "client",
		requiredBy: "optional",
		description:
			"PostHog region host (https://eu.i.posthog.com or https://us.i.posthog.com), read by the server at runtime; anything outside *.posthog.com falls back to the EU host, the only ones the CSP allows.",
	},
];

/**
 * OpenAI first, as the cheapest with the best recall in compare-onboarding runs,
 * then the same model via OpenRouter. Here so startup validation can require one.
 */
export const RESEARCH_PROVIDER_PREFERENCE = ["openai-api", "openrouter", "anthropic-api", "mistral-api"] as const;

export const CREDENTIAL_ENV_NAMES: ReadonlySet<string> = new Set(
	ENV_REGISTRY.filter((spec) => spec.requiredBy === "dynamic-scrape-targets" && spec.provider).map((spec) => spec.name),
);
