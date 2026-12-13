/** Makes each connector an apply channel; imported once by the apply service. */

import { tl } from "@workspace/i18n";
import { registerChannel } from "../apply/registry";
import { driverFor } from "./core";
import { ghostConnector } from "./ghost";
import { githubConnector } from "./github";
import { shopifyConnector } from "./shopify";
import { webflowConnector } from "./webflow";
import { webhookConnector } from "./webhook";

registerChannel(driverFor(shopifyConnector, () => "Shopify"));
registerChannel(driverFor(webflowConnector, () => "Webflow"));
registerChannel(driverFor(ghostConnector, () => "Ghost"));
registerChannel(driverFor(githubConnector, () => tl("GitHub (demande de fusion)", "GitHub (Pull Request)")));
registerChannel(driverFor(webhookConnector, () => tl("Webhook signé", "Signed Webhook")));
