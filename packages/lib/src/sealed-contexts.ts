/**
 * The context that binds each secret-box value to its column: sealing and
 * opening name the same one. The columns themselves are listed in
 * sealed-columns.ts, for the reseal command.
 */

export const SEALED = {
	shopifySecret: { context: "revenue_settings.shopify_secret" },
	mobileMoneyCredentials: { context: "mobile_money_providers.sealed_credentials" },
	mobileMoneySigningKey: { context: "mobile_money_providers.signing_keys" },
	edgeToken: { context: "brand_edge_sites.token_sealed" },
	aiBotsWebhookSecret: { context: "ai_collect_settings.webhook_secret" },
	portfolioWebhookSecret: { context: "webhook_endpoints.secret_sealed" },
	bingApiKey: { context: "brand_search_settings.bing_api_key" },
	alertTarget: { context: "alert_channels.target" },
	alertSecret: { context: "alert_channels.secret" },
	wordpressUser: { context: "brand_content_settings.wordpress_user" },
	wordpressPassword: { context: "brand_content_settings.wordpress_password" },
	wordpressLinkSecret: { context: "brand_wordpress_links.secret_sealed" },
	/** Shared by the current and the rotated-out secret, which moves from one column to the other. */
	billingWebhookSecret: { context: "billing_config_webhook.secret" },
	connectorCredentials: { context: "brand_connectors.credentials_sealed" },
	accessLinkToken: { context: "brand_access_links.token_sealed" },
} as const;
