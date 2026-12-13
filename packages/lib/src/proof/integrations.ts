/** The probes for every service the lib talks to. Billing and e-mail live in @workspace/deployment. */

import { promises as dns } from "node:dns";
import { parseScrapeTargets } from "@workspace/config/scrape-targets";
import { z } from "zod";
import { signatureAgents } from "../ai-bots/catalog";
import { ga4Properties } from "../ai-bots/ga4-admin";
import { IP_RANGE_URLS, ipRangesIn, verifyByDns } from "../ai-bots/verify";
import { readSignatureDirectory } from "../ai-bots/web-bot-auth";
import { getAllProviders } from "../providers";
import { cloroCredits } from "../providers/registry/cloro";
import type { ModelConfig, Provider } from "../providers/types";
import { bingSites } from "../search-engines/bing";
import { dataForSeoConfigured, dfsGet } from "../search-engines/dataforseo";
import { listSites, serviceAccountFrom } from "../search-engines/google";
import { getCredential } from "../secrets";
import { extractorFor, extractRun } from "../text-extraction";
import {
	type CheckContext,
	type CheckOutcome,
	describeError,
	type IntegrationCheck,
	recordedBody,
	ShapeError,
} from "./checks";
import {
	bingSitesShape,
	cloroCreditsShape,
	dfsEnvelopeShape,
	dfsUserDataShape,
	ga4AccountSummariesShape,
	gscSitesShape,
	signatureDirectoryShape,
} from "./shapes";

/** Short, so an API model answers in a few tokens. */
export const SMOKE_PROMPT = "Réponds uniquement par le mot OK.";
const LOW_DATAFORSEO_BALANCE_USD = 5;
const LOW_CLORO_CREDITS = 500;
const LIST_CONCURRENCY = 6;

function scrapeTargets(): ModelConfig[] {
	try {
		return parseScrapeTargets(process.env.SCRAPE_TARGETS);
	} catch {
		return [];
	}
}

/** One probe per provider named in SCRAPE_TARGETS, with its first target: one short question. */
export function providerChecks(targets: readonly ModelConfig[] = scrapeTargets()): IntegrationCheck[] {
	const providers = new Map(getAllProviders().map((provider) => [provider.id, provider]));
	const firstTarget = new Map<string, ModelConfig>();
	for (const target of targets) if (!firstTarget.has(target.provider)) firstTarget.set(target.provider, target);
	return [...firstTarget.entries()].flatMap(([id, target]) => {
		const provider = providers.get(id);
		return provider && id !== "stub" ? [providerCheck(provider, target)] : [];
	});
}

const answerText = z.string().min(1, "réponse vide après extraction");

function providerCheck(provider: Provider, target: ModelConfig): IntegrationCheck {
	return {
		id: `provider:${provider.id}`,
		label: `${provider.name} (${target.model})`,
		group: "ai",
		cost: "paid",
		missing: () => (provider.isConfigured() ? null : `Clé de ${provider.name} absente`),
		async run(): Promise<CheckOutcome> {
			const webSearch = provider.access === "scraped" ? target.webSearch : false;
			const result = await provider.run(target.model, SMOKE_PROMPT, { webSearch, version: target.version });
			const { textContent, citations } = extractRun(
				result.rawOutput,
				extractorFor({ provider: provider.id, model: target.model }),
			);
			const preview = (textContent ?? "").replace(/\s+/g, " ").slice(0, 60);
			return {
				detail: `Réponse lue (${result.modelVersion ?? target.version ?? target.model}) : « ${preview} »${
					citations.length > 0 ? `, ${citations.length} source(s)` : ""
				}`,
				shapes: [{ name: "texte extrait", schema: answerText, value: textContent ?? "" }],
			};
		},
	};
}

const dataforseo: IntegrationCheck = {
	id: "dataforseo",
	label: "DataForSEO (compte)",
	group: "search",
	cost: "free",
	missing: () => (dataForSeoConfigured() ? null : "DATAFORSEO_LOGIN ou DATAFORSEO_PASSWORD absent"),
	async run(context) {
		const [user] = await dfsGet<{ login?: string; money?: { balance?: number } }>("/appendix/user_data", context.fetch);
		const envelope = recordedBody(context, "https://api.dataforseo.com/v3/appendix/user_data");
		const balance = user?.money?.balance;
		return {
			detail: typeof balance === "number" ? `Solde ${balance.toFixed(2)} USD` : "Compte joint",
			warning:
				typeof balance === "number" && balance < LOW_DATAFORSEO_BALANCE_USD
					? `solde bas (moins de ${LOW_DATAFORSEO_BALANCE_USD} USD) : rechargez le compte`
					: undefined,
			shapes: [
				{ name: "enveloppe", schema: dfsEnvelopeShape, value: envelope },
				{ name: "user_data", schema: dfsUserDataShape, value: user },
			],
		};
	},
};

const cloro: IntegrationCheck = {
	id: "cloro",
	label: "Cloro (crédits)",
	group: "ai",
	cost: "free",
	missing: () => (getCredential("CLORO_API_KEY") ? null : "CLORO_API_KEY absent"),
	async run(context) {
		const credits = await cloroCredits(context.fetch);
		return {
			detail: `${Math.round(credits.remaining)} crédits restants`,
			warning:
				credits.remaining < LOW_CLORO_CREDITS
					? `moins de ${LOW_CLORO_CREDITS} crédits : relevés bientôt arrêtés`
					: undefined,
			shapes: [
				{
					name: "credits",
					schema: cloroCreditsShape,
					value: recordedBody(context, "https://api.cloro.dev/v1/credits"),
				},
			],
		};
	},
};

function googleAccount() {
	return serviceAccountFrom(process.env.GOOGLE_SERVICE_ACCOUNT_JSON);
}

const missingGoogle = () =>
	process.env.GOOGLE_SERVICE_ACCOUNT_JSON?.trim()
		? googleAccount()
			? null
			: "GOOGLE_SERVICE_ACCOUNT_JSON illisible (JSON du compte de service attendu, brut ou en base64)"
		: "GOOGLE_SERVICE_ACCOUNT_JSON absent";

const searchConsole: IntegrationCheck = {
	id: "google-search-console",
	label: "Google Search Console",
	group: "search",
	cost: "free",
	missing: missingGoogle,
	async run(context) {
		const account = googleAccount();
		if (!account) throw new Error("compte de service illisible");
		const sites = await listSites(account, context.fetch);
		return {
			detail: `${sites.length} propriété(s) accessible(s) au compte de service`,
			warning: sites.length === 0 ? "aucun client n’a encore ajouté le compte de service à sa propriété" : undefined,
			shapes: [
				{
					name: "sites.list",
					schema: gscSitesShape,
					value: recordedBody(context, "https://www.googleapis.com/webmasters/v3/sites"),
				},
			],
		};
	},
};

const analytics: IntegrationCheck = {
	id: "google-analytics",
	label: "Google Analytics 4",
	group: "analytics",
	cost: "free",
	missing: missingGoogle,
	async run(context) {
		const account = googleAccount();
		if (!account) throw new Error("compte de service illisible");
		const properties = await ga4Properties(account, context.fetch);
		return {
			detail: `${properties.length} propriété(s) GA4 accessible(s)`,
			warning: properties.length === 0 ? "aucune propriété GA4 partagée avec le compte de service" : undefined,
			shapes: [
				{
					name: "accountSummaries.list",
					schema: ga4AccountSummariesShape,
					value: recordedBody(context, "https://analyticsadmin.googleapis.com/v1beta/accountSummaries"),
				},
			],
		};
	},
};

const bing: IntegrationCheck = {
	id: "bing-webmaster",
	label: "Bing Webmaster Tools",
	group: "search",
	cost: "free",
	missing: () =>
		process.env.BING_WEBMASTER_API_KEY
			? null
			: "BING_WEBMASTER_API_KEY absent (clé de l’opérateur, facultative : chaque client utilise la sienne)",
	async run(context) {
		const sites = await bingSites(process.env.BING_WEBMASTER_API_KEY ?? "", context.fetch);
		return {
			detail: `${sites.length} site(s), dont ${sites.filter((site) => site.verified).length} vérifié(s)`,
			shapes: [
				{
					name: "GetUserSites",
					schema: bingSitesShape,
					value: recordedBody(context, "https://ssl.bing.com/webmaster/api.svc/json/GetUserSites"),
				},
			],
		};
	},
};

async function mapLimited<T, R>(items: readonly T[], limit: number, task: (item: T) => Promise<R>): Promise<R[]> {
	const out: R[] = new Array(items.length);
	let next = 0;
	const worker = async () => {
		while (next < items.length) {
			const index = next++;
			out[index] = await task(items[index] as T);
		}
	};
	await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
	return out;
}

function summarize(
	failures: string[],
	total: number,
	what: { none: string; some: string },
): Pick<CheckOutcome, "detail" | "warning"> {
	if (failures.length === total) throw new Error(`${what.none} : ${failures.join(" ; ")}`);
	return {
		detail: `${total - failures.length}/${total} ${what.some}`,
		warning: failures.length > 0 ? failures.join(" ; ") : undefined,
	};
}

const signatures: IntegrationCheck = {
	id: "bots:signatures",
	label: "Annuaires Web Bot Auth",
	group: "bots",
	cost: "free",
	missing: () => (signatureAgents().length > 0 ? null : "aucun robot signé au catalogue"),
	async run(context: CheckContext) {
		const agents = signatureAgents();
		const failures: string[] = [];
		const shapes: NonNullable<CheckOutcome["shapes"]> = [];
		await mapLimited(agents, LIST_CONCURRENCY, async (agent) => {
			try {
				const keys = await readSignatureDirectory(agent, context.fetch);
				if (keys.length === 0) {
					// One directory without usable keys is that agent's warning, not a malformed answer failing the check.
					failures.push(`${agent} : aucune clé Ed25519 utilisable`);
					return;
				}
				const body = recordedBody(context, `${agent}/.well-known/http-message-signatures-directory`);
				shapes.push({ name: agent, schema: signatureDirectoryShape, value: body });
			} catch (error) {
				failures.push(`${agent} : ${describeError(error)}`);
			}
		});
		return {
			...summarize(failures, agents.length, { none: "aucun annuaire lisible", some: "annuaire(s) lisible(s)" }),
			shapes,
		};
	},
};

export function ipRangeListUrls(): string[] {
	return [...new Set(Object.values(IP_RANGE_URLS).flat())].sort();
}

const ipRanges: IntegrationCheck = {
	id: "bots:ip-ranges",
	label: "Plages IP officielles des robots",
	group: "bots",
	cost: "free",
	missing: () => null,
	async run(context) {
		const urls = ipRangeListUrls();
		const failures: string[] = [];
		await mapLimited(urls, LIST_CONCURRENCY, async (url) => {
			try {
				const response = await context.fetch(url, {
					headers: { accept: "application/json, text/html;q=0.5" },
					signal: AbortSignal.timeout(15_000),
				});
				if (!response.ok) throw new Error(`HTTP ${response.status}`);
				if (ipRangesIn(await response.text()).length === 0) throw new ShapeError("aucune plage lisible");
			} catch (error) {
				failures.push(`${url} : ${describeError(error)}`);
			}
		});
		return summarize(failures, urls.length, { none: "aucune liste lisible", some: "liste(s) lisible(s)" });
	},
};

const GOOGLEBOT_IP = "66.249.66.1";

const outboundDns: IntegrationCheck = {
	id: "network:dns",
	label: "DNS sortant",
	group: "network",
	cost: "free",
	missing: () => null,
	async run() {
		const resolver = {
			reverse: (ip: string) => dns.reverse(ip),
			lookup: async (host: string) => (await dns.lookup(host, { all: true })).map((entry) => entry.address),
		};
		const forward = await resolver.lookup("api.dataforseo.com");
		const verdict = await verifyByDns(GOOGLEBOT_IP, ["googlebot.com", "google.com"], resolver);
		if (verdict !== "verified") throw new Error(`résolution inverse de Googlebot : ${verdict}`);
		return { detail: `Résolution directe (${forward.length} adresse(s)) et inverse de Googlebot correctes` };
	},
};

export function libChecks(): IntegrationCheck[] {
	return [...providerChecks(), cloro, dataforseo, searchConsole, analytics, bing, signatures, ipRanges, outboundDns];
}
