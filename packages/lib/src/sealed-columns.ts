/**
 * Every column that holds a secret-box value, with the context that binds the
 * value to it. Sealing and opening name the same context, and the reseal
 * command walks this list.
 */

import { brandSearchSettings } from "./db/schema";
import { brandAccessLinks } from "./db/schema-agency";
import { aiCollectSettings } from "./db/schema-ai-bots";
import { brandWordPressLinks } from "./db/schema-apply";
import { billingConfigWebhook } from "./db/schema-billing";
import { brandConnectors } from "./db/schema-cms";
import { brandContentSettings } from "./db/schema-content";
import { brandEdgeSites } from "./db/schema-edge";
import { alertChannels } from "./db/schema-lab";
import { mobileMoneyProviders } from "./db/schema-mobile-money";
import { webhookEndpoints } from "./db/schema-portfolio";
import { revenueSettings } from "./db/schema-roi";
import { SEALED } from "./sealed-contexts";

/** Plain text columns holding one sealed value each; the signing keys live inside JSON and are handled apart. */
export const SEALED_COLUMNS = [
	{ table: revenueSettings, column: "shopifySecret", context: SEALED.shopifySecret.context },
	{ table: mobileMoneyProviders, column: "sealedCredentials", context: SEALED.mobileMoneyCredentials.context },
	{ table: brandEdgeSites, column: "tokenSealed", context: SEALED.edgeToken.context },
	{ table: aiCollectSettings, column: "webhookSecret", context: SEALED.aiBotsWebhookSecret.context },
	{ table: webhookEndpoints, column: "secretSealed", context: SEALED.portfolioWebhookSecret.context },
	{ table: brandSearchSettings, column: "bingApiKey", context: SEALED.bingApiKey.context },
	{ table: alertChannels, column: "target", context: SEALED.alertTarget.context },
	{ table: alertChannels, column: "secret", context: SEALED.alertSecret.context },
	{ table: brandContentSettings, column: "wordpressUser", context: SEALED.wordpressUser.context },
	{ table: brandContentSettings, column: "wordpressPassword", context: SEALED.wordpressPassword.context },
	{ table: brandWordPressLinks, column: "secretSealed", context: SEALED.wordpressLinkSecret.context },
	{ table: billingConfigWebhook, column: "secretSealed", context: SEALED.billingWebhookSecret.context },
	{ table: billingConfigWebhook, column: "previousSecretSealed", context: SEALED.billingWebhookSecret.context },
	{ table: brandConnectors, column: "credentialsSealed", context: SEALED.connectorCredentials.context },
	{ table: brandAccessLinks, column: "tokenSealed", context: SEALED.accessLinkToken.context },
] as const;
